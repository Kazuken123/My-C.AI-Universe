# Project Mistakes & Post-Mortems — My C.AI Universe

Project-specific mistakes isolated from global session memory (`mistakes-log.md`) and incident post-mortems, kept alongside [audit-history.md](./audit-history.md) and [PROGRESS.md](../PROGRESS.md) so future sessions avoid repeating them.

---

## 1. 2026-11-27 — Leftover Automated Test Accounts in Production Turso Cloud DB (`72` accounts)

- **Incident**: E2E/API test runs and manual live-site checks registered ~72 test accounts (`normal_user_*`, `spec_*`, `m2_*`, `usr_lastp_*`, `reset_test_*`, `challenger_*`, `aaa...`) directly against the live Turso Cloud database without deleting them afterward.
- **Root Cause**: Automated tests or ad-hoc probes pointed at the live `TURSO_DATABASE_URL` instead of isolated local SQLite, and cleanup was omitted after verification.
- **Prevention Invariant**:
  - All automated tests (`npm test` / `scripts/run-tests.js`) **must** strip `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` and run against isolated temporary SQLite databases.
  - Whenever live-web verification against Turso Cloud is genuinely required, create at most 1 reusable test account (or minimal set) and delete only those exact verified test user IDs/usernames immediately afterward—never truncate shared tables or touch real user accounts.

---

## 2. 2026-12-03 — `PRAGMA legacy_alter_table` Breaking Turso Cloud Hrana (`HTTP 400` -> `500` Auth Failure)

- **Incident**: Every database query on Turso Cloud failed with `SERVER_ERROR: Server returned HTTP status 400`, surfacing as `500 Social authentication failed` on Google Sign-In (`AuthController.socialAuth`).
- **Root Cause**: `backend/db/migrations/20261127-story-mode.js` executed `PRAGMA legacy_alter_table = ON/OFF` inside `executeMultiple`, which Turso Cloud's remote Hrana protocol rejects (`400`), and `DatabaseConnection.ensureReady()` invoked `applyStoryModeMigration` outside the migration-notice `try/catch`. Local SQLite tests passed because local libSQL accepts `PRAGMA legacy_alter_table`.
- **Prevention Invariant**:
  - Never use `PRAGMA legacy_alter_table` in libSQL/Turso migrations; perform table rebuilds by explicitly dropping triggers (`DROP TRIGGER IF EXISTS`), rebuilding the table inside a transaction (`PRAGMA foreign_keys = OFF ... COMMIT`), and restoring all triggers.
  - Always verify schema migrations against live Turso Cloud when `TURSO_DATABASE_URL` is configured, rather than assuming local SQLite parity.

---

## 3. 2026-12-03 — Next.js `/auth` Google OAuth Stub & Incomplete GSI Security Headers

- **Incident**: `nextjs-frontend/app/auth/page.tsx` rendered a non-functional placeholder banner (`"Google OAuth client integration initialized..."`) instead of real Google Sign-In; `AuthContext` lacked `socialAuth`; CSP (`backend/middlewares/security.js`) missed `https://accounts.google.com` (`style-src`) and `https://www.googleapis.com` (`connect-src`); `Cross-Origin-Opener-Policy: same-origin-allow-popups` was missing; `AuthService.socialAuth` detected JWTs by splitting on 3 dots instead of verifying the `/^eyJ/i` header prefix; and GSI token client lacked `error_callback`.
- **Root Cause**: Auth parity between Express and Next.js was assumed rather than verified end-to-end with real GSI headers and token flows.
- **Prevention Invariant**:
  - Never leave placeholder/stub OAuth UI banners; wire both Express and Next.js through `frontend/js/shared/google-auth.js` (`GET /api/auth/config`, One Tap + `oauth2.initTokenClient` with `error_callback`, COOP `same-origin-allow-popups`, and Google CSP origins).
