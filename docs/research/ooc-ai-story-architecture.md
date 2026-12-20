# Reverse-Engineering `ooc.ai` Story, Side-Character & Event Architecture (REA Investigation & Blueprint for `My C.AI Universe`)

**Date:** 2026-11-27  
**Target Analyzed:** `https://ooc.ai` (*OOC: The Playable Anime*)  
**Methodology:** Reverse-Engineer Anything (REA) static/CDP bundle analysis, live public API observation, official Help Center documentation (`help.ooc.ai`), creator community documentation (`r/OOC_official`), and local codebase seam mapping in `My C.AI Universe`.

> **Epistemic Discipline**: Every claim below separates **Observed** client/wire/doc facts (backed by REA Evidence IDs, SHA-256 digests, or primary URLs) from **Corroborated Inferences** and **Residual Unknowns** (server-side internals that never cross the wire).

---

## 1. Executive Summary

`ooc.ai` feels dramatically more alive than standard 1-on-1 character chat because it replaces a single-character chatbot persona with an **Ensemble Game Master + Stateful Memory Loop + Prompt-Engineered Simulation Runtime**:

1. **Game-Master / Ensemble POV Instead of Single-Character POV**: Stories run in a separate product mode (`Story` / `Simulation` on `/v3/chats`) from 1:1 `Character` chats (`/v1/character/chats`). The LLM acts as narrator, environment, and *all* NPCs simultaneously (`Role: Assistant acting as Game Master, world-builder, and all NPCs`), allowing side characters to hold independent goals, converse with each other, and enter/exit scenes organically.
2. **Dual-Position Context Assembly (Primacy + Recency Hijacking)**: Rather than stuffing world lore and memory once at the top of a prompt where middle-context decay kills continuity, `ooc.ai` injects state at *both* ends: Creator System Prompt + Keyword Books at the top, and AI-managed `Temporary / Relationships / Goal` memories + top-3 `Long-term` memories + `<system_note>` (User Notes) + re-injected Keyword Books at the bottom right before generation.
3. **Side-Character Timing via Dormant Cast + Context-Driven Retrieval**:
   - **Observed UI trap**: Linking standalone Character profiles (`GET /stories/{storyId}/associated-characters`) only powers discovery/navigation—not in-story casting.
   - **How real timing works**: Authors pack side-character dossiers, friction/recruitment conditions, and `IF ... AND ... THEN ...` scene triggers inside the `6,000–12,000`-character System Prompt and/or `Keyword Books` (up to `20` entries × `800` chars; **max `3` active per turn**). Crucially, Keyword Books trigger against *both* the user's message and AI-managed `Temporary`/`Relationships`/`Goal` memories, while the primary narrative LLM (Claude Sonnet) decides when an NPC's motivation or tension naturally intersects the active scene.
4. **Visible Self-Tracking State (Footers + Sidecar Evaluators)**:
   - **Soft In-Prompt State (`[STORY STATE]` / ` ```info `)**: The narrative model updates a structured Markdown/YAML/Shiki `crack` code-block footer every turn (`Location`, `Time`, `Roster`, `Relationships`, `Events`), giving the model explicit working memory on the very next turn.
   - **Out-of-Band Sidecar Evaluators**: Separate backend processes push live `parameterLoading` (`GET /v3/chats/{chatId}/stats`, `parameterSnapshots`), `epilogueGenerated` (`turnCount >= 10`, checked every `5` turns with nested `AND`/`OR` stat rules + LLM condition check), and `imageCollected` (`{{img::code}}` / v2 2-axis `imageMatrix`) over Socket.IO (`/ooc-gen/socket.io`).
5. **Active Pacing & Steering Controls**: Players have `autoPlay` (AI advances a beat without user input), `reroll` with explicit `instruction`, `continue`, `branch`, `replySuggestions`, and `/slash` commands (`shortcutCommands`) that replace `<system_note>` with `<activated_shortcut>` for high-authority scene/event direction.

---

## 2. REA Evidence Ledger & Verified Client/Protocol Observations

### 2.1 Retained REA Evidence & Verified Artifacts

| Artifact / Operation | REA Evidence ID / Source | SHA-256 Digest / Scope |
| :--- | :--- | :--- |
| Live CDP Web Page Capture (`https://ooc.ai/`, `allowed_origins: ["https://ooc.ai", "https://cdn.ooc.ai", "https://api.ooc.ai"]`) | `ev_be815526862aa9b09126f87495728311f9e8cb93cdee8d5f4df23b622b4deea6` (`rea/inspect_web_page`) | `58` captured scripts, storage keys (`unleash`, `ooc.customer_id`, `salut-db`), `policy_filtered` external trackers |
| Core App & Socket SDK Static JS Graph (`14_index.ac7e0f4a20.js` + `53_app-shared.56c99214e7.js`) | `ev_a4db60e83005aa93bccd2cc137b24d0e64e2ce9330a4f7844bbecca2d8d56333` (`rea analyze-javascript-application`) | Subject SHA-256: `6a2294469c8b0b0565c5c8e082725a3e5249a0307d25c126821aa8af0cadf869` (`848` graph nodes, `1,843` edges) |
| Episode Chat & Socket Client Static JS Graph (`57.a150ca2158.js` + `vje.1e7782d179.js`) | `ev_d3f5e9d32c20c85327cb06a1cf3a4d88fe7b495a264498bafd450f058da1d577` (`rea analyze-javascript-application`) | Subject SHA-256: `dc0e992c385e9917d8e27254e641b7be60041cb19b3e38927f73088517fe1281` |
| Story Builder & Episode Async Chunks (`91.5b9b3cf00e.js`, `ks.1d340a5003.js`, `vendor-wrtn-markdown.08967dd01b.js`) | Downloaded directly from Rspack chunk table `u.u` in `14_index.ac7e0f4a20.js` (`https://cdn.ooc.ai/assets/build-prod/static/js/async/...`) | Verified SHA-256 hashes recorded in scratch manifest |
| Live Public Story API Responses (`GET /ooc-api/stories`, `GET /ooc-api/stories/69f414d90abbab6f6a2c8131`, `/associated-characters`) | Chrome DevTools MCP (`reqid=120`, `reqid=673`, `reqid=674`, `reqid=29`, `reqid=32`) | HTTP `200` JSON payloads observed on `2026-11-27` |
| Primary Docs & Creator Guides | `https://help.ooc.ai/guide/prompt`, `https://help.ooc.ai/guide/user/tutorial/story/{1..8}`, `https://ooc.ai/announcement/6a71954c7860e4e5f0a30858`, `r/OOC_official` (`1v5e5l4`, `1vkw4in`, `1waruee`, `1vgcsby`, `1vep0xc`) | Retrieved `2026-11-27` via TinyFish `fetch_content` |

### 2.2 Observed Client Stack & Transport Architecture

- **Frontend Stack** (`14_index.ac7e0f4a20.js`, `53_app-shared.56c99214e7.js`): Rsbuild/Rspack + React SPA using TanStack Router, TanStack Query, Jotai, Valibot, Radix UI, Tiptap, and Shiki (`@wrtn/ui-markdown`).
- **Backend Services** (`14_index.ac7e0f4a20.js`, `53_app-shared.56c99214e7.js`, network capture):
  - **`/fig/ooc-api`** (`https://api.ooc.ai/ooc-api/...`): Story/Character CRUD, drafts, comments, rankings, `associated-characters`, `collected-endings`, `collected-images`, `story-starting-sets/prepare`, `arpg` games.
  - **`/fig/ooc-gen`** (`https://api.ooc.ai/ooc-gen/...`): Generation & session state API (`/v3/chats`, `/v3/chats/{chatId}/messages`, `/v3/chats/{chatId}/summaries`, `/v3/chats/{chatId}/stats`, `/v3/chats/{chatId}/endings/hints/...`, `/shortcut-commands/...`, `/situation-images/...`, `/stories/suggest/...`).
  - **Socket.IO Real-Time Streaming** (`53_app-shared.56c99214e7.js` `@17728–18070`): Connects to `/ooc-gen/socket.io` on distinct namespaces: `/v1/character/chats` for 1:1 Characters vs. `/v3/chats` for Stories.
  - **Firestore Listener**: `wrtn-ooc` Firestore Listen channel observed on page load for real-time notifications/updates.

### 2.3 Observed Socket.IO Turn Protocol (`/v3/chats` in `vje.1e7782d179.js`)

- **Client → Server RPCs (`emitWithAck`)**:
  - `enter` / `exit`: `{ chatId }`
  - `send`: `{ chatId, freeChatPassCampaignId, message, prevMessageId }`
  - `autoPlay`: `{ chatId, freeChatPassCampaignId, prevMessageId }` (advances story beat without user message)
  - `reroll`: `{ chatId, freeChatPassCampaignId, instruction }` (regenerates with optional steering instruction)
  - `continue`: `{ chatId, freeChatPassCampaignId, prevMessageId }` (continues cut-off output)
  - `stop`: `{ chatId }`
- **Server → Client Push Events (`s.on(...)`)**:
  - `characterMessageGenerating`: streams `s.data.chunk` through a client token queue (`eb.j`).
  - `characterMessageGenerated`: delivers finalized message (`_id`, `chatModelId`, `thinkingLevel`, `isUserNoteExtended`, `maxOutputMultiplier`, `reroll`, `parameterSnapshots`, `freeChatPass`, `cashUsage`).
  - `parameterLoading`: signals background stat evaluation finished and invalidates `["chat-stats"]`.
  - `epilogueGenerated`: signals ending trigger + epilogue generation finished and invalidates chat query.
  - `imageCollected`: notifies client when a story scene/situation image unlocks.
  - `generationError`: reports failures (including `NOT_FOUND_SHORTCUT_COMMAND` without charging credits).

### 2.4 Observed Story Data Model & Client Limits (`91.5b9b3cf00e.js`, `api-stories.json`)

| Feature | Observed Client Constants & Schema (`91.5b9b3cf00e.js` `sQ` & `CG` + `help.ooc.ai`) |
| :--- | :--- |
| **Prompt Trio & Limits** | System Prompt template (`default` vs `custom`), Character/Story Prompt, Feature Prompts. In `91.5b9b3cf00e.js`: `storyDetails` max `6,000` (`DM`) or `8,000` (`IS` on `situationImageVersion === "v2"`); `customPrompt` max `10,000` (`PC`) or `12,000` (`GN` on `"v2"`). Story `description` max `2,000` (`YH`). |
| **Multiple Intros (`startingSets`)** | Up to `3` intros per story (`zw: 3`), name max `25` chars (`KV: 25`), optional `Play Guide` (user-only, invisible to AI), up to `3` manual `replySuggestions` (`pO: 3`) or auto-generated dynamic chips. |
| **Keyword Books (`_keywordBook`)** | Up to `20` books, `800` chars per `prompt` (`$6: 800`), up to `10` keywords (`W6: 10`) × `20` chars (`Dd: 20`), scoped per `startingSetId`. Help Center confirms max `3` active simultaneously, ordered top-down by priority. |
| **Stats (`parameters`)** | Up to `7` stats per `startingSet` (`mB: 7`), name `20` chars (`ni: 20`), min/max (`-99,999..99,999`), unit `6` chars, description prompt, plus up to `4` Stat Levels (`$U: 4`, level name `20` chars `ow`, level prompt `200` chars `Ji`). |
| **Endings (`_endings`)** | Each ending has `rarity` (`N`, `R`, `SR`, `SSR` capped by `a_.SY`), `turnCount` (checked from turn `10` onward every `5` turns), nested `AND`/`OR` `conditionRules` on stats, `conditionPrompt` (evaluated by AI), `epilogueExample`, and `hint`. |
| **Media (`_situationImages`)** | Up to `50` images per intro (`u8: 50`, `5 MB` max). Legacy uses `{{img::code}}` inline tags; v2 uses 2-axis `imageMatrix` (`category` ≤ `20` chars × `situation` ≤ `20` chars + `hint` ≤ `80` chars + `memo` ≤ `100` chars). |
| **Slash Commands (`shortcutCommands`)** | Creator quota `20` per story (`NAME_MAX: 20`, `DESCRIPTION_MAX: 60`, `PROMPT_MAX: 800`); user personal/hub quota `50`. |
| **Memories & User Notes** | 4-tab `Memories` system (`Long-term` up to `100` user-editable entries; AI-managed `Temporary`, `Relationships`, `Goal` tabs via `/v3/chats/{chatId}/summaries`) + `UserNote` (`content`, `isExtend`: `1,000` chars base or `4,000` chars paid extension). |
| **Markdown Status Widgets** | `vendor-wrtn-markdown.08967dd01b.js` defines custom Shiki grammar `"crack"` and defaults ` ```info ` / untagged codeblocks to `"INFO"` header cards with one-click copy. |

---

## 3. How OOC Achieves Immersion, Side-Character Timing & Real Events

### 3.1 Prompt Assembly Order (Creator Docs + Client Evidence)

Per `help.ooc.ai/guide/prompt` and community reverse-engineering (`r/OOC_official/1v5e5l4`, `1vkw4in`), each turn bundles:
1. **System Prompt** (`customPrompt` or OOC default scaffolding + age/safety guardrails + uploaded image descriptions / v2 matrix).
2. **Triggered Keyword Books** (top-3 priority match).
3. **User Avatar** (`200` chars).
4. **Recent Conversation History** (sliding window of turns).
5. **Assistant Turn Cue** + **Latest User Input**.
6. **AI-Managed Memory Injection** (`[Previous History]` -> `Temporary` timeline, `Relationships`, `Current Goal`).
7. **Retrieved Long-Term Memories** (top `3` entries selected by a supplemental retrieval model).
8. **User Notes** wrapped in `<system_note>` (or `<activated_shortcut>` when a `/slash` command fires).
9. **Triggered Keyword Books Re-Injected at Bottom** (exploiting LLM recency bias).

### 3.2 Side-Character Realism & "Best-Time" Entry (Observations + Corroborated Inferences)

- **Observed Fact (`api-stories/69f414d90abbab6f6a2c8131/associated-characters` & `1vgcsby`)**: Top multi-character stories like *Lumencia Academy* (`50.9M` messages) return `{"characters":[]}` on `associated-characters`. Creators confirm character-to-story linking is purely storefront cross-promotion; **the cast actually lives inside the Story's System Prompt and Keyword Books**.
- **How Timing & Agency Happen (Corroborated Inference — High Confidence)**:
  1. **Roster Compression + Friction Metadata**: Creators define compact cast rosters (`Name | Visuals | Motivation | Friction/Recruitment Condition | Speech Sample`) directly in the System Prompt (up to `12,000` chars) rather than keeping every NPC in a bloated standalone bio.
  2. **Context-Cascaded Keyword Books**: Keyword Books scan *both* the user's message and AI-managed `Temporary`/`Relationships`/`Goal` memories (`1vep0xc`). If an NPC or faction appears in `Goal` or `Temporary`, its `800`-char Keyword Book entry stays pinned in context—though its strict **`3`-book cap and sticky behavior** is a known creator pain point (often repurposed for rules reinforcement rather than 20 separate NPCs).
  3. **LLM-As-Director Timing (`SONNET3.5` / `superchat_2_0`)**: Because the prompt instructs the model to treat NPCs as autonomous actors with off-screen agendas (`NPC_Autonomy`, `ANTI-TELEPATHY`, max 1 major speech per NPC per turn, and `autoPlay` / `replySuggestions` support), the primary storytelling LLM naturally introduces a side character when scene tension, location, or an NPC's independent goal aligns—without needing a rigid scripted trigger for every entrance.
  4. **State Continuity via Turn Footers**: Stories like *Lumencia Academy* embed a `[//]: # (...)` hidden directive, a top `> D+0 | Date | Time | Weather | Location` scene stamp, and a bottom ```` ```info ```` roster/status card. Because the model writes the updated roster/relationships/location at the end of turn $N$, that exact state sits near the end of turn $N+1$'s context window, preventing side characters from vanishing or forgetting what just happened.

### 3.3 Dynamic "Real" Events & Pacing

- **Observed Mechanisms**:
  1. **Conditional Pseudo-Code Rules (`IF ... AND ... THEN ...`)**: Inside `customPrompt`, creators encode deterministic-looking world triggers (e.g., `IF [Location: Docks] AND [Day: 5] THEN [Trigger Event]`) combined with a `[SCENE STAMP]` turn/day counter.
  2. **Out-of-Band Stat & Ending Evaluators (`parameterLoading`, `epilogueGenerated`)**: A secondary backend AI evaluates stat deltas (`-99,999..99,999`, max `7` stats) and injects level-specific prompts (`4` ranges × `200` chars) while an ending checker evaluates turn count (`>= 10`, every `5` turns) + stat rules + `conditionPrompt`. *(Note: Veteran creators report Claude weights prose momentum far more heavily than out-of-band stat bars, making in-turn footers + pseudo-code triggers more reliable for mid-story events than the Stats tab.)*
  3. **In-Chat Commands (`!summary`, `!events`, `/slash`)**: Stories expose creator commands (`!events`, `!schedule`) and `shortcutCommands` (`/meanwhile`, `/Recap`) to jump scenes or surface off-screen events on demand.

---

## 4. Residual Unknowns (Server-Side Black Box)

1. **Exact Server-Side System Scaffolding**: The exact hidden wrapper text OOC injects around `defaultPrompt` vs. `customPrompt` (beyond community observations of `<system_note>`, `<activated_shortcut>`, and content guardrails) never crosses to the browser.
2. **Model Routing & Supplemental Summarizer Internals**: Exact model IDs behind `superchat_2_0` tiers (`Basic`, `Extensive`, `Skillful`, `Superb`, `Max`), exact embedding/LLM selector logic for the top-3 `Long-term` memories, and the exact prompt used by the secondary Stat/Ending evaluator remain server-only.
3. **Authenticated Live Turn Wire Frame**: Because live `/v3/chats` generation requires authentication, exact runtime JSON payloads inside `characterMessageGenerating` / `characterMessageGenerated` / `parameterLoading` Socket.IO frames were inspected via client bundle receivers (`vje.1e7782d179.js`), not captured live during a paid story turn.

---

## 5. Architecture Blueprint for `My C.AI Universe` (No Code Changes Yet)

### 5.1 Current Gap Matrix (`My C.AI Universe` vs. `ooc.ai`)

| Capability | Current `My C.AI Universe` Seam | Gap vs. `ooc.ai` |
| :--- | :--- | :--- |
| **POV & Cast Attribution** | `characterPrompt.js` (`L12`, `L374`, `L389`), `chat-turn.pipeline.js` (`L436–445`), `ai-gateway.js` (`L137`, `L220`), `chat_messages` (`schema.sql` `L110–131` has no `speaker` / `metadata` column) | Hardcodes 1:1 `You are role-playing as ${character.name}`. No ensemble Game Master mode, no multi-NPC dialogue attribution, and `ChatMessage` drops `metadata` on save. |
| **Lorebook / Dormant Cast** | `backend/ai/prompt/lorebook.js` (`L29–118`) | Static startup JSON files for `7` hardcoded characters; scans only `userMsg` + last `3` memories + `pinnedMessages`; **zero entry cap, priority, cooldown, or cast-state awareness**. |
| **Appraisal & Event Pacing** | `backend/services/appraisal.service.js` (`validateAppraisal` `L20–42`) & `chat-turn.pipeline.js` (`L402`) | Strictly rejects anything not verbatim in `userText` (`userText.includes(...)`), skips `isContinue` (`L402`), and tracks only 1:1 `affinity/trust/strain`—cannot trigger off-screen events, scene pacing beats, or NPC entrances. |
| **Memory & Scene State** | `ChatSession.narrativeState` (`scene`, `emotion`, `memories[]`, `forgottenMemoryKeys[]`) + `MemoryService.updateRollingStorySummary` (`L247–317`) | `updateRollingStorySummary` collapses speakers to `User` vs `${character.name}`; `scene` is `{ location, goal, unresolved, evidence }` locked to `userText` quotes. |
| **Client Streaming & HUD** | `chat.controller.js` (`createSseStreamWriter` `L15–65`, `onToken`, `done`) & `sse-stream.js` | Emits only `{ token }` and `{ done }`; `narrativeState` (`scene`, active cast, events) is not streamed to UI, and no ````info` status card or `/slash` director UI exists. |

### 5.2 Proposed Deep-Module Architecture (Production-Ready Seams)

To gain `ooc.ai`-level immersion **without** regressing our existing 1:1 character chats (`0` extra LLM calls on standard 1:1 turns unless Story Mode is enabled), introduce three cohesive deep modules behind clean seams:

#### 1. `StoryDirectorService` (Hooks at `prepareResponseContext` in `chat-turn.pipeline.js` `L88–139`)
- **Why not cram into `AppraisalService`?** `validateAppraisal` (`appraisal.service.js` `L20–42`) exists specifically to prevent relationship score hallucination via strict `userText.includes(...)` quote provenance. Keep `AppraisalService` pure for user-agency scoring!
- **Two-Tier Bounded Execution** (avoids adding mandatory latency to every turn):
  - **Tier 1 (0ms Deterministic Pacing Check)**: Reads `session.narrativeState.story` (`turnIndex`, `turnsSinceLastEvent`, `tensionLevel`, `activeCastIds[]`, `dormantCast[]`, `cooldowns`).
  - **Tier 2 (Conditional Structured Director LLM Call)**: Fires *only* on `isContinue` turns, explicit `/director` or `/event` commands, or when deterministic thresholds cross (e.g., `turnsSinceLastEvent >= 4` or location/tension shift). Outputs a validated JSON **Director Beat**:
    - `beatType`: `'none' | 'npc_entrance' | 'npc_interjection' | 'world_event' | 'scene_shift'`
    - `activatedCastIds`: `string[]` (strictly capped, e.g., max `2` side characters active alongside lead)
    - `eventHook`: `{ title, description, stakes, ttlTurns }`
    - `directorNote`: compact Depth-0 instruction injected alongside `buildRecencyStageNote` in `ai-gateway.js` (`L172–178`).

#### 2. `DynamicLorebookResolver` (Upgrades `backend/ai/prompt/lorebook.js`)
- Replace unlimited static concatenation with a **DB/JSON-backed, Priority- & Budget-Bounded Resolver** (`maxEntries = 3–4`, `maxChars = 2400`):
  - **Inputs**: `userMsg`, `recentHistory.slice(-2)`, `narrativeState.scene`, `narrativeState.story.activeCastIds`, and `pinnedMessages`. (Fix `ModalGemmaPort` & `OllamaPort` in `ai-gateway.js` so all providers pass `userMsg` & `memory` consistently!)
  - **Fix `ooc.ai`'s "Sticky Top-3 Bug"**: Instead of scanning the entire 20-turn window forever, score entries by `(directCurrentTurnHit * 3 + sceneTagHit * 2 + pinnedHit)` with **per-entry cooldown / recency decay** so dormant side characters enter cleanly when relevant and yield their slot once they exit the scene!
  - **Dual Placement Option**: Inject primary lorebook/cast sheets in `staticPrompt` and a compact `1-line` active cast/event anchor at Depth-0 (`buildNormalizedTurns`) to get `ooc.ai`'s primacy + recency fidelity without duplicating 2,400 chars twice.

#### 3. `EnsemblePromptCodec` & `StoryState` Persistence (`characterPrompt.js` + `ChatSession` + `SSE`)
- **Mode Switch (`session.mode === 'story' | 'character'`)**:
  - Preserves 100% backward compatibility for `'character'` mode (`62/62` existing tests untouched).
  - In `'story'` mode, `generateCharacterPrompt` switches from `"You are role-playing as ${character.name}. Only speak as ${character.name}"` to an **Ensemble Cast Contract**:
    - Lead + Active Cast dossiers (concise `Motivation / Voice / Friction / Current Goal` bullets).
    - Strict **Anti-Telepathy** + **User Agency** rules + **Max 1–2 NPC interactions per turn** (letting side characters address *each other* when natural).
    - Multi-speaker formatting (`**Name**: "Dialogue"` or `Name: "Dialogue"`) + optional compact `[SCENE_STATE]` / ` ```info ` block parsed on completion.
- **Persistence (`ChatSession.narrativeState.story` + `chat_state_events`)**:
  - Store `story: { turnIndex, activeCast, dormantCast, activeEvents, cooldowns }` inside `narrativeState` so `ChatSessionRepository.restoreStateAt()` automatically rolls back cast entrances and events on rewind/edit!
  - Add optional `metadata_json TEXT` on `chat_messages` (for speaker attribution / event banners) and emit `{ storyState }` in `ChatController`'s `done` SSE event (plus an optional `director` pre-token SSE status event so the UI shows *"Setting the scene..."* cleanly during Tier-2 director calls).

### 5.3 Honest Trade-Offs & Phased Rollout

| Trade-Off | Impact & Mitigation |
| :--- | :--- |
| **Latency (+300–900ms when Director fires)** | Keep Tier-1 deterministic (`0ms`); run Tier-2 Director only every 3–5 turns or on `isContinue` / scene change, in parallel with `AppraisalService` (`Promise.all`) so wall-clock latency stays bounded. |
| **Token Cost & Context Pressure** | Dual-injecting full `800`-char lorebooks twice (as `ooc.ai` does) wastes context tokens. Use full cast bios once + a `<= 150`-token Depth-0 Scene/Cast Anchor. |
| **LLM Ignoring Out-of-Band Stats** | Confirmed weakness in `ooc.ai`'s Stats tab: LLMs follow prose momentum over detached gauges. Always mirror critical story state (`Location`, `Present Cast`, `Active Event`) inside the Depth-0 prompt & turn footer. |

**Recommended Phasing (Next Steps After Approval)**:
1. **Phase A (Zero-DB Prompt & Lorebook Upgrade)**: Add `story` mode flag on `generateCharacterPrompt`, upgrade `lorebook.js` with priority scoring + `maxEntries` cap + uniform provider `userMsg` forwarding, and validate via `npm run eval:chat`.
2. **Phase B (Stateful `StoryDirectorService` + `narrativeState.story`)**: Add `StoryDirectorService` with deterministic pacing + conditional structured beat generation, wire into `ChatTurnPipeline.executeTurn` (including `isContinue`!), and emit `storyState` in SSE `done`.
3. **Phase C (Frontend Cast/Event UI)**: Render multi-speaker dialogue styling, active scene/cast header pill, `/slash` quick-steering chips, and event cards across Express & Next.js.

---

## 6. 2026-12-20 Fresh REA Verification & Live Playtest Addendum

### 6.1 Directly Verified Artifacts & Receipts

| Source / Artifact | Evidence / Receipt | Key Findings |
| :--- | :--- | :--- |
| `rea inspect-web-page` (`https://ooc.ai/`) | Evidence ID `ev_5b04bf42b9275989fbc0de129f7aff1e83f3c44b9daa20a8810c1662a13fa827` (`3,706,635` B, SHA-256 `5fcc8a883add76fed19f6b5b042ba61ce608f494affe5abaf0adf156357cf6ef`) | Live Edge capture of public client bundle and network surface. |
| `rea export-web-scripts` | Evidence ID `ev_83ccf5f838934edae07c8b471dea14656b28f0c3ea5b54a18a88aa8c8c405991` (`61` scripts) | Exported client bundles including `index.cf13e13b35.js` (`310,680` B, SHA-256 `41a8e92c4eda92e4259e7615422ac1fc9da9b471476a6e45e9d0f2fc81697e71`), `app-shared.4498870238.js` (`31,075` B, SHA-256 `a7c6c86c298bc84dc40118bac57a3ee5a0842f4500d730e2df6559d967aa4e58`), and `0f.22afddd257.js` (`6,370` B, SHA-256 `04a7ac1e99854953e6895900cd4aa89cb0b961879098f42a106cf218d2d805e6`). |
| `rea analyze-javascript-application` | Evidence ID `ev_74a0103acd3fb5269ee2a8b5537570d63774b55333851a102c096274313334fc` (`850` nodes, `1,866` edges, SHA-256 `95269fc64722eaac0dd31839169dd80ebe3fd993e276969651369a8ead7ad0a3`) | Located `/v3/prose-style-presets` (`@55839`), `maxOutputMultiplier` + `thinkingLevel` gating (`@271169`), `MaxOutputModal`, `UserNoteModal`, `/ooc-gen/socket.io` namespace `/v3/chats`, and one-shot regeneration UI copy (`Regeneration instructions`, `How should the response change?`, `Your instructions won't be saved.`). |
| `GET https://api.ooc.ai/ooc-gen/v3/prose-style-presets` | HTTP `200`, `1,370` B | Returned 5 live writing style presets: `default`, `romance`, `hardBoiled`, `comic`, `literary`. |
| Top 11 `ooc.ai` Stories + Live Signed-In Playtest | `GET /ooc-api/stories?limit=30` + live browser session on `Psychic Academy NOVA` and `Sharing an apartment with the popular girl` | Observed ~210–270 word cinematic multi-beat cadence (room reaction -> sensory weave -> involuntary physical subtext -> NPC-to-NPC interruption -> active world hook), continuous muted-narration/bright-dialogue novel typography, up to 3 contextual reply chips, persistent User Note (`0/1000`, expandable), length-coupled thinking depth (`Off` when length is `Default`), and optional `0/300` regeneration instructions. Also caught a bug in `ooc.ai`'s live regenerate where state rolled back to Turn 1. |

### 6.2 Provenance Separation

| Layer | Status | Basis |
| :--- | :--- | :--- |
| Client API endpoints, bundle structure, `/v3/prose-style-presets`, live output cadence, modals, and regenerate rollback bug | **Observed Directly** | REA capture + SHA-256 receipts + live HTTP fetch + signed-in browser playtest on `https://ooc.ai/`. |
| Server-side internal prompt templates discussed in `r/OOC_official` posts (`1xrshkb`, `1waruee`, `1v5e5l4`, `1v07i74`, `1xrn9pz`) | **Community-Reported (Unverified Server Internals)** | Third-party reports; NOT wire-observed in `ooc.ai` responses. |
| Story Mode overhaul in `My C.AI Universe` (`shared/domain/story-style.js`, `storyExemplars.js`, `buildStoryRecencyDirectives`, `resolveStorySamplingOverrides`, `PUT /api/chats/:sessionId/story-config`, `Style & Note` drawer tab, `Regenerate Take` modal, Suggested Action chips, streamlined playable-novel typography) | **Implemented in Repo** | Modeled on directly observed craft/UX while avoiding `ooc.ai`'s Turn-1 regen rollback bug by preserving `targetModelMsg.metadata.directorBeat` and turn history, reserving additive thinking headroom (`baseMaxTokens + thinkingBudget`), and extracting `suggestedActions` from `[[STORY_STATE:...]]` with zero extra LLM calls. |
