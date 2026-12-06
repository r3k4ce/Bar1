#!/usr/bin/env python3
# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Evaluate 13-genre layered composition quality offline or live via OpenRouter.

Usage:
    uv run --directory backend python ../scripts/eval_composition.py
    uv run --directory backend python ../scripts/eval_composition.py --genres lofi_neosoul
    uv run --directory backend python ../scripts/eval_composition.py --live --genres deep_house
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND_SRC = ROOT / "backend" / "src"
if str(BACKEND_SRC) not in sys.path:
    sys.path.insert(0, str(BACKEND_SRC))

from dotenv import load_dotenv  # noqa: E402

from bar1_backend.arrangement import analyze_arrangement  # noqa: E402
from bar1_backend.catalog import (  # noqa: E402
    INSTRUMENTS_BY_ID,
    InstrumentSpec,
    LoopBars,
    MusicalRole,
    get_instrument,
)
from bar1_backend.critic import (  # noqa: E402
    CriticReport,
    critique_track,
    score_genre_fit,
    score_melodic_craft,
)
from bar1_backend.genres import (  # noqa: E402
    GENRES,
    GENRES_BY_ID,
    GenrePack,
    suggest_chord_progression,
)
from bar1_backend.melody_compiler import (  # noqa: E402
    MelodyBarPlan,
    MelodyBlueprint,
    MelodyRegister,
    compile_melody_blueprint,
)
from bar1_backend.openrouter import MissingApiKeyError, OpenRouterClient  # noqa: E402
from bar1_backend.schemas import LoopSettings, TrackData, UsageStats  # noqa: E402
from bar1_backend.symbolic import (  # noqa: E402
    compose_symbolic_track,
    resolve_effective_bars_chords,
)

EVAL_ROLES: tuple[MusicalRole, ...] = ("chords", "bass", "melody", "counter_melody")
DEFAULT_LOOP_BARS: LoopBars = 8
DEFAULT_KEY_ROOT = "A"

_REPRESENTATIVE_MELODY_BLUEPRINT = MelodyBlueprint(
    register="mid",
    base_velocity=86,
    motifs={
        "A": [
            [0.0, 0.75, "3", "accent"],
            [0.75, 0.5, "step+1", "normal"],
            [1.5, 0.75, "5", "accent"],
            [2.5, 0.5, "step-1", "soft"],
        ],
        "B": [
            [0.0, 0.5, "5", "normal"],
            [0.75, 0.5, "step-1", "soft"],
            [1.5, 0.75, "3", "accent"],
            [2.5, 0.75, "1", "normal"],
        ],
    },
    bars=[
        MelodyBarPlan(bar=1, motif="A", op="state"),
        MelodyBarPlan(bar=2, motif="B", op="answer"),
        MelodyBarPlan(bar=3, motif="A", op="sequence", shift=1),
        MelodyBarPlan(bar=4, motif="B", op="turnaround", resolve="5"),
        MelodyBarPlan(bar=5, motif="A", op="embellish"),
        MelodyBarPlan(bar=6, motif="B", op="answer"),
        MelodyBarPlan(bar=7, motif="A", op="sequence", shift=1),
        MelodyBarPlan(bar=8, motif="B", op="turnaround", resolve="5"),
    ],
)


def _counter_blueprint_for_register(register: MelodyRegister) -> MelodyBlueprint:
    return MelodyBlueprint(
        register=register,
        base_velocity=74,
        motifs={
            "R1": [
                [2.0, 0.5, "5", "soft"],
                [2.5, 0.5, "step+1", "normal"],
                [3.25, 0.5, "5", "ghost"],
            ],
            "R2": [
                [2.25, 0.75, "3", "normal"],
                [3.25, 0.5, "5", "soft"],
            ],
        },
        bars=[
            MelodyBarPlan(bar=1, motif="R1", op="state"),
            MelodyBarPlan(bar=2, motif="R2", op="answer"),
            MelodyBarPlan(bar=3, motif="R1", op="embellish"),
            MelodyBarPlan(bar=4, motif="R2", op="turnaround", resolve="5"),
            MelodyBarPlan(bar=5, motif="R1", op="repeat"),
            MelodyBarPlan(bar=6, motif="R2", op="answer"),
            MelodyBarPlan(bar=7, motif="R1", op="sequence", shift=1),
            MelodyBarPlan(bar=8, motif="R2", op="turnaround", resolve="5"),
        ],
    )


_DEFAULT_INSTRUMENTS: dict[MusicalRole, str] = {
    "chords": "electric_piano_1",
    "bass": "electric_bass_finger",
    "melody": "lead_2_sawtooth",
    "counter_melody": "vibraphone",
}


@dataclass(frozen=True)
class TrackEvalResult:
    """Evaluation metrics for one generated or compiled track layer."""

    role: MusicalRole
    report: CriticReport
    motif_craft: float
    genre_fit: float
    usage: UsageStats | None = None

    @property
    def hard_issue_count(self) -> int:
        return len(self.report.hard_issues)

    @property
    def inter_track_clash_count(self) -> int:
        return sum(1 for issue in self.report.hard_issues if issue.category == "inter_track_clash")


@dataclass(frozen=True)
class GenreEvalResult:
    """Aggregated evaluation metrics across all layered tracks for one genre."""

    genre_id: str
    track_results: tuple[TrackEvalResult, ...]

    @property
    def hard_issues(self) -> int:
        return sum(item.hard_issue_count for item in self.track_results)

    @property
    def inter_track_clashes(self) -> int:
        return sum(item.inter_track_clash_count for item in self.track_results)

    @property
    def avg_motif_craft(self) -> float:
        melodic = [
            item.motif_craft
            for item in self.track_results
            if item.role in ("melody", "counter_melody")
        ]
        pool = melodic if melodic else [item.motif_craft for item in self.track_results]
        return sum(pool) / len(pool)

    @property
    def avg_genre_fit(self) -> float:
        return sum(item.genre_fit for item in self.track_results) / len(self.track_results)

    @property
    def passed(self) -> bool:
        return self.hard_issues == 0


def _pick_instrument(genre: GenrePack, role: MusicalRole) -> InstrumentSpec:
    recipe = genre.role_recipes.get(role)
    if recipe is not None:
        for inst_id in recipe.preferred_instruments:
            if inst_id in INSTRUMENTS_BY_ID:
                return INSTRUMENTS_BY_ID[inst_id]
    return get_instrument(_DEFAULT_INSTRUMENTS[role])


def _build_genre_settings(
    genre: GenrePack, bars: LoopBars = DEFAULT_LOOP_BARS
) -> tuple[LoopSettings, list[str]]:
    key_mode = genre.recommended_modes[0]
    bpm = (genre.bpm_range[0] + genre.bpm_range[1]) // 2
    suggested_chords, _ = suggest_chord_progression(
        genre_id=genre.id,
        key_root=DEFAULT_KEY_ROOT,
        key_mode=key_mode,
        variation=0,
        bars=bars,
    )
    effective_chords = resolve_effective_bars_chords(
        suggested_chords, DEFAULT_KEY_ROOT, key_mode, bars
    )
    settings = LoopSettings(
        key_root=DEFAULT_KEY_ROOT,
        key_mode=key_mode,
        bpm=bpm,
        bars=bars,
        genre=genre.id,
        swing=genre.default_swing,
        swing_grid=genre.default_swing_grid,
        humanize=genre.default_humanize,
        chords=effective_chords,
    )
    return settings, effective_chords


def _evaluate_layer(
    track: TrackData,
    role: MusicalRole,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    existing_tracks: list[TrackData],
    genre: GenrePack,
    effective_chords: list[str],
    usage: UsageStats | None = None,
) -> TrackEvalResult:
    report = critique_track(
        track=track,
        settings=settings,
        instrument=instrument,
        existing_tracks=existing_tracks,
        genre=genre,
        role=role,
        effective_chords=effective_chords,
    )
    motif_craft = score_melodic_craft(
        track=track,
        settings=settings,
        instrument=instrument,
        effective_chords=effective_chords,
        genre=genre,
        role=role,
    )
    genre_fit = score_genre_fit(
        track=track,
        genre=genre,
        role=role,
    )
    return TrackEvalResult(
        role=role,
        report=report,
        motif_craft=motif_craft,
        genre_fit=genre_fit,
        usage=usage,
    )


def evaluate_genre_offline(genre: GenrePack) -> GenreEvalResult:
    """Build and evaluate a 4-track layered stack deterministically for one genre."""
    settings, effective_chords = _build_genre_settings(genre)
    existing_tracks: list[TrackData] = []
    track_results: list[TrackEvalResult] = []

    for role in EVAL_ROLES:
        instrument = _pick_instrument(genre, role)
        arrangement = analyze_arrangement(
            existing_tracks=existing_tracks,
            settings=settings,
            instrument=instrument,
            genre=genre,
            role=role,
            loop_bars=settings.bars,
        )
        if role in ("chords", "bass"):
            track = compose_symbolic_track(
                settings=settings,
                role=role,
                instrument=instrument,
                genre=genre,
                effective_chords=effective_chords,
                variation=0,
                arrangement=arrangement,
            )
        else:
            if role == "melody":
                blueprint = _REPRESENTATIVE_MELODY_BLUEPRINT
            else:
                counter_register: MelodyRegister = (
                    "low" if arrangement.target_high_midi <= 64 else "high"
                )
                blueprint = _counter_blueprint_for_register(counter_register)
            notes = compile_melody_blueprint(
                blueprint=blueprint,
                settings=settings,
                instrument=instrument,
                genre=genre,
                effective_chords=effective_chords,
                loop_bars=settings.bars,
                existing_tracks=existing_tracks,
                arrangement=arrangement,
            )
            role_title = "Lead Melody" if role == "melody" else "Counter-Melody"
            track = TrackData(
                id=f"eval-{genre.id}-{role}",
                name=f"{genre.label} {role_title}"[:120],
                instrument_id=instrument.id,
                prompt=f"{genre.label} {role}",
                musical_summary=f"Compiled {role} blueprint",
                notes=notes,
                bars=settings.bars,
            )

        track_results.append(
            _evaluate_layer(
                track=track,
                role=role,
                settings=settings,
                instrument=instrument,
                existing_tracks=existing_tracks,
                genre=genre,
                effective_chords=effective_chords,
            )
        )
        existing_tracks.append(track)

    return GenreEvalResult(genre_id=genre.id, track_results=tuple(track_results))


def _live_prompt_for_role(genre: GenrePack, role: MusicalRole, settings: LoopSettings) -> str:
    recipe = genre.role_recipes.get(role)
    recipe_hint = recipe.rhythm_recipe if recipe is not None else role
    if role == "chords":
        return f"{genre.label} chords in {settings.key_root} {settings.key_mode}: {recipe_hint}"
    if role == "bass":
        return f"{genre.label} bassline locking to chords: {recipe_hint}"
    if role == "melody":
        return f"{genre.label} memorable lead melody hook: {recipe_hint}"
    return f"{genre.label} sparse answering counter-melody: {recipe_hint}"


async def evaluate_genre_live(
    client: OpenRouterClient,
    genre: GenrePack,
    model: str | None,
) -> GenreEvalResult:
    """Build and evaluate a 4-track layered stack via OpenRouterClient.generate_track."""
    settings, effective_chords = _build_genre_settings(genre)
    existing_tracks: list[TrackData] = []
    track_results: list[TrackEvalResult] = []

    for role in EVAL_ROLES:
        instrument = _pick_instrument(genre, role)
        prompt = _live_prompt_for_role(genre, role, settings)
        track, usage = await client.generate_track(
            settings=settings,
            prompt=prompt,
            instrument_id=instrument.id,
            existing_tracks=list(existing_tracks),
            model=model,
            jev_role=role,
            genre=genre,
        )
        track_results.append(
            _evaluate_layer(
                track=track,
                role=role,
                settings=settings,
                instrument=instrument,
                existing_tracks=existing_tracks,
                genre=genre,
                effective_chords=effective_chords,
                usage=usage,
            )
        )
        existing_tracks.append(track)

    return GenreEvalResult(genre_id=genre.id, track_results=tuple(track_results))


def _select_genres(raw_genres: str | None) -> list[GenrePack]:
    if not raw_genres:
        return list(GENRES)
    requested = [item.strip() for item in raw_genres.split(",") if item.strip()]
    if not requested:
        raise ValueError("--genres cannot be empty.")
    selected: list[GenrePack] = []
    for genre_id in requested:
        if genre_id not in GENRES_BY_ID:
            valid = ", ".join(GENRES_BY_ID)
            raise ValueError(f"Unknown genre {genre_id!r}. Valid genres: {valid}")
        selected.append(GENRES_BY_ID[genre_id])
    return selected


def _print_results_table(results: list[GenreEvalResult], *, live: bool) -> None:
    mode_label = "LIVE" if live else "OFFLINE"
    print(f"Bar1 Composition Eval ({mode_label}) - {len(results)} genre(s)")
    header = (
        f"{'Genre':<20} {'Hard':>6} {'Clashes':>8} {'Avg Motif':>10} {'Avg Fit':>9} {'Status':>8}"
    )
    print(header)
    print("-" * len(header))
    for item in results:
        status = "PASS" if item.passed else "FAIL"
        print(
            f"{item.genre_id:<20} {item.hard_issues:>6} {item.inter_track_clashes:>8} "
            f"{item.avg_motif_craft:>10.3f} {item.avg_genre_fit:>9.3f} {status:>8}"
        )

    for item in results:
        if item.hard_issues > 0:
            for tr in item.track_results:
                for issue in tr.report.hard_issues:
                    print(f"  [HARD] {item.genre_id}/{tr.role} ({issue.category}): {issue.message}")

    passed = sum(1 for item in results if item.passed)
    total_hard = sum(item.hard_issues for item in results)
    total_clashes = sum(item.inter_track_clashes for item in results)
    overall_motif = sum(item.avg_motif_craft for item in results) / len(results)
    overall_fit = sum(item.avg_genre_fit for item in results) / len(results)
    print("-" * len(header))
    print(
        f"{passed}/{len(results)} genres passed | "
        f"hard_issues={total_hard} | inter_track_clashes={total_clashes} | "
        f"avg_motif_craft={overall_motif:.3f} | avg_genre_fit={overall_fit:.3f}"
    )

    if live:
        all_tracks = [tr for item in results for tr in item.track_results]
        total_tracks = len(all_tracks)
        bp_adopted = sum(
            1
            for tr in all_tracks
            if tr.usage is not None and tr.usage.blueprint_mode in ("symbolic", "melody_blueprint")
        )
        repaired = sum(1 for tr in all_tracks if tr.usage is not None and tr.usage.critic_repaired)
        clamped = sum(
            1 for tr in all_tracks if tr.usage is not None and tr.usage.critic_clamped > 0
        )
        clashing_tracks = sum(1 for tr in all_tracks if tr.inter_track_clash_count > 0)
        print(
            f"Live rates ({total_tracks} tracks): "
            f"blueprint_adoption={bp_adopted / total_tracks:.1%} | "
            f"repair={repaired / total_tracks:.1%} | "
            f"clamp={clamped / total_tracks:.1%} | "
            f"clash={clashing_tracks / total_tracks:.1%} | "
            f"motif={overall_motif:.3f} | "
            f"genre_fit={overall_fit:.3f}"
        )


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Evaluate 13-genre layered composition quality offline or via OpenRouter."
    )
    parser.add_argument(
        "--live",
        action="store_true",
        help="Run the genre subset through OpenRouterClient.generate_track (requires API key).",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=None,
        help="Optional OpenRouter model ID override for --live mode.",
    )
    parser.add_argument(
        "--genres",
        type=str,
        default=None,
        help="Comma-separated subset of genre IDs to evaluate (defaults to all 13).",
    )
    return parser.parse_args(argv)


async def _run_live(genres: list[GenrePack], model: str | None) -> list[GenreEvalResult]:
    client = OpenRouterClient()
    results: list[GenreEvalResult] = []
    for genre in genres:
        results.append(await evaluate_genre_live(client, genre, model))
    return results


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    try:
        genres = _select_genres(args.genres)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    if args.live:
        env_file = ROOT / ".env"
        if env_file.exists():
            load_dotenv(env_file)
        try:
            results = asyncio.run(_run_live(genres, args.model))
        except MissingApiKeyError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 2
    else:
        results = [evaluate_genre_offline(genre) for genre in genres]

    _print_results_table(results, live=args.live)
    return 0 if all(item.passed for item in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
