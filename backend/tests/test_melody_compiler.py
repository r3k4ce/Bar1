"""Tests for the motif-first relative melody blueprint compiler."""

from __future__ import annotations

from itertools import pairwise

import pytest

from bar1_backend.arrangement import ArrangementContext, analyze_arrangement
from bar1_backend.catalog import INSTRUMENTS_BY_ID
from bar1_backend.critic import critique_track, score_melodic_craft
from bar1_backend.genres import get_genre
from bar1_backend.melody_compiler import (
    MelodyBarPlan,
    MelodyBlueprint,
    compile_melody_blueprint,
    parse_melody_blueprint,
)
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import midi_to_pitch, parse_octave_range


def _note(
    midi: int, start_beat: float, duration_beats: float = 1.0, velocity: int = 80
) -> NoteEvent:
    return NoteEvent(
        midi=midi,
        pitch=midi_to_pitch(midi),
        start_beat=start_beat,
        duration_beats=duration_beats,
        velocity=velocity,
    )


def _assert_strictly_monophonic(notes: list[NoteEvent]) -> None:
    ordered = sorted(notes, key=lambda n: (n.start_beat, n.midi))
    for prev, nxt in pairwise(ordered):
        assert prev.start_beat + prev.duration_beats <= nxt.start_beat - 0.01 + 1e-6


def test_parse_and_compile_4bar_motif_blueprint() -> None:
    raw = {
        "register": "mid",
        "base_velocity": 86,
        "motifs": {
            "A": [
                [0.0, 0.75, "3", "accent"],
                [1.0, 0.5, "step+1", "normal"],
                [1.5, 0.5, "step+1", "soft"],
                [2.0, 1.0, "5", "accent"],
            ],
            "B": [
                [0.0, 0.5, "5", "normal"],
                [0.5, 0.5, "step-1", "soft"],
                [1.0, 0.75, "3", "normal"],
                [2.0, 1.25, "1", "accent"],
            ],
        },
        "bars": [
            {"bar": 1, "motif": "A", "op": "state"},
            {"bar": 2, "motif": "B", "op": "answer"},
            {"bar": 3, "motif": "A", "op": "sequence", "shift": 1},
            {"bar": 4, "motif": "B", "op": "turnaround", "resolve": "5"},
        ],
    }
    blueprint = parse_melody_blueprint(raw)
    assert isinstance(blueprint, MelodyBlueprint)
    assert len(blueprint.bars) == 4
    assert isinstance(blueprint.bars[0], MelodyBarPlan)

    settings = LoopSettings(
        key_root="C",
        key_mode="major",
        bpm=112,
        bars=4,
        genre="lofi_neosoul",
        chords=["Cmaj7", "Am7", "Dm7", "G7"],
    )
    instrument = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    genre = get_genre("lofi_neosoul")
    chords = ["Cmaj7", "Am7", "Dm7", "G7"]

    notes = compile_melody_blueprint(
        blueprint=blueprint,
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=chords,
        loop_bars=4,
    )

    assert len(notes) >= 12
    _assert_strictly_monophonic(notes)

    inst_low, inst_high = parse_octave_range(instrument.octave_range)
    assert all(inst_low <= note.midi <= inst_high for note in notes)

    track = TrackData(
        id="trk-melody",
        name="Lead Melody",
        instrument_id=instrument.id,
        notes=notes,
        bars=4,
    )
    report = critique_track(
        track=track,
        settings=settings,
        instrument=instrument,
        existing_tracks=[],
        genre=genre,
        role="melody",
        effective_chords=chords,
    )
    assert report.hard_issues == []

    craft = score_melodic_craft(
        track=track,
        settings=settings,
        instrument=instrument,
        effective_chords=chords,
        genre=genre,
        role="melody",
    )
    assert craft >= 0.70


def test_compile_melody_blueprint_avoids_existing_track_register_and_clashes() -> None:
    # Existing chords hold Cm7 in C3-E4 (48..64), including an E4 (64) rub candidate.
    chord_notes: list[NoteEvent] = []
    for bar_idx in range(4):
        bar_start = bar_idx * 4.0
        for midi in (48, 51, 55, 58, 60, 64):
            chord_notes.append(_note(midi, bar_start, duration_beats=3.5, velocity=72))

    existing_chords = TrackData(
        id="trk-chords",
        name="Rhodes Chords",
        instrument_id="electric_piano_1",
        notes=chord_notes,
        bars=4,
    )

    settings = LoopSettings(
        key_root="C",
        key_mode="minor",
        bpm=92,
        bars=4,
        genre="lofi_neosoul",
        chords=["Cm7", "Cm7", "Cm7", "Cm7"],
    )
    instrument = INSTRUMENTS_BY_ID["acoustic_grand_piano"]
    genre = get_genre("lofi_neosoul")
    arrangement = analyze_arrangement(
        existing_tracks=[existing_chords],
        settings=settings,
        instrument=instrument,
        genre=genre,
        role="melody",
        loop_bars=4,
    )

    blueprint = parse_melody_blueprint(
        {
            "register": "mid",
            "motifs": {
                "A": [
                    [0.0, 1.0, "3", "accent"],
                    [1.0, 0.5, "step+1", "normal"],
                    [1.5, 0.5, "step-1", "soft"],
                    [2.0, 1.25, "5", "accent"],
                ],
                "B": [
                    [0.0, 0.75, "7", "normal"],
                    [1.0, 0.5, "step-1", "soft"],
                    [2.0, 1.0, "1", "accent"],
                ],
            },
            "bars": [
                {"bar": 1, "motif": "A", "op": "state"},
                {"bar": 2, "motif": "B", "op": "answer"},
                {"bar": 3, "motif": "A", "op": "sequence", "shift": 1},
                {"bar": 4, "motif": "B", "op": "turnaround", "resolve": "5"},
            ],
        }
    )

    notes = compile_melody_blueprint(
        blueprint=blueprint,
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=["Cm7", "Cm7", "Cm7", "Cm7"],
        loop_bars=4,
        existing_tracks=[existing_chords],
        arrangement=arrangement,
    )

    assert notes
    _assert_strictly_monophonic(notes)
    # Placed cleanly above the occupied C3-E4 band.
    assert min(note.midi for note in notes) >= arrangement.target_low_midi

    track = TrackData(
        id="trk-melody",
        name="Top Melody",
        instrument_id=instrument.id,
        notes=notes,
        bars=4,
    )
    report = critique_track(
        track=track,
        settings=settings,
        instrument=instrument,
        existing_tracks=[existing_chords],
        genre=genre,
        role="melody",
        effective_chords=["Cm7", "Cm7", "Cm7", "Cm7"],
    )
    clash_issues = [i for i in report.hard_issues if i.category == "inter_track_clash"]
    crowding_issues = [i for i in report.hard_issues if i.category == "register_crowding"]
    assert clash_issues == []
    assert crowding_issues == []


def test_compile_melody_blueprint_handles_half_bar_chords_and_approach_tones() -> None:
    settings = LoopSettings(
        key_root="C",
        key_mode="major",
        bpm=120,
        bars=4,
        genre="synthwave",  # strict chromatic tolerance
        chords=["Dm7 | G7", "Cmaj7", "Dm7 | G7", "Cmaj7"],
    )
    instrument = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    genre = get_genre("synthwave")
    assert genre.chromatic_tolerance == "strict"

    blueprint = parse_melody_blueprint(
        {
            "register": "mid",
            "motifs": {
                "A": [
                    [0.0, 1.0, "3", "accent"],
                    [1.5, 0.25, "approach", "ghost"],
                    [2.0, 1.25, "3", "accent"],
                ],
                "B": [
                    [0.0, 1.0, "1", "normal"],
                    [1.5, 0.25, "approach", "ghost"],
                    [2.0, 1.25, "5", "accent"],
                ],
            },
            "bars": [
                {"bar": 1, "motif": "A", "op": "state"},
                {"bar": 2, "motif": "B", "op": "answer"},
                {"bar": 3, "motif": "A", "op": "repeat"},
                {"bar": 4, "motif": "B", "op": "turnaround", "resolve": "1"},
            ],
        }
    )

    notes = compile_melody_blueprint(
        blueprint=blueprint,
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=["Dm7 | G7", "Cmaj7", "Dm7 | G7", "Cmaj7"],
        loop_bars=4,
    )

    bar1 = [n for n in notes if 0.0 <= n.start_beat < 4.0]
    assert len(bar1) == 3
    # Beat 0.0 ("3" of Dm7) -> F (pitch class 5)
    assert bar1[0].midi % 12 == 5
    # Beat 2.0 ("3" of G7) -> B (pitch class 11)
    assert bar1[2].midi % 12 == 11
    # Beat 1.5 ("approach") lands 1-2 semitones from the following note
    assert 1 <= abs(bar1[1].midi - bar1[2].midi) <= 2

    track = TrackData(
        id="trk-melody",
        name="Lead",
        instrument_id=instrument.id,
        notes=notes,
        bars=4,
    )
    report = critique_track(
        track=track,
        settings=settings,
        instrument=instrument,
        existing_tracks=[],
        genre=genre,
        role="melody",
        effective_chords=["Dm7 | G7", "Cmaj7", "Dm7 | G7", "Cmaj7"],
    )
    scale_hard = [i for i in report.hard_issues if i.category == "scale_clash"]
    assert scale_hard == []


def test_compile_melody_blueprint_rest_op_and_counter_melody() -> None:
    settings = LoopSettings(
        key_root="A",
        key_mode="minor",
        bpm=100,
        bars=4,
        genre="lofi_neosoul",
        chords=["Am7", "Fmaj7", "Dm7", "E7"],
    )
    instrument = INSTRUMENTS_BY_ID["vibraphone"]
    genre = get_genre("lofi_neosoul")

    blueprint = parse_melody_blueprint(
        {
            "register": "high",
            "motifs": {
                "A": [
                    [0.0, 0.75, "5", "normal"],
                    [1.0, 0.5, "step-1", "soft"],
                    [2.0, 1.0, "3", "accent"],
                ],
            },
            "bars": [
                {"bar": 1, "motif": "A", "op": "rest"},
                {"bar": 2, "motif": "A", "op": "state"},
                {"bar": 3, "motif": "", "op": "rest"},
                {"bar": 4, "motif": "A", "op": "embellish"},
            ],
        }
    )

    notes = compile_melody_blueprint(
        blueprint=blueprint,
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=["Am7", "Fmaj7", "Dm7", "E7"],
        loop_bars=4,
    )

    bar1 = [n for n in notes if 0.0 <= n.start_beat < 4.0]
    bar2 = [n for n in notes if 4.0 <= n.start_beat < 8.0]
    bar3 = [n for n in notes if 8.0 <= n.start_beat < 12.0]
    bar4 = [n for n in notes if 12.0 <= n.start_beat < 16.0]

    assert bar1 == []
    assert len(bar2) == 3
    assert bar3 == []
    # embellish adds a pickup note before the mid-bar accent when gap permits
    assert len(bar4) >= 4
    _assert_strictly_monophonic(notes)


def test_parse_melody_blueprint_rejects_invalid_motif_reference() -> None:
    # Empty motifs dict
    with pytest.raises(ValueError, match="motif"):
        parse_melody_blueprint(
            {
                "motifs": {},
                "bars": [{"bar": 1, "motif": "A", "op": "state"}],
            }
        )

    # Unknown motif reference in bars
    with pytest.raises(ValueError, match="Unknown motif"):
        parse_melody_blueprint(
            {
                "motifs": {"A": [[0.0, 1.0, "1"]]},
                "bars": [{"bar": 1, "motif": "Z", "op": "state"}],
            }
        )

    # Invalid token inside motif
    with pytest.raises(ValueError, match="token"):
        parse_melody_blueprint(
            {
                "motifs": {"A": [[0.0, 1.0, "bogus_token"]]},
                "bars": [{"bar": 1, "motif": "A", "op": "state"}],
            }
        )

    # Empty bars list
    with pytest.raises(ValueError, match="bars"):
        parse_melody_blueprint(
            {
                "motifs": {"A": [[0.0, 1.0, "1"]]},
                "bars": [],
            }
        )


def test_compile_melody_blueprint_chromatic_approach_and_register_biases() -> None:
    settings = LoopSettings(
        key_root="C",
        key_mode="major",
        bpm=96,
        bars=4,
        genre="lofi_neosoul",  # chromatic tolerance
        chords=["Cmaj7", "Am7", "Dm7", "G7"],
    )
    instrument = INSTRUMENTS_BY_ID["acoustic_grand_piano"]
    genre = get_genre("lofi_neosoul")
    assert genre.chromatic_tolerance == "chromatic"

    base_payload = {
        "motifs": {
            "A": [
                [0.0, 0.5, "1", "normal"],
                [0.75, 0.25, "approach", "ghost"],
                [1.0, 0.75, "5", "accent"],
                [2.0, 0.5, "leap+3", "normal"],
                [2.5, 0.5, "same", "soft"],
                [3.0, 0.5, "leap-3", "normal"],
            ]
        },
        "bars": [
            {"bar": 1, "motif": "A", "op": "state"},
            {"bar": 2, "motif": "A", "op": "repeat"},
            {"bar": 3, "motif": "A", "op": "sequence", "shift": -1},
            {"bar": 4, "motif": "A", "op": "turnaround"},
        ],
    }

    low_notes = compile_melody_blueprint(
        blueprint=parse_melody_blueprint({**base_payload, "register": "low"}),
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=settings.chords,
        loop_bars=4,
    )
    high_notes = compile_melody_blueprint(
        blueprint=parse_melody_blueprint({**base_payload, "register": "high"}),
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=settings.chords,
        loop_bars=4,
    )

    assert low_notes
    assert high_notes
    # Chromatic approach lands 1 semitone from following note
    bar1_low = [n for n in low_notes if 0.0 <= n.start_beat < 4.0]
    assert abs(bar1_low[1].midi - bar1_low[2].midi) == 1

    # High register bias averages higher than low register bias
    avg_low = sum(n.midi for n in low_notes) / len(low_notes)
    avg_high = sum(n.midi for n in high_notes) / len(high_notes)
    assert avg_high > avg_low
    _assert_strictly_monophonic(low_notes)
    _assert_strictly_monophonic(high_notes)


def test_clash_guard_resolves_minor_second_and_third_rub_against_existing_tracks() -> None:
    # Existing 4-bar track sustains B4 (71) and E5 (76) in the melody register.
    existing = TrackData(
        id="trk-pad",
        name="High Pad",
        instrument_id="pad_2_warm",
        notes=[
            _note(71, 0.0, duration_beats=4.0),  # B4 -> minor-2nd rub against C5 (72)
            _note(76, 4.0, duration_beats=4.0),  # E5 -> major-3rd rub against Eb5 (75) on Cm7
        ],
        bars=4,
    )
    settings = LoopSettings(
        key_root="C",
        key_mode="minor",
        bpm=100,
        bars=4,
        genre="lofi_neosoul",
        chords=["Cm7", "Cm7", "Fm7", "G7"],
    )
    instrument = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    genre = get_genre("lofi_neosoul")
    # Pin arrangement band directly onto C5..C6 so the clash guard must actively repair pitches.
    pinned_ctx = analyze_arrangement(
        existing_tracks=[],
        settings=settings,
        instrument=instrument,
        genre=None,
        role="melody",
        loop_bars=4,
    )

    blueprint = parse_melody_blueprint(
        {
            "register": "mid",
            "chords": ["Cm7", "Cm7", "Fm7", "G7"],
            "motifs": {
                "A": [
                    [0.0, 1.5, "1", "accent"],  # C5 (72) clashes with B4 (71)
                    [2.0, 1.5, "3", "normal"],  # Eb5 (75) clashes with E5 (76)
                ]
            },
            "bars": [
                MelodyBarPlan(bar=1, motif="A", op="state"),
                MelodyBarPlan(bar=2, motif="A", op="repeat"),
                MelodyBarPlan(bar=3, motif="A", op="embellish"),
                MelodyBarPlan(bar=4, motif="A", op="turnaround", resolve="5"),
            ],
        }
    )

    notes = compile_melody_blueprint(
        blueprint=blueprint,
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=["Cm7", "Cm7", "Fm7", "G7"],
        loop_bars=4,
        existing_tracks=[existing],
        arrangement=pinned_ctx,
    )

    assert notes
    _assert_strictly_monophonic(notes)
    # Bar 1 beat 0.0 must not remain at C5 (72) clashing with B4 (71)
    bar1_first = next(n for n in notes if n.start_beat == 0.0)
    assert abs(bar1_first.midi - 71) not in (1, 13)
    # Bar 2 beat 2.0 (beat 6.0) must not remain Eb5 (pc 3) against E5 (pc 4) on Cm7
    bar2_notes = [n for n in notes if 4.0 <= n.start_beat < 8.0]
    assert all(n.midi % 12 != 3 for n in bar2_notes)


def test_parse_melody_blueprint_validation_edge_cases() -> None:
    valid_motif = {"A": [[0.0, 1.0, "1"]]}

    with pytest.raises(ValueError, match="JSON object"):
        parse_melody_blueprint("not-a-dict")  # type: ignore[arg-type]

    with pytest.raises(ValueError, match="non-empty list"):
        parse_melody_blueprint(
            {"motifs": {"A": []}, "bars": [{"bar": 1, "motif": "A", "op": "state"}]}
        )

    with pytest.raises(ValueError, match="beat"):
        parse_melody_blueprint(
            {"motifs": {"A": [[4.5, 1.0, "1"]]}, "bars": [{"bar": 1, "motif": "A", "op": "state"}]}
        )

    with pytest.raises(ValueError, match="duration"):
        parse_melody_blueprint(
            {"motifs": {"A": [[0.0, 0.0, "1"]]}, "bars": [{"bar": 1, "motif": "A", "op": "state"}]}
        )

    with pytest.raises(ValueError, match="unsupported op"):
        parse_melody_blueprint(
            {"motifs": valid_motif, "bars": [{"bar": 1, "motif": "A", "op": "flip"}]}
        )

    with pytest.raises(ValueError, match=r"outside 1\.\.8"):
        parse_melody_blueprint(
            {"motifs": valid_motif, "bars": [{"bar": 9, "motif": "A", "op": "state"}]}
        )

    with pytest.raises(ValueError, match="resolve"):
        parse_melody_blueprint(
            {
                "motifs": valid_motif,
                "bars": [{"bar": 1, "motif": "A", "op": "turnaround", "resolve": "99"}],
            }
        )

    with pytest.raises(ValueError, match="Unknown motif"):
        parse_melody_blueprint(
            {"motifs": valid_motif, "bars": [{"bar": 1, "motif": "Z", "op": "rest"}]}
        )


def test_low_register_melody_never_slides_into_occupied_chord_band() -> None:
    chord_notes: list[NoteEvent] = []
    for bar_idx in range(4):
        bar_start = bar_idx * 4.0
        for midi in (48, 52, 55, 60, 64):  # C3-E4 (48..64)
            chord_notes.append(_note(midi, bar_start, duration_beats=3.5, velocity=74))

    existing_chords = TrackData(
        id="trk-chords",
        name="Piano Chords",
        instrument_id="acoustic_grand_piano",
        notes=chord_notes,
        bars=4,
    )
    settings = LoopSettings(
        key_root="C",
        key_mode="major",
        bpm=100,
        bars=4,
        genre="lofi_neosoul",
        chords=["Cmaj7", "Am7", "Dm7", "G7"],
    )
    instrument = INSTRUMENTS_BY_ID["acoustic_grand_piano"]  # C2-C6 (36..84)
    genre = get_genre("lofi_neosoul")
    arrangement = ArrangementContext(
        loop_bars=4,
        track_occupancies=(),
        occupied_non_bass_range=(48, 64),
        open_pockets=(0.5, 2.5),
        target_low_midi=67,
        target_high_midi=79,
        bar_active_pcs={},
    )
    blueprint = MelodyBlueprint(
        register="low",
        motifs={
            "A": [
                [0.0, 0.75, "1", "accent"],
                [1.0, 0.5, "step-1", "normal"],
                [1.5, 0.5, "step-1", "soft"],
                [2.0, 1.0, "3", "normal"],
            ]
        },
        bars=[
            MelodyBarPlan(bar=1, motif="A", op="state"),
            MelodyBarPlan(bar=2, motif="A", op="repeat"),
            MelodyBarPlan(bar=3, motif="A", op="sequence", shift=-1),
            MelodyBarPlan(bar=4, motif="A", op="turnaround", resolve="1"),
        ],
    )

    notes = compile_melody_blueprint(
        blueprint=blueprint,
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=settings.chords,
        loop_bars=4,
        existing_tracks=[existing_chords],
        arrangement=arrangement,
    )

    assert notes
    assert all(note.midi >= 65 for note in notes)
