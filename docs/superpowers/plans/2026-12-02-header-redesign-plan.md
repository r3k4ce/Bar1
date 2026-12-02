# Header Redesign (Two-Tier Studio Console) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the MIDI_Comp header into a polished Two-Tier Studio Console without altering backend APIs, audio scheduling, or store contracts.

**Architecture:** Add studio surface tokens and progressive `appearance: base-select` dropdown styling in `frontend/src/style.css`, extend `DragNumber` with optional `className` and `showSteppers` props via TDD, and restructure `Toolbar` into two clear horizontal tiers (Transport/Actions + Session/AI Controls) while preserving `ToolbarProps` and accessibility contracts.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, Lucide React, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-02-header-redesign-design.md`

## Global Constraints

- No changes to `backend/`, `frontend/src/api/`, `frontend/src/audio/`, `frontend/src/state/`, or `frontend/src/App.tsx`.
- No new runtime dependencies.
- Keep `ToolbarProps` unchanged.
- Keep `Space` play/stop shortcut, `role="slider"` + arrow/wheel/drag/double-click on `DragNumber`, `aria-pressed` on toggles, and native `<dialog>` for New Loop confirmation.
- Progressive `appearance: base-select` CSS must be guarded with `@supports (appearance: base-select)` and keep `appearance-none` + `.mc-select-chevron` fallback.

## Review Focus

- `DragNumber` steppers must clamp cleanly at `[min, max]`, disable at boundaries and during typing mode (`draft !== null`), and avoid interfering with pointer drag or double-click typing.
- `Model` select must truncate cleanly in its closed state without clipping the dropdown arrow, while showing full label + pricing hint in `title` and `<option>` text.
- Custom OpenRouter model input must appear seamlessly next to `Model` when `__custom__` is selected without breaking row alignment.
- Progressive `base-select` rules must not double-render chevrons in Chromium or hide the fallback chevron in Firefox/jsdom.
- `App.test.tsx` and `Toolbar.test.tsx` must verify the new `16th | 8th` segmented swing-grid toggle and BPM steppers while preserving all existing assertions.

---

### Task 1: Studio Header Tokens & Progressive Branded `<select>` CSS

**Files:**
- Modify: `frontend/src/style.css`

- [ ] **Step 1:** Add `--mc-header-top`, `--mc-header-sub`, `--mc-header-well`, `--mc-header-control`, `--mc-header-border`, and `--mc-header-border-strong` to `:root` in `frontend/src/style.css`.
- [ ] **Step 2:** Add `font-variant-numeric: tabular-nums;` to `.mc-mono`.
- [ ] **Step 3:** Add `@supports (appearance: base-select)` block styling `.mc-select`, `.mc-select::picker(select)`, `.mc-select::picker-icon`, `.mc-select + .mc-select-chevron`, and `option` states.
- [ ] **Step 4:** Verify CSS compiles with `npm --prefix frontend run build`.
- [ ] **Step 5:** Commit `frontend/src/style.css`.

### Task 2: `DragNumber` Optional Click Steppers & Custom Styling (TDD)

**Files:**
- Modify: `frontend/src/components/DragNumber.tsx`
- Test: `frontend/src/components/DragNumber.test.tsx`

**Interfaces:**
- Produces optional `className?: string` and `showSteppers?: boolean` on `DragNumberProps`.

- [ ] **Step 1:** Add failing tests in `frontend/src/components/DragNumber.test.tsx` for `showSteppers` (`Decrease <label>`, `Increase <label>`, boundary clamping/disabling) and `className` merging.
- [ ] **Step 2:** Run `npx --prefix frontend vitest run src/components/DragNumber.test.tsx` and confirm FAIL.
- [ ] **Step 3:** Implement `className` and `showSteppers` in `frontend/src/components/DragNumber.tsx` with updated studio base classes.
- [ ] **Step 4:** Run `npx --prefix frontend vitest run src/components/DragNumber.test.tsx` and confirm PASS.
- [ ] **Step 5:** Commit `frontend/src/components/DragNumber.tsx` and `frontend/src/components/DragNumber.test.tsx`.

### Task 3: Two-Tier Studio Console `Toolbar` Redesign (TDD)

**Files:**
- Modify: `frontend/src/components/Toolbar.tsx`
- Modify: `frontend/src/components/Toolbar.test.tsx`
- Modify: `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes `DragNumber` (`className`, `showSteppers`) and `.mc-select` / `.mc-select-chevron` from `style.css`.
- Preserves `ToolbarProps` unchanged.

- [ ] **Step 1:** Update `frontend/src/components/Toolbar.test.tsx` for segmented `Swing grid` (`16th`/`8th` `aria-pressed` buttons), BPM stepper buttons, custom model input, audio loading state, and `jev_assisted_llm`/`llm` usage pills.
- [ ] **Step 2:** Run `npx --prefix frontend vitest run src/components/Toolbar.test.tsx` and confirm FAIL.
- [ ] **Step 3:** Implement the Two-Tier Studio Console layout in `frontend/src/components/Toolbar.tsx` and update the swing-grid click assertion in `frontend/src/App.test.tsx`.
- [ ] **Step 4:** Run `npx --prefix frontend vitest run src/components/Toolbar.test.tsx src/App.test.tsx` and confirm PASS.
- [ ] **Step 5:** Commit `frontend/src/components/Toolbar.tsx`, `frontend/src/components/Toolbar.test.tsx`, and `frontend/src/App.test.tsx`.
