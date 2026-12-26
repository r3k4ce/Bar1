"""Unit and API tests for multi-track Standard MIDI File import."""

from __future__ import annotations

import io
import statistics
import struct
import time

import mido
import pytest
from fastapi.testclient import TestClient
from helpers import make_note, make_track

from bar1_backend.catalog import INSTRUMENTS
from bar1_backend.midi_compiler import compile_loop_midi
from bar1_backend.midi_importer import (
    MAX_MIDI_IMPORT_BYTES,
    import_midi_bytes,
    map_gm_program_to_instrument,
)
from bar1_backend.schemas import LoopSettings


def _midi_to_bytes(mid: mido.MidiFile) -> bytes:
    buf = io.BytesIO()
    mid.save(file=buf)
    return buf.getvalue()


def test_map_gm_program_exact_and_family_fallback() -> None:
    for spec in INSTRUMENTS:
        assert map_gm_program_to_instrument(spec.gm_program).id == spec.id

    assert map_gm_program_to_instrument(None).id == "acoustic_grand_piano"
    assert map_gm_program_to_instrument(1).id == "acoustic_grand_piano"
    assert map_gm_program_to_instrument(5).id == "electric_piano_1"
    assert map_gm_program_to_instrument(19).id == "drawbar_organ"
    assert map_gm_program_to_instrument(29).id == "electric_guitar_clean"
    assert map_gm_program_to_instrument(34).id == "electric_bass_finger"
    assert map_gm_program_to_instrument(39).id == "synth_bass_1"
    assert map_gm_program_to_instrument(49).id == "string_ensemble_1"
    assert map_gm_program_to_instrument(60).id == "brass_section"
    assert map_gm_program_to_instrument(80).id == "lead_2_sawtooth"
    assert map_gm_program_to_instrument(90).id == "pad_2_warm"


def test_roundtrip_export_and_import_4bar_and_8bar(api_client: TestClient) -> None:
    settings_4 = LoopSettings(key_root="A", key_mode="minor", bpm=124, bars=4)
    chords_track = make_track(
        [
            make_note("A3", 0.0, 2.0, 88),
            make_note("C4", 0.0, 2.0, 84),
            make_note("E4", 0.0, 2.0, 82),
            make_note("F3", 4.0, 2.0, 86),
            make_note("A3", 4.0, 2.0, 84),
            make_note("C4", 4.0, 2.0, 80),
        ],
        track_id="t-chords",
        name="Warm Rhodes",
        instrument_id="electric_piano_1",
        volume=1.0,
    )
    bass_track = make_track(
        [
            make_note("A2", 0.0, 1.0, 96),
            make_note("E2", 2.0, 1.0, 92),
            make_note("F2", 4.0, 1.5, 95),
        ],
        track_id="t-bass",
        name="Pocket Bass",
        instrument_id="electric_bass_finger",
        volume=1.0,
    )
    raw_4 = compile_loop_midi(settings=settings_4, tracks=[chords_track, bass_track])

    res = api_client.post(
        "/api/import/midi",
        files={"file": ("roundtrip-4bar.mid", raw_4, "audio/midi")},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["bpm"] == 124
    assert body["bpm_detected"] is True
    assert body["key_root"] == "A"
    assert body["key_mode"] == "minor"
    assert body["bars"] == 4
    assert body["warnings"] == []
    assert len(body["tracks"]) == 2
    assert body["tracks"][0]["name"] == "Warm Rhodes"
    assert body["tracks"][0]["instrument_id"] == "electric_piano_1"
    assert len(body["tracks"][0]["notes"]) == 6
    assert body["tracks"][1]["name"] == "Pocket Bass"
    assert body["tracks"][1]["instrument_id"] == "electric_bass_finger"
    assert len(body["tracks"][1]["notes"]) == 3
    assert len(body["chords"]) == 4

    # 8-bar round-trip
    settings_8 = LoopSettings(key_root="D", key_mode="major", bpm=98, bars=8)
    lead_8 = make_track(
        [
            make_note("D4", 0.0, 1.0, 90),
            make_note("F#4", 4.0, 1.0, 92),
            make_note("A4", 16.0, 2.0, 94),
            make_note("D5", 28.0, 2.0, 96),
        ],
        track_id="t-lead",
        name="Saw Lead",
        instrument_id="lead_2_sawtooth",
        bars=8,
        volume=1.0,
    )
    raw_8 = compile_loop_midi(settings=settings_8, tracks=[lead_8])
    res_8 = api_client.post(
        "/api/import/midi",
        files={"file": ("roundtrip-8bar.mid", raw_8, "audio/midi")},
    )
    assert res_8.status_code == 200
    body_8 = res_8.json()
    assert body_8["bars"] == 8
    assert body_8["bpm"] == 98
    assert body_8["key_root"] == "D"
    assert body_8["key_mode"] == "major"
    assert body_8["tracks"][0]["instrument_id"] == "lead_2_sawtooth"
    assert len(body_8["tracks"][0]["notes"]) == 4
    assert len(body_8["chords"]) == 8


def test_type0_splits_channels_and_detects_key_without_key_sig() -> None:
    tpb = 480
    mid = mido.MidiFile(type=0, ticks_per_beat=tpb)
    tr = mido.MidiTrack()
    tr.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(132), time=0))
    tr.append(mido.Message("program_change", program=0, channel=0, time=0))
    tr.append(mido.Message("program_change", program=38, channel=1, time=0))
    # Channel 0: C major triad (C4, E4, G4)
    tr.append(mido.Message("note_on", note=60, velocity=90, channel=0, time=0))
    tr.append(mido.Message("note_on", note=64, velocity=85, channel=0, time=0))
    tr.append(mido.Message("note_on", note=67, velocity=85, channel=0, time=0))
    # Channel 1: C2 bass note
    tr.append(mido.Message("note_on", note=36, velocity=100, channel=1, time=0))
    tr.append(mido.Message("note_off", note=60, velocity=0, channel=0, time=tpb * 2))
    tr.append(mido.Message("note_off", note=64, velocity=0, channel=0, time=0))
    tr.append(mido.Message("note_off", note=67, velocity=0, channel=0, time=0))
    tr.append(mido.Message("note_off", note=36, velocity=0, channel=1, time=0))
    tr.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(tr)

    parsed = import_midi_bytes(_midi_to_bytes(mid), filename="type0.mid")
    assert parsed.bpm == 132
    assert parsed.bars == 4
    assert parsed.key_root == "C"
    assert parsed.key_mode == "major"
    assert len(parsed.tracks) == 2
    assert parsed.tracks[0].instrument_id == "acoustic_grand_piano"
    assert parsed.tracks[1].instrument_id == "synth_bass_1"
    assert len(parsed.tracks[0].notes) == 3
    assert len(parsed.tracks[1].notes) == 1


def test_skips_channel9_drums_truncates_beyond_8_bars_and_clamps_bpm() -> None:
    tpb = 480
    mid = mido.MidiFile(type=1, ticks_per_beat=tpb)
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(240), time=0))
    meta.append(mido.MetaMessage("time_signature", numerator=3, denominator=4, time=0))
    meta.append(mido.MetaMessage("key_signature", key="Db", time=0))
    meta.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(meta)

    # Drum track on channel 9
    drums = mido.MidiTrack()
    drums.append(mido.MetaMessage("track_name", name="Drums", time=0))
    drums.append(mido.Message("note_on", note=36, velocity=110, channel=9, time=0))
    drums.append(mido.Message("note_off", note=36, velocity=0, channel=9, time=tpb))
    drums.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(drums)

    # Pitched track with notes at beat 0 and beat 36 (bar 10 -> truncated)
    synth = mido.MidiTrack()
    synth.append(mido.MetaMessage("track_name", name="Pad", time=0))
    synth.append(mido.Message("program_change", program=89, channel=0, time=0))
    synth.append(mido.Message("note_on", note=61, velocity=80, channel=0, time=0))
    synth.append(mido.Message("note_off", note=61, velocity=0, channel=0, time=tpb * 2))
    # Jump to beat 36 (34 beats later)
    synth.append(mido.Message("note_on", note=65, velocity=80, channel=0, time=tpb * 34))
    synth.append(mido.Message("note_off", note=65, velocity=0, channel=0, time=tpb))
    synth.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(synth)

    parsed = import_midi_bytes(_midi_to_bytes(mid), filename="long-with-drums.mid")
    assert parsed.bpm == 200
    assert parsed.key_root == "C#"  # Db normalized into KEY_ROOTS
    assert len(parsed.tracks) == 1
    assert parsed.tracks[0].name == "Pad"
    assert len(parsed.tracks[0].notes) == 1
    assert any("channel 9" in w for w in parsed.warnings)
    assert any("8-bar" in w for w in parsed.warnings)
    assert any("clamped to 200 BPM" in w for w in parsed.warnings)
    assert any("3/4" in w for w in parsed.warnings)


def test_rejects_drum_only_empty_corrupt_and_oversized(api_client: TestClient) -> None:
    # Drum-only MIDI
    mid = mido.MidiFile(type=1, ticks_per_beat=480)
    tr = mido.MidiTrack()
    tr.append(mido.Message("note_on", note=36, velocity=100, channel=9, time=0))
    tr.append(mido.Message("note_off", note=36, velocity=0, channel=9, time=240))
    tr.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(tr)

    res_drums = api_client.post(
        "/api/import/midi",
        files={"file": ("drums.mid", _midi_to_bytes(mid), "audio/midi")},
    )
    assert res_drums.status_code == 400
    assert "channel 9" in res_drums.json()["detail"].lower()

    # Empty file
    res_empty = api_client.post(
        "/api/import/midi",
        files={"file": ("empty.mid", b"", "audio/midi")},
    )
    assert res_empty.status_code == 400

    # Corrupt file
    res_corrupt = api_client.post(
        "/api/import/midi",
        files={"file": ("bad.mid", b"not-a-valid-midi-file", "audio/midi")},
    )
    assert res_corrupt.status_code == 400

    # Oversized file (>512 KiB)
    res_large = api_client.post(
        "/api/import/midi",
        files={"file": ("huge.mid", b"MThd" + b"\x00" * MAX_MIDI_IMPORT_BYTES, "audio/midi")},
    )
    assert res_large.status_code == 413


def test_import_midi_works_without_openrouter_api_key(
    monkeypatch: pytest.MonkeyPatch, api_client: TestClient
) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    settings = LoopSettings(key_root="C", key_mode="major", bpm=115, bars=4)
    track = make_track(
        [make_note("C4", 0.0, 1.0, 88), make_note("G4", 2.0, 1.0, 84)],
        track_id="t1",
        name="Piano",
        instrument_id="acoustic_grand_piano",
    )
    raw = compile_loop_midi(settings=settings, tracks=[track])
    res = api_client.post(
        "/api/import/midi",
        files={"file": ("offline.mid", raw, "audio/midi")},
    )
    assert res.status_code == 200
    assert len(res.json()["tracks"]) == 1


def test_import_midi_asgi_body_limits_content_length_and_chunked(
    api_client: TestClient,
) -> None:
    from bar1_backend.main import _MAX_MIDI_IMPORT_BODY_BYTES

    boundary = "----Bar1MidiImportTestBoundary"

    # 1. Oversized Content-Length (> 512 KiB + 16 KiB) is rejected immediately with 413.
    res_cl = api_client.post(
        "/api/import/midi",
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(_MAX_MIDI_IMPORT_BODY_BYTES + 1),
        },
        content=b"",
    )
    assert res_cl.status_code == 413
    assert "512 KiB" in res_cl.json()["detail"]

    # 2. Invalid or negative Content-Length headers are rejected immediately with 413.
    for bad_length in ("not-a-number", "-5", ""):
        res_bad = api_client.post(
            "/api/import/midi",
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Content-Length": bad_length,
            },
            content=b"",
        )
        assert res_bad.status_code == 413
        assert "512 KiB" in res_bad.json()["detail"]

    # 3. Chunked (no Content-Length) oversized upload is aborted mid-stream with 413.
    import asyncio
    import json

    from starlette.types import Message, Scope

    from bar1_backend.main import app

    chunk_size = 64 * 1024
    total_chunks = 20  # 1.25 MiB total, well above 512 KiB + 16 KiB
    chunks_sent = 0
    sent_messages: list[Message] = []

    async def _run_chunked_import() -> None:
        nonlocal chunks_sent
        prefix = (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="file"; filename="stream.mid"\r\n'
            "Content-Type: audio/midi\r\n\r\n"
        ).encode()

        async def _receive() -> Message:
            nonlocal chunks_sent
            if chunks_sent == 0:
                chunks_sent += 1
                return {"type": "http.request", "body": prefix, "more_body": True}
            if chunks_sent <= total_chunks:
                chunks_sent += 1
                return {
                    "type": "http.request",
                    "body": b"\x00" * chunk_size,
                    "more_body": True,
                }
            return {
                "type": "http.request",
                "body": f"\r\n--{boundary}--\r\n".encode(),
                "more_body": False,
            }

        async def _send(message: Message) -> None:
            sent_messages.append(message)

        scope: Scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/import/midi",
            "raw_path": b"/api/import/midi",
            "query_string": b"",
            "headers": [
                (b"host", b"localhost:8000"),
                (b"content-type", f"multipart/form-data; boundary={boundary}".encode()),
                (b"transfer-encoding", b"chunked"),
            ],
        }
        await app(scope, _receive, _send)

    asyncio.run(_run_chunked_import())
    start_msgs = [m for m in sent_messages if m["type"] == "http.response.start"]
    body_bytes = b"".join(
        m.get("body", b"") for m in sent_messages if m["type"] == "http.response.body"
    )
    assert len(start_msgs) == 1
    assert start_msgs[0]["status"] == 413
    assert "512 KiB" in json.loads(body_bytes)["detail"]
    assert chunks_sent < total_chunks

    # 4. Valid chunked upload within ceiling succeeds.
    settings = LoopSettings(key_root="C", key_mode="major", bpm=120, bars=4)
    track = make_track(
        [make_note("C4", 0.0, 1.0, 88), make_note("E4", 1.0, 1.0, 84)],
        track_id="t1",
        name="Piano",
        instrument_id="acoustic_grand_piano",
    )
    raw = compile_loop_midi(settings=settings, tracks=[track])

    def _valid_stream():
        yield (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="file"; filename="chunked-valid.mid"\r\n'
            "Content-Type: audio/midi\r\n\r\n"
        ).encode()
        yield raw
        yield f"\r\n--{boundary}--\r\n".encode()

    res_valid = api_client.post(
        "/api/import/midi",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        content=_valid_stream(),
    )
    assert res_valid.status_code == 200
    assert len(res_valid.json()["tracks"]) == 1

    # 5. Cross-origin request with oversized Content-Length still returns 403 first.
    res_origin = api_client.post(
        "/api/import/midi",
        headers={
            "Origin": "https://evil.example",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(_MAX_MIDI_IMPORT_BODY_BYTES + 1024),
        },
        content=b"",
    )
    assert res_origin.status_code == 403


def _vlq(value: int) -> bytes:
    chunks = [value & 0x7F]
    value >>= 7
    while value:
        chunks.append((value & 0x7F) | 0x80)
        value >>= 7
    return bytes(reversed(chunks))


def _smf_header(fmt: int = 1, tracks: int = 1, division: int = 480) -> bytes:
    return b"MThd" + struct.pack(">IHHH", 6, fmt, tracks, division)


def _smf_chunk(chunk_type: bytes, payload: bytes) -> bytes:
    return chunk_type + struct.pack(">I", len(payload)) + payload


def _build_multi_bar_midi(
    bars: int,
    *,
    tracks: int = 4,
    notes_per_bar: int = 16,
    tpb: int = 480,
) -> bytes:
    mid = mido.MidiFile(type=1, ticks_per_beat=tpb)
    step_ticks = (tpb * 4) // notes_per_bar
    note_ticks = step_ticks // 2
    gap_ticks = step_ticks - note_ticks

    for track_idx in range(tracks):
        tr = mido.MidiTrack()
        if track_idx == 0:
            tr.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(120), time=0))
        tr.append(mido.MetaMessage("track_name", name=f"Track {track_idx + 1}", time=0))
        tr.append(mido.Message("program_change", program=track_idx * 8, channel=track_idx, time=0))
        base_pitch = 48 + track_idx * 7
        for i in range(bars * notes_per_bar):
            pitch = base_pitch + (i % 8)
            tr.append(
                mido.Message(
                    "note_on",
                    note=pitch,
                    velocity=90,
                    channel=track_idx,
                    time=0 if i == 0 else gap_ticks,
                )
            )
            tr.append(
                mido.Message(
                    "note_off",
                    note=pitch,
                    velocity=0,
                    channel=track_idx,
                    time=note_ticks,
                )
            )
        tr.append(mido.MetaMessage("end_of_track", time=0))
        mid.tracks.append(tr)

    return _midi_to_bytes(mid)


def test_running_status_note_on_and_velocity_zero_off() -> None:
    tpb = 480
    # Channel 0: C4 (60) and E4 (64) using running status for note_on and velocity-0 note_off,
    # followed by G4 (67) using explicit note_off running status.
    track_payload = b"".join(
        [
            _vlq(0),
            bytes([0x90, 60, 90]),  # note_on C4 vel 90
            _vlq(0),
            bytes([64, 85]),  # running status 0x90: note_on E4 vel 85
            _vlq(tpb),
            bytes([60, 0]),  # running status 0x90: note_off C4 (vel 0)
            _vlq(0),
            bytes([64, 0]),  # running status 0x90: note_off E4 (vel 0)
            _vlq(0),
            bytes([67, 88]),  # running status 0x90: note_on G4 vel 88
            _vlq(tpb),
            bytes([0x80, 67, 0]),  # explicit note_off G4
            _vlq(0),
            bytes([0xFF, 0x2F, 0x00]),  # end_of_track
        ]
    )
    raw = _smf_header(fmt=0, tracks=1, division=tpb) + _smf_chunk(b"MTrk", track_payload)

    parsed = import_midi_bytes(raw, filename="running-status.mid")
    assert parsed.warnings == []
    assert len(parsed.tracks) == 1
    notes = parsed.tracks[0].notes
    assert len(notes) == 3
    assert [(n.midi, n.start_beat, n.duration_beats, n.velocity) for n in notes] == [
        (60, 0.0, 1.0, 90),
        (64, 0.0, 1.0, 85),
        (67, 1.0, 1.0, 88),
    ]


def test_skips_sysex_channel_control_and_non_mtrk_chunks() -> None:
    tpb = 480
    track_payload = b"".join(
        [
            # SysEx F0 (cancels running status)
            _vlq(0),
            bytes([0xF0]),
            _vlq(4),
            bytes([0x7E, 0x7F, 0x09, 0xF7]),
            # SysEx F7 continuation
            _vlq(0),
            bytes([0xF7]),
            _vlq(2),
            bytes([0x01, 0xF7]),
            # Channel control / pressure / pitchwheel events
            _vlq(0),
            bytes([0xB0, 7, 100]),  # control_change
            _vlq(0),
            bytes([0xA0, 60, 40]),  # polytouch
            _vlq(0),
            bytes([0xD0, 32]),  # aftertouch
            _vlq(0),
            bytes([0xE0, 0, 64]),  # pitchwheel
            # Program change + note
            _vlq(0),
            bytes([0xC0, 4]),  # electric_piano_1
            _vlq(0),
            bytes([0x90, 60, 92]),
            _vlq(tpb * 2),
            bytes([0x80, 60, 0]),
            _vlq(0),
            bytes([0xFF, 0x2F, 0x00]),
        ]
    )
    raw = (
        _smf_header(fmt=1, tracks=1, division=tpb)
        + _smf_chunk(b"JUNK", b"\xde\xad\xbe\xef" * 3)
        + _smf_chunk(b"MTrk", track_payload)
        + _smf_chunk(b"TEXT", b"ignored trailing chunk")
    )

    parsed = import_midi_bytes(raw, filename="sysex-and-chunks.mid")
    assert parsed.warnings == []
    assert len(parsed.tracks) == 1
    assert parsed.tracks[0].instrument_id == "electric_piano_1"
    assert len(parsed.tracks[0].notes) == 1
    assert parsed.tracks[0].notes[0].midi == 60
    assert parsed.tracks[0].notes[0].duration_beats == 2.0


def test_note_ending_cleanly_on_beat_32_vs_spanning_beat_32() -> None:
    tpb = 480

    # Case 1: Note from beat 30.0 to exactly beat 32.0, with late end_of_track at beat 36.0.
    clean_mid = mido.MidiFile(type=1, ticks_per_beat=tpb)
    clean_tr = mido.MidiTrack()
    clean_tr.append(mido.Message("note_on", note=60, velocity=90, channel=0, time=tpb * 30))
    clean_tr.append(mido.Message("note_off", note=60, velocity=0, channel=0, time=tpb * 2))
    clean_tr.append(mido.MetaMessage("end_of_track", time=tpb * 4))
    clean_mid.tracks.append(clean_tr)

    clean_parsed = import_midi_bytes(_midi_to_bytes(clean_mid), filename="clean-32.mid")
    assert clean_parsed.bars == 8
    assert clean_parsed.warnings == []
    assert len(clean_parsed.tracks[0].notes) == 1
    assert clean_parsed.tracks[0].notes[0].start_beat == 30.0
    assert clean_parsed.tracks[0].notes[0].duration_beats == 2.0

    # Case 2: Note starting at beat 30.0 and ending at beat 35.0 (tail trimmed to beat 32.0).
    spanning_mid = mido.MidiFile(type=1, ticks_per_beat=tpb)
    spanning_tr = mido.MidiTrack()
    spanning_tr.append(mido.Message("note_on", note=60, velocity=90, channel=0, time=tpb * 30))
    spanning_tr.append(mido.Message("note_off", note=60, velocity=0, channel=0, time=tpb * 5))
    spanning_tr.append(mido.MetaMessage("end_of_track", time=0))
    spanning_mid.tracks.append(spanning_tr)

    spanning_parsed = import_midi_bytes(_midi_to_bytes(spanning_mid), filename="span-32.mid")
    assert spanning_parsed.bars == 8
    assert len(spanning_parsed.tracks[0].notes) == 1
    assert spanning_parsed.tracks[0].notes[0].start_beat == 30.0
    assert spanning_parsed.tracks[0].notes[0].duration_beats == 2.0
    assert any("8-bar" in w for w in spanning_parsed.warnings)


def test_notes_starting_only_after_beat_32_vs_empty_file() -> None:
    tpb = 480

    # Note starting exactly at beat 32.0
    at_32 = mido.MidiFile(type=1, ticks_per_beat=tpb)
    tr_32 = mido.MidiTrack()
    tr_32.append(mido.Message("note_on", note=60, velocity=90, channel=0, time=tpb * 32))
    tr_32.append(mido.Message("note_off", note=60, velocity=0, channel=0, time=tpb))
    tr_32.append(mido.MetaMessage("end_of_track", time=0))
    at_32.tracks.append(tr_32)

    with pytest.raises(ValueError, match="first 8 bars"):
        import_midi_bytes(_midi_to_bytes(at_32), filename="at-32.mid")

    # Note starting after beat 32.0 (beat 36.0)
    after_32 = mido.MidiFile(type=1, ticks_per_beat=tpb)
    tr_36 = mido.MidiTrack()
    tr_36.append(mido.Message("note_on", note=60, velocity=90, channel=0, time=tpb * 36))
    tr_36.append(mido.Message("note_off", note=60, velocity=0, channel=0, time=tpb))
    tr_36.append(mido.MetaMessage("end_of_track", time=0))
    after_32.tracks.append(tr_36)

    with pytest.raises(ValueError, match="first 8 bars"):
        import_midi_bytes(_midi_to_bytes(after_32), filename="after-32.mid")

    # Empty track with end_of_track after beat 32.0 must still be treated as empty
    empty_late_eot = mido.MidiFile(type=1, ticks_per_beat=tpb)
    tr_empty = mido.MidiTrack()
    tr_empty.append(mido.MetaMessage("end_of_track", time=tpb * 40))
    empty_late_eot.tracks.append(tr_empty)

    with pytest.raises(ValueError, match="no pitched notes to import"):
        import_midi_bytes(_midi_to_bytes(empty_late_eot), filename="empty-late-eot.mid")


@pytest.mark.parametrize(
    "corrupt_bytes",
    [
        b"MThd\x00\x00\x00\x06",  # truncated header
        b"RIFF\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0",  # bad magic
        b"MThd" + struct.pack(">I", 4) + b"\x00\x01\x00\x01",  # header_len < 6
        _smf_header(fmt=3, tracks=1, division=480),  # unsupported SMF format
        _smf_header(fmt=1, tracks=1, division=0),  # zero division
        _smf_header(fmt=1, tracks=1, division=0xE728),  # SMPTE negative division
        _smf_header() + b"MTrk",  # truncated chunk header
        _smf_header() + b"MTrk" + struct.pack(">I", 20) + b"\x00\x01\x02\x03",  # truncated payload
        _smf_header() + _smf_chunk(b"MTrk", b"\x00\x3c\x40"),  # invalid running status
        _smf_header() + _smf_chunk(b"MTrk", b"\x81\x81\x81\x81\x00"),  # VLQ > 4 bytes
        _smf_header() + _smf_chunk(b"MTrk", b"\x81"),  # truncated VLQ
        _smf_header() + _smf_chunk(b"MTrk", b"\x00\x90\x3c"),  # truncated note_on
        _smf_header() + _smf_chunk(b"MTrk", b"\x00\xc0"),  # truncated program_change
        _smf_header() + _smf_chunk(b"MTrk", b"\x00\xff\x51\x03\x07"),  # truncated meta payload
        _smf_header() + _smf_chunk(b"MTrk", b"\x00\xf0\x04\x7e\x7f"),  # truncated SysEx payload
        _smf_header() + _smf_chunk(b"MTrk", b"\x00\xf2\x00\x00"),  # unsupported status byte
    ],
)
def test_rejects_corrupt_and_truncated_smf_chunks(corrupt_bytes: bytes) -> None:
    with pytest.raises(ValueError, match=r"(Could not parse MIDI file|ticks-per-beat)"):
        import_midi_bytes(corrupt_bytes, filename="corrupt.mid")


def test_bounded_runtime_on_1000_bar_midi() -> None:
    raw_8 = _build_multi_bar_midi(8)
    raw_1000 = _build_multi_bar_midi(1000)
    assert len(raw_1000) <= MAX_MIDI_IMPORT_BYTES

    parsed_8 = import_midi_bytes(raw_8, filename="eight-bars.mid")
    parsed_1000 = import_midi_bytes(raw_1000, filename="thousand-bars.mid")

    assert parsed_8.warnings == []
    assert any("8-bar" in w for w in parsed_1000.warnings)
    assert parsed_1000.bpm == parsed_8.bpm
    assert parsed_1000.key_root == parsed_8.key_root
    assert parsed_1000.key_mode == parsed_8.key_mode
    assert parsed_1000.bars == parsed_8.bars
    assert parsed_1000.chords == parsed_8.chords
    assert len(parsed_1000.tracks) == len(parsed_8.tracks)
    for t1000, t8 in zip(parsed_1000.tracks, parsed_8.tracks, strict=True):
        assert t1000.name == t8.name
        assert t1000.instrument_id == t8.instrument_id
        assert t1000.notes == t8.notes

    times_1000: list[float] = []
    for _ in range(3):
        t0 = time.perf_counter()
        import_midi_bytes(raw_1000, filename="thousand-bars.mid")
        times_1000.append(time.perf_counter() - t0)

    # Eager mido decoding took ~1.4-1.6s on 1,000-bar files; streaming cutoff stays well under 0.25s
    assert statistics.median(times_1000) < 0.25
