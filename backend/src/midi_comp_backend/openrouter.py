"""OpenRouter Chat Completions client with structured JSON extraction and repair retry."""

from __future__ import annotations

import json
import os
import re
import uuid
from dataclasses import dataclass
from typing import Any

import httpx
from pydantic import BaseModel, ValidationError

from midi_comp_backend.catalog import (
    DEFAULT_MODEL,
    DEFAULT_OPENROUTER_BASE_URL,
    DEFAULT_SUGGESTIONS_MODEL,
    INSTRUMENTS_BY_ID,
    InstrumentSpec,
    LoopBars,
    QuickIdea,
    get_instrument,
)
from midi_comp_backend.genres import GenrePack
from midi_comp_backend.prompts import (
    EXTEND_SYSTEM_PROMPT,
    SUGGESTIONS_SYSTEM_PROMPT,
    SYSTEM_PROMPT,
    build_extend_user_prompt,
    build_generate_user_prompt,
    build_refine_user_prompt,
    build_suggestions_user_prompt,
)
from midi_comp_backend.schemas import LoopSettings, TrackData, UsageStats
from midi_comp_backend.theory import (
    normalize_extend_bars,
    normalize_llm_bars,
    splice_extended_notes,
)

_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.DOTALL | re.IGNORECASE)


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
    bars: dict[str, Any]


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
            "X-Title": "MIDI_Comp",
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

    def _parse_track_response(
        self,
        raw_text: str,
        requested_instrument: InstrumentSpec | None,
        prompt: str,
        track_id: str | None = None,
        volume: float = 0.8,
        muted: bool = False,
        solo: bool = False,
        loop_bars: LoopBars = 8,
    ) -> TrackData:
        raw_obj = extract_json_object(raw_text)
        try:
            parsed = _RawGeneratedTrack.model_validate(raw_obj)
            notes = normalize_llm_bars(parsed.bars, loop_bars=loop_bars)
        except (ValidationError, ValueError) as exc:
            raise GenerationParseError(str(exc)) from exc

        if requested_instrument is not None:
            resolved_instrument_id = requested_instrument.id
        elif parsed.instrument_id and parsed.instrument_id in INSTRUMENTS_BY_ID:
            resolved_instrument_id = parsed.instrument_id
        else:
            resolved_instrument_id = "acoustic_grand_piano"

        clean_name = parsed.name.strip()[:120] or get_instrument(resolved_instrument_id).label
        return TrackData(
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

    async def _complete_with_repair(
        self,
        model: str,
        user_prompt: str,
        requested_instrument: InstrumentSpec | None,
        prompt_text: str,
        track_id: str | None = None,
        volume: float = 0.8,
        muted: bool = False,
        solo: bool = False,
        loop_bars: LoopBars = 8,
    ) -> tuple[TrackData, UsageStats]:
        messages: list[dict[str, str]] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ]
        first_payload = await self._post_completion(model, messages)
        first_text = _coerce_message_text(first_payload)
        total_usage = _parse_usage(model, first_payload)

        try:
            track = self._parse_track_response(
                first_text,
                requested_instrument=requested_instrument,
                prompt=prompt_text,
                track_id=track_id,
                volume=volume,
                muted=muted,
                solo=solo,
                loop_bars=loop_bars,
            )
            return track, total_usage
        except GenerationParseError as first_err:
            repair_messages = [
                *messages,
                {"role": "assistant", "content": first_text},
                {
                    "role": "user",
                    "content": (
                        f"Your previous JSON failed validation ({first_err}). "
                        f"Return ONLY valid JSON matching the schema with bars '1'..'{loop_bars}' "
                        "and non-empty [pitch, beat_in_bar, duration_beats, velocity] tuples."
                    ),
                },
            ]
            repair_payload = await self._post_completion(model, repair_messages)
            repair_text = _coerce_message_text(repair_payload)
            total_usage = _merge_usage(total_usage, _parse_usage(model, repair_payload))
            track = self._parse_track_response(
                repair_text,
                requested_instrument=requested_instrument,
                prompt=prompt_text,
                track_id=track_id,
                volume=volume,
                muted=muted,
                solo=solo,
                loop_bars=loop_bars,
            )
            return track, total_usage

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
        )
        return await self._complete_with_repair(
            model=chosen_model,
            user_prompt=user_prompt,
            requested_instrument=instrument,
            prompt_text=prompt,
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
        user_prompt = build_refine_user_prompt(
            settings=settings,
            target_track=target_track,
            refinement_prompt=refinement_prompt,
            other_tracks=other_tracks,
            instrument=instrument,
            genre=genre,
            reference_name=reference_name,
            reference_bars_json=reference_bars_json,
        )
        return await self._complete_with_repair(
            model=chosen_model,
            user_prompt=user_prompt,
            requested_instrument=instrument,
            prompt_text=target_track.prompt.strip() or refinement_prompt,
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
        user_prompt = build_extend_user_prompt(
            settings=settings,
            target_track=target_track,
            other_tracks=other_tracks,
            instrument=instrument,
            genre=genre,
            reference_name=reference_name,
            reference_bars_json=reference_bars_json,
        )
        messages: list[dict[str, str]] = [
            {"role": "system", "content": EXTEND_SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ]
        first_payload = await self._post_completion(chosen_model, messages)
        first_text = _coerce_message_text(first_payload)
        total_usage = _parse_usage(chosen_model, first_payload)

        try:
            extended = self._parse_extend_response(first_text, target_track=target_track)
            return extended, total_usage
        except GenerationParseError as first_err:
            repair_messages = [
                *messages,
                {"role": "assistant", "content": first_text},
                {
                    "role": "user",
                    "content": (
                        f"Your previous JSON failed validation ({first_err}). "
                        "Return ONLY valid JSON matching the schema with bars '5'..'8' "
                        "and non-empty [pitch, beat_in_bar, duration_beats, velocity] tuples."
                    ),
                },
            ]
            repair_payload = await self._post_completion(chosen_model, repair_messages)
            repair_text = _coerce_message_text(repair_payload)
            total_usage = _merge_usage(total_usage, _parse_usage(chosen_model, repair_payload))
            extended = self._parse_extend_response(repair_text, target_track=target_track)
            return extended, total_usage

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
