import io

import mido
import pytest

from midi_comp_backend.catalog import LoopBars
from midi_comp_backend.midi_compiler import (
    TICKS_PER_BEAT,
    allocate_channel,
    compile_loop_midi,
    compile_track_midi,
)
from midi_comp_backend.schemas import LoopSettings, NoteEvent, TrackData


def _sample_track(
    track_id: str = "t1",
    instrument_id: str = "electric_piano_1",
    muted: bool = False,
    solo: bool = False,
    bars: LoopBars = 8,
) -> TrackData:
    return TrackData(
        id=track_id,
        name=f"Track {track_id}",
        instrument_id=instrument_id,
        notes=[
            NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=2.5, velocity=90),
            # Overlaps the first C4 note to verify overlap guard prevents stuck notes
            NoteEvent(midi=60, pitch="C4", start_beat=2.0, duration_beats=2.0, velocity=85),
            NoteEvent(midi=64, pitch="E4", start_beat=28.0, duration_beats=4.0, velocity=80),
        ],
        bars=bars,
        muted=muted,
        solo=solo,
        volume=1.0,
    )


def test_allocate_channel_skips_drum_channel_9() -> None:
    channels = [allocate_channel(i) for i in range(15)]
    assert 9 not in channels
    assert len(set(channels)) == 15


def test_compile_loop_midi_roundtrip() -> None:
    settings = LoopSettings(key_root="Eb", key_mode="minor", bpm=124, bars=8)
    expected_ticks = 8 * 4 * TICKS_PER_BEAT
    tracks = [
        _sample_track("keys", "electric_piano_1"),
        _sample_track("bass", "electric_bass_finger"),
    ]
    raw = compile_loop_midi(settings, tracks)
    parsed = mido.MidiFile(file=io.BytesIO(raw))

    assert parsed.type == 1
    assert parsed.ticks_per_beat == TICKS_PER_BEAT
    assert len(parsed.tracks) == 3  # meta + 2 tracks

    meta_msgs = {msg.type: msg for msg in parsed.tracks[0] if msg.is_meta}
    assert round(mido.tempo2bpm(meta_msgs["set_tempo"].tempo)) == 124
    assert meta_msgs["key_signature"].key == "D#m"
    assert meta_msgs["time_signature"].numerator == 4

    # Check GM program changes and non-negative delta times + total length = expected_ticks
    for idx, expected_prog in enumerate((4, 33), start=1):
        tr = parsed.tracks[idx]
        prog_msgs = [m for m in tr if m.type == "program_change"]
        assert prog_msgs[0].program == expected_prog
        assert prog_msgs[0].channel == idx - 1
        total_ticks = sum(m.time for m in tr)
        assert total_ticks == expected_ticks

        # Ensure every note_on has a matching note_off before next note_on of same pitch
        active: set[int] = set()
        for msg in tr:
            if msg.type == "note_on" and msg.velocity > 0:
                assert msg.note not in active
                active.add(msg.note)
            elif msg.type == "note_off" or (msg.type == "note_on" and msg.velocity == 0):
                active.discard(msg.note)
        assert not active


def test_compile_loop_midi_defaults_to_4_bars_and_drops_later_notes() -> None:
    settings = LoopSettings(key_root="A", key_mode="minor", bpm=110)
    assert settings.bars == 4
    expected_ticks = 4 * 4 * TICKS_PER_BEAT
    raw = compile_loop_midi(settings, [_sample_track("keys", bars=4)])
    parsed = mido.MidiFile(file=io.BytesIO(raw))
    tr = parsed.tracks[1]
    assert sum(m.time for m in tr) == expected_ticks
    note_ons = [m.note for m in tr if m.type == "note_on" and m.velocity > 0]
    assert note_ons == [60, 60]  # E4 at beat 28.0 omitted in 4-bar export


def test_compile_loop_midi_tiles_4_bar_track_in_mixed_8_bar_session() -> None:
    settings = LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4)
    track_4 = TrackData(
        id="bass",
        name="Bass",
        instrument_id="electric_bass_finger",
        bars=4,
        notes=[NoteEvent(midi=45, pitch="A2", start_beat=0.0, duration_beats=1.0, velocity=90)],
        volume=1.0,
    )
    track_8 = TrackData(
        id="keys",
        name="Keys",
        instrument_id="electric_piano_1",
        bars=8,
        notes=[
            NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=1.0, velocity=85),
            NoteEvent(midi=67, pitch="G4", start_beat=20.0, duration_beats=1.0, velocity=85),
        ],
        volume=1.0,
    )

    # Mixed 4+8 session exports 8 bars and tiles the 4-bar track at beat 0 and beat 16
    raw = compile_loop_midi(settings, [track_4, track_8])
    parsed = mido.MidiFile(file=io.BytesIO(raw))
    assert sum(m.time for m in parsed.tracks[1]) == 8 * 4 * TICKS_PER_BEAT
    assert sum(m.time for m in parsed.tracks[2]) == 8 * 4 * TICKS_PER_BEAT
    bass_on_ticks: list[int] = []
    cursor = 0
    for msg in parsed.tracks[1]:
        cursor += msg.time
        if msg.type == "note_on" and msg.velocity > 0:
            bass_on_ticks.append(cursor)
    assert bass_on_ticks == [0, 16 * TICKS_PER_BEAT]

    # Soloing only the 4-bar track exports 4 bars (max of selected tracks)
    solo_raw = compile_loop_midi(settings, [track_4.model_copy(update={"solo": True}), track_8])
    solo_parsed = mido.MidiFile(file=io.BytesIO(solo_raw))
    assert len(solo_parsed.tracks) == 2
    assert sum(m.time for m in solo_parsed.tracks[1]) == 4 * 4 * TICKS_PER_BEAT

    # Single-track export preserves each track's own bar length
    single_4 = mido.MidiFile(file=io.BytesIO(compile_track_midi(settings, track_4)))
    single_8 = mido.MidiFile(file=io.BytesIO(compile_track_midi(settings, track_8)))
    assert sum(m.time for m in single_4.tracks[1]) == 4 * 4 * TICKS_PER_BEAT
    assert sum(m.time for m in single_8.tracks[1]) == 8 * 4 * TICKS_PER_BEAT


def test_compile_loop_midi_respects_solo_and_mute() -> None:
    settings = LoopSettings(key_root="C", key_mode="major", bpm=100)
    t1 = _sample_track("t1", muted=True)
    t2 = _sample_track("t2", solo=True)
    t3 = _sample_track("t3")

    solo_midi = mido.MidiFile(file=io.BytesIO(compile_loop_midi(settings, [t1, t2, t3])))
    assert len(solo_midi.tracks) == 2  # meta + t2 only

    single_raw = compile_track_midi(settings, t1)  # ignores muted=True for single-track export
    single_midi = mido.MidiFile(file=io.BytesIO(single_raw))
    assert len(single_midi.tracks) == 2

    with pytest.raises(ValueError, match="No audible tracks"):
        compile_loop_midi(settings, [t1])
