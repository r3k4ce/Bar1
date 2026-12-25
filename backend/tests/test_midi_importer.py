"""Unit and API tests for multi-track Standard MIDI File import."""

from __future__ import annotations

import io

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
