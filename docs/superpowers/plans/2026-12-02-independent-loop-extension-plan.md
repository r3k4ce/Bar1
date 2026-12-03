# Independent Per-Track Loop Extension (4 → 8 Bars) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable extending any 4-bar track independently to 8 bars via a one-click `+4` AI variation (keeping bars 1–4 verbatim and composing bars 5–8), while unextended 4-bar tracks loop seamlessly underneath in playback, visuals, AI context, and MIDI export.

**Architecture:** Add `bars: 4 | 8` to `TrackData` across backend and frontend with backwards-compatible inference for legacy payloads/`localStorage`. Add a dedicated `POST /api/tracks/extend` endpoint that sends bars 1–4 plus 8-bar tiled companion context and chord chart to OpenRouter, parses only bars `"5".."8"` (with 1-shot repair), and splices them onto verbatim bars 1–4. On the frontend, derive `masterBars` (`4 | 8`) for the rack timeline, chord grid, and transport cycle, wrap each track independently in the Web Audio scheduler, tile 4-bar tracks in `NoteStrip` (ghosted repeat) and `compile_loop_midi`, and wire one-click `+4` / `8B` controls on `ChannelRow`.

**Tech Stack:** Python 3.12 + FastAPI + Pydantic + mido + pytest (backend); React 19 + TypeScript + Tailwind v4 + lucide-react + smplr + Vitest + Testing Library (frontend).

**Spec:** [docs/superpowers/specs/2026-12-02-independent-loop-extension-design.md](../specs/2026-12-02-independent-loop-extension-design.md)

## Global Constraints

- No extending beyond 8 bars (keep 32-beat ceiling and `LoopBars = 4 | 8`).
- No new third-party dependencies on backend or frontend.
- Bars 1–4 of an extended track must be preserved verbatim (never re-emitted by the LLM).
- Skip Jev routing on `/api/tracks/extend`.
- Backwards-compatible `TrackData.bars`: legacy payloads and `localStorage` entries omitting `bars` must migrate without error or truncation.
- Preserve FL Channel Rack visual density, keyboard accessibility (`aria-label`s, `stopPropagation` on row buttons), and all existing tests.
- Follow `test-driven-development` (failing test first → minimal implementation → passing test) on every task, and `verification-before-completion` (`uv run scripts/check.py`) before declaring done.

## Review Focus

1. **Bar-4 note overhanging beat 16.0 on extend:** A 4-bar track with a note like `start_beat=15.0, duration_beats=2.0` must have that note clamped to `duration_beats=1.0` at the splice boundary so bar 4 never overlaps bar 5 attacks, while earlier notes stay untouched (pinned in Task 1).
2. **LLM returning wrong bar keys (`"1".."4"`) or empty bars `"5".."8"` on extend:** Must trigger the 1-shot repair retry requesting bars `"5".."8"` and raise `GenerationParseError` / HTTP 422 if repair still yields no bar 5–8 notes—never silently returning a 4-bar track (pinned in Task 2).
3. **Soloing a 4-bar track in a mixed 4+8-bar session on `Export Full MIDI`:** Must export 4 bars (computed from `max(t.bars for t in selected)`), whereas exporting both un-soloed exports 8 bars with the 4-bar track tiled twice (pinned in Task 1).
4. **Deleting a track while its `+4` extend request is in flight:** Must discard the late response cleanly without re-adding a ghost track or leaving the ID stuck in busy state (pinned in Task 5).
5. **Toggling `mute` / `solo` / `volume` while `+4` extend is in flight:** Completing extend must preserve the latest mixer flags and volume via `replaceTrackContentWithUndo` rather than overwriting with stale pre-request state (pinned in Task 5).

---

## File Structure

- `backend/src/midi_comp_backend/schemas.py`: `TrackData.bars` with omission-inference validator; `ExtendTrackRequest`.
- `backend/src/midi_comp_backend/theory.py`: `normalize_extend_bars`, `splice_extended_notes`, `tile_notes_to_bars`, and `tracks_to_compact_context` expanding 4-bar companion tracks into 8-bar context.
- `backend/src/midi_comp_backend/genres.py`: `expand_chords_for_bars` and updated `format_chord_chart_for_prompt` mirroring bars 1–4 into blank bars 5–8.
- `backend/src/midi_comp_backend/midi_compiler.py`: per-track `bars` in `compile_loop_midi` (tiling shorter tracks per 4-bar grooved cycle) and `compile_track_midi` (using `track.bars`).
- `backend/src/midi_comp_backend/prompts.py`: `EXTEND_SYSTEM_PROMPT`, `build_extend_user_prompt`, and per-track `target_track.bars` in `build_refine_user_prompt`.
- `backend/src/midi_comp_backend/openrouter.py`: `extend_track`, `_parse_extend_response`, `_complete_extend_with_repair`, `bars=loop_bars` in `_parse_track_response`, and `target_track.bars` in `refine_track`.
- `backend/src/midi_comp_backend/main.py`: `POST /api/tracks/extend` route; `refine_track` deterministic transform using `request.target_track.bars`.
- `frontend/src/types/music.ts`: `TrackData.bars: LoopBars`.
- `frontend/src/api/client.ts`: `extendTrack(...)` client helper.
- `frontend/src/state/useLoopStore.ts`: `bars` persistence migration for tracks & undo snapshots; `updateChordBar` sizing up to `8` when editing bars 5–8.
- `frontend/src/audio/scheduler.ts`: `getMasterBars(tracks, defaultBars)` and per-track `track.bars` wrapping in `collectEventsInWindow`.
- `frontend/src/audio/engine.ts`: `LoopAudioEngine` cycle length derived from `getMasterBars`.
- `frontend/src/components/NoteStrip.tsx`: `trackBars` + `displayBars` props with dashed bar-5 repeat divider and dimmed ghost notes in bars 5–8.
- `frontend/src/components/ChannelRow.tsx`: `+4` button (4-bar) / static `8B` badge (8-bar), `busyMode: "refine" | "regenerate" | "extend"`, `onExtend`.
- `frontend/src/components/ChannelRack.tsx`: pass `displayBars`, `extendingTrackIds`, and `onExtend` to `ChannelRow`.
- `frontend/src/components/ComposerDock.tsx`: display `selectedTrack.bars` metadata and bar-aware refine placeholder.
- `frontend/src/App.tsx`: `masterBars`, `extendingTrackIds`, `handleExtendTrack`, `handleRegenerateTrack` preserving `track.bars`, `handleSuggestChords` using `masterBars`.

---

### Task 1: Backend Track Length Schema, Splicing/Tiling Helpers, Chord Mirroring, and MIDI Compiler

**Files:**
- Modify: `backend/src/midi_comp_backend/schemas.py:29-95`
- Modify: `backend/src/midi_comp_backend/theory.py:173-230`
- Modify: `backend/src/midi_comp_backend/genres.py:827-853`
- Modify: `backend/src/midi_comp_backend/midi_compiler.py:69-181`
- Test: `backend/tests/test_theory.py`, `backend/tests/test_genres_and_groove.py`, `backend/tests/test_midi_compiler.py`

**Interfaces:**
- Produces:
  - `TrackData.bars: LoopBars` (default `4`; when omitted in input dict, inferred as `8` if any note has `start_beat >= 16.0` else `4`)
  - `ExtendTrackRequest(settings: LoopSettings, target_track: TrackData, other_tracks: list[TrackData] = [], model: str | None = None, reference_id: str | None = None)`
  - `normalize_extend_bars(bars_payload: Mapping[str, Any]) -> list[NoteEvent]` (parses only bars `"5".."8"`, raising `ValueError` if empty)
  - `splice_extended_notes(original_notes: list[NoteEvent], extension_notes: list[NoteEvent]) -> list[NoteEvent]` (preserves original notes `< 16.0`, clamping duration `<= 16.0 - start_beat`, appends extension notes `[16.0, 32.0)`, sorted by `(start_beat, midi)`)
  - `tile_notes_to_bars(notes: list[NoteEvent], source_bars: int, target_bars: int) -> list[NoteEvent]`
  - `tracks_to_compact_context(tracks: list[TrackData], loop_bars: int = LOOP_BARS) -> str` (includes `"bars": track.bars` and tiles 4-bar tracks into bars 5–8 when `loop_bars == 8`)
  - `expand_chords_for_bars(chords: list[str], bars: int) -> list[str]` (mirrors bars 1–4 into empty bars 5–8 when `bars == 8`)
  - `compile_loop_midi(settings: LoopSettings, tracks: list[TrackData], include_muted: bool = False) -> bytes`
  - `compile_track_midi(settings: LoopSettings, track: TrackData) -> bytes`

- [ ] **Step 1: Write failing tests for schema inference, extend normalization/splicing, context tiling, chord mirroring, and mixed-length MIDI export**

Add to `backend/tests/test_theory.py`:
```python
def test_track_data_infers_bars_when_omitted_and_respects_explicit() -> None:
    note_bar1 = NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=1.0, velocity=80)
    note_bar6 = NoteEvent(midi=64, pitch="E4", start_beat=20.0, duration_beats=1.0, velocity=80)
    inferred_4 = TrackData(id="a", name="A", instrument_id="electric_piano_1", notes=[note_bar1])
    inferred_8 = TrackData(id="b", name="B", instrument_id="electric_piano_1", notes=[note_bar1, note_bar6])
    explicit_4 = TrackData(id="c", name="C", instrument_id="electric_piano_1", notes=[note_bar1, note_bar6], bars=4)
    assert inferred_4.bars == 4
    assert inferred_8.bars == 8
    assert explicit_4.bars == 4


def test_normalize_extend_bars_parses_only_bars_5_to_8() -> None:
    parsed = normalize_extend_bars({"1": [["C4", 0.0, 1.0, 80]], "5": [["D4", 0.5, 1.0, 85]], "8": [["G4", 3.0, 2.0, 90]]})
    assert [(n.pitch, n.start_beat, n.duration_beats) for n in parsed] == [("D4", 16.5, 1.0), ("G4", 31.0, 1.0)]
    with pytest.raises(ValueError, match="bars 5-8"):
        normalize_extend_bars({"1": [["C4", 0.0, 1.0, 80]]})


def test_splice_extended_notes_preserves_bars_1_to_4_and_clamps_overhang() -> None:
    orig = [
        NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=2.0, velocity=80),
        NoteEvent(midi=62, pitch="D4", start_beat=15.0, duration_beats=2.0, velocity=82),
    ]
    ext = [NoteEvent(midi=64, pitch="E4", start_beat=16.0, duration_beats=1.5, velocity=86)]
    combined = splice_extended_notes(orig, ext)
    assert [(n.pitch, n.start_beat, n.duration_beats, n.velocity) for n in combined] == [
        ("C4", 0.0, 2.0, 80),
        ("D4", 15.0, 1.0, 82),
        ("E4", 16.0, 1.5, 86),
    ]


def test_tracks_to_compact_context_tiles_4_bar_companion_when_loop_is_8_bars() -> None:
    t4 = TrackData(
        id="bass",
        name="Bass",
        instrument_id="electric_bass_finger",
        bars=4,
        notes=[NoteEvent(midi=45, pitch="A2", start_beat=0.0, duration_beats=1.0, velocity=88)],
    )
    payload = json.loads(tracks_to_compact_context([t4], loop_bars=8))
    assert payload[0]["bars_length"] == 4
    assert payload[0]["bars"]["1"] == [["A2", 0.0, 1.0, 88]]
    assert payload[0]["bars"]["5"] == [["A2", 0.0, 1.0, 88]]
```

Add to `backend/tests/test_genres_and_groove.py`:
```python
def test_format_chord_chart_mirrors_4_bar_chords_into_empty_bars_5_to_8() -> None:
    chart = format_chord_chart_for_prompt(["Am9", "Fmaj9", "Dm9", "E7"], bars=8)
    assert "Bar 1: Am9" in chart
    assert "Bar 5: Am9" in chart
    assert "Bar 8: E7" in chart
```

Add/update in `backend/tests/test_midi_compiler.py`:
- Update `_sample_track` to accept `bars: LoopBars = 4` (with `test_compile_loop_midi_roundtrip` passing `bars=8`, and `test_compile_loop_midi_defaults_to_4_bars_and_drops_later_notes` passing `bars=4`).
- Add `test_compile_loop_midi_tiles_4_bar_track_in_mixed_8_bar_session` (one 4-bar track + one 8-bar track with `settings.bars=4` → 8-bar MIDI where the 4-bar track's note appears at beat 0 and beat 16; soloing the 4-bar track → 4-bar MIDI; `compile_track_midi` on the 4-bar track → 4-bar MIDI; `compile_track_midi` on the 8-bar track → 8-bar MIDI).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_theory.py tests/test_genres_and_groove.py tests/test_midi_compiler.py -v`
Expected: FAIL (missing `bars` on `TrackData`, missing `normalize_extend_bars`/`splice_extended_notes`, unmirrored chords, mixed MIDI length failure).

- [ ] **Step 3: Implement schema, theory helpers, chord mirroring, and MIDI compiler changes**

- In `backend/src/midi_comp_backend/schemas.py`:
  - Add `bars: LoopBars = DEFAULT_LOOP_BARS` to `TrackData`, plus a `@model_validator(mode="before")` that sets `"bars": 8` when `"bars"` is absent/None and any input note has `start_beat >= 16.0`.
  - Add `ExtendTrackRequest(BaseModel)` with `settings: LoopSettings`, `target_track: TrackData`, `other_tracks: list[TrackData] = Field(default_factory=list)`, `model: str | None = None`, `reference_id: str | None = None`.
- In `backend/src/midi_comp_backend/theory.py`:
  - Implement `normalize_extend_bars(bars_payload: Mapping[str, Any]) -> list[NoteEvent]` accepting only keys `5..8` (`loop_bars=8`), raising `ValueError("No valid notes remained for bars 5-8.")` if empty.
  - Implement `splice_extended_notes(original_notes: list[NoteEvent], extension_notes: list[NoteEvent]) -> list[NoteEvent]` keeping original notes with `start_beat < 16.0` (clamping duration to `<= 16.0 - start_beat`), appending extension notes in `[16.0, 32.0)`, sorted by `(start_beat, midi)`.
  - Implement `tile_notes_to_bars(notes: list[NoteEvent], source_bars: int, target_bars: int) -> list[NoteEvent]` repeating `< source_beats` notes cleanly across `target_bars // source_bars` cycles.
  - Update `tracks_to_compact_context(tracks, loop_bars)` to tile notes when `track.bars < loop_bars` and include `"bars_length": track.bars`.
- In `backend/src/midi_comp_backend/genres.py`:
  - Implement `expand_chords_for_bars(chords: list[str], bars: int) -> list[str]` mirroring `chords[0:4]` into blank slots `4..7` when `bars == 8` and `chords[0:4]` has any non-empty symbol; call it inside `format_chord_chart_for_prompt`.
- In `backend/src/midi_comp_backend/midi_compiler.py`:
  - Update `_build_music_track(track, channel, settings, export_bars: int)`: groove `track.notes` over `track.bars`; if `track.bars < export_bars`, tile the grooved notes across `export_bars // track.bars` cycles (`+ track_beats` per cycle), then build edges up to `export_bars * 4 * TICKS_PER_BEAT`.
  - Update `compile_loop_midi`: set `export_bars = max(track.bars for track in selected)` and pass `export_bars` to `_build_music_track`.
  - `compile_track_midi` naturally delegates to `compile_loop_midi([track], include_muted=True)` and thus exports at `track.bars`.

- [ ] **Step 4: Run backend tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_theory.py tests/test_genres_and_groove.py tests/test_midi_compiler.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/midi_comp_backend/schemas.py backend/src/midi_comp_backend/theory.py backend/src/midi_comp_backend/genres.py backend/src/midi_comp_backend/midi_compiler.py backend/tests/test_theory.py backend/tests/test_genres_and_groove.py backend/tests/test_midi_compiler.py
git commit -m "feat(backend): add per-track bars model, extend helpers, and tiled MIDI export"
```

---

### Task 2: Backend Extend Prompts, OpenRouter `extend_track`, and `/api/tracks/extend` Endpoint

**Files:**
- Modify: `backend/src/midi_comp_backend/prompts.py:52-155`
- Modify: `backend/src/midi_comp_backend/openrouter.py:46-52,230-399`
- Modify: `backend/src/midi_comp_backend/main.py:37-49,242-327`
- Test: `backend/tests/test_openrouter.py`, `backend/tests/test_api.py`

**Interfaces:**
- Consumes: `ExtendTrackRequest`, `TrackData.bars`, `normalize_extend_bars`, `splice_extended_notes`, `tracks_to_compact_context`, `format_chord_chart_for_prompt` (from Task 1)
- Produces:
  - `EXTEND_SYSTEM_PROMPT: str` and `build_extend_user_prompt(settings: LoopSettings, target_track: TrackData, other_tracks: list[TrackData], instrument: InstrumentSpec, genre: GenrePack | None = None, reference_name: str | None = None, reference_bars_json: str | None = None) -> str`
  - `OpenRouterClient.extend_track(settings: LoopSettings, target_track: TrackData, other_tracks: list[TrackData], model: str | None = None, genre: GenrePack | None = None, reference_name: str | None = None, reference_bars_json: str | None = None) -> tuple[TrackData, UsageStats]`
  - `POST /api/tracks/extend` accepting `ExtendTrackRequest`, returning `TrackGenerationResponse` (400 if `target_track.bars != 4`, 503/422/502 error mapping matching `/api/tracks/refine`, skipping Jev)
  - `POST /api/tracks/generate` returning `track.bars == settings.bars`
  - `POST /api/tracks/refine` operating at `target_track.bars` (both LLM and Jev deterministic transforms)

- [ ] **Step 1: Write failing tests for `OpenRouterClient.extend_track`, 1-shot repair on missing bars 5–8, `/api/tracks/extend`, and `refine_track` preserving 8 bars**

Add to `backend/tests/test_openrouter.py`:
```python
async def test_extend_track_splices_bars_5_to_8_preserving_bars_1_to_4_verbatim() -> None:
    # Mock HTTP returning {"musical_summary": "8-bar A-A' groove", "bars": {"5": [["A3", 0.0, 2.0, 84]], "8": [["E4", 3.0, 1.0, 88]]}}
    # Assert original bar 1-4 notes are byte-for-byte unchanged, bar 5 & 8 notes appear at beats 16.0 and 31.0,
    # track.bars == 8, track.id/name/instrument_id/prompt/volume/muted/solo preserved.

async def test_extend_track_retries_when_llm_returns_bars_1_to_4_instead_of_5_to_8() -> None:
    # First response returns only bars "1".."4"; repair response returns bars "5".."8".
    # Assert repair message requests bars '5'..'8', usage tokens merged, result has bars == 8.
    # Also test double-failure raises GenerationParseError.

async def test_refine_track_uses_target_track_bars_not_settings_bars() -> None:
    # settings.bars == 4, target_track.bars == 8 -> prompt requests 8 bars, response parsed with loop_bars=8, returned track.bars == 8.
```

Add to `backend/tests/test_api.py`:
```python
def test_extend_track_endpoint_returns_8_bar_track_and_skips_jev(monkeypatch) -> None:
    # Assert JevClient methods are NOT called, OpenRouterClient.extend_track is called, response 200 with track.bars == 8.

def test_extend_track_endpoint_rejects_already_8_bar_track() -> None:
    # POST /api/tracks/extend with target_track.bars=8 -> 400 with "already 8 bars".

def test_extend_track_endpoint_maps_parse_error_to_422(monkeypatch) -> None:
    # OpenRouterClient.extend_track raises GenerationParseError -> 422.

def test_refine_track_deterministic_uses_target_track_bars(monkeypatch) -> None:
    # settings.bars=4, target_track.bars=8, Jev returns repeat_first_half -> mirrors bars 1-4 into 5-8 and keeps bars=8.
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_openrouter.py tests/test_api.py -v`
Expected: FAIL (`extend_track` not found, `/api/tracks/extend` 404, `refine_track` truncating to `settings.bars`).

- [ ] **Step 3: Implement prompts, OpenRouter `extend_track`, and FastAPI route**

- In `backend/src/midi_comp_backend/prompts.py`:
  - Add `EXTEND_SYSTEM_PROMPT` instructing the model to return ONLY JSON `{"musical_summary": "...", "bars": {"5": [...], "6": [...], "7": [...], "8": [...]}}` crafting an A' continuation/variation of bars 1–4 with a bar-8 turnaround back to bar 1.
  - Implement `build_extend_user_prompt(...)`: include 8-bar settings header, instrument spec, genre/reference blocks, 8-bar chord chart (`format_chord_chart_for_prompt(settings.chords, bars=8)`), 8-bar expanded `other_tracks` context (`tracks_to_compact_context(other_tracks, loop_bars=8)`), and `target_track`'s bars 1–4 (`notes_to_compact_bars(target_track.notes, loop_bars=4)`), plus original `target_track.prompt` and `musical_summary`.
  - Update `build_refine_user_prompt`: use `target_bars = target_track.bars` instead of `settings.bars` for chord chart, `other_tracks` context, `target_bars`, and prompt instructions.
- In `backend/src/midi_comp_backend/openrouter.py`:
  - Set `bars=loop_bars` (cast to `LoopBars`) in `_parse_track_response`.
  - Add `_RawExtendedTrack(BaseModel)` (`musical_summary: str = ""`, `bars: dict[str, Any]`).
  - Add `_parse_extend_response`, `_complete_extend_with_repair` (uses `EXTEND_SYSTEM_PROMPT`, 1-shot repair asking for bars `'5'..'8'`), and `extend_track(...)` splicing bars 5–8 onto `target_track.notes` via `splice_extended_notes` and returning `bars=8`.
  - Update `refine_track` to pass `loop_bars=target_track.bars` to `_complete_with_repair`.
- In `backend/src/midi_comp_backend/main.py`:
  - In `refine_track`: pass `loop_bars=request.target_track.bars` to `apply_deterministic_transform`.
  - Add `@app.post("/api/tracks/extend", response_model=TrackGenerationResponse)` validating `request.target_track.bars == 4` (else `HTTPException(status_code=400, detail="Track is already 8 bars.")`), resolving optional `genre_pack` and `reference_context`, calling `OpenRouterClient().extend_track(...)`, and mapping `MissingApiKeyError -> 503`, `GenerationParseError -> 422`, `OpenRouterRequestError -> 502`.

- [ ] **Step 4: Run backend test suite + linters/typecheck**

Run: `cd backend && uv run pytest -v && uv run pyright && uv run ruff check .`
Expected: All backend tests, pyright, and ruff PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/midi_comp_backend/prompts.py backend/src/midi_comp_backend/openrouter.py backend/src/midi_comp_backend/main.py backend/tests/test_openrouter.py backend/tests/test_api.py
git commit -m "feat(backend): add /api/tracks/extend endpoint and preserve track bars on refine"
```

---

### Task 3: Frontend Track Length Types, Store Migration, API Client, and Per-Track Audio Scheduler/Engine

**Files:**
- Modify: `frontend/src/types/music.ts:62-73`
- Modify: `frontend/src/api/client.ts:70-89`
- Modify: `frontend/src/state/useLoopStore.ts:39-114`
- Modify: `frontend/src/audio/scheduler.ts:1-140`
- Modify: `frontend/src/audio/engine.ts:13-244`
- Test: `frontend/src/api/client.test.ts`, `frontend/src/state/useLoopStore.test.ts`, `frontend/src/audio/scheduler.test.ts`, `frontend/src/audio/engine.test.ts`

**Interfaces:**
- Consumes: `POST /api/tracks/extend` contract from Task 2
- Produces:
  - `TrackData.bars: LoopBars` in `frontend/src/types/music.ts`
  - `extendTrack(params: { settings: LoopSettings; target_track: TrackData; other_tracks: TrackData[]; model: string; reference_id?: string | null }): Promise<TrackGenerationResponse>` in `frontend/src/api/client.ts`
  - `getMasterBars(tracks: readonly TrackData[], defaultBars: LoopBars): LoopBars` in `frontend/src/audio/scheduler.ts`
  - `collectEventsInWindow(tracks, windowStartBeat, windowEndBeat, swing?, swingGrid?, fallbackLoopBeats?)` wrapping each track by `barsToBeats(track.bars)`
  - `LoopAudioEngine` deriving `masterBars = getMasterBars(this.state.tracks, this.state.bars)` for `getCurrentBeat()`, metronome, and anchor normalization

- [ ] **Step 1: Write failing tests for `extendTrack`, store migration, `getMasterBars`, per-track wrapping in scheduler, and mixed-length playback in engine**

- In `frontend/src/api/client.test.ts`: test `extendTrack` POSTs to `/api/tracks/extend` and surfaces server error detail on 400/422.
- In `frontend/src/state/useLoopStore.test.ts`:
  - Test `loadInitialState` migrates persisted tracks (and `undoByTrackId` snapshots) missing `bars`: infers `8` when any note has `start_beat >= 16`, else `mergedSettings.bars`.
  - Test `updateChordBar(5, "G7")` works even when `settings.bars === 4` (growing `settings.chords` to 8 slots without truncating).
- In `frontend/src/audio/scheduler.test.ts`:
  - Test `getMasterBars`: `([], 4) -> 4`, `([4b], 4) -> 4`, `([4b, 8b], 4) -> 8`, `([4b], 8) -> 8`.
  - Test `collectEventsInWindow` with a 4-bar bass track (`start_beat: 0`) and an 8-bar melody track (`start_beat: 0` and `start_beat: 16`): in window `[15.5, 16.5]`, **both** tracks fire (4-bar bass wraps at beat 16, 8-bar melody fires its bar-5 note); in window `[31.5, 32.5]`, both fire their bar-1 notes!
  - Update existing `makeTrack` fixture to include `bars: 8` (and explicit `bars: 4` for the 4-bar truncation test).
- In `frontend/src/audio/engine.test.ts`:
  - Test mixed 4-bar + 8-bar tracks with `state.bars = 4`: `getCurrentBeat()` advances past beat 16 up to `< 32`, and the 4-bar track triggers again at beat 16 while the 8-bar track plays its bar-5 note.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npx vitest run src/api/client.test.ts src/state/useLoopStore.test.ts src/audio/scheduler.test.ts src/audio/engine.test.ts`
Expected: FAIL (`extendTrack` missing, `getMasterBars` missing, scheduler wraps on global `loopBeats` instead of per-track `bars`).

- [ ] **Step 3: Implement frontend types, client, store migration, scheduler, and engine**

- `frontend/src/types/music.ts`: add `bars: LoopBars;` to `TrackData`.
- `frontend/src/api/client.ts`: add `extendTrack` calling `POST /api/tracks/extend` with the same error handling as `refineTrack`.
- `frontend/src/state/useLoopStore.ts`:
  - Add `normalizeTrackBars(track: Partial<TrackData>, fallbackBars: LoopBars): TrackData` inferring `8` if `bars === 8` or (`bars === undefined` and any note has `start_beat >= 16`), else `4` (or `fallbackBars` when `bars === undefined`). Apply to `parsed.tracks` and every entry of `parsed.undoByTrackId` in `loadInitialState()`.
  - Update `updateChordBar(barIndex, symbol)` to size the array to `Math.max(prev.settings.bars, prev.settings.chords.length, barIndex + 1)` (capped at `8`).
- `frontend/src/audio/scheduler.ts`:
  - Export `getMasterBars(tracks: readonly TrackData[], defaultBars: LoopBars): LoopBars` returning `8` if `defaultBars === 8 || tracks.some((t) => t.bars === 8)` else `4`.
  - Update `collectEventsInWindow`: for each audible track, compute `trackBeats = barsToBeats(track.bars)` (falling back to `loopBeats` only if `track.bars` is somehow missing at runtime), filter `note.start_beat < trackBeats`, wrap `swungBeat` and `windowStartBeat` modulo `trackBeats`, and emit all hits `delta < span` (looping `delta += trackBeats` for wide windows).
- `frontend/src/audio/engine.ts`:
  - Add `private getMasterBeats(): number { return barsToBeats(getMasterBars(this.state.tracks, this.state.bars)); }` and use it in `getCurrentBeat()`, `tick()` (metronome + anchor normalization).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd frontend && npx vitest run src/api/client.test.ts src/state/useLoopStore.test.ts src/audio/scheduler.test.ts src/audio/engine.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/types/music.ts frontend/src/api/client.ts frontend/src/state/useLoopStore.ts frontend/src/audio/scheduler.ts frontend/src/audio/engine.ts frontend/src/api/client.test.ts frontend/src/state/useLoopStore.test.ts frontend/src/audio/scheduler.test.ts frontend/src/audio/engine.test.ts
git commit -m "feat(frontend): add per-track bars state, extend API client, and polylength audio scheduler"
```

---

### Task 4: Channel Rack UI (`NoteStrip` Ghosted Repeat, `ChannelRow` `+4` / `8B`, `ChannelRack`, `ComposerDock`)

**Files:**
- Modify: `frontend/src/components/NoteStrip.tsx:1-114`
- Modify: `frontend/src/components/ChannelRow.tsx:1-257`
- Modify: `frontend/src/components/ChannelRack.tsx:1-180`
- Modify: `frontend/src/components/ComposerDock.tsx:140-200`
- Test: `frontend/src/components/ChannelRow.test.tsx`, `frontend/src/components/ChannelRack.test.tsx`, `frontend/src/components/ComposerDock.test.tsx`

**Interfaces:**
- Consumes: `TrackData.bars` (Task 3)
- Produces:
  - `NoteStripProps`: `{ trackBars: LoopBars; displayBars: LoopBars; notes: NoteEvent[]; currentBeat: number; isPlaying: boolean; muted: boolean; accentColor: string }`
  - `ChannelRowProps`: `displayBars: LoopBars` (replaces `loopBars`), `busyMode?: "refine" | "regenerate" | "extend"`, `onExtend(track: TrackData): void`
  - `ChannelRackProps`: `displayBars: LoopBars` (replaces `loopBars`), `extendingTrackIds?: ReadonlySet<string>`, `onExtend(track: TrackData): void`
  - `ComposerDock`: shows `{selectedTrack.bars} bars` badge and derives refine placeholder from `selectedTrack.bars`

- [ ] **Step 1: Write failing component tests for `+4` button, `8B` badge, extending busy state, ghosted repeat strip, and ComposerDock bar indicator**

- In `frontend/src/components/ChannelRow.test.tsx`:
  - Update `makeTrack` to include `bars: 4` and `makeProps` to pass `displayBars: 4` and `onExtend: vi.fn()`.
  - Add test: on a 4-bar track, renders `Extend Warm Rhodes to 8 bars` (`+4`) button; clicking it calls `onExtend(track)` and does NOT call `onSelect`.
  - Add test: on an 8-bar track (`bars: 8`), does NOT render the `+4` button and instead renders an `8B` length indicator (`aria-label="8-bar track"`).
  - Add test: when `isBusy` and `busyMode="extend"`, shows `status` `Extending Warm Rhodes` and disables `+4`, octave `−`/`+`, Regenerate, Undo, and Delete.
  - Add test: when `track.bars === 4` and `displayBars === 8`, `NoteStrip` renders a ghosted repeat region (`data-testid="loop-repeat-overlay"`) and `aria-label` reflects `"4-bar loop repeated across 8 bars with 2 notes"`.
- In `frontend/src/components/ChannelRack.test.tsx`:
  - Update fixtures to include `bars: 4` and `displayBars` prop; add test verifying `extendingTrackIds` sets `Extending <name>` busy state and `onExtend` forwards the clicked track, and mixed 4-bar + 8-bar rows render cleanly inside an 8-bar rack (`CHANNEL RACK — 8 BARS`).
- In `frontend/src/components/ComposerDock.test.tsx`:
  - Update fixtures to include `bars: 4`; add test verifying an 8-bar selected track shows `8 bars` in the metadata strip and `"syncopate bars 5-8"` placeholder even when `loopBars={4}`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npx vitest run src/components/ChannelRow.test.tsx src/components/ChannelRack.test.tsx src/components/ComposerDock.test.tsx`
Expected: FAIL (missing `+4` button, `8B` badge, ghost repeat overlay, `8 bars` badge).

- [ ] **Step 3: Implement `NoteStrip`, `ChannelRow`, `ChannelRack`, and `ComposerDock` updates**

- `frontend/src/components/NoteStrip.tsx`:
  - Replace `loopBars` with `trackBars` and `displayBars`.
  - Compute `trackBeats = barsToBeats(trackBars)`, `displayBeats = barsToBeats(displayBars)`, `isLoopedPreview = trackBars === 4 && displayBars === 8`.
  - Filter `visibleNotes = notes.filter((n) => n.start_beat < trackBeats)` and compute pitch auto-scaling from `visibleNotes`.
  - Render grid lines and bar numbers across `displayBars`. When `isLoopedPreview`, draw a dimmed background rect over bars 5–8 (`x = VIEW_WIDTH / 2`, `width = VIEW_WIDTH / 2`, `data-testid="loop-repeat-overlay"`), a dashed vertical divider at `x = VIEW_WIDTH / 2`, and a ghosted copy of `visibleNotes` shifted by `+16` beats at reduced opacity (`opacity * 0.35`).
  - Position the unified playhead at `(currentBeat / displayBeats) * VIEW_WIDTH`.
  - Set SVG `aria-label`: when `isLoopedPreview`, `` `${trackBars}-bar loop repeated across ${displayBars} bars with ${visibleNotes.length} notes` ``; otherwise `` `${displayBars}-bar piano roll preview with ${visibleNotes.length} notes` `` (keeps existing 4-bar and 8-bar tests passing unchanged!).
- `frontend/src/components/ChannelRow.tsx`:
  - Accept `displayBars`, `busyMode?: "refine" | "regenerate" | "extend"`, and `onExtend`.
  - Pass `trackBars={track.bars}` and `displayBars={displayBars}` to `NoteStrip`.
  - Update busy overlay `aria-label` to handle `"extend"` → `` `Extending ${track.name}` ``.
  - Render a compact fixed-width slot right before the octave stepper (or right before the action buttons):
    - If `track.bars === 4`: `<button type="button" disabled={isBusy} onClick={(e) => { e.stopPropagation(); onExtend(track); }} title="Extend to 8 bars with AI variation" aria-label={`Extend ${track.name} to 8 bars`}>+4</button>`.
    - If `track.bars === 8`: `<span aria-label="8-bar track" title="8-bar track" className="...">8B</span>`.
- `frontend/src/components/ChannelRack.tsx`:
  - Accept `displayBars: LoopBars`, `extendingTrackIds?: ReadonlySet<string>`, and `onExtend: (track: TrackData) => void`.
  - Use `displayBars` for the heading (`CHANNEL RACK — {displayBars} BARS`) and chord grid (`displayBars` inputs; when `displayBars === 8` and `idx >= 4` and `!(chords[idx]?.trim())` and `chords[idx - 4]?.trim()`, show `chords[idx - 4]` as the input placeholder so the user sees the mirrored chord!).
  - Compute `isExtending = extendingTrackIds?.has(track.id) ?? false`, include it in `isBusy`, and derive `busyMode` (`isExtending ? "extend" : isRegenerating ? "regenerate" : "refine"`).
- `frontend/src/components/ComposerDock.tsx`:
  - When `selectedTrack` is active, show `{selectedTrack.bars} bars` in the metadata row and compute `refinePlaceholder` from `selectedTrack.bars` (not global `loopBars`).

- [ ] **Step 4: Run component tests to verify they pass**

Run: `cd frontend && npx vitest run src/components/ChannelRow.test.tsx src/components/ChannelRack.test.tsx src/components/ComposerDock.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/NoteStrip.tsx frontend/src/components/ChannelRow.tsx frontend/src/components/ChannelRack.tsx frontend/src/components/ComposerDock.tsx frontend/src/components/ChannelRow.test.tsx frontend/src/components/ChannelRack.test.tsx frontend/src/components/ComposerDock.test.tsx
git commit -m "feat(frontend): add +4 extend button, 8B badge, and ghosted loop repeat strip"
```

---

### Task 5: `App.tsx` Orchestration, Integration Tests, and Full Verification

**Files:**
- Modify: `frontend/src/App.tsx:61-530`
- Modify: `frontend/src/components/Toolbar.tsx:268-275` (pass `displayBars` or `masterBars` for transport LCD)
- Test: `frontend/src/App.test.tsx`, `frontend/src/components/Toolbar.test.tsx`

**Interfaces:**
- Consumes: `extendTrack` (Task 3), `getMasterBars` (Task 3), `ChannelRack` `displayBars`/`extendingTrackIds`/`onExtend` (Task 4)
- Produces: End-to-end working independent 4 → 8 bar extension flow in `App.tsx`

- [ ] **Step 1: Write failing integration tests in `frontend/src/App.test.tsx`**

Update existing track fixtures in `frontend/src/App.test.tsx` to include `bars: 4`, and add tests for:
1. **Happy-path independent extend + Undo:** Two 4-bar tracks loaded (`settings.bars === 4`). Click `Extend Warm Rhodes to 8 bars` → shows `Extending Warm Rhodes`, disables row actions & Refine if selected, calls `POST /api/tracks/extend` with `target_track` and `other_tracks`. On resolve: Warm Rhodes becomes 8 bars (`8B` badge), rack heading updates to `CHANNEL RACK — 8 BARS`, Bass stays 4 bars with `+4` button and ghosted repeat overlay, usage pill updates, and clicking `Undo Warm Rhodes` reverts Warm Rhodes to 4 bars and collapses rack back to `CHANNEL RACK — 4 BARS`.
2. **In-flight mixer mutation preservation (Review Focus #5):** Start extending Warm Rhodes, mute Warm Rhodes while extend is in flight, resolve extend → extended 8-bar Warm Rhodes stays `muted: true`.
3. **In-flight deletion race (Review Focus #4):** Start extending Warm Rhodes, delete Warm Rhodes via `store`/delete button (actually Delete is disabled while busy on the row, so test the equivalent case where `New Loop` resets the workspace while extend is in flight!) → late response does NOT re-add Warm Rhodes into the empty rack.
4. **Regenerate preserves 8-bar track length when toolbar is `4 Bars`:** With an 8-bar track and `settings.bars === 4`, clicking `Regenerate` sends `settings.bars: 8` to `/api/tracks/generate`.
5. **Error handling:** If `/api/tracks/extend` fails, error banner shows detail, track stays 4 bars, busy state clears.

- [ ] **Step 2: Run `App.test.tsx` to verify tests fail**

Run: `cd frontend && npx vitest run src/App.test.tsx`
Expected: FAIL (missing `handleExtendTrack`, `masterBars`, `extendingTrackIds`).

- [ ] **Step 3: Wire `masterBars`, `extendingTrackIds`, `handleExtendTrack`, and `handleRegenerateTrack` in `App.tsx` and `Toolbar.tsx`**

- In `frontend/src/App.tsx`:
  - Derive `masterBars = useMemo(() => getMasterBars(store.tracks, store.settings.bars), [store.tracks, store.settings.bars])`.
  - Add `extendingTrackIds` state (`ReadonlySet<string>`), include it in `isRefiningSelected`.
  - Implement `handleExtendTrack(track: TrackData)`: guard against already busy or `track.bars !== 4`; call `extendTrack({ settings: store.settings, target_track: track, other_tracks: otherTracks, model: effectiveModel, reference_id: store.selectedReferenceId })`; on success call `store.replaceTrackContentWithUndo(track.id, response.track)` and `store.setLastUsage(response.usage)`; handle errors & `finally` cleanup.
  - Update `handleRegenerateTrack`: pass `settings: { ...store.settings, bars: track.bars }` so 8-bar tracks regenerate as 8 bars.
  - Update `handleSuggestChords`: pass `bars: masterBars`.
  - Pass `displayBars={masterBars}` to `ChannelRack` and `Toolbar` (add optional `displayBars?: LoopBars` prop to `ToolbarProps`, defaulting to `settings.bars`, used in `formatBarBeat(currentBeat, barsToBeats(displayBars ?? settings.bars))` so existing `Toolbar.test.tsx` continues passing unchanged).

- [ ] **Step 4: Run full project verification suite**

Run: `uv run scripts/check.py`
Expected: All 8 checks PASS (`ruff format --check`, `ruff check`, `pyright`, `pytest`, `npm run test`, `npm run typecheck`, `npm run lint`, `npm run build`).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/App.tsx frontend/src/components/Toolbar.tsx frontend/src/App.test.tsx
git commit -m "feat(frontend): wire independent 4-to-8 bar track extension in App"
```
