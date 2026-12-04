# Bar1 — Phase 3: Symbolic Composition Engines (Voice-Led Chords, Genre Bass, Arpeggiator)

Date: 2026-12-04
Status: Draft (pending Builder Check & User Approval)
Branch: `feat/phase3-symbolic-engines`

## Intent and why

Session LLMs are good at musical intent, genre framing, and melodic hooks, yet even with Phase 1's critic and Phase 2's role-aware blueprints they spend extra tokens emitting raw note lists and still make structural mistakes on vertical harmony, strict monophonic basslines, and tight 16th-note arpeggiator grids.

Phase 3 adds a pure-Python symbolic composition module (`backend/src/bar1_backend/symbolic.py`) covering **Voice-Led Chords**, **Pads**, **Genre Bass**, and **Arpeggiators**, wired into Bar1 in two complementary ways:
1. **Single-pass Hybrid AI Composition (`/api/tracks/generate`, `/api/tracks/refine`):** When the resolved musical role is `chords`, `pad`, `bass`, or `arp`, the LLM may return a compact JSON `"symbolic"` directive (style, voicing/pattern, rhythm, register/rate tweaks, optional progression) instead of dozens of raw `[pitch, beat, dur, vel]` tuples — or fall back to standard `"bars"` when writing custom figures or editing individual bars.
2. **Zero-Cost Instant Studio Composition (`POST /api/tracks/compose` + `ComposerDock` Instant Strip):** One-click **Chords**, **Pad**, **Bass**, and **Arp** buttons in the studio UI invoke the exact same symbolic engines in `<10 ms` with zero OpenRouter tokens (`$0.00`) and without requiring `OPENROUTER_API_KEY`.

Creative **Melodies** and **Counter-Melodies** remain on raw LLM note generation so Phase 4 (Adaptive Reasoning & Concurrent Best-of-N) can optimize melodic phrasing independently.

---

## Goals

### 1. Shared Types & Usage Telemetry (`catalog.py`, `schemas.py`, `frontend/src/types/music.ts`)

- Define symbolic engine role subset in `backend/src/bar1_backend/catalog.py`:
  - `SymbolicRole = Literal["chords", "pad", "bass", "arp"]`
  - `SYMBOLIC_ROLES: tuple[SymbolicRole, ...] = ("chords", "pad", "bass", "arp")`
- Extend `UsageStats` in `backend/src/bar1_backend/schemas.py`:
  - `routed_via: Literal["llm", "jev_assisted_llm", "jev_deterministic", "symbolic_engine"] = "llm"`
  - `symbolic_engine: SymbolicRole | None = None`
- Add instant-compose API schemas in `backend/src/bar1_backend/schemas.py`:
  - `ComposeTrackRequest`:
    - `settings: LoopSettings`
    - `role: SymbolicRole`
    - `instrument_id: str | None = None`
    - `existing_tracks: list[TrackData] = Field(default_factory=list)`
    - `variation: int = Field(default=0, ge=0)`
  - `ComposeTrackResponse(TrackGenerationResponse)` (inherits `track: TrackData` and `usage: UsageStats`), adding:
    - `chords_used: list[str]` (exact chord chart used for bars `1..settings.bars`)
    - `chords_auto_generated: bool` (`True` only when neither `settings.chords` nor `existing_tracks` provided harmony and `suggest_chord_progression` supplied the chart)
- Mirror types in `frontend/src/types/music.ts`:
  - `export type SymbolicRole = "chords" | "pad" | "bass" | "arp";`
  - `UsageStats.routed_via` includes `"symbolic_engine"` and optional `symbolic_engine?: SymbolicRole | null;`
  - `ComposeTrackResponse extends TrackGenerationResponse` with `chords_used: string[]; chords_auto_generated: boolean;`

### 2. Pure-Python Symbolic Composition Engines (`backend/src/bar1_backend/symbolic.py`)

All engines produce clean **straight-grid `NoteEvent`s** inside `0.0 ..< loop_beats_for_bars(loop_bars)`, sorted by `(start_beat, midi)`, strictly bounded within the chosen instrument's `parse_octave_range(instrument.octave_range)`.

- **Straight-grid output contract:** `symbolic.py` MUST NOT apply `apply_groove(...)` internally. Both frontend WebAudio playback (`frontend/src/audio/scheduler.ts`) and SMF export (`backend/src/bar1_backend/midi_compiler.py`) already apply `settings.swing`, `settings.swing_grid`, and `settings.humanize` downstream. Calling `apply_groove` in `symbolic.py` would double-swing tracks and drift notes from the grid.
- **Velocity musicality:** Every engine must emit expressive per-beat/per-note velocity contours (strong-beat accents, ghosted passing notes, chord top-note emphasis) so velocities are never flat/identical while staying in `45..120`.
- **Resilient bar-chord expansion (`resolve_effective_bars_chords`):**
  - Trim `chords` to `loop_bars`. If `loop_bars == 8` and bars `5..8` are empty while bars `1..4` have symbols, mirror bars `1..4` into `5..8` (matching `ChannelRack.tsx` mirrored bar placeholders).
  - For each bar, extract `(root_pc, slash_bass_pc, tone_pcs)` via `theory.chord_pitch_classes`.
  - If a bar symbol is blank or parses to no tones (invalid symbol fallback), synthesize a diatonic triad from `scale_pitch_classes(key_root, key_mode)` on step degrees `[0, 2, 4]` rooted at `root_semitone(key_root)`.

#### Engine A — Voice-Led Chords & Pads (`chords`, `pad`)
- **Shortest-path voice leading across bars:**
  - Bar 1 starts centered near the middle of the target role register (clamped inside `instrument.octave_range`, boosted by optional `octave_shift` ∈ `{-1, 0, 1}` if it fits).
  - Each subsequent bar generates candidate octave placements/inversions of that bar's chord tones (keeping chord tones sorted low-to-high, including slash bass or root near the bottom when requested by `spread`/`shell`/`power_triad`, or omitting root for `rootless`), and selects the voicing minimizing total semitone voice-leading distance $\sum |p_i^{(t)} - p_i^{(t-1)}|$ plus a light register-centering penalty so the part neither jumps awkwardly nor drifts out of range.
  - Same chord in consecutive bars reuses the established voicing smoothly unless a `turnaround` is active on bar `4` (4-bar loop) or bars `4` & `8` (8-bar loop), which adds a subtle top-voice neighbor/anticipation on beat `3.5` (or half-bar push) using chord/scale tones.
- **Supported voicings:** `"close"`, `"spread"`, `"shell"`, `"rootless"`, `"stab"`, `"pad_swell"`, `"power_triad"`.
- **Supported rhythmic grids (straight-grid beats in `[0.0, 4.0)`):**
  - `"sustained"` (bar-long held voicing, slight tail gap `3.9` so bar transitions re-trigger cleanly)
  - `"half_bar_pulse"` (beats `0.0`, `2.0`, duration `1.85`)
  - `"offbeat_stab"` (`0.5`, `1.75` or `1.5`, `3.0` syncopated house/garage stabs)
  - `"syncopated_comp"` (e.g. `0.0`, `1.5`, `2.75`, anticipation into bar end)
  - `"bossa_clave"` (2-bar Brazilian comping clave across odd/even bars: e.g. bar 1 `0.0, 1.5, 3.0`, bar 2 `0.5, 2.0, 3.5`)
  - `"reggae_skank"` (strictly offbeat quarter chops on `0.5, 1.5, 2.5, 3.5`, duration `0.25` — **0 downbeats**, always satisfying `offbeat_chords_only=True`)
  - `"trance_gate"` (16th-note gated chord stabs on uplifting trance rhythms)
  - `"four_on_floor"` (warm quarter pulses on `0.0, 1.0, 2.0, 3.0`)
  - `"pad_breathe"` (slow half/whole swells with gentle velocity taper for pads)

#### Engine B — Genre Bass (`bass`)
- **Strict monophony invariant:** No overlapping notes and zero simultaneous onsets anywhere in the loop; each note's `duration_beats` is trimmed before the next onset minus a tiny articulation gap (`>= MIN_DURATION_BEATS`) and stays within `[bar_start, loop_beats)`.
- **Pitch selection:**
  - Strong anchors use the bar's `slash_bass_pc` (if present) or `root_pc`, placed cleanly inside `[low_midi, min(high_midi, 60)]` clipped to `instrument.octave_range`.
  - Inner rhythmic hits use root, octave (`+12` when inside range), and chord fifth (`root + 7`, or chord third/fifth present in `tone_pcs`).
  - Turnaround / beat `3.5` approach notes (when `turnaround=True` or pattern uses end-of-bar pickup) step diatonically inside `scale_pitch_classes(key_root, key_mode)` toward the next bar's chord root.
- **Genre critic compliance (`bass_avoid_downbeat`):**
  - Whenever `genre.bass_avoid_downbeat` is `True` (`deep_house`, `classic_trance`), NO pattern may emit a note on beat `0.0` (e.g., `rolling_16th` triggers `0.25, 0.5, 0.75, 1.25, 1.5, 1.75, 2.25, 2.5, 2.75, 3.25, 3.5, 3.75` skipping every quarter-note kick; `offbeat_pump` triggers `0.5, 1.5, 2.5, 3.5`).
  - When `bass_pattern` requested by an LLM would place a beat-`0.0` note on a `bass_avoid_downbeat` genre (e.g., `driving_8th`), automatically coerce/shift it to its downbeat-dodging equivalent (`rolling_16th` or `offbeat_pump`).
- **Supported bass patterns:** `"rolling_16th"`, `"offbeat_pump"`, `"driving_8th"`, `"pocket_sync"`, `"walking_quarter"`, `"bossa_root_fifth"`, `"one_drop"`, `"sub_808"`, `"acid_16th"`.

#### Engine C — Arpeggiator (`arp`)
- **Voice-led chord-tone pool per bar:** Extracts sorted chord pitches for each bar centered in the instrument's sweet-spot range (or `1`/`2` octaves upward without exceeding `high_midi`), strictly drawing pitch classes from the bar's `chord_pitch_classes` (guaranteeing 0 `chord_clash`).
- **Supported arp patterns:** `"up"`, `"down"`, `"up_down"`, `"down_up"`, `"trance_rolling"`, `"broken_chord"`, `"chord_pulse"`.
- **Rate, octaves, gate, dynamics:**
  - `arp_rate: Literal["8th", "16th"]` (step `0.5` or `0.25` beats)
  - `octaves: Literal[1, 2]` (clamped down to 1 if `instrument.octave_range` span cannot accommodate 2 full octaves)
  - `gate: float` clamped to `0.20..0.95` (duration `= step * gate`)
  - Metric accent velocity curve (beats `0.0/1.0/2.0/3.0` stronger, `&` beats medium, `e`/`a` 16ths softer) + optional final-bar upper-octave lift when `turnaround=True`.

#### Genre Preset Matrix & Calibration Guarantee (`13 genres × 4 roles × 4 & 8 bars`)
- Define explicit `GenreSymbolicPreset` defaults + at least **3 indexed deterministic variations** per `(genre_id, role)` covering all **13 genres** (`lofi_neosoul`, `deep_house`, `synthwave`, `jazz_swing`, `funk`, `bossa_nova`, `trap_dark_rnb`, `uk_garage`, `reggae_dub`, `afrobeat`, `cinematic_ambient`, `techno_acid`, `classic_trance`), with `"auto"` resolving to `"lofi_neosoul"` defaults.
- **Verification contract:** `pytest` must run an exhaustive matrix over all `13 genres × 4 symbolic roles × (4 bars, 8 bars) × variation 0..2` using Phase 1's `critique_track` and assert **0 hard critic violations** (`octave_range`, `bass_polyphony`, `chord_clash`, `scale_clash`, `genre_rhythm`).

### 3. Single-Pass Hybrid LLM Directive Integration (`prompts.py`, `openrouter.py`, `symbolic.py`)

- **`SymbolicDirective` schema in `symbolic.py`:**
  - `engine: SymbolicRole` (required)
  - `voicing: str | None = None`
  - `rhythm: str | None = None`
  - `arp_pattern: str | None = None`
  - `arp_rate: Literal["8th", "16th"] | None = None`
  - `octaves: Literal[1, 2] | None = None`
  - `gate: float | None = None`
  - `octave_shift: int = Field(default=0, ge=-1, le=1)`
  - `velocity: int = Field(default=84, ge=45, le=115)`
  - `turnaround: bool = True`
  - `variation: int = Field(default=0, ge=0)`
  - `chords: list[str] | None = None`
  - Sub-field resilience: Unknown/invalid sub-field strings (e.g., an invented voicing name `"neo_extended"`) or out-of-range numbers coerce gracefully to the genre default rather than discarding a valid `"symbolic"` directive; only a missing/invalid `engine` rejects the `"symbolic"` block.
- **Prompt additions (`prompts.py`):**
  - Keep `SYSTEM_PROMPT` and `EXTEND_SYSTEM_PROMPT` **unchanged** so every model remains 100% compatible with raw `"bars"`.
  - Add helper `build_symbolic_plan_hint(role: MusicalRole | None, mode: Literal["generate", "refine"]) -> str`:
    - Returns `""` when `role not in {"chords", "pad", "bass", "arp"}` (0 extra tokens on `melody`, `counter_melody`, or `None`).
    - For `generate`: instructs that *instead of* `"bars"`, the JSON response may return `"symbolic": {"engine": "<role>", ...}` listing valid options for that engine (voicing/rhythm/arp_pattern/arp_rate/octaves/gate/octave_shift/velocity/turnaround/chords) — or keep `"bars"` for custom figures.
    - For `refine`: appends the `"symbolic"` schema note with an explicit rule: **use `"bars"` for targeted bar/note edits on the existing track, and use `"symbolic"` only when re-voicing or changing the whole-loop rhythm/pattern.**
- **Parsing & Critic Wiring (`openrouter.py`):**
  - Update `_RawGeneratedTrack` so `bars: dict[str, Any] | None = None` and `symbolic: dict[str, Any] | None = None`.
  - When `_parse_track_response` sees `parsed.symbolic is not None`:
    - Validate `SymbolicDirective` (must have valid `engine` in `SYMBOLIC_ROLES`).
    - **Chord precedence:**
      1. If `effective_chords` came from user's explicit Chord Chart (`settings.chords` non-empty) OR `existing_tracks` inference (`chords_inferred=True`), ALWAYS use `effective_chords` (ignoring `directive.chords` so harmony never clashes with the workspace).
      2. Else (blank chart AND no existing tracks): if `directive.chords` is non-empty and every bar symbol parses cleanly via `chord_pitch_classes` (mirrored/trimmed to `loop_bars`), use `directive.chords`.
      3. Else fall back to `suggest_chord_progression(...)`.
    - Compile notes via `compile_symbolic_directive(...)`.
    - Return `(track, symbolic_engine_used)` to `_run_completion_with_critic`.
    - If `parsed.symbolic` fails validation (`engine` invalid) and `parsed.bars` is valid, fall back cleanly to `normalize_llm_bars(parsed.bars, loop_bars=loop_bars)` with `symbolic_engine=None`. If neither yields valid notes, raise `GenerationParseError` (preserving the 1-shot JSON repair retry).
  - Update `_merge_usage` and `_run_completion_with_critic` so:
    - Compiled symbolic tracks STILL pass through `critique_track` + `clamp_track_violations` (belt-and-suspenders safety).
    - `UsageStats.symbolic_engine` accurately reflects whether the final winning track came from `"symbolic"` (`directive.engine`) or raw `"bars"` (`None`, e.g., if a musical repair switched formats).

### 4. Instant Compose Endpoint (`backend/src/bar1_backend/main.py`)

- Add `POST /api/tracks/compose` returning `ComposeTrackResponse`:
  1. Validate `request.instrument_id` (if provided) via `get_instrument(...)`, returning HTTP `400` on unknown ID.
  2. Resolve genre pack: `request.settings.genre` if valid else `"lofi_neosoul"` fallback (via `_resolve_genre_and_reference` / `get_genre`, defaulting `"auto"` to `"lofi_neosoul"` for preset selection without requiring OpenRouter or Jev).
  3. Pick instrument: explicit `request.instrument_id` if given; otherwise `genre.role_recipes[request.role].preferred_instruments[0]`.
  4. Resolve effective chords:
     - If `request.settings.chords[:request.settings.bars]` has any non-blank symbol → expand/mirror to `bars` (`chords_auto_generated=False`).
     - Else if `any(t.notes for t in request.existing_tracks)` → `infer_chords_from_tracks(...)` (`chords_auto_generated=False`).
     - Else → `suggest_chord_progression(genre.id, settings.key_root, settings.key_mode, variation=0, bars=settings.bars)` with `chords_auto_generated=True`.
  5. Compile via `compose_symbolic_track(...)` (reusing the same `symbolic.py` engine), then validate through `critique_track` + `clamp_track_violations`.
  6. Generate natural track `name` (e.g. `"Classic Trance Arp"`), natural `prompt` (e.g. `"Classic Trance arpeggiator locking to the chord progression"` so later `Refine`, `Extend`, and `Regenerate` actions on this track work seamlessly), and concise `musical_summary`.
  7. Return `UsageStats(model="bar1-symbolic", prompt_tokens=0, completion_tokens=0, total_tokens=0, cost_usd=0.0, routed_via="symbolic_engine", jev_action=request.role, symbolic_engine=request.role, critic_repaired=False, critic_clamped=clamped)`.
- Does NOT check or require `OPENROUTER_API_KEY`.

### 5. Studio UI Instant Strip & Usage Telemetry (`frontend/src/api/client.ts`, `ComposerDock.tsx`, `App.tsx`)

- **`frontend/src/api/client.ts`:** Add `composeTrack(params: { settings: LoopSettings; role: SymbolicRole; instrument_id: string | null; existing_tracks: TrackData[]; variation: number }): Promise<ComposeTrackResponse>` calling `POST /api/tracks/compose`.
- **`ComposerDock.tsx`:**
  - Accept optional props `isComposingInstant?: boolean` and `onComposeInstant?: (role: SymbolicRole, instrumentId: string | null) => Promise<void>`.
  - In **AI — ADD LAYER** mode, directly beneath the Quick Ideas row, add one compact strip:
    - Label: `Instant ($0)`
    - 4 compact action buttons: `Chords`, `Pad`, `Bass`, `Arp` (matching existing compact DAW chip styling, subtle lightning icon `Zap` from `lucide-react`, disabled during `isGenerating || isComposingInstant`, and **never** disabled when `api_key_configured` is false).
    - Clicking a button passes `instrumentId === "auto" ? null : instrumentId` and that button's `role`.
  - Update the header usage pill:
    - When `lastUsage.routed_via === "symbolic_engine"`: render green indicator + `Symbolic Instant ({lastUsage.symbolic_engine ?? lastUsage.jev_action})` + `· 0 tok · $0.00000`.
    - When LLM response used symbolic directive (`lastUsage.symbolic_engine` is set on `llm` / `jev_assisted_llm`): include `[symbolic: {lastUsage.symbolic_engine}]` in the model usage text.
- **`App.tsx`:**
  - Maintain local per-role variation state `{ chords: 0, pad: 0, bass: 0, arp: 0 }` (reset to all `0` on loop Reset and Arrangement Load so variations stay predictable).
  - Add `handleComposeInstant(role, instrumentId)`: calls `composeTrack`, appends `response.track` via `store.addTrack`, updates `store.setLastUsage(response.usage)`, increments that role's variation counter, and **when `response.chords_auto_generated` is `true`**, calls `stopChordPreview()` and `store.setChords(response.chords_used)` so the auto-picked progression appears in the Chord Chart and subsequent layers lock to it cleanly.

---

## Non-goals / Anti-goals

### Non-goals
- No symbolic melody or counter-melody engine (reserved for Phase 4).
- No multi-turn OpenRouter `tools` / function-calling loops (fails across custom flash models).
- No dedicated multi-dropdown "Symbolic Builder" mode tab or modal in `ComposerDock`.
- No changes to `/api/tracks/extend` (extends continue to use LLM A→A' bar splicing).

### Anti-goals
- Never break OpenRouter models that return standard `"bars"` tuples — `"symbolic"` is strictly additive and optional.
- Never apply swing/humanize inside `symbolic.py` (double-swing bug).
- Never emit downbeat `0.0` bass notes in `bass_avoid_downbeat` genres (`deep_house`, `classic_trance`) or downbeat chord chops in `offbeat_chords_only` genres (`reggae_dub`).
- Never silently overwrite user-entered Chord Chart bars on Instant compose (`chords_auto_generated` must be `False` whenever `settings.chords` has any chord).
- Never require an OpenRouter API key for Instant Compose buttons.

---

## Constraints

- Pure Python backend using existing dependencies only (`pydantic`, `pychord`, stdlib); no new Python or npm dependencies.
- 100% pass rate on `uv run scripts/check.py` (ruff format/check, pyright, pytest >= 80% coverage, vitest + v8 coverage thresholds >= 80%, tsc, eslint, vite build).
- Maintain all existing behavior for `melody`, `counter_melody`, `refine`, `extend`, `suggest_chords`, and `suggest_ideas`.

---

## Approaches Considered

1. **Unified `symbolic.py` Compiler + Hybrid Single-Pass LLM Plan + Compact Instant Strip (Chosen):**
   One well-tested Python engine powers both AI single-pass JSON directives and `$0` UI clicks; adds minimal UI chrome (one 4-button strip in `ComposerDock`); keeps full compatibility with all OpenRouter models via `"bars"` fallback.
2. **Dedicated Symbolic Builder Tab in `ComposerDock` + Jev Bypass on Typed Prompts (Rejected):**
   Adds heavy form state/dropdowns to `ComposerDock`, and letting Jev bypass the LLM on creative prompts risks ignoring nuanced phrasing (`"warm Rhodes that opens up in bar 4"`).

---

## Planner Decisions Made (For User Review)

The following design choices were settled cleanly from the codebase and are marked explicitly so you can override any of them before planning:

1. **Straight-grid output contract:** `symbolic.py` outputs straight quantized grid beats without calling `apply_groove`, letting `scheduler.ts` and `midi_compiler.py` apply user swing/humanize downstream (prevents double-swing).
2. **Scoped user-prompt hint only:** The `"symbolic"` schema option is appended inside `build_generate_user_prompt` / `build_refine_user_prompt` ONLY for `chords`/`pad`/`bass`/`arp` roles; `SYSTEM_PROMPT` stays unchanged and `melody`/`counter_melody` pay zero extra prompt tokens.
3. **Harmony precedence on LLM symbolic directives:** Explicit Chord Chart (`settings.chords`) and track-inferred chords always override any `directive.chords` the LLM suggests; `directive.chords` is only used when both the chart and rack are empty.
4. **Auto-chart population on Instant Compose:** `POST /api/tracks/compose` sets `chords_auto_generated=True` (and updates the UI Chord Chart) ONLY when both `settings.chords` and `existing_tracks` are empty. If user chords or existing tracks already exist, the Chord Chart is left untouched.
5. **Instrument override behavior on Instant buttons:** Selecting a specific instrument in `ComposerDock` passes that `instrument_id` to `/api/tracks/compose` (clamping the symbolic engine into its `octave_range`); leaving `Instrument = Auto` selects the genre's `preferred_instruments[0]` for that role.
6. **Usage badge visibility:** Added `"symbolic_engine"` to `UsageStats.routed_via` plus `symbolic_engine?: SymbolicRole | null` so users can immediately see when an instant click or an AI track used a symbolic engine.

---

## Left to the Builder

- Internal helper decomposition and data structures inside `backend/src/bar1_backend/symbolic.py` and genre preset tables.
- Exact per-bar rhythmic offset patterns, turnaround ornamentation details, and velocity accent micro-curves per `(genre, role, variation)` — subject to passing the `13 genres × 4 roles × (4, 8) bars × 3 variations` `critique_track` zero-hard-issue calibration test.
- Exact visual styling details (padding, icon, hover states) of the `Instant ($0)` button strip matching `ComposerDock.tsx`.
- Unit and integration test file structure across backend (`test_symbolic.py`, `test_openrouter.py`, `test_api.py`) and frontend (`client.test.ts`, `ComposerDock.test.tsx`, `App.test.tsx`).
