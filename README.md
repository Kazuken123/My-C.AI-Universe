# 🌟 My C.AI Universe (v2.8.0 — Enterprise High-Capacity & Unified Next.js Edition)

A full-stack **Character.AI (`c.ai`)** roleplay and interactive story platform built with layered Node.js OOP/repository architecture, a **Relational SQL Database (`Turso Cloud` / `libSQL` / local `SQLite`)**, an isomorphic `shared/` domain/client core, and a unified **`nextjs-frontend/`** supporting both web deployment (`npm run build`) and static mobile/desktop app packaging (`npm run build:app`).

> [!NOTE]
> **Non-Affiliation & Trademark Disclaimer:**  
> *My C.AI Universe* is an independent, educational, non-commercial open-source project created for technical portfolio and learning purposes. It is **not** affiliated with, endorsed by, sponsored by, or associated in any way with Character Technologies, Inc. or Character.AI. "Character.AI" and "c.ai" are trademarks of Character Technologies, Inc. All fictional characters, likenesses, and franchises belong to their respective copyright owners.

> 📈 **Living Progress & Architecture Log:** Check [PROGRESS.md](PROGRESS.md) for version history, bug-fix root causes, Turso database patterns, and active roadmap.
>
> 🗺️ **Interactive System Architecture:** View [docs/how-my-website-works.html](docs/how-my-website-works.html) for an interactive visual explainer of how the system works.
>
> 🔁 **CI & Architecture Gates:** See [the CI guide](docs/CI.md) for ESLint, static layer-boundary checks, isolated tests, hermetic 4-tier E2E runs, and frontend web/static-app builds.

---

## 🏛️ Enterprise Architecture Overview

- **Isomorphic Shared Kernel (`shared/`)**:
  - `shared/domain/`: Pure domain contracts and helpers (`character-expressions`, `relationship-contract`, `text-sanitize`, `story-role`, `story-catalog`, `ui-helpers`) shared identically between Node.js services and TypeScript UI components.
  - `shared/client/`: Framework-agnostic client SDK (`UniverseClient`, `ChatSessionModel`, `SessionStore`, `SSEStream`, `GoogleAuth`, `ResponseLabController`).
- **Strictly Enforced Backend & Frontend Boundaries (`backend/`, `shared/`, `nextjs-frontend/`)**:
  - Verified statically by `scripts/check-architecture.mjs` across all 11 backend layers, `app`, `shared/*`, and `nextjs-frontend/` (`routes` -> `controllers` -> `services`/`ai` -> `repositories`/`db` -> `models` -> `core`/`config`/`shared`, `nextjs-frontend/` isolated to `nextjs-frontend/` + `shared/*`, zero cycles), with legacy debt locked down by the shrinking ratchet allowlist in `scripts/architecture-baseline.json`:
  - `backend/core/`: Shared infrastructure primitives (`errors`, structured JSON `logger`, graceful `BackgroundTaskRegistry`, `character-defaults`, `provider-policy`, `r2-client`).
  - `backend/app.js` & slim `server.js`: Side-effect-free `createApp()` factory exposing zero-DB `/healthz`, 5s cached `/api/health`, API routers, and graceful task drain on shutdown.
  - `backend/db/`: `DatabaseConnection`, indexed `schema.sql`, and unified versioned `migration-runner.js` (`backend/db/migrations/`).
  - `backend/repositories/`: Parameterized SQL repositories (`CharacterRepository` with SQL category filtering & lightweight `findSummaryByIds` projection, `ChatSessionRepository`, `StoryRepository`, `PersonaRepository`, `MemoryRepository`).
  - `backend/ai/` & `backend/services/`: Strategy `AIGateway` (bounded concurrency, 503 queue backpressure, 504 request deadlines), `GeminiProvider`, `ModalGemmaProvider`, `OllamaProvider`, modular `chat-turn/` pipeline (`turn-context`, `slash-commands`, `direct-turn-executor`, `story-turn-executor`), and `UpstashRedisRateLimitStore` + `MemoryRateLimitStore`.
- **Unified Web & App Frontend (`nextjs-frontend/`)**:
  - Single Space Atlas UI serving web SSR (`next build`) and static Capacitor/Tauri/mobile bundles (`npm run build:app` via `nextjs-frontend/lib/routes.ts` query mode).
  - The legacy Vanilla HTML/JS frontend was archived under git tag `archive/legacy-vanilla-frontend-v2.7.0`.

---

## 📁 Project Structure

```text
My C.AI Universe/
├── backend/
│   ├── ai/                  # AIGateway (bounded concurrency/deadlines) & LLM providers
│   ├── config/              # Centralized server, AI, and DB configuration
│   ├── controllers/         # Express HTTP controllers
│   ├── core/                # Errors, structured logger, BackgroundTaskRegistry, R2 client
│   ├── db/                  # DatabaseConnection, schema.sql & migration-runner.js
│   ├── middlewares/         # Auth, security headers, Memory/Upstash Redis rate limiters
│   ├── models/              # Domain entities (Character, Story, ChatSession, UserPersona)
│   ├── repositories/        # SQLite/Turso repositories
│   ├── routes/              # /api routes & /admin RBAC handlers
│   ├── services/            # ChatTurnPipeline (chat-turn/), Wiki, Story, Memory, Voice
│   └── app.js               # Side-effect-free ApplicationServer & createApp() factory
├── shared/
│   ├── domain/              # Isomorphic domain logic & TypeScript declarations
│   └── client/              # Framework-agnostic API/SSE/auth/session clients
├── nextjs-frontend/         # Unified Next.js Web + static App UI
│   ├── app/                 # App Router pages (web dynamic + static query shells)
│   ├── components/          # Modular Discover, Chat, Story, Studio, Profile, Admin UIs
│   ├── lib/                 # Routes helper, typed ApiClient, WebGL cosmos scene
│   ├── scripts/             # Static app export helper (build-app.mjs)
│   ├── styles/              # Consolidated Orbit & Space Atlas stylesheets
│   └── tests/unit/          # Frontend unit tests
├── memory-service/          # Optional Python Flask 2.3.3 embedding sidecar (localhost:5001)
├── scripts/                 # Syntax, architecture, test runner & DB migration scripts
├── tests/                   # 78 isolated unit, regression, API & hermetic 4-tier E2E suites
├── docs/                    # Architecture diagrams, CI guide, audit ledger
├── package.json             # Root manifest & backend/shared checks
└── server.js                # Process entrypoint & signal shutdown handler
```

---

## 🚀 Quick Start

1. **Install dependencies**:
   ```bash
   npm install
   npm --prefix nextjs-frontend install
   ```

2. **Initialize local `.env` and SQL Database**:
   ```bash
   npm run dev:setup
   ```
   This creates `.env` from `.env.example` (if absent) with `NODE_ENV=development` and initializes local SQLite via `scripts/init-database.js`.

3. **Run the API backend (`:3000`) & unified Next.js frontend (`:3001`)**:
   ```bash
   npm run dev
   ```

4. **Verify all automated checks & builds**:
   ```bash
   npm run lint
   npm run check
   npm test
   npm --prefix nextjs-frontend test
   npm --prefix nextjs-frontend run lint
   npm --prefix nextjs-frontend run typecheck
   npm --prefix nextjs-frontend run build:app
   npm --prefix nextjs-frontend run build
   ```

---

## 🔭 Observability & Arize AX Tracing (Optional)

The backend supports **OpenTelemetry + OpenInference** tracing targeting **Arize AX** to measure end-to-end turn latency (`p95-turn-generation-latency`) and stage breakdowns (memory retrieval, appraisal, Plot Director, dynamic lorebook resolution, and LLM generation calls) across both **Chat** and **Story** modes.

Configure via environment variables (see `.env.example`):

- `ARIZE_SPACE_ID`: Your Arize AX Space ID (required to enable tracing).
- `ARIZE_API_KEY`: Your Arize AX API key (required to enable tracing).
- `ARIZE_PROJECT_NAME`: Arize AX project name (default: `my-cai-universe`).
- `ARIZE_OTLP_ENDPOINT`: Optional OTLP/protobuf traces endpoint override (default: `https://otlp.arize.com/v1/traces`).

When `ARIZE_SPACE_ID` or `ARIZE_API_KEY` is omitted, tracing safely no-ops with zero network overhead, and any tracing error is isolated so it never degrades user turn generation.

---

## 📄 License

This project is licensed under the **Apache License 2.0** — see the [LICENSE](LICENSE) file for full details.
