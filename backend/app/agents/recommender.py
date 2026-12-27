"""Dual Sarvam Recommendation Engine (Case 1: Onboarding & Case 2: Post-Completion).

Rule 3 compliance:
- Every `book_memory` query filters `BookMemory.chapter <= Book.current_chapter`
  and `BookMemory.include_in_review IS TRUE`.
- `user_memory` traits (`active = True`) guide taste/style matching only.
- Verifies recommended books in parallel via Open Library -> Google Books lookup
  to attach real cover URLs and canonical authors (never blocking on slow lookups).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from typing import Any
from uuid import UUID

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Book, BookMemory, User, UserMemory
from app.schemas import RecommendationItemOut, RecommendationsResponse
from app.services.books import lookup_book_metadata
from app.services.sarvam import MODELS, chat_completion, language_name_for_code
from app.tracing import set_span_attributes, start_span

logger = logging.getLogger(__name__)

_FALLBACK_CATALOG: list[dict[str, Any]] = [
    {
        "id": "fb-piranesi",
        "title": "Piranesi",
        "author": "Susanna Clarke",
        "genres": ["fantasy", "mystery", "literary", "magical-realism"],
        "match_tag": "Atmospheric",
        "reason": "Quiet wonder inside an endless labyrinth of tides and statues.",
    },
    {
        "id": "fb-gora",
        "title": "Gora",
        "author": "Rabindranath Tagore",
        "genres": ["indian-classics", "literary", "historical", "philosophy"],
        "match_tag": "Indian Classic",
        "reason": "A sweeping portrait of identity, belief, and colonial Calcutta.",
    },
    {
        "id": "fb-god-of-small-things",
        "title": "The God of Small Things",
        "author": "Arundhati Roy",
        "genres": ["indian-classics", "literary", "magical-realism"],
        "match_tag": "Lyrical",
        "reason": "Intimate memory and lush Kerala imagery woven in sharp prose.",
    },
    {
        "id": "fb-dune",
        "title": "Dune",
        "author": "Frank Herbert",
        "genres": ["sci-fi", "fantasy", "philosophy"],
        "match_tag": "Epic World",
        "reason": "Ecology, empire, and prophecy carved across desert sands.",
    },
    {
        "id": "fb-a-fine-balance",
        "title": "A Fine Balance",
        "author": "Rohinton Mistry",
        "genres": ["indian-classics", "historical", "literary"],
        "match_tag": "Deeply Human",
        "reason": "Four lives bound together by resilience, humor, and tenderness.",
    },
    {
        "id": "fb-remains-of-the-day",
        "title": "The Remains of the Day",
        "author": "Kazuo Ishiguro",
        "genres": ["literary", "historical"],
        "match_tag": "Restrained",
        "reason": "Unspoken regret and quiet devotion across a changing England.",
    },
    {
        "id": "fb-invisible-cities",
        "title": "Invisible Cities",
        "author": "Italo Calvino",
        "genres": ["magical-realism", "philosophy", "poetry", "short-stories"],
        "match_tag": "Poetic",
        "reason": "Pocket-sized meditations on memory, desire, and imagined places.",
    },
    {
        "id": "fb-left-hand-of-darkness",
        "title": "The Left Hand of Darkness",
        "author": "Ursula K. Le Guin",
        "genres": ["sci-fi", "philosophy", "literary"],
        "match_tag": "Thoughtful Sci-Fi",
        "reason": "An unforgettable journey of trust across a frozen alien world.",
    },
    {
        "id": "fb-pachinko",
        "title": "Pachinko",
        "author": "Min Jin Lee",
        "genres": ["historical", "literary"],
        "match_tag": "Multi-Gen",
        "reason": "Four generations enduring exile with grit and fierce love.",
    },
    {
        "id": "fb-ficciones",
        "title": "Ficciones",
        "author": "Jorge Luis Borges",
        "genres": ["short-stories", "magical-realism", "philosophy", "mystery"],
        "match_tag": "Mind-Bending",
        "reason": "Infinite libraries, forked paths, and razor-sharp short fictions.",
        "brief": "A classic collection of inventive, philosophical short stories exploring infinite libraries, labyrinths, memory, and imagined worlds.",
    },
]

_ONBOARDING_SYSTEM_PROMPT = """You are Theia's literary curator. Recommend real, widely acclaimed books tailored to a new reader's chosen genres and language preference.

Output ONLY valid JSON matching this schema:
{
  "recommendations": [
    {
      "title": "Canonical English/romanized book title",
      "author": "Real author name",
      "genres": ["short-genre-id"],
      "match_tag": "2-word vibe tag",
      "reason": "One warm, specific sentence explaining why this reader will love it.",
      "brief": "2-3 concise spoiler-free sentences describing the premise and tone of the book."
    }
  ]
}

Rules:
- Recommend ONLY real, published books with accurate author names.
- Never repeat any title in `exclude_titles`.
- Use canonical Latin/English romanized titles (e.g. "Pather Panchali", not non-Latin script) so Open Library cover lookup succeeds.
- If the reader's preferred language is an Indian language (e.g. Bengali, Hindi, Tamil, Marathi, Malayalam, Telugu, Kannada, Gujarati, Punjabi), include 1-2 beloved classics/translations from that literary tradition alongside global picks.
- Keep `reason` concise (under 24 words), spoiler-free, and literary.
- Keep `brief` 2-3 vivid, spoiler-free sentences."""

_POST_COMPLETION_SYSTEM_PROMPT = """You are Theia's personalized next-read curator. Recommend real, widely acclaimed books to read next based on a book the reader just finished, their OWN reading notes, and their cross-book taste traits.

Output ONLY valid JSON matching this schema:
{
  "recommendations": [
    {
      "title": "Canonical English/romanized book title",
      "author": "Real author name",
      "genres": ["short-genre-id"],
      "match_tag": "2-word bridge tag",
      "reason": "One warm, spoiler-free sentence linking what they noticed in the completed book to this pick.",
      "brief": "2-3 concise spoiler-free sentences describing the premise and tone of the book."
    }
  ]
}

Rules:
- Recommend ONLY real, published books with accurate author names.
- Never repeat the completed book or any title in `exclude_titles`.
- Use canonical Latin/English romanized titles for reliable cover lookup.
- Never spoil the completed book or any recommended book.
- Reference the reader's actual impressions from `reader_notes` when crafting `reason`.
- Keep `brief` 2-3 vivid, spoiler-free sentences."""


def _normalize_title(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()


def _slug_id(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return f"rec-{slug[:48] or 'book'}"


def _parse_json_object(raw: str) -> dict[str, Any]:
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise TypeError("Recommender output must be a JSON object")
    return parsed


def _fallback_items(
    *,
    genres: list[str],
    exclude_titles: set[str],
    limit: int,
    completed_title: str | None = None,
) -> list[RecommendationItemOut]:
    genre_set = {g.lower().strip() for g in genres if g.strip()}
    candidates = [
        row
        for row in _FALLBACK_CATALOG
        if _normalize_title(row["title"]) not in exclude_titles
    ]
    candidates.sort(
        key=lambda r: (
            -sum(1 for g in r["genres"] if g in genre_set),
            r["title"],
        )
    )
    items: list[RecommendationItemOut] = []
    for row in candidates[:limit]:
        reason = (
            f"Because you finished {completed_title} — {row['reason']}"
            if completed_title
            else row["reason"]
        )
        items.append(
            RecommendationItemOut(
                id=row["id"],
                title=row["title"],
                author=row["author"],
                genres=list(row["genres"]),
                match_tag=row["match_tag"],
                reason=reason,
                brief=str(row.get("brief") or row["reason"]),
                cover_url=None,
            )
        )
    return items


async def _enrich_one(item: RecommendationItemOut) -> RecommendationItemOut:
    try:
        meta = await asyncio.wait_for(
            lookup_book_metadata(item.title, item.author or None),
            timeout=4.5,
        )
        if meta is None:
            return item
        return item.model_copy(
            update={
                "author": meta.author or item.author,
                "cover_url": meta.cover_url,
                "brief": item.brief or (meta.blurb[:360] if meta.blurb else ""),
            }
        )
    except Exception as exc:  # noqa: BLE001 - never fail recs because of slow cover API
        logger.debug("Cover enrichment skipped for '%s': %s", item.title, exc)
        return item


async def _enrich_items(items: list[RecommendationItemOut]) -> list[RecommendationItemOut]:
    if not items:
        return []
    return list(await asyncio.gather(*(_enrich_one(i) for i in items)))


def _extract_valid_items(
    parsed: dict[str, Any],
    *,
    exclude_titles: set[str],
    limit: int,
) -> list[RecommendationItemOut]:
    raw_list = parsed.get("recommendations")
    if not isinstance(raw_list, list):
        return []
    seen: set[str] = set(exclude_titles)
    out: list[RecommendationItemOut] = []
    for entry in raw_list:
        if not isinstance(entry, dict):
            continue
        title = str(entry.get("title") or "").strip()
        author = str(entry.get("author") or "").strip()
        reason = str(entry.get("reason") or "").strip()
        if not title or not author or not reason:
            continue
        norm = _normalize_title(title)
        if not norm or norm in seen:
            continue
        seen.add(norm)
        raw_genres = entry.get("genres")
        genres = (
            [str(g).strip() for g in raw_genres if str(g).strip()][:4]
            if isinstance(raw_genres, list)
            else []
        )
        match_tag = str(entry.get("match_tag") or "Picked for You").strip()[:28]
        brief = str(entry.get("brief") or "").strip()[:500]
        out.append(
            RecommendationItemOut(
                id=_slug_id(title),
                title=title,
                author=author,
                genres=genres,
                match_tag=match_tag or "Picked for You",
                reason=reason,
                brief=brief,
                cover_url=None,
            )
        )
        if len(out) >= limit:
            break
    return out


async def _get_shelf_titles(db: AsyncSession, user_id: UUID) -> set[str]:
    res = await db.execute(select(Book.title).where(Book.user_id == user_id))
    return {_normalize_title(t) for t in res.scalars().all() if t}


async def generate_onboarding_recommendations(
    *,
    db: AsyncSession,
    user: User,
    genres: list[str],
    limit: int = 6,
) -> RecommendationsResponse:
    """Case 1: Post-signup genre & language recommendations."""
    started = time.perf_counter()
    clean_genres = [g.strip() for g in genres if g.strip()][:12]
    lang_code = getattr(user, "preferred_language", None) or "en-IN"
    lang_name = language_name_for_code(lang_code)
    exclude_titles = await _get_shelf_titles(db, user.id)

    basis = (
        f"Curated for {', '.join(clean_genres[:3])}"
        + (f" & {lang_name} readers" if lang_code != "en-IN" else "")
        if clean_genres
        else f"Curated opening picks for {lang_name} readers"
    )

    with start_span(
        "recommendations.generate",
        attributes={
            "user.id": str(user.id),
            "rec.case": "onboarding",
            "rec.genre_count": len(clean_genres),
        },
    ) as span:
        source = "sarvam_ai"
        items: list[RecommendationItemOut] = []
        try:
            payload = {
                "selected_genres": clean_genres or ["literary", "indian-classics"],
                "preferred_language": lang_name,
                "preferred_language_code": lang_code,
                "count": limit,
                "exclude_titles": sorted(exclude_titles)[:30],
            }
            resp = await chat_completion(
                messages=[
                    {"role": "system", "content": _ONBOARDING_SYSTEM_PROMPT},
                    {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
                ],
                model=MODELS["memory_router"],
                temperature=0.5,
                max_tokens=1400,
                response_format={"type": "json_object"},
            )
            content = resp.choices[0].message.content or "{}"
            parsed = _parse_json_object(content)
            items = _extract_valid_items(parsed, exclude_titles=exclude_titles, limit=limit)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Onboarding recommendation LLM failed, using fallback: %s", exc)

        if not items:
            source = "fallback"
            items = _fallback_items(
                genres=clean_genres,
                exclude_titles=exclude_titles,
                limit=limit,
            )

        enriched = await _enrich_items(items)
        latency_ms = int((time.perf_counter() - started) * 1000)
        set_span_attributes(
            span,
            {
                "rec.count": len(enriched),
                "rec.source": source,
                "rec.latency_ms": latency_ms,
            },
        )
        return RecommendationsResponse(
            case="onboarding",
            basis_subtitle=basis,
            source=source,  # type: ignore[arg-type]
            items=enriched,
        )


async def generate_post_completion_recommendations(
    *,
    db: AsyncSession,
    user: User,
    completed_book_id: UUID | None = None,
    genres: list[str] | None = None,
    limit: int = 4,
) -> RecommendationsResponse:
    """Case 2: Next-read recommendations grounded in the completed book & reader taste."""
    started = time.perf_counter()
    clean_genres = [g.strip() for g in (genres or []) if g.strip()][:12]

    # Locate target completed book (strictly owned by user.id — no IDOR)
    target_book: Book | None = None
    if completed_book_id is not None:
        res = await db.execute(
            select(Book).where(Book.id == completed_book_id, Book.user_id == user.id)
        )
        target_book = res.scalar_one_or_none()
    if target_book is None:
        res = await db.execute(
            select(Book)
            .where(Book.user_id == user.id, Book.status == "finished")
            .order_by(desc(Book.updated_at))
            .limit(1)
        )
        target_book = res.scalar_one_or_none()

    if target_book is None:
        return await generate_onboarding_recommendations(
            db=db,
            user=user,
            genres=clean_genres,
            limit=limit,
        )

    exclude_titles = await _get_shelf_titles(db, user.id)
    exclude_titles.add(_normalize_title(target_book.title))

    # Rule 3 anti-spoiler + include_in_review filter
    notes_res = await db.execute(
        select(BookMemory.chapter, BookMemory.cleaned_note, BookMemory.tags)
        .where(
            BookMemory.user_id == user.id,
            BookMemory.book_id == target_book.id,
            BookMemory.chapter <= target_book.current_chapter,
            BookMemory.include_in_review.is_(True),
        )
        .order_by(desc(BookMemory.created_at))
        .limit(8)
    )
    reader_notes = [
        {"chapter": row.chapter, "note": row.cleaned_note[:240], "tags": list(row.tags or [])}
        for row in notes_res.all()
    ]

    traits_res = await db.execute(
        select(UserMemory.category, UserMemory.trait)
        .where(UserMemory.user_id == user.id, UserMemory.active.is_(True))
        .order_by(desc(UserMemory.confidence))
        .limit(8)
    )
    taste_traits = [
        {"category": row.category, "trait": row.trait}
        for row in traits_res.all()
    ]

    lang_code = getattr(user, "preferred_language", None) or "en-IN"
    lang_name = language_name_for_code(lang_code)
    basis = f"Because you finished {target_book.title} & your reading taste"

    with start_span(
        "recommendations.generate",
        attributes={
            "user.id": str(user.id),
            "book.id": str(target_book.id),
            "book.chapter": target_book.current_chapter,
            "rec.case": "post_completion",
            "rec.note_count": len(reader_notes),
        },
    ) as span:
        source = "sarvam_ai"
        items: list[RecommendationItemOut] = []
        try:
            payload = {
                "completed_book": {
                    "title": target_book.title,
                    "author": target_book.author,
                    "rating": target_book.rating,
                    "subjects": list(target_book.subjects or [])[:8],
                },
                "reader_notes": reader_notes,
                "taste_traits": taste_traits,
                "preferred_genres": clean_genres,
                "preferred_language": lang_name,
                "count": limit,
                "exclude_titles": sorted(exclude_titles)[:30],
            }
            resp = await chat_completion(
                messages=[
                    {"role": "system", "content": _POST_COMPLETION_SYSTEM_PROMPT},
                    {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
                ],
                model=MODELS["memory_router"],
                temperature=0.5,
                max_tokens=1400,
                response_format={"type": "json_object"},
            )
            content = resp.choices[0].message.content or "{}"
            parsed = _parse_json_object(content)
            items = _extract_valid_items(parsed, exclude_titles=exclude_titles, limit=limit)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Post-completion recommendation LLM failed, using fallback: %s", exc)

        if not items:
            source = "fallback"
            items = _fallback_items(
                genres=clean_genres or list(target_book.subjects or []),
                exclude_titles=exclude_titles,
                limit=limit,
                completed_title=target_book.title,
            )

        enriched = await _enrich_items(items)
        latency_ms = int((time.perf_counter() - started) * 1000)
        set_span_attributes(
            span,
            {
                "rec.count": len(enriched),
                "rec.source": source,
                "rec.latency_ms": latency_ms,
            },
        )
        return RecommendationsResponse(
            case="post_completion",
            basis_subtitle=basis,
            source=source,  # type: ignore[arg-type]
            items=enriched,
        )
