import base64
import hmac
import ipaddress
import jwt
import re
import time
from contextlib import asynccontextmanager
from urllib.parse import urlsplit
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.drafter import generate_draft as run_generate_draft
from app.agents.drafter import revise_draft as run_revise_draft
from app.agents.drafter import suggest_book_rating as run_suggest_book_rating
from app.agents.intake import run_intake_turn
from app.agents.memory import (
    normalize_tags,
    reembed_note_background,
    run_memory_router_background,
)
from app.agents.recap import RECAP_CACHE_DIR, generate_audio_recap, get_recap_cache_path
from app.agents.recommender import (
    generate_onboarding_recommendations,
    generate_post_completion_recommendations,
)
from app.auth import (
    create_access_token,
    get_current_user_id,
    hash_password,
    verify_password,
)
from app.config import get_settings
from app.db import get_db
from app.middleware.rate_limit import rate_limiter
from app.models import Book, BookMemory, DraftVersion, User, UserMemory
from app.routes.samvaad import router as samvaad_router
from app.schemas import (
    ActivityLogOut,
    AuthResponse,
    BookMemoryOut,
    BookMemoryPatch,
    BookOut,
    BookPatch,
    BootstrapResponse,
    DevLoginRequest,
    DevLoginResponse,
    DraftVersionOut,
    GenerateDraftRequest,
    IdentifyLanguageRequest,
    IdentifyLanguageResponse,
    IntakeTurnResponse,
    LeaderboardOut,
    LoginRequest,
    LogSessionRequest,
    LogShareRequest,
    NextRecommendationsRequest,
    OnboardingRecommendationsRequest,
    RecapResponse,
    RecommendationsResponse,
    RegisterRequest,
    ReviseDraftRequest,
    SuggestRatingOut,
    TelemetryBatchRequest,
    TrackerGoalPatch,
    TrackerSummaryOut,
    TranslateRequest,
    TranslateResponse,
    TransliterateRequest,
    TransliterateResponse,
    UserMemoryOut,
    UserProfileOut,
    UserProfilePatch,
)
from app.services.sarvam import (
    SARVAM_LANGUAGES,
    default_voice_for_language,
    identify_language,
    synthesize_speech,
    transcribe_audio,
    translate_text,
    transliterate_text,
    tts_lang_for_preference,
)
from app.services.tracker import get_leaderboard, get_tracker_summary, record_activity
from app.tracing import (
    enqueue_telemetry_event,
    get_recent_trace_events,
    init_tracing,
    record_trace_event,
    set_span_attributes,
    start_span,
    start_telemetry_flusher,
    stop_telemetry_flusher,
)
from app.tracing import logger as trace_logger

settings = get_settings()
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_DUMMY_PASSWORD_HASH = hash_password("timing-equalizer-never-matches-user")
_AUDIO_READ_CHUNK_BYTES = 64 * 1024


def _validate_production_settings() -> None:
    current = get_settings()
    if current.app_env == "production" and (
        not current.jwt_secret
        or current.jwt_secret == "change-me-in-production"
        or len(current.jwt_secret) < 32
    ):
        raise RuntimeError(
            "JWT_SECRET must be a strong random secret (>= 32 chars) when APP_ENV=production."
        )


async def _read_upload_with_limit(upload: UploadFile, max_bytes: int) -> bytes:
    """Read UploadFile in chunks so oversized payloads fail with 413 before OOMing the container."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(_AUDIO_READ_CHUNK_BYTES)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Audio upload exceeds maximum allowed size ({max_bytes // (1024 * 1024)} MB).",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def _is_safe_http_url(url: str) -> bool:
    parsed = urlsplit(url.strip())
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


@asynccontextmanager
async def lifespan(_: FastAPI):
    _validate_production_settings()
    init_tracing()
    start_telemetry_flusher()
    try:
        yield
    finally:
        await stop_telemetry_flusher()


_is_prod = settings.app_env == "production"
app = FastAPI(
    title="Theia API",
    description="Voice-first reading companion and grounded book review studio.",
    version="0.1.0",
    lifespan=lifespan,
    docs_url=None if _is_prod else "/docs",
    redoc_url=None if _is_prod else "/redoc",
    openapi_url=None if _is_prod else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(samvaad_router)


_PROXY_HEADERS = ("cf-connecting-ip", "x-forwarded-for", "x-real-ip", "forwarded")


def _require_dev_direct_access(request: Request, endpoint_name: str) -> None:
    """Block dev-only / debug endpoints behind public tunnels (cloudflared/proxies)."""
    current = get_settings()
    if current.app_env != "development":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"{endpoint_name} is only enabled when APP_ENV=development",
        )
    if current.allow_public_dev_endpoints:
        return
    if any(request.headers.get(h) for h in _PROXY_HEADERS):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"{endpoint_name} is blocked over public tunnels.",
        )
    client_host = request.client.host if request.client else ""
    if client_host == "testclient":
        return
    try:
        ip = ipaddress.ip_address(client_host)
        if ip.is_loopback or ip.is_private:
            return
    except ValueError:
        pass
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"{endpoint_name} is restricted to local/LAN access.",
    )


def _cors_headers_for_request(request: Request) -> dict[str, str]:
    origin = request.headers.get("origin")
    if origin and origin in settings.cors_origin_list:
        return {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Credentials": "true",
        }
    return {}


def _detect_client_platform(request: Request) -> str:
    explicit = (request.headers.get("x-client-platform") or "").strip().lower()
    if explicit in ("android", "ios", "web", "backend"):
        return explicit
    if request.headers.get("origin"):
        return "web"
    ua = (request.headers.get("user-agent") or "").lower()
    if "android" in ua or "okhttp" in ua:
        return "android"
    if "iphone" in ua or "ipad" in ua or "darwin" in ua or "cfnetwork" in ua:
        return "ios"
    return "backend"


def _extract_telemetry_user_id(request: Request) -> str | None:
    auth_header = request.headers.get("authorization") or ""
    if not auth_header.lower().startswith("bearer "):
        return None
    token = auth_header[7:].strip()
    if not token:
        return None
    try:
        payload = jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"])
        sub = payload.get("sub")
        return str(sub) if sub else None
    except Exception:  # noqa: BLE001
        return None


@app.middleware("http")
async def request_trace_middleware(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID") or uuid4().hex[:8]
    started = time.perf_counter()
    client_ip = request.client.host if request.client else "unknown"
    path = request.url.path
    query = f"?{request.url.query}" if request.url.query else ""
    skip_log = path == "/v1/debug/traces"
    client_platform = _detect_client_platform(request)
    telemetry_user_id = _extract_telemetry_user_id(request)

    if not skip_log:
        trace_logger.info(
            "REQ  [%s] --> %s %s%s from %s",
            request_id,
            request.method,
            path,
            query,
            client_ip,
        )

    limit_result = rate_limiter.check(request)
    if limit_result is not None and not limit_result.allowed:
        latency_ms = int((time.perf_counter() - started) * 1000)
        enqueue_telemetry_event(
            event_type="rate_limit",
            name=f"{request.method} {path}",
            status="blocked",
            latency_ms=latency_ms,
            user_id=telemetry_user_id,
            platform=client_platform,
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            meta={"bucket": limit_result.bucket, "limit": limit_result.limit},
        )
        headers = {
            "X-Request-ID": request_id,
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            "Permissions-Policy": "camera=(), geolocation=()",
            "Retry-After": str(limit_result.retry_after_sec),
            "X-RateLimit-Limit": str(limit_result.limit),
            "X-RateLimit-Remaining": "0",
            **_cors_headers_for_request(request),
        }
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            content={"detail": "Rate limit exceeded. Please try again shortly."},
            headers=headers,
        )

    try:
        response = await call_next(request)
    except Exception as exc:  # noqa: BLE001 - return JSON with CORS headers on unhandled errors
        latency_ms = int((time.perf_counter() - started) * 1000)
        trace_logger.error(
            "REQ  [%s] <-- 500 %s %s (%dms) error=%s: %s",
            request_id,
            request.method,
            path,
            latency_ms,
            type(exc).__name__,
            exc,
        )
        record_trace_event(
            {
                "kind": "http",
                "request_id": request_id,
                "method": request.method,
                "path": path,
                "status_code": 500,
                "latency_ms": latency_ms,
                "client_ip": client_ip,
                "error": f"{type(exc).__name__}: {exc}",
            }
        )
        enqueue_telemetry_event(
            event_type="request",
            name=f"{request.method} {path}",
            status="error",
            latency_ms=latency_ms,
            user_id=telemetry_user_id,
            platform=client_platform,
            status_code=500,
            error_message=f"{type(exc).__name__}: {exc}",
            meta={"request_id": request_id},
        )
        headers = {
            "X-Request-ID": request_id,
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            "Permissions-Policy": "camera=(), geolocation=()",
            **_cors_headers_for_request(request),
        }
        safe_detail = (
            f"Internal server error: {type(exc).__name__}: {exc}"
            if get_settings().app_env == "development"
            else "Internal server error"
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": safe_detail},
            headers=headers,
        )

    latency_ms = int((time.perf_counter() - started) * 1000)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), geolocation=()"
    if limit_result is not None:
        response.headers["X-RateLimit-Limit"] = str(limit_result.limit)
        response.headers["X-RateLimit-Remaining"] = str(limit_result.remaining)
    if not skip_log:
        trace_logger.info(
            "REQ  [%s] <-- %s %s %s (%dms)",
            request_id,
            response.status_code,
            request.method,
            path,
            latency_ms,
        )
        record_trace_event(
            {
                "kind": "http",
                "request_id": request_id,
                "method": request.method,
                "path": path,
                "status_code": response.status_code,
                "latency_ms": latency_ms,
                "client_ip": client_ip,
            }
        )
        # Skip noisy OPTIONS preflights and healthy /health 200 probes
        if request.method != "OPTIONS" and not (path == "/health" and response.status_code < 400):
            enqueue_telemetry_event(
                event_type="request",
                name=f"{request.method} {path}",
                status="error" if response.status_code >= 400 else "ok",
                latency_ms=latency_ms,
                user_id=telemetry_user_id,
                platform=client_platform,
                status_code=response.status_code,
                meta={"request_id": request_id},
            )
    return response


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": settings.otel_service_name, "env": settings.app_env}


@app.get("/v1/debug/traces")
async def debug_traces(request: Request, limit: int = 50) -> dict[str, object]:
    """Dev-only ring buffer of recent HTTP requests and agent/AI spans."""
    _require_dev_direct_access(request, "debug/traces")
    return {"count": len(get_recent_trace_events(limit)), "events": get_recent_trace_events(limit)}


@app.post("/v1/debug/client-log")
async def debug_client_log(request: Request) -> dict[str, str]:
    """Dev-only endpoint so client-side JS errors appear in server terminal & traces."""
    _require_dev_direct_access(request, "debug/client-log")
    payload = await request.json()
    level = str(payload.get("level", "error")).upper()
    source = str(payload.get("source", "mobile"))
    message = str(payload.get("message", ""))
    extra = payload.get("extra")
    trace_logger.error("CLIENT [%s] %s: %s extra=%s", level, source, message, extra)
    record_trace_event(
        {
            "kind": "client",
            "level": level.lower(),
            "source": source,
            "message": message,
            "extra": extra,
            "client_ip": request.client.host if request.client else "unknown",
        }
    )
    return {"status": "logged"}


def _parse_optional_uuid(raw: str | None) -> UUID | None:
    if not raw or not raw.strip():
        return None
    try:
        return UUID(raw.strip())
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid UUID header value: {raw}",
        ) from exc


@app.post("/v1/auth/dev-login", response_model=DevLoginResponse)
async def dev_login(
    body: DevLoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Development-only login returning an HS256 Bearer JWT with `sub = <user_uuid>`."""
    _require_dev_direct_access(request, "dev-login")

    normalized_email = body.email.strip().lower()
    user = (
        await db.execute(select(User).where(User.email == normalized_email))
    ).scalar_one_or_none()
    if user is None:
        user = User(
            id=uuid5(NAMESPACE_URL, f"theia-dev:{normalized_email}"),
            email=normalized_email,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)

    token = create_access_token(user.id)
    return DevLoginResponse(access_token=token, user_id=user.id)


@app.post("/v1/auth/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(
    body: RegisterRequest,
    request: Request,
    x_invite_code: str | None = Header(default=None, alias="X-Invite-Code"),
    db: AsyncSession = Depends(get_db),
):
    """Create a new reader account with preferred Sarvam language & matching voice."""
    current = get_settings()
    if not current.allow_registration:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="New account registration is currently disabled.",
        )
    expected_invite = (current.registration_invite_code or "").strip()
    if expected_invite:
        supplied_invite = (body.invite_code or x_invite_code or "").strip()
        if not supplied_invite or not hmac.compare_digest(supplied_invite, expected_invite):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="A valid invite code is required to register.",
            )

    normalized_email = body.email.strip().lower()
    if not _EMAIL_RE.match(normalized_email):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter a valid email address.",
        )

    existing = (
        await db.execute(select(User).where(User.email == normalized_email))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists. Please sign in.",
        )

    pref_lang = body.preferred_language.strip() if body.preferred_language else "en-IN"
    if pref_lang not in SARVAM_LANGUAGES:
        pref_lang = "en-IN"
    pref_voice = (body.preferred_voice or "").strip() or default_voice_for_language(pref_lang)

    user = User(
        id=uuid4(),
        email=normalized_email,
        password_hash=hash_password(body.password),
        display_name=(body.display_name or "").strip() or None,
        preferred_language=pref_lang,
        preferred_voice=pref_voice,
        auto_speak_replies=True,
    )
    db.add(user)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists. Please sign in.",
        ) from exc
    await db.refresh(user)

    profile = await _build_user_profile(db, user.id)
    assert profile is not None
    token = create_access_token(user.id)
    anon_id = (request.headers.get("x-anon-id") or "").strip()[:64]
    enqueue_telemetry_event(
        event_type="product",
        name="register_succeeded",
        status="ok",
        user_id=user.id,
        platform=_detect_client_platform(request),
        meta={"anon_id": anon_id} if anon_id else {},
    )
    return AuthResponse(access_token=token, user_id=user.id, user=profile)


@app.post("/v1/auth/login", response_model=AuthResponse)
async def login(
    body: LoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Authenticate an existing reader with email & password."""
    anon_id = (request.headers.get("x-anon-id") or "").strip()[:64]
    platform = _detect_client_platform(request)
    normalized_email = body.email.strip().lower()
    user = (
        await db.execute(select(User).where(User.email == normalized_email))
    ).scalar_one_or_none()
    # Always run PBKDF2 to equalize response timing and prevent email enumeration
    candidate_hash = user.password_hash if (user is not None and user.password_hash) else _DUMMY_PASSWORD_HASH
    password_ok = verify_password(body.password, candidate_hash)
    if user is None or not user.password_hash or not password_ok:
        enqueue_telemetry_event(
            event_type="product",
            name="login_failed",
            status="error",
            platform=platform,
            status_code=status.HTTP_401_UNAUTHORIZED,
            meta={"anon_id": anon_id} if anon_id else {},
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    profile = await _build_user_profile(db, user.id)
    assert profile is not None
    token = create_access_token(user.id)
    enqueue_telemetry_event(
        event_type="product",
        name="login_succeeded",
        status="ok",
        user_id=user.id,
        platform=platform,
        meta={"anon_id": anon_id} if anon_id else {},
    )
    return AuthResponse(access_token=token, user_id=user.id, user=profile)


@app.post("/v1/telemetry/events", status_code=status.HTTP_202_ACCEPTED)
async def ingest_product_telemetry(
    body: TelemetryBatchRequest,
    request: Request,
):
    """Accept allowlisted batched funnel & feature events (anonymous pre-login safe).

    Derives `user_id` strictly from verified Bearer JWT when present — never trusts
    client-supplied user IDs. Rate-limited per IP (30 req / 60s).
    """
    verified_user_id = _extract_telemetry_user_id(request)
    platform = body.platform or _detect_client_platform(request)
    anon_id = (body.anon_id or request.headers.get("x-anon-id") or "").strip()[:64]

    for ev in body.events:
        meta: dict[str, Any] = {}
        if anon_id:
            meta["anon_id"] = anon_id
        for k, v in (ev.meta or {}).items():
            key = str(k)[:48]
            if key in ("route", "mode", "source", "platform_target", "step"):
                meta[key] = v[:120] if isinstance(v, str) else v
        enqueue_telemetry_event(
            event_type="product",
            name=ev.name,
            status="ok",
            user_id=verified_user_id,
            book_id=ev.book_id,
            platform=platform,
            meta=meta,
        )
    return {"ok": True, "accepted": len(body.events)}


def _tts_lang_for_preference(pref: str | None) -> str:
    return tts_lang_for_preference(pref)


async def _build_user_profile(db: AsyncSession, user_id: UUID) -> UserProfileOut | None:
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None:
        return None
    books_read = int(
        (
            await db.execute(
                select(func.count(Book.id)).where(
                    Book.user_id == user_id, Book.status == "finished"
                )
            )
        ).scalar_one()
        or 0
    )
    books_reading = int(
        (
            await db.execute(
                select(func.count(Book.id)).where(
                    Book.user_id == user_id, Book.status == "reading"
                )
            )
        ).scalar_one()
        or 0
    )
    notes_count = int(
        (
            await db.execute(
                select(func.count(BookMemory.id)).where(BookMemory.user_id == user_id)
            )
        ).scalar_one()
        or 0
    )
    return UserProfileOut(
        id=user.id,
        email=user.email,
        display_name=getattr(user, "display_name", None),
        avatar_url=getattr(user, "avatar_url", None),
        bio=getattr(user, "bio", None),
        location=getattr(user, "location", None),
        preferred_language=getattr(user, "preferred_language", None) or "en-IN",
        preferred_voice=getattr(user, "preferred_voice", None) or "ishita_enhi_companion",
        auto_speak_replies=bool(getattr(user, "auto_speak_replies", True)),
        daily_goal_minutes=int(getattr(user, "daily_goal_minutes", 15) or 15),
        current_streak=int(getattr(user, "current_streak", 0) or 0),
        longest_streak=int(getattr(user, "longest_streak", 0) or 0),
        total_points=int(getattr(user, "total_points", 0) or 0),
        languages_used=list(getattr(user, "languages_used", None) or []),
        books_read=books_read,
        books_reading=books_reading,
        notes_count=notes_count,
        created_at=getattr(user, "created_at", None),
    )


async def _maybe_synthesize_reply(
    text: str,
    *,
    speaker: str,
    language_code: str,
    enabled: bool,
) -> str | None:
    if not enabled or not text.strip():
        return None
    try:
        tts = await synthesize_speech(
            text=text.strip()[:450],
            note_count=0,
            speaker=speaker,
            language_code=_tts_lang_for_preference(language_code),
        )
        return base64.b64encode(tts.audio_bytes).decode("ascii") if tts.audio_bytes else None
    except Exception as exc:  # noqa: BLE001 - TTS reply is best-effort
        trace_logger.warning("Reply TTS skipped (%s: %s)", type(exc).__name__, exc)
        return None


@app.get("/v1/profile", response_model=UserProfileOut)
async def get_profile(
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Fetch authenticated user's profile, reading stats, and voice/language preferences."""
    profile = await _build_user_profile(db, user_id)
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return profile


@app.patch("/v1/profile", response_model=UserProfileOut)
async def patch_profile(
    body: UserProfilePatch,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Update authenticated user's profile and voice/language preferences."""
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    updates = body.model_dump(exclude_unset=True)
    if "avatar_url" in updates and updates["avatar_url"]:
        if not _is_safe_http_url(updates["avatar_url"]):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="avatar_url must use http:// or https://.",
            )
    for field_name, value in updates.items():
        setattr(user, field_name, value)
    await db.commit()
    profile = await _build_user_profile(db, user_id)
    assert profile is not None
    return profile


@app.get("/v1/bootstrap", response_model=BootstrapResponse)
async def bootstrap(
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Full user state hydration for fresh installs / reinstall recovery."""
    books = (
        await db.execute(
            select(Book).where(Book.user_id == user_id).order_by(Book.updated_at.desc())
        )
    ).scalars().all()

    # Rule 3 (Anti-Spoiler Lock): filter book_memory strictly to chapter <= current_chapter
    notes = (
        await db.execute(
            select(BookMemory)
            .join(Book, Book.id == BookMemory.book_id)
            .where(
                BookMemory.user_id == user_id,
                Book.user_id == user_id,
                BookMemory.chapter <= Book.current_chapter,
            )
            .order_by(BookMemory.chapter.asc(), BookMemory.created_at.asc())
        )
    ).scalars().all()

    user_memories = (
        await db.execute(
            select(UserMemory)
            .where(UserMemory.user_id == user_id, UserMemory.active.is_(True))
            .order_by(UserMemory.updated_at.desc())
        )
    ).scalars().all()

    drafts = (
        await db.execute(
            select(DraftVersion)
            .join(Book, Book.id == DraftVersion.book_id)
            .where(Book.user_id == user_id)
            .order_by(DraftVersion.version.desc())
        )
    ).scalars().all()

    profile = await _build_user_profile(db, user_id)
    return BootstrapResponse(
        user_id=user_id,
        user=profile,
        books=[BookOut.model_validate(b) for b in books],
        book_memory=[BookMemoryOut.model_validate(n) for n in notes],
        user_memory=[UserMemoryOut.model_validate(m) for m in user_memories],
        draft_versions=[DraftVersionOut.model_validate(d) for d in drafts],
    )


@app.post("/v1/intake/turn", response_model=IntakeTurnResponse)
async def intake_turn(
    background_tasks: BackgroundTasks,
    text: str | None = Form(default=None),
    audio: UploadFile | None = File(default=None),
    active_book_id: UUID | None = Form(default=None),
    note_id: UUID | None = Form(default=None),
    language_code: str | None = Form(default=None),
    speak_reply: bool | None = Form(default=None),
    history: str | None = Form(default=None),
    turns_since_last_followup: int | None = Form(default=None),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Multipart audio (saaras:v4) or text -> Intake Agent + Prism Gate + async Memory Router."""
    if (text is None or not text.strip()) and audio is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide either `text` or an `audio` file.",
        )

    user_row = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    pref_lang = (language_code or getattr(user_row, "preferred_language", None) or "en-IN").strip()
    pref_voice = getattr(user_row, "preferred_voice", None) or "ishita_enhi_companion"
    should_speak = (
        bool(speak_reply)
        if speak_reply is not None
        else bool(getattr(user_row, "auto_speak_replies", True))
    )

    effective_note_id = note_id or _parse_optional_uuid(idempotency_key)
    started = time.perf_counter()

    with start_span(
        "turn.capture",
        attributes={
            "user.id": str(user_id),
            "book.id": str(active_book_id) if active_book_id else "",
        },
    ) as root_span:
        detected_lang: str | None = None
        utterance = (text or "").strip()

        if audio is not None:
            audio_bytes = await _read_upload_with_limit(
                audio, get_settings().max_audio_upload_bytes
            )
            if not audio_bytes:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Uploaded audio file is empty.",
                )
            try:
                stt = await transcribe_audio(
                    audio_bytes=audio_bytes,
                    filename=audio.filename or "recording.m4a",
                    content_type=audio.content_type or "audio/m4a",
                    language_code=pref_lang,
                )
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=str(exc),
                ) from exc
            except Exception as exc:
                trace_logger.error("STT failed: %s: %s", type(exc).__name__, exc)
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"Speech transcription failed: {exc}",
                ) from exc
            detected_lang = stt.detected_lang
            utterance = stt.transcript or utterance

        if not utterance:
            # Conversational fallback instead of a harsh 422 crash
            retry_reply = "I didn't quite catch that. Mind saying it again, or typing a quick line?"
            reply_audio = await _maybe_synthesize_reply(
                retry_reply,
                speaker=pref_voice,
                language_code=pref_lang,
                enabled=should_speak,
            )
            set_span_attributes(
                root_span,
                {
                    "stt.empty_fallback": True,
                    "total.latency_ms": int((time.perf_counter() - started) * 1000),
                },
            )
            return IntakeTurnResponse(
                active_book=None,
                chapter=None,
                reply_text=retry_reply,
                reply_audio_base64=reply_audio,
                transcript=None,
                optional_followup_question=None,
                created_note_id=None,
                detected_lang=detected_lang,
                gate_decision="log_only",
                updates=[],
            )

        parsed_history: list[dict[str, str]] = []
        if history:
            try:
                import json as _json

                raw_hist = _json.loads(history)
                if isinstance(raw_hist, list):
                    for item in raw_hist[-6:]:
                        if isinstance(item, dict) and item.get("role") in ("user", "assistant"):
                            parsed_history.append(
                                {
                                    "role": str(item["role"]),
                                    "text": str(item.get("text") or ""),
                                }
                            )
            except Exception:  # noqa: BLE001 - ignore malformed history JSON from client
                parsed_history = []

        recent_context_str = "\n".join(
            f"{m['role'].capitalize()}: {m['text']}"
            for m in parsed_history
            if m["text"].strip()
        )

        if audio is None and pref_lang == "unknown" and utterance:
            try:
                lid = await identify_language(utterance)
                detected_lang = lid.get("language_code") or None
            except Exception as exc:  # noqa: BLE001 - best-effort LID for typed text
                trace_logger.debug("LID skipped for typed intake: %s", exc)

        result = await run_intake_turn(
            db=db,
            user_id=user_id,
            utterance=utterance,
            active_book_id=active_book_id,
            detected_lang=detected_lang,
            preferred_language=pref_lang,
            idempotency_note_id=effective_note_id,
            history=parsed_history or None,
            turns_since_last_followup=turns_since_last_followup,
        )

        if result.created_note_id is not None:
            try:
                await record_activity(
                    db=db,
                    user_id=user_id,
                    activity_type="thought",
                    book_id=result.active_book.id if result.active_book else active_book_id,
                    language_code=result.detected_lang or detected_lang or pref_lang,
                )
            except Exception as exc:  # noqa: BLE001 - never block note capture on tracker write
                trace_logger.warning("Tracker thought record skipped: %s", exc)

            background_tasks.add_task(
                run_memory_router_background,
                note_id=result.created_note_id,
                user_id=user_id,
                book_title=result.active_book.title if result.active_book else None,
                recent_context=recent_context_str or None,
                preferred_language=pref_lang,
            )

        if should_speak and audio is not None:
            result.reply_audio_base64 = await _maybe_synthesize_reply(
                result.reply_text,
                speaker=pref_voice,
                language_code=pref_lang if pref_lang != "unknown" else (detected_lang or "en-IN"),
                enabled=True,
            )

        total_latency_ms = int((time.perf_counter() - started) * 1000)
        set_span_attributes(
            root_span,
            {
                "book.id": str(result.active_book.id) if result.active_book else "",
                "book.chapter": result.chapter,
                "total.latency_ms": total_latency_ms,
            },
        )
        return result


@app.patch("/v1/books/{book_id}", response_model=BookOut)
async def patch_book(
    book_id: UUID,
    body: BookPatch,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Quick-fix escape hatch for title/author/chapter/status/rating/posted."""
    book = (
        await db.execute(
            select(Book).where(Book.id == book_id, Book.user_id == user_id)
        )
    ).scalar_one_or_none()
    if book is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Book not found",
        )

    prev_status = book.status
    updates = body.model_dump(exclude_unset=True)
    for field_name, value in updates.items():
        setattr(book, field_name, value)

    await db.commit()
    await db.refresh(book)

    if prev_status != "finished" and book.status == "finished":
        try:
            await record_activity(
                db=db,
                user_id=user_id,
                activity_type="book_finished",
                book_id=book.id,
            )
        except Exception as exc:  # noqa: BLE001
            trace_logger.warning("Tracker book_finished record skipped: %s", exc)

    return BookOut.model_validate(book)


@app.delete("/v1/books/{book_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_book(
    book_id: UUID,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Permanently delete a book, its notes, drafts, and cached recap audio."""
    book = (
        await db.execute(
            select(Book).where(Book.id == book_id, Book.user_id == user_id)
        )
    ).scalar_one_or_none()
    if book is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Book not found",
        )

    await db.execute(delete(DraftVersion).where(DraftVersion.book_id == book.id))
    await db.execute(
        delete(BookMemory).where(
            BookMemory.book_id == book.id,
            BookMemory.user_id == user_id,
        )
    )
    await db.delete(book)
    await db.commit()

    try:
        if RECAP_CACHE_DIR.exists():
            for mp3 in RECAP_CACHE_DIR.glob(f"{user_id}_{book.id}_*.mp3"):
                mp3.unlink(missing_ok=True)
    except OSError:
        pass

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.get("/v1/books/{book_id}/notes", response_model=list[BookMemoryOut])
async def list_book_notes(
    book_id: UUID,
    max_chapter: int | None = None,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """List book_memory cards strictly filtered by chapter <= current_chapter."""
    book = (
        await db.execute(
            select(Book).where(Book.id == book_id, Book.user_id == user_id)
        )
    ).scalar_one_or_none()
    if book is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Book not found",
        )

    # Rule 3 (Anti-Spoiler Lock): never return chapters beyond book.current_chapter
    effective_max = (
        min(book.current_chapter, max_chapter)
        if max_chapter is not None
        else book.current_chapter
    )
    notes = (
        await db.execute(
            select(BookMemory)
            .where(
                BookMemory.book_id == book.id,
                BookMemory.user_id == user_id,
                BookMemory.chapter <= effective_max,
            )
            .order_by(BookMemory.chapter.asc(), BookMemory.created_at.asc())
        )
    ).scalars().all()
    return [BookMemoryOut.model_validate(n) for n in notes]


@app.patch("/v1/notes/{note_id}", response_model=BookMemoryOut)
async def patch_note(
    note_id: UUID,
    body: BookMemoryPatch,
    background_tasks: BackgroundTasks,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Update cleaned_note, include_in_review, pinned, drop_followup_qa, tags, or ai_followup_a."""
    note = (
        await db.execute(
            select(BookMemory).where(BookMemory.id == note_id, BookMemory.user_id == user_id)
        )
    ).scalar_one_or_none()
    if note is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Note not found",
        )

    updates = body.model_dump(exclude_unset=True)
    cleaned_changed = False
    if "cleaned_note" in updates and updates["cleaned_note"] is not None:
        new_cleaned = updates["cleaned_note"].strip()
        if new_cleaned != note.cleaned_note:
            note.cleaned_note = new_cleaned
            cleaned_changed = True
    if "tags" in updates and updates["tags"] is not None:
        note.tags = normalize_tags(updates["tags"])
    for field_name in ("include_in_review", "pinned", "drop_followup_qa", "ai_followup_a"):
        if field_name in updates:
            setattr(note, field_name, updates[field_name])

    await db.commit()
    await db.refresh(note)

    if cleaned_changed and note.cleaned_note:
        background_tasks.add_task(reembed_note_background, note_id=note.id, user_id=user_id)

    return BookMemoryOut.model_validate(note)


@app.delete("/v1/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(
    note_id: UUID,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Permanently delete a single reading thought belonging to the authenticated user."""
    note = (
        await db.execute(
            select(BookMemory).where(
                BookMemory.id == note_id,
                BookMemory.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if note is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Note not found",
        )

    await db.delete(note)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.post("/v1/books/{book_id}/recap", response_model=RecapResponse)
async def generate_recap(
    book_id: UUID,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Generate user-grounded recap script + bulbul:v4-flash MP3."""
    started = time.perf_counter()
    with start_span(
        "recap.generate",
        attributes={"user.id": str(user_id), "book.id": str(book_id)},
    ) as root_span:
        try:
            user_row = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
            result = await generate_audio_recap(
                db=db,
                user_id=user_id,
                book_id=book_id,
                speaker=getattr(user_row, "preferred_voice", None) or "ishita_enhi_companion",
                language_code=_tts_lang_for_preference(
                    getattr(user_row, "preferred_language", None)
                ),
            )
        except LookupError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

        set_span_attributes(
            root_span,
            {
                "book.chapter": result.up_to_chapter,
                "total.latency_ms": int((time.perf_counter() - started) * 1000),
            },
        )
        return result


@app.get("/v1/books/{book_id}/recap/audio")
async def get_recap_audio(
    book_id: UUID,
    up_to_chapter: int | None = None,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Stream the cached MP3 recap for the authenticated user."""
    book = (
        await db.execute(select(Book).where(Book.id == book_id, Book.user_id == user_id))
    ).scalar_one_or_none()
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Book not found")

    chapter = up_to_chapter if up_to_chapter is not None else book.current_chapter
    cache_path = get_recap_cache_path(user_id, book.id, min(chapter, book.current_chapter))
    if not cache_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Recap audio not generated yet for this chapter.",
        )
    return FileResponse(cache_path, media_type="audio/mpeg", filename=cache_path.name)


@app.post("/v1/books/{book_id}/drafts", response_model=DraftVersionOut)
async def generate_draft(
    book_id: UUID,
    body: GenerateDraftRequest,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Run 3-agent drafting team (Outliner -> Writer -> Grounding Critic) -> vN."""
    started = time.perf_counter()
    with start_span(
        "draft.generate",
        attributes={"user.id": str(user_id), "book.id": str(book_id)},
    ) as root_span:
        try:
            result = await run_generate_draft(
                db=db,
                user_id=user_id,
                book_id=book_id,
                platform=body.platform,
                review_mode=body.review_mode,
            )
        except LookupError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

        try:
            await record_activity(
                db=db,
                user_id=user_id,
                activity_type="review_drafted",
                book_id=book_id,
                platform=body.platform,
            )
        except Exception as exc:  # noqa: BLE001
            trace_logger.warning("Tracker review_drafted record skipped: %s", exc)

        book_row = (
            await db.execute(select(Book.current_chapter).where(Book.id == book_id))
        ).scalar_one_or_none()
        set_span_attributes(
            root_span,
            {
                "book.chapter": book_row,
                "total.latency_ms": int((time.perf_counter() - started) * 1000),
            },
        )
        return result


@app.post("/v1/books/{book_id}/drafts/revise", response_model=DraftVersionOut)
async def revise_draft(
    book_id: UUID,
    body: ReviseDraftRequest,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Apply user paragraph/global comment -> creates vN+1."""
    started = time.perf_counter()
    with start_span(
        "draft.revise",
        attributes={"user.id": str(user_id), "book.id": str(book_id)},
    ) as root_span:
        try:
            result = await run_revise_draft(
                db=db,
                user_id=user_id,
                book_id=book_id,
                comment=body.comment,
                target_paragraph_id=body.target_paragraph_id,
                platform=body.platform,
                review_mode=body.review_mode,
            )
        except LookupError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

        book_row = (
            await db.execute(select(Book.current_chapter).where(Book.id == book_id))
        ).scalar_one_or_none()
        set_span_attributes(
            root_span,
            {
                "book.chapter": book_row,
                "total.latency_ms": int((time.perf_counter() - started) * 1000),
            },
        )
        return result


@app.get("/v1/memory/user", response_model=list[UserMemoryOut])
async def list_user_memory(
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Inspect active cross-book taste/voice traits."""
    traits = (
        await db.execute(
            select(UserMemory)
            .where(UserMemory.user_id == user_id, UserMemory.active.is_(True))
            .order_by(UserMemory.updated_at.desc())
        )
    ).scalars().all()
    return [UserMemoryOut.model_validate(t) for t in traits]


@app.delete("/v1/memory/user/{trait_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user_memory(
    trait_id: UUID,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Soft-delete/deactivate a cross-book taste trait."""
    trait = (
        await db.execute(
            select(UserMemory).where(UserMemory.id == trait_id, UserMemory.user_id == user_id)
        )
    ).scalar_one_or_none()
    if trait is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User memory trait not found",
        )
    trait.active = False
    await db.commit()


# ---------------------------------------------------------------------------
# M6: AI Grounded Rating, Tracker, Leaderboard & Sarvam Text Intelligence APIs
# ---------------------------------------------------------------------------


@app.post("/v1/books/{book_id}/suggest-rating", response_model=SuggestRatingOut)
async def suggest_rating(
    book_id: UUID,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Generate a grounded 0.5–5.0 star rating strictly from the reader's staged notes."""
    try:
        data = await run_suggest_book_rating(db=db, user_id=user_id, book_id=book_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    return SuggestRatingOut(**data)


@app.get("/v1/tracker/me", response_model=TrackerSummaryOut)
async def tracker_me(
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Fetch authenticated reader's streak, daily goal, points breakdown & recent activity."""
    try:
        data = await get_tracker_summary(db=db, user_id=user_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return TrackerSummaryOut(**data)


@app.patch("/v1/tracker/goal", response_model=UserProfileOut)
async def tracker_update_goal(
    body: TrackerGoalPatch,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Update the reader's daily reading goal (minutes)."""
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    user.daily_goal_minutes = body.daily_goal_minutes
    await db.commit()
    profile = await _build_user_profile(db, user_id)
    assert profile is not None
    return profile


@app.post("/v1/tracker/session", response_model=ActivityLogOut)
async def tracker_log_session(
    body: LogSessionRequest,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Log a timed reading session (awards +5 pts for sessions >= 5 min + daily streak)."""
    if body.book_id is not None:
        book = (
            await db.execute(
                select(Book).where(Book.id == body.book_id, Book.user_id == user_id)
            )
        ).scalar_one_or_none()
        if book is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Book not found")
    log = await record_activity(
        db=db,
        user_id=user_id,
        activity_type="reading_session",
        book_id=body.book_id,
        minutes=body.minutes,
    )
    return ActivityLogOut(
        id=log.id,
        activity_type=log.activity_type,
        book_id=log.book_id,
        platform=log.platform,
        language_code=log.language_code,
        minutes=log.minutes,
        points=log.points,
        created_at=log.created_at,
    )


@app.post("/v1/tracker/share", response_model=ActivityLogOut)
async def tracker_log_share(
    body: LogShareRequest,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Record a social share (X/Twitter, Letterboxd, LinkedIn) — +4 pts, max 5/day IST."""
    if body.book_id is not None:
        book = (
            await db.execute(
                select(Book).where(Book.id == body.book_id, Book.user_id == user_id)
            )
        ).scalar_one_or_none()
        if book is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Book not found")
        book.posted = True
        await db.commit()
    log = await record_activity(
        db=db,
        user_id=user_id,
        activity_type="review_shared",
        book_id=body.book_id,
        platform=body.platform,
    )
    return ActivityLogOut(
        id=log.id,
        activity_type=log.activity_type,
        book_id=log.book_id,
        platform=log.platform,
        language_code=log.language_code,
        minutes=log.minutes,
        points=log.points,
        created_at=log.created_at,
    )


@app.get("/v1/leaderboard", response_model=LeaderboardOut)
async def leaderboard(
    limit: int = 25,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Return global reader leaderboard ranked by points DESC, created_at ASC."""
    data = await get_leaderboard(db=db, current_user_id=user_id, limit=limit)
    return LeaderboardOut(**data)


@app.post("/v1/sarvam/translate", response_model=TranslateResponse)
async def sarvam_translate(
    body: TranslateRequest,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    """Translate text across Indian languages using Sarvam `text.translate`."""
    try:
        res = await translate_text(
            body.text,
            source_language_code=body.source_language_code,
            target_language_code=body.target_language_code,
            mode=body.mode,
            output_script=body.output_script,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
    except Exception as exc:
        trace_logger.error("Sarvam translate failed: %s: %s", type(exc).__name__, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Translation failed: {exc}",
        ) from exc

    try:
        await record_activity(
            db=db,
            user_id=user_id,
            activity_type="translation",
            language_code=body.target_language_code,
        )
    except Exception as exc:  # noqa: BLE001
        trace_logger.warning("Tracker translation record skipped: %s", exc)

    return TranslateResponse(**res)


@app.post("/v1/sarvam/transliterate", response_model=TransliterateResponse)
async def sarvam_transliterate(
    body: TransliterateRequest,
    user_id: UUID = Depends(get_current_user_id),
):
    """Transliterate text between Roman and Indic scripts using Sarvam `text.transliterate`."""
    _ = user_id
    try:
        res = await transliterate_text(
            body.text,
            source_language_code=body.source_language_code,
            target_language_code=body.target_language_code,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
    except Exception as exc:
        trace_logger.error("Sarvam transliterate failed: %s: %s", type(exc).__name__, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Transliteration failed: {exc}",
        ) from exc
    return TransliterateResponse(**res)


@app.post("/v1/sarvam/identify-language", response_model=IdentifyLanguageResponse)
async def sarvam_identify_language(
    body: IdentifyLanguageRequest,
    user_id: UUID = Depends(get_current_user_id),
):
    """Identify Indian language & script code using Sarvam `text.identify_language`."""
    _ = user_id
    try:
        res = await identify_language(body.text)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
    except Exception as exc:
        trace_logger.error("Sarvam identify_language failed: %s: %s", type(exc).__name__, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Language detection failed: {exc}",
        ) from exc
    return IdentifyLanguageResponse(**res)


@app.post("/v1/recommendations/onboarding", response_model=RecommendationsResponse)
async def recommendations_onboarding(
    body: OnboardingRecommendationsRequest,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
) -> RecommendationsResponse:
    """Case 1: Sarvam-powered post-signup genre & language recommendations."""
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return await generate_onboarding_recommendations(
        db=db,
        user=user,
        genres=body.genres,
        limit=body.limit,
    )


@app.post("/v1/recommendations/next", response_model=RecommendationsResponse)
async def recommendations_next(
    body: NextRecommendationsRequest,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
) -> RecommendationsResponse:
    """Case 2: Sarvam-powered next-read recommendations grounded in completed book & taste."""
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return await generate_post_completion_recommendations(
        db=db,
        user=user,
        completed_book_id=body.completed_book_id,
        genres=body.genres,
        limit=body.limit,
    )
