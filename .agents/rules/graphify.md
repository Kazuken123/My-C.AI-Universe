---
trigger: always_on
description: Mandatory Graphify-only file and symbol discovery rule. Always read and query graphify-out/ to locate files instead of keyword grep or recursive file search.
---

## Graphify-Only File & Symbol Discovery

This repository maintains a local AST knowledge graph at `graphify-out/`. **Always resolve files, symbols, modules, routes, and dependencies through Graphify — never search for files or keywords like a normal AI agent.**

### Mandatory Discovery Workflow (Every File Lookup)
1. **Query Graphify first**: Run `graphify query "<symbol, route, feature, or filename>"` (CLI; raise `--budget <N>` or pass `--context call` if truncated) or `query_graph` (MCP) to retrieve exact `[src=<path> loc=L<line>]` file locations.
2. **Trace neighbors, paths, and impact via Graphify**:
   - `graphify explain "<node>"` / `get_node` — inspect a symbol's defining file, neighbors, and callers.
   - `graphify path "<A>" "<B>"` / `shortest_path` — trace cross-file call/import paths.
   - `graphify affected "<node>"` — find files and symbols impacted by a change.
3. **Use Graphify indexes for file/module lookup**:
   - Read `graphify-out/manifest.json` to look up indexed file paths directly.
   - Read `graphify-out/GRAPH_REPORT.md` (Community Hubs) for module-level navigation, or `graphify-out/wiki/index.md` if present.
4. **Open exact files**: Once Graphify returns the `src=` path (and `loc=`), go straight to `read_file` on that exact file and line range.

### Prohibited Search Habits
- **Do NOT use keyword/text search** (`grep`, `rg`, `git grep`, `Select-String`, `grep_search`, `findstr`) to locate files, functions, or references in the codebase.
- **Do NOT use recursive file/directory discovery** (`find`, `find_by_name`, `Get-ChildItem -Recurse`, `dir /s`, `ls -R`, `git ls-files`) or speculative folder browsing to find files.

### Staleness & Unindexed-Asset Gate
- If `graphify-out/GRAPH_REPORT.md` is behind `git rev-parse HEAD` and an expected recent file is missing, run `graphify update .` first and re-query Graphify.
- Only after querying Graphify (`graphify query` + checking `graphify-out/manifest.json` / `GRAPH_REPORT.md`) confirms a target is an unindexed asset (e.g., `.css`, static/config/binary files listed under `Unclassified` in `GRAPH_REPORT.md`, or a newly created untracked file) may you inspect that specific known path directly — never fall back to repo-wide keyword grepping or recursive directory scans.

### Keep Graphify Fresh
- After creating, renaming, moving, or modifying code files in a session, run `graphify update .` (AST-only, zero API cost) so Graphify stays accurate for all subsequent file lookups.
