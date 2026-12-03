import json

import mido
import pytest

from midi_comp_backend.catalog import KEY_MODES, KEY_ROOTS
from midi_comp_backend.schemas import NoteEvent, TrackData
from midi_comp_backend.theory import (
    apply_deterministic_transform,
    format_mido_key_signature,
    midi_to_pitch,
    normalize_extend_bars,
    normalize_llm_bars,
    notes_to_compact_bars,
    pitch_to_midi,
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
