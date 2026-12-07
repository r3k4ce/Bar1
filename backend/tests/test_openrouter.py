import json
import logging
from typing import Any

import httpx
import pytest

from bar1_backend.catalog import DEFAULT_SUGGESTIONS_MODEL, INSTRUMENTS_BY_ID
from bar1_backend.genres import format_few_shot_example, get_genre
from bar1_backend.openrouter import (
    GenerationParseError,
    MissingApiKeyError,
    OpenRouterClient,
    OpenRouterConfig,
    OpenRouterRequestError,
    extract_json_object,
)
from bar1_backend.prompts import (
    EXTEND_SYSTEM_PROMPT,
    SYSTEM_PROMPT,
    build_extend_user_prompt,
    build_generate_user_prompt,
    build_refine_user_prompt,
    build_symbolic_plan_hint,
    resolve_refine_musical_role,
)
from bar1_backend.schemas import LoopSettings, NoteEvent, QuickIdea, TrackData, UsageStats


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


def test_openrouter_config_defaults_and_suggestions_fallback_env(monkeypatch) -> None:
    monkeypatch.delenv("OPENROUTER_DEFAULT_MODEL", raising=False)
    monkeypatch.delenv("OPENROUTER_SUGGESTIONS_MODEL", raising=False)
    monkeypatch.delenv("OPENROUTER_SUGGESTIONS_FALLBACK_MODEL", raising=False)

    cfg = OpenRouterConfig.from_env()
    assert cfg.default_model == "minimax/minimax-m3.1-flash"
    assert cfg.suggestions_model == "openrouter/free"
    assert cfg.suggestions_fallback_model == "deepseek/deepseek-v4.1-flash"

    monkeypatch.setenv("OPENROUTER_SUGGESTIONS_FALLBACK_MODEL", "custom/fallback")
    custom_cfg = OpenRouterConfig.from_env()
    assert custom_cfg.suggestions_fallback_model == "custom/fallback"


def _chat_completion_response(
    content: str | dict[str, Any],
    *,
    prompt_tokens: int = 100,
    completion_tokens: int = 40,
    cost: float | None = None,
) -> httpx.Response:
    usage: dict[str, Any] = {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
    }
    if cost is not None:
        usage["cost"] = cost
    text = content if isinstance(content, str) else json.dumps(content)
    return httpx.Response(
        200,
        json={
            "model": "deepseek/deepseek-v4.1-flash",
            "choices": [{"message": {"content": text}}],
            "usage": usage,
        },
    )


@pytest.mark.anyio
async def test_critic_clean_take_uses_zero_repairs() -> None:
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(json.loads(request.content))
        return _chat_completion_response(
            {
                "name": "Warm Rhodes",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Clean A minor 4-bar chord bed",
                "bars": {
                    "1": [["A3", 0.0, 2.0, 82]],
                    "2": [["F3", 0.0, 2.0, 80]],
                    "3": [["D4", 0.0, 2.0, 82]],
                    "4": [["E4", 0.0, 2.0, 84]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            prompt="warm chords",
            instrument_id="electric_piano_1",
            existing_tracks=[],
        )

    assert len(calls) == 1
    assert usage.critic_repaired is False
    assert usage.critic_clamped == 0
    assert [n.pitch for n in track.notes] == ["A3", "F3", "D4", "E4"]


@pytest.mark.anyio
async def test_critic_repairs_hard_violation_and_picks_higher_score() -> None:
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        if len(calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Bad Rhodes",
                    "instrument_id": "electric_piano_1",
                    "musical_summary": "Has out-of-range and wrong-key notes",
                    "bars": {
                        "1": [["C7", 0.0, 2.0, 82]],
                        "2": [["F#4", 0.0, 2.0, 80]],
                        "3": [["D4", 0.0, 2.0, 82]],
                        "4": [["E4", 0.0, 2.0, 84]],
                    },
                },
                prompt_tokens=150,
                completion_tokens=50,
            )
        return _chat_completion_response(
            {
                "name": "Clean Rhodes",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Repaired A minor chord bed",
                "bars": {
                    "1": [["A3", 0.0, 2.0, 82]],
                    "2": [["F3", 0.0, 2.0, 80]],
                    "3": [["D4", 0.0, 2.0, 82]],
                    "4": [["E4", 0.0, 2.0, 84]],
                },
            },
            prompt_tokens=200,
            completion_tokens=60,
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=120, bars=4),
            prompt="warm chords",
            instrument_id="electric_piano_1",
            existing_tracks=[],
        )

    assert len(calls) == 2
    repair_prompt = calls[1]["messages"][-1]["content"]
    assert "Bar 1" in repair_prompt
    assert "Bar 2" in repair_prompt
    assert "C7" in repair_prompt
    assert "F#4" in repair_prompt
    assert [n.pitch for n in track.notes] == ["A3", "F3", "D4", "E4"]
    assert usage.critic_repaired is True
    assert usage.critic_clamped == 0
    assert usage.prompt_tokens == 350
    assert usage.completion_tokens == 110


@pytest.mark.anyio
async def test_critic_clamps_remaining_violations_after_repair() -> None:
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        if len(calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Bass Take 1",
                    "instrument_id": "electric_bass_finger",
                    "musical_summary": "Two hard issues",
                    "bars": {
                        "1": [["A4", 0.0, 1.0, 86]],
                        "2": [["F#2", 0.0, 1.0, 84]],
                        "3": [["D2", 0.0, 1.0, 82]],
                        "4": [["E2", 0.0, 1.0, 85]],
                    },
                }
            )
        return _chat_completion_response(
            {
                "name": "Bass Take 2",
                "instrument_id": "electric_bass_finger",
                "musical_summary": "Fixed bar 2, bar 1 still high",
                "bars": {
                    "1": [["A4", 0.0, 1.0, 88]],
                    "2": [["F2", 0.0, 1.0, 84]],
                    "3": [["D2", 0.0, 1.0, 82]],
                    "4": [["E2", 0.0, 1.0, 85]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=120, bars=4),
            prompt="pocket bass",
            instrument_id="electric_bass_finger",
            existing_tracks=[],
        )

    assert len(calls) == 2
    assert usage.critic_repaired is True
    assert usage.critic_clamped == 1
    assert all(28 <= n.midi <= 55 for n in track.notes)
    assert [n.pitch for n in track.notes] == ["A2", "F2", "D2", "E2"]


@pytest.mark.anyio
async def test_shared_single_repair_budget_skips_second_llm_call_after_json_repair() -> None:
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        if len(calls) == 1:
            return _chat_completion_response('{"name": "Broken", "bars": {}}')
        return _chat_completion_response(
            {
                "name": "Recovered Bass",
                "instrument_id": "electric_bass_finger",
                "musical_summary": "Valid JSON with range and key errors",
                "bars": {
                    "1": [["A4", 0.0, 1.0, 86]],
                    "2": [["F#2", 0.0, 1.0, 84]],
                    "3": [["D2", 0.0, 1.0, 82]],
                    "4": [["E2", 0.0, 1.0, 85]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            prompt="bassline",
            instrument_id="electric_bass_finger",
            existing_tracks=[],
        )

    assert len(calls) == 2
    assert usage.critic_repaired is False
    assert usage.critic_clamped == 2
    assert all(28 <= n.midi <= 55 for n in track.notes)
    a_minor_pcs = {0, 2, 4, 5, 7, 9, 11}
    assert all((n.midi % 12) in a_minor_pcs for n in track.notes)
    assert track.notes[0].pitch == "A2"


@pytest.mark.anyio
async def test_critic_repair_fails_open_when_worse_or_unparseable() -> None:
    unparseable_calls: list[dict[str, Any]] = []

    def unparseable_handler(request: httpx.Request) -> httpx.Response:
        unparseable_calls.append(json.loads(request.content))
        if len(unparseable_calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Bass Original",
                    "instrument_id": "electric_bass_finger",
                    "musical_summary": "One range violation",
                    "bars": {
                        "1": [["A4", 0.0, 1.0, 86]],
                        "2": [["E2", 0.0, 1.0, 84]],
                    },
                }
            )
        return _chat_completion_response("not valid json {{{")

    async with httpx.AsyncClient(transport=httpx.MockTransport(unparseable_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            prompt="bassline",
            instrument_id="electric_bass_finger",
            existing_tracks=[],
        )

    assert len(unparseable_calls) == 2
    assert usage.critic_repaired is False
    assert usage.critic_clamped == 1
    assert [(n.pitch, n.start_beat) for n in track.notes] == [("A2", 0.0), ("E2", 4.0)]

    worse_calls: list[dict[str, Any]] = []

    def worse_handler(request: httpx.Request) -> httpx.Response:
        worse_calls.append(json.loads(request.content))
        if len(worse_calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Bass Original",
                    "instrument_id": "electric_bass_finger",
                    "musical_summary": "One range violation",
                    "bars": {
                        "1": [["A4", 0.0, 1.0, 86]],
                        "2": [["E2", 0.0, 1.0, 84]],
                    },
                }
            )
        return _chat_completion_response(
            {
                "name": "Bass Worse",
                "instrument_id": "electric_bass_finger",
                "musical_summary": "Multiple extra violations",
                "bars": {
                    "1": [["A4", 0.0, 1.0, 86], ["C5", 0.0, 1.0, 80]],
                    "2": [["F#2", 0.0, 1.0, 82]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(worse_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track_worse, usage_worse = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            prompt="bassline",
            instrument_id="electric_bass_finger",
            existing_tracks=[],
        )

    assert len(worse_calls) == 2
    assert usage_worse.critic_repaired is False
    assert usage_worse.critic_clamped == 1
    assert [(n.pitch, n.start_beat) for n in track_worse.notes] == [("A2", 0.0), ("E2", 4.0)]


@pytest.mark.anyio
async def test_extend_track_clamps_only_bars_5_to_8_preserving_bars_1_to_4() -> None:
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(json.loads(request.content))
        if len(calls) == 1:
            return _chat_completion_response(
                {
                    "musical_summary": "Extension take 1",
                    "bars": {
                        "5": [["C6", 0.0, 1.0, 88]],
                        "6": [["F#2", 0.0, 1.0, 84]],
                        "7": [["D2", 0.0, 1.0, 82]],
                        "8": [["E2", 0.0, 1.0, 85]],
                    },
                }
            )
        return _chat_completion_response(
            {
                "musical_summary": "Extension take 2",
                "bars": {
                    "5": [["C6", 0.0, 1.0, 88]],
                    "6": [["F2", 0.0, 1.0, 84]],
                    "7": [["D2", 0.0, 1.0, 82]],
                    "8": [["E2", 0.0, 1.0, 85]],
                },
            }
        )

    target = TrackData(
        id="bass-4",
        name="Bass",
        instrument_id="electric_bass_finger",
        bars=4,
        notes=[
            NoteEvent(midi=66, pitch="F#4", start_beat=0.0, duration_beats=1.0, velocity=86),
            NoteEvent(midi=45, pitch="A2", start_beat=4.0, duration_beats=1.0, velocity=84),
        ],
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
                chords=["Am", "F", "Dm", "E"],
            ),
            target_track=target,
            other_tracks=[],
        )

    assert len(calls) == 2
    assert usage.critic_repaired is True
    assert usage.critic_clamped == 1
    bars_1_to_4 = [(n.pitch, n.start_beat, n.midi) for n in extended.notes if n.start_beat < 16.0]
    bars_5_to_8 = [(n.pitch, n.start_beat, n.midi) for n in extended.notes if n.start_beat >= 16.0]
    assert bars_1_to_4 == [("F#4", 0.0, 66), ("A2", 4.0, 45)]
    assert bars_5_to_8 == [
        ("C3", 16.0, 48),
        ("F2", 20.0, 41),
        ("D2", 24.0, 38),
        ("E2", 28.0, 40),
    ]


@pytest.mark.anyio
async def test_implied_chord_inference_conditions_prompts_when_chords_blank() -> None:
    captured_prompts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        captured_prompts.append(body["messages"][-1]["content"])
        return _chat_completion_response(
            {
                "name": "Bass",
                "instrument_id": "electric_bass_finger",
                "musical_summary": "Clean bass",
                "bars": {
                    "1": [["D2", 0.0, 1.0, 84]],
                    "5": [["A2", 0.0, 1.0, 84]],
                },
            }
        )

    dm_track = TrackData(
        id="t-dm",
        name="Dm Comp",
        instrument_id="electric_piano_1",
        bars=4,
        notes=[
            NoteEvent(midi=50, pitch="D3", start_beat=0.0, duration_beats=2.0, velocity=82),
            NoteEvent(midi=53, pitch="F3", start_beat=0.0, duration_beats=2.0, velocity=80),
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=78),
        ],
    )
    am_target = TrackData(
        id="t-am",
        name="Am Target",
        instrument_id="electric_piano_1",
        bars=4,
        notes=[
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=82),
            NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=2.0, velocity=80),
            NoteEvent(midi=64, pitch="E4", start_beat=0.0, duration_beats=2.0, velocity=78),
        ],
    )
    settings = LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4, chords=[])

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        await client.generate_track(
            settings=settings,
            prompt="bassline",
            instrument_id="electric_bass_finger",
            existing_tracks=[dm_track],
        )
        await client.refine_track(
            settings=settings,
            target_track=am_target,
            refinement_prompt="add movement",
            other_tracks=[dm_track],
        )
        await client.refine_track(
            settings=settings,
            target_track=am_target,
            refinement_prompt="add movement",
            other_tracks=[],
        )
        await client.extend_track(
            settings=settings,
            target_track=am_target,
            other_tracks=[],
        )

    assert len(captured_prompts) == 4
    gen_prompt, refine_with_other, refine_no_other, extend_prompt = captured_prompts
    assert "Inferred 4-bar Chord Chart" in gen_prompt
    assert "Bar 1: Dm" in gen_prompt
    assert "Inferred 4-bar Chord Chart" in refine_with_other
    assert "Bar 1: Dm" in refine_with_other
    assert "Bar 1: Am" not in refine_with_other
    assert "Inferred " not in refine_no_other
    assert "Inferred 8-bar Chord Chart" in extend_prompt
    assert "Bar 1: Am" in extend_prompt
    assert "Bar 5: Am" in extend_prompt


@pytest.mark.anyio
async def test_critic_soft_only_skips_repair_and_hard_carries_soft_advisory() -> None:
    from bar1_backend.openrouter import _merge_usage
    from bar1_backend.schemas import UsageStats

    merged = _merge_usage(
        UsageStats(model="m1", prompt_tokens=10, critic_repaired=True, critic_clamped=1),
        UsageStats(model="m2", prompt_tokens=20, critic_repaired=False, critic_clamped=2),
    )
    assert merged.critic_repaired is True
    assert merged.critic_clamped == 3

    existing_rhodes = TrackData(
        id="t-existing",
        name="Existing Pad",
        instrument_id="pad_2_warm",
        bars=4,
        notes=[
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=80),
            NoteEvent(midi=60, pitch="C4", start_beat=4.0, duration_beats=2.0, velocity=80),
            NoteEvent(midi=62, pitch="D4", start_beat=8.0, duration_beats=2.0, velocity=80),
            NoteEvent(midi=64, pitch="E4", start_beat=12.0, duration_beats=2.0, velocity=80),
        ],
    )

    soft_only_calls: list[dict[str, Any]] = []

    def soft_only_handler(request: httpx.Request) -> httpx.Response:
        soft_only_calls.append(json.loads(request.content))
        return _chat_completion_response(
            {
                "name": "Masked Clean",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Overlaps existing pad register but in key and range",
                "bars": {
                    "1": [["A3", 0.0, 2.0, 82], ["A5", 2.5, 1.0, 78]],
                    "2": [["C4", 0.0, 2.0, 80], ["C5", 2.5, 1.0, 78]],
                    "3": [["D4", 0.0, 2.0, 82], ["E4", 0.5, 1.0, 76]],
                    "4": [["E4", 0.0, 2.0, 84], ["E5", 2.5, 1.0, 78]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(soft_only_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        _track, soft_usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            prompt="chords",
            instrument_id="electric_piano_1",
            existing_tracks=[existing_rhodes],
        )

    assert len(soft_only_calls) == 1
    assert soft_usage.critic_repaired is False
    assert soft_usage.critic_clamped == 0

    hard_plus_soft_calls: list[dict[str, Any]] = []

    def hard_plus_soft_handler(request: httpx.Request) -> httpx.Response:
        hard_plus_soft_calls.append(json.loads(request.content))
        if len(hard_plus_soft_calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Masked Plus Out Of Range",
                    "instrument_id": "electric_piano_1",
                    "musical_summary": "Masks existing pad and hits C7",
                    "bars": {
                        "1": [["A3", 0.0, 2.0, 82]],
                        "2": [["C4", 0.0, 2.0, 80]],
                        "3": [["D4", 0.0, 2.0, 82]],
                        "4": [["C7", 0.0, 2.0, 84]],
                    },
                }
            )
        return _chat_completion_response(
            {
                "name": "Unmasked Clean",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Higher register clean chords",
                "bars": {
                    "1": [["A4", 0.0, 2.0, 82]],
                    "2": [["C5", 0.0, 2.0, 80]],
                    "3": [["D5", 0.0, 2.0, 82]],
                    "4": [["E5", 0.0, 2.0, 84]],
                },
            }
        )

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(hard_plus_soft_handler)
    ) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        _track2, hard_usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            prompt="chords",
            instrument_id="electric_piano_1",
            existing_tracks=[existing_rhodes],
        )

    assert len(hard_plus_soft_calls) == 2
    repair_msg = hard_plus_soft_calls[1]["messages"][-1]["content"]
    assert "Existing Pad" in repair_msg
    assert "Bar 4" in repair_msg
    assert hard_usage.critic_repaired is True


@pytest.mark.anyio
async def test_critic_repair_fails_open_on_request_error(
    caplog: pytest.LogCaptureFixture,
) -> None:
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(json.loads(request.content))
        if len(calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Bass Original",
                    "instrument_id": "electric_bass_finger",
                    "musical_summary": "One range violation",
                    "bars": {
                        "1": [["A4", 0.0, 1.0, 86]],
                        "2": [["E2", 0.0, 1.0, 84]],
                    },
                },
                prompt_tokens=150,
                completion_tokens=50,
                cost=0.0001,
            )
        return httpx.Response(502, text="bad gateway")

    caplog.set_level(logging.WARNING, logger="bar1_backend.openrouter")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            prompt="bassline",
            instrument_id="electric_bass_finger",
            existing_tracks=[],
        )

    assert len(calls) == 2
    assert usage.critic_repaired is False
    assert usage.critic_clamped == 1
    assert usage.prompt_tokens == 150
    assert usage.completion_tokens == 50
    assert usage.cost_usd == pytest.approx(0.0001)
    assert [(n.pitch, n.start_beat) for n in track.notes] == [("A2", 0.0), ("E2", 4.0)]
    assert any(record.levelno == logging.WARNING for record in caplog.records)


@pytest.mark.anyio
async def test_implied_chord_inference_ignores_stale_bars_5_to_8_when_loop_bars_4() -> None:
    captured_prompts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        captured_prompts.append(body["messages"][-1]["content"])
        return _chat_completion_response(
            {
                "name": "Bass",
                "instrument_id": "electric_bass_finger",
                "musical_summary": "Clean Dm bass",
                "bars": {
                    "1": [["D2", 0.0, 1.0, 84]],
                },
            }
        )

    dm_track = TrackData(
        id="t-dm",
        name="Dm Comp",
        instrument_id="electric_piano_1",
        bars=4,
        notes=[
            NoteEvent(midi=50, pitch="D3", start_beat=0.0, duration_beats=2.0, velocity=82),
            NoteEvent(midi=53, pitch="F3", start_beat=0.0, duration_beats=2.0, velocity=80),
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=78),
        ],
    )
    settings = LoopSettings(
        key_root="A",
        key_mode="minor",
        bpm=110,
        bars=4,
        chords=["", "", "", "", "Cm", "Ab", "Eb", "Bb"],
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        await client.generate_track(
            settings=settings,
            prompt="bassline",
            instrument_id="electric_bass_finger",
            existing_tracks=[dm_track],
        )

    assert len(captured_prompts) == 1
    assert "Inferred 4-bar Chord Chart" in captured_prompts[0]
    assert "Bar 1: Dm" in captured_prompts[0]
    assert "Cm" not in captured_prompts[0]


@pytest.mark.anyio
async def test_generate_track_injects_avoid_rules_role_focus_and_arp_few_shot() -> None:
    captured_bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_bodies.append(json.loads(request.content))
        return _chat_completion_response(
            {
                "name": "Euphoric Arp",
                "instrument_id": "lead_2_sawtooth",
                "musical_summary": "Driving 16th D minor trance arp",
                "bars": {
                    "1": [["D4", 0.0, 0.25, 86], ["A4", 0.5, 0.25, 82], ["F5", 1.0, 0.25, 90]],
                    "2": [["D4", 0.0, 0.25, 86], ["A4", 0.5, 0.25, 82], ["F5", 1.0, 0.25, 90]],
                    "3": [["Bb4", 0.0, 0.25, 88], ["F5", 0.5, 0.25, 84], ["D5", 1.0, 0.25, 90]],
                    "4": [["C5", 0.0, 0.25, 86], ["G5", 0.5, 0.25, 84], ["E5", 1.0, 0.25, 88]],
                },
            }
        )

    genre = get_genre("classic_trance")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        await client.generate_track(
            settings=LoopSettings(key_root="D", key_mode="minor", bpm=138, bars=4),
            prompt="Driving 16th arp",
            instrument_id=None,
            existing_tracks=[],
            jev_role=None,
            genre=genre,
        )

    assert len(captured_bodies) == 1
    user_msg = captured_bodies[0]["messages"][-1]["content"]
    assert "Avoid:" in user_msg
    assert genre.avoid_rules in user_msg
    assert "Role focus (arp):" in user_msg
    assert "lead_2_sawtooth" in user_msg
    assert format_few_shot_example(genre, target_key_root="D", role="arp") in user_msg
    assert format_few_shot_example(genre, target_key_root="D", role="chords") not in user_msg


@pytest.mark.anyio
async def test_refine_and_extend_resolve_role_and_inject_avoid_rules_and_role_focus() -> None:
    captured_prompts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        captured_prompts.append(body["messages"][-1]["content"])
        if len(captured_prompts) in (1, 3):
            return _chat_completion_response(
                {
                    "name": "Trance Bass",
                    "instrument_id": "synth_bass_1",
                    "musical_summary": "Rolling D minor off-beat octave bass",
                    "bars": {
                        "1": [["D2", 0.5, 0.25, 102], ["D3", 1.5, 0.25, 96]],
                        "2": [["Bb1", 0.5, 0.25, 102], ["Bb2", 1.5, 0.25, 96]],
                        "3": [["F2", 0.5, 0.25, 100], ["F3", 1.5, 0.25, 94]],
                        "4": [["C2", 0.5, 0.25, 100], ["A2", 1.5, 0.25, 94]],
                    },
                }
            )
        return _chat_completion_response(
            {
                "musical_summary": "8-bar euphoric arp extension",
                "bars": {
                    "5": [["D4", 0.0, 0.25, 88], ["A4", 0.5, 0.25, 84]],
                    "6": [["Bb4", 0.0, 0.25, 88], ["F5", 0.5, 0.25, 86]],
                    "7": [["F4", 0.0, 0.25, 86], ["C5", 0.5, 0.25, 84]],
                    "8": [["C5", 0.0, 0.25, 90], ["A4", 3.0, 0.25, 86]],
                },
            }
        )

    genre = get_genre("classic_trance")
    settings = LoopSettings(key_root="D", key_mode="minor", bpm=138, bars=4, genre="classic_trance")
    bass_track = TrackData(
        id="t-bass",
        name="Trance Bass",
        instrument_id="synth_bass_1",
        prompt="Rolling bass",
        bars=4,
        notes=[NoteEvent(midi=38, pitch="D2", start_beat=0.5, duration_beats=0.25, velocity=98)],
    )
    arp_track = TrackData(
        id="t-arp",
        name="Trance Arp",
        instrument_id="pizzicato_strings",
        prompt="Euphoric 16th arp sequence",
        bars=4,
        notes=[NoteEvent(midi=62, pitch="D4", start_beat=0.0, duration_beats=0.25, velocity=86)],
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        await client.refine_track(
            settings=settings,
            target_track=bass_track,
            refinement_prompt="make the octave gallop punchier",
            other_tracks=[],
            genre=genre,
        )
        await client.extend_track(
            settings=settings,
            target_track=arp_track,
            other_tracks=[],
            genre=genre,
        )
        chords_track = TrackData(
            id="t-chords",
            name="Warm Keys",
            instrument_id="electric_piano_1",
            prompt="Euphoric minor chords",
            bars=4,
            notes=[NoteEvent(midi=62, pitch="D4", start_beat=0.0, duration_beats=2.0, velocity=80)],
        )
        await client.refine_track(
            settings=settings,
            target_track=chords_track,
            refinement_prompt="make it tighter",
            other_tracks=[],
            instrument_id="synth_bass_1",
            genre=genre,
        )

    assert len(captured_prompts) == 3
    refine_prompt, extend_prompt, switched_inst_prompt = captured_prompts
    assert "Avoid:" in refine_prompt
    assert genre.avoid_rules in refine_prompt
    assert "Role focus (bass):" in refine_prompt
    assert format_few_shot_example(genre, target_key_root="D", role="bass") in refine_prompt

    assert "Avoid:" in extend_prompt
    assert genre.avoid_rules in extend_prompt
    assert "Role focus (arp):" in extend_prompt
    assert format_few_shot_example(genre, target_key_root="D", role="arp") in extend_prompt

    assert "Role focus (bass):" in switched_inst_prompt


@pytest.mark.anyio
async def test_suggest_next_ideas_injects_genre_description_missing_roles_and_instruments() -> None:
    captured_bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_bodies.append(json.loads(request.content))
        return _chat_completion_response(
            {
                "ideas": [
                    {
                        "label": "Supersaw chords",
                        "instrument_id": "string_ensemble_1",
                        "prompt": "Sustained minor add9 swells across bars 1-4.",
                    },
                    {
                        "label": "16th gated arp",
                        "instrument_id": "lead_2_sawtooth",
                        "prompt": "Driving 16th-note trance arpeggio.",
                    },
                ]
            }
        )

    genre = get_genre("classic_trance")
    existing_bass = TrackData(
        id="t-bass",
        name="Trance Bass",
        instrument_id="synth_bass_1",
        prompt="Rolling 16th bass",
        musical_summary="Off-beat octave sub bass",
        notes=[NoteEvent(midi=38, pitch="D2", start_beat=0.5, duration_beats=0.25, velocity=98)],
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        await client.suggest_next_ideas(
            settings=LoopSettings(
                key_root="D", key_mode="minor", bpm=138, bars=4, genre="classic_trance"
            ),
            existing_tracks=[existing_bass],
        )

    assert len(captured_bodies) == 1
    user_msg = captured_bodies[0]["messages"][-1]["content"]
    assert genre.description in user_msg
    missing_lines = [line for line in user_msg.splitlines() if "Missing roles" in line]
    assert len(missing_lines) == 1
    missing_line = missing_lines[0]
    assert "bass (" not in missing_line
    for missing_role in ("chords", "melody", "arp", "pad"):
        assert missing_role in missing_line
        for inst_id in genre.role_recipes[missing_role].preferred_instruments:
            assert inst_id in missing_line

    # When all 5 core roles exist, suggest counter_melody
    full_core = [
        existing_bass,
        TrackData(
            id="t-chords",
            name="Chords",
            instrument_id="string_ensemble_1",
            prompt="Chords",
            notes=[],
        ),
        TrackData(
            id="t-melody",
            name="Lead",
            instrument_id="lead_2_sawtooth",
            prompt="Lead melody",
            notes=[],
        ),
        TrackData(
            id="t-arp", name="Arp", instrument_id="pizzicato_strings", prompt="16th arp", notes=[]
        ),
        TrackData(id="t-pad", name="Pad", instrument_id="pad_2_warm", prompt="Warm pad", notes=[]),
    ]
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        await client.suggest_next_ideas(
            settings=LoopSettings(
                key_root="D", key_mode="minor", bpm=138, bars=4, genre="classic_trance"
            ),
            existing_tracks=full_core,
        )

    full_user_msg = captured_bodies[1]["messages"][-1]["content"]
    assert "counter_melody" in full_user_msg


@pytest.mark.anyio
async def test_refine_track_switching_to_unspecialized_instrument_clears_prior_role_focus() -> None:
    captured_prompts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        captured_prompts.append(body["messages"][-1]["content"])
        return _chat_completion_response(
            {
                "name": "Warm Rhodes",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Soft D minor Rhodes figure",
                "bars": {
                    "1": [["D4", 0.0, 2.0, 74]],
                    "2": [["F4", 0.0, 2.0, 72]],
                    "3": [["G4", 0.0, 2.0, 74]],
                    "4": [["A4", 0.0, 2.0, 76]],
                },
            }
        )

    genre = get_genre("classic_trance")
    settings = LoopSettings(key_root="D", key_mode="minor", bpm=138, bars=4, genre="classic_trance")
    bass_track = TrackData(
        id="t-bass",
        name="Trance Bass",
        instrument_id="synth_bass_1",
        prompt="Rolling bass",
        bars=4,
        notes=[NoteEvent(midi=38, pitch="D2", start_beat=0.5, duration_beats=0.25, velocity=98)],
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        await client.refine_track(
            settings=settings,
            target_track=bass_track,
            refinement_prompt="softer Rhodes tone",
            other_tracks=[],
            instrument_id="electric_piano_1",
            genre=genre,
        )

    assert len(captured_prompts) == 1
    captured_prompt = captured_prompts[0]
    assert "Avoid:" in captured_prompt
    assert "Role focus (bass)" not in captured_prompt
    assert format_few_shot_example(genre, target_key_root="D", role="bass") not in captured_prompt

    direct_prompt = build_refine_user_prompt(
        settings=settings,
        target_track=bass_track,
        refinement_prompt="softer Rhodes tone",
        other_tracks=[],
        instrument=INSTRUMENTS_BY_ID["electric_piano_1"],
        genre=genre,
    )
    assert "Role focus (bass)" not in direct_prompt


@pytest.mark.anyio
async def test_refine_track_companion_bass_clause_on_rhodes_does_not_clamp_chords() -> None:
    captured_bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_bodies.append(json.loads(request.content))
        return _chat_completion_response(
            {
                "name": "Warm Rhodes",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Open D minor Rhodes chord voicings",
                "bars": {
                    "1": [["D4", 0.0, 2.0, 82], ["F4", 0.0, 2.0, 80], ["A4", 0.0, 2.0, 78]],
                    "2": [["Bb3", 0.0, 2.0, 82], ["D4", 0.0, 2.0, 80], ["F4", 0.0, 2.0, 78]],
                    "3": [["F4", 0.0, 2.0, 82], ["A4", 0.0, 2.0, 80], ["C5", 0.0, 2.0, 78]],
                    "4": [["C4", 0.0, 2.0, 82], ["E4", 0.0, 2.0, 80], ["G4", 0.0, 2.0, 78]],
                },
            }
        )

    genre = get_genre("classic_trance")
    settings = LoopSettings(
        key_root="D",
        key_mode="minor",
        bpm=138,
        bars=4,
        genre="classic_trance",
        chords=["Dm", "Bb", "F", "C"],
    )
    rhodes_track = TrackData(
        id="t-rhodes",
        name="Warm Rhodes",
        instrument_id="electric_piano_1",
        prompt="Warm Rhodes chords leaving room for the bass",
        bars=4,
        notes=[
            NoteEvent(midi=62, pitch="D4", start_beat=0.0, duration_beats=2.0, velocity=82),
            NoteEvent(midi=65, pitch="F4", start_beat=0.0, duration_beats=2.0, velocity=80),
            NoteEvent(midi=69, pitch="A4", start_beat=0.0, duration_beats=2.0, velocity=78),
        ],
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        refined, usage = await client.refine_track(
            settings=settings,
            target_track=rhodes_track,
            refinement_prompt="lift the top notes in bar 4",
            other_tracks=[],
            genre=genre,
        )

    assert len(captured_bodies) == 1
    user_msg = captured_bodies[0]["messages"][-1]["content"]
    assert "Role focus (chords):" in user_msg
    assert "Role focus (bass):" not in user_msg
    assert usage.critic_repaired is False
    assert usage.critic_clamped == 0
    assert len(refined.notes) == 12


@pytest.mark.anyio
async def test_refine_and_extend_preserve_persisted_melody_role_on_pad_without_keywords() -> None:
    melody_on_pad = TrackData(
        id="t-mel-pad",
        name="Floating Synth",
        instrument_id="pad_2_warm",
        prompt="floating nocturnal line",
        musical_summary="Singing D minor top figure",
        role="melody",
        bars=4,
        notes=[
            NoteEvent(midi=62, pitch="D4", start_beat=0.0, duration_beats=1.0, velocity=86),
            NoteEvent(midi=65, pitch="F4", start_beat=1.0, duration_beats=1.0, velocity=84),
            NoteEvent(midi=64, pitch="E4", start_beat=2.0, duration_beats=1.0, velocity=82),
            NoteEvent(midi=62, pitch="D4", start_beat=3.0, duration_beats=1.0, velocity=80),
        ],
    )
    counter_on_bass = TrackData(
        id="t-cm-bass",
        name="Nocturnal Bass",
        instrument_id="electric_bass_finger",
        prompt="warm nocturnal figure",
        musical_summary="Lyrical counter line",
        role="counter_melody",
        bars=4,
        notes=[
            NoteEvent(midi=45, pitch="A2", start_beat=0.0, duration_beats=1.0, velocity=84),
            NoteEvent(midi=48, pitch="C3", start_beat=1.0, duration_beats=1.0, velocity=82),
        ],
    )
    pad_inst = INSTRUMENTS_BY_ID["pad_2_warm"]
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    rhodes_inst = INSTRUMENTS_BY_ID["electric_piano_1"]
    genre = get_genre("classic_trance")
    settings = LoopSettings(
        key_root="D",
        key_mode="minor",
        bpm=138,
        bars=4,
        genre="classic_trance",
        chords=["Dm", "Bb", "F", "C"],
    )

    reharmonize_prompt = "Re-harmonize this part to fit the updated harmonic changes in D minor"

    assert (
        resolve_refine_musical_role(
            reharmonize_prompt,
            melody_on_pad,
            pad_inst,
            requested_instrument_id=None,
        )
        == "melody"
    )
    assert (
        resolve_refine_musical_role(
            reharmonize_prompt,
            counter_on_bass,
            bass_inst,
            requested_instrument_id=None,
        )
        == "counter_melody"
    )
    assert (
        resolve_refine_musical_role(
            reharmonize_prompt,
            melody_on_pad,
            pad_inst,
            requested_instrument_id="pad_2_warm",
        )
        == "melody"
    )
    assert (
        resolve_refine_musical_role(
            "softer Rhodes tone",
            melody_on_pad,
            rhodes_inst,
            requested_instrument_id="electric_piano_1",
        )
        is None
    )
    assert (
        resolve_refine_musical_role(
            "turn into a warm pad bed",
            melody_on_pad,
            pad_inst,
            requested_instrument_id=None,
        )
        == "pad"
    )

    direct_refine_prompt = build_refine_user_prompt(
        settings=settings,
        target_track=melody_on_pad,
        refinement_prompt=reharmonize_prompt,
        other_tracks=[],
        instrument=pad_inst,
        genre=genre,
    )
    assert "Role focus (melody):" in direct_refine_prompt
    assert "Melody blueprint option (melody):" in direct_refine_prompt
    assert '"symbolic"' not in direct_refine_prompt
    assert "Role focus (pad):" not in direct_refine_prompt

    direct_extend_prompt = build_extend_user_prompt(
        settings=settings,
        target_track=melody_on_pad,
        other_tracks=[],
        instrument=pad_inst,
        genre=genre,
    )
    assert "Role focus (melody):" in direct_extend_prompt
    assert "Role focus (pad):" not in direct_extend_prompt

    refine_bodies: list[dict[str, Any]] = []
    extend_bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        user_msg = body["messages"][-1]["content"]
        if "Extend" in body["messages"][0]["content"] or "bars '5'..'8'" in user_msg:
            extend_bodies.append(body)
            return _chat_completion_response(
                {
                    "musical_summary": "A-A' singing D minor line",
                    "bars": {
                        "5": [["D4", 0.0, 0.75, 92], ["E4", 0.75, 0.5, 84], ["F4", 1.5, 1.0, 96]],
                        "6": [["Bb3", 0.0, 0.75, 90], ["D4", 1.0, 0.5, 86], ["F4", 2.0, 1.25, 98]],
                        "7": [["A3", 0.0, 0.5, 94], ["C4", 0.5, 0.5, 84], ["F4", 1.5, 1.0, 88]],
                        "8": [["G3", 0.0, 1.0, 92], ["E4", 1.0, 0.5, 82], ["C4", 2.0, 1.5, 78]],
                    },
                }
            )
        refine_bodies.append(body)
        return _chat_completion_response(
            {
                "name": "Floating Synth",
                "instrument_id": "pad_2_warm",
                "musical_summary": "Re-harmonized D minor melody",
                "bars": {
                    "1": [["D4", 0.0, 0.75, 92], ["E4", 0.75, 0.5, 84], ["F4", 1.5, 1.0, 96]],
                    "2": [["Bb3", 0.0, 0.75, 90], ["D4", 1.0, 0.5, 86], ["F4", 2.0, 1.25, 98]],
                    "3": [["A3", 0.0, 0.5, 94], ["C4", 0.5, 0.5, 84], ["F4", 1.5, 1.0, 88]],
                    "4": [["G3", 0.0, 1.0, 92], ["E4", 1.0, 0.5, 82], ["C4", 2.0, 1.5, 78]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(
                api_key="sk-test",
                melody_best_of_n=3,
                melody_reasoning_effort="low",
            ),
            http_client=http_client,
        )
        _refined, refine_usage = await client.refine_track(
            settings=settings,
            target_track=melody_on_pad,
            refinement_prompt=reharmonize_prompt,
            other_tracks=[],
            genre=genre,
        )
        _extended, extend_usage = await client.extend_track(
            settings=settings,
            target_track=melody_on_pad,
            other_tracks=[],
            genre=genre,
        )

    assert len(refine_bodies) == 1
    refine_msg = refine_bodies[0]["messages"][-1]["content"]
    assert "Role focus (melody):" in refine_msg
    assert '"melody_blueprint"' in refine_msg
    assert '"symbolic"' not in refine_msg
    assert "Role focus (pad):" not in refine_msg
    assert refine_bodies[0]["reasoning"]["effort"] == "low"
    assert refine_usage.reasoning_effort == "low"

    assert len(extend_bodies) == 3
    extend_msg = extend_bodies[0]["messages"][-1]["content"]
    assert "Role focus (melody):" in extend_msg
    assert "Role focus (pad):" not in extend_msg
    assert extend_bodies[0]["reasoning"]["effort"] == "low"
    assert extend_usage.best_of_n == 3
    assert extend_usage.reasoning_effort == "low"


def test_build_generate_and_refine_prompts_include_symbolic_hint_only_for_symbolic_roles() -> None:
    assert '"symbolic"' not in SYSTEM_PROMPT
    assert '"symbolic"' not in EXTEND_SYSTEM_PROMPT

    settings = LoopSettings(key_root="D", key_mode="minor", bpm=138, bars=4, genre="classic_trance")
    genre = get_genre("classic_trance")
    inst_by_role = {
        "chords": INSTRUMENTS_BY_ID["electric_piano_1"],
        "pad": INSTRUMENTS_BY_ID["pad_2_warm"],
        "bass": INSTRUMENTS_BY_ID["synth_bass_1"],
        "arp": INSTRUMENTS_BY_ID["lead_2_sawtooth"],
        "melody": INSTRUMENTS_BY_ID["lead_2_sawtooth"],
        "counter_melody": INSTRUMENTS_BY_ID["string_ensemble_1"],
        None: INSTRUMENTS_BY_ID["acoustic_grand_piano"],
    }
    target_track = TrackData(
        id="t-ref",
        name="Layer",
        instrument_id="electric_piano_1",
        bars=4,
        notes=[NoteEvent(midi=62, pitch="D4", start_beat=0.0, duration_beats=2.0, velocity=80)],
    )

    for role in ("chords", "pad", "bass", "arp"):
        gen_hint = build_symbolic_plan_hint(role, "generate")
        refine_hint = build_symbolic_plan_hint(role, "refine")
        assert '"symbolic"' in gen_hint
        assert f'"engine": "{role}"' in gen_hint
        assert '"bars"' in refine_hint
        assert "targeted" in refine_hint.lower()

        gen_prompt = build_generate_user_prompt(
            settings=settings,
            prompt=f"Write a {role} part",
            instrument=inst_by_role[role],
            existing_tracks=[],
            genre=genre,
            resolved_role=role,
        )
        refine_prompt = build_refine_user_prompt(
            settings=settings,
            target_track=target_track,
            refinement_prompt=f"Update {role}",
            other_tracks=[],
            instrument=inst_by_role[role],
            genre=genre,
            resolved_role=role,
        )
        assert '"symbolic"' in gen_prompt
        assert '"symbolic"' in refine_prompt
        assert '"bars"' in refine_prompt

    assert "voicing" in build_symbolic_plan_hint("chords", "generate")
    assert "rhythm" in build_symbolic_plan_hint("bass", "generate")
    assert "arp_pattern" in build_symbolic_plan_hint("arp", "generate")
    assert "arp_rate" in build_symbolic_plan_hint("arp", "generate")
    assert "octaves" in build_symbolic_plan_hint("arp", "generate")
    assert "gate" in build_symbolic_plan_hint("arp", "generate")

    for non_symbolic in ("melody", "counter_melody", None):
        assert build_symbolic_plan_hint(non_symbolic, "generate") == ""
        assert build_symbolic_plan_hint(non_symbolic, "refine") == ""
        gen_prompt = build_generate_user_prompt(
            settings=settings,
            prompt="Expressive lead line",
            instrument=inst_by_role[non_symbolic],
            existing_tracks=[],
            genre=genre,
            resolved_role=non_symbolic,
        )
        refine_prompt = build_refine_user_prompt(
            settings=settings,
            target_track=target_track,
            refinement_prompt="Smooth out bar 4",
            other_tracks=[],
            instrument=inst_by_role[non_symbolic],
            genre=genre,
            resolved_role=non_symbolic,
        )
        assert '"symbolic"' not in gen_prompt
        assert '"symbolic"' not in refine_prompt

    extend_prompt = build_extend_user_prompt(
        settings=settings,
        target_track=target_track,
        other_tracks=[],
        instrument=INSTRUMENTS_BY_ID["electric_piano_1"],
        genre=genre,
        resolved_role="chords",
    )
    assert '"symbolic"' not in extend_prompt


@pytest.mark.anyio
async def test_generate_track_compiles_valid_symbolic_directive_and_sets_usage() -> None:
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(json.loads(request.content))
        return _chat_completion_response(
            {
                "name": "Trance Roll",
                "instrument_id": "synth_bass_1",
                "musical_summary": "Rolling 16th bass",
                "symbolic": {
                    "engine": "bass",
                    "rhythm": "rolling_16th",
                    "velocity": 92,
                },
            },
            prompt_tokens=140,
            completion_tokens=32,
        )

    genre = get_genre("classic_trance")
    settings = LoopSettings(key_root="D", key_mode="minor", bpm=138, bars=4, genre="classic_trance")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=settings,
            prompt="Rolling 16th trance bassline",
            instrument_id="synth_bass_1",
            existing_tracks=[],
            genre=genre,
        )

    assert len(calls) == 1
    assert track.name == "Trance Roll"
    assert track.instrument_id == "synth_bass_1"
    assert track.notes
    assert all(abs((n.start_beat % 4.0) - 0.0) > 1e-6 for n in track.notes)
    assert all(24 <= n.midi <= 55 for n in track.notes)  # synth_bass_1 C1-G3
    assert usage.symbolic_engine == "bass"
    assert usage.critic_repaired is False
    assert usage.critic_clamped == 0


@pytest.mark.anyio
async def test_symbolic_chord_precedence_prefers_explicit_then_inferred_then_directive() -> None:
    def make_handler(payload: dict[str, Any]) -> Any:
        def handler(_request: httpx.Request) -> httpx.Response:
            return _chat_completion_response(payload)

        return handler

    # 1. Explicit settings.chords overrides symbolic.chords
    explicit_payload = {
        "name": "Explicit Chords",
        "instrument_id": "electric_piano_1",
        "musical_summary": "Chords",
        "symbolic": {
            "engine": "chords",
            "voicing": "close",
            "rhythm": "sustained",
            "chords": ["Am", "F", "C", "G"],
        },
    }
    explicit_settings = LoopSettings(
        key_root="F",
        key_mode="major",
        bpm=110,
        bars=4,
        chords=["Dm7", "Gm7", "C7", "Fmaj7"],
    )
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(make_handler(explicit_payload))
    ) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        explicit_track, explicit_usage = await client.generate_track(
            settings=explicit_settings,
            prompt="warm Rhodes chords",
            instrument_id="electric_piano_1",
            existing_tracks=[],
        )

    assert explicit_usage.symbolic_engine == "chords"
    bar1_pcs = {n.midi % 12 for n in explicit_track.notes if 0.0 <= n.start_beat < 4.0}
    bar2_pcs = {n.midi % 12 for n in explicit_track.notes if 4.0 <= n.start_beat < 8.0}
    bar4_downbeat_pcs = {n.midi % 12 for n in explicit_track.notes if n.start_beat == 12.0}
    assert bar1_pcs <= {2, 5, 9, 0}  # Dm7
    assert bar2_pcs <= {7, 10, 2, 5}  # Gm7 (contains Bb=10, not Fmaj)
    assert 10 in bar2_pcs
    assert bar4_downbeat_pcs <= {5, 9, 0, 4}  # Fmaj7 (not G major)
    assert 5 in bar4_downbeat_pcs

    # 2. Inferred chords from existing_tracks override symbolic.chords when settings.chords blank
    dm_existing = TrackData(
        id="t-dm",
        name="Dm Keys",
        instrument_id="electric_piano_1",
        bars=4,
        notes=[
            NoteEvent(midi=50, pitch="D3", start_beat=bar * 4.0, duration_beats=2.0, velocity=82)
            for bar in range(4)
        ]
        + [
            NoteEvent(midi=53, pitch="F3", start_beat=bar * 4.0, duration_beats=2.0, velocity=80)
            for bar in range(4)
        ]
        + [
            NoteEvent(midi=57, pitch="A3", start_beat=bar * 4.0, duration_beats=2.0, velocity=78)
            for bar in range(4)
        ],
    )
    inferred_payload = {
        "name": "Inferred Lock Bass",
        "instrument_id": "electric_bass_finger",
        "musical_summary": "Walking bass",
        "symbolic": {
            "engine": "bass",
            "rhythm": "walking_quarter",
            "chords": ["E", "B", "F#", "C#"],
        },
    }
    inferred_settings = LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4, chords=[])
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(make_handler(inferred_payload))
    ) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        inferred_track, inferred_usage = await client.generate_track(
            settings=inferred_settings,
            prompt="walking bassline",
            instrument_id="electric_bass_finger",
            existing_tracks=[dm_existing],
        )

    assert inferred_usage.symbolic_engine == "bass"
    bar1_bass = [n for n in inferred_track.notes if 0.0 <= n.start_beat < 4.0]
    assert bar1_bass[0].midi % 12 == 2  # D root from inferred Dm, NOT E (4) from symbolic.chords

    # 3. Empty settings.chords and existing_tracks uses valid symbolic.chords
    directive_payload = {
        "name": "Directive Chords",
        "instrument_id": "electric_piano_1",
        "musical_summary": "Em7-Am7-D7-Gmaj7",
        "symbolic": {
            "engine": "chords",
            "voicing": "close",
            "rhythm": "sustained",
            "chords": ["Em7", "Am7", "D7", "Gmaj7"],
        },
    }
    open_settings = LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4, chords=[])
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(make_handler(directive_payload))
    ) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        directive_track, directive_usage = await client.generate_track(
            settings=open_settings,
            prompt="jazz chords",
            instrument_id="electric_piano_1",
            existing_tracks=[],
        )

    assert directive_usage.symbolic_engine == "chords"
    assert directive_usage.critic_repaired is False
    assert directive_usage.critic_clamped == 0
    d_bar1 = {n.midi % 12 for n in directive_track.notes if 0.0 <= n.start_beat < 4.0}
    d_bar2 = {n.midi % 12 for n in directive_track.notes if 4.0 <= n.start_beat < 8.0}
    d_bar3 = {n.midi % 12 for n in directive_track.notes if 8.0 <= n.start_beat < 12.0}
    d_bar4 = {n.midi % 12 for n in directive_track.notes if n.start_beat == 12.0}
    assert d_bar1 <= {4, 7, 11, 2}  # Em7
    assert d_bar2 <= {9, 0, 4, 7}  # Am7
    assert d_bar3 <= {2, 6, 9, 0}  # D7 (preserves F#=6)
    assert 6 in d_bar3
    assert d_bar4 <= {7, 11, 2, 6}  # Gmaj7
    assert 7 in d_bar4


@pytest.mark.anyio
async def test_invalid_symbolic_engine_falls_back_to_bars_and_repair_clears_symbolic_engine() -> (
    None
):
    from bar1_backend.openrouter import _merge_usage

    merged_with_engine = _merge_usage(
        UsageStats(model="m1", prompt_tokens=10, symbolic_engine="chords"),
        UsageStats(model="m2", prompt_tokens=20, symbolic_engine="bass"),
    )
    assert merged_with_engine.symbolic_engine == "bass"

    merged_cleared = _merge_usage(
        UsageStats(model="m1", prompt_tokens=10, symbolic_engine="chords"),
        UsageStats(model="m2", prompt_tokens=20, symbolic_engine=None),
    )
    assert merged_cleared.symbolic_engine is None

    # 1. Invalid symbolic.engine with valid bars falls back to bars and clears symbolic_engine
    fallback_calls: list[dict[str, Any]] = []

    def fallback_handler(request: httpx.Request) -> httpx.Response:
        fallback_calls.append(json.loads(request.content))
        return _chat_completion_response(
            {
                "name": "X",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Fallback bars",
                "symbolic": {"engine": "invalid_engine"},
                "bars": {
                    "1": [["A3", 0.0, 2.0, 82]],
                    "2": [["F3", 0.0, 2.0, 80]],
                    "3": [["D4", 0.0, 2.0, 82]],
                    "4": [["E4", 0.0, 2.0, 84]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(fallback_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        fallback_track, fallback_usage = await client.generate_track(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
            prompt="warm chords",
            instrument_id="electric_piano_1",
            existing_tracks=[],
        )

    assert len(fallback_calls) == 1
    assert fallback_usage.symbolic_engine is None
    assert [n.pitch for n in fallback_track.notes] == ["A3", "F3", "D4", "E4"]

    # 2. Invalid symbolic + missing bars raises GenerationParseError -> triggers 1-shot JSON repair
    json_repair_calls: list[dict[str, Any]] = []

    def json_repair_handler(request: httpx.Request) -> httpx.Response:
        json_repair_calls.append(json.loads(request.content))
        if len(json_repair_calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Broken",
                    "instrument_id": "electric_piano_1",
                    "symbolic": {"engine": "invalid_engine"},
                }
            )
        return _chat_completion_response(
            {
                "name": "Still Broken",
                "instrument_id": "electric_piano_1",
                "symbolic": {"engine": "invalid_engine"},
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(json_repair_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        with pytest.raises(GenerationParseError):
            await client.generate_track(
                settings=LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4),
                prompt="warm chords",
                instrument_id="electric_piano_1",
                existing_tracks=[],
            )
    assert len(json_repair_calls) == 2

    # 3. Initial symbolic with hard violation (polyphonic chords on bass) -> repaired to bars
    sym_to_bars_calls: list[dict[str, Any]] = []

    def sym_to_bars_handler(request: httpx.Request) -> httpx.Response:
        sym_to_bars_calls.append(json.loads(request.content))
        if len(sym_to_bars_calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Polyphonic Bass Symbolic",
                    "instrument_id": "electric_bass_finger",
                    "musical_summary": "Chordal output on bass instrument",
                    "symbolic": {
                        "engine": "chords",
                        "voicing": "close",
                        "rhythm": "sustained",
                    },
                }
            )
        return _chat_completion_response(
            {
                "name": "Clean Bass Bars",
                "instrument_id": "electric_bass_finger",
                "musical_summary": "Monophonic D minor bass bars",
                "bars": {
                    "1": [["D2", 0.5, 1.0, 88]],
                    "2": [["Bb1", 0.5, 1.0, 86]],
                    "3": [["F2", 0.5, 1.0, 88]],
                    "4": [["C2", 0.5, 1.0, 88]],
                },
            }
        )

    trance_genre = get_genre("classic_trance")
    locked_d_minor = LoopSettings(
        key_root="D",
        key_mode="minor",
        bpm=138,
        bars=4,
        genre="classic_trance",
        chords=["Dm", "Bb", "F", "C"],
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(sym_to_bars_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        repaired_to_bars, usage_to_bars = await client.generate_track(
            settings=locked_d_minor,
            prompt="bassline",
            instrument_id="electric_bass_finger",
            existing_tracks=[],
            genre=trance_genre,
        )

    assert len(sym_to_bars_calls) == 2
    assert usage_to_bars.critic_repaired is True
    assert usage_to_bars.symbolic_engine is None
    assert [n.pitch for n in repaired_to_bars.notes] == ["D2", "Bb1", "F2", "C2"]

    # 4. Initial bars with hard violation repaired to symbolic -> symbolic_engine set to "chords"
    bars_to_sym_calls: list[dict[str, Any]] = []

    def bars_to_sym_handler(request: httpx.Request) -> httpx.Response:
        bars_to_sym_calls.append(json.loads(request.content))
        if len(bars_to_sym_calls) == 1:
            return _chat_completion_response(
                {
                    "name": "Bad Bars",
                    "instrument_id": "electric_piano_1",
                    "musical_summary": "Out of range",
                    "bars": {
                        "1": [["C7", 0.0, 2.0, 82]],
                        "2": [["Bb3", 0.0, 2.0, 80]],
                        "3": [["F4", 0.0, 2.0, 82]],
                        "4": [["C4", 0.0, 2.0, 84]],
                    },
                }
            )
        return _chat_completion_response(
            {
                "name": "Clean Symbolic",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Symbolic repair",
                "symbolic": {"engine": "chords", "voicing": "close", "rhythm": "sustained"},
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(bars_to_sym_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        _repaired_to_sym, usage_to_sym = await client.generate_track(
            settings=locked_d_minor,
            prompt="trance chords",
            instrument_id="electric_piano_1",
            existing_tracks=[],
            genre=trance_genre,
        )

    assert len(bars_to_sym_calls) == 2
    assert usage_to_sym.critic_repaired is True
    assert usage_to_sym.symbolic_engine == "chords"


def test_openrouter_config_parses_melody_best_of_n_and_reasoning_effort(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test")
    monkeypatch.delenv("OPENROUTER_MELODY_BEST_OF_N", raising=False)
    monkeypatch.delenv("OPENROUTER_MELODY_REASONING_EFFORT", raising=False)
    cfg = OpenRouterConfig.from_env()
    assert cfg.melody_best_of_n == 3
    assert cfg.melody_reasoning_effort == "low"

    monkeypatch.setenv("OPENROUTER_MELODY_BEST_OF_N", "0")
    monkeypatch.setenv("OPENROUTER_MELODY_REASONING_EFFORT", "extreme")
    clamped_low = OpenRouterConfig.from_env()
    assert clamped_low.melody_best_of_n == 1
    assert clamped_low.melody_reasoning_effort == "low"

    monkeypatch.setenv("OPENROUTER_MELODY_BEST_OF_N", "99")
    monkeypatch.setenv("OPENROUTER_MELODY_REASONING_EFFORT", "none")
    clamped_high = OpenRouterConfig.from_env()
    assert clamped_high.melody_best_of_n == 3
    assert clamped_high.melody_reasoning_effort == "none"


@pytest.mark.anyio
async def test_generate_melody_runs_concurrent_best_of_2_picks_higher_craft_and_sums_cost() -> None:
    melody_calls: list[dict[str, Any]] = []
    monotone_bars = {
        "1": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80], ["A4", 1.0, 0.5, 80]],
        "2": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80], ["A4", 1.0, 0.5, 80]],
        "3": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80], ["A4", 1.0, 0.5, 80]],
        "4": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80], ["A4", 1.0, 0.5, 80]],
    }
    singable_bars = {
        "1": [["C5", 0.0, 0.75, 92], ["D5", 0.75, 0.5, 84], ["E5", 1.5, 1.0, 98]],
        "2": [["A4", 0.0, 0.75, 90], ["C5", 1.0, 0.5, 86], ["E5", 2.0, 1.25, 100]],
        "3": [["F5", 0.0, 0.5, 96], ["D5", 0.5, 0.5, 84], ["A4", 1.5, 1.0, 88]],
        "4": [["B4", 0.0, 1.0, 94], ["G4", 1.0, 0.5, 80], ["E4", 2.0, 1.5, 76]],
    }

    def melody_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        melody_calls.append(body)
        if len(melody_calls) != 2:
            return _chat_completion_response(
                {
                    "name": "Flat Melody",
                    "instrument_id": "lead_2_sawtooth",
                    "musical_summary": "Monotone line",
                    "bars": monotone_bars,
                },
                prompt_tokens=200,
                completion_tokens=60,
                cost=0.00010,
            )
        return _chat_completion_response(
            {
                "name": "Singable Lead",
                "instrument_id": "lead_2_sawtooth",
                "musical_summary": "Lyrical contour",
                "bars": singable_bars,
            },
            prompt_tokens=220,
            completion_tokens=70,
            cost=0.00015,
        )

    settings = LoopSettings(
        key_root="A",
        key_mode="minor",
        bpm=118,
        bars=4,
        chords=["Am7", "Fmaj7", "Dm7", "Em7"],
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(melody_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=settings,
            prompt="Expressive lead melody hook",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
        )

    assert len(melody_calls) == 3
    assert {body["temperature"] for body in melody_calls} == {0.65, 0.85, 0.75}
    assert all(body["reasoning"] == {"effort": "low", "exclude": True} for body in melody_calls)
    assert track.name == "Singable Lead"
    assert usage.best_of_n == 3
    assert usage.reasoning_effort == "low"
    assert usage.critic_repaired is False
    assert usage.prompt_tokens == 620
    assert usage.completion_tokens == 190
    assert usage.total_tokens == 810
    assert usage.cost_usd == pytest.approx(0.00035)

    # Non-melody roles remain single-take with minimal reasoning and temperature 0.7.
    chord_calls: list[dict[str, Any]] = []

    def chord_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        chord_calls.append(body)
        return _chat_completion_response(
            {
                "name": "Rhodes Chords",
                "instrument_id": "electric_piano_1",
                "musical_summary": "Warm chords",
                "bars": {
                    "1": [["A3", 0.0, 2.0, 82], ["C4", 0.0, 2.0, 80]],
                    "2": [["F3", 0.0, 2.0, 82], ["A3", 0.0, 2.0, 80]],
                    "3": [["D4", 0.0, 2.0, 82], ["F4", 0.0, 2.0, 80]],
                    "4": [["E4", 0.0, 2.0, 82], ["G4", 0.0, 2.0, 80]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(chord_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        _, chord_usage = await client.generate_track(
            settings=settings,
            prompt="Warm neo-soul chords",
            instrument_id="electric_piano_1",
            existing_tracks=[],
            jev_role="chords",
        )

    assert len(chord_calls) == 1
    assert chord_calls[0]["temperature"] == 0.7
    assert chord_calls[0]["reasoning"] == {"effort": "minimal", "exclude": True}
    assert chord_usage.best_of_n == 1
    assert chord_usage.reasoning_effort == "minimal"


@pytest.mark.anyio
async def test_refine_melody_elevates_reasoning_with_single_take_and_extend_uses_best_of_2() -> (
    None
):
    refine_calls: list[dict[str, Any]] = []

    def refine_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        refine_calls.append(body)
        return _chat_completion_response(
            {
                "name": "Refined Lead",
                "instrument_id": "lead_2_sawtooth",
                "musical_summary": "Lifted lead phrase",
                "bars": {
                    "1": [["C5", 0.0, 1.0, 90]],
                    "2": [["A4", 0.0, 1.0, 86]],
                    "3": [["D5", 0.0, 1.0, 92]],
                    "4": [["E5", 0.0, 1.0, 88]],
                },
            }
        )

    target_4 = TrackData(
        id="t-lead",
        name="Lead Line",
        instrument_id="lead_2_sawtooth",
        prompt="Expressive lead melody hook",
        musical_summary="4-bar motif",
        bars=4,
        notes=[NoteEvent(midi=72, pitch="C5", start_beat=0.0, duration_beats=1.0, velocity=86)],
    )
    settings = LoopSettings(key_root="A", key_mode="minor", bars=4)

    async with httpx.AsyncClient(transport=httpx.MockTransport(refine_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        _, refine_usage = await client.refine_track(
            settings=settings,
            target_track=target_4,
            refinement_prompt="Add a call-and-response ending in bar 4",
            other_tracks=[],
        )

    assert len(refine_calls) == 1
    assert refine_calls[0]["reasoning"] == {"effort": "low", "exclude": True}
    assert refine_usage.best_of_n == 1
    assert refine_usage.reasoning_effort == "low"

    extend_calls: list[dict[str, Any]] = []

    def extend_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        extend_calls.append(body)
        if len(extend_calls) == 1:
            return _chat_completion_response(
                {
                    "musical_summary": "Flat extension",
                    "bars": {
                        "5": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                        "6": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                        "7": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                        "8": [["A4", 0.0, 0.5, 80], ["A4", 0.5, 0.5, 80]],
                    },
                }
            )
        return _chat_completion_response(
            {
                "musical_summary": "Expressive B phrase",
                "bars": {
                    "5": [["C5", 0.0, 0.75, 92], ["D5", 0.75, 0.5, 84], ["E5", 1.5, 1.0, 98]],
                    "6": [["A4", 0.0, 0.75, 90], ["C5", 1.0, 0.5, 86], ["E5", 2.0, 1.25, 100]],
                    "7": [["F5", 0.0, 0.5, 96], ["D5", 0.5, 0.5, 84], ["C5", 1.5, 1.0, 88]],
                    "8": [["B4", 0.0, 1.0, 94], ["G4", 1.0, 0.5, 80], ["E4", 2.0, 1.5, 76]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(extend_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        extended, extend_usage = await client.extend_track(
            settings=settings,
            target_track=target_4,
            other_tracks=[],
        )

    assert len(extend_calls) == 3
    assert extend_usage.best_of_n == 3
    assert extend_usage.reasoning_effort == "low"
    assert extended.musical_summary == "Expressive B phrase"


@pytest.mark.anyio
async def test_best_of_2_partial_failure_all_malformed_repair_and_400_reasoning_fallback() -> None:
    settings = LoopSettings(key_root="A", key_mode="minor", bars=4)

    # Subcase A: candidate 0 fails HTTP 500, candidate 1 succeeds -> return candidate 1, no repair
    partial_calls: list[dict[str, Any]] = []

    def partial_handler(request: httpx.Request) -> httpx.Response:
        partial_calls.append(json.loads(request.content))
        if len(partial_calls) == 1:
            return httpx.Response(500, text="upstream error")
        return _chat_completion_response(
            {
                "name": "Surviving Melody",
                "instrument_id": "lead_2_sawtooth",
                "musical_summary": "Clean melody",
                "bars": {
                    "1": [["C5", 0.0, 1.0, 90]],
                    "2": [["D5", 0.0, 1.0, 86]],
                    "3": [["E5", 0.0, 1.0, 94]],
                    "4": [["A4", 0.0, 1.0, 84]],
                },
            },
            prompt_tokens=150,
            completion_tokens=45,
            cost=0.00009,
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(partial_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test", melody_best_of_n=2),
            http_client=http_client,
        )
        surviving, partial_usage = await client.generate_track(
            settings=settings,
            prompt="Catchy lead melody",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
        )

    assert len(partial_calls) == 2
    assert surviving.name == "Surviving Melody"
    assert partial_usage.best_of_n == 2
    assert partial_usage.prompt_tokens == 150

    # Subcase B: both candidates return broken JSON -> 1-shot JSON repair recovers cleanly
    all_bad_json_calls: list[dict[str, Any]] = []

    def all_bad_json_handler(request: httpx.Request) -> httpx.Response:
        all_bad_json_calls.append(json.loads(request.content))
        if len(all_bad_json_calls) <= 2:
            return _chat_completion_response(
                '{"name": "Broken", "bars": {}}',
                prompt_tokens=100,
                completion_tokens=20,
                cost=0.00005,
            )
        return _chat_completion_response(
            {
                "name": "JSON Repaired Melody",
                "instrument_id": "lead_2_sawtooth",
                "musical_summary": "Recovered",
                "bars": {
                    "1": [["A4", 0.0, 1.0, 86]],
                    "2": [["C5", 0.0, 1.0, 88]],
                    "3": [["D5", 0.0, 1.0, 90]],
                    "4": [["E5", 0.0, 1.0, 84]],
                },
            },
            prompt_tokens=160,
            completion_tokens=40,
            cost=0.00008,
        )

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(all_bad_json_handler)
    ) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test", melody_best_of_n=2),
            http_client=http_client,
        )
        recovered, json_usage = await client.generate_track(
            settings=settings,
            prompt="Catchy lead melody",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
        )

    assert len(all_bad_json_calls) == 3
    assert recovered.name == "JSON Repaired Melody"
    assert json_usage.total_tokens == (120 * 2 + 200)
    assert json_usage.cost_usd == pytest.approx(0.00018)

    # Subcase C: both candidates have hard violations -> single musical repair on winner only
    both_hard_calls: list[dict[str, Any]] = []

    def both_hard_handler(request: httpx.Request) -> httpx.Response:
        both_hard_calls.append(json.loads(request.content))
        if len(both_hard_calls) <= 2:
            return _chat_completion_response(
                {
                    "name": "Low Range Lead",
                    "instrument_id": "lead_2_sawtooth",
                    "musical_summary": "Too low",
                    "bars": {
                        "1": [["A2", 0.0, 1.0, 84]],
                        "2": [["C3", 0.0, 1.0, 86]],
                        "3": [["D3", 0.0, 1.0, 88]],
                        "4": [["E3", 0.0, 1.0, 82]],
                    },
                }
            )
        return _chat_completion_response(
            {
                "name": "Fixed Lead",
                "instrument_id": "lead_2_sawtooth",
                "musical_summary": "In-range lead",
                "bars": {
                    "1": [["A4", 0.0, 1.0, 84]],
                    "2": [["C5", 0.0, 1.0, 86]],
                    "3": [["D5", 0.0, 1.0, 88]],
                    "4": [["E5", 0.0, 1.0, 82]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(both_hard_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test", melody_best_of_n=2),
            http_client=http_client,
        )
        repaired_track, repair_usage = await client.generate_track(
            settings=settings,
            prompt="Catchy lead melody",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
        )

    assert len(both_hard_calls) == 3
    assert repaired_track.name == "Fixed Lead"
    assert repair_usage.critic_repaired is True
    assert repair_usage.best_of_n == 2

    # Subcase D: HTTP 400 rejecting reasoning under effort="low" strips reasoning cleanly
    no_reasoning_calls: list[dict[str, Any]] = []

    def no_reasoning_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        no_reasoning_calls.append(body)
        if "reasoning" in body:
            return httpx.Response(400, text="unsupported parameter: reasoning")
        return _chat_completion_response(
            {
                "name": "Compatible Lead",
                "instrument_id": "lead_2_sawtooth",
                "musical_summary": "Fallback ok",
                "bars": {
                    "1": [["A4", 0.0, 1.0, 84]],
                    "2": [["C5", 0.0, 1.0, 86]],
                    "3": [["D5", 0.0, 1.0, 88]],
                    "4": [["E5", 0.0, 1.0, 82]],
                },
            }
        )

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(no_reasoning_handler)
    ) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test", melody_best_of_n=2),
            http_client=http_client,
        )
        compat, compat_usage = await client.generate_track(
            settings=settings,
            prompt="Catchy lead melody",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
        )

    assert compat.name == "Compatible Lead"
    assert compat_usage.best_of_n == 2
    assert len(no_reasoning_calls) == 4
    assert any("reasoning" not in body for body in no_reasoning_calls)

    # Subcase E: effort="none" omits "reasoning" key completely and sets usage.reasoning_effort=None
    effort_none_calls: list[dict[str, Any]] = []

    def effort_none_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        effort_none_calls.append(body)
        return _chat_completion_response(
            {
                "name": "No Reasoning Lead",
                "instrument_id": "lead_2_sawtooth",
                "musical_summary": "Direct",
                "bars": {
                    "1": [["A4", 0.0, 1.0, 84]],
                    "2": [["C5", 0.0, 1.0, 86]],
                    "3": [["D5", 0.0, 1.0, 88]],
                    "4": [["E5", 0.0, 1.0, 82]],
                },
            }
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(effort_none_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(
                api_key="sk-test",
                melody_best_of_n=2,
                melody_reasoning_effort="none",
            ),
            http_client=http_client,
        )
        _, none_usage = await client.generate_track(
            settings=settings,
            prompt="Catchy lead melody",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
        )

    assert len(effort_none_calls) == 2
    assert all("reasoning" not in body for body in effort_none_calls)
    assert none_usage.reasoning_effort is None

    # Subcase F: all concurrent takes failing HTTP re-raises OpenRouterRequestError
    def all_fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="downstream unavailable")

    async with httpx.AsyncClient(transport=httpx.MockTransport(all_fail_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=http_client,
        )
        with pytest.raises(OpenRouterRequestError, match="HTTP 500"):
            await client.generate_track(
                settings=settings,
                prompt="Catchy lead melody",
                instrument_id="lead_2_sawtooth",
                existing_tracks=[],
                jev_role="melody",
            )


def test_prompts_deduplicate_few_shot_when_reference_present_and_include_arrangement_map() -> None:
    genre = get_genre("lofi_neosoul")
    settings = LoopSettings(
        key_root="A",
        key_mode="minor",
        bpm=92,
        bars=4,
        genre="lofi_neosoul",
        chords=["Am9", "Fmaj7", "Dm9", "E7"],
    )
    existing_chords = TrackData(
        id="t-chords",
        name="Rhodes Chords",
        instrument_id="electric_piano_1",
        prompt="warm neo-soul chords",
        bars=4,
        notes=[
            NoteEvent(midi=57, pitch="A3", start_beat=0.0, duration_beats=2.0, velocity=82),
            NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=2.0, velocity=80),
            NoteEvent(midi=64, pitch="E4", start_beat=0.0, duration_beats=2.0, velocity=78),
        ],
    )
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]

    prompt_with_ref = build_generate_user_prompt(
        settings=settings,
        prompt="Expressive lyrical top-line melody",
        instrument=lead_inst,
        existing_tracks=[existing_chords],
        jev_role="melody",
        genre=genre,
        reference_name="Starter: Neo-Soul Lyrical Hook",
        reference_bars_json='{"1":[["E5",0.5,0.75,88]]}',
    )
    assert "Arrangement space & rhythmic pockets:" in prompt_with_ref
    assert "Recommended target register" in prompt_with_ref
    assert "2-bar idiom anchor" not in prompt_with_ref
    assert "Reference MIDI Anchor (Starter: Neo-Soul Lyrical Hook" in prompt_with_ref
    assert "melody_blueprint" in prompt_with_ref

    prompt_without_ref = build_generate_user_prompt(
        settings=settings,
        prompt="Expressive lyrical top-line melody",
        instrument=lead_inst,
        existing_tracks=[existing_chords],
        jev_role="melody",
        genre=genre,
    )
    assert "2-bar idiom anchor" in prompt_without_ref
    assert "melody_blueprint" in prompt_without_ref

    # Extend remains raw-"bars"-only: includes Arrangement Map, NO melody_blueprint hint
    lead_track = TrackData(
        id="t-lead",
        name="Lead Line",
        instrument_id="lead_2_sawtooth",
        prompt="Expressive lyrical top-line melody",
        bars=4,
        notes=[NoteEvent(midi=76, pitch="E5", start_beat=0.5, duration_beats=1.0, velocity=88)],
    )
    extend_prompt = build_extend_user_prompt(
        settings=settings,
        target_track=lead_track,
        other_tracks=[existing_chords],
        instrument=lead_inst,
        genre=genre,
        reference_name="Starter: Neo-Soul Lyrical Hook",
        reference_bars_json='{"1":[["E5",0.5,0.75,88]]}',
    )
    assert "Arrangement space & rhythmic pockets:" in extend_prompt
    assert "2-bar idiom anchor" not in extend_prompt
    assert "melody_blueprint" not in extend_prompt

    # When reference_bars_json is present without reference_name, _reference_block is omitted
    # so the genre few-shot anchor must remain included across generate, refine, and extend.
    gen_partial_ref = build_generate_user_prompt(
        settings=settings,
        prompt="Expressive lyrical top-line melody",
        instrument=lead_inst,
        existing_tracks=[existing_chords],
        jev_role="melody",
        genre=genre,
        reference_name=None,
        reference_bars_json='{"1":[["E5",0.5,0.75,88]]}',
    )
    assert "Reference MIDI Anchor" not in gen_partial_ref
    assert "2-bar idiom anchor" in gen_partial_ref

    refine_partial_ref = build_refine_user_prompt(
        settings=settings,
        target_track=lead_track,
        refinement_prompt="Lift bar 3",
        other_tracks=[existing_chords],
        instrument=lead_inst,
        genre=genre,
        reference_name="",
        reference_bars_json='{"1":[["E5",0.5,0.75,88]]}',
    )
    assert "Reference MIDI Anchor" not in refine_partial_ref
    assert "2-bar idiom anchor" in refine_partial_ref

    extend_partial_ref = build_extend_user_prompt(
        settings=settings,
        target_track=lead_track,
        other_tracks=[existing_chords],
        instrument=lead_inst,
        genre=genre,
        reference_name=None,
        reference_bars_json='{"1":[["E5",0.5,0.75,88]]}',
    )
    assert "Reference MIDI Anchor" not in extend_partial_ref
    assert "2-bar idiom anchor" in extend_partial_ref


def test_build_symbolic_plan_hint_matches_symbolic_compiler_schema() -> None:
    for role in ("chords", "pad"):
        hint = build_symbolic_plan_hint(role, "generate")
        assert "strum?" not in hint
        assert "anticipate_next?" in hint
        assert '"ghost"|"soft"|"normal"|"accent"' in hint

    bass_hint = build_symbolic_plan_hint("bass", "generate")
    assert '"root"|"fifth"|"third"|"seventh"|"octave"|"approach"|"passing"' in bass_hint

    arp_hint = build_symbolic_plan_hint("arp", "generate")
    assert "0-based" in arp_hint
    assert '[0, 1, 2, ".", 3]' in arp_hint
    assert '["1","3","5","7","9"]' not in arp_hint


@pytest.mark.anyio
async def test_openrouter_compiles_melody_blueprint_and_falls_back_on_invalid_blueprint(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test")
    monkeypatch.delenv("OPENROUTER_MELODY_BEST_OF_N", raising=False)
    assert OpenRouterConfig.from_env().melody_best_of_n == 3

    settings = LoopSettings(
        key_root="A",
        key_mode="minor",
        bpm=96,
        bars=4,
        genre="lofi_neosoul",
        chords=["Am9", "Fmaj7", "Dm9", "Em7"],
    )

    valid_blueprint_payload = {
        "name": "Blueprint Hook",
        "instrument_id": "lead_2_sawtooth",
        "musical_summary": "Motif-first lyrical hook with turnaround",
        "melody_blueprint": {
            "register": "mid",
            "base_velocity": 86,
            "motifs": {
                "A": [
                    [0.0, 0.75, "5", "accent"],
                    [1.0, 0.5, "step-1", "normal"],
                    [2.0, 1.0, "3", "normal"],
                ],
                "B": [
                    [0.0, 0.5, "3", "normal"],
                    [0.75, 0.5, "approach", "soft"],
                    [1.5, 1.5, "1", "accent"],
                ],
            },
            "bars": [
                {"bar": 1, "motif": "A", "op": "state"},
                {"bar": 2, "motif": "A", "op": "answer"},
                {"bar": 3, "motif": "A", "op": "sequence", "shift": 1},
                {"bar": 4, "motif": "B", "op": "turnaround", "resolve": "1"},
            ],
        },
    }

    def bp_handler(_request: httpx.Request) -> httpx.Response:
        return _chat_completion_response(valid_blueprint_payload)

    async with httpx.AsyncClient(transport=httpx.MockTransport(bp_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test", melody_best_of_n=1),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=settings,
            prompt="Soulful lead melody",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
            genre=get_genre("lofi_neosoul"),
        )

    assert track.name == "Blueprint Hook"
    assert len(track.notes) >= 8
    assert usage.blueprint_mode == "melody_blueprint"

    # Invalid melody_blueprint paired with valid bars falls back cleanly to raw_bars
    fallback_payload = {
        "name": "Fallback Melody",
        "instrument_id": "lead_2_sawtooth",
        "musical_summary": "Raw bars fallback",
        "melody_blueprint": {
            "motifs": {},
            "bars": [{"bar": 1, "motif": "MISSING", "op": "invalid_op"}],
        },
        "bars": {
            "1": [["C5", 0.0, 0.75, 90], ["E5", 1.0, 1.0, 94]],
            "2": [["A4", 0.0, 1.0, 86], ["C5", 1.5, 1.0, 90]],
            "3": [["D5", 0.0, 0.75, 92], ["A4", 1.0, 1.0, 84]],
            "4": [["B4", 0.0, 1.0, 88], ["E4", 1.5, 1.5, 78]],
        },
    }

    def fallback_handler(_request: httpx.Request) -> httpx.Response:
        return _chat_completion_response(fallback_payload)

    async with httpx.AsyncClient(transport=httpx.MockTransport(fallback_handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test", melody_best_of_n=1),
            http_client=http_client,
        )
        fb_track, fb_usage = await client.generate_track(
            settings=settings,
            prompt="Soulful lead melody",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
            genre=get_genre("lofi_neosoul"),
        )

    assert fb_track.name == "Fallback Melody"
    assert len(fb_track.notes) == 8
    assert fb_usage.blueprint_mode == "raw_bars"


@pytest.mark.anyio
async def test_openrouter_melody_blueprint_respects_locked_chords() -> None:
    settings = LoopSettings(
        key_root="A",
        key_mode="minor",
        bpm=100,
        bars=4,
        genre="lofi_neosoul",
        chords=["Am", "Am", "Am", "Am"],
    )
    payload_with_conflicting_chords = {
        "name": "Locked Chord Lead",
        "instrument_id": "lead_2_sawtooth",
        "musical_summary": "Root-anchored melody",
        "melody_blueprint": {
            "register": "mid",
            "base_velocity": 86,
            "chords": ["F#m", "F#m", "F#m", "F#m"],
            "motifs": {
                "A": [[0.0, 1.0, "1", "accent"], [2.0, 1.0, "5", "normal"]],
            },
            "bars": [
                {"bar": 1, "motif": "A", "op": "state"},
                {"bar": 2, "motif": "A", "op": "repeat"},
                {"bar": 3, "motif": "A", "op": "repeat"},
                {"bar": 4, "motif": "A", "op": "repeat"},
            ],
        },
    }

    def handler(_request: httpx.Request) -> httpx.Response:
        return _chat_completion_response(payload_with_conflicting_chords)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test", melody_best_of_n=1),
            http_client=http_client,
        )
        track, usage = await client.generate_track(
            settings=settings,
            prompt="Simple root-fifth lead melody",
            instrument_id="lead_2_sawtooth",
            existing_tracks=[],
            jev_role="melody",
            genre=get_genre("lofi_neosoul"),
        )

    assert usage.blueprint_mode == "melody_blueprint"
    assert usage.critic_repaired is False
    assert usage.critic_clamped == 0
    # Locked chart is Am (root A=9, fifth E=4); conflicting blueprint.chords F#m must be ignored
    pcs = {note.midi % 12 for note in track.notes}
    assert pcs == {9, 4}


@pytest.mark.anyio
async def test_compose_chords_validates_locks_and_repairs_bad_symbols() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            # First attempt violates locked bar 0 and emits an invalid chord symbol
            content = json.dumps(
                {
                    "title": "Bad",
                    "feeling": "broken",
                    "chords": ["Cm9", "NotAChord", "Dm9", "E7"],
                    "roman_numerals": ["i", "?", "iv", "V"],
                }
            )
        else:
            content = json.dumps(
                {
                    "title": "Midnight Sway",
                    "feeling": "Smoky neo-soul lift",
                    "chords": ["Am9", "Fmaj9", "Dm9", "Bm7b5 | E7b9"],
                    "roman_numerals": ["i9", "VImaj9", "iv9", "iiø | V7b9"],
                }
            )
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 200, "completion_tokens": 60, "total_tokens": 260},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        or_client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=client,
        )
        result, usage = await or_client.compose_chords(
            settings=LoopSettings(
                key_root="A",
                key_mode="minor",
                bars=4,
                chords=["Am9", "F", "Dm", "E7"],
            ),
            prompt="smoky turnaround bridging bar 1",
            spice="adventurous",
            locked_bars=[0],
            existing_tracks=[],
        )

    assert calls == 2
    assert result.title == "Midnight Sway"
    assert result.chords[0] == "Am9"
    assert result.chords[3] == "Bm7b5 | E7b9"
    assert usage.routed_via == "llm"


@pytest.mark.anyio
async def test_compose_chords_all_bars_locked_skips_llm_call() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(500, text="should not be called")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        or_client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=client,
        )
        result, usage = await or_client.compose_chords(
            settings=LoopSettings(
                key_root="A",
                key_mode="minor",
                bars=4,
                chords=["Am9", "Fmaj7", "Dm9", "E7#9"],
            ),
            prompt="change nothing",
            spice="lush",
            locked_bars=[0, 1, 2, 3],
            existing_tracks=[],
        )

    assert calls == 0
    assert result.chords == ["Am9", "Fmaj7", "Dm9", "E7#9"]
    assert usage.prompt_tokens == 0
    assert usage.routed_via == "llm"


@pytest.mark.anyio
async def test_compose_chords_partial_lock_preserves_legacy_non_canonical_chord() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        content = json.dumps(
            {
                "title": "Legacy Lock Keep",
                "feeling": "Keeps locked legacy G7alt while refreshing earlier bars",
                "chords": ["Am9", "Fmaj9", "Dm9", "G7alt"],
                "roman_numerals": ["i9", "VImaj9", "iv9", "V7alt"],
            }
        )
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 180, "completion_tokens": 45},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        or_client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=client,
        )
        result, usage = await or_client.compose_chords(
            settings=LoopSettings(
                key_root="A",
                key_mode="minor",
                bars=4,
                chords=["Am", "F", "Dm", "G7alt"],
            ),
            prompt="lush neo-soul upgrade on bars 1-3",
            spice="lush",
            locked_bars=[3],
            existing_tracks=[],
        )

    assert calls == 1
    assert result.chords == ["Am9", "Fmaj9", "Dm9", "G7alt"]
    assert usage.routed_via == "llm"


@pytest.mark.anyio
async def test_compose_chords_raises_after_failed_repair() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        # Always emits rejected '7alt' chord and wrong bar count on second try
        content = json.dumps(
            {
                "title": "Bad",
                "feeling": "broken",
                "chords": ["Am9", "Fmaj7", "Dm9", "E7alt"],
                "roman_numerals": ["i9", "VImaj7", "iv9", "V7alt"],
            }
            if calls == 1
            else {
                "title": "StillBad",
                "feeling": "broken",
                "chords": ["Am9", "Fmaj7"],
                "roman_numerals": ["i9", "VImaj7"],
            }
        )
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 100, "completion_tokens": 30},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        or_client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=client,
        )
        with pytest.raises(GenerationParseError):
            await or_client.compose_chords(
                settings=LoopSettings(key_root="A", key_mode="minor", bars=4),
                prompt="dark turnaround",
                spice="adventurous",
                locked_bars=[],
                existing_tracks=[],
            )

    assert calls == 2


def test_build_chord_assist_user_prompt_includes_locks_genre_spice_and_tracks() -> None:
    from bar1_backend.prompts import CHORD_SYSTEM_PROMPT, build_chord_assist_user_prompt

    assert "7alt" in CHORD_SYSTEM_PROMPT
    assert "6/9" in CHORD_SYSTEM_PROMPT
    assert "roman_numerals" in CHORD_SYSTEM_PROMPT

    prompt_text = build_chord_assist_user_prompt(
        settings=LoopSettings(
            key_root="A",
            key_mode="minor",
            bpm=92,
            bars=4,
            genre="lofi_neosoul",
            chords=["Am9", "Fmaj7", "Dm9", "E7#9"],
        ),
        prompt="give bar 4 a gospel turnaround",
        spice="adventurous",
        locked_bars=[0, 2],
        existing_tracks=[
            TrackData(
                id="t1",
                name="Warm Rhodes",
                instrument_id="electric_piano_1",
                musical_summary="Lush 9th voicings",
                bars=4,
                notes=[
                    NoteEvent(
                        midi=57,
                        pitch="A3",
                        start_beat=0.0,
                        duration_beats=2.0,
                        velocity=80,
                    )
                ],
            )
        ],
        genre=get_genre("lofi_neosoul"),
    )
    assert "A Minor" in prompt_text
    assert "92 BPM" in prompt_text
    assert "4 bars" in prompt_text
    assert "Lo-Fi / Neo-Soul" in prompt_text
    assert "adventurous" in prompt_text
    assert "Am9" in prompt_text
    assert "LOCKED" in prompt_text
    assert "Warm Rhodes" in prompt_text
    assert "give bar 4 a gospel turnaround" in prompt_text
