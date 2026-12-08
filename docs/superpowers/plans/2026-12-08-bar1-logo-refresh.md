# Bar1 Logo & Favicon Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Bar1's SVG logo mark, favicon, and README lockups with a crisp flat-vector recreation of the 4-quadrant clockwise loop ring + wide `BAR1` wordmark PNG, harmonized with Bar1's studio palette.

**Architecture:** All assets share one mathematically exact `64×64` 4-segment mark (`ARROW_ARC_PATH`, `ACTIVE_QUADRANT_PATH`, `BOTTOM_RIGHT_ARC_PATH`, `BOTTOM_LEFT_ARC_PATH`) centered at `(32, 33.5)` with `R_outer = 26.5` and `R_inner = 19.6`. `Bar1LogoMark.tsx` renders those 4 `<path>` elements with CSS token binding (`var(--mc-orange, #ff9e2c)` on the top-right quadrant), `favicon.svg` places them inside a `#151517` rounded square, and `bar1-logo-dark.svg` / `bar1-logo-light.svg` stack the mark above pure `<path>` `BAR1` lettering matching the ring width.

**Tech Stack:** SVG, React 19, TypeScript 5.9, Vitest, Testing Library, Inkscape, Python/Pillow (visual verification).

**Spec:** `docs/superpowers/specs/2026-12-08-bar1-logo-refresh-design.md`

## Global Constraints

- App dark palette: `#f0f0f2` (3 silver segments) and `var(--mc-orange, #ff9e2c)` / `#ff9e2c` (top-right active quadrant), on `#151517` rounded square (`rx="14"`) in `favicon.svg`.
- README light palette: `#18181b` (3 segments + `BAR`) and `#e08214` (top-right active quadrant + `1`).
- Keep `Toolbar.tsx` header height (`min-h-[44px]`), `<h1>BAR<span>1</span></h1>`, and `Bar1LogoMark` props (`className`, `label`, `"data-testid"`) unchanged.
- Keep `README.md` `<picture>` `prefers-color-scheme` dark/light markup intact and zero `<text>` elements in README SVGs.
- Write temporary verification PNGs only to `/tmp/bar1-logo-preview/`, never inside the repo.

## Review Focus

- `Bar1LogoMark` decorative default (`aria-hidden="true"`, no `role`) vs labeled mode (`role="img"`, `aria-label`, no `aria-hidden`) must stay intact after switching from 2 paths to 4 paths.
- `Bar1LogoMark` must assign `var(--mc-orange, #ff9e2c)` exclusively to the top-right quadrant path and `#f0f0f2` to the other three segments.
- `favicon.svg` must remain legible at `16×16` and `32×32` without quadrant gaps closing up due to subpixel aliasing.
- `bar1-logo-dark.svg` and `bar1-logo-light.svg` must share identical geometry (only fill colors differ) and align `BAR1` width (`47.5..272.5`) to the ring's outer edges.
- `Toolbar.test.tsx` and full frontend `typecheck`, `lint`, `test`, and `build` must pass cleanly.

---

### Task 1: Update `Bar1LogoMark` component and unit tests (TDD)

**Files:**
- Modify: `frontend/src/components/Bar1LogoMark.test.tsx`
- Modify: `frontend/src/components/Bar1LogoMark.tsx`

**Interfaces:**
- Produces: `Bar1LogoMark({ className, label, "data-testid" }: Bar1LogoMarkProps)` rendering `<svg viewBox="0 0 64 64">` with 4 `<path>` elements (`#f0f0f2` × 3, `var(--mc-orange, #ff9e2c)` × 1).

- [ ] **Step 1: Update `Bar1LogoMark.test.tsx` with failing assertions for the 4-quadrant mark**

Update the path-count and fill assertions in `frontend/src/components/Bar1LogoMark.test.tsx` to expect 4 `<path>` elements where paths `0`, `2`, `3` have `fill="#f0f0f2"` and path `1` (top-right quadrant) has `fill="var(--mc-orange, #ff9e2c)"`, while preserving the existing `viewBox="0 0 64 64"`, `aria-hidden`, `role="img"`, `aria-label`, and `className` assertions.

- [ ] **Step 2: Run the unit test to verify it fails**

Run: `cd frontend && npx vitest run src/components/Bar1LogoMark.test.tsx`
Expected: FAIL (`expected nodeList of length 2 to have length 4`).

- [ ] **Step 3: Implement the 4-quadrant mark geometry in `frontend/src/components/Bar1LogoMark.tsx`**

Compute and place the 4 closed SVG `<path>` constants (`TOP_LEFT_ARROW_PATH`, `TOP_RIGHT_ACTIVE_PATH`, `BOTTOM_RIGHT_ARC_PATH`, `BOTTOM_LEFT_ARC_PATH`) in the `64×64` `viewBox` centered at `(32, 33.5)` with `R_outer = 26.5`, `R_inner = 19.6`, `2.2`-unit straight horizontal/vertical quadrant gaps, symmetric clockwise arrowhead (`x = 30.4` back edge, `y = 2.9..18.1` wings, `(39.5, 10.5)` tip), and parallel diagonal start on the top-right orange path. Render all 4 paths inside `<svg>` keeping `Bar1LogoMarkProps` and `accessibilityProps` unchanged.

- [ ] **Step 4: Run `Bar1LogoMark` and `Toolbar` tests to verify they pass**

Run: `cd frontend && npx vitest run src/components/Bar1LogoMark.test.tsx src/components/Toolbar.test.tsx`
Expected: PASS (all tests in both files pass).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/Bar1LogoMark.tsx frontend/src/components/Bar1LogoMark.test.tsx
git commit -m "feat(logo): update Bar1LogoMark to 4-quadrant arrow SVG"
```

---

### Task 2: Update `frontend/public/favicon.svg`

**Files:**
- Modify: `frontend/public/favicon.svg`

**Interfaces:**
- Consumes: the 4 `<path>` definitions from `Bar1LogoMark.tsx` (Task 1).

- [ ] **Step 1: Update `frontend/public/favicon.svg` with the 4-quadrant paths**

Keep `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">`, `<rect width="64" height="64" rx="14" fill="#151517" />`, and `<g transform="translate(5.76 5.76) scale(0.82)">`, replacing the 2 old `<path>` elements with the 4 new paths (`#f0f0f2` on top-left arrow, bottom-right, bottom-left; `#ff9e2c` on top-right active quadrant).

- [ ] **Step 2: Render favicon at `16×16`, `32×32`, and `64×64` with Inkscape and verify visually**

Run:
```bash
mkdir -p /tmp/bar1-logo-preview
inkscape frontend/public/favicon.svg -w 16 -h 16 -o /tmp/bar1-logo-preview/favicon-16.png
inkscape frontend/public/favicon.svg -w 32 -h 32 -o /tmp/bar1-logo-preview/favicon-32.png
inkscape frontend/public/favicon.svg -w 64 -h 64 -o /tmp/bar1-logo-preview/favicon-64.png
```
Inspect the generated PNGs with `read_file` to confirm crispness and visible gaps even at `16×16`.

- [ ] **Step 3: Commit**

```bash
git add frontend/public/favicon.svg
git commit -m "feat(logo): update SVG favicon to 4-quadrant Bar1 mark"
```

---

### Task 3: Update stacked README lockups (`bar1-logo-dark.svg` & `bar1-logo-light.svg`)

**Files:**
- Modify: `docs/assets/bar1-logo-dark.svg`
- Modify: `docs/assets/bar1-logo-light.svg`

**Interfaces:**
- Consumes: the 4 `<path>` definitions from `Bar1LogoMark.tsx` (Task 1).

- [ ] **Step 1: Update `docs/assets/bar1-logo-dark.svg` and `docs/assets/bar1-logo-light.svg`**

Keep `viewBox="0 0 320 364"`, `width="320"`, `height="364"`, `fill="none"`, and `<g transform="translate(24 4) scale(4.25)">` containing the 4 new mark paths. Update the `BAR1` `<path>` wordmark (`x = 47.5..272.5`, `y = 286..339`) to match the PNG's wide geometric `B`, `A` (flat top apex), `R` (straight diagonal leg), and `1` (angled left flag + straight vertical stem), with zero `<text>` elements. Use `#f0f0f2` + `#ff9e2c` in `bar1-logo-dark.svg` and `#18181b` + `#e08214` in `bar1-logo-light.svg`.

- [ ] **Step 2: Render both README lockups with Inkscape and compare side-by-side against the reference PNG**

Run:
```bash
inkscape docs/assets/bar1-logo-dark.svg -w 640 -h 728 -o /tmp/bar1-logo-preview/readme-dark.png
inkscape docs/assets/bar1-logo-light.svg -w 640 -h 728 -o /tmp/bar1-logo-preview/readme-light.png
```
Composite `readme-dark.png` onto `#151517` and `readme-light.png` onto `#ffffff` into `/tmp/bar1-logo-preview/`, inspect with `read_file`, and verify silhouette fidelity against the uploaded PNG.

- [ ] **Step 3: Commit**

```bash
git add docs/assets/bar1-logo-dark.svg docs/assets/bar1-logo-light.svg
git commit -m "feat(logo): update dark and light README SVG lockups"
```

---

### Task 4: Final frontend verification

**Files:**
- Verify only (no files modified)

- [ ] **Step 1: Run full frontend typecheck, lint, unit test suite, and production build**

Run:
```bash
cd frontend && npm run typecheck && npm run lint && npm test && npm run build
```
Expected: All checks pass with exit code 0 and `frontend/dist/favicon.svg` matches `frontend/public/favicon.svg`.

- [ ] **Step 2: Clean up temporary preview directory**

Run: `rm -rf /tmp/bar1-logo-preview`
Expected: Exit code 0; `git status` shows a clean working tree.
