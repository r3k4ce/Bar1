from __future__ import annotations

from fastapi.testclient import TestClient

from bar1_backend.catalog import INSTRUMENTS_BY_ID
from bar1_backend.genres import GENRES
from bar1_backend.main import app
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.starter import STARTER_RECIPES, compose_starter_groove


def test_track_data_defaults_is_starter_false() -> None:
    track = TrackData(
        id="t1",
        name="Keys",
        instrument_id="electric_piano_1",
        notes=[NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=1.0, velocity=80)],
    )
    assert track.is_starter is False


def test_all_curated_genres_compose_valid_starter_grooves_for_4_and_8_bars() -> None:
    for genre in GENRES:
        assert genre.id in STARTER_RECIPES
        for bars in (4, 8):
            settings = LoopSettings(
                key_root="A",
                key_mode=genre.recommended_modes[0],
                bpm=genre.default_bpm,
                bars=bars,
                genre=genre.id,
                swing=genre.default_swing,
                swing_grid=genre.default_swing_grid,
                humanize=genre.default_humanize,
                chords=[],
            )
            result = compose_starter_groove(settings, variation=0)
            assert result.genre_id == genre.id
            assert len(result.chords) == bars
            assert all(ch.strip() for ch in result.chords)
            assert 2 <= len(result.tracks) <= 3
            assert result.drum_variation == "A"
            for track in result.tracks:
                assert track.is_starter is True
                assert track.bars == bars
                assert track.instrument_id in INSTRUMENTS_BY_ID
                assert len(track.notes) > 0
                assert all(0.0 <= n.start_beat < bars * 4 for n in track.notes)


def test_starter_variation_alternates_drums_and_varies_content() -> None:
    settings = LoopSettings(
        key_root="C",
        key_mode="minor",
        bpm=84,
        bars=4,
        genre="lofi_neosoul",
    )
    r0 = compose_starter_groove(settings, variation=0)
    r1 = compose_starter_groove(settings, variation=1)
    r2 = compose_starter_groove(settings, variation=2)

    assert r0.drum_variation == "A"
    assert r1.drum_variation == "B"
    assert r2.drum_variation == "A"
    assert (r0.chords, [t.notes for t in r0.tracks]) != (r1.chords, [t.notes for t in r1.tracks])


def test_keep_existing_chords_preserves_non_empty_chords_and_generates_when_empty() -> None:
    custom_chords = ["Am9", "Dm9", "G13", "Cmaj9"]
    with_chords = LoopSettings(
        key_root="A",
        key_mode="minor",
        bpm=84,
        bars=4,
        genre="lofi_neosoul",
        chords=custom_chords,
    )
    kept = compose_starter_groove(with_chords, variation=1, keep_existing_chords=True)
    assert kept.chords == custom_chords
    assert kept.chord_title is None
    assert len(kept.tracks) == 3

    without_chords = with_chords.model_copy(update={"chords": []})
    generated = compose_starter_groove(without_chords, variation=0, keep_existing_chords=True)
    assert len(generated.chords) == 4
    assert all(c.strip() for c in generated.chords)
    assert generated.chord_title is not None


def test_starter_groove_endpoint_returns_200_for_curated_and_400_for_auto() -> None:
    client = TestClient(app)

    ok_resp = client.post(
        "/api/starter-groove",
        json={
            "settings": {
                "key_root": "F#",
                "key_mode": "minor",
                "bpm": 138,
                "bars": 4,
                "genre": "classic_trance",
                "swing": 0.0,
                "swing_grid": "16th",
                "humanize": 0.004,
                "chords": [],
            },
            "variation": 1,
            "keep_existing_chords": False,
        },
    )
    assert ok_resp.status_code == 200
    payload = ok_resp.json()
    assert payload["genre_id"] == "classic_trance"
    assert payload["drum_variation"] == "B"
    assert len(payload["tracks"]) == 3
    assert all(track["is_starter"] is True for track in payload["tracks"])
    assert payload["usage"]["routed_via"] == "symbolic_engine"

    bad_resp = client.post(
        "/api/starter-groove",
        json={
            "settings": {
                "key_root": "A",
                "key_mode": "minor",
                "bpm": 110,
                "bars": 4,
                "genre": "auto",
            },
            "variation": 0,
        },
    )
    assert bad_resp.status_code == 400
