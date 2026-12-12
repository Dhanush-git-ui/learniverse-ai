# Learniverse Design System: Editorial-Academic White & Blue

Learniverse pairs the calm authority of an academic monograph with crisp technical software ergonomics. Every view stands on pure white space, navy-slate ink, and cobalt blue primary accents.

## Colour

White surfaces and cool navy-slate inks anchored by cobalt blue (`#1D4ED8`). All body text pairings exceed WCAG AA (4.5:1 normal, 3.0:1 large).

| Role | Token / Value | Use | Contrast vs `#FFFFFF` |
|---|---|---|---|
| Primary Canvas | `paper` / `white` `#FFFFFF` | Primary page background, cards, modals | — |
| Subtle Surface | `paper-deep` `#F6F9FC` | Recessed bands, table headers, secondary wells | — |
| Active Wash | `blue-50` `#EFF6FF`, `blue-100` `#DBEAFE` | Active nav pill, focus fills, selected states | — |
| Primary Ink | `ink-950` `#0A1628`, `ink-900` `#0F1F38` | Headings, primary labels | 18.1:1 / 16.5:1 |
| Body Ink | `ink-700` `#2C3E55`, `ink-600` `#445870` | Paragraphs, descriptions, table cells | 10.9:1 / 7.3:1 |
| Muted Ink | `ink-500` `#5A6D84` | Secondary captions, timestamps, icons | 5.3:1 |
| Hairline Rules | `ink-200` `#E2E8F0`, `ink-300` `#CBD5E1` | Structural dividers, input & card borders | — |
| Cobalt Blue | `blue-700` `#1D4ED8`, `blue-800` `#16387A` | Primary actions, links, active borders, focus rings | 6.7:1 / 11.2:1 |
| Midnight Navy | `blue-950` `#0B1736` | Footer, dark contrast blocks, code surfaces | 17.4:1 |
| Semantic Status | `tick-700` `#166534`, `mark-700` `#92400E`, `redpen-700` `#991B1B` | Pass/correct, streak/warning, errors (paired with text/icon) | >= 6.3:1 |

Rules:
- Avoid purple/pink gradients, ambient hero glows, stacked blur layers, and multi-color badge noise.
- Elevate only popovers, dialogs, and featured interactive surfaces with soft offset shadows; resting cards use a crisp 1px `#E2E8F0` border.

## Typography

Strictly three Google Webfont families plus system monospace for code:

- **Fraunces** (`font-display`): Hero `h1` and prominent display titles. Tight tracking (`-0.025em`), balanced wrapping, optical sizing.
- **Bricolage Grotesque** (`font-heading`): Section headings (`h2`, `h3`), card/dialog titles, and module headers (`-0.015em`).
- **Figtree** (`font-sans`): Body prose (16px+, 65–75ch measure), navigation links, labels, controls, forms, and dashboards.
- **System Monospace** (`font-mono`): Code editors, complexity notation, roll numbers, tabular timers, and numeric telemetry.

Labels and captions stay in `Figtree` at sentence case without wide uppercase tracking.

## Shape, Motion & Accessibility

- Radii: `6px` for inputs/controls (`rounded-md`), `10px` (`rounded-lg` / `rounded-xl`) for cards and panels, `rounded-full` only for avatars and status indicators.
- Motion: `cubic-bezier(0.23, 1, 0.32, 1)` (`--ease-out`) over `120ms–200ms` for state transitions and anchored popovers (`origin-top-left`). No keyboard-trigger animations, no `transition: all`, and full `prefers-reduced-motion: reduce` fallback.
- Focus & Targets: One `2px solid #1D4ED8` `:focus-visible` outline everywhere, `overflow-x: clip` on `html` and `body`, `44px` minimum height on primary touch targets, and `>= 16px` mobile form inputs.
