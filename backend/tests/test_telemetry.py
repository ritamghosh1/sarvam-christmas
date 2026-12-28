"""Unit tests for lightweight Postgres telemetry queue, redaction, and filtering."""

from __future__ import annotations

from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.middleware.rate_limit import SlidingWindowRateLimiter
from app.tracing import (
    drain_telemetry_queue_for_testing,
    enqueue_telemetry_event,
    flush_telemetry_events,
    start_span,
)


@pytest.fixture(autouse=True)
def _clean_telemetry_queue(monkeypatch):
    monkeypatch.setenv("TELEMETRY_DB_ENABLED", "true")
    get_settings.cache_clear()
    drain_telemetry_queue_for_testing()
    yield
    drain_telemetry_queue_for_testing()
    get_settings.cache_clear()


def test_span_enqueues_redacted_transcript_free_telemetry():
    uid = uuid4()
    bid = uuid4()
    with start_span(
        "samvaad.session",
        attributes={
            "user.id": str(uid),
            "book.id": str(bid),
            "sarvam_api_key": "sk-must-not-leak",
            "stt.raw_transcript": "SECRET USER AUDIO TRANSCRIPT",
            "memory.raw_vs_cleaned_diff": "--- raw\n+++ cleaned",
            "samvaad.detected_lang": "English",
            "samvaad.transcript_turns": 12,
        },
    ):
        pass

    rows = drain_telemetry_queue_for_testing()
    assert len(rows) == 1
    row = rows[0]
    assert row["event_type"] == "voice_session"
    assert row["name"] == "samvaad.session"
    assert row["status"] == "ok"
    assert row["user_id"] == uid
    assert row["book_id"] == bid
    assert row["meta"]["sarvam_api_key"] == "[REDACTED]"
    assert "stt.raw_transcript" not in row["meta"]
    assert "memory.raw_vs_cleaned_diff" not in row["meta"]
    assert row["meta"]["samvaad.detected_lang"] == "English"
    assert row["meta"]["samvaad.transcript_turns"] == 12


def test_middleware_skips_healthy_health_and_records_rate_limits():
    strict_limiter = SlidingWindowRateLimiter(
        limits={"health": (1, 60.0), "auth": (10, 60.0), "ai": (10, 60.0), "default": (10, 60.0)}
    )
    with patch("app.main.rate_limiter", strict_limiter):
        client = TestClient(app)
        assert client.get("/health").status_code == 200
        assert drain_telemetry_queue_for_testing() == []

        assert client.get("/health").status_code == 429
        rows = drain_telemetry_queue_for_testing()
        assert len(rows) == 1
        assert rows[0]["event_type"] == "rate_limit"
        assert rows[0]["status"] == "blocked"
        assert rows[0]["status_code"] == 429


def test_platform_detection_from_origin_and_explicit_header():
    client = TestClient(app)
    client.post(
        "/v1/auth/login",
        json={"email": "nope@example.com", "password": "x"},
        headers={"X-Client-Platform": "android"},
    )
    rows = drain_telemetry_queue_for_testing()
    assert any(r["platform"] == "android" and r["name"] == "POST /v1/auth/login" for r in rows)


@pytest.mark.asyncio
async def test_flush_telemetry_events_batches_and_handles_db_error():
    enqueue_telemetry_event(event_type="request", name="GET /v1/bootstrap", status_code=200)
    enqueue_telemetry_event(
        event_type="request",
        name="GET /v1/boom",
        status="error",
        status_code=500,
        error_message="x" * 600,
    )

    added: list = []

    class _FakeSession:
        def __init__(self):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def add_all(self, objs):
            added.extend(objs)

        async def commit(self):
            return None

    with patch("app.db.AsyncSessionLocal", MagicMock(return_value=_FakeSession())):
        count = await flush_telemetry_events()

    assert count == 2
    assert len(added) == 2
    assert len(added[1].error_message) == 300
    assert drain_telemetry_queue_for_testing() == []
