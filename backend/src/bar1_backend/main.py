"""FastAPI entrypoint for Bar1 backend."""

from __future__ import annotations

import asyncio
import logging
import os
import re
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Annotated, cast

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Query, Response, UploadFile

from bar1_backend.arrangement import analyze_arrangement
from bar1_backend.arrangements import ArrangementLibrary
from bar1_backend.catalog import (
    DEFAULT_LOOP_BARS,
    DEFAULT_QUICK_IDEAS,
    INSTRUMENTS,
    INSTRUMENTS_BY_ID,
    KEY_MODES,
    KEY_ROOTS,
    MODE_LABELS,
    MODEL_PRESETS,
    MUSICAL_ROLES,
    SYMBOLIC_ROLES,
    InstrumentSpec,
    KeyMode,
    LoopBars,
    MusicalRole,
    SymbolicRole,
    get_instrument,
)
from bar1_backend.chord_engine import (
    CHORD_PROGRESSIONS,
    CHORD_PROGRESSIONS_BY_ID,
    infer_genre_from_settings,
    list_progressions,
    suggest_progression,
    transform_chords,
)
from bar1_backend.chord_engine import (
    apply_spice_level as apply_chord_spice,
)
from bar1_backend.chord_engine import (
    compute_bar_alternatives as compute_chord_bar_alternatives,
)
from bar1_backend.critic import CLAMPABLE_CATEGORIES, clamp_track_violations, critique_track
from bar1_backend.genres import (
    GENRES,
    GENRES_BY_ID,
    GenrePack,
    describe_chord_tones,
    get_genre,
    resolve_musical_role,
    suggest_chord_progression,
)
from bar1_backend.jev import (
    CHORD_CURATED_CONFIDENCE_THRESHOLD,
    JevChordDecision,
    JevClient,
    JevConfig,
)
from bar1_backend.midi_compiler import compile_loop_midi, compile_track_midi
from bar1_backend.openrouter import (
    GenerationParseError,
    MissingApiKeyError,
    OpenRouterClient,
    OpenRouterConfig,
    OpenRouterRequestError,
)
from bar1_backend.prompts import resolve_refine_musical_role
from bar1_backend.references import ReferenceClipMeta, ReferenceLibrary
from bar1_backend.schemas import (
    AppConfigResponse,
    ChordAlternativeItem,
    ChordAlternativesRequest,
    ChordAlternativesResponse,
    ChordAssistRequest,
    ChordAssistResponse,
    ChordLibraryResponse,
    ChordProgressionItem,
    ChordTransform,
    ComposeTrackRequest,
    ComposeTrackResponse,
    DetectChordsRequest,
    DetectChordsResponse,
    ExportMidiRequest,
    ExportTrackMidiRequest,
    ExtendTrackRequest,
    GenerateTrackRequest,
    GenreSummary,
    LoopSettings,
    QuickIdea,
    RefineTrackRequest,
    RegenerateUnlockedRequest,
    RegenerateUnlockedResponse,
    RenameArrangementRequest,
    ResyncTracksRequest,
    ResyncTracksResponse,
    SaveArrangementRequest,
    SavedArrangement,
    SavedArrangementSummary,
    StarterGrooveRequest,
    StarterGrooveResponse,
    SuggestChordsRequest,
    SuggestChordsResponse,
    SuggestIdeasRequest,
    SuggestIdeasResponse,
    TrackData,
    TrackGenerationResponse,
    TransformChordsRequest,
    TransformChordsResponse,
    UsageStats,
)
from bar1_backend.starter import compose_starter_groove
from bar1_backend.symbolic import compose_symbolic_track, resolve_effective_bars_chords
from bar1_backend.theory import (
    apply_deterministic_transform,
    infer_chords_from_tracks,
    splice_locked_bars,
)

# Load repo-root .env when uvicorn starts from backend/ or project root.
_REPO_ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
if _REPO_ROOT_ENV.exists():
    load_dotenv(_REPO_ROOT_ENV)
else:
    load_dotenv()

app = FastAPI(title="Bar1")
logger = logging.getLogger(__name__)


def _fallback_quick_ideas(exclude_labels: list[str]) -> list[QuickIdea]:
    excluded = {label.strip().lower() for label in exclude_labels if label.strip()}
    remaining = [idea for idea in DEFAULT_QUICK_IDEAS if idea.label.lower() not in excluded]
    if len(remaining) >= 4:
        return remaining[:4]
    seen = {idea.label.lower() for idea in remaining}
    for idea in DEFAULT_QUICK_IDEAS:
        if idea.label.lower() not in seen:
            remaining.append(idea)
            seen.add(idea.label.lower())
        if len(remaining) >= 4:
            break
    return remaining[:4]


def _slugify_filename(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "track"


def _combine_cost(jev_cost: float | None, llm_cost: float | None) -> float | None:
    if jev_cost is None and llm_cost is None:
        return None
    return round((jev_cost or 0.0) + (llm_cost or 0.0), 8)


def _get_reference_library() -> ReferenceLibrary:
    return ReferenceLibrary()


def _get_arrangement_library() -> ArrangementLibrary:
    return ArrangementLibrary()


_MUSICAL_ROLES_BY_NAME: dict[str, MusicalRole] = {role: role for role in MUSICAL_ROLES}
_SYMBOLIC_ROLE_SET: frozenset[str] = frozenset(SYMBOLIC_ROLES)
_SYMBOLIC_RESYNC_PRIORITY: dict[SymbolicRole, int] = {
    "chords": 0,
    "pad": 0,
    "bass": 1,
    "arp": 2,
}
_CHORD_TRANSFORM_TITLES: dict[ChordTransform, str] = {
    "simplify_triads": "Simplified Triads",
    "add_extensions": "Extended Voicings",
    "make_spicier": "Spicier Harmony",
    "add_turnaround": "Cadence Turnaround",
    "darker_color": "Darker Modal Color",
    "brighter_color": "Brighter Modal Color",
}


def _resolve_effective_genre_id(genre: str, bpm: int, key_mode: KeyMode) -> str:
    clean = genre.strip()
    if not clean or clean == "auto":
        return infer_genre_from_settings(bpm, key_mode)
    if clean in GENRES_BY_ID:
        return clean
    return "lofi_neosoul"


def _compose_and_clamp_symbolic_track(
    *,
    settings: LoopSettings,
    role: SymbolicRole,
    instrument: InstrumentSpec,
    genre_pack: GenrePack,
    effective_chords: list[str],
    existing_tracks: list[TrackData],
    variation: int = 0,
) -> tuple[TrackData, int]:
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


def _build_assist_llm_usage(
    llm_usage: UsageStats,
    jev_decision: JevChordDecision | None,
    total_jev_tokens: int,
    total_jev_cost: float | None,
    force_llm: bool,
) -> UsageStats:
    if jev_decision is None:
        return llm_usage
    action = (
        f"llm_compose (forced from {jev_decision.route})"
        if force_llm and jev_decision.route != "llm_compose"
        else jev_decision.route
    )
    return UsageStats(
        model=llm_usage.model,
        prompt_tokens=llm_usage.prompt_tokens + total_jev_tokens,
        completion_tokens=llm_usage.completion_tokens,
        total_tokens=llm_usage.total_tokens + total_jev_tokens,
        cost_usd=_combine_cost(total_jev_cost, llm_usage.cost_usd),
        routed_via="jev_assisted_llm",
        jev_action=action,
    )


def _preserve_resynced_track_metadata(
    updated: TrackData,
    orig: TrackData,
    role: MusicalRole | None,
    *,
    fallback_prompt: bool = False,
) -> TrackData:
    return updated.model_copy(
        update={
            "id": orig.id,
            "name": orig.name,
            "instrument_id": orig.instrument_id,
            "prompt": (orig.prompt or updated.prompt) if fallback_prompt else orig.prompt,
            "bars": orig.bars,
            "muted": orig.muted,
            "solo": orig.solo,
            "volume": orig.volume,
            "role": role,
            "locked_bars": list(orig.locked_bars),
        }
    )


def _aggregate_resync_usage(
    ai_usages: list[UsageStats],
    jev_action: str,
    total_clamped: int,
) -> UsageStats:
    if not ai_usages:
        return UsageStats(
            model="bar1-symbolic",
            prompt_tokens=0,
            completion_tokens=0,
            total_tokens=0,
            cost_usd=0.0,
            routed_via="symbolic_engine",
            jev_action=jev_action,
            critic_repaired=False,
            critic_clamped=total_clamped,
            blueprint_mode="symbolic",
        )
    combined_cost: float | None = None
    for item in ai_usages:
        combined_cost = _combine_cost(combined_cost, item.cost_usd)
    return UsageStats(
        model=ai_usages[-1].model,
        prompt_tokens=sum(item.prompt_tokens for item in ai_usages),
        completion_tokens=sum(item.completion_tokens for item in ai_usages),
        total_tokens=sum(item.total_tokens for item in ai_usages),
        cost_usd=combined_cost,
        routed_via=(
            "jev_assisted_llm"
            if any(item.routed_via == "jev_assisted_llm" for item in ai_usages)
            else "llm"
        ),
        jev_action=jev_action,
        critic_repaired=any(item.critic_repaired for item in ai_usages),
        critic_clamped=total_clamped,
        best_of_n=max(item.best_of_n for item in ai_usages),
    )


def _parse_optional_role(raw_role: str | None) -> MusicalRole | None:
    if raw_role is None or not raw_role.strip():
        return None
    normalized = raw_role.strip()
    parsed = _MUSICAL_ROLES_BY_NAME.get(normalized)
    if parsed is None:
        raise HTTPException(status_code=400, detail=f"Unsupported musical role: {raw_role!r}")
    return parsed


def _resolve_genre_and_reference(
    settings: LoopSettings,
    reference_id: str | None,
    *,
    role: MusicalRole | None,
    genre_id_override: str | None = None,
    prompt: str = "",
    density_label: str | None = None,
) -> tuple[GenrePack | None, str | None, str | None]:
    effective_genre_id = settings.genre if settings.genre != "auto" else genre_id_override
    genre_pack = GENRES_BY_ID.get(effective_genre_id) if effective_genre_id else None
    ref_name, ref_bars_json = _get_reference_library().retrieve_reference_context(
        genre_id=effective_genre_id,
        reference_id=reference_id,
        target_key_root=settings.key_root,
        role=role,
        key_mode=settings.key_mode,
        prompt=prompt,
        density_label=density_label,
    )
    return genre_pack, ref_name, ref_bars_json


@app.get("/api/health")
def health() -> dict[str, str]:
    """Return service health metadata."""
    return {"status": "ok", "project": "bar1"}


@app.get("/api/config", response_model=AppConfigResponse)
def get_config() -> AppConfigResponse:
    """Return curated instruments, genres, modes, references, models, and readiness."""
    or_config = OpenRouterConfig.from_env()
    jev_config = JevConfig.from_env()
    ref_lib = _get_reference_library()
    return AppConfigResponse(
        instruments=list(INSTRUMENTS),
        models=list(MODEL_PRESETS),
        default_model=or_config.default_model,
        jev_enabled=jev_config.enabled,
        jev_model=jev_config.model,
        key_roots=list(KEY_ROOTS),
        key_modes=list(KEY_MODES),
        mode_labels=dict(MODE_LABELS),
        genres=[
            GenreSummary(
                id=genre.id,
                label=genre.label,
                description=genre.description,
                bpm_range=genre.bpm_range,
                default_bpm=genre.default_bpm,
                recommended_modes=list(genre.recommended_modes),
                default_swing=genre.default_swing,
                default_swing_grid=genre.default_swing_grid,
                default_humanize=genre.default_humanize,
            )
            for genre in GENRES
        ],
        references=ref_lib.list_references(),
        api_key_configured=bool(or_config.api_key or os.getenv("OPENROUTER_API_KEY", "").strip()),
    )


@app.get("/api/chords/library", response_model=ChordLibraryResponse)
def get_chord_library(
    genre: Annotated[str, Query()] = "auto",
    key_root: Annotated[str, Query()] = "A",
    key_mode: Annotated[KeyMode, Query()] = "minor",
    bars: Annotated[int, Query()] = DEFAULT_LOOP_BARS,
    bpm: Annotated[int, Query(ge=60, le=200)] = 110,
) -> ChordLibraryResponse:
    """Return all 6 curated, key-transposed, mode-ranked progressions for a genre."""
    if key_root not in KEY_ROOTS:
        raise HTTPException(status_code=422, detail=f"Unsupported key_root {key_root!r}")
    if bars not in (4, 8):
        raise HTTPException(status_code=422, detail=f"Unsupported loop bars: {bars!r}")
    loop_bars = cast(LoopBars, bars)
    items, genre_used, genre_inferred = list_progressions(
        genre_id=genre.strip() or "auto",
        key_root=key_root,
        key_mode=key_mode,
        bars=loop_bars,
        bpm=bpm,
    )
    return ChordLibraryResponse(
        genre_used=genre_used,
        genre_inferred=genre_inferred,
        progressions=[ChordProgressionItem(**item.model_dump()) for item in items],
    )


@app.post("/api/chords/suggest", response_model=SuggestChordsResponse)
def suggest_chords(request: SuggestChordsRequest) -> SuggestChordsResponse:
    """Suggest a 4-bar or 8-bar chord chart for a genre, key, mode, and optional locks."""
    result = suggest_progression(
        genre_id=request.genre.strip() or "auto",
        key_root=request.key_root,
        key_mode=request.key_mode,
        bars=request.bars,
        variation=request.variation,
        spice=request.spice,
        current_chords=request.current_chords,
        locked_bars=request.locked_bars,
        bpm=request.bpm,
    )
    return SuggestChordsResponse(
        chords=result.chords,
        chord_tones=describe_chord_tones(result.chords, bars=request.bars),
        genre_used=result.genre_used,
        progression_id=result.progression_id,
        title=result.title,
        feeling=result.feeling,
        roman_numerals=result.roman_numerals,
        spice=result.spice,
    )


@app.post("/api/chords/transform", response_model=TransformChordsResponse)
def transform_chords_endpoint(request: TransformChordsRequest) -> TransformChordsResponse:
    """Deterministically restyle or transform unlocked bars in place at zero LLM cost."""
    genre_used = _resolve_effective_genre_id(request.genre, request.bpm, request.key_mode)
    if request.transform is not None:
        chords = transform_chords(
            chords=request.chords,
            key_root=request.key_root,
            key_mode=request.key_mode,
            transform=request.transform,
            locked_bars=request.locked_bars,
            bars=request.bars,
        )
        transform_applied = request.transform
    else:
        assert request.spice is not None
        chords = apply_chord_spice(
            chords=request.chords,
            key_root=request.key_root,
            key_mode=request.key_mode,
            spice=request.spice,
            locked_bars=request.locked_bars,
            bars=request.bars,
        )
        transform_applied = request.spice

    return TransformChordsResponse(
        chords=chords,
        chord_tones=describe_chord_tones(chords, bars=request.bars),
        genre_used=genre_used,
        transform_applied=transform_applied,
    )


@app.post("/api/chords/alternatives", response_model=ChordAlternativesResponse)
def get_chord_alternatives(request: ChordAlternativesRequest) -> ChordAlternativesResponse:
    """Return 4-6 ranked, validated harmonic alternatives for one bar of a progression."""
    genre_used = _resolve_effective_genre_id(request.genre, request.bpm, request.key_mode)
    try:
        alternatives = compute_chord_bar_alternatives(
            chords=request.chords,
            bar_index=request.bar_index,
            key_root=request.key_root,
            key_mode=request.key_mode,
            genre_id=genre_used,
            spice=request.spice,
            bars=request.bars,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    current_symbol = (
        request.chords[request.bar_index].strip() if request.bar_index < len(request.chords) else ""
    )
    return ChordAlternativesResponse(
        bar_index=request.bar_index,
        current_symbol=current_symbol,
        alternatives=[ChordAlternativeItem(**alt.model_dump()) for alt in alternatives],
    )


@app.post("/api/chords/assist", response_model=ChordAssistResponse)
async def assist_chords(request: ChordAssistRequest) -> ChordAssistResponse:
    """Route chord assistance through Jev (curated/transform) or OpenRouter LLM composer."""
    if not request.prompt.strip():
        raise HTTPException(status_code=422, detail="Prompt cannot be blank.")

    settings = request.settings
    normalized_locks = sorted({idx for idx in request.locked_bars if 0 <= idx < settings.bars})

    jev_client = JevClient()
    jev_decision: JevChordDecision | None = None
    if not request.force_llm or settings.genre == "auto":
        candidate_presets = (
            [preset for preset in CHORD_PROGRESSIONS if preset.genre_id == settings.genre]
            if settings.genre in GENRES_BY_ID
            else None
        )
        jev_decision = await jev_client.plan_chord_assist(
            settings=settings,
            prompt=request.prompt,
            spice=request.spice,
            locked_bars=normalized_locks,
            existing_tracks=request.existing_tracks,
            candidate_presets=candidate_presets,
        )

    total_jev_tokens = jev_decision.prompt_tokens if jev_decision is not None else 0
    total_jev_cost = jev_decision.cost_usd if jev_decision is not None else None

    if settings.genre in GENRES_BY_ID:
        resolved_genre = settings.genre
    elif jev_decision is not None and jev_decision.genre_id in GENRES_BY_ID:
        resolved_genre = jev_decision.genre_id
    else:
        resolved_genre = infer_genre_from_settings(settings.bpm, settings.key_mode)

    if not request.force_llm and jev_decision is not None:
        if jev_decision.route == "pick_curated" and not normalized_locks:
            preset_id = jev_decision.preset_id
            if preset_id is None and settings.genre == "auto":
                genre_presets = [
                    preset for preset in CHORD_PROGRESSIONS if preset.genre_id == resolved_genre
                ]
                picked_id, pick_conf, pick_tokens, pick_cost = await jev_client.pick_chord_preset(
                    settings=settings,
                    prompt=request.prompt,
                    spice=request.spice,
                    candidate_presets=genre_presets,
                )
                total_jev_tokens += pick_tokens
                total_jev_cost = _combine_cost(total_jev_cost, pick_cost)
                if picked_id is not None and pick_conf >= CHORD_CURATED_CONFIDENCE_THRESHOLD:
                    preset_id = picked_id

            if preset_id is not None and preset_id in CHORD_PROGRESSIONS_BY_ID:
                preset = CHORD_PROGRESSIONS_BY_ID[preset_id]
                items, used_genre, _ = list_progressions(
                    genre_id=preset.genre_id,
                    key_root=settings.key_root,
                    key_mode=settings.key_mode,
                    bars=settings.bars,
                    bpm=settings.bpm,
                )
                matched = next((item for item in items if item.id == preset.id), None)
                if matched is not None:
                    return ChordAssistResponse(
                        chords=matched.chords,
                        chord_tones=describe_chord_tones(matched.chords, bars=settings.bars),
                        genre_used=used_genre,
                        title=matched.title,
                        feeling=matched.feeling,
                        roman_numerals=matched.roman_numerals,
                        progression_id=matched.id,
                        usage=UsageStats(
                            model=JevConfig.from_env().model,
                            prompt_tokens=total_jev_tokens,
                            completion_tokens=0,
                            total_tokens=total_jev_tokens,
                            cost_usd=total_jev_cost,
                            routed_via="jev_deterministic",
                            jev_action=f"pick_curated:{matched.id}",
                        ),
                    )

        if (
            jev_decision.route == "deterministic_transform"
            and jev_decision.transform is not None
            and any(symbol.strip() for symbol in settings.chords[: settings.bars])
        ):
            transformed = transform_chords(
                chords=settings.chords,
                key_root=settings.key_root,
                key_mode=settings.key_mode,
                transform=jev_decision.transform,
                locked_bars=normalized_locks,
                bars=settings.bars,
            )
            return ChordAssistResponse(
                chords=transformed,
                chord_tones=describe_chord_tones(transformed, bars=settings.bars),
                genre_used=resolved_genre,
                title=_CHORD_TRANSFORM_TITLES[jev_decision.transform],
                feeling=f"Applied {jev_decision.transform.replace('_', ' ')}",
                roman_numerals=[],
                progression_id=None,
                usage=UsageStats(
                    model=JevConfig.from_env().model,
                    prompt_tokens=total_jev_tokens,
                    completion_tokens=0,
                    total_tokens=total_jev_tokens,
                    cost_usd=total_jev_cost,
                    routed_via="jev_deterministic",
                    jev_action=jev_decision.transform,
                ),
            )

    llm_client = OpenRouterClient()
    genre_pack = GENRES_BY_ID.get(resolved_genre)
    try:
        composed, llm_usage = await llm_client.compose_chords(
            settings=settings,
            prompt=request.prompt,
            spice=request.spice,
            locked_bars=normalized_locks,
            existing_tracks=request.existing_tracks,
            model=request.model,
            genre=genre_pack,
        )
    except MissingApiKeyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except GenerationParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except OpenRouterRequestError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    usage = _build_assist_llm_usage(
        llm_usage=llm_usage,
        jev_decision=jev_decision,
        total_jev_tokens=total_jev_tokens,
        total_jev_cost=total_jev_cost,
        force_llm=request.force_llm,
    )
    return ChordAssistResponse(
        chords=composed.chords,
        chord_tones=describe_chord_tones(composed.chords, bars=settings.bars),
        genre_used=resolved_genre,
        title=composed.title,
        feeling=composed.feeling,
        roman_numerals=composed.roman_numerals,
        progression_id=None,
        usage=usage,
    )


@app.post("/api/chords/detect", response_model=DetectChordsResponse)
def detect_chords(request: DetectChordsRequest) -> DetectChordsResponse:
    """Infer a bar-by-bar chord chart from existing arrangement tracks."""
    detected = infer_chords_from_tracks(
        request.existing_tracks,
        key_root=request.settings.key_root,
        key_mode=request.settings.key_mode,
        loop_bars=request.settings.bars,
    )
    detected_count = sum(1 for symbol in detected if symbol.strip())
    return DetectChordsResponse(
        chords=detected,
        chord_tones=describe_chord_tones(detected, bars=request.settings.bars),
        detected_count=detected_count,
    )


@app.post("/api/suggestions", response_model=SuggestIdeasResponse)
async def suggest_ideas(request: SuggestIdeasRequest) -> SuggestIdeasResponse:
    """Suggest 4 next-layer prompt chips, failing open to fallback then curated ideas."""
    or_config = OpenRouterConfig.from_env()
    llm_client = OpenRouterClient(config=or_config)
    candidate_models = [or_config.suggestions_model]
    fallback_model = or_config.suggestions_fallback_model.strip()
    if fallback_model and fallback_model not in candidate_models:
        candidate_models.append(fallback_model)

    for candidate_model in candidate_models:
        try:
            ideas = await llm_client.suggest_next_ideas(
                settings=request.settings,
                existing_tracks=request.existing_tracks,
                exclude_labels=request.exclude_labels,
                model=candidate_model,
            )
            if ideas:
                return SuggestIdeasResponse(
                    ideas=ideas,
                    model_used=candidate_model,
                    fallback_used=False,
                )
            logger.warning("Suggestions model %s returned empty ideas.", candidate_model)
        except MissingApiKeyError:
            break
        except (OpenRouterRequestError, GenerationParseError) as exc:
            logger.warning("Suggestions request failed on %s: %s", candidate_model, exc)

    return SuggestIdeasResponse(
        ideas=_fallback_quick_ideas(request.exclude_labels),
        model_used=None,
        fallback_used=True,
    )


@app.get("/api/references", response_model=list[ReferenceClipMeta])
def list_references() -> list[ReferenceClipMeta]:
    """Return bundled and uploaded reference MIDI clips."""
    return _get_reference_library().list_references()


@app.post("/api/references/upload", response_model=ReferenceClipMeta)
async def upload_reference(
    file: Annotated[UploadFile, File(...)],
    genre_id: Annotated[str | None, Form()] = None,
    name: Annotated[str | None, Form()] = None,
    role: Annotated[str | None, Form()] = None,
) -> ReferenceClipMeta:
    """Upload a reference .mid file for genre-anchored RAG prompting."""
    parsed_role = _parse_optional_role(role)
    raw_bytes = await file.read()
    try:
        return _get_reference_library().save_uploaded_reference(
            filename=file.filename or "reference.mid",
            raw_bytes=raw_bytes,
            genre_id=genre_id,
            custom_name=name,
            role=parsed_role,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/references/{ref_id}")
def delete_reference(ref_id: str) -> dict[str, str]:
    """Delete a user-uploaded reference MIDI clip."""
    deleted = _get_reference_library().delete_uploaded_reference(ref_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Uploaded reference not found.")
    return {"status": "deleted", "id": ref_id}


@app.get("/api/arrangements", response_model=list[SavedArrangementSummary])
def list_arrangements() -> list[SavedArrangementSummary]:
    """Return summaries of all saved arrangements sorted newest-updated first."""
    return _get_arrangement_library().list_arrangements()


@app.get("/api/arrangements/{arrangement_id}", response_model=SavedArrangement)
def get_arrangement(arrangement_id: str) -> SavedArrangement:
    """Return one full saved arrangement by ID."""
    try:
        arrangement = _get_arrangement_library().get_arrangement(arrangement_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if arrangement is None:
        raise HTTPException(status_code=404, detail="Saved arrangement not found.")
    return arrangement


@app.post("/api/arrangements", response_model=SavedArrangement)
def create_arrangement(request: SaveArrangementRequest) -> SavedArrangement:
    """Save a new named arrangement to the local library."""
    try:
        return _get_arrangement_library().create_arrangement(
            name=request.name,
            settings=request.settings,
            tracks=request.tracks,
            metronome_enabled=request.metronome_enabled,
            drums_enabled=request.drums_enabled,
            drum_variation=request.drum_variation,
            drum_volume=request.drum_volume,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/api/arrangements/{arrangement_id}", response_model=SavedArrangement)
def update_arrangement(arrangement_id: str, request: SaveArrangementRequest) -> SavedArrangement:
    """Overwrite an existing saved arrangement in place."""
    try:
        updated = _get_arrangement_library().update_arrangement(
            arrangement_id=arrangement_id,
            name=request.name,
            settings=request.settings,
            tracks=request.tracks,
            metronome_enabled=request.metronome_enabled,
            drums_enabled=request.drums_enabled,
            drum_variation=request.drum_variation,
            drum_volume=request.drum_volume,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if updated is None:
        raise HTTPException(status_code=404, detail="Saved arrangement not found.")
    return updated


@app.patch("/api/arrangements/{arrangement_id}", response_model=SavedArrangementSummary)
def rename_arrangement(
    arrangement_id: str,
    request: RenameArrangementRequest,
) -> SavedArrangementSummary:
    """Rename an existing saved arrangement."""
    try:
        summary = _get_arrangement_library().rename_arrangement(
            arrangement_id=arrangement_id,
            name=request.name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if summary is None:
        raise HTTPException(status_code=404, detail="Saved arrangement not found.")
    return summary


@app.delete("/api/arrangements/{arrangement_id}")
def delete_arrangement(arrangement_id: str) -> dict[str, str]:
    """Delete a saved arrangement by ID."""
    try:
        deleted = _get_arrangement_library().delete_arrangement(arrangement_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not deleted:
        raise HTTPException(status_code=404, detail="Saved arrangement not found.")
    return {"status": "deleted", "id": arrangement_id}


@app.post("/api/tracks/generate", response_model=TrackGenerationResponse)
async def generate_track(request: GenerateTrackRequest) -> TrackGenerationResponse:
    """Generate a new 4-bar or 8-bar track via Jev planning + OpenRouter LLM."""
    if request.instrument_id is not None:
        try:
            get_instrument(request.instrument_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    jev_client = JevClient()
    llm_client = OpenRouterClient()

    jev_plan = await jev_client.plan_track_intent(
        settings=request.settings,
        prompt=request.prompt,
        existing_tracks=request.existing_tracks,
        requested_instrument_id=request.instrument_id,
    )

    resolved_instrument_id = request.instrument_id or (
        jev_plan.instrument_id if jev_plan is not None else None
    )
    instrument = INSTRUMENTS_BY_ID.get(resolved_instrument_id) if resolved_instrument_id else None
    jev_role = jev_plan.musical_role if jev_plan is not None else None
    resolved_role = resolve_musical_role(jev_role, request.prompt, instrument)
    genre_pack, ref_name, ref_bars_json = _resolve_genre_and_reference(
        request.settings,
        request.reference_id,
        role=resolved_role,
        genre_id_override=jev_plan.genre_id if jev_plan is not None else None,
        prompt=request.prompt,
        density_label=jev_plan.density_label if jev_plan is not None else None,
    )

    try:
        track, llm_usage = await llm_client.generate_track(
            settings=request.settings,
            prompt=request.prompt,
            instrument_id=resolved_instrument_id,
            existing_tracks=request.existing_tracks,
            model=request.model,
            jev_role=jev_plan.musical_role if jev_plan is not None else None,
            jev_density_label=jev_plan.density_label if jev_plan is not None else None,
            genre=genre_pack,
            reference_name=ref_name,
            reference_bars_json=ref_bars_json,
        )
    except MissingApiKeyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except GenerationParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except OpenRouterRequestError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    if jev_plan is not None:
        action_parts = [
            part
            for part in (jev_plan.genre_id, jev_plan.instrument_id, jev_plan.musical_role)
            if part
        ]
        usage = UsageStats(
            model=llm_usage.model,
            prompt_tokens=llm_usage.prompt_tokens + jev_plan.prompt_tokens,
            completion_tokens=llm_usage.completion_tokens,
            total_tokens=llm_usage.total_tokens + jev_plan.prompt_tokens,
            cost_usd=_combine_cost(jev_plan.cost_usd, llm_usage.cost_usd),
            routed_via="jev_assisted_llm",
            jev_action=", ".join(action_parts) if action_parts else "planned",
            symbolic_engine=llm_usage.symbolic_engine,
            critic_repaired=llm_usage.critic_repaired,
            critic_clamped=llm_usage.critic_clamped,
            best_of_n=llm_usage.best_of_n,
            reasoning_effort=llm_usage.reasoning_effort,
            blueprint_mode=llm_usage.blueprint_mode,
        )
    else:
        usage = llm_usage

    final_role = resolved_role or llm_usage.symbolic_engine
    track = track.model_copy(update={"role": final_role})
    return TrackGenerationResponse(track=track, usage=usage)


@app.post("/api/tracks/refine", response_model=TrackGenerationResponse)
async def refine_track(request: RefineTrackRequest) -> TrackGenerationResponse:
    """Refine a single track; applies instant Jev deterministic edits when confident."""
    if len(request.target_track.locked_bars) >= request.target_track.bars:
        raise HTTPException(
            status_code=400,
            detail="All bars on this track are locked. Unlock at least one bar to refine.",
        )

    if request.instrument_id is not None:
        try:
            get_instrument(request.instrument_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    resolved_inst_id = request.instrument_id or request.target_track.instrument_id
    instrument = INSTRUMENTS_BY_ID.get(resolved_inst_id)
    resolved_role = resolve_refine_musical_role(
        request.refinement_prompt,
        request.target_track,
        instrument,
        request.instrument_id,
    )

    jev_client = JevClient()
    jev_decision = await jev_client.classify_refinement(
        target_track=request.target_track,
        refinement_prompt=request.refinement_prompt,
    )

    if (
        jev_decision is not None
        and jev_decision.should_apply_deterministic
        and (
            request.instrument_id is None
            or request.instrument_id == request.target_track.instrument_id
        )
    ):
        updated_track = apply_deterministic_transform(
            track=request.target_track,
            transform=jev_decision.transform,
            refinement_prompt=request.refinement_prompt,
            loop_bars=request.target_track.bars,
        )
        if request.target_track.locked_bars:
            spliced_notes = splice_locked_bars(
                request.target_track.notes,
                updated_track.notes,
                request.target_track.locked_bars,
                loop_bars=request.target_track.bars,
            )
            updated_track = updated_track.model_copy(
                update={
                    "notes": spliced_notes,
                    "locked_bars": list(request.target_track.locked_bars),
                }
            )
        updated_track = updated_track.model_copy(update={"role": resolved_role})
        return TrackGenerationResponse(
            track=updated_track,
            usage=UsageStats(
                model=JevConfig.from_env().model,
                prompt_tokens=jev_decision.prompt_tokens,
                completion_tokens=0,
                total_tokens=jev_decision.prompt_tokens,
                cost_usd=jev_decision.cost_usd,
                routed_via="jev_deterministic",
                jev_action=jev_decision.transform,
            ),
        )

    genre_pack, ref_name, ref_bars_json = _resolve_genre_and_reference(
        request.settings,
        request.reference_id,
        role=resolved_role,
        prompt=request.refinement_prompt,
    )

    llm_client = OpenRouterClient()
    try:
        updated_track, llm_usage = await llm_client.refine_track(
            settings=request.settings,
            target_track=request.target_track,
            refinement_prompt=request.refinement_prompt,
            other_tracks=request.other_tracks,
            instrument_id=request.instrument_id,
            model=request.model,
            genre=genre_pack,
            reference_name=ref_name,
            reference_bars_json=ref_bars_json,
        )
    except MissingApiKeyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except GenerationParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except OpenRouterRequestError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    if jev_decision is not None:
        usage = UsageStats(
            model=llm_usage.model,
            prompt_tokens=llm_usage.prompt_tokens + jev_decision.prompt_tokens,
            completion_tokens=llm_usage.completion_tokens,
            total_tokens=llm_usage.total_tokens + jev_decision.prompt_tokens,
            cost_usd=_combine_cost(jev_decision.cost_usd, llm_usage.cost_usd),
            routed_via="jev_assisted_llm",
            jev_action=jev_decision.transform,
            symbolic_engine=llm_usage.symbolic_engine,
            critic_repaired=llm_usage.critic_repaired,
            critic_clamped=llm_usage.critic_clamped,
            best_of_n=llm_usage.best_of_n,
            reasoning_effort=llm_usage.reasoning_effort,
            blueprint_mode=llm_usage.blueprint_mode,
        )
    else:
        usage = llm_usage

    final_role = resolved_role or llm_usage.symbolic_engine
    updated_track = updated_track.model_copy(
        update={
            "role": final_role,
            "locked_bars": list(request.target_track.locked_bars),
        }
    )
    return TrackGenerationResponse(track=updated_track, usage=usage)


@app.post("/api/tracks/extend", response_model=TrackGenerationResponse)
async def extend_track(request: ExtendTrackRequest) -> TrackGenerationResponse:
    """Extend a 4-bar track to 8 bars via OpenRouter LLM, keeping bars 1-4 verbatim."""
    if request.target_track.bars != 4:
        raise HTTPException(status_code=400, detail="Track is already 8 bars.")
    try:
        instrument = get_instrument(request.target_track.instrument_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    resolved_role = request.target_track.role or resolve_musical_role(
        None, request.target_track.prompt, instrument
    )
    genre_pack, ref_name, ref_bars_json = _resolve_genre_and_reference(
        request.settings,
        request.reference_id,
        role=resolved_role,
        prompt=request.target_track.prompt,
    )

    llm_client = OpenRouterClient()
    try:
        extended_track, usage = await llm_client.extend_track(
            settings=request.settings,
            target_track=request.target_track,
            other_tracks=request.other_tracks,
            model=request.model,
            genre=genre_pack,
            reference_name=ref_name,
            reference_bars_json=ref_bars_json,
        )
    except MissingApiKeyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except GenerationParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except OpenRouterRequestError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    extended_track = extended_track.model_copy(
        update={
            "role": resolved_role,
            "locked_bars": list(request.target_track.locked_bars),
        }
    )
    return TrackGenerationResponse(track=extended_track, usage=usage)


def _resolve_compose_chords(
    settings: LoopSettings,
    genre_pack: GenrePack,
    existing_tracks: list[TrackData],
) -> tuple[list[str], bool]:
    """Resolve effective loop chords from explicit chart, existing tracks, or genre template."""
    scoped_chords = settings.chords[: settings.bars]
    if any(symbol.strip() for symbol in scoped_chords):
        return (
            resolve_effective_bars_chords(
                list(scoped_chords),
                settings.key_root,
                settings.key_mode,
                settings.bars,
            ),
            False,
        )

    if any(track.notes for track in existing_tracks):
        inferred = infer_chords_from_tracks(
            existing_tracks,
            key_root=settings.key_root,
            key_mode=settings.key_mode,
            loop_bars=settings.bars,
        )
        if any(symbol.strip() for symbol in inferred):
            return (
                resolve_effective_bars_chords(
                    inferred,
                    settings.key_root,
                    settings.key_mode,
                    settings.bars,
                ),
                False,
            )

    suggested, _ = suggest_chord_progression(
        genre_pack.id,
        settings.key_root,
        settings.key_mode,
        variation=0,
        bars=settings.bars,
    )
    return (
        resolve_effective_bars_chords(
            suggested,
            settings.key_root,
            settings.key_mode,
            settings.bars,
        ),
        True,
    )


@app.post("/api/tracks/compose", response_model=ComposeTrackResponse)
def compose_track(request: ComposeTrackRequest) -> ComposeTrackResponse:
    """Deterministically compose a zero-cost straight-grid symbolic track without an LLM."""
    genre_pack = (
        get_genre(request.settings.genre)
        if request.settings.genre in GENRES_BY_ID
        else get_genre("lofi_neosoul")
    )
    if request.instrument_id is not None:
        try:
            instrument = get_instrument(request.instrument_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    else:
        instrument = get_instrument(genre_pack.role_recipes[request.role].preferred_instruments[0])

    effective_chords, chords_auto_generated = _resolve_compose_chords(
        request.settings,
        genre_pack,
        request.existing_tracks,
    )
    track, clamped_count = _compose_and_clamp_symbolic_track(
        settings=request.settings,
        role=request.role,
        instrument=instrument,
        genre_pack=genre_pack,
        effective_chords=effective_chords,
        existing_tracks=request.existing_tracks,
        variation=request.variation,
    )

    return ComposeTrackResponse(
        track=track,
        usage=UsageStats(
            model="bar1-symbolic",
            prompt_tokens=0,
            completion_tokens=0,
            total_tokens=0,
            cost_usd=0.0,
            routed_via="symbolic_engine",
            jev_action=request.role,
            symbolic_engine=request.role,
            critic_repaired=False,
            critic_clamped=clamped_count,
            blueprint_mode="symbolic",
        ),
        chords_used=effective_chords,
        chords_auto_generated=chords_auto_generated,
    )


@app.post("/api/starter-groove", response_model=StarterGrooveResponse)
def starter_groove(request: StarterGrooveRequest) -> StarterGrooveResponse:
    """Deterministically compose a curated song-starter groove for the selected genre."""
    try:
        return compose_starter_groove(
            request.settings,
            variation=request.variation,
            keep_existing_chords=request.keep_existing_chords,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _ensure_openrouter_configured() -> None:
    or_config = OpenRouterConfig.from_env()
    if not (or_config.api_key or os.getenv("OPENROUTER_API_KEY", "").strip()):
        raise HTTPException(
            status_code=503,
            detail=(
                "OPENROUTER_API_KEY is not configured. Copy .env.example to .env and add your key."
            ),
        )


def _run_symbolic_tracks_batch(
    *,
    symbolic_indices: list[int],
    roles: list[MusicalRole | None],
    working_tracks: list[TrackData],
    synced_symbolic_context: list[TrackData],
    settings: LoopSettings,
    genre_pack: GenrePack,
    has_explicit_chords: bool,
    base_variation: int = 0,
) -> tuple[set[int], int]:
    """Re-compose symbolic tracks in dependency order, splicing any locked bars verbatim."""
    updated_set: set[int] = set()
    total_clamped = 0
    ordered_symbolic = sorted(
        symbolic_indices,
        key=lambda idx: (_SYMBOLIC_RESYNC_PRIORITY[cast(SymbolicRole, roles[idx])], idx),
    )
    role_variation_counts: dict[SymbolicRole, int] = {}

    for idx in ordered_symbolic:
        orig_track = working_tracks[idx]
        sym_role = cast(SymbolicRole, roles[idx])
        variation = base_variation + role_variation_counts.get(sym_role, 0)
        role_variation_counts[sym_role] = role_variation_counts.get(sym_role, 0) + 1
        instrument = INSTRUMENTS_BY_ID[orig_track.instrument_id]
        track_settings = settings.model_copy(update={"bars": orig_track.bars})

        if has_explicit_chords:
            effective_chords = resolve_effective_bars_chords(
                list(settings.chords),
                settings.key_root,
                settings.key_mode,
                orig_track.bars,
            )
        else:
            effective_chords, _ = _resolve_compose_chords(
                track_settings,
                genre_pack,
                synced_symbolic_context,
            )

        composed, clamped_count = _compose_and_clamp_symbolic_track(
            settings=track_settings,
            role=sym_role,
            instrument=instrument,
            genre_pack=genre_pack,
            effective_chords=effective_chords,
            existing_tracks=synced_symbolic_context,
            variation=variation,
        )
        if orig_track.locked_bars:
            spliced_notes = splice_locked_bars(
                orig_track.notes,
                composed.notes,
                orig_track.locked_bars,
                loop_bars=orig_track.bars,
            )
            composed = composed.model_copy(update={"notes": spliced_notes})
        updated_track = _preserve_resynced_track_metadata(
            composed, orig_track, sym_role, fallback_prompt=True
        )
        working_tracks[idx] = updated_track
        synced_symbolic_context.append(updated_track)
        updated_set.add(idx)
        total_clamped += clamped_count

    return updated_set, total_clamped


async def _gather_ai_track_batch(
    *,
    ai_indices: list[int],
    roles: list[MusicalRole | None],
    working_tracks: list[TrackData],
    updated_set: set[int],
    worker: Callable[[int], Awaitable[tuple[TrackData, UsageStats]]],
    failure_verb: str,
) -> tuple[set[int], list[str], list[UsageStats], int]:
    """Run AI per-track tasks concurrently, recording partial warnings or raising if all fail."""
    failed_set: set[int] = set()
    warnings: list[str] = []
    ai_usages: list[UsageStats] = []
    total_clamped = 0

    results = await asyncio.gather(
        *[worker(idx) for idx in ai_indices],
        return_exceptions=True,
    )
    failures: list[BaseException] = []
    for idx, outcome in zip(ai_indices, results, strict=True):
        orig_track = working_tracks[idx]
        if isinstance(outcome, BaseException):
            if not isinstance(outcome, Exception):
                raise outcome
            failed_set.add(idx)
            failures.append(outcome)
            warnings.append(f"Could not {failure_verb} '{orig_track.name}': {outcome}")
            continue
        new_track, track_usage = outcome
        working_tracks[idx] = _preserve_resynced_track_metadata(new_track, orig_track, roles[idx])
        updated_set.add(idx)
        ai_usages.append(track_usage)
        total_clamped += track_usage.critic_clamped

    if not updated_set and failures:
        first_err = failures[0]
        if any(isinstance(err, MissingApiKeyError) for err in failures):
            raise HTTPException(status_code=503, detail=str(first_err))
        if all(isinstance(err, GenerationParseError) for err in failures):
            raise HTTPException(status_code=422, detail=str(first_err))
        raise HTTPException(status_code=502, detail=str(first_err))

    return failed_set, warnings, ai_usages, total_clamped


@app.post("/api/tracks/resync", response_model=ResyncTracksResponse)
async def resync_tracks(request: ResyncTracksRequest) -> ResyncTracksResponse:
    """Safely re-sync existing tracks to updated chords while preserving rack metadata and Undo."""
    if not request.tracks:
        return ResyncTracksResponse(
            tracks=[],
            usage=UsageStats(
                model="bar1-symbolic",
                cost_usd=0.0,
                routed_via="symbolic_engine",
                jev_action=f"resync:{request.mode}",
                blueprint_mode="symbolic",
            ),
        )

    roles: list[MusicalRole | None] = []
    symbolic_indices: list[int] = []
    ai_indices: list[int] = []
    skipped_set: set[int] = set()
    synced_symbolic_context: list[TrackData] = []
    for idx, track in enumerate(request.tracks):
        instrument = INSTRUMENTS_BY_ID.get(track.instrument_id)
        resolved_role = track.role or resolve_musical_role(None, track.prompt, instrument)
        roles.append(resolved_role)
        if len(track.locked_bars) >= track.bars:
            skipped_set.add(idx)
            if resolved_role in _SYMBOLIC_ROLE_SET:
                synced_symbolic_context.append(track)
            continue
        if resolved_role in _SYMBOLIC_ROLE_SET:
            if instrument is None:
                raise HTTPException(
                    status_code=400, detail=f"Unknown instrument_id: {track.instrument_id!r}"
                )
            symbolic_indices.append(idx)
        else:
            if request.mode == "all" and instrument is None:
                raise HTTPException(
                    status_code=400, detail=f"Unknown instrument_id: {track.instrument_id!r}"
                )
            ai_indices.append(idx)

    if request.mode == "all" and ai_indices:
        _ensure_openrouter_configured()

    resolved_genre_id = _resolve_effective_genre_id(
        request.settings.genre,
        request.settings.bpm,
        request.settings.key_mode,
    )
    genre_pack = get_genre(resolved_genre_id)
    has_explicit_chords = any(symbol.strip() for symbol in request.settings.chords)

    working_tracks = list(request.tracks)
    synced_set, total_clamped = _run_symbolic_tracks_batch(
        symbolic_indices=symbolic_indices,
        roles=roles,
        working_tracks=working_tracks,
        synced_symbolic_context=synced_symbolic_context,
        settings=request.settings,
        genre_pack=genre_pack,
        has_explicit_chords=has_explicit_chords,
    )

    failed_set: set[int] = set()
    warnings: list[str] = []
    ai_usages: list[UsageStats] = []
    if request.mode == "backing_only":
        skipped_set.update(ai_indices)
    elif ai_indices:
        llm_client = OpenRouterClient()

        async def _refine_one(idx: int) -> tuple[TrackData, UsageStats]:
            orig_track = working_tracks[idx]
            track_role = roles[idx]
            other_tracks = [t for j, t in enumerate(working_tracks) if j != idx]
            if has_explicit_chords:
                effective_chords = resolve_effective_bars_chords(
                    list(request.settings.chords),
                    request.settings.key_root,
                    request.settings.key_mode,
                    orig_track.bars,
                )
                harmony_desc = f"the updated harmonic changes ({' - '.join(effective_chords)})"
            else:
                harmony_desc = "the updated arrangement harmony"
            refinement_prompt = (
                f"Re-harmonize this part to fit {harmony_desc} "
                f"in {request.settings.key_root} {request.settings.key_mode}, preserving its "
                "rhythmic feel, phrase contour, and register."
            )
            ref_genre, ref_name, ref_bars_json = _resolve_genre_and_reference(
                request.settings,
                request.reference_id,
                role=track_role,
                genre_id_override=resolved_genre_id,
                prompt=orig_track.prompt,
            )
            return await llm_client.refine_track(
                settings=request.settings.model_copy(update={"bars": orig_track.bars}),
                target_track=orig_track,
                refinement_prompt=refinement_prompt,
                other_tracks=other_tracks,
                instrument_id=None,
                model=request.model,
                genre=ref_genre or genre_pack,
                reference_name=ref_name,
                reference_bars_json=ref_bars_json,
            )

        failed_set, warnings, ai_usages, ai_clamped = await _gather_ai_track_batch(
            ai_indices=ai_indices,
            roles=roles,
            working_tracks=working_tracks,
            updated_set=synced_set,
            worker=_refine_one,
            failure_verb="re-sync",
        )
        total_clamped += ai_clamped

    usage = _aggregate_resync_usage(ai_usages, f"resync:{request.mode}", total_clamped)

    return ResyncTracksResponse(
        tracks=working_tracks,
        synced_track_ids=[
            request.tracks[i].id for i in range(len(request.tracks)) if i in synced_set
        ],
        skipped_track_ids=[
            request.tracks[i].id for i in range(len(request.tracks)) if i in skipped_set
        ],
        failed_track_ids=[
            request.tracks[i].id for i in range(len(request.tracks)) if i in failed_set
        ],
        warnings=warnings,
        usage=usage,
    )


@app.post("/api/tracks/regenerate-unlocked", response_model=RegenerateUnlockedResponse)
async def regenerate_unlocked_tracks(
    request: RegenerateUnlockedRequest,
) -> RegenerateUnlockedResponse:
    """Regenerate unlocked bars across target tracks while preserving locked bars verbatim."""
    if not request.tracks:
        return RegenerateUnlockedResponse(
            tracks=[],
            usage=UsageStats(
                model="bar1-symbolic",
                cost_usd=0.0,
                routed_via="symbolic_engine",
                jev_action="regenerate_unlocked",
                blueprint_mode="symbolic",
            ),
        )

    target_set = (
        set(request.target_track_ids)
        if request.target_track_ids is not None
        else {track.id for track in request.tracks}
    )

    roles: list[MusicalRole | None] = []
    symbolic_indices: list[int] = []
    ai_indices: list[int] = []
    skipped_set: set[int] = set()
    synced_symbolic_context: list[TrackData] = []

    for idx, track in enumerate(request.tracks):
        instrument = INSTRUMENTS_BY_ID.get(track.instrument_id)
        resolved_role = track.role or resolve_musical_role(None, track.prompt, instrument)
        roles.append(resolved_role)

        if track.id not in target_set:
            if resolved_role in _SYMBOLIC_ROLE_SET:
                synced_symbolic_context.append(track)
            continue

        if len(track.locked_bars) >= track.bars:
            skipped_set.add(idx)
            if resolved_role in _SYMBOLIC_ROLE_SET:
                synced_symbolic_context.append(track)
            continue

        if instrument is None:
            raise HTTPException(
                status_code=400, detail=f"Unknown instrument_id: {track.instrument_id!r}"
            )
        if resolved_role in _SYMBOLIC_ROLE_SET:
            symbolic_indices.append(idx)
        else:
            ai_indices.append(idx)

    if ai_indices:
        _ensure_openrouter_configured()

    resolved_genre_id = _resolve_effective_genre_id(
        request.settings.genre,
        request.settings.bpm,
        request.settings.key_mode,
    )
    genre_pack = get_genre(resolved_genre_id)
    has_explicit_chords = any(symbol.strip() for symbol in request.settings.chords)

    working_tracks = list(request.tracks)
    regenerated_set, total_clamped = _run_symbolic_tracks_batch(
        symbolic_indices=symbolic_indices,
        roles=roles,
        working_tracks=working_tracks,
        synced_symbolic_context=synced_symbolic_context,
        settings=request.settings,
        genre_pack=genre_pack,
        has_explicit_chords=has_explicit_chords,
        base_variation=request.variation,
    )

    failed_set: set[int] = set()
    warnings: list[str] = []
    ai_usages: list[UsageStats] = []
    if ai_indices:
        llm_client = OpenRouterClient()

        async def _regen_one(idx: int) -> tuple[TrackData, UsageStats]:
            orig_track = working_tracks[idx]
            track_role = roles[idx]
            other_tracks = [t for j, t in enumerate(working_tracks) if j != idx]
            prompt = (
                orig_track.prompt.strip() or orig_track.musical_summary.strip() or orig_track.name
            )
            track_settings = request.settings.model_copy(update={"bars": orig_track.bars})
            ref_genre, ref_name, ref_bars_json = _resolve_genre_and_reference(
                request.settings,
                request.reference_id,
                role=track_role,
                genre_id_override=resolved_genre_id,
                prompt=prompt,
            )
            effective_genre = ref_genre or genre_pack
            if orig_track.locked_bars:
                refinement_prompt = (
                    f"Freshly regenerate ONLY the unlocked bars with a new musical idea for "
                    f"{prompt!r} while keeping all locked bars identical and seamlessly matching "
                    "their feel, groove, and register."
                )
                return await llm_client.refine_track(
                    settings=track_settings,
                    target_track=orig_track,
                    refinement_prompt=refinement_prompt,
                    other_tracks=other_tracks,
                    instrument_id=None,
                    model=request.model,
                    genre=effective_genre,
                    reference_name=ref_name,
                    reference_bars_json=ref_bars_json,
                )
            return await llm_client.generate_track(
                settings=track_settings,
                prompt=prompt,
                instrument_id=orig_track.instrument_id,
                existing_tracks=other_tracks,
                model=request.model,
                jev_role=track_role,
                genre=effective_genre,
                reference_name=ref_name,
                reference_bars_json=ref_bars_json,
            )

        failed_set, warnings, ai_usages, ai_clamped = await _gather_ai_track_batch(
            ai_indices=ai_indices,
            roles=roles,
            working_tracks=working_tracks,
            updated_set=regenerated_set,
            worker=_regen_one,
            failure_verb="regenerate",
        )
        total_clamped += ai_clamped

    usage = _aggregate_resync_usage(ai_usages, "regenerate_unlocked", total_clamped)

    return RegenerateUnlockedResponse(
        tracks=working_tracks,
        regenerated_track_ids=[
            request.tracks[i].id for i in range(len(request.tracks)) if i in regenerated_set
        ],
        skipped_track_ids=[
            request.tracks[i].id for i in range(len(request.tracks)) if i in skipped_set
        ],
        failed_track_ids=[
            request.tracks[i].id for i in range(len(request.tracks)) if i in failed_set
        ],
        warnings=warnings,
        usage=usage,
    )


@app.post("/api/export/midi")
def export_loop_midi(request: ExportMidiRequest) -> Response:
    """Compile and download the combined 8-bar loop as a Standard MIDI File."""
    try:
        midi_bytes = compile_loop_midi(
            settings=request.settings,
            tracks=request.tracks,
            include_muted=request.include_muted,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    key_slug = _slugify_filename(f"{request.settings.key_root}-{request.settings.key_mode}")
    filename = f"bar1-{key_slug}-{request.settings.bpm}bpm.mid"
    return Response(
        content=midi_bytes,
        media_type="audio/midi",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/export/track-midi")
def export_track_midi(request: ExportTrackMidiRequest) -> Response:
    """Compile and download a single track as an 8-bar Standard MIDI File."""
    try:
        midi_bytes = compile_track_midi(settings=request.settings, track=request.track)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    track_slug = _slugify_filename(request.track.name)
    filename = f"{track_slug}-{request.settings.bpm}bpm.mid"
    return Response(
        content=midi_bytes,
        media_type="audio/midi",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
