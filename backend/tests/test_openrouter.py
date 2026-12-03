import json
from typing import Any

import httpx
import pytest

from midi_comp_backend.catalog import DEFAULT_SUGGESTIONS_MODEL
from midi_comp_backend.openrouter import (
    GenerationParseError,
    MissingApiKeyError,
    OpenRouterClient,
    OpenRouterConfig,
    OpenRouterRequestError,
    extract_json_object,
)
from midi_comp_backend.schemas import LoopSettings, NoteEvent, QuickIdea, TrackData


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


@pytest.mark.anyio
async def test_extend_track_splices_bars_5_to_8_preserving_bars_1_to_4_verbatim() -> None:
    captured_messages: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        captured_messages.extend(body["messages"])
        return httpx.Response(
            200,
            json={
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "musical_summary": "8-bar A-A' groove with bar-8 turnaround",
                                    "bars": {
                                        "1": [["C5", 0.0, 1.0, 99]],  # must be ignored
                                        "5": [["A3", 0.0, 2.0, 84]],
                                        "8": [["E4", 3.0, 1.0, 88]],
                                    },
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 300, "completion_tokens": 90, "cost": 0.00012},
            },
        )

    orig_notes = [
        NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=82),
        NoteEvent(midi=60, pitch="C4", start_beat=15.0, duration_beats=2.0, velocity=78),
    ]
    target = TrackData(
        id="track-rhodes",
        name="Warm Rhodes",
        instrument_id="electric_piano_1",
        prompt="lush neo-soul chords",
        musical_summary="4-bar Am9",
        notes=orig_notes,
        bars=4,
        muted=False,
        solo=True,
        volume=0.72,
    )
    companion = TrackData(
        id="track-bass",
        name="Bass",
        instrument_id="electric_bass_finger",
        bars=4,
        notes=[NoteEvent(midi=45, pitch="A2", start_beat=0.0, duration_beats=1.0, velocity=88)],
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        extended, usage = await client.extend_track(
            settings=LoopSettings(
                key_root="A",
                key_mode="minor",
                bpm=110,
                bars=4,
                chords=["Am9", "Fmaj7", "Dm9", "E7"],
            ),
            target_track=target,
            other_tracks=[companion],
        )

    user_msg = captured_messages[-1]["content"]
    assert "Bar 5: Am9" in user_msg
    assert '"5":[["A2",0.0,1.0,88]]' in user_msg
    assert extended.id == "track-rhodes"
    assert extended.name == "Warm Rhodes"
    assert extended.instrument_id == "electric_piano_1"
    assert extended.prompt == "lush neo-soul chords"
    assert extended.bars == 8
    assert extended.solo is True
    assert extended.volume == 0.72
    assert extended.musical_summary == "8-bar A-A' groove with bar-8 turnaround"
    assert [(n.pitch, n.start_beat, n.duration_beats, n.velocity) for n in extended.notes] == [
        ("A3", 0.0, 2.0, 82),
        ("C4", 15.0, 1.0, 78),
        ("A3", 16.0, 2.0, 84),
        ("E4", 31.0, 1.0, 88),
    ]
    assert usage.total_tokens == 390


@pytest.mark.anyio
async def test_extend_track_retries_when_bars_5_to_8_missing_and_fails_on_second_miss() -> None:
    calls: list[dict[str, Any]] = []

    def recover_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        if len(calls) == 1:
            return httpx.Response(
                200,
                json={
                    "model": "deepseek/deepseek-v4.1-flash",
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "musical_summary": "oops",
                                        "bars": {"1": [["A3", 0.0, 1.0, 80]]},
                                    }
                                )
                            }
                        }
                    ],
                    "usage": {"prompt_tokens": 100, "completion_tokens": 25},
                },
            )
        return httpx.Response(
            200,
            json={
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "musical_summary": "Recovered",
                                    "bars": {"5": [["A3", 0.0, 1.0, 80]]},
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 140, "completion_tokens": 30},
            },
        )

    target = TrackData(
        id="t1",
        name="Rhodes",
        instrument_id="electric_piano_1",
        bars=4,
        notes=[NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=1.0, velocity=80)],
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(recover_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        extended, usage = await client.extend_track(LoopSettings(), target, [])
    assert len(calls) == 2
    assert "'5'..'8'" in str(calls[1]["messages"][-1])
    assert extended.bars == 8
    assert usage.prompt_tokens == 240

    def always_bad_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [{"message": {"content": '{"musical_summary": "bad", "bars": {}}'}}],
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(always_bad_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        with pytest.raises(GenerationParseError, match="bars 5-8"):
            await client.extend_track(LoopSettings(), target, [])


@pytest.mark.anyio
async def test_refine_track_uses_target_track_bars_not_settings_bars() -> None:
    captured_prompt = ""

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal captured_prompt
        body = json.loads(request.content)
        captured_prompt = body["messages"][-1]["content"]
        return httpx.Response(
            200,
            json={
                "model": "deepseek/deepseek-v4.1-flash",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "name": "Extended Rhodes",
                                    "instrument_id": "electric_piano_1",
                                    "musical_summary": "Syncopated 8-bar Rhodes",
                                    "bars": {
                                        "1": [["A3", 0.0, 1.0, 80]],
                                        "7": [["E4", 2.0, 1.0, 86]],
                                    },
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 150, "completion_tokens": 50},
            },
        )

    target_8 = TrackData(
        id="t8",
        name="Extended Rhodes",
        instrument_id="electric_piano_1",
        bars=8,
        notes=[
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=1.0, velocity=80),
            NoteEvent(midi=64, pitch="E4", start_beat=24.0, duration_beats=1.0, velocity=84),
        ],
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        refined, _ = await client.refine_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            target_track=target_8,
            refinement_prompt="syncopate bar 7",
            other_tracks=[],
        )

    assert "8 bars of 4/4" in captured_prompt
    assert refined.bars == 8
    assert any(n.start_beat == 26.0 for n in refined.notes)


@pytest.mark.anyio
async def test_suggest_next_ideas_uses_free_model_and_skips_unknown_instruments() -> None:
    captured_bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        captured_bodies.append(body)
        payload = {
            "ideas": [
                {
                    "label": "Pocket bass",
                    "instrument_id": "electric_bass_finger",
                    "prompt": "Syncopated root-fifth bass locking to bar 1.",
                },
                {
                    "label": "Bogus instrument",
                    "instrument_id": "laser_kazoo",
                    "prompt": "Should be skipped because id is invalid.",
                },
                {
                    "label": "Bell shimmer",
                    "instrument_id": "vibraphone",
                    "prompt": "Sparse upper-register vibraphone color tones.",
                },
                {
                    "label": "Clean guitar skank",
                    "instrument_id": "electric_guitar_clean",
                    "prompt": "Offbeat R&B double-stops on beats 2 and 4.",
                },
                {
                    "label": "Warm string swell",
                    "instrument_id": "string_ensemble_1",
                    "prompt": "Legato counter-line rising into bar 4.",
                },
            ]
        }
        return httpx.Response(
            200,
            json={
                "model": "google/gemma-3-27b-it:free",
                "choices": [{"message": {"content": json.dumps(payload)}}],
            },
        )

    existing = [
        TrackData(
            id="t1",
            name="Warm Rhodes",
            instrument_id="electric_piano_1",
            musical_summary="Lush Am9 chords",
            notes=[NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=80)],
        )
    ]

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        ideas = await client.suggest_next_ideas(
            settings=LoopSettings(
                key_root="A",
                key_mode="minor",
                bpm=92,
                bars=4,
                genre="lofi_neosoul",
                chords=["Am9", "Fmaj7", "Dm9", "E7alt"],
            ),
            existing_tracks=existing,
            exclude_labels=["Neo-soul chords"],
        )

    assert len(captured_bodies) == 1
    assert captured_bodies[0]["model"] == DEFAULT_SUGGESTIONS_MODEL
    assert DEFAULT_SUGGESTIONS_MODEL == "openrouter/free"
    user_msg = captured_bodies[0]["messages"][-1]["content"]
    assert "Warm Rhodes" in user_msg
    assert "Neo-soul chords" in user_msg
    assert "Am9" in user_msg

    assert len(ideas) == 4
    assert all(isinstance(idea, QuickIdea) for idea in ideas)
    assert [idea.instrument_id for idea in ideas] == [
        "electric_bass_finger",
        "vibraphone",
        "electric_guitar_clean",
        "string_ensemble_1",
    ]


@pytest.mark.anyio
async def test_suggest_next_ideas_retries_without_response_format_and_reasoning_on_400() -> None:
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        if len(calls) == 1:
            assert "response_format" in body
            assert "reasoning" in body
            return httpx.Response(400, text="unsupported parameter: response_format")
        if len(calls) == 2:
            assert "response_format" not in body
            assert "reasoning" in body
            return httpx.Response(400, text="unsupported parameter: reasoning")
        assert "response_format" not in body
        assert "reasoning" not in body
        return httpx.Response(
            200,
            json={
                "model": "openrouter/free",
                "choices": [
                    {
                        "message": {
                            "content": (
                                "Here are two ideas:\n```json\n"
                                + json.dumps(
                                    {
                                        "ideas": [
                                            {
                                                "label": "Sub bass pulse",
                                                "instrument_id": "synth_bass_1",
                                                "prompt": "Driving 8th-note sub roots.",
                                            },
                                            {
                                                "label": "Hook lead",
                                                "instrument_id": "lead_2_sawtooth",
                                                "prompt": "Call-and-response synth hook.",
                                            },
                                        ]
                                    }
                                )
                                + "\n```"
                            )
                        }
                    }
                ],
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        ideas = await client.suggest_next_ideas(
            settings=LoopSettings(),
            existing_tracks=[],
            exclude_labels=[],
        )

    assert len(calls) == 3
    assert [idea.label for idea in ideas] == ["Sub bass pulse", "Hook lead"]


@pytest.mark.anyio
async def test_suggest_next_ideas_errors_on_missing_key_or_zero_valid_ideas() -> None:
    no_key = OpenRouterClient(config=OpenRouterConfig(api_key=""))
    with pytest.raises(MissingApiKeyError):
        await no_key.suggest_next_ideas(LoopSettings(), [], [])

    def bad_ideas_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "model": "openrouter/free",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "ideas": [
                                        {
                                            "label": "Bad",
                                            "instrument_id": "not_real",
                                            "prompt": "Nope",
                                        }
                                    ]
                                }
                            )
                        }
                    }
                ],
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(bad_ideas_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        with pytest.raises(GenerationParseError):
            await client.suggest_next_ideas(LoopSettings(), [], [])
