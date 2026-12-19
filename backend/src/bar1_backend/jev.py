"""Lightweight Jev (OpenRouter Decisions API) routing and arrangement classifier."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Any, Literal, cast

import httpx

from bar1_backend.catalog import (
    DEFAULT_JEV_MODEL,
    DEFAULT_OPENROUTER_DECISIONS_URL,
    INSTRUMENTS,
    INSTRUMENTS_BY_ID,
)
from bar1_backend.chord_engine import ChordProgressionPreset
from bar1_backend.genres import GENRES, GENRES_BY_ID
from bar1_backend.openrouter import (
    build_openrouter_headers,
    extract_tokens_and_cost,
    post_openrouter_json,
)
from bar1_backend.schemas import ChordSpice, ChordTransform, LoopSettings, TrackData

logger = logging.getLogger(__name__)

_DENSITY_LEVELS: tuple[str, ...] = (
    "Sparse sustained tones or minimal whole/half-note hits (1-2 events per bar)",
    "Balanced groove with breathing room (3-6 events per bar)",
    "Active rhythmic or melodic movement (6-10 events per bar)",
    "Dense arpeggiated or sixteenth-note texture (10+ events per bar)",
)

_MUSICAL_ROLES: dict[str, str] = {
    "chords": "Harmonic chordal accompaniment or stabs",
    "bass": "Low-end bassline anchoring chord roots and rhythmic pocket",
    "melody": "Expressive lead melody or vocal-like hook",
    "arp": "Arpeggiated or broken-chord rhythmic figure",
    "pad": "Sustained atmospheric harmonic bed or string swell",
    "counter_melody": "Secondary melodic line weaving around existing parts",
}

_REFINE_TRANSFORMS: dict[str, str] = {
    "transpose_up_octave": "Only asks to shift the existing notes up one octave (+12 semitones)",
    "transpose_down_octave": (
        "Only asks to shift the existing notes down one octave (-12 semitones)"
    ),
    "softer": (
        "Only asks to play softer, quieter, gentler, or lower velocity without changing notes"
    ),
    "louder": (
        "Only asks to play louder, harder, punchier, or higher velocity without changing notes"
    ),
    "more_legato": "Only asks to make the existing notes longer, smoother, or more legato",
    "more_staccato": "Only asks to make the existing notes shorter, tighter, or more staccato",
    "repeat_first_half": (
        "Only asks to repeat the first half of the loop (bars 1-2 into 3-4, "
        "or bars 1-4 into 5-8) without inventing new music"
    ),
    "llm_rewrite": (
        "Asks for musical changes: new chords, rhythm, syncopation, melody, fill, "
        "swing, turnaround, key/harmony adjustment, or anything creative"
    ),
}

DETERMINISTIC_NOUL_THRESHOLD = 0.80
DETERMINISTIC_CONFIDENCE_THRESHOLD = 0.75
CHORD_CURATED_CONFIDENCE_THRESHOLD = 0.70

_GENRE_CRITERIA: dict[str, str] = {
    genre.id: f"{genre.label}: {genre.description}" for genre in GENRES
}
_GENRE_WITH_GENERAL_CRITERIA: dict[str, str] = {
    **_GENRE_CRITERIA,
    "general": "General or hybrid style not tied to a single listed genre",
}
_INSTRUMENT_CRITERIA: dict[str, str] = {
    inst.id: f"{inst.label}: {inst.role_hint}" for inst in INSTRUMENTS
}
CHORD_TRANSFORM_CONFIDENCE_THRESHOLD = 0.75

_VALID_CHORD_TRANSFORMS: frozenset[str] = frozenset(
    {
        "simplify_triads",
        "add_extensions",
        "make_spicier",
        "add_turnaround",
        "darker_color",
        "brighter_color",
    }
)

_CHORD_TRANSFORMS: dict[str, str] = {
    "simplify_triads": "Only asks to strip extensions back to basic triads (maj/min/dim/aug)",
    "add_extensions": "Only asks to enrich existing chords with 7ths, 9ths, 11ths, or 13ths",
    "make_spicier": "Only asks to make existing chords jazzier, richer, or more complex",
    "add_turnaround": "Only asks to add or strengthen a cadence/turnaround on the last bar",
    "darker_color": (
        "Only asks to shift existing chord colors darker, moodier, or more minor/altered"
    ),
    "brighter_color": (
        "Only asks to shift existing chord colors brighter, warmer, or more major/lydian"
    ),
    "none": (
        "Does not match a single global chord transform (picking a fresh preset or custom "
        "bar-level harmony)"
    ),
}

_CHORD_ROUTES: dict[str, str] = {
    "pick_curated": (
        "No bars are locked and the user wants a fresh progression matching a style, mood, "
        "or genre from the curated preset library"
    ),
    "deterministic_transform": (
        "Current chords already exist and the user only asks for a single global harmonic "
        "transform (simplify triads, add extensions, make spicier, add turnaround, darker color, "
        "or brighter color)"
    ),
    "llm_compose": (
        "Requires custom chord composition, bar-specific edits, rewriting unlocked bars around "
        "locked bars, or creative reharmonization beyond presets or a single transform"
    ),
}


@dataclass(frozen=True)
class JevConfig:
    """Configuration for calling OpenRouter's Decisions API with Jev."""

    api_key: str
    model: str = DEFAULT_JEV_MODEL
    decisions_url: str = DEFAULT_OPENROUTER_DECISIONS_URL
    enabled: bool = True
    timeout_seconds: float = 12.0

    @classmethod
    def from_env(cls) -> JevConfig:
        """Build JevConfig from environment variables."""
        enabled_raw = os.getenv("OPENROUTER_JEV_ENABLED", "true").strip().lower()
        enabled = enabled_raw not in {"0", "false", "no", "off"}
        timeout_raw = os.getenv("OPENROUTER_TIMEOUT_SECONDS", "45").strip()
        try:
            timeout = min(15.0, max(2.0, float(timeout_raw)))
        except ValueError:
            timeout = 12.0
        return cls(
            api_key=os.getenv("OPENROUTER_API_KEY", "").strip(),
            model=os.getenv("OPENROUTER_JEV_MODEL", "").strip() or DEFAULT_JEV_MODEL,
            decisions_url=(
                os.getenv("OPENROUTER_DECISIONS_URL", "").strip()
                or DEFAULT_OPENROUTER_DECISIONS_URL
            ),
            enabled=enabled,
            timeout_seconds=timeout,
        )


@dataclass(frozen=True)
class JevPlanResult:
    """Structured arrangement guidance returned by Jev for track generation."""

    instrument_id: str | None
    musical_role: str | None
    density_label: str | None
    prompt_tokens: int
    cost_usd: float | None
    genre_id: str | None = None


@dataclass(frozen=True)
class JevRefineDecision:
    """Structured routing decision returned by Jev for track refinement."""

    is_deterministic: bool
    transform: str
    noul_probability: float
    transform_confidence: float
    prompt_tokens: int
    cost_usd: float | None

    @property
    def should_apply_deterministic(self) -> bool:
        return (
            self.is_deterministic
            and self.transform != "llm_rewrite"
            and self.transform in _REFINE_TRANSFORMS
            and self.noul_probability >= DETERMINISTIC_NOUL_THRESHOLD
            and self.transform_confidence >= DETERMINISTIC_CONFIDENCE_THRESHOLD
        )


@dataclass(frozen=True)
class JevChordDecision:
    """Structured routing decision returned by Jev for dock chord-assist."""

    route: Literal["pick_curated", "deterministic_transform", "llm_compose"]
    genre_id: str | None
    preset_id: str | None
    transform: ChordTransform | None
    route_confidence: float
    prompt_tokens: int
    cost_usd: float | None


def _preset_criteria(candidate_presets: list[ChordProgressionPreset]) -> dict[str, str]:
    criteria: dict[str, str] = {}
    for preset in candidate_presets:
        genre_pack = GENRES_BY_ID.get(preset.genre_id)
        genre_label = genre_pack.label if genre_pack is not None else preset.genre_id
        criteria[preset.id] = (
            f"[{genre_label}] {preset.title} ({preset.mode}, {preset.spice}): {preset.feeling}"
        )
    return criteria


def _coerce_confidence(raw: Any) -> float:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        return 0.0
    return float(raw)


def _extract_usage(payload: dict[str, Any]) -> tuple[int, float | None]:
    return extract_tokens_and_cost(payload)


class JevClient:
    """Fail-open async client for OpenRouter Decisions API (Jev)."""

    def __init__(
        self,
        config: JevConfig | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self._config = config or JevConfig.from_env()
        self._http_client = http_client

    @property
    def model(self) -> str:
        """Return the configured Jev model identifier."""
        return self._config.model

    async def _post_decisions(
        self, state: dict[str, Any], questions: dict[str, Any]
    ) -> dict[str, Any] | None:
        if not self._config.enabled or not self._config.api_key:
            return None

        headers = build_openrouter_headers(self._config.api_key)
        body = {
            "model": self._config.model,
            "state": state,
            "questions": questions,
        }

        try:
            response = await post_openrouter_json(
                self._config.decisions_url,
                headers,
                body,
                self._config.timeout_seconds,
                self._http_client,
            )
            if response.status_code >= 400:
                logger.warning("Jev decisions endpoint returned HTTP %s", response.status_code)
                return None
            data = response.json()
            return data if isinstance(data, dict) else None
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("Jev decisions call failed open: %s", exc)
            return None

    async def plan_track_intent(
        self,
        settings: LoopSettings,
        prompt: str,
        existing_tracks: list[TrackData],
        requested_instrument_id: str | None,
    ) -> JevPlanResult | None:
        """Select instrument (if Auto), musical role, and target rhythmic density via Jev."""
        state = {
            "key": f"{settings.key_root} {settings.key_mode}",
            "bpm": settings.bpm,
            "bars": settings.bars,
            "genre": settings.genre,
            "existing_layers": [
                {"name": track.name, "instrument": track.instrument_id} for track in existing_tracks
            ],
            "requested_instrument": requested_instrument_id or "auto",
            "prompt": prompt.strip(),
        }
        questions: dict[str, Any] = {
            "musical_role": {
                "type": "choice",
                "instructions": "Classify the primary musical role requested by the prompt.",
                "criteria": _MUSICAL_ROLES,
            },
            "density": {
                "type": "score",
                "instructions": "Rate the rhythmic note density appropriate for this prompt.",
                "criteria": list(_DENSITY_LEVELS),
            },
        }
        if settings.genre == "auto":
            questions["genre"] = {
                "type": "choice",
                "instructions": (
                    "Identify the closest musical genre from the prompt, BPM, and key."
                ),
                "criteria": _GENRE_WITH_GENERAL_CRITERIA,
            }
        if requested_instrument_id is None:
            questions["instrument"] = {
                "type": "choice",
                "instructions": (
                    "Choose the best pitched General MIDI instrument from the catalog "
                    "for the user's prompt while complementing existing layers."
                ),
                "criteria": _INSTRUMENT_CRITERIA,
            }

        payload = await self._post_decisions(state, questions)
        if payload is None:
            return None

        answers = payload.get("answers")
        if not isinstance(answers, dict):
            return None

        chosen_instrument: str | None = None
        if requested_instrument_id is None:
            inst_answer = answers.get("instrument")
            if isinstance(inst_answer, dict):
                candidate = inst_answer.get("choice")
                if isinstance(candidate, str) and candidate in INSTRUMENTS_BY_ID:
                    chosen_instrument = candidate

        chosen_genre: str | None = None
        if settings.genre == "auto":
            genre_answer = answers.get("genre")
            if isinstance(genre_answer, dict):
                candidate = genre_answer.get("choice")
                if isinstance(candidate, str) and candidate in GENRES_BY_ID:
                    chosen_genre = candidate

        role_answer = answers.get("musical_role")
        musical_role: str | None = None
        if isinstance(role_answer, dict) and isinstance(role_answer.get("choice"), str):
            musical_role = role_answer["choice"]

        density_label: str | None = None
        density_answer = answers.get("density")
        if isinstance(density_answer, dict) and isinstance(
            density_answer.get("score"), (int, float)
        ):
            idx = max(0, min(len(_DENSITY_LEVELS) - 1, round(float(density_answer["score"]))))
            density_label = _DENSITY_LEVELS[idx]

        tokens, cost = _extract_usage(payload)
        return JevPlanResult(
            instrument_id=chosen_instrument,
            musical_role=musical_role,
            density_label=density_label,
            prompt_tokens=tokens,
            cost_usd=cost,
            genre_id=chosen_genre,
        )

    async def classify_refinement(
        self,
        target_track: TrackData,
        refinement_prompt: str,
    ) -> JevRefineDecision | None:
        """Determine whether a refinement request can be executed deterministically."""
        state = {
            "track_name": target_track.name,
            "instrument_id": target_track.instrument_id,
            "current_summary": target_track.musical_summary,
            "note_count": len(target_track.notes),
            "refinement_prompt": refinement_prompt.strip(),
        }
        questions = {
            "is_deterministic": {
                "type": "noul",
                "instructions": (
                    "Can this refinement be satisfied purely by a simple global transform "
                    "(octave transpose, louder/softer velocity, legato/staccato duration, "
                    "or copying the first half into the second half) without changing harmony, "
                    "pitch class, or rhythm?"
                ),
                "criteria": {
                    "true": (
                        "Pure global transform only (octave shift, volume/velocity, "
                        "legato/staccato, or repeating the first half)."
                    ),
                    "false": (
                        "Requires musical judgment, rhythmic edits, new notes, bar-specific "
                        "changes, or creative rewriting."
                    ),
                },
            },
            "transform": {
                "type": "choice",
                "instructions": "Select the exact transform or llm_rewrite if creative.",
                "criteria": _REFINE_TRANSFORMS,
            },
        }

        payload = await self._post_decisions(state, questions)
        if payload is None:
            return None

        answers = payload.get("answers")
        if not isinstance(answers, dict):
            return None

        noul_answer = answers.get("is_deterministic")
        transform_answer = answers.get("transform")
        if not isinstance(noul_answer, dict) or not isinstance(transform_answer, dict):
            return None

        noul_prob = _coerce_confidence(noul_answer.get("noul"))
        transform = str(transform_answer.get("choice") or "llm_rewrite")
        confidence = _coerce_confidence(transform_answer.get("confidence"))
        tokens, cost = extract_tokens_and_cost(payload)
        return JevRefineDecision(
            is_deterministic=noul_prob >= DETERMINISTIC_NOUL_THRESHOLD,
            transform=transform,
            noul_probability=noul_prob,
            transform_confidence=confidence,
            prompt_tokens=tokens,
            cost_usd=cost,
        )

    async def plan_chord_assist(
        self,
        settings: LoopSettings,
        prompt: str,
        spice: ChordSpice,
        locked_bars: list[int],
        existing_tracks: list[TrackData],
        candidate_presets: list[ChordProgressionPreset] | None = None,
    ) -> JevChordDecision | None:
        """Route chord-assist between curated preset, deterministic transform, and LLM compose."""
        normalized_locks = sorted({idx for idx in locked_bars if 0 <= idx < settings.bars})
        current_chords = [symbol.strip() for symbol in settings.chords[: settings.bars]]
        has_current_chords = any(current_chords)
        has_locked_bars = bool(normalized_locks)

        state: dict[str, Any] = {
            "key": f"{settings.key_root} {settings.key_mode}",
            "bpm": settings.bpm,
            "bars": settings.bars,
            "genre": settings.genre,
            "spice": spice,
            "current_chords": current_chords,
            "has_current_chords": has_current_chords,
            "locked_bars": normalized_locks,
            "has_locked_bars": has_locked_bars,
            "existing_layers": [
                {
                    "name": track.name,
                    "instrument": track.instrument_id,
                    "summary": track.musical_summary,
                }
                for track in existing_tracks
            ],
            "prompt": prompt.strip(),
        }
        questions: dict[str, Any] = {
            "route": {
                "type": "choice",
                "instructions": (
                    "Select how to fulfill this chord-assist request. "
                    "If has_locked_bars is true, do not choose pick_curated. "
                    "If has_current_chords is false, do not choose deterministic_transform."
                ),
                "criteria": _CHORD_ROUTES,
            },
            "transform": {
                "type": "choice",
                "instructions": (
                    "Select the matching global chord transform if route is "
                    "deterministic_transform, or 'none' otherwise."
                ),
                "criteria": _CHORD_TRANSFORMS,
            },
        }
        if settings.genre == "auto":
            questions["genre"] = {
                "type": "choice",
                "instructions": "Identify the closest musical genre from the prompt, BPM, and key.",
                "criteria": _GENRE_CRITERIA,
            }
        if candidate_presets:
            questions["preset_id"] = {
                "type": "choice",
                "instructions": (
                    "Choose the best curated chord progression preset matching the prompt, "
                    "mode, and spice level."
                ),
                "criteria": _preset_criteria(candidate_presets),
            }

        payload = await self._post_decisions(state, questions)
        if payload is None:
            return None

        answers = payload.get("answers")
        if not isinstance(answers, dict):
            return None

        route_answer = answers.get("route")
        if not isinstance(route_answer, dict):
            return None

        raw_route = str(route_answer.get("choice") or "llm_compose")
        route_conf = _coerce_confidence(route_answer.get("confidence"))

        chosen_genre: str | None = settings.genre if settings.genre in GENRES_BY_ID else None
        if settings.genre == "auto":
            genre_answer = answers.get("genre")
            if isinstance(genre_answer, dict):
                candidate = genre_answer.get("choice")
                if isinstance(candidate, str) and candidate in GENRES_BY_ID:
                    chosen_genre = candidate

        presets_by_id = {preset.id: preset for preset in (candidate_presets or [])}
        chosen_preset_id: str | None = None
        if presets_by_id:
            preset_answer = answers.get("preset_id")
            if isinstance(preset_answer, dict):
                candidate = preset_answer.get("choice")
                preset_conf = _coerce_confidence(preset_answer.get("confidence"))
                if (
                    isinstance(candidate, str)
                    and candidate in presets_by_id
                    and preset_conf >= CHORD_CURATED_CONFIDENCE_THRESHOLD
                    and (chosen_genre is None or presets_by_id[candidate].genre_id == chosen_genre)
                ):
                    chosen_preset_id = candidate

        transform_answer = answers.get("transform")
        raw_transform = (
            str(transform_answer.get("choice") or "none")
            if isinstance(transform_answer, dict)
            else "none"
        )
        raw_tx_conf = (
            transform_answer.get("confidence") if isinstance(transform_answer, dict) else None
        )
        transform_conf = _coerce_confidence(raw_tx_conf)

        route: Literal["pick_curated", "deterministic_transform", "llm_compose"] = "llm_compose"
        final_preset_id: str | None = None
        final_transform: ChordTransform | None = None

        if raw_route == "pick_curated":
            preset_ok = (
                chosen_preset_id is not None
                if (candidate_presets and settings.genre != "auto")
                else True
            )
            if (
                not has_locked_bars
                and route_conf >= CHORD_CURATED_CONFIDENCE_THRESHOLD
                and preset_ok
            ):
                route = "pick_curated"
                final_preset_id = chosen_preset_id
        elif raw_route == "deterministic_transform":
            if (
                has_current_chords
                and raw_transform in _VALID_CHORD_TRANSFORMS
                and route_conf >= CHORD_TRANSFORM_CONFIDENCE_THRESHOLD
                and transform_conf >= CHORD_TRANSFORM_CONFIDENCE_THRESHOLD
            ):
                route = "deterministic_transform"
                final_transform = cast(ChordTransform, raw_transform)

        tokens, cost = _extract_usage(payload)
        return JevChordDecision(
            route=route,
            genre_id=chosen_genre,
            preset_id=final_preset_id,
            transform=final_transform,
            route_confidence=route_conf,
            prompt_tokens=tokens,
            cost_usd=cost,
        )

    async def pick_chord_preset(
        self,
        settings: LoopSettings,
        prompt: str,
        spice: ChordSpice,
        candidate_presets: list[ChordProgressionPreset],
    ) -> tuple[str | None, float, int, float | None]:
        """Select one curated preset ID for an inferred genre via a 2nd Jev Decisions call."""
        if not candidate_presets:
            return None, 0.0, 0, None

        state: dict[str, Any] = {
            "key": f"{settings.key_root} {settings.key_mode}",
            "bpm": settings.bpm,
            "bars": settings.bars,
            "genre": candidate_presets[0].genre_id,
            "spice": spice,
            "prompt": prompt.strip(),
        }
        questions: dict[str, Any] = {
            "preset_id": {
                "type": "choice",
                "instructions": (
                    "Choose the best curated chord progression preset matching the prompt, "
                    "mode, and spice level."
                ),
                "criteria": _preset_criteria(candidate_presets),
            }
        }
        payload = await self._post_decisions(state, questions)
        if payload is None:
            return None, 0.0, 0, None

        tokens, cost = _extract_usage(payload)
        answers = payload.get("answers")
        if not isinstance(answers, dict):
            return None, 0.0, tokens, cost

        preset_answer = answers.get("preset_id")
        if not isinstance(preset_answer, dict):
            return None, 0.0, tokens, cost

        choice = preset_answer.get("choice")
        confidence = _coerce_confidence(preset_answer.get("confidence"))
        valid_ids = {preset.id for preset in candidate_presets}
        if isinstance(choice, str) and choice in valid_ids:
            return choice, confidence, tokens, cost
        return None, 0.0, tokens, cost
