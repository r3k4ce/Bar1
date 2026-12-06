import httpx
import pytest

from bar1_backend.jev import JevClient, JevConfig
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData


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


@pytest.mark.anyio
async def test_jev_plan_chord_assist_routes_curated_transform_and_llm() -> None:
    from bar1_backend.chord_engine import CHORD_PROGRESSIONS

    lofi_presets = [p for p in CHORD_PROGRESSIONS if p.genre_id == "lofi_neosoul"]

    def handler_curated(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.88},
                    "transform": {"type": "choice", "choice": "none", "confidence": 0.90},
                    "preset_id": {
                        "type": "choice",
                        "choice": lofi_presets[0].id,
                        "confidence": 0.85,
                    },
                },
                "usage": {"prompt_tokens": 140, "cost": 0.000006},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_curated)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        decision = await jev.plan_chord_assist(
            settings=LoopSettings(genre="lofi_neosoul", key_root="A", key_mode="minor"),
            prompt="warm bittersweet late night lo-fi",
            spice="lush",
            locked_bars=[],
            existing_tracks=[],
            candidate_presets=lofi_presets,
        )
    assert decision is not None
    assert decision.route == "pick_curated"
    assert decision.preset_id == lofi_presets[0].id

    # Locked bars disallow pick_curated -> escalates to llm_compose
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_curated)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        locked = await jev.plan_chord_assist(
            settings=LoopSettings(genre="lofi_neosoul", chords=["Am9", "Fmaj7", "Dm9", "E7"]),
            prompt="warm bittersweet late night lo-fi",
            spice="lush",
            locked_bars=[0],
            existing_tracks=[],
            candidate_presets=lofi_presets,
        )
    assert locked is not None
    assert locked.route == "llm_compose"


@pytest.mark.anyio
async def test_jev_plan_chord_assist_deterministic_transform_and_thresholds() -> None:
    def handler_tx(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {
                        "type": "choice",
                        "choice": "deterministic_transform",
                        "confidence": 0.86,
                    },
                    "transform": {
                        "type": "choice",
                        "choice": "add_extensions",
                        "confidence": 0.84,
                    },
                },
                "usage": {"prompt_tokens": 125, "cost": 0.000005},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_tx)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        decision = await jev.plan_chord_assist(
            settings=LoopSettings(
                genre="lofi_neosoul",
                bars=4,
                chords=["Am", "F", "Dm", "E"],
            ),
            prompt="make the chords lusher with 9ths",
            spice="lush",
            locked_bars=[0],
            existing_tracks=[],
        )
    assert decision is not None
    assert decision.route == "deterministic_transform"
    assert decision.transform == "add_extensions"
    assert decision.preset_id is None
    assert decision.genre_id == "lofi_neosoul"

    # Empty current_chords disallows deterministic_transform -> llm_compose
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_tx)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        empty_chords = await jev.plan_chord_assist(
            settings=LoopSettings(genre="lofi_neosoul", bars=4, chords=[]),
            prompt="make the chords lusher with 9ths",
            spice="lush",
            locked_bars=[],
            existing_tracks=[],
        )
    assert empty_chords is not None
    assert empty_chords.route == "llm_compose"
    assert empty_chords.transform is None

    # Low confidence on deterministic_transform (< 0.75) -> llm_compose
    def handler_low_tx(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {
                        "type": "choice",
                        "choice": "deterministic_transform",
                        "confidence": 0.70,
                    },
                    "transform": {
                        "type": "choice",
                        "choice": "add_extensions",
                        "confidence": 0.88,
                    },
                },
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_low_tx)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        low_tx = await jev.plan_chord_assist(
            settings=LoopSettings(genre="lofi_neosoul", bars=4, chords=["Am", "F", "Dm", "E"]),
            prompt="spicier maybe",
            spice="lush",
            locked_bars=[],
            existing_tracks=[],
        )
    assert low_tx is not None
    assert low_tx.route == "llm_compose"
    assert low_tx.transform is None

    # Low confidence on pick_curated (< 0.70) -> llm_compose
    def handler_low_curated(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.65},
                    "transform": {"type": "choice", "choice": "none", "confidence": 0.90},
                },
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_low_curated)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        low_curated = await jev.plan_chord_assist(
            settings=LoopSettings(genre="lofi_neosoul", bars=4),
            prompt="something unusual",
            spice="adventurous",
            locked_bars=[],
            existing_tracks=[],
        )
    assert low_curated is not None
    assert low_curated.route == "llm_compose"

    # High route confidence (>= 0.75) with missing, bool, or low (< 0.75) transform confidence
    # must fail closed and escalate to llm_compose.
    bad_tx_answers: tuple[dict[str, object], ...] = (
        {"type": "choice", "choice": "add_extensions"},
        {"type": "choice", "choice": "add_extensions", "confidence": True},
        {"type": "choice", "choice": "add_extensions", "confidence": 0.65},
    )

    def make_bad_tx_handler(tx_ans: dict[str, object]) -> httpx.MockTransport:
        def handler(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "answers": {
                        "route": {
                            "type": "choice",
                            "choice": "deterministic_transform",
                            "confidence": 0.90,
                        },
                        "transform": tx_ans,
                    },
                },
            )

        return httpx.MockTransport(handler)

    for bad_tx_answer in bad_tx_answers:
        async with httpx.AsyncClient(transport=make_bad_tx_handler(bad_tx_answer)) as client:
            jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
            escalated = await jev.plan_chord_assist(
                settings=LoopSettings(genre="lofi_neosoul", bars=4, chords=["Am", "F", "Dm", "E"]),
                prompt="make the chords lusher",
                spice="lush",
                locked_bars=[],
                existing_tracks=[],
            )
        assert escalated is not None
        assert escalated.route == "llm_compose"
        assert escalated.transform is None


@pytest.mark.anyio
async def test_jev_auto_genre_and_pick_chord_preset() -> None:
    from bar1_backend.chord_engine import CHORD_PROGRESSIONS

    house_presets = [p for p in CHORD_PROGRESSIONS if p.genre_id == "deep_house"]
    seen_questions: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        body = json.loads(request.content)
        seen_questions.append(body["questions"])
        if "route" in body["questions"]:
            return httpx.Response(
                200,
                json={
                    "answers": {
                        "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.85},
                        "transform": {"type": "choice", "choice": "none", "confidence": 0.92},
                        "genre": {"type": "choice", "choice": "deep_house", "confidence": 0.91},
                    },
                    "usage": {"prompt_tokens": 130, "cost": 0.000005},
                },
            )
        return httpx.Response(
            200,
            json={
                "answers": {
                    "preset_id": {
                        "type": "choice",
                        "choice": house_presets[1].id,
                        "confidence": 0.87,
                    },
                },
                "usage": {"prompt_tokens": 95, "cost": 0.000004},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        decision = await jev.plan_chord_assist(
            settings=LoopSettings(genre="auto", key_root="F", key_mode="minor", bpm=122),
            prompt="warm soulful club chords",
            spice="lush",
            locked_bars=[],
            existing_tracks=[],
        )
        assert decision is not None
        assert decision.route == "pick_curated"
        assert decision.genre_id == "deep_house"
        assert decision.preset_id is None
        assert "genre" in seen_questions[0]
        assert "preset_id" not in seen_questions[0]

        preset_id, conf, tokens, cost = await jev.pick_chord_preset(
            settings=LoopSettings(genre="auto", key_root="F", key_mode="minor", bpm=122),
            prompt="warm soulful club chords",
            spice="lush",
            candidate_presets=house_presets,
        )
        assert preset_id == house_presets[1].id
        assert conf == pytest.approx(0.87)
        assert tokens == 95
        assert cost == pytest.approx(0.000004)
