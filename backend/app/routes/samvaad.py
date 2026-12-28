"""Sarvam Samvaad live voice agent proxy & non-blocking webhooks.

Endpoints:
- WS   /v1/voice/live                        Full-duplex 16 kHz PCM proxy (JWT-authenticated)
- POST /v1/samvaad/on-start                  Returns preloaded book/chapter/shelf (no blurb)
- POST /v1/samvaad/tools/create-book         Immediate 200 + BackgroundTasks Neon write
- POST /v1/samvaad/tools/set-active-book     Immediate 200 + BackgroundTasks Neon write
- POST /v1/samvaad/tools/log-reading-thought Immediate 200 + BackgroundTasks Neon write
- POST /v1/samvaad/on-end                    Logs call + runs Memory Router in background

Hard Rules:
- Rule 3: Never pass books.blurb into prompts; enforce chapter <= current_chapter;
  derive user_id strictly from JWT (webhooks look up server-side session binding).
- Rule 4: Wrap every session and webhook in app.tracing spans; never log secrets.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import math
import struct
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import jwt
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Request,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from pydantic import SecretStr
from sarvam_conv_ai_sdk import (
    AsyncSamvaadAgent,
    InteractionConfig,
    InteractionType,
    Role,
    SarvamToolLanguageName,
    ServerAudioChunkMsg,
    ServerEventBase,
    ServerInteractionEndEvent,
    ServerTextMsgType,
    ServerTranscriptMsg,
    ServerUserInterruptEvent,
)
from sarvam_conv_ai_sdk.messages.events import ServerInteractionConnectedEvent
from sarvam_conv_ai_sdk.messages.types import UserIdentifierType
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.book_mode import (
    build_recap_summary,
    format_last_chatted_ago,
    normalize_reading_mode,
)
from app.agents.intake import (
    INTAKE_SYSTEM_PROMPT,
    IntakeState,
    _handle_create_book,
    _handle_log_reading_thought,
    _handle_set_active_book,
)
from app.agents.memory import run_memory_router_background
from app.config import get_settings
from app.db import AsyncSessionLocal, get_db
from app.models import Book, BookMemory, User
from app.tracing import set_span_attributes, start_span
from app.tracing import logger as trace_logger

router = APIRouter(tags=["samvaad"])

SAMVAAD_SAMPLE_RATE = 16000
_POST_CALL_TTL_SECONDS = 180.0


class _AdaptiveMicAgc:
    """Lightweight noise-gated AGC for 16-bit mono PCM before streaming to Samvaad.

    Many Android mics in `inCommunication` mode deliver quiet raw speech (RMS ~250-900)
    which real-time VAD ignores as silence. This gently boosts active speech toward
    `target_rms` while leaving room noise floor (< `gate_rms`) untouched and soft-limiting peaks.
    """

    def __init__(
        self,
        *,
        target_rms: float = 3200.0,
        gate_rms: float = 120.0,
        max_gain: float = 6.0,
        default_gain: float = 4.0,
    ) -> None:
        self._target_rms = target_rms
        self._gate_rms = gate_rms
        self._max_gain = max_gain
        self._gain = default_gain

    @property
    def current_gain(self) -> float:
        return self._gain

    def process(self, pcm: bytes) -> bytes:
        n = len(pcm) // 2
        if n <= 0:
            return pcm
        samples = struct.unpack(f"<{n}h", pcm[: n * 2])
        rms = math.sqrt(sum(x * x for x in samples) / n)
        if rms >= self._gate_rms:
            desired = max(1.0, min(self._max_gain, self._target_rms / rms))
            # Fast attack downward on loud audio, smooth lift upward on quiet speech
            alpha = 0.35 if desired < self._gain else 0.12
            self._gain += (desired - self._gain) * alpha
            apply_gain = self._gain
        else:
            # Never amplify room noise floor into fake speech/barge-in
            apply_gain = 1.0

        if abs(apply_gain - 1.0) < 0.05:
            return pcm

        out = bytearray(n * 2)
        for i, x in enumerate(samples):
            v = x * apply_gain
            if v > 32767.0:
                v = 32767.0
            elif v < -32768.0:
                v = -32768.0
            struct.pack_into("<h", out, i * 2, int(v))
        return bytes(out)

_LANG_CODE_TO_SAMVAAD: dict[str, SarvamToolLanguageName] = {
    "as-IN": SarvamToolLanguageName.ASSAMESE,
    "bn-IN": SarvamToolLanguageName.BENGALI,
    "gu-IN": SarvamToolLanguageName.GUJARATI,
    "hi-IN": SarvamToolLanguageName.HINDI,
    "kn-IN": SarvamToolLanguageName.KANNADA,
    "kok-IN": SarvamToolLanguageName.KONKANI,
    "ml-IN": SarvamToolLanguageName.MALAYALAM,
    "mr-IN": SarvamToolLanguageName.MARATHI,
    "od-IN": SarvamToolLanguageName.ODIA,
    "pa-IN": SarvamToolLanguageName.PUNJABI,
    "ta-IN": SarvamToolLanguageName.TAMIL,
    "te-IN": SarvamToolLanguageName.TELUGU,
    "en-IN": SarvamToolLanguageName.ENGLISH,
}


@dataclass
class LiveSamvaadSession:
    session_id: str
    user_id: UUID
    user_identifier: str
    user_name: str = ""
    active_book_id: UUID | None = None
    active_book_title: str | None = None
    active_book_author: str | None = None
    reading_mode: str = "fiction"
    recap_summary: str = ""
    last_chatted_ago: str = "never"
    current_chapter: int | None = None
    preferred_language: str = "en-IN"
    shelf_books: list[dict[str, Any]] = field(default_factory=list)
    interaction_id: str | None = None
    detected_lang: str | None = None
    started_at: float = field(default_factory=time.time)
    ended_at: float | None = None
    transcript_turns: list[dict[str, str]] = field(default_factory=list)
    logged_note_ids: list[UUID] = field(default_factory=list)
    tool_events: list[str] = field(default_factory=list)
    client_ws: WebSocket | None = None
    _send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def send_client_event(self, payload: dict[str, Any]) -> None:
        if self.client_ws is None:
            return
        async with self._send_lock:
            try:
                await self.client_ws.send_json(payload)
            except Exception:  # noqa: BLE001 - client may have disconnected mid-call
                self.client_ws = None


_sessions_by_id: dict[str, LiveSamvaadSession] = {}
_sessions_by_identifier: dict[str, LiveSamvaadSession] = {}
_sessions_by_interaction: dict[str, LiveSamvaadSession] = {}


def _prune_expired_sessions() -> None:
    now = time.time()
    expired = [
        sid
        for sid, sess in _sessions_by_id.items()
        if sess.ended_at is not None and (now - sess.ended_at) > _POST_CALL_TTL_SECONDS
    ]
    for sid in expired:
        sess = _sessions_by_id.pop(sid, None)
        if sess is None:
            continue
        _sessions_by_identifier.pop(sess.user_identifier, None)
        if sess.interaction_id:
            _sessions_by_interaction.pop(sess.interaction_id, None)


def register_live_session(session: LiveSamvaadSession) -> None:
    _prune_expired_sessions()
    _sessions_by_id[session.session_id] = session
    _sessions_by_identifier[session.user_identifier] = session


def bind_interaction_id(session: LiveSamvaadSession, interaction_id: str) -> None:
    session.interaction_id = interaction_id
    _sessions_by_interaction[interaction_id] = session


def mark_session_ended(session: LiveSamvaadSession) -> None:
    session.ended_at = time.time()
    session.client_ws = None
    _prune_expired_sessions()


def _get_nested_or_dotted(payload: dict[str, Any], container: str, key: str) -> Any:
    nested = payload.get(container)
    if isinstance(nested, dict) and key in nested:
        return nested.get(key)
    return payload.get(f"{container}.{key}")


def _webhook_call_id(payload: dict[str, Any]) -> str:
    for val in (
        payload.get("call_id"),
        payload.get("interaction_id"),
        payload.get("session_id"),
        _get_nested_or_dotted(payload, "metadata", "call_id"),
        _get_nested_or_dotted(payload, "metadata", "interaction_id"),
        _get_nested_or_dotted(payload, "agent_variables", "session_id"),
    ):
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def _parse_positive_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return max(1, int(float(value)))
    except (TypeError, ValueError):
        return None


def resolve_session_from_payload(payload: dict[str, Any]) -> LiveSamvaadSession | None:
    """Resolve server-side session binding strictly by call/interaction/session identifiers."""
    _prune_expired_sessions()

    for candidate in (
        payload.get("call_id"),
        payload.get("interaction_id"),
        payload.get("session_id"),
        _get_nested_or_dotted(payload, "metadata", "call_id"),
        _get_nested_or_dotted(payload, "metadata", "interaction_id"),
        _get_nested_or_dotted(payload, "agent_variables", "session_id"),
    ):
        if isinstance(candidate, str) and candidate:
            if candidate in _sessions_by_interaction:
                return _sessions_by_interaction[candidate]
            if candidate in _sessions_by_id:
                return _sessions_by_id[candidate]

    for ident in (
        payload.get("user_identifier"),
        _get_nested_or_dotted(payload, "metadata", "user_identifier"),
        _get_nested_or_dotted(payload, "agent_variables", "user_identifier"),
    ):
        if isinstance(ident, str) and ident in _sessions_by_identifier:
            return _sessions_by_identifier[ident]

    return None


def clear_sessions_for_testing() -> None:
    _sessions_by_id.clear()
    _sessions_by_identifier.clear()
    _sessions_by_interaction.clear()


def _verify_jwt_token(raw_token: str) -> UUID:
    settings = get_settings()
    try:
        payload = jwt.decode(raw_token, settings.jwt_secret, algorithms=["HS256"])
        sub = payload.get("sub")
        if not sub:
            raise ValueError("Missing sub claim")
        return UUID(str(sub))
    except (jwt.InvalidTokenError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
        ) from exc


def _extract_bearer_token(header_val: str | None) -> str | None:
    if not header_val:
        return None
    parts = header_val.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
        return parts[1].strip()
    return None


def _compute_hmac_matches(secret: str, message: bytes, supplied_sig: str) -> bool:
    """Compare supplied hex/base64/v1 HMAC-SHA256 signature in constant time."""
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    expected_hex = digest.hex()
    expected_b64 = base64.b64encode(digest).decode("ascii")

    # Standard Webhooks can send space-separated versions like "v1,<b64>"
    candidates = [part.strip() for part in supplied_sig.replace(",", " ").split() if part.strip()]
    for cand in candidates:
        clean = cand[7:] if cand.lower().startswith("sha256=") else cand
        if clean == "v1":
            continue
        if hmac.compare_digest(clean.lower(), expected_hex.lower()):
            return True
        if hmac.compare_digest(clean, expected_b64):
            return True
    return False


async def verify_samvaad_webhook(request: Request) -> bytes:
    """Fail-closed HMAC/secret verifier for all /v1/samvaad/* webhooks."""
    settings = get_settings()
    secret = (settings.samvaad_webhook_secret or "").strip()
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SAMVAAD_WEBHOOK_SECRET is not configured on the server.",
        )

    raw_body = await request.body()
    sig_header = (
        request.headers.get("sarvam-signature")
        or request.headers.get("webhook-signature")
        or request.headers.get("x-samvaad-signature")
    )
    ts_header = (
        request.headers.get("sarvam-timestamp")
        or request.headers.get("webhook-timestamp")
        or request.headers.get("x-samvaad-timestamp")
    )
    msg_id = request.headers.get("webhook-id") or ""

    if sig_header:
        if ts_header:
            try:
                ts_int = int(float(ts_header))
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid webhook timestamp header.",
                ) from exc
            skew = abs(time.time() - ts_int)
            if skew > settings.samvaad_webhook_max_skew_seconds:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Webhook timestamp outside allowed replay window.",
                )
            signed_payloads = [
                f"{ts_header}.".encode("utf-8") + raw_body,
            ]
            if msg_id:
                signed_payloads.insert(
                    0,
                    f"{msg_id}.{ts_header}.".encode("utf-8") + raw_body,
                )
        else:
            signed_payloads = [raw_body]

        if any(_compute_hmac_matches(secret, msg, sig_header) for msg in signed_payloads):
            return raw_body
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid webhook signature.",
        )

    # Secondary static secret header option (for dashboard custom tool auth headers)
    direct_secret = (
        request.headers.get("x-samvaad-webhook-secret")
        or request.headers.get("x-webhook-secret")
        or ""
    ).strip()
    if direct_secret and hmac.compare_digest(direct_secret, secret):
        return raw_body

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Missing webhook signature or secret header.",
    )


def build_samvaad_prompt(
    *,
    user_name: str = "",
    active_book_title: str | None,
    active_book_author: str | None,
    current_chapter: int | None,
    shelf_books: list[dict[str, Any]],
) -> str:
    """Build layered per-call prompt strictly WITHOUT books.blurb or language switching rules."""
    shelf_lines = [
        f"- {b['title']} (id={b['id']}, Ch. {b['current_chapter']})"
        for b in shelf_books[:20]
    ]
    shelf_block = "\n".join(shelf_lines) if shelf_lines else "- (empty shelf)"
    name_line = f"Reader name: {user_name}\n" if user_name else ""

    if active_book_title and current_chapter is not None:
        author_text = active_book_author if active_book_author else "unknown"
        active_block = (
            f"Active book: {active_book_title} | Author: {author_text} | "
            f"Current chapter: {current_chapter}"
        )
        spoiler_rule = (
            f"STRICT ANTI-SPOILER LOCK: The reader is on Chapter {current_chapter} of "
            f"{active_book_title}. Never reference, hint at, or reveal anything beyond "
            f"Chapter {current_chapter}. Use only what the reader shares in this session."
        )
    else:
        active_block = "Active book: none selected yet."
        spoiler_rule = (
            "STRICT ANTI-SPOILER LOCK: Never invent plot details or reveal spoilers "
            "for any book the reader mentions."
        )

    return (
        f"{INTAKE_SYSTEM_PROMPT}\n\n"
        f"## Session Context (Preloaded)\n"
        f"{name_line}"
        f"{active_block}\n"
        f"Shelf:\n{shelf_block}\n\n"
        f"{spoiler_rule}\n"
        f"Voice turn style: Keep spoken replies crisp (1–2 short natural sentences) so the "
        f"reader can easily jump in or interrupt."
    )


async def _preload_user_context(
    db: AsyncSession,
    user_id: UUID,
    requested_book_id: UUID | None = None,
) -> tuple[str, str, list[dict[str, Any]], dict[str, Any] | None]:
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    user_name = (getattr(user, "display_name", None) or "").strip() if user is not None else ""
    preferred_language = (
        getattr(user, "preferred_language", None) or "en-IN" if user is not None else "en-IN"
    )
    books = (
        await db.execute(
            select(Book).where(Book.user_id == user_id).order_by(Book.updated_at.desc())
        )
    ).scalars().all()

    # Rule 3: NEVER include blurb in shelf_books or Samvaad context
    shelf_books = [
        {
            "id": str(b.id),
            "title": b.title,
            "author": b.author,
            "status": b.status,
            "reading_mode": getattr(b, "reading_mode", "fiction") or "fiction",
            "current_chapter": b.current_chapter,
        }
        for b in books
    ]
    active_model: Book | None = None
    if requested_book_id is not None:
        active_model = next((b for b in books if b.id == requested_book_id), None)
    if active_model is None and books:
        active_model = next((b for b in books if b.status == "reading"), books[0])

    active = None
    if active_model is not None:
        recap_summary = await build_recap_summary(db, user_id, active_model)
        last_ago = format_last_chatted_ago(getattr(active_model, "last_chatted_at", None))
        active = {
            "id": str(active_model.id),
            "title": active_model.title,
            "author": active_model.author,
            "status": active_model.status,
            "reading_mode": getattr(active_model, "reading_mode", "fiction") or "fiction",
            "current_chapter": active_model.current_chapter,
            "recap_summary": recap_summary,
            "last_chatted_ago": last_ago,
        }
    return user_name, preferred_language, shelf_books, active


def _parse_json_body(raw_body: bytes) -> dict[str, Any]:
    if not raw_body:
        return {}
    try:
        parsed = json.loads(raw_body.decode("utf-8"))
        return parsed if isinstance(parsed, dict) else {}
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid JSON webhook payload.",
        ) from exc


# ─── Non-blocking Background Writers ─────────────────────────────────────────


async def _bg_create_book(
    *,
    session: LiveSamvaadSession | None,
    user_id: UUID,
    pre_generated_book_id: UUID,
    title: str,
    author: str | None,
    current_chapter: int,
    reading_mode: str | None = None,
) -> None:
    try:
        async with AsyncSessionLocal() as db:
            # Reuse intake handler with pre-generated UUID (zero PK mutation after flush)
            state = IntakeState()
            created = await _handle_create_book(
                db=db,
                user_id=user_id,
                state=state,
                title=title,
                author=author,
                current_chapter=current_chapter,
                book_id=pre_generated_book_id,
                reading_mode=reading_mode,
            )
            await db.commit()
            if session is not None:
                session.active_book_id = pre_generated_book_id
                session.active_book_title = created["title"]
                session.active_book_author = created.get("author")
                session.reading_mode = created.get("reading_mode") or "fiction"
                session.recap_summary = ""
                session.last_chatted_ago = "just now"
                session.current_chapter = created["current_chapter"]
                session.tool_events.append(f"create_book:{created['title']}")
                await session.send_client_event(
                    {
                        "event": "db_status",
                        "state": "saved",
                        "label": f"Added {created['title']} · Ch. {created['current_chapter']}",
                        "book_id": str(pre_generated_book_id),
                        "book_title": created["title"],
                        "reading_mode": session.reading_mode,
                        "chapter": created["current_chapter"],
                    }
                )
    except Exception as exc:  # noqa: BLE001 - background write must never crash worker
        trace_logger.error("samvaad bg create_book failed: %s: %s", type(exc).__name__, exc)
        if session is not None:
            await session.send_client_event(
                {"event": "db_status", "state": "error", "label": "Could not save book"}
            )


async def _bg_set_active_book(
    *,
    session: LiveSamvaadSession | None,
    user_id: UUID,
    book_id: str,
    chapter: int | None,
) -> None:
    try:
        async with AsyncSessionLocal() as db:
            state = IntakeState()
            updated = await _handle_set_active_book(
                db=db,
                user_id=user_id,
                state=state,
                book_id=book_id,
                chapter=chapter,
            )
            if "error" in updated:
                trace_logger.warning("samvaad bg set_active_book error: %s", updated["error"])
                return
            await db.commit()
            if session is not None:
                session.active_book_id = UUID(updated["id"])
                session.active_book_title = updated["title"]
                session.active_book_author = updated.get("author")
                session.reading_mode = updated.get("reading_mode") or "fiction"
                session.current_chapter = updated["current_chapter"]
                session.tool_events.append(
                    f"set_active_book:{updated['title']}:ch{updated['current_chapter']}"
                )
                label = f"Currently on {updated['title']} · Ch. {updated['current_chapter']}"
                await session.send_client_event(
                    {
                        "event": "db_status",
                        "state": "saved",
                        "label": label,
                        "book_id": updated["id"],
                        "book_title": updated["title"],
                        "reading_mode": session.reading_mode,
                        "chapter": updated["current_chapter"],
                    }
                )
    except Exception as exc:  # noqa: BLE001
        trace_logger.error("samvaad bg set_active_book failed: %s: %s", type(exc).__name__, exc)
        if session is not None:
            await session.send_client_event(
                {"event": "db_status", "state": "error", "label": "Could not update chapter"}
            )


async def _bg_log_reading_thought(
    *,
    session: LiveSamvaadSession | None,
    user_id: UUID,
    note_id: UUID,
    book_id: str,
    chapter: int,
    raw_text: str,
    synthesized_note: str | None,
) -> None:
    try:
        async with AsyncSessionLocal() as db:
            state = IntakeState()
            res = await _handle_log_reading_thought(
                db=db,
                user_id=user_id,
                state=state,
                book_id=book_id,
                chapter=chapter,
                raw_text=raw_text,
                synthesized_note=synthesized_note,
                idempotency_note_id=note_id,
            )
            if "error" in res:
                trace_logger.warning("samvaad bg log_reading_thought error: %s", res["error"])
                return
            await db.commit()
            if session is not None:
                if note_id not in session.logged_note_ids:
                    session.logged_note_ids.append(note_id)
                session.current_chapter = res["chapter"]
                session.tool_events.append(f"log_reading_thought:ch{res['chapter']}")
                await session.send_client_event(
                    {
                        "event": "db_status",
                        "state": "saved",
                        "label": f"Saved thought · Ch. {res['chapter']}",
                        "book_id": res["book_id"],
                        "chapter": res["chapter"],
                        "note_id": str(note_id),
                    }
                )
    except Exception as exc:  # noqa: BLE001
        trace_logger.error("samvaad bg log_reading_thought failed: %s: %s", type(exc).__name__, exc)
        if session is not None:
            await session.send_client_event(
                {"event": "db_status", "state": "error", "label": "Could not save thought"}
            )


async def _bg_finalize_call(
    *,
    session: LiveSamvaadSession | None,
    user_id: UUID | None,
    book_id: UUID | None,
    book_title: str | None,
    chapter: int | None,
    preferred_language: str,
    transcript_turns: list[dict[str, str]],
    existing_note_ids: list[UUID],
) -> None:
    """Persist any unlogged thoughts from transcript & trigger async Memory Router."""
    if user_id is None:
        return
    try:
        note_ids_to_route = list(existing_note_ids)
        # If no tool call logged a thought during the call, persist combined user utterance once
        user_lines = [
            t["text"].strip()
            for t in transcript_turns
            if t.get("role") == "user" and t.get("text", "").strip()
        ]
        if book_id is not None:
            async with AsyncSessionLocal() as db:
                book = (
                    await db.execute(
                        select(Book).where(Book.id == book_id, Book.user_id == user_id)
                    )
                ).scalar_one_or_none()
                if book is not None:
                    book.last_chatted_at = datetime.now(UTC)
                    if not note_ids_to_route and user_lines:
                        combined = " ".join(user_lines).strip()
                        fallback_note_id = uuid4()
                        note = BookMemory(
                            id=fallback_note_id,
                            user_id=user_id,
                            book_id=book.id,
                            chapter=max(1, int(chapter or book.current_chapter)),
                            raw_transcript=combined,
                            cleaned_note=combined,
                            tags=[],
                            drop_followup_qa=False,
                            include_in_review=True,
                            pinned=False,
                        )
                        db.add(note)
                        note_ids_to_route.append(fallback_note_id)
                        if session is not None:
                            session.logged_note_ids.append(fallback_note_id)
                    await db.commit()

        recent_context = "\n".join(
            f"{t.get('role', 'user').capitalize()}: {t.get('text', '')}"
            for t in transcript_turns[-10:]
            if t.get("text", "").strip()
        )
        for nid in note_ids_to_route:
            await run_memory_router_background(
                note_id=nid,
                user_id=user_id,
                book_title=book_title,
                recent_context=recent_context or None,
                preferred_language=preferred_language,
            )
    except Exception as exc:  # noqa: BLE001
        trace_logger.error("samvaad bg on-end finalize failed: %s: %s", type(exc).__name__, exc)


# ─── Webhooks ────────────────────────────────────────────────────────────────


@router.post("/v1/samvaad/on-start")
async def samvaad_on_start(
    raw_body: bytes = Depends(verify_samvaad_webhook),
    db: AsyncSession = Depends(get_db),
):
    """Return preloaded active_book, current_chapter, and shelf titles (zero blurb)."""
    payload = _parse_json_body(raw_body)
    session = resolve_session_from_payload(payload)

    with start_span(
        "samvaad.webhook.on_start",
        attributes={
            "samvaad.call_id": _webhook_call_id(payload),
            "samvaad.session_bound": session is not None,
        },
    ) as span:
        if session is not None:
            user_name, preferred_lang, shelf_books, active = await _preload_user_context(
                db, session.user_id, session.active_book_id
            )
            session.user_name = user_name
            session.preferred_language = preferred_lang
            session.shelf_books = shelf_books
            if active is not None:
                session.active_book_id = UUID(active["id"])
                session.active_book_title = active["title"]
                session.active_book_author = active.get("author")
                session.reading_mode = active.get("reading_mode") or "fiction"
                session.recap_summary = active.get("recap_summary") or ""
                session.last_chatted_ago = active.get("last_chatted_ago") or "never"
                session.current_chapter = active["current_chapter"]
            set_span_attributes(
                span,
                {
                    "user.id": str(session.user_id),
                    "book.id": str(session.active_book_id) if session.active_book_id else "",
                    "book.chapter": session.current_chapter,
                    "book.reading_mode": session.reading_mode,
                },
            )
            return {
                "ok": True,
                "user_name": user_name,
                "active_book": active,
                "reading_mode": session.reading_mode,
                "recap_summary": session.recap_summary,
                "last_chatted_ago": session.last_chatted_ago,
                "current_chapter": session.current_chapter,
                "shelf_titles": [b["title"] for b in shelf_books],
                "shelf": shelf_books,
            }

        return {
            "ok": True,
            "user_name": "",
            "active_book": None,
            "reading_mode": "fiction",
            "recap_summary": "",
            "last_chatted_ago": "never",
            "current_chapter": None,
            "shelf_titles": [],
            "shelf": [],
        }


def _extract_tool_args(payload: dict[str, Any]) -> dict[str, Any]:
    """Normalize tool args across nested dicts, JSON strings, and flat dotted keys.

    Sarvam Samvaad tool webhooks send flat dot-prefixed keys such as
    ``{"arguments.book_id": "...", "arguments.chapter": 2, "session_id": "..."}``.
    """
    prefixes = ("arguments", "args", "parameters", "input", "data")
    for key in prefixes:
        val = payload.get(key)
        if isinstance(val, dict):
            return val
        if isinstance(val, str) and val.strip().startswith("{"):
            try:
                parsed = json.loads(val)
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                pass

    extracted: dict[str, Any] = {}
    for raw_key, val in payload.items():
        if not isinstance(raw_key, str):
            continue
        for prefix in prefixes:
            marker = f"{prefix}."
            if raw_key.startswith(marker):
                extracted[raw_key[len(marker):]] = val
                break
    if extracted:
        return extracted
    return payload


@router.post("/v1/samvaad/tools/create-book")
async def samvaad_tool_create_book(
    background_tasks: BackgroundTasks,
    raw_body: bytes = Depends(verify_samvaad_webhook),
):
    payload = _parse_json_body(raw_body)
    args = _extract_tool_args(payload)
    session = resolve_session_from_payload(payload)

    with start_span(
        "samvaad.webhook.tool",
        attributes={
            "samvaad.tool": "create_book",
            "samvaad.call_id": _webhook_call_id(payload),
            "samvaad.session_bound": session is not None,
        },
    ):
        if session is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Active voice session not found for webhook.",
            )

        title = str(args.get("title") or "").strip()
        if not title:
            trace_logger.warning(
                "samvaad create_book missing title: top_keys=%s arg_keys=%s",
                sorted(payload.keys()),
                sorted(args.keys()),
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="title is required",
            )
        author = str(args.get("author")).strip() if args.get("author") else None
        current_chapter = _parse_positive_int(args.get("current_chapter")) or 1
        reading_mode = normalize_reading_mode(str(args.get("reading_mode") or ""))

        new_book_id = uuid4()
        await session.send_client_event(
            {"event": "db_status", "state": "saving", "label": f"Adding {title}…"}
        )
        background_tasks.add_task(
            _bg_create_book,
            session=session,
            user_id=session.user_id,
            pre_generated_book_id=new_book_id,
            title=title,
            author=author,
            current_chapter=current_chapter,
            reading_mode=reading_mode,
        )
        return {
            "ok": True,
            "queued": True,
            "book_id": str(new_book_id),
            "title": title,
            "current_chapter": current_chapter,
            "reading_mode": reading_mode or "fiction",
        }


@router.post("/v1/samvaad/tools/set-active-book")
async def samvaad_tool_set_active_book(
    background_tasks: BackgroundTasks,
    raw_body: bytes = Depends(verify_samvaad_webhook),
):
    payload = _parse_json_body(raw_body)
    args = _extract_tool_args(payload)
    session = resolve_session_from_payload(payload)

    with start_span(
        "samvaad.webhook.tool",
        attributes={
            "samvaad.tool": "set_active_book",
            "samvaad.call_id": _webhook_call_id(payload),
            "samvaad.session_bound": session is not None,
        },
    ):
        if session is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Active voice session not found for webhook.",
            )

        book_id = str(args.get("book_id") or (session.active_book_id or "")).strip()
        if not book_id:
            trace_logger.warning(
                "samvaad set_active_book missing book_id: top_keys=%s arg_keys=%s",
                sorted(payload.keys()),
                sorted(args.keys()),
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="book_id is required",
            )
        chapter = _parse_positive_int(args.get("chapter"))
        next_mode = session.reading_mode
        next_recap = session.recap_summary
        next_last_ago = session.last_chatted_ago
        next_title = session.active_book_title or ""
        try:
            parsed_bid = UUID(book_id)
            async with AsyncSessionLocal() as read_db:
                target_book = (
                    await read_db.execute(
                        select(Book).where(Book.id == parsed_bid, Book.user_id == session.user_id)
                    )
                ).scalar_one_or_none()
                if target_book is not None:
                    next_title = target_book.title
                    next_mode = getattr(target_book, "reading_mode", "fiction") or "fiction"
                    next_last_ago = format_last_chatted_ago(
                        getattr(target_book, "last_chatted_at", None)
                    )
                    next_recap = await build_recap_summary(read_db, session.user_id, target_book)
        except Exception:  # noqa: BLE001 - non-blocking fallback if read fails
            pass

        saving_label = f"Updating to Ch. {chapter}…" if chapter is not None else "Switching book…"
        await session.send_client_event(
            {"event": "db_status", "state": "saving", "label": saving_label}
        )
        background_tasks.add_task(
            _bg_set_active_book,
            session=session,
            user_id=session.user_id,
            book_id=book_id,
            chapter=chapter,
        )
        return {
            "ok": True,
            "queued": True,
            "book_id": book_id,
            "title": next_title,
            "chapter": chapter,
            "reading_mode": next_mode,
            "recap_summary": next_recap,
            "last_chatted_ago": next_last_ago,
        }


@router.post("/v1/samvaad/tools/log-reading-thought")
async def samvaad_tool_log_thought(
    background_tasks: BackgroundTasks,
    raw_body: bytes = Depends(verify_samvaad_webhook),
):
    payload = _parse_json_body(raw_body)
    args = _extract_tool_args(payload)
    session = resolve_session_from_payload(payload)

    with start_span(
        "samvaad.webhook.tool",
        attributes={
            "samvaad.tool": "log_reading_thought",
            "samvaad.call_id": _webhook_call_id(payload),
            "samvaad.session_bound": session is not None,
        },
    ):
        if session is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Active voice session not found for webhook.",
            )

        book_id = str(args.get("book_id") or (session.active_book_id or "")).strip()
        raw_text = str(
            args.get("raw_text")
            or args.get("thought")
            or args.get("note")
            or args.get("text")
            or args.get("content")
            or args.get("synthesized_note")
            or ""
        ).strip()
        if not book_id or not raw_text:
            trace_logger.warning(
                "samvaad log_reading_thought missing fields: top_keys=%s arg_keys=%s",
                sorted(payload.keys()),
                sorted(args.keys()),
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="book_id and raw_text are required",
            )
        chapter = _parse_positive_int(args.get("chapter")) or max(
            1, int(session.current_chapter or 1)
        )
        synth = (
            str(args.get("synthesized_note")).strip()
            if args.get("synthesized_note")
            else None
        )
        note_id = uuid4()

        await session.send_client_event(
            {"event": "db_status", "state": "saving", "label": f"Saving thought · Ch. {chapter}…"}
        )
        background_tasks.add_task(
            _bg_log_reading_thought,
            session=session,
            user_id=session.user_id,
            note_id=note_id,
            book_id=book_id,
            chapter=chapter,
            raw_text=raw_text,
            synthesized_note=synth,
        )
        return {
            "ok": True,
            "queued": True,
            "note_id": str(note_id),
            "book_id": book_id,
            "chapter": chapter,
        }


@router.post("/v1/samvaad/on-end")
async def samvaad_on_end(
    background_tasks: BackgroundTasks,
    raw_body: bytes = Depends(verify_samvaad_webhook),
):
    payload = _parse_json_body(raw_body)
    session = resolve_session_from_payload(payload)
    call_id = _webhook_call_id(payload)
    duration_sec = payload.get("duration_seconds") or payload.get("duration")
    detected_lang = payload.get("language") or payload.get("detected_language")
    raw_transcript = payload.get("transcript")

    transcript_turns: list[dict[str, str]] = []
    if session is not None and session.transcript_turns:
        transcript_turns = list(session.transcript_turns)
    elif isinstance(raw_transcript, list):
        for item in raw_transcript:
            if isinstance(item, dict) and item.get("text"):
                transcript_turns.append(
                    {
                        "role": str(item.get("role") or "user"),
                        "text": str(item.get("text") or ""),
                    }
                )
    elif isinstance(raw_transcript, str) and raw_transcript.strip():
        transcript_turns.append({"role": "user", "text": raw_transcript.strip()})

    with start_span(
        "samvaad.webhook.on_end",
        attributes={
            "samvaad.call_id": call_id,
            "samvaad.duration_sec": duration_sec,
            "samvaad.detected_lang": str(detected_lang or (session.detected_lang if session else "")),
            "samvaad.transcript_turn_count": len(transcript_turns),
            "samvaad.session_bound": session is not None,
        },
    ):
        if session is not None:
            if detected_lang and not session.detected_lang:
                session.detected_lang = str(detected_lang)
            mark_session_ended(session)
            background_tasks.add_task(
                _bg_finalize_call,
                session=session,
                user_id=session.user_id,
                book_id=session.active_book_id,
                book_title=session.active_book_title,
                chapter=session.current_chapter,
                preferred_language=session.preferred_language,
                transcript_turns=transcript_turns,
                existing_note_ids=list(session.logged_note_ids),
            )
        return {"ok": True, "queued": True, "turn_count": len(transcript_turns)}


# ─── Live Full-Duplex WebSocket Proxy ────────────────────────────────────────


async def _authenticate_ws(websocket: WebSocket) -> tuple[UUID, UUID | None]:
    """Authenticate WS via Authorization header or first JSON auth frame (never query token)."""
    auth_header = websocket.headers.get("authorization")
    token = _extract_bearer_token(auth_header)
    book_id_raw = websocket.headers.get("x-active-book-id") or websocket.query_params.get("book_id")
    requested_book_id: UUID | None = None
    if book_id_raw:
        try:
            requested_book_id = UUID(book_id_raw)
        except ValueError:
            requested_book_id = None

    if token:
        return _verify_jwt_token(token), requested_book_id

    # Fallback: expect first frame {"type": "auth", "token": "<jwt>", "active_book_id": "..."}
    raw_msg = await asyncio.wait_for(websocket.receive_text(), timeout=5.0)
    data = json.loads(raw_msg)
    if not isinstance(data, dict) or data.get("type") != "auth" or not data.get("token"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing auth frame",
        )
    if data.get("active_book_id"):
        try:
            requested_book_id = UUID(str(data["active_book_id"]))
        except ValueError:
            pass
    return _verify_jwt_token(str(data["token"])), requested_book_id


@router.websocket("/v1/voice/live")
async def voice_live_proxy(websocket: WebSocket):
    """Single-use full-duplex 16 kHz mono 16-bit PCM proxy to Sarvam Samvaad."""
    await websocket.accept()
    settings = get_settings()

    samvaad_key = settings.samvaad_api_key or settings.sarvam_api_key
    if not samvaad_key or not settings.samvaad_org_id or not settings.samvaad_workspace_id:
        await websocket.send_json(
            {
                "event": "error",
                "message": "Samvaad is not configured on the backend yet.",
            }
        )
        await websocket.close(code=1011)
        return

    try:
        user_id, requested_book_id = await _authenticate_ws(websocket)
    except Exception:  # noqa: BLE001
        await websocket.send_json({"event": "error", "message": "Authentication required."})
        await websocket.close(code=4401)
        return

    async with AsyncSessionLocal() as db:
        user_name, preferred_lang, shelf_books, active = await _preload_user_context(
            db, user_id, requested_book_id
        )

    session_id = uuid4().hex
    user_identifier = f"theia:{session_id}"
    session = LiveSamvaadSession(
        session_id=session_id,
        user_id=user_id,
        user_identifier=user_identifier,
        user_name=user_name,
        active_book_id=UUID(active["id"]) if active else None,
        active_book_title=active["title"] if active else None,
        active_book_author=active.get("author") if active else None,
        reading_mode=(active.get("reading_mode") if active else None) or "fiction",
        recap_summary=(active.get("recap_summary") if active else None) or "",
        last_chatted_ago=(active.get("last_chatted_ago") if active else None) or "never",
        current_chapter=active["current_chapter"] if active else None,
        preferred_language=preferred_lang,
        shelf_books=shelf_books,
        client_ws=websocket,
    )
    register_live_session(session)

    samvaad_lang = _LANG_CODE_TO_SAMVAAD.get(preferred_lang, SarvamToolLanguageName.ENGLISH)
    hotwords = [b["title"] for b in shelf_books[:15] if b.get("title")]

    config = InteractionConfig(
        user_identifier_type=UserIdentifierType.CUSTOM,
        user_identifier=user_identifier,
        org_id=settings.samvaad_org_id,
        workspace_id=settings.samvaad_workspace_id,
        app_id=settings.samvaad_app_id,
        version=settings.samvaad_app_version,
        interaction_type=InteractionType.CALL,
        sample_rate=SAMVAAD_SAMPLE_RATE,
        initial_language_name=samvaad_lang,
        speech_hotwords=hotwords or None,
        agent_variables={
            "session_id": session_id,
            "user_identifier": user_identifier,
            "user_name": user_name,
            "active_book_title": session.active_book_title or "",
            "current_chapter": session.current_chapter or 1,
            "shelf_titles": ", ".join(hotwords),
            "reading_mode": session.reading_mode,
            "recap_summary": session.recap_summary,
            "last_chatted_ago": session.last_chatted_ago,
        },
    )

    mic_chunks_in = 0
    mic_bytes_in = 0
    mic_chunk_bytes_first = 0
    mic_peak_int16 = 0
    mic_active_chunks = 0
    mic_agc = _AdaptiveMicAgc()
    agent_audio_chunks_out = 0
    agent_audio_sample_rate: int | None = None
    text_chunks_out = 0
    server_events_seen: list[str] = []
    client_diag: dict[str, Any] = {}

    def _inspect_and_normalize_pcm16(pcm: bytes) -> bytes:
        nonlocal mic_chunks_in, mic_bytes_in, mic_chunk_bytes_first, mic_peak_int16, mic_active_chunks
        mic_chunks_in += 1
        mic_bytes_in += len(pcm)
        if mic_chunk_bytes_first == 0:
            mic_chunk_bytes_first = len(pcm)
        out_pcm = mic_agc.process(pcm)
        n = len(out_pcm) // 2
        if n > 0:
            samples = struct.unpack(f"<{n}h", out_pcm[: n * 2])
            peak = max(abs(x) for x in samples)
            if peak > mic_peak_int16:
                mic_peak_int16 = peak
            if peak >= 1500:
                mic_active_chunks += 1
            if mic_chunks_in in (1, 25, 100, 250):
                trace_logger.info(
                    "samvaad mic chunk #%d bytes=%d peak=%d gain=%.2f active_chunks=%d",
                    mic_chunks_in,
                    len(out_pcm),
                    peak,
                    mic_agc.current_gain,
                    mic_active_chunks,
                )
        return out_pcm

    async def on_audio(audio_msg: ServerAudioChunkMsg) -> None:
        nonlocal agent_audio_chunks_out, agent_audio_sample_rate
        if not audio_msg.audio_base64:
            return
        agent_audio_chunks_out += 1
        # Samvaad v6 sends 16 kHz PCM16 bytes while occasionally tagging metadata as 8000 Hz.
        reported_sr = int(audio_msg.sample_rate) if audio_msg.sample_rate else SAMVAAD_SAMPLE_RATE
        effective_sr = SAMVAAD_SAMPLE_RATE if reported_sr == 8000 else reported_sr
        if agent_audio_sample_rate is None:
            agent_audio_sample_rate = effective_sr
        if agent_audio_chunks_out == 1:
            trace_logger.info(
                "samvaad agent first audio chunk b64_len=%d reported_sr=%s effective_sr=%s format=%s",
                len(audio_msg.audio_base64),
                audio_msg.sample_rate,
                effective_sr,
                audio_msg.format,
            )
        await session.send_client_event(
            {
                "event": "audio",
                "audio_base64": audio_msg.audio_base64,
                "sample_rate": effective_sr,
            }
        )

    async def on_transcript(msg: ServerTranscriptMsg) -> None:
        role_str = "user" if msg.role == Role.USER else "assistant"
        text = (msg.content or "").strip()
        trace_logger.info("samvaad transcript role=%s len=%d text=%r", role_str, len(text), text[:120])
        if not text:
            return
        session.transcript_turns.append({"role": role_str, "text": text})
        await session.send_client_event(
            {"event": "transcript", "role": role_str, "text": text}
        )

    async def on_text(msg: ServerTextMsgType) -> None:
        nonlocal text_chunks_out
        text = (getattr(msg, "text", None) or "").strip()
        text_chunks_out += 1
        trace_logger.info("samvaad text_msg type=%s text=%r", type(msg).__name__, text[:120])
        if not text:
            return
        await session.send_client_event(
            {"event": "transcript", "role": "assistant", "text": text, "partial": True}
        )

    async def on_event(event: ServerEventBase) -> None:
        ev_name = type(event).__name__
        if len(server_events_seen) < 20:
            server_events_seen.append(ev_name)
        trace_logger.info("samvaad server_event %s", ev_name)
        if isinstance(event, ServerInteractionConnectedEvent):
            if event.interaction_id:
                bind_interaction_id(session, event.interaction_id)
            if event.initial_language_name:
                session.detected_lang = str(event.initial_language_name)
            await session.send_client_event(
                {
                    "event": "connected",
                    "session_id": session_id,
                    "call_id": event.interaction_id,
                    "active_book": active,
                    "chapter": session.current_chapter,
                }
            )
        elif isinstance(event, ServerUserInterruptEvent):
            await session.send_client_event({"event": "interrupt"})
        elif isinstance(event, ServerInteractionEndEvent):
            await session.send_client_event({"event": "ended", "reason": "agent_ended"})

    agent = AsyncSamvaadAgent(
        api_key=SecretStr(samvaad_key),
        config=config,
        audio_callback=on_audio,
        text_callback=on_text,
        event_callback=on_event,
        transcript_callback=on_transcript,
    )

    started = time.perf_counter()
    end_reason = "unknown"
    with start_span(
        "samvaad.session",
        attributes={
            "user.id": str(user_id),
            "book.id": str(session.active_book_id) if session.active_book_id else "",
            "book.chapter": session.current_chapter,
            "samvaad.app_id": settings.samvaad_app_id,
            "samvaad.app_version": settings.samvaad_app_version,
        },
    ) as span:
        try:
            await agent.start()
            await agent.wait_for_connect(timeout=15.0)
            await session.send_client_event(
                {
                    "event": "ready",
                    "session_id": session_id,
                    "sample_rate": SAMVAAD_SAMPLE_RATE,
                    "active_book": active,
                    "chapter": session.current_chapter,
                }
            )

            deadline = time.monotonic() + settings.samvaad_max_session_seconds
            while time.monotonic() < deadline:
                if not agent.is_connected():
                    end_reason = "agent_disconnected"
                    break
                try:
                    message = await asyncio.wait_for(websocket.receive(), timeout=30.0)
                except TimeoutError:
                    await session.send_client_event({"event": "ping"})
                    continue

                if message.get("type") == "websocket.disconnect":
                    end_reason = "client_disconnect"
                    break

                pcm_bytes = message.get("bytes")
                if pcm_bytes is not None:
                    if not agent.is_connected():
                        end_reason = "agent_disconnected"
                        break
                    if len(pcm_bytes) > settings.samvaad_max_audio_chunk_bytes:
                        await session.send_client_event(
                            {"event": "error", "message": "Audio chunk exceeded size limit."}
                        )
                        continue
                    try:
                        await agent.send_audio(_inspect_and_normalize_pcm16(pcm_bytes))
                    except Exception as send_exc:
                        if "not connected" in str(send_exc).lower():
                            end_reason = "agent_disconnected"
                            break
                        raise
                    continue

                raw_text = message.get("text")
                if not raw_text:
                    continue
                try:
                    ctrl = json.loads(raw_text)
                except json.JSONDecodeError:
                    continue
                msg_type = ctrl.get("type")
                if msg_type == "audio" and isinstance(ctrl.get("audio_base64"), str):
                    if not agent.is_connected():
                        end_reason = "agent_disconnected"
                        break
                    decoded = base64.b64decode(ctrl["audio_base64"])
                    if len(decoded) <= settings.samvaad_max_audio_chunk_bytes:
                        try:
                            await agent.send_audio(_inspect_and_normalize_pcm16(decoded))
                        except Exception as send_exc:
                            if "not connected" in str(send_exc).lower():
                                end_reason = "agent_disconnected"
                                break
                            raise
                elif msg_type == "text" and isinstance(ctrl.get("text"), str):
                    if not agent.is_connected():
                        end_reason = "agent_disconnected"
                        break
                    try:
                        await agent.send_text(ctrl["text"])
                    except Exception as send_exc:
                        if "not connected" in str(send_exc).lower():
                            end_reason = "agent_disconnected"
                            break
                        raise
                elif msg_type == "client_diag" and isinstance(ctrl.get("diag"), dict):
                    client_diag.update(ctrl["diag"])
                    trace_logger.info("samvaad client_diag: %s", json.dumps(ctrl["diag"], default=str))
                elif msg_type == "end":
                    end_reason = f"client_end:{ctrl.get('reason') or 'unspecified'}"
                    break
                elif msg_type == "pong":
                    continue
            else:
                end_reason = "deadline"
        except WebSocketDisconnect:
            end_reason = "client_disconnect"
        except Exception as exc:  # noqa: BLE001
            if "not connected" in str(exc).lower():
                end_reason = "agent_disconnected"
            else:
                end_reason = f"error:{type(exc).__name__}"
                trace_logger.error("samvaad WS session error: %s: %s", type(exc).__name__, exc)
                set_span_attributes(span, {"samvaad.error": f"{type(exc).__name__}: {exc}"})
                await session.send_client_event(
                    {"event": "error", "message": "Voice session ended unexpectedly."}
                )
        finally:
            try:
                await agent.stop()
            except Exception:  # noqa: BLE001
                pass
            duration_ms = int((time.perf_counter() - started) * 1000)
            set_span_attributes(
                span,
                {
                    "samvaad.call_id": session.interaction_id or "",
                    "samvaad.detected_lang": session.detected_lang or "",
                    "samvaad.transcript_turns": len(session.transcript_turns),
                    "samvaad.text_chunks_out": text_chunks_out,
                    "samvaad.mic_chunks_in": mic_chunks_in,
                    "samvaad.mic_bytes_in": mic_bytes_in,
                    "samvaad.mic_chunk_bytes_first": mic_chunk_bytes_first,
                    "samvaad.mic_peak_int16": mic_peak_int16,
                    "samvaad.mic_active_chunks": mic_active_chunks,
                    "samvaad.agent_audio_chunks_out": agent_audio_chunks_out,
                    "samvaad.agent_audio_sample_rate": agent_audio_sample_rate,
                    "samvaad.server_events_seen": server_events_seen,
                    "samvaad.client_diag": client_diag,
                    "samvaad.tool_events": session.tool_events,
                    "samvaad.end_reason": end_reason,
                    "total.latency_ms": duration_ms,
                },
            )
            await session.send_client_event({"event": "ended", "reason": end_reason})
            mark_session_ended(session)
            try:
                await websocket.close()
            except Exception:  # noqa: BLE001
                pass
