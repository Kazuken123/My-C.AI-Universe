## Summary

<!-- Describe what this pull request changes and why. -->

## Related Issues

<!-- Link related issues, e.g. Closes #123 -->

## Affected Areas

- [ ] Backend / Shared / Server (`backend/`, `shared/`, `server.js`, `scripts/`, `tests/`)
- [ ] Frontend (`nextjs-frontend/`)
- [ ] Gemini Relay (`gemini-relay/` — Vercel relay; does not trigger Render deploy)
- [ ] Memory Service (`memory-service/`)
- [ ] Documentation / Notebooks / Governance (`docs/`, `notebooks/`, `.agents/`, `*.md`, `.gitignore`, `.github/` templates)

## Verification

Check the commands you ran locally (see [`docs/CI.md`](../docs/CI.md)):

- [ ] `npm run check` (JavaScript syntax + architecture layer boundaries)
- [ ] `npm run lint` (ESLint across backend, shared, scripts, and `gemini-relay`)
- [ ] `npm test` (isolated unit, API, and hermetic E2E suites)
- [ ] `npm --prefix gemini-relay run check && npm --prefix gemini-relay test` (if `gemini-relay/` changed)
- [ ] `npm --prefix nextjs-frontend test && npm --prefix nextjs-frontend run lint && npm --prefix nextjs-frontend run typecheck` (if `nextjs-frontend/` or `shared/` changed)
- [ ] `npm --prefix nextjs-frontend run build:app && npm --prefix nextjs-frontend run build` (if `nextjs-frontend/` or `shared/` changed)

## Deployment & Reviewer Notes

<!-- Note any environment variables, migrations, or whether a Render production deploy is expected on merge to `main`. -->
