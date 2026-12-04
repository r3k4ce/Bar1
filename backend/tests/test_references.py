import io

import mido
import pytest

from bar1_backend.references import ReferenceLibrary, parse_midi_reference_bytes


def _make_test_midi(key: str = "D", notes: list[tuple[int, int, int]] | None = None) -> bytes:
    mid = mido.MidiFile(type=1, ticks_per_beat=480)
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("key_signature", key=key, time=0))
    meta.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(meta)

    tr = mido.MidiTrack()
    for pitch, start_tick, dur_tick in notes or [(62, 0, 240), (66, 240, 240)]:
        tr.append(mido.Message("note_on", note=pitch, velocity=85, channel=0, time=start_tick))
        tr.append(mido.Message("note_off", note=pitch, velocity=0, channel=0, time=dur_tick))
    tr.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(tr)
    buf = io.BytesIO()
    mid.save(file=buf)
    return buf.getvalue()


def test_parse_midi_reference_bytes_and_errors() -> None:
    raw = _make_test_midi(key="Dm", notes=[(62, 0, 240), (65, 240, 240)])
    bars, root, count = parse_midi_reference_bytes(raw)
    assert root == "D"
    assert count == 2
    assert "1" in bars

    with pytest.raises(ValueError, match="Could not parse"):
        parse_midi_reference_bytes(b"not-a-midi")

    empty_raw = _make_test_midi(key="C", notes=[])
    mid = mido.MidiFile(type=1, ticks_per_beat=480)
    tr = mido.MidiTrack([mido.MetaMessage("end_of_track", time=0)])
    mid.tracks.append(tr)
    buf = io.BytesIO()
    mid.save(file=buf)
    assert empty_raw
    with pytest.raises(ValueError, match="no pitched notes"):
        parse_midi_reference_bytes(buf.getvalue())


def test_reference_library_starters_upload_retrieve_and_delete(tmp_path) -> None:
    lib = ReferenceLibrary(builtin_dir=tmp_path / "builtin", uploads_dir=tmp_path / "uploads")
    starters = lib.list_references()
    assert len(starters) == 7

    raw = _make_test_midi(key="D", notes=[(62, 0, 480), (66, 480, 480)])
    uploaded = lib.save_uploaded_reference(
        "groove.mid", raw, genre_id="funk", custom_name="My Funk"
    )
    assert uploaded.source == "upload"
    assert uploaded.genre_id == "funk"

    # Explicit retrieve transposes D -> F (+3 semitones)
    name, bars_json = lib.retrieve_reference_context(
        genre_id="funk",
        reference_id=None,
        target_key_root="F",
    )
    assert name == "My Funk"
    assert bars_json is not None
    assert "F4" in bars_json

    assert lib.retrieve_reference_context("funk", "none", "C") == (None, None)
    assert lib.delete_uploaded_reference(uploaded.id) is True
    assert lib.delete_uploaded_reference("builtin-lofi") is False

    with pytest.raises(ValueError, match="extension"):
        lib.save_uploaded_reference("bad.txt", raw)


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
