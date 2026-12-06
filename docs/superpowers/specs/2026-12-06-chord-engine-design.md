# Chord Engine Redesign: Genre- & Mode-Aware Harmony with Jev + LLM Integration

**Date:** 2026-12-06  
**Status:** Ready for user approval (builder-reviewed)  
**Scope:** Backend chord engine (`chord_engine.py`, `genres.py`, `jev.py`, `openrouter.py`, `prompts.py`, `schemas.py`, `main.py`), frontend chord strip, expandable chord drawer, per-bar alternatives popover, half-bar audio preview, and mid-session track re-sync (`ChannelRack.tsx`, `ChordDrawer.tsx`, `ChordBarAlternatives.tsx`, `App.tsx`, `useLoopStore.ts`, `api/client.ts`, `types/music.ts`, `music/chords.ts`, `audio/engine.ts`).

---

## 1. Intent & Why

Today, Bar1's chord strip at the top of the Channel Rack is a thin blind-shuffle bar:
1. Each of the 13 genres only has **2 hardcoded C-rooted 8-bar templates** (`genres.py`) with no titles, mood labels, or picker.
2. In 4-bar mode, it slices bars 5–8 of an 8-bar template as its own loop, often starting mid-cadence.
3. **`key_mode` is almost completely ignored** beyond swapping bar 1 from `Xm` to `X` when `key_mode == "major"` — Dorian, Phrygian, Lydian, Mixolydian, Harmonic Minor, and most Major progressions don't match the selected mode.
4. When Genre is **`Auto`**, the frontend silently hardcodes `lofi_neosoul`.
5. **Neither Jev nor an LLM** is used in the chord strip, and frontend chord preview (`chords.ts`) doesn't yet parse `A | B` half-bar splits even though the backend supports them.

The goal is to upgrade this strip into a **fast, expressive harmonic workbench** that lets producers:
- Kick off a song instantly (`$0`) by browsing genre- & mode-matched progressions with brief feeling/mood titles.
- Shape progressions interactively with FL Studio–inspired harmony controls: **Per-Bar Lock (`🔒`)**, **Harmonic Spice (`Classic` · `Lush` · `Adventurous`)**, and **Instant Per-Bar Alternatives (`▾`)**.
- Type a vibe or reharmonization request powered by **Jev (`typesafe/jev-latest`)** + the **Composer Dock's selected OpenRouter model**.
- Iterate mid-session with **Detect from tracks** and **opt-in, per-track undoable Re-sync**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Rich curated genre & mode library (`$0`, instant):** 13 genres × 6 curated progressions (78 total), each with standalone 4-bar AND full 8-bar forms, `title`, `feeling`, native `mode`, `spice`, and Roman numerals.
- **Genuine `key_mode` support** across all 8 `KeyMode`s (Major, Minor, Dorian, Phrygian, Lydian, Mixolydian, Harmonic Minor, Minor Pentatonic).
- **Real `Auto` genre resolution:** Uses Jev when enabled/available, or deterministic BPM + mode heuristics otherwise, surfacing `genre_used` in the UI.
- **FL-inspired interactive controls:**
  - **Per-Bar Lock (`🔒`):** Respected across Shuffle, Preset card selection, Spice transforms, and AI Assist/Invent.
  - **Harmonic Spice (`Classic` | `Lush` | `Adventurous`):** Drives both `$0` transforms/alternatives and LLM harmonic guidance.
  - **Instant Per-Bar Alternatives (`▾`):** 4–6 Python-computed context-aware swaps (`Color`, `Substitute`, `Borrowed`, `Leading`) with one-shot audio audition.
- **Jev + Dock LLM chord assistant:** Jev handles `Auto` genre detection, mood-to-curated selection, and simple deterministic chord transforms at near-zero cost; the Dock's selected OpenRouter model handles custom harmony, locked-bar bridging, and creative reharmonization with strict `pychord` validation.
- **Mid-session iteration:** One-click **Detect from tracks** (`infer_chords_from_tracks`) and opt-in **Re-sync tracks** banner (`Sync Backing ($0)` / `Sync All (+ AI Melodies)`), preserving every track's Undo stack.
- **Audio preview parity:** Support `A | B` half-bar splits in chord progression preview and add single-chord auditioning.
- **Full backward compatibility:** `POST /api/chords/suggest`, saved arrangements, and `localStorage` remain 100% backward-compatible.

### Non-Goals
- No drum-chord coupling or MIDI export format changes.
- No arbitrary sub-bar chord grids beyond 1 chord/bar and `A | B` half-bar splits.
- No live MIDI-keyboard chord capture.

### Anti-Goals (Failure Modes to Prevent)
- **Vertical bloat in the Channel Rack:** The Chord Drawer stays **collapsed by default** so the Channel Rack keeps its compact studio footprint during track/Piano Roll editing.
- **Destructive overwrites:** Changing chords never automatically overwrites existing tracks; Re-sync is always explicit opt-in, preserves per-track Undo, and never smashes melodic/unclassified tracks with generic symbolic chords.
- **Unplayable LLM chord symbols:** Every LLM-emitted chord segment must parse cleanly with `pychord` and Bar1's frontend chord voicing grammar before reaching the UI.

---

## 3. Approaches Considered

| Approach | Summary | Trade-offs |
|---|---|---|
| **A. Hybrid Jev Router + Rich Genre Library + Dock-Model LLM (Collapsible Drawer) *(Chosen)*** | 78 curated genre/mode progressions (`$0`) + FL-inspired Lock/Spice/Alternatives + Jev intent/mood router + Dock LLM for bespoke harmony + opt-in undoable Re-sync. | Best speed/cost/quality balance: instant `$0` browsing & alternatives, cheap Jev routing, full LLM creativity on demand, safe mid-session sync. Requires curating the 78-progression catalog upfront. |
| **B. LLM-First Dynamic Cards (Light Jev)** | Smaller static catalog; call a fast/free LLM to generate 3–4 titled cards on every genre switch or refresh. | Less static curation, **but** slower browsing, free-tier rate limits or ongoing token cost, and less consistent modal accuracy. |
| **C. Full Scaler-Style Modal Workbench** | Everything in A plus drag-to-reorder modal dialog and mandatory parallel LLM re-harmonization across all tracks. | Deepest standalone harmony editor, **but** oversized UI/backend surface and heavy LLM latency/cost for v1. |

**Why Approach A:** Fixes every weakness of the current chord strip, gives Jev a genuinely high-leverage job alongside the Dock's LLM, keeps the Channel Rack sleek, and builds a clean foundation for future harmony features.

---

## 4. Backend Architecture

### 4.1 `backend/src/bar1_backend/chord_engine.py` (New Module)
Centralizes curated progressions, `Auto` genre heuristics, deterministic transforms, locked-bar shuffling, and per-bar alternatives (`genres.py`'s `suggest_chord_progression` delegates here for backward compatibility):

- **Data types:**
  - `ChordSpice = Literal["classic", "lush", "adventurous"]`
  - `ChordAlternativeCategory = Literal["color", "substitute", "borrowed", "leading"]`
  - `ChordTransform = Literal["simplify_triads", "add_extensions", "make_spicier", "add_turnaround", "darker_color", "brighter_color"]`
  - `ChordProgressionPreset(BaseModel)`:
    - `id: str` (unique slug, e.g. `"lofi_velvet_rain"`)
    - `genre_id: str`
    - `title: str` (2–4 words, e.g. `"Velvet Rain"`)
    - `feeling: str` (brief 4–9 word emotional/vibe cue)
    - `mode: KeyMode`
    - `spice: ChordSpice`
    - `roman_numerals_4: tuple[str, ...]` (length 4)
    - `roman_numerals_8: tuple[str, ...]` (length 8)
    - `chords_c_4: tuple[str, ...]` (length 4, rooted in C)
    - `chords_c_8: tuple[str, ...]` (length 8, rooted in C)
- **Curated catalog (78 presets):** 6 progressions per genre across all 13 genres, covering each genre's `recommended_modes` plus at least one Major-family and one Minor-family option, distributed across `classic`, `lush`, and `adventurous` spice levels. Every single chord segment (including any `A | B` half-bar split) is unit-tested to parse with `pychord` and transpose cleanly across all 12 `KEY_ROOTS`.
- **Auto-genre heuristic (`infer_genre_from_settings(bpm, key_mode)`):** Deterministic fallback when `genre == "auto"` and Jev is disabled/unavailable (maps BPM + `key_mode` bands cleanly to one of the 13 genres, e.g. 134–142 minor → `classic_trance`, 118–126 dorian/minor → `deep_house`, 64–96 lydian → `cinematic_ambient`, 72–96 minor/major → `lofi_neosoul`, etc.).
- **Mode-aware listing (`list_progressions(genre_id, key_root, key_mode, bars)`):**
  - Transposes C-rooted chords to `key_root` (preserving slash bass notes and `A | B` splits).
  - Sorts **exact `key_mode` matches first** (`mode_match="exact"`), then same mode-family (`minor` vs `major`, `mode_match="family"` — with `pentatonic_minor` matching `minor`/`dorian` as `"family"`), then remaining (`mode_match="other"`).
- **Deterministic Spice & Transforms (`apply_spice_level`, `transform_chords`):**
  - `apply_spice_level(chords, key_root, key_mode, spice, locked_bars, bars)`:
    - `classic`: strips extended color tones down to clean diatonic triads/7ths.
    - `lush`: upgrades bare triads to genre/mode-appropriate 7ths/9ths/add9/sus color.
    - `adventurous`: introduces secondary dominants, altered dominants (`7#9`/`7b9`), borrowed modal colors, or half-bar `ii | V` turnarounds on cadential bars.
  - `transform_chords(...)`: implements `simplify_triads`, `add_extensions`, `make_spicier`, `add_turnaround`, `darker_color`, `brighter_color`.
  - **Hard invariant:** Never modifies indices present in `locked_bars`; validates all output symbols with `pychord`.
- **Locked-bar Shuffle/Fill (`suggest_progression(...)`):**
  - Empty `locked_bars`: cycles through mode-prioritized presets for `(genre_id, key_mode)` (applying `spice` if explicitly requested), returning full metadata (`progression_id`, `title`, `feeling`, `roman_numerals`, `spice`).
  - Non-empty `locked_bars`: preserves locked indices verbatim from `current_chords` and fills only unlocked slots from mode-compatible candidate progressions / diatonic transition rules, avoiding unintended back-to-back duplicate chords and providing a smooth cadence on the final bar when unlocked.
- **Instant Per-Bar Alternatives (`compute_bar_alternatives(...)`):**
  - Pure Python (`$0`, <5ms), returns 4–6 deduplicated, `pychord`-valid `ChordAlternative(symbol, category, label)` options excluding the current bar's exact symbol:
    - `color`: extension/suspension variants on the same root (`Am` ↔ `Am7` / `Am9` / `Am11` / `Asus2`).
    - `substitute`: functional substitutes (relative major/minor, `IV` ↔ `ii7`, tritone sub for dominants).
    - `borrowed`: modal interchange (`iv` in major, `bVI`, `bVII`, `bII` Phrygian, Lydian `II`).
    - `leading`: secondary dominant (`V7/next`) or half-bar `ii | V` leading into `(bar_index + 1) % bars`.

### 4.2 Jev Integration (`backend/src/bar1_backend/jev.py`)
Add `JevClient.plan_chord_assist(...) -> JevChordDecision | None` calling OpenRouter's Decisions API (`typesafe/jev-latest`, fail-open):
- **State sent to Jev:** `key`, `bpm`, `bars`, `genre`, `spice`, `current_chords`, `locked_bars`, `existing_layers` (name/instrument/role summary), and `prompt`.
- **Questions:**
  1. `genre` (only when `settings.genre == "auto"`): picks from the 13 genres + `"general"`.
  2. `route` (`choice`):
     - `"pick_curated"`: general mood/vibe/genre progression request (only eligible when `locked_bars` is empty and not asking for bar-specific edits or custom reharmonization).
     - `"deterministic_transform"`: straightforward global harmonic tweak (`simplify_triads`, `add_extensions`, `make_spicier`, `add_turnaround`, `darker_color`, `brighter_color`).
     - `"llm_compose"`: custom harmony, bar-specific edit, bridging locked bars, specific requested chords, or creative reharmonization.
  3. `transform` (`choice`): one of the 6 transforms or `"none"`.
  4. `preset_id` (`choice`): best-matching curated preset from the genre's 6 options (included directly in call 1 when `genre != "auto"`; when `genre == "auto"` and `route == "pick_curated"`, runs one fast second Decisions call over the detected genre's 6 presets).
- **Confidence gates:** `pick_curated` requires confidence `>= 0.70` (and `locked_bars` empty); `deterministic_transform` requires confidence `>= 0.75` (and `current_chords` non-empty). Anything below gate, or `force_llm=True`, or any Jev failure → fails open to `llm_compose`.

### 4.3 Generative LLM Chord Composition (`openrouter.py` & `prompts.py`)
Add `OpenRouterClient.compose_chords(...)` using the Composer Dock's selected OpenRouter model (`request.model` or `config.default_model`):
- Dedicated `CHORD_SYSTEM_PROMPT` and `build_chord_assist_user_prompt(...)` in `prompts.py` carrying key, mode, BPM, bars, genre harmonic rules, `spice`, current chords, `locked_bars` as hard constraints, existing tracks summary, and user prompt.
- Compact JSON response format:
  ```json
  {
    "title": "Midnight Drift",
    "feeling": "Dreamy, melancholic late-night sway",
    "chords": ["Am9", "Fmaj9", "Dm9", "E7#9"],
    "roman_numerals": ["i9", "VImaj9", "iv9", "V7#9"]
  }
  ```
- **Validation & 1-shot repair:** Exact length `bars` (4 or 8), every locked bar preserved verbatim, every chord segment (including `A | B`) parseable by `pychord` and Bar1's supported chord grammar. On failure, runs 1-shot repair retry; if still invalid, raises `GenerationParseError` (HTTP 422).

### 4.4 Track Role Persistence & Safe Re-sync (`schemas.py`, `main.py`, `openrouter.py`)
- *(Call — persist optional `role` on `TrackData`):* Add `role: MusicalRole | None = None` to `TrackData` (in both `schemas.py` and `frontend/src/types/music.ts`), populated on track creation/refinement/extension/composition. Legacy saved tracks without `role` default to `None` for 100% backward compatibility.
- *(Call — conservative handling of unclassified tracks in Re-sync):* In `POST /api/tracks/resync`, resolve each track's role via `track.role or resolve_musical_role(None, track.prompt, instrument)`. Tracks resolving to symbolic roles (`chords`, `pad`, `bass`, `arp`) are re-composed deterministically (`$0`) in dependency order (`chords`/`pad` → `bass` → `arp`) at each track's own `track.bars` so `ArrangementContext` prevents register clashes, then critic-clamped. Tracks resolving to `melody`, `counter_melody`, or `None` (unclassified/custom parts like *"Pizzicato bounce"*) are treated conservatively as **AI-refined only**: skipped in `backing_only` mode and refined via `OpenRouterClient.refine_track()` in `all` mode — never overwritten with generic symbolic chords.
- *(Call — partial-failure tolerance in `mode == "all"`):* If `mode == "all"` needs LLM refinement and `OPENROUTER_API_KEY` is missing, return HTTP 503 up front before mutating anything. Otherwise, run melodic `refine_track()` calls concurrently via `asyncio.gather(..., return_exceptions=True)`: if symbolic tracks (or some melodies) succeed while an individual melodic LLM call fails, return HTTP 200 with the updated tracks plus `failed_track_ids` and `warnings` (only returning HTTP 502/422 if *every* attempted track failed).

### 4.5 REST API Endpoints (`main.py` & `schemas.py`)
1. `GET /api/chords/library?genre=&key_root=&key_mode=&bars=&bpm=` → `{ genre_used, genre_inferred, progressions: list[ChordProgressionItem] }`
2. `POST /api/chords/suggest` (backward-compatible) → accepts optional `spice`, `current_chords`, `locked_bars`; returns `chords`, `chord_tones`, `genre_used`, plus optional `progression_id`, `title`, `feeling`, `roman_numerals`, `spice`.
3. `POST /api/chords/transform` *(Call — dedicated `$0` in-place transform endpoint)* → body `{ genre, key_root, key_mode, bars, chords, locked_bars, spice?, transform? }`; runs `apply_spice_level` or `transform_chords` in place at `$0`, returning `{ chords, chord_tones, genre_used, transform_applied }`.
4. `POST /api/chords/alternatives` → body `{ genre, key_root, key_mode, bars, spice, chords, bar_index }`; returns `{ bar_index, current_symbol, alternatives: list[ChordAlternative] }`.
5. `POST /api/chords/assist` → body `{ settings, prompt, spice, locked_bars, existing_tracks, model, force_llm }`; runs Jev → (curated | deterministic transform | Dock LLM); returns `{ chords, chord_tones, genre_used, title, feeling, roman_numerals, progression_id, usage }`.
6. `POST /api/chords/detect` → body `{ settings, existing_tracks }`; wraps `infer_chords_from_tracks()`; returns `{ chords, chord_tones, detected_count }`.
7. `POST /api/tracks/resync` → body `{ settings, tracks, mode: "backing_only" | "all", model, reference_id }`; returns `{ tracks, synced_track_ids, skipped_track_ids, failed_track_ids, warnings, usage }`.

---

## 5. Frontend Architecture & UX

### 5.1 Compact Strip + Collapsible Drawer Layout

**Collapsed (default — same compact vertical footprint as today):**
```text
● CHANNEL RACK — 4 BARS        [✨ Chords ▾] [Shuffle] [Detect] [Clear]
┌──────────────────┬─────────────┬─────────────┬─────────────┬─────────────┐
│ CHORDS       [▶] │ Bar 1  🔒 ▾ │ Bar 2  🔒 ▾ │ Bar 3  🔒 ▾ │ Bar 4  🔒 ▾ │
│ Velvet Rain      │    Am9      │   Fmaj9     │    Dm9      │    E7#9     │
└──────────────────┴─────────────┴─────────────┴─────────────┴─────────────┘
```

**Expanded Drawer (`ChordDrawer.tsx`) + Mid-Session Re-sync Banner:**
```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Lo-Fi / Neo-Soul · A Minor (Auto)   Spice: [Classic | Lush | Adv] [Re-spice] │
│ ┌────────────────────┐ ┌────────────────────┐ ┌────────────────────┐    │
│ │ Velvet Rain      ▶ │ │ Midnight Tape    ▶ │ │ Sunday Coffee    ▶ │ …  │
│ │ Warm, bittersweet  │ │ Moody smoky drift  │ │ Bright jazzy lift  │    │
│ │ Am9 Fmaj9 Dm9 E7#9 │ │ Am7 Dm9 G13 Cmaj9  │ │ Cmaj9 Am9 Dm9 G13  │    │
│ └────────────────────┘ └────────────────────┘ └────────────────────┘    │
│ [ Describe a vibe or edit (e.g. "darker jazz turnaround")... ] [Apply] [AI Invent] │
└──────────────────────────────────────────────────────────────────────────┘
  ⚡ Chords updated · [Sync Backing ($0)] [Sync All (+ AI Melodies)] [×]
```

**Per-Bar Alternatives Popover (`ChordBarAlternatives.tsx`, triggered by `▾` on any bar):**
```text
┌─ Bar 4 Alternatives (E7#9 → Bar 1 Am9) ──┐
│ [Color]    E7b9        Dark altered 9th ▶ │
│ [Sub]      Bb13        Tritone sub      ▶ │
│ [Borrowed] Em7         Natural minor v  ▶ │
│ [Leading]  Bm7b5 | E7  Half-bar ii-V    ▶ │
└──────────────────────────────────────────┘
```

### 5.2 Key UX Behaviors
- *(Call — Spice selector & Preset card semantics):*
  - Switching the **Spice** segmented control (`Classic` | `Lush` | `Adventurous`) updates the active spice preference for subsequent Shuffle, Per-Bar Alternatives, and AI Assist calls *without* silently mutating your current chords mid-playback. Clicking **Re-spice** applies the selected spice in place via `POST /api/chords/transform` (respecting `locked_bars`).
  - Clicking a curated **Progression Card** applies that preset's native chords verbatim (keeping any locked bars intact) and syncs the Spice pill to the preset's native spice so you hear the curated progression as authored.
- **Re-sync banner buttons adapt to track composition:**
  - Only symbolic tracks (`chords`, `pad`, `bass`, `arp`): `[Re-sync Tracks ($0)]`
  - Only melodic/unclassified tracks: `[Sync Melodies (AI)]` (disabled with tooltip when `OPENROUTER_API_KEY` is missing)
  - Mixed tracks: `[Sync Backing ($0)]` + `[Sync All (+ AI Melodies)]`
  - Applying Re-sync calls `store.replaceTracksWithUndo(updatedTracks)` so every synced track preserves its previous version in `undoByTrackId` / `undoStacks` and keeps `muted`, `solo`, `volume`.
  - If partial warnings return (`warnings.length > 0`), display them cleanly in the error/status bar and keep the Re-sync banner dismissible or retryable.
- **Usage telemetry:** Chord Assist (`POST /api/chords/assist`) and Re-sync (`POST /api/tracks/resync`) update `store.setLastUsage(response.usage)` so Jev Instant vs. LLM token/cost attribution appears consistently in the Composer Dock status pill.

### 5.3 Audio Preview Upgrade (`frontend/src/music/chords.ts`, `frontend/src/audio/engine.ts`)
- Upgrade `buildChordPreviewNotes` / `engine.previewChords` to split bar strings on `"|"` into half-bar segments (`[0.0, 2.0)` and `[2.0, 4.0)` beats) so `"Bm7b5 | E7"` previews both chords smoothly inside that bar.
- Add `engine.previewSingleChord(symbol: string)` for crisp one-shot rolled chord auditioning on per-bar alternatives without disrupting active loop state.

### 5.4 State Persistence (`frontend/src/state/useLoopStore.ts`)
- Keep `LoopSettings.chords: string[]` unchanged for 100% backward compatibility with `localStorage` and saved arrangements.
- Add `replaceTracksWithUndo(updatedTracks: TrackData[])` to `useLoopStore`.
- Track ephemeral chord-engine UI state (`chordSpice`, `lockedChordBars`, `activeChordMeta`, `chordsDirtyForSync`) in `App.tsx` (reset on `resetLoop` / `loadArrangement`; trim locks `>= 4` when switching 8→4 bars; clear locks & `activeChordMeta` on `Clear Chords`).

---

## 6. Verification Strategy

- **Backend (`pytest`, `ruff`, `pyright`):**
  - All 78 curated progressions parse with `pychord` and transpose cleanly across all 12 keys in both 4-bar and 8-bar forms.
  - Mode-aware ranking (`exact` > `family` > `other`), `Auto` genre inference, locked-bar preservation across shuffle/transform/assist, spice transforms, and per-bar alternatives.
  - Jev chord routing (`pick_curated`, `deterministic_transform`, `llm_compose`, `auto` genre 2-step, confidence gating, fail-open).
  - LLM chord composition JSON parsing, `pychord` validation, locked-bar enforcement, and 1-shot repair.
  - `POST /api/chords/detect` and `POST /api/tracks/resync` (symbolic-only, mixed backing+melody, unclassified track safety, partial-failure handling, missing API key 503).
- **Frontend (`vitest`, `eslint`, `tsc`):**
  - Half-bar `"A | B"` chord preview scheduling and single-chord audition.
  - Per-bar lock toggle, Alternatives popover, Drawer cards, Spice + Re-spice, AI Assist/Invent, Detect, and Re-sync banner modes + batch Undo preservation.
