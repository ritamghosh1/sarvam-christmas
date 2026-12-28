from datetime import date, datetime
from typing import Any
from uuid import UUID

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    email: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    password_hash: Mapped[str | None] = mapped_column(Text)
    display_name: Mapped[str | None] = mapped_column(Text)
    avatar_url: Mapped[str | None] = mapped_column(Text)
    bio: Mapped[str | None] = mapped_column(Text)
    location: Mapped[str | None] = mapped_column(Text)
    preferred_language: Mapped[str] = mapped_column(Text, default="en-IN", nullable=False)
    preferred_voice: Mapped[str] = mapped_column(
        Text, default="ishita_enhi_companion", nullable=False
    )
    auto_speak_replies: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    daily_goal_minutes: Mapped[int] = mapped_column(Integer, default=15, nullable=False)
    current_streak: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    longest_streak: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_active_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    total_points: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    languages_used: Mapped[list[str]] = mapped_column(
        ARRAY(Text), default=list, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    books: Mapped[list["Book"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    user_memories: Mapped[list["UserMemory"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    activity_logs: Mapped[list["ReadingActivityLog"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class Book(Base):
    __tablename__ = "books"
    __table_args__ = (
        CheckConstraint("status IN ('reading', 'finished')", name="ck_books_status"),
        CheckConstraint(
            "reading_mode IN ('fiction', 'nonfiction', 'academic')",
            name="ck_books_reading_mode",
        ),
        CheckConstraint(
            "rating IS NULL OR (rating >= 0 AND rating <= 5)",
            name="ck_books_rating",
        ),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(Text, nullable=False)
    author: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="reading", nullable=False)
    reading_mode: Mapped[str] = mapped_column(Text, default="fiction", nullable=False)
    current_chapter: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    rating: Mapped[float | None] = mapped_column(Float, nullable=True)
    posted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    cover_url: Mapped[str | None] = mapped_column(Text)
    # Cached from Open Library / Google Books / Wikipedia intro — NEVER sent to drafter
    blurb: Mapped[str | None] = mapped_column(Text)
    subjects: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list, nullable=False)
    last_recap_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_recap_chapter: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_chatted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    user: Mapped["User"] = relationship(back_populates="books")
    notes: Mapped[list["BookMemory"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )
    drafts: Mapped[list["DraftVersion"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )


class BookMemory(Base):
    """Episodic, chapter-locked, strictly user-authored thoughts."""

    __tablename__ = "book_memory"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    book_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("books.id", ondelete="CASCADE"), nullable=False
    )
    chapter: Mapped[int] = mapped_column(Integer, nullable=False)
    raw_transcript: Mapped[str] = mapped_column(Text, nullable=False)
    cleaned_note: Mapped[str] = mapped_column(Text, nullable=False)
    tags: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list, nullable=False)
    ai_followup_q: Mapped[str | None] = mapped_column(Text)
    ai_followup_a: Mapped[str | None] = mapped_column(Text)
    drop_followup_qa: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    include_in_review: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(768))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    book: Mapped["Book"] = relationship(back_populates="notes")


class UserMemory(Base):
    """Semantic cross-book profile (TONE/STYLE ONLY — never factual book content)."""

    __tablename__ = "user_memory"
    __table_args__ = (
        CheckConstraint(
            "category IN ('writing_voice', 'reading_preference', 'cross_book_anchor')",
            name="ck_user_memory_category",
        ),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    category: Mapped[str] = mapped_column(Text, nullable=False)
    trait: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    evidence_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    user: Mapped["User"] = relationship(back_populates="user_memories")


class DraftVersion(Base):
    """Append-only draft versions for comment-driven iteration."""

    __tablename__ = "draft_versions"
    __table_args__ = (
        CheckConstraint(
            "platform IN ('letterboxd', 'x_thread', 'linkedin')",
            name="ck_draft_versions_platform",
        ),
        CheckConstraint(
            "review_mode IN ('short_take', 'deep_editorial')",
            name="ck_draft_versions_review_mode",
        ),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    book_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("books.id", ondelete="CASCADE"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    platform: Mapped[str] = mapped_column(Text, nullable=False)
    review_mode: Mapped[str] = mapped_column(
        Text, default="deep_editorial", nullable=False
    )
    paragraphs: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
    critic_report: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    parent_comment: Mapped[str | None] = mapped_column(Text)
    target_paragraph_id: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    book: Mapped["Book"] = relationship(back_populates="drafts")


class ReadingActivityLog(Base):
    """Tracks reading sessions, thoughts, finished books, shares & Sarvam translations."""

    __tablename__ = "reading_activity_logs"
    __table_args__ = (
        CheckConstraint(
            "activity_type IN ('thought', 'chapter', 'book_finished', "
            "'review_drafted', 'review_shared', 'translation', 'reading_session')",
            name="ck_reading_activity_type",
        ),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    book_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("books.id", ondelete="SET NULL"), nullable=True
    )
    activity_type: Mapped[str] = mapped_column(Text, nullable=False)
    platform: Mapped[str | None] = mapped_column(Text, nullable=True)
    language_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    minutes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    points: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    user: Mapped["User"] = relationship(back_populates="activity_logs")


class TelemetryEvent(Base):
    """Lightweight product, AI, voice & security telemetry (no raw transcripts or secrets)."""

    __tablename__ = "telemetry_events"
    __table_args__ = (
        CheckConstraint(
            "event_type IN ('span', 'request', 'client_error', 'voice_session', 'rate_limit', 'product')",
            name="ck_telemetry_event_type",
        ),
        CheckConstraint(
            "status IN ('ok', 'error', 'blocked')",
            name="ck_telemetry_status",
        ),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    event_type: Mapped[str] = mapped_column(Text, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, default="ok", nullable=False)
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    user_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    book_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("books.id", ondelete="SET NULL"), nullable=True
    )
    platform: Mapped[str | None] = mapped_column(Text, nullable=True)
    status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    meta: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
