# Design system: "fill"

The day fills up as you eat. The top of the diary is a vessel, and colour rises
in it from the bottom, so the answer is seen before it is read. Everything else
gets out of the way.

It lives in `app/src/styles.css`, `app/src/today.js` (the vessel) and
`app/src/icons.js`.

## Rules

1. **One thing large per screen.** Today: what is left. A food: its calories.
   Insights: what was eaten. You: days in a row. The rest is 16px or smaller.
2. **Fold, do not remove.** Water, exercise, steps, weight, fasting, notes and
   closing the day sit under one line, *More*, which reports what is in use.
   Every nutrient sits under *Every nutrient*. Nothing was cut to look simple.
3. **One colour, one meaning.** Yellow means "this much": the vessel, a bar, a
   filled glass, the button that adds. It is never decoration, and never text,
   because yellow on white cannot be read. Past the goal the vessel turns orange.
4. **No boxes.** No cards, no borders round things. Space separates; a hairline
   only divides rows of the same kind.
5. **Words before icons.** An icon appears only where a word would not fit: the
   camera, close, back.
6. **Three places, one input.** Today, Insights, You, and "What did you eat?".

## Colour

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `--paper` | `#ffffff` | `#000000` | The page |
| `--surface` | `#ffffff` | `#111113` | Sheets |
| `--surface-2` | `#f3f3f1` | `#1c1c1f` | Fields and quiet buttons |
| `--ink` | `#0a0a0a` | `#f5f5f4` | Text, main buttons |
| `--ink-2`, `--ink-3` | greys | greys | Labels; at least 4.5:1, held by `contrast.test.js` |
| `--pop` | `#ffd21f` | same | How much |
| `--over` | `#ff6a45` | same | Past the goal |
| `--alert` | `#c22d12` | `#ff8a6b` | Errors, removal |

Charts use yellow, ink and two greys (`--m-*`), and always name their parts in
words beside them, so no reading depends on telling the greys apart.

## The vessel

`hero()` in `today.js` draws the same face twice: once in the page's ink, once in
dark ink on yellow, uncovered from the bottom by `clip-path`. That is how a figure
stays readable where the colour crosses it, in either theme. The second copy is
`inert` and hidden from screen readers. The figure is sized to the width of the
screen from its number of digits. The level animates from where it last stood;
`prefers-reduced-motion` turns that off.

## Type

Instrument Sans for everything, self-hosted and precached. Tight tracking on large
sizes, tabular figures throughout.

## Icons

`app/src/icons.js` is the only place an icon path lives. One geometry: 24-unit
box, 1.6 stroke, round caps, no fill, `currentColor` throughout — so an icon
inherits the colour of whatever it sits beside and both themes come free.

The app previously used emoji, which meant the operating system drew the chrome
in whatever style it liked: a full-colour cartoon plate next to a grey hairline
label, different on a Pixel and an iPhone, and untouchable by the theme.

Static markup declares icons by name — `<span class="i" data-icon="camera">` —
and `hydrateIcons()` draws them on load. This is load-bearing: `index.html` used
to inline its own copies of the paths, and the two sets promptly drifted, so
four redrawn icons kept rendering their old shapes.

## Quality floor

- Every interactive element has a visible focus ring: `2px solid var(--ink)`
  at `2px` offset, on `:focus-visible` only.
- `@media (prefers-reduced-motion: reduce)` collapses every animation and
  transition to `0.01ms`.
- No screen scrolls horizontally at 320px, checked by comparing
  `documentElement.scrollWidth` against `innerWidth` rather than by eye.
- Wide content scrolls inside its own container, never the page body. The
  nutrient table has four columns of names and figures that cannot fit a 320px
  screen; wrapped in `.table-scroll` it scrolls within its card, where before it
  dragged the whole page sideways and silently clipped the `%` column.
- Copy is written, not templated: real sentences, active voice, no emoji as a
  section marker, and no label that says less than the thing it labels
  ("Finish today", not "Complete this entry").
