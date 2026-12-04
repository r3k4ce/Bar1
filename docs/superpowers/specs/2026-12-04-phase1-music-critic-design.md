# Bar1 — Phase 1: Music-Theory Critic, Implied Chord Detection & Auto-Repair

Date: 2026-12-04
Status: Approved

## Intent and why

Today `OpenRouterClient._complete_with_repair` only validates JSON structure and basic beat/duration bounds, and leaves new tracks harmonically unanchored when the Chord Chart is blank. Phase 1 adds deterministic music-theory verification, automatic implied chord inference from existing tracks, targeted bar-by-bar LLM repair, and a deterministic pitch/range/monophony safety clamp so generated, refined, and extended loops stay in key, locked to the harmony, inside each instrument's range, and true to genre rhythm rules.

## Goals

### 1. Scale, Chord-Symbol & Instrument Range Utilities (`backend/src/bar1_backend/theory.py`)
- Define canonical pitch-class intervals for all 8 `KeyMode`s (`major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `harmonic_minor`, `pentatonic_minor`) and expose `scale_pitch_classes(key_root, key_mode) -> set[int]`.
- Add `parse_octave_range(octave_range: str) -> tuple[int, int]` parsing `InstrumentSpec.octave_range` (e.g. `"E1-G3"` → `(28, 55)`).
- Add `chord_pitch_classes(symbol: str) -> tuple[int | None, int | None, set[int]]` returning `(root_pc, slash_bass_pc, tone_pcs)`: normalize common symbols `pychord` rejects (`Maj7` → `maj7`, `7alt` → dominant altered tones matching `frontend/src/music/chords.ts`, slash bass `/X`), and fall back to `(root_pc, slash_bass_pc, {root_pc})` if a custom user chord suffix is still unparseable. *(Builder-check call: ensures `G7alt`, `A7alt`, and `EbMaj7` in `genres.py` never silently drop chord-tone checking.)*
- Add `infer_chords_from_tracks(tracks, key_root, key_mode, loop_bars) -> list[str]`: when `settings.chords` has no non-empty symbols and source tracks are non-empty, infer one `pychord`-parseable chord symbol per bar (`loop_bars` = 4 or 8; 4-bar tracks tile across bars 5–8) by scoring each bar's weighted pitch-class profile (weighting lowest bass notes, strong beats `0.0/1.0/2.0/3.0`, and note duration) against diatonic triads and seventh chords in `key_root` / `key_mode` (returning `""` for bars with no existing notes).
  - *Builder-check call (`pentatonic_minor` candidate pool):* for `pentatonic_minor`, score against natural-minor diatonic chords (`i, III, iv, v, VII`) while penalizing candidate tones not present in the bar's actual notes so non-pentatonic chords (e.g. `iv`) are inferred only when those notes appear in the existing tracks.
  - *Builder-check call (`refine_track` & `extend_track` inference):* on `generate_track`, infer from `existing_tracks`; on `refine_track`, infer from `other_tracks` only (never `target_track`, so a user can refine harmony); on `extend_track`, infer from `other_tracks` if non-empty, otherwise from `target_track` bars `1..4` (mirrored into `5..8`). Feed inferred chords into prompt conditioning (`"Inferred N-bar Chord Chart from existing tracks"`) and into the critic.

### 2. Machine-Checkable Genre Rules (`backend/src/bar1_backend/genres.py`)
- Extend `GenrePack` with defaulted critic fields:
  - `chromatic_tolerance: Literal["strict", "moderate", "chromatic"] = "moderate"` (`"strict"` for `classic_trance`, `techno_acid`, `synthwave`, `reggae_dub`, `cinematic_ambient`, `afrobeat`, `trap_dark_rnb`; `"moderate"` for `deep_house`, `uk_garage`, `funk`; `"chromatic"` for `jazz_swing`, `lofi_neosoul`, `bossa_nova`).
  - `bass_avoid_downbeat: bool = False` (`True` for `classic_trance`, `deep_house`).
  - `offbeat_chords_only: bool = False` (`True` for `reggae_dub`).

### 3. Pure-Python Music-Theory Critic (`backend/src/bar1_backend/critic.py`)
- Expose `CriticIssue(severity: Literal["hard", "soft"], bar: int | None, category: str, message: str)` and `CriticReport(score: float, hard_issues: list[CriticIssue], soft_issues: list[CriticIssue], summary: str)` with `score` in `[0.0, 1.0]` (reusable directly in Phase 4 Best-of-N ranking).
- Expose `critique_track(track, settings, instrument, existing_tracks, genre, role, effective_chords, check_bar_range) -> CriticReport`.
- `check_bar_range` is `(1, track.bars)` for generate/refine and `(5, 8)` for `extend_track` so bars `1..4` are never flagged or modified during extension.
- Checks:
  - **Octave range (`octave_range`, HARD):** any note MIDI outside `parse_octave_range(instrument.octave_range)`.
  - **Allowed pitch classes per bar:** union of `scale_pitch_classes(key_root, key_mode)` and bar chord tones from `effective_chords[bar-1]` via `chord_pitch_classes` (so explicit borrowed/altered chords like `G7#9`, `A7b9`, `G7alt`, `Dbmaj7` are always allowed in their bar).
  - **Bass chord-tone lock (`chord_clash`, HARD):** when `role == "bass"` or `instrument.category == "Bass"` and the bar has a non-empty chord, the first/strongest bass note in `[0.0, 1.5)` (prioritizing earliest beat, breaking ties by highest velocity/longest duration) must belong to that bar's chord tones (or explicit slash bass). *(Builder-check call: allows chord-tone inversions/3rds like `reggae_dub` bar 2 `Eb2` over `Cm` while catching genuine root/chord clashes.)*
  - **Scale/harmony clash (`scale_clash`, HARD/SOFT by `chromatic_tolerance`):**
    - *Builder-check call (consistent tiering & clamping scope):*
    - `"strict"`: any sustained (`>= 0.5`) or strong-beat (`0.0/1.0/2.0/3.0`) out-of-set note is HARD; brief weak-beat passing tones are SOFT unless >15% of checked notes are out-of-set (then HARD).
    - `"moderate"`: any sustained (`>= 0.75`) or downbeat (`0.0/2.0`) out-of-set note is HARD, and total out-of-set >10% is HARD; short non-downbeat passing tones (`<= 0.5`) within 10% are allowed (SOFT).
    - `"chromatic"`: passing/approach notes (`duration < 0.75` or resolving by 1–2 semitones to the next note) are allowed; sustained (`>= 1.0`) non-resolving out-of-set notes or >25% out-of-set ratio are HARD.
  - **Bass monophony (`bass_polyphony`, HARD):** when `role == "bass"` or `instrument.category == "Bass"`, simultaneous notes starting within `0.05` beats of each other are HARD.
  - **Genre rhythm rules (`genre_rhythm`, HARD when track has ≥4 checked notes):**
    - `bass_avoid_downbeat`: bass track with >60% of active bars placing a bass onset at beat `0.0` (within `0.05` beats) triggers HARD diagnostic.
    - `offbeat_chords_only`: applies when `role == "chords"`, or *(builder-check call)* when `role is None`, `instrument.category != "Bass"`, and the track contains ≥2 simultaneous-note chord onset groups (≥2 notes starting within `0.06` beats). Triggers HARD diagnostic when >50% of chord onset groups land on whole-beat downbeats (`beat_in_bar % 1.0 < 0.08` or `> 0.92`) rather than off-beats (`0.5, 1.5, 2.5, 3.5` or syncopations).
  - **Cross-track register masking (`register_masking`, SOFT):** non-bass layer with >60% of checked notes overlapping within ±3 semitones and overlapping beat intervals with an existing non-bass track adds a SOFT penalty and advisory hint.
  - **Bar coverage (`sparse_bars`, SOFT):** empty bars inside `check_bar_range` apply a modest SOFT penalty without triggering repair on legitimately sparse parts (e.g., brass stabs, bell fills, turnarounds).

### 4. Deterministic Safety Clamp (`clamp_track_violations` in `backend/src/bar1_backend/critic.py`)
- Applied after the LLM take (and optional repair) ONLY when hard clampable issues remain (`octave_range`, `bass_polyphony`, `scale_clash`, `chord_clash`).
- On `extend_track`, strictly operates only on notes with `start_beat >= 16.0` (bars `5..8`), leaving bars `1..4` verbatim.
- Shifts out-of-range notes by whole octaves (`±12`) into `[min_midi, max_midi]` (preserving pitch class; falling back to bound clamp only if needed).
- Resolves simultaneous bass collisions by keeping the single note matching the bar's chord root (or lowest valid chord/scale tone).
- Snaps remaining hard out-of-allowed-set pitches (including only the excess out-of-set notes when a ratio threshold tripped) and clashing bass `[0.0, 1.5)` notes to the nearest allowed pitch inside `[min_midi, max_midi]`—preferring bar chord root/slash-bass for clashing bass `[0.0, 1.5)` notes, and bar chord tones then scale tones otherwise—updates both `midi` and `pitch`, removes exact `(start_beat, midi)` duplicates introduced by snapping, and sorts by `(start_beat, midi)`. *(Builder-check call: keeps intentional brief passing tones untouched whenever a track is within its genre's ratio allowance.)*
- Returns `(clamped_track, clamp_count)`.

### 5. OpenRouter Pipeline & Telemetry Integration (`openrouter.py`, `prompts.py`, `main.py`, `schemas.py`)
- **Repair gate *(builder-check call)*:** musical LLM repair triggers strictly on `bool(report.hard_issues)` (never on `SOFT` `register_masking` or `sparse_bars` alone, keeping clean takes at 0 extra LLM calls). When triggered, soft advisories (including `register_masking`) ride along in the repair prompt, and `register_masking` lowers `CriticReport.score` for best-take selection and Phase 4 ranking.
- Shared single-repair budget per request: at most 1 repair LLM call total across JSON parse repair and musical critic repair. If JSON parse repair was already consumed, skip musical LLM repair and run the deterministic safety clamp directly if needed.
- On musical repair: pass concise bar-by-bar hard diagnostics (plus any soft advisories) back to the LLM; re-critique the repaired take and keep whichever of `(original, repaired)` achieves the higher `CriticReport.score` (breaking ties by fewer hard issues). Then apply `clamp_track_violations` if hard clampable violations still remain.
- On `generate_track`: pass `jev_role`; on `refine_track` and `extend_track`, infer role lightly from `instrument.category` (`"Bass"` → `"bass"`, `instrument.id == "pad_2_warm"` → `"pad"`, `instrument.id == "lead_2_sawtooth"` → `"melody"`, else `None`).
- Keep the frontend UI untouched. Add backwards-compatible optional fields to `UsageStats` (`critic_repaired: bool = False`, `critic_clamped: int = 0`).
- Jev deterministic refinement fast-path (`transpose_up_octave`, `softer`, `louder`, etc.) continues bypassing LLM and critic unchanged.

## Non-goals / Anti-goals

- No frontend UI changes, badges, or new controls.
- No multi-round (>1) LLM repair loops or Best-of-N parallel sampling (Phase 4).
- No role-tagged reference MIDI overhaul or symbolic arp/bass/chord generators (Phases 2 and 3).
- Never modify bars `1..4` during `extend_track`, and never let an LLM repair worsen a take's score.

## Constraints

- Pure Python with existing dependencies (`pychord`, Pydantic, stdlib); zero new packages.
- Critic + clamp runs in <5 ms per track.
- Existing `test_openrouter.py` / `test_api.py` behaviors remain green (sparse mock fixtures do not trigger spurious repairs), and `uv run scripts/check.py` (including ≥80% backend branch coverage) passes.

## Approaches considered

1. **Critic-in-Loop Repair + Deterministic Safety Clamp, Silent UI (chosen):** 0 extra LLM calls on clean takes, targeted bar-level LLM repair for structural/rhythmic issues clamping can't fix, deterministic clamp as final safety net, clean reusable `CriticReport.score` for Phase 4, zero UI clutter.
2. **Deterministic Clamp Only (rejected):** Zero extra LLM calls, but cannot fix empty/wrong-genre rhythms or cross-track masking, and heavy pitch snapping can flatten melodies.
3. **Critic + Repair + Visible UI Badge (rejected):** Adds frontend schema/component changes and rack visual noise not needed for Phase 1.

## Left to the builder

- Exact numeric score penalty weights per issue category (as long as hard issues outweigh soft issues and scores stay in `[0.0, 1.0]`), chord-inference candidate tie-breaking weights, internal helper decomposition, and TDD test organization.
