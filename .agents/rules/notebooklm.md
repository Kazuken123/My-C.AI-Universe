---
trigger: always_on
description: NotebookLM MCP knowledge base rules for My C.AI Universe: query project docs/code first and keep packs synced.
---

# 📓 NotebookLM Project Knowledge Base (`notebooklm-mcp`)

This repository uses a dedicated NotebookLM notebook as its persistent external codebase and architecture knowledge base (alongside local `graphify-out/` AST graphs).

- **Notebook Title**: `My C.AI Universe — Codebase & Docs`
- **Notebook ID**: `9855fc42-7c86-4519-9e68-987bb83f5575`
- **URL**: `https://notebook.google.com/notebook/9855fc42-7c86-4519-9e68-987bb83f5575`

## 1. Query NotebookLM First for Architecture, History & Cross-Module Context
- Before doing broad multi-file reads for architecture questions, historical decisions (`PROGRESS.md`, `docs/audit-history.md`), or cross-module flows, query this notebook with `notebook_query` (`notebook_id: "9855fc42-7c86-4519-9e68-987bb83f5575"`).
- Keep using local `graphify` (`graphify query "<topic>"`, `graphify-out/`) for exact AST symbol relationships, and verify exact line-level code via `read_file` before editing.

## 2. Always Sync Changed Packs After Code or Doc Edits
- After modifying code, tests, rules, or docs in a session:
  1. Run `npm run notebook:pack` to regenerate `.notebooklm-packs/*.md` and `manifest.json` (`changed: true` marks modified packs).
  2. Check `notebook_get` on `9855fc42-7c86-4519-9e68-987bb83f5575` and replace only the outdated/changed pack sources (`source_delete` with `confirm: true` on the stale source ID, then `source_add` with `source_type: "file"`, `wait: true` for the updated `.md` pack).
- Never commit `.notebooklm-packs/` to Git (it is gitignored and blocked by `.agents/hooks/pre-commit-gate.mjs`).
