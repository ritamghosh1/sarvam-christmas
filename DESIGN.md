---
name: "Sanzo Wada #156 — Theia Editorial"
description: "Warm 60-30-10 editorial design system for Theia, inspired by Sanzo Wada's A Dictionary of Color Combinations (#156)."
---

## Overview

Hearth is a calm, tactile, editorial light-mode design system inspired by fine book pages, margin annotations, and Letterboxd. It pairs generous whitespace and crisp hairline borders with warm paper surfaces, expressive serif typography, and focused deep-teal and terracotta accents—eliminating visual clutter, generic chat bubbles, and gradients.

## Colors

The palette follows **Sanzo Wada Combination #156** using the **60 / 30 / 10 rule**:
- **60% Dominant:** Ivory Buff (`#F6EFE2`) canvas & Porcelain Ivory (`#FFFDF8`) elevated cards.
- **30% Secondary:** Deep Slate Green (`#183834` / `#122B28`), Warm Parchment (`#EAE1D1`), and Slate Ink (`#1A2422`).
- **10% Accent:** Burnt Sienna (`#C24B27`) for live voice/highlights and Sanzo Ochre (`#D4A148`) for ratings, streaks, and verified badges.

```yaml
colors:
  primary: "#183834"
  on-primary: "#FFFDF8"
  primary-soft: "#DCE8E4"
  on-primary-soft: "#122B28"
  secondary: "#D4A148"
  on-secondary: "#1A2422"
  tertiary: "#8E627E"
  on-tertiary: "#FFFDF8"
  terracotta: "#C24B27"
  on-terracotta: "#FFFFFF"
  terracotta-soft: "#F8E8E1"
  on-terracotta-soft: "#7E2D14"
  background: "#F6EFE2"
  on-background: "#1A2422"
  surface: "#FFFDF8"
  on-surface: "#1A2422"
  surface-2: "#EAE1D1"
  on-surface-2: "#1A2422"
  ink: "#1A2422"
  ink-2: "#5B5952"
  muted: "#6E6B63"
  line: "#D8CFC0"
  inverse: "#122B28"
  on-inverse: "#FFFDF8"
  success: "#217B44"
  on-success: "#FFFFFF"
  success-soft: "#E6F2EB"
  on-success-soft: "#16522E"
  warning: "#B07408"
  on-warning: "#1A2422"
  danger: "#B83D35"
  on-danger: "#FFFFFF"
```

## Typography

Margin uses a three-font editorial hierarchy: **Fraunces** for book titles, prompts, and review prose; **DM Sans** for clean UI controls, navigation, and note bodies; and **JetBrains Mono** for chapter badges (`CH. 4`), timestamps, and inline source chips (`[Ch. 2]`).

```yaml
typography:
  display-lg:
    fontFamily: "Fraunces"
    fontSize: 36px
    fontWeight: 500
    lineHeight: 42px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Fraunces"
    fontSize: 28px
    fontWeight: 500
    lineHeight: 34px
    letterSpacing: -0.4px
  headline-lg:
    fontFamily: "Fraunces"
    fontSize: 26px
    fontWeight: 500
    lineHeight: 32px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Fraunces"
    fontSize: 22px
    fontWeight: 500
    lineHeight: 28px
    letterSpacing: -0.2px
  headline-sm:
    fontFamily: "Fraunces"
    fontSize: 18px
    fontWeight: 500
    lineHeight: 24px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Fraunces"
    fontSize: 16px
    fontWeight: 500
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Fraunces"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 26px
    letterSpacing: 0px
  body-md:
    fontFamily: "DM Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0px
  body-sm:
    fontFamily: "DM Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 19px
    letterSpacing: 0px
  label-lg:
    fontFamily: "DM Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.2px
  label-md:
    fontFamily: "DM Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.3px
  label-sm:
    fontFamily: "DM Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.4px
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.6px
```

## Layout & Spacing

Mobile-first single-column layout (`393px` viewport width) with generous `16px`–`20px` horizontal page gutters and clear vertical rhythm on a strict `4px` / `8px` grid. Thumb-zone controls sit in sticky bottom bars with `1px` top hairline dividers.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 20px
  section: 24px
  page-margin: 16px
```

## Elevation & Depth

Hearth relies on crisp `1px` hairline borders (`#DFD9D0`) and subtle tonal surface contrast (`#FAF4EB` canvas → `#FFFDF9` card → `#F2ECE1` inset parchment) rather than heavy drop shadows. Feature cards and bottom sheets use a gentle, diffused ambient shadow (`0 4px 16px rgba(23, 39, 38, 0.06)`). No backdrop blur or glassmorphism.

## Shapes

Tactile, bookish geometry: `16px` (`lg`) radius for primary cards and bottom sheets, `12px` (`md`) for buttons and thumbnails, `8px` (`DEFAULT`) for nested inset panels, and `9999px` (`full`) for pills, chapter chips, and circular voice controls.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Interactions feel immediate and unhurried. State transitions settle in `120ms`; sheets and overlays enter smoothly in `240ms` with a decelerating curve.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Warm, literary, observant, and concise. Never robotic or hype-driven.
- **Capitalisation:** Sentence case for prompts, questions, and body copy; uppercase monospace for chapter/tag badges (`CH. 4`, `THEORY`, `QUOTE`).
- **Terminology:** "Thought" or "Voice note" for captured entries; "Stage Review" for pre-draft curation; "Shelf" for library.
- **Numbers & dates:** Tabular numerals for timestamps, note counts, and audio durations (`0:18 / 0:42`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
