import httpx
import pytest

from midi_comp_backend.jev import JevClient, JevConfig
from midi_comp_backend.schemas import LoopSettings, NoteEvent, TrackData


def _track() -> TrackData:
    return TrackData(
        id="t1",
        name="Bass",
        instrument_id="electric_bass_finger",
        musical_summary="Root pulse",
        notes=[NoteEvent(midi=45, pitch="A2", start_beat=0.0, duration_beats=1.0, velocity=85)],
    )


@pytest.mark.anyio
async def test_jev_plan_track_intent_success() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "https://openrouter.ai/api/alpha/decisions"
        return httpx.Response(
            200,
            json={
                "answers": {
                    "instrument": {"type": "choice", "choice": "synth_bass_1", "confidence": 0.91},
                    "genre": {"type": "choice", "choice": "synthwave", "confidence": 0.94},
                    "musical_role": {"type": "choice", "choice": "bass", "confidence": 0.95},
                    "density": {"type": "score", "score": 1.2, "confidence": 0.88},
                },
                "usage": {"prompt_tokens": 180, "completion_tokens": 0, "cost": 0.000008},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        jev = JevClient(
            config=JevConfig(api_key="sk-test", enabled=True),
            http_client=client,
        )
        result = await jev.plan_track_intent(
            settings=LoopSettings(key_root="A", key_mode="minor", bpm=120),
            prompt="driving electronic sub bass",
            existing_tracks=[],
            requested_instrument_id=None,
        )

    assert result is not None
    assert result.instrument_id == "synth_bass_1"
    assert result.genre_id == "synthwave"
    assert result.musical_role == "bass"
    assert result.density_label is not None
    assert result.prompt_tokens == 180
    assert result.cost_usd == pytest.approx(0.000008)


@pytest.mark.anyio
async def test_jev_classify_refinement_deterministic_and_creative() -> None:
    def handler_det(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "is_deterministic": {"type": "noul", "noul": 0.94},
                    "transform": {
                        "type": "choice",
                        "choice": "transpose_down_octave",
                        "confidence": 0.92,
                    },
                },
                "usage": {"prompt_tokens": 110, "cost": 0.000005},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_det)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        decision = await jev.classify_refinement(_track(), "drop it an octave")

    assert decision is not None
    assert decision.should_apply_deterministic is True
    assert decision.transform == "transpose_down_octave"

    def handler_low_conf(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "is_deterministic": {"type": "noul", "noul": 0.65},
                    "transform": {"type": "choice", "choice": "softer", "confidence": 0.85},
                }
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_low_conf)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        low = await jev.classify_refinement(_track(), "make bars 5-8 gentler and sparser")

    assert low is not None
    assert low.should_apply_deterministic is False


@pytest.mark.anyio
async def test_jev_fails_open_when_disabled_or_http_errors() -> None:
    jev_disabled = JevClient(config=JevConfig(api_key="sk-test", enabled=False))
    assert (
        await jev_disabled.plan_track_intent(
            LoopSettings(), "piano chords", [], requested_instrument_id=None
        )
        is None
    )

    def error_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, text="upstream down")

    async with httpx.AsyncClient(transport=httpx.MockTransport(error_handler)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test", enabled=True), http_client=client)
        assert await jev.classify_refinement(_track(), "softer") is None
