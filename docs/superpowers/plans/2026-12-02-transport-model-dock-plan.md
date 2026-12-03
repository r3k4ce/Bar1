# Single Play/Stop Toggle & Composer Dock Model Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Consolidate the toolbar's Play/Stop buttons into a single toggle button and move the AI model picker, custom model input, and last-usage pill into the `ComposerDock` header bar.

**Architecture:** Replace `onPlay`/`onStop` on `Toolbar` with `onTogglePlay` wired to `App`'s existing `handleTogglePlay`, and relocate `CUSTOM_MODEL_OPTION`, model selection props, and `lastUsage` rendering from `Toolbar` into `ComposerDock`'s caption bar so they remain fixed and visible in both Add Layer and Refine modes.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, `lucide-react`, Vitest + Testing Library.

**Spec:** [docs/superpowers/specs/2026-12-02-transport-model-dock-design.md](docs/superpowers/specs/2026-12-02-transport-model-dock-design.md)

## Global Constraints

- Single Play/Stop button in `Toolbar`: shows `Play` when stopped (`disabled` when `!hasTracks`), shows `Stop` when playing (`enabled` whenever `isPlaying` is true).
- `Model` selector (`id="model-select"`, `aria-label="Model"`), conditional custom OpenRouter model ID input (`id="custom-model-input"`, label `"Custom OpenRouter model ID"`), and `lastUsage` readout (`aria-live="polite"`) live in `ComposerDock`'s caption bar and stay visible in both Add Layer and Refine modes.
- Keep `.mc-select` + `appearance-none` + `.mc-select-chevron` markup on `#model-select`, `useLoopStore` persistence, and the Spacebar play/stop shortcut intact.
- No backend, audio engine, store state shape, or Channel Rack changes.

## Review Focus

1. Play/Stop button remains enabled when `isPlaying` is true even if `hasTracks` changes, and stays disabled when `!isPlaying && !hasTracks`.
2. Switching `ComposerDock` between Add Layer and Refine modes keeps `#model-select`, `#custom-model-input`, and `lastUsage` visible and functional without hiding or colliding with `＋ back to ADD LAYER`.
3. Selecting `CUSTOM_MODEL_OPTION` (`"__custom__"`) renders `#custom-model-input` and propagates `onCustomModelChange`; choosing a preset model hides `#custom-model-input`.
4. `lastUsage` renders `jev_deterministic`, `jev_assisted_llm`, and `llm` routing variants, omitting cost when `cost_usd` is `null`.
5. `App` integration still toggles playback via both button click and Spacebar, and passes `effectiveModel` (including custom model fallback) to generation/refinement requests.

---

### Task 1: Relocate Model Picker and Usage Pill into `ComposerDock`

**Files:**
- Modify: `frontend/src/components/ComposerDock.tsx`
- Test: `frontend/src/components/ComposerDock.test.tsx`

**Interfaces:**
- Produces:
  - `export const CUSTOM_MODEL_OPTION = "__custom__";` in `frontend/src/components/ComposerDock.tsx`
  - Extended `ComposerDockProps` adding `models: ModelOption[]`, `selectedModel: string`, `customModel: string`, `lastUsage: UsageStats | null`, `onSelectModel(model: string): void`, `onCustomModelChange(model: string): void`

- [ ] **Step 1: Write failing tests in `frontend/src/components/ComposerDock.test.tsx`**

Update `makeProps` with default `models`, `selectedModel: "deepseek/deepseek-v4.1-flash"`, `customModel: ""`, `lastUsage: null`, `onSelectModel: vi.fn()`, `onCustomModelChange: vi.fn()`, and add tests for:
- Rendering `#model-select` (`aria-label="Model"`), `.mc-select` + `appearance-none`, changing selection calling `onSelectModel`, and remaining visible in both Add Layer and Refine modes (alongside `＋ back to ADD LAYER`).
- Rendering `#custom-model-input` (`"Custom OpenRouter model ID"`) only when `selectedModel === "__custom__"` and calling `onCustomModelChange`.
- Rendering `lastUsage` pill (`aria-live="polite"`) for `jev_deterministic`, `jev_assisted_llm`, and `llm` (with and without `cost_usd`).

- [ ] **Step 2: Run `ComposerDock` tests to verify they fail**

Run: `npm run test -- src/components/ComposerDock.test.tsx` (in `frontend/`)
Expected: FAIL (new props and controls not yet implemented in `ComposerDock.tsx`).

- [ ] **Step 3: Implement model picker and `lastUsage` pill in `frontend/src/components/ComposerDock.tsx`**

- Export `CUSTOM_MODEL_OPTION = "__custom__"` and extend `ComposerDockProps` with `models`, `selectedModel`, `customModel`, `lastUsage`, `onSelectModel`, `onCustomModelChange`.
- Compute `selectedModelTitle` from `models`, `selectedModel`, and `customModel`.
- In the caption bar:
  - Keep the green dot and `<h2>` on the left, and render `＋ back to ADD LAYER` immediately after `<h2>` when `selectedTrack` is set (without `ml-auto`).
  - Add an `ml-auto flex flex-wrap items-center gap-2` container on the right containing:
    - `<label htmlFor="model-select">` (`"Model"`) + `.mc-select` `<select id="model-select" name="model" aria-label="Model" ...>` with `<Sparkles />` leading icon, `<ChevronDown className="mc-select-chevron ..." />`, mapped `models` options, and `<option value={CUSTOM_MODEL_OPTION}>Custom OpenRouter Model...</option>`.
    - Conditional `#custom-model-input` (`sr-only` label `"Custom OpenRouter model ID"`) when `selectedModel === CUSTOM_MODEL_OPTION`.
    - Conditional `lastUsage` readout (`aria-live="polite"`) matching existing formatting (`Jev Instant (...)`, `Jev + ...`, or `model`, token count, and `$cost` when non-null).

- [ ] **Step 4: Run `ComposerDock` tests to verify they pass**

Run: `npm run test -- src/components/ComposerDock.test.tsx` (in `frontend/`)
Expected: PASS.

---

### Task 2: Unify Play/Stop Button and Remove Model/Usage from `Toolbar`

**Files:**
- Modify: `frontend/src/components/Toolbar.tsx`
- Test: `frontend/src/components/Toolbar.test.tsx`

**Interfaces:**
- Produces:
  - Updated `ToolbarProps` replacing `onPlay`/`onStop` with `onTogglePlay(): void`, and removing `models`, `selectedModel`, `customModel`, `lastUsage`, `onSelectModel`, `onCustomModelChange`.

- [ ] **Step 1: Update `frontend/src/components/Toolbar.test.tsx` first (failing test)**

- Update `makeProps` to pass `onTogglePlay: vi.fn()` instead of `onPlay`/`onStop` and remove `models`, `selectedModel`, `customModel`, `lastUsage`, `onSelectModel`, `onCustomModelChange`.
- Replace the two-button Play/Stop test with a test asserting:
  - When `isPlaying: false` and `hasTracks: true`: renders a single `Play` button (enabled), no `Stop` button; clicking calls `onTogglePlay`.
  - When `isPlaying: true` (including with `hasTracks: false`): renders a single `Stop` button (enabled), no `Play` button; clicking calls `onTogglePlay`.
  - When `isPlaying: false` and `hasTracks: false`: renders a single `Play` button (disabled).
- Remove the moved `Model` select, custom model input, and `lastUsage` assertions from `Toolbar.test.tsx` (now covered in `ComposerDock.test.tsx`), and assert `Toolbar` no longer renders `Model`.

- [ ] **Step 2: Run `Toolbar` tests to verify they fail**

Run: `npm run test -- src/components/Toolbar.test.tsx` (in `frontend/`)
Expected: FAIL (two Play/Stop buttons and Model select still present in `Toolbar.tsx`).

- [ ] **Step 3: Implement single Play/Stop button and clean up `Toolbar.tsx`**

- Update `ToolbarProps` and destructuring: replace `onPlay`/`onStop` with `onTogglePlay`, and remove `CUSTOM_MODEL_OPTION`, `models`, `selectedModel`, `customModel`, `lastUsage`, `onSelectModel`, `onCustomModelChange`, and unused `Sparkles` / `ModelOption` / `UsageStats` imports.
- In Tier 1 transport deck, render one `<button type="button">` with `disabled={!isPlaying && !hasTracks}` and `onClick={onTogglePlay}`:
  - When `isPlaying`: `<Square className="h-3 w-3 fill-current" aria-hidden="true" />` + `"Stop"`.
  - When `!isPlaying`: `<Play className="h-3 w-3 fill-current" aria-hidden="true" />` + `"Play"`.
- In Tier 2, remove the right-hand `Model` select, custom model input, and `lastUsage` block.

- [ ] **Step 4: Run `Toolbar` tests to verify they pass**

Run: `npm run test -- src/components/Toolbar.test.tsx` (in `frontend/`)
Expected: PASS.

---

### Task 3: Wire `App.tsx` and Update `App.test.tsx` + Full Verification

**Files:**
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes:
  - `CUSTOM_MODEL_OPTION` and new model/usage props on `ComposerDock` from Task 1
  - `onTogglePlay` prop on `Toolbar` from Task 2

- [ ] **Step 1: Update `frontend/src/App.test.tsx` assertions for single Play/Stop button**

- Update lines in `App.test.tsx` where `playButton()` and `stopButton()` were queried simultaneously:
  - Assert `Play` button exists and is enabled before play; clicking switches it to an enabled `Stop` button (`queryByRole("button", { name: /^Play$/i })` is `null`).
  - Clicking `Stop` (or pressing Spacebar) calls `engineMocks.stop` and switches the button back to enabled `Play`.
  - On playback failure, button remains `Play` and enabled; on deleting last track while playing, button switches back to disabled `Play`.
- Verify `Model`, custom model input, and `Jev Instant` assertions work both in Add Layer mode and while a track is selected in Refine mode.

- [ ] **Step 2: Run `App.test.tsx` to verify it fails before `App.tsx` wiring**

Run: `npm run test -- src/App.test.tsx` (in `frontend/`)
Expected: FAIL (type/prop mismatch and old Toolbar/ComposerDock wiring in `App.tsx`).

- [ ] **Step 3: Update `frontend/src/App.tsx`**

- Import `CUSTOM_MODEL_OPTION` from `./components/ComposerDock` and `Toolbar` from `./components/Toolbar`.
- Pass `onTogglePlay={handleTogglePlay}` to `<Toolbar ... />` and remove moved model/usage props from `<Toolbar ... />`.
- Pass `models={config.models}`, `selectedModel={store.selectedModel}`, `customModel={store.customModel}`, `lastUsage={store.lastUsage}`, `onSelectModel={store.setSelectedModel}`, `onCustomModelChange={store.setCustomModel}` to `<ComposerDock ... />`.

- [ ] **Step 4: Run full frontend and project checks**

Run in `frontend/`:
- `npm run test`
- `npm run typecheck`
- `npm run lint`
- `npm run build`
And from repo root:
- `uv run scripts/check.py`

Expected: All unit/integration tests, typechecks, linters, and production build pass with zero errors.
