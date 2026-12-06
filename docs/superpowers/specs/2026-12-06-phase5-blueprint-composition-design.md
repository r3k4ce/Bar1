# Phase 5: Constrained Blueprint Composition & Arrangement-Aware Critic

**Date:** 2026-12-06  
**Status:** Ready for user approval (builder-reviewed)  
**Scope:** Backend composition engine, critic, prompt pipeline, reference RAG, and offline quality evaluation (zero breaking frontend/API changes).

---

## 1. Intent & Why

Bar1 already has strong foundations (13 genre packs, 52 bundled starter clips, deterministic symbolic engines for chords/pads/bass/arps, a music-theory critic with 1-shot repair + safety clamp, and Best-of-2 melody sampling). However, real-world listening reveals three specific gaps that stop generated MIDI from feeling consistently **DAW-ready for working producers**:

1. **Aimless melodies:** Lead and counter-melody tracks wander across scale tones instead of building memorable motifs with call-and-response and phrase structure.
2. **Clashing layers:** Multi-track arrangements suffer from register crowding, simultaneous harmonic rubs (e.g., minor-2nd / minor-9th / conflicting-3rd clashes), and rhythmic clutter because existing tracks are passed only as raw note-tuple JSON and masking is only a `-0.06` soft warning.
3. **Inconsistent genre accuracy:** Genre rules live mostly as prose in `genre_blueprints.py`. The critic enforces only 2 boolean rhythm flags across 3 of 13 genres, while the symbolic engine is capped at 3 fixed presets per `(genre, role)` and 1 chord per bar.

The goal of Phase 5 is to constrain the AI **by construction** — giving it expressive musical blueprint tools compiled by Python, an explicit Arrangement Map of existing tracks, measurable genre profiles, and a motif/clash-aware critic — so cheap, fast OpenRouter flash models consistently generate **usable, genre-accurate, non-clashing MIDI**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Motivic, hook-driven melodies:** Melodies and counter-melodies exhibit clear 1–2 bar motifs with intentional repetition, variation, phrasing rests, and bar 4/8 turnarounds.
- **Clash-free multi-track layering:** New layers automatically carve out unoccupied register space and avoid simultaneous dissonant rubs with existing tracks.
- **Genre-accurate yet prompt-faithful MIDI:** All 13 genres have enforceable rhythmic, register, and articulation profiles, while the AI can still invent custom rhythms, anticipations, half-bar chord splits, and melodic contours driven by the user's prompt.
- **Multi-clip, DAW-safe Reference RAG:** Deduplicate prompt anchors, accurately detect key/mode on DAW-exported `.mid` files (even when `key_signature` is missing or defaults to `C`), and select/diversify across multiple clips per `(genre, role)`.
- **Objective quality measurement:** Provide a lightweight offline evaluation script (`scripts/eval_composition.py`) scoring all 13 genres × roles across motif coherence, clash rate, and genre-profile alignment.
- **Full API & UI backward compatibility:** Existing endpoints (`/api/tracks/generate`, `/api/tracks/refine`, `/api/tracks/extend`, `/api/tracks/compose`, `/api/references/*`) keep their existing request/response contracts (only optional additive telemetry fields on `UsageStats` if needed).

### Non-Goals
- **Drums / drum-lock / drum export:** Explicitly out of scope. Drums in Bar1 are strictly a beat reference while sketching; producers build their own drums in their DAW.
- **Frontend UI redesign:** Multi-take auditioning UI, surgical bar-range regeneration UI, and model-tier toggles are deferred to Phase 6.
- **Sourcing/bundling external third-party MIDI packs right now:** Phase 5 upgrades the ingestion & retrieval machinery so curated CC0 or commissioned packs can be dropped in cleanly later, without blocking on external asset sourcing.

### Anti-Goals (Failure Modes to Prevent)
- **Preset-sounding rigidity:** Blueprints must *expand* rhythmic and melodic freedom beyond the current 3 hardcoded presets; every genre must support custom LLM-authored rhythm grids and contours.
- **Over-rejecting creative user prompts:** Numeric genre-profile heuristics (density, syncopation ratio) must guide prompting and rank Best-of-N candidates rather than hard-rejecting an intentional user prompt (e.g., *"sparse ambient lead in deep house"*).
- **Silent regression on models that ignore blueprints:** If a model omits blueprint fields and returns raw `"bars"`, the pipeline must seamlessly parse, critique (with the upgraded clash/motif/genre critic), repair, and clamp it.

---

## 3. Approaches Considered

| Approach | Summary | Trade-offs |
|---|---|---|
| **1. Smarter Context + Strict Critic Only** | Keep raw-note `"bars"` LLM output; add Arrangement Map, numeric genre critic, and motif scoring. | Fastest to build, full raw-note freedom, **but** small flash models still struggle doing pitch spelling + voice-leading + collision math in JSON, relying heavily on repair/clamping. |
| **2. Hybrid "Musical Blueprint → Deterministic Compiler" + Arrangement/Genre/Motif Critic *(Chosen)*** | Give the LLM programmable symbolic rhythm grids (chords/pads/bass/arps) and motif-first relative degree blueprints (melody/counter-melody), compiled by Python around existing tracks' registers & harmony, gated by an upgraded clash/genre/motif critic. | **Biggest jump in usable, genre-accurate, non-aimless MIDI** while staying cheap and fast on flash models. Requires careful blueprint grammar design so outputs feel expressive rather than boxy. |
| **3. Model-Tier Routing + Multi-Take Producer UI** | Expose 2–3 auditionable takes in UI, add surgical bar-range redo, optionally route melodies to stronger model tiers. | Great product multiplier, **but** doesn't fix structural clashing, genre drift, or raw-pitch errors on its own. Deferred to **Phase 6** on top of Approach 2. |

**Why Approach 2:** It solves all three producer pain points at the architectural root without inflating API cost or latency, while keeping raw `"bars"` as a clean fallback.

---

## 4. Architecture & Component Design

### Pillar 1: Arrangement Map & Inter-Track Clash Prevention

#### 1.1 `arrangement.py` — Computed Arrangement Context
Create a pure-Python module `backend/src/bar1_backend/arrangement.py` that inspects `existing_tracks`, `settings`, `genre`, `instrument`, and `role` to produce a structured `ArrangementContext`:
- **Per-existing-track summary:** track name, inferred role, MIDI min/max/median (and pitch names), active beat-in-bar onset histogram (16th-grid buckets), and average notes/bar.
- **Bar-by-bar occupied register bands:** for each bar `1..loop_bars`, the combined non-bass MIDI range `[occ_low, occ_high]` and per-beat active pitch classes.
- **Open rhythmic pockets:** beat windows within a 4/4 bar where existing non-bass layers are relatively quiet (for call-and-response placement).
- **Target register band (`target_low_midi`, `target_high_midi`) for the new track:**
  - Start from `genre.role_recipes[role].register_hint` (if available and valid within `instrument.octave_range`), intersected with `instrument.octave_range`.
  - If non-bass existing tracks occupy >60% of that band and the instrument has room above or below (e.g., melody moving above chords, or chords dropping to lower-mid shells below a lead), shift the recommended target window cleanly away from the occupied median while staying inside `instrument.octave_range`.
- **Prompt formatting:** Render `ArrangementContext` as a concise, human-readable text block (~80–140 tokens) injected into `build_generate_user_prompt`, `build_refine_user_prompt`, and `build_extend_user_prompt` *alongside* the compact existing tracks JSON so the LLM immediately sees occupied registers, open pockets, and its assigned register lane without doing mental math.

#### 1.2 Upgraded Inter-Track & Monophony Critic (`critic.py`)
Extend `critique_track` and `clamp_track_violations` in `backend/src/bar1_backend/critic.py`:
- **Simultaneous harmonic rub detection (`inter_track_clash`, hard issue):**
  - Compare candidate notes against tiled `existing_tracks` notes that overlap in time (overlap `>= 0.25` beats) on strong beats or held durations (`>= 0.5` beats).
  - Flag **hard** clashes when two simultaneous notes form a harsh dissonance that is *not* justified by the active bar chord:
    - Minor 2nd (`1` semitone) or minor 9th (`13` semitones) against an existing track's chord/bass tone, unless the candidate note is a brief chromatic passing tone (`< 0.5` beats) that resolves stepwise.
    - Major-vs-minor 3rd cross-relation against the active chord/existing track (e.g., playing E natural over an Eb in a Cm7 bar).
  - Add `inter_track_clash` to `CLAMPABLE_CATEGORIES`: clamping snaps the clashing note to the nearest chord tone (or non-clashing scale tone) inside the target register.
- **Register crowding promotion (`register_masking`):**
  - Keep moderate overlap (`45%–65%`) as a `soft` advisory.
  - Promote severe overlap (`> 65%` of notes within `±3` semitones of another non-bass track when the instrument has at least 24 semitones of range) to a **hard** issue (`register_crowding`) with a concrete octave-shift recommendation (`"shift melody up into G4-G5 to clear 'Rhodes Chords' in C3-E4"`).
  - Add `register_crowding` to `CLAMPABLE_CATEGORIES`: if repair doesn't resolve it, deterministically shift the track's phrase register by `±12` semitones into the clearest unoccupied window within `instrument.octave_range`.
- **Lead monophony check (`lead_polyphony`, hard issue for `melody` and `counter_melody`):**
  - Flag simultaneous onsets (`<= 0.05` beats apart) in `melody` or `counter_melody` unless the user's prompt explicitly asks for harmonized/double-stop/octaves/chords.
  - Clamp by keeping the top voice (highest MIDI, tie-breaking by velocity) and trimming overlapping tails cleanly.

---

### Pillar 2: Programmable Symbolic Compilers & Numeric Genre Profiles

#### 2.1 Harmonic Rhythm Upgrade (Half-Bar Splits & Anticipations)
- Keep `LoopSettings.chords` as `list[str]` (length 4 or 8) for 100% frontend/API compatibility.
- Extend chord-bar parsing in `theory.py`, `symbolic.py`, `melody_compiler.py`, `critic.py`, and `describe_chord_tones` to support **optional half-bar chord splits** inside a bar string using `"|"` (e.g., `"Dm7 | G7"` → `Dm7` on beats `[0.0, 2.0)`, `G7` on beats `[2.0, 4.0)`). Single chord strings without `"|"` behave identically to today (`[0.0, 4.0)`).
- *(Call — parse-only on suggestions/inference):* Keep `suggest_chord_progression` (`genres.py`) and `infer_chords_from_tracks` (`theory.py`) emitting 1 chord per bar so frontend chord-chart chips and existing tests remain untouched; `"|"` half-bar splits are activated whenever provided by the user or emitted by the LLM in `SymbolicDirective.chords` / `MelodyBlueprint.chords`.
- Support **bar-transition anticipations** (e.g., a slot at beat `3.5` or `3.75` flagged with `anticipate_next: true` voices the *next* bar's chord instead of the current bar's chord — essential for Lo-Fi/Neo-Soul, Jazz, Bossa, and Pop).

#### 2.2 Programmable Symbolic Directives (`symbolic.py`)
Expand `SymbolicDirective` while keeping all existing Phase 3 fields and presets 100% backward-compatible:
- **Custom rhythm grids (`bar_patterns`):** Optional per-bar (or 2-bar repeating) slot list so the LLM can compose *arbitrary* genre-authentic rhythms instead of picking only from fixed enums:
  - For `chords` / `pad`: `[beat_in_bar, duration_beats, accent_level, anticipate_next?]` where `accent_level` is `"ghost" | "soft" | "normal" | "accent"` (or velocity delta) and optional `roll_beats` (e.g., `0.02..0.05` for Neo-Soul/Jazz rolled chords).
  - For `bass`: `[beat_in_bar, duration_beats, tone_token, accent_level]` where `tone_token` is one of `"root" | "fifth" | "third" | "seventh" | "octave" | "approach" | "passing"` (compiled deterministically against the active chord and next bar's root, with strict monophony).
  - For `arp`: optional custom `step_mask` / `degree_order` (list of chord-tone indices + rests `"."`) so the LLM can craft syncopated plucks and genre-specific ostinatos instead of strictly mechanical 16th runs.
- **Arrangement-aware register targeting:** Pass `existing_tracks` (or `ArrangementContext`) into `compile_symbolic_directive` and `compose_symbolic_track` so `_compute_chord_register` and `_build_arp_pool` automatically bias voicings away from already-occupied non-bass registers.
- **Genre articulations:** Support subtle `strum_roll` (e.g., `+0.02` beat staggered voice onset on Neo-Soul/Jazz/Bossa chords) and velocity phrasing curves per genre.

#### 2.3 Measurable Numeric Genre Profiles (`genre_blueprints.py` & `critic.py`)
Add a structured `GenreMetricsProfile` per `(genre_id, role)` across all 13 genres (with sensible defaults per role) specifying:
- `notes_per_bar_range: tuple[float, float]` (expected density band)
- `min_syncopation_ratio: float` / `max_syncopation_ratio: float` (fraction of onsets off whole beats `0, 1, 2, 3`)
- `median_duration_range: tuple[float, float]` (staccato vs. sustained feel)
- `register_band: str` (parsed directly from the existing `register_hint` strings in `genre_blueprints.py`)

**Enforcement policy (decided):**
- **Hard issues** remain reserved for objective musical/arrangement failures and strict genre dealbreakers (`octave_range`, `bass_polyphony`, `lead_polyphony`, `scale_clash`, `chord_clash`, `inter_track_clash`, `register_crowding`, and core `genre_rhythm` flags like reggae offbeat skank and deep-house/trance kick-dodging bass).
- **Genre-profile fit (`score_genre_fit` in `[0.0, 1.0]`)** *(Call — zero penalty on `CriticReport.score`)*: Genre-profile soft advisories emitted by `critique_track` carry **0.0 penalty on `CriticReport.score`** (they serve strictly as repair-prompt guidance when a hard issue triggers repair). `score_genre_fit` influences Best-of-N ranking solely inside `score_melodic_craft` (under the existing lexicographic `selection_key = (report.score, -len(hard_issues), melodic_craft, -index)`). This guarantees a bland track that matches density never beats a stronger motivic hook or a prompt-faithful creative deviation on `report.score`.

---

### Pillar 3: Motif-First Melody Blueprint Compiler & Upgraded Melodic Craft

#### 3.1 `melody_compiler.py` — Relative Motif Blueprint → Realized MIDI
Create `backend/src/bar1_backend/melody_compiler.py` defining a compact, expressive `MelodyBlueprint` schema that the LLM may emit under `"melody_blueprint": { ... }` for `melody` and `counter_melody` roles:

```json
{
  "name": "Velvet Dorian Hook",
  "instrument_id": "electric_piano_1",
  "musical_summary": "Syncopated 2-bar Dorian hook with bar-4 lift and turnaround",
  "melody_blueprint": {
    "register": "high",
    "motifs": {
      "A": [
        [0.5, 0.75, "5", "normal"],
        [1.25, 0.5, "7", "accent"],
        [1.75, 1.0, "9", "accent"],
        [3.25, 0.5, "step-1", "soft"]
      ],
      "B": [
        [0.25, 0.75, "3", "normal"],
        [1.5, 1.25, "1", "soft"]
      ]
    },
    "bars": [
      {"bar": 1, "motif": "A", "op": "state"},
      {"bar": 2, "motif": "B", "op": "answer", "shift": 0},
      {"bar": 3, "motif": "A", "op": "sequence", "shift": 1},
      {"bar": 4, "motif": "B", "op": "turnaround", "resolve": "5"}
    ]
  }
}
```

**Supported pitch tokens (compiled against each bar's active chord & key/mode):**
- Chord-tone targets: `"1"` (root), `"3"`, `"5"`, `"7"`, `"9"`, `"11"`, `"13"` (resolved to the chord's actual quality, e.g., minor vs. major 3rd, flat vs. major 7th, falling back cleanly to the nearest scale degree if the chord lacks an extension).
- Relative melodic motion from the previous realized note: `"step+1"`, `"step-1"`, `"step+2"`, `"step-2"`, `"leap+3"`, `"leap-3"`, `"same"`.
- Expressive color: `"approach"` (chromatic or diatonic half/whole step leading into the *next* note, respecting the genre's `chromatic_tolerance`).

**Supported bar operations (`op`):**
- `"state"` — realize motif as written
- `"repeat"` — repeat motif with subtle velocity/duration phrasing
- `"sequence"` — diatonically transpose motif by `shift` scale steps (`-3..+3`) while snapping strong beats to active chord tones
- `"answer"` — resolve motif downward/inward toward stable chord tones (`1`, `3`, `5`) with breathing rest at bar end
- `"embellish"` — add a tasteful passing/neighbor pickup or rhythmic anticipation while preserving motif landmarks
- `"turnaround"` — lead smoothly into bar 1's chord root/3rd/5th (or requested `resolve` degree)
- `"rest"` — intentional bar of silence (useful for sparse `counter_melody` call-and-response)

**Deterministic guarantees inside `compile_melody_blueprint`:**
1. Realizes pitches strictly inside the unoccupied `ArrangementContext` target register band (clamped to `instrument.octave_range`).
2. Avoids simultaneous minor-2nd / minor-9th rubs against `existing_tracks` by choosing the nearest non-clashing chord/scale tone when a collision occurs.
3. Enforces strict lead monophony (trimming note durations before the next onset with a clean articulation gap).
4. Applies phrase-level velocity shaping (never flat) and genre-appropriate articulation.

**Fallback & `extend_track` policy:** If the LLM omits `melody_blueprint` (or if parsing/compiling fails) and provides raw `"bars"`, `openrouter.py` falls back cleanly to normalizing `"bars"` — identical to how `symbolic` falls back to `"bars"` today. *(Call):* `extend_track` remains **raw-`"bars"`-only** (bars `"5".."8"`) so `melody_compiler.py` stays strictly whole-loop (`1..loop_bars`), while `extend_track` still gains the Arrangement Map, deduplicated reference context, upgraded clash/motif/genre critic, and Best-of-3 melody sampling.

#### 3.2 Upgraded `score_melodic_craft` & Best-of-3 Sampling (`critic.py`, `openrouter.py`)
Upgrade `score_melodic_craft` to directly measure what makes a melody feel intentional instead of aimless:
- **Motivic self-similarity with variation (weight `0.24`):** Compare bar-level rhythm-onset & interval-direction fingerprints across bars (e.g., bar 1 vs. bar 3, or bar 1–2 vs. bar 5–6). Reward clear thematic recurrence (`0.40–0.85` similarity) and penalize both *zero recurrence* (aimless noodling) and *100% verbatim copy-paste* (stale loop).
- **Contour & leap recovery (weight `0.20`):** Keep smooth stepwise preference, plus reward leaps (`>= 5` semitones) that resolve stepwise in the opposite direction.
- **Harmonic phrasing & cadence (weight `0.20`):** Strong-beat chord tones + clear resolution on final bar.
- **Phrase breathing & rhythmic variety (weight `0.16`):** Reward intentional rests between phrases (15%–45% silence ratio) instead of wall-to-wall notes, plus varied note durations.
- **Velocity expression & genre-profile fit (weight `0.20`):** Combine velocity dynamics + `score_genre_fit` so genre-authentic hooks win tie-breaks.

Update default `OPENROUTER_MELODY_BEST_OF_N` from `2` to `3` (temperatures `(0.65, 0.85, 0.75)` — already defined in `_PAIRED_TEMPERATURES`) for `melody` / `counter_melody` generation and extension.

---

### Pillar 4: Reference RAG Deduplication, Key Inference & Offline Eval Harness

#### 4.1 Prompt Deduplication (`prompts.py`)
- Currently `_genre_guidance_block` injects `few_shot_c_bars` *and* `_reference_block` injects a matching `reference_starters.py` clip — often containing nearly identical notes.
- Rule: When a reference MIDI clip is selected for the active `(genre, role)`, **omit the redundant `few_shot_c_bars` block** (or only include `few_shot_c_bars` when `reference_id == "none"` or no role-matched reference exists). This trims prompt tokens and reduces cliché anchoring.

#### 4.2 Smarter MIDI Key Inference & Multi-Clip Retrieval (`references.py`)
- **Single-track & key-safe parsing (`parse_midi_reference_bytes` / `detect_midi_key_and_mode`):**
  - Instead of blindly merging all non-channel-9 tracks from an uploaded multi-track `.mid`, select the primary pitched track (or merge only when a file has a single pitched track) so multi-track DAW files don't turn into mud.
  - Add deterministic **pitch-class-duration key/mode inference** (Krumhansl-Schmuckler major/minor correlation weighted by note duration and bass/lowest-note emphasis). Use the MIDI `key_signature` meta tag only when it is explicitly present *and* does not strongly contradict the detected pitch-class distribution; otherwise use the inferred key root & mode family. (Any curated bundled packs added in the future can also be normalized/tagged cleanly on ingest.)
- **Prompt-aware multi-clip retrieval (`retrieve_reference_context`):**
  - Score candidate clips matching `(genre_id, compatible_role)` by:
    1. User-uploaded clips preferred when matching role/genre,
    2. Exact role match + `mode_family` match,
    3. **Density/mood fit** against `jev_density_label` / prompt keywords (e.g., sparse vs. busy, staccato vs. sustained),
    4. Deterministic tie-breaking variety (e.g., rotating/selecting based on a hash of prompt + key so multiple clips in the same genre/role are actually utilized instead of always picking index 0).

#### 4.3 Offline Composition Eval Harness (`scripts/eval_composition.py`)
Create a standalone CLI script `scripts/eval_composition.py`:
- **Offline deterministic mode (default, zero API cost):** Runs symbolic compilers, melody blueprint compiler (over representative blueprints), arrangement-aware layering (chords → bass → melody → counter-melody stacks), and the upgraded critic across **all 13 genres × 4+ roles**, printing a pass/fail table with hard-issue count, clash count, motif score, and genre-fit score.
- **Optional live-OpenRouter mode (`--live --model <id> --genres <subset>`):** Calls the real OpenRouter pipeline on a curated prompt suite and reports blueprint adoption rate, repair rate, clamp rate, clash rate, motif score, and genre-fit score so prompt/model changes can be measured objectively.

---

## 5. Decisions & What's Left to the Builder

### Settled Calls
- **Drums remain completely untouched** (explicit non-goal).
- **API & UI stay 100% backward-compatible**; additive optional fields on `UsageStats` (e.g. `blueprint_mode: Literal["symbolic", "melody_blueprint", "raw_bars"] | None = None`) are fine if useful for observability, without breaking existing frontend types.
- **Blueprints are preferred defaults, raw `"bars"` remains a first-class fallback** (especially for `extend_track` and targeted bar edits in `refine_track`).
- **Hard vs. Soft critic boundary:** Hard-fail clashes, range, monophony, and core genre dealbreakers; score stylistic genre metrics (`score_genre_fit`) for Best-of-N ranking and soft repair guidance.
- **Best-of-N default for melodies** bumps from `2` to `3` (still configurable via `OPENROUTER_MELODY_BEST_OF_N`).

### Left to the Builder
- Exact numeric threshold tuning for each of the 13 `GenreMetricsProfile` entries (verified against existing starter clips and `test_critic.py` so every bundled starter clip scores cleanly in its own genre).
- Internal helper decomposition inside `arrangement.py`, `melody_compiler.py`, `symbolic.py`, and `critic.py`.
- Exact JSON repair prompt wording when a `melody_blueprint` fails validation.
- Unit & integration test structure (following TDD and verifying `uv run pytest`, `ruff`, `mypy`, and `scripts/check.py`).
