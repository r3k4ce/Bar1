# MIDI_Comp — Header Redesign (Two-Tier Studio Console)

Date: 2026-12-02
Status: Approved (Option A — Two-Tier Studio Console)
Branch: `header-redesign`

## Intent and Why

The existing header toolbar (`frontend/src/components/Toolbar.tsx`) packs every transport, musical, AI model, usage, and file action into a single cramped 22px-tall strip with 9px typography, flat square borders, native dropdown menus, and awkward wrapping. It reads as unpolished and amateur compared to the structured FL-inspired Channel Rack below.

## Goals

- Replace the single cramped strip with a deliberate **Two-Tier Studio Console** (`Row 1`: Transport & Actions, `Row 2`: Session & AI Controls).
- Improve readability and visual polish with 11–13px typography, 6–8px radii, subtle recessed wells, hairline dividers, and consistent dark matte surfaces (`#151517`, `#1c1c20`, `#0e0e10`, `#141417`) that harmonize with the `#1c1c1c` shell, `#ff9e2c` orange, and `#8fe14f` green accents.
- Eliminate wrapping chaos at desktop widths while wrapping cleanly down to ~900px.
- Preserve every existing feature, keyboard shortcut (`Space` to play/stop outside inputs, arrow keys on sliders), accessibility attribute, and test contract.

## Non-Goals & Anti-Goals

- **Non-goals:** No backend, audio engine, store, Channel Rack, or Composer Dock changes; no new runtime dependencies.
- **Anti-goals:** No hiding settings behind extra popovers; no dead/decorative controls; no accent-color soup; no broken native/keyboard select semantics.

## Constraints

- React 19 + TypeScript + Tailwind CSS v4 (`frontend/src/style.css`) + `lucide-react`.
- `ToolbarProps` remains unchanged (`frontend/src/App.tsx` untouched).
- `DragNumber` keeps drag, wheel, arrow-key, double-click typing, and `role="slider"` semantics.
- New Loop confirmation remains a real `<dialog>`.

## Approaches Considered

1. **Option A — Two-Tier Studio Console (Chosen):** Separates Transport/Actions (top ~44px) from Session & AI controls (bottom ~40px). Trades ~45px of vertical height for clear hierarchy, breathing room, and zero crowding while keeping every control one click away.
2. **Option B — Single-Row Hardware OLED Strip + AI Popover:** Maximizes rack space, but tucks model selection and usage telemetry behind a click.
3. **Option C — Contemporary Web Studio:** Soft translucent capsule pills, drifting further from the hardware DAW feel of the Channel Rack.

## Design Details

### Row 1 — Transport & Actions (`#151517`)
- **Left:** Glowing orange studio dot + `MIDI_COMP` wordmark.
- **Center (Recessed `#0e0e10` transport deck):**
  - Orange `Play` and matte `Stop` buttons (`26px` height, `5px` radius).
  - Green tabular-numerals position LCD (`1.1`, `#08090a` well).
  - Vertical hairline divider.
  - Orange tabular `BPM` `DragNumber` (`60`–`200`, `decimals={1}`) with optional `-`/`+` click steppers (`showSteppers`).
  - Quiet `4/4` meter label.
  - `Metronome` toggle button with active green LED dot (`aria-pressed`).
- **Right:** Secondary `Export Full MIDI` button + subtle `New Loop` button (opens restyled `<dialog>`).

### Row 2 — Session & AI Controls (`#1c1c20`)
- **Bars:** `4 Bars` | `8 Bars` segmented toggle (`role="group"`, `aria-label="Loop length"`).
- **Key:** Joined dual-select capsule (`Key` root + `Scale mode`).
- **Genre:** Full-height (`28px`) custom-styled select.
- **Swing:** `DragNumber` (`0`–`100%`) + `16th` | `8th` segmented toggle (`role="group"`, `aria-label="Swing grid"`).
- **Right-aligned AI Group:**
  - `Sparkles` icon + compact `Model` select (truncated closed width with full label/pricing tooltip and menu items), plus conditional custom OpenRouter model text input (`#custom-model-input`).
  - `lastUsage` pill (`aria-live="polite"`) with green dot for `jev_deterministic`, tokens, and cost readout.

### Calls Made on User's Behalf
- Progressive `appearance: base-select` + `::picker(select)` enhancement inside `@supports (appearance: base-select)` for bespoke dark menus in Chrome/Edge/Safari, keeping `appearance-none` + `.mc-select-chevron` fallback for Firefox.
- Compact truncated Model trigger so pricing hints do not blow out row width.
- `16th | 8th` segmented toggle for Swing grid instead of a 2-option `<select>`.
- Optional `-`/`+` stepper buttons on BPM `DragNumber` for discoverable click adjustment.
- Polished `<dialog>` styling matching the new studio surfaces.
