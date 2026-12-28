"""Book reading modes (`fiction` | `nonfiction` | `academic`), Prism classifier,
and zero-bloat recap/continuity context helpers.

Rule 3 compliance:
- `build_recap_summary()` strictly enforces `chapter <= current_chapter` and
  NEVER reads `books.blurb` or `user_memory`.
- `classify_reading_mode()` runs ONCE on `create_book` via `sarvam-prism`
  with a deterministic keyword fallback so books never break offline/tests.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import Book, BookMemory
from app.services.sarvam import MODELS, _parse_systemone_probabilities
from app.tracing import set_span_attributes, start_span

logger = logging.getLogger(__name__)

VALID_READING_MODES: tuple[str, ...] = ("fiction", "nonfiction", "academic")

_ACADEMIC_KEYWORDS = (
    "textbook",
    "paper",
    "journal",
    "arxiv",
    "ieee",
    "acm",
    "theorem",
    "calculus",
    "linear algebra",
    "quantum",
    "algorithm",
    "machine learning",
    "neural network",
    "cryptography",
    "compiler",
    "operating system",
    "thermodynamics",
    "molecular",
    "organic chemistry",
    "neuroscience",
    "economics",
    "introduction to ",
    "principles of ",
    "foundations of ",
    "handbook of ",
    "research",
    "dissertation",
    "thesis",
)

_NONFICTION_KEYWORDS = (
    "nonfiction",
    "non-fiction",
    "history",
    "biography",
    "autobiography",
    "memoir",
    "philosophy",
    "psychology",
    "science",
    "physics",
    "biology",
    "astronomy",
    "cosmology",
    "politics",
    "sociology",
    "business",
    "finance",
    "self-help",
    "essays",
    "sapiens",
    "atomic habits",
    "thinking, fast and slow",
    "brief history",
    "astrophysics",
    "meditations",
)

MODE_PROMPT_BLOCKS: dict[str, str] = {
    "fiction": (
        "Reading mode: FICTION. Act as a warm, observant, avid-reader friend.\n"
        "- STRICT ANTI-SPOILER LOCK: Never reveal, hint at, or invent plot details past the current chapter.\n"
        "- Focus on reactions, character impressions, theories, and favorite lines."
    ),
    "nonfiction": (
        "Reading mode: NONFICTION. Act as a curious, sharp study partner and clear explainer.\n"
        "- When the reader asks a factual or conceptual question, ANSWER it clearly using analogies "
        "and general knowledge — clearly distinguishing general background from what the reader said the book claims.\n"
        "- Save distilled takeaways, mental models, critiques, analogies, and open questions via `log_reading_thought`."
    ),
    "academic": (
        "Reading mode: ACADEMIC / RESEARCH PAPER. Act as a calm, rigorous Socratic tutor and research companion.\n"
        "- Break down concepts, methods, assumptions, and equations step-by-step in clear language.\n"
        "- Gently check understanding or pose a clarifying question when helpful — never interrogate every turn.\n"
        "- Treat `chapter` as the section/chapter number. Save definitions, claims, methods, limitations, "
        "and open questions via `log_reading_thought`."
    ),
}


def normalize_reading_mode(value: str | None) -> str | None:
    if not value:
        return None
    cleaned = value.strip().lower()
    if cleaned in ("fiction", "novel", "story", "fantasy", "sci-fi", "literature"):
        return "fiction"
    if cleaned in ("nonfiction", "non-fiction", "history", "biography", "memoir", "essay"):
        return "nonfiction"
    if cleaned in ("academic", "paper", "textbook", "research", "technical", "study"):
        return "academic"
    return None


def heuristic_reading_mode(
    title: str,
    author: str | None = None,
    subjects: list[str] | None = None,
    hint_text: str | None = None,
) -> str:
    """Fast deterministic fallback when Sarvam Prism is unavailable."""
    blob = " ".join(
        part
        for part in (
            title or "",
            author or "",
            " ".join(subjects or []),
            hint_text or "",
        )
        if part
    ).lower()
    if any(kw in blob for kw in _ACADEMIC_KEYWORDS):
        return "academic"
    if any(kw in blob for kw in _NONFICTION_KEYWORDS):
        return "nonfiction"
    return "fiction"


async def classify_reading_mode(
    title: str,
    author: str | None = None,
    subjects: list[str] | None = None,
    hint_text: str | None = None,
    explicit_mode: str | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> str:
    """Classify a newly added book into `fiction` | `nonfiction` | `academic` via `sarvam-prism`."""
    normalized = normalize_reading_mode(explicit_mode)
    if normalized is not None:
        return normalized

    fallback = heuristic_reading_mode(title, author, subjects, hint_text)
    settings = get_settings()
    if not settings.sarvam_api_key:
        return fallback

    parts = [f"Title: {title.strip()}"]
    if author:
        parts.append(f"Author: {author.strip()}")
    if subjects:
        parts.append(f"Subjects: {', '.join(subjects[:8])}")
    if hint_text:
        parts.append(f"Reader context: {hint_text.strip()[:200]}")
    state = " | ".join(parts)

    endpoint = f"{settings.sarvam_base_url.rstrip('/')}/systemone"
    body: dict[str, Any] = {
        "model": MODELS["gate"],
        "state": state,
        "questions": {
            "mode": {
                "type": "choice",
                "instructions": "Classify what kind of reading material this is so the companion adopts the right persona.",
                "criteria": {
                    "fiction": "Novels, short stories, fantasy, sci-fi, poetry, literary fiction, plays, comics.",
                    "nonfiction": "General nonfiction, science popularizers, history, biographies, memoirs, philosophy, essays, self-help.",
                    "academic": "Textbooks, research papers, technical documentation, coursework, math/CS/engineering/medical reference books.",
                },
            }
        },
    }
    headers = {
        "api-subscription-key": settings.sarvam_api_key,
        "Authorization": f"Bearer {settings.sarvam_api_key}",
        "Content-Type": "application/json",
    }

    with start_span("classify.reading_mode") as span:
        try:
            owns_client = http_client is None
            client = http_client or httpx.AsyncClient(timeout=8.0)
            try:
                resp = await client.post(endpoint, json=body, headers=headers)
                resp.raise_for_status()
                probs = _parse_systemone_probabilities(resp.json())
            finally:
                if owns_client:
                    await client.aclose()

            best_label = max(
                VALID_READING_MODES,
                key=lambda m: float(probs.get(m, 0.0)),
            )
            best_score = float(probs.get(best_label, 0.0))
            chosen = best_label if best_score > 0.0 else fallback
            set_span_attributes(
                span,
                {
                    "book.reading_mode": chosen,
                    "prism.score": round(best_score, 4),
                    "classify.source": "sarvam_prism" if best_score > 0.0 else "fallback",
                },
            )
            return chosen
        except Exception as exc:  # noqa: BLE001 - safe fallback to heuristic
            logger.warning("Prism reading_mode classifier failed (%s); using heuristic=%s", exc, fallback)
            set_span_attributes(
                span,
                {"book.reading_mode": fallback, "classify.source": "fallback"},
            )
            return fallback


def format_last_chatted_ago(last_chatted_at: datetime | None, now: datetime | None = None) -> str:
    """Human-readable gap since the reader last discussed this book."""
    if last_chatted_at is None:
        return "never"
    ref = now or datetime.now(UTC)
    dt = last_chatted_at if last_chatted_at.tzinfo is not None else last_chatted_at.replace(tzinfo=UTC)
    delta_sec = max(0.0, (ref - dt).total_seconds())
    hours = delta_sec / 3600.0
    days = int(delta_sec // 86400)
    if hours < 1:
        return "just now"
    if hours < 24:
        return "earlier today"
    if days == 1:
        return "yesterday"
    if days < 14:
        return f"{days} days ago"
    weeks = max(2, days // 7)
    if days < 60:
        return f"{weeks} weeks ago"
    months = max(2, days // 30)
    return f"{months} months ago"


async def build_recap_summary(
    db: AsyncSession,
    user_id: UUID,
    book: Book,
    *,
    max_chars: int = 600,
) -> str:
    """Return compact chapter-locked recap summary for live/text continuity.

    Reuses `book.last_recap_text` when `last_recap_chapter <= current_chapter`
    (zero extra LLM calls). Falls back to the latest 3 cleaned notes if no
    recap has been generated yet. Never touches `books.blurb` or raw transcripts.
    """
    cached = (getattr(book, "last_recap_text", None) or "").strip()
    cached_ch = getattr(book, "last_recap_chapter", None)
    if cached and cached_ch is not None and int(cached_ch) <= int(book.current_chapter):
        return cached[:max_chars].strip()

    notes = (
        await db.execute(
            select(BookMemory)
            .where(
                BookMemory.book_id == book.id,
                BookMemory.user_id == user_id,
                BookMemory.chapter <= book.current_chapter,
            )
            .order_by(BookMemory.created_at.desc())
            .limit(3)
        )
    ).scalars().all()
    if not notes:
        return ""
    lines = [
        f"Ch. {n.chapter}: {str(n.cleaned_note).strip()[:110]}"
        for n in reversed(notes)
        if getattr(n, "cleaned_note", None) and str(n.cleaned_note).strip()
    ]
    return " | ".join(lines)[:max_chars].strip()
