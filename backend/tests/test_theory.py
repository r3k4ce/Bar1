import json

import mido
import pytest
from helpers import make_note, make_track

from bar1_backend.catalog import INSTRUMENTS, KEY_MODES, KEY_ROOTS
from bar1_backend.schemas import NoteEvent, TrackData
from bar1_backend.theory import (
    BarChordSegment,
    apply_deterministic_transform,
    chord_for_beat_in_bar,
    chord_pitch_classes,
    clamp_midi_by_octave,
    format_mido_key_signature,
    infer_chords_from_tracks,
    midi_to_pitch,
    nearest_midi_for_pcs,
    normalize_extend_bars,
    normalize_llm_bars,
    notes_to_compact_bars,
    parse_bar_chords,
    parse_octave_range,
    pitch_to_midi,
    scale_pitch_classes,
    splice_extended_notes,
    tile_notes_to_bars,
    tracks_to_compact_context,
)


def test_pitch_conversion_roundtrip_and_boundaries() -> None:
    assert pitch_to_midi("C-1") == 0
    assert pitch_to_midi("C4") == 60
    assert pitch_to_midi("Bb3") == 58
    assert pitch_to_midi("f#2") == 42
    assert pitch_to_midi("G9") == 127
    assert midi_to_pitch(0) == "C-1"
    assert midi_to_pitch(60) == "C4"
    assert midi_to_pitch(61) == "C#4"

    with pytest.raises(ValueError, match="Invalid pitch"):
        pitch_to_midi("H4")
    with pytest.raises(ValueError, match="out-of-range"):
        pitch_to_midi("A9")
    with pytest.raises(ValueError, match="out of range"):
        midi_to_pitch(128)


def test_all_24_key_signatures_accepted_by_mido() -> None:
    for root in KEY_ROOTS:
        for mode in KEY_MODES:
            sig = format_mido_key_signature(root, mode)
            msg = mido.MetaMessage("key_signature", key=sig, time=0)
            assert getattr(msg, "key", None) == sig

    with pytest.raises(ValueError, match="Unsupported key"):
        format_mido_key_signature("H", "major")


def test_normalize_llm_bars_clamps_and_sorts() -> None:
    notes = normalize_llm_bars(
        {
            "1": [
                ["E4", 2.0, 1.0, 90],
                ["C4", 0.0, 2.0],  # default velocity 84
                ["bad", 0.0, 1.0, 80],  # skipped
                ["C4", 4.5, 1.0, 80],  # beat >= 4 skipped
                ["C4", 0.0, -1.0, 80],  # non-positive duration skipped
            ],
            "8": [
                [60, 3.0, 4.0, 200],  # clamped duration to 1.0, velocity to 127
            ],
            "9": [["C4", 0.0, 1.0, 80]],  # bar 9 ignored
            "bad": [],
        }
    )
    assert len(notes) == 3
    assert notes[0].pitch == "C4"
    assert notes[0].start_beat == 0.0
    assert notes[0].velocity == 84
    assert notes[1].start_beat == 2.0
    assert notes[2].start_beat == 31.0
    assert notes[2].duration_beats == 1.0
    assert notes[2].velocity == 127


def test_normalize_llm_bars_raises_when_empty() -> None:
    with pytest.raises(ValueError, match="No valid notes"):
        normalize_llm_bars({"1": [["invalid", 0.0, 1.0, 80]]})

    four_bar_notes = normalize_llm_bars(
        {
            "1": [["C4", 0.0, 1.0, 80]],
            "5": [["G4", 0.0, 1.0, 80]],  # ignored in 4-bar mode
        },
        loop_bars=4,
    )
    assert len(four_bar_notes) == 1
    assert four_bar_notes[0].start_beat == 0.0


def test_compact_context_roundtrip() -> None:
    assert tracks_to_compact_context([]) == "None yet (this is the first layer)."
    track = TrackData(
        id="t1",
        name="Rhodes",
        instrument_id="electric_piano_1",
        musical_summary="Am9 chord",
        notes=[
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=78),
            NoteEvent(midi=60, pitch="C4", start_beat=4.5, duration_beats=1.0, velocity=82),
        ],
    )
    bars = notes_to_compact_bars(track.notes)
    assert bars == {"1": [["A3", 0.0, 2.0, 78]], "2": [["C4", 0.5, 1.0, 82]]}
    ctx = tracks_to_compact_context([track])
    assert '"instrument_id":"electric_piano_1"' in ctx
    assert '"A3"' in ctx


def test_deterministic_transforms() -> None:
    base = TrackData(
        id="t1",
        name="Lead",
        instrument_id="lead_2_sawtooth",
        musical_summary="Simple motif",
        notes=[
            NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=1.0, velocity=80),
            NoteEvent(midi=60, pitch="C4", start_beat=2.0, duration_beats=1.0, velocity=80),
        ],
    )
    up = apply_deterministic_transform(base, "transpose_up_octave", "up an octave")
    assert [n.midi for n in up.notes] == [72, 72]
    assert [n.pitch for n in up.notes] == ["C5", "C5"]

    down = apply_deterministic_transform(base, "transpose_down_octave", "down an octave")
    assert [n.midi for n in down.notes] == [48, 48]

    softer = apply_deterministic_transform(base, "softer", "softer")
    assert all(n.velocity == 60 for n in softer.notes)

    louder = apply_deterministic_transform(base, "louder", "louder")
    assert all(n.velocity == 100 for n in louder.notes)

    legato = apply_deterministic_transform(base, "more_legato", "legato")
    assert legato.notes[0].duration_beats == 1.35
    assert legato.notes[1].duration_beats == 1.35

    staccato = apply_deterministic_transform(base, "more_staccato", "staccato")
    assert staccato.notes[0].duration_beats == 0.55

    repeated_4 = apply_deterministic_transform(base, "repeat_first_half", "repeat bars 1-2")
    assert len(repeated_4.notes) == 4
    assert [n.start_beat for n in repeated_4.notes] == [0.0, 2.0, 8.0, 10.0]
    assert "bars 1-2 into bars 3-4" in repeated_4.musical_summary

    repeated_8 = apply_deterministic_transform(
        base, "repeat_first_half", "repeat bars 1-4", loop_bars=8
    )
    assert len(repeated_8.notes) == 4
    assert [n.start_beat for n in repeated_8.notes] == [0.0, 2.0, 16.0, 18.0]
    assert "bars 1-4 into bars 5-8" in repeated_8.musical_summary

    with pytest.raises(ValueError, match="Unsupported deterministic transform"):
        apply_deterministic_transform(base, "unknown", "x")


def test_deterministic_transform_preserves_original_prompt() -> None:
    base = TrackData(
        id="t1",
        name="Rhodes",
        instrument_id="electric_piano_1",
        prompt="warm neo-soul chords",
        musical_summary="Am9 groove",
        notes=[
            NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=1.0, velocity=80),
        ],
    )
    refined = apply_deterministic_transform(base, "softer", "play softer")
    assert refined.prompt == "warm neo-soul chords"

    blank_prompt = base.model_copy(update={"prompt": "   "})
    fallback = apply_deterministic_transform(blank_prompt, "softer", "play softer")
    assert fallback.prompt == "play softer"


def test_track_data_infers_bars_when_omitted_and_respects_explicit() -> None:
    note_bar1 = NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=1.0, velocity=80)
    note_bar6 = NoteEvent(midi=64, pitch="E4", start_beat=20.0, duration_beats=1.0, velocity=80)
    inferred_4 = TrackData(id="a", name="A", instrument_id="electric_piano_1", notes=[note_bar1])
    inferred_8 = TrackData(
        id="b", name="B", instrument_id="electric_piano_1", notes=[note_bar1, note_bar6]
    )
    explicit_4 = TrackData(
        id="c", name="C", instrument_id="electric_piano_1", notes=[note_bar1, note_bar6], bars=4
    )
    assert inferred_4.bars == 4
    assert inferred_8.bars == 8
    assert explicit_4.bars == 4


def test_normalize_extend_bars_parses_only_bars_5_to_8() -> None:
    parsed = normalize_extend_bars(
        {
            "1": [["C4", 0.0, 1.0, 80]],
            "5": [["D4", 0.5, 1.0, 85]],
            "8": [["G4", 3.0, 2.0, 90]],
        }
    )
    assert [(n.pitch, n.start_beat, n.duration_beats) for n in parsed] == [
        ("D4", 16.5, 1.0),
        ("G4", 31.0, 1.0),
    ]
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


def test_tile_notes_to_bars_and_compact_context_expansion() -> None:
    t4 = TrackData(
        id="bass",
        name="Bass",
        instrument_id="electric_bass_finger",
        bars=4,
        notes=[NoteEvent(midi=45, pitch="A2", start_beat=0.0, duration_beats=1.0, velocity=88)],
    )
    tiled = tile_notes_to_bars(t4.notes, source_bars=4, target_bars=8)
    assert [n.start_beat for n in tiled] == [0.0, 16.0]

    payload = json.loads(tracks_to_compact_context([t4], loop_bars=8))
    assert payload[0]["bars_length"] == 4
    assert payload[0]["bars"]["1"] == [["A2", 0.0, 1.0, 88]]
    assert payload[0]["bars"]["5"] == [["A2", 0.0, 1.0, 88]]


def _note(
    pitch: str, start_beat: float, duration_beats: float = 1.0, velocity: int = 84
) -> NoteEvent:
    return make_note(pitch, start_beat, duration_beats=duration_beats, velocity=velocity)


def test_scale_pitch_classes_all_modes_and_transposition() -> None:
    expected_c = {
        "major": {0, 2, 4, 5, 7, 9, 11},
        "minor": {0, 2, 3, 5, 7, 8, 10},
        "dorian": {0, 2, 3, 5, 7, 9, 10},
        "phrygian": {0, 1, 3, 5, 7, 8, 10},
        "lydian": {0, 2, 4, 6, 7, 9, 11},
        "mixolydian": {0, 2, 4, 5, 7, 9, 10},
        "harmonic_minor": {0, 2, 3, 5, 7, 8, 11},
        "pentatonic_minor": {0, 3, 5, 7, 10},
    }
    assert set(expected_c.keys()) == set(KEY_MODES)
    for mode in KEY_MODES:
        assert scale_pitch_classes("C", mode) == expected_c[mode]

    assert scale_pitch_classes("D", "dorian") == {2, 4, 5, 7, 9, 11, 0}
    assert scale_pitch_classes("F#", "minor") == {6, 8, 9, 11, 1, 2, 4}
    assert scale_pitch_classes("Eb", "major") == {3, 5, 7, 8, 10, 0, 2}
    assert scale_pitch_classes("A", "pentatonic_minor") == {9, 0, 2, 4, 7}
    assert scale_pitch_classes("Bb", "phrygian") == {10, 11, 1, 3, 5, 6, 8}

    with pytest.raises(ValueError, match="Invalid pitch"):
        scale_pitch_classes("H", "major")
    with pytest.raises(ValueError, match="Unsupported key mode"):
        scale_pitch_classes("C", "locrian")  # type: ignore[arg-type]


def test_parse_octave_range_all_instruments_and_errors() -> None:
    assert parse_octave_range("E1-G3") == (28, 55)
    assert parse_octave_range("C-1-G9") == (0, 127)
    for inst in INSTRUMENTS:
        low, high = parse_octave_range(inst.octave_range)
        assert 0 <= low <= high <= 127

    for bad in ("invalid", "", "C4", "C4-E4-G4", "H1-C4"):
        with pytest.raises(ValueError, match="Invalid octave range"):
            parse_octave_range(bad)
    with pytest.raises(ValueError, match="lower bound exceeds upper bound"):
        parse_octave_range("C4-C3")
    with pytest.raises(ValueError, match="out-of-range"):
        parse_octave_range("C4-A9")


def test_chord_pitch_classes_symbols_alterations_and_fallbacks() -> None:
    assert chord_pitch_classes("Cm9") == (0, None, {0, 2, 3, 7, 10})
    assert chord_pitch_classes("EbMaj7") == (3, None, {2, 3, 7, 10})
    assert chord_pitch_classes("G7alt") == (7, None, {7, 11, 5, 8, 10, 3})
    assert chord_pitch_classes("A7alt") == (9, None, {9, 1, 7, 10, 0, 5})
    assert chord_pitch_classes("Bb/D") == (10, 2, {2, 5, 10})
    assert chord_pitch_classes("D/C") == (2, 0, {0, 2, 6, 9})
    assert chord_pitch_classes("Cxyz") == (0, None, {0})
    assert chord_pitch_classes("Cxyz/E") == (0, 4, {0, 4})
    assert chord_pitch_classes("") == (None, None, set())
    assert chord_pitch_classes("   ") == (None, None, set())
    assert chord_pitch_classes("N.C.") == (None, None, set())
    assert chord_pitch_classes("C6/9") == (0, None, {0, 2, 4, 7, 9})
    assert chord_pitch_classes("Cdim7") == (0, None, {0, 3, 6, 9})


def test_infer_chords_from_tracks_4_bar_tiling_and_empty_bars() -> None:
    assert infer_chords_from_tracks([], "C", "minor", loop_bars=4) == ["", "", "", ""]
    assert infer_chords_from_tracks([], "C", "minor", loop_bars=8) == [""] * 8

    track = TrackData(
        id="keys",
        name="Keys",
        instrument_id="electric_piano_1",
        bars=4,
        notes=[
            # Bar 1: Cm
            _note("C3", 0.0, 3.5),
            _note("Eb4", 0.0, 3.5),
            _note("G4", 0.0, 3.5),
            # Bar 2: Ab
            _note("Ab2", 4.0, 3.5),
            _note("C4", 4.0, 3.5),
            _note("Eb4", 4.0, 3.5),
            # Bar 3: Eb
            _note("Eb3", 8.0, 3.5),
            _note("G4", 8.0, 3.5),
            _note("Bb4", 8.0, 3.5),
            # Bar 4: intentionally empty
        ],
    )
    inferred_4 = infer_chords_from_tracks([track], "C", "minor", loop_bars=4)
    assert inferred_4 == ["Cm", "Ab", "Eb", ""]

    inferred_8 = infer_chords_from_tracks([track], "C", "minor", loop_bars=8)
    assert inferred_8 == ["Cm", "Ab", "Eb", "", "Cm", "Ab", "Eb", ""]


def test_infer_chords_from_tracks_pentatonic_minor_gating() -> None:
    track = TrackData(
        id="riff",
        name="Synth",
        instrument_id="lead_2_sawtooth",
        bars=4,
        notes=[
            # Bar 1: strictly pentatonic C-Eb-G-Bb
            _note("C3", 0.0, 1.5),
            _note("Eb4", 1.0, 1.0),
            _note("G4", 2.0, 1.0),
            _note("Bb4", 3.0, 1.0),
            # Bar 2: strictly pentatonic with heavy F & C (no Ab!)
            _note("F3", 4.0, 2.0),
            _note("C4", 6.0, 1.0),
            _note("Eb4", 7.0, 1.0),
            # Bar 3: Ab present -> Fm7
            _note("F2", 8.0, 3.0),
            _note("Ab3", 8.0, 3.0),
            _note("C4", 8.0, 3.0),
            _note("Eb4", 8.0, 3.0),
            # Bar 4: Ab present without Eb -> Fm
            _note("F2", 12.0, 3.0),
            _note("Ab3", 12.0, 3.0),
            _note("C4", 12.0, 3.0),
        ],
    )
    inferred = infer_chords_from_tracks([track], "C", "pentatonic_minor", loop_bars=4)
    assert inferred[0] in {"Cm", "Cm7"}
    assert inferred[1] in {"Cm", "Cm7"}
    assert inferred[2] in {"Fm", "Fm7"}
    assert inferred[3] in {"Fm", "Fm7"}


def test_infer_chords_from_tracks_sevenths_and_all_modes_parseable() -> None:
    jazz_track = TrackData(
        id="ep",
        name="Rhodes",
        instrument_id="electric_piano_1",
        bars=4,
        notes=[
            # Bar 1: Dm7
            _note("D3", 0.0, 3.5),
            _note("F4", 0.0, 3.5),
            _note("A4", 0.0, 3.5),
            _note("C5", 0.0, 3.5),
            # Bar 2: G7
            _note("G2", 4.0, 3.5),
            _note("B3", 4.0, 3.5),
            _note("D4", 4.0, 3.5),
            _note("F4", 4.0, 3.5),
            # Bar 3: Cmaj7
            _note("C3", 8.0, 3.5),
            _note("E4", 8.0, 3.5),
            _note("G4", 8.0, 3.5),
            _note("B4", 8.0, 3.5),
            # Bar 4: Am7
            _note("A2", 12.0, 3.5),
            _note("C4", 12.0, 3.5),
            _note("E4", 12.0, 3.5),
            _note("G4", 12.0, 3.5),
        ],
    )
    inferred = infer_chords_from_tracks([jazz_track], "C", "major", loop_bars=4)
    assert inferred == ["Dm7", "G7", "Cmaj7", "Am7"]

    for mode in KEY_MODES:
        mode_track = TrackData(
            id=f"m-{mode}",
            name="Pad",
            instrument_id="pad_2_warm",
            bars=4,
            notes=[_note("C3", 0.0, 3.5), _note("G3", 0.0, 3.5)],
        )
        chords = infer_chords_from_tracks([mode_track], "C", mode, loop_bars=4)
        assert chords[0] != ""
        root_pc, _, tones = chord_pitch_classes(chords[0])
        assert root_pc is not None
        assert len(tones) >= 3
        assert chords[1:] == ["", "", ""]


def test_infer_chords_from_tracks_spellings_bass_weight_and_truncation() -> None:
    assert infer_chords_from_tracks([], "C", "minor", loop_bars=0) == []
    with pytest.raises(ValueError, match="Unsupported key mode"):
        infer_chords_from_tracks([], "C", "locrian")  # type: ignore[arg-type]

    # Sharp key (F# minor) + off-beat chords + bass note < 52
    sharp_bass = TrackData(
        id="bass",
        name="Bass",
        instrument_id="electric_bass_finger",
        bars=8,
        notes=[
            _note("F#2", 0.0, 1.5),
            _note("D2", 4.0, 1.5),
            _note("C#2", 16.0, 1.5),  # bar 5 ignored when loop_bars=4
        ],
    )
    sharp_chords = TrackData(
        id="keys",
        name="Keys",
        instrument_id="electric_piano_1",
        bars=8,
        notes=[
            _note("A3", 0.5, 0.5),
            _note("C#4", 0.5, 0.5),
            _note("F#4", 0.5, 0.5),
            _note("F#3", 4.5, 0.5),
            _note("A3", 4.5, 0.5),
            _note("D4", 4.5, 0.5),
        ],
    )
    sharp_inferred = infer_chords_from_tracks(
        [sharp_bass, sharp_chords], "F#", "minor", loop_bars=4
    )
    assert sharp_inferred == ["F#m", "D", "", ""]

    # Flat key (Eb major)
    flat_track = TrackData(
        id="pad",
        name="Pad",
        instrument_id="pad_2_warm",
        bars=4,
        notes=[
            _note("Bb2", 0.0, 3.0),
            _note("D4", 0.0, 3.0),
            _note("F4", 0.0, 3.0),
            _note("Ab2", 4.0, 3.0),
            _note("C4", 4.0, 3.0),
            _note("Eb4", 4.0, 3.0),
        ],
    )
    assert infer_chords_from_tracks([flat_track], "Eb", "major", loop_bars=4) == [
        "Bb",
        "Ab",
        "",
        "",
    ]


def test_parse_bar_chords_single_and_split() -> None:
    single = parse_bar_chords("Cm9")
    assert single == [BarChordSegment(0.0, 4.0, "Cm9")]

    split = parse_bar_chords("Dm7 | G7")
    assert split == [
        BarChordSegment(0.0, 2.0, "Dm7"),
        BarChordSegment(2.0, 4.0, "G7"),
    ]
    assert chord_for_beat_in_bar("Dm7 | G7", 0.0) == "Dm7"
    assert chord_for_beat_in_bar("Dm7 | G7", 1.75) == "Dm7"
    assert chord_for_beat_in_bar("Dm7 | G7", 2.0) == "G7"
    assert chord_for_beat_in_bar("Dm7 | G7", 3.5) == "G7"
    assert chord_for_beat_in_bar("Dm7 | G7", 4.0) == "Dm7"
    assert chord_for_beat_in_bar("Dm7 | G7", 6.5) == "G7"
    assert chord_for_beat_in_bar("Cm9", 3.25) == "Cm9"


def test_parse_bar_chords_handles_malformed_pipes() -> None:
    assert parse_bar_chords(" | G7") == [BarChordSegment(0.0, 4.0, "G7")]
    assert parse_bar_chords("Cm9 | ") == [BarChordSegment(0.0, 4.0, "Cm9")]
    assert parse_bar_chords("C | F | G") == [
        BarChordSegment(0.0, 2.0, "C"),
        BarChordSegment(2.0, 4.0, "F"),
    ]
    assert parse_bar_chords("   ") == []
    assert parse_bar_chords(" | ") == []
    assert chord_for_beat_in_bar("   ", 0.0) == ""


def test_cached_theory_sets_are_immutable() -> None:
    scale = scale_pitch_classes("C", "major")
    _, _, chord_tones = chord_pitch_classes("Cmaj7")
    assert isinstance(scale, frozenset)
    assert isinstance(chord_tones, frozenset)


def test_modular_clamp_and_nearest_midi_match_brute_force_at_boundaries() -> None:
    assert clamp_midi_by_octave(0, 12, 36) == 12
    assert clamp_midi_by_octave(127, 48, 72) == 67
    assert clamp_midi_by_octave(60, 62, 65) == 62  # narrow range without C (pc=0)
    assert clamp_midi_by_octave(67, 62, 65) == 65

    for lo, hi in ((0, 12), (60, 64), (48, 72), (115, 127)):
        for target in (0, 60, 62, 66, 127):
            for pcs in (frozenset({0, 4, 7}), frozenset({1}), frozenset({11})):
                brute = [m for m in range(lo, hi + 1) if (m % 12) in pcs]
                expected = min(brute, key=lambda m: (abs(m - target), m)) if brute else None
                assert nearest_midi_for_pcs(target, pcs, lo, hi) == expected


def test_duration_stretch_respects_duplicate_onsets() -> None:
    track = make_track(
        [_note("C4", 0.0, 0.5), _note("C4", 0.0, 0.5), _note("C4", 2.0, 0.5)],
        bars=4,
    )
    stretched = apply_deterministic_transform(track, "more_legato", "longer notes", loop_bars=4)
    assert [n.duration_beats for n in stretched.notes] == pytest.approx([0.675, 0.675, 0.675])
    track_tight = make_track(
        [_note("C4", 0.0, 0.75), _note("C4", 0.0, 0.75), _note("C4", 1.0, 0.5)],
        bars=4,
    )
    clamped = apply_deterministic_transform(track_tight, "more_legato", "legato", loop_bars=4)
    assert clamped.notes[0].duration_beats == pytest.approx(0.98)
    assert clamped.notes[1].duration_beats == pytest.approx(0.98)
    assert clamped.notes[2].duration_beats == pytest.approx(0.675)
