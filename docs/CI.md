# CI and backend layers

The backend has routes/controllers, services, and repositories. For example,
authentication follows auth.route.js -> auth.controller.js -> auth.service.js ->
UserRepository / PasswordResetRepository -> SQLite or Turso.

This is a strictly enforced layered codebase checked statically on every run of
`npm run check` (`scripts/check-architecture.mjs`): one-way backend dependencies
run from `app` (`server.js`, `backend/app.js`) and `routes` -> `controllers` ->
`services`/`ai` -> `repositories`/`db` -> `models` -> `core`/`config`/`shared`
(with explicit outbound rules for `middlewares` and `backend/scripts`), while
`nextjs-frontend/` (`.ts`, `.tsx`, `.js`, `.mjs`, `.cjs`, including `@/*`
aliases) may import only `nextjs-frontend/` and `shared/*` and never `backend/*`
or `server.js`, with zero import cycles and zero backend/shared imports into
`nextjs-frontend/`. Nine legacy cross-layer bypasses are tracked in the
shrinking ratchet allowlist at `scripts/architecture-baseline.json`—any new
violation or stale baseline entry fails CI immediately. ESLint rules across
`server.js`, `backend/`, `shared/`, and `scripts/` are checked separately with
`npm run lint`.

## Required checks

The workflow in ../.github/workflows/ci-cd.yml runs on pushes to main, pull
requests targeting main, and manual dispatch. Feature-branch pushes do not run
it separately, avoiding duplicate push/PR checks. A fast **Detect changed paths**
(`changes`) job runs first via `scripts/detect-ci-changes.mjs` and emits boolean
outputs (`runtime`, `backend`, `frontend`, `relay`, `memory_service`) that gate
steps inside the single **CI status** job on Node 24, suitable for a required
branch check. Node 22 can be selected for a manual compatibility run. Superseded
CI jobs on the same ref are cancelled; deployment requests remain serialized
separately.

Adding a required branch check in repository settings is a separate operation.

### Path-scoped execution

- **Non-runtime paths**: Changes limited to `docs/**`, `notebooks/**`,
  `.agents/**`, `**/*.md`, `.gitignore`, `.github/ISSUE_TEMPLATE/**`,
  `.github/PULL_REQUEST_TEMPLATE.md`, or `.github/CODEOWNERS` set all outputs to
  `false`. The **CI status** job skips `npm ci`, builds, and tests and completes
  with status `success` in seconds so required branch protection never stalls.
- **Gemini Relay (`gemini-relay/**`)**: Classified as non-Render-runtime
  (`runtime=false`, `relay=true`). **CI status** runs `gemini-relay` syntax
  checks, `gemini-relay/vercel.json` JSON validation, ESLint on `gemini-relay/`,
  and `node --test tests/gemini-relay.test.mjs`, while skipping frontend builds
  and Render deploys.
- **Runtime paths**: Changes under `backend/`, `shared/`, `server.js`,
  `nextjs-frontend/`, `scripts/`, `tests/`, `memory-service/`, or root
  `package*.json` set `runtime=true` and enable the matching check suites
  (`shared/` triggers both backend and frontend).
- **Manual dispatch and fallback**: `workflow_dispatch` runs, or events without
  a valid git base SHA (e.g., initial pushes or unavailable history), default
  all outputs to `true` so full backend, frontend, `gemini-relay/`, and
  `memory-service/` validation executes.

### Suite details

- Backend: install from the lockfile, check all project JavaScript syntax
  (including `gemini-relay/`, `cloud_training/`, and `nextjs-frontend/tests/`)
  and architectural layer boundaries (`npm run check`), run ESLint across
  `server.js`, `backend/`, `shared/`, `scripts/`, `gemini-relay/`,
  `cloud_training/`, and `tests/` (`npm run lint`), and execute every
  discovered test file under `tests/*.test.js` and `tests/*.test.mjs` (including
  the hermetic four-tier E2E suite in `tests/e2e-suite.test.mjs`).
- Gemini Relay: validate JavaScript syntax and `gemini-relay/vercel.json` JSON
  parsing (`npm --prefix gemini-relay run check`), lint `gemini-relay/` with
  root ESLint, and run `node --test tests/gemini-relay.test.mjs`. No runtime
  dependencies are added to `gemini-relay/package.json`.
- Frontend: install its own lockfile, restore and save `nextjs-frontend/.next/cache`
  via pinned `actions/cache`, run unit tests (`tests/unit/*.test.mjs`), run
  ESLint (`next lint`) and TypeScript (`tsc --noEmit`) once in dedicated steps,
  and then run static mobile/desktop app export (`npm run build:app`) and a
  complete Next.js production build (`npm run build`) with
  `SKIP_NEXT_BUILD_CHECKS=1` so build-time lint and type checks are not repeated.
- Every test file runs in a separate process with a fresh temporary SQLite
  database and directory. Dotenv does not load the developer's .env; Turso,
  SMTP, and AI credentials are cleared. Each file has a two-minute timeout.
  Failures do not prevent the remaining test files from running.
- API tests own their server on an OS-assigned port. HTTP routing, authentication,
  SQLite persistence, and SSE formatting remain real; only the external AI
  provider is replaced by a deterministic fixture in the test process.
- Backend JSON reports list test-file results and are retained as CI artifacts
  for seven days whenever backend tests run, including when a test fails. These
  are file-level results, not a code-coverage percentage.
- The memory-service check validates Python syntax whenever `memory-service/`
  changes (or on full runs); it does not install or execute the optional
  embedding model.
- Live-provider scripts such as `live-character-validation.js`, `proxy-empirical.mjs`,
  and external-target runs of `tests/e2e/runner.js` (when `TEST_BASE_URL` is set)
  are not auto-discovered. In CI and `npm test`, `tests/e2e-suite.test.mjs` runs
  all four E2E tiers hermetically on an OS-assigned port with temporary SQLite,
  deterministic offline AI fixtures, and explicit `TURSO_DATABASE_URL` refusal.

## Run locally

From the repository root:

```powershell
npm ci
npm run check
npm test
# Smaller selections:
npm run test:unit
npm run test:api
npm test -- tests/ai-gateway.test.mjs
npm test -- tests/ai-gateway.test.mjs tests/batch1-memory-migration.test.mjs
node scripts/run-tests.js --filter response-lab
node scripts/run-tests.js --list
node scripts/run-tests.js --list --filter memory
```

test:unit includes existing source/structure regressions and direct SQLite
tests, in addition to unit tests; test:api runs only the HTTP integration suite.
Run the API suite through npm so its temporary environment is provisioned.
It cannot reuse an existing developer or production HTTP server.

From repository root you can also run `npm run lint` and `gemini-relay` checks:

```powershell
npm run lint
npm --prefix gemini-relay run check
npm --prefix gemini-relay test
```

From `nextjs-frontend`:

```powershell
npm ci
npm test
npm run lint
npm run typecheck
npm run build:app
npm run build
```

Local `npm run build:app` and `npm run build` runs keep Next.js ESLint and
TypeScript checks enabled by default. Set `SKIP_NEXT_BUILD_CHECKS=1` to skip
those build-time checks after running `npm run lint` and `npm run typecheck`
separately (matching CI and Render's postinstall build hook).

Set TEST_REPORT_PATH to an output JSON path when a local test-file report is
needed. A failing or timed-out file returns a nonzero overall status.

## Deployment gate

Only a push to `main` with `needs.changes.outputs.runtime == 'true'` can request
deployment, after **CI status** passes. Commits touching only non-runtime paths
(`docs/`, `notebooks/`, `.agents/`, `*.md`, `.gitignore`, `.github/` templates,
or standalone `gemini-relay/`) skip the Render `deploy` job automatically. The
existing `RENDER_DEPLOY_HOOK` repository secret is used; no live AI, email, or
database secrets are required by the test jobs.

### Public SEO origin

Set `PUBLIC_BASE_URL` to the public HTTPS origin in both the Render build and
service environments. Next.js embeds canonical URLs during export. Express
resolves the sitemap and discovery URLs at runtime. Both use
`PUBLIC_BASE_URL`, then `NEXT_PUBLIC_SITE_URL`, then `RENDER_EXTERNAL_URL`.
The default is `https://my-c-ai-universe.onrender.com`. `PUBLIC_BASE_URL` also
sets the origin of password-reset email links.

After deployment, check that `/robots.txt` points to the same origin as
`/sitemap.xml` and the HTML canonical links. The sitemap should list `/` and
`/stories`. Check a legacy redirect with a query string and confirm the
`X-Robots-Tag` header on an account page.

### Render deploy hook behavior

If the hook is absent, the workflow explicitly records that no deployment was
requested. It does not infer Render dashboard settings or claim auto-deployment.
The job checks that main has not advanced and sends the tested commit SHA as
Render's ref parameter. Requests are serialized. A successful hook response
means Render accepted the request; the workflow does not poll runtime health
or certify a successful rollout.

Render documents that deploying a specific commit via a hook disables its
automatic deploys. With the hook configured, this workflow becomes the deploy
trigger. See https://render.com/docs/deploys and
https://render.com/docs/deploy-hooks before configuring the hook.

GitHub Actions are pinned to verified release commit SHAs. The current versions
are noted beside each action for intentional future updates.

GitHub-managed CodeQL runs appear separately in Actions. They are security
analysis, not duplicate application test jobs, and this workflow does not
change or disable that repository setting.
