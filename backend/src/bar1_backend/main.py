"""FastAPI entrypoint for Bar1 backend."""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Annotated

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile

from bar1_backend.arrangement import analyze_arrangement
from bar1_backend.arrangements import ArrangementLibrary
from bar1_backend.catalog import (
    DEFAULT_QUICK_IDEAS,
    INSTRUMENTS,
    INSTRUMENTS_BY_ID,
    KEY_MODES,
    KEY_ROOTS,
    MODE_LABELS,
    MODEL_PRESETS,
    MUSICAL_ROLES,
    MusicalRole,
    get_instrument,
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
from bar1_backend.jev import JevClient, JevConfig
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
    ComposeTrackRequest,
    ComposeTrackResponse,
    ExportMidiRequest,
    ExportTrackMidiRequest,
    ExtendTrackRequest,
    GenerateTrackRequest,
    GenreSummary,
    LoopSettings,
    QuickIdea,
    RefineTrackRequest,
    RenameArrangementRequest,
    SaveArrangementRequest,
    SavedArrangement,
    SavedArrangementSummary,
    SuggestChordsRequest,
    SuggestChordsResponse,
    SuggestIdeasRequest,
    SuggestIdeasResponse,
    TrackData,
    TrackGenerationResponse,
    UsageStats,
)
from bar1_backend.symbolic import compose_symbolic_track, resolve_effective_bars_chords
from bar1_backend.theory import apply_deterministic_transform, infer_chords_from_tracks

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


@app.post("/api/chords/suggest", response_model=SuggestChordsResponse)
def suggest_chords(request: SuggestChordsRequest) -> SuggestChordsResponse:
    """Suggest a 4-bar or 8-bar chord chart for a genre, key, and mode."""
    chords, genre_used = suggest_chord_progression(
        genre_id=request.genre,
        key_root=request.key_root,
        key_mode=request.key_mode,
        variation=request.variation,
        bars=request.bars,
    )
    return SuggestChordsResponse(
        chords=chords,
        chord_tones=describe_chord_tones(chords, bars=request.bars),
        genre_used=genre_used,
    )


@app.post("/api/suggestions", response_model=SuggestIdeasResponse)
async def suggest_ideas(request: SuggestIdeasRequest) -> SuggestIdeasResponse:
    """Suggest 4 complementary next-layer prompt chips, failing open to curated ideas."""
    or_config = OpenRouterConfig.from_env()
    llm_client = OpenRouterClient(config=or_config)
    try:
        ideas = await llm_client.suggest_next_ideas(
            settings=request.settings,
            existing_tracks=request.existing_tracks,
            exclude_labels=request.exclude_labels,
        )
        if ideas:
            return SuggestIdeasResponse(
                ideas=ideas,
                model_used=or_config.suggestions_model,
                fallback_used=False,
            )
    except MissingApiKeyError:
        pass
    except (OpenRouterRequestError, GenerationParseError) as exc:
        logger.warning("Suggestions request failed open to curated fallback: %s", exc)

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

    return TrackGenerationResponse(track=track, usage=usage)


@app.post("/api/tracks/refine", response_model=TrackGenerationResponse)
async def refine_track(request: RefineTrackRequest) -> TrackGenerationResponse:
    """Refine a single track; applies instant Jev deterministic edits when confident."""
    if request.instrument_id is not None:
        try:
            get_instrument(request.instrument_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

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

    resolved_inst_id = request.instrument_id or request.target_track.instrument_id
    instrument = INSTRUMENTS_BY_ID.get(resolved_inst_id)
    resolved_role = resolve_refine_musical_role(
        request.refinement_prompt,
        request.target_track,
        instrument,
        requested_instrument_id=request.instrument_id,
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

    resolved_role = resolve_musical_role(None, request.target_track.prompt, instrument)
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
    arrangement = analyze_arrangement(
        existing_tracks=request.existing_tracks,
        settings=request.settings,
        instrument=instrument,
        genre=genre_pack,
        role=request.role,
        loop_bars=request.settings.bars,
    )
    track = compose_symbolic_track(
        settings=request.settings,
        role=request.role,
        instrument=instrument,
        genre=genre_pack,
        effective_chords=effective_chords,
        variation=request.variation,
        arrangement=arrangement,
    )

    report = critique_track(
        track=track,
        settings=request.settings,
        instrument=instrument,
        existing_tracks=request.existing_tracks,
        genre=genre_pack,
        role=request.role,
        effective_chords=effective_chords,
    )
    clamped_count = 0
    if any(issue.category in CLAMPABLE_CATEGORIES for issue in report.hard_issues):
        track, clamped_count = clamp_track_violations(
            track=track,
            settings=request.settings,
            instrument=instrument,
            genre=genre_pack,
            role=request.role,
            effective_chords=effective_chords,
            existing_tracks=request.existing_tracks,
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
