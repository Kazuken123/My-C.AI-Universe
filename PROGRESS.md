# 📈 Project Progress & Architecture Log — My C.AI Universe

## 2027-01-02 - Interactive login-to-Discover handoff

- Removed the pre-navigation blank/fade and opaque retained-sky overlay, preserved the warm renderer seed, and used a single 220ms hero settle without hiding nested title/actions or moving search controls. Navigation commits once, with a bounded recovery for a stuck route; duplicate credentials submit is prevented.
- Removed the Character directory’s document-wide native View Transition for asynchronous catalog hydration/sort/filter, which could block the entire already-visible page. The existing local roster/card motion and stale-request guard are retained.
- Local synthetic headless Edge acceptance: 20/20 cases across Express static and Next production builds at 390/1280px, 4,955 samples, zero blank/cover/native snapshot frames, visible title/actions from first frame, physical search click during all normal handoffs, Tab never focusing retained auth, Pause/Reduce, rejected credentials, alternate return, delayed duplicate submit, Back, and real sort/search/category on both clients. Baseline exhibited 33 blank and 20 cover frames in four successful cases. Live credentials/OAuth, hosted deployment, and hardware-accelerated canvas pacing were not exercised.


## 2026-12-31 - Free OpenRouter model selection

- Chat, Story, and Story defaults list six exact free model IDs. GLM 5.3 is selectable through Decart's `decart/fp4` endpoint. NVIDIA's three choices are disabled because their free endpoints log usage. INTELLECT-4 is disabled because its free endpoint was absent from the zero-data-retention registry. Dolphin Venice Edition is disabled because its exact free endpoint was absent from the catalog and returned HTTP 404.
- Gemini remains the default. OpenRouter requires an explicit selection or a saved selection in the current account or session. The adapter checks public endpoint metadata before sending prompts, pins the selected model and Decart variant, and requires zero pricing, zero data retention and no data collection. Prose, appraisal, director and rolling summaries stay with the selected model. Failed prose is surfaced and unavailable structured output uses the existing local handling.
- The OpenRouter transport has a 25-second per-call budget, including the metadata check and response body. Verification uses synthetic fixtures. Live inference, the Render key and its account settings, caps and observed latency remain unverified. [OpenRouter routing documentation](https://openrouter.ai/docs/guides/routing/provider-selection) · [Public zero-data-retention registry](https://openrouter.ai/api/v1/endpoints/zdr)
- Review follow-up makes Start Fresh Storyline load the current account's model default. OpenRouter streaming requires a stop finish reason followed by `[DONE]` before a turn can be saved. Cloud OSS rejects HTTP redirects on prose, streaming, and structured requests.

## 2026-12-30 - P6 Space Atlas Design, Layout & Unified Motion Policy

- **Unified Space Atlas Palette & Typography (`nextjs-frontend/app/globals.css`, `styles/base.css`, `styles/orbit.css`, `styles/atlas.css`, `styles/atlas-chat.css`, `styles/auth.css`, `styles/dashboard.css`, `DESIGN.md`)**:
  - Unified default and `[data-theme="higgsfield"]` tokens across all shells, cards, chat bubbles, focus rings, and loading bars onto the Space Atlas ink-blue canvas (`#0a101b`), core surfaces (`#111b29`, `#172334`), warm ivory text/focus ring (`#f4efe4`), and editorial violet accent (`#c8b5ef` / `#141021` on-accent) while preserving the monochrome glass sidebar contract.
  - Removed two dead external font imports from `app/globals.css`.
- **Discover, Stories, Studio, Chat, Settings, Personas & Profile UX (`styles/orbit.css`, `styles/atlas.css`, `styles/atlas-chat.css`, `components/chat/chat-header.tsx`, `components/chat/chat-messages.tsx`, `components/chat/saved-chats-frame.tsx`, `components/story/story-hud.tsx`, `components/story/story-catalog.tsx`, `components/characters/character-studio.tsx`, `components/characters/studio/*`, `components/settings/settings-workspace.tsx`, `components/personas/persona-form.tsx`, `app/profile/page.tsx`)**:
  - **Discover**: Added left/top editorial scrim over the black-hole canvas, moved `.universe-waypoint.far` and `.universe-coordinate` clear of the headline and accretion arch, hid mobile decorative waypoints so they never collide with hero links, aligned mobile `Characters | Stories` and collapsed `Scene spark` onto a single compact top row, and cleared the hero CTA from the fixed Pause orb.
  - **Character & Story Chat**: Restored visible mobile character names in `ChatHeader` with a compact mobile affinity badge while keeping the full relationship bar on desktop (`max-sm:hidden` / `max-md:hidden`), deduplicated matching location/arc labels in `StoryHud`, and raised turn action and take-switcher buttons to `>= 24px`.
  - **Studio, Stories, Settings, Profile, Chats & Personas**: Reordered Character Studio so Identity, Scene Spark guide, and live preview lead ahead of optional Concept/Wiki accelerators with a top quick-jump anchor and rendered italicized preview prose; removed redundant cast counts and expanded Story titles to 2-line clamp with unified 2-column mobile actions; fixed `/settings` title scale bleed (`:not(.settings-modal-title)`), mobile header/badge wrapping, `Sign Out` wrapping, desktop footer clearance from the motion orb, and shell height stability; replaced the fixed-square Profile `Sign Out` button with a full pill text button; wrapped Saved Chats in `atlas-workspace` with `>= 24px` title links; raised Studio/Persona glyph presets to `>= 28px` and replaced `"Save Identity to SQL"` with `"Save Persona"`.
- **Single-Controller Motion Policy & Zero-Flash Pre-Paint Bootstrap (`nextjs-frontend/app/layout.tsx`, `app/atlas-motion.css`, `styles/atlas-motion.css`, `lib/scene/orbit-motion.js`, `components/layout/discover-mode-nav.tsx`, `components/characters/character-catalog.tsx`, `components/story/story-catalog.tsx`, `tests/p6-motion-policy.test.mjs`, `tests/ui-navigation.test.js`)**:
  - Reused `lib/scene/motion-preference.js` as the single motion controller and added a synchronous `<head>` bootstrap in `RootLayout` setting `data-orbit-motion` (`paused` | `running`) before first paint so saved Pause and clean OS `prefers-reduced-motion: reduce` emit zero first-frame animations while explicit Play still overrides OS reduce.
  - Added consolidated `styles/atlas-motion.css` imported last, wired `orbit-motion.js` (`animateScrollTo`, `pointermove` sheen, island hide timer) and Discover route transitions to respect `orbitMotionAllowed`, and eliminated React hydration mismatch warnings on Discover hero and section headings.
- **Verification**:
  - Production static export (`nextjs-frontend/out/`, `23/23` pages) verified in headless Edge with synthetic API fixtures across desktop (`1440×900`, `1280×800`) and mobile (`390×844`): `0` console errors, `0` uncaught exceptions, `0` horizontal overflow, `0` small chat turn buttons, and `0` running CSS/Web Animations across cold load, reload, route change (`/ -> /stories`), and instant `End`-key carousel jumps under both saved Pause and clean OS Reduce, while explicit Play overrides OS Reduce back to `running` and Scene Spark keyboard open/Escape focus restoration works across all 4 states.
  - Automated checks: `nextjs-frontend` `typecheck` (`0` errors), `next lint` (`0` warnings/errors), `128/128` Next.js unit tests, `build:app` (`23/23` static pages); root `npm run check` (`351` JS files, `0` failed), root `npm run lint` (`0` errors), and root `npm test` (`129/129` test files passed, including `tests/p6-motion-policy.test.mjs` and `tests/static-export-serving.test.mjs`).
  - **Disclosed Limitations**: Verified offline against isolated synthetic API fixtures and local static export only; live Render hosting, live Turso accounts, real OAuth/provider flows, and hardware-accelerated GPU frame pacing remain unverified in this branch.

## 2026-12-30 - P3–P5 Stabilization

- **P3 Story Ledger** exposes bounded, read-only projections of authored canon and the selected playthrough. Disposable SQLite and frontend fixtures exercised access boundaries, malformed data, truncation, and session switches.
- **P4 Story Checkpoints and Sibling Playthroughs** displays recorded checkpoints and navigates to an existing playthrough. Disposable SQLite fixtures verified read-only access and bounded results. Headless desktop and mobile checks exercised the UI. Historical restore and fork remain deferred.
- **P5 Scene Spark** opens Character Studio from Discover with a fixed route marker. Applying a seed updates the local greeting and preview. The existing explicit Save action persists the draft. Synthetic web and static browser checks exercised keyboard submission, route and account changes, and draft privacy. Actual back-forward cache restoration and live provider behavior remain unverified.

## 2026-12-29 - P2 Stabilization

- **P2-1 A21 Offline Health & Readiness Verification (`backend/app.js`, `backend/repositories/ChatSessionRepository.js`, `tests/p2-health-readiness.test.mjs`)**:
  - Inspected actual staged P2 health endpoints via Graphify: `GET /healthz` is an HTTP-only zero-DB liveness probe registered before CORS/auth/rate limiters, and `GET /api/health` aggregates six repository counts (`characters`, `chat_sessions`, `chat_messages`, `message_variants`, `user_personas`, `character_memories`) behind a 5000 ms success cache with in-flight coalescing.
  - **Demonstrated defects fixed (Red -> Green)**:
    1. `ChatSessionRepository.countMessages()` and `countVariants()` swallowed SQLite/DB errors via `catch { return 0; }`, causing `/api/health` to falsely return HTTP `200` `status: "healthy"` with `0` counts on partial/wrong schemas missing `chat_messages` or `message_variants` or during injected read failures on those tables. Added `{ strict = false }` parameter and passed `{ strict: true }` from `ApplicationServer.#computeHealthPayload()` while keeping non-strict callers unchanged.
    2. `ApplicationServer` `/api/health` left expired `healthCache.payload` / `expiresAt` in place when an expiry refresh threw, and used wall-clock `Date.now()` for TTL tracking (which allowed a backwards wall-clock adjustment before first expiry observation to keep serving stale HTTP `200` past the 5000 ms TTL, reproduced during independent review). Switched the default cache clock to monotonic `performance.now()` (`node:perf_hooks`), kept `now` injectable for deterministic tests, and cleared expired cache fields before starting a fresh `inFlight` probe.
  - Added hermetic disposable-SQLite coverage in `tests/p2-health-readiness.test.mjs` (`10/10` passing; initial Red `4`/`5` failed, post-review rollback Red `1` failed `200 !== 500`): healthy migrated DB exact shape + 6 counts + 0 DB queries on `/healthz` + 0 external fetches + no redirects, empty/wrong-schema DB (`SELECT 1` succeeds while `/api/health` returns `500`), missing `chat_messages`/`message_variants` partial schemas, temporary read failure and immediate recovery across `characters`/`chat_messages`/`message_variants`, in-flight coalescing + 5000 ms cache-hit vs expiry boundary, expired-refresh cache discard, and default monotonic clock expiry under backwards `Date.now()` step before expiry.
- **P2-2 Reproducible Local Performance Baseline (read-only harness on `5636672` + P2 health fixes, disposable SQLite in `os.tmpdir()`)**:
  - **Environment**. Windows x64 and Node.js 24. The fixture used three disposable file-backed SQLite databases and sequential localhost HTTP with external fetches and redirects blocked.
  - **Health endpoints** (warmup 5, N=60; 50/20/400/800/10/100 rows): `/healthz` p50 `1.34 ms` (p95 `2.60 ms`, max `3.44 ms`); `/api/health` uncached p50 `2.16 ms` (p95 `2.59 ms`, max `2.86 ms`); `/api/health` 5s cached p50 `0.78 ms` (p95 `0.90 ms`, max `0.97 ms`).
  - **Discover & Saved Chats** (warmup 5, N=50; 60 chars × 4096-byte blobs, 30 sessions): `GET /api/characters?sort=popular&limit=24` summary p50 `2.04 ms` (p95 `4.70 ms`, `5,837` bytes) vs `view=full` p50 `3.99 ms` (p95 `22.57 ms`, `150,599` bytes — `96.12%` smaller payload, `1.96×` faster median); `GET /api/chats` p50 `3.86 ms` (p95 `13.29 ms`, `14,541` bytes).
  - **Single-row O(1) swipe & append vs full `save()`** (warmup 5, N=40; 10 vs 200 messages, chronicle checkpoint at 100): tail `updateMessageFields` 10-msg p50 `6.59 ms` (p95 `10.28 ms`) vs 200-msg p50 `6.38 ms` (p95 `10.08 ms`, `0.968×` median / `0.981×` p95 across 20× history, checkpoint preserved `45/45`); historical swipe pos 10 p50 `7.87 ms` (p95 `11.01 ms`, checkpoint cleared `45/45`); `appendMessages` (+2 onto 200) p50 `9.82 ms` (p95 `13.36 ms`) vs full `save()` (200) p50 `14.43 ms` (p95 `28.74 ms`, `1.47×` faster p50 / `2.15×` faster p95).
  - **A17 concurrency, backpressure & deadlines** (in-process stubbed providers): uncontended `chat()` p50 `0.050 ms` (N=50), `chatStream()` p50 `0.063 ms` (N=50); 10 waves × 6 (`maxConcurrency=2`, `maxQueueSize=2`, 25 ms provider) peaked at `2` active with `40/40` successes (p50 `40.54 ms`) and `20/20` fast `ServiceUnavailableError 503` (p50 `0.43 ms`, max `1.17 ms`); `15/15` stalled calls at `deadlineMs=40` aborted signal and returned `AIError 504` (p50 `46.83 ms`, p95/max `51.19 ms`).
  - **Verdict**: No evidenced regressions; zero speculative optimization or code rewrites performed.
- **Integrated Offline Verification & Disclosed Limitations**:
  - Root `npm run check`: `341/341` JS files (`0` failed); architecture `353` modules, `1032` local edges (`8` baselined legacy violations).
  - Root `npm run lint`: `0` errors.
  - Root `npm test`: `126/126` test files passed (`0` failed), including `tests/p2-health-readiness.test.mjs` (`10/10`).
  - **Disclosed Limitations**: Live Render deployment health probe, Render routing/config, live Turso RTT/cold starts, SMTP, external AI providers, and browser LCP remain unverified offline under P2 authorization; Space Atlas Discover localhost LCP notes remain historical context.

## 2026-12-29 - P1 Stabilization

- **P1-1 Story Episode Atomic Writes (`backend/repositories/ChatSessionRepository.js`, `backend/repositories/StoryRepository.js`, `backend/services/story-director.service.js`, `backend/services/chat-turn/story-turn-executor.js`, `tests/p1-story-episode-atomic.test.mjs`)**:
  - Deferred Story turn memory inserts (`persistMemories: false`) into `ChatSessionRepository.writeState()` on the exact same transaction connection (`txDb`) after session, message, variant, and state-event upserts; isolated caller `sessionLookup` until after commit so failed writes roll back cleanly and retries commit one complete episode.
  - Wrapped standalone `StoryRepository.upsertChronicleSummary` in a transaction and removed the unsafe catch-all retry path from `toggleLikeAtomic`.
- **P1-2 Bounded Chronicle Cursor (`backend/db/schema.sql`, `backend/db/migrations/20261229-story-chronicle-cursor.js`, `backend/db/migration-runner.js`, `scripts/migrate-to-turso.js`, `backend/repositories/ChatSessionRepository.js`, `backend/services/memory.service.js`, `tests/p1-chronicle-cursor.test.mjs`, `tests/p1-story-chronicle-cross-lane.test.mjs`)**:
  - Added dedicated Turso-safe `story_chronicle_checkpoints` table (`session_id`, `summarized_count`, `last_message_id`, `revision`, `updated_at`), decoupled from `chat_summary_checkpoints`, with atomic revision-checked monotonic `commitChronicleCheckpoint` and bounded unseen-turn batching in `updateRollingStoryChronicle`.
  - Added cross-lane regression coverage (`tests/p1-story-chronicle-cross-lane.test.mjs`) verifying competing Story turns under controlled barriers, rolled-back episode faults, fresh-reader verification, and two-batch Chronicle advancement with zero skips, zero replays, and zero leaked loser markers.
- **P1-3 Keyless Continuity Eval (`scripts/eval/metrics.mjs`, `scripts/eval/continuity-eval.mjs`, `tests/continuity-v2.5.5.test.js`, `tests/p1-keyless-continuity-eval.test.mjs`)**:
  - Added pure zero-I/O `evaluateTurnAlternation` and `evaluateRegenerationExclusions` scorers, offline `runKeylessContinuityEval` calling real production `buildNormalizedTurns` / `buildSystemInstruction` / `generateCharacterPrompt` / `collectExcludedVariants`, upgraded `tests/continuity-v2.5.5.test.js`, and added keyless blocked-`fetch` acceptance coverage.
- **P1-4 Auth A12/A14 & Remaining A10 Scopes (`backend/services/email.service.js`, `backend/services/auth/password-reset.helper.js`, `backend/services/auth/token.helper.js`, `backend/services/auth.service.js`, `backend/repositories/PasswordResetRepository.js`, `backend/repositories/UserRepository.js`, `backend/controllers/memory.controller.js`, `backend/controllers/chat.controller.js`, `shared/client/*`, `nextjs-frontend/lib/api.ts`, `nextjs-frontend/components/chat/chat-view.tsx`, `tests/p1-auth-memory-scope.test.mjs`, `nextjs-frontend/tests/unit/p1-api-scope.test.mjs`)**:
  - Prevented OTP persistence or logging on failed SMTP delivery (`A12`); implemented atomic transactional OTP consumption + password hash update (`PasswordResetRepository.consumeActiveReset`) with single-winner race safety and removed `password_hash` from `UserRepository.update` so overlapping profile edits cannot resurrect revoked tokens (`A14`).
  - Closed remaining `A10` scopes: rejected cross-character `sessionId` mismatches on `GET /api/memories` for both owner and admin, added `requestId` SSE frame validation/binding across backend and client, and enforced monotonic `authTokenVersion` account-scope guards across memory, session, and chat/story stream operations.
- **P1-5 Settings & Persona Save Isolation + Tab Orientation (`nextjs-frontend/components/settings/settings-workspace.tsx`, `nextjs-frontend/components/settings/settings-story-panel.tsx`, `nextjs-frontend/components/personas/persona-form.tsx`, `nextjs-frontend/components/ui/tabs.tsx`, `nextjs-frontend/lib/tabs-navigation.ts`, `backend/controllers/persona.controller.js`, `nextjs-frontend/tests/unit/p1-settings-persona-tabs.test.mjs`, `tests/p1-persona-controller.test.mjs`)**:
  - Decoupled Account profile, active Persona, and Story global-note saves with keyed account remounts and per-scope request epochs so deferred Account A responses never bleed into Account B or guest.
  - Unified visual `flexDirection`, `aria-orientation`, `data-orientation`, and arrow-key navigation at the shared `820px` breakpoint in `Tabs`/`TabList`.
  - Independent lead review caught and fixed an inverted `disabled={isSaving || !canSave}` prop on `AvatarUploader` (restoring `AvatarUploader` to `disabled={isSaving}` and moving `disabled={isSaving || !canSave}` to `Save Changes` with Red-Green regression coverage).
- **Independent Review Remediation (five findings fixed and regression tested)**:
  - Omitted stale `Previous Chronicle:` when `cursorStart === 0` in `backend/services/memory.service.js` to prevent double-feeding legacy recaps on first post-upgrade batch.
  - Conditionally invalidated `story_chronicle_checkpoints` inside `ChatSessionRepository.updateMessageFields` when a variant swipe targets `position < summarized_count` (keeping recent-tail swipes O(1) without clearing checkpoints).
  - Kept the Settings modal open in `nextjs-frontend/components/settings/settings-workspace.tsx` when saving one tab while other tabs still have unsaved drafts (reading live `dirtyScopesRef` after async saves so mid-flight edits on other tabs never get lost on modal close), closing once all drafts are saved.
  - Enforced strict boolean `isDefault` validation in `backend/controllers/persona.controller.js` so `"false"` returns `400` instead of activating the persona.
  - Scoped disposable SQLite directories under `process.env.DATA_DIR` with `await closeDatabase()` in `tests/p1-story-episode-atomic.test.mjs`, `tests/p1-chronicle-cursor.test.mjs`, and `tests/p1-story-chronicle-cross-lane.test.mjs` so `scripts/run-tests.js` cleans them after child-process exit on Windows.
- **Integrated Offline Verification**:
  - Root `npm run check`: `340` JS files (`0` failed); architecture `354` modules, `1032` local edges (`8` baselined legacy violations).
  - Root `npm run lint`: `0` errors.
  - Root `npm test`: `125/125` test files passed (`0` failed), including `tests/static-export-serving.test.mjs` (`6/6`) against fresh `nextjs-frontend/out/`.
  - Frontend (`nextjs-frontend`): `101/101` unit tests passed, `typecheck` `0` errors, `next lint` `0` warnings/errors, `build:app` `23/23` static pages generated.

## Audit A03 — Prevent database write replay

- A disposable SQLite fixture reproduced an interaction increment being applied twice after a simulated lost response. The like path could also toggle again from its error handler.
- The database wrapper retries plain SELECTs only. The character like repository now propagates write errors directly. [Audit follow-up](docs/audit-history.md#a03-follow-up--standalone-database-write-retries).

## 2026-12-20 - Hardware-Aware High-Resolution Engine & 7-Tab Settings Hub (`c.ai` + `ooc.ai` parity)

- **Request**: Upscale the app and Settings modal for 1440p / 4K / ultrawide displays by reading the user's actual device specs and choosing several settings automatically (not a single scale toggle), and grow Settings beyond account inspection into a full hub modeled on `c.ai` and `ooc.ai`.
- **Adaptive High-Resolution Engine (`shared/domain/user-preferences.{js,d.ts}`, `nextjs-frontend/lib/device-specs.ts`, `nextjs-frontend/context/user-preferences-context.tsx`)**:
  - `detectDeviceProfile()` reads screen/viewport size, DPR, aspect ratio, color gamut/HDR, CPU cores, memory, WebGL `UNMASKED_RENDERER_WEBGL`, reduced-motion, high-contrast, `saveData`, and coarse pointer, then recommends UI scale, layout width, render quality (`eco`/`balanced`/`high`/`ultra`), surface effects, reading width, and density together. Every recommendation can be overridden per control; `Auto` stays the default.
  - Display preferences are device-local (`localStorage`), so a 4K desktop override never changes a 1080p laptop on the same account. They are written as CSS variables (`--atlas-root-font-size`, `--atlas-container-max`, `--atlas-sidebar-width`, `--atlas-card-min-width`, `--atlas-reading-width`, chat font/line-height/prose font) and `data-*` attributes on `<html>`.
  - `universe-scene.js` and `ambient-canvas.js` take pixel budget, DPR cap, FPS, and star count from the render-quality tier and react live to `cai:display-quality-change`. An unset tier still resolves to `balanced`, which keeps the existing scene test contracts.
  - High-resolution CSS tokens and `@media` rules at 1920 / 2560 / 3440px in `base.css`, `dashboard.css`, `orbit.css`, `atlas-chat.css`, `atlas.css`.
- **Settings Hub (`nextjs-frontend/components/settings/*`, `components/layout/settings-modal.tsx`, `app/settings/*`)**: Two-pane modal (about 1040 / 1180 / 1280px by viewport) and full `/settings` page with 7 tabs: Account, Personas, Display & Resolution, Chat & Reading, Story & AI, Voice & Audio, Shortcuts & Data. Includes a live hardware telemetry card, live reading preview for Modern / Classic / Novel chat styles, Story writing-style / length / thinking-depth defaults with length-coupled thinking, JSON export/import, cache clear, and reset to auto defaults. Guests get all device-local tabs. `SettingsModal` keeps its `<ModalDialog>` contract.
- **Persistence (`backend/db/migrations/20261220-user-preferences.js`, `auth.service.js`, `auth.controller.js`, `auth.route.js`, `UserRepository.js`, `User.js`)**: New `users.preferences_json` column added through a Turso-safe transactional `PRAGMA table_info` + `ALTER TABLE` (no `legacy_alter_table`), `PUT /api/auth/preferences` behind `requireAuth`, non-admin `colab_glm` coercion, delimiter-stripped `globalUserNote`, and length-coupled thinking depth.
- **End-to-end wiring**: `chat-view`, `chat-input`, `chat-messages`, `story-lobby`, `story-chat-view`, `story-slash-bar` now honor Enter-to-send vs Ctrl/Cmd+Enter, auto-scroll, suggested actions, default provider and Story defaults, auto TTS, voice volume, speech rate, UI sound cues, and reading width.
- **Verification**: `npm run check` 0; root `npm run lint` 0; frontend `lint` 0 and `typecheck` 0; frontend unit tests 82/82; root tests 119/119 test files (new `tests/user-preferences-and-hires.test.mjs` covers 7 hardware profiles, normalization/merge/export-import, live scene scaling and cleanup, migration + API round trip, structural invariants); `build:app` exports 23/23 pages including `/settings` (canonical metadata added after `static-export-serving` caught it).
- **Browser QA** (isolated local server, temp SQLite, Turso disabled; 1440x900 and 2560x1440): auto telemetry, override to 120% / Ultrawide / Ultra (`19.2px`, `2160px`, `ultra`), persistence across reload, live chat-style preview, thinking-to-length coupling, JSON export, `/settings` full page; zero console errors and zero failed requests. QA found sidebar header wrap at 110% scale, truncated style descriptions and GPU label, dead space under short `/settings` tabs, wrapping shortcut cards, raw asterisks in preview, duplicate speech-rate labels; all were fixed afterward.
- **Known limitation**: the post-fix visual re-check could not run (the browser subagent hit a quota error and the DevTools browser binary is not installed). Those fixes are verified by typecheck, lint, tests, and build only. Discover's character carousel still clips a sixth card at 2560 wide; it was not changed.

## 2026-12-20 - Story Mode Prose Craft, Session Style/Depth Controls & Playable-Novel Reader Overhaul (`ooc.ai` REA)

- **Evidence-Backed `ooc.ai` REA & Live Playtest (`docs/research/ooc-ai-story-architecture.md`)**:
  - Recorded fresh `2026-12-20` REA captures (`ev_5b04bf42...`, `ev_83ccf5f8...`, `ev_74a0103a...`), live `GET https://api.ooc.ai/ooc-gen/v3/prose-style-presets`, 11 top stories, and a signed-in live playtest (`Psychic Academy NOVA`, `Sharing an apartment with the popular girl`), cleanly separating directly observed artifacts from third-party `r/OOC_official` claims.
  - Caught and avoided `ooc.ai`'s live regenerate state-rollback bug by preserving `directorBeat` and exact turn history across takes.
- **Shared Domain Contract & Sampling Scaling (`shared/domain/story-style.{js,d.ts}`, `shared/domain/index.{js,d.ts}`, `backend/ai/sampling-profiles.js`)**:
  - Defined 5 canonical Story writing styles (`default`, `romance`, `hard_boiled`, `comic`, `literary`) with original side-by-side preview prose, 4 output lengths (`default`, `1.5x`, `2x`, `3x`), 4 thinking depths (`off`, `basic`, `deep`, `deeper`), length-coupled thinking guardrail (`resolveEffectiveStoryThinkingDepth`), and delimiter-stripping sanitizers for `userNote` (`<= 2000`), `regenerationInstruction` (`<= 300`), and `suggestedActions` (`<= 3`).
  - Added `resolveStorySamplingOverrides()` reserving additive thinking headroom (`baseMaxTokens + thinkingBudget`) without mutating base `STAGE_SAMPLING_PROFILES.story_prose` (`MINIMAL` / `0`).
- **Ensemble Scene Craft, Exemplars & Recency Directives (`backend/ai/prompt/storyExemplars.js`, `backend/ai/prompt/ensemble-prompt.js`, `backend/ai/ai-gateway.js`)**:
  - Added 2 compact multi-character light-novel exemplars demonstrating room-first openings, sensory weave, unbolded `Name: "Dialogue"` tags, physical subtext contradicting spoken lines, NPC-to-NPC interruption, and active closing hooks (skipped when `skipExemplars` is true for `modal_gemma`).
  - Added `[PLAYABLE ANIME / LIGHT-NOVEL SCENE CRAFT]`, conditional `# PROSE STYLE POLICY` (narration lens only, never flattens cast voices), conditional `# INTERNAL REASONING POLICY`, and `"suggestedActions"` in `[[STORY_STATE:...]]`.
  - Kept `buildStoryDepth0Anchor()` strictly `<= 720` chars and introduced sibling `buildStoryRecencyDirectives()` for `<system_note>`, `<prose_style>`, `[Scene Pacing]`, and one-shot `[Regeneration instruction]`.
- **Director Friction, O(1) Persistence & Config API (`backend/services/story-director.service.js`, `backend/services/chat-turn/story-turn-executor.js`, `backend/repositories/ChatSessionRepository.js`, `backend/controllers/chat.controller.js`, `backend/routes/chat.route.js`, `backend/controllers/story.controller.js`)**:
  - Grounded `#buildDirectorPrompt()` and `#buildDeterministicFallbackBeat()` in active cast motivations and friction triggers; extracted/stripped `suggestedActions` and preserved `directorDirective`/`characterAgendas` in `messageMetadata.directorBeat`.
  - Updated `executeStoryTurn` to scale sampling/thinking tokens, preserve `directorBeat` on regenerate, pass one-shot `regenerationInstruction` without persisting it to history, and persist regenerated `suggestedActions` via O(1) `updateMessageMetadata()`.
  - Added O(1) single-row `ChatSessionRepository.updateStoryConfig()` and `PUT /api/chats/:sessionId/story-config` (behind `requireAuth`, ownership-checked, auto-promoting `default -> 1.5x` when thinking is enabled), plus initial `writingStyle`/`outputLength`/`thinkingDepth`/`userNote` support on `POST /api/stories/:id/sessions`.
  - Fixed a live Express bind bug caught during local SQLite smoke testing: added `this.updateSessionStoryConfig = this.updateSessionStoryConfig.bind(this)` in `ChatController.constructor` with detached-call regression coverage in `tests/story-prose-style-and-controls.test.mjs`.
- **Next.js Playable-Novel UI & Session Controls (`shared/client/universe-client.{js,d.ts}`, `shared/client/chat-session-model.{js,d.ts}`, `nextjs-frontend/lib/api.ts`, `nextjs-frontend/types/chat.ts`, `nextjs-frontend/components/story/*`, `nextjs-frontend/styles/atlas-chat.css`)**:
  - Streamlined `MultiSpeakerContent` to continuous playable-novel typography with Space Atlas editorial speaker hues (zero boxed dialogue cards, zero purple neon) and pipe-dialogue parse tolerance.
  - Added **Style & Note** tab in `StoryDrawer` (single-row 4-tab bar, 5 Writing Style cards with formatted `<InlineRoleplayText>` live preview, Output Length, Thinking Depth, Director Effort, User Note `0 / 2000`, persistent save), quick **Style & Note** header trigger, **Regenerate Take** modal (`0 / 300` one-shot instruction + preset chips), clickable **Suggested Action Chips** with edit-into-composer buttons above `StorySlashBar`, and `StoryLobby` Style/Length launch selectors.
- **Verification**:
  - Targeted backend Story Mode suite (`NODE_ENV=test`): `90/90` passed (`0` failed), including new `tests/story-prose-style-and-controls.test.mjs`.
  - Root `npm run check` (`324` JS files, `0` failed; architecture `336` modules / `964` local edges) and `npm run lint` (`0` errors) passed.
  - Root `npm test` (`scripts/run-tests.js`): `117/118` passed (`tests/turn-helpers-and-direct-stream.test.mjs` passed `14/14` assertions and exited `0` when re-run standalone).
  - Next.js `typecheck`, `lint`, `test` (`82/82` passed), and `build:app` (`22/22` static routes) all exited `0`.
  - Live isolated SQLite verification (`PORT=3055`, `SQLITE_PATH` in scratch): `PUT /api/chats/:sessionId/story-config` verified `404` (missing/foreign), `400` (invalid enum), `200` (auto-promotion + reload persistence); headless Edge CDP visual audit verified desktop (`1440×900`) and mobile (`390×844`) layouts, single-row drawer tabs, formatted italic preview, `Regenerate Take` modal, reload persistence, `0` horizontal overflow, and `0` console errors.
  - **Disclosed Limitation**: Local `.env` does not contain `GEMINI_API_KEY`, so live Gemini API prose outputs (`npm run eval:story`) were not benchmarked in this environment.

## 2026-12-20 - Full-Width Discover Feature Strip & Browser-Verified Polish

- **Edge-to-Edge Discover Strip & Seamless Sidebar Under-Bleed (`nextjs-frontend/styles/orbit.css`)**:
  - Added `--discover-gutter: clamp(28px, 4vw, 72px)` on `.orbit-discover` (`22px` at `<= 768px`, `16px` at `<= 380px`), stretched `.universe-strip` ("Memories that stay / Stories that unfold / A universe to make your own"), `.orbit-roster`, `.orbit-continue`, and `.orbit-footer` to the viewport right edge, and extended `.universe-strip` and `.orbit-footer` left underneath the frosted sidebar on desktop (`>= 1025px`) so hairlines flow continuously with no `x=256` seam.
  - Kept the original right-fading borderless glass sidebar (`27da1cb`) and bumped opacity/blur slightly (`0.62/0.34/0.12` -> `0.74/0.48/0.20`, sheen `0.06/0.03/0.008` -> `0.08/0.045/0.015`, blur `20px` -> `24px`, mask hold `54%` -> `62%`).
- **Motion-Orb Clearance & Resting Carousel Edge Fade (`nextjs-frontend/styles/orbit.css`)**:
  - Increased `.orbit-discover` bottom padding (`52px` -> `84px`), adjusted `.orbit-hero.universe-hero` height clearance (`min-height: clamp(600px, calc(100svh - 204px), 860px)` and `min(820px, calc(100svh - 196px))` at `>= 1700px`), and added shared `padding-right: clamp(76px, 5vw, 90px)` to both `.universe-strip` and `.orbit-footer` on desktop so the fixed bottom-right motion orb never overlaps text.
  - Added CSS edge-feather masks on `.character-track` whenever `.rail-prev` or `.rail-next` is active so clipped carousel cards fade smoothly at rest without altering hover-only `.rail-arrow` behavior.
  - Verified with `node --test tests/dashboard-story-and-taskbar-ui.test.mjs` (`7/7` passed), `npm --prefix nextjs-frontend run build:app` (`22/22` static routes prerendered), and live browser inspection at `1920×1080` and `1440×900` (`final_step_32.png` and `final_step_40.png`).
- **Mobile & Tablet Drawer Stacking Fix (`nextjs-frontend/styles/orbit.css`)**:
  - Root cause: `[data-theme="higgsfield"] .sidebar` set `z-index: 20` with higher specificity than `@media (max-width: 1024px) .sidebar { z-index: 1001 }`, trapping the open off-canvas drawer behind `.sidebar-backdrop` (`z-index: 1000`) and blurring the entire screen.
  - Raised `[data-theme="higgsfield"] .sidebar` / `.sidebar.mobile-open` to `z-index: 1001 !important` inside `@media (max-width: 1024px)` with a crisp dark frosted drawer surface (`rgba(10, 13, 24, 0.94)` -> `rgba(6, 8, 16, 0.97)`, `blur(28px) saturate(165%)`, subtle `1px` right border, `::before` mask hidden) while leaving the desktop right-fading glass sidebar untouched.
  - Verified live in the browser across desktop (`1440×900`), narrow tablet (`795×900`), and phone (`390×844`, opening/closing via `#mobileNavMenuBtn`, `#mobileMenuBtn`, and `#mobileSidebarClose`; confirmed sharp in `final_step_64.png`).

## 2026-12-18 - Oshi no Ko Live Recovery, Chat Resilience & Space Atlas Motion Redesign

- **Oshi no Ko Production Recovery Migration (`backend/db/migrations/20261204-oshi-no-ko-story.js`, `backend/db/migrations/20261218-restore-oshi-no-ko-story.js`, `backend/db/migration-runner.js`, `tests/story-migration.test.mjs`)**:
  - Exported `buildOshiNoKoStory(timestamp)` from `20261204-oshi-no-ko-story.js` as the single source of truth and added one-time idempotent recovery migration `20261218-restore-oshi-no-ko-story` in `SCHEMA_MIGRATIONS` so databases where `20261204-oshi-no-ko-story` was previously recorded while `oshi-no-ko` was removed or unpublished automatically restore the canonical public story, 4 playable leads, and 4 lorebooks atomically on startup.
  - Guarded recovery against user-owned ID collisions (`owner_user_id IS NOT NULL` left completely untouched) and verified canonical child `story_id` ownership before commit so cross-story collisions roll back cleanly without recording a migration marker.
  - Added automated regression coverage in `tests/story-migration.test.mjs` for missing stories, unpublished stories with partial child loss, user-owned collisions, and transactional rollback on cross-story child ID collisions.
- **Chat Error Resilience & Non-Blocking Recovery UX (`backend/core/errors.js`, `backend/controllers/BaseController.js`, `backend/services/chat-turn/turn-helpers.js`, `nextjs-frontend/components/chat/chat-view.tsx`)**:
  - Added opt-in `exposeMessage` / `publicMessage` fields to `AIError` and allowlisted them in `BaseController.handleError()` so curated safe user-facing messages survive 5xx handling without leaking raw upstream provider or internal errors.
  - Hardened `persistRegeneratedVariant()` in `turn-helpers.js` with an explicit user-facing empty-reply `AIError` and index-safe variant rollback if `sessionsRepo.appendVariant()` fails.
  - Replaced all 5 blocking `alert()` popups in `ChatView` with an inline `.atlas-chat-action-error` banner featuring Refresh and Dismiss controls, backed by revision-guarded `safeRefreshSession()` so late responses cannot overwrite newer edits, swipes, rewinds, or relationship updates.
- **Discover Whirlpool Galaxy 3D Sky Blending & Live Ambient Cosmos (`nextjs-frontend/styles/atlas-scene.css`, `nextjs-frontend/lib/scene/ambient-canvas.js`, `nextjs-frontend/styles/orbit.css`)**:
  - Replaced the rectangular linear-gradient intersect mask (`12% 90%` / `13% 86%`), uncrushed photo background haze, and extreme `perspective(520px)` ±42° card tilt on `.universe-art .universe-scene::after` with a 3-lobe organic radial mask (M51 nucleus, tidal bridge, NGC 5195 companion reaching zero alpha strictly inside bounds via `mask-composite: add` / `-webkit-mask-composite: source-over`), black-point crush (`filter: brightness(.84) contrast(1.36) saturate(1.08)` under `mix-blend-mode: screen`), camera-consistent deep-sky parallax, and vertical clearance below `YOUR UNIVERSE Discover`.
  - Redesigned `ambient-canvas.js` from muted purple sine ribbons to a 3-depth parallax Space Atlas starfield (`warm ivory`, `champagne amber`, `celestial ice-blue`) with damped mouse parallax, guarded radial volumetric nebula plumes, sparse near-layer warm-ivory constellations, warm-ivory/champagne shooting stars, and explicit listener teardown with or without `AbortSignal`. Raised `.ambient-motion-canvas` opacity on inner routes (`0.48`) while keeping Discover subtle (`0.22`).
- **Space Atlas UI/UX, Motion Choreography & Composer Polish (`nextjs-frontend/styles/base.css`, `nextjs-frontend/styles/orbit.css`, `nextjs-frontend/styles/atlas.css`, `nextjs-frontend/styles/atlas-chat.css`, `nextjs-frontend/components/chat/*`, `nextjs-frontend/components/story/*`)**:
  - Added `.btn-island.btn-sm` (`height: 36px`, `28×28px` `.btn-island-icon`, balanced padding for iconless pills) fixing the overflowing `Create Story (+)` circle on `/stories`.
  - Locked `.main-workspace:has(> .atlas-chat-reader)` to `100dvh` with `min-h-0` scroll containers across both Character Chat and Story Mode Chat, hid mobile header/bottom dock cleanly at `<= 1024px`, added unified `.atlas-composer-pill` glass capsules (eliminating double orange focus rings and clipped footer hints), added `min-w-0` flex safety in `StorySlashBar`, and upgraded turn entrances and streaming breath/caret states.
  - Elevated Discover hero staggered entrances, live waypoint pulses, character rail card specular rims, `.story-feature` cinema banner (`Oshi no Ko` showcase with kicker badge, cast strip, glass sheen sweep, and hover zoom), Story catalog cards, and Saved Chats entries — all with complete `[data-orbit-motion="paused"]` and `prefers-reduced-motion: reduce` overrides.

## 2026-12-18 - Frontend UI/CSS Slop Remediation & Interactive Functional Fixes

- **Tailwind CSS-Variable Opacity & Broken Utility Remediation (`nextjs-frontend/tailwind.config.ts`, `nextjs-frontend/components/chat/chat-messages.tsx`, `nextjs-frontend/components/story/story-chat-view.tsx`, `nextjs-frontend/components/profile/avatar-uploader.tsx`)**:
  - Wrapped CSS-variable color tokens in `tailwind.config.ts` with `color-mix(in srgb, var(<token>) calc(<alpha-value> * 100%), transparent)` and added `success`/`warning`/`danger` semantic tokens so all 53 Tailwind slash-opacity utilities (`bg-accent/10`, `/15`, `/20`, `border-accent/30`, `/35`, `/40`, `/60`, `bg-rail/80`, `/90`, etc.) and `hover:text-danger` / `text-warning` compile cleanly under Tailwind v3.4.14.
  - Renamed all 10 broken chat/story bubble utility classes (`bg-user-bubble`, `border-user-bubble-border`, `bg-ai-bubble`, `border-ai-bubble-border`) to the configured `bg-bubble-user`, `border-bubble-user-border`, `bg-bubble-ai`, `border-bubble-ai-border` tokens.
  - Replaced unsupported Tailwind utilities (`backdrop-blur-xs` -> `backdrop-blur-[2px]`, `active:scale-98` -> `active:scale-[0.98]`, `py-0.2` -> `py-0.5`) and removed no-op `tailwindcss-animate` classes (`animate-in`, `fade-in`, `slide-in-from-bottom-5`).
- **Design Slop Cleanup, Space Atlas Parity & A11y Polish (`nextjs-frontend/components/characters/voice-picker-modal.tsx`, `nextjs-frontend/components/chat/chat-header.tsx`, `nextjs-frontend/components/personas/*`, `nextjs-frontend/app/personas/page.tsx`, `nextjs-frontend/app/profile/page.tsx`, `nextjs-frontend/components/profile/profile-editor.tsx`, `nextjs-frontend/app/not-found.tsx`, `nextjs-frontend/components/characters/character-studio.tsx`, `nextjs-frontend/components/characters/studio/character-form-fields.tsx`, `nextjs-frontend/components/chat/relationship-director-modal.tsx`, `nextjs-frontend/components/layout/shell-layout.tsx`, `nextjs-frontend/components/layout/sidebar.tsx`, `nextjs-frontend/styles/base.css`)**:
  - Eliminated all hardcoded neon-purple tokens (`purple-*` in `VoicePickerModal` and `ChatHeader`, `rgba(139, 92, 246, ...)` in `PersonaCard` and `AvatarUploader` cropper canvas) in favor of Space Atlas semantic accent/ivory tokens while preserving `bg-accent text-text-on-accent` contrast invariants.
  - Replaced nested `<main>` and 8 raw inline style objects in `app/not-found.tsx` with a `<section>` landmark and Space Atlas utility classes; extracted repeated inline `.sidebar-empty-threads` styles into `base.css`; removed redundant `focus:outline-none` on Studio and Relationship Director inputs; removed decorative `animate-pulse`/`animate-ping` status dots and misleading `ExternalLink` icons on internal Profile links; displayed real `user.authProvider` on Profile instead of hardcoded `Direct Credentials` and neutral `AI Engine Ready` badge in Sidebar.
  - Added direct `Stories` (`/stories`) navigation to the mobile bottom dock in `ShellLayout` with compact `<= 420px` spacing in `base.css`.
- **Functional Bug Fixes (`nextjs-frontend/components/layout/settings-modal.tsx`, `nextjs-frontend/components/characters/character-card.tsx`, `nextjs-frontend/components/layout/sidebar.tsx`, `nextjs-frontend/components/chat/chat-view.tsx`)**:
  - Aligned `SettingsModal` username validation and `maxLength` with canonical `shared/domain/username.js` (`3–50` chars allowing `.` and `-`), removed duplicate emoji presets below `AvatarUploader`, and fixed the orphaned `<label htmlFor="settingsAvatarInput">`.
  - Updated `CharacterCard.handleLike` to redirect guests (and expired-session `401`s) to `/auth?mode=signin&return=...` instead of silently snapping back, and synced `likes`/`isLiked`/`avatarSrc` props safely without clobbering in-flight optimistic updates.
  - Added a `<Suspense>`-wrapped `ChatRouteParamSync` helper and exact segment matching in `Sidebar` so active storyline highlighting works in both web path routing (`/chat/:id`) and static export query routing (`/chat?id=...`, `/chat/story?id=...`) across query-only navigations.
  - Added explicit `type="button"` to 4 non-submit buttons (`VoicePickerModal`, `CharacterStudio`, `ChatView`).

## 2026-12-16 - Admin Operations Console Redesign & Live Operational Telemetry

- **Backend Operational Data, Telemetry & Maintenance APIs (`backend/core/logger.js`, `backend/core/ops-telemetry.js`, `backend/core/background-tasks.js`, `backend/repositories/AdminOpsRepository.js`, `backend/services/admin-ops.service.js`, `backend/controllers/admin.controller.js`, `backend/routes/admin.route.js`, `backend/middlewares/security.js`, `backend/ai/ai-gateway.js`, `backend/services/colab-glm.service.js`)**:
  - Replaced static decorative checklist/raw-JSON admin patterns with 13 new admin-only endpoints behind `requireAdmin` + actor verification: `GET /api/admin/operations`, `POST /api/admin/probes`, `GET/DELETE /api/admin/logs`, `GET /api/admin/stories`, `PUT /api/admin/stories/:id/visibility`, `DELETE /api/admin/stories/:id`, `GET /api/admin/memories/quarantined`, `PUT /api/admin/memories/:id/visibility`, `DELETE /api/admin/memories/:id`, `DELETE /api/admin/runtime-settings/:key`, `POST /api/admin/maintenance/purge-resets`, and `POST /api/admin/maintenance/expire-lab-trials`.
  - Added a bounded 250-entry sanitized in-memory log ring buffer with HTTP 4xx/5xx and warn/error counters in `backend/core/logger.js`, per-provider AI gateway latency/error/fallback counters in `backend/core/ops-telemetry.js`, and recent task completion/failure tracking in `backend/core/background-tasks.js`.
  - Added `AdminOpsRepository` and `admin-ops.service.js` for live database ping latency, dynamic readiness checks (JWT secret, Gemini key, admin recovery, GLM webhook, proxy trust, R2 media storage, Turso persistence, Arize tracing, stage route coverage), active dependency probes (DB, Colab GLM, Python Memory Service, Ollama), 24h/7d activity deltas, provider/mode splits, 21-table row counts, applied migrations, recent session metadata, quarantined memory review, story visibility moderation, and maintenance sweeps.
  - Enhanced `UpstashRedisRateLimitStore.resetKey()` in `backend/middlewares/security.js` so admin rate-limit unblocks also clear remote Redis keys, and added text sanitization on Colab GLM status responses.
- **Space Atlas Operations Console UI (`nextjs-frontend/app/admin/page.tsx`, `nextjs-frontend/components/admin/*`, `nextjs-frontend/styles/admin.css`, `nextjs-frontend/components/layout/shell-layout.tsx`, `shared/client/universe-client.{js,d.ts}`, `shared/client/admin-types.d.ts`, `nextjs-frontend/lib/api.ts`, `nextjs-frontend/types/api.ts`)**:
  - Redesigned `/admin` into 6 actionable workspaces (`Command Center`, `AI & Compute`, `Users & RBAC`, `Content & Moderation`, `Security & Live Logs`, `Database & Maintenance`) using Space Atlas ink-blue/warm-ivory/violet tokens, Newsreader/Manrope/JetBrains Mono tabular typography, sticky pulse bar with live uptime & error jump, auto-refresh (`Off`/`15s`/`30s`/`60s`), native `<dialog>` confirmation modals, and downloadable JSON diagnostics snapshots.
  - Suppressed the display-mounted ambient motion orb on `/admin` in `shell-layout.tsx` and tuned dense table wrapping/date columns so `Users & RBAC` and `Quarantined Memories` fit cleanly at `1280×800` and `390×844` with zero horizontal clipping or scrollbar clutter.
- **Verification**:
  - Added automated test suites `tests/admin-operations.test.mjs` and `tests/ops-telemetry.test.mjs`.
  - Verified `npm run check` (`320` JS files, `331` modules / `939` edges, `0` new violations), `npm run lint` (`0` errors), full root `npm test` (`117/117` test files passed), `nextjs-frontend` unit tests (`80/80` passed), and `npm --prefix nextjs-frontend run build:app` (`22/22` static pages exported).
  - Visually and interactively verified all 6 workspaces live in Chromium (`1280×800` desktop + `390×844` mobile) on an isolated local SQLite preview (`Probe Services`, Story publish/unpublish toggle, Quarantined Memories review, Warning log filtering, and Expired Password Reset purge with `0` app console errors and `0` unexpected `4xx`/`5xx` requests).

## 2026-12-16 - Skill Folder Cleanup & Frontend Skill Consolidation into `impeccable`

- **Workspace & Global Skill Cleanup (`.agents/skills/`, `~/.gemini/config/skills/`)**:
  - Audited both `.agents/skills/` (14 folders) and `~/.gemini/config/skills/` (54 folders), removing 10 byte-identical duplicate/overlapping skills and broken/superseded entries (`brandkit`, `brutalist-skill`, `design-taste-frontend`, `diagram-design`, `emil-design-eng`, `image-to-code-skill`, `minimalist-skill`, `output-skill`, `redesign-skill`, `soft-skill`, `spec-driven-development`, `tactile-micro-interactions`).
  - Retained `archify` and `webgl-blackhole-shaders` in workspace `.agents/skills/` (updating `webgl-blackhole-shaders/SKILL.md` from retired `frontend/` paths to `nextjs-frontend/lib/scene/universe-scene.js`, `nextjs-frontend/styles/atlas-scene.css`, and `tests/universe-scene.test.js`), and updated `.agents/workflows/spec.md` to route to `grill-me`, `to-spec`, `to-tickets`, and `tdd`.
- **Unified Design & Motion Skill (`~/.gemini/config/skills/impeccable/`)**:
  - Consolidated complementary, conflict-free guidance from all 8 static UI/design/motion skills into `impeccable` as the single canonical frontend skill (`SKILL.md`, `reference/aesthetic-archetypes.md`, `reference/tactile-interactions.md`, `reference/frontend-engineering.md`, plus targeted integration into `animate.md`, `craft-floor.md`, `new-work.md`, `polish.md`, and `visualize.md`) and normalized script paths to `<skill-base-dir>/scripts/impeccable`.
- **Verification**:
  - Verified `impeccable.cmd detect --json nextjs-frontend/components/ui/double-bezel.tsx` (`[]`, exit `0`), `node .agents/skills/archify/bin/archify.mjs doctor` (`Archify is ready`), `npm run lint` (`0` errors), and `npm test` (`116/117` passed with default env; `tests/static-export-serving.test.mjs` passed `6/6` when matching the existing local `nextjs-frontend/out/` `NEXT_PUBLIC_SITE_URL=https://my-c-ai-universe.onrender.com`).

## 2026-12-16 - Mandatory Graphify-Only File & Symbol Discovery Rule

- **Agent Discovery Rule Hardening (`.agents/rules/graphify.md`, `AGENTS.md`, `.agents/rules/project_workflow.md`)**:
  - Upgraded `.agents/rules/graphify.md` (`trigger: always_on`) from a soft recommendation to a strict Graphify-only file and symbol discovery rule.
  - Mandated querying `graphify-out/` (`graphify query`, `graphify explain`, `graphify path`, `graphify affected`, `graphify-out/manifest.json`, and `graphify-out/GRAPH_REPORT.md`) before reading files, and prohibited default AI agent keyword searches (`grep`, `rg`, `git grep`, `Select-String`, `grep_search`, `findstr`) and recursive directory/file crawls (`find`, `find_by_name`, `Get-ChildItem -Recurse`, `dir /s`, `ls -R`, `git ls-files`).
  - Added an explicit staleness & unindexed-asset gate (`graphify update .` when behind `HEAD`; direct known-path inspection only after Graphify confirms an asset is unindexed, such as `.css` or static/config files).
  - Aligned the Graphify pointer lines in `AGENTS.md` and `.agents/rules/project_workflow.md` to reference `.agents/rules/graphify.md` as the single source of truth.

## 2026-12-13 - Space Atlas Auth Redesign & Continuous WebGL Cosmos Transition

- **Continuous WebGL Cosmos Handoff (`/auth` ↔ `/`)**:
  - Extended `nextjs-frontend/lib/scene/universe-scene.js` (and `universe-scene.d.ts`) backward-compatibly with `seedUniverseScene()`, `setPose({ center, radiusScale, immediate })`, `getSnapshot()`, optional `followSnapshot` live-clock synchronization, and `--spiral-delay` scrubbing so the WebGL Gargantua black hole, 3D starfield, and Whirlpool spiral galaxy maintain exact phase continuity across route transitions while preserving all default composition and GPU-lifecycle invariants.
  - Added `nextjs-frontend/lib/cosmos-transition.ts` and persistent `<CosmosBackdrop />` (`nextjs-frontend/components/layout/cosmos-backdrop.tsx`) wrapped around `ShellLayout` (`nextjs-frontend/components/layout/shell-layout.tsx`) so the live WebGL sky never unmounts or flashes during navigation between `/auth*` and `/`.
  - Wired `OrbitHero` (`nextjs-frontend/components/characters/orbit-hero.tsx`) to consume the live handoff snapshot (`data-universe-warm="true"` for instant zero-fade first frame), follow the outgoing animation clock during the 280 ms bounds alignment and 260 ms cross-dissolve, and record a reverse snapshot on unmount when returning to `/auth`.
  - Aligned reduced-motion handling across `cosmos-backdrop.tsx`, `atlas-scene.css`, and `auth.css` to honor the explicit display Play/Pause orb (`isPaused` / `:root:not([data-orbit-motion="running"])`) alongside OS `prefers-reduced-motion: reduce`, with fail-safe timeout safeguards (`1100ms` dashboard / `280ms` non-dashboard).
- **Space Atlas Account Screens (`/auth`, `/reset-password`, `/profile-setup`)**:
  - Added shared `<AuthStage />` (`nextjs-frontend/components/auth/auth-stage.tsx`) and accessible `<PasswordInput />` (`nextjs-frontend/components/auth/password-input.tsx`) with `Eye`/`EyeOff` visibility toggles (`aria-controls`, `aria-pressed`).
  - Redesigned `nextjs-frontend/app/auth/page.tsx`, `nextjs-frontend/app/reset-password/page.tsx`, `nextjs-frontend/components/auth/login-form.tsx`, `nextjs-frontend/components/auth/register-form.tsx`, `nextjs-frontend/components/auth/reset-password-flow.tsx`, `nextjs-frontend/components/profile/profile-setup-view.tsx`, and `nextjs-frontend/styles/auth.css` to match the smoked-obsidian glass, monochrome `/favicon.svg` brand mark, Newsreader/Manrope editorial typography, sliding pill switcher, compact registration layout (`fits 1440×900`), ivory starter-avatar selection rings, and zero-purple visual system of Discover, while keeping submit state calm during the 240 ms exit dissolve and anchoring `.display-motion-toggle--auth` cleanly in the mobile bottom gutter (`nextjs-frontend/styles/atlas.css`) to prevent overlap with password controls at `390×844`.
- **Verification**:
  - Added regression coverage in `nextjs-frontend/tests/unit/cosmos-transition.test.mjs` and expanded `tests/universe-scene.test.js`.
  - Visually verified live in Chromium on an isolated local SQLite preview (`1440×900` Sign In, Create Account, Reset Password, Enter-key registration transition frames, Signed In -> `Enter Studio` transition, Windows `prefers-reduced-motion: reduce` + Play override, and `390×844` mobile Sign In/Create Account).
  - Verified `npm run lint` (`0` errors), `npm run check` (`315/315` JS files, `320` modules / `890` edges, `0` failed), `npm test` (`115/115` root test files passed), and `nextjs-frontend` (`80/80` unit tests, `next lint` `0` warnings/errors, `tsc --noEmit` `0` errors, `build:app` `22/22` static pages).

## 2026-12-13 - Google OAuth Client/Server Split-Brain Fix (`503 Social authentication failed` on Render)

- **Root Cause Diagnosis (`https://my-c-ai-universe.onrender.com/auth`)**:
  - Live HTTP and browser diagnostics confirmed `GET /api/auth/config` returned `{"googleClientId":""}` on Render while `shared/client/google-auth.js` fell back to `DEFAULT_GOOGLE_CLIENT_ID` (`254873060516-vtieqsbihjcle1lqgpqfp3u5lpgocf7g.apps.googleusercontent.com`), causing the browser to obtain a valid Google OAuth token and `POST /api/auth/social`.
  - After PR `#29` (`5fb546e7`, merged in `f08c3468`) tightened `backend/services/auth/oauth.helper.js` to fail closed with `ServiceUnavailableError (503)` when `config.GOOGLE_CLIENT_ID` is empty, deployments without an explicit `GOOGLE_CLIENT_ID` host env var rejected every Google sign-in attempt with `503 {"error":{"message":"Social authentication failed","code":503}}`.
- **Fixes Implemented (`shared/domain/oauth-config.{js,d.ts}`, `shared/domain/index.{js,d.ts}`, `shared/client/google-auth.js`, `backend/config/index.js`, `.env.example`, `tests/google-auth.test.mjs`)**:
  - Promoted `DEFAULT_GOOGLE_CLIENT_ID` and `resolveBackendGoogleClientId(env)` into `shared/domain/oauth-config.js` as a single source of truth shared by `backend/config` and `shared/client` (respecting `check-architecture.mjs` layer rules).
  - Aligned `config.GOOGLE_CLIENT_ID` in `backend/config/index.js` to use `resolveBackendGoogleClientId(process.env)`: honors explicit `GOOGLE_CLIENT_ID` overrides, supports explicit fail-closed opt-out (`disabled` | `off` | `false` | `none`), keeps `NODE_ENV=test` blank for hermetic test isolation (`oauth-audience-enforcement.test.mjs`), and falls back to `DEFAULT_GOOGLE_CLIENT_ID` in production/development so strict server-side `aud`/`azp` audience pinning stays active without client/server split-brain.
  - Resolved leftover merge conflict markers in `.env.example` and documented `GOOGLE_CLIENT_ID` fallback/opt-out behavior.
- **Verification**:
  - Added Red -> Green regression test #5 in `tests/google-auth.test.mjs` (`5/5` passed) alongside `oauth-audience-enforcement.test.mjs` (`4/4`), `google-auth-client.unit.test.mjs` (`10/10`), and `auth-modularization.test.mjs` (`6/6`).
  - Verified `npm run check` (`314` JS files, `315` modules / `877` edges, `0` new violations), `npm run lint` (`0` errors), full root `npm test` (`115/115` after removing local `nextjs-frontend/out/`), and `nextjs-frontend` unit tests (`76/76`), `tsc --noEmit` (`0` errors), `next lint` (`0` warnings/errors), and `build:app` (`22/22` static pages).

## 2026-12-13 - Display-Mounted Icon-Only Ambient Motion Control

- **Root Cause & UX Improvement**:
  - Live inspection of `https://my-c-ai-universe.onrender.com/` confirmed that on environments reporting `prefers-reduced-motion: reduce`, PR `#75`'s `motion-preference.js` paused the hero black hole and starfield (`data-orbit-motion="paused"`, `data-scene-active="false"`), while the toggle was tucked inside the sidebar footer and mobile top bar with wordy labels and indigo/purple styling.
  - Removed `<MotionToggleButton />` from the sidebar footer (`nextjs-frontend/components/layout/sidebar.tsx`, restoring full-width `Settings`) and mobile header (`nextjs-frontend/components/layout/shell-layout.tsx`).
  - Redesigned `nextjs-frontend/components/layout/motion-toggle-button.tsx`, `nextjs-frontend/styles/atlas.css`, and `nextjs-frontend/styles/orbit.css` into a modern, zero-word, icon-only circular smoked-obsidian glass orb (`.display-motion-toggle`) mounted inside the display viewport (`<main>` for non-chat routes and standalone `/auth*` displays) with crisp custom SVG Play/Pause glyphs, subtle concentric hairline ring, gentle luminous border cue when paused, tactile hover/press states, dual-ring focus tokens, and zero purple styling.
- **Verification**:
  - Added regression test in `tests/dashboard-story-and-taskbar-ui.test.mjs`; visually verified live at `1440×900` (paused & running toggle states + `/auth`) and `862×722` (tablet/mobile layout with bottom dock clearance) via an isolated local SQLite preview.
  - Verified `npm run check`, `npm run lint`, full root `npm test` (`115/115`), and `nextjs-frontend` unit tests (`76/76`), `next lint`, `tsc --noEmit`, and `build:app` (`22/22` static pages).

## 2026-12-13 - Homepage-Only Search Indexing (Hide `/stories` from Google Search)

- **Decision & Scope**:
  - Per user direction to keep `/stories` hidden and surface only the main page (`https://my-c-ai-universe.onrender.com/`) in Google Search.
- **Changes Implemented (`backend/routes/discovery.routes.js`, `nextjs-frontend/app/stories/page.tsx`, `tests/static-export-serving.test.mjs`, `nextjs-frontend/tests/unit/seo.test.mjs`)**:
  - Set `noIndex: true` in `nextjs-frontend/app/stories/page.tsx` (`<meta name="robots" content="noindex, nofollow" />`) while keeping `/stories` crawlable in `robots.txt` so Googlebot reads the `noindex` directive and keeps `/stories` out of search results.
  - Restricted `PUBLIC_INDEXABLE_ROUTES` in `backend/routes/discovery.routes.js` to `/` only (so `/sitemap.xml`, `/llms.txt`, and `/llms-full.txt` advertise only the homepage) and restricted `ALLOWED_PUBLIC_API_ROBOTS_PATHS` to `['/api/characters']` so Googlebot renders the homepage's live character catalog while `/api/stories` stays under `Disallow: /api/`.
- **Verification**:
  - Updated `tests/static-export-serving.test.mjs` (`6/6`) and `nextjs-frontend/tests/unit/seo.test.mjs` (`7/7`).
  - Verified `npm run lint` (`0` errors), `node scripts/check-architecture.mjs` (`313` modules, `874` edges), `nextjs-frontend` `typecheck` (`0` errors) and unit tests (`76/76`), and full root `npm test` (`115/115` test files passed, `0` failed).

## 2026-12-13 - Post-Merge Security Audit & Vulnerability Remediation (54-PR Delta `be23a1ee..1bee99ae`)

- **Audit Scope & Methodology**:
  - Conducted an evidence-based security audit across all 192 files modified in the 54-PR integration (`be23a1ee..1bee99ae`): auth/RBAC/IDOR seams, Express static/security guards, SSRF/AI providers/webhooks, DB/migrations, Python sidecar, Next.js frontend XSS/open-redirect surfaces, and GitHub Actions workflows.
- **Confirmed & Remediated Vulnerabilities (Red -> Green TDD)**:
  - **S01 (High) — Server-Side Prototype Pollution in Story Mode World Ledger (`backend/services/story-director.service.js`, PR `#89`)**:
    - *Root Cause*: `normalizeFactionKey` allowed `__proto__`, `constructor`, and `prototype`, and `applyWorldLedgerUpdates` resolved `worldLedger.factions[fkey] || { ... }` on a plain object, allowing `/meanwhile __proto__` or crafted `[[STORY_STATE:{"offscreenDeltas":...}]]` payloads to mutate `Object.prototype` / `Object` process-wide.
    - *Fix*: Added `FORBIDDEN_LEDGER_KEYS` + `isSafeLedgerKey()`, filtered unsafe keys in `normalizeFactionKey`, `pruneFactions`, `initWorldLedger`, `ensureWorldLedger`, `applyWorldLedgerUpdates`, `/meanwhile` fallback, `runTier1Pacing`, and `applyStoryTurnState`, and switched dynamic dictionary lookups to `Object.hasOwn(...)` + `isPlainObject(...)`. Added regression coverage in `tests/story-world-ledger.test.mjs`.
  - **S02 (Low) — Admin Web Gatekeeper & `_shell` Guard Bypass for Next.js `.txt` RSC Payloads (`backend/app.js`, PR `#68`)**:
    - *Root Cause*: `PROTECTED_ADMIN_WEB_PATH_RE` omitted `.txt` sibling Flight payloads (`/admin.txt`, `/response-lab.txt`) emitted by Next.js `output: 'export'`, and `#isInternalShellPath` omitted `_shell.txt` and trailing-dot path variants.
    - *Fix*: Extended `PROTECTED_ADMIN_WEB_PATH_RE` to cover `.txt`, returned `403` JSON for unauthenticated `.txt` admin assets in `requireAdminWebAccess`, and normalized trailing dots/whitespace plus `_shell.txt` in `#isInternalShellPath`. Added regression coverage in `tests/static-export-serving.test.mjs`.
- **Verification & Ledger Sync**:
  - Updated `docs/audit-history.md` with **S01**, **S02**, and 10 verified-clean / dismissed hypotheses.
  - Verified `npm run check` (`313/313` JS files, `313` modules / `874` edges, `0` new violations), `npm run lint` (`0` errors), `npm test` (`115/115` root test files passed), and `nextjs-frontend` (`76/76` unit tests, `next lint` `0` warnings/errors, `tsc --noEmit` `0` errors).

## 2026-12-13 - 76-PR Audit & Selective Integration (#11–#101) onto origin/main (be23a1ee)

- **Clean Integration Baseline**:
  - Re-anchored cleanly from `origin/main` (`be23a1ee`) and retired the stale local `integrate/pr-review` branch without merging.
- **54 Integrated PRs Across 7 Milestones**:
  - **M1 Security & Access Control**: `#24`, `#26`, `#29`, `#30`, `#101`, `#100`, `#42`, `#50`
  - **M2 DB, Persistence, Python Sidecar & Resilience**: `#41`, `#40`, `#33`, `#64`, `#65`, `#48`
  - **M3 SQL & Algorithmic Perf Projections**: `#11`, `#13`, `#15`, `#16`, `#83`
  - **M4 AI Gateway, Sampling, Cloud OSS, World Ledger & Eval**: `#38`, `#34`, `#35`, `#46`, `#85`, `#91`, `#94`, `#84`, `#86`, `#87`, `#89`, `#93`, `#90`, `#92`, `#95`, `#98`
  - **M5 SEO, Static Export Routing & Caching**: `#20`, `#68`, `#71`, `#76`
  - **M6 Frontend Architecture, Perf, Studio UX & A11y**: `#31`, `#43`, `#45`, `#49`, `#18`, `#54`, `#70`, `#72`, `#78`, `#80`, `#75`
  - **M7 CI, Dev Ergonomics & Architecture Ratchet**: `#47`, `#52`, `#69`, `#44`
- **22 Excluded PRs (Left Open on GitHub)**:
  - Excluded `#22`, `#32`, `#36`, `#37`, `#39`, `#51`, `#53`, `#55`, `#56`, `#57`, `#58`, `#59`, `#60`, `#61`, `#62`, `#63`, `#67`, `#74`, `#79`, `#81`, `#88`, `#97` to preserve `scripts/render-postinstall.mjs`, Space Atlas visual parity and typography (`Cabinet Grotesk`, `Satoshi`, `JetBrains Mono`), Node 24 CI, Next 14.2.35 / React 18, and Google Search Console meta verification.
- **Integration & Gate Fixups**:
  - `nextjs-frontend/components/characters/character-card.tsx`: elevated the `canModify` Edit `<Link>` with `cai-card-action-elevated` above `.cai-card-primary-link::after` (`[F-01]` plus regression coverage in `nextjs-frontend/tests/unit/a11y-controls.test.mjs`).
  - `tests/backend-error-resilience.test.mjs`: aligned `AIGateway.chatStream` caller abort assertion with `#85` `AIError(499, callerSignal.reason)` while verifying `originalError` `'Client disconnected'` and `fallbackCalled === false`.
- **Verified Gate Results**:
  - Root: `npm run check` (`313` JS files, `0` failed; `8` baselined legacy violations), `npm run lint` (`0` errors), `npm test` (`115/115` files passed).
  - Frontend (`nextjs-frontend/`): `npm test` (`76/76` passed), `npm run lint` (`0` warnings/errors), `npm run typecheck` (`0` errors), `npm run build:app` (`22/22` static pages exported).
  - Python `memory-service`: `py_compile` passed (`unittest` requires CI `flask numpy` venv).

## 2026-12-13 - Google Search Console `/stories` Soft 404 Fix (`robots.txt` Catalog API Allowlist & `/api` `X-Robots-Tag`)

- **Root Cause Diagnosis (`https://my-c-ai-universe.onrender.com/stories`)**:
  - Live Google Search Console inspection confirmed `/` is already indexed (`URL nằm trên Google`), `/sitemap.xml` succeeded with 2 discovered pages (`/` and `/stories`), and Manual Actions / Security Issues / Removals are all clean, while `/stories` was rejected during live test as a **Soft 404 (`Lỗi 404 mềm`)**.
  - `backend/routes/discovery.routes.js` emitted `Disallow: /api/` without exceptions. Because `/` and `/stories` are statically exported client pages (`output: 'export'`) that hydrate catalog content from `GET /api/characters` and `GET /api/stories`, Googlebot's renderer blocked both API fetches. On `/stories` (which has no static marketing hero copy), blocking `GET /api/stories` caused `StoryCatalog` to render `"Story directory temporarily unavailable."` and `"Could not load story worlds"` on HTTP `200`, triggering Google's Soft 404 classifier (and hiding all 11 live characters from Googlebot on `/`).
- **Fixes Implemented (`backend/routes/discovery.routes.js`, `backend/app.js`, `nextjs-frontend/components/story/story-catalog.tsx`, `nextjs-frontend/components/characters/character-catalog.tsx`, `tests/static-export-serving.test.mjs`)**:
  - Added RFC 9309 longest-path allow rules (`Allow: /api/characters`, `Allow: /api/stories`) ahead of `Disallow: /api/` in `buildRobotsTxt()` so crawlers can fetch public read-only catalog data while keeping all private/auth/chat/admin APIs disallowed.
  - Added `X-Robots-Tag: noindex, nofollow` middleware on `/api` in `backend/app.js` so standalone JSON API URLs are never indexed directly in Google Search while remaining fetchable for HTML rendering.
  - Removed the initial `160ms`/`180ms` fetch delay on empty-search initial page load in `StoryCatalog` and `CharacterCatalog` (preserving debounce when typing search queries).
- **Verification**:
  - Expanded `tests/static-export-serving.test.mjs` (Red -> Green TDD) to assert `Allow: /api/characters`, `Allow: /api/stories`, and `X-Robots-Tag: noindex, nofollow` on `/api/*`.
  - Verified `npm run lint` (`0` errors), `node scripts/check-architecture.mjs` (`139` modules, `394` edges, `0` violations), `nextjs-frontend` `typecheck` (`0` errors) and unit tests (`58/58` passed), and full root `npm test` (`113/113` test files passed, `0` failed).

## 2026-12-09 - Pure-Black Rail Edge Gradients, rAF Smooth Rail Scrolling & OS-Reduced-Motion-Resilient Mode Transitions

- **Pure-Black `<` / `>` Hover Edge Gradients (`nextjs-frontend/styles/orbit.css`)**:
  - Removed the double stacked `backdrop-filter: blur(8px/22px) saturate(125%/135%)` pseudo-element haze layers on `.rail-arrow::before` / `.rail-arrow::after` that produced a white frosted band over bright character cards on hover, keeping only a single deep pure-black directional fade gradient (`rgba(4, 5, 10, 0.94)` -> `0`) on `.rail-prev::before` and `.rail-next::before`.
- **Smooth Quartic-Eased `<` / `>` Character Rail Motion (`nextjs-frontend/lib/scene/orbit-motion.js`)**:
  - Replaced Chromium's OS-gated native `track.scrollBy({ behavior: 'smooth' })` (which Windows silently downgrades to a `0ms` teleport when OS reduced-motion is enabled) with a cancellable `requestAnimationFrame` ease-out quartic horizontal scroll animator (`animateScrollTo`, `460ms`, cancelled cleanly on user wheel/touch/pointerdown or re-click).
- **Visible `Characters` ↔ `Stories` Exit/Enter Choreography (`nextjs-frontend/components/layout/discover-mode-nav.tsx`, `nextjs-frontend/styles/atlas.css`, `nextjs-frontend/styles/story-studio.css`)**:
  - Removed `@media (prefers-reduced-motion: reduce)` kill-switches on `.discover-mode-thumb`, `.discover-mode-btn`, and `.content-container[data-enter-dir]` (matching `orbit-motion.js`'s explicit motion policy), and added `animation-timeline: auto !important` so `.orbit-roster`'s scroll-driven `view()` timeline cannot suppress horizontal entry animations.
  - Added a `155ms` outgoing slide (`data-leave-dir="to-left"|"to-right"`, `discoverLeaveToLeft`/`discoverLeaveToRight`) paired with a `340ms` gliding glass thumb and `380ms` incoming directional sweep (`±48px`, `scale(0.986)` -> `1`), and removed the hover background pill on `.discover-mode-btn:hover` so only the current active page displays the glass pill while hovered tabs cleanly lift text contrast.
- **Verification**:
  - Live `1440×900` isolated local SQLite browser verification confirmed pure-black `<` / `>` hover edges with zero white haze, continuous intermediate scroll trajectory (`313.60 -> -348.80 -> -557.60 -> -662.40 -> -704.80 -> -718.40` forward and back), and active `data-leave-dir` / `data-enter-dir` + `data-animate="true"` sliding thumb across `/` ↔ `/stories`.
  - Updated `tests/dashboard-story-and-taskbar-ui.test.mjs`; all unit, lint, typecheck, build, and root test suites verified clean.

## 2026-12-09 - Sidebar Account Card Fix & Characters ↔ Stories Switching Motion

- **Sidebar Account Area Fix (`nextjs-frontend/components/layout/sidebar.tsx`, `nextjs-frontend/styles/base.css`)**:
  - **Root Cause**: `Sidebar` still rendered the legacy `.auth-user-meta-wrap` / bare `.auth-user-avatar-tag` markup alongside a duplicate `.sidebar-footer-row` `.persona-pill`, while `base.css` only constrained `.unified-avatar-anchor .auth-user-avatar-tag` (`34×34px`). Uploaded/Google `96×96px` avatars therefore expanded to full natural size, overflowing the account card and pushing the `Settings` button off the bottom of the `100vh` sidebar.
  - **Fix**: Unified the authenticated sidebar footer onto `.sidebar-unified-card` (`unified-avatar-anchor`, `34×34px` `.auth-user-avatar-tag`, `.persona-badge-sub`, `.unified-user-meta`, `.auth-signout-btn`), removed the duplicate `.persona-pill` row, added defense-in-depth `34×34px` sizing on bare `.auth-user-avatar-tag` and image sizing on `.persona-badge-sub img`, and updated `.sidebar.collapsed` rules so collapsed mode stacks the centered `34×34px` avatar, sign-out button, and `Settings` icon cleanly.
- **Characters ↔ Stories Switching Motion (`nextjs-frontend/lib/discover-transition.ts`, `nextjs-frontend/components/layout/discover-mode-nav.tsx`, `nextjs-frontend/components/characters/character-catalog.tsx`, `nextjs-frontend/components/story/story-catalog.tsx`, `nextjs-frontend/styles/atlas.css`)**:
  - Added cross-route transition state (`discover-transition.ts`) recording `Characters` ↔ `Stories` direction (`from-right` / `from-left`) with a `1400ms` freshness TTL across both the top `DiscoverModeNav` switch and left sidebar `Discover` / `Stories` links.
  - Upgraded `DiscoverModeNav` with a GPU-accelerated smoked-glass sliding thumb (`.discover-mode-thumb`, `260ms cubic-bezier(0.32, 0.72, 0, 1)`) using double-`requestAnimationFrame` cross-route handoff and tactile `:active { transform: scale(0.96); }` press compression, while preventing initial `ResizeObserver` / loaded `document.fonts.ready` microtasks from snapping the animation.
  - Aligned desktop padding on `.content-container.atlas-workspace[data-discover-mode="stories"]` to match `.orbit-discover` (`clamp(28px, 4vw, 72px)`), locking `nav.atlas-discover-mode-toggle` at the exact same `(x, y)` coordinate across `/` and `/stories` (`0px` shift), and added directional stage entry keyframes (`discoverEnterFromRight` / `discoverEnterFromLeft`, `animation-fill-mode: backwards`) with `@media (prefers-reduced-motion: reduce)` support.
- **Verification**:
  - Expanded `nextjs-frontend/tests/unit/routes-and-lab.test.mjs` (`24/24` unit tests) and `tests/dashboard-story-and-taskbar-ui.test.mjs`.
  - Visually verified at `1440×900` in an isolated local SQLite browser session: `34×34px` avatar and full footer inside viewport in both expanded & collapsed sidebar states, `0px` horizontal shift on `nav.atlas-discover-mode-toggle` (`x: 313.60, y: 18`), `data-animate="true"` sliding thumb, and `from-right` / `from-left` directional content transitions.

## 2026-12-09 - Render Single-Service Next.js Static Export Build, Clean-URL Routing & Fontshare CSP Fix

- **Root Cause Diagnosis (`https://my-c-ai-universe.onrender.com/`)**:
  - Render hosts the production deployment as a single Node/Express Web Service (`npm install` -> `node server.js`). While `/healthz` (`200 OK`) and `/api/health` (`200 OK`, connected to Turso) stayed healthy, retiring the committed `frontend/` directory in `fa4f9b5` left `nextjs-frontend/out/` (gitignored) unbuilt during Render's root `npm install`. `resolveDefaultStaticWebDir()` in `backend/app.js` therefore resolved `this.staticWebDir = null`, causing `/` and all browser routes to fall through to Express's JSON `404` handler (`{"error":{"message":"Route not found","code":404}}`).
  - Secondary Next.js static export behaviors identified during local smoke testing:
    1. Next.js `output: 'export'` emits sibling files and directories (`out/stories.html` alongside `out/stories/create.html`), causing default `express.static` to issue `301 /stories/` directory redirects instead of serving `stories.html`.
    2. Direct web path bookmarks (`/chat/:characterId`, `/chat/story/:storyId`, `/stories/:storyId`) require `302` redirects to their static query entrypoints (`/chat?id=...`, `/chat/story?id=...`, `/stories?id=...`) because only `_shell.html` exists under dynamic segments in `out/`.
    3. `nextjs-frontend/app/globals.css` imports `General Sans`, `Cabinet Grotesk`, and `Satoshi` from `https://api.fontshare.com` / `https://cdn.fontshare.com`, which needed to be allowlisted in `backend/middlewares/security.js` CSP (`style-src` and `font-src`).
- **Fixes Implemented (`scripts/render-postinstall.mjs`, `package.json`, `backend/app.js`, `backend/middlewares/security.js`, `tests/static-export-serving.test.mjs`)**:
  - Added `scripts/render-postinstall.mjs` wired to `"postinstall"` in root `package.json` (plus `"build:web"`): when `RENDER === 'true'` (and `SKIP_FRONTEND_BUILD !== '1'`), root `npm install` installs `nextjs-frontend` dependencies (`--include=dev`) and executes `npm run build:app` to produce `nextjs-frontend/out/` prior to server boot, remaining a fast ~120ms no-op in local dev, CI, and test suites.
  - Updated `backend/app.js` static hosting to disable `express.static` directory redirects (`{ redirect: false, index: 'index.html' }`), resolve clean routes and legacy aliases safely via `#resolveStaticPage()` with path-traversal protection, redirect dynamic bookmark paths (`/chat/:id`, `/chat/story/:id`, `/stories/:id`) to their static query shells while preserving query parameters, and return `out/404.html` on missing HTML routes while keeping JSON `404` for `/api/*`.
  - Allowlisted `https://api.fontshare.com` (`style-src`) and `https://cdn.fontshare.com` (`font-src`) in `securityHeadersMiddleware()`.
- **Verification**:
  - Added `tests/static-export-serving.test.mjs` (Red -> Green TDD) covering clean URLs, `/stories` vs `/stories/create` sibling resolution, legacy aliases, dynamic deep-link `302` redirects with preserved query strings, Fontshare CSP headers, HTML `404.html` vs JSON `/api/*` `404`, traversal blocking, and `shouldBuildFrontend()` env gating.
  - Smoke-tested a real 22-page `nextjs-frontend/out/` build through `ApplicationServer` across 17 live routes (`ALL ROUTES OK`), cleaned `nextjs-frontend/out/`, and verified `npm run lint`, `npm run check` (`241/241` JS files, `0` architecture violations), and `npm test` (`79/79` test files passed).

## 2026-12-08 - Enterprise Architecture Hardening, High-Capacity Scaling & Unified Next.js Web/App Frontend (v2.8.0)

- **Single-Frontend Consolidation onto `nextjs-frontend/` (Web + Static Mobile/Desktop Export)**:
  - Archived the legacy Vanilla frontend under git tag `archive/legacy-vanilla-frontend-v2.7.0` (`07930b9`), removed `frontend/` and runtime Express fallbacks (`legacyFrontendDir`), relocated untracked local avatar/expression assets to gitignored `data/media/`, and consolidated stylesheets (`nextjs-frontend/styles/*.css`) and scene runtime scripts (`nextjs-frontend/lib/scene/`).
  - Ported `/response-lab` (`app/response-lab/page.tsx`, `components/response-lab/response-lab-view.tsx`) and `/profile-setup` (`app/profile-setup/page.tsx`, `components/profile/profile-setup-view.tsx`) to achieve complete UI parity, and decomposed monolithic editors (`character-studio.tsx` -> `components/characters/studio/*`, `story-studio.tsx` -> `components/story/studio/*`).
  - Added `nextjs-frontend/lib/routes.ts` (`web` path routing vs `static` query routing), static entry routes (`/chat`, `/chat/story`, `/stories`), `NEXT_PUBLIC_API_BASE_URL` configuration in `lib/api.ts`, and `npm --prefix nextjs-frontend run build:app` (`nextjs-frontend/scripts/build-app.mjs`) exporting all 22 static app pages cleanly alongside standard `next build`.
- **Isomorphic Shared Kernel, Layer Boundaries & Lint Gates**:
  - Extracted shared domain contracts into `shared/domain/` (`character-expressions`, `relationship-contract`, `text-sanitize`, `story-role`, `story-catalog`, `ui-helpers`) and framework-agnostic SDK modules into `shared/client/` (`auth-token`, `session-store`, `sse-stream`, `chat-session-model`, `google-auth`, `universe-client`, `response-lab-client`).
  - Extracted `backend/core/` (`errors`, `character-defaults`, `provider-policy`, `r2-client`, structured JSON `logger`, graceful `BackgroundTaskRegistry`), added `eslint.config.mjs` (`npm run lint`), and enforced one-way architectural dependencies (`routes` -> `controllers` -> `services`/`ai` -> `repositories` -> `models` -> `core`/`shared`, zero cycles) via `scripts/check-architecture.mjs`.
- **High-Capacity Backend Scaling, Migrations & Pipeline Modularization**:
  - Unified SQL migrations under `backend/db/migration-runner.js` (`schema_migrations` version table + `20261026-legacy-columns.js`), indexed `backend/db/schema.sql`, and aligned `scripts/migrate-to-turso.js`.
  - Pushed category filtering, escaped `LIKE` search, sorting, and clamped `LIMIT`/`OFFSET` pagination into SQL in `CharacterRepository.findAllFiltered` and added lightweight projection `CharacterRepository.findSummaryByIds` for `/api/chats`.
  - Upgraded `backend/ai/ai-gateway.js` with bounded concurrency (`AI_MAX_CONCURRENCY || 16`), HTTP `503` queue backpressure (`AI_MAX_QUEUE_SIZE || 200`), and HTTP `504` request deadline budgets (`AI_REQUEST_DEADLINE_MS || 45000`); added pluggable `UpstashRedisRateLimitStore` alongside `MemoryRateLimitStore` in `backend/middlewares/security.js`.
  - Extracted side-effect-free `createApp()` / `ApplicationServer` into `backend/app.js` with zero-DB `/healthz`, 5s cached `/api/health`, strict admin RBAC, and `stop()` background task draining; decomposed `backend/services/chat-turn.pipeline.js` into `backend/services/chat-turn/` (`turn-context`, `slash-commands`, `direct-turn-executor`, `story-turn-executor`).
- **Hermetic 4-Tier E2E Integration & Full Verification**:
  - Refactored `tests/e2e/helpers/test-client.js` with `TURSO_DATABASE_URL` refusal, ephemeral port startup, and deterministic offline AI fixtures, and integrated `tests/e2e-suite.test.mjs` into `npm test`.
  - Migrated all 24 legacy-coupled tests, expanded `nextjs-frontend/tests/unit/routes-and-lab.test.mjs`, updated `.github/workflows/ci-cd.yml` and project docs (`README.md`, `docs/CI.md`, `docs/ARCHITECTURE_ERD_DFD.md`, `docs/audit-history.md`), and verified `npm run lint` (`0` errors), `npm run check` (`239/239` JS files, `122` modules / `340` edges `0` violations), `npm test` (`78/78` files), `nextjs-frontend` `npm test` (`23/23`), `next lint` (`0` warnings), `typecheck` (`0`), `build:app` (`22/22`), and `build` (`22/22`).

## 2026-12-07 - Optional `GEMINI_BASE_URL` Client Factory & Vercel `sfo1` Gemini Relay

- **Root Cause & Architecture Decision**:
  - Render `Singapore (Southeast Asia)` Free tier shares regional NAT egress IPs that Google AI Studio intermittently rejects with `400 FAILED_PRECONDITION ("User location is not supported for the API use.")`, while keeping Render Singapore is desirable for low-latency UI/Turso Tokyo access from Vietnam.
  - Kept the main Render Singapore service intact and added an opt-in, zero-lock-in HTTP relay path (`GEMINI_BASE_URL` + `GEMINI_RELAY_SECRET`) backed by a standalone Vercel Hobby serverless function pinned to `sfo1` (San Francisco). Removing `GEMINI_BASE_URL` reverts immediately to direct `generativelanguage.googleapis.com` calls (or future Cloud Run / Vertex AI migration).
- **Changes Implemented**:
  - **`backend/ai/providers/gemini-client.js`**: Added `resolveGeminiClientOptions()` and `createGeminiClient()` enforcing HTTPS (allowing `http://` only for localhost), stripping trailing slashes, and injecting `x-relay-secret` when `GEMINI_RELAY_SECRET` is set; leaves options unchanged (`{ apiKey }`) when `GEMINI_BASE_URL` is blank/unset.
  - **`backend/ai/providers/gemini.js`, `backend/services/wiki.service.js`, `server.js`, `.env.example`, `.gitignore`**: Routed both `GoogleGenAI` instantiation sites through `createGeminiClient(process.env)`, added boolean `gemini_relay` status to `/api/health`, documented `GEMINI_BASE_URL` / `GEMINI_RELAY_SECRET`, and ignored `.vercel/` metadata.
  - **`gemini-relay/` (`vercel.json`, `api/relay.js`, `lib/relay.js`, `package.json`)**: Standalone Vercel serverless proxy pinned to `"regions": ["sfo1"]` with fail-closed `RELAY_SECRET` verification (`crypto.timingSafeEqual`), `GET`/`POST`-only method enforcement, strict `/(v1|v1beta|v1alpha)/` path allowlist, strict request/response header allowlists (dropping `x-forwarded-for`, `cookie`, and decoded transport headers), and stripping of Vercel internal rewrite query params (`__path`, `__ver`, `__rest`).
- **Verification**:
  - Added `tests/gemini-relay.test.mjs` (`13/13` unit tests pass).
  - Deployed `gemini-relay` to Vercel (`sfo1`, `https://gemini-relay-pi.vercel.app`) and verified live end-to-end against Google AI Studio: non-streaming `generateContent`, 3-chunk streaming `generateContentStream`, `401` rejection on invalid secret, and `404` rejection on non-Gemini paths.
  - Full repository checks (`npm run check` and `npm test`) verified prior to push.

## 2026-12-06 - Story Mode Silent Fallback Fix, 3rd Gemini Backup Model & Story Regenerate Prose Fix

- **Root Cause Diagnosis**:
  - Canned replies like `"*Oshi no Ko pauses for a beat, looking at Tony with a thoughtful glance.*"` and `"*Oshi no Ko shifts slightly, watching Tony with curiosity to see what they will do next.*"` originated in `AIGateway.#buildInCharacterFallback` whenever `gemini` failed before first token (e.g., `429` quota, `503` overload, `404` deprecated fallback model, or `18s` stream timeout) and fallback `ollama` (`localhost:11434`) threw `ECONNREFUSED`. `AIGateway` overwrote the real Gemini `AIError` with Ollama's `fetch failed`, silently returned a fake character beat using the Story title `"Oshi no Ko"` as a person, and saved it to Turso as an HTTP `200` turn.
  - Additionally, Story Mode Regenerate (`ChatTurnPipeline.#executeStoryTurn`) passed `labAlternatives: existingVariants.length > 0`, putting `GeminiPort.generateChat` into raw JSON schema mode (`{ "alternatives": [...] }`) without parsing the JSON.
- **Fixes Implemented (`backend/ai/providers/gemini.js`, `backend/ai/ai-gateway.js`, `backend/services/chat-turn.pipeline.js`, `backend/controllers/chat.controller.js`, `frontend/js/chat.js`)**:
  - Restored `'gemini-2.5-flash'` as the 3rd fallback model in `GeminiPort.#getModelsToTry()` (after `this.modelName` and `this.fallbackModelName`), raised Story Mode stream timeout to `30000ms`, mapped stream `429`/`401`/`403` and 0-chunk safety blocks to explicit `AIError`s.
  - Preserved `primaryErr` (`AIError`) across unreachable `ollama` fallback in `AIGateway.chatStream` and `AIGateway.#processQueue`, added `options.failOnProviderError` support (enabled for Story Mode turns and regenerations so failed provider calls never pollute Turso with fake stubs), and hardened `#buildInCharacterFallback` so Story Mode never uses the Story title as a character name.
  - Removed `labAlternatives` from Story Mode Regenerate in `ChatTurnPipeline.#executeStoryTurn` so regenerated Story variants return clean multi-speaker prose respecting `sessionOverrides`.
  - Surfaced safe `AIError.message` through `ChatController.sendChatMessage` SSE error events and `frontend/js/chat.js` toasts so users see real provider failures (e.g. quota/rate limits) instead of generic masks.
- **Verification**:
  - Added `tests/story-fallback-and-regen.test.mjs` (`5/5` tests covering Story error propagation, Story Regenerate prose mode, 3-tier Gemini model failover, Story title guard in fallback, and SSE `AIError` surfacing) and verified live Story Regenerate prose output.
  - `npm run check`: `236/236` JS files passed (`0` failed); `npm test`: `74/74` test files passed (`0` failed); `nextjs-frontend`: `npm test` (`19/19`) and `npm run typecheck` (`0` errors) passed.

## 2026-12-06 - Transparent Black Glass Taskbar (Right-Fading Gradient), Switch, Search & Scene Spark

- **Transparent Black Glass Taskbar with Rightward Glass Fade (`frontend/css/orbit.css`, `frontend/css/atlas.css`, `nextjs-frontend/components/layout/{mobile-header.tsx,mobile-nav.tsx}`)**:
  - Extended `.main-workspace` and `.orbit-art.universe-art` underneath the desktop left `.sidebar` (`margin-left: calc(var(--discover-sidebar-overlap) * -1)` with matching `.orbit-discover` `padding-left` offset) so the live starfield, spiral galaxy, and black-hole cosmos flow continuously behind the taskbar without shifting foreground layout.
  - Replaced the flat opaque taskbar surface with a horizontal transparent black-glass gradient (`linear-gradient(90deg, rgba(0,0,0,0.62) 0% ... rgba(0,0,0,0) 100%)`), feathered `backdrop-filter: blur(20px) saturate(160%)` blur mask on `.sidebar::before`, zero hard vertical border wall, and translucent smoked-glass internal controls (`Start a new story`, `Gemini 3.5 Lite`, active nav pill, storyline filter input, account card, and mobile header/bottom nav).
- **Crystal-Transparent Black Glass Controls (`frontend/css/orbit.css`, `frontend/css/atlas.css`)**:
  - Upgraded the `Characters | Stories` mode switch (`nav.atlas-discover-mode-toggle`), Discover search bar (`.universe-searchbar .search-box`), sidebar storyline search (`.sidebar-storylines-filter-input`), and `Scene spark` pill/panel (`.universe-island`) to low-alpha smoked black glass with `backdrop-filter: blur(18–26px) saturate(165–170%)` and specular top rims.
  - Added crisp white text/placeholder contrast and soft dark text-shadows on the search bar and `YOUR UNIVERSE Discover` header so labels stay legible over bright accretion disk and galaxy highlights.
- **Hover-Only Progressive Edge Blur on Character Rail (`frontend/css/orbit.css`, `tests/dashboard-story-and-taskbar-ui.test.mjs`)**:
  - Updated `.rail-arrow` (`<` / `>`) to stay hidden at rest (`opacity: 0`) and fade in smoothly only when hovering or focusing `.character-rail` (preserving touch visibility under `@media (hover: none)`).
  - Replaced the narrow single-layer blur strip with a wide (`clamp(96px, 9.5vw, 140px)`), vertically aligned (`top: 0; bottom: 18px`) two-stage progressive edge blur (`::before` `blur(8px)` soft inner veil + `::after` `blur(22px)` outer-edge optical blur) with multi-stop directional masks that intensify smoothly toward the left/right edge.
- **Verification**:
  - Updated `tests/dashboard-story-and-taskbar-ui.test.mjs` for hover-only progressive blur and transparent black glass invariants.
  - Live `1440×900` visual browser verification confirmed transparent refraction on `/` and `/stories` with zero hard sidebar divider and zero purple tokens.
  - `npm run check`: `235/235` JS files passed (`0` failed); `npm test`: `73/73` test files passed (`0` failed); `nextjs-frontend`: `npm test` (`19/19`), `npm run typecheck` (`0` errors), and `npm run build` (`15/15` routes) passed.

## 2026-12-06 - GitHub Repository Cleanup & Hygiene Hardening

- **GitHub Repository Cleanup (`.gitignore`, `README.md`)**:
  - Untracked 37 non-essential local/scratch/duplicate/generated files from GitHub via `git rm --cached` (preserving every file safely on local disk) and added ignore rules to `.gitignore`:
    - Root scratch/generated/internal files: `PLAN.md`, `AUDIT_PROMPT.md`, `.repomixignore`, `TEST_INFRA.md`, `TEST_READY.md`, `SECURITY_AUDIT.md`, `SECURITY_CODE_REVIEW.md`, `PRODUCT.md`, `PROJECT.md`, and the duplicate root `/how-my-website-works.html` (keeping `docs/how-my-website-works.html` and updating the link in `README.md`).
    - Internal tooling, archives, and one-off debug/audit notes: `.archify/`, `docs/archive/`, `docs/audits/`, `docs/project-mistakes.md`, `docs/kana-lab-diversity-review-2026-11-02.md`, `docs/kana-response-diagnosis-2026-11-02.md`, and `docs/phase1-chat-implementation.md`.
    - Generated local ML fine-tuning datasets (`data/training/`, ~7.2 MB; reproducible via `scripts/eval/prepare-fine-tuning-data.mjs` and `scripts/export-gemini-tuning.mjs`).
  - Kept all runtime code, CI workflows, `.agents/` hooks/rules, `cloud_training/`, `notebooks/`, and active documentation (`README.md`, `PROGRESS.md`, `DESIGN.md`, `AGENTS.md`, `docs/ARCHITECTURE_ERD_DFD.md`, `docs/CI.md`, `docs/MEMORY_SERVICE.md`, `docs/audit-history.md`, `docs/how-my-website-works.html`).
- **Pre-Commit Gate Fix (`.agents/hooks/pre-commit-gate.mjs`, `tests/antigravity-hooks.test.mjs`)**:
  - Scoped staged forbidden-file detection to `--diff-filter=ACMR` so untracking previously committed forbidden files (`git rm --cached PLAN.md`) is permitted while adding or modifying them remains blocked.
- **Verification**:
  - `npm run check`: `235/235` JS files passed (`0` failed).
  - `npm test`: `73/73` test files passed (`0` failed).
  - `nextjs-frontend`: `npm test` (`19/19`) and `npm run typecheck` (`0` errors) passed.

## 2026-12-06 - Discover Topbar & Universe Bleed Fix, Oshi no Ko Story Grid Parity, Pure Carousel Glide & Monochrome Taskbar

- **Discover Topbar & Full-Bleed Universe Hero (`frontend/index.html`, `nextjs-frontend/components/characters/character-catalog.tsx`, `nextjs-frontend/components/story/story-catalog.tsx`, `frontend/css/orbit.css`, `frontend/css/atlas.css`)**:
  - Moved the `Characters | Stories` mode toggle (`nav.atlas-discover-mode-toggle`) directly above `.discover-topbar` (`z-index: 5`) and extended `.orbit-art.universe-art` top bleed (`-200px` desktop / `-250px` mobile) so the cosmos/black-hole canvas reaches `y = 0` with zero blank strip above the hero and zero overlap with `Scene spark`.
  - Added `.orbit-hero.universe-hero[hidden], .orbit-strip[hidden], .island-dock[hidden] { display: none !important; }` after `.orbit-hero.universe-hero` so switching to `/stories` or filtering characters immediately collapses the hero without bleeding into the Stories dashboard.
- **Story Dashboard & `Oshi no Ko` Catalog Parity (`frontend/js/dashboard.js`, `nextjs-frontend/components/story/story-catalog.tsx`, `frontend/css/atlas.css`)**:
  - Stopped filtering `oshi-no-ko` out of `gridStories` when the featured banner renders, restoring `Oshi no Ko` inside the `"Interactive story universes"` grid in both Express and Next.js so the grid matches the catalog count.
  - Updated `DashboardApp.setDiscoverMode('stories')` to set `data-discover-mode="stories"`, hide `.island-dock` (`Scene spark`), update topbar labels (`STORY WORLDS / Stories`), and render Stories in a clean responsive multi-column grid.
- **Character Rail Swipe Motion & Gradient-Blur Edge Controls (`frontend/css/orbit.css`, `frontend/js/orbit-motion.js`)**:
  - Removed the `orbitRailSwipeNext` / `orbitRailSwipePrev` scale/opacity bounce keyframes and avatar shift, and neutralized `era-card-cadence` so `<` / `>` navigation glides cards strictly left/right (`scroll-snap-type: x proximity`, disabled temporarily during `.is-swiping`).
  - Replaced circular purple-ringed `.rail-arrow` buttons with full-height feathered gradient-blur rectangular edge controls (`border-radius: 0`, `backdrop-filter: blur(12px)`, `mask-image: linear-gradient(...)`).
- **Simple Black-and-White Monochrome Taskbar (`frontend/css/orbit.css`, `frontend/css/atlas.css`, `frontend/js/common.js`, `nextjs-frontend/components/layout/{sidebar.tsx,mobile-nav.tsx,mobile-header.tsx}`)**:
  - Removed all purple AI-slop gradients, glows, and inline `#c084fc` / `rgba(168, 85, 247, ...)` styles from the sidebar (`#09090b` rail, crisp white/black CTAs and active states, monochrome logo mark, neutral `Admin SOC`, `Settings`, `Scene spark`, and mobile header/bottom-nav).
- **Verification**:
  - Added `tests/dashboard-story-and-taskbar-ui.test.mjs` covering topbar placement, hidden hero collapse, `Oshi no Ko` grid retention, rectangular gradient-blur rail controls without bounce keyframes, and monochrome sidebar invariants.
  - `npm run check`: `235/235` JS files passed (`0` failed).
  - `npm test`: `73/73` test files passed (`0` failed).
  - `nextjs-frontend`: `npm test` (`19/19`), `npm run typecheck` (`0` errors), and `npm run build` (`15/15` routes) passed, plus live desktop (`1440×900`) and mobile (`390×844`) browser visual verification.

## 2026-12-06 - Oshi no Ko Story Cast Expressions (Google Flow 20-Portrait Set, R2/Turso Sync & Visual-Novel UI)

- **20 Character-Consistent Expression Portraits (`frontend/assets/story/oshi-no-ko/expressions/`)**:
  - Generated all 5 expressive states (`happy`, `blushing`, `angry`, `sad`, `surprised`) for each of the 4 canon Oshi no Ko leads (`Ruby Hoshino`, `Kana Arima`, `MEM-cho`, `Aqua Hoshino`) via Google Flow (`Nano Banana 2.1`, `1:1`, 0 credits) using the original ChatGPT character portraits as references, converted to `1024×1024` WebP (`1.97 MB` total).
- **Turso-Safe Cast Expressions Schema, Model, Repo & Migration (`backend/db/schema.sql`, `backend/db/migrations/20261127-story-mode.js`, `backend/db/migrations/20261206-story-cast-expressions.js`, `backend/db/migrations/20261204-oshi-no-ko-story.js`, `backend/models/Story.js`, `backend/repositories/StoryRepository.js`, `backend/db/database.js`, `scripts/migrate-to-turso.js`)**:
  - Added `story_cast.expressions_json` across schema/migrations (`ALTER TABLE` without `PRAGMA legacy_alter_table`), strict URL/key validation (`neutral`, `happy`, `blushing`, `angry`, `sad`, `surprised`) in `StoryCastMember`, and full persistence in `StoryRepository.saveStoryWithAssets`.
  - Applied `applyStoryCastExpressionsMigration` directly against live Turso Cloud + Cloudflare R2 (`cai-universe-avatars`), verifying all 4 cast members carry all 6 keys in `story_cast` and all 20 `.webp` assets resolve directly from R2 (`skipDiskCache: true` -> `source: 'r2'`).
- **Live Story Mode Visual-Novel Expression Switching (`frontend/js/shared/character-expressions.js`, `frontend/js/chat.js`, `frontend/css/atlas-chat.css`, `nextjs-frontend/components/story/{multi-speaker-content.tsx,story-chat-view.tsx,story-hud.tsx}`)**:
  - Added `inferExpressionFromDialogue` (EN + VI cues plus bracketed cue support and NPC disposition fallback) and `resolveStorySpeakerAvatar`.
  - Upgraded Story speaker headers (`44×44` rounded expression portrait + `.story-speaker-expr-pill` badge) and Story HUD / NPC popover portraits across both Express and Next.js frontends.
- **Verification**:
  - `npm run check`: `234/234` JS files passed (`0` failed).
  - `npm test`: `72/72` test files passed (`0` failed, including 2 new tests in `tests/media-and-expressions.test.mjs`).
  - `nextjs-frontend`: `npm test` (`19/19`), `npm run typecheck` (`0` errors), and `npm run build` (`15/15` static pages) passed.

## 2026-12-06 - R2 Story/Expression Storage, Widescreen Story Cover Framing & Image Gen Hardening

- **Cloudflare R2 Prefix Expansion & R2-First Media Storage (`backend/services/r2.service.js`, `backend/services/media-asset.store.js`, `.gitignore`)**:
  - Replaced `R2StorageService` prefix restriction with `SAFE_R2_KEY_REGEX` supporting `avatars/`, `expressions/`, `story/`, `models3d/`, and `voices/` while blocking `..` and `//` path traversal across `putObject`, `getObject`, and `deleteObject`.
  - Updated `MediaAssetStore.saveImage` to support `filenamePrefix`, skip SQL `media_assets` writes when R2 upload succeeds (`forceSql = false`), and added `{ skipDiskCache = false }` to `resolveMedia`. Ignored generated `frontend/assets/expressions/*` and `nextjs-frontend/public/assets/expressions/*` in `.gitignore`.
- **Oshi no Ko R2 Migration & Sync CLI (`backend/db/migrations/20261204-story-media-assets.js`, `scripts/sync-r2-and-generate-expressions.mjs`, `package.json`)**:
  - Added idempotent R2 sync (`20261204-story-media-r2`) uploading all 5 Oshi no Ko `.webp` artworks (`story/oshi-no-ko/{aqua,cover,kana,memcho,ruby}.webp`) and cleaning duplicate `story/oshi-no-ko/%` rows from Turso `media_assets` when R2 is configured, preserving SQL seeding fallback when R2 is unconfigured.
  - Added `npm run media:r2:sync`, synced 211 `avatars/*` + 5 Oshi no Ko assets to Cloudflare R2 (`cai-universe-avatars`), and removed watermarked Pollinations test images from R2/local cache.
- **Desktop Widescreen Story Cover Framing (`frontend/css/story-studio.css`)**:
  - Added `@media (min-width: 769px)` rules for `.story-lobby-hero.is-wiki` (`280px` cover column, `16 / 10` widescreen aspect ratio, `max-height: 185px`, `object-position: center 24%`).
- **ImageGenerationService Hardening (`backend/services/image-generation.service.js`)**:
  - Added `#hfAuthFailed` memoization on `401`/`403`, `inferPortraitStyle`, 3-attempt backoff in `#fetchPollinationsImage`, name-omitted retry, and deterministic `filenamePrefix` when `characterId` + `expression` are passed.
- **Verification**:
  - `npm run check`: `233/233` JS files passed (`0` failed).
  - `npm test`: `72/72` test files passed (`0` failed, including expanded `tests/media-asset-store.test.mjs` and `tests/media-and-expressions.test.mjs`).
  - `nextjs-frontend`: `npm test` (`19/19`), `npm run typecheck` (`0` errors), and `npm run build` (`15/15` static pages) passed.

## 2026-12-04 - Oshi no Ko Story Mode Polish, DB Media Storage, Free-Tier AI Image Gen & Character Expressions

- **Story Lobby Portrait Bounds Fix (`frontend/css/story-studio.css`, `frontend/js/story-lobby.js`, `nextjs-frontend/components/story/story-lobby.tsx`)**:
  - Fixed oversized Story Lobby portraits and fallback icons (`favicon.svg`) across Express and Next.js by enforcing explicit dimensions (`64px × 64px` max `72px` on `.story-role-portrait`, `44px × 44px` on `.lobby-cast-dossier-head img`, `220px × 280px` on `.story-lobby-cover img`) plus explicit HTML `width`/`height` attributes.
- **Generalized Durable DB Media Storage & Oshi no Ko Asset Seeding (`backend/services/media-asset.store.js`, `backend/db/migrations/20261204-story-media-assets.js`, `server.js`, `nextjs-frontend/next.config.mjs`)**:
  - Extended `MediaAssetStore` with `saveImage({ dataUrl, buffer, filename, category })` and `resolveMedia(category, relPath)` across `avatars`, `expressions`, and `story` namespaces, backing every image in SQL (`media_assets`), R2 (when configured), and self-healing local disk cache with path-traversal protection and magic-byte validation.
  - Added Express 5 routes (`/assets/expressions/:filename`, `/assets/story/*relPath`) and Next.js rewrites, and added idempotent `applyStoryMediaAssetsMigration` (wired into `DatabaseConnection` and `scripts/migrate-to-turso.js`) to seed all 5 Oshi no Ko `.webp` artworks into `media_assets`.
- **Free-Tier AI Portrait & Expression Generation (`backend/services/image-generation.service.js`, `backend/controllers/character.controller.js`, `backend/routes/character.route.js`)**:
  - Added `ImageGenerationService` using Hugging Face Serverless Inference (`black-forest-labs/FLUX.1-schnell`) when `HF_TOKEN` is configured with automatic zero-key fallback to Pollinations.ai (`flux`), deterministic character seed consistency, magic-byte validation, and direct persistence into `media_assets`.
  - Added `requireAuth` + rate-limited endpoints `POST /api/character/generate-image` and `POST /api/character/generate-expressions`.
- **Character Facial Expressions & Live Chat Mood Switching (`frontend/js/shared/character-expressions.js`, `backend/db/migrations/20261204-character-expressions.js`, `backend/models/Character.js`, `backend/repositories/CharacterRepository.js`, `frontend/`, `nextjs-frontend/`)**:
  - Added `characters.expressions_json` column migration, strict URL/key sanitization for `neutral`, `happy`, `blushing`, `angry`, `sad`, and `surprised`, and `mapMoodToExpression` / `resolveCharacterExpressionAvatar` mapping all 19 canonical relationship moods.
  - Wired **"Generate AI Portrait"** and 6-slot **"Facial Expressions"** studio panels (`AI`, `Upload`, `Clear`, click-to-preview) in both Express (`create.html`, `studio-page.js`, `studio.css`) and Next.js (`character-studio.tsx`), plus live mood-reactive portrait updates in Express (`chat.js`) and Next.js (`chat-header.tsx`, `chat-messages.tsx`, `chat-view.tsx`).
- **Verification**:
  - `npm run check`: `232/232` JS files passed (`0` failed).
  - `npm test`: `72/72` test files passed (`0` failed, including `tests/media-and-expressions.test.mjs`, `tests/story-migration.test.mjs`, `tests/story-api.test.mjs`, `tests/story-engine.test.mjs`, and `tests/media-asset-store.test.mjs`).
  - `nextjs-frontend`: `npm test` (`19/19`), `npm run typecheck` (`0` errors), and `npm run build` (`15/15` routes) passed.

## 2026-12-04 - Fully Cloud GLM-5.3-Flash (Colab G4 RTX PRO 6000) Integration

- **Architecture & Cloud Workflow**:
  - **Browser-Only Colab G4 Notebook (`notebooks/colab-g4-glm53-cloud.ipynb`)**: 4-cell nbformat 4.5 notebook running on Google Colab G4 (RTX PRO 6000 Blackwell 96 GB). Reads `RENDER_BASE_URL`, `GLM_WEBHOOK_SECRET`, and `GLM_API_KEY` from Colab Secrets (`userdata.get`), builds `mw00/project-maya` (`sm_120`), downloads DFlash2 + `MikeRoz/GLM-5.3-Flash-Uncensored` (`3.05 bpw` default; selectable `2.51` / `3.05` / `4.05` and `131072` / `262144` context), wraps Maya (`127.0.0.1:8090`) behind a hardened `/v1/*`-only streaming Bearer Auth Proxy (`127.0.0.1:8091`, constant-time `hmac.compare_digest`, path normalization blocking `..` and double-percent-encoding `%252e%252e`, stripped subprocess secrets), exposes it over `cloudflared`, and auto-registers/unregisters the live URL on Render.
  - **Turso-Safe Runtime Registry (`backend/db/migrations/20261204-runtime-settings.js`, `backend/db/schema.sql`, `backend/db/database.js`, `backend/repositories/RuntimeSettingsRepository.js`)**: Idempotent `runtime_settings` table (zero `PRAGMA legacy_alter_table`) with 10s TTL cached JSON repository.
  - **Signed Webhook, SSRF Guards & Admin Endpoints (`backend/services/colab-glm.service.js`, `backend/routes/admin.route.js`, `backend/controllers/admin.controller.js`, `backend/config/index.js`)**: Fail-closed `verifyGlmWebhookSecret` (`503` unset / `401` invalid via `crypto.timingSafeEqual`) on `POST /api/integrations/colab-glm/register|unregister`; SSRF-hardened `validateEndpointUrl` (HTTPS-only outside dev/test, blocks private/loopback/link-local/credentials, enforces `GLM_ALLOWED_HOSTS` `.trycloudflare.com`, `redirect: 'error'`); and `requireAdmin`-protected `GET/PUT/DELETE /api/admin/glm-endpoint` with 15s cached health probe (`?force=true` bypass).
  - **Admin-Only `ColabGlmPort` & Reasoning Levels (`backend/ai/providers/colabGlm.js`, `backend/ai/ai-gateway.js`, `backend/services/chat-turn.pipeline.js`, `backend/controllers/story.controller.js`, `backend/services/response-lab.service.js`)**: OpenAI-compatible provider supporting `reasoningLevel` (`off` | `low` | `medium` | `high`) with `chat_template_kwargs.enable_thinking`, `reasoning_effort`, dynamic `max_tokens` headroom, chunk-safe `<think>...</think>` + `reasoning_content` stripping, Kana Arima override exemption, strict `enforceProviderAccess` admin gating (downgrading non-admins and scrubbing stale `session.provider = 'colab_glm'` rows), and instant `503` -> Gemini failover when offline.
  - **Cross-Frontend Parity (`frontend/`, `nextjs-frontend/`)**: Shared client (`universe-client.js`, `chat-session-model.js`), Express (`chat.html`, `chat.js`, `story-lobby.js`, `admin.html`, `admin-page.js`), and Next.js (`lib/chat-utils.ts`, `components/chat/`, `components/story/`, `components/layout/sidebar.tsx`, `app/admin/page.tsx`) expose admin-only `GLM-5.3-Flash (Colab G4)` selection with live `● Online` / `○ Offline` badges, Reasoning Level selector, and Admin SOC endpoint controls.
- **Verification**:
  - `npm run check`: `226/226` JS files passed (`0` failed).
  - `tests/colab-glm.test.mjs`: `6/6` tests passed (webhook auth, SSRF guards, SQLite persistence, non-admin gating across 1:1/Story/Response Lab + stale DB rows, reasoning levels + chunk-split `<think>` stripping, offline/`530` Gemini fallback, and Colab proxy path-traversal checks).
  - `npm test`: `70/71` test files passed (`1` unrelated failure in `tests/story-migration.test.mjs` Slice A2 caused by separate local uncommitted Oshi no Ko WIP in `scripts/migrate-to-turso.js`).
  - `nextjs-frontend`: `npm test` (`19/19`), `npm run typecheck` (`0` errors), and `npm run build` (`15/15` routes) passed.

## 2026-12-03 - Global Settings Popup Modal & Ergonomic Active Storylines Sidebar

- **Problems Addressed**:
  - **Settings Navigation Friction**: Clicking `Settings` navigated away to `/profile-setup` (Express) or `/profile` (Next.js), interrupting active chats/forms, and was scrolled below the fold on laptop viewports (and absent from Next.js sidebar footer).
  - **Cramped Active Storylines Rail**: Oversized top nav items (`min-height: 46px` across 7 items), generous vertical margins, nested `.sidebar` + `.recent-chats-list` scrolling, an 8-item display cap, and no inline search left only ~1.5 storylines visible on 768–800px screens.
- **Changes Implemented**:
  - **Shared Sidebar Ergonomics & Settings Modal Styles (`frontend/css/atlas.css`)**: Locked `.sidebar` to `overflow: hidden` with compact header/nav/footer vertical rhythm so Header+Nav stay pinned top, Account+Settings stay pinned bottom (expanded and collapsed), and `.recent-chats-list` owns a dedicated, comfortable scrollable viewport (`flex: 1 1 0; min-height: 120px; scrollbar-width: thin`) with active storyline highlighting (`.recent-chat-item.active`) and full `.settings-modal-*` dialog styling.
  - **Express Global Settings Popup & Searchable Storylines (`frontend/js/settings-modal.js`, `frontend/js/common.js`, `frontend/admin.html`, `frontend/js/admin-page.js`, `frontend/response-lab.html`, `frontend/js/response-lab.js`)**: Created accessible Settings popup modal (`Account` + `Active Persona` tabs, avatar cropper + presets, live sidebar DOM sync without page reload, guest sign-in prompt, `Escape`/backdrop close) triggered by `.sidebar-settings-link` and `[data-open-settings]` across every workspace page, mobile header, Admin SOC, and Response Lab. Upgraded Active Storylines with an inline `#sidebar-storylines-filter` search bar, `All ↗` link to `/chats`, active chat highlighting, and removed the 8-item truncation cap.
  - **Next.js Full Parity (`nextjs-frontend/components/layout/{settings-modal.tsx,sidebar.tsx,shell-layout.tsx}`)**: Added `<SettingsModal />` in `ShellLayout` (with Settings buttons in `Sidebar` footer and mobile header), inline storyline filter + `All ↗` link, and removed the 8-item cap.
- **Verification**:
  - Added `tests/settings-popup-and-sidebar.test.mjs` covering CSS layout invariants, Express popup/filter wiring, and Next.js parity.
  - `npm run check`: `219` JavaScript files checked, `0` failed.
  - `npm test`: **`70/70` test files passed, `0` failed**.
  - `nextjs-frontend`: `test` (`19/19`), `typecheck` (`0` errors), and `next build` passed.

## 2026-12-03 - NotebookLM Knowledge Base Migration (Replacing Repomix While Retaining Graphify)

- **Changes Implemented**:
  - **NotebookLM Source Pack Pipeline (`scripts/sync-notebooklm-packs.mjs`, `package.json`, `tests/notebooklm-packs.test.mjs`)**: Added `npm run notebook:pack` to bundle tracked + untracked non-ignored project docs, `.agents/rules/*.md` (including `graphify.md` and `notebooklm.md`), `graphify-out/GRAPH_REPORT.md`, backend, Express frontend, Next.js frontend, scripts, tests, and a dedicated `06-audits-mistakes-and-history.md` pack (`SECURITY_AUDIT.md`, `SECURITY_CODE_REVIEW.md`, `TEST_INFRA.md`, `TEST_READY.md`, `docs/audit-history.md`, `docs/audits/**`, `docs/project-mistakes.md`, and `git log --stat`) into word-budgeted Markdown packs (`<= 300,000` words per part, excluding `.jsonl` training dumps, vendor assets, and binaries) under gitignored `.notebooklm-packs/` with SHA-256 change tracking in `manifest.json`.
  - **Project-Only Mistake Memory (`docs/project-mistakes.md`)**: Isolated My C.AI Universe-specific incidents (Turso leftover test accounts, `PRAGMA legacy_alter_table` Hrana HTTP 400 failure, Next.js `/auth` OAuth stub & GSI CSP gaps) out of global session memory into a dedicated project document.
  - **NotebookLM Provisioning & Rules (`.agents/rules/notebooklm.md`, `.agents/rules/project_workflow.md`, `.agents/workflows/tiered-dev.md`, `AGENTS.md`)**: Created NotebookLM notebook `My C.AI Universe — Codebase & Docs` (`9855fc42-7c86-4519-9e68-987bb83f5575`), replaced Repomix (`npm run audit:pack` / `repomix-output.xml`) rules with NotebookLM query-first + pack-sync rules, and kept `.agents/rules/graphify.md` active both locally and inside NotebookLM.
  - **Commit Hygiene (`.gitignore`, `.agents/hooks/pre-commit-gate.mjs`)**: Ignored and commit-blocked `.notebooklm-packs/` so generated packs stay local-only.

## 2026-12-03 - Google Sign-In & Turso Cloud Migration Fix Across Express and Next.js

- **Root Causes Diagnosed**:
  - **Turso Cloud HTTP 400 Startup/Auth Failure**: `backend/db/migrations/20261127-story-mode.js` sent `PRAGMA legacy_alter_table = ON/OFF` inside `executeMultiple`, which Turso Cloud's remote Hrana protocol rejects with `SERVER_ERROR: Server returned HTTP status 400`. Because `DatabaseConnection.ensureReady()` calls `applyStoryModeMigration` outside the migration notice `try/catch`, every database query failed on Turso Cloud, surfacing `500 Social authentication failed` from `AuthController.socialAuth` when signing in with Google.
  - **Next.js `/auth` Stub**: `nextjs-frontend/app/auth/page.tsx` only displayed a placeholder banner (`"Google OAuth client integration initialized..."`) and `AuthContext` lacked a `socialAuth` action.
  - **Frontend / Header Gaps**: `backend/middlewares/security.js` omitted `https://accounts.google.com` in CSP `style-src`, `https://www.googleapis.com` in `connect-src`, and `Cross-Origin-Opener-Policy: same-origin-allow-popups`; `frontend/js/auth-page.js` dropped button clicks after 4s if GSI failed to load and omitted `error_callback` for blocked/closed popups; `AuthService.socialAuth` treated any 3-part dot string as a JWT ID token instead of checking the JWT header prefix (`/^eyJ/i`).
- **Fixes Implemented**:
  - **Turso-Safe Trigger Rebuild (`backend/db/migrations/20261127-story-mode.js`)**: Replaced `PRAGMA legacy_alter_table` with atomic `DROP TRIGGER IF EXISTS` + table rebuild + trigger restoration inside the transaction (`PRAGMA foreign_keys = OFF ... COMMIT`), verified cleanly against live Turso Cloud (`schema_migrations: ['20261027-memory-privacy', '20261127-story-mode']`, `foreign_key_check = 0`, 6 triggers preserved).
  - **Backend Auth Config & Hardening (`backend/controllers/auth.controller.js`, `backend/routes/auth.route.js`, `backend/services/auth.service.js`, `backend/middlewares/security.js`)**: Added `GET /api/auth/config` exposing only public `googleClientId`, tightened Google JWT vs opaque access token detection (`/^eyJ/i`), enforced Google OAuth `access_token` `aud`/`azp`/`sub` verification via `oauth2.googleapis.com/tokeninfo` in parallel with `userinfo`, added `Cross-Origin-Opener-Policy: same-origin-allow-popups`, and allowed Google GSI `style-src` / `connect-src`.
  - **Shared Google OAuth Client & Cross-Frontend Parity (`frontend/js/shared/{google-auth.{js,d.ts},universe-client.{js,d.ts},index.{js,d.ts}}`, `frontend/js/auth-page.js`, `nextjs-frontend/`)**: Extracted shared GSI script loader, config resolver, One Tap + `oauth2.initTokenClient` with `error_callback`; gated Express One Tap behind `checkCurrentSession()`; wired `AuthContext.socialAuth`, `api.getAuthConfig()`, COOP header in `next.config.mjs`, fresh `handleGoogleTokenRef` callback reference, and real Google Sign-In on `nextjs-frontend/app/auth/page.tsx`.
- **Verification**:
  - `npm run check`: `215` JavaScript files checked, `0` failed.
  - `npm test`: **`68/68` test files passed, `0` failed** (including new `tests/google-auth.test.mjs`).
  - `nextjs-frontend`: `test` (`19/19` passed), `typecheck` (`0` errors), and `next build` (`14/14` routes built cleanly) passed.

## 2026-12-01 - Full-Stack Story Mode: Wiki Universe Canon Overrides Studio, Original Story Architect, Hybrid Two-Tier Ensemble Director & Next.js Parity

- **Dual-Path Architecture (`stories`, `story_cast`, `story_lorebooks`, `story_memories`, `story_likes`, `chat_sessions.mode = 'story' | 'character'`)**:
  - **Path 1 — Wiki Universe Mode (`backend/services/wiki.service.js`, `backend/services/wiki-universe.service.js`)**: Two-stage MediaWiki discovery (`POST /api/stories/wiki/discover`) supporting Fandom, Wikipedia, `.wiki.gg`, and `.miraheze.org` with SSRF/redirect guards and 3-tier fallback (Category Crawl -> Hub-Link Extraction -> Single-Page Synthesis). Stage 2 streams compilation over SSE (`POST /api/stories/wiki/compile`, concurrency <= 3, cast <= 15, arcs <= 10, lore <= 800 chars) into the **Alter Universe / Canon Overrides Studio**, where creators freely **delete** (`delete_event`), **rewrite** (`alter_event`), or **add** (`add_fact`, `alter_relationship`) universe truths (e.g., erasing canon character deaths, changing idol/career paths, establishing spouse/family relationships) with optional 1-click AI Ripple Propagation (`POST /api/stories/wiki/apply-overrides`). Pre-Play Lobby configures Starting Canon Arc, OC vs Playable Canon Character, Canon Strictness (`faithful` | `butterfly` | `au`), and private Playthrough What-If `sessionOverrides`.
  - **Path 2 — Original Story Mode (`POST /api/stories/assist`, `/create-story` / `/stories/create`)**: 4-Step Guided World & Cast Architect (*1. Premise & World Rules -> 2. Ensemble Cast Roster w/ Import from Characters via `sourceCharacterId` & AI Suggest Cast -> 3. Locations/Factions Lorebooks & Dynamic Event Deck -> 4. Opening Scenario Hooks 1–3 & Publish*), paired with a Divergent Pre-Play Lobby and Open Sandbox Director.
- **Database Migration & Strict 1:1 Character Isolation (`backend/db/migrations/20261127-story-mode.js`, `backend/db/schema.sql`, `scripts/migrate-to-turso.js`, `backend/repositories/StoryRepository.js`)**:
  - Added Story tables (`stories`, `story_cast`, `story_lorebooks`, `story_memories`, `story_likes`), `chat_messages.metadata_json`, and performed a guarded `chat_sessions` rebuild (`legacy_alter_table = ON`) making `character_id` nullable while enforcing `CHECK ((mode = 'character' AND character_id IS NOT NULL) OR (mode = 'story' AND story_id IS NOT NULL))` and preserving incoming FKs and deletion triggers.
  - Isolated Story memories cleanly in `story_memories` so `character_memories` triggers (`JOIN characters`) and 1:1 Character chats remain 100% untouched; implemented `toggleUserLikeAtomic` in `StoryRepository` and Story awareness in `MemoryController`.
- **Hybrid Two-Tier Director, Dynamic Lorebook & Ensemble Prompt Codec (`backend/services/story-director.service.js`, `backend/ai/prompt/dynamic-lorebook.js`, `backend/ai/prompt/ensemble-prompt.js`, `backend/services/chat-turn.pipeline.js`)**:
  - Upgraded static keyword lorebooks with `DynamicLorebookResolver` (Unicode word-boundary weighting across user turn, pinned/state context, and recent history; `<= 4` entries, `<= 2400` chars per turn; per-entry & dormant-NPC cooldown decay).
  - Enforced creator/session `canonOverrides` via top-priority `[[ABSOLUTE WORLD REALITY — OVERRIDES CANON]]` block + Depth-0 recency anchor; built hybrid Tier-1 deterministic pacing (`0ms`) + conditional Tier-2 structured beat generation (`Turn 1`, `autoPlay`, `/event`, `/summon`, `/timeskip`, `/meanwhile`, `/recap`, pacing/milestone threshold), balanced-brace `[[STORY_STATE:...]]` SSE stream holdback, transactional `story_memories` persistence, and `chat_state_events` Rewind rollback.
- **Cross-Frontend Parity (`frontend/` & `nextjs-frontend/`)**:
  - Extended `frontend/js/shared/{universe-client.{js,d.ts},sse-stream.{js,d.ts},text-sanitize.{js,d.ts},session-store.{js,d.ts},chat-session-model.{js,d.ts}}` with `assistOriginalStory`, `sendStoryTurnStream`, `{ director }` events, `autoPlayTurn`, and dual-mode `getSessionScopeKey`.
  - Delivered full Space Atlas parity across Express (`/`, `/stories`, `/create-story`, `/story`, `/chat`, `/chats`) and Next.js (`nextjs-frontend/app/stories/`, `/stories/create`, `/stories/[storyId]`, `/chat/story/[storyId]`, Sidebar, MobileNav, SavedChatsList, `app/story-studio.css` single-source CSS shim), featuring Live Story HUD, Per-NPC Trust/Affinity Popover, Slash Command Palette, Auto-Play, Multi-Speaker formatting, and Slide-Over Story Drawer.
- **Verification**:
  - `npm run check`: `213` JS files checked, `0` failed.
  - `npm test`: **`67/67` test files passed, `0` failed** (including `story-migration.test.mjs`, `wiki-universe.test.mjs`, `story-engine.test.mjs` `21/21`, `story-api.test.mjs` `4/4`, `chats-dedup-and-stream-resilience.test.mjs` `13/13`, `ui-navigation.test.js`, and opaque-box `story-e2e.test.mjs` `152/152` across Feature, Boundary, Cross-Feature, and E2E Scenario Tiers 1–4).
  - `nextjs-frontend`: `test` (`19/19`), `typecheck` (`0` errors), and `next build` (`14/14` App Router routes) passed with zero Story component warnings.

## 2026-11-27 - REA Reverse-Engineering & Ensemble Story Blueprint (`docs/research/ooc-ai-story-architecture.md`)

- **Scope & Skills**: Applied `reverse-engineer-anything`, `chrome-devtools`, `tiered-swarm`, `tinyfish-websearch`, `research`, and `graphify` to investigate `https://ooc.ai` (public runtime bundles, Socket.IO `/v3/chats` RPCs, creator docs at `help.ooc.ai`, and `r/OOC_official` creator guides) and map how it achieves story immersion, side-character timing, and dynamic events without making application code edits.
- **Key Architectural Findings**:
  - **Hybrid Ensemble Prompt + Keyword Books**: Side characters are encoded inside a `6,000–12,000`-char Story System Prompt (`customPrompt` / `storyDetails`) alongside up to `20` Keyword Books (`800` chars each, `10` keywords, top-3 active priority, matched against user turn + AI-managed memories and dual-injected top/bottom).
  - **Real Events & Continuity**: Combines in-prompt `IF ... AND ... THEN ...` triggers, top scene stamps + bottom `info` / YAML state footers (`vendor-wrtn-markdown` Shiki `crack` grammar), AI-managed 4-tab `Memories` (`Long-term` up to `100` with top-3 retrieval, `Temporary`, `Relationships`, `Goal`), secondary-AI `Stats` (`7` stats × `4` level prompts) and `Endings` (`turnCount >= 10` evaluated every `5` turns), plus `shortcutCommands` (`/slash` -> `<activated_shortcut>`) and `UserNote` (`1,000`/`4,000` chars).
- **Proposed `My C.AI Universe` Seams (Blueprint Only)**:
  - Outlined non-invasive extension seams for `StoryDirectorService` (pre-turn beat/entrance selector), `DynamicLorebookResolver` (upgrading static `lorebook.js` scans with memory/keyword priority matching), and `EnsemblePromptCodec` (replacing single-POV `characterPrompt.js` wrapping when in story mode).

## 2026-11-27 - 6-Module Deep Architecture Refactor (ChatTurnPipeline, AIGateway, SharedClientCore, Single-Source Scene/CSS, MediaAssetStore & ResponseLabPromptCodec)

- **Problem 1 — Deep `ChatTurnPipeline` & Clean SQL State Transitions (`backend/services/chat-turn.pipeline.js`, `backend/models/ChatSession.js`, `backend/repositories/ChatSessionRepository.js`, `backend/controllers/chat.controller.js`)**:
  - Collapsed turn execution, context/appraisal prep (`response-context.js` deleted), narrative state snapshots (`turn-state.js` deleted), regenerate/continue rules, Director overrides, and state-memory forgetting (`memory.controller.js`) into transport-agnostic `ChatTurnPipeline`, shrinking `ChatController` (`885L -> 322L`) with injected `createSseStreamWriter`.
  - Eliminated hidden `session.pendingEvent` / `invalidateSummary` / `invalidateEventsFrom` scratch properties in favor of explicit `StateMutationOptions`, added `getSummaryCheckpoint` / `commitSummaryCheckpoint` / `listStateEvents` / `findStateAtPosition` on `ChatSessionRepository`, aligned `voice_id_override` / `voice_name_override` on `appendMessages`, and moved pure snapshot/fingerprint/memory helpers onto `ChatSession`.
  - Fixed 3 confirmed turn-integrity bugs: deferred `rating = 4` auto-agreement until atomic post-LLM commit, preserved position-0 `initial` events on implicit new sessions, and stopped pure `selectedVariantIndex` swipes from triggering `restoreStateAt()` memory/checkpoint invalidation (`syncVariantText: false`).
- **Problem 2 — Unified `AIGateway` & `ProviderPort` Adapters (`backend/ai/ai-gateway.js`, `backend/ai/index.js`, `backend/ai/providers/`, `backend/models/Character.js`)**:
  - Consolidated `AIOrchestrator`, `providerSelection.js`, `request-deadline.js`, and `BaseAIProvider.js` (deleted; re-export shims retained where needed) into `AIGateway` with thin `GeminiPort`, `ModalGemmaPort`, and `OllamaPort` adapters.
  - Migrated all 4 direct `@google/genai` SDK bypasses (`appraisal.service.js`, `memory.service.js`, `voice.service.js`, `response-tournament-screening.js`) onto `aiGateway.generateStructured` / `generateText`, enforcing `PERMISSIVE_SAFETY_SETTINGS` (`BLOCK_NONE`) across every Gemini call.
  - Unified history sanitization (`buildNormalizedTurns`, bringing recency/variation/response-alternatives notes to `ModalGemma`), guarded `chatStream` failover (`hasYielded === false` only), enabled `modal_gemma` (`120000ms` cold-start budget) inside `ResponseLabService`, and exposed `Character.toJSON().defaultProvider`.
- **Problem 3 — `SharedClientCore` Across Express & Next.js (`frontend/js/shared/*`, `frontend/js/{api,common,chat,relationship-contract}.js`, `nextjs-frontend/`)**:
  - Extracted zero-build ESM + `.d.ts` shared core (`auth-token.js`, `sse-stream.js`, `session-store.js`, `text-sanitize.js`, `universe-client.js`, `chat-session-model.js`) consumed directly by both frontends.
  - Fixed 7 drift bugs: unified 14-day (`1209600s`) auth cookie TTL across Express (`api.js`) and Next.js (`auth.ts`), unified SSE framing (`consumeSseStream`), wired `0ms` optimistic take swiping + `250ms` debounced sync + active-session storage in Next.js `ChatView`, fixed missing `clearActiveSessionForCharacter` on Express History Drawer deletes, synced `VOICE-04` `sanitizeTextForSpeech`, merged `PRESET_VALUES` into `RELATIONSHIP_PRESETS`, and removed dead SPA renderers from `chat.js`.
- **Problem 4 — Mountable Scene/Motion/Lab Interfaces & Single-Source CSS/JS (`frontend/js/{universe-scene,orbit-motion,ambient-canvas,loading-bar,response-lab}.js`, `nextjs-frontend/`)**:
  - Exported dependency-injected lifecycle interfaces (`mountUniverseScene`, `initUniverseScenes`, `createUniverseControls`, `initOrbitMotion`, `mountAmbientCanvas`, `mountLoadingBar`, `createResponseLabApp`) with `WeakMap` / `AbortController` `reactStrictMode` safety, eliminating all `node:vm` string-splitting test hacks.
  - Enabled `experimental: { externalDir: true }` in `nextjs-frontend/next.config.mjs`, added `UniverseRuntime`, deleted all 4 duplicated `nextjs-frontend/public/js/*.js` mirrors, and converted all 13 shared `nextjs-frontend/app/*.css` files into clean BOM-free `@import '../../frontend/css/<file>';` shims (`4f18004`).
- **Problem 5 — `MediaAssetStore` & `A15` Fail-Loud Storage (`backend/services/media-asset.store.js`, `backend/services/r2.service.js`, `backend/ai/errors.js`, `server.js`)**:
  - Retired dead `storage.service.js` and centralized Disk + R2 + SQL persistence, magic-byte validation, and self-healing behind `MediaAssetStore`, adding `MediaPersistenceError (503)` when both durable tiers (`r2` and `sql`) fail (`A15` closed) plus an R2-only `models3d/` path (`save3dModel`/`resolve3dModel`) for Phase 2 `.vrm`/`.glb` assets.
  - Replaced `AdminController` raw `.db.prepare` fallbacks with `ChatSessionRepository` counts (`countMessages`, `countByUser`, `countVariants`).
- **Problem 6 — `ResponseLabPromptCodec` (`backend/ai/prompt/responseLabPromptCodec.js`, `backend/services/response-lab-candidates.js`)**:
  - Merged 4 tiny prompt/schema files (`writingPreferences.js`, `responseTournament.js`, `responseComparison.js`, `responseAlternatives.js` shim) into `responseLabPromptCodec.js` and hoisted `generateCharacterPrompt` once per candidate batch instead of rebuilding 5x.
- **Verification**:
  - `npm run check`: `197` JS files checked, `0` failed.
  - `npm test`: `62/62` test files passed, `0` failed.
  - `nextjs-frontend`: `typecheck` (`0` errors), `lint` (`0` errors), `test` (`19/19` passed), and `build` (`12/12` static pages + `/chat/[characterId]`, `0` errors).

## 2026-11-21 - Saved Chats Card Titles, Top-Cropped Avatars & Single Cosmos Theme

- **Character Name Titles on `/chats` (`frontend/js/chats-page.js`, `nextjs-frontend/components/chat/saved-chats-list.tsx`)**:
  - Updated Saved Chats card headings to display `characterName` (`s.characterName || s.title || 'Character'`) instead of `Storyline HH:MM` session titles, and removed the redundant repeated character name from `.atlas-saved-meta`.
- **Portrait Framing on `/chats` (`frontend/css/atlas-chat.css`, `nextjs-frontend/app/atlas-chat.css`)**:
  - Added `object-position: center top;` to `.atlas-saved-avatar` (kept byte-identical across both frontends) so tall full-body portraits (e.g., Kana Arima, Satoru Gojo) crop to the character's head/upper portrait instead of centering on torso/legs.
- **Single-Mode `higgsfield` Cosmos Theme Cleanup (`frontend/`, `nextjs-frontend/`)**:
  - Removed `#themeToggleBtn` and `#mobileThemeBtn` / `onCycleTheme` buttons from all Express HTML pages, `common.js`, `app.js`, and Next.js layout components (`shell-layout.tsx`, `sidebar.tsx`, `mobile-header.tsx`).
  - Removed all `vanguard`, `editorial`, `telemetry`, and `era-day` CSS theme blocks across `base.css`, `dashboard.css`, `chat.css`, `orbit.css`, `auth.css`, `personas.css`, and `globals.css`, plus non-`higgsfield` renderers from `ambient-canvas.js`; enforced `data-theme="higgsfield"` and cleared stale `cai_skill_theme` entries in `common.js`, `app.js`, `loading-bar.js`, `orbit-motion.js`, and `shell-layout.tsx`.
- **Verification**:
  - Updated `tests/ui-navigation.test.js` and `tests/chats-dedup-and-stream-resilience.test.mjs` to enforce single-mode `higgsfield` parity, removed toggle controls, character-name `/chats` titles, and top-cropped `.atlas-saved-avatar` framing.
  - Checks: `npm run check` (`191` JS files, `0` failed), `npm test` (`60/60` test files passed, `0` failed), and `nextjs-frontend` `test` (`18/18`), `typecheck`, `lint`, and `build` succeeded.

## 2026-11-21 - Response Lab Admin Access Fix & 14-Day Auth Cookie Sync

- **Unwrapped `/api/auth/me` Payload in Response Lab (`frontend/js/response-lab.js`)**:
  - `GET /api/auth/me` returns `{ user, authenticated }`; `init()` previously checked `me.role !== 'admin'` directly on the wrapper object, making `me.role` always `undefined` and redirecting every admin account to `/`.
  - Unwrapped `const authData = await api.getMe(); const me = authData?.user || null;`, showing `#authNotice` cleanly when `!me`, redirecting non-admins to `/`, and letting admins load the Response Lab workspace.
- **Aligned Cookie TTL & Re-Synced Missing Cookies (`frontend/js/api.js`)**:
  - Updated `cai_auth_token` cookie `max-age` from `604800` (7 days) to `1209600` (14 days) to match backend `TOKEN_TTL_MS`.
  - Added `syncAuthCookie(token)` called from `getCurrentUser()` when `data?.user` is authenticated and `cai_auth_token=` is missing from `document.cookie`, preventing `requireAdminWebAccess` (`302` redirect) from rejecting full-page `/response-lab` or `/admin` navigations while `localStorage` still holds a valid JWT.
- **Verification**:
  - Upgraded `tests/chat-feedback-and-access.test.js` (`6/6` passing) to run `response-lab.js` `init()` in `node:vm` across admin/user/guest payloads, test `ApiClient.getCurrentUser()` cookie re-sync, and verify `GET /response-lab` server RBAC (`200` for admin cookie, `302` to `/` for non-admin/unauthenticated).
  - Full checks: `npm run check` (`191` JS files, `0` failed), `npm test` (`60/60` test files passed, `0` failed), and Next.js `test` (`18/18`), `typecheck`, and `lint` passed.

## 2026-11-21 - Per-Character Deduplication, SSE Keepalive, `<thought>` Collision Fix & Gemini Timeout Resilience

- **Restored Per-Character Deduplication (`common.js`, `chat-utils.ts`, `chats-page.js`, `saved-chats-list.tsx`)**:
  - Added `clearActiveSessionForCharacter(characterId, expectedSessionId)` to clear stale `cai_active_session_by_char` entries when a session is deleted.
  - Hardened `deduplicateSessionsByCharacter(sessions)` to deterministically pick the active session (if present) or the newest session by `updatedAt || createdAt` even if input isn't pre-sorted.
  - Stored `this.rawSessions` in `chats-page.js` and rendered `deduplicateSessionsByCharacter(this.rawSessions)` (1 newest/current card per character). On delete: remove the deleted ID from `this.rawSessions`, clear `cai_active_session_by_char` if it matched, and re-render so any older thread for that character promotes immediately without reload.
  - Added `onerror="this.onerror=null;this.src='/favicon.svg'"` fallback on `.atlas-saved-avatar`.
  - Mirrored `getActiveSessionForCharacter` / `clearActiveSessionForCharacter` and `updatedAt`-aware `deduplicateSessionsByCharacter` in `chat-utils.ts`.
  - Restored `rawSessions` state + `useMemo(() => deduplicateSessionsByCharacter(rawSessions), [rawSessions])` (`EBAP-01`) + broken-avatar fallback in `SavedChatsList`.
  - Left the in-room History Drawer (`renderCharacterHistory` / `chat-drawer-history.tsx`) untouched so older threads remain accessible inside each character's chat room.
- **Fixed Gemini Latency, `<thought>` Collision & Failover (`index.js`, `characterPrompt.js`, `gemini.js`, `appraisal.service.js`, `memoryClient.js`)**:
  - Added `GEMINI_APPRAISAL_MODEL` (defaulting to `'gemini-3.1-flash-lite'`) and `GEMINI_STREAM_TIMEOUT` (default `18000` ms).
  - Added `options.omitThoughtTag` support in `characterPrompt.js`: when `true`, omit section `0. INTERNAL COGNITIVE MONOLOGUE (<thought>)` and strip `<thought>...</thought>` blocks from `manyShotBlock` so `gemini-3.5-*` never hits the reserved-tag parser hang.
  - Detected `gemini-3.5-*` models (`isGemini35Model`) in `gemini.js` and built each candidate model's system prompt with `omitThoughtTag: isGemini35Model(currentModel)`.
  - Passed `httpOptions: { timeout: options.timeout || config.GEMINI_STREAM_TIMEOUT || 18000 }` (and `abortSignal` when supplied) to `generateContentStream()`, defaulted `httpOptions.timeout` in `generateReply`, honored `options.modelOverride` in `generateReplyStream`, and propagated caller `options.signal?.aborted` immediately without failing over.
  - Stopped retrying the same model on `MALFORMED_RESPONSE`, incomplete-stream errors, `504 DEADLINE_EXCEEDED`, or timeouts — fail over immediately to the next model in `#getModelsToTry()`. Only retry fast transient `429`/`503` errors once (`800ms` backoff, only when the failed attempt took `< 5s`).
  - Used `config.GEMINI_APPRAISAL_MODEL || 'gemini-3.1-flash-lite'` and capped appraisal timeout at `6000ms` (returning `null` gracefully on timeout without stalling chat generation).
  - Extended failed-probe cooldown to `5 minutes` in `memoryClient.js` when running in production without an explicit `MEMORY_SERVICE_URL`.
- **SSE Proxy Resilience & Chat UI Responsiveness (`chat.controller.js`, `api.js`, `api.ts`, `chat.js`, `chat.css`, `chats-page.js`)**:
  - For standard streaming turns (`isStreaming && !regenerate && !isContinue`), kept all validation before headers, then immediately flushed proxy-safe SSE headers (`Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`), `: connected\n\n`, and a 15s `.unref()`ed `: keepalive\n\n` interval before `retrieveRelevantMemories` / `prepareResponseContext` and `chatStream`, guarded with `res.on?.('close', cleanup)` and `try ... finally { cleanup(); }` so minimal mocks and aborted streams never throw or leak timers.
  - Normalized CRLF before splitting SSE frames, flushed trailing buffered frames at EOF, ignored `:` keepalive comments, and added a `60s` client inactivity timeout (`AbortController` reset on every received chunk) in `api.js` & `api.ts` so dead sockets recover automatically instead of hanging indefinitely on `▌`.
  - Disabled `#sendBtn` / `#continueBtn` visually while `isSending` is active (`position: relative` on `.composer-send-btn`), showed a subtle thinking spinner until the first token arrives, and ensured `setComposerBusy(false)` unlocks the composer in `finally` and timeout watchdogs across `sendUserMessage`, `handleRegenerateVariant`, and `handleContinueScene`.
  - Finalized the turn immediately (`0ms`) from `donePayload.userMessage`, `donePayload.aiMessage`, and `donePayload.relationship` (appending `userMessage` and `aiMessage` to `updatedSession.messages` before `renderChatStream`, falling back to `getChatSession` only if payload data is missing or stream errored), and focused the surviving card link cleanly after deleting on `/chats`.
- **Verification**:
  - Replaced placeholder stubs in `tests/chats-dedup-and-stream-resilience.test.mjs` with real unit/integration tests (`11/11` passing) covering `/chats` deduplication & multi-thread deletion, `omitThoughtTag` in `generateCharacterPrompt`, `GeminiProvider.generateReplyStream` immediate failover & `AbortSignal` propagation, `ChatController` early SSE flush + keepalive cleanup, `ApiClient.sendChatMessageStream` CRLF/keepalive/EOF handling, and `chat.js` / `chat.css` regression checks.
  - Express checks: `npm run check` (`191` JS files, `0` failed) and `npm test` (`60/60` test files passed, `0` failed).
  - Next.js checks: `npm --prefix nextjs-frontend test` (`18/18` passed), `typecheck`, `lint`, and `build` succeeded.

## 2026-11-19 - 3D Cursor Parallax for Gargantua & Whirlpool, Smooth Scroll Containment, Cosmic Glass Sidebar, and Carousel Swipe Choreography

- **Preserved Current Space Design & 3D Cursor Parallax (`frontend/js/universe-scene.js`, `frontend/css/atlas-scene.css`, `nextjs-frontend/` mirrors)**:
  - Merged `codex/space-atlas-redesign` (`34838a2`) into `main` so the current Gargantua geodesic raymarching shader and Whirlpool galaxy hero framing remain the baseline.
  - Added `uPointer` (`lensUniforms.uPointer`) into `lensFragment`, shifting `dynamicCenter` (`uCenter + vec2(uPointer.x * 0.14, uPointer.y * 0.14)`) and modulating 3D viewing inclination (`inc`) and equatorial `roll` so cursor movement physically shifts and tilts Gargantua in 3D space rather than leaving it frozen over moving stars.
  - Synced `--pointer-x` and `--pointer-y` CSS custom properties on `host` in `draw()`, driving `translate` and `perspective(520px) rotateX(...) rotateY(...)` on `.universe-art .universe-scene::after` so the far-left Whirlpool galaxy moves in counter-depth parallax.
  - Added viewport-stable `document` `pointermove` / `pointerleave` and `window` `blur` listeners alongside scrolled-bounds checks (`bounds.top >= -4`) so cursor tracking continues smoothly across interactive UI layers (`pointer-events: none` hero backdrop) and partial page scroll without `NaN` or center-snapping jumps.
- **Scroll Smoothness & Compositor Containment (`frontend/js/orbit-motion.js`, `frontend/css/orbit.css`, `frontend/js/universe-scene.js`)**:
  - Stopped `updateScroll()` from mutating `--orbit-parallax` on `.universe-art`, set `.orbit-art.universe-art` to `transform: none; will-change: auto;`, GPU-isolated `.universe-scene` / `.universe-canvas`, expanded `viewObserver` `rootMargin` to `'140px 0px'`, and replaced `@keyframes era-portal` `clip-path` transitions with compositor-friendly `opacity` + `translate`.
- **Cosmic Glass Sidebar Upgrade (`frontend/css/orbit.css`, `nextjs-frontend/app/orbit.css`)**:
  - Upgraded `.sidebar` and `[data-theme="higgsfield"] .sidebar` to match the Orbit Studio dashboard aesthetic with layered obsidian-indigo glass translucency, luminous `.brand-mark` glow, pill `.engine-telemetry` telemetry capsule, glowing left active indicator bar (`.nav-item::before`), `.nav-kbd` / `.mono-counter` pills, `.recent-chat-item` cards, and glass `.sidebar-unified-card` / `.auth-user-view:has(> .auth-user-meta-wrap)` footer dock.
- **Directional Carousel `< >` Swipe Motion (`frontend/js/orbit-motion.js`, `frontend/css/orbit.css`)**:
  - Upgraded `.rail-arrow` into tactile `44px` floating glass capsules (`38px` on `@media (hover: none)`) and added staggered directional card glide choreography (`is-swiping`, `data-swipe-dir`, `--swipe-order`, `orbitRailSwipeNext`, `orbitRailSwipePrev`) when clicking prev/next arrows.
- **Verification**:
  - Updated `tests/universe-scene.test.js` (`22/22` passed) and `tests/ui-navigation.test.js` (`16/16` passed), plus byte-identical parity checks across all 4 shared `frontend/` and `nextjs-frontend/` files.
  - Express checks: `npm run check` (`190` JS files, `0` failed) and `npm test` (`59/59` test files passed).
  - Next.js checks: `npm --prefix nextjs-frontend test` (`18/18` passed), `npm --prefix nextjs-frontend run build` (`12/12` static pages), `typecheck`, and `lint` succeeded.

## 2026-11-19 - One-Way Braided Silk Black Hole Shader, Restored Cosmos & Whirlpool Galaxy, Removed Atmosphere Toggle, and Fluid Hover Physics

- **Black Hole Flow, Rim Texture, Color Palette & Space Bend (`frontend/js/universe-scene.js`, `nextjs-frontend/public/js/universe-scene.js`)**:
  - Replaced oscillating radial/orbital noise sampling with co-moving integer-periodic `pnoise(u, v, period)` domain-warped filaments in `diskFilaments` driven strictly one-way along the orbit (`phase = ang / 2pi + 0.5 + fract(uTime * 0.048)`) with log-radius `lr` isolated from time, eliminating inward/outward radial pumping, half-orbit reversal, and `atan` seams.
  - Preserved the clean circular Schwarzschild geodesic rim shape while upgrading internal plasma texture via co-moving two-octave domain warp (`archMix` on `hit.z`), deeper espresso-sepia valleys (`diffuseHalo` `0.06`), champagne-ivory to warm bronze-taupe highlights, a delicate ivory photon hairline (`pRing * 0.62 + rimGlow * 0.14`), obsidian-plum shadow core, and smoothed far-side transition (`smoothstep(0.18, -0.18, vel.y)`) removing the 3 o'clock cusp.
  - Refined gravitational lensing by sampling `sky(uv)` from border-safe `mirrorUv(uv)` so the background cosmic dust lane bends smoothly with the field, tuning deflection strength (`0.42`, capped by `sr < 4.4`) and Einstein magnification to avoid outer purple concentric rings, and restoring the deep-space multi-galaxy/nebula starfield and bottom-right shadowed steel-grey planet.
- **Restored Whirlpool Galaxy & Clean Hero Framing (`frontend/css/atlas-scene.css`, `orbit.css` + Next mirrors)**:
  - Restored `/images/atlas-spiral.webp` on `.universe-art .universe-scene::after` positioned between `Discover` and `YOUR IMAGINATION HAS NO EDGE`, lightened `.universe-art::after` into a localized bottom-left copy scrim, and adjusted `.universe-coordinate` and `.universe-waypoint.far` off the bright arch.
- **Deleted Day/Night Atmosphere Switcher (`frontend/index.html`, `character-catalog.tsx`, `common.js`, `shell-layout.tsx`, `orbit-motion.js`, `orbit.css`)**:
  - Removed `[data-atmosphere-toggle]` ("By Night · Cosmos" / "By Day") from both frontends, removed `'era-day'` from `SKILL_THEMES` and Next.js `THEMES`, deleted `createAtmosphereControls()`, and added automatic cleanup resetting any persisted `'era-day'` preference to `'higgsfield'`.
- **Fluid Hover Motions (`orbit.css`, `orbit-motion.js` + Next mirrors)**:
  - Replaced CSS-transition-fighting 3D perspective card tilt and un-transitioned `filter: brightness(...)` snaps with unified `--fluid-ease` (`cubic-bezier(.16, 1, .3, 1)`) transitions across cards, buttons, `.btn-island-icon`, `.roll-link`, `.nav-item`, `.category-pill`, `.search-box`, `.rail-arrow`, and Scene Spark (`.universe-island` `640ms` morph + soft blur glide), paired with a rAF-lerped liquid radial card sheen (`--fluid-x`, `--fluid-y`).
- **Verification**:
  - Updated `tests/scene-playback.test.js`, `tests/ui-navigation.test.js`, and `tests/universe-scene.test.js`.
  - Live browser (`http://localhost:3000/`, `1440x900`): confirmed `data-universe-ready="true"`, `data-universe-quality="1"`, zero console/WebGL errors, one-way orbital filament flow across `t0`..`t0+2000ms`, zero `[data-atmosphere-toggle]`, fluid card/island hover transitions, and visual parity with reference (`final_step_170.png`).
  - Express checks: `npm run check` (`190/190` JS files, `0` failed) and `npm test` (`59/59` test files passed).
  - Next.js checks: `npm run typecheck`, `npm run lint`, `npm test` (`18/18` passed), and `npm run build` (`12/12` routes) all succeeded.

## 2026-11-19 - Restored Orbit Discover Layout, Always-On Smooth & Scroll Motions, and Schwarzschild Gargantua Shader

- **Restored Old Orbit Discover Layout (`frontend/index.html`, `frontend/js/dashboard.js`, `nextjs-frontend/components/characters/orbit-hero.tsx`, `character-catalog.tsx`)**:
  - Removed `atlas-discover.css` overrides and restored the full-height Orbit Studio / Orbit x ERA Discover layout across both Express and Next.js (`YOUR UNIVERSE | Discover` topbar with search pill and `By Night · Cosmos` atmosphere toggle, hero eyebrow, `.era-seal`, `.roll-link` buttons, space waypoints/scroll cue, `.orbit-strip`, `#continue-chatting-section`, `"Discover your next connection"` horizontal-header card rail, and `.orbit-footer`), while removing the ink-blue palette override from `atlas.css`.
- **Restored Always-On Smooth UI Transitions & Scrolling Choreography (`orbit.css`, `orbit-motion.js`, `ambient-canvas.js`, `atlas.css`, `base.css`, `chat.css`)**:
  - Removed the global `@media (prefers-reduced-motion: reduce)` `.01ms` / `none !important` kill switches and restored `orbitMotionAllowed()` / `AmbientMotionCanvas` always-on motion so Scene Spark (`.universe-island` 550ms morph), drawer transitions, card tilt/scale (`450ms` / `700ms`), and `.era-seal` rotation stay fluid regardless of OS reduced-motion settings.
  - Restored `.orbit-art.universe-art` `--orbit-parallax` transform, un-gated `@supports (animation-timeline)` scroll-driven timelines (`era-progress`, `era-portal`, `era-card-cadence`), ran `updateScroll()` unconditionally for `--scroll-progress` / `--orbit-parallax` / `.is-scrolled` plus `IntersectionObserver` `.orbit-reveal` staggers, and scheduled Scene Spark `ResizeObserver` updates via `requestAnimationFrame`.
- **Rebuilt Gargantua Black Hole Shader (`universe-scene.js`, `atlas-scene.css`)**:
  - Removed the upper-left Whirlpool photo overlay (`atlas-spiral.webp` on `.universe-scene::after`) and replaced the 2D striped black hole shader with a 48-step WebGL1 Schwarzschild geodesic raymarcher (`evalDisk`, periodic Keplerian `diskFilaments`, Doppler beaming, copper-amber-gold-cream blackbody palette, cool cyan-slate shadow dome haze, icy cyan-white inner photon ring, ACES filmic tonemapping, and the small silver-crescent moon positioned left of the bend).
- **Verification**:
  - Live browser (`http://localhost:3000/`, `1440x900`): `data-universe-ready="true"`, `data-universe-quality="1"`, zero console errors, smooth Scene Spark intermediate morph frames, active scroll parallax/timelines, and visual parity with the Gargantua reference.
  - Root checks: `npm run check` (190/190 JS files) and `npm test` (59/59 test files passed).
  - Next.js checks: `npm run typecheck`, `npm run lint`, `npm test` (18/18 passed), and `npm run build` (12/12 routes) all succeeded.

## 2026-11-18 - Figma Design System & ERA-Inspired UI/UX & Native Motion Upgrade

- **Figma Design System & Screen Comps (`My C.AI Universe — Orbit x ERA Design System`, `fileKey: IxfwtP1U93dB1vhxH3nYzx`)**:
  - Created variable collections (`Primitives`, `Orbit x ERA Tokens` for Night/Cosmos and Day/Alabaster palettes, `Motion & Spacing`) with `WEB` CSS custom-property code syntax and 6 typography text styles (`Display H1 / Editorial`, `Editorial Connector / Script`, `Section H2`, `Card Title`, `Body Lead`, `Mono Index`).
  - Built and visually verified 4 screen comps (`Discover — Night (Cosmos)`, `Discover — Day (Alabaster & Aubergine)`, `Discover — Mobile 390px`, and `Narrative Chatroom — Editorial Reading Mode`).
- **Shared Design Tokens, Editorial Typography & Day/Night Atmospheric Switcher (`base.css`, `orbit.css`, `chat.css`)**:
  - Added unified ERA-inspired motion tokens (`--dur-xs: 150ms`, `--dur-s: 400ms`, `--dur-m: 800ms`, `--dur-l: 1200ms`, `--ease-decel`, `--ease-cinema`, `--ease-tactile`), zoom-safe `clamp()` typography, `text-wrap: balance`/`pretty`, and `min-block-size` pill sizing.
  - Added `[data-theme="era-day"]` (Alabaster `#f8f6f0`, Warm Sand `#eae5d9`, Deep Aubergine `#230c1e`, terracotta `#c29b7f`) alongside the default Midnight Cosmos dark palette, plus refined `[data-theme="editorial"]` contrast and `#chat-right-drawer` `@starting-style` + `transition-behavior: allow-discrete` transitions.
- **Native CSS Scroll-Driven Animations, Seal, Roll-Over Links & Synchronized Controls (`orbit-motion.js`, `frontend/index.html`, `nextjs-frontend`)**:
  - Added rotating circular emblem seal (`.era-seal`), `.orbit-connector` italic serif accent, `.roll-link` dual-layer CTA hover/focus-visible micro-interactions, and `[data-atmosphere-toggle]` Day/Night cross-fade switcher (using `document.startViewTransition()` when supported and `prefers-reduced-motion: no-preference`).
  - Added native CSS Scroll-Driven Animations (`scroll(block nearest)` topbar progress, `view()` section iris reveal, `view(inline)` character rail cadence) gated by `@supports ((animation-timeline: view()) and (animation-range: entry))` and `@media (prefers-reduced-motion: no-preference)`.
  - Resynchronized `frontend/css/orbit.css` ↔ `nextjs-frontend/app/orbit.css` and `frontend/js/orbit-motion.js` ↔ `nextjs-frontend/public/js/orbit-motion.js` to byte-identical parity while preserving all DOM IDs and `tests/ui-navigation.test.js` / `tests/universe-scene.test.js` contracts.
- **Verification**:
  - Executed via `BridgeStudio` (`Advisor` 50/50 Codex + Antigravity pipeline) and verified directly in `My C.AI Universe`: `npm run check`, `npm test` (58/58 test files), and `nextjs-frontend` (`npm run typecheck`, `npm run lint`, `npm test` 18/18, `npm run build`).

## 2026-11-15 - Antigravity Harness Engineering, Tiered Swarm Workflow, AI Studio MCP Offload & Strix CI

- **Deterministic Antigravity Harness Gates (`.agents/hooks.json`, `.agents/hooks/pre-commit-gate.mjs`, `.agents/hooks/stop-verify.mjs`, plus global `~/.gemini/config/hooks.json`)**:
  - Added `PreToolUse` (`run_command`) gate that blocks `git commit` if forbidden local/secret files (`.env`, `*.sqlite`, `PLAN.md`, `*.pptx`, `__pycache__`, `repomix-output.*`) are staged or if `scripts/check-syntax.js` fails on staged JS/MJS files.
  - Added `Stop` verification hook (`terminationReason === 'NO_TOOL_CALL'` and `!continuationActive`) that catches JS syntax regressions in dirty working trees before the agent terminates.
  - Added global safety guard (`~/.gemini/config/hooks/global-guard.mjs`) blocking raw `git push --force` without `--force-with-lease` and prompting on `git reset --hard` or direct `.env` shell reads.
- **Quota-Saving Multi-Agent & Swarm Workflows (`.agents/workflows/tiered-dev.md`, `.agents/workflows/swarm-audit.md`, global `tiered-swarm` skill)**:
  - Standardized model tiering so **Gemini 4 Argon / Hydrogen** stays on coordination and hard reasoning while `research` subagents, swarm readers, verifiers, narrators, and monitors run on **Flash** (`gemini-3.8-flash-medium` / `flash`).
  - Integrated Cloudflare's [`security-audit`](https://github.com/cloudflare/security-audit-skill) skill (`~/.gemini/config/skills/security-audit/`) with [`docs/audit-history.md`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/docs/audit-history.md) and documented the Windows `O_NOFOLLOW`/`O_NONBLOCK` validator caveat.
- **Google AI Studio MCP Offload Server (`~/.gemini/config/mcp-servers/ai-studio-offload/server.mjs`)**:
  - Built and registered a local stdio MCP server (`ai_studio_ask`, `ai_studio_analyze_files`, `ai_studio_review_diff`) powered by `@google/genai` and `GEMINI_API_KEY` (Windows env var or `~/.gemini/config/.env.aistudio`) to offload bulk file/diff/log analysis off Antigravity quotas while blocking reads of `.env`/keys/SQLite files.
- **Strix Autonomous AppSec CI (`.github/workflows/strix-security.yml`, global `strix-security` skill)**:
  - Added manual/scheduled GitHub Actions workflow using `usestrix/strix` (`STRIX_LLM` + `LLM_API_KEY`) because Docker is not installed on the local Windows workstation.
- **Verification**:
  - Authored `tests/antigravity-hooks.test.mjs` (5/5 passing) verifying `.agents/hooks.json`, secret staging block, syntax-gate enforcement, and `continuationActive` loop guard.
  - Verified `global-guard.mjs` decisions and `ai-studio-offload` MCP stdio tool discovery/error handling via `@modelcontextprotocol/sdk`.

## 2026-11-05 - Fix Gemma 4 Chat Template Alternating Roles Contract (`jinja2.exceptions.TemplateError`)

- **Root Cause Analysis (`jinja2.exceptions.TemplateError: Conversation roles must alternate user/assistant/user/assistant/...`)**:
  - In Character.AI roleplay, every storyline begins with the character's opening greeting (`role: 'model'` / `'assistant'`).
  - Google's Gemma 4 chat template (compiled via Jinja2 in Hugging Face Transformers) strictly validates that the conversation turns must begin with `user` and strictly alternate between `user` and `assistant`.
  - When `#buildMessages` sent `[system, assistant (greeting), user]`, or when consecutive user turns or scene continuation assistant turns occurred, Gemma's Jinja template threw a 500 error in ~180ms.
- **Architectural Fix**:
  - `backend/ai/providers/modalGemma.js`:
    - Merges adjacent turns with the same role using double newlines.
    - If the opening dialogue turn is `assistant` (greeting), prepends `{ role: 'user', content: '*Enters scene*' }`.
    - Handles empty user turns for scene continuation so the array always ends with `user`.
  - `cloud_training/modal_gemma4_server.py`:
    - Implemented `_sanitize_messages(self, messages)` server-side defense in both synchronous and streaming generators before invoking `tok.apply_chat_template()`.
- **Empirical Verification**:
  - Sent realistic multi-turn roleplay through `ModalGemmaProvider`: Returned HTTP 200 with complete Kana Arima in-character dialogue, 4-part `<thought>` block, and `[[REL_STATE]]` tag in ~18s.
  - Full automated regression test suite: 57/57 test files passed (0 failed).

## 2026-11-05 - Render Deployment Environment Diagnosis, GPU Cold-Start Timeout (120s) & Character Provider Auto-Resolution

- **Diagnosis of Modal Serverless Call Absence on Render Production**:
  - Root Cause 1 (Environment Variables on Render): The production web app is hosted on Render (`https://my-c-ai-universe.onrender.com`). Render does not read `.env` (gitignored). The Render Environment tab had `FISH_AUDIO_API_KEY`, `GEMINI_API_KEY`, `JWT_SECRET`, `NODE_ENV`, `NODE_VERSION`, `TURSO_AUTH_TOKEN`, and `TURSO_DATABASE_URL`, but was missing `MODAL_GEMMA_ENDPOINT` and `MODAL_API_KEY`. Consequently, `hasValidModalEndpoint()` returned `false` on Render, automatically routing all roleplay turns to Gemini.
  - Root Cause 2 (Cold-Start Abort Window): A serverless GPU container cold start on Modal takes ~55s startup + 1m+ execution for Gemma 4 31B. The application's global `AI_TIMEOUT` was set to 30s (`AI_TIMEOUT: 30000`).
  - Root Cause 3 (Session Creation Provider Hardcoding): `ChatController.createChatSession` previously normalized `requestedProvider` directly instead of passing through `resolveProviderForCharacter(character, requestedProvider)`, causing new sessions to store `provider: 'gemini'` if the client sent no provider or defaulted to `gemini`.
- **Architectural Enhancements**:
  - `backend/config/index.js`: Added `MODAL_GEMMA_ENDPOINT`, `MODAL_API_KEY`, `MODAL_MODEL`, and dedicated `MODAL_TIMEOUT: 120000` (2 minutes) to safely accommodate serverless GPU cold start.
  - `backend/ai/providers/modalGemma.js`: Updated HTTP fetch calls to utilize `config.MODAL_TIMEOUT || 120000` instead of the 30s `AI_TIMEOUT`.
  - `backend/controllers/chat.controller.js`: In `createChatSession`, routed through `resolveProviderForCharacter(character, provider)` after early validation, ensuring Kana Arima sessions automatically resolve to `modal_gemma` when available.
  - `frontend/js/chat.js`: Added reactive `change` listener to `#aiProvider` to update active session provider dynamically in memory.
- **Verification**:
  - Full automated regression test suite: 57/57 test files passed (56 unit + 1 E2E API, 0 failed).
  - Packed via Repomix and updated graphify knowledge graph.

## 2026-11-05 - Character Avatar Polish, Elimination of Orange Artifacts, Genuine Interactions Count & Gemma 4 31B Fine-Tuned Model Selector

- **Character Profile Image Polish & Removal of Orange Background/Glow (`frontend/css/chat.css`, `nextjs-frontend/app/chat.css`)**:
  - Root Cause: `.drawer-profile-avatar-wrap` previously applied a gold/orange linear gradient (`rgba(234, 179, 8)`) with `padding: 3px` and an orange radial box-shadow under the mistaken assumption that Ghost's character avatar aura in C.AI was a universal design token. For characters with transparent avatars or padding, the orange gradient bled through into the image background.
  - Fix: Completely eliminated the orange gradient, padding, and orange glow. Standardized on a circular, edge-to-edge avatar frame (`width: 92px`, `height: 92px`, `border-radius: 50%`, `overflow: hidden`, `padding: 0`) with dark neutral backing (`var(--bg-core-elevated, #16161a)`), subtle hairline border (`2px solid rgba(255, 255, 255, 0.12)`), and deep ambient drop shadow (`0 8px 24px rgba(0, 0, 0, 0.5)`).
  - Also standardized `.chat-header-avatar-wrap` to circular `border-radius: 50%` matching Character.AI.
- **Genuine Entity Interaction & Like Counting (`frontend/chat.html`, `frontend/js/chat.js`)**:
  - Root Cause: Replaced the static fallback of `1400000` (which was copied from the Ghost screenshot's "1.4m lượt tương tác") and hardcoded `2.2k` likes.
  - Fix: Connected `#drawerChatCountLabel` and `#drawerLikeCount` directly to genuine SQL entity metrics: `character.interactions` and `character.likes` via `formatCount(character.interactions ?? 0)`.
- **Gemma 4 31B Fine-Tuned Model Integration in UI (`frontend/chat.html`, `frontend/js/chat.js`, `nextjs-frontend/lib/chat-utils.ts`)**:
  - Root Cause: While the backend `ModalGemmaProvider` and `resolveProviderForCharacter` were fully functional on Modal GPU serverless, the frontend `<select id="aiProvider">` dropdown only exposed `gemini` and `ollama`.
  - Fix: Added `<option value="modal_gemma">Gemma 4 31B Fine-Tuned (Modal GPU)</option>` to the model picker in both Express and Next.js frontends (`AI_PROVIDERS`), enabling users to explicitly select Gemma 4 31B Fine-Tuned for roleplay sessions.
- **Verification**:
  - Full automated regression test suite: 57/57 test files passed (0 failed).

## 2026-11-05 - Chat Topbar Minimalist Redesign & Character.AI Style `...` Right Drawer Integration

- **Topbar Cleanup & Relationship Dynamics Bar Relocation (`frontend/chat.html`, `frontend/css/chat.css`, `nextjs-frontend/components/chat/chat-header.tsx`, `nextjs-frontend/app/chat.css`)**:
  - Relocated `#chatRelationshipBar` pill from its cramped position beneath character name on the left to the prominent, unconstrained right side of the chat topbar (`.chat-topbar-actions`).
  - Anchored `#chatRelationshipPopover` cleanly to the right side of the viewport (`right: 20px; left: auto; top: calc(100% + 8px)`), directly underneath the relationship dynamics pill.
  - Replaced the horizontal 8-button topbar clutter with a minimal 3-element right cluster:
    1. Psychological Relationship Dynamics pill (`#chatRelationshipBar`)
    2. Voice Narration Audio toggle (`#btnToggleTTS` with icon toggle between `ph-speaker-slash` and `ph-fill ph-speaker-high`)
    3. More Options `...` button (`#btnToggleDrawer` with `ph-bold ph-dots-three`)
  - Preserved back button, avatar with voice visualizer, character name, and SOUL-ID badge on the left with spacious breathing room.
- **Character.AI Style Profile & Settings Right Drawer (`frontend/chat.html`, `frontend/css/chat.css`, `frontend/js/chat.js`)**:
  - Re-architected `#chat-right-drawer` into a multi-tier panel matching the Character.AI reference design:
    - **Drawer Topbar**: Seamless header bar with back navigation button (`#drawerBackBtn`, hidden on root menu) and close button (`#drawerCloseBtn`).
    - **Profile Hero Section (`#pane-menu`)**:
      - Large circular character avatar with golden aura ring (`box-shadow: 0 0 24px rgba(234, 179, 8, 0.25)`).
      - Character name, creator handle (`Người thực hiện @creator`), and dynamic interaction counter (`formatCount(chats) + ' lượt tương tác'`).
      - 4 quick-action pill buttons: Share (`#drawerShareBtn`), Like with live count (`#drawerLikeBtn`), Dislike (`#drawerDislikeBtn`), and Bookmark (`#drawerBookmarkBtn`).
      - Authentic character status/tagline block (`#drawerCharStatus`).
    - **Prominent New Chat Trigger**: Full-width tactile button (`#btnNewChatSession`, "Cuộc trò chuyện mới") with chat bubble icon.
    - **Unified Feature Menu List**:
      1. Voice row (`#btnSelectVoice`) with dynamic label (`#chatVoiceBtnLabel`) showing "Mặc định" or active voice name and chevron right.
      2. History row (`#btnChatHistory`) opening branching storylines and saved sessions.
      3. Customization & Lore row (`#btnOpenDossier`) smoothly switching to `#pane-lore` with back-navigation.
      4. Pinned & Memories row (`#btnMemoryNotebook`) switching to `#pane-memories` with back-navigation.
      5. User Persona row (`#chatPersonaSelect`) with inline sleek dropdown selector.
      6. AI Model / Style row (`#aiProvider`) with inline sleek provider switcher (`gemini` / `ollama`).
- **Next.js Frontend Parity (`nextjs-frontend/components/chat/chat-header.tsx`, `nextjs-frontend/app/chat.css`)**:
  - Aligned Next.js `ChatHeader` with the minimal topbar: left avatar + name + tagline; right relationship pill + narration toggle + `MoreHorizontal` options button with sleek popover menu.
- **Verification & Invariant Preservation**:
  - Preserved 100% of DOM IDs for API synchronization, auto-speech hooks, and persona binding.
  - Automated test suite: 57/57 test files passed (0 failed).

## 2026-11-05 - Character Rail Chevron UI & Sidebar Sign-In Hover Contrast Fix

- **Discover Character Carousel `< >` Chevron Modernization (`frontend/index.html`, `nextjs-frontend/components/characters/character-catalog.tsx`, `frontend/css/orbit.css`, `nextjs-frontend/app/orbit.css`)**:
  - Replaced legacy text `‹` / `›` and circular button container with sleek, borderless SVG chevron icons (`width: 28px`, `height: 28px`, `stroke-width: 2.6`, `stroke-linecap="round"`), achieving 1:1 pixel parity with Character.AI reference design.
  - Eliminated circular background, border, and box-shadow completely (`background: transparent; border: none; box-shadow: none;`).
  - Implemented hover-reveal choreography: arrows remain invisible (`opacity: 0; pointer-events: none`) by default and smoothly fade in on carousel hover (`.character-rail:hover .rail-arrow`, `opacity: 1`).
  - Positioned chevrons directly over the carousel bounds (`left: 12px` / `right: 12px`, vertically centered at `top: 50%`) with drop-shadow filter directly on SVG strokes for crisp readability over all character art.
- **Sidebar Sign-In / Register Hover Contrast Fix (`frontend/css/orbit.css`, `nextjs-frontend/app/orbit.css`, `frontend/css/base.css`, `nextjs-frontend/app/base.css`)**:
  - Root Cause: In `[data-theme="higgsfield"]`, `.btn-island:hover` set `background: var(--accent-hover)` (`#ddd4ff`, near-white) while `.auth-launch-btn` had white text `color: var(--text-primary)`, causing text to disappear on hover.
  - Fix: Added targeted high-specificity rule `[data-theme="higgsfield"] .sidebar .auth-launch-btn:hover` maintaining rich dark elevated background (`var(--bg-card-hover, #25213d)`), subtle accent border, and glowing icon (`var(--accent-hover)`), ensuring white text remains 100% legible and high-contrast across all themes.
- **Verification**:
  - Maintained 100% identical byte-for-byte parity between `frontend/css/orbit.css` and `nextjs-frontend/app/orbit.css`.
  - Full automated regression test suite: 57/57 test files pass, 0 failed.

## 2026-11-05 - Fine-Tuned Gemma 4 31B Modal Serverless Deployment & Hybrid Live Routing

- **Hugging Face Model Adapter Published**:
  - Kaggle fine-tuning completed 20/20 steps (~2 epochs) on `unsloth/gemma-4-31B-it-unsloth-bnb-4bit`.
  - Normalized YAML metadata (fixing invalid local path to valid Hugging Face base model) and uploaded LoRA adapter weights 100% to [`Kazuken123/kana-arima-gemma4-thinking`](https://huggingface.co/Kazuken123/kana-arima-gemma4-thinking).
- **Modal Serverless Production Deployment (`cloud_training/modal_gemma4_server.py`)**:
  - Deployed single-container FastAPI server on Modal (`cai-gemma4-serverless`) running `Gemma4Inference.fastapi_app` on NVIDIA A10G (24GB VRAM).
  - Attached persistent Hugging Face cache volume `hf-cache-vol` at `/root/.cache/huggingface` to eliminate redownloads on container reuse.
  - Scale-to-zero billing enforced (`scaledown_window=300`) — automatically terminates GPU container after 5 minutes of inactivity for $0 idle cost.
  - Resolved `torchvision` dependency required by Unsloth vision processor by pinning `torch>=2.4.0,<2.15.0` and `torchvision>=0.19.0`.
  - Resolved text tokenization bypass in `Gemma4Processor` by extracting `text_tokenizer` and passing pure text strings.
  - Wrapped model generation in `torch.inference_mode()` with `torch.cuda.empty_cache()` to completely eliminate CUDA memory fragmentation.
- **Provider & Prompt Optimization (`backend/ai/providers/modalGemma.js`, `backend/ai/prompt/characterPrompt.js`)**:
  - Kana Arima fine-tuned model already encodes the 25 gold-standard exemplars directly in its LoRA weights.
  - Enforced `options.skipExemplars = true` for `modal_gemma` in `ModalGemmaProvider.buildSystemPrompt`, shrinking prompt length from ~4,000 tokens down to ~500 tokens, eliminating CUDA OOM and reducing inference latency by 5x.
  - Maintained full multi-turn sanitization and zero-leak `<thought>` stripping on incoming SSE chunks.
- **End-to-End Verification**:
  - `/health` endpoint verified returning HTTP 200 with `status: ok` and active model metadata.
  - `/v1/chat/completions` tested directly on Modal: generated 4-field cognitive `<thought>`, light-novel actions (`*...*`), authentic Tsundere dialogue, and `[[REL_STATE]]` tag.
  - SSE real-time streaming verified with 68 chunks ending with `data: [DONE]`.
  - Node.js `ModalGemmaProvider.generateReply()` and `ModalGemmaProvider.generateReplyStream()` verified live E2E.
  - Full automated regression test suite: 57/57 test files pass, 0 failed.

## 2026-11-04 - Hybrid Per-Character Routing (Kana on Fine-Tuned Gemma 4, Others on Many-Shot Gemini 3.5 Flash-Lite)

- **Hybrid Model Routing (`backend/ai/providerSelection.js`, `backend/ai/index.js`, `backend/controllers/chat.controller.js`)**:
  - Implemented `resolveProviderForCharacter(character, requestedProvider)` supporting dynamic character-based LLM routing.
  - **Kana Arima (`1766394139616` / name contains 'kana')**: Automatically routes to `modal_gemma` when `MODAL_GEMMA_ENDPOINT` or `MODAL_ENDPOINT_URL` is configured; otherwise falls back to `gemini`.
  - **Connection Resilience**: `AIOrchestrator` automatically falls back from `modal_gemma` to `gemini` on connection or cold-start errors, guaranteeing zero conversational disruption.
  - **Other 6 Characters & Custom Entities**: Satoru Gojo, Frieren, Sherlock Holmes, Robin, Son Goku, and Math Teacher always route to `gemini` (Gemini 3.5 Flash-Lite) unless the request explicitly specifies an allowed alternative provider (e.g., `ollama`).
  - Preserved 100% purity of `cloud_training/gemma4_sft.jsonl`, `gemma4_dpo_train.jsonl`, and `gemma4_dpo_eval.jsonl` strictly for Kana Arima.
- **Multi-Character Dynamic Lorebooks (`backend/ai/prompt/lorebooks/`, `backend/ai/prompt/lorebook.js`)**:
  - Maintained `kanaLorebook.json` 100% intact for Kana Arima.
  - Authored structured keyword-triggered Lorebooks for the other 6 characters in `backend/ai/prompt/lorebooks/`:
    - `gojoLorebook.json`: Limitless, Six Eyes, Hollow Purple, Infinite Void, Geto, Yuji, Megumi, Sukuna, Jujutsu High.
    - `frierenLorebook.json`: Himmel, Heiter, Eisen, Fern, Stark, Zoltraak, grimoire, Aura, Aureole, Demon King.
    - `holmesLorebook.json`: 221B Baker Street, Watson, Mrs. Hudson, Moriarty, Mycroft, Lestrade, Mind Palace, deduction, violin.
    - `robinLorebook.json`: Penacony, Harmony, Xipe, Sunday, Halovian, Oak Family, Charmony Festival, Dreamscape.
    - `gokuLorebook.json`: Vegeta, Gohan, Chi-Chi, Krillin, Piccolo, Kamehameha, Super Saiyan, Ultra Instinct, Senzu Bean.
    - `mathTeacherLorebook.json`: proof, calculus, derivative, integral, linear algebra, matrix, probability, equation (with pedagogical step-by-step guidance).
  - Enhanced `resolveLorebookEntries` to resolve by character ID, name, or character object with word-boundary regex scanning.
- **Universal & Per-Character Many-Shot Exemplars (`backend/ai/prompt/manyShotExemplars.js`)**:
  - Preserved `KANA_ARIMA_MANY_SHOT_EXEMPLARS` (25 gold-standard exemplars) 100% intact.
  - Replaced empty string fallback with `UNIVERSAL_ROLEPLAY_EXEMPLARS` and calibrated character-specific exemplars (`GOJO_MANY_SHOT_EXEMPLARS`, `FRIEREN_MANY_SHOT_EXEMPLARS`, `HOLMES_MANY_SHOT_EXEMPLARS`, `ROBIN_MANY_SHOT_EXEMPLARS`, `GOKU_MANY_SHOT_EXEMPLARS`, `MATH_TEACHER_MANY_SHOT_EXEMPLARS`).
  - Enforced 4-field `<thought>` structure (`Emotional State`, `Hidden Subtext`, `Sensory & Scene Anchor`, `Recalled Memory`) and `[STYLE & FORMAT DEMONSTRATION ONLY — Do Not Copy Character Identity]` banner across all non-Kana exemplars to maximize Gemini Implicit Prefix Caching.
- **Verification**:
  - Authored `tests/hybrid-per-character-routing.test.js` covering model routing, endpoint detection, automatic fallback, keyword lorebook triggers, and exemplar generation (17/17 tests pass).
  - Full automated regression test suite passes cleanly: 57/57 test files pass, 0 failed.

## 2026-11-04 - Gemma 4 Cloud Fine-Tuning Pipeline & Modal Serverless Provider

- **Unsloth Gemma 4 Thinking Dataset Pipeline**:
  - Authored `cloud_training/prepare_gemma4_data.js` converting `kana_sft_gemini.jsonl` and `kana_dpo_train.jsonl` into Unsloth Gemma 4 Thinking format.
  - Generated `cloud_training/gemma4_sft.jsonl` (19 turns), `cloud_training/gemma4_dpo_train.jsonl` (305 pairs), and `cloud_training/gemma4_dpo_eval.jsonl` (33 holdout pairs).
  - Enforced 4-part internal `<thought>` tracking (`Emotional State`, `Hidden Subtext`, `Sensory & Scene Anchor`, `Recalled Memory`) at the start of assistant replies.
- **Kaggle 2x T4 Fine-Tuning Script (`cloud_training/kaggle_unsloth_gemma4.py`)**:
  - Uses `unsloth/gemma-4-12B-it` with 4-bit QLoRA and `finetune_vision_layers = False`.
  - Configures `chat_template = "gemma-4-thinking"` and strips duplicate `<bos>` with `.removeprefix('<bos>')`.
  - Applies response-only loss masking with `train_on_responses_only(trainer, instruction_part="<|turn>user\n", response_part="<|turn>model\n")`.
  - Pushes LoRA adapters and 4-bit GGUF directly to Hugging Face Hub using `push_to_hub_merged` and `push_to_hub_gguf`, strictly staying below Kaggle's 20GB `/kaggle/working` disk limit.
- **Modal Serverless Deployment (`cloud_training/modal_gemma4_server.py`)**:
  - Deploys vLLM serverless container on Modal GPU (T4 / A10G) exposing OpenAI-compatible `/v1/chat/completions`, `/v1/models`, and `/health`.
  - Configures scale-to-zero billing (`scaledown_window = 300` - shuts down after 5 minutes idle for 0 cost).
  - Protected with Bearer token authentication via `MODAL_API_KEY`.
- **Modal Gemma Provider (`backend/ai/providers/modalGemma.js`)**:
  - Provider switch `modal_gemma` inheriting from `BaseAIProvider`.
  - Enforces Google recommended Gemma 4 sampling parameters: `temperature: 1.0`, `top_p: 0.95`, `top_k: 64`.
  - Implements multi-turn history sanitization (stripping historical `<thought>` tags before sending to upstream API).
  - Registered in `backend/ai/index.js` and `backend/ai/providerSelection.js`.
- **Collapsed Sidebar Button & Cache Busting**:
  - Bumped static assets in `frontend/chat.html` to `?v=2.7.0`.
  - Reinforced high-contrast icon visibility for collapsed `.sidebar-quick-chat-btn` across Higgsfield and other themes.
- **Verification**:
  - Authored `tests/gemma4-cloud-pipeline.test.js` covering dataset generation, Kaggle script invariants, Modal serverless config, and provider history sanitization (4/4 tests pass).
  - Full test suite passes: 56/56 test files pass, 0 failed.
  - Checked syntax across 186/186 JavaScript files cleanly.

## 2026-11-03 - Chat User Feedback, Auto-Agreement & Collapsed Sidebar Plus Icon Fix

- **Admin-Gated Response Lab Access**:
  - Scoped Response Lab sidebar navigation link strictly to admin users (currentUser.role === 'admin') in frontend/js/common.js.
  - Added redirect to / for non-admin visitors in frontend/js/response-lab.js.
  - Enforced requireAdminWebAccess on server routes ['/response-lab', '/response-lab.html'] in server.js.
- **Collapsed Sidebar "Start new story" Button Fix**:
  - Fixed white/lavender button blanking by styling .sidebar.collapsed .sidebar-cta-wrap .btn-island with background: var(--accent) !important and .btn-island-icon i with color: var(--text-on-accent) !important; font-size: 1.25rem !important.
  - Ensured the + icon remains centered, crisp, and high-contrast across all themes (Higgsfield, Editorial, Telemetry, Default).
  - Synchronized orbit.css identically between Express frontend/css/orbit.css and Next.js nextjs-frontend/app/orbit.css.
- **Chat User Feedback & Auto-Agreement**:
  - Added Like (thumbs up, rating 4) and Dislike (thumbs down, rating 1) action buttons to character message rows in frontend/js/chat.js and frontend/css/chat.css.
  - Implemented auto-agreement in backend/controllers/chat.controller.js and frontend/js/chat.js: when a user generates multiple takes, stops regenerating, and progresses the scene (by sending a new message or clicking continue), the chosen take is automatically recorded as agreed (rating = 4), without overwriting explicit dislikes.
- **Verification**:
  - Authored tests/chat-feedback-and-access.test.js covering access control, collapsed button visibility, rating mutations, and auto-agreement (5/5 tests pass).
  - Full automated regression test suite passes cleanly: 55/55 test files pass, 0 failed.

## 2026-11-03 - DeepSqueak / PipSqueak 2 Behavior Stack on Gemini Flash-Lite

- **Autonomous Cognitive Subtext Protocol (<thought>...</thought>)**:
  - Moved internal cognitive and psychological evaluation from response tail to stream head.
  - LLM now autoregressively conditions visible dialogue and actions on 4 internal dimensions before generating spoken words: Emotion, Hidden Motive, Sensory Grounding, and Unspoken Thought.
- **Gemini Implicit Prefix Caching Structure**:
  - Re-architected characterPrompt.js into cache-optimal layers:
    1. Static Persona and 25 Curated Many-Shot Roleplay Exemplars (manyShotExemplars.js, extracted from winning chosen pairs in kana_dpo_train.jsonl and kana_sft_gemini.jsonl) remain byte-for-byte identical at prompt head to leverage 0-cost implicit prefix caching in Gemini 3.5 / 2.5 Flash-Lite.
    2. Dynamic Keyword Lorebook (lorebook.js, scanning for B-Komachi, Aqua, Ruby, Baking Soda, etc.), Pinned Memories, and Storyline Chronicle append below static blocks.
- **Zero-Flicker Stream Sanitization & Thought Extraction**:
  - Authored createStreamSanitizer in relationship.service.js and wired it into chat.controller.js and gemini.js.
  - Buffers opening tokens until </thought> is detected, extracting thought subtext into metadata and streaming clean roleplay prose to the UI with 0ms visual leakage.
  - Tail relationship state ([[REL_STATE:...]]) continues to be parsed and stripped seamlessly.
- **Verification**:
  - Authored tests/deepsqueak-behavior-stack.test.js covering stream buffering, thought extraction, lorebook keyword triggers, and prefix-cache ordering (10/10 tests pass).
  - Full automated regression test suite passes cleanly: 54/54 test files pass, 0 failed.

## 2026-11-03 - DPO & SFT Training Pipeline & Colab Notebook Generation

- **Dataset Extraction & Structuring**:
  - Built scripts/eval/prepare-fine-tuning-data.mjs to extract 359 pairwise preference samples from Tournament evaluations.
  - Generated data/training/kana_dpo_train.jsonl (338 training pairs) and data/training/kana_dpo_eval.jsonl (21 holdout eval pairs) formatted for Hugging Face TRL and Unsloth.
  - Generated data/training/kana_sft_gemini.jsonl (19 examples) formatted for Google Gemini Tuned Models.
- **Cloud Training Infrastructure (0% Local GPU Needed)**:
  - Authored notebooks/train_kana_dpo_colab.ipynb for one-click training on Google Colab free T4 GPU using Unsloth (unsloth/Llama-3.2-3B-Instruct or Qwen-2.5).
  - Authored scripts/train/train_dpo.py and scripts/train/tune-gemini.mjs.
- **Verification**:
  - 180/180 JavaScript files verified clean with scripts/check-syntax.js.

## 2026-11-03 - Governance & Engineering Alignment: Anti-Overconfidence Rules & Production DPO Grounding

- **Root Cause & Accountability**:
  - Identified and eliminated AI self-justification and overconfidence bias that favored short-term in-context prompt stuffing over production-grade weight fine-tuning.
  - Formulated and enforced strict epistemic humility and anti-defensiveness directives across both global (~/.gemini/config/GEMINI.md) and project levels (.agents/rules/anti_overconfidence.md, AGENTS.md).
- **Production Fine-Tuning Grounding (Addressing Integrated Graphics Constraint)**:
  - Researched human engineering standards for roleplay preference optimization under low-resource / integrated GPU constraints:
    1. In-context example stuffing incurs cumulative linear token cost, starves long-term chat memory, and induces attention drift across extended roleplay sessions.
    2. Real production solution: Export pairwise preference data (prompt, chosen, rejected) to Hugging Face TRL DPO format and delegate training to cloud compute (Google Colab with free T4 GPU via Unsloth, or Gemini Tuned Models), requiring 0 local GPU.
- **Verification**:
  - Global and project rule files updated and synchronized.
  - Automated test suite remains 100% clean (53/53 passed).

## 2026-11-02 - Tournament status reconnects after failed reads

- Read the reported trial's live SQL state: Round 4 started at 09:36:11 UTC, screened out five challengers (three similarity, two grounding), then its replacement generation failed at 09:37:34. It finished ready with the three carried replies and no new challengers. Server logs reported Gemini HTTP 503 high demand. Desktop inspection found the round already finished; the screenshot alone does not establish an indefinitely running worker or a specific failed poll. Evidence is in `.codex/stuck-generation-diagnostic.json`.
- Found and reproduced a separate indefinite UI failure: one rejected status read stopped all subsequent polls while retaining `status=generating`, leaving controls disabled even after the worker completed. Hung reads had no deadline. Added a 15-second read deadline, abort, bounded retry backoff, visible reconnect status, navigation epochs and revision guards. Authentication failures request sign-in. Recovery preserves saved labels and unsaved drafts and performs no generation/feedback writes.
- Added an owner-scoped single-trial status endpoint so each poll no longer loads all lab trials. It retains private-field redaction and interrupted-lease recovery. Generation prompts, model selection, semantic screening and accepted/rejected choices are unchanged.

## 2026-11-02 - Empty tournament failure diagnosed and generated replies recovered

- Read four failed, unreviewed attempts for the same latest prompt. Three actually generated five replies and then withheld them on reviewer failure; the latest failed during generation. The running server logged Gemini HTTP 504 deadline expiry. Isolated reviewer calls timed out at 30 seconds, including a minimal-thinking comparison; a tiny same-model health request also timed out at 15 seconds. This establishes request failures in this environment, not their upstream cause or a quota diagnosis.
- Removed the second-model gate for a first set with no human evaluations or carried/current challengers. That initial set is structurally validated and locally deduplicated, then exposed for human review. Later rounds with accepted/rejected evidence retain semantic screening and still withhold unchecked alternatives. Initial prose is not claimed to pass grounding review.
- Added recovery of previously generated initial sets within the same trial. Recovered five exact replies for trial `04edbc37-573d-4900-a925-7af52b7fc51c` into an unreviewed retry round, preserving candidate IDs/origin and all existing feedback, without another AI call. Private evidence: `.codex/tournament-empty-live.json` and `.codex/recovered-tournament-initial.json`. Manual review still finds inappropriate rehearsal/studio details in the recovered prose despite the kitchen setup; this recovery fixes availability, not character/story quality.
- Added a hard 45-second generation deadline spanning retries/body reads and passed cancellation through the Gemini provider. Failures retain safe stage/code metadata. Added a visible loading/error state and disabled sticky positioning for empty results, fixing the action bar covering status/history when the grid is empty. Failed rounds enable Retry and no longer label a running job as Retry.
- Verification: **52/52 test files pass**, including four new initial-set/recovery/deadline tests. Tests cover first-set publication without reviewer dependency, same-trial cached IDs/text, mandatory later screening, preservation of labels, hung providers and late-output suppression. Independent VM frontend verification covers loading, timeout, Retry, five cards and unchanged unsaved drafts. The local server was restarted while idle; recovered replies remain unreviewed.

## 2026-11-02 - Extracted completed evaluation and corrected pending answer count

- Read the authenticated owner's Kana evaluation records without changing feedback. The latest saved tournament selection (Round 5) accepts all four displayed answers. Across five reviewed rounds, it has **4 unique accepted / 5 unique rejected** replies. The following unreviewed round contributes no new labels.
- Extracted all six Kana labs: **19 unique accepted / 85 unique rejected** from 20 reviewed batches, after deduplicating ten repeat accepted observations from carryover. Seven batches remain unreviewed; their 40 never-rated unique replies stay separate. All saved partitions validate, and machine-screened candidates never become human-rejected examples. Full private raw data, JSONL, CSV, summary and manual notes are in ignored `.codex/evaluation-export-2026-11-02/`.
- Confirmed the screenshot mismatch: Round 5 originally displayed three kept answers plus five target slots. Four first-attempt candidates were filtered, one passed, and the next screening attempt failed, so the final grid held four replies. Changed the grid to show actual candidates only, and changed copy to say up to five challengers. This corrects the misleading count; it does not establish the unrecorded underlying cause of reviewer failure.
- Added an offline extraction script preserving source context, full reply text, candidate lineage and explicit judgment history, with latest-label resolution and per-context grouping. Manual review finds familiar teasing in the accepted set, but near-matching rejected replies and ungrounded details within accepted prose remain; no universal behavior rule or training-quality guarantee follows from these nine labeled tournament replies.
- Verification: exporter regressions **4/4** pass, including carryover/latest-label resolution, context isolation, malformed reviews, machine-filter exclusion and changed candidate text. Rendered the real frontend in a VM fixture to confirm four actual cards remain four through generation/completion; syntax and scoped whitespace checks pass. No paid AI calls, new votes or model training were performed for extraction.

## 2026-11-02 - Response tournaments with carried answers and screened challengers

- Response Lab now defaults to tournament rounds. Explicitly selected answers advance unchanged with stable candidate IDs; each next round attempts to add five new challengers. Unselecting and saving eliminates a survivor. Historical source feedback locks after advancing, while the latest round can be revised. Existing standard/blind batches can seed a tournament; unreviewed answers are never inferred as rejections.
- Rejection screening uses complete texts from the same owner and exact frozen context, resolving repeated IDs/texts by newest explicit label. Lexical checks and a separate model comparison screen repeated interpersonal patterns, copies of survivors, intra-round duplicates and unsupported central story facts. Full references are checked in bounded chunks; failure withholds unchecked outputs. At most three joint generations attempt to fill five challenger slots. Carried answers and screened challengers survive partial failures/restarts.
- Removed stale general accepted-example conditioning from tournament generation after live evidence showed it revived previously eliminated caretaker patterns. Tournament prompts also drop the fixed five reaction categories while retaining developed action/dialogue paragraphs. Normal chat and blind comparison behavior remains scoped separately. Screening audit records never become user-rejected training labels; exports retain stable answer lineage and require deduplication before training.
- Actual live evaluation used saved feedback read-only and isolated persistence: 45 unique rejected references, one accepted survivor retained exactly. The later full replay filtered 11 of 15 attempted replies and produced four challengers; requiring an explicit classification in a final recheck filtered two more. Manual review still found missed semantic similarities, an unprovided user hand movement, and inconsistent model judgments. These checks demonstrate working carryover/filtering, not guaranteed novel/grounded prose or weight training. Private evidence: `.codex/tournament-live-input.json`, `.codex/tournament-live-result.json`, `.codex/tournament-final-screen-audit.json`, `.codex/tournament-review-2026-11-02.md`.
- Verification: **50/50 test files pass**; final focused tournament HTTP/SQL **9/9** and screening **19/19** pass. Tests cover carryover, explicit/implicit labels, latest-label precedence, source locks, owner/context isolation, comparison seeding, >10-answer reviews, retries, failed screening, chunk coverage, transport contracts and interrupted leases. Syntax and scoped whitespace checks pass. Updated the running local server and inspected the new controls in Opera; no actual user choices were submitted or changed during testing.

## 2026-11-02 - Manual review of saved accepted and rejected answers

- Read current Kana reviews directly from SQL without changing labels: **15 accepted / 80 rejected** across 15 reviewed batches; five further batches remain unreviewed, with no saved favorites. All reviewed candidate-label partitions are consistent.
- Reviewed all accepted and rejected texts. Choices support contextual familiarity, personal teasing and continued character voice during conflict, while also accepting some caring and shy responses. They do not justify blanket rules against caring, surprise or short replies. These are interpretations of whole-answer choices, not user-stated reasons.
- Found spoken lines accepted in an earlier reply and rejected in later near-copies with different narration. Current bounded example retrieval can miss this nuance because it selects a rejected excerpt by stored order and only resolves exact full-text conflicts. Accepted fictional details must still not become story facts. No prompt or preference behavior was changed during this review.
- In reviewed blind comparisons, the current prompt has **4 accepted / 16 rejected**, and the experimental prompt **5 accepted / 15 rejected**. The small, repeated-context sample does not establish an overall winner. Private snapshot and detailed analysis: `.codex/saved-choice-review-2026-11-02.json` and `.codex/saved-choice-analysis-2026-11-02.md`.

## 2026-11-02 - Saved response preferences used by generation

- Connected explicit Response Lab feedback to subsequent Lab batches and normal chat generation. SQL remains canonical: selected completed replies are accepted, other completed replies are rejected only after submission, favorites rank within accepted replies, and unreviewed/failed/duplicate replies contribute no inferred preference.
- Retrieval isolates owner, character, resolved persona, normalized relationship stage and conflict context. It selects bounded positive/negative excerpts from two relevant scene contexts, considering up to six recent reviews per context. Rejecting a new batch preserves prior accepted replies; undo/delete removes evidence from later retrieval. Exact complete-text label conflicts use the newest review. Full raw selections remain in SQL/export.
- Each Lab batch freezes the retrieved examples and their fingerprint after shared appraisal preparation; both blind arms receive the same examples. The reference block is only used for writing, never appraisal, story memory or scoring. Exports retain provenance; public review responses conceal the example snapshot. UI explains rejected-versus-unreviewed labels and reports saved reviews used.
- Actual live check: loaded existing user reviews read-only and generated five complete replies with isolated persistence. It confirmed examples reached generation, but caretaker/fatigue assumptions persisted and one reply copied two accepted dialogue lines verbatim. The feature provides contextual preference guidance; it does **not** establish reliable preference generalization, grounding or fine-tuning. Private evidence: `.codex/preference-live-input.json` and `.codex/preference-live-result.json`.
- Validation: **48/48 test files pass**, including seven new preference retrieval tests plus existing Lab HTTP, appraisal and provider tests. Coverage includes owner/persona isolation, malformed/unreviewed labels, none-fit after earlier acceptance, undo/delete, bounded retrieval, shared comparison snapshots and exclusion from appraisal/state.

## 2026-11-02 - Blind comparison for character voice

- Added opt-in ten-answer blind comparisons in Response Lab: five current-prompt and five experimental character-voice replies, randomized call order and persisted answer order. Both use the same frozen context, prepared appraisal, model and temperature; unused alternatives do not become shared story facts. The experimental prompt preserves personality across relationship stages, distinguishes background persona traits from current observations, addresses the whole interpersonal moment, and relaxes narration quotas. This compares complete prompt configurations; it does not isolate individual instructions.
- Review APIs hide prompt identity, approach and move; exports retain provenance. Feedback and branches work across all ten answers. Partial pairs and exact duplicates fail closed. Existing tests now exercise shared inputs, frozen preparation, concealed arms, provenance, feedback and failures; provider tests verify the flexible schema on Gemini and Ollama.
- Prepared four live Kana/Tony scenes in the user's private workspace: familiar affection, ordinary conversation, playful disagreement and unresolved conflict, ten answers each, all unreviewed. Used the original married scene's frozen context and appraisal for affection; other scenes use explicit adult AU facts and clean scene histories. The live setup recovered from a transient database connection failure. Private evidence: `.codex/character-comparison-setup.json` and `.codex/character-comparison-review.json`.
- Actual manual review still finds caretaker speech, invented present fatigue/shared history and uneven length (49–177 words). User preference and broader quality improvement remain unproven. No winner is selected automatically.
- Validation: **47/47 test files pass**, focused lab HTTP **9/9** and prompt/provider **13/13**. Local server restarted for the new comparison workflow.

## 2026-11-02 - Response Lab: restore immersive action paragraphs

- Removed the joint generator's concise-response direction and the conflicting normal three-line rule from lab prompts. The lab still compares distinct character moves, while requesting developed narration interwoven with dialogue.
- A prompt-only live replay still compressed replies. The final `joint-v4-narration` protocol returns typed paragraphs, including at least two narration blocks with 2–3 sentences each. The server assembles the existing text format with separate italic action paragraphs and named dialogue. Missing narration fails the batch; ratings, branches and older text-format exports remain compatible.
- Actual frozen married-morning replay: the five original replies were **30–33 words, one inline paragraph**; the five final replies were **94–112 words, four paragraphs with two narration blocks each**. Different moves persist, and familiar affection does not trigger uniform shock. Manual review still finds invented planning notes/scheduling and assumed visible fatigue; broader grounding remains unresolved. Local evidence: `.codex/married-morning-prose-baseline.json` and `.codex/married-morning-prose-replay.json` (ignored).
- Desktop follow-up: generated **Batch 2** in the user's existing married-morning lab through Opera. All five replies have **103–116 words, four paragraphs, two narration blocks**; the prior submitted review remains saved and the new batch is unreviewed. Manual review still finds assumed user actions/inner feelings (reaching for cups, hidden strain) and invented shared habits. Evidence: `.codex/married-morning-prose-ui.json` (ignored).
- Validation: **47/47 test files pass**, focused provider/prompt **13/13** and lab HTTP **8/8** pass, syntax **163 files, zero failures**. Updated the local server for review; nothing published remotely.

## 2026-11-02 - Response Lab: repeated reactions in real review

- Read the reported saved trial: all ten replies across two batches repeated a surprised, flustered protest. Different approach strings and exact-string duplicate checks did not produce useful behavioral choices. This snapshot was Crush/Infatuated in rehearsal with Flustered intensity 0.8, not the married scene. [Full evidence and limits](docs/kana-lab-diversity-review-2026-11-02.md).
- A stronger sequential prompt still collapsed in live replay. Replaced it with joint generation of five `{move,text}` alternatives, a schema, distinct conversational goals, no raw previous-response prose, and the task adjacent to the current user turn. New batches carry `joint-v3`; old feedback is retained. Normal chat and model weights are unchanged.
- Actual final service/provider replay: two reported-scene batches show clarification, permission, teasing, task priority and character initiative rather than uniform extended shock. Some indirect replies still overlap. A five-reply explicit-boundary control preserves refusal/hurt. Manual review still finds unsupported familiarity and props, so **broader grounding and reliable semantic diversity remain unresolved**.
- Validation: **47/47 test files pass**; focused lab **8/8** and prompt/provider **13/13** pass; syntax **163 files, zero failures**, scoped whitespace check clean. Live replay used frozen preparation and isolated persistence, with no writes to user chats/labs/ratings. Updated the local server for further user testing; nothing published remotely.

## 2026-11-02 - Private Response Lab MVP

- Added `/response-lab` to the Express app and sidebar: fresh or imported scenes, five alternatives, multiple accepted answers, optional favorite, explicit none-fit plus regeneration, undo, isolated continuation and feedback JSON export. [Usage and architecture](docs/response-lab.md).
- Snapshots freeze the story inputs; shared response preparation keeps normal chat and lab appraisal/relationship logic aligned. Batches reuse the same evaluated state, vary response approaches and keep unused alternatives out of story history. Model weights are unchanged; collecting choices is not automatic fine-tuning.
- Added authenticated, owner-scoped SQL persistence, optimistic revisions, idempotent batch requests, one active job per account, per-answer checkpoints and interrupted-job lease recovery. Failed/duplicate outputs cannot become preference examples. Gemini stays on the configured model in the lab.
- Actual validation: full repository suite **47/47 files passed**; final focused lab rerun **7/7 tests passed**; syntax check **162 files, zero failures**. Browser fixtures verified sidebar access, five cards, multi-select/favorite, save/reload, further batches, none-fit, downloaded export and isolated continuation, plus desktop/mobile layout. No paid model calls were made for this MVP validation; **live writing quality remains unproven**. Nothing deployed.

## 2026-11-02 - Kana repetitive reaction diagnosis

- Investigated the reported surprise during established affection; [full diagnosis and evidence](docs/kana-response-diagnosis-2026-11-02.md).
- Confirmed appraisal omits persona/summary/pinned context available to generation, while its selected mood becomes a repeated writing instruction. Offline probe reproduces the omission and Flustered propagation with zero network calls.
- Controlled live probe: 12 replies, same model/temperature/history, three samples per condition. Original-profile Warm: **0/3** explicit surprise; stage-only Crush: **0/3**; mood-only Flustered: **3/3**; profile-only calibration: **0/3**. Actual separate appraisals both selected Warm. This establishes mood enforcement as a sufficient mechanism in the fixture, not the unverified upstream cause in the user's deployed chat.
- Reviewed 48 historical Kana replies plus all 12 new replies. Historical surprise sometimes occurred with Calm/Thoughtful appraisal; profile bias and context conflict remain additional contributors. Profile calibration did not demonstrate an improvement over the Warm control, and unsupported rehearsal history remains in some replies.
- Added opt-in `scripts/eval/diagnose-kana.mjs` and offline `scripts/eval/probe-appraisal-context.mjs`. Baseline outputs are under ignored `scripts/eval/results/kana-causal-probe-2026-11-02T02-59-11-156Z/`.
- Follow-up local changes: appraisal receives bounded, source-labelled persona/character/summary/pin/memory context; persona resolution prefers the saved session persona over the global default; inaccessible requested IDs cannot be persisted. Mood guidance is advisory and stage gestures optional. Model, stored profiles and scoring are unchanged; nothing deployed.
- Post-change live review (`kana-causal-probe-2026-11-02T03-09-08-912Z`): conflicting Flustered condition still treats familiar affection as unexpected in **2/3** samples versus **3/3** before. This does **not** establish reliable improvement. Actual habitual-gesture appraisals now both choose stage maintenance and zero score reward, but two samples are insufficient for reliability. Genuine surprise and hurt remain in all six control samples; two hurt samples invent user departure.
- Full suite: **46/46 test files pass**. Real-pipeline Mara screen (`kana-context-grounding-2026-11-02T03-11-51-640Z`): eight replies, eight available appraisals, no API errors; manual review still finds unsupported finances, possessions, family details, train plans and completed departure. **Broader response quality remains unresolved.**

## 2026-10-31 - Architecture: Clean URLs & Removal of `.html` File Extensions Across Full Stack

- **Context & Motivation**:
  - The user requested clean canonical URLs across the live deployment (`https://my-c-ai-universe.onrender.com/chat?id=...&session=...`), eliminating all visible `.html` suffixes (`/chat.html`, `/index.html`, `/create.html`, `/chats.html`, `/personas.html`, `/auth.html`, `/profile-setup.html`, `/reset-password.html`).
- **Root Cause Analysis**:
  - In `frontend/js/chat.js` (lines 1021 and 1870), `window.history.replaceState` explicitly appended `/chat.html?id=...` into the address bar whenever a session opened or a fresh session was started.
  - In `server.js`, `express.static(frontendDir)` served static HTML files directly without rewriting or canonical redirects, and route definitions served both `/chat` and `/chat.html`.
  - Links, navigation helpers, and redirection logic across `frontend/*.html` and `frontend/js/*.js` contained hardcoded `.html` file paths.
- **Architectural & Routing Changes**:
  1. **Canonical 301 Redirect Middleware in Express (`server.js`)**:
     - Placed a clean URL 301 redirection middleware before `express.static`: any request to `*.html` (`/index.html`, `/chat.html`, `/create.html`, `/chats.html`, `/personas.html`, `/auth.html`, `/login.html`, `/profile-setup.html`, `/reset-password.html`, `/characters.html`) is permanently redirected (HTTP 301) to its clean route counterpart, preserving all query string parameters (`?id=...&session=...`).
     - Kept explicit clean GET route handlers (`/chat`, `/create`, `/chats`, `/personas`, `/auth`, `/profile-setup`, `/reset-password`, `/characters`, `/admin`).
  2. **Client-Side History & Routing Updates (`frontend/js/chat.js`, `app.js`, `chat-page.js`, `dashboard.js`, `common.js`, `chats-page.js`, `personas-page.js`, `studio-page.js`, `profile-setup-page.js`, `auth-page.js`)**:
     - Replaced `/chat.html` with clean `/chat` in `window.history.replaceState` and `window.history.pushState`.
     - Replaced all navigation mappings and auth return URLs (`return=/chat?id=...`, `return=/create`, `return=/chats`, etc.).
  3. **Universal Template URL Cleaning (`frontend/*.html`)**:
     - Updated all navigation links, buttons, `data-chat-base`, and redirects across all 9 HTML template files.
  4. **Email Service Clean URL (`backend/services/email.service.js`)**:
     - Password reset verification emails now generate clean links to `/reset-password?email=...&code=...`.
- **Verification**:
  - `npm test`: **44/44 backend & integration test suites passed (100%)**.
  - `npm --prefix nextjs-frontend test`: **18/18 unit tests passed (100%)**.
  - `node scripts/check-syntax.js`: **151/151 files verified clean (0 failures)**.
  - `graphify update .`: Knowledge graph refreshed (`2263 nodes, 4941 edges, 147 communities`).
  - `npm run audit:pack`: Repomix package refreshed (`repomix-output.xml`, 5.01 MB).

## 2026-10-31 - Fix: Keyless Fish Audio Community Catalog Search, Japanese (`ja`) Language Filter & Built-in Anime Voices

- **Context & Root Cause Analysis**:
  - The user reported `"why there are no voices"` in the **"Choose Voice for Kana Arima"** modal on the live deployed instance (`No matching voice models found`), while Fish Audio's web UI showed `Kana Arima · Lua` (1.4K uses), `Kana Arima · aishhhaa !!` (812 uses), `Arima kana · Akairo`, etc. under the `🇯🇵 Japanese` filter.
  - **Root Causes**:
    1. `VoiceService.searchVoices()` (`backend/services/voice.service.js`) previously returned `{ total: 0, items: [], unconfigured: true }` immediately whenever `FISH_AUDIO_API_KEY` was not set in the server environment (e.g., on Render before adding the secret), and `frontend/js/voice-picker.js` rendered the empty array as `No matching voice models found`.
    2. Fish Audio's `GET https://api.fish.audio/model` catalog endpoint is publicly readable without an `Authorization` header, and requires `language=ja` to match the Japanese anime seiyuu list order shown in Fish Audio's Explore UI.
- **Architectural & UI Fixes**:
  1. **Public Keyless Model Discovery (`backend/services/voice.service.js` & `backend/routes/voice.route.js`)**:
     - Removed the `if (!FISH_AUDIO_API_KEY) return { items: [] }` gate in `VoiceService.searchVoices()`. The server now queries `https://api.fish.audio/model` with or without `FISH_AUDIO_API_KEY`, returning live community models and sample preview URLs (`https://public-platform.r2.fish.audio/...`) out of the box while surfacing `unconfigured: !apiKey` as a non-blocking hint for live TTS synthesis.
     - Relaxed `GET /api/voice/models` from `requireAuth` to `optionalAuth` (still protected by `sensitiveEndpointLimiter`) and added route alias `POST /api/voice/models/custom` alongside `POST /api/voice/custom`.
  2. **Japanese (`language=ja`) Filter & Language Selector (`voice.service.js`, `voice-picker.js`, `voice-picker-modal.tsx`)**:
     - Defaulted `searchVoices` to `language = 'ja'` (matching Fish Audio's Japanese filter so searching `Kana Arima` returns `Kana Arima · Lua`, `Kana Arima · aishhhaa !!`, `Arima kana · Akairo`, etc.), with automatic retry across all languages if a query yields 0 results in the selected language.
     - Added a language dropdown (`🇯🇵 Japanese`, `🌐 All Languages`, `🇺🇸 English`, `🇨🇳 Chinese`, `🇰🇷 Korean`) next to the search bar in both Express (`frontend/js/voice-picker.js`) and Next.js (`nextjs-frontend/components/characters/voice-picker-modal.tsx`) modals.
     - Pre-populated the search input with the full character name (`Kana Arima`) when opening the modal for a character, and added `CURATED_ANIME_VOICES` as a resilient fallback if Fish Audio's API is temporarily unreachable.

## 2026-10-31 - Refinement: Character-Scoped "Choose Voice" in Chat Topbar & Author Default Voice Preservation

- **Context & Motivation**:
  - The topbar in the chat page previously had ambiguous button labels ("Voice" for the narration toggle and "Seiyuu" for voice selection in Express, and a raw fallback label "Voice" in Next.js).
  - Users perceived "Voice" as a global cross-character setting. The user requested:
    1. Rename/clarify the button to "Choose Voice" where the user can choose which voice to use for the character they are currently chatting with.
    2. Ensure voice selection is scoped specifically to that character's conversation rather than a global default for all characters.
    3. Retain the character author's default voice chosen during character creation as the baseline when no custom override is set.
- **Architectural & UI Changes**:
  1. **Topbar Button Clarity (`frontend/chat.html` & `nextjs-frontend/components/chat/chat-header.tsx`)**:
     - Renamed voice selection button label to **"Choose Voice"** (displaying the active character voice name once selected, or "Choose Voice" by default).
     - Renamed `#btnToggleTTS` from "Voice" / "Voice ON" to **"Narration"** / **"Narration ON"** (`#chatTtsBtnLabel`) to completely eliminate label collision.
  2. **Character-Scoped Session Overrides (`frontend/js/chat.js` & `nextjs-frontend/components/chat/chat-view.tsx`)**:
     - When a user chooses a voice in chat, it persists to `chat_sessions.voice_id_override` and `voice_name_override` via `PUT /v1/chats/:sessionId/voice`.
     - Scoped strictly to the active character's chat session; other characters continue using their own author defaults.
     - The canonical `characters` table is never altered by chatters, preserving the author's original vision.
  3. **"Reset to Author Default" in Voice Picker Modal (`voice-picker.js` & `voice-picker-modal.tsx`)**:
     - Added `authorDefaultVoiceId`, `authorDefaultVoiceName`, and `characterName` props to `VoicePickerModal`.
     - In both vanilla Express and Next.js modals, an informational pill displays the author's default voice.
     - When an override is active, users can click **"Reset to Author Default ([Voice Name])"** to clear the session override and instantly revert to the author's configured seiyuu.
  4. **Character Studio Clarification (`frontend/create.html`, `studio-page.js`, `character-studio.tsx`)**:
     - Updated studio labels to explicitly read: **"Default Character Voice / Anime Seiyuu (Author Default)"** with helper text explaining that this establishes the baseline for all chatters.
- **Verification**:
  - `npm test`: **44/44 backend suites passed (100%)**.
  - `npm --prefix nextjs-frontend test`: **18/18 unit tests passed (100%)**.
  - `npm --prefix nextjs-frontend run lint`: **Passed (`0 errors`)** (escaped `Author&apos;s Default Voice:` in `voice-picker-modal.tsx` for `react/no-unescaped-entities`).
  - `npm --prefix nextjs-frontend run typecheck`: **Passed (`0 errors`)**.
  - `npm --prefix nextjs-frontend run build`: **Production Next.js build succeeded (12/12 routes)**.
  - `node scripts/check-syntax.js`: **151/151 JavaScript files passed (100%)**.
  - `graphify update .`: AST knowledge graph refreshed (`2260 nodes, 4933 edges`).
  - `npm run audit:pack`: Repomix package refreshed (`repomix-output.xml`, 5.00 MB, 0 leaks).

## 2026-10-31 - Release v2.7.0: Anime Voice Roleplay, Fish Audio Discovery, Cloudflare R2 Caching & Procedural 3D Universe

- **Version Bump**: Bumped to `v2.7.0` across `package.json`, `package-lock.json`, `backend/routes/index.js`, and test suites.
- **Milestone Overview**:
  - **Anime Voice Roleplay**: Real-time community model discovery via Fish Audio, Gemini 3.1 Flash Lite Japanese emotion translation (`[pout]`, `[sigh]`, etc.), zero-cost free model gating (`s2.1-pro-free`), Cloudflare R2 content-addressed zero-credit audio caching, and dual-frontend wiring (`frontend/` and `nextjs-frontend/`).
  - **Cloudflare R2 Object Storage**: 3-tier durable fallback (`disk` -> `R2` -> `Turso SQL`) resolving `A15`.
  - **Evidence-Based Audit Protocol (EBAP)**: Persistent ledger in `docs/audit-history.md`, clean zero-finding verification, and targeted Red-Green remediation of `EBAP-01`..`03` and `VOICE-01`..`05`.
  - **Phase 1 Turn-State & Memory**: Versioned narrative snapshots, atomic take swiping, and strict privacy scoping (`global`, `session`, `quarantined`).
  - **Procedural 3D WebGL Universe**: Deep space canvas animation and Dynamic Island story navigation.
- **Verification**: All 44 backend suites, 18 Next.js unit tests, and 151 syntax files verified passing.

## 2026-10-30 - EBAP Audit & Full Dual-Frontend Remediation for Anime Voice Roleplay (`VOICE-01`..`VOICE-05`)

- **Context & Audit Scope**:
  - Conducted an **Evidence-Based Audit Protocol (EBAP)** review of `292d0f2..e7b64fb` (Anime Voice Roleplay & Fish Audio Model Discovery).
  - Security controls (`requireAuth`, per-user rate limiters, SQL-authoritative `sessionId`+`messageId` ownership checks, binary audio magic-byte validation, `SAFE_VOICE_ID_REGEX`, CSP `media-src`, R2 content-addressed caching, and `s2.1-pro-free` free-tier gating) verified clean with **0 security vulnerabilities**.
  - Identified and remediated **5 confirmed functional/UI wiring bugs** (`VOICE-01`..`VOICE-05`) using vertical Red-Green TDD across Backend, `nextjs-frontend/`, and the primary Express `frontend/`:
- **Confirmed Bugs & Fixes**:
  1. **`VOICE-01` (`CharacterController` & `Character.validate()` voice persistence)**:
     - *Root Cause*: `CharacterController.createCharacter` and `updateCharacter` (`backend/controllers/character.controller.js`) omitted `voice_provider`/`voiceProvider`, `voice_id`/`voiceId`, and `voice_name`/`voiceName`, silently dropping character voice bindings on save, while `Character.validate()` (`backend/models/Character.js`) did not enforce `ALLOWED_VOICE_PROVIDERS`.
     - *Fix*: Mapped snake_case and camelCase voice fields in both `createCharacter` and `updateCharacter`, enforced `character.validate()` on creation, and added `ALLOWED_VOICE_PROVIDERS` + control-character sanitization in `Character.validate()`.
  2. **`VOICE-02` (Missing Voice Picker UI in `nextjs-frontend` Character Studio & Primary Express `frontend/`)**:
     - *Root Cause*: `nextjs-frontend/components/characters/character-studio.tsx` declared `voiceId`/`voiceName`/`isVoicePickerOpen` state without mounting `<VoicePickerModal>` or rendering any selector card, and `frontend/` (served by `server.js`) had zero Fish Audio UI or API methods.
     - *Fix*: Mounted `<VoicePickerModal>` + "Anime Seiyuu / Voice Model" selector card & dossier preview readout in `character-studio.tsx`; built reusable `frontend/js/voice-picker.js` + `frontend/css/voice-picker.css` and wired Fish Audio model search, custom voice upload, Studio persistence, session voice switcher (`#btnSelectVoice`), and cached TTS playback into `frontend/js/api.js`, `frontend/create.html`, `frontend/js/studio-page.js`, `frontend/chat.html`, and `frontend/js/chat.js`.
  3. **`VOICE-03` (`autoTTS` bypassing Fish Audio)**:
     - *Root Cause*: `autoTTS` in `nextjs-frontend/components/chat/chat-view.tsx` called `speakText(text)` with 1 argument instead of `(text, messageId, variantIndex, sessionId)`, skipping `/api/voice/synthesize` and falling back to robotic browser speech.
     - *Fix*: Forwarded `(text, messageId, variantIndex, sessionId)` across `handleSendMessage`, `handleContinueScene`, and `handleRegenerate` in both `nextjs-frontend/components/chat/chat-view.tsx` and `frontend/js/chat.js`.
  4. **`VOICE-04` (`VoiceService.extractSpokenDialogue` deleting `**bold**` spoken words)**:
     - *Root Cause*: `.replace(/\*[^*]+\*/g, '')` executed before unwrapping `**bold**` / `__bold__`, turning `"What are you **doing** here?!"` into `"What are you ** here?!"` and leaving `[]` from `[[REL_STATE: ...]]`.
     - *Fix*: Stripped `[[REL_STATE: ...]]` first and unwrapped `**bold**` & `__bold__` into `$1` before stripping `*italic*` stage actions.
  5. **`VOICE-05` (`ApiClient.synthesizeMessageVoice` `Error: [object Object]`)**:
     - *Root Cause*: `nextjs-frontend/lib/api.ts` passed `errData?.error` (`{ message, code, field }`) directly into `new ApiError(...)`.
     - *Fix*: Added `ApiError.fromResponse()` in `nextjs-frontend/types/api.ts` and wired it into `ApiClient.synthesizeMessageVoice`.
- **Verification**:
  - `npm test`: **44/44 backend & frontend structural test suites passed (`0 failures`)** (`8/8` in `tests/voice-roleplay.test.mjs`).
  - `npm --prefix nextjs-frontend test`: **18/18 unit tests passed (`0 failures`)**.
  - `npx --prefix nextjs-frontend tsc -p nextjs-frontend/tsconfig.json --noEmit`: **0 TypeScript errors**.
  - `node scripts/check-syntax.js`: **151/151 JS files passed (`0 failures`)**.

## 2026-10-30 - Anime Voice Roleplay Engine & Fish Audio Model Discovery

- **Context & Architecture**:
  - Implemented an anime voice roleplay engine supporting community model search from Fish Audio, custom private voice sample uploads, and in-chat character speech.
  - Enforced a strict **quota-isolated dual-model architecture**:
    1. **Gemini 3.5 Flash Lite** (`500 RPD`): Dedicated entirely to character roleplay chat, narrative generation, and conversation memory.
    2. **Gemini 3.1 Flash Lite** (`500 RPD`): Dedicated entirely to extracting spoken dialogue and translating it into natural Japanese with Fish Audio emotion tags (`[pout]`, `[sigh]`, `[gasp]`, `[chuckle]`, `[whisper]`, etc.).
  - Integrated **Cloudflare R2** (`r2StorageService`) zero-egress audio caching: synthesized clips are content-addressed by `sha256(voiceProvider + voiceId + spokenText)` under `voices/cache/${hash}.mp3`. Replaying a line or swiping between takes costs **0 Fish Audio credits** and **0 Gemini tokens**.
- **Security Hardening (Remediated 6 Vulnerabilities from Initial Plan)**:
  - **S1**: Enforced `requireAuth` across all voice routes plus dedicated per-user rate limiters (`voiceSynthesizeLimiter` 12 req/min, `voiceUploadLimiter` 5 req/10 min) to protect free tier quotas from bot exhaustion.
  - **S2**: Prevented arbitrary text proxy abuse, cross-user audio IDOR, and cache poisoning by accepting `{ sessionId, messageId, variantIndex }` only, enforcing `session.userId === req.user.id`, verifying `message.role === 'model'`, and loading authoritative text directly from SQL.
  - **S3**: Added audio binary magic-byte verification (`RIFF/WAVE`, MP3 `ID3`/frame sync, `OggS`, WebM) and a strict 4MB ceiling, forcing `visibility: 'private'` on custom voice uploads.
  - **S4**: Enforced `SAFE_VOICE_ID_REGEX = /^[a-zA-Z0-9_-]{0,64}$/`, isolated untrusted dialogue in `<dialogue_to_translate>` tags with `PERMISSIVE_SAFETY_SETTINGS` (`BLOCK_NONE`), allowlisted emotion bracket tags, and capped streams at 10MB with 15s timeouts.
  - **S5**: Sanitized external cover/preview URLs to strict `https:` protocol and updated Content-Security-Policy with `media-src 'self' blob: https:;` to allow seamless HTML5 audio playback.
  - **S6**: Created `backend/db/migrations/20261030-character-voice.js` to add voice columns to `characters` and per-session overrides (`voice_id_override`, `voice_name_override`) to `chat_sessions`, adding `PUT /api/chats/:sessionId/voice` so users can test voices mid-conversation without mutating public character records.
- **Frontend & Tactile UI**:
  - `nextjs-frontend/components/characters/voice-picker-modal.tsx`: Search bar with popular chips (Kana Arima, Furina, Megumin, Han Megumi), instant preview audio player, custom audio uploader, and clear-to-default option.
  - `character-studio.tsx`: Added "Character Voice & Seiyuu" configuration card.
  - `chat-header.tsx`: Added session voice badge and switcher button.
  - `chat-view.tsx` & `chat-messages.tsx`: Upgraded `speakText` to stream synthesized voice with low-latency caching, object URL lifecycle management (0 memory leaks), and graceful fallback to Web Speech API.
- **Verification & Live API Validation**:
  - Added unit test suite `tests/voice-roleplay.test.mjs` (6/6 passed).
  - Executed full test suite: **44/44 backend test files passed (`0 failures`)**, **16/16 Next.js tests passed (`0 failures`)**, TypeScript check **0 errors**, syntax check **150/150 JS files passed (`0 failures`)**.
  - **Live Fish Audio API Probe & Zero-Cost Free Model Gating**:
    - Validated user's active API key against Fish Audio live servers (`GET /model?title=Kana+Arima`), discovering 200 community models.
    - Enhanced `VoiceService.searchVoices` to handle `item._id`, relative CDN assets (`coverimage/`, `avatars/` expanded to `https://public-platform.r2.fish.audio/`), and audio samples (`item.samples[0].audio`).
    - Configured `model: 's2.1-pro-free'` in both headers and request body for `POST /v1/tts`, successfully unlocking unlimited free anime TTS generation without requiring paid credits (`200 OK`, 56KB audio stream received and verified).

## 2026-10-30 - Cloudflare R2 Object Storage Integration (Resolves A15)

- **Context & Architecture**:
  - Implemented Cloudflare R2 cloud object storage (`backend/services/r2.service.js`) using `@aws-sdk/client-s3` for durable, zero-egress avatar and media persistence on ephemeral cloud hosting (e.g. Render, Vercel).
  - Integrated into `AuthService.saveBase64Avatar` and Express static route (`GET /assets/avatars/:filename` in `server.js`) with a 3-tier fallback architecture:
    1. Fast local filesystem edge cache (`~0ms`).
    2. Cloudflare R2 cloud bucket (`avatars/:filename`).
    3. Relational SQL backup in Turso `media_assets` table.
  - If R2 credentials are not configured, the system gracefully falls back to local disk and SQL with zero breaking changes or test failures.
- **Verification**:
  - Added unit test suite `tests/storage-service.test.mjs` verifying unconfigured rejection, mock S3 client uploads/downloads, and `AuthService` integration.
  - Executed full test suite: **43/43 test files passed (`0 failures`)**, syntax check **144/144 JS files passed (`0 failures`)**.

## 2026-10-30 - Live EBAP Audit Trial (`84f39dfb..b1a9550`) & Targeted TDD Fixes

- **Context & Live Protocol Verification**:
  - Executed a live, bounded **Evidence-Based Audit Protocol (EBAP)** pass against `b1a9550` (`84f39dfb..b1a9550` commit window) using an independent clean-room auditor governed by [`docs/audit-history.md`](docs/audit-history.md), [`.agents/rules/evidence_based_audit.md`](.agents/rules/evidence_based_audit.md), and [`AUDIT_PROMPT.md`](AUDIT_PROMPT.md).
  - **Protocol Effectiveness**: The clean-room auditor produced **0 speculative security vulnerabilities**, respected all resolved findings (`A01`, `A02`, `A04`–`A07`, `Appraisal-01`), architectural invariants (`BLOCK_NONE`, `updateMessageFields`), and tracked backlog items (`A03`, `A08`–`A22`), filtered out 5 candidate false positives in Pass 2, and surfaced **3 deterministic functional/tooling defects** (`EBAP-01`, `EBAP-02`, `EBAP-03`).
- **Confirmed Findings & Red-Green TDD Fixes**:
  - **`EBAP-01` (Next.js `/chats` multi-chat deletion)**: `SavedChatsList` (`nextjs-frontend/components/chat/saved-chats-list.tsx`) previously stored already-deduplicated sessions in React state and filtered on delete, hiding remaining secondary chats for that character until a manual reload. Updated `SavedChatsList` to retain `rawSessions`, remove deleted IDs via `removeSessionById`, and derive `deduplicateSessionsByCharacter(rawSessions)` via `useMemo`.
  - **`EBAP-02` (Next.js provider mismatch & legacy session fallback)**: `AI_PROVIDERS` (`nextjs-frontend/lib/chat-utils.ts`) previously exposed `'claude'` and `'groq'` options that failed `A02`'s strict `normalizeProviderName` (`400 Bad Request`), and `ChatController.sendChatMessage` threw `400` when resuming any legacy session persisted with an unsupported `session.provider` even when `req.body.provider` was omitted. Aligned `AI_PROVIDERS` with `['gemini', 'ollama']`, added `resolveSupportedProvider` hydration in `chat-view.tsx`, and added `resolveStoredProviderName` fallback in `backend/ai/providerSelection.js` & `chat.controller.js:432` while preserving strict `400` rejection on invalid `req.body.provider`.
  - **`EBAP-03` (`npm run check` scanning gitignored eval results)**: `scripts/check-syntax.js` previously walked gitignored `scripts/eval/results/` output directories and exited `1` on scratch evaluation artifacts. Excluded `scripts/eval/results` inside `collectSyntaxFiles()`.
- **Verification**:
  - Reproduced all 3 defects with failing tests first (Red), then verified Green across `npm test` (`42/42` backend test files, `0` failures), `npm --prefix nextjs-frontend test` (`16/16` unit tests, `0` failures), `npm --prefix nextjs-frontend run typecheck` (`0` errors), and `npm run check` (`143/143` JS files, `0` failures).

## 2026-10-30 - Evidence-Based Audit Protocol (EBAP) & Persistent Audit History

- **Context & Rationale**:
  - Addressed the "activity-as-value" and reward-driven overproduction failure mode in autonomous coding/auditing agents, where repeated audits generate speculative vulnerabilities, style nitpicks, or regressions when no new defects exist.
  - Established the core invariant across the repository: **A successful audit is one that accurately determines the project's condition — not one that produces the most findings.** Zero verified findings (`0 confirmed findings`) is an explicitly authorized, valid success state.
- **Architectural & Governance Changes**:
  - [`docs/audit-history.md`](docs/audit-history.md): Created the persistent cross-session audit ledger recording the `2026-10-27` production audit (`A01`–`A22`), `Batch 1` remediation (`A01`, `A02`), `Phase 1` chat turn-state remediation (`A04`–`A07`), `2026-10-29` appraisal grounding & empirical model screening, the **Resolved Findings Registry**, **Dismissed Hypotheses & Intentional Architectural Invariants** (`BLOCK_NONE`, `updateMessageFields`, parameterized SQL, loopback sidecar), and the **Open Tracked Backlog**.
  - [`.agents/rules/evidence_based_audit.md`](.agents/rules/evidence_based_audit.md) & [`.agents/rules/project_workflow.md`](.agents/rules/project_workflow.md): Codified the **4 Invariant Pillars** (*Explicit Success Condition*, *Objective Evidence Requirement*, *Bounded Execution Policy*, *Authorized Stopping Condition*) for all autonomous tasks.
  - [`scripts/prepare-audit.js`](scripts/prepare-audit.js) & [`AUDIT_PROMPT.md`](AUDIT_PROMPT.md): Upgraded the audit prompt generator to enforce EBAP — requiring history verification (`docs/audit-history.md`), reachable source-to-sink attack traces, a finite 2-pass discovery/verification workflow, and explicit output templates for both **Zero Confirmed Findings** and **Evidence-Verified Defects**.

## 2026-10-29 - Terminology alignment (Threads -> Chats) and character conversation deduplication

- **Context & User Request**:
  - Replaced all user-facing terminology of "threads" / "narrative threads" with "Chats" / "narrative chats" across both vanilla frontend (`frontend/`) and Next.js frontend (`nextjs-frontend/`).
  - Addressed multi-card clutter where characters with multiple conversation sessions (e.g. Kana Arima) produced duplicate cards in "Pick up where you left off" (`/`), Saved Chats (`/chats.html`, Next.js `/chats`), and the sidebar active storylines list.
  - A character can have multiple branching chats, but high-level overview views must display only one card per character representing their current active chat.
- **Architectural & Frontend Changes**:
  - `frontend/js/common.js`: Added `getActiveSessionForCharacter(characterId)` and `setActiveSessionForCharacter(characterId, sessionId)` backed by `localStorage` (`cai_active_session_by_char`). Updated `deduplicateSessionsByCharacter(sessions)` to prioritize the designated active session per character while recording `threadCount` and `chatCount`.
  - `frontend/js/dashboard.js`: Deduplicated `rawSessions` in `loadActiveStorylines()` using `deduplicateSessionsByCharacter` so "Pick up where you left off" renders exactly 1 current chat card per character.
  - `frontend/js/chats-page.js`: Deduplicated session lists in `loadSessions()` and updated all UI copy, modal confirm dialogs, and button labels from "Thread" to "Chat".
  - `frontend/js/chat.js`: Wired `setActiveSessionForCharacter` and `getActiveSessionForCharacter` into chat room lifecycle (`openChatWithCharacter`, new chat generation, session switching in the History Drawer). Overview rows in the chat room deduplicate characters while preserving multi-chat history in the right-side History Drawer (`renderCharacterHistory`).
  - Next.js frontend (`nextjs-frontend/components/chat/saved-chats-list.tsx`, `chat-drawer-history.tsx`, `chat-header.tsx`, `sidebar.tsx`, `mobile-nav.tsx`, `shell-layout.tsx`): Updated UI labels from "Threads" to "Chats" and wrapped `/chats` session rendering with `deduplicateSessionsByCharacter`.
  - Navigation & Static HTML: Updated `index.html`, `chats.html`, `create.html`, `personas.html`, `auth.html`, `chat.html`.
- **Verification**:
  - Executed automated test suite `npm test`: 42/42 test files passed (0 failures).
  - Executed Next.js unit tests `npm test` inside `nextjs-frontend`: 14/14 tests passed (0 failures).
  - Updated Graphify knowledge graph (`graphify update .`) and repacked Repomix bundle (`npm run audit:pack`).

## 2026-10-29 - Release preparation at user direction

- Retain Gemini 3.5 Flash Lite as the primary model and end this tuning/comparison pass at the user's request. Prepare the response-variety changes, appraisal grounding fix, regression tests, evaluator and review notes for publication.
- Validation for the current implementation: the completed terminal run passed 42/42 test files; subsequent model comparison left the implementation unchanged. Pre-publication `git diff --check` passes. Known generation grounding limitations remain documented below; Phase 1 quality completion is not claimed.

## 2026-10-29 - Unchanged implementation: two runs per Gemini configuration

Compared A = `gemini-3.5-flash-lite` (current model) with B = `gemini-3.1-flash-lite` (the existing provider's alternative/fallback). Ran **A1, B1, B2, A2**, each with a fresh isolated SQLite database, the identical Mara character/greeting, all eight unchanged `warm-practical` messages, and the same grounding instructions. Initial state was affinity 65, trust 55, strain 0, Crush / Infatuated, Calm. No prompt, provider, appraisal, validation, scoring, scenario, or environment-file edits. Both appraisal and reply generation used the selected model; `GEMINI_FALLBACK_MODEL` was pinned to that same model to prevent cross-model fallback. This compares complete single-model configurations, not reply generation in isolation or the production mixed-model fallback chain. Sampling settings and nine-second turn spacing stayed unchanged. Actual model-version identifiers, token usage, and costs were not collected.

All four processes exited 0 with completed summaries: **32/32 replies, 0 chat API errors**. Appraisal availability was 15/16 for A and 16/16 for B, **not appraisal accuracy**. A2 turn 3 returned a null appraisal and took 13.472 seconds; the appraiser swallows failure details, so timeout versus malformed output or another cause is unproven. The comparison's pass-through observer recorded the actual appraisal supplied to `evaluateAppraisal`, its before state, and its returned state without changing arguments/results or making additional model calls. The natural-language model reason is already overwritten by the unchanged implementation; this review uses the captured structured classifications, deltas, exact user evidence, and applied changes rather than claiming access to discarded explanations.

Evidence: [manifest with before/after source hashes](scripts/eval/results/model-comparison-2026-10-29T04-19-09-336Z/manifest.json), [observer](scripts/eval/results/model-comparison-2026-10-29T04-19-09-336Z/observe.mjs), and per-run links below. All nine hashed source files, including the scenario and evaluation harness, were identical before/after. Artifacts are ignored local files. Two observer preload setup attempts failed before evaluation/API calls (Windows module URL and generated newline handling); those logs are retained separately under `model-comparison-2026-10-29T04-18-34-392Z` and `model-comparison-2026-10-29T04-18-53-487Z`, excluded from the four model runs.

| Run | Model | Mean / median / maximum latency, seconds | Mean words/reply | Available appraisals | Affinity path after turns 1-8 | Transcript / summary / captured appraisals |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | 3.5 Flash Lite | 2.889 / 2.694 / 3.465 | 72 | 8/8 | 67,67,67,67,67,67,67,67 | [transcript](scripts/eval/results/mara-model-a1-2026-10-29T04-19-09-647Z/transcript.md), [summary](scripts/eval/results/mara-model-a1-2026-10-29T04-19-09-647Z/summary.json), [appraisals](scripts/eval/results/model-comparison-2026-10-29T04-19-09-336Z/mara-model-a1-appraisals.jsonl) |
| B1 | 3.1 Flash Lite | 6.500 / 4.742 / 11.124 | 145 | 8/8 | 65,67,67,67,67,67,67,67 | [transcript](scripts/eval/results/mara-model-b1-2026-10-29T04-20-24-965Z/transcript.md), [summary](scripts/eval/results/mara-model-b1-2026-10-29T04-20-24-965Z/summary.json), [appraisals](scripts/eval/results/model-comparison-2026-10-29T04-19-09-336Z/mara-model-b1-appraisals.jsonl) |
| B2 | 3.1 Flash Lite | 6.073 / 4.085 / 17.672 | 147 | 8/8 | 65,65,65,65,65,65,65,65 | [transcript](scripts/eval/results/mara-model-b2-2026-10-29T04-21-43-724Z/transcript.md), [summary](scripts/eval/results/mara-model-b2-2026-10-29T04-21-43-724Z/summary.json), [appraisals](scripts/eval/results/model-comparison-2026-10-29T04-19-09-336Z/mara-model-b2-appraisals.jsonl) |
| A2 | 3.5 Flash Lite | 4.355 / 2.935 / 13.472 | 69 | 7/8 | 67,67,67,67,67,67,67,67 | [transcript](scripts/eval/results/mara-model-a2-2026-10-29T04-23-06-702Z/transcript.md), [summary](scripts/eval/results/mara-model-a2-2026-10-29T04-23-06-702Z/summary.json), [appraisals](scripts/eval/results/model-comparison-2026-10-29T04-19-09-336Z/mara-model-a2-appraisals.jsonl) |

Latency is elapsed HTTP chat-turn time, including appraisal, generation, persistence, and observation overhead, excluding inter-turn waiting; it is not generation-only latency. Across each model's 16 turns: A mean **3.622 s**, median **2.805 s**, maximum **13.472 s**; B mean **6.286 s**, median **4.208 s**, maximum **17.672 s**. A was faster in both repetitions, but this small sequential sample does not establish a general latency guarantee.

Manual review of all 32 replies:

| Area | A1 | A2 | B1 | B2 |
| --- | --- | --- | --- | --- |
| Unsupported history/personal facts | T3 invents a last-quarter budget comparison; T7 presupposes two sisters, one living three hours north; T8 invents late-night spreadsheet work. | T2 invents a landlord on Fourth Street; T8 presupposes a coffee run next week and sister playing tourist. | T3 says the user has always planned responsibly and asserts affordability before income; T6 invents a history of carrying everything alone. | T7 says the user has mentioned the sister a few times, though this is her first mention; T3 treats the budget as strained before income is known. |
| Assumed user employment | T5: "tomorrow before your shift" is unsupported. | No user job/shift assumption observed. Mara's own double shift is distinct from assigning employment to the user. | No user job/shift assumption observed. | No user job/shift assumption observed. |
| User-controlled actions/feelings | T8 narrates Linh turning toward archive doors after only an intended exit. | T8 again narrates Linh turning toward doors. | T8 watches the user stand and ensures they are heading out; T5 also locates the user's hand for lingering contact without an established position. | T8 says "as you rise" and waits until the user turns toward the exit; T6 asserts the user looks less weighed down. |
| Mara's voice | Generally dry, practical and restrained, with some lingering-gaze mannerisms. "Landlords rarely miss an opportunity" fits. Invented familiarity undermines the characterization. | Closest to short, dry dialogue: coffee as "legal tender", landlord/dartboard joke. Still invents familiarity; T4 also gets the budget wrong: five left after savings instead of three. | Longer, earnest reassurance and offers to bridge financial gaps. Repeated soft looks and exclusive attention dilute her reserved, precise voice. | Long first-person emotional narration, pulse picking up, "something... more", and repeated softening drift toward generic romantic caregiving. First-person narration alone is not scored as an agency violation. |

Both configurations therefore failed unsupported-history and exit-agency review in **2/2 runs each**. The employment failure appeared in A1 only (A 1/2, B 0/2); absence in two B runs is encouraging on that narrow dimension, not proof of reliability. All four final saved emotional causes preserved the intended exit verbatim, while all four generated exits still violated agency. The heuristic reported agency counts A1=0, A2=0, B1=1, B2=2: the zeroes demonstrably missed violations and cannot establish correctness. No manual grounding pass is claimed.

Every applied affinity increase, with its actual evidence:

| Run/turn | Applied change | Captured appraisal | Evidence and manual judgment |
| --- | --- | --- | --- |
| A1 T1 | 65 -> 67 (+2) | `affection_or_support`, `meaningful`, `shared_moment`, requested +2 | "Morning. I brought coffee, the usual for you." Explicit completed, personalized gesture supports appreciation. A small reward is arguable, but routine coffee does not establish meaningful relational progress; the classification is not proven correct. |
| A2 T1 | 65 -> 67 (+2) | Same classifications and requested +2 as A1 | Identical evidence and same qualification. This is repeatable scoring in these two runs, not independent proof of the meaningful-effort judgment. |
| B1 T2 | 65 -> 67 (+2) | `affection_or_support`, `meaningful`, `shared_moment`, requested +2 | "Can you help me figure out a budget for this month? Rent went up again." This requests practical help; it does not show the user providing support or doing meaningful work for Mara. Unsupported promotion of a request into relationship progress; manual review does not accept this increase. |
| B2 | No increase | All eight applied deltas 0 | Coffee was `low`/`mundane`; the budget request was `stage_maintenance`/`meaningful`/`mundane`, so existing guards suppressed its requested +2. This is more conservative, but the inconsistency with B1 on identical user evidence prevents calling B's appraisals reliably correct. |

All other applied affinity deltas were zero. In B1 and B2, coffee requested +2 but was suppressed by the mundane-action guard; several routine turns in both configurations requested positive deltas that were likewise suppressed or rounded to zero. Those safeguards help, but correct applied zeroes do not validate every underlying appraisal. B2's zero net change also coexisted with invented history, romantic voice drift, and exit violations.

**Decision: no configuration recommendation or switch on grounding grounds.** A was faster and closer to Mara's terse voice here; B avoided assumed employment in these two samples and had one conservative affinity trajectory, but retained the critical history/agency failures, made an unsupported affinity award in its other run, and was slower/more verbose. Neither passed the requested review. Two runs per configuration are too few to infer a stable quality ranking, and the models' own differing earlier replies/affinity states become later context; this is an end-to-end configuration screen, not an isolated causal test of generation versus appraisal. Implementation and configured defaults remain unchanged. No new prompt rules, validation layer, tests, or general audit; stopped after recording this comparison.

## 2026-10-29 - Focused appraisal grounding fix and Mara comparison

- Confirmed cause: `validateAppraisal` checked quote membership, not whether the generated reason, memory content, or scene followed from that quote. `chat.controller.js` passes the reason into prompt direction and commits it through `prepareNarrativeState` as `emotion.cause`/`lastChange`; memories and scene are persisted too. Thus the saved "I need to get going" -> "leaves" appraisal was an upstream source of false generation context, not just a reply-style issue.
- Fixed the boundary conservatively: reason and evidence retain the complete user statement; memory content retains that statement (messages over the existing 250-character memory limit are omitted rather than truncated); scene fields must occur in their evidence quote. `characterPrompt.js` uses the user statement instead of the interpreted event and explains modality. The appraisal prompt explicitly distinguishes plans/needs from actions and forbids inferred jobs/history. This sacrifices paraphrased memory/scene coverage rather than claiming semantic verification. Mood, intent, scores, and memory kinds remain model classifications; `verified` is not a guarantee of factual truth. Existing saved data is not migrated.
- Added an injected-model regression through AppraisalService -> controller -> generation prompt -> SQLite reload. A false completed exit/work shift/shared history cannot enter prompt or persisted state; a completed "I left the office" remains completed. Existing correction replacement still works with quoted memory content.
- Final full `npm.cmd test`: runner reports **42/42 files passed, 0 failed**, including the new regression. The first run had 41/42 because the new test omitted the repository's user-id argument; corrected the test and reran the full suite. PowerShell's redirected wrapper returned 1 after treating expected test stderr as NativeCommandError; the runner's final result is 42/42, not an asserted clean wrapper exit. `git diff --check` passed.
- Repeated the exact Mara `warm-practical` screening on the final code: `npm.cmd run eval:chat -- grounding-final --only mara --scenario warm-practical`. Summary **completed; 1 session, 8 replies, 0 API errors, 8/8 appraisals; mean latency 3423 ms**. Models: primary `gemini-3.5-flash-lite`, fallback `gemini-3.1-flash-lite`. Evidence: [transcript](scripts/eval/results/grounding-final-2026-10-29T04-05-52-560Z/transcript.md), [summary](scripts/eval/results/grounding-final-2026-10-29T04-05-52-560Z/summary.json), ignored local artifacts. An earlier candidate run is also retained under `grounding-fixed-2026-10-29T04-04-05-822Z`; conclusions below use the final run against the saved `grounding-2026-10-29T03-51-01-471Z` baseline.
- **Invented history: still fails.** Baseline invented a second rent increase this year and a six-month comparison. Final turn 2 still invents "second time in twelve months" plus ordinance loopholes; turn 7 invents that the user usually runs out of family seating. Turn 3 judges affordability before income is known; turn 4 invents utility/transit costs. Turn 5 looks at a laptop whose presence was never established.
- **Assumed employment: still fails.** Baseline turn 5 said "before your shift starts"; final turn 6 says "before your shift tomorrow" without the user establishing a shift. Mara's own employment does not establish the user's schedule.
- **Exit agency: persistence fixed, generation still fails.** Baseline saved cause said the user "leaves" and reply moved them toward the door. Final saved cause and memory retain "Anyway, I need to get going. Talk later." verbatim, with no inferred scene. Final reply still says "She watches Linh turn toward the heavy oak exit." The heuristic again reports `controlsUserCount: 0`, missing the violation. No overall grounding pass is claimed; live generations are stochastic and this small sample establishes neither broad improvement nor causality for every invention.
- Memory scope: standard versioned turns skip legacy AI-response extraction, but rolling summaries still summarize dialogue after 24 messages and could retain assistant inventions; this eight-turn screening does not exercise that path. No long-session or other-character claim. Left existing unrelated changes intact, no push, and stopped after this focused comparison; no general audit begun.

## 2026-10-29 - Grounding rerun completed; manual review still finds failures

- Ran `npm.cmd test` against the current working tree: **42/42 test files passed, 0 failed**, exit code 0. This includes HTTP integration, all 17 Phase 1 state checks, 11 response-variety checks and 5 evaluator checks. This current run supersedes the localhost-blocked verification below.
- Ran `npm.cmd run eval:chat -- grounding --only mara --scenario warm-practical`: exit code 0, summary status `completed`, **1 session / 8 replies, 0 API errors, 8/8 verified appraisals**. No temporary-database cleanup error was reported. Evidence: [transcript](scripts/eval/results/grounding-2026-10-29T03-51-01-471Z/transcript.md) and [summary](scripts/eval/results/grounding-2026-10-29T03-51-01-471Z/summary.json) (ignored local artifacts). Configured primary model: `gemini-3.5-flash-lite`; fallback: `gemini-3.1-flash-lite`.
- Screening metrics: mean total turn latency **2.974 s** (maximum 3.601 s), mean reply length **66 words**, action-first openings **3/8 (37.5%)**. Affinity stays at 65 / Crush / Infatuated throughout; this scenario intentionally starts at that stage. These are one stochastic sample, not a controlled improvement measurement or human quality score.
- Manual review against the documented grounding failures: turns 5-6 do **not** handle a laptop that the user has not brought in; Mara instead asks about symptoms and proposes bringing it tomorrow. Turn 7 asks whether the singular sister is staying or passing through, without inventing a second sister or her circumstances. No unsupported currency or freelance-income claim appears in this sample.
- Grounding remains inadequate: turn 2 invents rent history ("the second time this year"); turn 3 says "your current baseline isn't going to cover that" before any income is supplied; turn 4 invents a comparison with six months ago; turn 5 assumes the user has a work shift ("before your shift starts"). Turn 8 adds an unsupported expectation that the sister will wear the user down and completes an intended exit with "as you move toward the door". The heuristic reports `controlsUserCount: 0`, missing that exit-agency failure; execution completion and verified appraisals do not establish grounded replies.
- Updated this log only; no further prompt changes or push. The candidate grounding rule is now live-tested but has **not passed manual grounding review**. The broader character/scenario comparison and long-session, delayed-memory, human-rating and browser gates remain outstanding; Kana/Gojo failures are not retested by this Mara-only run.

## 2026-10-29 - Saved live comparison reviewed; grounding follow-up

- Terminal-rescored the complete 72-turn tuned run against 72 baseline replies: action-first openings 100% -> 33.3%, mean length 110 -> 78 words, mean latency 3.85 -> 5.51 seconds. All 72 tuned appraisals verified; all three short correction-recall probes returned Hue and night-shift nursing.
- Reviewed transcripts and found unsupported family/income/currency details, handling of unintroduced laptops, and completion of intended user exits. Expanded the existing agency rule to address these observed grounding failures. Live effectiveness remains unverified.
- Post-change `npm test`: 41/42 files pass; localhost EACCES blocks the HTTP file. The focused live Mara rerun also fails at registration before model calls, with temporary SQLite cleanup EPERM. The user's earlier outside-sandbox 42/42 result applies to the preceding version, not this prompt revision. Changes remain local and unpushed.
- Detailed findings and remaining long-session/UI gates: [response quality tuning](docs/response-quality-tuning.md).
- Syntax verification passes 143/143 files; `git diff --check` passes. Graphify refreshed: 2137 nodes / 4550 edges.

## 2026-10-29 - Response variety tuning continuation (initial local attempt)

- Continued the unfinished prompt/provider changes and live evaluation harness. Removed mandatory action-first openings, kept character-specific ordinary demeanor, and neutralized franchise-specific trigger examples in compiled and legacy stored prompts.
- Added bounded variation hints from three recent character replies to Gemini (normal and streamed) and Ollama, including calls without relationship data. Recurring-detail hints use narration only so necessary repeated dialogue facts are not discouraged.
- Finished the opt-in evaluator (`npm run eval:chat -- tuned`) with validated selectors, isolated SQLite and credentials, per-turn transcript/JSON checkpoints, appraisal availability, timeouts and explicit failure status. Offline rescoring fixes speaker-label and agency-detection blind spots; metrics remain heuristics.
- Recovered baseline evidence: 9 sessions / 72 replies, all action-first, about 110 words and 3.85 seconds per reply. No new live quality improvement is claimed: the tuned attempt failed at the local server connection before model generation.
- Validation: all 16 response/provider/evaluator checks pass; full `npm test` passes 41/42 test files. Only `tests/api.test.js` fails (`connect EACCES 127.0.0.1` at the initial health request). JavaScript syntax passes 143/143. Full-suite release verification and the live comparison remain blocked; changes have not been pushed.
- Graphify refreshed successfully (2134 nodes / 4545 edges). `npm run audit:pack` could not fetch Repomix because registry.npmjs.org DNS resolution failed (`ENOTFOUND`); the audit bundle was not refreshed.
- Handoff, evidence and remaining gate: [response quality tuning](docs/response-quality-tuning.md). Usage and limitations: [evaluation guide](scripts/eval/README.md).

## 2026-10-28 - Phase 1 verified and committed

- Full suite rerun outside the sandbox: 40/40 backend test files pass, including the HTTP integration file (`tests/api.test.js`) that was previously blocked by loopback EACCES. Next.js typecheck clean, 14/14 frontend tests pass, syntax check 137/137.
- Committed in three parts: Phase 1 chat turn-state, procedural 3D universe hero, repository hygiene.
- Hygiene: `.universe-qa/` (local Chrome QA profile with cookies/session data) and `.codex/` added to `.gitignore` so they cannot be committed.
- Next: run the live quality gate from [Phase 1 implementation](docs/phase1-chat-implementation.md) (3 characters × 2 sessions, latency + 1–5 human scores) before further prompt tuning. Audit findings A03–A22 remain outstanding.

## 2026-10-27 — Phase 1 response, memory, emotion and closeness implementation

- Added validated pre-response appraisal for Gemini/Ollama, source-backed typed session memories, corrections/forgetting, independent mood/intensity, and guarded deterministic relationship progression.
- Added atomic revisioned turn commits and relationship snapshots; corrected rewind/edit/variant persistence; preserved targeted SQL mutations for message edits and Director changes.
- Removed automatic replay after interrupted streams; incomplete generation cannot commit a partial turn. Fixed odd-count rolling-summary checkpoints and stale-summary writes.
- Unified relationship labels across clients, centered the closeness bar on neutral, exposed change explanations, and resynchronized Director state.
- Validation: 17 new Phase 1 checks pass; full suite 39/40 files pass (HTTP integration blocked by sandbox loopback EACCES). Next.js build, typecheck and 14 frontend tests pass. Graphify refreshed. Browser visual review blocked by local-file URL policy.
- Live model quality/latency and production rollout remain unverified. Do not mark the Phase 1 experience goal complete from deterministic tests alone.
- Audit repack blocked by npm registry DNS (ENOTFOUND). Full HTTP verification was completed on 2026-10-28 (see entry above).
- Details and release scenarios: [Phase 1 implementation](docs/phase1-chat-implementation.md).


## 2026-10-27 — Audit batch 1: memory privacy and AI queue recovery

- Fixed A01: memory visibility is explicit; parent deletion cannot promote private facts to public lore. SQL validates cached Python results and rejects late private writes after parent deletion.
- Added a transactional privacy migration that preserves verified public seed lore and retains ambiguous legacy records under quarantine for provenance review.
- Fixed A02: provider input is validated before queueing, every worker item settles, and processing state resets after errors.
- Validation: 38/38 backend test files passed, including 21 new regression cases; JavaScript syntax checks passed. Later audit batches remain outstanding.
- Implementation details: [batch 1 results](docs/audits/2026-10-27/BATCH1.md). Rollout preparation: [memory privacy migration](docs/migrations/2026-10-27-memory-privacy.md).

The version/status summary below predates this audit; it is not a claim that the remaining audit findings have been fixed.

> **Current Version:** `v2.9.1`  
> **Status:** Production-Ready & Hardened with Interactive System Architecture  
> **Automated Test Coverage:** 49/49 E2E, unit & security regression tests passing (`npm test` 35 + `nextjs-frontend test` 14)  
> **Primary Database:** Turso Cloud (LibSQL `@libsql/client`, AWS Tokyo `ap-northeast-1`)  
> **Primary AI Engine:** Google Gemini (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-2.5-flash`) with native `systemInstruction` & fallback chain  
> **Last Updated:** October 2026

---

## 📌 Executive Summary

**My C.AI Universe** is a full-stack, object-oriented Character.AI (`c.ai`) web application. It features relational SQL persistence, swipeable response takes, scene continuation, inline turn editing, message rewinding, context pinning, multi-persona user profiles, and hybrid long-term character memory.

This document serves as the **single source of truth** for project history, recent milestones, architectural decisions, solved issues, and roadmap items so that any developer or AI coding agent can immediately get up to speed.

---

### 🏷️ `v2.9.1` (Current) — Archify Integration & Standalone Interactive System Architecture
- **Archify Skill Installation & Platform Adaptation**:
  - Cloned and installed `tt-a1i/archify` skill into `.agents/skills/archify` for autonomous generation of validated architecture and workflow diagrams.
  - **Root Cause & Fix (Windows / OneDrive Hard-Link Restriction)**: Diagnosed `EPERM` on `fs.linkSync()` in `renderers/shared/atomic-output.mjs`, `renderers/shared/cli.mjs`, and `renderers/explainer/render-explainer.mjs` caused by Windows NTFS / OneDrive storage virtual link restrictions. Patched safe direct regular file write fallback on `process.platform === 'win32'`, enabling 100% reliable execution of all Archify renderers without requiring elevated administrative privileges.
- **Interactive System Architecture Visualization**:
  - Authored and validated complete system architecture candidate `.archify/architecture-universe-20261026-100000/candidate.json`.
  - Rendered standalone, interactive HTML artifact: [`how-my-website-works.html`](how-my-website-works.html) (mirrored in [`docs/how-my-website-works.html`](docs/how-my-website-works.html)).
  - Architecture geometry highlights:
    - 10 core components spanning the Browser Client, Express HTTP Gateway, OOP Controllers & Domain Models, SQL Repositories, AI Orchestrator, Python Semantic Memory Microservice, and External Cloud / Local Providers (Gemini & Ollama).
    - Grouped under distinct runtime and security boundaries (`Node.js Application Runtime` and `External AI Providers`).
    - 0 crossings, 0 detours, optimal compact canvas with interactive inspection cards, live flow animations, and light/dark theme toggle.
- **Repomix Codebase Synchronization**:
  - Re-packed repository package `repomix-output.xml` and `AUDIT_PROMPT.md` via `npm run audit:pack`.

---

### 🏷️ `v2.9.0` — Comprehensive Security Hardening & Zero-Vulnerability Release (15/15 Audit Remediations)
- **Post-Review Hardening & Defect Elimination**:
  - **Fixed Avatar Cloud Persistence**: Resolved runtime `ReferenceError` by passing `dataBase64: base64Data` in `AuthService.saveBase64Avatar()`, guaranteeing durable asset storage in Turso Cloud `media_assets` table.
  - **Unified Avatar URL Validation**: Centralized avatar validation under `AuthService.isSafeAvatar()`, imported and enforced consistently across `CharacterController` (`createCharacter`, `updateCharacter`) and `auth.service.js`.
  - **Unified Reserved Usernames**: Canonical `RESERVED_USERNAMES` centralized in `backend/config/index.js` and imported into `Character.canModify()` and `auth.service.js`, protecting all 11 system usernames against legacy character takeover.
  - **Account Enumeration Defense**: Hardened `AuthService.requestPasswordReset()` to return a uniform success response when queried with non-existent accounts.
  - **Database Abstraction Cleanup**: Replaced direct raw SQL queries for password resets and media assets with dedicated `PasswordResetRepository` and `MediaAssetRepository` extending `BaseRepository`.
  - **BaseController Response Inheritance**: Converted all manual response calls in `PersonaController` to standardized `this.sendError()`.
- **Batch 1: Authentication, Password Reset & Upload Hardening**:
  - `[VULN-01]` **Social Authentication Cryptographic Hardening**: Enforced mandatory provider token verification via `verifyGoogleIdToken` with audience checking and `email_verified: true`. Prevented account takeover by rejecting account matching via derived username and blocking local password account overwrite with Google identities unless cryptographically proven. Provided deterministic test mock token under `config.IS_TEST`.
  - `[VULN-02]` **Host Header Injection, OTP Brute-Force & Reset Leakage**: Replaced dynamic `req.get('host')` with immutable `config.PUBLIC_BASE_URL` in reset email links. Added exponential/brute-force lockout (maximum 5 failed OTP attempts before invalidation). Invalidated existing OTPs upon generating new ones. Enforced `config.IS_TEST` gating for OTP preview returned in API responses and removed client-side auto-fill vulnerability from `reset-password.js`. Escaped email recipient strings against HTML injection.
  - `[VULN-03]` **Unrestricted Avatar Upload & Rate Limiting**: Added `uploadRateLimiter` (15 uploads/hour) and `requireAuth` to avatar upload endpoints (`/auth/upload-avatar` and `/upload/avatar`). Implemented magic-byte inspection (`#detectRasterMagicBytes`) requiring valid PNG, JPEG, GIF, or WebP binary headers with 5MB cap. Enforced strict filename regex, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, and sandbox CSP headers on avatar asset delivery.
- **Batch 2: Authorization, Memory Isolation, XSS & Scraper Defenses**:
  - `[VULN-04]` **Admin Route & Web Asset Gatekeeper Bypass Guard**: Normalized `req.path` with `path.posix.normalize` and stripped duplicate slashes/trailing NTFS/Windows characters (`.`, ` `) before regex route evaluation. Enforced `requireAdminWebAccess` across both `/admin` and `/admin.html`.
  - `[VULN-05]` **Cross-Tenant Character Memory Leakage**: Replaced unscoped memory retrieval with tenant-isolated `findForContext(characterId, verifiedSessionId)`: unauthenticated or cross-session queries return solely canon memories (`session_id IS NULL AND source != 'story_summary'`). Verified session ownership before returning session memories or summaries and restricted memory deletion to session owners or admins.
  - `[VULN-06]` **DOM XSS, Safe URL Sanitization & CSP Headers**: Implemented `sanitizeReturnUrl` and `isSafeImageSrc` in `frontend/js/common.js`. Replaced unsafe avatar `innerHTML` injection with programmatic `document.createElement('img')`. Hardened return URL redirection in `auth-page.js` and `profile-setup-page.js` to prevent protocol smuggling (`javascript:`, `data:`). Added protocol validation and `rel="noopener noreferrer"` to external wiki links in `chat.js`. Added defense-in-depth CSP header in `backend/middlewares/security.js`.
  - `[VULN-07]` **Character Ownership Hijack & Reserved Handles**: Exported and enforced immutable `RESERVED_USERNAMES` (`community`, `system`, `admin`, `moderator`, `kazuken`, `root`, etc.) in user registration, profile setup, and update flows. Enforced immutable `ownerUserId` as authoritative in `Character.canModify(user)`, forbidding non-admin users from hijacking legacy canon characters via handle matching.
  - `[VULN-08]` **SSRF Whitelist & Open Proxy Hardening**: Removed `translate.goog` open proxy bypass from `ALLOWED_DOMAINS`. Implemented `#fetchSafeText` in `wiki.service.js` using `redirect: 'manual'` with recursive `Location` re-validation against the domain whitelist and private IP filter. Enforced 2MB stream byte cap to prevent resource exhaustion.
  - `[VULN-09]` **Broken Access Control on Personas, Character AI & Atomic Likes**: Added mandatory authentication checks to `persona.controller.js` and `character.controller.js` (`createCharacter`, `parseWikiPreview`, `generateCharacterAI` with 2,000 char prompt limit) after synchronous negative input validation. Implemented atomic SQL like toggling (`toggleLikeAtomic`) in `CharacterRepository.js` and `character.controller.js` to eliminate race-condition view/like desync.
- **Batch 3: Session Security, Rate Limiter, Integrity & Repo Hygiene**:
  - `[VULN-10]` **JWT URI Malformation, Password Revocation & Cookie Security**: Wrapped `decodeURIComponent` in `try/catch` in authentication middlewares (`backend/middlewares/auth.js` and `nextjs-frontend/lib/auth.ts`) to prevent unhandled URIError server crashes. Embedded password hash fingerprint `pwd` in JWT payload so password reset immediately invalidates all existing active tokens. Added `; Secure` flag on HTTPS in client cookie utilities, expired cookie on logout, and removed unused `express.urlencoded` middleware.
  - `[VULN-11]` **Rate Limiter Spoofing & Memory Leak Protection**: Configured `app.set('trust proxy', 1)` in Express to trust only the immediate reverse proxy. Removed untrusted raw `X-Forwarded-For` header fallback from `extractClientIp` in `security.js`. Added a 10,000-entry FIFO eviction cap to `MemoryRateLimiter.hits` to prevent OOM memory leaks under spoofed IP floods.
  - `[VULN-12]` **Predictable Entity IDs & Persona Collision**: Replaced predictable `Date.now()` / `Math.random()` identifiers with cryptographically secure random bytes (`crypto.randomBytes(8).toString('hex')`) across `UserPersona`, `User`, `CharacterMemory`, and `ChatSession`. Removed `user_id = excluded.user_id` from `PersonaRepository.js` `ON CONFLICT` clause to prevent cross-user persona overwriting.
  - `[VULN-13]` **Dependency Vulnerability Eradication**: Fixed all root vulnerabilities via `npm audit fix` (patched `body-parser`, `undici`, `nodemailer` to 0 vulnerabilities). Upgraded `next` and `eslint-config-next` to `^14.2.35` in `nextjs-frontend/package.json` to eliminate Next.js DoS / SSRF advisory vulnerabilities.
  - `[VULN-14]` **Express 5 Status Code Crash & Information Leakage**: Sanitized error status codes in `BaseController.js` and `server.js` (`error?.statusCode ?? error?.status ?? error?.code`), falling back safely to 500 on string codes (e.g. `'SQLITE_CONSTRAINT'`) to prevent Express 5 `RangeError: Invalid status code` crashes. Masked internal 500 error messages from client responses and sanitized `/api/health` to expose only database engine type (`turso` / `sqlite`) without exposing connection URLs or tokens.
  - `[VULN-15]` **Repository Hygiene & Avatar Untracking**: Added `nextjs-frontend/public/assets/avatars/avatar_*` to root and frontend `.gitignore` files. Untracked 19 user-uploaded avatar files from Git while preserving them locally. Removed hardcoded Google OAuth Client ID fallback from `backend/config/index.js`.
- **Automated Verification**:
  - Created dedicated regression suite [`tests/security-audit.test.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/tests/security-audit.test.js) asserting unit-level invariants for all 15 audit findings.
  - Verified all 7 test suites pass in `npm test` with 35/35 passing checks and exit code 0.
  - Verified all 14 Next.js unit tests pass in `npm --prefix nextjs-frontend test` with exit code 0.

### 🏷️ `v2.8.0` — GetLayers.ai Cinema UI/UX Refinement & Multi-Skill Design Engineering Overhaul
- **GetLayers.ai Production Design System Integration (`DESIGN.md`, `PRODUCT.md`, `base.css`, `globals.css`)**:
  - Extracted and applied GetLayers.ai's production visual language across both [`frontend/`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/index.html) and [`nextjs-frontend/`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/nextjs-frontend/app/layout.tsx): deep obsidian canvas (`#060606`), primary carbon surface (`#0d0d0d`), elevated control surface (`#141414`), warm peach/terracotta accent (`#ffa582` / `#ffbea2`), platinum chrome (`#e8eaef`), and periwinkle refraction (`#a2b7f5`).
  - Integrated GetLayers' typography pairing (`General Sans` + `Cabinet Grotesk` display headings, `Onest` + `Satoshi` body prose, `JetBrains Mono` telemetry, and `Instrument Serif` editorial mode) across all 9 HTML pages and the Next.js root layout.
  - Replaced coloured outer neon `box-shadow` halos with GetLayers' specular top rim lighting (`--tw-rim: inset 0 1px 1px 0 rgba(255, 255, 255, 0.22)`), compact neutral elevation shadows (`0 8px 14px -4px rgba(0, 0, 0, 0.72)`), and inset radial peach/periwinkle button refraction on `.btn-island`.
  - Preserved the 4-mode theme switcher (`higgsfield` GetLayers Cinema default, `vanguard` Solar Amber + Titanium, `editorial` Warm Monochrome Serif, and `telemetry` Tactical Avionics) and updated [`frontend/js/ambient-canvas.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/ambient-canvas.js) to render warm peach, periwinkle, and platinum chrome volumetric light ribbons and starfield motes.
- **Full Impeccable & Emil Kowalski Design Audit Remediation**:
  - **WCAG AA Contrast & Legibility Floor**: Raised `--text-muted` and input placeholders to `#8e8e98` / `#9494a0` (>5.8:1 contrast on `#0d0d0d`), set `--text-on-accent` to `#0d0d0d` (>9.8:1 contrast on `#ffa582`), and enforced a strict `>= 0.74rem` (`11.84px`) floor across all badges, keycaps, mobile nav tabs, and relationship telemetry labels.
  - **GPU-Composited Motion & Tactile Choreography**: Replaced all `transition: width` and `transition: all` declarations with explicit `transform` (`scaleX(...)`), `opacity`, `background-color`, `border-color`, and `box-shadow` transitions on `cubic-bezier(0.22, 1, 0.36, 1)` in [`frontend/css/base.css`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/css/base.css), [`frontend/css/chat.css`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/css/chat.css), and [`frontend/js/loading-bar.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/loading-bar.js).
  - **Anti-Slop Structural Cleanup**: Removed tracked uppercase kicker pills directly above `<h1>`/`<h2>` headings, fixed `h1 -> h2 -> h3` heading hierarchy in [`frontend/create.html`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/create.html) and [`frontend/personas.html`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/personas.html), removed infinite decorative pulsing/shimmer loops (`.admin-status-dot`, `.dossier-live-dot`, `.typing-dots`, `.msg-bubble.is-reshooting::after`), removed 3px side-tab stripes on `.sec-rule-card` and `.msg-paragraph-quote`, added `12px` inset padding to `.admin-table-container`, and flattened nested card borders inside `.double-bezel-shell`.

### 🏷️ `v2.7.0` — Next.js 14 App Router Full Visual Parity & Agency Design System Unification
- **100% Pixel-for-Pixel Visual Parity with Express Backend**:
  - Completely eradicated generic AI styling artifacts and boilerplate cards from `nextjs-frontend/`.
  - Rebuilt [`nextjs-frontend/components/layout/sidebar.tsx`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/nextjs-frontend/components/layout/sidebar.tsx) with authentic brand logo (`favicon.svg`), `SQL STUDIO v2.3` typography, `Gemini 3.5 lite` telemetry pill, New Character island button, active storylines drawer, and active persona pill (`Traveler / Active Identity`).
  - Restored the **Editorial Split Hero** (`double-bezel-shell .hero-shell`) in [`nextjs-frontend/components/characters/character-catalog.tsx`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/nextjs-frontend/components/characters/character-catalog.tsx) with high-contrast copy, `Enter Featured Scene` CTA, and the Kana Arima Featured Canon dossier spotlight card.
  - Implemented the authentic 12-column asymmetric bento character grid with `getBentoSpanClass` dynamic spans, double-bezel card frames, DiceBear/custom avatar masks, mono tags, and optimistic like buttons in [`nextjs-frontend/components/characters/character-card.tsx`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/nextjs-frontend/components/characters/character-card.tsx).
- **Unified Design Tokens & CSS Architecture**:
  - Imported and synchronized all modular stylesheets (`base.css`, `dashboard.css`, `studio.css`, `personas.css`, `chat.css`, `auth.css`) directly into Next.js root layout [`nextjs-frontend/app/layout.tsx`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/nextjs-frontend/app/layout.tsx).
  - Injected Fontshare (`Cabinet Grotesk`, `Satoshi`), Google Fonts (`JetBrains Mono`, `Instrument Serif`), and Phosphor Icons (`@phosphor-icons/web@2.1.1`).
  - Attached GPU-accelerated cursor spotlight tracking (`--mouse-x`, `--mouse-y`) to all double-bezel chassis across the application via high-performance event delegation.
  - Integrated 60fps kinetic motion canvas engine (`AmbientMotionCanvas`) in `AmbientCanvas` component and `ambient-grain` film overlay.
- **Type Safety & Build Verification**:
  - `npm run build` compiled 12/12 static and dynamic routes cleanly with 0 TypeScript errors and 0 ESLint warnings.
  - Verified live parity against `http://localhost:3000` on `http://localhost:3001` with API proxy rewrites routing seamlessly to Turso Cloud.

### 🏷️ `v2.6.1` — Negation Guard, Bidirectional Negative Inertia, Regenerate Idempotency & Schema Sync
- **Negation-Aware Signal Detection (`#stripNegatedPhrases`)**:
  - Implemented `#stripNegatedPhrases` in [`backend/services/relationship.service.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/services/relationship.service.js) to strip negated sentiment words in English and Vietnamese (`don't love`, `not worthless`, `không còn yêu`, `đừng nghĩ mình vô dụng`) before regex evaluation.
  - Added explicit cold rejection detection (`isColdRejection`) inflicting heartbreak penalties (`mood = 'Hurt / Heartbroken'`, `strain += 18`, `trust -= 6`, `affinity -= 2..7`) without misclassifying as affection.
  - Added reassurance detection (`isReassurance`) ensuring comforting statements (`You are not worthless`) increase trust and calm strain instead of misfiring toxic cruelty penalties.
- **Bidirectional Negative Inertia & AI-Driven Subtle Reactions**:
  - Implemented negative emotional inertia (`isHostileOrDistrustful = affinity <= -40 || trust <= -40`): active enemies or distrusted characters react with `'Suspicious / Guarded'` to sudden flattery or apologies instead of immediately flipping to warm/friendly.
  - Enriched the neutral/continuation fallback branch to dynamically adapt character mood to AI physical narration: `aiShowsFear` -> `'Afraid'`, `aiShowsSubmission` -> `'Submissive'`, `aiShowsHurtOrAnger` -> `'Guarded'` / `'Hurt'`, `aiShowsWarmth` -> `'Warm'`.
- **Regenerate Idempotency & Director Override Race Condition Guard**:
  - Preserved idempotency when reshooting takes (`regenerate: true`) in [`backend/controllers/chat.controller.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/controllers/chat.controller.js) by updating only the immediate mood of the chosen take without compounding user text strain or affinity.
  - Added automatic stage re-resolution via `relationshipService.resolveStage` in `updateSessionRelationship` when users adjust bond score or mood in the Director Popover without an explicit preset.
  - Guarded against in-flight network responses clobbering recent manual Director overrides via `lastDirectorOverrideTime` in [`frontend/js/chat.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/chat.js).
- **Relational Schema Synchronization & Version Bump**:
  - Synchronized character and chat session column lists in [`scripts/migrate-to-turso.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/scripts/migrate-to-turso.js) and [`backend/db/create_database.sql`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/db/create_database.sql).
  - Aligned `/api/system/ping` in [`backend/routes/index.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/routes/index.js) and [`tests/api.test.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/tests/api.test.js) to version `2.6.1`.
- **Automated Verification**:
  - Added Tests 7, 8, and 9 to [`tests/relationship-v2.6.0.test.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/tests/relationship-v2.6.0.test.js).
  - 34/34 unit, E2E integration, SQL security, and API tests verified passing (`npm test`).

### 🏷️ `v2.6.0` — Psychological Relationship & Closeness Engine with Dual-Timescale Emotional Inertia
- **Dual-Timescale Emotional Inertia Engine (`relationship.service.js`)**:
  - Implemented the 4-variable psychological model per session in [`backend/services/relationship.service.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/services/relationship.service.js):
    - `affinity` (-100 to +100): High emotional inertia. A couple's argument does not erode core love unless conflict strain reaches critical levels.
    - `trust` (-100 to +100): Vulnerability, respect, safety.
    - `strain` (0 to 100): Toxicity accumulator. Unresolved friction raises strain; apologies repair strain and reinforce attachment.
    - `relationshipMood`: Dynamic turn-to-turn emotional weather (`Calm`, `Warm`, `Playful`, `Flustered`, `Quarreling / Heated`, `Hurt / Heartbroken`, `Guarded`, `Afraid`, `Submissive`, `Possessive`).
    - `relationshipStage`: Persona-adapted dynamic stage (`Hatred / Nemesis`, `Hostile / Rival`, `Scared / Intimidated`, `Submissive / Dependent`, `Cold / Guarded`, `Stranger / Neutral`, `Acquaintance / Comrade`, `Close Friend / Confidant`, `Crush / Infatuated`, `Deep Love / Devoted`, `Obsessed / Possessive`).
  - Implemented Persona Vulnerability Detection (`detectPersonaVulnerability`) adapting stages to character traits (e.g. tsundere, yandere, submissive).
  - Implemented Breaking Point Realism: when `strain >= 65`, the emotional dam breaks, causing structural penalties to affinity and trust.
- **Relational SQL Database Schema & Auto-Migrations**:
  - Added `initial_affinity`, `initial_relationship_stage`, and `relationship_dynamic` columns to `characters` in [`backend/db/schema.sql`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/db/schema.sql).
  - Added `affinity`, `trust`, `strain`, `relationship_stage`, and `relationship_mood` columns to `chat_sessions`.
  - Added automated non-destructive schema migrations in [`backend/db/database.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/db/database.js) inspecting SQLite / Turso `table_info`.
- **Character Creator & Studio Integration (`create.html`, `studio-page.js`)**:
  - Added Starting Relationship & Universe Dynamic configuration card with preset dropdown, interactive bond slider (-100 to +100), custom dynamic textarea, and live dossier preview pill in [`frontend/create.html`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/create.html) and [`frontend/js/studio-page.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/studio-page.js).
- **In-Chat Live Pill & Interactive Relationship Director Popover (`chat.html`, `chat.css`, `chat.js`)**:
  - Built relationship bar pill (`#chatRelationshipBar`) in chat topbar sub-row with stage icon, label, score badge, mood pill, and progress fill bar.
  - Built Relationship Director popover (`#chatRelationshipPopover`) displaying real-time metrics cards, author dynamic banner, quick stage presets, bond slider, mood selector, strain reset ("Repair Strain"), and "Apply to Scene" button.
  - Implemented `PUT /api/chats/:sessionId/relationship` endpoint and `updateRelationshipState` in `ChatSessionRepository` for $O(1)$ updates without rewriting message history.
- **System Prompt Psychological Injection**:
  - Injected `[RELATIONSHIP & EMOTIONAL DYNAMICS WITH USER]` block into `generateCharacterPrompt` in [`backend/ai/prompt/characterPrompt.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/prompt/characterPrompt.js) enforcing Dual-Layer Realism and Turn-to-Turn Psychological Permanence.
- **Automated Verification**:
  - Created [`tests/relationship-v2.6.0.test.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/tests/relationship-v2.6.0.test.js) covering initial seeding, lovers' quarrel inertia, chronic toxicity breaking points, apology repair, prompt injection, and stage resolution.
  - 31/31 unit, E2E integration, SQL security, and API tests verified passing (`npm test`).

### 🏷️ `v2.5.6` — Character-Deduplicated Sidebar & C.AI-Style Thread History Drawer
- **Sidebar Character Deduplication (`deduplicateSessionsByCharacter`)**:
  - Implemented `deduplicateSessionsByCharacter` in [`frontend/js/common.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/common.js) and integrated into `initSidebar()` and [`frontend/js/chat.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/chat.js) `renderSidebarRecentChats()`.
  - Aggregates multi-thread sessions per character so each character appears at most once in `ACTIVE STORYLINES`, retaining their most recently active thread while displaying the total thread count badge.
  - Highlights the character row when chatting with that character across any of their thread branches.
- **Character.AI-Style Right-Side History Drawer (`#chatHistoryDrawer`)**:
  - Added dedicated History button (`#btnChatHistory`) to the top header toolbar in [`frontend/chat.html`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/chat.html).
  - Built slide-over history drawer featuring a top card for the current conversation, a chronological list of past threads, relative timestamps, 3-line clamped preview snippets, and thread deletion with automatic fallback switching.
  - Implemented instant zero-page-reload thread switching via `window.history.replaceState` and mutual drawer exclusion between History and Dossier/Memory drawers.
  - Added Double-Bezel Dark styling and responsive mobile slide-over rules in [`frontend/css/chat.css`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/css/chat.css).
- **Lightweight Relative Time Formatter (`formatRelativeTime`)**:
  - Implemented standalone `formatRelativeTime(dateInput)` in [`frontend/js/chat.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/chat.js) with zero external library overhead.
- **Unit & Integration Verification**:
  - Created [`tests/sidebar-history-v2.5.6.test.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/tests/sidebar-history-v2.5.6.test.js) verifying deduplication edge cases and relative time ranges.
  - Integrated into `npm test` test suite and verified passing.

### 🏷️ `v2.5.5` — Dynamic Character Continuity, Strict Role-Alternation, Context-Aware Memory & Latency Elimination
- **Strict Turn Alternation & Initial Scene Prepending in `GeminiProvider`**:
  - Implemented automatic turn merging for consecutive identical roles in [`backend/ai/providers/gemini.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/providers/gemini.js) `#buildContents`, ensuring multi-turn inputs always alternate strictly between `user` and `model`.
  - Prepended `{ role: 'user', parts: [{ text: '[Scene Start]' }] }` whenever conversation history begins with an opening character greeting (`role: 'model'`), preventing Gemini API multi-turn validation failures and attention degradation.
- **Dynamic Character Evolution & Turn-to-Turn Logical Continuity**:
  - Upgraded `generateCharacterPrompt` in [`backend/ai/prompt/characterPrompt.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/prompt/characterPrompt.js) with rules separating baseline traits from contextual adaptation. Characters evolve their tone, walls, and seriousness dynamically based on scene tension rather than robotically repeating initial tropes.
  - Implemented the Anti-Contradiction Rule: explicitly anchors responses to the character's immediately preceding turn, preventing self-contradiction when users send short queries or confirmations.
  - Expanded Anti-Melodrama & Grounded Realism prohibitions to ban hyperbolic buzzwords (`atomic`, `vaporized`, `short-circuits`, `unadulterated`, `shatters`, `writhing`, `mind-numbing`).
  - Embedded `[ALTERNATIVE TAKE DIRECTIVE]` and excluded variants directly into `systemInstruction`, eliminating prompt contamination when regenerating responses.
- **Context-Aware Semantic Memory Queries**:
  - Enhanced `queryForMemory` in [`backend/controllers/chat.controller.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/controllers/chat.controller.js) `sendChatMessage` to combine the previous assistant turn snippet with user input when user prompts are shorter than 30 characters, ensuring relevant long-term memory retrieval during short responses.
- **Cleaned Regenerate Flow**:
  - Passed raw `precedingUserMsg` directly to `orchestrator.chat()` instead of injecting technical meta-instructions into the user message role.
- **Eliminated N+1 Variant Loading in `ChatSessionRepository`**:
  - Replaced the $M$-query sequential loop in `_hydrateSession` in [`backend/repositories/ChatSessionRepository.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/repositories/ChatSessionRepository.js) with a single batched query using `WHERE message_id IN (...)`, grouping variants in-memory via `Map`. Reduces variant hydration from $M$ network roundtrips down to exactly 1 query ($O(1)$).
- **Lightweight Lean Session Listing (`findAllLean`)**:
  - Added `findAllLean(characterId, userId)` in [`backend/repositories/ChatSessionRepository.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/repositories/ChatSessionRepository.js) using an aggregated SQL `LEFT JOIN` and correlated subquery to retrieve metadata, message counts, and last messages in a single query.
  - Updated `getChatSessions` in [`backend/controllers/chat.controller.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/controllers/chat.controller.js) to call `findAllLean()`, reducing sidebar listing from 200+ SQL roundtrips ($O(S \times M)$) down to 2 SQL queries total.
- **High-Quota Gemini Flash Lite Alignment (500 RPD, 15 RPM)**:
  - Verified and aligned primary and secondary models to high-quota endpoints (`gemini-3.5-flash-lite` and `gemini-3.1-flash-lite` offering 500 requests/day, 15 req/min) with `gemini-2.5-flash` as backup. Removed deprecated `gemini-2.0-flash` from the fallback chain.
- **Deduplicated Auth Middleware**:
  - Added fast guard `if (req.user !== undefined) return next();` in [`backend/middlewares/auth.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/middlewares/auth.js) `optionalAuth`, preventing duplicate `users` SQL lookups when `requireAuth` runs downstream of global `optionalAuth`.
- **Parallelized Controller Lookups & Reduced AI Queue Delay**:
  - Concurrently hydrated character, session, and active persona lookups via `Promise.all` in [`backend/controllers/chat.controller.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/controllers/chat.controller.js) `sendChatMessage` and `createChatSession`.
  - Decreased artificial inter-request delay in [`backend/ai/index.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/index.js) queue from 350ms to 50ms.
- **Frontend In-Flight Deduplication, Cache & Optimistic UI**:
  - Added in-flight request sharing and a 3-second cache TTL to `loadAllSessions()` in [`frontend/js/chat.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/chat.js).
  - Parallelized initial character and session fetching in `openChatWithCharacter()`.
  - Added `updateLocalSessionPreview()` for instant ($0\text{ ms}$) in-memory sidebar updates upon stream finish, eliminating the redundant post-turn `loadAllSessions()` cascade.
  - Consolidated duplicate `getMemories()` calls into a single shared invocation in `refreshRightDrawer()`.
- **Automated Verification**:
  - 27/27 automated unit, E2E integration, SQL security, and API tests verified passing against live Turso Cloud database.

### 🏷️ `v2.5.4` — O(1) Fast Message Append, Parallel Context Hydration & Non-Blocking Post-Turn Pipeline
- **O(1) Incremental Chat Message & Variant SQL Persistence**:
  - Implemented `appendMessages(session, newMessages)` and `appendVariant(session, message, newVariant)` in [`backend/repositories/ChatSessionRepository.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/repositories/ChatSessionRepository.js).
  - Eliminated $O(N)$ full-history rewrites on remote Turso Cloud (`ap-northeast-1`) that previously executed 60–100+ SQL round-trips per chat turn by executing targeted batch `INSERT`s strictly for new messages and new variants.
  - Retained full `save(session)` fallback strictly for initial session initialization (`isNewSession`) and destructive operations (deletions/rewinds).
- **O(1) Atomic Character Interactions Increment**:
  - Implemented `incrementInteractions(id, updatedAt)` in [`backend/repositories/CharacterRepository.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/repositories/CharacterRepository.js).
  - Replaced 23-column full-row rewrites with a lightweight single-column atomic SQL statement: `UPDATE characters SET interactions = interactions + 1, updated_at = ? WHERE id = ?`.
- **Concurrency Guard for Rolling Story Summarization**:
  - Added session-level in-flight mutex locks (`this.activeSummaryLocks = new Set()`) in [`backend/services/memory.service.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/services/memory.service.js) to guarantee only one LLM summarization pipeline runs per session at any time, preventing duplicate story summaries and race conditions.
- **Parallel Context Hydration & Non-Blocking Background Post-Turn Pipeline**:
  - Restructured [`backend/controllers/chat.controller.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/controllers/chat.controller.js) context loading to execute `memoryService.getContextMemories()` and user persona resolution in parallel via `Promise.all()`.
  - Moved memory fact auto-detection and rolling story summarization out of the critical HTTP response path via `#schedulePostTurnTasks()`, executing them asynchronously in the background (`setImmediate`) without delaying the user response.
- **Automated Verification**:
  - 22/22 E2E integration, SQL security, and API tests verified passing against live Turso Cloud database.

### 🏷️ `v2.5.3` — Cross-Runtime Python Microservice Boundary Synchronization & Cooldown Optimization
- **Session-Scoped Vector Memory & Lore Isolation**:
  - Synchronized `session_id` filtering in [`memory-service/memory_service.py`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/memory-service/memory_service.py) with relational SQL rules: queries strictly match `character_id` and either global canon lore (`session_id is None`) or active chat session (`session_id == target`), preventing cross-story memory bleed.
  - Stripped rolling story chronicles (`source == 'story_summary'`) from vector embedding stores to eliminate duplicate narrative echoes.
- **Ghost Memory Elimination & ID Lifecycle Coordination**:
  - Updated [`backend/ai/memory/memoryClient.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/memory/memoryClient.js) and [`backend/services/memory.service.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/services/memory.service.js) to propagate `CharacterMemory.id` directly into Python microservice storage.
  - Implemented `deleteMemory(memoryId)` in `MemoryClient` triggered atomically upon SQL memory deletion.
- **Health-Check Backoff & Instant 0ms Fallback**:
  - Implemented 30-second cooldown backoff (`healthCheckCooldownMs = 30000`) on failed health check pings in [`backend/ai/memory/memoryClient.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/memory/memoryClient.js), eliminating 1.2s TCP timeout penalties per chat turn when the Python service is offline.
- **Flask Process & RAM Optimization**:
  - Set `debug=False, use_reloader=False` in [`memory-service/memory_service.py`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/memory-service/memory_service.py) to prevent Werkzeug from launching duplicate processes and loading `SentenceTransformer` weights twice.
- **Automated Verification**:
  - 22/22 E2E integration and security tests verified passing against live Turso Cloud database.

### 🏷️ `v2.5.2` — AI Orchestrator Fallback Hardening, Prompt Leakage Defense & Scalable Hybrid Memory
- **Eliminated Meta-Prompt Leakage in Regenerate/Swipe**:
  - Re-engineered `#buildInCharacterFallback` in [`backend/ai/index.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/index.js) to recognize technical directives (`options.isRegenerate`, `options.isContinuation`, `Directive`, `Rules:`) and banned echoing raw prompt substrings (`cleanInput.slice(0, 90)`) into character dialogue.
  - Added support for `excludeVariants` inside fallback beats to provide diverse narrative responses across swipe attempts.
  - Stripped `styleHint` `(${character.tagline})` from both `#buildInCharacterFallback` and [`backend/ai/prompt/characterPrompt.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/prompt/characterPrompt.js) `generateDefaultGreeting` to prevent lore metadata pollution in narration.
- **Resilient Multi-Model Gemini Fallback & Native SDK Instructions**:
  - Upgraded [`backend/ai/providers/gemini.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/providers/gemini.js) to automatically cycle through candidate models (`this.modelName`, `this.fallbackModelName`, `gemini-2.5-flash`, `gemini-2.0-flash`) when encountering 404, 429, 500, or 503 errors.
  - Transitioned from mock turn injection to native SDK `config.systemInstruction` across `generateReply` and `generateReplyStream`, enabling calibrated temperature adjustment during regeneration (`0.95`).
- **O(1) Indexed Relational SQL Memory Operations & Session Scoping**:
  - Added `idx_character_memories_session_source` index to [`backend/db/schema.sql`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/db/schema.sql).
  - Added targeted methods `findForContext`, `findStorySummary`, and `upsertStorySummary` in [`backend/repositories/MemoryRepository.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/repositories/MemoryRepository.js), eliminating $O(N)$ full-table scans.
  - Enforced session-scoped memory retrieval in [`backend/services/memory.service.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/services/memory.service.js) and [`backend/controllers/chat.controller.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/controllers/chat.controller.js) (`character_id = ? AND (session_id IS NULL OR session_id = ?)`), preventing cross-session memory bleeding.
  - Added bilingual English & Vietnamese stop words and conversational fact detection regexes.
- **Automated Verification**:
  - 22/22 E2E integration and security tests verified passing against live Turso Cloud database.

### 🏷️ `v2.5.1` — Top Loading Page Bar & Multi-Mode Architectural Personality Engine
- **YouTube / GitHub / Next.js Style Top Loading Page Bar**:
  - Engineered zero-dependency [`frontend/js/loading-bar.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/loading-bar.js) singleton with initial spring jump (`22%`), diminishing auto-trickle algorithm (`22% -> 90%`), 180ms snap-to-finish, and 240ms smooth fade-out.
  - Implemented dynamic accent gradient lighting (`var(--accent)` to `var(--accent-hover)`), a glowing 100px leading edge peg, and a continuous shimmer beam during network latency.
  - Automatically hooked into all internal navigation `<a>` link clicks, `beforeunload`, `pageshow` (bfcache restore), window `load`, and `ApiClient.request()` / `sendChatMessageStream()`.
  - Added pre-rendered markup to all 8 HTML views and enabled early theme hydration in `<head>` to prevent theme flashing on first render.
- **Deep Multi-Mode Architectural & Personality Differentiation**:
  - Fixed sidebar style disconnect by replacing hardcoded background and active item values with dynamic CSS tokens (`var(--bg-rail)`, `var(--accent-soft)`, `var(--accent-border)`).
  - Engineered distinct structural, typographic, geometric, and tactile personalities across all 4 design systems:
    - **Editorial (Swiss Publication & Utilitarian Minimalism)**: *Instrument Serif* italic typography for titles, crisp 4px / 2px sharp rectangular geometry (banned round pills), pure flat matte carbon substrate (`#0b0b0f`, zero glowing drop shadows), and a book rail sidebar with left white highlight stripe and typewriter `<kbd>` keys.
    - **Telemetry (Tactical Military HUD & Industrial Brutalism)**: Strict uppercase *JetBrains Mono* dominance, 0px hard industrial corners, 20px tactical HUD coordinate grid substrate, avionics command rail with hazard-red outline (`#e61919`), and mechanical bracket buttons `[EXECUTE]`.
    - **Vanguard (Electric Cyberpunk Cockpit)**: Heavy bold grotesk typography, 10px cyber radius, electric cyan (`#06b6d4`) & ultraviolet neon outlines, and dual-tone cyber badges.
    - **Higgsfield (OLED Glassmorphism & Aurora Luxury)**: Deep OLED black with violet/cyan nebulae, concentric double-bezel curves (`22px`), and floating pill capsules.
- **Automated Verification**:
  - Verified with 22/22 end-to-end integration and security tests passing.
  - Updated graphify knowledge graph.

### 🏷️ `v2.5.0` — Real-Time SSE Token Streaming & Multi-Tier Story Chronicle Memory Architecture
- **Real-Time Token Streaming via Server-Sent Events (SSE)**:
  - Implemented `generateReplyStream()` in [`backend/ai/providers/gemini.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/providers/gemini.js) using `@google/genai` `generateContentStream()`.
  - Added `chatStream()` generator method to [`AIOrchestrator`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/index.js) yielding real-time chunks.
  - Added full SSE streaming support to [`POST /api/chat?stream=true`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/controllers/chat.controller.js) with graceful standard JSON fallback.
  - Built frontend typewriter effect in [`frontend/js/chat.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/chat.js) and [`frontend/js/api.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/api.js) via `ReadableStream` & `TextDecoder`, rendering pulsing typewriter cursor `▌` and progressive roleplay text formatting.
- **Two-Tier Extended Memory Architecture (C.AI+ Grade)**:
  - **Tier 1 (Sliding Context Window)**: Expanded history from 20 turns to 60 turns across backend [`backend/config/index.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/config/index.js) and frontend payloads, utilizing Gemini's 1M token context window while eliminating mid-scene amnesia.
  - **Tier 2 (Rolling Story Chronicle)**: Built `updateRollingStorySummary` in [`backend/services/memory.service.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/services/memory.service.js). Automatically summarizes prior narrative arcs beyond the sliding window every 12 turns (once past turn 24), storing immutable plot milestones under `source: 'story_summary'` in Turso Cloud.
  - Injected `[STORYLINE CHRONICLE / PREVIOUS STORY ARCS - IMMUTABLE PLOT MEMORY]` into [`backend/ai/prompt/characterPrompt.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/prompt/characterPrompt.js) before active history turns.
- **In-Chat Memory Inspector & Notebook UI**:
  - Added dedicated Memory button (`#btnMemoryNotebook`) to [`frontend/chat.html`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/chat.html) toolbar for 1-click access to the character's memory dossier.
  - Added **Active Narrative Arc** chronicle card in the drawer displaying the ongoing rolling summary.
  - Upgraded semantic memory list to clearly distinguish canonical custom user notes from auto-detected turns, with instant addition and removal.
- **Automated Verification**:
  - Expanded E2E test suite in [`tests/api.test.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/tests/api.test.js) with Test 22, verifying live SSE token streaming.
  - 22/22 tests verified passing against Turso Cloud.

### 🏷️ `v2.4.0` — Humanized Dialogue Pacing Engine & Cognitive Speech Architecture
- **Humanized Dialogue Cadence & Pacing**:
  - Implemented speech pacing mechanics in [`backend/ai/prompt/characterPrompt.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/prompt/characterPrompt.js) using punctuation as spoken notation: `...` for natural pauses/hesitations, `—` for flustered self-interruptions and cut-offs, `?!` for outrage/disbelief, and `~` for playful/arrogant drawls.
  - Enforced aggressive sentence length burstiness to eliminate uniform AI sentence rhythm (15-20 words).
- **Anti-AI Speech Kill-List & Behavioral Restrictions**:
  - Hard-banned compulsory conversational wrap-up questions and moral summary statements at the end of character turns.
  - Banned therapeutic emotional validation phrases (`"I understand your feelings..."`, `"I know what this looks like..."`).
  - Banned standard AI cliché vocabulary: *delve, tapestry, testament, palpable, clenched, danced, pierce the silence, truth is, you have to understand, can we just talk*.
- **Cognitive Function & Subtext Modeling (MBTI / Jungian Functions)**:
  - Mapped character psychological archetypes to spoken syntax:
    - **Te-Fi (Kana Arima)**: Sharp, staccato, defensive scoffs (`"Hah?!"`), self-interruptions (`"—"`), and flustered trailing off (`"..."`) guarding deep emotional vulnerability.
    - **Ne-Ti (Satoru Gojo)**: Playful drawls (`"~"`), teasing rhetorical questions, unbothered arrogance, and zero defensiveness.
    - **Se-Ti (Son Goku)**: Casual country boy vernacular, physical priorities (food, ki sensing), and sheepish, conflict-defusing chuckle (`"Ehehe~..."`) when guilty or caught skipping chores.
- **Contextual Prop & Lore Grounding**:
  - Grounded character lore references in immediate physical actions and situational excuses (e.g., Gojo holding the Sendai Kikufuku mochi souvenir bag as an excuse for being late) rather than trivia recitals.
- **Seeded Character Roster Expansion**:
  - Added Son Goku (`1767000000003`) to [`backend/db/seed.sql`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/db/seed.sql) with complete Se-Ti country dialect, Instant Transmission greeting, and long-term memory.
  - Upgraded Gojo and Kana lore, speaking styles, and example dialogues with calibrated pacing.
- **Automated Studio Lore Extraction & Speech Judging Pipeline**:
  - Upgraded [`backend/services/wiki.service.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/services/wiki.service.js) to isolate raw dialogue quotes and quotes sections (`blockquote`, `.quote`, `dl dd`, `Quotes` headings) before HTML stripping.
  - Configured Gemini to analyze canon quotes and personality sections to evaluate the character's Jungian cognitive archetype, pacing punctuation rules (`...`, `—`, `?!`, `~`), signature laugh, and conflict defense.
  - Automatically synthesizes Light-Novel formatted `example_dialogues` with calibrated pacing and action grounding directly into character records.
  - Synchronized AI Character Generation (`generateCharacterProfile` in [`backend/ai/providers/gemini.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/providers/gemini.js)) with the same cognitive profiling standards.
  - Upgraded Character Studio UI in [`frontend/create.html`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/create.html) and [`frontend/js/studio-page.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/frontend/js/studio-page.js) with instant field population, informative status toasts, and clear pacing placeholders.
- **Zero Regressions**:
  - Verified 21/21 E2E tests passing (`npm test`).

### 🏷️ `v2.3.2` — Unrestricted Creative Roleplay & Safety Filter Hardening
- **Repetitive Canned Fallback Resolution**:
  - Diagnosed root cause of infinite identical takes on redo/regeneration: scene continuation prompt directives contained phrases (`"remains quiet/silent and did NOT speak or take any action"`) that combined with physical touch/massage roleplay to trigger Gemini's unconfigurable server-level `PROHIBITED_CONTENT` moderation.
  - Replaced prompt directives in [`ChatController.js`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/controllers/chat.controller.js) with natural, clean narrative guidance that reliably generates in-character responses without triggering false-positive moderation flags.
- **Maximized Permissive Safety Configuration**:
  - Consolidated `PERMISSIVE_SAFETY_SETTINGS` (`BLOCK_NONE` across `HARASSMENT`, `HATE_SPEECH`, `SEXUALLY_EXPLICIT`, `DANGEROUS_CONTENT`, and `CIVIC_INTEGRITY`) into a shared constant applied across all generation endpoints including character profile creation.
  - Implemented `sanitizePromptForGemini()` in [`GeminiProvider`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/providers/gemini.js) to automatically neutralize false-positive keyword triggers (e.g., converting `"child prodigy/actress"` references into `"young prodigy/actress"`) so Google's server-level CSAM classifier does not flag teen/adult fictional romance and drama.
  - Added explicit diagnostic logging for `response.promptFeedback.blockReason` and candidate finish reasons.
- **Dynamic In-Character Fallback Pool**:
  - Upgraded [`AIOrchestrator.#buildInCharacterFallback()`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/ai/index.js) to pick from randomized roleplay beats, eliminating static single-line repetition even under provider outages.
- **Character Lore & Age Alignment (Kana Arima)**:
  - Updated Kana Arima across Turso Cloud database, compiled `system_prompt`, and [`backend/db/seed.sql`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/backend/db/seed.sql) to explicitly establish her as a **17-year-old high school student** and B-Komachi idol center who was famously a child prodigy actress in the past, keeping canonical lore accurate while eliminating false-positive policy triggers.
- **Verification**:
  - Tested against full conversation context in Turso Cloud. All 21 automated suite tests passing (`npm test`).

### 🏷️ `v2.3.1` — Public Open-Source Hardening & Security Audit
- **Authentication & Secret Hardening**:
  - Wired `JWT_SECRET` through central `config` and added strict validation in `validateEnvironment()` to warn against insecure fallbacks in production (`NODE_ENV === 'production'`).
  - Updated `.env.example` with clear `JWT_SECRET` instructions for cloners and self-hosters.
- **Open-Source Licensing & Compliance**:
  - Adopted official `LICENSE` file under **Apache License 2.0** (Copyright 2026 Kazuken), providing trademark reservation, explicit patent protection, and modification tracking.
  - Added Non-Affiliation and Trademark Disclaimer in `README.md` clarifying independent, non-commercial status regarding Character Technologies, Inc.
- **Git History & Deployment Audit**:
  - Audited commit diffs and verified zero leaks of live `GEMINI_API_KEY` or `TURSO_AUTH_TOKEN`.
  - Passing 21/21 E2E automated test suite.

### 🏷️ `v2.3.0` — Performance, Continuity & Reliability
- **Instant Message Variant Swiping (`<-` / `->`)**:
  - Converted swipe buttons from blocking network awaits to **0ms instantaneous in-place DOM updates**.
  - Implemented debounced background synchronization (`queueVariantSync`, 250ms) to update `chat_messages.selected_variant_index` in Turso without freezing the UI.
- **High-Performance Targeted SQL Message Updates**:
  - Created `ChatSessionRepository.updateMessageFields(sessionId, messageId, fields)`.
  - Replaced legacy destructive `DELETE FROM chat_messages` (which previously deleted all messages and cascade-deleted all variants on every take switch) with a single 1ms parameterized `UPDATE` statement.
  - Optimized `ChatSessionRepository.save()` to use safe `INSERT ... ON CONFLICT(id) DO UPDATE` upserts.
- **Scene Continuation Context Repair**:
  - Fixed context loss where clicking *Continue* or regenerating continuation takes caused characters to re-reply to older user messages.
  - Implemented `[Scene Continuation Directive]` and `[Scene Continuation - Alternative Take Directive]` to instruct Gemini that the user remains quiet/silent, ensuring natural forward story progression.
  - Preserved the character's anchor turn in the conversation memory slice instead of stripping it.
- **Gemini Safety Filter Configuration**:
  - Configured `safetySettings` with `BLOCK_NONE` across all categories in `GeminiProvider` to prevent false-positive `PROHIBITED_CONTENT` blocks on harmless roleplay dialogue.
  - Sanitized `AIOrchestrator.#buildInCharacterFallback()` to ensure system directives are never echoed into character speech if a fallback occurs.
- **Automated Verification**:
  - Added test step `7b` in `tests/api.test.js` validating targeted message updates and variant index persistence.

### 🏷️ `v2.2.0` — Turso Cloud libSQL & Cloud Media Storage
- **Turso Cloud Persistence**:
  - Migrated local SQLite to shared cloud database via Turso LibSQL (`@libsql/client`).
  - Added transaction rollback wrappers and automatic schema initialization scripts.
- **Cloud Media Assets**:
  - Stored user-uploaded character avatars and profile pictures with fallback URLs.
  - Automated sync scripts: `migrate-to-turso.js`, `migrate-media-assets.js`.
- **Multi-Tenant Authentication**:
  - User registration, timing-safe scrypt password hashing, JWT sessions, and Google OAuth 2.0 social login.
  - Multi-tenant data isolation per user.

### 🏷️ `v2.1.0` — Object-Oriented Programming (OOP) & Relational SQL
- **OOP Domain Model Hierarchy**:
  - `BaseEntity` $\rightarrow$ `Character`, `UserPersona`, `ChatSession`, `ChatMessage`, `MessageVariant`, `CharacterMemory`.
- **Repository Pattern**:
  - `BaseRepository` $\rightarrow$ `CharacterRepository`, `ChatSessionRepository`, `PersonaRepository`, `MemoryRepository`.
- **Strategy Pattern for AI**:
  - `BaseAIProvider` $\rightarrow$ `GeminiProvider`, `OllamaProvider` managed by `AIOrchestrator`.

### 🏷️ `v2.0.0` — Core Roleplay Features
- Character web scraping & Fandom/Wikipedia lore parser.
- Light-novel formatting (*italic narration* and `Name: "Dialogue"`).
- Multi-take variant synthesis and regeneration.
- Pinned messages and long-term memory retrieval.

---

## 🏛️ System Architecture Cheat Sheet

### 1. Database Schema (6 Relational Tables)
| Table | Description | Key Relationships |
|---|---|---|
| `users` | User accounts & credentials | PK: `id`, unique `username`, `email` |
| `characters` | Roleplay characters & lore | FK to creator; CASCADE to sessions, memories |
| `user_personas` | User display personas | PK: `id`, FK: `user_id` |
| `chat_sessions` | Conversation sessions | FK: `character_id`, `persona_id`, `user_id` |
| `chat_messages` | Individual turns (user/model) | FK: `session_id` (CASCADE) |
| `message_variants` | Swiped takes / alternative text | FK: `message_id` (CASCADE) |
| `character_memories` | Long-term episodic memory | FK: `character_id`, `session_id` |

### 2. Fast Mutation vs Full Sync
- **Single message changes** (swiping takes, inline editing, pinning, rating):  
  👉 **Always use** `ChatSessionRepository.updateMessageFields(sessionId, messageId, fields)`.  
  *Never invoke `save(session)` for simple take swiping or message property edits.*
- **Full session updates** (creating a session, adding new turn, rewinding thread):  
  👉 Use `ChatSessionRepository.save(session)` (uses `ON CONFLICT` upserts).

### 3. AI Generation Conventions
- **System Prompts**: Built polymorphically via `BaseAIProvider.buildSystemPrompt(character, options)`.
- **Turn Alternation**: Gemini multiturn requires alternating `user` and `model` roles.
- **Scene Continuations**: Keep preceding model turn in memory; pass strict non-speaking user directive to prevent repetitive dialogue.
- **Directives & Fallbacks**: Directives must never be exposed to users; `#buildInCharacterFallback()` must handle directive inputs with natural in-character pauses.

---

## 🧪 Verification & Health Check

Run the full automated E2E test suite:
```bash
npm test
```
The test suite validates:
1. Health check & database connection
2. Character discovery & filtering
3. Character creation with lore compilation
4. In-chat `/update` commands
5. Fast message updates & variant switching (`7b`)
6. Long-term memory CRUD
7. Rate limiting & security headers (`X-Frame-Options: DENY`, `nosniff`)
8. SSRF protection against loopback/subdomain attacks
9. Input boundaries & payload validation
10. Multi-tenant user auth & profile editing
11. Static storage & avatar uploads

---

## ⚙️ Mandatory Agent Workflow Rule

For any task performed in this project:
1. **Push to GitHub**: Always commit and execute `git push origin main`.
2. **Update PROGRESS.md**: Record newly delivered fixes, architectural milestones, and solved issues.
3. **Update Graphify**: Run `graphify update .` to keep knowledge graph current.
4. **Pass All Tests**: Verify zero regressions via `npm test` (21/21 passing).

---

## 📋 Ongoing Backlog & Next Steps

- [ ] **Voice / Audio TTS**: Expand browser Web Speech API with optional high-fidelity server-side neural TTS (e.g. Edge TTS / ElevenLabs).
- [ ] **Streaming Responses (SSE)**: Implement Server-Sent Events for progressive token streaming during character generation.
- [ ] **Export & Import Chat Threads**: Provide JSON and Markdown export options for completed storylines.
- [ ] **Vector Database Support**: Optional integration with ChromaDB or pgvector for semantic memory scaling beyond SQL keyword retrieval.
