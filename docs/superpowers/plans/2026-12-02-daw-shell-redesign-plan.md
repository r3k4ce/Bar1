# DAW Shell Redesign (FL flavor) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild MIDI_Comp's frontend as a full-viewport FL-Studio-style DAW shell — toolbar, Channel Rack with a shared playhead, and a bottom-docked AI composer with select-channel→refine — with every existing behavior preserved.

**Architecture:** View-layer restructure only. New hand-built controls (`DragNumber`, `VolumeKnob`), three new shell components (`Toolbar`, `ChannelRack`/`ChannelRow`, `ComposerDock`) that replace `TopBar`, `ChordStrip`+`TrackCard`, and `AddTrackComposer`. Store, API client, and audio engine are untouched; selection state is app-local in `App.tsx`.

**Tech Stack:** React 19 + TypeScript + Vite + Tailwind CSS v4 (`@import "tailwindcss"`), lucide-react, Vitest + @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-12-02-daw-shell-redesign-design.md` (read it first; its Behavior requirements 1–14 are the contract this plan implements).

## Global Constraints

- No new npm dependencies. Controls are hand-built; lucide-react icons only.
- View-layer only: `src/api/`, `src/audio/`, `src/state/useLoopStore.ts` are NOT modified. Store API used as-is: `updateSettings`, `setChords`, `updateChordBar`, `setMetronomeEnabled`, `setSelectedModel`, `setCustomModel`, `setSelectedReferenceId`, `addTrack`, `updateTrackWithUndo`, `undoTrack`, `deleteTrack`, `toggleMute`, `toggleSolo`, `setVolume`, `resetLoop`, `setLastUsage`.
- Tests are never weakened, skipped, or deleted to get green. `App.test.tsx` is rewritten onto the new DOM but keeps proving every Behavior requirement 1–14 in the spec.
- A11y contract: `aria-pressed` on mute LED/solo/bars/metronome; `aria-label` on every icon-only button; `DragNumber`/`VolumeKnob` expose `role="slider"` + `aria-valuemin/max/now` + Arrow key changes; New-Loop confirm stays a native `<dialog>`; Space toggles play and is ignored when target is an input/select/textarea/contentEditable.
- FL palette (from spec, verbatim): shell `#1c1c1c`, panel `#3a3a3a`, caption gradient `#585858→#4a4a4a`, lane `#262626`, seams `#242424`/`#2e2e2e`, orange `#ff9e2c`, green `#8fe14f` (LED/position) / `#7ce654` (playhead). Radii ≤4px. Control type 9–11px, prompt inputs 12px, digits in `ui-monospace`.
- Keep these accessible names exactly (tests rely on them): `Play`, `Stop`, `4 Bars`, `8 Bars`, `BPM`, `Swing`, `Swing grid`, `Key`, `Scale mode`, `Genre`, `Model`, `Custom OpenRouter model ID`, `Metronome`, `Export Full MIDI`, `New Loop`, `Cancel`, `Clear Loop`, `Part Prompt`, `Instrument`, `Reference .mid`, `Upload .mid`, `Upload reference MIDI file`, `Generate Part`, `Refine`, `Bar N` (chord cells), `Suggest Chords`/`Shuffle Chords`, `Clear chord chart`, `Mute <name>`, `Solo <name>`, `Volume for <name>`, `Undo <name>`, `Download MIDI for <name>`, `Delete <name>`, `Dismiss error`. Visible text may be terse FL style; accessible names stay.
- Test runner: focused runs via `npx vitest run <path>` **with working directory `frontend/`**; full suite via `npm --prefix frontend run test`; repo gate is `uv run scripts/check.py`. Never use `npm --prefix frontend exec vitest …` — it runs from the wrong cwd and silently loses the jsdom environment config.
- Conventional commits, one per task.

## Review Focus

Input classes/failure modes the spec implies; each pinned by a test in its owning task:

1. **Space keydown while a channel row is focused** must toggle play, not select the row (Enter selects). → Task 6, `App.test.tsx: "space toggles play while a channel row is focused"`.
2. **Drag/wheel past bounds clamps** (BPM 60–200, swing 0–100, volume 0–100) instead of overshooting. → Task 1 `DragNumber.test.tsx: "clamps wheel and drag at min and max"`; Task 2 `VolumeKnob.test.tsx: "clamps drag at 0 and 100"`.
3. **Typed junk (empty/NaN) in a drag-number** reverts to the last valid value on blur, never commits garbage. → Task 1 `DragNumber.test.tsx: "reverts to last valid value when typing is abandoned"`.
4. **Selecting a different channel while another refines** retargets the dock; the busy row keeps its spinner and the new target's REFINE stays enabled. → Task 6 `App.test.tsx: "selection retargets refine while another track is busy"`.
5. **Deleting the selected channel** returns the dock to ADD LAYER; delete is disabled on a busy row; deleting the last track while playing stops playback. → Task 5 `ChannelRow.test.tsx: "delete is disabled while busy"`; Task 6 `App.test.tsx: "deleting the selected channel returns the dock to add mode"` + existing last-track-deletes-stops assertion kept.

## File Structure

- Create: `frontend/src/components/DragNumber.tsx` — shared drag/wheel/type/arrows numeric control (`role="slider"`).
- Create: `frontend/src/components/VolumeKnob.tsx` — per-row volume knob (`role="slider"`).
- Create: `frontend/src/components/Toolbar.tsx` — FL toolbar + reset `<dialog>`; re-exports `CUSTOM_MODEL_OPTION`.
- Create: `frontend/src/components/ComposerDock.tsx` — dock with ADD LAYER / REFINE modes.
- Create: `frontend/src/components/ChannelRack.tsx` — caption bar + chord lane + ghost row; maps `ChannelRow`s.
- Create: `frontend/src/components/ChannelRow.tsx` — one channel row; consumes `NoteStrip` + `VolumeKnob`.
- Create tests: `DragNumber.test.tsx`, `VolumeKnob.test.tsx`, `Toolbar.test.tsx`, `ComposerDock.test.tsx`, `ChannelRack.test.tsx`, `ChannelRow.test.tsx` (all under `frontend/src/components/`).
- Modify: `frontend/src/style.css` (FL tokens), `frontend/src/App.tsx` (shell + selection state + strips), `frontend/src/components/NoteStrip.tsx` (restyle only, props unchanged), `frontend/src/App.test.tsx` (rewritten onto new DOM).
- Delete (Task 6): `frontend/src/components/TopBar.tsx`, `ChordStrip.tsx`, `TrackCard.tsx`, `AddTrackComposer.tsx`.

## Test Map (spec Behavior requirements → tests → owning task)

| Req | Tests | Task |
|---|---|---|
| 1 config load/failure/API-key warning | `App.test.tsx: "loads config…"` / `"handles config failure…"` | 6 |
| 2 transport, Space, disabled states, playhead | `Toolbar.test.tsx: "play disabled while playing…"`, `App.test.tsx` workflow + focused Space-on-row test | 3, 6 |
| 3 bars 4/8 | `App.test.tsx: "loads config…"` (Bars segment) | 6 |
| 4 key/mode/genre/swing/bpm/metronome | `Toolbar.test.tsx` slider + select tests; `App.test.tsx` workflow | 3, 6 |
| 5 chords inline edit/suggest/shuffle/clear | `ChannelRack.test.tsx: "renders chord lane…"`; `App.test.tsx` workflow | 5, 6 |
| 6 generate flow | `ComposerDock.test.tsx: "add mode generates…"`; `App.test.tsx` workflow | 4, 6 |
| 7 reference select/upload | `ComposerDock.test.tsx: "lists references and uploads…"`; `App.test.tsx` workflow | 4, 6 |
| 8 selection→dock state machine | `App.test.tsx: "selecting a channel…"`, `"deleting the selected channel…"`, `"selection retargets…"` | 6 |
| 9 refine + undo | `ComposerDock.test.tsx: "refine mode targets the selected track…"`; `App.test.tsx` workflow | 4, 6 |
| 10 mute/solo/volume + knob a11y | `ChannelRow.test.tsx: "mute led…"`, `"volume knob…"`; `App.test.tsx` workflow | 5, 6 |
| 11 export full/per-track | `App.test.tsx` workflow + error tests | 6 |
| 12 new loop dialog reset | `App.test.tsx: "handles errors…"` (dialog section) | 3, 6 |
| 13 empty ghost row | `ChannelRack.test.tsx: "shows a ghost row when empty"` | 5 |
| 14 busy states disable controls | `ComposerDock.test.tsx: "disables inputs while busy…"`; `ChannelRow.test.tsx: "delete is disabled while busy"` | 4, 5 |

---

### Task 1: Theme tokens + `DragNumber` control

**Files:**
- Modify: `frontend/src/style.css` (append FL tokens after the existing `:root` block)
- Create: `frontend/src/components/DragNumber.tsx`
- Test: `frontend/src/components/DragNumber.test.tsx`

**Interfaces:**
- Produces:

```ts
// DragNumber.tsx
export interface DragNumberProps {
  id: string;
  label: string;                       // accessible name, e.g. "BPM", "Swing"
  value: number;
  min: number;
  max: number;
  step?: number;                        // default 1
  decimals?: number;                    // display decimals, default 0
  suffix?: string;                      // e.g. "%" for swing
  onValueChange: (value: number) => void;
}
```

Renders `role="slider"` with `aria-valuemin/max/now` and `aria-label={label}`. Interactions: vertical pointer drag (1 `step` per 4 px, clamped), wheel (±`step`, clamped), double-click swaps to a text input (Enter commits; Escape/blur reverts if invalid), ArrowUp/ArrowDown (±`step`). Always clamps to [min, max]. Displays `value.toFixed(decimals) + suffix` in `ui-monospace`.

- [ ] **Step 1: Write failing tests**

```ts
// DragNumber.test.tsx
describe("DragNumber", () => {
  it("renders role=slider with aria values and label", () => {});
  it("wheel up increases by step and clamps at max", () => {});        // fireEvent.wheel
  it("pointer drag downward decreases the value and clamps at min", () => {});
  it("double-click enters typing mode; Enter commits a typed value", () => {});
  it("reverts to last valid value when typing is abandoned", () => {}); // blur with "" and "abc"
  it("arrow keys change the value by step", () => {});
});
```

- [ ] **Step 2: Run tests — verify they fail**

Run: `npx vitest run src/components/DragNumber.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Add FL tokens to `style.css` and implement `DragNumber`**

`style.css`: append CSS custom properties (`--mc-shell:#1c1c1c; --mc-panel:#3a3a3a; --mc-caption-1:#585858; --mc-caption-2:#4a4a4a; --mc-lane:#262626; --mc-seam:#242424; --mc-seam-2:#2e2e2e; --mc-orange:#ff9e2c; --mc-green:#8fe14f; --mc-playhead:#7ce654;`) plus a `.mc-mono` utility (`font-family: ui-monospace, Menlo, monospace`). Tailwind classes reference them via arbitrary values (e.g. `bg-[var(--mc-panel)]`).

Implement `DragNumber` per the interface block. Pointer-drag math: accumulate `movementY`, `Math.round(delta / 4) * step`, clamp, commit on each pointermove (React 19 pointer events; capture via `setPointerCapture`). Typing mode: local string state while active; commit `Number(parsed)` only if finite and within [min,max] after clamp; revert otherwise.

- [ ] **Step 4: Run tests — verify pass**

Run: `npx vitest run src/components/DragNumber.test.tsx`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/style.css frontend/src/components/DragNumber.tsx frontend/src/components/DragNumber.test.tsx
git commit -m "feat(frontend): FL theme tokens and DragNumber control"
```

### Task 2: `VolumeKnob` control

**Files:**
- Create: `frontend/src/components/VolumeKnob.tsx`
- Test: `frontend/src/components/VolumeKnob.test.tsx`

**Interfaces:**
- Consumes: none (self-contained, mirrors DragNumber interaction style).
- Produces:

```ts
export interface VolumeKnobProps {
  volume: number;                                  // 0..1
  label: string;                                   // e.g. "Volume for Warm Rhodes"
  onVolumeChange: (volume: number) => void;        // receives 0..1
}
```

Renders a 14px circular knob div, `role="slider"`, `aria-valuemin={0}` `aria-valuemax={100}` `aria-valuenow={Math.round(volume*100)}`, `aria-label={label}`, `tabIndex={0}`. Vertical drag (1% per 2 px), wheel (±1%), ArrowUp/ArrowDown (±1%) — all clamped 0–100, committed as `percent/100`.

- [ ] **Step 1: Write failing tests**

```ts
describe("VolumeKnob", () => {
  it("renders role=slider with percent aria values", () => {});          // volume 0.8 → aria-valuenow "80"
  it("pointer drag down lowers volume and clamps at 0", () => {});
  it("arrow keys adjust by 1 percent", () => {});
  it("wheel adjusts and clamps at 100", () => {});
});
```

- [ ] **Step 2: Run tests — verify they fail**

Run: `npx vitest run src/components/VolumeKnob.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `VolumeKnob`**

Same pointer/wheel/keyboard mechanics as Task 1, values in percent, knob face styled with the FL radial-gradient look from the spec mockup.

- [ ] **Step 4: Run tests — verify pass**

Run: `npx vitest run src/components/VolumeKnob.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/VolumeKnob.tsx frontend/src/components/VolumeKnob.test.tsx
git commit -m "feat(frontend): VolumeKnob control"
```

### Task 3: `Toolbar` replaces `TopBar`

**Files:**
- Create: `frontend/src/components/Toolbar.tsx` (+ `frontend/src/components/Toolbar.test.tsx`)
- Modify: `frontend/src/App.tsx` (render `Toolbar`; move API-key warning strip into App under it; split `handleTogglePlay` into `onPlay`/`onStop`)
- Delete: `frontend/src/components/TopBar.tsx`
- Test: rewrite transport/toolbar assertions in `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: `DragNumber` (Task 1).
- Produces:

```ts
export const CUSTOM_MODEL_OPTION = "__custom__";
export interface ToolbarProps {
  settings: LoopSettings; keyRoots: string[]; keyModes: KeyMode[];
  modeLabels: Record<KeyMode, string>; genres: GenreOption[]; models: ModelOption[];
  selectedModel: string; customModel: string; jevEnabled: boolean;
  isPlaying: boolean; isLoadingAudio: boolean; currentBeat: number;
  metronomeEnabled: boolean; hasTracks: boolean; lastUsage: UsageStats | null;
  onPlay(): void; onStop(): void;               // replaces onTogglePlay
  onUpdateSettings(patch: Partial<LoopSettings>): void;
  onSelectGenre(genreId: string): void;
  onToggleMetronome(): void;
  onSelectModel(model: string): void;
  onCustomModelChange(model: string): void;
  onExportFullMidi(): void;
  onConfirmResetLoop(): void;                   // dialog stays inside Toolbar (TopBar pattern)
}
```

Toolbar layout (one wrap strip): brand `MIDI_COMP` · `Play` button (orange `#ff9e2c`, `disabled={isPlaying}`) + `Stop` button (`disabled={!isPlaying}`) · position readout (mono green, `aria-label="Loop playback position"`, shows `formatBarBeat(currentBeat, barsToBeats(settings.bars))` or `Loading audio...`) · `BPM` DragNumber (min 60 max 200, `decimals: 1`) · bars segment (`4 Bars`/`8 Bars`, `aria-pressed`, names unchanged) · static `4/4` badge · `Metronome` toggle (`aria-pressed`) · `Key` + `Scale mode` + `Genre` selects (styled native, `appearance-none`) · `Swing` DragNumber (0–100, `suffix: "%"`, writes `value/100`) + `Swing grid` select · `Model` select + conditional `Custom OpenRouter model ID` input · usage readout (same strings/logic as today's, mono) · `Export Full MIDI` · `New Loop` (dialog markup carried over verbatim from `TopBar.tsx:407-436`).

- [ ] **Step 1: Write failing `Toolbar.test.tsx`**

```ts
describe("Toolbar", () => {
  it("disables play while playing and stop while stopped", () => {});
  it("renders BPM and Swing as role=slider with clamped ranges", () => {});
  it("keeps Key, Mode, Genre, Swing grid, Model selects with labels", () => {});
  it("genre select applies genre defaults via onSelectGenre", () => {});   // props-level spy
  it("usage readout shows jev routing, tokens and cost", () => {});
  it("new loop button opens the confirm dialog", () => {});
});
```

- [ ] **Step 2: Run tests — verify they fail**

Run: `npx vitest run src/components/Toolbar.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `Toolbar`; rewire `App.tsx`; delete `TopBar.tsx`**

`App.tsx`: import `Toolbar` (+ `CUSTOM_MODEL_OPTION` from it), replace the TopBar JSX, render the API-key warning strip directly under it (`{configLoaded && !config.api_key_configured && …}` keeping today's text), split play/stop: `onPlay` = `engine.start()` path, `onStop` = `engine.stop()` path; the Space keydown handler keeps toggling via `isPlaying`. Delete `TopBar.tsx`.

- [ ] **Step 4: Update `App.test.tsx` toolbar-related assertions; run both suites**

In the workflow test: replace the single `Play`/`Stop` toggle flow with: click `Play` → `Stop` button present and `Play` disabled; click `Stop` → `Play` enabled; Space toggling unchanged. Replace `getByLabelText("Tempo slider")`/`Swing amount` range changes with role=slider interactions on the `BPM`/`Swing` DragNumbers (`fireEvent.wheel`, arrow keys, or typing — pick one per control and assert the store effect via the displayed value). Everything else (rack still legacy `TrackCard`) stays green.

Run: `npx vitest run src/App.test.tsx src/components/Toolbar.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/Toolbar.tsx frontend/src/components/Toolbar.test.tsx frontend/src/App.tsx frontend/src/App.test.tsx
git rm frontend/src/components/TopBar.tsx
git commit -m "refactor(frontend): replace TopBar with FL toolbar"
```

### Task 4: `ComposerDock` (standalone; not yet wired)

**Files:**
- Create: `frontend/src/components/ComposerDock.tsx` (+ `frontend/src/components/ComposerDock.test.tsx`)

**Interfaces:**
- Consumes: types from `../types/music`.
- Produces:

```ts
export interface ComposerDockProps {
  loopBars: LoopBars;
  instruments: InstrumentOption[];
  references: ReferenceClip[];
  selectedReferenceId: string;
  jevEnabled: boolean;
  selectedTrack: TrackData | null;          // non-null → refine mode
  selectedInstrument?: InstrumentOption;    // metadata for the dock header
  isGenerating: boolean;
  isUploadingRef: boolean;
  isRefiningSelected: boolean;              // true when refine busy targets selectedTrack
  onSelectReferenceId(refId: string): void;
  onUploadReference(file: File): Promise<void>;
  onGenerate(instrumentId: string | null, prompt: string): Promise<void>;
  onRefine(track: TrackData, prompt: string): Promise<void>;
  onClearSelection(): void;
}
```

Caption bar: dot + `AI — ADD LAYER` when `selectedTrack == null`, else `AI — REFINE: <track.name>` with a `＋ back to ADD LAYER` button (`aria-label="Back to add layer"`, calls `onClearSelection`). Refine mode header line shows `selectedInstrument?.category`, `<track.notes.length> notes`, and `track.musical_summary` when present (req: undo tests read the summary here). ADD mode row: `Instrument` grouped select (Auto/Jev first, `CATEGORIES = ["Keys","Bass","Guitar","Orchestral","Synth"]`), `Reference .mid` select + `Upload .mid` button + hidden file input (labels unchanged), `Part Prompt` input, orange `Generate Part` button. REFINE mode row: prompt input (`aria-label="Refine <track.name>"`, placeholder from spec), `Refine` button. Chips row (add mode only): the four quick ideas carried over from `AddTrackComposer.tsx:26-47`. Busy: `Composing…`/`Refining…` with `Loader2` spinners, inputs disabled; `Refine` additionally disabled when `isRefiningSelected`.

- [ ] **Step 1: Write failing tests**

```ts
describe("ComposerDock", () => {
  it("add mode: generates with instrument id and prompt; disabled without prompt", () => {});
  it("add mode: chips populate instrument and prompt", () => {});
  it("add mode: lists references, uploads, and selects a reference id", () => {});
  it("refine mode: caption, summary, note count and category render for the selected track", () => {});
  it("refine mode: REFINE submits prompt for the selected track; back button clears selection", () => {});
  it("disables inputs while generating or refining the selected track", () => {});
});
```

- [ ] **Step 2: Run tests — verify they fail**

Run: `npx vitest run src/components/ComposerDock.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `ComposerDock`** per the interface block (reuse `AddTrackComposer` internals for the add-mode form logic).

- [ ] **Step 4: Run tests — verify pass**

Run: `npx vitest run src/components/ComposerDock.test.tsx`
Expected: PASS (6 tests). App still runs its old composer — untouched, still green.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/ComposerDock.tsx frontend/src/components/ComposerDock.test.tsx
git commit -m "feat(frontend): ComposerDock with add and refine modes"
```

### Task 5: `ChannelRow` + `ChannelRack` + `NoteStrip` restyle (standalone; not yet wired)

**Files:**
- Create: `frontend/src/components/ChannelRow.tsx`, `frontend/src/components/ChannelRack.tsx` (+ `ChannelRow.test.tsx`, `ChannelRack.test.tsx`)
- Modify: `frontend/src/components/NoteStrip.tsx` (visual only)

**Interfaces:**
- Consumes: `VolumeKnob` (Task 2), `NoteStrip` (existing props), types.
- Produces:

```ts
export interface ChannelRowProps {
  track: TrackData; loopBars: LoopBars; index: number;   // index → accent from FL-tuned palette
  instrument?: InstrumentOption;
  canUndo: boolean; isBusy: boolean; isSelected: boolean;
  isPlaying: boolean; currentBeat: number;
  onToggleMute(trackId: string): void;
  onToggleSolo(trackId: string): void;
  onVolumeChange(trackId: string, volume: number): void;
  onUndo(trackId: string): void;
  onDelete(trackId: string): void;
  onDownloadMidi(track: TrackData): void;
  onSelect(trackId: string): void;   // toggles selection
}

export interface ChannelRackProps {
  loopBars: LoopBars; chords: string[]; isSuggesting: boolean;
  tracks: TrackData[]; selectedTrackId: string | null;
  undoByTrackId: Record<string, TrackData>;
  refiningTrackId: string | null;
  isPlaying: boolean; currentBeat: number;
  instrumentById(id: string): InstrumentOption | undefined;
  onUpdateChordBar(barIndex: number, symbol: string): void;
  onSuggestChords(): void; onClearChords(): void;
  onToggleMute(trackId: string): void; onToggleSolo(trackId: string): void;
  onVolumeChange(trackId: string, volume: number): void;
  onUndo(trackId: string): void; onDelete(trackId: string): void;
  onDownloadMidi(track: TrackData): void; onSelect(trackId: string): void;
}
```

`ChannelRack` renders: caption `CHANNEL RACK — <N> BARS` (mono microcaps, green dot) with `Suggest Chords`/`Shuffle Chords` and conditional `Clear chord chart` caption buttons; the chord lane (`CHORDS` name block + `loopBars` inputs labeled `Bar N`, same input semantics as `ChordStrip.tsx:69-83`, restyled dark/mono/centered); one `ChannelRow` per track; ghost row when `tracks.length === 0` (dashed, copy: `Rack is empty — describe your first part in the composer below`, `data-testid="ghost-row"`).

`ChannelRow` renders (left→right): mute LED (div, `aria-pressed={track.muted}`, `aria-label="Mute <name>"`, green `#57b447` live / dark-red `#46252a` muted, `onClick` stops propagation) · `S` solo square (`aria-pressed`, `aria-label="Solo <name>"`) · `VolumeKnob` · name block `<b>name</b> · <instrument.label>` with `title` tooltip containing `musical_summary` · restyled `NoteStrip` · trailing controls, visible when row is hovered (`group-hover:`) **or** `isSelected`: `Undo <name>` (disabled without `canUndo` or when `isBusy`), `Download MIDI for <name>`, `Delete <name>` (disabled when `isBusy`). The whole row div: `tabIndex={0}`, `aria-pressed={isSelected}`, `aria-label="Select <name>"`, no `role="button"` (Space is reserved for transport); `onClick` and Enter call `onSelect(track.id)`; clicks on interactive controls stop propagation so they never select. Selected look: orange inset edge + lighter row bg. Busy look: spinner over the strip. NoteStrip restyle: FL lane colors (`#262626`, seam lines `#383838`), keep `aria-label` text and playhead/muted behavior identical.

- [ ] **Step 1: Write failing tests**

```ts
describe("ChannelRow", () => {
  it("mute led toggles with aria-pressed; strip dims when muted", () => {});
  it("solo square toggles with aria-pressed", () => {});
  it("volume knob relays 0..1 changes with aria values", () => {});
  it("click and Enter select; second call toggles via parent", () => {});   // spy onSelect called with id
  it("hover-or-selected reveals undo, download and delete with labels", () => {});
  it("delete is disabled while busy", () => {});
});

describe("ChannelRack", () => {
  it("renders caption, chord inputs labeled Bar 1..N, and suggest/clear buttons", () => {});
  it("shows a ghost row when empty", () => {});
  it("renders one row per track with instrument labels", () => {});
});
```

- [ ] **Step 2: Run tests — verify they fail**

Run: `npx vitest run src/components/ChannelRow.test.tsx src/components/ChannelRack.test.tsx`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `ChannelRow`, `ChannelRack`, restyle `NoteStrip`** per interface blocks.

- [ ] **Step 4: Run tests — verify pass**

Run: `npx vitest run src/components/ChannelRow.test.tsx src/components/ChannelRack.test.tsx`
Expected: PASS (9 tests). App untouched, still green.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/ChannelRow.tsx frontend/src/components/ChannelRack.tsx frontend/src/components/NoteStrip.tsx frontend/src/components/ChannelRow.test.tsx frontend/src/components/ChannelRack.test.tsx
git commit -m "feat(frontend): ChannelRack and ChannelRow in FL style"
```

### Task 6: Wire the shell — App swap, selection state, legacy deletion, App.test rewrite

**Files:**
- Modify: `frontend/src/App.tsx`, `frontend/src/App.test.tsx`
- Delete: `frontend/src/components/ChordStrip.tsx`, `TrackCard.tsx`, `AddTrackComposer.tsx`

**Interfaces:**
- Consumes: `Toolbar` (Task 3), `ComposerDock` (Task 4), `ChannelRack`/`ChannelRow` (Task 5).

`App.tsx` becomes the shell: root `div` `flex h-screen flex-col overflow-hidden` with shell bg; `Toolbar`; API-key warning strip + dismissible error strip (`role="alert"`, `Dismiss error` — same strings) directly under it; `<main className="flex-1 overflow-y-auto …">` containing `ChannelRack`; `ComposerDock` pinned at the bottom. Selection state: `const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null)`; `handleSelect` toggles (`id === selected ? null : id`); delete clears it if the deleted id was selected; `handleResetLoop` clears it. `handleTogglePlay` stays for Space. Error strip and all handlers keep today's logic (delete-last-track-stops-playback included, `App.tsx:433-440`).

`App.test.tsx` rewrite (same three workflow tests, new DOM, plus focused req-8 tests):

- [ ] **Step 1: Rewrite `App.test.tsx` onto the new DOM — all workflows + new selection tests**

Test set (jsdom: hover doesn't exist — selection reveals row controls, which is also the spec's touch path):

```ts
it("loads config, generates, plays, selects a channel, refines via dock, undoes, exports", () => {
  // reqs 1,2,3,4,6,9,10,11: ghost row text /Channel Rack — 4 Bars/i;
  // Bars 4/8 segment still flips captions and Bar N inputs;
  // generate via dock (Part Prompt + Generate Part), row appears;
  // Play → Stop with Play disabled while playing; Space toggles;
  // click row name → dock caption /REFINE: Warm Rhodes/i + summary + "2 notes";
  // Refine prompt (label "Refine Warm Rhodes") → Jev Instant usage; Undo via selected row;
  // mute LED aria-pressed + dimmed strip; Volume knob aria values;
  // Toolbar BPM/Swing sliders, key/mode/genre/swing grid/metronome/model/custom;
  // chord suggest/edit/clear via rack caption; export full + per-track .mid; New Loop dialog reset.
});
it("handles errors, dismisses alert, deletes selected track, and resets via dialog", () => {});
it("handles config failure, playback errors, ignored keys, and stopping on last track delete", () => {});
it("selecting a channel toggles: second click deselects, back button clears, retarget follows clicks", () => {});
it("deleting the selected channel returns the dock to add mode", () => {});
it("selection retargets refine while another track is busy", () => {});   // two-track fixture
it("space toggles play while a channel row is focused", () => {});        // Review Focus #1
```

- [ ] **Step 2: Run the suite — verify the new tests fail against the legacy DOM**

Run: `npx vitest run src/App.test.tsx`
Expected: FAIL (ghost row / dock captions not found).

- [ ] **Step 3: Rewire `App.tsx`; delete `ChordStrip.tsx`, `TrackCard.tsx`, `AddTrackComposer.tsx`**

Shell layout per the interface block; pass store callbacks straight through; `selectedTrack = store.tracks.find(t => t.id === selectedTrackId) ?? null`; `isRefiningSelected = refiningTrackId === selectedTrack?.id`.

- [ ] **Step 4: Run the full frontend suite — verify pass**

Run: `npm --prefix frontend run test`
Expected: PASS — new component suites + rewritten App suite, zero skipped/deleted tests.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/App.tsx frontend/src/App.test.tsx
git rm frontend/src/components/ChordStrip.tsx frontend/src/components/TrackCard.tsx frontend/src/components/AddTrackComposer.tsx
git commit -m "refactor(frontend): wire DAW shell and drop legacy components"
```

### Task 7: Full verification pass

**Files:**
- Modify: whatever the checks force (fix-only; separate commit if needed)

- [ ] **Step 1: Run the repo gate**

Run: `uv run scripts/check.py`
Expected: all green (backend ruff/pyright/pytest; frontend vitest/tsc/eslint/vite build).

- [ ] **Step 2: Confirm no stale references**

Run: `grep -rn "TopBar\|ChordStrip\|TrackCard\|AddTrackComposer" frontend/src --include="*.ts*"`
Expected: no matches (only `git rm`'d history remains).

- [ ] **Step 3: Commit any fixes forced by the gate** (skip if clean)

```bash
git add -A && git commit -m "chore(frontend): fix findings from full check pass"
```

- [ ] **Step 4: Hand off the manual checks** (from the spec — not automatable): FL look/density on the real display; BPM + knob drag/wheel feel; toolbar wrap at ~900px; playhead sync across rows during playback; hover-reveal comfort.
