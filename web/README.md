# Theia — Dedicated Web Layer (`web/`)

This directory isolates **browser-only** code so the native mobile app (`mobile/`) stays clean and untouched:

- `voiceAudioWeb.ts` — Browser Web Audio API (`getUserMedia`, 16 kHz Int16 PCM capture + gapless scheduled playback + barge-in interrupt) powering **Live Voice** on Web.
- `styles.css` — Smooth editorial hover lifts, button transitions, accessible `:focus-visible` rings, breathing keyframes, and thin scrollbars (honoring `prefers-reduced-motion`).
- `WebMotion.ts` — Pure web CSS motion class helpers (`hoverLift`, `fadeIn`, `breathe`, `button`) decoupled from `mobile/node_modules`.
- `theme.ts` — **Sanzo Wada** *A Dictionary of Color Combinations* **Combination #156** palette tokens mapped to the **60 / 30 / 10 rule**.

Imported by `mobile/` via Metro `watchFolders` and the `@web/*` TypeScript path alias.
