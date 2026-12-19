import httpx
import pytest
from helpers import make_note, make_track, mock_jev_client

from bar1_backend.jev import JevClient, JevConfig
from bar1_backend.schemas import LoopSettings, TrackData


def _track() -> TrackData:
    return make_track(
        [make_note(45, 0.0, 1.0, 85)],
        name="Bass",
        instrument_id="electric_bass_finger",
        musical_summary="Root pulse",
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

    async with mock_jev_client(handler) as jev:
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

    async with mock_jev_client(handler_det) as jev:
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

    async with mock_jev_client(handler_low_conf) as jev:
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

    async with mock_jev_client(error_handler) as jev:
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

    async with mock_jev_client(handler_curated) as jev:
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
    async with mock_jev_client(handler_curated) as jev:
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

    async with mock_jev_client(handler_tx) as jev:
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
    async with mock_jev_client(handler_tx) as jev:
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

    async with mock_jev_client(handler_low_tx) as jev:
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

    async with mock_jev_client(handler_low_curated) as jev:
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

    def make_bad_tx_handler(tx_ans: dict[str, object]):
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

        return handler

    for bad_tx_answer in bad_tx_answers:
        async with mock_jev_client(make_bad_tx_handler(bad_tx_answer)) as jev:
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

    async with mock_jev_client(handler) as jev:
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


@pytest.mark.anyio
async def test_jev_plan_chord_assist_preset_criteria_and_confidence_thresholds() -> None:
    import json

    from bar1_backend.chord_engine import CHORD_PROGRESSIONS, shortlist_auto_genre_presets
    from bar1_backend.jev import _preset_criteria

    lofi_presets = [p for p in CHORD_PROGRESSIONS if p.genre_id == "lofi_neosoul"]
    criteria = _preset_criteria(lofi_presets)
    for preset in lofi_presets:
        assert criteria[preset.id].startswith("[Lo-Fi / Neo-Soul] ")

    # Explicit genre: missing, bool, or low (< 0.70) preset_id confidence escalates to llm_compose
    bad_preset_answers: tuple[dict[str, object], ...] = (
        {"type": "choice", "choice": lofi_presets[0].id},
        {"type": "choice", "choice": lofi_presets[0].id, "confidence": True},
        {"type": "choice", "choice": lofi_presets[0].id, "confidence": 0.69},
    )

    def make_explicit_handler(preset_ans: dict[str, object]):
        def handler(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "answers": {
                        "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.90},
                        "transform": {"type": "choice", "choice": "none", "confidence": 0.92},
                        "preset_id": preset_ans,
                    },
                },
            )

        return handler

    for bad_answer in bad_preset_answers:
        async with mock_jev_client(make_explicit_handler(bad_answer)) as jev:
            decision = await jev.plan_chord_assist(
                settings=LoopSettings(genre="lofi_neosoul", key_root="A", key_mode="minor"),
                prompt="dusty lo-fi chords",
                spice="classic",
                locked_bars=[],
                existing_tracks=[],
                candidate_presets=lofi_presets,
            )
        assert decision is not None
        assert decision.route == "llm_compose"
        assert decision.preset_id is None

    # Auto genre with shortlist: high confidence resolves genre + preset in one call
    shortlist = shortlist_auto_genre_presets(
        bpm=122, key_mode="dorian", spice="lush", prompt="warm club groove"
    )
    house_target = next(p for p in shortlist if p.genre_id == "deep_house")
    seen_bodies: list[dict[str, object]] = []

    def handler_auto_single_hop(request: httpx.Request) -> httpx.Response:
        seen_bodies.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.89},
                    "transform": {"type": "choice", "choice": "none", "confidence": 0.94},
                    "genre": {"type": "choice", "choice": "deep_house", "confidence": 0.91},
                    "preset_id": {
                        "type": "choice",
                        "choice": house_target.id,
                        "confidence": 0.84,
                    },
                },
                "usage": {"prompt_tokens": 175, "cost": 0.000007},
            },
        )

    async with mock_jev_client(handler_auto_single_hop) as jev:
        single_hop = await jev.plan_chord_assist(
            settings=LoopSettings(genre="auto", key_root="A", key_mode="dorian", bpm=122),
            prompt="warm club groove",
            spice="lush",
            locked_bars=[],
            existing_tracks=[],
            candidate_presets=shortlist,
        )
    assert single_hop is not None
    assert single_hop.route == "pick_curated"
    assert single_hop.genre_id == "deep_house"
    assert single_hop.preset_id == house_target.id
    questions = seen_bodies[0]["questions"]
    assert isinstance(questions, dict)
    assert "genre" in questions
    assert "preset_id" in questions
    assert "[Deep House]" in questions["preset_id"]["criteria"][house_target.id]

    # Auto genre with shortlist: inferred genre missing from shortlist keeps route=pick_curated
    # with preset_id=None so assist_chords falls back to pick_chord_preset for that genre.
    missing_genre = next(
        g
        for g in ("reggae_dub", "classic_trance", "cinematic_ambient")
        if all(p.genre_id != g for p in shortlist)
    )

    def handler_genre_miss(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.88},
                    "transform": {"type": "choice", "choice": "none", "confidence": 0.93},
                    "genre": {"type": "choice", "choice": missing_genre, "confidence": 0.90},
                    "preset_id": {
                        "type": "choice",
                        "choice": house_target.id,
                        "confidence": 0.78,
                    },
                },
            },
        )

    async with mock_jev_client(handler_genre_miss) as jev:
        miss_decision = await jev.plan_chord_assist(
            settings=LoopSettings(genre="auto", key_root="A", key_mode="dorian", bpm=122),
            prompt="contrasting style outside tempo shortlist",
            spice="lush",
            locked_bars=[],
            existing_tracks=[],
            candidate_presets=shortlist,
        )
    assert miss_decision is not None
    assert miss_decision.route == "pick_curated"
    assert miss_decision.genre_id == missing_genre
    assert miss_decision.preset_id is None

    # Auto genre with shortlist: low preset_id confidence (< 0.70) keeps route=pick_curated
    # with preset_id=None to allow Hop 2 pick_chord_preset fallback.
    def handler_low_preset_conf(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.88},
                    "transform": {"type": "choice", "choice": "none", "confidence": 0.93},
                    "genre": {"type": "choice", "choice": "deep_house", "confidence": 0.90},
                    "preset_id": {
                        "type": "choice",
                        "choice": house_target.id,
                        "confidence": 0.62,
                    },
                },
            },
        )

    async with mock_jev_client(handler_low_preset_conf) as jev:
        low_preset = await jev.plan_chord_assist(
            settings=LoopSettings(genre="auto", key_root="A", key_mode="dorian", bpm=122),
            prompt="warm club groove",
            spice="lush",
            locked_bars=[],
            existing_tracks=[],
            candidate_presets=shortlist,
        )
    assert low_preset is not None
    assert low_preset.route == "pick_curated"
    assert low_preset.genre_id == "deep_house"
    assert low_preset.preset_id is None
