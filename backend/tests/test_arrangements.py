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


def test_arrangement_library_caches_summaries_and_handles_disk_changes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)
    first = lib.create_arrangement(
        name="First Groove",
        settings=LoopSettings(key_root="A", key_mode="minor", bpm=100, bars=4),
        tracks=[_sample_track("t1", bars=4)],
    )
    second = lib.create_arrangement(
        name="Second Groove",
        settings=LoopSettings(key_root="C", key_mode="major", bpm=120, bars=4),
        tracks=[_sample_track("t2", bars=4)],
    )
    corrupt_path = tmp_path / "corrupt.json"
    corrupt_path.write_text("{broken json", encoding="utf-8")

    # Fresh library instance starts with a cold cache.
    cold_lib = ArrangementLibrary(storage_dir=tmp_path)
    parsed_names: list[str] = []
    original_read_summary = ArrangementLibrary._read_summary

    def spy_read_summary(self: ArrangementLibrary, path: Path):
        parsed_names.append(path.name)
        return original_read_summary(self, path)

    monkeypatch.setattr(ArrangementLibrary, "_read_summary", spy_read_summary)

    # Cold scan parses all three files (two valid + one corrupt).
    initial = cold_lib.list_arrangements()
    assert {s.id for s in initial} == {first.id, second.id}
    assert sorted(parsed_names) == sorted([f"{first.id}.json", f"{second.id}.json", "corrupt.json"])

    # Warm scan parses zero files (including negative-cached corrupt file).
    parsed_names.clear()
    warm = cold_lib.list_arrangements()
    assert [s.id for s in warm] == [s.id for s in initial]
    assert parsed_names == []

    # Modifying one file on disk re-parses only that file.
    first_path = tmp_path / f"{first.id}.json"
    first_data = json.loads(first_path.read_text(encoding="utf-8"))
    first_data["name"] = "Edited On Disk Groove"
    first_data["updated_at"] = "2099-01-01T00:00:00+00:00"
    first_path.write_text(json.dumps(first_data, indent=2), encoding="utf-8")

    parsed_names.clear()
    after_edit = cold_lib.list_arrangements()
    assert parsed_names == [f"{first.id}.json"]
    assert after_edit[0].id == first.id
    assert after_edit[0].name == "Edited On Disk Groove"

    # Deleting a file on disk drops it from cached results without re-parsing unchanged files.
    (tmp_path / f"{second.id}.json").unlink()
    parsed_names.clear()
    after_delete = cold_lib.list_arrangements()
    assert parsed_names == []
    assert [s.id for s in after_delete] == [first.id]

    # Repairing a previously negative-cached corrupt file re-parses only that file.
    repaired_data = dict(first_data)
    repaired_data["id"] = "arr-repaired"
    repaired_data["name"] = "Repaired Groove"
    repaired_data["updated_at"] = "2099-01-02T00:00:00+00:00"
    corrupt_path.write_text(json.dumps(repaired_data, indent=2), encoding="utf-8")

    parsed_names.clear()
    after_repair = cold_lib.list_arrangements()
    assert parsed_names == ["corrupt.json"]
    assert [s.id for s in after_repair] == ["arr-repaired", first.id]


def test_arrangement_library_mutations_keep_cache_accurate_without_reparsing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    tick = 0

    def fake_now() -> str:
        nonlocal tick
        tick += 1
        return f"2026-01-01T00:00:{tick:02d}+00:00"

    monkeypatch.setattr("bar1_backend.arrangements._utc_now_iso", fake_now)
    lib = ArrangementLibrary(storage_dir=tmp_path)

    parsed_names: list[str] = []
    original_read_summary = ArrangementLibrary._read_summary

    def spy_read_summary(self: ArrangementLibrary, path: Path):
        parsed_names.append(path.name)
        return original_read_summary(self, path)

    monkeypatch.setattr(ArrangementLibrary, "_read_summary", spy_read_summary)

    created = lib.create_arrangement(
        name="Initial Beat",
        settings=LoopSettings(key_root="A", key_mode="minor", bpm=98, bars=4),
        tracks=[_sample_track("t1", bars=4)],
    )
    summaries = lib.list_arrangements()
    assert parsed_names == []
    assert len(summaries) == 1
    assert summaries[0].id == created.id
    assert summaries[0].name == "Initial Beat"
    assert summaries[0].bpm == 98
    assert summaries[0].bars == 4
    assert summaries[0].track_count == 1

    updated = lib.update_arrangement(
        arrangement_id=created.id,
        name="Updated Beat",
        settings=LoopSettings(key_root="D", key_mode="dorian", bpm=124, bars=4),
        tracks=[_sample_track("t1", bars=4), _sample_track("t2", bars=8)],
    )
    assert updated is not None
    summaries = lib.list_arrangements()
    assert parsed_names == []
    assert len(summaries) == 1
    assert summaries[0].name == "Updated Beat"
    assert summaries[0].key_root == "D"
    assert summaries[0].key_mode == "dorian"
    assert summaries[0].bpm == 124
    assert summaries[0].bars == 8
    assert summaries[0].track_count == 2

    renamed = lib.rename_arrangement(created.id, "Renamed Beat")
    assert renamed is not None
    summaries = lib.list_arrangements()
    assert parsed_names == []
    assert len(summaries) == 1
    assert summaries[0].name == "Renamed Beat"
    assert summaries[0].updated_at == renamed.updated_at

    assert lib.delete_arrangement(created.id) is True
    summaries = lib.list_arrangements()
    assert parsed_names == []
    assert summaries == []


def test_arrangement_persists_mixing_fields_and_loads_legacy_defaults(tmp_path: Path) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)

    mixed_track = _sample_track("t1").model_copy(
        update={
            "pan": -0.45,
            "reverb_send": 0.35,
            "eq_low_db": -3.5,
            "eq_high_db": 4.0,
        }
    )
    created = lib.create_arrangement(
        name="Mixed Loop",
        settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
        tracks=[mixed_track],
        master_volume=0.82,
    )
    assert created.master_volume == 0.82
    assert created.tracks[0].pan == -0.45
    assert created.tracks[0].reverb_send == 0.35
    assert created.tracks[0].eq_low_db == -3.5
    assert created.tracks[0].eq_high_db == 4.0

    loaded = lib.get_arrangement(created.id)
    assert loaded is not None
    assert loaded.master_volume == 0.82
    assert loaded.tracks[0].pan == -0.45
    assert loaded.tracks[0].reverb_send == 0.35
    assert loaded.tracks[0].eq_low_db == -3.5
    assert loaded.tracks[0].eq_high_db == 4.0

    updated = lib.update_arrangement(
        arrangement_id=created.id,
        name="Mixed Loop",
        settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
        tracks=[mixed_track.model_copy(update={"pan": 0.6, "reverb_send": 0.5})],
        master_volume=0.7,
    )
    assert updated is not None
    assert updated.master_volume == 0.7
    assert updated.tracks[0].pan == 0.6
    assert updated.tracks[0].reverb_send == 0.5

    # Legacy JSON without pan, reverb_send, eq_low_db, eq_high_db, or master_volume loads cleanly
    legacy_payload = {
        "id": "arr-legacy1234",
        "name": "Legacy Loop",
        "created_at": "2025-10-01T00:00:00+00:00",
        "updated_at": "2025-10-01T00:00:00+00:00",
        "settings": {
            "key_root": "C",
            "key_mode": "major",
            "bpm": 100,
            "bars": 4,
            "genre": "auto",
            "swing": 0.0,
            "swing_grid": "16th",
            "humanize": 0.0,
            "chords": [],
        },
        "tracks": [
            {
                "id": "legacy-t1",
                "name": "Old Rhodes",
                "instrument_id": "electric_piano_1",
                "prompt": "chords",
                "musical_summary": "C major",
                "notes": [
                    {
                        "midi": 60,
                        "pitch": "C4",
                        "start_beat": 0.0,
                        "duration_beats": 2.0,
                        "velocity": 80,
                    }
                ],
                "bars": 4,
                "muted": False,
                "solo": False,
                "volume": 0.8,
            }
        ],
        "drums_enabled": False,
        "drum_variation": "A",
        "drum_volume": 0.75,
    }
    (tmp_path / "arr-legacy1234.json").write_text(json.dumps(legacy_payload), encoding="utf-8")

    legacy_loaded = lib.get_arrangement("arr-legacy1234")
    assert legacy_loaded is not None
    assert legacy_loaded.master_volume == 1.0
    assert legacy_loaded.tracks[0].pan == 0.0
    assert legacy_loaded.tracks[0].reverb_send == 0.0
    assert legacy_loaded.tracks[0].eq_low_db == 0.0
    assert legacy_loaded.tracks[0].eq_high_db == 0.0


def test_mixing_fields_enforce_schema_bounds() -> None:
    base_track = _sample_track("t1").model_dump()

    for field, bad_value in [
        ("pan", -1.5),
        ("pan", 1.5),
        ("reverb_send", -0.1),
        ("reverb_send", 1.2),
        ("eq_low_db", -13.0),
        ("eq_low_db", 13.0),
        ("eq_high_db", -12.5),
        ("eq_high_db", 15.0),
    ]:
        with pytest.raises(ValidationError):
            SaveArrangementRequest(
                name="Invalid Mix",
                settings=LoopSettings(),
                tracks=[{**base_track, field: bad_value}],  # type: ignore[list-item]
            )

    for bad_master in (-0.01, 1.01):
        with pytest.raises(ValidationError):
            SaveArrangementRequest(
                name="Invalid Master",
                settings=LoopSettings(),
                tracks=[],
                master_volume=bad_master,
            )
