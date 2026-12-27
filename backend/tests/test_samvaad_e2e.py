"""Unit, webhook security, prompt-grounding, and opt-in live tests for Samvaad."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.routes import samvaad as samvaad_mod
from app.tracing import redact_sensitive

TEST_WEBHOOK_SECRET = "test-webhook-secret-32-bytes-hex-0000000000000000"


def _sign_hmac(secret: str, body: bytes, timestamp: str, *, fmt: str = "hex") -> str:
    digest = hmac.new(secret.encode("utf-8"), f"{timestamp}.".encode("utf-8") + body, hashlib.sha256).digest()
    if fmt == "b64":
        return f"v1,{base64.b64encode(digest).decode('ascii')}"
    return digest.hex()


@pytest.fixture(autouse=True)
def _reset_sessions(monkeypatch):
    samvaad_mod.clear_sessions_for_testing()
    monkeypatch.setenv("SAMVAAD_WEBHOOK_SECRET", TEST_WEBHOOK_SECRET)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ALLOW_PUBLIC_DEV_ENDPOINTS", "false")
    get_settings.cache_clear()
    yield
    samvaad_mod.clear_sessions_for_testing()
    get_settings.cache_clear()


def test_redact_sensitive_scrubs_secrets():
    raw = {
        "sarvam_api_key": "sk-secret-123",
        "nested": {"webhook_secret": "abc", "authorization": "Bearer xyz", "safe": "hello"},
        "list": [{"password": "pw", "ok": 42}],
    }
    cleaned = redact_sensitive(raw)
    assert cleaned["sarvam_api_key"] == "[REDACTED]"
    assert cleaned["nested"]["webhook_secret"] == "[REDACTED]"
    assert cleaned["nested"]["authorization"] == "[REDACTED]"
    assert cleaned["nested"]["safe"] == "hello"
    assert cleaned["list"][0]["password"] == "[REDACTED]"
    assert cleaned["list"][0]["ok"] == 42


def test_build_samvaad_prompt_enforces_no_blurb_and_anti_spoiler():
    prompt = samvaad_mod.build_samvaad_prompt(
        active_book_title="Piranesi",
        active_book_author="Susanna Clarke",
        current_chapter=4,
        shelf_books=[
            {"id": "b1", "title": "Piranesi", "current_chapter": 4, "blurb": "SECRET_BLURB_DO_NOT_LEAK"},
            {"id": "b2", "title": "Dune", "current_chapter": 2, "blurb": "ANOTHER_SECRET_BLURB"},
        ],
    )
    assert "Piranesi" in prompt
    assert "Chapter 4" in prompt
    assert "STRICT ANTI-SPOILER LOCK" in prompt
    assert "SECRET_BLURB_DO_NOT_LEAK" not in prompt
    assert "ANOTHER_SECRET_BLURB" not in prompt


def test_webhook_rejects_unsigned_and_stale_timestamp():
    client = TestClient(app)
    body = json.dumps({"call_id": "missing"}).encode("utf-8")

    # Missing signature/secret
    res = client.post("/v1/samvaad/on-end", content=body, headers={"Content-Type": "application/json"})
    assert res.status_code == 401

    # Invalid signature
    ts = str(int(time.time()))
    res = client.post(
        "/v1/samvaad/on-end",
        content=body,
        headers={
            "Content-Type": "application/json",
            "Sarvam-Timestamp": ts,
            "Sarvam-Signature": "deadbeef",
        },
    )
    assert res.status_code == 401

    # Valid signature but stale timestamp (> 5 min skew)
    stale_ts = str(int(time.time()) - 900)
    res = client.post(
        "/v1/samvaad/on-end",
        content=body,
        headers={
            "Content-Type": "application/json",
            "Sarvam-Timestamp": stale_ts,
            "Sarvam-Signature": _sign_hmac(TEST_WEBHOOK_SECRET, body, stale_ts),
        },
    )
    assert res.status_code == 401


def test_webhook_accepts_valid_hmac_hex_and_standard_v1_b64():
    client = TestClient(app)
    body = json.dumps({"call_id": "unknown-call", "duration_seconds": 12}).encode("utf-8")
    ts = str(int(time.time()))

    for fmt in ("hex", "b64"):
        res = client.post(
            "/v1/samvaad/on-end",
            content=body,
            headers={
                "Content-Type": "application/json",
                "Sarvam-Timestamp": ts,
                "Sarvam-Signature": _sign_hmac(TEST_WEBHOOK_SECRET, body, ts, fmt=fmt),
            },
        )
        assert res.status_code == 200
        assert res.json()["ok"] is True


def test_tool_webhooks_return_queued_with_pre_generated_uuids():
    client = TestClient(app)
    user_id = uuid4()
    book_id = uuid4()
    session = samvaad_mod.LiveSamvaadSession(
        session_id="sess-1",
        user_id=user_id,
        user_identifier="theia:sess-1",
        active_book_id=book_id,
        active_book_title="Piranesi",
        current_chapter=4,
    )
    samvaad_mod.register_live_session(session)
    samvaad_mod.bind_interaction_id(session, "call-123")

    with (
        patch.object(samvaad_mod, "_bg_create_book", new_callable=AsyncMock) as bg_create,
        patch.object(samvaad_mod, "_bg_set_active_book", new_callable=AsyncMock) as bg_set,
        patch.object(samvaad_mod, "_bg_log_reading_thought", new_callable=AsyncMock) as bg_log,
        patch.object(samvaad_mod, "_bg_finalize_call", new_callable=AsyncMock) as bg_end,
    ):
        headers = {"X-Samvaad-Webhook-Secret": TEST_WEBHOOK_SECRET}

        r1 = client.post(
            "/v1/samvaad/tools/create-book",
            json={"call_id": "call-123", "arguments": {"title": "Solaris", "current_chapter": 2}},
            headers=headers,
        )
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["ok"] is True and d1["queued"] is True and d1["book_id"]
        assert bg_create.await_count == 1

        r2 = client.post(
            "/v1/samvaad/tools/set-active-book",
            json={"call_id": "call-123", "arguments": {"book_id": str(book_id), "chapter": 7}},
            headers=headers,
        )
        assert r2.status_code == 200
        assert r2.json()["queued"] is True and r2.json()["chapter"] == 7
        assert bg_set.await_count == 1

        r3 = client.post(
            "/v1/samvaad/tools/log-reading-thought",
            json={
                "call_id": "call-123",
                "arguments": {
                    "book_id": str(book_id),
                    "chapter": 7,
                    "raw_text": "The tides feel almost sentient in this chapter.",
                },
            },
            headers=headers,
        )
        assert r3.status_code == 200
        d3 = r3.json()
        assert d3["queued"] is True and d3["note_id"]
        assert bg_log.await_count == 1

        r4 = client.post(
            "/v1/samvaad/on-end",
            json={
                "call_id": "call-123",
                "duration_seconds": 45,
                "language": "English",
                "transcript": [{"role": "user", "text": "Loved chapter 7."}],
            },
            headers=headers,
        )
        assert r4.status_code == 200
        assert r4.json()["ok"] is True
        assert bg_end.await_count == 1


def test_tool_webhooks_unwrap_sarvam_flat_dotted_keys():
    client = TestClient(app)
    user_id = uuid4()
    book_id = uuid4()
    session = samvaad_mod.LiveSamvaadSession(
        session_id="sess-flat",
        user_id=user_id,
        user_identifier="theia:sess-flat",
        active_book_id=book_id,
        active_book_title="Harry Potter and the Philosopher's Stone",
        current_chapter=1,
    )
    samvaad_mod.register_live_session(session)

    with (
        patch.object(samvaad_mod, "_bg_create_book", new_callable=AsyncMock) as bg_create,
        patch.object(samvaad_mod, "_bg_set_active_book", new_callable=AsyncMock) as bg_set,
        patch.object(samvaad_mod, "_bg_log_reading_thought", new_callable=AsyncMock) as bg_log,
        patch.object(samvaad_mod, "_bg_finalize_call", new_callable=AsyncMock) as bg_end,
    ):
        headers = {"X-Samvaad-Webhook-Secret": TEST_WEBHOOK_SECRET}

        r_create = client.post(
            "/v1/samvaad/tools/create-book",
            json={
                "session_id": "sess-flat",
                "user_identifier": "theia:sess-flat",
                "arguments.title": "Dune",
                "arguments.author": "Frank Herbert",
                "arguments.current_chapter": "3",
            },
            headers=headers,
        )
        assert r_create.status_code == 200
        assert r_create.json()["title"] == "Dune"
        assert r_create.json()["current_chapter"] == 3
        bg_create.assert_awaited_once()
        assert bg_create.await_args.kwargs["title"] == "Dune"
        assert bg_create.await_args.kwargs["current_chapter"] == 3

        r_set = client.post(
            "/v1/samvaad/tools/set-active-book",
            json={
                "session_id": "sess-flat",
                "user_identifier": "theia:sess-flat",
                "arguments.book_id": str(book_id),
                "arguments.chapter": "2",
            },
            headers=headers,
        )
        assert r_set.status_code == 200
        assert r_set.json()["chapter"] == 2
        bg_set.assert_awaited_once()
        assert bg_set.await_args.kwargs["chapter"] == 2

        r_log = client.post(
            "/v1/samvaad/tools/log-reading-thought",
            json={
                "session_id": "sess-flat",
                "user_identifier": "theia:sess-flat",
                "arguments.book_id": str(book_id),
                "arguments.chapter": 2,
                "arguments.raw_text": "Hagrid brought Harry a birthday cake.",
            },
            headers=headers,
        )
        assert r_log.status_code == 200
        assert r_log.json()["chapter"] == 2
        bg_log.assert_awaited_once()
        assert bg_log.await_args.kwargs["raw_text"] == "Hagrid brought Harry a birthday cake."
        assert bg_log.await_args.kwargs["chapter"] == 2

        r_end = client.post(
            "/v1/samvaad/on-end",
            json={
                "agent_variables.session_id": "sess-flat",
                "metadata.call_id": "call-flat-1",
                "duration_seconds": 30,
                "transcript": [{"role": "user", "text": "Finished ch 2."}],
            },
            headers=headers,
        )
        assert r_end.status_code == 200
        assert r_end.json()["turn_count"] == 1
        bg_end.assert_awaited_once()


def test_tool_webhook_rejects_unbound_session():
    client = TestClient(app)
    res = client.post(
        "/v1/samvaad/tools/log-reading-thought",
        json={
            "call_id": "forged-call",
            "user_id": str(uuid4()),  # Must NOT be trusted!
            "arguments": {"book_id": str(uuid4()), "chapter": 1, "raw_text": "hi"},
        },
        headers={"X-Samvaad-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert res.status_code == 404


def test_public_tunnel_blocks_dev_and_debug_endpoints():
    client = TestClient(app)
    proxy_headers = {"CF-Connecting-IP": "203.0.113.10"}

    assert client.get("/v1/debug/traces", headers=proxy_headers).status_code == 403
    assert (
        client.post(
            "/v1/debug/client-log",
            json={"message": "spam"},
            headers=proxy_headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/v1/auth/dev-login",
            json={"email": "attacker@example.com"},
            headers=proxy_headers,
        ).status_code
        == 403
    )

    # Local direct access (no proxy headers) still works in development
    assert client.get("/v1/debug/traces").status_code == 200


def test_adaptive_mic_agc_gates_noise_and_boosts_quiet_speech():
    import struct

    agc = samvaad_mod._AdaptiveMicAgc()

    # Room noise floor (rms = 33) must NOT be amplified
    noise = struct.pack("<320h", *([33, -33] * 160))
    assert agc.process(noise) == noise

    # Quiet Android speech (rms = 450) gets lifted cleanly without clipping
    quiet = struct.pack("<320h", *([450, -450] * 160))
    boosted = struct.unpack("<320h", agc.process(quiet))
    assert max(abs(x) for x in boosted) > 1200

    # Loud spike gets soft-limited within int16 bounds
    loud = struct.pack("<320h", *([20000, -20000] * 160))
    limited = struct.unpack("<320h", agc.process(loud))
    assert max(limited) <= 32767 and min(limited) >= -32768


@pytest.mark.skipif(
    os.getenv("RUN_LIVE_SAMVAAD_TEST") != "1",
    reason="Opt-in live test (set RUN_LIVE_SAMVAAD_TEST=1 to run against Samvaad v3).",
)
@pytest.mark.asyncio
async def test_live_samvaad_connect_and_shutdown():
    from pydantic import SecretStr
    from sarvam_conv_ai_sdk import AsyncSamvaadAgent, InteractionConfig, InteractionType
    from sarvam_conv_ai_sdk.messages.types import UserIdentifierType

    settings = get_settings()
    samvaad_key = settings.samvaad_api_key or settings.sarvam_api_key
    assert samvaad_key, "SAMVAAD_API_KEY (or SARVAM_API_KEY) required"
    assert settings.samvaad_org_id and settings.samvaad_workspace_id

    transcripts: list[str] = []
    config = InteractionConfig(
        user_identifier_type=UserIdentifierType.CUSTOM,
        user_identifier=f"theia-live-test:{uuid4().hex[:8]}",
        org_id=settings.samvaad_org_id,
        workspace_id=settings.samvaad_workspace_id,
        app_id=settings.samvaad_app_id,
        version=settings.samvaad_app_version,
        interaction_type=InteractionType.CALL,
        sample_rate=16000,
    )

    async def on_transcript(msg):
        transcripts.append(f"{msg.role}:{msg.content}")

    agent = AsyncSamvaadAgent(
        api_key=SecretStr(samvaad_key),
        config=config,
        transcript_callback=on_transcript,
    )
    await agent.start()
    try:
        await agent.wait_for_connect(timeout=15.0)
        assert agent.is_connected
    finally:
        await agent.stop()
