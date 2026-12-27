"""Tests for upload limits, registration/auth hardening, and production safety guards."""

from __future__ import annotations

import io
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_db
from app.main import (
    _is_safe_http_url,
    _read_upload_with_limit,
    _validate_production_settings,
    app,
)


@pytest.fixture(autouse=True)
def _reset_settings_cache(monkeypatch):
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_read_upload_with_limit_rejects_oversized_audio():
    big_file = UploadFile(filename="huge.m4a", file=io.BytesIO(b"x" * 2048))
    with pytest.raises(HTTPException) as exc:
        await _read_upload_with_limit(big_file, max_bytes=1024)
    assert exc.value.status_code == 413


@pytest.mark.asyncio
async def test_read_upload_with_limit_allows_valid_audio():
    small_file = UploadFile(filename="ok.m4a", file=io.BytesIO(b"x" * 512))
    data = await _read_upload_with_limit(small_file, max_bytes=1024)
    assert len(data) == 512


def test_security_headers_present_on_health():
    client = TestClient(app)
    res = client.get("/health")
    assert res.status_code == 200
    assert res.headers.get("x-content-type-options") == "nosniff"
    assert res.headers.get("x-frame-options") == "DENY"
    assert res.headers.get("referrer-policy") == "no-referrer"


def test_register_blocked_when_allow_registration_false(monkeypatch):
    monkeypatch.setenv("ALLOW_REGISTRATION", "false")
    get_settings.cache_clear()
    client = TestClient(app)
    res = client.post(
        "/v1/auth/register",
        json={"email": "new@example.com", "password": "strong-password"},
    )
    assert res.status_code == 403


def test_register_requires_invite_code_when_configured(monkeypatch):
    monkeypatch.setenv("ALLOW_REGISTRATION", "true")
    monkeypatch.setenv("REGISTRATION_INVITE_CODE", "hackathon-invite-2026")
    get_settings.cache_clear()
    client = TestClient(app)

    res = client.post(
        "/v1/auth/register",
        json={"email": "new@example.com", "password": "strong-password"},
    )
    assert res.status_code == 403

    res_bad = client.post(
        "/v1/auth/register",
        json={
            "email": "new@example.com",
            "password": "strong-password",
            "invite_code": "wrong-code",
        },
    )
    assert res_bad.status_code == 403


def test_register_rejects_oversized_password_and_bad_email():
    client = TestClient(app)
    r1 = client.post(
        "/v1/auth/register",
        json={"email": "bad@example.com", "password": "a" * 200},
    )
    assert r1.status_code == 422

    r2 = client.post(
        "/v1/auth/register",
        json={"email": "not-an-email", "password": "valid-password"},
    )
    assert r2.status_code == 422


def test_login_equalizes_timing_when_user_missing():
    fake_db = MagicMock()
    execute_result = MagicMock()
    execute_result.scalar_one_or_none.return_value = None
    fake_db.execute = AsyncMock(return_value=execute_result)

    async def _override_db():
        yield fake_db

    app.dependency_overrides[get_db] = _override_db
    try:
        with patch("app.main.verify_password", return_value=False) as mock_verify:
            client = TestClient(app)
            res = client.post(
                "/v1/auth/login",
                json={"email": f"missing-{uuid4().hex[:6]}@example.com", "password": "guess"},
            )
            assert res.status_code == 401
            assert mock_verify.call_count == 1
    finally:
        app.dependency_overrides.clear()


def test_safe_http_url_rejects_dangerous_schemes():
    assert _is_safe_http_url("https://example.com/pic.png") is True
    assert _is_safe_http_url("http://example.com/pic.png") is True
    assert _is_safe_http_url("javascript:alert(1)") is False
    assert _is_safe_http_url("data:image/svg+xml,<svg/>") is False
    assert _is_safe_http_url("/relative/path") is False


def test_validate_production_settings_rejects_weak_jwt(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("JWT_SECRET", "short-weak-secret")
    get_settings.cache_clear()
    with pytest.raises(RuntimeError):
        _validate_production_settings()
