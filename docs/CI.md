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
it separately, avoiding duplicate push/PR checks. Backend and frontend checks
share one **CI status** job on Node 24, suitable for a required branch check.
Node 22 can be selected for a manual compatibility run. Superseded CI jobs on
the same ref are cancelled; deployment requests remain serialized separately.

Adding a required branch check in repository settings is a separate operation.

- Backend: install from the lockfile, check all project JavaScript syntax and
  architectural layer boundaries (`npm run check`), run ESLint (`npm run lint`),
  parse the optional Python memory service, and execute every discovered test
  file under `tests/*.test.js` and `tests/*.test.mjs` (including the hermetic
  four-tier E2E suite in `tests/e2e-suite.test.mjs`).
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
- Backend test and coverage artifacts (`backend-results.json`, `backend-junit.xml`,
  `backend-summary.md`, `lcov.info`, and `coverage-summary.json`) are retained for
  seven days, including when a test fails. Passing entries in `backend-results.json`
  stay compact (no raw `stdout`/`stderr`), while failed or timed-out files include a
  bounded `failureExcerpt` (combined tail capped at 16 KiB) and emit GitHub Actions
  `::error file=<path>::` annotations. Backend coverage merges per-process
  `NODE_V8_COVERAGE` output via `c8` across both `node:test` and ad-hoc test scripts.
- Frontend CI tests (`npm run test:ci` in `nextjs-frontend`) run
  `node --experimental-strip-types --test --experimental-test-coverage` with paired
  `spec`, `junit`, and `lcov` reporters and retain `junit.xml` and `lcov.info` for
  seven days.
- The `ci` job appends combined backend and frontend test counts, bounded failure
  excerpts, and line/branch/function coverage tables to `GITHUB_STEP_SUMMARY`.
- The memory-service check validates Python syntax and existing source
  regressions; it does not install or execute the optional embedding model.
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
# Suite tiers:
npm run test:unit
npm run test:api
npm run test:e2e
# Coverage (writes coverage/lcov.info and coverage/coverage-summary.json):
npm run test:coverage
npm run test:coverage:unit
# Targeted runs and filtering:
npm test -- tests/ai-gateway.test.mjs
npm test -- tests/ai-gateway.test.mjs tests/batch1-memory-migration.test.mjs
node scripts/run-tests.js --filter response-lab
# List discovered files (optionally filtered by tier or pattern):
node scripts/run-tests.js --list
node scripts/run-tests.js --unit --list
node scripts/run-tests.js --list --filter memory
```

`test:unit` runs pure unit, source/structure regression, and direct SQLite tests
while excluding the HTTP server (`--api`) and E2E (`--e2e`) suites for faster local
feedback. `test:api` runs the HTTP integration suites, `test:e2e` runs the hermetic
E2E suites (`tests/e2e-suite.test.mjs` and `tests/story-e2e.test.mjs`), and `npm test`
runs all discovered test files. Run the API and E2E suites through npm so their
temporary environments are provisioned. They cannot reuse an existing developer or
production HTTP server.

From repository root you can also run `npm run lint`. From `nextjs-frontend`:

```powershell
npm ci
npm test
npm run test:coverage
npm run test:ci
npm run lint
npm run typecheck
npm run build:app
npm run build
```

Local `npm run build:app` and `npm run build` runs keep Next.js ESLint and
TypeScript checks enabled by default. Set `SKIP_NEXT_BUILD_CHECKS=1` to skip
those build-time checks after running `npm run lint` and `npm run typecheck`
separately (matching CI and Render's postinstall build hook).

Set `TEST_REPORT_PATH`, `TEST_JUNIT_PATH`, or `TEST_SUMMARY_PATH` when local JSON,
JUnit XML, or Markdown reports are needed. A failing or timed-out file returns a
nonzero overall status.

## Deployment gate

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


Only a push to main can request deployment, after all backend and frontend
checks pass. The existing RENDER_DEPLOY_HOOK repository secret is used;
no live AI, email, or database secrets are required by the test jobs.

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
