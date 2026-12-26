import io
import json

import mido
import pytest
from fastapi.testclient import TestClient
from helpers import make_note, make_test_midi, make_track

from bar1_backend.arrangements import ArrangementLibrary
from bar1_backend.catalog import INSTRUMENTS_BY_ID
from bar1_backend.jev import JevClient, JevPlanResult, JevRefineDecision
from bar1_backend.openrouter import (
    GenerationParseError,
    MissingApiKeyError,
    OpenRouterClient,
    OpenRouterRequestError,
)
from bar1_backend.references import ReferenceLibrary
from bar1_backend.schemas import LoopSettings, NoteEvent, QuickIdea, TrackData, UsageStats


def _sample_track() -> TrackData:
    return make_track(
        [make_note("A3", 0.0, 2.0, 82), make_note("C4", 0.0, 2.0, 78)],
        track_id="track1",
        name="Warm Rhodes",
        prompt="neo-soul chords",
        musical_summary="Am9 voicing",
    )


def test_generate_track_endpoint_with_jev_auto(monkeypatch, api_client: TestClient) -> None:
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

    res = api_client.post(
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


def test_refine_track_jev_deterministic_bypasses_llm(monkeypatch, api_client: TestClient) -> None:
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

    res = api_client.post(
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


def test_refine_track_falls_through_to_llm_and_maps_missing_key(
    monkeypatch, api_client: TestClient
) -> None:
    async def fake_classify(self, target_track, refinement_prompt):
        return None

    async def fake_missing_key(self, **_kwargs):
        raise MissingApiKeyError("No key")

    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify)
    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_missing_key)

    res = api_client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110},
            "target_track": _sample_track().model_dump(),
            "refinement_prompt": "syncopate bars 5-8",
            "other_tracks": [],
        },
    )
    assert res.status_code == 503


def test_export_midi_endpoints(api_client: TestClient) -> None:
    track_dict = _sample_track().model_dump()

    res_full = api_client.post(
        "/api/export/midi",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 118},
            "tracks": [track_dict],
        },
    )
    assert res_full.status_code == 200
    assert res_full.headers["content-type"] == "audio/midi"
    assert "bar1-a-minor-118bpm.mid" in res_full.headers["content-disposition"]
    parsed = mido.MidiFile(file=io.BytesIO(res_full.content))
    assert len(parsed.tracks) == 2

    res_single = api_client.post(
        "/api/export/track-midi",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 118},
            "track": track_dict,
        },
    )
    assert res_single.status_code == 200
    assert "warm-rhodes-118bpm.mid" in res_single.headers["content-disposition"]


def test_suggest_chords_and_references_endpoints(
    monkeypatch, tmp_path, api_client: TestClient, ref_library: ReferenceLibrary
) -> None:
    lib = ref_library
    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: lib)

    chords_4_res = api_client.post(
        "/api/chords/suggest",
        json={"genre": "jazz_swing", "key_root": "F", "key_mode": "major", "variation": 0},
    )
    assert chords_4_res.status_code == 200
    assert len(chords_4_res.json()["chords"]) == 4
    assert chords_4_res.json()["genre_used"] == "jazz_swing"

    chords_8_res = api_client.post(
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
    up_res = api_client.post(
        "/api/references/upload",
        files={"file": ("clip.mid", raw_mid, "audio/midi")},
        data={"genre_id": "funk", "name": "Funk Ref"},
    )
    assert up_res.status_code == 200
    ref_id = up_res.json()["id"]

    list_res = api_client.get("/api/references")
    assert list_res.status_code == 200
    assert any(item["id"] == ref_id for item in list_res.json())

    del_res = api_client.delete(f"/api/references/{ref_id}")
    assert del_res.status_code == 200
    assert api_client.delete(f"/api/references/{ref_id}").status_code == 404


def test_extend_track_endpoint_returns_8_bar_track_and_skips_jev(
    monkeypatch, api_client: TestClient
) -> None:
    async def fail_jev(*_args, **_kwargs):
        raise AssertionError("Jev must not be called on /api/tracks/extend")

    async def fake_extend(
        self,
        settings,
        target_track,
        other_tracks,
        model=None,
        genre=None,
        reference_name=None,
        reference_bars_json=None,
    ):
        assert target_track.bars == 4
        extended = target_track.model_copy(
            update={
                "bars": 8,
                "notes": [
                    *target_track.notes,
                    NoteEvent(
                        midi=64, pitch="E4", start_beat=16.0, duration_beats=2.0, velocity=84
                    ),
                ],
            }
        )
        return extended, UsageStats(
            model="deepseek/deepseek-v4.1-flash",
            prompt_tokens=300,
            completion_tokens=90,
            total_tokens=390,
            cost_usd=0.0001,
        )

    monkeypatch.setattr(JevClient, "plan_track_intent", fail_jev)
    monkeypatch.setattr(JevClient, "classify_refinement", fail_jev)
    monkeypatch.setattr(OpenRouterClient, "extend_track", fake_extend)

    res = api_client.post(
        "/api/tracks/extend",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "target_track": _sample_track().model_dump(),
            "other_tracks": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["track"]["bars"] == 8
    assert len(body["track"]["notes"]) == 3
    assert body["usage"]["routed_via"] == "llm"


def test_extend_track_endpoint_rejects_already_8_bar_track(api_client: TestClient) -> None:
    track_8 = _sample_track().model_copy(update={"bars": 8})
    res = api_client.post(
        "/api/tracks/extend",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "target_track": track_8.model_dump(),
            "other_tracks": [],
        },
    )
    assert res.status_code == 400
    assert "already 8 bars" in res.json()["detail"].lower()


def test_extend_track_endpoint_maps_parse_error_to_422(monkeypatch, api_client: TestClient) -> None:
    async def fake_parse_error(self, **_kwargs):
        raise GenerationParseError("No valid notes remained for bars 5-8.")

    monkeypatch.setattr(OpenRouterClient, "extend_track", fake_parse_error)
    res = api_client.post(
        "/api/tracks/extend",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "target_track": _sample_track().model_dump(),
            "other_tracks": [],
        },
    )
    assert res.status_code == 422


def test_refine_track_deterministic_uses_target_track_bars(
    monkeypatch, api_client: TestClient
) -> None:
    async def fake_classify(self, target_track, refinement_prompt):
        return JevRefineDecision(
            is_deterministic=True,
            transform="repeat_first_half",
            noul_probability=0.95,
            transform_confidence=0.92,
            prompt_tokens=90,
            cost_usd=0.000004,
        )

    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify)
    track_8 = _sample_track().model_copy(update={"bars": 8})
    res = api_client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "target_track": track_8.model_dump(),
            "refinement_prompt": "repeat first half",
            "other_tracks": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["track"]["bars"] == 8
    assert any(n["start_beat"] == 16.0 for n in body["track"]["notes"])


def test_arrangements_crud_endpoints(monkeypatch, tmp_path, api_client: TestClient) -> None:
    lib = ArrangementLibrary(storage_dir=tmp_path)
    monkeypatch.setattr("bar1_backend.main._get_arrangement_library", lambda: lib)

    assert api_client.get("/api/arrangements").json() == []

    create_res = api_client.post(
        "/api/arrangements",
        json={
            "name": "Late Night Rhodes",
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 108, "bars": 4},
            "tracks": [_sample_track().model_dump()],
            "drums_enabled": True,
            "drum_variation": "B",
            "drum_volume": 0.65,
        },
    )
    assert create_res.status_code == 200
    created = create_res.json()
    arr_id = created["id"]
    assert created["name"] == "Late Night Rhodes"
    assert created["drums_enabled"] is True
    assert created["drum_variation"] == "B"
    assert created["drum_volume"] == 0.65

    assert (
        api_client.post(
            "/api/arrangements",
            json={
                "name": "Invalid Drum Payload",
                "settings": {"key_root": "A", "key_mode": "minor", "bpm": 108, "bars": 4},
                "tracks": [],
                "drum_variation": "C",
            },
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/api/arrangements",
            json={
                "name": "Invalid Drum Volume",
                "settings": {"key_root": "A", "key_mode": "minor", "bpm": 108, "bars": 4},
                "tracks": [],
                "drum_volume": 1.2,
            },
        ).status_code
        == 422
    )

    list_res = api_client.get("/api/arrangements")
    assert list_res.status_code == 200
    summaries = list_res.json()
    assert len(summaries) == 1
    assert summaries[0]["id"] == arr_id
    assert summaries[0]["track_count"] == 1
    assert summaries[0]["bars"] == 4

    get_res = api_client.get(f"/api/arrangements/{arr_id}")
    assert get_res.status_code == 200
    assert get_res.json()["id"] == arr_id
    assert api_client.get("/api/arrangements/arr-missing").status_code == 404
    assert api_client.get("/api/arrangements/bad%20id!").status_code == 400

    put_res = api_client.put(
        f"/api/arrangements/{arr_id}",
        json={
            "name": "Late Night Rhodes",
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 114, "bars": 4},
            "tracks": [_sample_track().model_copy(update={"bars": 8}).model_dump()],
            "drums_enabled": False,
            "drum_variation": "A",
            "drum_volume": 0.9,
        },
    )
    assert put_res.status_code == 200
    assert put_res.json()["settings"]["bpm"] == 114
    assert put_res.json()["drums_enabled"] is False
    assert put_res.json()["drum_variation"] == "A"
    assert put_res.json()["drum_volume"] == 0.9
    assert (
        api_client.put(
            "/api/arrangements/arr-missing",
            json={
                "name": "Missing",
                "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110},
                "tracks": [],
            },
        ).status_code
        == 404
    )

    patch_res = api_client.patch(f"/api/arrangements/{arr_id}", json={"name": "Midnight Rhodes"})
    assert patch_res.status_code == 200
    assert patch_res.json()["name"] == "Midnight Rhodes"
    assert patch_res.json()["bars"] == 8
    assert api_client.patch(f"/api/arrangements/{arr_id}", json={"name": "   "}).status_code == 422
    assert api_client.patch("/api/arrangements/arr-missing", json={"name": "X"}).status_code == 404

    del_res = api_client.delete(f"/api/arrangements/{arr_id}")
    assert del_res.status_code == 200
    assert del_res.json() == {"status": "deleted", "id": arr_id}
    assert api_client.delete(f"/api/arrangements/{arr_id}").status_code == 404
    assert api_client.delete("/api/arrangements/bad%20id!").status_code == 400


def test_get_arrangement_library_is_cached() -> None:
    from bar1_backend.main import _get_arrangement_library

    first = _get_arrangement_library()
    second = _get_arrangement_library()
    assert first is second


def test_suggestions_endpoint_returns_llm_ideas_when_openrouter_succeeds(
    monkeypatch, api_client: TestClient
) -> None:
    expected_ideas = [
        QuickIdea(
            label="Pocket bass",
            instrument_id="electric_bass_finger",
            prompt="Grooving fingerstyle bassline locking to chord roots",
        ),
        QuickIdea(
            label="Silky counter-line",
            instrument_id="string_ensemble_1",
            prompt="Sustained upper-mid string harmonies",
        ),
        QuickIdea(
            label="Offbeat guitar",
            instrument_id="electric_guitar_clean",
            prompt="Syncopated R&B chord stabs on beats 2 and 4",
        ),
        QuickIdea(
            label="Bell sparkle",
            instrument_id="vibraphone",
            prompt="Gentle bell arpeggio filling bar 4 turnaround",
        ),
    ]

    async def fake_suggest(self, settings, existing_tracks, exclude_labels=None, model=None):
        assert settings.key_root == "A"
        assert len(existing_tracks) == 1
        assert exclude_labels == ["Neo-soul chords"]
        return expected_ideas

    monkeypatch.setattr(OpenRouterClient, "suggest_next_ideas", fake_suggest)

    res = api_client.post(
        "/api/suggestions",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 96, "bars": 4},
            "existing_tracks": [_sample_track().model_dump()],
            "exclude_labels": ["Neo-soul chords"],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["fallback_used"] is False
    assert body["model_used"] == "openrouter/free"
    assert body["ideas"] == [idea.model_dump() for idea in expected_ideas]


def test_suggestions_endpoint_fails_open_when_api_key_missing(
    monkeypatch, api_client: TestClient
) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "")
    res = api_client.post(
        "/api/suggestions",
        json={
            "settings": {"key_root": "C", "key_mode": "major", "bpm": 110, "bars": 4},
            "existing_tracks": [],
            "exclude_labels": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["fallback_used"] is True
    assert body["model_used"] is None
    assert len(body["ideas"]) == 4
    assert all(idea["instrument_id"] in INSTRUMENTS_BY_ID for idea in body["ideas"])


def test_suggestions_endpoint_fails_open_on_429_and_malformed_output(
    monkeypatch, api_client: TestClient
) -> None:
    async def fake_rate_limited(self, **_kwargs):
        raise OpenRouterRequestError("OpenRouter returned HTTP 429: rate limited")

    monkeypatch.setattr(OpenRouterClient, "suggest_next_ideas", fake_rate_limited)
    res_429 = api_client.post(
        "/api/suggestions",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "existing_tracks": [],
            "exclude_labels": ["Neo-soul chords"],
        },
    )
    assert res_429.status_code == 200
    body_429 = res_429.json()
    assert body_429["fallback_used"] is True
    assert body_429["model_used"] is None
    assert len(body_429["ideas"]) == 4
    assert all(idea["label"] != "Neo-soul chords" for idea in body_429["ideas"])

    async def fake_malformed(self, **_kwargs):
        raise GenerationParseError("Malformed JSON from model")

    monkeypatch.setattr(OpenRouterClient, "suggest_next_ideas", fake_malformed)
    res_bad = api_client.post(
        "/api/suggestions",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "existing_tracks": [],
            "exclude_labels": [],
        },
    )
    assert res_bad.status_code == 200
    body_bad = res_bad.json()
    assert body_bad["fallback_used"] is True
    assert body_bad["model_used"] is None
    assert len(body_bad["ideas"]) == 4


def test_suggestions_endpoint_falls_back_from_free_to_deepseek_v4_1_flash(
    monkeypatch, api_client: TestClient
) -> None:
    monkeypatch.delenv("OPENROUTER_SUGGESTIONS_MODEL", raising=False)
    monkeypatch.delenv("OPENROUTER_SUGGESTIONS_FALLBACK_MODEL", raising=False)

    expected_ideas = [
        QuickIdea(
            label="Pocket bass",
            instrument_id="electric_bass_finger",
            prompt="Grooving fingerstyle bassline locking to chord roots",
        ),
        QuickIdea(
            label="Silky counter-line",
            instrument_id="string_ensemble_1",
            prompt="Sustained upper-mid string harmonies",
        ),
        QuickIdea(
            label="Offbeat guitar",
            instrument_id="electric_guitar_clean",
            prompt="Syncopated R&B chord stabs on beats 2 and 4",
        ),
        QuickIdea(
            label="Bell sparkle",
            instrument_id="vibraphone",
            prompt="Gentle bell arpeggio filling bar 4 turnaround",
        ),
    ]

    for failure_mode in ("request_error", "parse_error", "empty"):
        called_models: list[str | None] = []

        async def fake_suggest(
            self,
            settings,
            existing_tracks,
            exclude_labels=None,
            model=None,
            *,
            _calls=called_models,
            _mode=failure_mode,
        ):
            _calls.append(model)
            if model == "openrouter/free":
                if _mode == "request_error":
                    raise OpenRouterRequestError("OpenRouter returned HTTP 429: rate limited")
                if _mode == "parse_error":
                    raise GenerationParseError("Malformed JSON from model")
                return []
            assert model == "deepseek/deepseek-v4.1-flash"
            return expected_ideas

        monkeypatch.setattr(OpenRouterClient, "suggest_next_ideas", fake_suggest)
        res = api_client.post(
            "/api/suggestions",
            json={
                "settings": {"key_root": "A", "key_mode": "minor", "bpm": 96, "bars": 4},
                "existing_tracks": [_sample_track().model_dump()],
                "exclude_labels": ["Neo-soul chords"],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["fallback_used"] is False
        assert body["model_used"] == "deepseek/deepseek-v4.1-flash"
        assert body["ideas"] == [idea.model_dump() for idea in expected_ideas]
        assert called_models == ["openrouter/free", "deepseek/deepseek-v4.1-flash"]


def test_suggestions_endpoint_skips_fallback_when_api_key_missing(
    monkeypatch, api_client: TestClient
) -> None:
    monkeypatch.delenv("OPENROUTER_SUGGESTIONS_MODEL", raising=False)
    monkeypatch.delenv("OPENROUTER_SUGGESTIONS_FALLBACK_MODEL", raising=False)
    called_models: list[str | None] = []

    async def fake_missing_key(self, settings, existing_tracks, exclude_labels=None, model=None):
        called_models.append(model)
        raise MissingApiKeyError("OPENROUTER_API_KEY is missing")

    monkeypatch.setattr(OpenRouterClient, "suggest_next_ideas", fake_missing_key)
    res = api_client.post(
        "/api/suggestions",
        json={
            "settings": {"key_root": "C", "key_mode": "major", "bpm": 110, "bars": 4},
            "existing_tracks": [],
            "exclude_labels": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["fallback_used"] is True
    assert body["model_used"] is None
    assert len(body["ideas"]) == 4
    assert called_models == ["openrouter/free"]


def test_suggestions_endpoint_does_not_call_same_model_twice(
    monkeypatch, api_client: TestClient
) -> None:
    monkeypatch.setenv("OPENROUTER_SUGGESTIONS_MODEL", "deepseek/deepseek-v4.1-flash")
    monkeypatch.setenv("OPENROUTER_SUGGESTIONS_FALLBACK_MODEL", "deepseek/deepseek-v4.1-flash")
    called_models: list[str | None] = []

    async def fake_fail(self, settings, existing_tracks, exclude_labels=None, model=None):
        called_models.append(model)
        raise OpenRouterRequestError("OpenRouter returned HTTP 502")

    monkeypatch.setattr(OpenRouterClient, "suggest_next_ideas", fake_fail)
    res = api_client.post(
        "/api/suggestions",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "existing_tracks": [],
            "exclude_labels": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["fallback_used"] is True
    assert body["model_used"] is None
    assert len(body["ideas"]) == 4
    assert called_models == ["deepseek/deepseek-v4.1-flash"]


def test_generate_and_refine_propagate_critic_usage_fields(
    monkeypatch, api_client: TestClient
) -> None:
    async def fake_plan(self, settings, prompt, existing_tracks, requested_instrument_id):
        return JevPlanResult(
            instrument_id="electric_piano_1",
            musical_role="chords",
            density_label="Balanced",
            prompt_tokens=120,
            cost_usd=0.000005,
            genre_id="lofi_neosoul",
        )

    async def fake_gen(self, **_kwargs):
        return _sample_track(), UsageStats(
            model="deepseek/deepseek-v4.1-flash",
            prompt_tokens=500,
            completion_tokens=150,
            total_tokens=650,
            cost_usd=0.0002,
            critic_repaired=True,
            critic_clamped=2,
        )

    async def fake_classify(self, target_track, refinement_prompt):
        return JevRefineDecision(
            is_deterministic=False,
            transform="llm_rewrite",
            noul_probability=0.2,
            transform_confidence=0.9,
            prompt_tokens=90,
            cost_usd=0.000003,
        )

    async def fake_refine(self, **_kwargs):
        return _sample_track(), UsageStats(
            model="deepseek/deepseek-v4.1-flash",
            prompt_tokens=400,
            completion_tokens=110,
            total_tokens=510,
            cost_usd=0.00015,
            critic_repaired=True,
            critic_clamped=3,
        )

    monkeypatch.setattr(JevClient, "plan_track_intent", fake_plan)
    monkeypatch.setattr(OpenRouterClient, "generate_track", fake_gen)
    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify)
    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine)

    gen_res = api_client.post(
        "/api/tracks/generate",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110},
            "prompt": "neo-soul chords",
            "instrument_id": "electric_piano_1",
            "existing_tracks": [],
        },
    )
    assert gen_res.status_code == 200
    gen_usage = gen_res.json()["usage"]
    assert gen_usage["routed_via"] == "jev_assisted_llm"
    assert gen_usage["critic_repaired"] is True
    assert gen_usage["critic_clamped"] == 2

    refine_res = api_client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110},
            "target_track": _sample_track().model_dump(),
            "refinement_prompt": "syncopate bar 4",
            "other_tracks": [],
        },
    )
    assert refine_res.status_code == 200
    refine_usage = refine_res.json()["usage"]
    assert refine_usage["routed_via"] == "jev_assisted_llm"
    assert refine_usage["critic_repaired"] is True
    assert refine_usage["critic_clamped"] == 3


def test_generate_refine_extend_pass_role_and_key_mode_to_reference_rag(
    monkeypatch, tmp_path, api_client: TestClient, ref_library: ReferenceLibrary
) -> None:
    lib = ref_library
    rag_calls: list[dict[str, object]] = []
    orig_retrieve = lib.retrieve_reference_context

    def spy_retrieve(
        genre_id,
        reference_id,
        target_key_root,
        role=None,
        key_mode=None,
        prompt="",
        density_label=None,
    ):
        rag_calls.append(
            {
                "genre_id": genre_id,
                "reference_id": reference_id,
                "target_key_root": target_key_root,
                "role": role,
                "key_mode": key_mode,
            }
        )
        return orig_retrieve(
            genre_id=genre_id,
            reference_id=reference_id,
            target_key_root=target_key_root,
            role=role,
            key_mode=key_mode,
            prompt=prompt,
            density_label=density_label,
        )

    monkeypatch.setattr(lib, "retrieve_reference_context", spy_retrieve)
    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: lib)

    async def no_jev_plan(*_args, **_kwargs):
        return None

    async def no_jev_refine(*_args, **_kwargs):
        return None

    captured_refs: list[tuple[str | None, str | None]] = []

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
        captured_refs.append((reference_name, reference_bars_json))
        return _sample_track(), UsageStats(model="deepseek/deepseek-v4.1-flash")

    async def fake_refine(
        self,
        settings,
        target_track,
        refinement_prompt,
        other_tracks,
        instrument_id=None,
        model=None,
        genre=None,
        reference_name=None,
        reference_bars_json=None,
    ):
        captured_refs.append((reference_name, reference_bars_json))
        return target_track, UsageStats(model="deepseek/deepseek-v4.1-flash")

    async def fake_extend(
        self,
        settings,
        target_track,
        other_tracks,
        model=None,
        genre=None,
        reference_name=None,
        reference_bars_json=None,
    ):
        captured_refs.append((reference_name, reference_bars_json))
        return target_track.model_copy(update={"bars": 8}), UsageStats(
            model="deepseek/deepseek-v4.1-flash"
        )

    monkeypatch.setattr(JevClient, "plan_track_intent", no_jev_plan)
    monkeypatch.setattr(JevClient, "classify_refinement", no_jev_refine)
    monkeypatch.setattr(OpenRouterClient, "generate_track", fake_gen)
    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine)
    monkeypatch.setattr(OpenRouterClient, "extend_track", fake_extend)

    # 1. Generate bass in classic_trance must retrieve classic_trance bass starter, not arp
    res_gen_bass = api_client.post(
        "/api/tracks/generate",
        json={
            "settings": {
                "key_root": "D",
                "key_mode": "minor",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
            },
            "prompt": "Rolling 16th bassline",
            "instrument_id": "synth_bass_1",
            "existing_tracks": [],
            "reference_id": "auto",
        },
    )
    assert res_gen_bass.status_code == 200

    # 2. Generate arp in classic_trance (instrument auto) resolves "arp" from prompt
    res_gen_arp = api_client.post(
        "/api/tracks/generate",
        json={
            "settings": {
                "key_root": "D",
                "key_mode": "dorian",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
            },
            "prompt": "Driving 16th arp",
            "instrument_id": None,
            "existing_tracks": [],
            "reference_id": "auto",
        },
    )
    assert res_gen_arp.status_code == 200

    # 3. Refine chords track in classic_trance passes role="chords" and key_mode
    chords_track = _sample_track().model_copy(update={"prompt": "Euphoric trance chords"})
    res_refine = api_client.post(
        "/api/tracks/refine",
        json={
            "settings": {
                "key_root": "D",
                "key_mode": "minor",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
            },
            "target_track": chords_track.model_dump(),
            "refinement_prompt": "open up voicings in bar 4",
            "other_tracks": [],
            "reference_id": "auto",
        },
    )
    assert res_refine.status_code == 200

    # 4. Extend bass track in classic_trance passes role="bass" and key_mode
    bass_track = TrackData(
        id="t-bass",
        name="Trance Bass",
        instrument_id="synth_bass_1",
        prompt="Rolling 16th bass",
        bars=4,
        notes=[NoteEvent(midi=38, pitch="D2", start_beat=0.5, duration_beats=0.25, velocity=96)],
    )
    res_extend = api_client.post(
        "/api/tracks/extend",
        json={
            "settings": {
                "key_root": "D",
                "key_mode": "minor",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
            },
            "target_track": bass_track.model_dump(),
            "other_tracks": [],
            "reference_id": "auto",
        },
    )
    assert res_extend.status_code == 200

    assert rag_calls == [
        {
            "genre_id": "classic_trance",
            "reference_id": "auto",
            "target_key_root": "D",
            "role": "bass",
            "key_mode": "minor",
        },
        {
            "genre_id": "classic_trance",
            "reference_id": "auto",
            "target_key_root": "D",
            "role": "arp",
            "key_mode": "dorian",
        },
        {
            "genre_id": "classic_trance",
            "reference_id": "auto",
            "target_key_root": "D",
            "role": "chords",
            "key_mode": "minor",
        },
        {
            "genre_id": "classic_trance",
            "reference_id": "auto",
            "target_key_root": "D",
            "role": "bass",
            "key_mode": "minor",
        },
    ]
    assert [name for name, _bars in captured_refs] == [
        "Starter: Classic Trance Rolling Bass",
        "Starter: Classic Trance 16th Arp",
        "Starter: Classic Trance Supersaw Chords",
        "Starter: Classic Trance Rolling Bass",
    ]


def test_upload_reference_auto_detects_role_mode_and_honors_role_override(
    monkeypatch, tmp_path, api_client: TestClient, ref_library: ReferenceLibrary
) -> None:
    lib = ref_library
    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: lib)

    mid = mido.MidiFile(type=1, ticks_per_beat=480)
    meta = mido.MidiTrack(
        [
            mido.MetaMessage("key_signature", key="Cm", time=0),
            mido.MetaMessage("end_of_track", time=0),
        ]
    )
    tr = mido.MidiTrack(
        [
            mido.Message("note_on", note=36, velocity=95, channel=0, time=0),
            mido.Message("note_off", note=36, velocity=0, channel=0, time=240),
            mido.Message("note_on", note=39, velocity=90, channel=0, time=120),
            mido.Message("note_off", note=39, velocity=0, channel=0, time=240),
            mido.Message("note_on", note=43, velocity=92, channel=0, time=120),
            mido.Message("note_off", note=43, velocity=0, channel=0, time=240),
            mido.MetaMessage("end_of_track", time=0),
        ]
    )
    mid.tracks.extend([meta, tr])
    buf = io.BytesIO()
    mid.save(file=buf)
    raw_mid = buf.getvalue()

    auto_res = api_client.post(
        "/api/references/upload",
        files={"file": ("sub.mid", raw_mid, "audio/midi")},
        data={"genre_id": "classic_trance", "name": "Auto Bass"},
    )
    assert auto_res.status_code == 200
    auto_body = auto_res.json()
    assert auto_body["role"] == "bass"
    assert auto_body["mode_family"] == "minor"

    override_res = api_client.post(
        "/api/references/upload",
        files={"file": ("sub.mid", raw_mid, "audio/midi")},
        data={"genre_id": "classic_trance", "name": "Forced Arp", "role": "arp"},
    )
    assert override_res.status_code == 200
    override_body = override_res.json()
    assert override_body["role"] == "arp"
    assert override_body["mode_family"] == "minor"

    bad_res = api_client.post(
        "/api/references/upload",
        files={"file": ("sub.mid", raw_mid, "audio/midi")},
        data={"genre_id": "classic_trance", "role": "laser_kazoo"},
    )
    assert bad_res.status_code == 400
    assert "role" in bad_res.json()["detail"].lower()


def test_compose_endpoint_succeeds_for_all_roles_without_api_key(
    monkeypatch, api_client: TestClient
) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    for role in ("chords", "pad", "bass", "arp"):
        res = api_client.post(
            "/api/tracks/compose",
            json={
                "settings": {
                    "key_root": "D",
                    "key_mode": "minor",
                    "bpm": 138,
                    "bars": 4,
                    "genre": "classic_trance",
                },
                "role": role,
                "existing_tracks": [],
                "variation": 0,
            },
        )
        assert res.status_code == 200
        body = res.json()
        usage = body["usage"]
        assert usage["routed_via"] == "symbolic_engine"
        assert usage["model"] == "bar1-symbolic"
        assert usage["prompt_tokens"] == 0
        assert usage["completion_tokens"] == 0
        assert usage["total_tokens"] == 0
        assert usage["cost_usd"] == 0.0
        assert usage["symbolic_engine"] == role
        assert usage["critic_repaired"] is False
        assert usage["critic_clamped"] == 0
        assert body["track"]["bars"] == 4
        assert len(body["track"]["notes"]) > 0

    auto_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 90,
                "bars": 4,
                "genre": "auto",
            },
            "role": "chords",
            "existing_tracks": [],
            "variation": 0,
        },
    )
    assert auto_res.status_code == 200
    auto_body = auto_res.json()
    assert auto_body["usage"]["routed_via"] == "symbolic_engine"
    assert auto_body["usage"]["symbolic_engine"] == "chords"
    assert len(auto_body["track"]["notes"]) > 0


def test_compose_endpoint_chord_resolution_and_mirroring(
    monkeypatch, api_client: TestClient
) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    # 1. Blank chart + empty existing_tracks -> auto-generated chords
    blank_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 110,
                "bars": 4,
                "genre": "lofi_neosoul",
                "chords": [],
            },
            "role": "chords",
            "existing_tracks": [],
        },
    )
    assert blank_res.status_code == 200
    blank_body = blank_res.json()
    assert blank_body["chords_auto_generated"] is True
    assert len(blank_body["chords_used"]) == 4
    assert all(symbol.strip() for symbol in blank_body["chords_used"])

    # 2. Explicit 4-bar chords on 8-bar loop -> mirrored into 8 chords_used, not auto-generated
    mirror_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 120,
                "bars": 8,
                "genre": "deep_house",
                "chords": ["Am", "F", "C", "G"],
            },
            "role": "chords",
            "existing_tracks": [],
        },
    )
    assert mirror_res.status_code == 200
    mirror_body = mirror_res.json()
    assert mirror_body["chords_auto_generated"] is False
    assert mirror_body["chords_used"] == ["Am", "F", "C", "G", "Am", "F", "C", "G"]
    assert mirror_body["track"]["bars"] == 8

    # 3. Blank chart + non-empty existing_tracks -> inferred from tracks, not auto-generated
    inferred_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 110,
                "bars": 4,
                "genre": "lofi_neosoul",
                "chords": [],
            },
            "role": "bass",
            "existing_tracks": [_sample_track().model_dump()],
        },
    )
    assert inferred_res.status_code == 200
    inferred_body = inferred_res.json()
    assert inferred_body["chords_auto_generated"] is False
    assert len(inferred_body["chords_used"]) == 4
    assert all(symbol.strip() for symbol in inferred_body["chords_used"])


def test_compose_endpoint_instrument_override_validation_and_variations(
    monkeypatch, api_client: TestClient
) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    override_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 110,
                "bars": 4,
                "genre": "lofi_neosoul",
            },
            "role": "arp",
            "instrument_id": "vibraphone",
            "variation": 0,
        },
    )
    assert override_res.status_code == 200
    assert override_res.json()["track"]["instrument_id"] == "vibraphone"

    bad_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 110,
                "bars": 4,
                "genre": "lofi_neosoul",
            },
            "role": "chords",
            "instrument_id": "Kazoo",
        },
    )
    assert bad_res.status_code == 400

    var0_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {
                "key_root": "D",
                "key_mode": "minor",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
            },
            "role": "arp",
            "variation": 0,
        },
    )
    var1_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {
                "key_root": "D",
                "key_mode": "minor",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
            },
            "role": "arp",
            "variation": 1,
        },
    )
    assert var0_res.status_code == 200
    assert var1_res.status_code == 200
    notes0 = [
        (n["midi"], n["start_beat"], n["duration_beats"]) for n in var0_res.json()["track"]["notes"]
    ]
    notes1 = [
        (n["midi"], n["start_beat"], n["duration_beats"]) for n in var1_res.json()["track"]["notes"]
    ]
    assert notes0 != notes1


def test_generate_and_refine_preserve_symbolic_engine_under_jev(
    monkeypatch, api_client: TestClient
) -> None:
    async def fake_plan(self, settings, prompt, existing_tracks, requested_instrument_id):
        return JevPlanResult(
            instrument_id="pad_2_warm",
            musical_role="chords",
            density_label="Balanced",
            prompt_tokens=110,
            cost_usd=0.000004,
            genre_id="classic_trance",
        )

    async def fake_classify(self, target_track, refinement_prompt):
        return JevRefineDecision(
            is_deterministic=False,
            transform="llm_rewrite",
            noul_probability=0.25,
            transform_confidence=0.88,
            prompt_tokens=85,
            cost_usd=0.000003,
        )

    responses = iter(
        [
            {
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "name": "Trance Chords",
                                    "instrument_id": "pad_2_warm",
                                    "musical_summary": "Sustained trance chords",
                                    "symbolic": {
                                        "engine": "chords",
                                        "voicing": "power_triad",
                                        "rhythm": "sustained",
                                    },
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 300, "completion_tokens": 45, "cost": 0.0001},
            },
            {
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "name": "Rolling Bass",
                                    "instrument_id": "synth_bass_1",
                                    "musical_summary": "Rolling 16th bass",
                                    "symbolic": {
                                        "engine": "bass",
                                        "rhythm": "rolling_16th",
                                    },
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 280, "completion_tokens": 40, "cost": 0.00009},
            },
        ]
    )

    async def fake_post_completion(self, model, messages, **_kwargs):
        return next(responses)

    monkeypatch.setattr(JevClient, "plan_track_intent", fake_plan)
    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify)
    monkeypatch.setattr(OpenRouterClient, "_post_completion", fake_post_completion)

    gen_res = api_client.post(
        "/api/tracks/generate",
        json={
            "settings": {
                "key_root": "D",
                "key_mode": "minor",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
            },
            "prompt": "soaring trance chords",
            "instrument_id": None,
            "existing_tracks": [],
        },
    )
    assert gen_res.status_code == 200
    gen_body = gen_res.json()
    assert gen_body["usage"]["routed_via"] == "jev_assisted_llm"
    assert gen_body["usage"]["symbolic_engine"] == "chords"
    assert len(gen_body["track"]["notes"]) > 0

    bass_track = TrackData(
        id="t-bass",
        name="Trance Bass",
        instrument_id="synth_bass_1",
        prompt="Rolling bass",
        bars=4,
        notes=[NoteEvent(midi=38, pitch="D2", start_beat=0.5, duration_beats=0.25, velocity=96)],
    )
    refine_res = api_client.post(
        "/api/tracks/refine",
        json={
            "settings": {
                "key_root": "D",
                "key_mode": "minor",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
            },
            "target_track": bass_track.model_dump(),
            "refinement_prompt": "make it a rolling 16th gallop",
            "other_tracks": [],
        },
    )
    assert refine_res.status_code == 200
    refine_body = refine_res.json()
    assert refine_body["usage"]["routed_via"] == "jev_assisted_llm"
    assert refine_body["usage"]["symbolic_engine"] == "bass"
    assert len(refine_body["track"]["notes"]) > 0


def test_generate_melody_under_jev_preserves_best_of_n_and_reasoning_effort(
    monkeypatch, api_client: TestClient
) -> None:
    async def fake_plan(self, **_kwargs):
        return JevPlanResult(
            instrument_id="lead_2_sawtooth",
            musical_role="melody",
            density_label="Balanced groove",
            prompt_tokens=30,
            cost_usd=0.00001,
            genre_id="lofi_neosoul",
        )

    take_payloads = iter(
        [
            {
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "name": "Jev Melody A",
                                    "instrument_id": "lead_2_sawtooth",
                                    "musical_summary": "Steady line",
                                    "bars": {
                                        "1": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                                        "2": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                                        "3": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                                        "4": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                                    },
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 100, "completion_tokens": 40, "cost": 0.00005},
            },
            {
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "name": "Jev Melody B",
                                    "instrument_id": "lead_2_sawtooth",
                                    "musical_summary": "Singing hook",
                                    "bars": {
                                        "1": [
                                            ["C5", 0.0, 0.75, 92],
                                            ["D5", 0.75, 0.5, 84],
                                            ["E5", 1.5, 1.0, 98],
                                        ],
                                        "2": [["A4", 0.0, 0.75, 88], ["C5", 1.0, 1.0, 94]],
                                        "3": [["F5", 0.0, 0.5, 96], ["D5", 0.5, 1.0, 84]],
                                        "4": [["B4", 0.0, 1.0, 92], ["E4", 1.5, 1.5, 78]],
                                    },
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 110, "completion_tokens": 45, "cost": 0.00006},
            },
            {
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "name": "Jev Melody C",
                                    "instrument_id": "lead_2_sawtooth",
                                    "musical_summary": "Steady line C",
                                    "bars": {
                                        "1": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                                        "2": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                                        "3": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                                        "4": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                                    },
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 100, "completion_tokens": 40, "cost": 0.00005},
            },
        ]
    )

    async def fake_post_completion(self, model, messages, **_kwargs):
        return next(take_payloads)

    monkeypatch.setattr(JevClient, "plan_track_intent", fake_plan)
    monkeypatch.setattr(OpenRouterClient, "_post_completion", fake_post_completion)

    res = api_client.post(
        "/api/tracks/generate",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 90,
                "bars": 4,
                "genre": "lofi_neosoul",
            },
            "prompt": "soulful top-line melody",
            "instrument_id": None,
            "existing_tracks": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["track"]["name"] == "Jev Melody B"
    assert body["usage"]["routed_via"] == "jev_assisted_llm"
    assert body["usage"]["best_of_n"] == 3
    assert body["usage"]["reasoning_effort"] == "low"
    assert body["usage"]["total_tokens"] == 465


def test_compose_endpoint_passes_arrangement_context_to_avoid_existing_register(
    api_client: TestClient,
) -> None:
    from bar1_backend.critic import critique_track
    from bar1_backend.genres import get_genre
    from bar1_backend.schemas import LoopSettings

    existing_mid_pad = TrackData(
        id="t-existing-mid",
        name="Mid Pad",
        instrument_id="pad_2_warm",
        prompt="warm mid pad",
        bars=4,
        notes=[
            NoteEvent(midi=48, pitch="C3", start_beat=0.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=55, pitch="G3", start_beat=0.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=64, pitch="E4", start_beat=0.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=48, pitch="C3", start_beat=4.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=55, pitch="G3", start_beat=4.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=64, pitch="E4", start_beat=4.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=48, pitch="C3", start_beat=8.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=55, pitch="G3", start_beat=8.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=64, pitch="E4", start_beat=8.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=48, pitch="C3", start_beat=12.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=55, pitch="G3", start_beat=12.0, duration_beats=4.0, velocity=78),
            NoteEvent(midi=64, pitch="E4", start_beat=12.0, duration_beats=4.0, velocity=78),
        ],
    )

    for role in ("arp", "chords"):
        res = api_client.post(
            "/api/tracks/compose",
            json={
                "settings": {
                    "key_root": "C",
                    "key_mode": "major",
                    "bpm": 118,
                    "bars": 4,
                    "genre": "synthwave",
                    "chords": ["C", "G", "Am", "F"],
                },
                "role": role,
                "existing_tracks": [existing_mid_pad.model_dump()],
                "variation": 0,
            },
        )
        assert res.status_code == 200
        body = res.json()
        composed = TrackData.model_validate(body["track"])
        settings = LoopSettings(
            key_root="C",
            key_mode="major",
            bpm=118,
            bars=4,
            genre="synthwave",
            chords=["C", "G", "Am", "F"],
        )
        report = critique_track(
            track=composed,
            settings=settings,
            instrument=INSTRUMENTS_BY_ID[composed.instrument_id],
            existing_tracks=[existing_mid_pad],
            genre=get_genre("synthwave"),
            role=role,
            effective_chords=body["chords_used"],
        )
        crowding = [issue for issue in report.hard_issues if issue.category == "register_crowding"]
        assert crowding == [], f"Expected 0 register_crowding for {role}, got: {crowding}"


def test_track_role_persistence_across_track_endpoints(monkeypatch, api_client: TestClient) -> None:
    async def fake_plan(self, settings, prompt, existing_tracks, requested_instrument_id):
        return JevPlanResult(
            instrument_id="electric_piano_1",
            musical_role="chords",
            density_label="Balanced",
            prompt_tokens=60,
            cost_usd=0.000002,
            genre_id="lofi_neosoul",
        )

    async def fake_gen(self, **_kwargs):
        return _sample_track(), UsageStats(
            model="deepseek/deepseek-v4.1-flash",
            prompt_tokens=200,
            completion_tokens=60,
            total_tokens=260,
            cost_usd=0.00005,
        )

    async def fake_classify(self, target_track, refinement_prompt):
        return JevRefineDecision(
            is_deterministic=True,
            transform="transpose_up_octave",
            noul_probability=0.95,
            transform_confidence=0.92,
            prompt_tokens=40,
            cost_usd=0.000002,
        )

    async def fake_extend(self, target_track, **_kwargs):
        extended_notes = [
            *target_track.notes,
            NoteEvent(midi=64, pitch="E4", start_beat=16.0, duration_beats=2.0, velocity=80),
        ]
        return target_track.model_copy(update={"bars": 8, "notes": extended_notes}), UsageStats(
            model="deepseek/deepseek-v4.1-flash",
            prompt_tokens=300,
            completion_tokens=80,
            total_tokens=380,
            cost_usd=0.00008,
        )

    monkeypatch.setattr(JevClient, "plan_track_intent", fake_plan)
    monkeypatch.setattr(OpenRouterClient, "generate_track", fake_gen)
    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify)
    monkeypatch.setattr(OpenRouterClient, "extend_track", fake_extend)

    gen_res = api_client.post(
        "/api/tracks/generate",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 96, "bars": 4},
            "prompt": "warm rhodes backing",
            "instrument_id": None,
            "existing_tracks": [],
        },
    )
    assert gen_res.status_code == 200
    assert gen_res.json()["track"]["role"] == "chords"

    legacy_track = _sample_track().model_dump()
    assert legacy_track["role"] is None
    refine_det_res = api_client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 96, "bars": 4},
            "target_track": legacy_track,
            "refinement_prompt": "move up an octave",
            "other_tracks": [],
        },
    )
    assert refine_det_res.status_code == 200
    assert refine_det_res.json()["track"]["role"] == "chords"

    async def fake_classify_none(self, target_track, refinement_prompt):
        return None

    async def fake_refine_llm(self, target_track, **_kwargs):
        return target_track.model_copy(update={"musical_summary": "Refined"}), UsageStats(
            model="deepseek/deepseek-v4.1-flash",
            prompt_tokens=200,
            completion_tokens=50,
            total_tokens=250,
            cost_usd=0.00004,
        )

    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify_none)
    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine_llm)
    refine_llm_res = api_client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 96, "bars": 4},
            "target_track": legacy_track,
            "refinement_prompt": "make it a lead hook",
            "other_tracks": [],
        },
    )
    assert refine_llm_res.status_code == 200
    assert refine_llm_res.json()["track"]["role"] == "melody"

    extend_res = api_client.post(
        "/api/tracks/extend",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 96, "bars": 8},
            "target_track": legacy_track,
            "other_tracks": [],
        },
    )
    assert extend_res.status_code == 200
    assert extend_res.json()["track"]["role"] == "chords"

    compose_res = api_client.post(
        "/api/tracks/compose",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 96, "bars": 4},
            "role": "bass",
            "existing_tracks": [],
            "variation": 0,
        },
    )
    assert compose_res.status_code == 200
    assert compose_res.json()["track"]["role"] == "bass"


def test_chord_library_transform_alternatives_and_detect_endpoints(api_client: TestClient) -> None:
    from bar1_backend.chord_engine import validate_chord_bar

    # 1. GET /api/chords/library (known genre + auto)
    lib_known = api_client.get(
        "/api/chords/library",
        params={
            "genre": "lofi_neosoul",
            "key_root": "A",
            "key_mode": "minor",
            "bars": 4,
            "bpm": 90,
        },
    )
    assert lib_known.status_code == 200
    known_body = lib_known.json()
    assert known_body["genre_used"] == "lofi_neosoul"
    assert known_body["genre_inferred"] is False
    assert len(known_body["progressions"]) == 6
    assert known_body["progressions"][0]["mode_match"] == "exact"
    assert all(len(item["chords"]) == 4 for item in known_body["progressions"])

    lib_auto = api_client.get(
        "/api/chords/library",
        params={"genre": "auto", "key_root": "D", "key_mode": "minor", "bars": 8, "bpm": 138},
    )
    assert lib_auto.status_code == 200
    auto_body = lib_auto.json()
    assert auto_body["genre_used"] == "classic_trance"
    assert auto_body["genre_inferred"] is True
    assert len(auto_body["progressions"]) == 6
    assert all(len(item["chords"]) == 8 for item in auto_body["progressions"])

    # 2. POST /api/chords/suggest with bpm (auto), locked_bars, and out-of-range lock indices
    suggest_auto = api_client.post(
        "/api/chords/suggest",
        json={
            "genre": "auto",
            "key_root": "D",
            "key_mode": "minor",
            "bars": 4,
            "bpm": 138,
            "variation": 0,
        },
    )
    assert suggest_auto.status_code == 200
    auto_suggest_body = suggest_auto.json()
    assert auto_suggest_body["genre_used"] == "classic_trance"
    assert auto_suggest_body["progression_id"] is not None
    assert auto_suggest_body["title"]
    assert auto_suggest_body["feeling"]
    assert len(auto_suggest_body["roman_numerals"]) == 4
    assert auto_suggest_body["spice"] in {"classic", "lush", "adventurous"}

    suggest_locked = api_client.post(
        "/api/chords/suggest",
        json={
            "genre": "lofi_neosoul",
            "key_root": "C",
            "key_mode": "minor",
            "bars": 4,
            "bpm": 90,
            "variation": 1,
            "spice": "lush",
            "current_chords": ["Cm9", "Fm7", "Bb7", "Ebmaj7"],
            "locked_bars": [0, 5, 99],
        },
    )
    assert suggest_locked.status_code == 200
    locked_body = suggest_locked.json()
    assert locked_body["chords"][0] == "Cm9"
    assert len(locked_body["chords"]) == 4
    assert len(locked_body["chord_tones"]) == 4

    # 3. POST /api/chords/transform preserving locked bars (spice & transform + validation)
    tx_res = api_client.post(
        "/api/chords/transform",
        json={
            "genre": "lofi_neosoul",
            "key_root": "A",
            "key_mode": "minor",
            "bars": 4,
            "chords": ["Am", "F", "Dm", "E"],
            "locked_bars": [0, 2],
            "spice": "adventurous",
        },
    )
    assert tx_res.status_code == 200
    tx_body = tx_res.json()
    assert tx_body["genre_used"] == "lofi_neosoul"
    assert tx_body["chords"][0] == "Am"
    assert tx_body["chords"][2] == "Dm"
    assert len(tx_body["chords"]) == 4
    assert len(tx_body["chord_tones"]) == 4
    assert tx_body["transform_applied"] == "adventurous"

    tx_simplify_res = api_client.post(
        "/api/chords/transform",
        json={
            "genre": "auto",
            "key_root": "A",
            "key_mode": "minor",
            "bars": 4,
            "bpm": 138,
            "chords": ["Am9", "Fmaj9", "Dm9", "E7#9"],
            "locked_bars": [0],
            "transform": "simplify_triads",
        },
    )
    assert tx_simplify_res.status_code == 200
    assert tx_simplify_res.json()["genre_used"] == "classic_trance"
    assert tx_simplify_res.json()["chords"][0] == "Am9"
    assert tx_simplify_res.json()["transform_applied"] == "simplify_triads"

    tx_missing_res = api_client.post(
        "/api/chords/transform",
        json={
            "genre": "lofi_neosoul",
            "key_root": "A",
            "key_mode": "minor",
            "bars": 4,
            "chords": ["Am", "F", "Dm", "E"],
        },
    )
    assert tx_missing_res.status_code == 422

    # 4. POST /api/chords/alternatives (normal, invalid/blank bars, and out-of-range bar_index)
    alt_res = api_client.post(
        "/api/chords/alternatives",
        json={
            "genre": "lofi_neosoul",
            "key_root": "A",
            "key_mode": "minor",
            "bars": 4,
            "spice": "adventurous",
            "chords": ["Am9", "Fmaj9", "Dm9", "E7#9"],
            "bar_index": 3,
        },
    )
    assert alt_res.status_code == 200
    alt_body = alt_res.json()
    assert alt_body["bar_index"] == 3
    assert alt_body["current_symbol"] == "E7#9"
    assert 4 <= len(alt_body["alternatives"]) <= 6
    assert all(item["symbol"] != "E7#9" for item in alt_body["alternatives"])
    assert all(validate_chord_bar(item["symbol"]) for item in alt_body["alternatives"])

    alt_oob_res = api_client.post(
        "/api/chords/alternatives",
        json={
            "genre": "lofi_neosoul",
            "key_root": "A",
            "key_mode": "minor",
            "bars": 4,
            "spice": "lush",
            "chords": ["Am9", "Fmaj9", "Dm9", "E7#9"],
            "bar_index": 4,
        },
    )
    assert alt_oob_res.status_code == 422

    alt_invalid_res = api_client.post(
        "/api/chords/alternatives",
        json={
            "genre": "lofi_neosoul",
            "key_root": "A",
            "key_mode": "minor",
            "bars": 4,
            "spice": "lush",
            "chords": ["Am9", "Xyz?", "", "E7#9"],
            "bar_index": 1,
        },
    )
    assert alt_invalid_res.status_code == 200
    assert 4 <= len(alt_invalid_res.json()["alternatives"]) <= 6

    # 5. POST /api/chords/detect
    chord_track = TrackData(
        id="t-detect",
        name="Keys",
        instrument_id="electric_piano_1",
        prompt="chords",
        bars=4,
        notes=[
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=4.0, velocity=82),
            NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=4.0, velocity=80),
            NoteEvent(midi=64, pitch="E4", start_beat=0.0, duration_beats=4.0, velocity=80),
            NoteEvent(midi=53, pitch="F3", start_beat=4.0, duration_beats=4.0, velocity=82),
            NoteEvent(midi=57, pitch="A3", start_beat=4.0, duration_beats=4.0, velocity=80),
            NoteEvent(midi=60, pitch="C4", start_beat=4.0, duration_beats=4.0, velocity=80),
            NoteEvent(midi=50, pitch="D3", start_beat=8.0, duration_beats=4.0, velocity=82),
            NoteEvent(midi=53, pitch="F3", start_beat=8.0, duration_beats=4.0, velocity=80),
            NoteEvent(midi=57, pitch="A3", start_beat=8.0, duration_beats=4.0, velocity=80),
            NoteEvent(midi=52, pitch="E3", start_beat=12.0, duration_beats=4.0, velocity=82),
            NoteEvent(midi=56, pitch="G#3", start_beat=12.0, duration_beats=4.0, velocity=80),
            NoteEvent(midi=59, pitch="B3", start_beat=12.0, duration_beats=4.0, velocity=80),
        ],
    )
    detect_res = api_client.post(
        "/api/chords/detect",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 96, "bars": 4},
            "existing_tracks": [chord_track.model_dump()],
        },
    )
    assert detect_res.status_code == 200
    detect_body = detect_res.json()
    assert detect_body["detected_count"] == 4
    assert len(detect_body["chords"]) == 4
    assert len(detect_body["chord_tones"]) == 4
    assert all(validate_chord_bar(sym) for sym in detect_body["chords"])


def test_chord_assist_endpoint_jev_curated_transform_and_force_llm(
    monkeypatch, api_client: TestClient
) -> None:
    from bar1_backend.chord_engine import CHORD_PROGRESSIONS
    from bar1_backend.jev import JevChordDecision
    from bar1_backend.openrouter import ComposedChordsResult

    house_presets = [p for p in CHORD_PROGRESSIONS if p.genre_id == "deep_house"]
    chosen_preset = house_presets[0]

    # (a) Jev pick_curated with genre="auto" (2nd pick_chord_preset call + $0 LLM)
    async def fake_plan_curated(
        self,
        settings,
        prompt,
        spice,
        locked_bars,
        existing_tracks,
        candidate_presets=None,
    ):
        return JevChordDecision(
            route="pick_curated",
            genre_id=None,
            preset_id=None,
            transform=None,
            prompt_tokens=120,
            cost_usd=0.000005,
        )

    seen_pick_genre: list[str] = []

    async def fake_pick_preset(self, settings, prompt, spice, candidate_presets):
        seen_pick_genre.append(candidate_presets[0].genre_id)
        target = candidate_presets[0]
        return target.id, 0.91, 80, 0.000003

    async def fail_compose(*_args, **_kwargs):
        raise AssertionError("compose_chords should not be called for deterministic Jev routes")

    monkeypatch.setattr(JevClient, "plan_chord_assist", fake_plan_curated)
    monkeypatch.setattr(JevClient, "pick_chord_preset", fake_pick_preset)
    monkeypatch.setattr(OpenRouterClient, "compose_chords", fail_compose)

    curated_res = api_client.post(
        "/api/chords/assist",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 122,
                "bars": 4,
                "genre": "auto",
            },
            "prompt": "warm club groove",
            "spice": "lush",
            "locked_bars": [],
            "existing_tracks": [],
            "force_llm": False,
        },
    )
    assert curated_res.status_code == 200
    curated_body = curated_res.json()
    assert seen_pick_genre == ["deep_house"]
    assert curated_body["genre_used"] == "deep_house"
    assert curated_body["progression_id"] == chosen_preset.id
    assert curated_body["usage"]["routed_via"] == "jev_deterministic"
    assert curated_body["usage"]["completion_tokens"] == 0
    assert curated_body["usage"]["prompt_tokens"] == 200
    assert len(curated_body["chords"]) == 4
    assert len(curated_body["chord_tones"]) == 4

    # (b) Jev deterministic_transform applies transform in place preserving locked bars
    async def fake_plan_transform(
        self,
        settings,
        prompt,
        spice,
        locked_bars,
        existing_tracks,
        candidate_presets=None,
    ):
        return JevChordDecision(
            route="deterministic_transform",
            genre_id=None,
            preset_id=None,
            transform="add_turnaround",
            prompt_tokens=95,
            cost_usd=0.000004,
        )

    monkeypatch.setattr(JevClient, "plan_chord_assist", fake_plan_transform)
    tx_res = api_client.post(
        "/api/chords/assist",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 96,
                "bars": 4,
                "genre": "lofi_neosoul",
                "chords": ["Am9", "Fmaj9", "Dm9", "Em7"],
            },
            "prompt": "add a jazzy turnaround on the last bar",
            "spice": "lush",
            "locked_bars": [0, 1],
            "existing_tracks": [],
            "force_llm": False,
        },
    )
    assert tx_res.status_code == 200
    tx_body = tx_res.json()
    assert tx_body["chords"][:2] == ["Am9", "Fmaj9"]
    assert tx_body["chords"][3] != "Em7"
    assert tx_body["usage"]["routed_via"] == "jev_deterministic"
    assert tx_body["usage"]["completion_tokens"] == 0
    assert tx_body["usage"]["jev_action"] == "add_turnaround"

    # (c) force_llm=True bypasses curated/transform and invokes compose_chords
    monkeypatch.setattr(JevClient, "plan_chord_assist", fake_plan_curated)

    async def fake_compose_chords(
        self,
        settings,
        prompt,
        spice,
        locked_bars,
        existing_tracks,
        model=None,
        genre=None,
    ):
        assert locked_bars == [0]
        return (
            ComposedChordsResult(
                title="Midnight Haze",
                feeling="Smoky custom nocturnal cadence",
                chords=["Am9", "D13", "Fmaj9", "E7#9"],
                roman_numerals=["i9", "IV13", "VImaj9", "V7#9"],
            ),
            UsageStats(
                model=model or "deepseek/deepseek-v4.1-flash",
                prompt_tokens=320,
                completion_tokens=70,
                total_tokens=390,
                cost_usd=0.00012,
                routed_via="llm",
            ),
        )

    monkeypatch.setattr(OpenRouterClient, "compose_chords", fake_compose_chords)
    llm_res = api_client.post(
        "/api/chords/assist",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 122,
                "bars": 4,
                "genre": "auto",
                "chords": ["Am9", "Fmaj9", "Dm9", "E7#9"],
            },
            "prompt": "custom smoky noir bridge",
            "spice": "adventurous",
            "locked_bars": [0],
            "existing_tracks": [],
            "model": "qwen/qwen3.8-flash",
            "force_llm": True,
        },
    )
    assert llm_res.status_code == 200
    llm_body = llm_res.json()
    assert llm_body["chords"] == ["Am9", "D13", "Fmaj9", "E7#9"]
    assert llm_body["title"] == "Midnight Haze"
    assert llm_body["progression_id"] is None
    assert llm_body["usage"]["routed_via"] in {"jev_assisted_llm", "llm"}
    assert llm_body["usage"]["completion_tokens"] == 70

    # (d) force_llm=True with explicit genre calls compose_chords directly (routed_via="llm")
    llm_explicit_res = api_client.post(
        "/api/chords/assist",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 96,
                "bars": 4,
                "genre": "lofi_neosoul",
                "chords": ["Am9", "Fmaj9", "Dm9", "E7#9"],
            },
            "prompt": "late night Rhodes walkdown",
            "spice": "lush",
            "locked_bars": [0],
            "existing_tracks": [],
            "force_llm": True,
        },
    )
    assert llm_explicit_res.status_code == 200
    assert llm_explicit_res.json()["genre_used"] == "lofi_neosoul"
    assert llm_explicit_res.json()["usage"]["routed_via"] == "llm"


def test_chord_assist_auto_genre_single_hop_fallback_and_force_llm_skip(
    monkeypatch, api_client: TestClient
) -> None:
    import json

    import httpx

    from bar1_backend import main as main_module
    from bar1_backend.chord_engine import CHORD_PROGRESSIONS_BY_GENRE
    from bar1_backend.jev import JevClient
    from bar1_backend.openrouter import ComposedChordsResult, OpenRouterClient
    from bar1_backend.schemas import UsageStats

    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test")
    monkeypatch.setenv("OPENROUTER_JEV_ENABLED", "true")

    # 1. Single-hop mock-transport test: genre="auto" + route="pick_curated" completes
    #    with exactly 1 HTTP call to Jev Decisions and 0 calls to pick_chord_preset.
    http_calls: list[dict[str, object]] = []

    def single_hop_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        http_calls.append(body)
        preset_criteria = body["questions"]["preset_id"]["criteria"]
        assert 12 <= len(preset_criteria) <= 18
        chosen_id = next(pid for pid in preset_criteria if pid.startswith("deep_house_"))
        assert preset_criteria[chosen_id].startswith("[Deep House] ")
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.90},
                    "transform": {"type": "choice", "choice": "none", "confidence": 0.95},
                    "genre": {"type": "choice", "choice": "deep_house", "confidence": 0.92},
                    "preset_id": {"type": "choice", "choice": chosen_id, "confidence": 0.86},
                },
                "usage": {"prompt_tokens": 165, "cost": 0.000006},
            },
        )

    async def fail_pick_preset(*_args, **_kwargs):
        raise AssertionError("pick_chord_preset should not be called on single-hop hit")

    async def fail_compose(*_args, **_kwargs):
        raise AssertionError("compose_chords should not be called on curated hit")

    single_hop_http = httpx.AsyncClient(transport=httpx.MockTransport(single_hop_handler))
    monkeypatch.setattr(main_module, "_get_http_client", lambda: single_hop_http)
    monkeypatch.setattr(JevClient, "pick_chord_preset", fail_pick_preset)
    monkeypatch.setattr(OpenRouterClient, "compose_chords", fail_compose)

    res = api_client.post(
        "/api/chords/assist",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "dorian",
                "bpm": 122,
                "bars": 4,
                "genre": "auto",
            },
            "prompt": "warm hypnotic club groove",
            "spice": "lush",
            "locked_bars": [],
            "existing_tracks": [],
            "force_llm": False,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert len(http_calls) == 1
    assert body["genre_used"] == "deep_house"
    assert body["progression_id"].startswith("deep_house_")
    assert body["usage"]["routed_via"] == "jev_deterministic"
    assert body["usage"]["prompt_tokens"] == 165

    # 2. Fallback test: Hop 1 returns route="pick_curated" with preset_id=None (e.g. inferred
    #    genre outside the tempo shortlist) -> calls pick_chord_preset on Hop 2.
    reggae_preset = CHORD_PROGRESSIONS_BY_GENRE["reggae_dub"][0]
    fallback_calls: list[dict[str, object]] = []

    def fallback_handler(request: httpx.Request) -> httpx.Response:
        req_body = json.loads(request.content)
        fallback_calls.append(req_body)
        if "route" in req_body["questions"]:
            return httpx.Response(
                200,
                json={
                    "answers": {
                        "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.89},
                        "transform": {"type": "choice", "choice": "none", "confidence": 0.94},
                        "genre": {"type": "choice", "choice": "reggae_dub", "confidence": 0.91},
                        "preset_id": {
                            "type": "choice",
                            "choice": next(iter(req_body["questions"]["preset_id"]["criteria"])),
                            "confidence": 0.60,
                        },
                    },
                    "usage": {"prompt_tokens": 160, "cost": 0.000006},
                },
            )
        assert req_body["state"]["genre"] == "reggae_dub"
        return httpx.Response(
            200,
            json={
                "answers": {
                    "preset_id": {
                        "type": "choice",
                        "choice": reggae_preset.id,
                        "confidence": 0.88,
                    },
                },
                "usage": {"prompt_tokens": 90, "cost": 0.000003},
            },
        )

    fallback_http = httpx.AsyncClient(transport=httpx.MockTransport(fallback_handler))
    monkeypatch.undo()
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test")
    monkeypatch.setenv("OPENROUTER_JEV_ENABLED", "true")
    monkeypatch.setattr(main_module, "_get_http_client", lambda: fallback_http)
    monkeypatch.setattr(OpenRouterClient, "compose_chords", fail_compose)

    fallback_res = api_client.post(
        "/api/chords/assist",
        json={
            "settings": {
                "key_root": "C",
                "key_mode": "minor",
                "bpm": 122,
                "bars": 4,
                "genre": "auto",
            },
            "prompt": "sunny Kingston island groove",
            "spice": "classic",
            "locked_bars": [],
            "existing_tracks": [],
            "force_llm": False,
        },
    )
    assert fallback_res.status_code == 200
    fallback_body = fallback_res.json()
    assert len(fallback_calls) == 2
    assert fallback_body["genre_used"] == "reggae_dub"
    assert fallback_body["progression_id"] == reggae_preset.id
    assert fallback_body["usage"]["routed_via"] == "jev_deterministic"
    assert fallback_body["usage"]["prompt_tokens"] == 250

    # 3. force_llm=True with genre="auto" skips plan_chord_assist and invokes compose_chords
    async def fail_plan_chord_assist(*_args, **_kwargs):
        raise AssertionError("plan_chord_assist must not be called when force_llm=True")

    compose_calls: list[str | None] = []

    async def fake_compose_chords(
        self,
        settings,
        prompt,
        spice,
        locked_bars,
        existing_tracks,
        model=None,
        genre=None,
    ):
        compose_calls.append(genre.id if genre is not None else None)
        return (
            ComposedChordsResult(
                title="Direct Compose",
                feeling="Custom progression without Jev hop",
                chords=["Am9", "Fmaj9", "Dm9", "E7#9"],
                roman_numerals=["i9", "bVImaj9", "iv9", "V7#9"],
            ),
            UsageStats(
                model=model or "deepseek/deepseek-v4.1-flash",
                prompt_tokens=280,
                completion_tokens=65,
                total_tokens=345,
                cost_usd=0.00010,
                routed_via="llm",
            ),
        )

    monkeypatch.setattr(JevClient, "plan_chord_assist", fail_plan_chord_assist)
    monkeypatch.setattr(OpenRouterClient, "compose_chords", fake_compose_chords)

    force_res = api_client.post(
        "/api/chords/assist",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 122,
                "bars": 4,
                "genre": "auto",
            },
            "prompt": "custom dark progression",
            "spice": "adventurous",
            "locked_bars": [],
            "existing_tracks": [],
            "force_llm": True,
        },
    )
    assert force_res.status_code == 200
    force_body = force_res.json()
    assert compose_calls == ["deep_house"]
    assert force_body["genre_used"] == "deep_house"
    assert force_body["usage"]["routed_via"] == "llm"
    assert force_body["usage"]["prompt_tokens"] == 280


def test_resync_tracks_backing_only_unclassified_and_partial_failure(
    monkeypatch, api_client: TestClient
) -> None:
    chords_track = TrackData(
        id="t-chords",
        name="Main Keys",
        instrument_id="electric_piano_1",
        prompt="warm neo-soul chords",
        musical_summary="Am9 comping",
        role="chords",
        bars=4,
        muted=True,
        volume=0.65,
        notes=[NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=4.0, velocity=80)],
    )
    bass_track = TrackData(
        id="t-bass",
        name="Sub Pocket",
        instrument_id="electric_bass_finger",
        prompt="pocket bassline",
        musical_summary="A2 root bass",
        role="bass",
        bars=8,
        solo=True,
        volume=0.90,
        notes=[NoteEvent(midi=45, pitch="A2", start_beat=16.0, duration_beats=1.0, velocity=92)],
    )
    pizz_orig_notes = [
        NoteEvent(midi=64, pitch="E4", start_beat=0.5, duration_beats=0.5, velocity=84),
        NoteEvent(midi=67, pitch="G4", start_beat=1.5, duration_beats=0.5, velocity=82),
    ]
    pizz_track = TrackData(
        id="t-pizz",
        name="Pizzicato Pluck",
        instrument_id="pizzicato_strings",
        prompt="bouncy ostinato",
        musical_summary="Plucked pattern",
        role=None,
        bars=4,
        notes=pizz_orig_notes,
    )
    melody_orig_notes = [
        NoteEvent(midi=72, pitch="C5", start_beat=0.0, duration_beats=1.0, velocity=90),
    ]
    melody_track = TrackData(
        id="t-melody",
        name="Lead Hook",
        instrument_id="lead_2_sawtooth",
        prompt="singing top-line melody",
        musical_summary="Am hook",
        role="melody",
        bars=4,
        notes=melody_orig_notes,
    )
    new_settings = {
        "key_root": "C",
        "key_mode": "major",
        "bpm": 96,
        "bars": 4,
        "genre": "lofi_neosoul",
        "chords": ["Cmaj9", "Am9", "Dm9", "G13"],
    }
    tracks_payload = [
        chords_track.model_dump(),
        bass_track.model_dump(),
        pizz_track.model_dump(),
        melody_track.model_dump(),
    ]

    # 1. mode="backing_only" without API key -> syncs chords (4 bars) & bass (8 bars) at $0;
    # skips unclassified pizzicato_strings and melody.
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    backing_res = api_client.post(
        "/api/tracks/resync",
        json={"settings": new_settings, "tracks": tracks_payload, "mode": "backing_only"},
    )
    assert backing_res.status_code == 200
    backing_body = backing_res.json()
    assert backing_body["synced_track_ids"] == ["t-chords", "t-bass"]
    assert backing_body["skipped_track_ids"] == ["t-pizz", "t-melody"]
    assert backing_body["failed_track_ids"] == []
    assert backing_body["warnings"] == []
    assert backing_body["usage"]["cost_usd"] == 0.0
    assert backing_body["usage"]["routed_via"] == "symbolic_engine"

    resynced_by_id = {item["id"]: item for item in backing_body["tracks"]}
    assert resynced_by_id["t-chords"]["bars"] == 4
    assert resynced_by_id["t-chords"]["name"] == "Main Keys"
    assert resynced_by_id["t-chords"]["muted"] is True
    assert resynced_by_id["t-chords"]["volume"] == 0.65
    assert resynced_by_id["t-chords"]["role"] == "chords"
    assert all(n["start_beat"] < 16.0 for n in resynced_by_id["t-chords"]["notes"])

    assert resynced_by_id["t-bass"]["bars"] == 8
    assert resynced_by_id["t-bass"]["name"] == "Sub Pocket"
    assert resynced_by_id["t-bass"]["solo"] is True
    assert resynced_by_id["t-bass"]["volume"] == 0.90
    assert resynced_by_id["t-bass"]["role"] == "bass"
    assert any(n["start_beat"] >= 16.0 for n in resynced_by_id["t-bass"]["notes"])

    assert resynced_by_id["t-pizz"]["notes"] == [n.model_dump() for n in pizz_orig_notes]
    assert resynced_by_id["t-melody"]["notes"] == [n.model_dump() for n in melody_orig_notes]

    # 2. mode="all" with missing OPENROUTER_API_KEY -> HTTP 503 up front
    missing_key_res = api_client.post(
        "/api/tracks/resync",
        json={"settings": new_settings, "tracks": tracks_payload, "mode": "all"},
    )
    assert missing_key_res.status_code == 503

    # 3. mode="all" partial failure -> 200 with failed ID, warnings, and original notes preserved
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test")
    updated_melody_notes = [
        NoteEvent(midi=76, pitch="E5", start_beat=0.0, duration_beats=2.0, velocity=94),
        NoteEvent(midi=74, pitch="D5", start_beat=4.0, duration_beats=2.0, velocity=90),
    ]

    async def fake_refine_partial(
        self,
        settings,
        target_track,
        refinement_prompt,
        other_tracks,
        **_kwargs,
    ):
        other_by_id = {track.id: track for track in other_tracks}
        assert len(other_by_id["t-chords"].notes) > 1
        assert any(n.start_beat >= 16.0 for n in other_by_id["t-bass"].notes)
        if target_track.id == "t-pizz":
            raise OpenRouterRequestError("Upstream timeout on pizzicato")
        return target_track.model_copy(
            update={"notes": updated_melody_notes, "musical_summary": "Updated Cmaj9 melody"}
        ), UsageStats(
            model="deepseek/deepseek-v4.1-flash",
            prompt_tokens=260,
            completion_tokens=65,
            total_tokens=325,
            cost_usd=0.00009,
            routed_via="llm",
        )

    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine_partial)
    partial_res = api_client.post(
        "/api/tracks/resync",
        json={"settings": new_settings, "tracks": tracks_payload, "mode": "all"},
    )
    assert partial_res.status_code == 200
    partial_body = partial_res.json()
    assert partial_body["synced_track_ids"] == ["t-chords", "t-bass", "t-melody"]
    assert partial_body["skipped_track_ids"] == []
    assert partial_body["failed_track_ids"] == ["t-pizz"]
    assert len(partial_body["warnings"]) == 1
    assert "Pizzicato Pluck" in partial_body["warnings"][0]

    partial_by_id = {item["id"]: item for item in partial_body["tracks"]}
    assert partial_by_id["t-pizz"]["notes"] == [n.model_dump() for n in pizz_orig_notes]
    assert partial_by_id["t-melody"]["notes"] == [n.model_dump() for n in updated_melody_notes]
    assert partial_by_id["t-melody"]["role"] == "melody"
    assert partial_body["usage"]["total_tokens"] == 325

    # 4. mode="all" where every attempted track fails -> HTTP 502
    async def fake_refine_all_fail(self, **_kwargs):
        raise OpenRouterRequestError("All upstream calls failed")

    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine_all_fail)
    all_fail_res = api_client.post(
        "/api/tracks/resync",
        json={
            "settings": new_settings,
            "tracks": [pizz_track.model_dump(), melody_track.model_dump()],
            "mode": "all",
        },
    )
    assert all_fail_res.status_code == 502

    # 5. mode="all" where every attempted track fails parsing -> HTTP 422
    async def fake_refine_parse_fail(self, **_kwargs):
        raise GenerationParseError("Bad model JSON")

    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine_parse_fail)
    parse_fail_res = api_client.post(
        "/api/tracks/resync",
        json={
            "settings": new_settings,
            "tracks": [melody_track.model_dump()],
            "mode": "all",
        },
    )
    assert parse_fail_res.status_code == 422

    # 6. Symbolic dependency order (arp supplied before bass and chords) preserves order & roles
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    arp_track = TrackData(
        id="t-arp",
        name="Top Arp",
        instrument_id="vibraphone",
        prompt="shimmering arp",
        role="arp",
        bars=4,
        notes=[NoteEvent(midi=72, pitch="C5", start_beat=0.0, duration_beats=0.5, velocity=78)],
    )
    dep_res = api_client.post(
        "/api/tracks/resync",
        json={
            "settings": new_settings,
            "tracks": [arp_track.model_dump(), bass_track.model_dump(), chords_track.model_dump()],
            "mode": "backing_only",
        },
    )
    assert dep_res.status_code == 200
    dep_body = dep_res.json()
    assert [t["id"] for t in dep_body["tracks"]] == ["t-arp", "t-bass", "t-chords"]
    assert dep_body["synced_track_ids"] == ["t-arp", "t-bass", "t-chords"]
    assert all(len(t["notes"]) > 0 for t in dep_body["tracks"])


def test_lifespan_http_client_and_reference_library_singleton() -> None:
    import httpx

    from bar1_backend.main import _get_http_client, _get_reference_library, app

    assert _get_reference_library() is _get_reference_library()

    # Without lifespan active (bare TestClient), _get_http_client() safely returns None.
    bare_client = TestClient(app, base_url="http://localhost:8000")
    assert _get_http_client() is None
    assert bare_client.get("/api/health").status_code == 200

    # With FastAPI lifespan active, a shared httpx.AsyncClient is created and closed cleanly.
    with TestClient(app, base_url="http://localhost:8000") as live_client:
        pooled = _get_http_client()
        assert isinstance(pooled, httpx.AsyncClient)
        assert not pooled.is_closed
        assert live_client.get("/api/config").status_code == 200

    assert pooled.is_closed
    assert _get_http_client() is None


def test_async_endpoints_offload_reference_io_and_batch_loads_catalog_once(
    monkeypatch: pytest.MonkeyPatch,
    ref_library: ReferenceLibrary,
) -> None:
    import asyncio
    import threading
    import time

    import httpx

    from bar1_backend.main import app

    lib = ref_library
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: lib)

    async def no_jev_plan(*_args, **_kwargs):
        return None

    async def no_jev_refine(*_args, **_kwargs):
        return None

    async def fake_gen(self, **_kwargs):
        return _sample_track(), UsageStats(model="deepseek/deepseek-v4.1-flash")

    async def fake_refine(self, **_kwargs):
        return _sample_track(), UsageStats(model="deepseek/deepseek-v4.1-flash")

    async def fake_extend(self, **_kwargs):
        return _sample_track().model_copy(update={"bars": 8}), UsageStats(
            model="deepseek/deepseek-v4.1-flash"
        )

    monkeypatch.setattr(JevClient, "plan_track_intent", no_jev_plan)
    monkeypatch.setattr(JevClient, "classify_refinement", no_jev_refine)
    monkeypatch.setattr(OpenRouterClient, "generate_track", fake_gen)
    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine)
    monkeypatch.setattr(OpenRouterClient, "extend_track", fake_extend)

    raw_midi = make_test_midi(key="Am", notes=[(57, 0, 480), (60, 480, 480), (64, 960, 480)])

    orig_save = lib.save_uploaded_reference
    orig_list = lib.list_references
    orig_retrieve = lib.retrieve_reference_context

    call_threads: dict[str, list[int]] = {"save": [], "list": [], "retrieve": []}
    upload_entered = threading.Event()
    release_upload = threading.Event()

    def spy_save(*args, **kwargs):
        call_threads["save"].append(threading.get_ident())
        upload_entered.set()
        release_upload.wait(timeout=2.0)
        return orig_save(*args, **kwargs)

    def spy_list(*args, **kwargs):
        call_threads["list"].append(threading.get_ident())
        return orig_list(*args, **kwargs)

    def spy_retrieve(*args, **kwargs):
        call_threads["retrieve"].append(threading.get_ident())
        return orig_retrieve(*args, **kwargs)

    monkeypatch.setattr(lib, "save_uploaded_reference", spy_save)
    monkeypatch.setattr(lib, "list_references", spy_list)
    monkeypatch.setattr(lib, "retrieve_reference_context", spy_retrieve)

    async def _run() -> None:
        loop_thread_id = threading.get_ident()
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://localhost:8000"
        ) as client:
            # 1. upload_reference runs off the event loop; /api/health stays unblocked.
            upload_task = asyncio.create_task(
                client.post(
                    "/api/references/upload",
                    files={"file": ("async_ref.mid", raw_midi, "audio/midi")},
                    data={"genre_id": "lofi_neosoul", "name": "Async Ref"},
                )
            )
            deadline = time.monotonic() + 2.0
            while not upload_entered.is_set() and time.monotonic() < deadline:
                await asyncio.sleep(0.005)
            assert upload_entered.is_set(), "upload_reference did not reach worker thread"

            t0 = time.perf_counter()
            health_res = await client.get("/api/health")
            health_ms = (time.perf_counter() - t0) * 1000.0
            assert health_res.status_code == 200
            assert health_ms < 200.0

            release_upload.set()
            upload_res = await upload_task
            assert upload_res.status_code == 200
            uploaded_id = upload_res.json()["id"]

            settings = LoopSettings(
                bpm=100,
                key_root="A",
                key_mode="minor",
                bars=4,
                genre="lofi_neosoul",
            ).model_dump()
            melody_a = _sample_track().model_copy(
                update={"id": "t-mel-a", "name": "Lead A", "role": "melody"}
            )
            melody_b = _sample_track().model_copy(
                update={"id": "t-mel-b", "name": "Lead B", "role": "counter_melody"}
            )

            # 2. generate_track
            gen_res = await client.post(
                "/api/tracks/generate",
                json={
                    "settings": settings,
                    "prompt": "soulful lead melody",
                    "instrument_id": "electric_piano_1",
                    "existing_tracks": [],
                    "reference_id": uploaded_id,
                },
            )
            assert gen_res.status_code == 200

            # 3. refine_track
            ref_res = await client.post(
                "/api/tracks/refine",
                json={
                    "settings": settings,
                    "target_track": melody_a.model_dump(),
                    "refinement_prompt": "make it more lyrical",
                    "other_tracks": [],
                    "reference_id": uploaded_id,
                },
            )
            assert ref_res.status_code == 200

            # 4. extend_track
            ext_res = await client.post(
                "/api/tracks/extend",
                json={
                    "settings": settings,
                    "target_track": melody_a.model_dump(),
                    "other_tracks": [],
                    "reference_id": uploaded_id,
                },
            )
            assert ext_res.status_code == 200

            # 5. resync_tracks with 2 AI tracks: loads reference catalog only ONCE.
            list_before_resync = len(call_threads["list"])
            resync_res = await client.post(
                "/api/tracks/resync",
                json={
                    "settings": settings,
                    "tracks": [melody_a.model_dump(), melody_b.model_dump()],
                    "mode": "all",
                    "reference_id": uploaded_id,
                },
            )
            assert resync_res.status_code == 200
            assert len(call_threads["list"]) - list_before_resync == 1

            # 6. regenerate_unlocked_tracks with 2 AI tracks: loads reference catalog only ONCE.
            list_before_regen = len(call_threads["list"])
            regen_res = await client.post(
                "/api/tracks/regenerate-unlocked",
                json={
                    "settings": settings,
                    "tracks": [melody_a.model_dump(), melody_b.model_dump()],
                    "reference_id": uploaded_id,
                },
            )
            assert regen_res.status_code == 200
            assert len(call_threads["list"]) - list_before_regen == 1

        # Every ReferenceLibrary call across all six async handlers ran off the event loop thread.
        assert len(call_threads["save"]) == 1
        assert (
            len(call_threads["retrieve"]) == 7
        )  # 1 gen + 1 refine + 1 extend + 2 resync + 2 regen
        for kind, tids in call_threads.items():
            assert tids, f"Expected at least one {kind} call"
            assert all(tid != loop_thread_id for tid in tids), (
                f"{kind} ran on the asyncio event loop thread"
            )

    asyncio.run(_run())


def test_upload_reference_rejects_oversized_payload_with_413(
    monkeypatch,
    api_client: TestClient,
    ref_library: ReferenceLibrary,
) -> None:
    import asyncio

    import pytest
    from fastapi import HTTPException

    from bar1_backend.main import _read_bounded_upload
    from bar1_backend.references import MAX_REFERENCE_BYTES

    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: ref_library)

    # 1. Payload exceeding the multipart Content-Length ceiling is rejected early with 413.
    big_res = api_client.post(
        "/api/references/upload",
        files={"file": ("oversized.mid", b"A" * (1024 * 1024), "audio/midi")},
    )
    assert big_res.status_code == 413
    assert "256 KB" in big_res.json()["detail"]

    # 2. Payload just over MAX_REFERENCE_BYTES (under the multipart Content-Length ceiling)
    # is caught by the bounded chunk reader and rejected with 413.
    edge_res = api_client.post(
        "/api/references/upload",
        files={"file": ("edge.mid", b"A" * (MAX_REFERENCE_BYTES + 1), "audio/midi")},
    )
    assert edge_res.status_code == 413
    assert "256 KB" in edge_res.json()["detail"]

    # 3. Verify _read_bounded_upload never reads more than MAX_REFERENCE_BYTES + 1 bytes
    # from a large stream and always closes the UploadFile.
    class _TrackingUploadFile:
        def __init__(self, total_size: int) -> None:
            self.remaining = total_size
            self.bytes_read = 0
            self.closed = False

        async def read(self, size: int = -1) -> bytes:
            if size < 0:
                raise AssertionError("Unbounded read() must not be called")
            if self.remaining <= 0:
                return b""
            n = min(size, self.remaining)
            self.remaining -= n
            self.bytes_read += n
            return b"A" * n

        async def close(self) -> None:
            self.closed = True

    fake_file = _TrackingUploadFile(32 * 1024 * 1024)
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(_read_bounded_upload(fake_file, MAX_REFERENCE_BYTES))  # type: ignore[arg-type]
    assert exc_info.value.status_code == 413
    assert fake_file.bytes_read == MAX_REFERENCE_BYTES + 1
    assert fake_file.closed is True


def test_upload_reference_enforces_custom_name_length_cap(
    monkeypatch,
    tmp_path,
    api_client: TestClient,
    ref_library: ReferenceLibrary,
) -> None:
    from bar1_backend.references import MAX_REFERENCE_NAME_LENGTH

    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: ref_library)

    mid = mido.MidiFile(type=1, ticks_per_beat=480)
    tr = mido.MidiTrack(
        [
            mido.Message("note_on", note=60, velocity=85, channel=0, time=0),
            mido.Message("note_off", note=60, velocity=0, channel=0, time=240),
            mido.MetaMessage("end_of_track", time=0),
        ]
    )
    mid.tracks.append(tr)
    buf = io.BytesIO()
    mid.save(file=buf)
    raw_mid = buf.getvalue()

    for bad_len in (MAX_REFERENCE_NAME_LENGTH + 1, 100_000):
        bad_res = api_client.post(
            "/api/references/upload",
            files={"file": ("tiny.mid", raw_mid, "audio/midi")},
            data={"name": "X" * bad_len},
        )
        assert bad_res.status_code == 422

    # Nothing should have been persisted to index.json for rejected names.
    assert not (tmp_path / "uploads" / "index.json").exists()

    # Exact boundary (80 chars) is accepted.
    max_name = "X" * MAX_REFERENCE_NAME_LENGTH
    ok_res = api_client.post(
        "/api/references/upload",
        files={"file": ("tiny.mid", raw_mid, "audio/midi")},
        data={"name": max_name},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["name"] == max_name


@pytest.mark.anyio
async def test_resync_eight_symbolic_tracks_offloads_off_event_loop(monkeypatch) -> None:
    import asyncio
    import threading
    import time

    import httpx

    import bar1_backend.main as main_mod

    loop_thread_id = threading.get_ident()
    batch_thread_ids: list[int] = []
    orig_batch = main_mod._run_symbolic_tracks_batch

    def tracked_batch(*args, **kwargs):
        batch_thread_ids.append(threading.get_ident())
        return orig_batch(*args, **kwargs)

    monkeypatch.setattr(main_mod, "_run_symbolic_tracks_batch", tracked_batch)

    specs = [
        ("t1", "Rhodes", "electric_piano_1", "chords", "lush neo-soul electric piano chords"),
        ("t2", "Bass", "electric_bass_finger", "bass", "warm fingered electric bass"),
        ("t3", "Pad", "pad_2_warm", "pad", "warm sustained synth pad"),
        ("t4", "Arp", "lead_2_sawtooth", "arp", "sparkling 16th-note arpeggio"),
        ("t5", "Piano", "acoustic_grand_piano", "chords", "syncopated acoustic piano comping"),
        ("t6", "Sub Bass", "synth_bass_1", "bass", "deep synth sub bass"),
        ("t7", "Warm Pad 2", "pad_2_warm", "pad", "airy ambient pad layer"),
        ("t8", "Arp 2", "lead_2_sawtooth", "arp", "syncopated high synth arpeggio"),
    ]
    payload = {
        "settings": {
            "key_root": "A",
            "key_mode": "minor",
            "bpm": 96,
            "bars": 8,
            "genre": "lofi_neosoul",
            "chords": ["Am9", "Dm9", "G13", "Cmaj9", "Fmaj7", "Bm7b5", "E7#9", "Am9"],
        },
        "tracks": [
            make_track(
                [make_note("C4", 0.0, 1.0, 80)],
                track_id=tid,
                name=name,
                instrument_id=inst,
                role=role,  # type: ignore[arg-type]
                prompt=prompt,
                bars=8,
            ).model_dump()
            for tid, name, inst, role, prompt in specs
        ],
        "mode": "backing_only",
    }

    stop_probe = asyncio.Event()
    probe_stalls_ms: list[float] = []

    async def _probe_loop() -> None:
        while not stop_probe.is_set():
            t0 = time.perf_counter()
            await asyncio.sleep(0.005)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            probe_stalls_ms.append(max(0.0, elapsed_ms - 5.0))

    transport = httpx.ASGITransport(app=main_mod.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        probe_task = asyncio.create_task(_probe_loop())
        await asyncio.sleep(0.006)
        res = await client.post("/api/tracks/resync", json=payload)
        stop_probe.set()
        await probe_task

    assert res.status_code == 200
    body = res.json()
    assert len(body["synced_track_ids"]) == 8
    assert len(body["tracks"]) == 8
    assert batch_thread_ids
    assert all(tid != loop_thread_id for tid in batch_thread_ids)
    assert len(probe_stalls_ms) >= 2


def test_upload_reference_asgi_streaming_and_content_length_limits(
    monkeypatch,
    api_client: TestClient,
    ref_library: ReferenceLibrary,
) -> None:
    from bar1_backend.main import _MAX_REFERENCE_UPLOAD_BODY_BYTES

    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: ref_library)

    boundary = "----Bar1RefTestBoundary"

    # 1. Invalid or negative Content-Length headers are rejected immediately with 413.
    for bad_length in ("not-a-number", "-1", "+10", ""):
        res = api_client.post(
            "/api/references/upload",
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Content-Length": bad_length,
            },
            content=b"",
        )
        assert res.status_code == 413
        assert "256 KB" in res.json()["detail"]

    # 2. Chunked (no Content-Length) oversized upload is aborted mid-stream with 413.
    import asyncio
    import json

    from starlette.types import Message, Scope

    from bar1_backend.main import app

    chunk_size = 64 * 1024
    total_chunks = 20  # 1.25 MiB total, well above 256 KiB + 16 KiB
    chunks_sent = 0
    sent_messages: list[Message] = []

    async def _run_chunked_ref() -> None:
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
            "path": "/api/references/upload",
            "raw_path": b"/api/references/upload",
            "query_string": b"",
            "headers": [
                (b"host", b"localhost:8000"),
                (b"content-type", f"multipart/form-data; boundary={boundary}".encode()),
                (b"transfer-encoding", b"chunked"),
            ],
        }
        await app(scope, _receive, _send)

    asyncio.run(_run_chunked_ref())
    start_msgs = [m for m in sent_messages if m["type"] == "http.response.start"]
    body_bytes = b"".join(
        m.get("body", b"") for m in sent_messages if m["type"] == "http.response.body"
    )
    assert len(start_msgs) == 1
    assert start_msgs[0]["status"] == 413
    assert "256 KB" in json.loads(body_bytes)["detail"]
    assert chunks_sent < total_chunks

    # 3. Valid chunked upload within ceiling succeeds.
    mid = mido.MidiFile(type=1, ticks_per_beat=480)
    tr = mido.MidiTrack(
        [
            mido.Message("note_on", note=60, velocity=85, channel=0, time=0),
            mido.Message("note_off", note=60, velocity=0, channel=0, time=240),
            mido.MetaMessage("end_of_track", time=0),
        ]
    )
    mid.tracks.append(tr)
    buf = io.BytesIO()
    mid.save(file=buf)
    raw_mid = buf.getvalue()

    def _valid_stream():
        yield (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="file"; filename="valid-chunked.mid"\r\n'
            "Content-Type: audio/midi\r\n\r\n"
        ).encode()
        yield raw_mid
        yield f"\r\n--{boundary}--\r\n".encode()

    valid_res = api_client.post(
        "/api/references/upload",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        content=_valid_stream(),
    )
    assert valid_res.status_code == 200
    assert valid_res.json()["name"] == "valid-chunked"

    # 4. Origin and Host checks still execute before body limit checks (400 / 403).
    bad_host_res = api_client.post(
        "/api/references/upload",
        headers={
            "Host": "evil.example",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(_MAX_REFERENCE_UPLOAD_BODY_BYTES + 1024),
        },
        content=b"",
    )
    assert bad_host_res.status_code == 400

    bad_origin_res = api_client.post(
        "/api/references/upload",
        headers={
            "Origin": "https://evil.example",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(_MAX_REFERENCE_UPLOAD_BODY_BYTES + 1024),
        },
        content=b"",
    )
    assert bad_origin_res.status_code == 403


def test_upload_body_limit_middleware_avoids_duplicate_response_start() -> None:
    import asyncio

    from starlette.types import Message, Receive, Scope, Send

    from bar1_backend.main import _UploadBodyLimitMiddleware

    async def _run() -> None:
        # Case 1: Downstream starts response before hitting the body limit -> no 2nd start.
        sent_started: list[Message] = []

        async def _app_starts_then_reads(scope: Scope, receive: Receive, send: Send) -> None:
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await receive()
            await send({"type": "http.response.body", "body": b"ok", "more_body": False})

        middleware = _UploadBodyLimitMiddleware(
            _app_starts_then_reads,
            route_limits={("POST", "/test-upload"): (8, "Too large.")},
        )
        scope: Scope = {
            "type": "http",
            "method": "POST",
            "path": "/test-upload",
            "headers": [],
        }

        async def _oversized_receive() -> Message:
            return {"type": "http.request", "body": b"0123456789", "more_body": False}

        async def _capture_send(message: Message) -> None:
            sent_started.append(message)

        await middleware(scope, _oversized_receive, _capture_send)
        starts = [m for m in sent_started if m["type"] == "http.response.start"]
        assert len(starts) == 1
        assert starts[0]["status"] == 200

        # Case 2: Downstream wraps body-too-large into a disconnect error before starting response.
        sent_wrapped: list[Message] = []

        async def _app_wraps_exc(scope: Scope, receive: Receive, send: Send) -> None:
            try:
                await receive()
            except Exception as exc:
                raise RuntimeError("client disconnected") from exc

        middleware2 = _UploadBodyLimitMiddleware(
            _app_wraps_exc,
            route_limits={("POST", "/test-upload"): (8, "Too large.")},
        )

        async def _capture_send2(message: Message) -> None:
            sent_wrapped.append(message)

        await middleware2(scope, _oversized_receive, _capture_send2)
        starts2 = [m for m in sent_wrapped if m["type"] == "http.response.start"]
        assert len(starts2) == 1
        assert starts2[0]["status"] == 413

    asyncio.run(_run())
