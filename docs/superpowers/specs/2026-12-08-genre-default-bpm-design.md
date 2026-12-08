# Genre-Linked Default BPM Design

## Intent
When switching genres in the Bar1 toolbar, automatically update the session tempo (`bpm`) to a clean, standard tempo for that genre alongside `swing`, `swing_grid`, and `humanize`.

## Goals & Non-Goals
- **Goals:**
  - Snap `bpm` to an explicit, musically authentic `default_bpm` whenever a curated genre is selected.
  - Keep `default_bpm` validated inside each genre's `bpm_range` on the backend as the single source of truth.
  - Keep `bpm` freely editable via the toolbar BPM control after selecting a genre.
- **Non-Goals:**
  - Do not alter `bpm` when selecting `"auto"` or when loading a saved arrangement.
  - Do not restrict manual BPM edits to `bpm_range`.

## Approaches Considered
1. **Explicit `default_bpm` on `GenrePack` -> `GenreSummary` -> `GenreOption` -> `handleSelectGenre` (Chosen):** Clean, single source of truth on the backend, produces round producer-friendly tempos, and follows the existing `default_swing` / `default_swing_grid` / `default_humanize` pattern.
2. **Frontend midpoint of `bpm_range`:** Rejected because midpoints yield awkward tempos (e.g. `107` for Funk, `137` for Classic Trance) and duplicate genre logic on the frontend.
3. **Only clamping out-of-range BPMs:** Rejected because switching from `110 BPM` into Synthwave, Funk, or Afrobeat would leave BPM unchanged instead of snapping to a genre-standard groove.

## Standard `default_bpm` Mapping
| Genre ID | `bpm_range` | `default_bpm` |
| :--- | :---: | :---: |
| `lofi_neosoul` | `(72, 96)` | `84` |
| `deep_house` | `(118, 126)` | `122` |
| `synthwave` | `(96, 122)` | `108` |
| `jazz_swing` | `(105, 165)` | `130` |
| `funk` | `(95, 120)` | `108` |
| `bossa_nova` | `(110, 138)` | `124` |
| `trap_dark_rnb` | `(115, 155)` | `140` |
| `uk_garage` | `(126, 136)` | `130` |
| `reggae_dub` | `(68, 92)` | `80` |
| `afrobeat` | `(100, 118)` | `112` |
| `cinematic_ambient` | `(64, 96)` | `80` |
| `techno_acid` | `(126, 145)` | `135` |
| `classic_trance` | `(134, 140)` | `138` |
