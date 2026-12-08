"""Tests for track bar locking schema, deterministic splicing, prompts, and endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient

from bar1_backend.catalog import get_instrument
from bar1_backend.jev import JevClient, JevRefineDecision
from bar1_backend.main import app
from bar1_backend.openrouter import OpenRouterClient
from bar1_backend.prompts import build_refine_user_prompt
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData, UsageStats
from bar1_backend.theory import MIN_DURATION_BEATS, splice_locked_bars


def _note(
    midi: int,
    start_beat: float,
    duration_beats: float = 1.0,
    velocity: int = 90,
) -> NoteEvent:
    pitch_names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    octave = (midi // 12) - 1
    pitch = f"{pitch_names[midi % 12]}{octave}"
    return NoteEvent(
        midi=midi,
        pitch=pitch,
        start_beat=start_beat,
        duration_beats=duration_beats,
        velocity=velocity,
    )


def _ai_melody_track(
    *,
    track_id: str = "t-melody",
    bars: int = 4,
    locked_bars: list[int] | None = None,
) -> TrackData:
    notes = [_note(72 + b, float(b * 4), 1.0, 90) for b in range(bars)]
    return TrackData(
        id=track_id,
        name="Top Lead",
        instrument_id="lead_2_sawtooth",
        prompt="catchy synth lead melody",
        musical_summary="Lead hook",
        role="melody",
        notes=notes,
        bars=4 if bars == 4 else 8,
        locked_bars=locked_bars or [],
    )


def test_track_data_locked_bars_defaults_and_normalization() -> None:
    default_track = TrackData(
        id="t1",
        name="Keys",
        instrument_id="electric_piano_1",
        notes=[_note(60, 0.0)],
        bars=4,
    )
    assert default_track.locked_bars == []

    coerced_none = TrackData.model_validate(
        {
            "id": "t2",
            "name": "Keys",
            "instrument_id": "electric_piano_1",
            "notes": [
                {
                    "midi": 60,
                    "pitch": "C4",
                    "start_beat": 0.0,
                    "duration_beats": 1.0,
                    "velocity": 90,
                }
            ],
            "bars": 4,
            "locked_bars": None,
        }
    )
    assert coerced_none.locked_bars == []

    pruned = TrackData(
        id="t3",
        name="Keys",
        instrument_id="electric_piano_1",
        notes=[_note(60, 0.0)],
        bars=4,
        locked_bars=[3, -1, 1, 3, 4, 7],
    )
    assert pruned.locked_bars == [1, 3]

    eight_bar = TrackData(
        id="t4",
        name="Lead",
        instrument_id="lead_2_sawtooth",
        notes=[_note(72, 16.0)],
        bars=8,
        locked_bars=[7, 0, 7, 8, -2],
    )
    assert eight_bar.locked_bars == [0, 7]


def test_splice_locked_bars_preserves_locked_and_replaces_unlocked() -> None:
    original = [
        _note(60, 0.0, 1.0, 88),  # bar 0 (locked)
        _note(62, 4.0, 1.0, 90),  # bar 1 (unlocked)
        _note(64, 8.0, 2.0, 95),  # bar 2 (locked)
        _note(65, 12.0, 1.0, 80),  # bar 3 (unlocked)
    ]
    generated = [
        _note(48, 0.0, 2.0, 110),  # bar 0 (should be ignored)
        _note(67, 5.0, 1.5, 102),  # bar 1 (should be kept)
        _note(49, 9.0, 1.0, 100),  # bar 2 (should be ignored)
        _note(69, 13.0, 1.0, 99),  # bar 3 (should be kept)
    ]

    spliced = splice_locked_bars(original, generated, locked_bars=[0, 2], loop_bars=4)
    assert [(n.midi, n.start_beat, n.duration_beats, n.velocity) for n in spliced] == [
        (60, 0.0, 1.0, 88),
        (67, 5.0, 1.5, 102),
        (64, 8.0, 2.0, 95),
        (69, 13.0, 1.0, 99),
    ]


def test_splice_locked_bars_clamps_bleed_into_following_locked_bar() -> None:
    original = [_note(64, 8.0, 2.0, 95)]  # bar 2 locked
    generated = [
        _note(62, 6.0, 4.0, 90),  # starts in bar 1, bleeds past beat 8.0 -> clamped to 2.0
        _note(65, 7.98, 1.0, 90),  # remaining 0.02 < MIN_DURATION_BEATS -> dropped
        _note(67, 12.0, 2.0, 90),  # bar 3 (after locked bar 2, no later lock -> untouched)
        _note(72, 16.0, 1.0, 90),  # out of loop_bars=4 -> dropped
    ]

    spliced = splice_locked_bars(original, generated, locked_bars=[2], loop_bars=4)
    assert MIN_DURATION_BEATS > 0.02
    assert [(n.midi, n.start_beat, n.duration_beats) for n in spliced] == [
        (62, 6.0, 2.0),
        (64, 8.0, 2.0),
        (67, 12.0, 2.0),
    ]


def test_splice_locked_bars_handles_empty_and_all_locked() -> None:
    original = [_note(60, 0.0, 1.0), _note(64, 4.0, 1.0)]
    generated = [_note(72, 0.0, 1.0), _note(76, 4.0, 1.0)]

    empty_locked = splice_locked_bars(original, generated, locked_bars=[], loop_bars=4)
    assert [(n.midi, n.start_beat) for n in empty_locked] == [(72, 0.0), (76, 4.0)]

    all_locked = splice_locked_bars(original, generated, locked_bars=[0, 1, 2, 3], loop_bars=4)
    assert [(n.midi, n.start_beat) for n in all_locked] == [(60, 0.0), (64, 4.0)]


def test_build_refine_user_prompt_includes_and_omits_locked_bars() -> None:
    settings = LoopSettings(key_root="A", key_mode="minor", bpm=110, bars=4)
    inst = get_instrument("lead_2_sawtooth")

    unlocked_track = _ai_melody_track(bars=4, locked_bars=[])
    plain_prompt = build_refine_user_prompt(
        settings=settings,
        target_track=unlocked_track,
        refinement_prompt="add syncopation",
        other_tracks=[],
        instrument=inst,
    )
    assert "LOCKED BARS (DO NOT MODIFY)" not in plain_prompt

    locked_track = _ai_melody_track(bars=4, locked_bars=[0, 2])
    locked_prompt = build_refine_user_prompt(
        settings=settings,
        target_track=locked_track,
        refinement_prompt="add syncopation",
        other_tracks=[],
        instrument=inst,
    )
    assert "LOCKED BARS (DO NOT MODIFY)" in locked_prompt
    assert "bars 1, 3" in locked_prompt
    assert "UNLOCKED BARS (EDIT FREELY): bars 2, 4" in locked_prompt


def test_refine_endpoint_rejects_all_locked_and_splices_jev_and_llm(monkeypatch) -> None:
    client = TestClient(app)
    all_locked = _ai_melody_track(bars=4, locked_bars=[0, 1, 2, 3])
    res_all_locked = client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "target_track": all_locked.model_dump(),
            "refinement_prompt": "transpose up an octave",
            "other_tracks": [],
        },
    )
    assert res_all_locked.status_code == 400
    assert "All bars on this track are locked" in res_all_locked.json()["detail"]

    partial = _ai_melody_track(bars=4, locked_bars=[0, 2])

    async def fake_jev_octave(self, target_track, refinement_prompt):
        return JevRefineDecision(
            is_deterministic=True,
            transform="transpose_up_octave",
            noul_probability=0.95,
            transform_confidence=0.95,
            prompt_tokens=40,
            cost_usd=0.0,
        )

    monkeypatch.setattr(JevClient, "classify_refinement", fake_jev_octave)
    res_jev = client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "target_track": partial.model_dump(),
            "refinement_prompt": "move up an octave",
            "other_tracks": [],
        },
    )
    assert res_jev.status_code == 200
    jev_body = res_jev.json()
    assert jev_body["track"]["locked_bars"] == [0, 2]
    assert [(n["start_beat"], n["midi"]) for n in jev_body["track"]["notes"]] == [
        (0.0, 72),  # bar 0 locked -> untouched
        (4.0, 85),  # bar 1 unlocked -> +12
        (8.0, 74),  # bar 2 locked -> untouched
        (12.0, 87),  # bar 3 unlocked -> +12
    ]

    async def fake_classify_none(self, target_track, refinement_prompt):
        return None

    async def fake_complete_with_repair(self, **_kwargs):
        mutated = partial.model_copy(
            update={
                "notes": [
                    _note(48, 0.0, 1.0, 90),  # LLM tried to change locked bar 0
                    _note(80, 4.0, 1.0, 100),  # bar 1 unlocked
                    _note(50, 8.0, 1.0, 90),  # LLM tried to change locked bar 2
                    _note(82, 12.0, 1.0, 100),  # bar 3 unlocked
                ]
            }
        )
        return mutated, UsageStats(
            model="test/model", prompt_tokens=10, completion_tokens=10, total_tokens=20
        )

    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    monkeypatch.setattr(JevClient, "classify_refinement", fake_classify_none)
    monkeypatch.setattr(OpenRouterClient, "_complete_with_repair", fake_complete_with_repair)

    res_llm = client.post(
        "/api/tracks/refine",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "target_track": partial.model_dump(),
            "refinement_prompt": "make unlocked bars brighter",
            "other_tracks": [],
        },
    )
    assert res_llm.status_code == 200
    llm_body = res_llm.json()
    assert llm_body["track"]["locked_bars"] == [0, 2]
    assert [(n["start_beat"], n["midi"]) for n in llm_body["track"]["notes"]] == [
        (0.0, 72),
        (4.0, 80),
        (8.0, 74),
        (12.0, 82),
    ]


def test_resync_skips_fully_locked_and_splices_partially_locked(monkeypatch) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")

    locked_chords = TrackData(
        id="t-chords-locked",
        name="Locked Chords",
        instrument_id="electric_piano_1",
        prompt="warm chords",
        role="chords",
        bars=4,
        notes=[_note(57, 0.0, 2.0), _note(60, 4.0, 2.0)],
        locked_bars=[0, 1, 2, 3],
    )
    partial_bass = TrackData(
        id="t-bass-partial",
        name="Bass",
        instrument_id="electric_bass_finger",
        prompt="pocket bass",
        role="bass",
        bars=4,
        notes=[_note(33, 0.0, 1.0, 111), _note(36, 4.0, 1.0, 90)],
        locked_bars=[0],
    )
    partial_melody = _ai_melody_track(track_id="t-melody-partial", bars=4, locked_bars=[0, 1])

    async def fake_refine(self, settings, target_track, refinement_prompt, other_tracks, **_kwargs):
        assert target_track.id == "t-melody-partial"
        return (
            target_track.model_copy(
                update={
                    "notes": [
                        _note(55, 0.0, 1.0, 70),
                        _note(56, 4.0, 1.0, 70),
                        _note(79, 8.0, 1.0, 95),
                        _note(81, 12.0, 1.0, 95),
                    ]
                }
            ),
            UsageStats(model="test/model", prompt_tokens=20, completion_tokens=10, total_tokens=30),
        )

    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine)

    client = TestClient(app)
    res = client.post(
        "/api/tracks/resync",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 110,
                "bars": 4,
                "chords": ["Am7", "Dm7", "G7", "Cmaj7"],
            },
            "tracks": [
                locked_chords.model_dump(),
                partial_bass.model_dump(),
                partial_melody.model_dump(),
            ],
            "mode": "all",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["skipped_track_ids"] == ["t-chords-locked"]
    assert set(body["synced_track_ids"]) == {"t-bass-partial", "t-melody-partial"}
    by_id = {t["id"]: t for t in body["tracks"]}

    assert by_id["t-chords-locked"]["notes"] == [n.model_dump() for n in locked_chords.notes]
    assert by_id["t-bass-partial"]["locked_bars"] == [0]
    assert [n for n in by_id["t-bass-partial"]["notes"] if n["start_beat"] < 4.0] == [
        partial_bass.notes[0].model_dump()
    ]
    assert by_id["t-melody-partial"]["locked_bars"] == [0, 1]


def test_regenerate_unlocked_endpoint_rack_and_single_track(monkeypatch) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    client = TestClient(app)

    empty_res = client.post(
        "/api/tracks/regenerate-unlocked",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "tracks": [],
        },
    )
    assert empty_res.status_code == 200
    assert empty_res.json()["tracks"] == []

    partial_chords = TrackData(
        id="t-chords",
        name="Chords",
        instrument_id="electric_piano_1",
        prompt="neo-soul chords",
        role="chords",
        bars=4,
        notes=[_note(57, 0.0, 2.0, 115), _note(60, 4.0, 2.0, 80)],
        locked_bars=[0],
    )
    fully_locked_bass = TrackData(
        id="t-bass-locked",
        name="Bass",
        instrument_id="electric_bass_finger",
        prompt="bassline",
        role="bass",
        bars=4,
        notes=[_note(33, 0.0, 1.0, 100)],
        locked_bars=[0, 1, 2, 3],
    )
    partial_melody = _ai_melody_track(track_id="t-mel-partial", bars=4, locked_bars=[0])
    unlocked_melody = _ai_melody_track(track_id="t-mel-free", bars=4, locked_bars=[])

    calls: list[tuple[str, str]] = []

    async def fake_refine(self, settings, target_track, refinement_prompt, other_tracks, **_kwargs):
        calls.append(("refine", target_track.id))
        return (
            target_track.model_copy(
                update={
                    "notes": [
                        _note(72, 0.0, 1.0, 90),
                        _note(84, 4.0, 1.0, 100),
                        _note(86, 8.0, 1.0, 100),
                        _note(88, 12.0, 1.0, 100),
                    ]
                }
            ),
            UsageStats(model="test/model", prompt_tokens=15, completion_tokens=15, total_tokens=30),
        )

    async def fake_generate(self, settings, prompt, instrument_id, existing_tracks, **_kwargs):
        calls.append(("generate", instrument_id or ""))
        return (
            TrackData(
                id="generated-temp",
                name="Temp",
                instrument_id=instrument_id or "lead_2_sawtooth",
                prompt=prompt,
                role="melody",
                bars=settings.bars,
                notes=[_note(69, 0.0, 1.0, 95), _note(71, 4.0, 1.0, 95)],
            ),
            UsageStats(model="test/model", prompt_tokens=20, completion_tokens=20, total_tokens=40),
        )

    monkeypatch.setattr(OpenRouterClient, "refine_track", fake_refine)
    monkeypatch.setattr(OpenRouterClient, "generate_track", fake_generate)

    res = client.post(
        "/api/tracks/regenerate-unlocked",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "tracks": [
                partial_chords.model_dump(),
                fully_locked_bass.model_dump(),
                partial_melody.model_dump(),
                unlocked_melody.model_dump(),
            ],
            "variation": 2,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["skipped_track_ids"] == ["t-bass-locked"]
    assert set(body["regenerated_track_ids"]) == {"t-chords", "t-mel-partial", "t-mel-free"}
    assert ("refine", "t-mel-partial") in calls
    assert ("generate", "lead_2_sawtooth") in calls

    by_id = {t["id"]: t for t in body["tracks"]}
    assert [n for n in by_id["t-chords"]["notes"] if n["start_beat"] < 4.0] == [
        partial_chords.notes[0].model_dump()
    ]
    assert any(n["start_beat"] >= 4.0 for n in by_id["t-chords"]["notes"])
    assert by_id["t-chords"]["locked_bars"] == [0]
    assert by_id["t-bass-locked"]["notes"] == [n.model_dump() for n in fully_locked_bass.notes]
    assert by_id["t-mel-partial"]["locked_bars"] == [0]
    assert by_id["t-mel-free"]["id"] == "t-mel-free"

    # Single-track targeted regeneration leaves all other tracks untouched
    calls.clear()
    single_res = client.post(
        "/api/tracks/regenerate-unlocked",
        json={
            "settings": {"key_root": "A", "key_mode": "minor", "bpm": 110, "bars": 4},
            "tracks": [partial_chords.model_dump(), partial_melody.model_dump()],
            "target_track_ids": ["t-mel-partial"],
            "variation": 3,
        },
    )
    assert single_res.status_code == 200
    single_body = single_res.json()
    assert single_body["regenerated_track_ids"] == ["t-mel-partial"]
    assert calls == [("refine", "t-mel-partial")]
    single_by_id = {t["id"]: t for t in single_body["tracks"]}
    assert single_by_id["t-chords"]["notes"] == [n.model_dump() for n in partial_chords.notes]
