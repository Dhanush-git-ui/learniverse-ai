# Learniverse design system: the study notebook

Learniverse should feel like a good engineering notebook: paper, graphite, one
pen, a highlighter and a red pen for corrections. Not a SaaS template. Every rule
below exists to keep it that way.

## Colour

Five inks on paper. Stock Tailwind names still work: `tailwind.config.ts` maps
each old family onto one of the inks, so `slate-600` renders as `ink-600` and
`blue-700` as `pen-700`.

| Ink | Tailwind names | Use it for | Never for |
|---|---|---|---|
| `paper` `#F3F0E7`, `paper-card` `#FFFDF8` | `white` is `paper-card` | Page and card backgrounds | |
| `ink` (graphite) | `slate`, `gray`, `zinc`, `neutral`, `stone`, `black` | Text, rules, primary buttons | |
| `pen` (fountain-pen blue) | `blue`, `indigo`, `sky`, `violet`, `purple` | Links, focus ring, selected states | Decoration |
| `mark` (highlighter) | `amber`, `yellow`, `orange` | "You are here": active nav item, current step, selection | Body text (too light) |
| `tick` (pencil green) | `emerald`, `green`, `teal`, `lime` | Correct, passed, done | |
| `redpen` | `rose`, `red`, `pink` | Mistakes, destructive actions, margin notes | Links |

Contrast, measured against `paper-card` (AA needs 4.5 for body text):

| Shade | ink | pen | tick | mark | redpen |
|---|---|---|---|---|---|
| 500 | 5.4 | 6.2 | 5.2 | 3.1 | 4.5 |
| 600 | 7.6 | 8.5 | 7.1 | 5.1 | 6.1 |
| 700 | 10.8 | 10.7 | 9.4 | 6.4 | 8.1 |

Body text uses 600 or darker. `ink-400` and `mark-500` and lighter are for
icons, borders and fills only.

No gradients and no coloured glows. A gradient is a sign nobody chose a colour.

## Type

- **IBM Plex Sans Condensed** (`font-display`): every `h1` to `h3`. Big, tight
  (`tracking-[-0.025em]`), `font-semibold`.
- **IBM Plex Sans** (`font-sans`): everything else.
- **IBM Plex Mono** (`font-mono`, `.label-mono`): code, numbers that line up,
  and drafting labels such as `FIG. 01`, `§ 02`, `TOPIC 03 · DSA`.
- **Caveat** (`font-hand`): margin notes in red pen, at most one per screen.

Page headers follow one pattern: a `.label-mono` kicker, a display heading, a
short lead paragraph, and a 2px ink rule underneath.

## Shape and depth

- Corners: `rounded-md` (5px) for controls, `rounded-xl` (8px) for cards and
  figures. Nothing rounder than 14px except avatars and dots.
- Cards are paper on paper: a 1px `ink-300` border and almost no shadow.
- Primary actions are ink "keys" (`.btn-primary`, `.btn-ghost`) with a hard
  offset shadow that collapses when pressed. Use one primary per view.
- Figures and visualisers sit on graph paper (`.paper-grid`).

## Motion

- Easing: `ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`) for things entering or
  responding to input. Durations: 60 to 200ms for interaction, up to 650ms for
  one-off drawing (edges of the syllabus graph, the highlighter under the hero).
- Pressable things scale to 0.97 (`.press`, every `<Button>`).
- Menus grow from the trigger (`origin-top-left`), never from the centre.
- Hover styles only apply on devices that can hover (`hoverOnlyWhenSupported`).
- `prefers-reduced-motion` removes movement and loops; state still changes.

## Accessibility

- One focus style everywhere: a 2px `pen-600` outline, keyboard only.
- Inputs are at least 16px on phones, so iOS does not zoom.
- Tap targets are at least 40px; primary buttons are 44px.
- The syllabus graph is keyboard-operable: every node is a focusable link, and
  the caption announces what it builds on (`aria-live`).

## Copy

Plain, specific, and true. No numbers that are not measured, no "revolutionise",
no slogans. Say what the thing does: "Ten numbers, at most four looks."
