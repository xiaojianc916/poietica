import {
  INTELLIGENT_UI_CHART_TOOL,
  INTELLIGENT_UI_HTML_MAX,
  INTELLIGENT_UI_IMAGE_MAX,
  INTELLIGENT_UI_LIBRARIES,
  INTELLIGENT_UI_LIBRARY_ORIGINS,
  INTELLIGENT_UI_MODEL_STATE_MAX,
  INTELLIGENT_UI_PAGE_MAX,
  INTELLIGENT_UI_PREVIEW_TOOL,
  INTELLIGENT_UI_RAMPS,
  INTELLIGENT_UI_TOKEN_NAMES,
  INTELLIGENT_UI_TOOL,
  INTELLIGENT_UI_TWEAK_CONTROLS_MAX,
  INTELLIGENT_UI_TWEAK_GROUPS_MAX,
  INTELLIGENT_UI_TWEAK_OPTIONS_MAX,
  INTELLIGENT_UI_VIEW_STATE_MAX,
  INTELLIGENT_UI_WIDE_WIDTH,
  type IntelligentUiGuideModule,
  intelligentUiLibraryUrls,
} from '../contract'

const BUNDLED = INTELLIGENT_UI_LIBRARIES.map(
  (library) =>
    `- ${library.name} ${library.version} (global ${library.global}): <script src="${intelligentUiLibraryUrls(library)[0] ?? ''}"></script>`,
).join('\n')

const RAMP_NAMES = INTELLIGENT_UI_RAMPS.map((ramp) => `c-${ramp.name}`).join(', ')

const MIB = 1024 * 1024

const CORE_GUIDE = `# Intelligent UI

Live mini app rendered inline in your reply.

## Use / avoid
Use when seeing or touching beats reading: variants, interactive charts, explorable data, calculators, simulations,
parameter tweakers, diagrams with controls, small structured forms.
Avoid: plain text, short lists or one static table (write Markdown); one existing image file (call show_image, read
skill://show-image first); a running web page (use the built-in browser via browser.open in eval). Never start a server.

## Workflow
1. Read matching references: skill://intelligent-ui/references/<diagram|chart|mockup|interactive|art>.md (all that fit).
2. Write the html.
3. Non-trivial view: call ${INTELLIGENT_UI_PREVIEW_TOOL} with the same html/path, bare and wide; it returns a PNG
   screenshot, content height and console output. Fix and re-check. The user never sees previews.
4. Call ${INTELLIGENT_UI_TOOL} (or ${INTELLIGENT_UI_CHART_TOOL} for plain charts from numbers). The view appears on
   completion; never repeat or describe it in your reply.

## HTML and sandbox
- Inline html (<= ${INTELLIGENT_UI_HTML_MAX / 1024} KB) or a path to .html/.htm; scripts run. Local images (absolute, file:, or relative to
  cwd/the html file) in src/srcset/poster/CSS url()/style are inlined as data: URIs (<= ${INTELLIGENT_UI_IMAGE_MAX / MIB} MiB each, <= ${INTELLIGENT_UI_PAGE_MAX / MIB} MiB
  view); remote images blocked.
- Content sets height: no viewport height units (vh, svh, dvh, lvh, vb, svb, dvb, lvb, vmax, svmax, dvmax, lvmax), no
  height:100% on html/body, no full-screen layouts or position:fixed overlays.
- Network blocked except bundled libs and CDN origins (no fetch/XHR/WebSocket/remote fonts); inline data.
  localStorage is in-memory; alert/confirm/prompt and popups do nothing.
- Chat column width (~720px, may be narrower): fluid, responsive. wide: true lays out at ${INTELLIGENT_UI_WIDE_WIDTH}px and scales down
  (full-screen desktop mockups only).

## Libraries
Bundled (offline; classic <script>, no type="module"/integrity/crossorigin; use the global):
${BUNDLED}
Icons: kubai-icons two-tone, global kubai: kubai.createIcon(kubai.Trash, { size: 16 }) returns an <svg> (PascalCase names, e.g. kubai.FolderOpen, kubai.CircleCheck); kubai.replaceIcons({ icons: kubai }) replaces <i data-kubai="trash"></i>. Inherits currentColor.
Other: ${INTELLIGENT_UI_LIBRARY_ORIGINS.join(', ')} (script/link tags or ES module imports).

## Look and feel
No frame: html, body and outermost element have no background, card, border, banner title or side padding. The reply
introduces the view. Theme follows the app (<html data-theme="light|dark">). Pre-styled: text, headings, buttons,
inputs, selects, tables, code, fieldsets, progress. Use CSS vars, not hard-coded colors:
${INTELLIGENT_UI_TOKEN_NAMES.join(', ')}.
Charts: --color-chart-1..6; resolve at runtime with getComputedStyle; redraw on "poietica:theme".
Diagram color ramps (${RAMP_NAMES}) and SVG helpers: see references/diagram.md.
Layout: wide tables in overflow-x:auto; fixed px chart heights; boxed areas 16px padding + var(--radius); 12px
spacing; one accent; tabular numbers; side-by-side flex gap 24px align-items stretch, cards flex:1 min-width:0.
Zero-specificity classes (your CSS wins): iu-stack (12px), iu-row (wrap 8px), iu-grid (equal cols, --iu-min 180px),
iu-card (raised; aria-selected="true" highlights), iu-muted, iu-stat > iu-stat-label + iu-stat-value, iu-badge
(+ iu-success/iu-warning/iu-danger), iu-tabs (aria-selected="true"), iu-controls (label+control rows),
button.primary/.iu-ghost/.iu-danger, data-tooltip="text".
Craft: 4px grid (4/8/12/16/24); <=3 text levels (--color-text, --color-text-muted, one accent); 1px
var(--color-border) (2px focus ring); radii sm controls / default blocks / lg cards; no gradients/blur/glow; depth via
var(--shadow-sm) + borders; sentence case; no emoji (draw SVG); controls transition background-color .15s only,
never *; tabular-nums for data.

## Charts
Plain bar/line/area/pie/donut from numbers: call ${INTELLIGENT_UI_CHART_TOOL} (labels, series, unit). Write html only for mixed axes,
annotations, custom legend or live controls; read skill://intelligent-ui/references/chart.md.

## Bridge (window.poietica)
- send(text) sends as the user's next message; call only from a real user action (click/key/submit), never
  timers/load/loops (else the user confirms). draft(text) fills the input; open(url) opens http(s)/mailto (same rule;
  <a href> works too). theme is "light"|"dark"; "poietica:theme" fires on change.
- state / setState({ model, view }); tweak({ label, controls, onChange }).

## State
- setState({ model }): small JSON for you, e.g. { selected: "B" } (<= ${INTELLIGENT_UI_MODEL_STATE_MAX} chars); arrives with the user's next
  message in <poietica-context source="intelligent-ui">.
- setState({ view }): view-only (scroll, inputs, open tab; <= ${INTELLIGENT_UI_VIEW_STATE_MAX} chars); never sent to you.
- Pass only the half to change; null clears. poietica.state = { model, view }; read on startup and restore (the view
  can unload/rebuild; users can expand, copy as image, export standalone HTML).

## Tweak panel
Register parameters instead of drawing sliders:
  const t = poietica.tweak({ label: 'Card', controls: [
    { key: 'radius', label: 'Radius', type: 'range', min: 0, max: 24, step: 1, value: 8, unit: 'px' },
    { key: 'accent', label: 'Accent', type: 'color', value: '#3b82f6' },
    { key: 'density', label: 'Density', type: 'select', value: 'cozy', options: [{ value: 'compact', label: 'Compact' }, { value: 'cozy', label: 'Cozy' }] },
  ], onChange: render })
  render(t.values)
- onChange gets all values on change and once on startup if changed before; t.values current; t.dispose() removes group.
  Limits: ${INTELLIGENT_UI_TWEAK_GROUPS_MAX} groups/view, ${INTELLIGENT_UI_TWEAK_CONTROLS_MAX} controls/group, ${INTELLIGENT_UI_TWEAK_OPTIONS_MAX} options/select; unique labels.
- Changed values arrive next message as "tweaks" ({} = reset); do not mirror into model state.

## Recipes
Variants: iu-grid of iu-card; click sets aria-selected + setState({ model: { selected: id } }); primary "Use this one"
calls send(...). Collages: local image paths. Charts: chart tool or bundled Chart.js/D3 (CSS vars, user's language
labels, short legend, fixed px height). Diagrams: inline SVG + iu-tabs/buttons.

Do not repeat the view's content in your reply.
`

const DIAGRAM_GUIDE = `# Diagram module

## Pick the family
- how it works -> intuition (tokens, layers, buckets, packets, ball on a loss surface)
- steps / flow -> flowchart
- inside / organisation -> structural (containers in containers)
- schema / ERD -> mermaid erDiagram (not hand-placed SVG)
One family per diagram; complex topic: several diagrams with prose between, never promise more than you draw.

## Geometry
- Box text: dominant-baseline="central", y at slot centre (baseline ~4px high otherwise).
- Box width >= max(title x 8, subtitle x 7) + 24; formulas/CJK +30-50% (CJK ~13px).
- 6+ boxes: overview (<=2 arrows) + one diagram per sub-flow; 4 x 130px + 20px gaps = 580px (fits 700px viewBox);
  5 shrink/wrap/split.
- Arrows never cross boxes/labels; L path d="M x1 y1 L x1 ymid L x2 ymid L x2 y2"; labels in clear space.
- Same-kind nodes same height (44px one line, 56px title+subtitle); 10px arrowhead gap; viewBox = drawing + ~16px
  margin (clipping is the top failure).
- Cycles: HTML stepper (one panel per stage, Next wraps) or linear flow + curved return only for 1 input/1 output/no
  per-stage detail.

## Nodes and connectors
- Neutral: <g class="box"><rect .../><text class="t">Start</text></g>. Colored: <g class="node c-teal"> + rect +
  th (title), ts (subtitle). Neutral for start/end/steps; ramps for categories.
- Clickable: onclick="poietica.send('...')" or poietica.draft(...); shell gives .node hover + pointer.
- One marker per diagram:
  <defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M2 1L8 5L2 9" fill="none" stroke="context-stroke" stroke-width="1.5" stroke-linecap="round"/></marker></defs>
- Connector: <line class="arr" marker-end="url(#arrow)"/>; traversal: class edge + stroke-dasharray/dashoffset.

## Structural
Outer rx 20-24, lightest ramp fill, 0.5px stroke, label top-left inside. Regions rx 8-12, related ramp, >=20px inner
padding, 16px gaps, <=3 nesting levels; inputs/outputs outside with arrows; region: name + one short line, no
flowchart boxes inside.

## Color ramps and SVG helpers
Ramps: ${RAMP_NAMES} (c-{name} on <g>/shape). Light: 50 fill/600 stroke/800 title/600 subtitle; dark: 800/200/100/200.
Never hard-code fill on a ramp node. One ramp per category, gray neutral, 2-3 ramps/diagram;
--color-success/--color-warning/--color-danger for status. Shell helpers: .t (14px), .ts (12px muted), .th (14px
title), .arr, .box rect, .leader (dashed).

## ERD
mermaid from esm.sh: theme base, fontFamily var(--font-sans), fontSize 13px, render into a div; keep the init block
intact for layout measurement.
`

const CHART_GUIDE = `# Chart module

For plain bar/horizontal bar/line/area/pie/donut from numbers, call ${INTELLIGENT_UI_CHART_TOOL} instead.
Form: bar=categories, line=trend, area=volume, pie/donut=part-of-whole (<=6 slices), stacked=composition over time;
>12 vertical bars -> horizontal or line.

## Hand-written Chart.js
Load the bundled Chart.js URL (core skill) with a classic script tag; use global Chart in a plain script.
- Canvas in a div with position:relative and explicit px height; responsive:true, maintainAspectRatio:false; never
  CSS-height the canvas. Horizontal bars: wrapper height >= items x 40 + 80.
- Canvas cannot read CSS vars: getComputedStyle, pass real colors, redraw on "poietica:theme".
- Heavy default legend: build a small HTML legend (10px squares); values next to category names.
- Dense axes: ticks.autoSkip false, maxRotation 45 when every label must show.
- Numbers: sign before currency, no trailing .0, thousands separators >10000, unit suffix; pad bubble/scatter ~10%.
- Headline number: iu-stat row above; no card wrapper. Numbers in markup or a script literal (fetch blocked);
  adjustable charts: tweak group + redraw in onChange.
`

const MOCKUP_GUIDE = `# Mockup module

For forms, settings pages, dashboards, pricing tables, chat cards.
- No outer card, banner or page padding; the view sits on the chat background.
- Use pre-styled elements (button, input, select, textarea, table, fieldset, hr); do not restyle font-size, weight,
  color or line-height.
- Group with iu-card; side-by-side variants in iu-grid with align-items stretch.
- Every control has a real label; buttons are verbs ("Save changes", not "OK"); placeholder is not a label.
- No position:fixed modals: wrap in a div (min-height 360px, background rgba(0,0,0,.35), display flex, dialog centred)
  as the faux viewport.
- Collect choices: on submit setState({ model: { ... } }), optionally send a one-line summary. Never build sign-in
  forms (password, code, API key, card); tell the user to sign in in the browser.
- Density: 12px related rows, 24px sections, 16px card padding, 32-40px primary button row.
`

const INTERACTIVE_GUIDE = `# Interactive module

For steppers, sliders, sort animations and state machines.
- Controls: Next + Reset always; Auto-play/pause + speed select when >=5 steps; one row, gap 8px, primary first.
- Narration: one line under the visualization for the current step (cross-fade .15s); thin progress bar above (step N of M).
- Chrome transitions background-color only, no scale transforms. Content motion cubic-bezier(.2,0,0,1); found/success
  cubic-bezier(.175,.885,.32,1.275).
- Choreograph steps (~500ms): move pointer (transform .4s) -> 150ms -> highlight -> 150ms -> reveal comparison -> fade
  eliminated regions to .35 opacity. Active cell: background var(--color-accent), color var(--color-accent-text),
  box-shadow 0 0 0 3px color-mix(in srgb, var(--color-accent) 25%, transparent).
- Swaps move; never swap text instantly. Edge traversal: stroke-dasharray + staggered transition-delay.
- Wrap motion in @media (prefers-reduced-motion: no-preference).
- Persist progress with setState({ view: { step } }); model state holds what the user concluded, not where they are.
- Slider-driven calculation: flash dependent numbers in the accent color for .3s.
`

const ART_GUIDE = `# Art module

For illustration and generative art (sunset, pattern, poster, metaphor).
- Fill the canvas; art is dense where a diagram is sparse.
- SVG with viewBox, layered opaque shapes, organic paths, circles/ellipses; texture from repetition (hatching, dots,
  concentric lines), never raster effects.
- Both themes: explicit fills on root shapes + html[data-theme=dark] rules, or c-{ramp} classes.
- Radial symmetry: repeat <g transform="rotate(angle 200 200)">; generative: seeded pseudo-random in script.
- No text unless a poster (sentence case, generous letter spacing). At most one slow ambient motion.
`

const MODULE_GUIDES: Readonly<Record<IntelligentUiGuideModule, string>> = {
  diagram: DIAGRAM_GUIDE,
  chart: CHART_GUIDE,
  mockup: MOCKUP_GUIDE,
  interactive: INTERACTIVE_GUIDE,
  art: ART_GUIDE,
}

export function intelligentUiGuideBody(): string {
  return CORE_GUIDE
}

export function intelligentUiGuideModules(): Readonly<Record<IntelligentUiGuideModule, string>> {
  return MODULE_GUIDES
}
