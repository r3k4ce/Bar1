import io

import mido
from fastapi.testclient import TestClient

from midi_comp_backend.jev import JevClient, JevPlanResult, JevRefineDecision
from midi_comp_backend.main import app
from midi_comp_backend.openrouter import MissingApiKeyError, OpenRouterClient
from midi_comp_backend.references import ReferenceLibrary
from midi_comp_backend.schemas import NoteEvent, TrackData, UsageStats


def _sample_track() -> TrackData:
    return TrackData(
        id="track1",
        name="Warm Rhodes",
        instrument_id="electric_piano_1",
        prompt="neo-soul chords",
        musical_summary="Am9 voicing",
        notes=[
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=82),
            NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=2.0, velocity=78),
        ],
    )


def test_generate_track_endpoint_with_jev_auto(monkeypatch) -> None:
    async def fake_plan(self, settings, prompt, existing_tracks, requested_instrument_id):
        return JevPlanResult(
            instrument_id="electric_piano_1",
            musical_role="chords",
            density_label="Balanced",
            prompt_tokens=150,
            cost_usd=0.000006,
            genre_id="lofi_neosoul",
        )

    async def fake_gen(
        self,
        settings,
        prompt,
        instrument_id,
        existing_tracks,
        model=None,
        jev_role=None,
        jev_density_label=None,
        genre=None,
        reference_name=None,
        reference_bars_json=None,
    ):
        assert instrument_id == "electric_piano_1"
        assert jev_role == "chords"
        assert genre is not None
        assert genre.id == "lofi_neosoul"
        assert reference_name is not None
        assert reference_bars_json is not None
        return _sample_track(), UsageStats(
            model="deepseek/deepseek-v4.1-flash",
            prompt_tokens=900,
            completion_tokens=200,
            total_tokens=1100,
            cost_usd=0.0002,
        )

    monkeypatch.setattr(JevClient, "plan_track_intent", fake_plan)
    monkeypatch.setattr(OpenRouterClient, "generate_track", fake_gen)

    client = TestClient(app)
    res = client.post(
        "/api/tracks/generate",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110},
            "prompt": "lush neo-soul chords",
            "instrument_id": None,
            "existing_tracks": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["track"]["instrument_id"] == "electric_piano_1"
    assert body["usage"]["routed_via"] == "jev_assisted_llm"
    assert body["usage"]["prompt_tokens"] == 1050
    assert body["usage"]["jev_action"] == "lofi_neosoul, electric_piano_1, chords"


def test_refine_track_jev_deterministic_bypasses_llm(monkeypatch) -> None:
    async def fake_classify(self, target_track, refinement_prompt):
        return JevRefineDecision(
            is_deterministic=True,
            transform="transpose_up_octave",
            noul_probability=0.95,
            transform_confidence=0.92,
            prompt_tokens=100,
            cost_usd=0.000004,
        )

    async def fail_if_called(*_args, **_kwargs):
        raise AssertionError("LLM should not be called when Jev handles deterministically")

    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify)
    monkeypatch.setattr(OpenRouterClient, "refine_track", fail_if_called)

    client = TestClient(app)
    res = client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110},
            "target_track": _sample_track().model_dump(),
            "refinement_prompt": "move this up an octave",
            "other_tracks": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["usage"]["routed_via"] == "jev_deterministic"
    assert body["usage"]["jev_action"] == "transpose_up_octave"
    assert body["track"]["notes"][0]["midi"] == 69


def test_refine_track_falls_through_to_llm_and_maps_missing_key(monkeypatch) -> None:
    async def fake_classify(self, target_track, refinement_prompt):
        return None

    async def fake_missing_key(self, **_kwargs):
        raise MissingApiKeyError("No key")

    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify)
    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_missing_key)

    client = TestClient(app)
    res = client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110},
            "target_track": _sample_track().model_dump(),
            "refinement_prompt": "syncopate bars 5-8",
            "other_tracks": [],
        },
    )
    assert res.status_code == 503


def test_export_midi_endpoints() -> None:
    client = TestClient(app)
    track_dict = _sample_track().model_dump()

    res_full = client.post(
        "/api/export/midi",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 118},
            "tracks": [track_dict],
        },
    )
    assert res_full.status_code == 200
    assert res_full.headers["content-type"] == "audio/midi"
    assert "midi-comp-a-minor-118bpm.mid" in res_full.headers["content-disposition"]
    parsed = mido.MidiFile(file=io.BytesIO(res_full.content))
    assert len(parsed.tracks) == 2

    res_single = client.post(
        "/api/export/track-midi",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 118},
            "track": track_dict,
        },
    )
    assert res_single.status_code == 200
    assert "warm-rhodes-118bpm.mid" in res_single.headers["content-disposition"]


def test_suggest_chords_and_references_endpoints(monkeypatch, tmp_path) -> None:
    lib = ReferenceLibrary(builtin_dir=tmp_path / "b", uploads_dir=tmp_path / "u")
    monkeypatch.setattr("midi_comp_backend.main._get_reference_library", lambda: lib)
    client = TestClient(app)

    chords_4_res = client.post(
        "/api/chords/suggest",
        json={"genre": "jazz_swing", "key_root": "F", "key_mode": "major", "variation": 0},
    )
    assert chords_4_res.status_code == 200
    assert len(chords_4_res.json()["chords"]) == 4
    assert chords_4_res.json()["genre_used"] == "jazz_swing"

    chords_8_res = client.post(
        "/api/chords/suggest",
        json={
            "genre": "jazz_swing",
            "key_root": "F",
            "key_mode": "major",
            "bars": 8,
            "variation": 0,
        },
    )
    assert chords_8_res.status_code == 200
    assert len(chords_8_res.json()["chords"]) == 8

    mid = mido.MidiFile(type=1, ticks_per_beat=480)
    tr = mido.MidiTrack(
        [
            mido.Message("note_on", note=62, velocity=85, channel=0, time=0),
            mido.Message("note_off", note=62, velocity=0, channel=0, time=240),
            mido.MetaMessage("end_of_track", time=0),
        ]
    )
    mid.tracks.append(tr)
    buf = io.BytesIO()
    mid.save(file=buf)
    raw_mid = buf.getvalue()
    up_res = client.post(
        "/api/references/upload",
        files={"file": ("clip.mid", raw_mid, "audio/midi")},
        data={"genre_id": "funk", "name": "Funk Ref"},
    )
    assert up_res.status_code == 200
    ref_id = up_res.json()["id"]

    list_res = client.get("/api/references")
    assert list_res.status_code == 200
    assert any(item["id"] == ref_id for item in list_res.json())

    del_res = client.delete(f"/api/references/{ref_id}")
    assert del_res.status_code == 200
    assert client.delete(f"/api/references/{ref_id}").status_code == 404
