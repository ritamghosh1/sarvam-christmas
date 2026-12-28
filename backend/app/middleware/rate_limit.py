"""In-memory sliding-window rate limiter for Theia REST endpoints.

Buckets:
- health:  /health                                   -> 60 req / 60s per IP
- auth:    /v1/auth/login, /v1/auth/register         -> 15 req / 60s per IP
- ai:      intake, drafts, recap, recommendations,
           sarvam/*                                  -> 30 req / 60s per user/IP
- default: all other /v1/* routes                    -> 120 req / 60s per user/IP

Exempt: OPTIONS CORS preflights and /v1/samvaad/* webhooks (already verified by
fail-closed HMAC/secret header so bursty live calls from Sarvam's shared IP are
never throttled).
"""

from __future__ import annotations

import logging
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass

import jwt
from fastapi import Request

from app.config import get_settings

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class RateLimitResult:
    allowed: bool
    bucket: str
    limit: int
    remaining: int
    retry_after_sec: int


BUCKET_LIMITS: dict[str, tuple[int, float]] = {
    "health": (60, 60.0),
    "auth": (15, 60.0),
    "telemetry": (30, 60.0),
    "ai": (30, 60.0),
    "default": (120, 60.0),
}

_MAX_TRACKED_KEYS = 2048


def classify_bucket(path: str) -> str | None:
    if path == "/health":
        return "health"
    if not path.startswith("/v1/"):
        return None
    # Samvaad webhooks are authenticated with fail-closed HMAC/secret header
    # and arrive from Sarvam's shared egress IP during active live calls.
    if path.startswith("/v1/samvaad/"):
        return None
    if path in ("/v1/auth/login", "/v1/auth/register"):
        return "auth"
    if path == "/v1/telemetry/events":
        return "telemetry"
    if (
        path == "/v1/intake/turn"
        or path.startswith(("/v1/recommendations/", "/v1/sarvam/"))
        or "/drafts" in path
        or path.endswith(("/recap", "/recap/audio"))
    ):
        return "ai"
    return "default"


def _extract_client_ip(request: Request) -> str:
    """Resolve client IP without trusting spoofable leftmost X-Forwarded-For values.

    Behind Cloud Run (`uvicorn --proxy-headers`), `request.client.host` is populated
    from the trusted proxy hop. If falling back to `X-Forwarded-For`, use the
    rightmost hop appended by the load balancer rather than the client-controlled prefix.
    """
    if request.client and request.client.host:
        host = request.client.host.strip()
        if host and host != "testclient":
            return host
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        hops = [h.strip() for h in forwarded.split(",") if h.strip()]
        if hops:
            return hops[-1]
    real_ip = request.headers.get("x-real-ip")
    if real_ip and real_ip.strip():
        return real_ip.strip()
    return request.client.host if request.client else "unknown"


def _extract_client_key(request: Request, bucket: str) -> str:
    # Auth, health, and anonymous telemetry endpoints are always keyed strictly by IP.
    if bucket not in ("auth", "health", "telemetry"):
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
            if token:
                try:
                    payload = jwt.decode(
                        token,
                        get_settings().jwt_secret,
                        algorithms=["HS256"],
                    )
                    sub = payload.get("sub")
                    if sub:
                        return f"user:{sub}"
                except Exception as exc:  # noqa: BLE001 - fall back to IP for invalid tokens
                    logger.debug("Rate limit JWT decode fallback to IP: %s", type(exc).__name__)
    return f"ip:{_extract_client_ip(request)}"


class SlidingWindowRateLimiter:
    def __init__(self, limits: dict[str, tuple[int, float]] | None = None) -> None:
        self._limits = limits or dict(BUCKET_LIMITS)
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()
        self.enabled: bool = True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()

    def _prune_stale_locked(self, now: float) -> None:
        stale_keys: list[tuple[str, str]] = []
        for k, q in self._hits.items():
            window_sec = self._limits[k[0]][1]
            cutoff = now - window_sec
            while q and q[0] <= cutoff:
                q.popleft()
            if not q:
                stale_keys.append(k)
        for k in stale_keys:
            self._hits.pop(k, None)

    def check(self, request: Request) -> RateLimitResult | None:
        if not self.enabled or request.method == "OPTIONS":
            return None
        bucket = classify_bucket(request.url.path)
        if bucket is None:
            return None

        limit, window_sec = self._limits[bucket]
        key = (bucket, _extract_client_key(request, bucket))
        now = time.monotonic()
        cutoff = now - window_sec

        with self._lock:
            if len(self._hits) > _MAX_TRACKED_KEYS:
                self._prune_stale_locked(now)
            q = self._hits[key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                oldest = q[0]
                retry_after = max(1, int(window_sec - (now - oldest)) + 1)
                return RateLimitResult(
                    allowed=False,
                    bucket=bucket,
                    limit=limit,
                    remaining=0,
                    retry_after_sec=retry_after,
                )
            q.append(now)
            remaining = max(0, limit - len(q))

        return RateLimitResult(
            allowed=True,
            bucket=bucket,
            limit=limit,
            remaining=remaining,
            retry_after_sec=0,
        )


rate_limiter = SlidingWindowRateLimiter()
