# Classic Trance (Dutch) Genre Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a late-90s / early-2000s Dutch classic trance genre (`classic_trance` / `Classic Trance (Dutch)`) inspired by the *Magik* and *Tranceport* era, complete with a bundled starter reference MIDI clip.

**Architecture:** Register `classic_trance` in `catalog.GENRE_IDS` and add its `GenrePack` in `genres.py` so `/api/config`, prompt builders, chord suggestions, and Jev routing pick it up automatically. Pair it with a `builtin-classic-trance` entry in `references.py` (and generate its tracked `.mid` asset) so `Reference = Auto` feeds a C-minor rolling 16th trance anchor.

**Tech Stack:** Python 3.12, FastAPI, Pydantic, `pychord`, `mido`, pytest, ruff, pyright; React/TypeScript frontend reads `/api/config` dynamically.

**Spec:** [2026-12-03-classic-trance-genre-design.md](file:///home/adrian/Development/BarOne/docs/superpowers/specs/2026-12-03-classic-trance-genre-design.md)

## Global Constraints

- Genre ID is `"classic_trance"`, label is `"Classic Trance (Dutch)"`, BPM range is `(134, 140)`, grid is straight `"16th"` with `default_swing=0.0`, `default_humanize=0.004`, `default_pocket_beats=0.0`, and recommended modes `("minor", "dorian", "phrygian", "harmonic_minor")`.
- No new GM instruments or WebAudio DSP changes; no automatic BPM override when selecting a genre in the UI.
- All chord template symbols must parse cleanly in both backend `pychord` and frontend `chords.ts`.
- All existing checks (`uv run scripts/check.py`) must pass after updating exact genre/reference count assertions.

## Review Focus

- `classic_trance` missing from either `catalog.GENRE_IDS` or `genres.GENRES`, causing `LoopSettings(genre="classic_trance")` validation or `/api/config` to disagree — pinned by `tuple(g.id for g in GENRES) == GENRE_IDS` and `LoopSettings` validation test in Task 1.
- Chord template symbols failing `pychord` parsing or transposition across any of the 12 `KEY_ROOTS` — pinned by iterating all 12 `KEY_ROOTS` and variations for 4-bar and 8-bar suggestions in Task 1.
- `few_shot_c_bars` notes violating `[pitch, beat_in_bar in [0.0, 4.0), duration > 0, velocity in 1..127]` — pinned by note bounds assertions in Task 1.
- `build_generate_user_prompt` omitting or breaking genre guidance for `classic_trance` — pinned by prompt-builder test in Task 1.
- `builtin-classic-trance` starter MIDI failing `parse_midi_reference_bytes` or `retrieve_reference_context(..., reference_id="auto")` transposition — pinned by `ReferenceLibrary` retrieval and built-in `.mid` verification in Task 2.

---

### Task 1: Add `classic_trance` GenrePack and Register in Catalog

**Files:**
- Modify: `backend/src/bar1_backend/catalog.py:262-275`
- Modify: `backend/src/bar1_backend/genres.py:740-752`
- Test: `backend/tests/test_genres_and_groove.py`
- Test: `backend/tests/test_health.py`

**Interfaces:**
- Consumes: `GenrePack` in `bar1_backend/genres.py`, `GENRE_IDS` in `bar1_backend/catalog.py`, `LoopSettings` in `bar1_backend/schemas.py`, `build_generate_user_prompt` in `bar1_backend/prompts.py`.
- Produces: `GENRE_IDS` containing `"classic_trance"` and `GENRES` / `GENRES_BY_ID["classic_trance"]` returning the `GenrePack`.

- [ ] **Step 1: Write the failing tests**

In `backend/tests/test_genres_and_groove.py`, update `test_all_12_genre_packs_and_transposition` -> `test_all_13_genre_packs_and_transposition` (assert `len(GENRES) == 13` and `tuple(g.id for g in GENRES) == GENRE_IDS`) and add `test_classic_trance_genre_pack_and_prompt`:

```python
from bar1_backend.catalog import GENRE_IDS, KEY_ROOTS
from bar1_backend.prompts import build_generate_user_prompt


def test_classic_trance_genre_pack_and_prompt() -> None:
    pack = get_genre("classic_trance")
    assert pack.label == "Classic Trance (Dutch)"
    assert pack.bpm_range == (134, 140)
    assert pack.recommended_modes == ("minor", "dorian", "phrygian", "harmonic_minor")
    assert pack.default_swing == 0.0
    assert pack.default_swing_grid == "16th"
    assert pack.default_humanize == 0.004
    assert pack.default_pocket_beats == 0.0

    for root in KEY_ROOTS:
        for variation in range(4):
            chords_4, _ = suggest_chord_progression(
                "classic_trance", root, "minor", variation=variation, bars=4
            )
            assert len(chords_4) == 4
            assert all("(" in desc for desc in describe_chord_tones(chords_4, bars=4))
        for variation in range(2):
            chords_8, _ = suggest_chord_progression(
                "classic_trance", root, "minor", variation=variation, bars=8
            )
            assert len(chords_8) == 8
            assert all("(" in desc for desc in describe_chord_tones(chords_8, bars=8))

    for role in ("chords", "bass", "melody"):
        bars = pack.few_shot_c_bars[role]
        assert set(bars.keys()) == {"1", "2"}
        for items in bars.values():
            assert len(items) > 0
            for pitch, beat, dur, vel in items:
                assert isinstance(pitch, str)
                assert 0.0 <= float(beat) < 4.0
                assert float(dur) > 0.0
                assert 1 <= int(vel) <= 127

    settings = LoopSettings(key_root="D", key_mode="minor", bpm=138, genre="classic_trance")
    prompt = build_generate_user_prompt(
        settings=settings,
        prompt="Rolling 16th bassline",
        instrument=None,
        existing_tracks=[],
        jev_role="bass",
        genre=pack,
    )
    assert "Genre Style Pack (Classic Trance (Dutch))" in prompt
```

In `backend/tests/test_health.py`, update `test_config_endpoint` to expect `len(data["genres"]) == 13` and assert `classic_trance` appears in `data["genres"]`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_genres_and_groove.py tests/test_health.py -v` (in `backend/`)
Expected: FAIL with `ValueError: Unknown genre: 'classic_trance'` / `assert 12 == 13`.

- [ ] **Step 3: Add `"classic_trance"` to `GENRE_IDS` in `backend/src/bar1_backend/catalog.py` and `GenrePack` in `backend/src/bar1_backend/genres.py`**

In `catalog.py`, append `"classic_trance"` to `GENRE_IDS`.
In `genres.py`, append a `GenrePack` to `GENRES` with:
- `id="classic_trance"`
- `label="Classic Trance (Dutch)"`
- `description="Magik/Tranceport-era 136-140 BPM minor/sus4 swells, rolling 16th bass, soaring arps."`
- `bpm_range=(134, 140)`
- `recommended_modes=("minor", "dorian", "phrygian", "harmonic_minor")`
- `default_swing=0.0`, `default_swing_grid="16th"`, `default_humanize=0.004`, `default_pocket_beats=0.0`
- `harmonic_rules`: Favor emotional minor progressions (`i-VI-III-VII`, `i-VI-VII-i`, `i-iv-VI-V`) with `sus2`, `sus4`, and `add9` lifts (`Cm`, `Abadd9`, `Eb`, `Bb`, `Fm7`, `Gsus4`); sustain tension across 1–2 bar blocks without jazz 9th/13th clutter.
- `rhythmic_rules`: Grid-locked straight 16ths with zero swing. Bass drives with off-beat 8ths (`0.5, 1.5, 2.5, 3.5`) or rolling 16th-note gallops and octave pops dodging beat 1.0; pads hold 1–2 bar swells while leads weave 16th arps and soaring anthem hooks.
- `chord_templates`:
  - `("Cm", "Ab", "Eb", "Bb", "Cm", "Abadd9", "Fm7", "Gsus4")`
  - `("Cm9", "Abmaj7", "Bb6", "Cm", "Fm7", "Abadd9", "Ebsus2", "Gsus4")`
- `few_shot_c_bars`: 2-bar C-minor patterns for `"chords"` (wide `Cm`/`Abadd9` sustained pads with `sus2`/`add9` color), `"bass"` (rolling 16th-note gallop with octave pops dodging `0.0`), and `"melody"` (hypnotic 16th minor/sus2 arp figure into a soaring octave hook).

- [ ] **Step 4: Run tests to verify they pass**

Run: `uv run pytest tests/test_genres_and_groove.py tests/test_health.py -v` (in `backend/`)
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/catalog.py backend/src/bar1_backend/genres.py backend/tests/test_genres_and_groove.py backend/tests/test_health.py
git commit -m "feat: add Classic Trance (Dutch) genre pack"
```

---

### Task 2: Add Bundled Starter Reference MIDI (`builtin-classic-trance`) and Verify Full Suite

**Files:**
- Modify: `backend/src/bar1_backend/references.py:275-296`
- Create: `backend/src/bar1_backend/reference_midis/builtin-classic-trance.mid`
- Test: `backend/tests/test_references.py`
- Test: `backend/tests/test_health.py`

**Interfaces:**
- Consumes: `GENRES_BY_ID` containing `"classic_trance"` (from Task 1), `ReferenceLibrary` and `_STARTER_SPECS` in `bar1_backend/references.py`.
- Produces: `"builtin-classic-trance"` entry in `_STARTER_SPECS` and tracked `builtin-classic-trance.mid` file.

- [ ] **Step 1: Write the failing tests**

In `backend/tests/test_references.py`, update `test_reference_library_starters_upload_retrieve_and_delete` to assert `len(starters) == 7`, and add `test_classic_trance_starter_reference_and_builtin_file`:

```python
def test_classic_trance_starter_reference_and_builtin_file(tmp_path) -> None:
    lib = ReferenceLibrary(builtin_dir=tmp_path / "builtin", uploads_dir=tmp_path / "uploads")
    clips = lib.list_references()
    trance_clip = next((c for c in clips if c.id == "builtin-classic-trance"), None)
    assert trance_clip is not None
    assert trance_clip.genre_id == "classic_trance"
    assert trance_clip.source == "builtin"

    name, bars_json = lib.retrieve_reference_context(
        genre_id="classic_trance",
        reference_id="auto",
        target_key_root="D",
    )
    assert name == trance_clip.name
    assert bars_json is not None
    assert "D" in bars_json
    assert lib.delete_uploaded_reference("builtin-classic-trance") is False

    default_lib = ReferenceLibrary()
    name_default, bars_default = default_lib.retrieve_reference_context(
        genre_id="classic_trance",
        reference_id="auto",
        target_key_root="C",
    )
    assert name_default == trance_clip.name
    assert bars_default is not None
```

In `backend/tests/test_health.py`, update `assert len(data["references"]) >= 7`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_references.py tests/test_health.py -v` (in `backend/`)
Expected: FAIL (`assert 6 == 7`, `trance_clip is not None`).

- [ ] **Step 3: Add `builtin-classic-trance` to `_STARTER_SPECS` in `backend/src/bar1_backend/references.py` and generate `builtin-classic-trance.mid`**

Add a 2-bar C-minor (`key_sig="Cm"`, `program=81` for `lead_2_sawtooth`) rolling 16th classic trance arp/hook spec to `_STARTER_SPECS` in `references.py` with `ref_id="builtin-classic-trance"`, `name="Starter: Classic Trance 16th Arp"`, `genre_id="classic_trance"`, then instantiate `ReferenceLibrary()` once so `backend/src/bar1_backend/reference_midis/builtin-classic-trance.mid` is written to disk.

- [ ] **Step 4: Run full project checks to verify everything passes**

Run: `uv run scripts/check.py` (from repo root)
Expected: All backend (`ruff format --check`, `ruff check`, `pyright`, `pytest`) and frontend (`test`, `typecheck`, `lint`, `build`) checks exit `0`.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/references.py backend/src/bar1_backend/reference_midis/builtin-classic-trance.mid backend/tests/test_references.py backend/tests/test_health.py
git commit -m "feat: add classic trance starter reference MIDI"
```
