# Bar1 Custom SVG Logo — Short Design

- **Intent & Why:** Give Bar1 a consistent, razor-sharp vector brand identity based on the clockwise-arrow + `1` / `BAR1` reference image—adding the missing favicon, upgrading the toolbar's placeholder orange dot, and replacing the plain text heading in `README.md`—while harmonizing with Bar1's existing dark-studio UI palette.
- **Goals:**
  1. Clean geometric SVG recreation of the clockwise circular loop arrow enclosing a bold `1` (smoothing out JPEG compression softness and the small notch where the arc meets the arrowhead).
  2. **Favicon:** `frontend/public/favicon.svg` (icon mark on a `#151517` rounded square so it stays legible on both light and dark browser tabs), wired into `frontend/index.html`.
  3. **Toolbar mark:** Reusable `frontend/src/components/Bar1LogoMark.tsx` rendered at `20×20` next to the existing `<h1>BAR1</h1>` in `frontend/src/components/Toolbar.tsx`, replacing the glowing orange dot and bound to `var(--mc-orange, #ff9e2c)` and `#f0f0f2`.
  4. **README lockups:** Transparent stacked SVGs (`docs/assets/bar1-logo-dark.svg` using `#f0f0f2` + `#ff9e2c`, and `docs/assets/bar1-logo-light.svg` using `#18181b` + `#e08214` for crisp contrast on white) with pure `<path>` vector lettering for `BAR1` (zero external font dependency), embedded in `README.md` via `<picture>` (`prefers-color-scheme`).
- **Non-Goals:** Changing Bar1's global CSS theme tokens, replacing the accessible `<h1>BAR1</h1>` text in the toolbar with an SVG wordmark, or generating legacy `.ico` / multi-size PNG bundles.
- **Anti-Goals:** Low-contrast or mushy `16px` favicon, invisible light strokes on GitHub light mode, OS-dependent font shifts in README SVGs, or increasing the `44px` toolbar height.
- **Approaches:**
  - *Approach 1 (Chosen):* Inline React `Bar1LogoMark` + dark-squircle `favicon.svg` + adaptive light/dark `<picture>` SVGs for README. Best native fit across light/dark browser tabs, GitHub themes, and app CSS tokens.
  - *Approach 2 (Rejected):* Single fixed dark-card README SVG + static `<img>` in the toolbar. Rejected because it looks like a dark sticker on GitHub light mode and loses CSS token binding.
- **Left to Builder:** Exact SVG path coordinates and proportions matched visually against the reference image, unit tests for `Bar1LogoMark` and `Toolbar`, and full build/test/visual verification.
