"""Tests for dual Sarvam recommendation engine & sliding-window rate limiter."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.agents.recommender import (
    generate_onboarding_recommendations,
    generate_post_completion_recommendations,
)
from app.auth import create_access_token
from app.db import get_db
from app.main import app
from app.middleware.rate_limit import SlidingWindowRateLimiter, rate_limiter
from app.models import Book, User
from app.services.books import BookMetadata


@pytest.fixture(autouse=True)
def _reset_rate_limiter():
    rate_limiter.reset()
    yield
    rate_limiter.reset()


def _fake_llm_response(payload: dict) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(payload)))]
    )


def _make_user(lang: str = "bn-IN") -> User:
    return User(
        id=uuid4(),
        email="reader@example.com",
        display_name="Ritam",
        preferred_language=lang,
    )


def _scalar_result(values: list):
    res = MagicMock()
    scalars = MagicMock()
    scalars.all.return_value = values
    res.scalars.return_value = scalars
    res.scalar_one_or_none.return_value = values[0] if values else None
    res.all.return_value = values
    return res


@pytest.mark.asyncio
async def test_onboarding_recommendations_excludes_shelf_and_enriches_covers():
    user = _make_user("bn-IN")
    db = MagicMock()
    db.execute = AsyncMock(return_value=_scalar_result(["Pather Panchali"]))

    llm_payload = {
        "recommendations": [
            {
                "title": "Pather Panchali",
                "author": "Bibhutibhushan Bandyopadhyay",
                "genres": ["indian-classics"],
                "match_tag": "Duplicate",
                "reason": "Should be excluded because it is already on the shelf.",
            },
            {
                "title": "Gora",
                "author": "Rabindranath Tagore",
                "genres": ["indian-classics", "literary"],
                "match_tag": "Classic",
                "reason": "Sweeping identity and belief in colonial Calcutta.",
            },
            {
                "title": "Piranesi",
                "author": "Susanna Clarke",
                "genres": ["fantasy", "literary"],
                "match_tag": "Atmospheric",
                "reason": "Quiet wonder inside a labyrinth of tides.",
            },
        ]
    }

    async def _fake_lookup(title: str, author: str | None = None):
        return BookMetadata(
            title=title,
            author=author,
            cover_url=f"https://covers.openlibrary.org/b/id/{title.lower()}.jpg",
        )

    with (
        patch("app.agents.recommender.chat_completion", AsyncMock(return_value=_fake_llm_response(llm_payload))),
        patch("app.agents.recommender.lookup_book_metadata", side_effect=_fake_lookup),
    ):
        resp = await generate_onboarding_recommendations(
            db=db,
            user=user,
            genres=["indian-classics", "literary"],
            limit=4,
        )

    assert resp.case == "onboarding"
    assert resp.source == "sarvam_ai"
    titles = [item.title for item in resp.items]
    assert "Pather Panchali" not in titles
    assert titles == ["Gora", "Piranesi"]
    assert all(item.cover_url and item.cover_url.startswith("https://") for item in resp.items)


@pytest.mark.asyncio
async def test_onboarding_recommendations_falls_back_on_llm_error():
    user = _make_user("en-IN")
    db = MagicMock()
    db.execute = AsyncMock(return_value=_scalar_result(["Piranesi"]))

    with (
        patch("app.agents.recommender.chat_completion", AsyncMock(side_effect=RuntimeError("boom"))),
        patch("app.agents.recommender.lookup_book_metadata", AsyncMock(return_value=None)),
    ):
        resp = await generate_onboarding_recommendations(
            db=db,
            user=user,
            genres=["sci-fi"],
            limit=3,
        )

    assert resp.source == "fallback"
    assert len(resp.items) == 3
    assert all(i.title != "Piranesi" for i in resp.items)


@pytest.mark.asyncio
async def test_post_completion_recommendations_uses_notes_and_enforces_filters():
    user = _make_user("en-IN")
    book = Book(
        id=uuid4(),
        user_id=user.id,
        title="Pather Panchali",
        author="Bibhutibhushan Bandyopadhyay",
        status="finished",
        current_chapter=5,
        rating=5.0,
        subjects=["Indian Fiction", "Classics"],
    )

    note_row = SimpleNamespace(
        chapter=2,
        cleaned_note="Apu's childhood feels deeply visual and tender.",
        tags=["REACTION"],
    )
    trait_row = SimpleNamespace(category="reading_preference", trait="Loves sensory prose")

    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[
            _scalar_result([book]),  # target book query
            _scalar_result(["Pather Panchali"]),  # shelf titles
            _scalar_result([note_row]),  # included notes <= chapter
            _scalar_result([trait_row]),  # active user_memory traits
        ]
    )

    captured_sql: list[str] = []
    orig_execute = db.execute

    async def _capturing_execute(stmt):
        captured_sql.append(str(stmt))
        return await orig_execute(stmt)

    db.execute = _capturing_execute

    llm_mock = AsyncMock(
        return_value=_fake_llm_response(
            {
                "recommendations": [
                    {
                        "title": "A Fine Balance",
                        "author": "Rohinton Mistry",
                        "genres": ["indian-classics"],
                        "match_tag": "Deeply Human",
                        "reason": "Mirrors the tender visual detail you loved in Pather Panchali.",
                    }
                ]
            }
        )
    )

    with (
        patch("app.agents.recommender.chat_completion", llm_mock),
        patch("app.agents.recommender.lookup_book_metadata", AsyncMock(return_value=None)),
    ):
        resp = await generate_post_completion_recommendations(
            db=db,
            user=user,
            completed_book_id=book.id,
            genres=["literary"],
            limit=3,
        )

    assert resp.case == "post_completion"
    assert resp.source == "sarvam_ai"
    assert resp.items[0].title == "A Fine Balance"
    # Verify anti-spoiler & include_in_review filters are present in SQL
    notes_sql = captured_sql[2].lower()
    assert "include_in_review" in notes_sql
    assert "chapter <=" in notes_sql


def test_recommendations_routes_require_auth_and_return_payload():
    user = _make_user("bn-IN")
    token = create_access_token(user.id)

    db = MagicMock()
    db.get = AsyncMock(return_value=user)
    db.execute = AsyncMock(return_value=_scalar_result([]))

    async def _override_db():
        yield db

    app.dependency_overrides[get_db] = _override_db
    try:
        client = TestClient(app)
        unauth = client.post("/v1/recommendations/onboarding", json={"genres": ["literary"]})
        assert unauth.status_code in (401, 403)

        with (
            patch(
                "app.agents.recommender.chat_completion",
                AsyncMock(
                    return_value=_fake_llm_response(
                        {
                            "recommendations": [
                                {
                                    "title": "Gora",
                                    "author": "Rabindranath Tagore",
                                    "genres": ["indian-classics"],
                                    "match_tag": "Classic",
                                    "reason": "Timeless Bengali classic.",
                                }
                            ]
                        }
                    )
                ),
            ),
            patch("app.agents.recommender.lookup_book_metadata", AsyncMock(return_value=None)),
        ):
            res = client.post(
                "/v1/recommendations/onboarding",
                headers={"Authorization": f"Bearer {token}"},
                json={"genres": ["indian-classics"], "limit": 4},
            )
        assert res.status_code == 200
        data = res.json()
        assert data["source"] == "sarvam_ai"
        assert data["items"][0]["title"] == "Gora"
        assert "x-ratelimit-limit" in res.headers
        assert res.headers.get("permissions-policy") == "camera=(), geolocation=()"
    finally:
        app.dependency_overrides.clear()


def test_rate_limiter_enforces_429_and_exempts_samvaad():
    strict_limiter = SlidingWindowRateLimiter(
        limits={"health": (3, 60.0), "auth": (2, 60.0), "ai": (2, 60.0), "default": (5, 60.0)}
    )
    with patch("app.main.rate_limiter", strict_limiter):
        client = TestClient(app)
        # /health is now rate-limited against floods (generous limit in prod)
        assert client.get("/health").status_code == 200
        assert client.get("/health").status_code == 200
        assert client.get("/health").status_code == 200
        assert client.get("/health").status_code == 429

        # Spoofed leftmost X-Forwarded-For must NOT bypass auth rate limit
        r1 = client.post(
            "/v1/auth/login",
            json={"email": "a@b.com", "password": "wrong"},
            headers={"X-Forwarded-For": "1.1.1.1, 203.0.113.10"},
        )
        r2 = client.post(
            "/v1/auth/login",
            json={"email": "a@b.com", "password": "wrong"},
            headers={"X-Forwarded-For": "2.2.2.2, 203.0.113.10"},
        )
        r3 = client.post(
            "/v1/auth/login",
            json={"email": "a@b.com", "password": "wrong"},
            headers={"X-Forwarded-For": "3.3.3.3, 203.0.113.10"},
        )
        assert r1.status_code != 429
        assert r2.status_code != 429
        assert r3.status_code == 429
        assert "retry-after" in r3.headers
        assert r3.headers.get("x-content-type-options") == "nosniff"

        # /v1/samvaad/* webhooks are exempt from rate limiting (HMAC-verified)
        for _ in range(8):
            res = client.post("/v1/samvaad/on-end", json={})
            assert res.status_code != 429
