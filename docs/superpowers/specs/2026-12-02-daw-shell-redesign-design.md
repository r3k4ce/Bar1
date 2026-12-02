# MIDI_Comp — DAW Shell Redesign (FL Studio flavor)

Date: 2026-12-02
Status: Design for builder planning (approved direction: Channel Rack shell, select→dock refine)
Source mockups: `/home/adrian/.opencode/plan/.superpowers/brainstorm/10374-1796224093/content/shell-layout.html` and `refine-ux.html` (throwaway HTML sketches of the chosen direction, kept outside the repo)

## Intent and why

MIDI_Comp's frontend currently reads as a generic AI-made dark dashboard: a centered scrolling column
of rounded cards, a different Tailwind accent color per widget, native selects and sliders. The user
wants it to feel like a real DAW/composition app — modern, intuitive, dense — chasing the look of
FL Studio "more or less." FL flavor, not a pixel-faithful skin.

## Goals

- Full-viewport app shell: no centered `max-w-6xl` column, no page scroll; panels edge to edge.
- Channel Rack as the core metaphor: one dense row per layer, chords as the first lane, all note
  strips sharing one playhead.
- FL-inspired visual language: FL-orange reserved for play/generate/BPM digits; green for
  LEDs/position/playhead; per-track hues only on note blocks; 1px seams, ≤4px radii, 9–11px type,
  mono digits for all numeric readouts; custom-drawn controls.
- AI composer docked at the bottom (like FL's docked piano roll), with a select-channel→refine
  interaction: clicking a channel row flips the dock into a refine panel for that track.
- Every existing feature and behavior survives (see Behavior requirements).

## Non-goals

- No backend changes, no new endpoints, no new data (e.g. no pan — the backend/audio engine has none).
- No real piano-roll editing — note strips remain read-only previews.
- No fake DAW chrome that does nothing (no File/Edit menu bar, no decorative knobs/LEDs that lie).
- No FL window management (floating/dockable windows); fixed single-window shell.
- No mobile-specific redesign; the toolbar wraps and panels stay usable at ~900px width.

## Anti-goals (failure even if it technically works)

- Any dead control that looks functional.
- Accent-color soup (emerald + sky + violet + amber + rose mixed as today).
- Native unstyled dropdown/slider look in the closed state.
- A scrolling page of cards.

## Constraints

- Existing stack: React 19 + Vite + TypeScript + Tailwind CSS v4 (`@import "tailwindcss"` in
  `frontend/src/style.css`), lucide-react icons. No new runtime deps; custom controls are hand-built.
- View-layer restructure: `frontend/src/api/client.ts`, `audio/engine.ts`, `audio/scheduler.ts`, and
  `state/useLoopStore.ts` logic stay as-is. The only store addition allowed: UI-local selection state
  (may live in App state instead of the store — builder's choice).
- Existing tests must keep proving behavior: `App.test.tsx`, component tests, api/audio tests.
  Component tests for restructured/renamed components get updated, not deleted or weakened.
- Accessibility: Space-to-play shortcut kept (and ignored in inputs); `aria-pressed` on toggles;
  `aria-label`s on all icon-only buttons; the volume knob exposes `role="slider"` with arrow-key
  support; the New-Loop confirm stays a real `<dialog>`.

## Approaches considered

1. **Restyle in place** (colors/spacing/custom controls on the current card stack) — rejected by the
   user: still a scrolling page of cards.
2. **Restructure: Playlist/arrange shell** (ruler + aligned lanes, headers in a left column) — viable,
   mocked, rejected: the user picked the rack.
3. **Restructure: Channel Rack shell** — chosen. Layers-as-rows matches how the app is actually used
   (stacking generated parts in a 4/8-bar loop); closest to FL's home view.

Refine interaction: **select channel → dock becomes refine panel** (chosen) over hover-unfold
(fiddly, touch-hostile) and always-visible per-row inputs (kills rack density). Same trade-offs as
above: density and one prompt input to maintain vs. one extra click.

## The design

### App shell

`100vh` flex column, no page scroll:

1. **Toolbar** (auto height, wraps) — replaces `TopBar`.
2. **Rack area** (flex-1, scrolls internally only when many channels).
3. **Composer dock** (auto height, pinned bottom) — replaces `AddTrackComposer`.

### Toolbar

One strip, dense, wrap-able. Left→right: brand `MIDI_COMP` · Play (orange) + Stop · position readout
(mono green, `bar.beat` format as today's `formatBarBeat`) · BPM as a drag-to-change mono number
(drag/wheel to change, double-click to type, clamped 60–200) · bars toggle 4/8 (segmented) · static
`4/4` badge · metronome toggle · KEY root + mode · GENRE · SWING value + grid (16th/8th) · MODEL
(+ custom-model text input when the custom option is active) · usage/cost readout (mono, subtle,
shows routed model / jev labels / tokens / cost) · EXPORT .MID · NEW (opens the existing confirm
dialog, restyled). API-key warning renders as a slim strip directly under the toolbar.

### Channel Rack

Panel with caption bar `CHANNEL RACK — N BARS`; caption-right holds chord tools:
`suggest`/`shuffle`/`clear` (shuffle = suggest again, as today's button relabels).

- **Chord lane** (first row): `CHORDS` name block + N per-bar cells; click a cell to edit inline
  (same `updateChordBar` behavior); bar number as micro-label inside each cell.
- **Channel row** per track: mute LED (green=live, dark red=muted; click toggles) · `M`/`S` squares ·
  volume knob (drag vertically + wheel + arrow keys, 0–100%, `role="slider"`) · name block
  (`name · instrument label`) · note strip (existing `NoteStrip` data, redrawn in the FL style:
  dark lane, per-track accent, shared playhead x-position) · hover (and selection) reveals
  undo / export .mid / delete icon buttons at the row's end. Clicking a row (its name block or empty
  row space, not its controls) selects it: orange inset edge + lighter row background.
- **Empty rack**: one slim ghost row ("rack is empty — describe your first part in the composer
  below"), dashed border, no big empty-state card.

### Selection → dock refine

Single selected channel id, app-local state. Dock has two modes:

- **ADD LAYER** (default): instrument dropdown (grouped, Auto/Jev option first), reference dropdown
  (auto/none/uploads) + upload button, prompt input, orange GENERATE, quick-idea chips row.
- **REFINE: <track name>** (a channel is selected): prompt input, orange REFINE, and a
  back-to-add-layer button. Switching selection switches the refine target. Deleting the selected
  track deselects it; the "delete last track while playing stops playback" logic is preserved.

Busy states stay: GENERATE ↔ spinner "Composing…", REFINE ↔ "Refining…", inputs disabled while busy.
Errors render in a slim dismissible strip under the toolbar (replaces today's floating card).

### Visual system (FL-ish)

- Shell `#1c1c1c`; panel `#3a3a3a` with gradient caption `#585858→#4a4a4a`; lane bg `#262626`;
  1px seams `#242424`/`#2e2e2e`; radii ≤4px.
- Orange `#ff9e2c` (play, generate/refine, BPM digits, selected edge); green `#8fe14f`/`#7ce654`
  (LEDs, position, playhead); muted-red for mute state; per-track note hues reuse today's
  `ACCENT_PALETTE` idea (builder may retune to FL saturation).
- Type: system-ui 9–11px for controls, 12px prompt inputs; `ui-monospace` for all digits/values.
- Exact Tailwind strategy (CSS vars in `style.css` vs `@theme`) left to the builder.

## My calls (made on the user's behalf, listed at handover — vetoable)

1. **Styled native selects** (`appearance-none` + custom closed-state) for KEY/MODEL/GENRE/etc. in
   v1, not hand-rolled listboxes — cheap, keyboard-accessible; the open-menu look is the compromise.
2. **No LED/M/S squares on the chord lane** (mockup showed placeholders) — chords have no mute/solo;
   dead controls are an anti-goal.
3. **Drop the "Jev Hybrid" badge** — jev state already surfaces in the instrument dropdown label and
   the usage readout; one less chip of noise.
4. **Hover reveals undo/.mid/delete also when the row is selected** — touch fallback, and consistent
   with the selection model.
5. **BPM keeps its 60–200 clamp** and shows one decimal (FL-style `92.0`), but writes integer bpm to
   settings as today.
6. **Quick-idea chips stay** in the dock (they set instrument + prompt, as today).

## Left to the builder

- Component file layout (suggested: `Toolbar.tsx`, `ChannelRack.tsx`, `ChannelRow.tsx`,
  `ComposerDock.tsx`, restyled `NoteStrip.tsx`, shell in `App.tsx`; `ChordStrip`/`TrackCard`/
  `AddTrackComposer`/`TopBar` fold into these).
- Tailwind theming approach and exact color-token wiring.
- Knob/drag-number pointer-capture implementation details.
- How much of `App.test.tsx` vs per-component tests move where — behavior coverage is the contract.

## Builder-check rulings (settled after review, noted per workflow)

1. **Mute control = the LED.** The LED is the mute toggle (click toggles, `aria-pressed`, label
   "Mute <name>"); `S` stays the solo square. No separate `M` button — one mute control per row, as
   in FL's rack. Req 10 asserts on the LED.
2. **Track metadata lives in the dock when selected.** Rows show `name · instrument label` only.
   Selecting a channel surfaces its `musical_summary`, note count, and category in the dock's refine
   mode, so req 9/10 verify through the dock; the row's name block carries a `title` tooltip as the
   hover fallback. Rows stay one line.
3. **Selection state machine:** a second click on the selected row deselects; the click target is
   the whole row minus its interactive controls (LED, S, knob, hover controls) — the note strip
   selects. Rows are focusable (`tabIndex=0`, selected state announced via `aria-pressed`) and
   **Enter** selects/deselects; Space remains global play. Selection may change while busy — the
   dock's REFINE is disabled only when the *selected* track is the one refining (matches today's
   per-card behavior).
4. **Chord cells remain real `<input>`s** restyled as cells (dark, mono, centered, `Bar N` label).
   No display→input swap; click focuses. Req 5 unchanged.
5. **Swing becomes a drag-number sharing the BPM control component:** drag/wheel + double-click to
   type + arrow keys, `role="slider"` with aria values — no keyboard regression vs today's range input.
6. **Transport = two buttons.** Play (orange, disabled while playing) and Stop (disabled while
   stopped); Space keeps toggling. Req 2 asserts both buttons; Play from stopped = `engine.start()`.

## Behavior requirements (the tests are the features)

All observable behaviors below must keep working; existing tests map to them and new ones cover
the additions:

1. Config loads on mount; failure shows the error strip; instruments/genres/models/key options
   populate; missing API key shows the warning strip.
2. Play/Stop toggles; Space toggles (ignored in inputs); disabled with no tracks; loading-audio
   state shows; playhead moves across all note strips while playing (same beat → same x).
3. Bars 4/8 switch regenerates lane grids and chord cells.
4. Key root/mode/genre selects update settings; genre select applies its default
   swing/grid/humanize; BPM clamps 60–200 (drag, wheel, and typing); swing 0–100 + 16th/8th grid;
   metronome toggle; all reflected in engine state.
5. Chords: per-bar inline edit; suggest returns chords and increments variation (next click differs);
   clear empties; tools live in the rack caption.
6. Generate: requires a prompt; busy state disables inputs + spinner; adds the track to the rack;
   updates usage readout; instrument "auto" passes `null`.
7. Reference upload: file → backend → appended and selected; dropdown lists auto/none/uploads.
8. Select-channel→dock: clicking a row shows the selected state and switches the dock to
   `REFINE: <name>`; REFINE submits against that track; back button returns to ADD LAYER; selecting
   a different row retargets; deleting the selected row deselects and returns to ADD LAYER.
9. Refine keeps undo: refine then undo restores the previous notes (undo button revealed by
   hover/selection, keyboard-reachable).
10. Mute/solo/volume: toggles reflect state (LED darkens, strip dims, solo logic unchanged);
    knob shows `role="slider"`, aria-valuenow, arrow keys change volume.
11. Export full MIDI enabled with ≥1 track; per-track .mid download works from row controls.
12. New loop opens the confirm dialog; confirm resets tracks/chords/settings and stops playback.
13. Empty rack shows the ghost row; play/export disabled; dock remains in ADD LAYER.
14. Busy/generating states keep respective controls disabled; error strip is dismissible.

Manual checks (not automatable here): FL look-and-density on the user's display; drag/wheel feel on
BPM + knobs; toolbar wrapping at ~900px; playhead sync across strips while playing; hover-reveal
latency comfort.

## TDD exemptions

None — the restructure is exactly the kind of work the tests should prove (see Behavior requirements).
Visual styling itself is verified by manual checks; behavior is all test-covered.
