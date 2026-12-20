# 🛡️ Repository Audit & Verification History

This file is the **persistent, cross-session audit ledger** for **My C.AI Universe**.

Its purpose is to prevent AI coding and auditing agents from getting trapped in speculative re-auditing loops, reward-driven overproduction of false positives, or re-litigating previously verified design decisions.

---

## ⚖️ Governance Rules for Coding & Auditing Agents

1. **Read Before Auditing**: Every agent conducting a security review, bug hunt, architectural audit, or quality evaluation **must** inspect this ledger first.
2. **Accountability to Evidence**:
   - **Resolved Issues**: Do not reopen a resolved finding unless you demonstrate a new regression (via a failing test or concrete trace introduced by a subsequent commit).
   - **Dismissed Hypotheses / Intentional Invariants**: Do not re-flag a dismissed hypothesis or intentional architectural invariant unless you provide new, reachable proof of an exploit or failure that invalidates the recorded rationale.
   - **New Findings**: Discovering a genuine defect missed by an earlier audit is completely valid, provided it passes the **Evidence-Based Audit Protocol** (reproducible failure or complete source-to-sink attack path).
3. **Zero Verified Findings is a Valid Success State**: If all in-scope checks and tests pass and no demonstrable defects exist, record a clean sign-off (`0 confirmed findings`) and **stop**.

---

## 📜 Audit & Verification Ledger

| Date | Inspected Commit / Scope | Auditor / Harness | Executed Verification | Confirmed Actionable Findings | Outcome & Sign-Off |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **2026-10-27** | `84f39dfb` (local `133d7e48`) — Full repository (137 runtime files, SQL schema, Express API, Vanilla & Next.js UIs, Python memory service, CI/CD) | Production Audit (`docs/audits/2026-10-27/REPORT.md`) | 9 isolated reproduction probes (`verify-findings.mjs`, `verify-schema.py`) + source trace review | **A01–A22** (2 P0, 14 P1, 6 P2) | Baseline audit recorded; handed off for staged batch remediation |
| **2026-10-27** | Batch 1 Remediation (`A01`, `A02`, partial `A09`/`A11`) | Engineering Agent (`docs/audits/2026-10-27/BATCH1.md`) | `38/38` backend test files (`21` new privacy, migration & queue regression cases), `131/131` syntax checks | `0` regressions in remediated scope | **A01** & **A02** closed and verified |
| **2026-10-28** | Phase 1 Chat Turn-State & Integrity (`A04`, `A05`, `A06`, `A07`) | Engineering Agent (`docs/phase1-chat-implementation.md`) | `40/40` backend test files (`17` new Phase 1 state checks), `14/14` Next.js unit tests, `137/137` syntax checks | `0` regressions in remediated scope | **A04**, **A05**, **A06**, **A07** closed in core chat turn lifecycle |
| **2026-10-29** | Appraisal Grounding Boundary & Empirical Model Screen (`gemini-3.5-flash-lite` vs `gemini-3.1-flash-lite`) | Empirical Evaluator (`PROGRESS.md`, `docs/response-quality-tuning.md`) | `42/42` backend test files + `4` isolated 8-turn live runs (`32/32` replies, `0` HTTP errors, SHA-256 source manifest) | Upstream appraisal quote boundary fixed; stochastic generation grounding limits documented | Bounded comparison complete; halted further prompt churn |
| **2026-10-29** | Terminology Alignment (`Threads` -> `Chats`) & Character Session Deduplication (`5f7d2121`) | Engineering Agent (`PROGRESS.md`) | `42/42` backend test files (`0` failures) + `14/14` Next.js unit tests (`0` failures) | `0` confirmed defects during initial pass | Released (`5f7d2121`) |
| **2026-10-30** | `b1a95508` (`84f39dfb..b1a9550` window: Batch 1, Phase 1, Eval Harness, Deduplication, EBAP Tooling) | Independent Clean-Room EBAP Auditor + TDD Remediation | `42/42` backend test files, `16/16` Next.js unit tests, `tsc --noEmit` (`0` errors), `143/143` syntax checks (`0` failures) | `0` new security vulnerabilities; **3** functional/tooling bugs confirmed (`EBAP-01`, `EBAP-02`, `EBAP-03`) & remediated with Red-Green TDD | **EBAP-01**, **EBAP-02**, **EBAP-03** closed; scope verified clean |
| **2026-10-30** | Cloudflare R2 Media Storage Integration (`A15`) | Engineering Agent | `43/43` backend test files, `16/16` Next.js unit tests, `144/144` syntax checks | `0` regressions; **A15** storage durability closed | **A15** resolved and verified |
| **2026-10-30** | `e7b64fb` (`292d0f2..e7b64fb` window: Anime Voice Roleplay & Fish Audio Model Discovery) | Gemini 4 Argon EBAP Auditor + Red-Green TDD Remediation | `44/44` backend test files (`8` voice roleplay unit/controller/frontend checks), `18/18` Next.js unit tests, `tsc --noEmit` (`0` errors), `151/151` syntax checks (`0` failures) | `0` security vulnerabilities; **5** functional/UI wiring bugs confirmed (`VOICE-01`..`VOICE-05`) & remediated across Backend, `nextjs-frontend/`, and Express `frontend/` | **VOICE-01**..**VOICE-05** closed; both frontends verified clean |
| **2026-11-03** | DeepSqueak Behavior Stack & Gemini Prefix-Caching Many-Shot | Engineering Verification | `54/54` test files (`10` new DeepSqueak tests in `deepsqueak-behavior-stack.test.js`), `0` failed | `0` regressions | DeepSqueak behavior stack verified clean; prefix-caching static exemplars, lorebook & stream sanitization active |
| **2026-11-04** | Gemma 4 Cloud Fine-Tuning Pipeline & Modal Serverless Provider | Engineering Verification | `56/56` test files (`4` new tests in `gemma4-cloud-pipeline.test.js`), `0` failed | `0` regressions | Gemma 4 Thinking SFT/DPO dataset generator, Kaggle 2x T4 script, Modal serverless deployment, and `modal_gemma` provider active |
| **2026-11-03** | Chat User Feedback, Auto-Agreement & Collapsed Sidebar Plus Icon Fix | Engineering Verification | `55/55` test files (`5` new tests in `chat-feedback-and-access.test.js`), `0` failed | `0` regressions | Response Lab admin-gated, collapsed + button contrast restored, Like/Dislike ratings & take auto-agreement active |
| **2026-11-04** | Hybrid Per-Character Routing Architecture (Kana on Gemma 4, Others on Gemini 3.5 Flash-Lite) | Engineering Verification | `57/57` test files (`17` new tests in `hybrid-per-character-routing.test.js`), `0` failed | `0` regressions | Character-based routing, 6 character lorebooks, universal & per-character exemplars active |
| **2026-11-05** | Fine-Tuned Gemma 4 31B Modal Serverless Live Deployment & E2E Validation | Engineering Verification & Modal Live Probing | `57/57` test files, live Modal endpoints (`/health`, `/v1/chat/completions`, SSE streaming, Node.js `ModalGemmaProvider`) | `0` regressions | LoRA adapter published to Hugging Face, Modal container deployed with scale-to-zero, CUDA memory fragmentation resolved via `torch.inference_mode()` and `skipExemplars: true` |
| **2026-11-27** | 6-Module Deep Architecture Refactor (`ChatTurnPipeline`, `AIGateway`, `SharedClientCore`, Single-Source Scene/CSS, `MediaAssetStore`, `ResponseLabPromptCodec`) | 6-Team TDD Swarm + Planner Review + Full Suite (`4f18004`) | `197/197` syntax checks, `62/62` backend test files, `19/19` Next.js unit tests, `tsc --noEmit` (`0` errors), `next lint` (`0` errors), `next build` (`0` errors) | **A15** upload fail-loud (`503`), swipe `restoreStateAt` wipe, pre-LLM `rating=4` leak, `ModalGemma` stage-note gap, 7d cookie drift & StrictMode lifecycle fixed | All 6 deepened modules verified green on `main` (`0` regressions) |
| **2026-12-08** | v2.8.0 Enterprise Architecture Hardening, High-Capacity Scaling & Unified `nextjs-frontend/` Consolidation | Independent Cleanup, Layer Enforcement & Verification Suite | `239/239` JS syntax checks, `122` modules / `340` edges (`0` layer violations, `0` cycles), `0` ESLint errors/warnings, `78/78` root test files (including hermetic 4-tier E2E), `23/23` Next.js unit tests, `tsc --noEmit` (`0` errors), `22/22` static app (`build:app`) & web (`build`) pages | `0` confirmed defects remaining; closed **A08**, **A09**, **A17**, **A19**, **A22** | Consolidated single Next.js Web/App UI, retired `frontend/` (`archive/legacy-vanilla-frontend-v2.7.0`), verified clean |
| **2026-12-13** | `be23a1ee..1bee99ae` (54-PR selective merge delta across 192 files: Auth/RBAC, Express static/security guards, SSRF/AI/DB/Python, Next.js frontend, CI) | Evidence-Based Security Audit + Red-Green TDD Remediation | `313/313` JS syntax checks (`313` modules / `874` edges, `0` new architecture violations), root ESLint (`0` errors), `115/115` root test files, `76/76` Next.js unit tests, `next lint` (`0` warnings/errors), `tsc --noEmit` (`0` errors) | **2** confirmed vulnerabilities remediated (**S01** High, **S02** Low); **10** candidate hypotheses verified safe / dismissed | **S01** & **S02** closed with regression tests; 54-PR merge verified clean |

---

## ✅ Resolved Findings Registry (Do Not Reopen Without Regression Proof)

| ID | Original Mechanism | Resolution Summary | Verification & Regression Tests |
| :--- | :--- | :--- | :--- |
| **A01** | `ON DELETE SET NULL` on `character_memories.session_id` promoted private conversation memories to public lore upon session/account deletion. | Added explicit `visibility` (`global`, `session`, `quarantined`), cascading deletion triggers on session/user/character removal, transactional migration quarantining ambiguous legacy `NULL`-session rows, and SQL ownership validation of cached Python memory IDs. | `tests/batch1-memory-privacy.test.mjs`, `tests/batch1-memory-migration.test.mjs` (`16` focused cases) |
| **A02** | Malformed non-string `provider` reached `.toLowerCase()` outside the `try` block in `backend/ai/index.js`, permanently stalling `isProcessing` in the shared AI queue. | Validated `provider` type and enum at HTTP controller and orchestrator boundaries (`400 Bad Request`); guaranteed queue item settlement and `isProcessing` reset inside `finally`. | `tests/batch1-ai-queue.test.mjs` (`6` focused cases) |
| **A04** | Editing a message updated `chat_messages.content` via `updateMessageFields()` without updating the active `message_variants` row, causing reloads and summaries to revert to stale wording. | Synchronized active variant persistence with denormalized message content during edits and variant mutations. | `tests/phase1-turn-state.test.mjs` |
| **A05** | Concurrent session mutations used array-length variant IDs (`_vN`) and unversioned snapshots, risking variant overwrite or deleted-session resurrection. | Introduced revisioned turn commits (`claimRevision` / `prepareNarrativeState` returning `409 Conflict`) and collision-safe variant identifiers. | `tests/phase1-turn-state.test.mjs` |
| **A06** | Greeting-initialized chats started at 1 message and added 2 per turn (odd totals), never hitting the even-number `24` / multiple-of-`12` rolling summary trigger. | Replaced total-count parity check with checkpointed eligible message accumulation so both greeting and non-greeting sessions trigger summaries reliably. | `tests/phase1-turn-state.test.mjs` |
| **A07** | Interrupted SSE streams resolved cleanly on premature EOF without a terminal `done` event, and Next.js automatically re-POSTed on stream failure. | Enforced explicit terminal stream completion, prevented partial turn commits on interrupted generation, and removed automatic duplicate POST replay in `nextjs-frontend`. | `tests/phase1-turn-state.test.mjs`, `nextjs-frontend/tests/unit/core.test.mjs` |
| **Appraisal-01** | `validateAppraisal` checked quote substring presence but allowed paraphrased `reason`/`memory`/`scene` fields (e.g., turning `"I need to get going"` into a completed `"leaves"` action). | Restricted persisted appraisal reason and memory content to retain the verbatim user statement; required scene fields to appear in the evidence quote. | `tests/response-variety.test.mjs`, `tests/response-eval.test.mjs` |
| **EBAP-01** | `SavedChatsList` (`nextjs-frontend/components/chat/saved-chats-list.tsx`) stored already-deduplicated sessions in React state and filtered on delete, hiding remaining secondary chats for that character until a manual reload. | Retained `rawSessions` in component state, removed deleted session via `removeSessionById`, and derived `deduplicateSessionsByCharacter(rawSessions)` via `useMemo`. | `nextjs-frontend/tests/unit/core.test.mjs` (`EBAP-01`) |
| **EBAP-02** | Next.js `AI_PROVIDERS` exposed `'claude'` and `'groq'` options that failed `A02`'s strict `normalizeProviderName` (`400 Bad Request`), and resuming a legacy session with an unsupported stored `session.provider` threw `400` even when `req.body.provider` was omitted. | Aligned Next.js `AI_PROVIDERS` with `['gemini', 'ollama']`, sanitized session hydration via `resolveSupportedProvider`, and added `resolveStoredProviderName` fallback in `ChatController.sendChatMessage` while keeping explicit `req.body.provider` validation strict (`400`). | `nextjs-frontend/tests/unit/core.test.mjs`, `tests/batch1-ai-queue.test.mjs` (`EBAP-02`) |
| **EBAP-03** | `scripts/check-syntax.js` (`npm run check`) recursively traversed gitignored `scripts/eval/results/` scratch output directories, causing `npm run check` to fail (`exitCode = 1`) on retained evaluation debug artifacts. | Excluded `scripts/eval/results` inside `collectSyntaxFiles()` in `scripts/check-syntax.js`. | `tests/ci-runner.test.js` (`EBAP-03`) |
| **A15** | Avatar uploads on ephemeral cloud hosts (Render/Vercel) were at risk of disappearing after container restarts if local disk or SQL base64 storage failed. | Integrated Cloudflare R2 cloud object storage (`backend/services/r2.service.js`) via `@aws-sdk/client-s3` with 3-tier fallback (disk cache -> R2 bucket -> Turso SQL backup). | `tests/storage-service.test.mjs` (`4` focused cases) |
| **VOICE-01** | `CharacterController.createCharacter` and `updateCharacter` omitted `voice_provider`/`voiceProvider`, `voice_id`/`voiceId`, and `voice_name`/`voiceName`, silently dropping character voice bindings on save, while `Character.validate()` did not check `ALLOWED_VOICE_PROVIDERS`. | Mapped snake_case and camelCase voice fields in `CharacterController` (`createCharacter` + `updateCharacter`), enforced `character.validate()` on creation, and validated `ALLOWED_VOICE_PROVIDERS` + control-character stripping in `Character.validate()`. | `tests/voice-roleplay.test.mjs` |
| **VOICE-02** | `CharacterStudio` (`nextjs-frontend/components/characters/character-studio.tsx`) declared voice state without mounting `<VoicePickerModal>` or selector UI, and the primary Express frontend (`frontend/`) lacked Fish Audio voice discovery, Studio configuration, and chat synthesis. | Mounted `<VoicePickerModal>` and selector card in `character-studio.tsx`, and built `frontend/js/voice-picker.js` + `frontend/css/voice-picker.css` integrated into `frontend/create.html`, `frontend/js/studio-page.js`, `frontend/chat.html`, `frontend/js/chat.js`, and `frontend/js/api.js`. | `nextjs-frontend/tests/unit/core.test.mjs`, `tests/voice-roleplay.test.mjs` |
| **VOICE-03** | `autoTTS` in `nextjs-frontend/components/chat/chat-view.tsx` called `speakText(text)` without `messageId`, `variantIndex`, or `sessionIdOverride`, falling back to robotic browser speech instead of Fish Audio. | Forwarded `(text, messageId, variantIndex, sessionId)` across `handleSendMessage`, `handleContinueScene`, and `handleRegenerate` in both `chat-view.tsx` and `frontend/js/chat.js`. | `nextjs-frontend/tests/unit/core.test.mjs`, `tests/voice-roleplay.test.mjs` |
| **VOICE-04** | `VoiceService.extractSpokenDialogue` ran `.replace(/\*[^*]+\*/g, '')` before unwrapping `**bold**` / `__bold__`, deleting emphasized spoken words (`"What are you **doing** here?!"` -> `"What are you ** here?!"`) and leaving `[]` from `[[REL_STATE: ...]]`. | Stripped `[[REL_STATE: ...]]` first and unwrapped `**bold**` & `__bold__` into `$1` before stripping `*italic*` stage actions. | `tests/voice-roleplay.test.mjs` |
| **VOICE-05** | `ApiClient.synthesizeMessageVoice` (`nextjs-frontend/lib/api.ts`) passed `errData?.error` (an object `{ message, code, field }`) directly into `new ApiError(...)`, producing `Error: [object Object]`. | Added `ApiError.fromResponse()` in `nextjs-frontend/types/api.ts` and wired it into `ApiClient.synthesizeMessageVoice`. | `nextjs-frontend/tests/unit/core.test.mjs` |
| **S01** | **Server-Side Prototype Pollution in Story Mode World Ledger (`backend/services/story-director.service.js`, PR `#89`)**: `normalizeFactionKey` returned `__proto__`, `constructor`, and `prototype` verbatim, and `applyWorldLedgerUpdates` performed `worldLedger.factions[fkey] || { ... }` on a plain object, mutating `Object.prototype` / `Object` (`.location`, `.status`, `.agenda`, `.knownFacts`, `.lastUpdatedTurn`) via `/meanwhile __proto__` or crafted `[[STORY_STATE:{"offscreenDeltas":...}]]` blocks. | Added `FORBIDDEN_LEDGER_KEYS` (`__proto__`, `prototype`, `constructor`) and `isSafeLedgerKey()`, rejected forbidden keys in `normalizeFactionKey`, `pruneFactions`, `initWorldLedger`, `ensureWorldLedger`, `applyWorldLedgerUpdates`, `/meanwhile` fallback, `runTier1Pacing`, and `applyStoryTurnState`, and switched dynamic dictionary lookups to `Object.hasOwn(...)` + `isPlainObject(...)`. | `tests/story-world-ledger.test.mjs` |
| **S02** | **Admin Web Gatekeeper & `_shell` Guard Gap for Next.js `.txt` RSC Payloads (`backend/app.js`, PR `#68`)**: `PROTECTED_ADMIN_WEB_PATH_RE` protected `/admin(.html)` and `/response-lab(.html)` but omitted sibling Next.js static export Flight payloads (`/admin.txt`, `/response-lab.txt`), and `#isInternalShellPath` omitted `_shell.txt` and trailing-dot variants. | Extended `PROTECTED_ADMIN_WEB_PATH_RE` to cover `.txt` alongside `.html`, returned HTTP `403` JSON (instead of `302`) for unauthenticated `.txt` admin assets in `requireAdminWebAccess`, and extended `#isInternalShellPath` to strip trailing dots/whitespace and block `_shell.txt`. | `tests/static-export-serving.test.mjs` |

---

## 🚫 Dismissed Hypotheses & Intentional Architectural Invariants

Do **not** report the following items as bugs or vulnerabilities unless code changes break their underlying invariants or a complete, reachable exploit path is demonstrated:

1. **Intentional `safetySettings: BLOCK_NONE` in `GeminiProvider` (`backend/ai/providers/gemini.js`)**
   - *Classification*: Intentional Architectural Invariant (not a security misconfiguration).
   - *Rationale*: Required to prevent false-positive `PROHIBITED_CONTENT` blocks during fictional creative roleplay and dramatic character conflict.
2. **Single-Row `ChatSessionRepository.updateMessageFields()` for Take Swiping & Pinning**
   - *Classification*: Intentional Performance Invariant (not an incomplete save bug).
   - *Rationale*: Swiping between existing generated variants (`<-` / `->`) must execute in ~1ms via single-row SQL update paired with 250ms debounced client sync (`queueVariantSync`), rather than invoking full-session `.save(session)`. Active variant text edits are handled atomically (see **A04**).
3. **`memory-service` Default Localhost Binding (`localhost:5001`)**
   - *Classification*: Scoped Internal Sidecar (not an unauthenticated public exposure by itself).
   - *Rationale*: As documented in the 2026-10-27 audit (**A16**), the optional Python Flask 2.3.3 embedding sidecar binds to `localhost:5001` by default (`memory-service/memory_service.py`) and is not exposed directly to public traffic. Furthermore, authoritative privacy filtering occurs in SQL (`MemoryRepository`) before any Python-returned IDs are surfaced (**A01**).
4. **Parameterized SQL Queries Across Repositories (`@libsql/client`)**
   - *Classification*: Verified Control.
   - *Rationale*: Repository queries use positional `?` bindings via `@libsql/client`. Dynamic column updates in `updateMessageFields` use an explicit hardcoded property allowlist (`selectedVariantIndex`, `selected_variant_id`, `content`, `isPinned`, `is_pinned`). Do not flag speculative SQL injection without demonstrating untrusted input reaching raw SQL string interpolation.
5. **Wiki Scraper URL Validation (`backend/services/wiki.service.js`)**
   - *Classification*: Verified Control.
   - *Rationale*: Wiki ingestion enforces protocol/host allowlisting (`*.fandom.com`, `*.wikipedia.org`) and redirect validation. Do not flag generic SSRF unless demonstrating a concrete bypass of the allowlist and redirect validator.
6. **`MemoryController.deleteMemory` `state:<sessionId>:<memoryKey>` Parsing (`backend/controllers/memory.controller.js`)**
   - *Classification*: Dismissed Hypothesis (2026-10-30 EBAP Pass).
   - *Rationale*: `DELETE /api/memories/:id` enforces `requireAuth`, `ChatSessionRepository.findById(sessionId, req.user?.id)` enforces `WHERE id = ? AND user_id = ?`, and `memoryKey` is a SHA-256 hex digest. Cross-user mutation is unreachable.
7. **`ChatSessionRepository.writeState` Clearing `source IN ('conversation', 'story_summary')` on Swipe/Edit (`invalidateEventsFrom`)**
   - *Classification*: Intentional Phase 1 Design (2026-10-30 EBAP Pass).
   - *Rationale*: Phase 1 sessions (`narrativeState.version = 1`) persist turn-attributed memories inside `session.narrativeState` and skip legacy unattributed `detectAndStoreFromTurn` rows (`chat.controller.js:91`).
8. **54-PR Merge Security Controls Verified Intact (2026-12-13 Audit Pass)**
   - *Classification*: Verified Controls & Dismissed Hypotheses (`be23a1ee..1bee99ae`).
   - *Rationale*: Verified intact: `#23` Strix workflow input validation, `#25` draft story ownership across JSON/SSE/likes, `#26` fail-closed `MODAL_API_KEY`, `#27` chat field allowlisting, `#28` character image/expression ownership, `#29` fail-closed Google/Facebook OAuth checks, `A01` SQL/Python memory privacy, `PersonaRepository.findByIdOrDefault` (`requireAuth` enforces non-null `userId` on HTTP callers), `StoryRepository.saveStoryWithAssets` cast/lorebook ID ownership intersection, Colab GLM webhook HMAC + SSRF/redirect guards, `wiki-universe.service.js` `validateUrl`/`fetchSafeText`, `/assets/story/*relPath` traversal/magic-byte/sandbox-CSP guards, and Next.js DOM/XSS/open-redirect defenses (`sanitizeReturnUrl`, `SAFE_AVATAR_URL_RE`, escaped `JsonLd`).

---

## 📋 Open Tracked Backlog (Known Limitations — No Need to Re-Discover)

The following items from `docs/audits/2026-10-27/REPORT.md` and `PROGRESS.md` are already documented and tracked for scheduled batches. An audit should reference their existing IDs rather than reporting them as newly discovered defects:

- **Batch 2 / Integrity Follow-ups**:
  - `A03`: Statement-level network retry in `backend/db/database.js` can replay non-idempotent counter increments (e.g., character likes/chats) on ambiguous `ECONNRESET` after remote commit.
  - `A10`: Cross-character `sessionId` mismatch on `/api/chat` is now rejected (`chat.controller.js:367`); remaining `personaId` ownership fallback (`chat.controller.js:158, 389`), `MemoryController` session-character check, and UI stream request-ID binding remain tracked here.
- **Batch 3 / Failure Contracts & Timeouts**:
  - `A09` (**Closed 2026-12-08**): Unified idempotent `runSchemaMigrations` runner tracking applied versions in `schema_migrations` across `DatabaseConnection` and `scripts/migrate-to-turso.js` (`tests/migration-runner.test.mjs`).
  - `A15` (**Closed 2026-11-27**): `MediaAssetStore.saveAvatar` throws `MediaPersistenceError (503)` whenever both durable tiers (`r2` and `sql`) fail (`tests/media-asset-store.test.mjs`).
  - `A17` (**Closed 2026-12-08**): Bounded concurrency (`AI_MAX_CONCURRENCY`), HTTP `503` queue backpressure (`AI_MAX_QUEUE_SIZE`), and end-to-end `504` request deadline budgets (`AI_REQUEST_DEADLINE_MS`) implemented in `AIGateway` (`tests/ai-gateway.test.mjs`, `tests/high-capacity-backend.test.mjs`).
- **Batch 4 / Auth & Secondary Store Lifecycle**:
  - `A11` (Physical Purge): Authoritative SQL validation prevents deleted Python memories from returning (fixed in Batch 1), while physical outbox purging of the optional Python JSON store remains tracked.
  - `A12`–`A14`: Production SMTP failure handling without logging recovery codes, strict OAuth audience/app binding across all flows, and atomic OTP consumption with session-version revocation on password reset.
  - `A16`: File-level locking and unique temp files in the optional Python `memory_service.py`.
- **Batch 5 / Delivery & Tooling**:
  - `A08` (**Closed 2026-12-08**): Unified migration ordering and column coverage in `backend/db/migration-runner.js` and `scripts/migrate-to-turso.js` (`tests/migration-runner.test.mjs`).
  - `A18`, `A20`, `A21`: Next.js framework upgrade path, GitHub branch protection rulesets, and Render deployment health verification remain tracked; `A19` (**Closed 2026-12-08**: hermetic four-tier E2E suite integrated into `npm test` via `tests/e2e-suite.test.mjs`) and `A22` (**Closed 2026-12-08**: consolidated `nextjs-frontend/` + `.gitignore` / `README.md` / CI gates) are verified resolved.
- **LLM Stochastic Grounding (Phase 1 Quality Gate)**:
  - As documented in `PROGRESS.md` (2026-10-29), `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite` can still stochastically invent prior shared history or narrate user exit completion during live roleplay generation despite strict prompt and appraisal guards.

---

## 🧾 Template for Recording Future Audits

When concluding any future audit, append a row to the **Audit & Verification Ledger** above and, if zero new actionable defects were confirmed, use this sign-off format in your report:

```markdown
### Audit Complete — No Confirmed Findings
- **Commit Inspected**: `<git-sha>`
- **Executed Tests**: `<X>/<X>` backend test files passed, `<Y>/<Y>` frontend tests passed.
- **Reviewed Scope**: `<explicit list of modules, routes, and invariants checked>`
- **Evaluated & Dismissed Hypotheses**: `<any suspicious patterns checked and why they were proven benign or unreachable>`
- **Result**: No actionable defects were confirmed within the defined scope. No code changes were made.
- **Disclosed Limitations**: `<untested external services, live cloud state, or out-of-scope modules>`
```
