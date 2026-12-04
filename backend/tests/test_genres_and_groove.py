import io

import mido
import pytest

from bar1_backend.catalog import GENRE_IDS, KEY_ROOTS
from bar1_backend.genres import (
    GENRES,
    describe_chord_tones,
    format_chord_chart_for_prompt,
    format_few_shot_example,
    get_genre,
    suggest_chord_progression,
    transpose_bars_from_c,
)
from bar1_backend.groove import apply_groove, apply_swing_to_beat
from bar1_backend.midi_compiler import compile_loop_midi
from bar1_backend.prompts import build_generate_user_prompt
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData


def test_all_13_genre_packs_and_transposition() -> None:
    assert len(GENRES) == 13
    assert tuple(genre.id for genre in GENRES) == GENRE_IDS
    for genre in GENRES:
        pack = get_genre(genre.id)
        assert len(pack.chord_templates) >= 2
        chords_4, used = suggest_chord_progression(pack.id, "D", "dorian", variation=0)
        assert used == pack.id
        assert len(chords_4) == 4
        chords_8, used_8 = suggest_chord_progression(pack.id, "D", "dorian", variation=0, bars=8)
        assert used_8 == pack.id
        assert len(chords_8) == 8
        tones = describe_chord_tones(chords_8)
        assert len(tones) == 8
        anchor = format_few_shot_example(pack, target_key_root="Eb", role="bass")
        assert anchor.startswith("{")

    transposed = transpose_bars_from_c({"1": [["C4", 0.0, 1.0, 80]]}, "D")
    assert transposed["1"][0][0] == "D4"

    chart_prompt = format_chord_chart_for_prompt(["Am9", "Fmaj7", ""])
    assert "Bar 1: Am9 (A, C, E, G, B)" in chart_prompt
    assert "Bar 3: (free)" in chart_prompt
    assert format_chord_chart_for_prompt([]) == ""

    with pytest.raises(ValueError, match="Unknown genre"):
        get_genre("polka_wave")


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


def test_swing_and_deterministic_groove() -> None:
    assert apply_swing_to_beat(0.25, 0.0, "16th") == 0.25
    assert apply_swing_to_beat(0.25, 1.0, "16th") == pytest.approx(0.25 + 1.0 / 12.0)
    assert apply_swing_to_beat(0.5, 1.0, "8th") == pytest.approx(0.5 + 1.0 / 6.0)

    notes = [
        NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=0.5, velocity=80),
        NoteEvent(midi=64, pitch="E4", start_beat=0.25, duration_beats=0.5, velocity=84),
        NoteEvent(midi=67, pitch="G4", start_beat=31.75, duration_beats=0.25, velocity=90),
    ]
    g1 = apply_groove(
        notes,
        swing_amount=0.5,
        swing_grid="16th",
        humanize=0.015,
        pocket_offset_beats=0.02,
        track_seed="t1",
    )
    g2 = apply_groove(
        notes,
        swing_amount=0.5,
        swing_grid="16th",
        humanize=0.015,
        pocket_offset_beats=0.02,
        track_seed="t1",
    )
    assert g1 == g2
    assert g1[1].start_beat > 0.25
    assert all(0.0 <= n.start_beat < 32.0 for n in g1)
    assert all(n.start_beat + n.duration_beats <= 32.0 + 1e-6 for n in g1)

    g_4bar = apply_groove(notes, swing_amount=0.5, track_seed="t1", loop_bars=4)
    assert len(g_4bar) == 2
    assert all(0.0 <= n.start_beat < 16.0 for n in g_4bar)


def test_grooved_midi_export_shifts_swung_notes() -> None:
    track = TrackData(
        id="t1",
        name="EP",
        instrument_id="electric_piano_1",
        notes=[NoteEvent(midi=60, pitch="C4", start_beat=0.25, duration_beats=0.5, velocity=80)],
    )
    straight_bytes = compile_loop_midi(
        LoopSettings(key_root="C", key_mode="dorian", bpm=120, swing=0.0),
        [track],
    )
    swung_bytes = compile_loop_midi(
        LoopSettings(key_root="C", key_mode="dorian", bpm=120, swing=0.75, swing_grid="16th"),
        [track],
    )
    straight_mid = mido.MidiFile(file=io.BytesIO(straight_bytes))
    swung_mid = mido.MidiFile(file=io.BytesIO(swung_bytes))

    def first_note_tick(mid: mido.MidiFile) -> int:
        total = 0
        for msg in mid.tracks[1]:
            total += msg.time
            if msg.type == "note_on" and msg.velocity > 0:
                return total
        return 0

    assert first_note_tick(swung_mid) > first_note_tick(straight_mid)


def test_format_chord_chart_mirrors_4_bar_chords_into_empty_bars_5_to_8() -> None:
    chart = format_chord_chart_for_prompt(["Am9", "Fmaj7", "Dm9", "E7"], bars=8)
    assert "Bar 1: Am9" in chart
    assert "Bar 5: Am9" in chart
    assert "Bar 8: E7" in chart

    explicit_8 = format_chord_chart_for_prompt(
        ["Am9", "Fmaj7", "Dm9", "E7", "Cmaj7", "", "", ""], bars=8
    )
    assert "Bar 5: Cmaj7" in explicit_8
    assert "Bar 6: Fmaj7" in explicit_8


def test_genre_packs_critic_metadata() -> None:
    for genre in GENRES:
        assert genre.chromatic_tolerance in {"strict", "moderate", "chromatic"}

    assert {g.id for g in GENRES if g.chromatic_tolerance == "strict"} == {
        "classic_trance",
        "techno_acid",
        "synthwave",
        "reggae_dub",
        "cinematic_ambient",
        "afrobeat",
        "trap_dark_rnb",
    }
    assert {g.id for g in GENRES if g.chromatic_tolerance == "moderate"} == {
        "deep_house",
        "uk_garage",
        "funk",
    }
    assert {g.id for g in GENRES if g.chromatic_tolerance == "chromatic"} == {
        "jazz_swing",
        "lofi_neosoul",
        "bossa_nova",
    }
    assert {g.id for g in GENRES if g.bass_avoid_downbeat} == {
        "classic_trance",
        "deep_house",
    }
    assert {g.id for g in GENRES if g.offbeat_chords_only} == {"reggae_dub"}
