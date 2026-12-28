import {
  INTELLIGENT_UI_CHART_TOOL,
  INTELLIGENT_UI_GUIDE_MODULES,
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

const RAMP_ROWS = INTELLIGENT_UI_RAMPS.map((ramp) => {
  const [s50, s100, s200, s600, s800] = ramp.stops
  return `| c-${ramp.name} | ${s50} | ${s100} | ${s200} | ${s600} | ${s800} |`
}).join('\n')

const MIB = 1024 * 1024

export const INTELLIGENT_UI_GUIDE = `# intelligent_ui guide

An intelligent_ui view is a live mini app rendered inline in your reply. Use it when seeing or touching something beats
reading about it: design variants side by side, interactive charts, explorable data, calculators, simulations,
parameter tweakers, diagrams with controls, or a small form that collects structured choices.
When data has a trend or comparison, use a chart or diagram instead of a table dump.
Do not use it for plain text, short lists or a single static table: write Markdown instead.
To show a real running web page (a dev server, a deployed site), use the built-in browser (browser.open in eval).
To show one existing image file to the user, call show_image with its path; the image appears in the conversation at
that point without entering your context. An image to post, send or use elsewhere is a .png file path, not an
intelligent_ui view. Never start a server for an intelligent_ui view.

## Loading detail
This is the core guide. Call intelligent_ui_guide again with modules to load the detail for what you are about to build:
- diagram: flowcharts, structural and illustrative diagrams in SVG
- chart: charts from numbers, and hand-written Chart.js when the chart tool is not enough
- mockup: product surfaces, forms and dashboards
- interactive: steppers, sliders and animated explainers
- art: illustration and generative art
Pick every module that fits; sections stack and the later one wins on conflicts.

## Check before showing
For any non-trivial view, call ${INTELLIGENT_UI_PREVIEW_TOOL} first with the same html or path, bare and wide. It renders
offscreen with the same sandbox, theme, base styles and bundled libraries, and returns a PNG screenshot you can inspect,
the measured content height and console output (including page errors). The user never sees a preview. Fix what the
screenshot or console shows, re-check, then call ${INTELLIGENT_UI_TOOL}. Do not describe the screenshot to the user.

## Writing the html
- Pass inline html or a path to an .html/.htm file. Inline HTML is a full document or a fragment, up to
  ${INTELLIGENT_UI_HTML_MAX / 1024} KB. Scripts run.
- Local images are embedded automatically: use absolute paths, file: URLs, or paths relative to the working directory
  (or to the HTML file when passing path) in src, srcset, poster, CSS url() and style attributes. Each image must be a
  real image up to ${INTELLIGENT_UI_IMAGE_MAX / MIB} MiB; the view after inlining is up to ${INTELLIGENT_UI_PAGE_MAX / MIB} MiB.
  The app inlines them as data: URIs, so they keep working if the files move. Remote image URLs are blocked; use data:
  URIs or local images.
- Let content set the height. Viewport-relative height units (vh, svh, dvh, lvh, vb, svb, dvb, lvb, vmax, svmax, dvmax,
  lvmax) are rejected, and height:100% on html/body makes the view grow forever.
- The view appears once, when the call completes, as a block of your reply. While you write it the user only sees a
  quiet placeholder, so nothing depends on the markup order; keep <style> first and <script> last anyway.
  A later call does not update an earlier view; it shows a new one.

## Libraries
These are bundled with the app and load instantly, even offline. Use exactly these URLs with a classic script tag
(no type="module", no integrity or crossorigin attributes), and use the global they define:
${BUNDLED}
Other libraries load from ${INTELLIGENT_UI_LIBRARY_ORIGINS.join(', ')} (script/link tags or ES module imports).

## Environment
- Everything else on the network is blocked: fetch, XHR, WebSocket, remote images and fonts. Inline your data; use data:
  URLs, local image paths or inline SVG for images.
- localStorage works but is in-memory for this view only. alert/confirm/prompt and popups do nothing.
- Width is the chat column (about 720px, may be narrower): make layouts responsive, never assume a fixed width.
  Exception: wide: true lays the view out at ${INTELLIGENT_UI_WIDE_WIDTH}px and scales it down to fit (the user can expand it
  to full size). Use it only for full-screen desktop app mockups.
- Height follows the content automatically. Do not use 100vh, height:100%, full-screen layouts or position:fixed
  overlays; the view has no viewport of its own to fill.
- The user can expand the view, copy it as an image and export it as a standalone HTML file; it is rebuilt from its
  state each time, so keep everything that matters in poietica.state (see below).

## Look and feel
The view sits directly on the chat background with no frame. Leave html, body and the outermost element with no
background color, no outer card, border, banner title or side padding; this wins over any page background rule.
Your reply already introduces the view. The theme follows the app (<html data-theme="light|dark">).
Body text, headings, buttons, inputs, selects, tables, code, fieldsets and progress bars are pre-styled to match the app.
Use these CSS variables instead of hard-coded colors so both themes work:
${INTELLIGENT_UI_TOKEN_NAMES.join(', ')}.
For charts, use --color-chart-1 to --color-chart-6 for series, read variables at runtime:
  const css = getComputedStyle(document.documentElement); const accent = css.getPropertyValue('--color-accent').trim()
and redraw on the "poietica:theme" event.

Layout:
- Use fluid widths; wrap wide tables in an overflow-x:auto div. Give charts fixed pixel heights.
- A box that needs its own background gets 16px padding and var(--radius) corners.
- Use 12px spacing steps; keep one accent color and tabular numbers for data.
- Side-by-side comparison is welcome: flex with gap 24px and align-items stretch so cards share a height; each card
  takes flex:1 and min-width:0.

Layout and component classes (all optional, zero specificity, so your own CSS always wins):
- iu-stack: vertical flow with a 12px gap. iu-row: horizontal, wrapping, centered, 8px gap.
- iu-grid: responsive grid of equal columns (set --iu-min on it to change the 180px minimum column width).
- iu-card: a raised surface with border and padding; add aria-selected="true" to highlight the chosen one.
- iu-muted: secondary text. iu-stat > iu-stat-label + iu-stat-value: a big number with a caption.
- iu-badge: a small pill; combine with iu-success / iu-warning / iu-danger.
- iu-tabs: a row of buttons acting as tabs; mark the active one with aria-selected="true".
- iu-controls: a two-column grid of <label> + control rows for parameter panels.
- Buttons: class "primary" for the main action, "iu-ghost" for a quiet one, "iu-danger" for destructive ones.
- data-tooltip="text" on any element shows a tooltip on hover and focus.

Craft rules that decide whether it looks native:
- Spacing on a 4px grid: 4, 8, 12, 16, 24. Never 5, 7 or 15.
- At most three text levels: var(--color-text), var(--color-text-muted) and one accent. No other text colors.
- Structural borders are 1px solid var(--color-border). 2px only for a focus ring.
- One radius family: var(--radius-sm) for controls, var(--radius) for blocks, var(--radius-lg) for cards.
- No gradients, blur, glow or neon. Depth comes from var(--shadow-sm) and borders.
- Sentence case for every label and heading. No emoji in the markup; draw a shape or inline SVG instead.
- Motion: controls transition background-color .15s only; the visualization itself may animate richer (interactive
  module). Never put a transition on *.
- Numbers in data views use font-variant-numeric: tabular-nums.

## Color ramps for diagrams
Nine ramps, five stops each: 50 / 100 / 200 / 600 / 800. Put class c-{name} on a <g> or on a shape and the shell
paints it: light mode uses the 50 fill, 600 stroke, 800 title and 600 subtitle; dark mode switches to 800 fill, 200
stroke, 100 title, 200 subtitle by itself. Never hard-code a fill on a node that carries a ramp class.

| Class | 50 | 100 | 200 | 600 | 800 |
| --- | --- | --- | --- | --- | --- |
${RAMP_ROWS}

Assign color by meaning, not sequence: one ramp per category, gray for neutral structure, two or three ramps per
diagram instead of six. Use --color-success / --color-warning / --color-danger for status. Helpers the shell already
styles: svg .t (14px text), svg .ts (12px muted text), svg .th (14px title), svg .arr (connector), svg .box rect
(neutral node), svg .leader (dashed guide line).

## Charts
For a straightforward bar, line, area, pie or donut chart from numbers, call ${INTELLIGENT_UI_CHART_TOOL}: give it
labels, series and a unit and it draws a themed Chart.js chart in one call. Write the html yourself only when the chart
needs mixed axes, annotations, a custom legend or live controls; the chart module of this guide has the Chart.js rules.

## Bridge (window.poietica)
- poietica.send(text): sends text to you as the user's next message. Call it directly from a click, key or submit handler
  (for example a "Use variant B" button). Calls that do not follow a real user action are turned into a confirmation the
  user has to accept, so never call it from timers, load handlers or loops. Values typed into password fields are
  replaced with dots before they leave the view.
- poietica.draft(text): puts text into the user's input box without sending (same rule as send).
- poietica.open(url): opens an http(s) or mailto link in the browser (same rule as send). Plain <a href> links work too.
- poietica.theme is "light" or "dark"; window fires a "poietica:theme" event when it changes.
- poietica.state and poietica.setState({ model, view }): see below.
- poietica.tweak({ label, controls, onChange }): see "Tweak panel".

## State: let the view tell you what the user did
- poietica.setState({ model }) records a small JSON value meant for you, for example
  { selected: "B", density: "compact" }. You receive the latest value together with the user's next message, inside a
  <poietica-context source="intelligent-ui"> block, so a view does not need to send a message just to report choices.
  Keep it short and self-explanatory (at most ${INTELLIGENT_UI_MODEL_STATE_MAX} characters of JSON).
- poietica.setState({ view }) records data only the view itself reads back (scroll position, input values, open tab;
  at most ${INTELLIGENT_UI_VIEW_STATE_MAX} characters of JSON). You never see it.
- Pass only the half you want to change; the other half is kept. Pass null to clear a half.
- poietica.state is { model, view } as last saved. Read it on startup and restore the UI from it: the view can be
  unloaded when it scrolls far away or when the conversation is reopened, and is rebuilt from this state.

## Tweak panel
For views whose point is adjusting a few parameters (colors, sizes, density, a toggle), register them instead of drawing
your own sliders. The app shows them as native controls in a panel next to the view and keeps the values:
  const t = poietica.tweak({ label: 'Card', controls: [
    { key: 'radius', label: 'Corner radius', type: 'range', min: 0, max: 24, step: 1, value: 8, unit: 'px' },
    { key: 'accent', label: 'Accent', type: 'color', value: '#3b82f6' },
    { key: 'shadow', label: 'Shadow', type: 'toggle', value: true },
    { key: 'density', label: 'Density', type: 'select', value: 'cozy',
      options: [{ value: 'compact', label: 'Compact' }, { value: 'cozy', label: 'Cozy' }] },
  ], onChange: (values) => render(values) })
  render(t.values)
- onChange receives all values of the group, on every change and once on startup if the user changed them earlier.
  t.values is the current values; t.dispose() removes the group.
- Up to ${INTELLIGENT_UI_TWEAK_GROUPS_MAX} groups per view, ${INTELLIGENT_UI_TWEAK_CONTROLS_MAX} controls per group, ${INTELLIGENT_UI_TWEAK_OPTIONS_MAX} options per select.
  Labels must be unique per view.
- Values the user changed reach you with their next message (as "tweaks"; {} means they were all reset to the
  defaults), so do not mirror them into model state.

## Recipes
- Choosing between variants: render each variant in an iu-card inside an iu-grid; on click set aria-selected, call
  setState({ model: { selected: id } }) and offer a primary "Use this one" button that calls poietica.send(...).
- Parameter tweaker: poietica.tweak for the parameters, the view itself is the live preview.
- Charts: ${INTELLIGENT_UI_CHART_TOOL} for the plain cases; bundled Chart.js or D3 for custom ones, colors from the CSS
  variables and chart palette, axis labels in the user's language, a short legend, fixed pixel height.
- Diagrams: inline SVG with currentColor and the CSS variables; add controls (iu-tabs, buttons) to switch views.
- Image collages: reference local image paths; they are embedded automatically and work in the final view.

The view appears as soon as intelligent_ui returns: do not repeat its content in your reply.
`

const DIAGRAM_GUIDE = `# Diagram module

## Pick the family by intent
Reference diagrams document: the user wants a map to point at. A flowchart shows steps and branches; a structural
diagram shows things inside other things.
Intuition diagrams explain: the user wants to feel how it works, so draw the mechanism as a spatial metaphor instead
of a box chart. "How does X work" with no further qualification means an intuition diagram; "what are the steps" means
a flowchart; "the architecture" means structural.
Route on the verb, not the noun:
- how it actually works -> illustrative (tokens, layers, buckets, packets, a ball on a loss surface)
- the steps / the flow -> flowchart
- what is inside / how it is organised -> structural (containers inside containers)
- the schema / the ERD -> mermaid erDiagram, not hand-placed SVG
Do not mix families in one diagram. For a complex topic use several diagrams with a sentence of prose between them, and
never promise more diagrams than you draw.

## Geometry that does not break
- Every text in a box needs dominant-baseline="central" and y at the centre of the slot it sits in; plain SVG treats y
  as the baseline and the glyph body lands about 4px too high.
- Box width from the longest label: max(title chars x 8, subtitle chars x 7) + 24, as a minimum. Formulas, subscripts
  and CJK glyphs are wider: add 30-50%, or count a CJK character as 13px.
- Count the nouns before you place them. If the request lists six or more boxes, draw an overview with the boxes and at
  most two arrows, then one diagram per interesting sub-flow. Tier packing: 4 boxes of 130px with 20px gaps need
  580px and fit a 700px viewBox; 5 boxes must shrink, wrap to two rows, or split.
- An arrow must not cross any box or label. If the straight line would, route around it with an L-shaped path:
  d="M x1 y1 L x1 ymid L x2 ymid L x2 y2". Put arrow labels in clear space, never on the midpoint of a line.
- Keep nodes of the same kind the same height: 44px for a single line, 56px for title plus subtitle. Leave a 10px gap
  between the arrowhead and the box edge. Make the viewBox only as large as the drawing plus about 16px of breathing
  room; content clipped at the edge is the most common failure.
- Cycles are not rings. For the Krebs cycle, the event loop, GC or TCP retransmit, build an HTML stepper with one panel
  per stage and a Next that wraps; draw a linear flow with a curved return path only when there is one input, one
  output and no per-stage detail. A feedback loop inside a linear flow gets a small return glyph and a caption, not an
  arrow crossing the layout.

## Nodes and connectors
Neutral node: <g class="box"><rect .../><text class="t">Start</text></g>. Colored node: <g class="node c-teal"> with
rect plus text classes th (title) and ts (subtitle). Neutral for start, end and generic steps; ramps for categories.
Make a node that leads somewhere clickable: onclick="poietica.send('Explain the attention heads')" (or poietica.draft
for a softer suggestion). The shell already gives .node a hover state and a pointer cursor.
Define one arrow marker per diagram:
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M2 1L8 5L2 9" fill="none" stroke="context-stroke" stroke-width="1.5" stroke-linecap="round"/>
    </marker>
  </defs>
Connectors: <line class="arr" marker-end="url(#arrow)"/>. For traversal animation use class edge plus
stroke-dasharray and stroke-dashoffset.

## Structural diagrams
Outer container: rounded rect rx 20-24, lightest ramp fill, 0.5px stroke, label at top-left inside. Inner regions: rx
8-12, a related ramp. Minimum 20px padding inside every container, 16px gap between regions, at most three nesting
levels. External inputs and outputs sit outside the container with an arrow pointing in or out. Put the region name and
one short line of what happens there inside a region; do not nest flowchart boxes inside regions.

## ERD
A schema table is a text-layout problem; hand-placed SVG fails on it. Use mermaid from esm.sh with theme base,
fontFamily var(--font-sans) and fontSize 13px, render into a div, and keep the init block intact because those values
are used for layout measurement.
`

const CHART_GUIDE = `# Chart module

## Pick the form
A bar chart compares categories; a line shows a trend over time; an area adds volume under that trend; a pie or donut
shows one part-of-whole snapshot and works up to about six slices; a stacked bar shows composition over time. More than
twelve categories on a vertical bar chart means horizontal bars or a line. All of these are ${INTELLIGENT_UI_CHART_TOOL}
inputs, so reach for the tool first.

## Hand-written Chart.js
Bundled, so load exactly the bundled URL with a classic script tag and use the global Chart in a plain script that
follows it; the shell rewrites the URL to the embedded copy and the chart then works offline too.
  <script src="the bundled Chart.js URL from the core guide"></script>
  <script> ... new Chart(canvas, config) ... </script>
Rules:
- Wrap every canvas in a div with position:relative and an explicit pixel height; set responsive:true and
  maintainAspectRatio:false; never set a CSS height on the canvas element itself.
- Horizontal bars need a wrapper height of at least items x 40 + 80.
- Canvas cannot read CSS variables. Resolve them at runtime with getComputedStyle and pass real colors, then redraw on
  the "poietica:theme" event.
- Turn the default legend off and build a small HTML legend with 10px squares when the default looks heavy; for
  categorical data put the value next to the name.
- autoSkip silently hides labels on dense axes; set ticks.autoSkip false and maxRotation 45 when every label must show.
- Format numbers for humans: sign before the currency symbol, no trailing .0, thousands separators above 10000, the
  unit as a suffix. Pad the scale about 10% beyond the data range for bubble and scatter charts so points are not
  clipped.
- A headline number belongs in an iu-stat row above the chart; the chart itself needs no card wrapper.

## Data that keeps working
Keep the numbers in the markup or in a small script literal; the sandbox blocks fetch. If the user should be able to
change the chart, register a tweak group (range or select) and redraw in onChange.
`

const MOCKUP_GUIDE = `# Mockup module

A mockup shows a product surface: a form, a settings page, a dashboard, a pricing table, a chat card.
- The view sits on the chat background with no outer card, no banner and no page padding.
- Use the pre-styled elements (button, input, select, textarea, table, fieldset, hr) so the mockup matches the app. Do not
  restyle their font-size, weight, color or line-height.
- Group content with iu-card; lay variants side by side in iu-grid with align-items stretch so comparison cards share a
  height even when one has less content.
- Every control gets a real label; buttons are verbs ("Save changes", not "OK"). Placeholder text is not a label.
- A modal or overlay mockup cannot use position:fixed. Wrap the whole scene in a div with min-height 360px, background
  rgba(0,0,0,.35), display flex and the dialog centred inside it; that container is the faux viewport and contributes
  the height.
- A form that collects choices can report them: on submit call poietica.setState({ model: { ... } }) and optionally
  poietica.send with a one-line summary. Never build a sign-in form: no password, verification code, API key or card
  field. When a real site needs a login, say so and let the user sign in in the browser.
- Density: 12px between related rows, 24px between sections, 16px inner padding in cards, 32-40px for the primary
  button row.
`

const INTERACTIVE_GUIDE = `# Interactive module

Interactive views explain by letting the user move through states: a stepper, a slider, a sort animation, a state
machine.
- Controls: Next and Reset always; add Auto-play/pause and a speed select when there are five or more steps. One row,
  gap 8px, primary action first.
- Narration: one line under the visualization describing the current step, cross-faded over .15s when the text changes.
- Progress: a thin bar above the visualization showing step N of M.
- Animation belongs to the content, not the chrome: controls transition background-color only, no scale transforms.
  Use cubic-bezier(.2,0,0,1) for motion and cubic-bezier(.175,.885,.32,1.275) for a found or success moment.
- Choreograph each step instead of jumping: move the pointer (transform .4s), then 150ms later change the highlight,
  then 150ms later reveal the comparison, then fade eliminated regions to .35 opacity. About 500ms per step.
  Highlighting an active cell: background var(--color-accent), color var(--color-accent-text), plus a soft
  box-shadow of color-mix(in srgb, var(--color-accent) 25%, transparent).
- Swaps move; never swap text content instantly. Edge traversal draws with stroke-dasharray and lights nodes with
  staggered transition-delay.
- Wrap all motion in @media (prefers-reduced-motion: no-preference).
- Persist progress with poietica.setState({ view: { step } }) so the view resumes after it is unloaded; keep model
  state for what the user concluded, not where they are.
- When a slider drives a calculation, flash the dependent numbers in the accent color for .3s so the causal link is
  visible.
`

const ART_GUIDE = `# Art module

Illustration and generative art: a sunset, a pattern, a poster, a metaphor for an idea.
- Fill the canvas. Art should feel dense where a diagram is sparse.
- SVG with a viewBox, layered opaque shapes, organic paths, circles and ellipses; build texture from repetition
  (hatching, dots, concentric lines), never from raster effects.
- Color is free here, but both themes exist: give root shapes explicit fills and add a html[data-theme=dark] rule for
  the dark variant, or lean on the c-{ramp} classes.
- Geometric patterns: repeat a <g transform="rotate(angle 200 200)"> group for radial symmetry, or drive a seeded
  pseudo-random generator in script for generative pieces.
- Keep text out unless the request is a poster; then sentence case and generous letter spacing.
- Do not animate the whole canvas; one slow ambient motion at most.
`

const MODULE_GUIDES: Readonly<Record<IntelligentUiGuideModule, string>> = {
  diagram: DIAGRAM_GUIDE,
  chart: CHART_GUIDE,
  mockup: MOCKUP_GUIDE,
  interactive: INTERACTIVE_GUIDE,
  art: ART_GUIDE,
}

export function guideText(modules: readonly IntelligentUiGuideModule[]): string {
  const wanted = new Set(modules)
  const parts = [INTELLIGENT_UI_GUIDE]
  for (const module of INTELLIGENT_UI_GUIDE_MODULES) {
    if (wanted.has(module)) parts.push(MODULE_GUIDES[module])
  }
  return parts.join('\n\n')
}
