# Theia — Multilingual Voice-First Reading Companion

**Theia** is a voice-first reading companion, chapter-locked notebook, and grounded social review studio built for the **Sarvam AI Hackathon** (*Read More Books* track).

Speak naturally in **English or any of 22+ Indian languages** (including seamless code-mixing like Bengali + English or Hindi + English). Theia saves your thoughts without forms or nagging chat loops, plays **spoiler-free spoken chapter recaps**, recommends what to read next using **Sarvam AI**, and drafts **conversational, share-ready reviews grounded 100% in your own notes** (`0` external plot details).

---

## Key Features

- **Zero-Form Voice & Live Call Intake:** Push-to-talk (`45s` chunked audio) and **bidirectional Live Voice** on both **Web** (Web Audio API `16 kHz` PCM in `web/`) and **Native Mobile** (`react-native-audio-api`).
- **Dual Sarvam Recommendation Engine:**
  - **Onboarding (Case 1):** Personalized picks from your chosen genres & language preference.
  - **Post-Completion (Case 2):** *"Because you finished \<Book\>"* picks grounded in your own reading notes (`chapter <= current_chapter`) and taste traits.
- **Anti-Annoyance Gate:** `sarvam-prism` silently saves notes unless a follow-up question scores ≥ `0.72`.
- **Dual Memory (Anti-Spoiler):** Async Memory Router splits episodic, chapter-locked `book_memory` (`pgvector` 768-dim) from slowly evolving cross-book `user_memory` (tone/style only, `>= 0.80` write-guard).
- **Spoken Chapter Recaps:** 45-second MP3 recaps synthesized with `bulbul:v4-flash` in native Indian voices, strictly locked to chapters you have read.
- **Grounded Universal Post Studio:** 3-agent team (`Outliner` → `Writer` → `Grounding Critic`) generates authentic, cliché-free **Universal Posts** (ready for Letterboxd, X, LinkedIn, Instagram, or WhatsApp) with `[Ch. X]` source chips, one-tap copy, and comment-driven `v1 → v2` revisions.
- **Reading Habit Tracker & Leaderboard:** Daily IST-aware streaks, reading sessions, share points, and multilingual badges.
- **Sanzo Wada #156 Design System:** Warm editorial light mode using the **60 / 30 / 10 rule** — 60% Ivory Buff (`#F6EFE2` / `#FFFDF8`), 30% Deep Slate Green (`#183834` / `#122B28`), 10% Burnt Sienna (`#C24B27`) & Sanzo Ochre (`#D4A148`).

---

## Sarvam AI Stack

| Capability | Sarvam Product / Model |
| :--- | :--- |
| **Multilingual STT** | `saaras:v4` (`mode="codemix"`, up to 45s chunked) |
| **Intake & Tool-Calling** | `sarvam-105b-conversations` |
| **Anti-Annoyance Decision Gate** | `sarvam-prism` (`POST /v2/systemone`) |
| **Memory Router, Critic & Recommender** | `deepseekv4.1-flash-1214` (Token Factory) |
| **Embeddings** | `embeddinggemma-2` (768-dim `pgvector`) |
| **Outliner & Writer** | `glm5.3` (Token Factory) |
| **Spoken Recap & Reply TTS** | `bulbul:v4-flash` (24 kHz MP3) |
| **Translate / Transliterate / LID** | `sarvam-translate:v1` (Mayura) |
| **Live Voice Agent** | Sarvam Samvaad (`WS /v1/voice/live`) |

---

## Project Structure

```text
├── backend/   # FastAPI, SQLAlchemy (asyncpg), pgvector, Sarvam AI agents, rate limiter, Arize Phoenix OTel
├── mobile/    # Expo Router (React Native), NativeWind, Reanimated, native Live Voice bridge
├── web/       # Dedicated browser layer: Web Audio API live voice, CSS micro-animations, Sanzo Wada #156 theme
└── DESIGN.md  # Sanzo Wada #156 60-30-10 visual system tokens
```

---

## Local Setup

### Prerequisites
- Python **3.12+** (or 3.13)
- Node.js **20+** & npm
- Docker (for PostgreSQL + `pgvector` and Arize Phoenix)
- `ffmpeg` / `ffprobe` (for chunking voice notes > 30s)
- A **Sarvam AI API key**

### 1. Start PostgreSQL (`pgvector`) & Arize Phoenix
```bash
docker run -d --name theia-postgres \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=theia \
  -p 5432:5432 pgvector/pgvector:pg16

docker run -d --name theia-phoenix \
  -e PHOENIX_ENABLE_AUTH=false \
  -p 6006:6006 -p 4317:4317 arizephoenix/phoenix:latest
```

Apply the database schema and migrations:
```bash
docker exec -i theia-postgres psql -U postgres -d theia < backend/sql/schema.sql
docker exec -i theia-postgres psql -U postgres -d theia < backend/sql/migrate_m6_tracker.sql
```

### 2. Configure & Run Backend (`:8000`)
```bash
cd backend
cp .env.example .env   # Add SARVAM_API_KEY, JWT_SECRET, BOOKS_USER_AGENT
python3 -m venv .venv
source .venv/bin/activate   # Windows: .\.venv\Scripts\Activate.ps1
pip install -e .
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
- API Docs: `http://localhost:8000/docs`
- Health: `http://localhost:8000/health`
- Arize Phoenix Traces: `http://localhost:6006`

### 3. Run Web & Mobile App (`:8081`)
```bash
cd mobile
npm install
npx expo start --port 8081 --clear
```
- Press `w` or open **`http://localhost:8081`** for the **Desktop Web** workspace (with sidebar, hover animations, and Web Audio Live Voice).
- Scan the QR code for **iOS / Android** via Expo Go or your development build (`EXPO_PUBLIC_API_URL=http://<LAN-IP>:8000`).

---

## Security & Verification
- Sliding-window rate limiting (`429` + `Retry-After`) on auth (`15/min`), AI/Sarvam (`30/min`), and general API (`120/min`).
- Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), chunked upload size caps (`413`), PBKDF2-HMAC-SHA256 passwords, constant-time timing equalization, and strict JWT `user_id` scoping.

```bash
# Backend lint & tests
cd backend && .venv/bin/ruff check --ignore B008 app/agents/recommender.py app/agents/drafter.py app/middleware/rate_limit.py app/schemas.py tests/ && .venv/bin/pytest -q

# Mobile + Web TypeScript check
cd mobile && npm run typecheck
```
