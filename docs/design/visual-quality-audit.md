# Space Atlas: multidisciplinary quality audit and release gate

The quality target is an editorial character-writing workspace, not a generic AI dashboard. Retain one cinematic black-hole hero on Discover; prefer quiet reading and writing surfaces, familiar controls, and a deliberate brass/ivory/ink hierarchy. Avoid default purple accents, gratuitous glow, ornamental text, and motion without purpose. User-authored artwork and alternate theme preferences are not decoration to replace.

## Design disciplines and current scope

| Discipline | What this wave changes | Next proof or refinement |
| --- | --- | --- |
| Art direction and color | Accretion Brass, ink and crimson/cyan/green semantic distinction retained; kind-aware local artwork fallback; opaque Spark surface and stronger meaningful controls | Inspect rendered focus and selection over actual bright/dark backgrounds, alternate themes, uploaded/failed images and no implicit external name requests. Audit icon size, material, depth and unnecessary repeated borders across remaining routes. |
| Typography and copy | Role-based type tokens, larger saved-chat metadata, automatic editorial transcript width, plain Discover actions/errors/copy | Verify 200% text zoom and user line spacing/font/reading-width choices, English/Vietnamese, long character names and multiline prose, with no clipping. |
| Layout, proportion and information architecture | All Discover users receive one compact cinematic introduction from first paint, preserving guest copy and both primary actions; filters still expose results without artwork | 320/390/768/1280/1440 CSS px, navigation, narrow portrait cards, stable loading and route geometry, exact session resume. Force slow and fast authentication: CLS ≤ 0.1 and no focus displacement; capture real fixture screenshots. |
| Product UX and mental model | Clear saved-storyline deletion confirmation, preserved sibling context, pending/retry feedback and guest/empty pathways | Verify exact delete target, repeated gesture lock, failure retry, focus landing, account switches, and no extra GET. Test Character/Story Studio authoring and Settings as separate user journeys. |
| Motion and feedback | Existing Scene Spark responsive motion and unified Pause/Play preserved; focused controls remain distinguishable | Test normal motion, explicit Pause and clean OS Reduce before first paint; scroll reversals, tiny screen, keyboard and touch, rapid reopen and focus restoration; no draft loss or hidden content. |
| Accessibility and interaction | Stronger functional Spark text/input/keyboard contrast; local visual marks with redundant alt labels removed; existing account settings respected | Measure actual computed contrast, reflow and hit areas, keyboard order, labels and announcements in both deployed-style clients. Contrast requirements apply to necessary cues, not decorative borders. |
| Performance and responsive media | No new runtime dependency or outside fallback request; retain existing renderer/poster/video and dimensions | Record CLS, LCP and INP in controlled fixture runs; compare stable camera and same device with/without animation; clearly separate lab observations from field data. |
| Consistency and implementation | Dedicated typography stylesheet, constant compact journey attribute, shared local artwork helper and existing theme/motion contracts | Graphify callsite inventory before integration; focused review for new file ownership, no route/data schema/privacy regression, verify both clients and preserve existing user preferences. |

## Reference set

- [W3C text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html), [focus visibility](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html): 4.5:1 ordinary text, 3:1 meaningful state/boundary cues, visible keyboard focus. Test the actual composited UI, not only tokens.
- [W3C reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) and [text spacing](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html): support the equivalent of 320 CSS px and customized reading spacing without losing functionality.
- [IBM Carbon icon guidance](https://www.carbondesignsystem.com/building-blocks/foundations/icons/guidelines): coherent optical sizing, actionable hit surfaces, semantic icon color and alignment. Use as a reference, not as a transplanted visual identity.
- [Nielsen's usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/): communicate state, reduce ambiguity, prevent accidental deletion and make recovery actionable.
- [MDN reduced motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion): keep intentional interactions functionally equivalent without unnecessary motion.
- [web.dev CLS](https://web.dev/articles/cls) and [LCP optimization](https://web.dev/articles/optimize-lcp): reserve media geometry, measure loading delays, distinguish fixture timing from real field experience.

## Release gate and evidence

Use `AGENTS.md`, current Graphify and the [existing browser handoff](atlas/README.md). Start with the exact reviewed branch and compare the same synthetic fixtures before and after. Keep source/automated test results separate from actual browser verification. Require root and frontend tests, static and native Next builds, independent review and a browser evidence sheet. Do not claim a visually accepted release without screenshots, measured focus and reflow, and guest plus signed-in journeys on both clients. No production accounts or user data are needed for these checks.
