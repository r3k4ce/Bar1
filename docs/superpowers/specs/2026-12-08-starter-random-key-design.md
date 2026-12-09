# Random Key Selection & Key Lock for Song Starter

## Intent
Prevent genre song-starters from repeatedly landing in the same default key (`A Minor`) by automatically choosing a fresh random key root and genre-recommended mode on each starter generation, while giving users an intuitive Key Lock toggle that auto-locks whenever they pick a key manually.

## Behavior
- **Toolbar Key Pill:** Adds a compact Lock/Unlock icon button (`aria-pressed={keyLocked}`) on the right edge of the Key control (`🔓` when unlocked, `🔒` in orange when locked).
- **Default & Reset:** `keyLocked` defaults to `false` (unlocked), persists in `localStorage`, and resets to `false` on `New Loop`.
- **Auto-Lock on Manual Selection:** Changing `#key-root` or `#key-mode` manually sets `keyLocked = true`, keeping subsequent `↻` Regenerate and genre switches in the user's chosen key until unlocked.
- **Randomization Rules (`pickRandomGenreKey`):**
  - Runs when `!keyLocked` and there are no user-owned tracks (`!hasUserTracks`), both on curated genre switches (with `Auto-Groove` ON) and on `↻` Regenerate.
  - Selects a random root from `config.key_roots` and a random mode from the genre's `recommended_modes`, avoiding repeating the exact current `(key_root, key_mode)` pair back-to-back.
  - Updates `key_root` and `key_mode` synchronously in the same settings update as genre/BPM/swing before calling `POST /api/starter-groove`.
  - Leaves key and lock unchanged when selecting `Auto (from prompt)`.
