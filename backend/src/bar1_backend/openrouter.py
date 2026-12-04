"""OpenRouter Chat Completions client with structured JSON extraction and repair retry."""

from __future__ import annotations

import json
import logging
import os
import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx
from pydantic import BaseModel, ValidationError

from bar1_backend.catalog import (
    DEFAULT_MODEL,
    DEFAULT_OPENROUTER_BASE_URL,
    DEFAULT_SUGGESTIONS_MODEL,
    INSTRUMENTS_BY_ID,
    InstrumentSpec,
    LoopBars,
    MusicalRole,
    QuickIdea,
    SymbolicRole,
    get_instrument,
)
from bar1_backend.critic import (
    CLAMPABLE_CATEGORIES,
    CriticReport,
    clamp_track_violations,
    critique_track,
    infer_role_from_instrument,
)
from bar1_backend.genres import GenrePack, resolve_musical_role, suggest_chord_progression
from bar1_backend.prompts import (
    EXTEND_SYSTEM_PROMPT,
    SUGGESTIONS_SYSTEM_PROMPT,
    SYSTEM_PROMPT,
    build_extend_user_prompt,
    build_generate_user_prompt,
    build_refine_user_prompt,
    build_suggestions_user_prompt,
    resolve_refine_musical_role,
)
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData, UsageStats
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
)

_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.DOTALL | re.IGNORECASE)
logger = logging.getLogger(__name__)


class MissingApiKeyError(RuntimeError):
    """Raised when OPENROUTER_API_KEY is missing from environment configuration."""


class OpenRouterRequestError(RuntimeError):
    """Raised when the OpenRouter HTTP API returns an error or network failure."""


class GenerationParseError(ValueError):
    """Raised when the model output cannot be parsed into valid 8-bar MIDI notes."""


class _RawGeneratedTrack(BaseModel):
    name: str
    instrument_id: str | None = None
    musical_summary: str = ""
    bars: dict[str, Any] | None = None
    symbolic: dict[str, Any] | None = None


class _RawExtendedTrack(BaseModel):
    musical_summary: str = ""
    bars: dict[str, Any]


@dataclass(frozen=True)
class OpenRouterConfig:
    """Runtime OpenRouter settings resolved from environment variables."""

    api_key: str
    default_model: str = DEFAULT_MODEL
    suggestions_model: str = DEFAULT_SUGGESTIONS_MODEL
    base_url: str = DEFAULT_OPENROUTER_BASE_URL
    timeout_seconds: float = 45.0

    @classmethod
    def from_env(cls) -> OpenRouterConfig:
        """Build OpenRouterConfig from environment variables."""
        timeout_raw = os.getenv("OPENROUTER_TIMEOUT_SECONDS", "45").strip()
        try:
            timeout = max(5.0, float(timeout_raw))
        except ValueError:
            timeout = 45.0
        return cls(
            api_key=os.getenv("OPENROUTER_API_KEY", "").strip(),
            default_model=os.getenv("OPENROUTER_DEFAULT_MODEL", "").strip() or DEFAULT_MODEL,
            suggestions_model=(
                os.getenv("OPENROUTER_SUGGESTIONS_MODEL", "").strip() or DEFAULT_SUGGESTIONS_MODEL
            ),
            base_url=os.getenv("OPENROUTER_BASE_URL", "").strip() or DEFAULT_OPENROUTER_BASE_URL,
            timeout_seconds=timeout,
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


def _merge_usage(base: UsageStats, extra: UsageStats) -> UsageStats:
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
    )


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


def _resolve_effective_chords(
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


def _is_better_report(candidate: CriticReport, incumbent: CriticReport) -> bool:
    """Prefer higher critic score, breaking ties by fewer hard issues."""
    return (candidate.score, -len(candidate.hard_issues)) > (
        incumbent.score,
        -len(incumbent.hard_issues),
    )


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
    ) -> dict[str, Any]:
        if not self._config.api_key:
            raise MissingApiKeyError(
                "OPENROUTER_API_KEY is not configured. Copy .env.example to .env and add your key."
            )

        url = f"{self._config.base_url.rstrip('/')}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self._config.api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": "http://localhost:5173",
            "X-Title": "Bar1",
        }
        body: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": 0.7,
        }
        if include_response_format:
            body["response_format"] = {"type": "json_object"}
        if include_reasoning:
            body["reasoning"] = {"effort": "minimal", "exclude": True}

        try:
            if self._http_client is not None:
                response = await self._http_client.post(
                    url,
                    headers=headers,
                    json=body,
                    timeout=self._config.timeout_seconds,
                )
            else:
                async with httpx.AsyncClient(timeout=self._config.timeout_seconds) as client:
                    response = await client.post(url, headers=headers, json=body)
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
                )
            if include_reasoning:
                return await self._post_completion(
                    model,
                    messages,
                    include_reasoning=False,
                    include_response_format=include_response_format,
                )
            if include_response_format:
                return await self._post_completion(
                    model,
                    messages,
                    include_reasoning=False,
                    include_response_format=False,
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
    ) -> tuple[TrackData, SymbolicRole | None, list[str] | None]:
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
        symbolic_err: Exception | None = None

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
                )
                if not compiled_notes:
                    raise ValueError("Symbolic directive compiled to zero notes.")
                notes = compiled_notes
                symbolic_engine = directive.engine
                resolved_chords = directive_chords
            except (ValidationError, ValueError) as exc:
                symbolic_err = exc

        if notes is None:
            if parsed.bars is not None:
                try:
                    notes = normalize_llm_bars(parsed.bars, loop_bars=loop_bars)
                except ValueError as exc:
                    raise GenerationParseError(str(exc)) from exc
                symbolic_engine = None
                resolved_chords = None
            elif symbolic_err is not None:
                raise GenerationParseError(str(symbolic_err)) from symbolic_err
            else:
                raise GenerationParseError(
                    "Model response must include valid 'bars' or 'symbolic' content."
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
        return track, symbolic_engine, resolved_chords

    def _parse_track_response(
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
    ) -> tuple[TrackData, SymbolicRole | None]:
        track, symbolic_engine, _ = self._parse_track_response_with_chords(
            raw_text=raw_text,
            requested_instrument=requested_instrument,
            prompt=prompt,
            settings=settings,
            genre=genre,
            effective_chords=effective_chords,
            chords_locked=chords_locked,
            track_id=track_id,
            volume=volume,
            muted=muted,
            solo=solo,
            loop_bars=loop_bars,
        )
        return track, symbolic_engine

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

    async def _run_completion_with_critic(
        self,
        *,
        model: str,
        system_prompt: str,
        user_prompt: str,
        parse_initial: Callable[[str], tuple[TrackData, SymbolicRole | None, list[str] | None]],
        parse_musical_repair: Callable[
            [str, InstrumentSpec], tuple[TrackData, SymbolicRole | None, list[str] | None]
        ],
        json_repair_prompt: Callable[[GenerationParseError], str],
        bars_spec: str,
        settings: LoopSettings,
        existing_tracks: list[TrackData],
        genre: GenrePack | None,
        role: MusicalRole | None,
        effective_chords: list[str] | None,
        check_bar_range: tuple[int, int],
    ) -> tuple[TrackData, UsageStats]:
        messages: list[dict[str, str]] = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]
        first_payload = await self._post_completion(model, messages)
        first_text = _coerce_message_text(first_payload)
        total_usage = _parse_usage(model, first_payload)
        json_repair_used = False

        try:
            original_track, original_engine, original_chords = parse_initial(first_text)
        except GenerationParseError as first_err:
            json_repair_used = True
            repair_messages = [
                *messages,
                {"role": "assistant", "content": first_text},
                {"role": "user", "content": json_repair_prompt(first_err)},
            ]
            repair_payload = await self._post_completion(model, repair_messages)
            repair_text = _coerce_message_text(repair_payload)
            total_usage = _merge_usage(total_usage, _parse_usage(model, repair_payload))
            original_track, original_engine, original_chords = parse_initial(repair_text)

        track_instrument = get_instrument(original_track.instrument_id)
        resolved_role = role or infer_role_from_instrument(track_instrument)
        orig_effective_chords = original_chords if original_chords is not None else effective_chords
        original_report = critique_track(
            track=original_track,
            settings=settings,
            instrument=track_instrument,
            existing_tracks=existing_tracks,
            genre=genre,
            role=resolved_role,
            effective_chords=orig_effective_chords,
            check_bar_range=check_bar_range,
        )

        selected_track = original_track
        selected_engine = original_engine
        selected_chords = orig_effective_chords
        active_report = original_report
        critic_repaired = False

        if original_report.hard_issues and not json_repair_used:
            critic_prompt = _build_critic_repair_prompt(
                original_report,
                instrument=track_instrument,
                bars_spec=bars_spec,
            )
            critic_messages = [
                *messages,
                {"role": "assistant", "content": first_text},
                {"role": "user", "content": critic_prompt},
            ]
            repaired_track: TrackData | None = None
            repaired_engine: SymbolicRole | None = None
            repaired_chords: list[str] | None = None
            try:
                critic_payload = await self._post_completion(model, critic_messages)
                critic_text = _coerce_message_text(critic_payload)
                total_usage = _merge_usage(total_usage, _parse_usage(model, critic_payload))
                repaired_track, repaired_engine, repaired_chords = parse_musical_repair(
                    critic_text, track_instrument
                )
            except OpenRouterRequestError as exc:
                logger.warning("Musical critic repair request failed open: %s", exc)
            except GenerationParseError:
                pass

            if repaired_track is not None:
                rep_effective_chords = (
                    repaired_chords if repaired_chords is not None else effective_chords
                )
                repaired_report = critique_track(
                    track=repaired_track,
                    settings=settings,
                    instrument=track_instrument,
                    existing_tracks=existing_tracks,
                    genre=genre,
                    role=resolved_role,
                    effective_chords=rep_effective_chords,
                    check_bar_range=check_bar_range,
                )
                if _is_better_report(repaired_report, original_report):
                    selected_track = repaired_track
                    selected_engine = repaired_engine
                    selected_chords = rep_effective_chords
                    active_report = repaired_report
                    critic_repaired = True

        clamped_count = 0
        if any(issue.category in CLAMPABLE_CATEGORIES for issue in active_report.hard_issues):
            selected_track, clamped_count = clamp_track_violations(
                track=selected_track,
                settings=settings,
                instrument=track_instrument,
                genre=genre,
                role=resolved_role,
                effective_chords=selected_chords,
                check_bar_range=check_bar_range,
            )

        final_usage = total_usage.model_copy(
            update={
                "symbolic_engine": selected_engine,
                "critic_repaired": critic_repaired,
                "critic_clamped": clamped_count,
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
    ) -> tuple[TrackData, UsageStats]:
        chords_locked = bool(
            effective_chords and any(symbol.strip() for symbol in effective_chords)
        )

        def parse_take(
            raw_text: str, resolved_inst: InstrumentSpec | None = None
        ) -> tuple[TrackData, SymbolicRole | None, list[str] | None]:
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
        effective_chords, chords_inferred = _resolve_effective_chords(
            settings=settings,
            source_tracks=existing_tracks,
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
        )
        return await self._complete_with_repair(
            model=chosen_model,
            user_prompt=user_prompt,
            requested_instrument=instrument,
            prompt_text=prompt,
            settings=settings,
            existing_tracks=existing_tracks,
            genre=genre,
            role=resolved_role,
            effective_chords=effective_chords,
            loop_bars=settings.bars,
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
        effective_chords, chords_inferred = _resolve_effective_chords(
            settings=settings,
            source_tracks=other_tracks,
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
        )
        return await self._complete_with_repair(
            model=chosen_model,
            user_prompt=user_prompt,
            requested_instrument=instrument,
            prompt_text=target_track.prompt.strip() or refinement_prompt,
            settings=settings,
            existing_tracks=other_tracks,
            genre=genre,
            role=resolved_role,
            effective_chords=effective_chords,
            track_id=target_track.id,
            volume=target_track.volume,
            muted=target_track.muted,
            solo=target_track.solo,
            loop_bars=target_track.bars,
        )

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
        resolved_role = resolve_musical_role(None, target_track.prompt, instrument)
        source_tracks = (
            other_tracks if any(track.notes for track in other_tracks) else [target_track]
        )
        effective_chords, chords_inferred = _resolve_effective_chords(
            settings=settings,
            source_tracks=source_tracks,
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
        )
        return await self._run_completion_with_critic(
            model=chosen_model,
            system_prompt=EXTEND_SYSTEM_PROMPT,
            user_prompt=user_prompt,
            parse_initial=lambda raw: (
                self._parse_extend_response(raw, target_track=target_track),
                None,
                None,
            ),
            parse_musical_repair=lambda raw, _inst: (
                self._parse_extend_response(raw, target_track=target_track),
                None,
                None,
            ),
            json_repair_prompt=lambda err: (
                f"Your previous JSON failed validation ({err}). "
                "Return ONLY valid JSON matching the schema with bars '5'..'8' "
                "and non-empty [pitch, beat_in_bar, duration_beats, velocity] tuples."
            ),
            bars_spec="bars '5'..'8'",
            settings=settings,
            existing_tracks=other_tracks,
            genre=genre,
            role=resolved_role,
            effective_chords=effective_chords,
            check_bar_range=(5, 8),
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
