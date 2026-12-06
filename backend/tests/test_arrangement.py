"""Tests for arrangement occupancy analysis and prompt formatting."""

from bar1_backend.arrangement import (
    ArrangementContext,
    TrackOccupancy,
    analyze_arrangement,
    format_arrangement_for_prompt,
)
from bar1_backend.catalog import INSTRUMENTS_BY_ID
from bar1_backend.genres import get_genre
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import midi_to_pitch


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


def _chord_track_c3_e4(
    *,
    beats: tuple[float, ...] = (0.0, 2.0),
    bars: int = 4,
    muted: bool = False,
) -> TrackData:
    notes: list[NoteEvent] = []
    for bar_idx in range(bars):
        bar_start = bar_idx * 4.0
        for beat in beats:
            for midi in (48, 52, 55, 60, 64):  # C3..E4
                notes.append(_note(midi, bar_start + beat, duration_beats=1.5))
    return TrackData(
        id="trk-chords",
        name="Piano Chords",
        instrument_id="acoustic_grand_piano",
        notes=notes,
        bars=bars,  # type: ignore[arg-type]
        muted=muted,
    )


def test_analyze_arrangement_shifts_melody_above_occupied_chords() -> None:
    settings = LoopSettings(key_root="C", key_mode="major", bpm=110, bars=4, genre="lofi_neosoul")
    chords = _chord_track_c3_e4()
    piano = INSTRUMENTS_BY_ID["acoustic_grand_piano"]

    ctx_no_genre = analyze_arrangement(
        existing_tracks=[chords],
        settings=settings,
        instrument=piano,
        genre=None,
        role="melody",
    )
    assert isinstance(ctx_no_genre, ArrangementContext)
    assert ctx_no_genre.occupied_non_bass_range == (48, 64)
    assert ctx_no_genre.target_low_midi >= 65
    assert ctx_no_genre.target_high_midi <= 84
    assert ctx_no_genre.target_high_midi - ctx_no_genre.target_low_midi >= 12

    genre = get_genre("lofi_neosoul")
    ctx_with_genre = analyze_arrangement(
        existing_tracks=[chords],
        settings=settings,
        instrument=piano,
        genre=genre,
        role="melody",
    )
    assert ctx_with_genre.occupied_non_bass_range == (48, 64)
    assert ctx_with_genre.target_low_midi >= 65
    assert ctx_with_genre.target_high_midi <= 84


def test_analyze_arrangement_identifies_open_rhythmic_pockets() -> None:
    settings = LoopSettings(key_root="C", key_mode="major", bpm=110, bars=4)
    chords = _chord_track_c3_e4(beats=(0.0, 2.0))
    piano = INSTRUMENTS_BY_ID["acoustic_grand_piano"]

    ctx = analyze_arrangement(
        existing_tracks=[chords],
        settings=settings,
        instrument=piano,
        genre=None,
        role="melody",
    )
    assert 1.0 in ctx.open_pockets
    assert 3.0 in ctx.open_pockets
    assert 0.0 not in ctx.open_pockets
    assert 2.0 not in ctx.open_pockets


def test_analyze_arrangement_narrow_instrument_stays_within_octave_range() -> None:
    settings = LoopSettings(key_root="C", key_mode="minor", bpm=90, bars=4, genre="lofi_neosoul")
    chords = _chord_track_c3_e4()
    warm_pad = INSTRUMENTS_BY_ID["pad_2_warm"]
    genre = get_genre("lofi_neosoul")

    ctx = analyze_arrangement(
        existing_tracks=[chords],
        settings=settings,
        instrument=warm_pad,
        genre=genre,
        role="pad",
    )
    assert 48 <= ctx.target_low_midi < ctx.target_high_midi <= 72
    assert ctx.target_high_midi - ctx.target_low_midi >= 12


def test_format_arrangement_for_prompt_empty_vs_populated() -> None:
    settings = LoopSettings(key_root="C", key_mode="major", bpm=110, bars=4)
    piano = INSTRUMENTS_BY_ID["acoustic_grand_piano"]

    empty_ctx = analyze_arrangement(
        existing_tracks=[],
        settings=settings,
        instrument=piano,
        genre=None,
        role="melody",
    )
    assert format_arrangement_for_prompt(empty_ctx, piano, "melody") == ""

    chords = _chord_track_c3_e4(beats=(0.0, 2.0))
    populated_ctx = analyze_arrangement(
        existing_tracks=[chords],
        settings=settings,
        instrument=piano,
        genre=None,
        role="melody",
    )
    summary = format_arrangement_for_prompt(populated_ctx, piano, "melody")
    assert "Piano Chords" in summary
    assert "C3-E4" in summary
    assert "1.0" in summary
    assert "3.0" in summary
    target_band = (
        f"{midi_to_pitch(populated_ctx.target_low_midi)}-"
        f"{midi_to_pitch(populated_ctx.target_high_midi)}"
    )
    assert target_band in summary


def test_analyze_arrangement_excludes_bass_from_non_bass_range_and_handles_tiling() -> None:
    settings = LoopSettings(key_root="C", key_mode="minor", bpm=110, bars=8)
    bass = TrackData(
        id="trk-bass",
        name="Sub Bass",
        instrument_id="electric_bass_finger",
        notes=[_note(36, 0.0, 1.0), _note(43, 2.0, 1.0)],
        bars=4,
    )
    ctx = analyze_arrangement(
        existing_tracks=[bass],
        settings=settings,
        instrument=INSTRUMENTS_BY_ID["acoustic_grand_piano"],
        genre=None,
        role="chords",
        loop_bars=8,
    )
    assert ctx.loop_bars == 8
    assert ctx.occupied_non_bass_range is None
    assert len(ctx.track_occupancies) == 1
    occ = ctx.track_occupancies[0]
    assert isinstance(occ, TrackOccupancy)
    assert occ.is_bass is True
    assert occ.min_midi == 36
    assert occ.max_midi == 43
    assert occ.active_quarter_slots == (0.0, 2.0)
    # 2 notes per 4-bar source tiled across 8 bars -> 4 notes total -> 0.5 notes/bar
    assert occ.notes_per_bar == 0.5
    assert ctx.bar_active_pcs[1] == frozenset({0, 7})
    assert ctx.bar_active_pcs[5] == frozenset({0, 7})


def test_analyze_arrangement_muted_tracks_and_chords_shift_below() -> None:
    settings = LoopSettings(key_root="C", key_mode="major", bpm=110, bars=4)
    high_chords = TrackData(
        id="trk-high",
        name="High Keys",
        instrument_id="electric_piano_1",
        notes=[_note(m, b, 1.0) for b in (0.0, 2.0) for m in (60, 64, 67, 72)],
        bars=4,
        muted=False,
    )
    muted_lead = TrackData(
        id="trk-muted",
        name="Muted Lead",
        instrument_id="lead_2_sawtooth",
        notes=[_note(84, 1.0, 0.5)],
        bars=4,
        muted=True,
    )
    piano = INSTRUMENTS_BY_ID["acoustic_grand_piano"]
    ctx = analyze_arrangement(
        existing_tracks=[high_chords, muted_lead],
        settings=settings,
        instrument=piano,
        genre=None,
        role="pad",
    )
    assert len(ctx.track_occupancies) == 1
    assert ctx.track_occupancies[0].name == "High Keys"
    assert ctx.occupied_non_bass_range == (60, 72)
    assert ctx.target_high_midi <= 59
    assert ctx.target_low_midi >= 36

    # All-muted fallback: include non-empty muted tracks if all are muted.
    ctx_all_muted = analyze_arrangement(
        existing_tracks=[muted_lead],
        settings=settings,
        instrument=None,
        genre=get_genre("lofi_neosoul"),
        role="melody",
    )
    assert len(ctx_all_muted.track_occupancies) == 1
    assert ctx_all_muted.track_occupancies[0].name == "Muted Lead"


def test_analyze_arrangement_disjoint_hint_and_dense_rhythm_pockets() -> None:
    settings = LoopSettings(key_root="C", key_mode="minor", bpm=120, bars=4, genre="deep_house")
    # Bass instrument with high melody register hint (disjoint from E1-G3)
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    dense_notes = [
        _note(60, bar * 4.0 + slot, 0.25)
        for bar in range(4)
        for slot in (0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5)
    ] + [_note(60, 0.25, 0.25), _note(60, 2.25, 0.25)]
    dense_track = TrackData(
        id="trk-dense",
        name="Dense Arp",
        instrument_id="vibraphone",
        notes=dense_notes,
        bars=4,
    )
    ctx = analyze_arrangement(
        existing_tracks=[dense_track],
        settings=settings,
        instrument=bass_inst,
        genre=get_genre("deep_house"),
        role="melody",
    )
    # Disjoint register_hint G4-D5 vs E1-G3 falls back strictly inside E1-G3 (28..55)
    assert 28 <= ctx.target_low_midi < ctx.target_high_midi <= 55
    # 0.0 and 2.0 have extra hits; lowest-density pockets omit 0.0 and 2.0
    assert 0.0 not in ctx.open_pockets
    assert 2.0 not in ctx.open_pockets
    assert len(ctx.open_pockets) >= 1
