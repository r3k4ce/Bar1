"""Pure-Python genre song-starter groove composer."""

from __future__ import annotations

from typing import Literal

from bar1_backend.arrangement import analyze_arrangement
from bar1_backend.catalog import (
    INSTRUMENTS_BY_ID,
    InstrumentSpec,
    SymbolicRole,
    get_instrument,
)
from bar1_backend.chord_engine import list_progressions
from bar1_backend.critic import CLAMPABLE_CATEGORIES, clamp_track_violations, critique_track
from bar1_backend.genres import GENRES_BY_ID, GenrePack, expand_chords_for_bars
from bar1_backend.schemas import (
    LoopSettings,
    StarterGrooveResponse,
    TrackData,
    UsageStats,
)
from bar1_backend.symbolic import compose_symbolic_track, resolve_effective_bars_chords

STARTER_RECIPES: dict[str, tuple[SymbolicRole, ...]] = {
    "lofi_neosoul": ("chords", "pad", "bass"),
    "deep_house": ("chords", "pad", "bass"),
    "synthwave": ("chords", "bass", "arp"),
    "classic_trance": ("chords", "bass", "arp"),
    "techno_acid": ("bass", "arp", "chords"),
    "trap_dark_rnb": ("pad", "bass", "arp"),
    "uk_garage": ("chords", "pad", "bass"),
    "funk": ("chords", "bass"),
    "reggae_dub": ("chords", "pad", "bass"),
    "jazz_swing": ("chords", "bass"),
    "bossa_nova": ("chords", "bass"),
    "afrobeat": ("chords", "bass", "arp"),
    "cinematic_ambient": ("pad", "chords", "bass"),
}

_FALLBACK_INSTRUMENT_BY_ROLE: dict[SymbolicRole, str] = {
    "chords": "electric_piano_1",
    "pad": "pad_2_warm",
    "bass": "electric_bass_finger",
    "arp": "vibraphone",
}


def compose_and_clamp_symbolic_track(
    *,
    settings: LoopSettings,
    role: SymbolicRole,
    instrument: InstrumentSpec,
    genre_pack: GenrePack,
    effective_chords: list[str],
    existing_tracks: list[TrackData],
    variation: int = 0,
) -> tuple[TrackData, int]:
    """Compose one symbolic track and clamp any hard critic range or clash violations."""
    arrangement = analyze_arrangement(
        existing_tracks=existing_tracks,
        settings=settings,
        instrument=instrument,
        genre=genre_pack,
        role=role,
        loop_bars=settings.bars,
    )
    track = compose_symbolic_track(
        settings=settings,
        role=role,
        instrument=instrument,
        genre=genre_pack,
        effective_chords=effective_chords,
        variation=variation,
        arrangement=arrangement,
    )
    report = critique_track(
        track=track,
        settings=settings,
        instrument=instrument,
        existing_tracks=existing_tracks,
        genre=genre_pack,
        role=role,
        effective_chords=effective_chords,
    )
    clamped_count = 0
    if any(issue.category in CLAMPABLE_CATEGORIES for issue in report.hard_issues):
        track, clamped_count = clamp_track_violations(
            track=track,
            settings=settings,
            instrument=instrument,
            genre=genre_pack,
            role=role,
            effective_chords=effective_chords,
            existing_tracks=existing_tracks,
        )
    return track.model_copy(update={"role": role}), clamped_count


def compose_starter_groove(
    settings: LoopSettings,
    *,
    variation: int = 0,
    keep_existing_chords: bool = False,
) -> StarterGrooveResponse:
    """Compose a curated 2-3 layer song-starter groove for the requested genre."""
    genre = GENRES_BY_ID.get(settings.genre)
    if genre is None or genre.id not in STARTER_RECIPES:
        raise ValueError(f"Starter groove requires a curated genre, got {settings.genre!r}")

    roles = STARTER_RECIPES[genre.id]
    scoped_chords = settings.chords[: settings.bars]
    has_existing_chords = any(symbol.strip() for symbol in scoped_chords)

    chord_title: str | None = None
    chord_feeling: str | None = None
    progression_id: str | None = None
    roman_numerals: list[str] = []

    if keep_existing_chords and has_existing_chords:
        chart_chords = expand_chords_for_bars(list(scoped_chords), bars=settings.bars)
    else:
        items, _, _ = list_progressions(
            genre_id=genre.id,
            key_root=settings.key_root,
            key_mode=settings.key_mode,
            bars=settings.bars,
        )
        selected = items[variation % len(items)]
        chart_chords = list(selected.chords[: settings.bars])
        chord_title = selected.title
        chord_feeling = selected.feeling
        progression_id = selected.id
        roman_numerals = list(selected.roman_numerals)

    effective_chords = resolve_effective_bars_chords(
        chart_chords,
        settings.key_root,
        settings.key_mode,
        settings.bars,
    )

    composed_tracks: list[TrackData] = []
    total_clamped = 0
    for role_index, role in enumerate(roles):
        recipe = genre.role_recipes.get(role)
        inst_id = (
            recipe.preferred_instruments[0]
            if recipe is not None and recipe.preferred_instruments
            else _FALLBACK_INSTRUMENT_BY_ROLE[role]
        )
        if inst_id not in INSTRUMENTS_BY_ID:
            inst_id = _FALLBACK_INSTRUMENT_BY_ROLE[role]
        instrument = get_instrument(inst_id)

        track, clamped = compose_and_clamp_symbolic_track(
            settings=settings,
            role=role,
            instrument=instrument,
            genre_pack=genre,
            effective_chords=effective_chords,
            existing_tracks=composed_tracks,
            variation=variation + role_index,
        )
        total_clamped += clamped

        composed_tracks.append(track.model_copy(update={"is_starter": True}))

    drum_variation: Literal["A", "B"] = "B" if variation % 2 == 1 else "A"
    starter_label = f"{genre.label}: {chord_title}" if chord_title else f"{genre.label} Starter"
    return StarterGrooveResponse(
        genre_id=genre.id,
        chords=chart_chords,
        chord_title=chord_title,
        chord_feeling=chord_feeling,
        progression_id=progression_id,
        roman_numerals=roman_numerals,
        tracks=composed_tracks,
        drum_variation=drum_variation,
        starter_label=starter_label,
        usage=UsageStats(
            model="bar1-symbolic",
            prompt_tokens=0,
            completion_tokens=0,
            total_tokens=0,
            cost_usd=0.0,
            routed_via="symbolic_engine",
            critic_clamped=total_clamped,
            blueprint_mode="symbolic",
        ),
    )
