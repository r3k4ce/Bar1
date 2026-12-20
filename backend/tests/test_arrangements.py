import json
from pathlib import Path

import pytest
from helpers import make_note, make_track
from pydantic import ValidationError

from bar1_backend.arrangements import ArrangementLibrary
from bar1_backend.schemas import (
    LoopSettings,
    RenameArrangementRequest,
    SaveArrangementRequest,
)


def _sample_track(track_id: str = "t1", bars: int = 4):
    notes = [make_note(60, 0.0, 2.0, 84)]
    if bars == 8:
        notes.append(make_note(67, 20.0, 2.0, 86))
    return make_track(
        notes,
        track_id=track_id,
        name=f"Track {track_id}",
        bars=8 if bars == 8 else 4,
    )


def test_arrangement_library_crud_and_sorting(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    tick = 0

    def fake_now() -> str:
        nonlocal tick
        tick += 1
        return f"2026-01-01T00:00:{tick:02d}+00:00"

    monkeypatch.setattr("bar1_backend.arrangements._utc_now_iso", fake_now)
    lib = ArrangementLibrary(storage_dir=tmp_path)
    assert lib.list_arrangements() == []

    first = lib.create_arrangement(
        name="  Late Night Rhodes  ",
        settings=LoopSettings(key_root="A", key_mode="minor", bpm=96, bars=4),
        tracks=[_sample_track("t1", bars=4)],
        metronome_enabled=True,
        drums_enabled=True,
        drum_variation="B",
        drum_volume=0.6,
    )
    assert first.name == "Late Night Rhodes"
    assert first.id.startswith("arr-")
    assert first.metronome_enabled is True
    assert first.drums_enabled is True
    assert first.drum_variation == "B"
    assert first.drum_volume == 0.6
    assert (tmp_path / f"{first.id}.json").exists()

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

    updated = lib.update_arrangement(
        arrangement_id=first.id,
        name="Late Night Rhodes",
        settings=LoopSettings(key_root="A", key_mode="minor", bpm=102, bars=4),
        tracks=[_sample_track("t1", bars=4), _sample_track("t2", bars=8)],
        metronome_enabled=False,
        drums_enabled=False,
        drum_variation="A",
        drum_volume=0.85,
    )
    assert updated is not None
    assert updated.created_at == first.created_at
    assert updated.updated_at > first.updated_at
    assert updated.settings.bpm == 102
    assert updated.drums_enabled is False
    assert updated.drum_variation == "A"
    assert updated.drum_volume == 0.85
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


def test_arrangement_library_summary_listing_skips_invalid_nested_fields_and_infers_bars(
    tmp_path: Path,
) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)
    base_meta = {
        "created_at": "2026-12-01T00:00:00+00:00",
        "updated_at": "2026-12-03T00:00:00+00:00",
    }
    (tmp_path / "arr-inferred8.json").write_text(
        json.dumps(
            {
                "id": "arr-inferred8",
                "name": "Inferred 8 Bars",
                "created_at": "2026-12-01T00:00:00+00:00",
                "updated_at": "2026-12-02T00:00:00+00:00",
                "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110},
                "tracks": [
                    {
                        "id": "t1",
                        "name": "Keys",
                        "instrument_id": "electric_piano_1",
                        "notes": [
                            {
                                "midi": 60,
                                "pitch": "C4",
                                "start_beat": 20.0,
                                "duration_beats": 1.0,
                                "velocity": 80,
                            }
                        ],
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    (tmp_path / "bad-tracks.json").write_text(
        json.dumps(
            {
                **base_meta,
                "id": "bad-1",
                "name": "Bad Tracks",
                "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
                "tracks": "not-a-list",
            }
        ),
        encoding="utf-8",
    )
    (tmp_path / "bad-settings.json").write_text(
        json.dumps(
            {
                **base_meta,
                "id": "bad-2",
                "name": "Bad Key",
                "settings": {"key_root": "H#", "key_mode": "minor", "bpm": 110, "bars": 4},
                "tracks": [],
            }
        ),
        encoding="utf-8",
    )
    (tmp_path / "missing-settings.json").write_text(
        json.dumps({**base_meta, "id": "bad-3", "name": "No Settings", "tracks": []}),
        encoding="utf-8",
    )

    summaries = lib.list_arrangements()
    assert [s.id for s in summaries] == ["arr-inferred8"]
    assert summaries[0].bars == 8
    assert summaries[0].genre == "auto"
    assert summaries[0].track_count == 1


def test_arrangement_library_reads_legacy_metronome_json_cleanly(tmp_path: Path) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)
    legacy_path = tmp_path / "arr-legacy123.json"
    legacy_path.write_text(
        """{
  "id": "arr-legacy123",
  "name": "Legacy Click Song",
  "created_at": "2026-12-01T00:00:00+00:00",
  "updated_at": "2026-12-01T00:00:00+00:00",
  "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
  "tracks": [],
  "metronome_enabled": true
}""",
        encoding="utf-8",
    )
    loaded = lib.get_arrangement("arr-legacy123")
    assert loaded is not None
    assert loaded.metronome_enabled is True
    assert loaded.drums_enabled is False
    assert loaded.drum_variation == "A"
    assert loaded.drum_volume == 0.75

    with pytest.raises(ValidationError):
        SaveArrangementRequest(
            name="Bad Var",
            settings=LoopSettings(),
            tracks=[],
            drum_variation="C",  # type: ignore[arg-type]
        )
    with pytest.raises(ValidationError):
        SaveArrangementRequest(
            name="Bad Vol",
            settings=LoopSettings(),
            tracks=[],
            drum_volume=1.5,
        )
    with pytest.raises(ValidationError):
        SaveArrangementRequest(
            name="Bad Master Vol",
            settings=LoopSettings(),
            tracks=[],
            master_volume=1.2,
        )


def test_arrangement_pan_and_master_volume_roundtrip_and_legacy_defaults(tmp_path: Path) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)
    track_left = _sample_track("t-left").model_copy(update={"pan": -0.65})
    track_right = _sample_track("t-right").model_copy(update={"pan": 0.4})

    saved = lib.create_arrangement(
        name="Wide Stereo Mix",
        settings=LoopSettings(),
        tracks=[track_left, track_right],
        master_volume=0.82,
    )
    assert saved.master_volume == pytest.approx(0.82)
    assert saved.tracks[0].pan == pytest.approx(-0.65)
    assert saved.tracks[1].pan == pytest.approx(0.4)

    loaded = lib.get_arrangement(saved.id)
    assert loaded is not None
    assert loaded.master_volume == pytest.approx(0.82)
    assert loaded.tracks[0].pan == pytest.approx(-0.65)
    assert loaded.tracks[1].pan == pytest.approx(0.4)

    updated = lib.update_arrangement(
        arrangement_id=saved.id,
        name="Wide Stereo Mix",
        settings=LoopSettings(),
        tracks=[track_left.model_copy(update={"pan": 0.0})],
        master_volume=0.55,
    )
    assert updated is not None
    assert updated.master_volume == pytest.approx(0.55)
    assert updated.tracks[0].pan == pytest.approx(0.0)

    # Legacy JSON omitting both track.pan and arrangement.master_volume loads with safe defaults.
    legacy_path = tmp_path / "arr-legacy-stereo.json"
    legacy_path.write_text(
        json.dumps(
            {
                "id": "arr-legacy-stereo",
                "name": "Legacy Mono Loop",
                "created_at": "2026-12-01T00:00:00+00:00",
                "updated_at": "2026-12-01T00:00:00+00:00",
                "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
                "tracks": [
                    {
                        "id": "t1",
                        "name": "Rhodes",
                        "instrument_id": "electric_piano_1",
                        "notes": [
                            {
                                "midi": 60,
                                "pitch": "C4",
                                "start_beat": 0.0,
                                "duration_beats": 1.0,
                                "velocity": 90,
                            }
                        ],
                        "volume": 0.8,
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    legacy_loaded = lib.get_arrangement("arr-legacy-stereo")
    assert legacy_loaded is not None
    assert legacy_loaded.master_volume == 1.0
    assert legacy_loaded.tracks[0].pan == 0.0

    # Out-of-range pan is rejected by TrackData schema validation.
    with pytest.raises(ValidationError):
        _sample_track("t-bad").model_validate({**_sample_track("t-bad").model_dump(), "pan": -1.5})
    with pytest.raises(ValidationError):
        _sample_track("t-bad").model_validate({**_sample_track("t-bad").model_dump(), "pan": 1.25})
