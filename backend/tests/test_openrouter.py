import json

import httpx
import pytest

from midi_comp_backend.openrouter import (
    GenerationParseError,
    MissingApiKeyError,
    OpenRouterClient,
    OpenRouterConfig,
    OpenRouterRequestError,
    extract_json_object,
)
from midi_comp_backend.schemas import LoopSettings, NoteEvent, TrackData


def test_extract_json_object_handles_fences_and_prose() -> None:
    assert extract_json_object('{"a": 1}') == {"a": 1}
    assert extract_json_object('```json\n{"a": 2}\n```') == {"a": 2}
    assert extract_json_object('Here you go:\n{"a": 3}\nEnjoy!') == {"a": 3}

    with pytest.raises(GenerationParseError, match="empty"):
        extract_json_object("   ")
    with pytest.raises(GenerationParseError, match="did not contain"):
        extract_json_object("no braces here")


@pytest.mark.anyio
async def test_openrouter_reasoning_fallback_and_repair_retry() -> None:
    calls: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        # 1st call: reject `reasoning` param with 400
        if len(calls) == 1:
            assert "reasoning" in body
            return httpx.Response(400, text="unsupported parameter: reasoning")
        # 2nd call (without reasoning): return broken JSON to trigger 1-shot repair
        if len(calls) == 2:
            assert "reasoning" not in body
            return httpx.Response(
                200,
                json={
                    "model": "deepseek/deepseek-v4.1-flash",
                    "choices": [{"message": {"content": '{"name": "Broken", "bars": {}}'}}],
                    "usage": {"prompt_tokens": 200, "completion_tokens": 20, "cost": 0.0001},
                },
            )
        # 3rd call (repair retry): return valid JSON
        return httpx.Response(
            200,
            json={
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "name": "Warm Rhodes",
                                    "instrument_id": "electric_piano_1",
                                    "musical_summary": "Am9 groove",
                                    "bars": {"1": [["A3", 0.0, 2.0, 80]]},
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 250, "completion_tokens": 60, "cost": 0.0002},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110),
            prompt="neo-soul chords",
            instrument_id="electric_piano_1",
            existing_tracks=[],
        )

    assert len(calls) == 3
    assert track.name == "Warm Rhodes"
    assert track.instrument_id == "electric_piano_1"
    assert len(track.notes) == 1
    assert usage.prompt_tokens == 450
    assert usage.completion_tokens == 80
    assert usage.cost_usd == pytest.approx(0.0003)


@pytest.mark.anyio
async def test_openrouter_missing_key_and_upstream_error() -> None:
    no_key = OpenRouterClient(config=OpenRouterConfig(api_key=""))
    with pytest.raises(MissingApiKeyError):
        await no_key.generate_track(LoopSettings(), "chords", None, [])

    def fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, text="bad gateway")

    async with httpx.AsyncClient(transport=httpx.MockTransport(fail_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        with pytest.raises(OpenRouterRequestError, match="HTTP 502"):
            await client.generate_track(LoopSettings(), "chords", None, [])


@pytest.mark.anyio
async def test_openrouter_refine_preserves_original_prompt() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "name": "Bass Pocket",
                                    "instrument_id": "electric_bass_finger",
                                    "musical_summary": "Syncopated root-fifth pocket",
                                    "bars": {"1": [["A2", 0.0, 1.0, 90]]},
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 120, "completion_tokens": 40},
            },
        )

    target = TrackData(
        id="track-bass",
        name="Bass",
        instrument_id="electric_bass_finger",
        prompt="grooving fingerstyle bass",
        musical_summary="Simple root bass",
        notes=[NoteEvent(midi=45, pitch="A2", start_beat=0.0, duration_beats=2.0, velocity=85)],
        muted=True,
        solo=True,
        volume=0.65,
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        refined, _usage = await client.refine_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110),
            target_track=target,
            refinement_prompt="syncopate bars 3-4",
            other_tracks=[],
        )
        assert refined.prompt == "grooving fingerstyle bass"
        assert refined.id == "track-bass"
        assert refined.volume == 0.65
        assert refined.muted is True
        assert refined.solo is True

        blank_target = target.model_copy(update={"prompt": ""})
        fallback, _ = await client.refine_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110),
            target_track=blank_target,
            refinement_prompt="syncopate bars 3-4",
            other_tracks=[],
        )
        assert fallback.prompt == "syncopate bars 3-4"
