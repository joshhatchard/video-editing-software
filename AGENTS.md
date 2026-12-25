# Cutroom — rules for every agent working here

Desktop video editor for short vertical reels (9:16 first), with an AI editor that cuts, captions and assembles footage.
Electron + electron-vite + React 19 + TypeScript + Tailwind 4 + zustand/immer + zod. See docs/ARCHITECTURE.md and docs/WORKSTREAMS.md.

## Commands

- `npm run dev` — run the app
- `npm test` — unit tests (Vitest). `npm run typecheck`, `npm run lint`, `npm run format:check`
- `npm run test:e2e` — Electron smoke test (on Linux: `xvfb-run -a npx playwright test` after `npm run build`)
- `npm run fixtures` — generate test media into fixtures/generated (ffmpeg test patterns; speech if `say`/espeak-ng exists)

## Contracts (do not drift)

- `src/shared/schema/**` is the data contract (zod). `src/shared/ipc.ts` is the main↔renderer contract.
  Changing either needs a small separate PR titled `contract: …`, reviewed by the lead, before code that uses it.
- Every project change goes through `applyEditList` (src/shared/engine). The AI and the UI share that path and its undo.
- Times are seconds (float). Timeline time vs source time: see src/shared/schema/common.ts. Snap to frames with `snapToFrame`.
- Preview and export draw frames with the same `drawFrame()` (src/renderer/src/compositor). Never fork the drawing code for export.
- The renderer reaches Node only through `window.api` (lint enforces it).

## Working rules

- Stay inside the files your workstream owns (docs/WORKSTREAMS.md). If you need something elsewhere, ask in your PR.
- Branch `ws<N>/<topic>`, open a PR to main, never force-push, never merge someone else's PR.
- Every PR: tests for new logic, `npm run typecheck && npm run lint && npm test` green, before/after notes.
- Widely used packages only; note the licence in the PR. No paid API calls in code paths that run by default or in tests.
- AI in tests is always the mock adapter (`CUTROOM_AI=mock`). Never call real Claude/Codex from tests or CI.
- Use only media you generate (scripts/make-fixtures.mjs). No downloaded clips, music or fonts with unclear licences.
- Original name and look. Don't copy CapCut's (or anyone's) branding, icons, assets or layout pixel-for-pixel.
