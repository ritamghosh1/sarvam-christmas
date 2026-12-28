"""Tests for auth register/login, 150s audio chunking, delete routes, language lock, and model upgrades."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.agents import intake as intake_module
from app.auth import hash_password, verify_password
from app.db import get_db
from app.main import app
from app.models import User
from app.services.sarvam import (
    MAX_AUDIO_DURATION_SEC,
    MODELS,
    SARVAM_LANGUAGES,
    PrismResult,
    default_voice_for_language,
    transcribe_audio,
)


class _FakeResult:
    def __init__(self, value=None, scalars_list=None):
        self._value = value
        self._scalars = scalars_list if scalars_list is not None else []

    def scalar_one_or_none(self):
        return self._value

    def scalar_one(self):
        return self._value

    def scalars(self):
        return SimpleNamespace(all=lambda: list(self._scalars))


class _FakeAuthDB:
    def __init__(self):
        self.users_by_email: dict[str, User] = {}
        self.users_by_id: dict[UUID, User] = {}

    def add(self, obj):
        if isinstance(obj, User):
            self.users_by_email[obj.email] = obj
            self.users_by_id[obj.id] = obj

    async def commit(self):
        return None

    async def refresh(self, obj):
        return None

    async def execute(self, stmt):
        sql = str(stmt)
        params = stmt.compile().params
        if "count(" in sql.lower():
            return _FakeResult(value=0)
        if "FROM users" in sql:
            email = next((v for k, v in params.items() if "email" in k), None)
            if email is not None:
                return _FakeResult(value=self.users_by_email.get(email))
            uid = next((v for k, v in params.items() if "id" in k), None)
            return _FakeResult(value=self.users_by_id.get(uid))
        return _FakeResult(scalars_list=[])


def test_models_upgraded_and_languages_complete():
    assert MODELS["memory_router"] == "deepseekv4.1-flash-1214"
    assert MODELS["critic"] == "deepseekv4.1-flash-1214"
    assert MODELS["stt"] == "saaras:v4"
    assert MODELS["intake"] == "sarvam-105b-conversations"
    assert MODELS["drafter"] == "glm5.3"
    assert MAX_AUDIO_DURATION_SEC == 150.0
    assert "bn-IN" in SARVAM_LANGUAGES
    assert "ta-IN" in SARVAM_LANGUAGES
    assert "hi-IN" in SARVAM_LANGUAGES
    assert default_voice_for_language("bn-IN") == "roopa_bn_conversational"
    assert len(SARVAM_LANGUAGES) >= 23


def test_password_hash_and_verify():
    hashed = hash_password("secret123")
    assert hashed.startswith("pbkdf2_sha256$")
    assert verify_password("secret123", hashed) is True
    assert verify_password("wrong", hashed) is False
    assert verify_password("secret123", None) is False


def test_register_and_login_flow():
    fake_db = _FakeAuthDB()

    async def _override_db():
        yield fake_db

    app.dependency_overrides[get_db] = _override_db
    try:
        client = TestClient(app)

        reg = client.post(
            "/v1/auth/register",
            json={
                "email": "Ritam@Example.com",
                "password": "my-strong-password",
                "display_name": "Ritam",
                "preferred_language": "bn-IN",
            },
        )
        assert reg.status_code == 201
        data = reg.json()
        assert data["user"]["preferred_language"] == "bn-IN"
        assert data["user"]["preferred_voice"] == "roopa_bn_conversational"
        assert data["user"]["display_name"] == "Ritam"
        assert data["access_token"]

        # Duplicate -> 409
        dup = client.post(
            "/v1/auth/register",
            json={
                "email": "ritam@example.com",
                "password": "my-strong-password",
                "preferred_language": "bn-IN",
            },
        )
        assert dup.status_code == 409

        # Wrong password -> 401
        bad = client.post(
            "/v1/auth/login",
            json={"email": "ritam@example.com", "password": "wrong-password"},
        )
        assert bad.status_code == 401

        # Valid login -> 200
        ok = client.post(
            "/v1/auth/login",
            json={"email": "ritam@example.com", "password": "my-strong-password"},
        )
        assert ok.status_code == 200
        assert ok.json()["user_id"] == data["user_id"]
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_transcribe_audio_chunks_up_to_150s_and_rejects_over_150s():
    mock_client = MagicMock()
    # Return chunks out-of-order in latency simulation to verify index ordering is preserved
    import asyncio

    delays = [0.04, 0.01, 0.03, 0.0, 0.02, 0.005]
    call_idx = 0

    async def _fake_stt(**kwargs):
        nonlocal call_idx
        fn = kwargs["file"][0]
        idx = int(fn.split("_")[1].split(".")[0])
        await asyncio.sleep(delays[idx % len(delays)])
        call_idx += 1
        return SimpleNamespace(
            transcript=f"segment-{idx}",
            language_code="bn-IN" if idx != 2 else "en-IN",
        )

    mock_client.speech_to_text.transcribe = AsyncMock(side_effect=_fake_stt)

    with (
        patch("app.services.sarvam._get_sarvam_client", return_value=mock_client),
        patch("app.services.sarvam._probe_audio_duration_sec", return_value=148.0),
        patch(
            "app.services.sarvam._split_audio_chunks",
            return_value=[f"c{i}".encode() for i in range(6)],
        ),
    ):
        result = await transcribe_audio(
            b"fake-148s-audio",
            filename="recording.webm",
            content_type="audio/webm",
            language_code="bn-IN",
        )

    assert result.transcript == "segment-0 segment-1 segment-2 segment-3 segment-4 segment-5"
    assert result.detected_lang == "bn-IN"
    assert mock_client.speech_to_text.transcribe.await_count == 6
    for call in mock_client.speech_to_text.transcribe.await_args_list:
        assert call.kwargs["language_code"] == "bn-IN"
        assert call.kwargs["mode"] == "codemix"

    # Reject > 151.5s probed duration
    with (
        patch("app.services.sarvam._probe_audio_duration_sec", return_value=165.0),
        pytest.raises(ValueError, match="150s"),
    ):
        await transcribe_audio(
            b"fake-165s-audio",
            filename="recording.webm",
            content_type="audio/webm",
            language_code="bn-IN",
        )

    # Reject > 7 chunks even if probe returned None
    with (
        patch("app.services.sarvam._get_sarvam_client", return_value=mock_client),
        patch("app.services.sarvam._probe_audio_duration_sec", return_value=149.0),
        patch(
            "app.services.sarvam._split_audio_chunks",
            return_value=[f"c{i}".encode() for i in range(8)],
        ),
        pytest.raises(ValueError, match="150-second"),
    ):
        await transcribe_audio(
            b"fake-8chunk-audio",
            filename="recording.webm",
            content_type="audio/webm",
            language_code="bn-IN",
        )


@pytest.mark.asyncio
async def test_intake_injects_bengali_language_directive():
    captured_system: list[str] = []

    async def fake_llm(messages, model=None, tools=None, temperature=0.2):
        captured_system.append(messages[0]["content"])
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(content="দারুণ পর্যবেক্ষণ!", tool_calls=[])
                )
            ]
        )

    async def fake_gate(**kwargs):
        return PrismResult(p_log_only=1.0, p_ask_question=0.0, decision="log_only")

    fake_db = SimpleNamespace(
        execute=AsyncMock(return_value=_FakeResult(value=None)),
        commit=AsyncMock(),
    )
    resp = await intake_module.run_intake_turn(
        db=fake_db,
        user_id=uuid4(),
        utterance="আমার মনে হচ্ছে এই chapter টা খুব রহস্যময়",
        preferred_language="bn-IN",
        completion_fn=fake_llm,
        gate_fn=fake_gate,
    )
    assert resp.reply_text == "দারুণ পর্যবেক্ষণ!"
    assert "Bengali" in captured_system[0]
    assert "bn-IN" in captured_system[0]
    assert "different unrelated Indic language" in captured_system[0]


@pytest.mark.asyncio
async def test_intake_fallback_creates_pather_panchali_without_tagore_hallucination():
    """When primary LLM skips tools on Bengali input, fallback creates book + logs thought."""
    from app.models import Book, BookMemory
    from app.services.books import BookMetadata

    created_books: dict[UUID, Book] = {}
    created_notes: dict[UUID, BookMemory] = {}

    class _FakeIntakeDB:
        def add(self, obj):
            if isinstance(obj, Book):
                created_books[obj.id] = obj
            elif isinstance(obj, BookMemory):
                created_notes[obj.id] = obj

        async def flush(self):
            return None

        async def refresh(self, obj):
            return None

        async def commit(self):
            return None

        async def execute(self, stmt):
            sql = str(stmt)
            if "FROM books" in sql and "books.id =" in sql:
                params = stmt.compile().params
                bid = params.get("id_1")
                return _FakeResult(value=created_books.get(bid))
            if "FROM books" in sql:
                return _FakeResult(scalars_list=list(created_books.values()))
            if "FROM book_memory" in sql:
                return _FakeResult(value=None)
            return _FakeResult(scalars_list=[])

    async def fake_llm(messages, model=None, tools=None, temperature=0.2, response_format=None):
        # Simulate primary intake model skipping tool calls on Bengali input
        if tools is not None:
            return SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(content="নোট করে রাখছি।", tool_calls=[])
                    )
                ]
            )
        # Fallback JSON extractor
        if model == MODELS["memory_router"]:
            return SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=(
                                '{"book_title_en": "Pather Panchali", '
                                '"explicit_author": null, '
                                '"chapter": 1, '
                                '"is_reading_thought": true, '
                                '"synthesized_note": "পথের পাঁচালীতে অপুর শৈশবের বর্ণনা খুব ভিজ্যুয়াল এবং দারুণ লেগেছে।"}'
                            ),
                            tool_calls=[],
                        )
                    )
                ]
            )
        # Grounded reply regeneration receives verified author Bibhutibhushan Bandyopadhyay
        assert "Bibhutibhushan Bandyopadhyay" in messages[0]["content"]
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        content="বিভূতিভূষণ বন্দ্যোপাধ্যায়ের পথের পাঁচালী বইটি যোগ করেছি এবং তোমার ভাবনাটা সেভ করেছি।",
                        tool_calls=[],
                    )
                )
            ]
        )

    async def fake_gate(**kwargs):
        return PrismResult(p_log_only=1.0, p_ask_question=0.0, decision="log_only")

    fake_meta = BookMetadata(
        title="Pather Panchali",
        author="Bibhutibhushan Bandyopadhyay",
        cover_url="https://covers.openlibrary.org/b/id/12345-L.jpg",
    )

    with patch.object(
        intake_module,
        "lookup_book_metadata",
        AsyncMock(return_value=fake_meta),
    ):
        resp = await intake_module.run_intake_turn(
            db=_FakeIntakeDB(),
            user_id=uuid4(),
            utterance="তো আমি পথের পাঁচালী এটা পড়ছিলাম। অপুর শৈশবটা বেশ great লাগলো।",
            preferred_language="bn-IN",
            completion_fn=fake_llm,
            gate_fn=fake_gate,
        )

    assert resp.active_book is not None
    assert resp.active_book.title == "Pather Panchali"
    assert resp.active_book.author == "Bibhutibhushan Bandyopadhyay"
    assert resp.created_note_id is not None
    assert len(created_books) == 1
    assert len(created_notes) == 1
    assert "রবীন্দ্রনাথ" not in resp.reply_text
    assert "Tagore" not in resp.reply_text


def test_delete_book_and_delete_note_endpoints():
    from app.auth import get_current_user_id
    from app.models import Book, BookMemory

    owner_id = uuid4()
    other_id = uuid4()
    book_id = uuid4()
    note_id = uuid4()

    class _FakeDeleteDB:
        def __init__(self):
            self.books = {book_id: Book(id=book_id, user_id=owner_id, title="Piranesi")}
            self.notes = {
                note_id: BookMemory(
                    id=note_id,
                    user_id=owner_id,
                    book_id=book_id,
                    chapter=1,
                    raw_transcript="Raw note",
                    cleaned_note="Cleaned note",
                )
            }
            self.executed_deletes: list[str] = []

        async def execute(self, stmt):
            sql = str(stmt)
            params = stmt.compile().params
            if sql.lstrip().upper().startswith("DELETE"):
                self.executed_deletes.append(sql)
                if "book_memory" in sql:
                    self.notes = {
                        k: v for k, v in self.notes.items() if v.book_id != params.get("book_id_1")
                    }
                return _FakeResult()
            if "FROM books" in sql:
                bid = params.get("id_1")
                uid = params.get("user_id_1")
                b = self.books.get(bid)
                return _FakeResult(value=b if (b and b.user_id == uid) else None)
            if "FROM book_memory" in sql:
                nid = params.get("id_1")
                uid = params.get("user_id_1")
                n = self.notes.get(nid)
                return _FakeResult(value=n if (n and n.user_id == uid) else None)
            return _FakeResult()

        async def delete(self, obj):
            if isinstance(obj, Book):
                self.books.pop(obj.id, None)
            elif isinstance(obj, BookMemory):
                self.notes.pop(obj.id, None)

        async def commit(self):
            return None

    fake_db = _FakeDeleteDB()
    current_user = {"id": other_id}

    async def _override_db():
        yield fake_db

    def _override_user():
        return current_user["id"]

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_current_user_id] = _override_user
    try:
        client = TestClient(app)

        # Wrong user cannot delete another user's note or book -> 404
        assert client.delete(f"/v1/notes/{note_id}").status_code == 404
        assert client.delete(f"/v1/books/{book_id}").status_code == 404
        assert note_id in fake_db.notes
        assert book_id in fake_db.books

        # Owner deletes note -> 204
        current_user["id"] = owner_id
        assert client.delete(f"/v1/notes/{note_id}").status_code == 204
        assert note_id not in fake_db.notes
        assert client.delete(f"/v1/notes/{note_id}").status_code == 404

        # Owner deletes book -> 204 (cascades drafts & notes)
        extra_note = uuid4()
        fake_db.notes[extra_note] = BookMemory(
            id=extra_note,
            user_id=owner_id,
            book_id=book_id,
            chapter=2,
            raw_transcript="Raw 2",
            cleaned_note="Cleaned 2",
        )
        assert client.delete(f"/v1/books/{book_id}").status_code == 204
        assert book_id not in fake_db.books
        assert extra_note not in fake_db.notes
        assert len(fake_db.executed_deletes) == 2
        assert client.delete(f"/v1/books/{book_id}").status_code == 404
    finally:
        app.dependency_overrides.clear()
