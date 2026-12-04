# Bar1 — Classic Trance (Dutch) Genre Design

Date: 2026-12-03
Status: Approved

## Intent and why

Add a late-90s / early-2000s Dutch classic trance genre (`Classic Trance (Dutch)`) inspired by the *Magik* and *Tranceport* era so users can generate, suggest chords for, and layer hypnotic, euphoric classic trance loops.

## Goals

- Register `classic_trance` in `GENRE_IDS` (`backend/src/bar1_backend/catalog.py`) and `GENRES` (`backend/src/bar1_backend/genres.py`), surfaced automatically via `/api/config` to the frontend genre picker and Jev auto-genre classifier.
- Encode the *Magik* / *Tranceport* musical profile: 134–140 BPM, straight `16th` grid (`default_swing=0.0`, `default_humanize=0.004`, `default_pocket_beats=0.0`), recommended modes (`minor`, `dorian`, `phrygian`, `harmonic_minor`), minor/sus2/sus4/add9 chord templates, rolling 16th/off-beat bass rules, sustained pad swells, and 16th-arp / soaring anthem melody anchors.
- Add a bundled starter reference MIDI (`builtin-classic-trance`) in `backend/src/bar1_backend/references.py` so `Reference = Auto` pairs prompt rules with a real C-minor MIDI anchor.

## Non-goals / Anti-goals

- No new General MIDI instruments or WebAudio synthesizer changes.
- No automatic BPM overwrite when selecting a genre in the toolbar (preserve existing `handleSelectGenre` behavior).
- Avoid modern big-room/EDM clichés or dense jazz chord extensions.

## Constraints

- Chord symbols in `chord_templates` must parse cleanly in both backend `pychord` and frontend `chords.ts`.
- Update backend tests that assert exact genre or starter-reference counts and verify all checks pass.

## Approaches

1. **GenrePack + Bundled Starter Reference MIDI (chosen):** Add `classic_trance` in `catalog.py` / `genres.py` plus a `builtin-classic-trance` starter MIDI in `references.py`. Gives `Reference = Auto` an authentic rolling 16th classic trance anchor out of the box.
2. **GenrePack only (not chosen):** Add `classic_trance` to `catalog.py` / `genres.py` without a starter MIDI. Slightly smaller diff, but misses automatic MIDI RAG anchoring when `Reference = Auto`.

## Left to the builder

- Exact `chord_templates`, `few_shot_c_bars` (`chords`, `bass`, `melody`), starter MIDI note sequence, and TDD test updates across `backend/tests/`.
