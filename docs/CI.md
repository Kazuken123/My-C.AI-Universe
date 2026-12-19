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
- Backend JSON reports list test-file results and are retained as CI artifacts
  for seven days, including when a test fails. These are file-level results,
  not a code-coverage percentage.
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

From repository root you can also run `npm run lint`. From `nextjs-frontend`:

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
separately (matching CI and Render Blueprint builds).

Set TEST_REPORT_PATH to an output JSON path when a local test-file report is
needed. A failing or timed-out file returns a nonzero overall status.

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
checks pass. Render hosting settings are codified in the root `render.yaml`
Blueprint (`buildCommand: npm ci && npm run build:web`, `startCommand: npm start`,
`healthCheckPath: /healthz`, and `autoDeploy: false`), replacing the legacy
implicit `postinstall` build hook.

The existing `RENDER_DEPLOY_HOOK` repository secret triggers the rollout without
requiring broad Render account credentials (such as `RENDER_API_KEY`); no live
AI, email, or database secrets are required by the test jobs.

If `RENDER_DEPLOY_HOOK` is absent, the workflow explicitly records that no
deployment was requested. It does not infer Render dashboard settings or claim
auto-deployment. When configured, the job verifies that `main` has not advanced,
sends the tested commit SHA as Render's `ref` parameter (with requests
serialized under the `render-production` concurrency group), and then runs
post-deploy HTTP smoke probes against the `RENDER_PUBLIC_URL` repository
variable:

- Poll `GET /healthz` (zero-DB liveness probe) until it returns HTTP `200` with
  `commit` equal to `GITHUB_SHA` (read from `RENDER_GIT_COMMIT` on Render).
- Verify `GET /api/health` returns HTTP `200` with `"status": "healthy"`.
- Verify `GET /` returns HTTP `200` with a `text/html` `Content-Type` header so
  missing static exports fail the deploy job immediately.

If the `RENDER_PUBLIC_URL` repository variable is unset, the workflow skips the
post-deploy HTTP probes cleanly and records a notice in the job summary.

Render documents that deploying a specific commit via a hook disables its
automatic deploys. With `autoDeploy: false` in `render.yaml` and the hook
configured, this workflow becomes the single deploy trigger. See
https://render.com/docs/deploys and https://render.com/docs/deploy-hooks before
configuring the hook.

## Workflow supply-chain security

- GitHub Actions are pinned to verified release commit SHAs. The current
  versions are noted beside each action for intentional future updates.
- All `actions/checkout` steps across workflows (including
  `.github/workflows/strix-security.yml`) set `persist-credentials: false` so
  workflow tokens are not persisted in `.git/config`.
- Third-party CLI binaries installed in CI must never be piped directly from
  unverified remote URLs into a shell (`curl ... | bash`). Release artifacts
  (such as Strix in `.github/workflows/strix-security.yml`) must be pinned to an
  exact version and verified against a committed SHA-256 checksum
  (`sha256sum --check --strict`) before extraction or execution.

GitHub-managed CodeQL runs appear separately in Actions. They are security
analysis, not duplicate application test jobs, and this workflow does not
change or disable that repository setting.
