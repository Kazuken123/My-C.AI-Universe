# Space Atlas

My C.AI Universe is a character-writing workspace. Discover puts the cast within reach of the opening scene. Active conversations prioritize the transcript and composer. The default theme keeps its persisted key `higgsfield`. Alternate themes retain their own tokens.

## Visual system

| Role | Default |
| --- | --- |
| Canvas and reading surface | Untinted graphite `#121212` and `#1b1b1b`, elevated `#242424` |
| Text and actions | Neutral-white `#f0f0f0` and tidal jade `#8bd3c2` (on-accent `#102521`) |
| Type | Manrope for controls, Newsreader for editorial headings, JetBrains Mono for metadata |
| Accretion disk | Asymmetric amber-white emission around a dark central shadow |

Missing or failed authored artwork uses a local, deterministic character, story or persona mark; user-selected images remain unchanged. The default theme uses a solid jade text selection with graphite foreground, not a translucent selection over arbitrary backgrounds.

The single semantic color role table is [`atlas-palette.css`](nextjs-frontend/styles/atlas-palette.css). The jade accent belongs to primary actions, focus/selection and interactive status only, not page backgrounds; neutral surfaces provide elevation and preserve the artwork’s color. Decorative borders are low contrast, while necessary controls use `--border-control`. Keep semantic success/warning/danger distinct. The role-table contrast floor on hover surfaces is 4.83:1 for muted text, 8.00:1 for accent text, 3.94:1 for control boundaries and 9.32:1 for on-accent text. Validate actual composited controls separately. References: [Linear’s elevation model](https://linear.app/now/how-we-redesigned-the-linear-ui), [Apple’s dark-mode guidance](https://developer.apple.com/design/human-interface-guidelines/dark-mode), [WCAG 2.2](https://www.w3.org/TR/wcag/).

Discover pairs the search and portrait shelf with a guest entry point and an authenticated link to the latest conversation. The compact Discover hero has the same geometry from first paint across guest, pending authentication and signed-in states; the layout never waits on account hydration to shrink. Filtering moves the artwork out of the way. Scene Spark opens an editable draft. The shelf supports swipe, arrow keys, Home and End. A left-side legibility scrim separates Discover headline copy from the accretion arch, and atmospheric waypoints stay clear of foreground titles. Character Studio prioritizes core Identity, Opening Scene, and Live Preview before optional AI/Wiki quick-start generators.

Both Discover modes use `atlas-discovery-shell` for inherited full-available-width navigation, command/search/action slots and directory gutters. Story retains its own featured artwork and world grid; neither mode receives a second centered width cap. Changing mode, sidebar state, density or account state must not move the common command rail or the directory horizontal anchors. Verify both modes at 320, 390, 430, 768, 1280, 1440 and 2048px, with both desktop sidebar states; measure actual bounds and overflow, not screenshots alone. The Story Lobby inherits the same browse-detail gutters but retains the normal sidebar boundary. Allow nested grid tracks, inputs, authored captions and summary values to shrink and wrap rather than masking page overflow. At narrow widths, only the Play as shelf has its own horizontal scroll; the page remains readable at 320px and at 200% zoom. The mobile command order is mode switch, search, then actions to match keyboard order. The [editorial hierarchy reference](https://dribbble.com/shots/27249655-Minimal-Editorial-Landing-Page-UI-Dark-Modern-Web-Design) informs structure and legibility, not artwork copying.

## Runtime and states

Login → Discover keeps the real outgoing account form readable until the router commits. The incoming warm hero is visible immediately, with a single short inherited panel settle and no cold-entry stagger restart. The retained decorative sky is never a workspace overlay; navigation does not wait for animation assets. The search rail stays stationary and hit-testable. Catalog hydration and filter changes use local state and roster/card motion, not a full-document native View Transition, because its snapshot freezes unrelated controls. Existing Pause/Reduce preferences bypass the handoff animation.

The black hole fills the right side of Discover. An ivory sheet of gas crosses its shadow diagonally. Light from the far side rises into a broad upper arch and returns as a dimmer arc below. The supplied galaxy photograph sits at the far left, with gentle rotation around its main nucleus that keeps the companion in view. A cool crescent lights the foreground planet. See [the Discover comparison](docs/design/atlas/discover-comparison.webp) and [the film team's lensing reference](https://arxiv.org/pdf/1502.03808#page=28).

`nextjs-frontend/lib/scene/motion-preference.js` is the single motion controller across the web app (`ambient_motion_disabled` storage key, `data-orbit-motion="running"|"paused"` on `<html>`). A synchronous pre-paint head script in `nextjs-frontend/app/layout.tsx` applies `data-orbit-motion` before first paint so cold loads and reloads under saved Pause or clean OS `prefers-reduced-motion: reduce` do not flash nonessential animations. Explicit saved Play/Pause overrides the OS preference. `nextjs-frontend/styles/atlas-motion.css` and `nextjs-frontend/lib/scene/orbit-motion.js` stop nonessential transitions, entrance keyframes, route-transition slides, ambient sheen loops, and animated carousel jumps (`Home`/`End`/arrows) when paused while preserving content visibility, keyboard focus rings, scrolling, open/close behavior, and functional feedback. When WebGL is unavailable or slow, a still appears immediately and a muted loop plays frames from the same shader; `AmbientMotionCanvas` freezes a clean static frame when paused. The renderer and video suspend playback offscreen and in hidden tabs. Use placeholders shaped like the eventual portrait, conversation, saved row or editor. Keep a user's text during failed operations and provide a retry at the failed region.

Run navigation, motion-policy, and renderer tests, and verify the real page in ordinary motion, saved in-app Pause with OS normal, and clean-profile OS Reduce across desktop and mobile.

## Multi-agent implementation workflow

The [multidisciplinary quality audit and release gate](docs/design/visual-quality-audit.md) records the visual, typography, layout, UX, accessibility, motion and performance lanes.

Use the [GitHub tracking issue](https://github.com/Kazuken123/My-C.AI-Universe/issues/2) for dependencies and acceptance. Work from the same design and fixture data on both clients.

| Owner | Code and handoff |
| --- | --- |
| Interaction designer | Read the [creative brief and review rubric](docs/design/creative-interactions.md) and [browser handoff](docs/design/atlas/README.md). Trace the writing task through Graphify, storyboard interruptions and hand both motion states to the route owner. |
| Integration | Shared shell, tokens, motion policy, Studio, personas and account. Registers route styles and runs the final cross-client checks. |
| Graphics | Renderer, posters, scene stylesheet and fixed-camera lens-on/off proof. Hands off focal placement and fallback selectors to Discover. |
| Discover | Hero, roster, search, session resume and portrait loading states. Owns both route implementations and the Discover stylesheet. |
| Conversations | Reader, saved sessions, composer, drawers and route-specific skeletons. Owns both route implementations and the chat stylesheet. |

1. Capture the guest and signed-in flows with controlled characters and two saved scenes for the same character. Assign one writer to each shared asset.
2. Agree on selectors, focal positions and session-link contracts. Implement separate journeys concurrently. Run the relevant route checks before handoff.
3. Review desktop and mobile stills plus keyboard and retry behavior in a browser. Use a fixed camera and sky for lens comparisons. Record the renderer and device with performance measurements.
4. Integrate each route with its companion client and run the root and Next checks. Review any theme-specific or authenticated limitation explicitly.

The earlier [Orbit concept](docs/design/orbit-stitch-preview.jpg) is retained as a historical visual reference. The browser implementation is the current design handoff.
