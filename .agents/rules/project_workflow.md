---
trigger: always_on
description: Core workflow rules for My C.AI Universe: Git sync, PROGRESS.md updates, graphify & NotebookLM sync, and test verification.
---

# 🚀 My C.AI Universe — Mandatory Project Workflow Rules

Whenever working on this codebase in any session, you **MUST ALWAYS** follow these steps before concluding any task:

---

### 1. 🔄 Always Push Changes to GitHub
- After finishing work (bug fix, new feature, UI tweak, or documentation update), stage all modified files:
  ```bash
  git add <files>
  git commit -m "<type>: <concise description>"
  git push origin main
  ```
- **Strict Rule**: Never commit `.env`, SQLite binaries (`.sqlite`), private tokens, or user-uploaded media files to Git. The database is hosted entirely on **Turso Cloud**, and GitHub must only hold application code.

---

### 2. 📈 Always Update `PROGRESS.md`
- Maintain [`PROGRESS.md`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/PROGRESS.md) as the persistent, living source of truth for the project.
- For every completed task:
  - Record the version / milestone, what changed, the root cause (if debugging), and the architectural rationale.
  - Update any status changes in the backlog or infrastructure reference.

---

### 3. 🕸️ Always Update Graphify Knowledge Graph
- After editing code files (`.js`, `.html`, `.css`), keep the AST knowledge graph up to date:
  ```bash
  graphify update .
  ```
- Always resolve files, symbols, and relationships through `graphify-out/` instead of keyword grep or recursive file search (see `.agents/rules/graphify.md`).

---

### 4. 📓 Always Sync NotebookLM Knowledge Base
- After modifying or updating any code files, features, tests, docs, or configurations in this session, regenerate the Markdown packs and update changed sources in NotebookLM (`9855fc42-7c86-4519-9e68-987bb83f5575`):
  ```bash
  npm run notebook:pack
  ```
- Then replace any pack marked `UPDATED` (`changed: true` in `.notebooklm-packs/manifest.json`) in the NotebookLM notebook via `notebooklm-mcp` (`source_delete` + `source_add`), keeping `graphify-out/GRAPH_REPORT.md` and `.agents/rules/graphify.md` synced inside NotebookLM as well.

---

### 5. 🧪 Always Verify with the Automated Test Suite
- Run the full end-to-end API & security test suite before pushing:
  ```bash
  npm test
  ```
- All 21+ automated tests must pass with exit code 0. Never push code that breaks existing tests.

---

### 6. 🏛️ Architectural & LLM Invariant Rules
- **Database Mutations**: Simple turn updates (swiping takes, editing, pinning) **must** use `ChatSessionRepository.updateMessageFields()` for 1ms single-row updates. Never invoke `.save(session)` for simple take swiping.
- **Optimistic UI**: Message variant switching (`<-` / `->`) must update the DOM in-place immediately (0ms latency) and debounce database sync (`queueVariantSync`, 250ms).
- **Gemini Safety Settings**: Always maintain `safetySettings: BLOCK_NONE` in `GeminiProvider` to prevent false-positive `PROHIBITED_CONTENT` blocks on creative roleplay.
- **Prompt Isolation**: Internal system directives (`[...]`, `[Scene Continuation Directive]`, etc.) must never be echoed or leaked in character speech or fallback handlers.

---

### 7. 🎨 Mandatory Visual Design & Frontend Parity Standards
- **Pixel-for-Pixel Fidelity**: When porting or redesigning UI into modern frameworks (Next.js, React, Vue), never substitute tailored brand CSS with generic AI default styling or boilerplate component kits.
- **Brand Assets & Typography**: Always preserve the original branding marks (`favicon.svg`), typography systems (`Cabinet Grotesk`, `Satoshi`, `JetBrains Mono`), and tactile design tokens (`base.css`, `dashboard.css`, `double-bezel` chassis).
- **Reject Generic AI Slop**: Never insert placeholder banners (*"Next.js App Router Active"*), delete split hero compositions, or downgrade asymmetrical bento grids to plain uniform card lists.
- **Rule Verification**: Before declaring frontend tasks complete, visually and structurally verify against the unified Space Atlas reference implementation (`nextjs-frontend/app/(discover)/page.tsx` and `nextjs-frontend/styles/`) to ensure 100% aesthetic and layout parity.

---

### 8. ⚖️ Evidence-Based Auditing & Bounded Execution
- **Optimize for Verified Outcomes**: Every autonomous task must have an explicit success condition, an objective evidence requirement, a bounded execution policy, and an authorized stopping condition (see [`.agents/rules/evidence_based_audit.md`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/.agents/rules/evidence_based_audit.md)).
- **Consult Audit History**: Before conducting any audit or security review, check [`docs/audit-history.md`](file:///c:/Users/giuag/OneDrive/Documents/My%20C.AI%20Universe/docs/audit-history.md). Do not reopen resolved findings or re-flag dismissed hypotheses without new reproducible evidence. Zero confirmed findings is a valid, successful audit result.
