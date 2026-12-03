# MIDI_Comp — Single Play/Stop Toggle & Composer Dock Model Picker

Date: 2026-12-02
Status: Approved (Option A — ComposerDock Header Bar)

## Intent and Why

- Consolidate the top transport's separate `Play` and `Stop` buttons into a single Play/Stop toggle button, reducing transport clutter and matching the existing Spacebar play/stop toggle behavior.
- Move the AI `Model` selector (and conditional custom OpenRouter model ID input) plus the `lastUsage` readout from the top toolbar into the bottom `ComposerDock` header bar so model changes happen right where prompts are composed and refined, leaving `Toolbar` Tier 2 focused purely on musical session settings (`Bars`, `Key`, `Genre`, `Swing`).

## Goals, Non-Goals, and Anti-Goals

- **Goals:**
  - Replace the two Play/Stop buttons in `Toolbar` with one toggle button (`Play` when stopped, `Stop` when playing; disabled only when stopped with no tracks).
  - Move the `Model` selector, conditional custom OpenRouter model ID input, and `lastUsage` telemetry pill to the `ComposerDock` header bar so they remain visible and fixed across both **Add Layer** and **Refine** modes.
  - Preserve `.mc-select` styling (`appearance: base-select` + fallback chevron), existing accessible labels (`Model`, `Custom OpenRouter model ID`, `aria-live="polite"`), `useLoopStore` persistence, and test coverage.
- **Non-Goals:** No backend, audio engine, store state shape, or Channel Rack changes.
- **Anti-Goals:** Do not hide the model picker in Refine mode; do not drop custom model entry or `lastUsage` telemetry; do not break the Spacebar shortcut or empty-rack play guard.

## Constraints

- React 19 + TypeScript + Tailwind CSS v4 (`frontend/src/style.css`) + `lucide-react`.
- Existing unit and integration test suite (`Toolbar.test.tsx`, `ComposerDock.test.tsx`, `App.test.tsx`) updated to reflect the unified button and relocated model/usage controls.

## Approaches

- **Option A — ComposerDock header bar (Chosen):** Place `Model` (plus conditional custom model input) and `lastUsage` on the right side (`ml-auto`) of the `ComposerDock` caption bar (`AI — ADD LAYER` / `AI — REFINE: <name>`). Keeps model selection visible and stationary across Add Layer and Refine modes without crowding the prompt form row.
- **Option B — Inline in prompt form row (Rejected):** Crowds the Add Layer row (`Instrument`, `Reference .mid`, `Part Prompt`, `Generate Part`) and shifts or hides the picker when switching to Refine mode.

## Design Details & Calls Made

- **Single Play/Stop button (`Toolbar.tsx` & `App.tsx`):**
  - Replace `onPlay` and `onStop` props on `Toolbar` with `onTogglePlay(): void`, wired to `handleTogglePlay` in `App.tsx`.
  - Render one `<button type="button">` in the transport deck:
    - `disabled={!isPlaying && !hasTracks}`
    - Shows `<Square />` + `Stop` when `isPlaying` is `true`, and `<Play />` + `Play` when `isPlaying` is `false`.
- **Relocated Model Picker & Usage Pill (`ComposerDock.tsx`, `Toolbar.tsx`, `App.tsx`):**
  - Move `CUSTOM_MODEL_OPTION`, `models`, `selectedModel`, `customModel`, `lastUsage`, `onSelectModel`, and `onCustomModelChange` from `Toolbar` to `ComposerDock`.
  - In `ComposerDock`'s caption bar, keep `＋ back to ADD LAYER` immediately beside the `AI — REFINE: <name>` title (in Refine mode) and place `Model` select (`#model-select`), conditional `#custom-model-input`, and `lastUsage` pill in a right-aligned (`ml-auto`) group so the model picker does not shift horizontally when toggling modes.
  - Style the `#model-select` trigger in `ComposerDock` using `.mc-select` + `.mc-select-chevron` so it shares the same dark studio picker UI from `style.css`.
