"""OpenTelemetry + OpenInference setup exporting spans to Arize Phoenix,
plus a lightweight structured console request/span tracer for local dev.

Root spans:  turn.capture, draft.generate, draft.revise, recap.generate
Child spans: stt.saaras, gate.prism, intake.agent, memory.router,
             drafter.outliner, drafter.writer, drafter.critic, tts.bulbul
"""

import asyncio
import json
import logging
import threading
import time
from collections import deque
from contextlib import nullcontext
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from app.config import BACKEND_DIR, get_settings

logger = logging.getLogger("theia.tracer")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(asctime)s | %(levelname)s | %(message)s", "%H:%M:%S"))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False

_tracer: Any = None
_recent_events: deque[dict[str, Any]] = deque(maxlen=100)
_LOG_FILE = BACKEND_DIR / "logs" / "events.jsonl"

_SENSITIVE_KEY_FRAGMENTS = ("api_key", "secret", "password", "token", "authorization", "signature")
_DROPPED_TELEMETRY_KEYS = (
    "raw_transcript",
    "raw_vs_cleaned_diff",
    "user_traits_json",
    "client_diag",
)
_MAX_TELEMETRY_QUEUE = 500
_MAX_ERROR_LEN = 300
_MAX_STRING_ATTR_LEN = 240
_FLUSH_BATCH_SIZE = 25

_telemetry_queue: deque[dict[str, Any]] = deque(maxlen=_MAX_TELEMETRY_QUEUE)
_telemetry_lock = threading.Lock()
_telemetry_task: asyncio.Task[None] | None = None
_telemetry_stop_event: asyncio.Event | None = None


def _parse_optional_uuid(value: Any) -> UUID | None:
    if isinstance(value, UUID):
        return value
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return UUID(value.strip())
    except ValueError:
        return None


def _sanitize_telemetry_meta(attrs: dict[str, Any]) -> dict[str, Any]:
    """Keep compact, redacted, transcript-free attributes safe for Postgres JSONB."""
    safe = redact_sensitive(attrs)
    cleaned: dict[str, Any] = {}
    for key, val in safe.items():
        if key in ("user.id", "book.id", "error", "total.latency_ms"):
            continue
        lower = str(key).lower()
        if any(frag in lower for frag in _DROPPED_TELEMETRY_KEYS):
            continue
        if isinstance(val, str):
            cleaned[str(key)] = val[:_MAX_STRING_ATTR_LEN]
        elif isinstance(val, (bool, int, float)) or val is None:
            cleaned[str(key)] = val
        elif isinstance(val, list):
            cleaned[str(key)] = [
                item[:120] if isinstance(item, str) else item
                for item in val[:20]
            ]
        else:
            cleaned[str(key)] = str(val)[:_MAX_STRING_ATTR_LEN]
    return cleaned


def enqueue_telemetry_event(
    *,
    event_type: str,
    name: str,
    status: str = "ok",
    latency_ms: int | None = None,
    user_id: UUID | str | None = None,
    book_id: UUID | str | None = None,
    platform: str | None = None,
    status_code: int | None = None,
    error_message: str | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    """Queue a compact telemetry row for async batch insert (zero request latency)."""
    if not get_settings().telemetry_db_enabled:
        return
    clean_err = error_message[:_MAX_ERROR_LEN] if isinstance(error_message, str) and error_message else None
    row = {
        "id": uuid4(),
        "event_type": event_type,
        "name": name[:160],
        "status": status if status in ("ok", "error", "blocked") else "ok",
        "latency_ms": int(latency_ms) if latency_ms is not None else None,
        "user_id": _parse_optional_uuid(user_id),
        "book_id": _parse_optional_uuid(book_id),
        "platform": platform[:32] if isinstance(platform, str) and platform else None,
        "status_code": int(status_code) if status_code is not None else None,
        "error_message": clean_err,
        "meta": _sanitize_telemetry_meta(meta or {}),
    }
    with _telemetry_lock:
        _telemetry_queue.append(row)


def drain_telemetry_queue_for_testing() -> list[dict[str, Any]]:
    with _telemetry_lock:
        items = list(_telemetry_queue)
        _telemetry_queue.clear()
        return items


async def flush_telemetry_events() -> int:
    """Flush queued telemetry rows to Postgres in a single best-effort batch insert."""
    with _telemetry_lock:
        if not _telemetry_queue:
            return 0
        batch: list[dict[str, Any]] = []
        while _telemetry_queue and len(batch) < _FLUSH_BATCH_SIZE:
            batch.append(_telemetry_queue.popleft())

    try:
        from app.db import AsyncSessionLocal
        from app.models import TelemetryEvent

        async with AsyncSessionLocal() as db:
            db.add_all([TelemetryEvent(**row) for row in batch])
            await db.commit()
        return len(batch)
    except Exception as exc:  # noqa: BLE001 - telemetry must never impact user requests
        logger.warning("Telemetry DB flush failed (%d rows dropped): %s", len(batch), type(exc).__name__)
        return 0


async def _telemetry_flush_loop(stop_event: asyncio.Event, interval_sec: float) -> None:
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=max(1.0, interval_sec))
        except TimeoutError:
            pass
        while True:
            flushed = await flush_telemetry_events()
            if flushed < _FLUSH_BATCH_SIZE:
                break


def start_telemetry_flusher() -> None:
    global _telemetry_task, _telemetry_stop_event
    settings = get_settings()
    if not settings.telemetry_db_enabled:
        return
    if _telemetry_task is not None and not _telemetry_task.done():
        return
    _telemetry_stop_event = asyncio.Event()
    _telemetry_task = asyncio.create_task(
        _telemetry_flush_loop(_telemetry_stop_event, settings.telemetry_flush_interval_sec)
    )


async def stop_telemetry_flusher() -> None:
    global _telemetry_task, _telemetry_stop_event
    if _telemetry_stop_event is not None:
        _telemetry_stop_event.set()
    if _telemetry_task is not None:
        try:
            await asyncio.wait_for(_telemetry_task, timeout=5.0)
        except Exception:  # noqa: BLE001
            _telemetry_task.cancel()
        _telemetry_task = None
        _telemetry_stop_event = None
    # Final best-effort drain on clean shutdown
    for _ in range(5):
        if await flush_telemetry_events() < _FLUSH_BATCH_SIZE:
            break


def redact_sensitive(value: Any, _key: str = "") -> Any:
    """Recursively scrub secrets/tokens so they never reach logs, events.jsonl, or Phoenix."""
    lower_key = _key.lower()
    if any(frag in lower_key for frag in _SENSITIVE_KEY_FRAGMENTS):
        return "[REDACTED]"
    if isinstance(value, dict):
        return {k: redact_sensitive(v, str(k)) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_sensitive(v, _key) for v in value]
    if isinstance(value, tuple):
        return tuple(redact_sensitive(v, _key) for v in value)
    if isinstance(value, str) and lower_key == "" and value.lower().startswith("bearer "):
        return "Bearer [REDACTED]"
    return value


def record_trace_event(event: dict[str, Any]) -> None:
    """Append a structured trace/request/client record to memory and backend/logs/events.jsonl."""
    payload = {
        "ts": datetime.now(UTC).isoformat(timespec="milliseconds"),
        **redact_sensitive(event),
    }
    _recent_events.appendleft(payload)
    try:
        _LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with _LOG_FILE.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, default=str) + "\n")
    except OSError:
        # Never break request handling if log file write fails
        pass


def get_recent_trace_events(limit: int = 50) -> list[dict[str, Any]]:
    """Return most recent trace/request events (newest first)."""
    return list(_recent_events)[: max(1, min(limit, 100))]


def _is_collector_reachable(endpoint: str, timeout: float = 0.2) -> bool:
    """Quick TCP probe so we don't spam OTLP retry errors when Phoenix isn't running."""
    import socket
    from urllib.parse import urlsplit

    parsed = urlsplit(endpoint)
    host = parsed.hostname
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    if not host:
        return False
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def init_tracing() -> None:
    """Initialize OTel tracer exporting to local Arize Phoenix if reachable."""
    global _tracer
    settings = get_settings()

    if not _is_collector_reachable(settings.phoenix_collector_endpoint):
        logger.info(
            "Phoenix not reachable at %s — using console + /v1/debug/traces only",
            settings.phoenix_collector_endpoint,
        )
        _tracer = None
        return

    try:
        from opentelemetry import trace
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import (
            OTLPSpanExporter,
        )
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor

        resource = Resource.create({"service.name": settings.otel_service_name})
        provider = TracerProvider(resource=resource)
        exporter = OTLPSpanExporter(endpoint=settings.phoenix_collector_endpoint)
        provider.add_span_processor(BatchSpanProcessor(exporter))
        trace.set_tracer_provider(provider)
        _tracer = trace.get_tracer(settings.otel_service_name)
        logger.info("Tracing initialized -> %s", settings.phoenix_collector_endpoint)
    except Exception as exc:  # noqa: BLE001, pragma: no cover - optional in M1 skeleton
        logger.warning("Arize Phoenix tracing not active yet: %s", exc)
        _tracer = None


def set_tracer_for_testing(tracer: Any) -> None:
    """Inject an OpenTelemetry tracer (e.g., backed by InMemorySpanExporter) in tests."""
    global _tracer
    _tracer = tracer


def _coerce_attr_value(value: Any) -> Any:
    if isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, dict):
        return json.dumps(value)
    if isinstance(value, (list, tuple)):
        if all(isinstance(item, (bool, int, float, str)) for item in value):
            return list(value)
        return json.dumps(value, default=str)
    return str(value)


def set_span_attributes(span: Any, attrs: dict[str, Any]) -> None:
    """Safely attach non-None attributes onto an active OpenTelemetry span."""
    if span is None or not hasattr(span, "set_attribute"):
        return
    for key, value in attrs.items():
        if value is None:
            continue
        span.set_attribute(key, _coerce_attr_value(value))


class _LoggedSpan:
    """Wraps an OTel span (or no-op) and logs duration + attributes cleanly."""

    def __init__(self, name: str, attributes: dict[str, Any] | None, inner: Any):
        self._name = name
        self._attrs = dict(attributes or {})
        self._inner = inner
        self._started = 0.0
        self._active_span: Any = None

    def set_attribute(self, key: str, value: Any) -> None:
        self._attrs[key] = value
        if self._active_span is not None and hasattr(self._active_span, "set_attribute"):
            self._active_span.set_attribute(key, _coerce_attr_value(value))

    def __enter__(self):
        self._started = time.perf_counter()
        self._active_span = self._inner.__enter__() if self._inner is not None else None
        logger.info(
            "SPAN start  %-18s attrs=%s",
            self._name,
            json.dumps(redact_sensitive(self._attrs), default=str),
        )
        return self

    def __exit__(self, exc_type, exc, tb):
        latency_ms = int((time.perf_counter() - self._started) * 1000)
        status = "error" if exc_type else "ok"
        if exc_type:
            self._attrs["error"] = f"{exc_type.__name__}: {exc}"
        safe_attrs = redact_sensitive(self._attrs)
        logger.info(
            "SPAN end    %-18s status=%s %dms attrs=%s",
            self._name,
            status,
            latency_ms,
            json.dumps(safe_attrs, default=str),
        )
        record_trace_event(
            {
                "kind": "span",
                "name": self._name,
                "status": status,
                "latency_ms": latency_ms,
                "attrs": safe_attrs,
            }
        )
        enqueue_telemetry_event(
            event_type="voice_session" if self._name == "samvaad.session" else "span",
            name=self._name,
            status=status,
            latency_ms=latency_ms,
            user_id=safe_attrs.get("user.id"),
            book_id=safe_attrs.get("book.id"),
            platform="backend",
            error_message=safe_attrs.get("error") if isinstance(safe_attrs.get("error"), str) else None,
            meta=safe_attrs,
        )
        if self._inner is not None:
            return self._inner.__exit__(exc_type, exc, tb)
        return False


def start_span(name: str, attributes: dict[str, Any] | None = None):
    coerced = (
        {k: _coerce_attr_value(v) for k, v in attributes.items() if v is not None}
        if attributes
        else {}
    )
    inner = _tracer.start_as_current_span(name, attributes=coerced) if _tracer is not None else nullcontext()
    return _LoggedSpan(name=name, attributes=coerced, inner=inner)
