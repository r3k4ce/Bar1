# Bar1 Custom SVG Logo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recreate the clockwise-arrow + `1` / `BAR1` reference logo as clean custom SVGs harmonized with Bar1's UI palette (`#ff9e2c` / `var(--mc-orange)`, `#f0f0f2`, `#151517`), wired into the favicon (`frontend/public/favicon.svg` + `frontend/index.html`), the app header (`frontend/src/components/Bar1LogoMark.tsx` + `frontend/src/components/Toolbar.tsx`), and the README (`docs/assets/bar1-logo-dark.svg`, `docs/assets/bar1-logo-light.svg`, `README.md`).

**Architecture:** All assets share one mathematically verified `64×64` geometric mark (`RING_PATH` + `ONE_PATH`). The toolbar uses an inline React SVG component bound to `var(--mc-orange, #ff9e2c)`, the favicon wraps the mark in a `#151517` rounded square for light/dark browser tab legibility, and the README uses transparent stacked light/dark SVGs with pure vector `<path>` `BAR1` lettering switched via `<picture>`.

**Tech Stack:** SVG, React 19, TypeScript 5.9, Tailwind CSS v4, Vitest, Testing Library, Inkscape (visual verification).

**Spec:** `docs/superpowers/specs/2026-12-06-bar1-svg-logo-design.md`

## Global Constraints

- App UI dark palette: `var(--mc-orange, #ff9e2c)` / `#ff9e2c`, `#f0f0f2`, `#151517`.
- README light-mode palette: `#18181b` ring + `BAR`, `#e08214` accent `1`.
- Keep the toolbar header row `min-h-[44px]` unchanged and keep `<h1>BAR<span>1</span></h1>` intact.
- Write all temporary verification PNGs to `/tmp/bar1-logo-preview/`, never inside the repository.

---

## Tasks

- [ ] **Step 1: Save design spec & plan docs** (`docs/superpowers/specs/2026-12-06-bar1-svg-logo-design.md`, `docs/superpowers/plans/2026-12-06-bar1-svg-logo.md`)
- [ ] **Step 2: Create SVG favicon & wire `frontend/index.html`** (`frontend/public/favicon.svg`, `frontend/index.html`)
- [ ] **Step 3: TDD `Bar1LogoMark` & integrate into `Toolbar.tsx`** (`frontend/src/components/Bar1LogoMark.test.tsx`, `frontend/src/components/Toolbar.test.tsx`, `frontend/src/components/Bar1LogoMark.tsx`, `frontend/src/components/Toolbar.tsx`)
- [ ] **Step 4: Create stacked README SVGs & update `README.md`** (`docs/assets/bar1-logo-dark.svg`, `docs/assets/bar1-logo-light.svg`, `README.md`)
- [ ] **Step 5: Visual verification with Inkscape + full frontend test, lint, typecheck, and build**
