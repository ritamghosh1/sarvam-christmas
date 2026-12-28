"""Tests for M8: book reading modes, Prism classifier, recap reuse, and telemetry funnel."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.agents.book_mode import (
    build_recap_summary,
    format_last_chatted_ago,
    heuristic_reading_mode,
    normalize_reading_mode,
)
from app.auth import create_access_token
from app.main import app
from app.models import Book
from app.routes import samvaad as samvaad_mod
from app.tracing import drain_telemetry_queue_for_testing


@pytest.fixture(autouse=True)
def _clear_state():
    drain_telemetry_queue_for_testing()
    samvaad_mod.clear_sessions_for_testing()
    yield
    drain_telemetry_queue_for_testing()
    samvaad_mod.clear_sessions_for_testing()


def test_reading_mode_normalization_and_heuristic():
    assert normalize_reading_mode("paper") == "academic"
    assert normalize_reading_mode("History") == "nonfiction"
    assert normalize_reading_mode("novel") == "fiction"
    assert heuristic_reading_mode("Attention Is All You Need", subjects=["Research Paper"]) == "academic"
    assert heuristic_reading_mode("Sapiens", subjects=["History"]) == "nonfiction"
    assert heuristic_reading_mode("Piranesi", subjects=["Fantasy"]) == "fiction"


def test_format_last_chatted_ago():
    now = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)
    assert format_last_chatted_ago(None, now=now) == "never"
    assert format_last_chatted_ago(now - timedelta(minutes=20), now=now) == "just now"
    assert format_last_chatted_ago(now - timedelta(hours=5), now=now) == "earlier today"
    assert format_last_chatted_ago(now - timedelta(days=1, hours=2), now=now) == "yesterday"
    assert format_last_chatted_ago(now - timedelta(days=4), now=now) == "4 days ago"
    assert format_last_chatted_ago(now - timedelta(days=16), now=now) == "2 weeks ago"
    assert format_last_chatted_ago(now - timedelta(days=70), now=now) == "2 months ago"


@pytest.mark.asyncio
async def test_build_recap_summary_reuses_cached_and_blocks_future_spoilers():
    uid = uuid4()
    book = Book(
        id=uuid4(),
        user_id=uid,
        title="Dune",
        current_chapter=4,
        last_recap_text="Cached grounded summary up to ch 4.",
        last_recap_chapter=4,
    )
    db = MagicMock()
    db.execute = AsyncMock()

    summary = await build_recap_summary(db, uid, book)
    assert summary == "Cached grounded summary up to ch 4."
    db.execute.assert_not_awaited()

    # If cached recap is past current_chapter (e.g. user rolled chapter back), never leak it!
    book.current_chapter = 2
    from types import SimpleNamespace
    result_mock = MagicMock()
    scalars_mock = MagicMock()
    scalars_mock.all.return_value = [SimpleNamespace(chapter=1, cleaned_note="Early note from chapter one.")]
    result_mock.scalars.return_value = scalars_mock
    db.execute = AsyncMock(return_value=result_mock)

    fallback = await build_recap_summary(db, uid, book)
    assert "Cached grounded summary" not in fallback
    assert "Early note from chapter one." in fallback


def test_product_telemetry_endpoint_allowlist_and_jwt_only_user_id():
    client = TestClient(app)
    uid = uuid4()
    token = create_access_token(uid)

    # Rejects unknown event names
    bad = client.post(
        "/v1/telemetry/events",
        json={"events": [{"name": "not_a_real_event"}]},
    )
    assert bad.status_code == 422

    # Anonymous login page visit works without auth
    anon = client.post(
        "/v1/telemetry/events",
        json={
            "anon_id": "anon-abc",
            "platform": "web",
            "events": [
                {"name": "login_page_viewed", "meta": {"route": "/", "evil_key": "drop_me"}}
            ],
        },
    )
    assert anon.status_code == 202
    rows = drain_telemetry_queue_for_testing()
    prod = [r for r in rows if r["event_type"] == "product"]
    assert len(prod) == 1
    assert prod[0]["name"] == "login_page_viewed"
    assert prod[0]["user_id"] is None
    assert prod[0]["platform"] == "web"
    assert prod[0]["meta"]["anon_id"] == "anon-abc"
    assert "evil_key" not in prod[0]["meta"]

    # Authenticated feature event binds verified JWT sub
    authed = client.post(
        "/v1/telemetry/events",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "anon_id": "anon-abc",
            "platform": "android",
            "events": [{"name": "feature_live_opened"}],
        },
    )
    assert authed.status_code == 202
    rows = drain_telemetry_queue_for_testing()
    prod = [r for r in rows if r["event_type"] == "product"]
    assert prod[0]["user_id"] == uid
    assert prod[0]["platform"] == "android"
