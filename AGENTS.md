# AGENTS.md — Agent System & Skills Setup

## Agent skills

### Issue tracker

GitHub issues via `gh` CLI (`Kazuken123/My-C.AI-Universe`). See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical 5-role vocabulary. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`GLOSSARY.md` + `docs/adr/`). See `docs/agents/domain.md`.

### Engineering Invariants & Mindset

Anti-overconfidence, epistemic humility & production realism rules. See `.agents/rules/anti_overconfidence.md`.

### Knowledge Base (`NotebookLM` + `Graphify`)

- Primary external knowledge base: NotebookLM (`9855fc42-7c86-4519-9e68-987bb83f5575`, see `.agents/rules/notebooklm.md`).
- Mandatory file & symbol discovery index: `graphify-out/` — always locate files and symbols via Graphify instead of keyword grep or recursive file search (see `.agents/rules/graphify.md`).

### UI redesign workflow

Use the [Space Atlas design workflow](DESIGN.md#multi-agent-implementation-workflow) for shared UI changes. The [browser handoff](docs/design/atlas/README.md) covers the responsive screens and interaction checks.
