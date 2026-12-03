import time
from pathlib import Path

import pytest
from pydantic import ValidationError

from midi_comp_backend.arrangements import ArrangementLibrary
from midi_comp_backend.schemas import (
    LoopSettings,
    NoteEvent,
    RenameArrangementRequest,
    SaveArrangementRequest,
    TrackData,
)


def _sample_track(track_id: str = "t1", bars: int = 4) -> TrackData:
    notes = [NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=2.0, velocity=84)]
    if bars == 8:
        notes.append(
            NoteEvent(midi=67, pitch="G4", start_beat=20.0, duration_beats=2.0, velocity=86)
        )
    return TrackData(
        id=track_id,
        name=f"Track {track_id}",
        instrument_id="electric_piano_1",
        prompt="warm chords",
        musical_summary="Am9 groove",
        notes=notes,
        bars=8 if bars == 8 else 4,
    )


def test_arrangement_library_crud_and_sorting(tmp_path: Path) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)
    assert lib.list_arrangements() == []

    first = lib.create_arrangement(
        name="  Late Night Rhodes  ",
        settings=LoopSettings(key_root="A", key_mode="minor", bpm=96, bars=4),
        tracks=[_sample_track("t1", bars=4)],
        metronome_enabled=True,
    )
    assert first.name == "Late Night Rhodes"
    assert first.id.startswith("arr-")
    assert first.metronome_enabled is True
    assert (tmp_path / f"{first.id}.json").exists()

    time.sleep(0.01)
    second = lib.create_arrangement(
        name="Mixed Length Jam",
        settings=LoopSettings(key_root="D", key_mode="dorian", bpm=118, bars=4),
        tracks=[_sample_track("t1", bars=4), _sample_track("t2", bars=8)],
        metronome_enabled=False,
    )

    summaries = lib.list_arrangements()
    assert [s.id for s in summaries] == [second.id, first.id]
    assert summaries[0].bars == 8  # inferred from 8-bar track even though settings.bars == 4
    assert summaries[0].track_count == 2
    assert summaries[1].bars == 4
    assert summaries[1].track_count == 1

    loaded = lib.get_arrangement(first.id)
    assert loaded is not None
    assert loaded.model_dump() == first.model_dump()

    time.sleep(0.01)
    updated = lib.update_arrangement(
        arrangement_id=first.id,
        name="Late Night Rhodes",
        settings=LoopSettings(key_root="A", key_mode="minor", bpm=102, bars=4),
        tracks=[_sample_track("t1", bars=4), _sample_track("t2", bars=8)],
        metronome_enabled=False,
    )
    assert updated is not None
    assert updated.created_at == first.created_at
    assert updated.updated_at > first.updated_at
    assert updated.settings.bpm == 102
    assert len(updated.tracks) == 2

    # Updated arrangement now sorts first.
    assert [s.id for s in lib.list_arrangements()] == [first.id, second.id]

    renamed = lib.rename_arrangement(second.id, "  Funk Pocket  ")
    assert renamed is not None
    assert renamed.name == "Funk Pocket"
    loaded_second = lib.get_arrangement(second.id)
    assert loaded_second is not None
    assert loaded_second.name == "Funk Pocket"
    assert loaded_second.created_at == second.created_at

    assert lib.delete_arrangement(first.id) is True
    assert lib.delete_arrangement(first.id) is False
    assert lib.get_arrangement(first.id) is None
    assert lib.update_arrangement(first.id, "X", LoopSettings(), []) is None
    assert lib.rename_arrangement(first.id, "X") is None


def test_arrangement_library_rejects_invalid_ids_and_blank_names(tmp_path: Path) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)
    for bad_id in ("../escape", "foo/bar", "bad id", "", "a" * 65):
        with pytest.raises(ValueError, match="Invalid arrangement id"):
            lib.get_arrangement(bad_id)
        with pytest.raises(ValueError, match="Invalid arrangement id"):
            lib.delete_arrangement(bad_id)

    with pytest.raises(ValidationError):
        SaveArrangementRequest(name="   ", settings=LoopSettings(), tracks=[])
    with pytest.raises(ValidationError):
        RenameArrangementRequest(name="   ")


def test_arrangement_library_skips_corrupt_json_files(tmp_path: Path) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)
    valid = lib.create_arrangement(
        name="Good Loop",
        settings=LoopSettings(),
        tracks=[_sample_track()],
    )
    (tmp_path / "corrupt.json").write_text("{not valid json", encoding="utf-8")
    (tmp_path / "wrong-schema.json").write_text('{"foo": "bar"}', encoding="utf-8")

    summaries = lib.list_arrangements()
    assert [s.id for s in summaries] == [valid.id]
