"""Prompt templates for OpenRouter loop generation and track refinement."""

import json
from typing import Literal

from bar1_backend.arrangement import (
    ArrangementContext,
    analyze_arrangement,
    format_arrangement_for_prompt,
)
from bar1_backend.catalog import (
    INSTRUMENTS,
    INSTRUMENTS_BY_ID,
    MODE_LABELS,
    SYMBOLIC_ROLES,
    InstrumentSpec,
    MusicalRole,
    infer_role_from_instrument,
)
from bar1_backend.genres import (
    GENRES_BY_ID,
    GenrePack,
    format_chord_chart_for_prompt,
    format_few_shot_example,
    resolve_musical_role,
)
from bar1_backend.schemas import ChordSpice, LoopSettings, TrackData
from bar1_backend.symbolic import (
    VALID_ARP_PATTERNS,
    VALID_ARP_RATES,
    VALID_BASS_PATTERNS,
    VALID_CHORD_RHYTHMS,
    VALID_VOICINGS,
)
from bar1_backend.theory import notes_to_compact_bars, tracks_to_compact_context

_INSTRUMENT_TABLE = "\n".join(
    f"- {inst.id} ({inst.label}, {inst.category}, range {inst.octave_range}): {inst.role_hint}"
    for inst in INSTRUMENTS
)

SYSTEM_PROMPT = f"""You are a seasoned session musician composing a 4-bar or 8-bar loop in 4/4 time.

Return ONLY valid JSON (no markdown, no explanation) matching this exact schema:
{{
  "name": "Short evocative track name (2-5 words)",
  "instrument_id": "one valid instrument_id from the curated list below",
  "musical_summary": "1 concise sentence describing chords/motif/rhythm",
  "bars": {{
    "1": [["C4", 0.0, 1.5, 82], ...],
    "2": [...],
    ...
  }}
}}

Rules:
1. Loop structure: either 4 bars ("1".."4") or 8 bars ("1".."8") as requested,
   4/4 meter (beat_in_bar in [0.0, 4.0)).
2. Note tuple format: [pitch_name, beat_in_bar, duration_beats, velocity].
   - pitch_name: scientific pitch like "C4", "F#3", "Bb2".
   - beat_in_bar: float 0.0 <= beat < 4.0 (e.g. 0.0, 0.5, 1.25, 2.5, 3.75).
   - duration_beats: positive float (e.g. 0.25, 0.5, 1.0, 2.0, 3.5).
   - velocity: integer 1..127 with subtle human dynamics (avoid flat identical velocities).
   - Note: write notes on a clean straight grid; the app's groove engine applies swing afterward.
3. Curated instrument_id values (NO drums — pitched instruments only):
{_INSTRUMENT_TABLE}
4. Musical craft:
   - Respect the requested Key, Mode, Tempo, Bar count, Genre style rules, and Shared Chord Chart.
   - Stay inside the chosen instrument's natural octave range.
   - Use coherent phrasing (turnaround in bar 4 for 4-bar, or bars 4 & 8 for 8-bar).
   - When existing tracks are present, lock into their harmony, chord roots, and rhythmic
     pocket while leaving frequency/rhythmic space so layers complement each other."""


EXTEND_SYSTEM_PROMPT = """You are a seasoned session musician extending a 4-bar loop into an
8-bar A-A' phrase in 4/4 time.

Return ONLY valid JSON (no markdown, no explanation) matching this exact schema:
{
  "musical_summary": "1 concise sentence describing the full 8-bar A-A' phrase and bar-8 variation",
  "bars": {
    "5": [["C4", 0.0, 1.5, 82], ...],
    "6": [...],
    "7": [...],
    "8": [...]
  }
}

Rules:
1. Return ONLY bars "5", "6", "7", and "8" (do NOT repeat bars "1".."4" — they are kept verbatim).
   4/4 meter (beat_in_bar in [0.0, 4.0)).
2. Note tuple format: [pitch_name, beat_in_bar, duration_beats, velocity].
   - pitch_name: scientific pitch like "C4", "F#3", "Bb2".
   - beat_in_bar: float 0.0 <= beat < 4.0 (e.g. 0.0, 0.5, 1.25, 2.5, 3.75).
   - duration_beats: positive float (e.g. 0.25, 0.5, 1.0, 2.0, 3.5).
   - velocity: integer 1..127 with subtle human dynamics (avoid flat identical velocities).
   - Write notes on a clean straight grid; the app's groove engine applies swing afterward.
3. Musical craft for A -> A' extension:
   - Treat bars 1-4 as the established A section: preserve its core motif, register, idiom,
     and rhythmic pocket so bars 5-8 sound unmistakably like the same part continuing.
   - Add tasteful musical variation (e.g., rhythmic embellishment, passing tones, higher/lower
     voicing lift, call-and-response answer in bars 5-7, and a fresh bar-8 turnaround/fill
     leading smoothly back into bar 1). Do NOT copy bars 1-4 verbatim or abandon the motif.
   - Lock tightly to the 8-bar Chord Chart and companion tracks (4-bar companion tracks loop
     verbatim across bars 5-8)."""


_SUGGESTION_CORE_ROLES: tuple[MusicalRole, ...] = ("chords", "bass", "melody", "arp", "pad")


class _UnsetType:
    """Sentinel distinguishing omitted optional role arguments from explicit None."""


_UNSET = _UnsetType()


def resolve_refine_musical_role(
    refinement_prompt: str,
    target_track: TrackData,
    instrument: InstrumentSpec | None,
    requested_instrument_id: str | None = None,
) -> MusicalRole | None:
    """Resolve musical role for refinement, keeping original track role unless overridden."""
    explicit = resolve_musical_role(None, refinement_prompt, None)
    if explicit is not None:
        return explicit
    if (
        requested_instrument_id is not None
        and requested_instrument_id != target_track.instrument_id
    ):
        return infer_role_from_instrument(instrument) if instrument is not None else None
    if target_track.role is not None:
        return target_track.role
    return resolve_musical_role(None, target_track.prompt, instrument)


def _infer_track_role(track: TrackData) -> MusicalRole | None:
    instrument = INSTRUMENTS_BY_ID.get(track.instrument_id)
    return (
        track.role
        or resolve_musical_role(None, track.prompt, None)
        or resolve_musical_role(None, track.musical_summary, None)
        or resolve_musical_role(None, track.name, instrument)
    )


def _genre_guidance_block(
    genre: GenrePack | None,
    key_root: str,
    resolved_role: MusicalRole | None,
    include_few_shot: bool = True,
) -> str:
    if genre is None:
        return ""
    lines = [
        f"\nGenre Style Pack ({genre.label}):",
        f"- Harmony: {genre.harmonic_rules}",
        f"- Rhythm: {genre.rhythmic_rules}",
    ]
    if genre.avoid_rules.strip():
        lines.append(f"- Avoid: {genre.avoid_rules}")
    if resolved_role is not None:
        recipe = genre.role_recipes.get(resolved_role)
        if recipe is not None:
            preferred = ", ".join(recipe.preferred_instruments)
            lines.append(
                f"- Role focus ({resolved_role}): preferred instruments [{preferred}]; "
                f"register {recipe.register_hint}; rhythm {recipe.rhythm_recipe}; "
                f"contour/voicing {recipe.voicing_or_contour}"
            )
    if include_few_shot:
        few_shot = format_few_shot_example(genre, target_key_root=key_root, role=resolved_role)
        lines.append(
            f"- 2-bar idiom anchor in {key_root} (match feel, do not copy verbatim): {few_shot}\n"
        )
    else:
        lines[-1] = lines[-1] + "\n"
    return "\n".join(lines)


def _reference_block(reference_name: str | None, reference_bars_json: str | None) -> str:
    if not reference_name or not reference_bars_json:
        return ""
    return (
        f"\nReference MIDI Anchor ({reference_name}, transposed to current root — "
        f"borrow rhythmic pocket & voicing spacing without copying verbatim):\n"
        f"{reference_bars_json}\n"
    )


def _arrangement_block(
    arrangement: ArrangementContext | None,
    existing_tracks: list[TrackData],
    settings: LoopSettings,
    instrument: InstrumentSpec | None,
    genre: GenrePack | None,
    role: MusicalRole | None,
    loop_bars: int,
) -> str:
    ctx = arrangement
    if ctx is None and existing_tracks:
        ctx = analyze_arrangement(
            existing_tracks=existing_tracks,
            settings=settings,
            instrument=instrument,
            genre=genre,
            role=role,
            loop_bars=loop_bars,
        )
    if ctx is None:
        return ""
    formatted = format_arrangement_for_prompt(ctx, instrument=instrument, role=role)
    return f"\n{formatted}\n" if formatted else ""


def _chord_section(
    settings: LoopSettings,
    bars: int,
    effective_chords: list[str] | None = None,
    chords_inferred: bool = False,
) -> str:
    chords = settings.chords if effective_chords is None else effective_chords
    chord_block = format_chord_chart_for_prompt(chords, bars=bars, inferred=chords_inferred)
    return f"\n{chord_block}\n" if chord_block else ""


def build_symbolic_plan_hint(
    role: MusicalRole | None,
    mode: Literal["generate", "refine"],
) -> str:
    """Return a concise symbolic-directive hint for supported roles, else empty string."""
    if role not in SYMBOLIC_ROLES:
        return ""

    if role in ("chords", "pad"):
        role_fields = (
            f"voicing ({'|'.join(sorted(VALID_VOICINGS))}), "
            f"rhythm ({'|'.join(sorted(VALID_CHORD_RHYTHMS))}), "
            'optional bar_patterns ({"1": [[beat, dur, accent ("ghost"|"soft"|"normal"|"accent" '
            "or vel_offset), anticipate_next? (bool, voices next bar's chord)], ...]}), "
            "optional strum_roll (0.0..0.08)"
        )
    elif role == "bass":
        role_fields = (
            f"rhythm ({'|'.join(sorted(VALID_BASS_PATTERNS))}), "
            'optional bar_patterns ({"1": [[beat, dur, tone '
            '("root"|"fifth"|"third"|"seventh"|"octave"|"approach"|"passing"), '
            "accent/vel_offset], ...]})"
        )
    else:
        role_fields = (
            f"arp_pattern ({'|'.join(sorted(VALID_ARP_PATTERNS))}), "
            f"arp_rate ({'|'.join(sorted(VALID_ARP_RATES))}), "
            "octaves (1|2), gate (0.20..0.95), "
            'optional arp_steps (0-based chord-tone pool indices + "." rests, '
            'e.g. [0, 1, 2, ".", 3])'
        )

    refine_rule = (
        ' Use "bars" for targeted bar/note edits; use "symbolic" only when '
        "re-voicing or changing whole-loop rhythm/pattern."
        if mode == "refine"
        else ""
    )
    return (
        f'\nSymbolic composition option ({role}): instead of "bars", you may return '
        f'"symbolic": {{"engine": "{role}", ...}} alongside "name", "instrument_id", '
        f'and "musical_summary" so Python compiles voice-led MIDI locally.\n'
        f"- Options for {role}: {role_fields}; optional octave_shift (-1|0|1), "
        "velocity (45..115), turnaround (true|false), and chords (bar symbol list, "
        'supporting "|" half-bar splits like "Dm7|G7", if no chart is locked).'
        f"{refine_rule}\n"
    )


def build_melody_blueprint_hint(
    role: MusicalRole | None,
    mode: Literal["generate", "refine"],
) -> str:
    """Return motif-first melody_blueprint guidance for melody/counter_melody roles."""
    if role not in ("melody", "counter_melody"):
        return ""

    refine_rule = (
        ' Use "bars" for targeted note edits; use "melody_blueprint" when rewriting the '
        "overall motif, contour, or phrase structure."
        if mode == "refine"
        else ""
    )
    return (
        f'\nMelody blueprint option ({role}): instead of raw "bars", you may return '
        '"melody_blueprint" alongside "name", "instrument_id", and "musical_summary" '
        "so Python compiles a clash-free, monophonic, motif-coherent melody:\n"
        '- Schema: "melody_blueprint": {"register": "low|mid|high", "base_velocity": 84, '
        '"motifs": {"A": [[beat, dur, token, accent?], ...]}, '
        '"bars": [{"bar": 1, "motif": "A", "op": "state|repeat|sequence|answer|embellish|'
        'turnaround|rest", "shift": 0, "resolve": "1|3|5"}]}\n'
        '- Tokens: chord degrees ("1","3","5","7","9","11","13"), relative moves '
        '("step+1","step-1","leap+2","leap-2","same"), or "approach" (chromatic/diatonic '
        'lead-in). Accents: "ghost"|"soft"|"normal"|"accent".'
        f"{refine_rule}\n"
    )


def _build_common_track_context(
    *,
    settings: LoopSettings,
    instrument: InstrumentSpec | None,
    context_tracks: list[TrackData],
    genre: GenrePack | None,
    active_role: MusicalRole | None,
    effective_chords: list[str] | None,
    chords_inferred: bool,
    reference_name: str | None,
    reference_bars_json: str | None,
    arrangement: ArrangementContext | None,
    loop_bars: int,
) -> tuple[str, str, str, str, str, str]:
    """Build shared prompt sections for generate, refine, and extend requests."""
    mode_label = MODE_LABELS.get(settings.key_mode, settings.key_mode)
    chord_section = _chord_section(
        settings,
        bars=loop_bars,
        effective_chords=effective_chords,
        chords_inferred=chords_inferred,
    )
    genre_section = _genre_guidance_block(
        genre,
        key_root=settings.key_root,
        resolved_role=active_role,
        include_few_shot=not (bool(reference_name) and bool(reference_bars_json)),
    )
    ref_section = _reference_block(reference_name, reference_bars_json)
    arrangement_section = _arrangement_block(
        arrangement=arrangement,
        existing_tracks=context_tracks,
        settings=settings,
        instrument=instrument,
        genre=genre,
        role=active_role,
        loop_bars=loop_bars,
    )
    tracks_json = tracks_to_compact_context(context_tracks, loop_bars=loop_bars)
    return mode_label, genre_section, chord_section, ref_section, arrangement_section, tracks_json


def _format_existing_tracks_summary(
    tracks: list[TrackData],
    *,
    include_category: bool,
    include_muted: bool,
    empty_text: str,
) -> str:
    """Format existing tracks as numbered one-line summaries for prompt context."""
    if not tracks:
        return empty_text
    lines: list[str] = []
    for idx, track in enumerate(tracks, start=1):
        inst = INSTRUMENTS_BY_ID.get(track.instrument_id)
        if inst is not None:
            inst_desc = f"{inst.label} ({inst.category})" if include_category else inst.label
        else:
            inst_desc = track.instrument_id
        detail = (track.musical_summary or track.prompt or "no summary").strip()
        muted_tag = ", muted" if (include_muted and track.muted) else ""
        lines.append(
            f"{idx}. {track.name} [{inst_desc}, {track.bars} bars, "
            f"{len(track.notes)} notes{muted_tag}]: {detail}"
        )
    return "\n".join(lines)


def build_generate_user_prompt(
    settings: LoopSettings,
    prompt: str,
    instrument: InstrumentSpec | None,
    existing_tracks: list[TrackData],
    jev_role: str | None = None,
    jev_density_label: str | None = None,
    genre: GenrePack | None = None,
    reference_name: str | None = None,
    reference_bars_json: str | None = None,
    effective_chords: list[str] | None = None,
    chords_inferred: bool = False,
    resolved_role: MusicalRole | _UnsetType | None = _UNSET,
    arrangement: ArrangementContext | None = None,
) -> str:
    """Build the user message for generating a brand-new track layer."""
    instrument_directive = (
        f"Use instrument_id={instrument.id!r} "
        f"({instrument.label}, range {instrument.octave_range})."
        if instrument is not None
        else "Choose the single best instrument_id from the curated list for the prompt."
    )
    jev_hints: list[str] = []
    if jev_role:
        jev_hints.append(f"Suggested musical role: {jev_role}.")
    if jev_density_label:
        jev_hints.append(f"Target rhythmic density: {jev_density_label}.")
    hint_block = ("\nArrangement guidance: " + " ".join(jev_hints)) if jev_hints else ""

    active_role: MusicalRole | None = (
        resolve_musical_role(jev_role, prompt, instrument)
        if isinstance(resolved_role, _UnsetType)
        else resolved_role
    )
    mode_label, genre_section, chord_section, ref_section, arrangement_section, existing_json = (
        _build_common_track_context(
            settings=settings,
            instrument=instrument,
            context_tracks=existing_tracks,
            genre=genre,
            active_role=active_role,
            effective_chords=effective_chords,
            chords_inferred=chords_inferred,
            reference_name=reference_name,
            reference_bars_json=reference_bars_json,
            arrangement=arrangement,
            loop_bars=settings.bars,
        )
    )
    symbolic_section = build_symbolic_plan_hint(active_role, mode="generate")
    melody_blueprint_section = build_melody_blueprint_hint(active_role, mode="generate")

    return (
        f"Loop settings: Key = {settings.key_root} {mode_label}, "
        f"Tempo = {settings.bpm} BPM, {settings.bars} bars of 4/4 "
        f"(return bars '1'..'{settings.bars}').\n"
        f"Instrument directive: {instrument_directive}{hint_block}"
        f"{genre_section}{chord_section}{ref_section}{arrangement_section}"
        f"\nExisting tracks (compact JSON):\n{existing_json}\n"
        f"{symbolic_section}{melody_blueprint_section}\n"
        f"New part prompt: {prompt.strip()}"
    )


def build_refine_user_prompt(
    settings: LoopSettings,
    target_track: TrackData,
    refinement_prompt: str,
    other_tracks: list[TrackData],
    instrument: InstrumentSpec,
    genre: GenrePack | None = None,
    reference_name: str | None = None,
    reference_bars_json: str | None = None,
    effective_chords: list[str] | None = None,
    chords_inferred: bool = False,
    resolved_role: MusicalRole | _UnsetType | None = _UNSET,
    arrangement: ArrangementContext | None = None,
) -> str:
    """Build the user message for refining an existing track while preserving loop lock."""
    target_bars_count = target_track.bars
    target_bars = json.dumps(
        notes_to_compact_bars(target_track.notes, loop_bars=target_bars_count),
        separators=(",", ":"),
    )
    active_role: MusicalRole | None = (
        resolve_refine_musical_role(
            refinement_prompt,
            target_track,
            instrument,
            requested_instrument_id=instrument.id,
        )
        if isinstance(resolved_role, _UnsetType)
        else resolved_role
    )
    mode_label, genre_section, chord_section, ref_section, arrangement_section, others_json = (
        _build_common_track_context(
            settings=settings,
            instrument=instrument,
            context_tracks=other_tracks,
            genre=genre,
            active_role=active_role,
            effective_chords=effective_chords,
            chords_inferred=chords_inferred,
            reference_name=reference_name,
            reference_bars_json=reference_bars_json,
            arrangement=arrangement,
            loop_bars=target_bars_count,
        )
    )
    symbolic_section = build_symbolic_plan_hint(active_role, mode="refine")
    melody_blueprint_section = build_melody_blueprint_hint(active_role, mode="refine")
    valid_locked = sorted({b for b in target_track.locked_bars if 0 <= b < target_bars_count})
    locked_section = ""
    if valid_locked:
        unlocked_bars = [b for b in range(target_bars_count) if b not in valid_locked]
        locked_str = ", ".join(str(b + 1) for b in valid_locked)
        unlocked_str = ", ".join(str(b + 1) for b in unlocked_bars) or "none"
        locked_section = (
            f"\nLOCKED BARS (DO NOT MODIFY): bars {locked_str}. "
            "Keep every note in these locked bars identical to the current target track.\n"
            f"UNLOCKED BARS (EDIT FREELY): bars {unlocked_str}. "
            "Compose updated notes in the unlocked bars that flow naturally into and out of "
            "the locked bars in groove, register, and phrasing.\n"
        )

    return (
        f"Loop settings: Key = {settings.key_root} {mode_label}, "
        f"Tempo = {settings.bpm} BPM, {target_bars_count} bars of 4/4.\n"
        f"Target instrument_id: {instrument.id!r} "
        f"({instrument.label}, range {instrument.octave_range})."
        f"{genre_section}{chord_section}{ref_section}{arrangement_section}"
        f"\nOther tracks to stay locked with:\n{others_json}\n\n"
        f"Current target track '{target_track.name}' "
        f"(summary: {target_track.musical_summary}):\n{target_bars}\n"
        f"{symbolic_section}{melody_blueprint_section}"
        f"{locked_section}\n"
        f"Refinement instruction: {refinement_prompt.strip()}\n"
        f"Return the complete updated {target_bars_count}-bar JSON "
        f"(bars '1'..'{target_bars_count}') for this target track."
    )


def build_extend_user_prompt(
    settings: LoopSettings,
    target_track: TrackData,
    other_tracks: list[TrackData],
    instrument: InstrumentSpec,
    genre: GenrePack | None = None,
    reference_name: str | None = None,
    reference_bars_json: str | None = None,
    effective_chords: list[str] | None = None,
    chords_inferred: bool = False,
    resolved_role: MusicalRole | _UnsetType | None = _UNSET,
    arrangement: ArrangementContext | None = None,
) -> str:
    """Build the user message for extending a 4-bar track into bars 5-8 with A' variation."""
    original_bars = json.dumps(
        notes_to_compact_bars(target_track.notes, loop_bars=4),
        separators=(",", ":"),
    )
    active_role: MusicalRole | None = (
        (target_track.role or resolve_musical_role(None, target_track.prompt, instrument))
        if isinstance(resolved_role, _UnsetType)
        else resolved_role
    )
    mode_label, genre_section, chord_section, ref_section, arrangement_section, others_json = (
        _build_common_track_context(
            settings=settings,
            instrument=instrument,
            context_tracks=other_tracks,
            genre=genre,
            active_role=active_role,
            effective_chords=effective_chords,
            chords_inferred=chords_inferred,
            reference_name=reference_name,
            reference_bars_json=reference_bars_json,
            arrangement=arrangement,
            loop_bars=8,
        )
    )
    original_prompt_line = (
        f"Original part prompt: {target_track.prompt.strip()}\n"
        if target_track.prompt.strip()
        else ""
    )

    return (
        f"Loop settings: Key = {settings.key_root} {mode_label}, "
        f"Tempo = {settings.bpm} BPM, extending from 4 bars to 8 bars of 4/4.\n"
        f"Target instrument_id: {instrument.id!r} "
        f"({instrument.label}, range {instrument.octave_range}).\n"
        f"{original_prompt_line}"
        f"{genre_section}{chord_section}{ref_section}{arrangement_section}"
        f"\nOther tracks across bars 1-8 (4-bar tracks repeat verbatim in bars 5-8):\n"
        f"{others_json}\n\n"
        f"Existing bars 1-4 of '{target_track.name}' "
        f"(summary: {target_track.musical_summary}) — KEPT VERBATIM:\n{original_bars}\n\n"
        "Compose ONLY bars '5'..'8' as a musical A' continuation and variation of bars 1-4 "
        "with a satisfying bar-8 turnaround back into bar 1."
    )


SUGGESTIONS_SYSTEM_PROMPT = f"""You are a music producer suggesting 4 complementary next-layer \
ideas for a 4-bar or 8-bar MIDI loop.

Return ONLY valid JSON (no markdown, no explanation) matching this exact schema:
{{
  "ideas": [
    {{
      "label": "Short 2-4 word chip title",
      "instrument_id": "one valid instrument_id from the curated list below",
      "prompt": "1 concise musical instruction describing rhythm, register, and harmonic role"
    }}
  ]
}}

Rules:
1. Return exactly 4 diverse, complementary layer ideas tailored to the loop's key, tempo, \
genre, chord chart, and whatever musical roles are still missing.
2. Each `instrument_id` MUST be an exact ID from this curated list (NO drums):
{_INSTRUMENT_TABLE}
3. Keep each `label` short (2-4 words, <= 32 characters) for a compact UI chip.
4. Keep each `prompt` concise (<= 20 words) and musically specific (rhythmic pocket, register, \
chord-root or counter-melody role)."""


def build_suggestions_user_prompt(
    settings: LoopSettings,
    existing_tracks: list[TrackData],
    exclude_labels: list[str] | None = None,
) -> str:
    """Build a compact user prompt asking for 4 next-layer quick ideas."""
    mode_label = MODE_LABELS.get(settings.key_mode, settings.key_mode)
    genre_pack = GENRES_BY_ID.get(settings.genre) if settings.genre != "auto" else None
    genre_text = genre_pack.label if genre_pack is not None else "Auto / Open"
    genre_guidance = ""
    if genre_pack is not None:
        present_roles = {
            role
            for role in (_infer_track_role(track) for track in existing_tracks)
            if role is not None
        }
        missing_roles = [role for role in _SUGGESTION_CORE_ROLES if role not in present_roles]
        if not missing_roles and "counter_melody" not in present_roles:
            missing_roles = ["counter_melody"]
        role_hints = [
            f"{role} ({', '.join(genre_pack.role_recipes[role].preferred_instruments)})"
            for role in missing_roles
            if role in genre_pack.role_recipes
        ]
        missing_line = (
            f"\nMissing roles & preferred instruments: {'; '.join(role_hints)}."
            if role_hints
            else ""
        )
        genre_guidance = f"\nGenre feel: {genre_pack.description}{missing_line}"

    chord_block = format_chord_chart_for_prompt(settings.chords, bars=settings.bars)
    chord_section = f"\n{chord_block}\n" if chord_block else ""

    layers_block = _format_existing_tracks_summary(
        existing_tracks,
        include_category=True,
        include_muted=True,
        empty_text="None yet — this will be the foundation layer.",
    )

    clean_excluded = [label.strip() for label in (exclude_labels or []) if label.strip()]
    exclude_section = (
        f"\nAvoid repeating or reusing these labels: {', '.join(clean_excluded)}\n"
        if clean_excluded
        else ""
    )

    return (
        f"Loop settings: Key = {settings.key_root} {mode_label}, "
        f"Tempo = {settings.bpm} BPM, {settings.bars} bars of 4/4, Genre = {genre_text}."
        f"{genre_guidance}{chord_section}\n"
        f"Existing layers:\n{layers_block}"
        f"{exclude_section}\n"
        "Suggest 4 complementary next-layer ideas as JSON."
    )


CHORD_SYSTEM_PROMPT = """You are a seasoned session arranger and music theorist composing a \
4-bar or 8-bar chord progression in 4/4 time.

Return ONLY valid JSON (no markdown, no explanation) matching this exact schema:
{
  "title": "Short evocative progression title (2-5 words)",
  "feeling": "1 concise sentence describing the harmonic color and emotional arc",
  "chords": ["Am9", "Fmaj7", "Dm9", "E7#9"],
  "roman_numerals": ["i9", "VImaj7", "iv9", "V7#9"]
}

Rules:
1. Exact bar count: both "chords" and "roman_numerals" MUST contain the exact requested \
number of bars (4 or 8), with 1-to-1 correspondence.
2. Chord symbols (strict validator compatibility):
   - Every bar in "chords" must use standard ASCII chord symbols parseable by pychord and \
Bar1's voicing engine (e.g., "Am9", "Fmaj7", "Dm9", "G13", "Bm7b5", "E7#9", "E7b9", \
"G7#5", "G7b13", "C69", "Dsus4", "C/E").
   - Half-bar splits: at most 2 chords per bar separated by " | " (e.g., "Bm7b5 | E7b9").
   - Avoid rejected non-standard spellings in "chords": NEVER output "7alt", uppercase \
"Maj7" (use lowercase "maj7"/"maj9"), "6/9" (use "69"), or unicode symbols like "ø" or \
"Δ" (use "m7b5" and "maj7").
3. Locked bars: if any bar is marked LOCKED, copy its chord symbol verbatim at that exact \
bar position.
4. Musical craft: honor the requested Key, Mode, Tempo, Genre harmonic rules, and Spice \
level, with smooth voice-leading and a clear cadence/turnaround at the end of the loop."""

_CHORD_SPICE_GUIDANCE: dict[ChordSpice, str] = {
    "classic": "Classic — clean diatonic triads, 7ths, and straightforward functional cadences.",
    "lush": "Lush — warm 9ths, 11ths, 13ths, maj9/m9 colors, and smooth voice-leading.",
    "adventurous": (
        "Adventurous — rich extensions, modal mixture/borrowed chords, altered dominants "
        "(7#9, 7b9, 7#5, 7b13), and tasteful half-bar 'A | B' turnarounds."
    ),
}


def build_chord_assist_user_prompt(
    settings: LoopSettings,
    prompt: str,
    spice: ChordSpice,
    locked_bars: list[int],
    existing_tracks: list[TrackData],
    genre: GenrePack | None = None,
) -> str:
    """Build the user prompt for LLM chord progression composition with bar locks."""
    mode_label = MODE_LABELS.get(settings.key_mode, settings.key_mode)
    bars = settings.bars
    locked_set = {idx for idx in locked_bars if 0 <= idx < bars}

    genre_lines = ""
    if genre is not None:
        genre_lines = f"\nGenre ({genre.label}) harmonic rules: {genre.harmonic_rules}"
        if genre.avoid_rules.strip():
            genre_lines += f"\nGenre avoid rules: {genre.avoid_rules}"

    spice_desc = _CHORD_SPICE_GUIDANCE[spice]

    chart_lines: list[str] = []
    for idx in range(bars):
        current = settings.chords[idx].strip() if idx < len(settings.chords) else ""
        display = current or "(empty)"
        if idx in locked_set and current:
            chart_lines.append(f"- Bar {idx + 1} (LOCKED - keep verbatim): {display}")
        elif idx in locked_set:
            chart_lines.append(f"- Bar {idx + 1} (LOCKED): {display}")
        else:
            chart_lines.append(f"- Bar {idx + 1} (editable): {display}")

    lock_note = (
        f"\nLocked bar indices (0-based): {sorted(locked_set)}. "
        "You MUST preserve every LOCKED bar's chord string verbatim at its exact position."
        if locked_set
        else ""
    )

    tracks_block = _format_existing_tracks_summary(
        existing_tracks,
        include_category=False,
        include_muted=False,
        empty_text="None yet.",
    )

    return (
        f"Loop settings: Key = {settings.key_root} {mode_label}, "
        f"Tempo = {settings.bpm} BPM, {bars} bars of 4/4 "
        f"(return exactly {bars} chords and {bars} roman_numerals)."
        f"{genre_lines}\n"
        f"Harmonic spice level ({spice}): {spice_desc}\n\n"
        "Current chord slots:\n" + "\n".join(chart_lines) + f"{lock_note}\n\n"
        f"Existing tracks:\n{tracks_block}\n\n"
        f"User request: {prompt.strip()}"
    )
