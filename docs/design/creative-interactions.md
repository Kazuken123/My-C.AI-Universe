# Creative interactions for Space Atlas

Start with [the design system and ownership table](../../DESIGN.md), the latest milestones in [PROGRESS](../../PROGRESS.md) and the [browser handoff](atlas/README.md). Use Graphify to trace the current component, session or draft owner, route helpers and tests. Verify selectors on a rendered fixture. Keep one writer per shared file.

## Interaction designer brief

Pick one moment when a writer loses their place. Show what they are trying to find, what the product already knows and which action disappears. Sketch three approaches including a still version. Draw the first frame, interruption and destination on phone and desktop. Specify which element keeps focus, which data survives reversal and what happens during retry. Hand the route owner one testable choice and a reason for rejecting the others.

Use the [design bundle inheritance map](inheritance-map.md) to locate existing tokens and component variants before styling. Use the existing Manrope controls, Newsreader headings, mono metadata and theme tokens. Reserve the galaxy for Discover. In conversation, a reader should be able to stay on the same line. Use the shared motion preference, local CSS and browser primitives first. Require measured benefit before adding a package.

## Decision record and queue

The January 2027 proposals are external review notes. Gemini Neon’s `mycai-creative-antigravity-inline-result.txt` suggests a single interruptible Spark and a hysteresis band. Its DOM sketches are hypotheses. Astra’s `mycai-creative-codex-critic-result.txt` traces the shared frontend at `bde6468` and proposes expanding existing Saved groups.

- **Scene Spark.** On Discover, the existing trigger travels from beside the mode switch into the mobile header after the switch clears it. Keep Home, menu and settings reachable. Reverse after 16 px of return travel. Narrow phones stay centered. Pause travel during use, including an interruption mid-flight. Respect the separate floating chat opener and private Studio route marker. Never serialize Studio text.
- **Saved.** One action reveals the raw storylines under the portrait, a second follows an exact session link. The line connects siblings. Current identifies the Resume target even when older. Preserve raw order, group order, account boundaries and promotion on deletion. Opening the list makes no request.
- **Next 1 · Follow the Speaker.** Associate a story passage with its cast member only where identity is unambiguous. Test repeated names, long transcripts and reading position.
- **Next 2 · Studio Preview Return.** Jump to a live preview and back to the exact field, caret and unsaved text. Check mobile keyboard dismissal and failed saves.
- **Next 3 · Filter Eclipse.** CharacterCatalog already removes the hero for active filters. Only revisit if fixtures show a remaining problem, such as losing the shelf on clearing search.

## Reference desk

Study continuity in [Motion layout](https://motion.dev/docs/react-layout-animations) and restraint in [Apple Motion](https://developer.apple.com/design/human-interface-guidelines/motion). Consider [Chrome scroll timelines](https://developer.chrome.com/docs/css-ui/scroll-driven-animations) for continuous cues. Keep discrete focus locks in the existing controller. Check [web.dev animation performance](https://web.dev/articles/animations-guide) when profiling transforms and opacity. Compare keyboard and state behavior with [Radix Collapsible](https://www.radix-ui.com/primitives/docs/components/collapsible) and the [WAI disclosure pattern](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/).

## Skill routing

| Work | Skill |
| --- | --- |
| Explore alternate layouts or motion concepts | Gemini Frontend Design, using `DESIGN.md` and rendered references |
| Critique and refine an implemented interaction | Impeccable critique, layout, animate and audit, with Frontend Design Direction, Design System and Make Interfaces Feel Better |
| Verify keyboard, touch, focus and cross-client behavior | Accessibility, a11y-debugging and verification-loop / browser e2e checks |
| Let the user manipulate a preview | UI Canvas only when the user asks for an interactive preview |

## Review rubric

Score each dimension from 1 (unsupported) to 5 (demonstrated on both clients). Require at least 4 each and 21 total.

| Dimension | Evidence |
| --- | --- |
| Writing benefit | A counted action saved or a specific loss of context prevented |
| Visual continuity | Recognizable origin and destination, stable reading position and no clipped actions |
| Access | Keyboard, touch, focus return, IME, overlays, safe area and short viewport |
| Motion | Reversal and interruption samples, matching geometry under saved Pause and clean OS Reduce |
| Integrity | Exact routes, no extra reads, stale account, loading, empty, error and retry fixtures |

Block on any privacy, draft, route, focus or session regression. Capture fictional data only on Next web and Express export at 320, 390, 430, tablet and desktop widths. Record browser, motion setting, counts and untested cases. Keep local samples outside Git. Require independent review before merge or deployment.
