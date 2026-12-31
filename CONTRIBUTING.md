# Contributing to My C.AI Universe

Thank you for contributing! This guide covers local setup, architectural guardrails, automated checks, and pull request conventions.

## Prerequisites

- **Node.js** `>= 22.0.0` (CI runs on Node `24` by default, with Node `22` supported via manual dispatch).
- **Python 3** (only required if you modify `memory-service/`).

## Repository Layout & Architecture Rules

- `backend/` & `server.js`: Express API server with strictly enforced one-way layers (`routes` -> `controllers` -> `services`/`ai` -> `repositories` -> `models` -> `core`/`shared`), zero import cycles, and zero imports into `nextjs-frontend/`. Enforced statically by `npm run check`.
- `shared/`: Isomorphic domain contracts (`shared/domain/`) and client SDK (`shared/client/`) used by both backend and frontend.
- `nextjs-frontend/`: Unified Next.js web and static mobile/desktop app UI.
- `gemini-relay/`: Standalone zero-dependency Vercel relay using only built-in Node.js APIs. Do not add runtime dependencies to `gemini-relay/package.json`.
- `memory-service/`: Optional Python FastAPI semantic memory sidecar.

## Local Verification

Install dependencies:

```bash
npm ci
npm --prefix nextjs-frontend ci
```

Run the checks matching the areas you changed (see [`docs/CI.md`](docs/CI.md) for full details):

### Backend, `shared/`, `scripts/`, or `tests/`

```bash
npm run check
npm run lint
npm test
```

### Frontend (`nextjs-frontend/` or `shared/`)

```bash
npm --prefix nextjs-frontend test
npm --prefix nextjs-frontend run lint
npm --prefix nextjs-frontend run typecheck
npm --prefix nextjs-frontend run build:app
npm --prefix nextjs-frontend run build
```

### Gemini Relay (`gemini-relay/`)

```bash
npm --prefix gemini-relay run check
npx eslint gemini-relay
npm --prefix gemini-relay test
```

### Python Memory Service (`memory-service/`)

```bash
python3 -c "import ast, pathlib; ast.parse(pathlib.Path('memory-service/memory_service.py').read_text(encoding='utf-8'))"
```

## Path-Scoped CI & Production Deploys

The workflow in [`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml) runs a `changes` job before `CI status`:

- Non-runtime paths (`docs/**`, `notebooks/**`, `.agents/**`, `**/*.md`, `.gitignore`, `.github/ISSUE_TEMPLATE/**`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/CODEOWNERS`) skip installs, builds, tests, and Render deploys while still completing `CI status` with `success`.
- Changes limited to `gemini-relay/**` run relay syntax, `vercel.json` validation, ESLint, and `tests/gemini-relay.test.mjs`, and skip the Render production deploy on `main`.
- Runtime changes (`backend/`, `shared/`, `server.js`, `nextjs-frontend/`, `scripts/`, `tests/`, root `package*.json`) run the matching check suites and request a Render deploy on `main` push.
- Manual `workflow_dispatch` runs execute all backend, frontend, `gemini-relay/`, and `memory-service/` checks.

See [`docs/CI.md`](docs/CI.md) for complete CI and Render deployment details.

## Pull Requests & Issues

- Use the issue templates in [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/) when filing bugs or feature requests. Issues are triaged using the canonical labels in [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md).
- Fill out [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md) when opening a PR; reviewers are requested automatically via [`.github/CODEOWNERS`](.github/CODEOWNERS).
- Keep pull requests focused, avoid committing secrets or `.env` files, and ensure the `CI status` check passes before merging.
