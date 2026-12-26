"""OpenRouter Chat Completions client with structured JSON extraction and repair retry."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Any, Literal

import httpx
from pydantic import BaseModel, ValidationError

from bar1_backend.arrangement import ArrangementContext, analyze_arrangement
from bar1_backend.catalog import (
    DEFAULT_MODEL,
    DEFAULT_OPENROUTER_BASE_URL,
    DEFAULT_SUGGESTIONS_FALLBACK_MODEL,
    DEFAULT_SUGGESTIONS_MODEL,
    INSTRUMENTS_BY_ID,
    InstrumentSpec,
    LoopBars,
    MusicalRole,
    QuickIdea,
    SymbolicRole,
    get_instrument,
    infer_role_from_instrument,
)
from bar1_backend.chord_engine import validate_chord_bar
from bar1_backend.critic import (
    CLAMPABLE_CATEGORIES,
    CriticReport,
    clamp_track_violations,
    evaluate_candidate_metrics,
)
from bar1_backend.genres import (
    GENRES_BY_ID,
    GenrePack,
    resolve_musical_role,
    suggest_chord_progression,
)
from bar1_backend.melody_compiler import compile_melody_blueprint, parse_melody_blueprint
from bar1_backend.prompts import (
    CHORD_SYSTEM_PROMPT,
    EXTEND_SYSTEM_PROMPT,
    SUGGESTIONS_SYSTEM_PROMPT,
    SYSTEM_PROMPT,
    build_chord_assist_user_prompt,
    build_extend_user_prompt,
    build_generate_user_prompt,
    build_refine_user_prompt,
    build_suggestions_user_prompt,
    resolve_refine_musical_role,
)
from bar1_backend.schemas import ChordSpice, LoopSettings, NoteEvent, TrackData, UsageStats
from bar1_backend.symbolic import (
    SymbolicDirective,
    compile_symbolic_directive,
    parse_symbolic_directive,
    resolve_effective_bars_chords,
)
from bar1_backend.theory import (
    chord_pitch_classes,
    infer_chords_from_tracks,
    normalize_extend_bars,
    normalize_llm_bars,
    splice_extended_notes,
    splice_locked_bars,
)

_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.DOTALL | re.IGNORECASE)
logger = logging.getLogger(__name__)


class MissingApiKeyError(RuntimeError):
    """Raised when OPENROUTER_API_KEY is missing from environment configuration."""


class OpenRouterRequestError(RuntimeError):
    """Raised when the OpenRouter HTTP API returns an error or network failure."""


class GenerationParseError(ValueError):
    """Raised when the model output cannot be parsed into valid 4-bar or 8-bar MIDI notes."""


BlueprintMode = Literal["symbolic", "melody_blueprint", "raw_bars"]


class _RawGeneratedTrack(BaseModel):
    name: str
    instrument_id: str | None = None
    musical_summary: str = ""
    bars: dict[str, Any] | None = None
    symbolic: dict[str, Any] | None = None
    melody_blueprint: dict[str, Any] | None = None


class _RawExtendedTrack(BaseModel):
    musical_summary: str = ""
    bars: dict[str, Any]


class ComposedChordsResult(BaseModel):
    """Validated chord progression composed by OpenRouter LLM."""

    title: str
    feeling: str
    chords: list[str]
    roman_numerals: list[str]


_VALID_REASONING_EFFORTS: frozenset[str] = frozenset({"none", "minimal", "low", "medium", "high"})
_MELODY_ROLES: frozenset[str] = frozenset({"melody", "counter_melody"})
_PAIRED_TEMPERATURES: tuple[float, ...] = (0.65, 0.85, 0.75)


@dataclass(frozen=True)
class OpenRouterConfig:
    """Runtime OpenRouter settings resolved from environment variables."""

    api_key: str
    default_model: str = DEFAULT_MODEL
    suggestions_model: str = DEFAULT_SUGGESTIONS_MODEL
    suggestions_fallback_model: str = DEFAULT_SUGGESTIONS_FALLBACK_MODEL
    base_url: str = DEFAULT_OPENROUTER_BASE_URL
    timeout_seconds: float = 45.0
    melody_best_of_n: int = 3
    melody_reasoning_effort: str = "low"

    @classmethod
    def from_env(cls) -> OpenRouterConfig:
        """Build OpenRouterConfig from environment variables."""
        timeout_raw = os.getenv("OPENROUTER_TIMEOUT_SECONDS", "45").strip()
        try:
            timeout = max(5.0, float(timeout_raw))
        except ValueError:
            timeout = 45.0
        best_of_n_raw = os.getenv("OPENROUTER_MELODY_BEST_OF_N", "3").strip()
        try:
            melody_best_of_n = max(1, min(3, int(best_of_n_raw)))
        except ValueError:
            melody_best_of_n = 3
        effort_raw = os.getenv("OPENROUTER_MELODY_REASONING_EFFORT", "low").strip().lower()
        melody_reasoning_effort = effort_raw if effort_raw in _VALID_REASONING_EFFORTS else "low"
        return cls(
            api_key=os.getenv("OPENROUTER_API_KEY", "").strip(),
            default_model=os.getenv("OPENROUTER_DEFAULT_MODEL", "").strip() or DEFAULT_MODEL,
            suggestions_model=(
                os.getenv("OPENROUTER_SUGGESTIONS_MODEL", "").strip() or DEFAULT_SUGGESTIONS_MODEL
            ),
            suggestions_fallback_model=(
                os.getenv("OPENROUTER_SUGGESTIONS_FALLBACK_MODEL", "").strip()
                or DEFAULT_SUGGESTIONS_FALLBACK_MODEL
            ),
            base_url=os.getenv("OPENROUTER_BASE_URL", "").strip() or DEFAULT_OPENROUTER_BASE_URL,
            timeout_seconds=timeout,
            melody_best_of_n=melody_best_of_n,
            melody_reasoning_effort=melody_reasoning_effort,
        )


def extract_json_object(raw_text: str) -> dict[str, Any]:
    """Extract a JSON object from raw model text, stripping markdown fences or prose."""
    text = raw_text.strip()
    if not text:
        raise GenerationParseError("Model returned an empty response.")

    fence_match = _FENCE_RE.search(text)
    if fence_match is not None:
        text = fence_match.group(1).strip()

    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start == -1 or end <= start:
            raise GenerationParseError("Model response did not contain a JSON object.") from None
        try:
            parsed = json.loads(text[start : end + 1])
        except json.JSONDecodeError as exc:
            raise GenerationParseError(f"Malformed JSON from model: {exc}") from exc

    if not isinstance(parsed, dict):
        raise GenerationParseError("Model JSON root must be an object.")
    return parsed


def build_openrouter_headers(api_key: str) -> dict[str, str]:
    """Build standard JSON headers for OpenRouter HTTP endpoints."""
    return {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "HTTP-Referer": "http://localhost:5173",
        "X-Title": "Bar1",
    }


async def post_openrouter_json(
    url: str,
    headers: dict[str, str],
    body: dict[str, Any],
    timeout_seconds: float,
    http_client: httpx.AsyncClient | None = None,
) -> httpx.Response:
    """POST JSON to an OpenRouter endpoint, reusing a pooled client when supplied."""
    if http_client is not None:
        return await http_client.post(
            url,
            headers=headers,
            json=body,
            timeout=timeout_seconds,
        )
    async with httpx.AsyncClient(timeout=timeout_seconds) as client:
        return await client.post(url, headers=headers, json=body)


def extract_tokens_and_cost(payload: dict[str, Any]) -> tuple[int, float | None]:
    """Extract (prompt_or_total_tokens, cost_usd) from an OpenRouter/Jev JSON payload."""
    usage = payload.get("usage")
    if not isinstance(usage, dict):
        return 0, None
    tokens = int(usage.get("prompt_tokens") or usage.get("total_tokens") or 0)
    raw_cost = usage.get("cost")
    cost = float(raw_cost) if isinstance(raw_cost, (int, float)) else None
    return tokens, cost


def _parse_usage(model: str, payload: dict[str, Any]) -> UsageStats:
    usage = payload.get("usage")
    if not isinstance(usage, dict):
        return UsageStats(model=model)
    prompt_tokens = int(usage.get("prompt_tokens") or 0)
    completion_tokens = int(usage.get("completion_tokens") or 0)
    total_tokens = int(usage.get("total_tokens") or (prompt_tokens + completion_tokens))
    raw_cost = usage.get("cost")
    cost_usd = float(raw_cost) if isinstance(raw_cost, (int, float)) else None
    return UsageStats(
        model=str(payload.get("model") or model),
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
        cost_usd=cost_usd,
        routed_via="llm",
    )


def merge_usage(base: UsageStats, extra: UsageStats) -> UsageStats:
    """Merge usage counters, cost, and metadata from an extra LLM/repair call onto base."""
    total_cost: float | None = None
    if base.cost_usd is not None or extra.cost_usd is not None:
        total_cost = round((base.cost_usd or 0.0) + (extra.cost_usd or 0.0), 8)
    return UsageStats(
        model=extra.model or base.model,
        prompt_tokens=base.prompt_tokens + extra.prompt_tokens,
        completion_tokens=base.completion_tokens + extra.completion_tokens,
        total_tokens=base.total_tokens + extra.total_tokens,
        cost_usd=total_cost,
        routed_via=extra.routed_via,
        jev_action=extra.jev_action,
        symbolic_engine=extra.symbolic_engine,
        critic_repaired=base.critic_repaired or extra.critic_repaired,
        critic_clamped=base.critic_clamped + extra.critic_clamped,
        best_of_n=max(base.best_of_n, extra.best_of_n),
        reasoning_effort=extra.reasoning_effort or base.reasoning_effort,
        blueprint_mode=extra.blueprint_mode or base.blueprint_mode,
    )


_merge_usage = merge_usage


def _select_sampling_policy(
    role: MusicalRole | None,
    mode: Literal["generate", "refine", "extend"],
    config: OpenRouterConfig,
) -> tuple[int, str, tuple[float, ...]]:
    """Return `(best_of_n, reasoning_effort, temperatures)` for role and generation mode."""
    effort = (
        config.melody_reasoning_effort
        if config.melody_reasoning_effort in _VALID_REASONING_EFFORTS
        else "low"
    )
    if role in _MELODY_ROLES:
        if mode in {"generate", "extend"}:
            n = max(1, min(3, config.melody_best_of_n))
            temps = (0.7,) if n == 1 else _PAIRED_TEMPERATURES[:n]
            return n, effort, temps
        return 1, effort, (0.7,)
    return 1, "minimal", (0.7,)


@dataclass(frozen=True)
class _ParsedCandidate:
    index: int
    raw_text: str
    track: TrackData
    instrument: InstrumentSpec
    resolved_role: MusicalRole | None
    symbolic_engine: SymbolicRole | None
    effective_chords: list[str] | None
    report: CriticReport
    melodic_craft: float
    blueprint_mode: BlueprintMode | None = None

    @property
    def selection_key(self) -> tuple[float, int, float, int]:
        return (self.report.score, -len(self.report.hard_issues), self.melodic_craft, -self.index)

    @property
    def quality_key(self) -> tuple[float, int, float]:
        return (self.report.score, -len(self.report.hard_issues), self.melodic_craft)


def _resolve_directive_chords(
    directive: SymbolicDirective,
    settings: LoopSettings,
    genre: GenrePack | None,
    effective_chords: list[str] | None,
    chords_locked: bool,
    loop_bars: LoopBars,
) -> list[str]:
    """Resolve chords: locked explicit/inferred -> directive.chords -> genre suggestion."""
    locked_source = effective_chords if effective_chords is not None else settings.chords
    if chords_locked and any(symbol.strip() for symbol in locked_source):
        return resolve_effective_bars_chords(
            list(locked_source),
            settings.key_root,
            settings.key_mode,
            loop_bars,
        )

    if directive.chords:
        has_valid_chord = False
        for symbol in directive.chords:
            root_pc, _, tone_pcs = chord_pitch_classes(symbol)
            if root_pc is not None and tone_pcs:
                has_valid_chord = True
                break
        if has_valid_chord:
            return resolve_effective_bars_chords(
                directive.chords,
                settings.key_root,
                settings.key_mode,
                loop_bars,
            )

    genre_id = (
        genre.id
        if genre is not None
        else (settings.genre if settings.genre != "auto" else "lofi_neosoul")
    )
    suggested, _ = suggest_chord_progression(
        genre_id=genre_id,
        key_root=settings.key_root,
        key_mode=settings.key_mode,
        variation=directive.variation,
        bars=loop_bars,
    )
    return resolve_effective_bars_chords(
        suggested,
        settings.key_root,
        settings.key_mode,
        loop_bars,
    )


def resolve_effective_chords(
    settings: LoopSettings,
    source_tracks: list[TrackData],
    loop_bars: int,
) -> tuple[list[str], bool]:
    """Return explicit settings chords scoped to loop_bars, or infer from source_tracks."""
    scoped = settings.chords[:loop_bars]
    if any(symbol.strip() for symbol in scoped):
        return list(scoped), False
    if not any(track.notes for track in source_tracks):
        return list(scoped), False
    inferred = infer_chords_from_tracks(
        source_tracks,
        key_root=settings.key_root,
        key_mode=settings.key_mode,
        loop_bars=loop_bars,
    )
    return inferred, any(symbol.strip() for symbol in inferred)


def splice_track_locked_bars(
    track: TrackData,
    original_notes: list[NoteEvent],
    locked_bars: list[int],
    loop_bars: int,
) -> TrackData:
    """Splice preserved locked bars back onto track while retaining locked_bars metadata."""
    if not locked_bars:
        return track
    spliced_notes = splice_locked_bars(
        original_notes,
        track.notes,
        locked_bars,
        loop_bars=loop_bars,
    )
    return track.model_copy(
        update={
            "notes": spliced_notes,
            "locked_bars": list(locked_bars),
        }
    )


def _build_critic_repair_prompt(
    report: CriticReport,
    instrument: InstrumentSpec,
    bars_spec: str,
) -> str:
    """Format concise bar-by-bar hard issues and soft advisories for 1-shot musical repair."""
    lines = [
        "Your previous take had music-theory or stylistic violations that must be fixed:",
        *[f"- [HARD] {issue.message}" for issue in report.hard_issues],
    ]
    if report.soft_issues:
        lines.append("Soft advisories to improve while fixing the hard issues:")
        lines.extend(f"- [SOFT] {issue.message}" for issue in report.soft_issues)
    lines.append(
        f"Return ONLY the corrected valid JSON matching the exact schema with {bars_spec}, "
        f"staying inside {instrument.label} range {instrument.octave_range} and resolving "
        "every [HARD] issue above while preserving musical groove."
    )
    return "\n".join(lines)


def _coerce_message_text(payload: dict[str, Any]) -> str:
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices:
        raise OpenRouterRequestError("OpenRouter returned no choices.")
    message = choices[0].get("message") if isinstance(choices[0], dict) else None
    if not isinstance(message, dict):
        raise OpenRouterRequestError("OpenRouter choice was missing message content.")
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = [
            str(item.get("text", ""))
            for item in content
            if isinstance(item, dict) and item.get("type") == "text"
        ]
        return "".join(parts)
    raise OpenRouterRequestError("OpenRouter message content was empty.")


def _prepare_generate_prompt(
    *,
    settings: LoopSettings,
    prompt: str,
    instrument: InstrumentSpec | None,
    existing_tracks: list[TrackData],
    jev_role: str | None,
    jev_density_label: str | None,
    genre: GenrePack | None,
    reference_name: str | None,
    reference_bars_json: str | None,
    resolved_role: MusicalRole | None,
) -> tuple[list[str], ArrangementContext, str]:
    effective_chords, chords_inferred = resolve_effective_chords(
        settings=settings,
        source_tracks=existing_tracks,
        loop_bars=settings.bars,
    )
    arrangement = analyze_arrangement(
        existing_tracks=existing_tracks,
        settings=settings,
        instrument=instrument,
        genre=genre,
        role=resolved_role,
        loop_bars=settings.bars,
    )
    user_prompt = build_generate_user_prompt(
        settings=settings,
        prompt=prompt,
        instrument=instrument,
        existing_tracks=existing_tracks,
        jev_role=jev_role,
        jev_density_label=jev_density_label,
        genre=genre,
        reference_name=reference_name,
        reference_bars_json=reference_bars_json,
        effective_chords=effective_chords,
        chords_inferred=chords_inferred,
        resolved_role=resolved_role,
        arrangement=arrangement,
    )
    return effective_chords, arrangement, user_prompt


def _prepare_refine_prompt(
    *,
    settings: LoopSettings,
    target_track: TrackData,
    refinement_prompt: str,
    other_tracks: list[TrackData],
    instrument: InstrumentSpec,
    genre: GenrePack | None,
    reference_name: str | None,
    reference_bars_json: str | None,
    resolved_role: MusicalRole | None,
) -> tuple[list[str], ArrangementContext, str]:
    effective_chords, chords_inferred = resolve_effective_chords(
        settings=settings,
        source_tracks=other_tracks,
        loop_bars=target_track.bars,
    )
    arrangement = analyze_arrangement(
        existing_tracks=other_tracks,
        settings=settings,
        instrument=instrument,
        genre=genre,
        role=resolved_role,
        loop_bars=target_track.bars,
    )
    user_prompt = build_refine_user_prompt(
        settings=settings,
        target_track=target_track,
        refinement_prompt=refinement_prompt,
        other_tracks=other_tracks,
        instrument=instrument,
        genre=genre,
        reference_name=reference_name,
        reference_bars_json=reference_bars_json,
        effective_chords=effective_chords,
        chords_inferred=chords_inferred,
        resolved_role=resolved_role,
        arrangement=arrangement,
    )
    return effective_chords, arrangement, user_prompt


def _prepare_extend_prompt(
    *,
    settings: LoopSettings,
    target_track: TrackData,
    other_tracks: list[TrackData],
    instrument: InstrumentSpec,
    genre: GenrePack | None,
    reference_name: str | None,
    reference_bars_json: str | None,
    resolved_role: MusicalRole | None,
) -> tuple[list[str], ArrangementContext, str]:
    source_tracks = other_tracks if any(track.notes for track in other_tracks) else [target_track]
    effective_chords, chords_inferred = resolve_effective_chords(
        settings=settings,
        source_tracks=source_tracks,
        loop_bars=8,
    )
    arrangement = analyze_arrangement(
        existing_tracks=other_tracks,
        settings=settings,
        instrument=instrument,
        genre=genre,
        role=resolved_role,
        loop_bars=8,
    )
    user_prompt = build_extend_user_prompt(
        settings=settings,
        target_track=target_track,
        other_tracks=other_tracks,
        instrument=instrument,
        genre=genre,
        reference_name=reference_name,
        reference_bars_json=reference_bars_json,
        effective_chords=effective_chords,
        chords_inferred=chords_inferred,
        resolved_role=resolved_role,
        arrangement=arrangement,
    )
    return effective_chords, arrangement, user_prompt


class OpenRouterClient:
    """Async OpenRouter Chat Completions client with validation and 1-shot repair retry."""

    def __init__(
        self,
        config: OpenRouterConfig | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self._config = config or OpenRouterConfig.from_env()
        self._http_client = http_client

    async def _post_completion(
        self,
        model: str,
        messages: list[dict[str, str]],
        include_reasoning: bool = True,
        include_response_format: bool = True,
        temperature: float = 0.7,
        reasoning_effort: str = "minimal",
    ) -> dict[str, Any]:
        if not self._config.api_key:
            raise MissingApiKeyError(
                "OPENROUTER_API_KEY is not configured. Copy .env.example to .env and add your key."
            )

        url = f"{self._config.base_url.rstrip('/')}/chat/completions"
        headers = build_openrouter_headers(self._config.api_key)
        body: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
        }
        if include_response_format:
            body["response_format"] = {"type": "json_object"}
        if include_reasoning and reasoning_effort != "none":
            body["reasoning"] = {"effort": reasoning_effort, "exclude": True}

        try:
            response = await post_openrouter_json(
                url,
                headers,
                body,
                self._config.timeout_seconds,
                self._http_client,
            )
        except httpx.HTTPError as exc:
            raise OpenRouterRequestError(f"OpenRouter network request failed: {exc}") from exc

        # Some model hosts reject `reasoning` or `response_format` with HTTP 400; retry without.
        if response.status_code == 400 and (include_reasoning or include_response_format):
            detail_lower = response.text.lower()
            if (
                include_response_format
                and "response_format" in detail_lower
                and "reasoning" not in detail_lower
            ):
                return await self._post_completion(
                    model,
                    messages,
                    include_reasoning=include_reasoning,
                    include_response_format=False,
                    temperature=temperature,
                    reasoning_effort=reasoning_effort,
                )
            if include_reasoning and reasoning_effort != "none":
                return await self._post_completion(
                    model,
                    messages,
                    include_reasoning=False,
                    include_response_format=include_response_format,
                    temperature=temperature,
                    reasoning_effort=reasoning_effort,
                )
            if include_response_format:
                return await self._post_completion(
                    model,
                    messages,
                    include_reasoning=False,
                    include_response_format=False,
                    temperature=temperature,
                    reasoning_effort=reasoning_effort,
                )

        if response.status_code >= 400:
            detail = response.text[:300].strip()
            raise OpenRouterRequestError(
                f"OpenRouter returned HTTP {response.status_code}: {detail}"
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise OpenRouterRequestError("OpenRouter returned invalid JSON envelope.") from exc

        if not isinstance(data, dict):
            raise OpenRouterRequestError("OpenRouter response envelope was not a JSON object.")
        return data

    def _parse_track_response_with_chords(
        self,
        raw_text: str,
        requested_instrument: InstrumentSpec | None,
        prompt: str,
        settings: LoopSettings,
        genre: GenrePack | None = None,
        effective_chords: list[str] | None = None,
        chords_locked: bool = False,
        track_id: str | None = None,
        volume: float = 0.8,
        muted: bool = False,
        solo: bool = False,
        loop_bars: LoopBars = 8,
        existing_tracks: list[TrackData] | None = None,
        arrangement: ArrangementContext | None = None,
    ) -> tuple[TrackData, SymbolicRole | None, list[str] | None, BlueprintMode]:
        raw_obj = extract_json_object(raw_text)
        try:
            parsed = _RawGeneratedTrack.model_validate(raw_obj)
        except ValidationError as exc:
            raise GenerationParseError(str(exc)) from exc

        if requested_instrument is not None:
            resolved_instrument_id = requested_instrument.id
        elif parsed.instrument_id and parsed.instrument_id in INSTRUMENTS_BY_ID:
            resolved_instrument_id = parsed.instrument_id
        else:
            resolved_instrument_id = "acoustic_grand_piano"
        resolved_instrument = get_instrument(resolved_instrument_id)

        notes: list[NoteEvent] | None = None
        symbolic_engine: SymbolicRole | None = None
        resolved_chords: list[str] | None = None
        blueprint_mode: BlueprintMode = "raw_bars"
        symbolic_err: Exception | None = None
        blueprint_err: Exception | None = None

        if parsed.symbolic is not None:
            try:
                directive = parse_symbolic_directive(parsed.symbolic)
                directive_chords = _resolve_directive_chords(
                    directive=directive,
                    settings=settings,
                    genre=genre,
                    effective_chords=effective_chords,
                    chords_locked=chords_locked,
                    loop_bars=loop_bars,
                )
                compiled_notes = compile_symbolic_directive(
                    directive=directive,
                    settings=settings,
                    instrument=resolved_instrument,
                    genre=genre,
                    effective_chords=directive_chords,
                    loop_bars=loop_bars,
                    arrangement=arrangement,
                )
                if not compiled_notes:
                    raise ValueError("Symbolic directive compiled to zero notes.")
                notes = compiled_notes
                symbolic_engine = directive.engine
                resolved_chords = directive_chords
                blueprint_mode = "symbolic"
            except (ValidationError, ValueError) as exc:
                symbolic_err = exc

        if notes is None and parsed.melody_blueprint is not None:
            try:
                blueprint = parse_melody_blueprint(parsed.melody_blueprint)
                locked_source = (
                    effective_chords if effective_chords is not None else settings.chords
                )
                if chords_locked and any(symbol.strip() for symbol in locked_source):
                    bp_chords = resolve_effective_bars_chords(
                        list(locked_source),
                        settings.key_root,
                        settings.key_mode,
                        loop_bars,
                    )
                elif blueprint.chords:
                    bp_chords = resolve_effective_bars_chords(
                        list(blueprint.chords),
                        settings.key_root,
                        settings.key_mode,
                        loop_bars,
                    )
                elif any(symbol.strip() for symbol in locked_source):
                    bp_chords = resolve_effective_bars_chords(
                        list(locked_source),
                        settings.key_root,
                        settings.key_mode,
                        loop_bars,
                    )
                else:
                    bp_chords = []
                compiled_blueprint = (
                    replace(blueprint, chords=None)
                    if chords_locked and blueprint.chords is not None
                    else blueprint
                )
                compiled_melody = compile_melody_blueprint(
                    blueprint=compiled_blueprint,
                    settings=settings,
                    instrument=resolved_instrument,
                    genre=genre,
                    effective_chords=bp_chords,
                    loop_bars=loop_bars,
                    existing_tracks=existing_tracks,
                    arrangement=arrangement,
                )
                if not compiled_melody:
                    raise ValueError("Melody blueprint compiled to zero notes.")
                notes = compiled_melody
                symbolic_engine = None
                resolved_chords = bp_chords or None
                blueprint_mode = "melody_blueprint"
            except (ValidationError, ValueError) as exc:
                blueprint_err = exc

        if notes is None:
            if parsed.bars is not None:
                try:
                    notes = normalize_llm_bars(parsed.bars, loop_bars=loop_bars)
                except ValueError as exc:
                    raise GenerationParseError(str(exc)) from exc
                symbolic_engine = None
                resolved_chords = None
                blueprint_mode = "raw_bars"
            elif blueprint_err is not None:
                raise GenerationParseError(str(blueprint_err)) from blueprint_err
            elif symbolic_err is not None:
                raise GenerationParseError(str(symbolic_err)) from symbolic_err
            else:
                raise GenerationParseError(
                    "Model response must include valid 'bars', 'symbolic', or "
                    "'melody_blueprint' content."
                )

        clean_name = parsed.name.strip()[:120] or resolved_instrument.label
        track = TrackData(
            id=track_id or uuid.uuid4().hex[:12],
            name=clean_name,
            instrument_id=resolved_instrument_id,
            prompt=prompt,
            musical_summary=parsed.musical_summary.strip()[:500],
            notes=notes,
            bars=loop_bars,
            muted=muted,
            solo=solo,
            volume=volume,
        )
        return track, symbolic_engine, resolved_chords, blueprint_mode

    def _parse_extend_response(
        self,
        raw_text: str,
        target_track: TrackData,
    ) -> TrackData:
        raw_obj = extract_json_object(raw_text)
        try:
            parsed = _RawExtendedTrack.model_validate(raw_obj)
            extension_notes = normalize_extend_bars(parsed.bars)
        except (ValidationError, ValueError) as exc:
            raise GenerationParseError(str(exc)) from exc

        combined_notes = splice_extended_notes(target_track.notes, extension_notes)
        summary = parsed.musical_summary.strip()[:500] or target_track.musical_summary
        return target_track.model_copy(
            update={
                "notes": combined_notes,
                "bars": 8,
                "musical_summary": summary,
            }
        )

    async def _sample_candidates(
        self,
        model: str,
        messages: list[dict[str, str]],
        temperatures: tuple[float, ...],
        reasoning_effort: str,
    ) -> tuple[list[tuple[int, str]], UsageStats]:
        if len(temperatures) == 1:
            payload = await self._post_completion(
                model,
                messages,
                temperature=temperatures[0],
                reasoning_effort=reasoning_effort,
            )
            return [(0, _coerce_message_text(payload))], _parse_usage(model, payload)

        results = await asyncio.gather(
            *(
                self._post_completion(
                    model,
                    messages,
                    temperature=temp,
                    reasoning_effort=reasoning_effort,
                )
                for temp in temperatures
            ),
            return_exceptions=True,
        )
        raw_texts: list[tuple[int, str]] = []
        total_usage: UsageStats | None = None
        first_error: Exception | None = None

        for idx, res in enumerate(results):
            if isinstance(res, BaseException):
                if not isinstance(res, Exception):
                    raise res
                if first_error is None:
                    first_error = res
                continue
            usage = _parse_usage(model, res)
            total_usage = usage if total_usage is None else _merge_usage(total_usage, usage)
            try:
                raw_texts.append((idx, _coerce_message_text(res)))
            except OpenRouterRequestError as exc:
                if first_error is None:
                    first_error = exc

        if not raw_texts or total_usage is None:
            raise first_error or OpenRouterRequestError("OpenRouter returned no valid candidates.")
        return raw_texts, total_usage

    def _build_parsed_candidate(
        self,
        *,
        index: int,
        raw_text: str,
        track: TrackData,
        symbolic_engine: SymbolicRole | None,
        candidate_chords: list[str] | None,
        blueprint_mode: BlueprintMode | None,
        settings: LoopSettings,
        existing_tracks: list[TrackData],
        genre: GenrePack | None,
        role: MusicalRole | None,
        effective_chords: list[str] | None,
        check_bar_range: tuple[int, int],
        prompt: str = "",
    ) -> _ParsedCandidate:
        track_instrument = get_instrument(track.instrument_id)
        resolved_role = role or infer_role_from_instrument(track_instrument)
        cand_chords = candidate_chords if candidate_chords is not None else effective_chords
        report, craft = evaluate_candidate_metrics(
            track=track,
            settings=settings,
            instrument=track_instrument,
            existing_tracks=existing_tracks,
            genre=genre,
            role=resolved_role,
            effective_chords=cand_chords,
            check_bar_range=check_bar_range,
            prompt=prompt,
        )
        return _ParsedCandidate(
            index=index,
            raw_text=raw_text,
            track=track,
            instrument=track_instrument,
            resolved_role=resolved_role,
            symbolic_engine=symbolic_engine,
            effective_chords=cand_chords,
            report=report,
            melodic_craft=craft,
            blueprint_mode=blueprint_mode,
        )

    def _parse_and_score_candidates(
        self,
        *,
        raw_texts: list[tuple[int, str]],
        parse_initial: Callable[
            [str], tuple[TrackData, SymbolicRole | None, list[str] | None, BlueprintMode | None]
        ],
        settings: LoopSettings,
        existing_tracks: list[TrackData],
        genre: GenrePack | None,
        role: MusicalRole | None,
        effective_chords: list[str] | None,
        check_bar_range: tuple[int, int],
        prompt: str,
    ) -> tuple[list[_ParsedCandidate], GenerationParseError | None]:
        candidates: list[_ParsedCandidate] = []
        first_parse_err: GenerationParseError | None = None
        for idx, raw_text in raw_texts:
            try:
                parsed_track, parsed_engine, parsed_chords, parsed_bp_mode = parse_initial(raw_text)
            except GenerationParseError as exc:
                if first_parse_err is None:
                    first_parse_err = exc
                continue
            candidates.append(
                self._build_parsed_candidate(
                    index=idx,
                    raw_text=raw_text,
                    track=parsed_track,
                    symbolic_engine=parsed_engine,
                    candidate_chords=parsed_chords,
                    blueprint_mode=parsed_bp_mode,
                    settings=settings,
                    existing_tracks=existing_tracks,
                    genre=genre,
                    role=role,
                    effective_chords=effective_chords,
                    check_bar_range=check_bar_range,
                    prompt=prompt,
                )
            )
            # Release the GIL between candidates so the event loop stays responsive.
            time.sleep(0)
        return candidates, first_parse_err

    def _parse_and_score_single(
        self,
        *,
        index: int,
        raw_text: str,
        parse_fn: Callable[
            [str], tuple[TrackData, SymbolicRole | None, list[str] | None, BlueprintMode | None]
        ],
        settings: LoopSettings,
        existing_tracks: list[TrackData],
        genre: GenrePack | None,
        role: MusicalRole | None,
        effective_chords: list[str] | None,
        check_bar_range: tuple[int, int],
        prompt: str,
    ) -> _ParsedCandidate:
        rep_track, rep_engine, rep_chords, rep_bp_mode = parse_fn(raw_text)
        return self._build_parsed_candidate(
            index=index,
            raw_text=raw_text,
            track=rep_track,
            symbolic_engine=rep_engine,
            candidate_chords=rep_chords,
            blueprint_mode=rep_bp_mode,
            settings=settings,
            existing_tracks=existing_tracks,
            genre=genre,
            role=role,
            effective_chords=effective_chords,
            check_bar_range=check_bar_range,
            prompt=prompt,
        )

    async def _run_completion_with_critic(
        self,
        *,
        model: str,
        system_prompt: str,
        user_prompt: str,
        parse_initial: Callable[
            [str], tuple[TrackData, SymbolicRole | None, list[str] | None, BlueprintMode | None]
        ],
        parse_musical_repair: Callable[
            [str, InstrumentSpec],
            tuple[TrackData, SymbolicRole | None, list[str] | None, BlueprintMode | None],
        ],
        json_repair_prompt: Callable[[GenerationParseError], str],
        bars_spec: str,
        settings: LoopSettings,
        existing_tracks: list[TrackData],
        genre: GenrePack | None,
        role: MusicalRole | None,
        effective_chords: list[str] | None,
        check_bar_range: tuple[int, int],
        mode: Literal["generate", "refine", "extend"] = "generate",
        prompt: str = "",
    ) -> tuple[TrackData, UsageStats]:
        messages: list[dict[str, str]] = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]
        best_of_n, effort, temps = _select_sampling_policy(role, mode, self._config)
        raw_texts, total_usage = await self._sample_candidates(model, messages, temps, effort)

        candidates, first_parse_err = await asyncio.to_thread(
            self._parse_and_score_candidates,
            raw_texts=raw_texts,
            parse_initial=parse_initial,
            settings=settings,
            existing_tracks=existing_tracks,
            genre=genre,
            role=role,
            effective_chords=effective_chords,
            check_bar_range=check_bar_range,
            prompt=prompt,
        )

        json_repair_used = False
        if candidates:
            winner = max(candidates, key=lambda item: item.selection_key)
        else:
            assert first_parse_err is not None
            json_repair_used = True
            fallback_idx, fallback_raw = raw_texts[0]
            repair_messages = [
                *messages,
                {"role": "assistant", "content": fallback_raw},
                {"role": "user", "content": json_repair_prompt(first_parse_err)},
            ]
            repair_payload = await self._post_completion(
                model,
                repair_messages,
                temperature=0.7,
                reasoning_effort=effort,
            )
            repair_text = _coerce_message_text(repair_payload)
            total_usage = _merge_usage(total_usage, _parse_usage(model, repair_payload))
            winner = await asyncio.to_thread(
                self._parse_and_score_single,
                index=fallback_idx,
                raw_text=repair_text,
                parse_fn=parse_initial,
                settings=settings,
                existing_tracks=existing_tracks,
                genre=genre,
                role=role,
                effective_chords=effective_chords,
                check_bar_range=check_bar_range,
                prompt=prompt,
            )

        critic_repaired = False
        if winner.report.hard_issues and not json_repair_used:
            critic_prompt = _build_critic_repair_prompt(
                winner.report,
                instrument=winner.instrument,
                bars_spec=bars_spec,
            )
            critic_messages = [
                *messages,
                {"role": "assistant", "content": winner.raw_text},
                {"role": "user", "content": critic_prompt},
            ]
            repaired_candidate: _ParsedCandidate | None = None
            try:
                critic_payload = await self._post_completion(
                    model,
                    critic_messages,
                    temperature=0.7,
                    reasoning_effort=effort,
                )
                critic_text = _coerce_message_text(critic_payload)
                total_usage = _merge_usage(total_usage, _parse_usage(model, critic_payload))
                winner_instrument = winner.instrument
                repaired_candidate = await asyncio.to_thread(
                    self._parse_and_score_single,
                    index=winner.index,
                    raw_text=critic_text,
                    parse_fn=lambda text: parse_musical_repair(text, winner_instrument),
                    settings=settings,
                    existing_tracks=existing_tracks,
                    genre=genre,
                    role=role,
                    effective_chords=effective_chords,
                    check_bar_range=check_bar_range,
                    prompt=prompt,
                )
            except OpenRouterRequestError as exc:
                logger.warning("Musical critic repair request failed open: %s", exc)
            except GenerationParseError:
                pass

            if (
                repaired_candidate is not None
                and repaired_candidate.quality_key > winner.quality_key
            ):
                winner = repaired_candidate
                critic_repaired = True

        selected_track = winner.track
        clamped_count = 0
        if any(issue.category in CLAMPABLE_CATEGORIES for issue in winner.report.hard_issues):
            selected_track, clamped_count = await asyncio.to_thread(
                clamp_track_violations,
                track=selected_track,
                settings=settings,
                instrument=winner.instrument,
                genre=genre,
                role=winner.resolved_role,
                effective_chords=winner.effective_chords,
                check_bar_range=check_bar_range,
                existing_tracks=existing_tracks,
                prompt=prompt,
            )

        final_usage = total_usage.model_copy(
            update={
                "symbolic_engine": winner.symbolic_engine,
                "critic_repaired": critic_repaired,
                "critic_clamped": clamped_count,
                "best_of_n": best_of_n,
                "reasoning_effort": None if effort == "none" else effort,
                "blueprint_mode": winner.blueprint_mode,
            }
        )
        return selected_track, final_usage

    async def _complete_with_repair(
        self,
        model: str,
        user_prompt: str,
        requested_instrument: InstrumentSpec | None,
        prompt_text: str,
        settings: LoopSettings,
        existing_tracks: list[TrackData],
        genre: GenrePack | None = None,
        role: MusicalRole | None = None,
        effective_chords: list[str] | None = None,
        track_id: str | None = None,
        volume: float = 0.8,
        muted: bool = False,
        solo: bool = False,
        loop_bars: LoopBars = 8,
        mode: Literal["generate", "refine", "extend"] = "generate",
        arrangement: ArrangementContext | None = None,
        critic_prompt: str | None = None,
    ) -> tuple[TrackData, UsageStats]:
        chords_locked = bool(
            effective_chords and any(symbol.strip() for symbol in effective_chords)
        )

        def parse_take(
            raw_text: str, resolved_inst: InstrumentSpec | None = None
        ) -> tuple[TrackData, SymbolicRole | None, list[str] | None, BlueprintMode]:
            return self._parse_track_response_with_chords(
                raw_text,
                requested_instrument=requested_instrument or resolved_inst,
                prompt=prompt_text,
                settings=settings,
                genre=genre,
                effective_chords=effective_chords,
                chords_locked=chords_locked,
                track_id=track_id,
                volume=volume,
                muted=muted,
                solo=solo,
                loop_bars=loop_bars,
                existing_tracks=existing_tracks,
                arrangement=arrangement,
            )

        return await self._run_completion_with_critic(
            model=model,
            system_prompt=SYSTEM_PROMPT,
            user_prompt=user_prompt,
            parse_initial=lambda raw: parse_take(raw),
            parse_musical_repair=parse_take,
            json_repair_prompt=lambda err: (
                f"Your previous JSON failed validation ({err}). "
                f"Return ONLY valid JSON matching the schema with bars '1'..'{loop_bars}' "
                "and non-empty [pitch, beat_in_bar, duration_beats, velocity] tuples."
            ),
            bars_spec=f"bars '1'..'{loop_bars}'",
            settings=settings,
            existing_tracks=existing_tracks,
            genre=genre,
            role=role,
            effective_chords=effective_chords,
            check_bar_range=(1, loop_bars),
            mode=mode,
            prompt=critic_prompt if critic_prompt is not None else prompt_text,
        )

    async def generate_track(
        self,
        settings: LoopSettings,
        prompt: str,
        instrument_id: str | None,
        existing_tracks: list[TrackData],
        model: str | None = None,
        jev_role: str | None = None,
        jev_density_label: str | None = None,
        genre: GenrePack | None = None,
        reference_name: str | None = None,
        reference_bars_json: str | None = None,
    ) -> tuple[TrackData, UsageStats]:
        """Generate a new 4-bar or 8-bar track using the configured OpenRouter LLM."""
        chosen_model = (model or "").strip() or self._config.default_model
        instrument = get_instrument(instrument_id) if instrument_id else None
        resolved_role = resolve_musical_role(jev_role, prompt, instrument)
        tracks_snapshot = list(existing_tracks)
        effective_chords, arrangement, user_prompt = await asyncio.to_thread(
            _prepare_generate_prompt,
            settings=settings,
            prompt=prompt,
            instrument=instrument,
            existing_tracks=tracks_snapshot,
            jev_role=jev_role,
            jev_density_label=jev_density_label,
            genre=genre,
            reference_name=reference_name,
            reference_bars_json=reference_bars_json,
            resolved_role=resolved_role,
        )
        return await self._complete_with_repair(
            model=chosen_model,
            user_prompt=user_prompt,
            requested_instrument=instrument,
            prompt_text=prompt,
            settings=settings,
            existing_tracks=tracks_snapshot,
            genre=genre,
            role=resolved_role,
            effective_chords=effective_chords,
            loop_bars=settings.bars,
            mode="generate",
            arrangement=arrangement,
        )

    async def refine_track(
        self,
        settings: LoopSettings,
        target_track: TrackData,
        refinement_prompt: str,
        other_tracks: list[TrackData],
        instrument_id: str | None = None,
        model: str | None = None,
        genre: GenrePack | None = None,
        reference_name: str | None = None,
        reference_bars_json: str | None = None,
    ) -> tuple[TrackData, UsageStats]:
        """Refine an existing track via the configured OpenRouter LLM."""
        chosen_model = (model or "").strip() or self._config.default_model
        resolved_inst_id = instrument_id or target_track.instrument_id
        instrument = get_instrument(resolved_inst_id)
        resolved_role = resolve_refine_musical_role(
            refinement_prompt,
            target_track,
            instrument,
            requested_instrument_id=instrument_id,
        )
        other_tracks_snapshot = list(other_tracks)
        effective_chords, arrangement, user_prompt = await asyncio.to_thread(
            _prepare_refine_prompt,
            settings=settings,
            target_track=target_track,
            refinement_prompt=refinement_prompt,
            other_tracks=other_tracks_snapshot,
            instrument=instrument,
            genre=genre,
            reference_name=reference_name,
            reference_bars_json=reference_bars_json,
            resolved_role=resolved_role,
        )
        updated_track, usage = await self._complete_with_repair(
            model=chosen_model,
            user_prompt=user_prompt,
            requested_instrument=instrument,
            prompt_text=target_track.prompt.strip() or refinement_prompt,
            settings=settings,
            existing_tracks=other_tracks_snapshot,
            genre=genre,
            role=resolved_role,
            effective_chords=effective_chords,
            track_id=target_track.id,
            volume=target_track.volume,
            muted=target_track.muted,
            solo=target_track.solo,
            loop_bars=target_track.bars,
            mode="refine",
            arrangement=arrangement,
            critic_prompt=f"{target_track.prompt} {refinement_prompt}".strip(),
        )
        if target_track.locked_bars:
            updated_track = await asyncio.to_thread(
                splice_track_locked_bars,
                updated_track,
                target_track.notes,
                target_track.locked_bars,
                loop_bars=target_track.bars,
            )
        return updated_track, usage

    async def extend_track(
        self,
        settings: LoopSettings,
        target_track: TrackData,
        other_tracks: list[TrackData],
        model: str | None = None,
        genre: GenrePack | None = None,
        reference_name: str | None = None,
        reference_bars_json: str | None = None,
    ) -> tuple[TrackData, UsageStats]:
        """Extend a 4-bar track to 8 bars by composing bars 5-8 and splicing onto bars 1-4."""
        chosen_model = (model or "").strip() or self._config.default_model
        instrument = get_instrument(target_track.instrument_id)
        resolved_role = target_track.role or resolve_musical_role(
            None, target_track.prompt, instrument
        )
        other_tracks_snapshot = list(other_tracks)
        effective_chords, _arrangement, user_prompt = await asyncio.to_thread(
            _prepare_extend_prompt,
            settings=settings,
            target_track=target_track,
            other_tracks=other_tracks_snapshot,
            instrument=instrument,
            genre=genre,
            reference_name=reference_name,
            reference_bars_json=reference_bars_json,
            resolved_role=resolved_role,
        )
        return await self._run_completion_with_critic(
            model=chosen_model,
            system_prompt=EXTEND_SYSTEM_PROMPT,
            user_prompt=user_prompt,
            parse_initial=lambda raw: (
                self._parse_extend_response(raw, target_track=target_track),
                None,
                None,
                "raw_bars",
            ),
            parse_musical_repair=lambda raw, _inst: (
                self._parse_extend_response(raw, target_track=target_track),
                None,
                None,
                "raw_bars",
            ),
            json_repair_prompt=lambda err: (
                f"Your previous JSON failed validation ({err}). "
                "Return ONLY valid JSON matching the schema with bars '5'..'8' "
                "and non-empty [pitch, beat_in_bar, duration_beats, velocity] tuples."
            ),
            bars_spec="bars '5'..'8'",
            settings=settings,
            existing_tracks=other_tracks_snapshot,
            genre=genre,
            role=resolved_role,
            effective_chords=effective_chords,
            check_bar_range=(5, 8),
            mode="extend",
            prompt=target_track.prompt,
        )

    def _parse_suggestions_response(
        self,
        raw_text: str,
        exclude_labels: list[str],
    ) -> list[QuickIdea]:
        raw_obj = extract_json_object(raw_text)
        raw_ideas = raw_obj.get("ideas")
        if not isinstance(raw_ideas, list):
            raise GenerationParseError("Model response did not include an 'ideas' list.")

        excluded = {label.strip().lower() for label in exclude_labels if label.strip()}
        seen_labels: set[str] = set()
        ideas: list[QuickIdea] = []

        for item in raw_ideas:
            if not isinstance(item, dict):
                continue
            label = str(item.get("label") or "").strip()[:60]
            instrument_id = str(item.get("instrument_id") or "").strip()
            prompt = str(item.get("prompt") or "").strip()[:500]
            if not label or not prompt or instrument_id not in INSTRUMENTS_BY_ID:
                continue
            label_key = label.lower()
            if label_key in excluded or label_key in seen_labels:
                continue
            seen_labels.add(label_key)
            ideas.append(
                QuickIdea(
                    label=label,
                    instrument_id=instrument_id,
                    prompt=prompt,
                )
            )
            if len(ideas) >= 4:
                break

        if not ideas:
            raise GenerationParseError("Model returned no valid quick ideas.")
        return ideas

    async def suggest_next_ideas(
        self,
        settings: LoopSettings,
        existing_tracks: list[TrackData],
        exclude_labels: list[str] | None = None,
        model: str | None = None,
    ) -> list[QuickIdea]:
        """Suggest 1-4 complementary next-layer prompt chips using the configured free router."""
        chosen_model = (model or "").strip() or self._config.suggestions_model
        clean_excluded = [label.strip() for label in (exclude_labels or []) if label.strip()]
        user_prompt = build_suggestions_user_prompt(
            settings=settings,
            existing_tracks=existing_tracks,
            exclude_labels=clean_excluded,
        )
        messages: list[dict[str, str]] = [
            {"role": "system", "content": SUGGESTIONS_SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ]
        payload = await self._post_completion(chosen_model, messages)
        raw_text = _coerce_message_text(payload)
        return self._parse_suggestions_response(raw_text, exclude_labels=clean_excluded)

    def _parse_and_validate_chords(
        self,
        raw_text: str,
        *,
        settings: LoopSettings,
        locked_set: set[int],
    ) -> ComposedChordsResult:
        raw_obj = extract_json_object(raw_text)
        try:
            parsed = ComposedChordsResult.model_validate(raw_obj)
        except ValidationError as exc:
            raise GenerationParseError(str(exc)) from exc

        title = parsed.title.strip()[:120] or "Custom Progression"
        feeling = parsed.feeling.strip()[:300] or "Tailored harmonic progression."
        chords = [symbol.strip() for symbol in parsed.chords]
        roman_numerals = [numeral.strip() for numeral in parsed.roman_numerals]

        violations: list[str] = []
        if len(chords) != settings.bars:
            violations.append(f"Expected exactly {settings.bars} chords, got {len(chords)}.")
        if len(roman_numerals) != settings.bars:
            violations.append(
                f"Expected exactly {settings.bars} roman_numerals, got {len(roman_numerals)}."
            )

        verified_locked: set[int] = set()
        for idx in sorted(locked_set):
            if idx < len(settings.chords) and settings.chords[idx].strip():
                expected = settings.chords[idx].strip()
                actual = chords[idx] if idx < len(chords) else ""
                if actual != expected:
                    violations.append(
                        f"Bar {idx + 1} is locked and must remain verbatim {expected!r}, "
                        f"got {actual!r}."
                    )
                else:
                    verified_locked.add(idx)

        for idx, bar_symbol in enumerate(chords):
            if idx in verified_locked:
                continue
            if not validate_chord_bar(bar_symbol):
                violations.append(
                    f"Bar {idx + 1} chord {bar_symbol!r} is invalid; use a standard pychord "
                    "symbol (no '7alt', 'Maj7', or '6/9') or 'A | B' split."
                )

        if violations:
            raise GenerationParseError("; ".join(violations))

        return ComposedChordsResult(
            title=title,
            feeling=feeling,
            chords=chords,
            roman_numerals=roman_numerals,
        )

    async def compose_chords(
        self,
        settings: LoopSettings,
        prompt: str,
        spice: ChordSpice,
        locked_bars: list[int],
        existing_tracks: list[TrackData],
        model: str | None = None,
        genre: GenrePack | None = None,
    ) -> tuple[ComposedChordsResult, UsageStats]:
        """Compose a validated 4-bar or 8-bar chord progression with 1-shot repair retry."""
        chosen_model = (model or "").strip() or self._config.default_model
        loop_bars = settings.bars
        locked_set = {idx for idx in locked_bars if 0 <= idx < loop_bars}
        if len(locked_set) == loop_bars and all(
            idx < len(settings.chords) and settings.chords[idx].strip() for idx in range(loop_bars)
        ):
            locked_chords = [settings.chords[idx].strip() for idx in range(loop_bars)]
            return (
                ComposedChordsResult(
                    title="Locked Progression",
                    feeling="All bars locked by user.",
                    chords=locked_chords,
                    roman_numerals=[""] * loop_bars,
                ),
                UsageStats(model=chosen_model, routed_via="llm"),
            )

        resolved_genre = genre or (
            GENRES_BY_ID.get(settings.genre) if settings.genre != "auto" else None
        )
        user_prompt = build_chord_assist_user_prompt(
            settings=settings,
            prompt=prompt,
            spice=spice,
            locked_bars=sorted(locked_set),
            existing_tracks=existing_tracks,
            genre=resolved_genre,
        )
        messages: list[dict[str, str]] = [
            {"role": "system", "content": CHORD_SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ]
        payload = await self._post_completion(chosen_model, messages)
        raw_text = _coerce_message_text(payload)
        usage = _parse_usage(chosen_model, payload)

        try:
            result = self._parse_and_validate_chords(
                raw_text, settings=settings, locked_set=locked_set
            )
            return result, usage
        except GenerationParseError as exc:
            repair_prompt = (
                f"Your previous JSON failed chord validation: {exc}\n"
                f"Return ONLY corrected valid JSON with exact length {loop_bars} for both "
                "'chords' and 'roman_numerals', preserving all locked bars verbatim and using "
                "only valid standard chord symbols (no '7alt', 'Maj7', or '6/9')."
            )
            repair_messages = [
                *messages,
                {"role": "assistant", "content": raw_text},
                {"role": "user", "content": repair_prompt},
            ]
            repair_payload = await self._post_completion(chosen_model, repair_messages)
            repair_text = _coerce_message_text(repair_payload)
            total_usage = _merge_usage(usage, _parse_usage(chosen_model, repair_payload))
            repaired_result = self._parse_and_validate_chords(
                repair_text, settings=settings, locked_set=locked_set
            )
            return repaired_result, total_usage
