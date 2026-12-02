"""Prompt templates for OpenRouter loop generation and track refinement."""

import json

from midi_comp_backend.catalog import INSTRUMENTS, MODE_LABELS, InstrumentSpec
from midi_comp_backend.genres import (
    GenrePack,
    format_chord_chart_for_prompt,
    format_few_shot_example,
)
from midi_comp_backend.schemas import LoopSettings, TrackData
from midi_comp_backend.theory import notes_to_compact_bars, tracks_to_compact_context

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


def _genre_guidance_block(
    genre: GenrePack | None,
    key_root: str,
    jev_role: str | None,
) -> str:
    if genre is None:
        return ""
    few_shot = format_few_shot_example(genre, target_key_root=key_root, role=jev_role)
    return (
        f"\nGenre Style Pack ({genre.label}):\n"
        f"- Harmony: {genre.harmonic_rules}\n"
        f"- Rhythm: {genre.rhythmic_rules}\n"
        f"- 2-bar idiom anchor in {key_root} (match feel, do not copy verbatim): {few_shot}\n"
    )


def _reference_block(reference_name: str | None, reference_bars_json: str | None) -> str:
    if not reference_name or not reference_bars_json:
        return ""
    return (
        f"\nReference MIDI Anchor ({reference_name}, transposed to current root — "
        f"borrow rhythmic pocket & voicing spacing without copying verbatim):\n"
        f"{reference_bars_json}\n"
    )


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

    mode_label = MODE_LABELS.get(settings.key_mode, settings.key_mode)
    chord_block = format_chord_chart_for_prompt(settings.chords, bars=settings.bars)
    chord_section = f"\n{chord_block}\n" if chord_block else ""
    genre_section = _genre_guidance_block(genre, key_root=settings.key_root, jev_role=jev_role)
    ref_section = _reference_block(reference_name, reference_bars_json)
    existing_json = tracks_to_compact_context(existing_tracks, loop_bars=settings.bars)

    return (
        f"Loop settings: Key = {settings.key_root} {mode_label}, "
        f"Tempo = {settings.bpm} BPM, {settings.bars} bars of 4/4 "
        f"(return bars '1'..'{settings.bars}').\n"
        f"Instrument directive: {instrument_directive}{hint_block}"
        f"{genre_section}{chord_section}{ref_section}"
        f"\nExisting tracks (compact JSON):\n{existing_json}\n\n"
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
) -> str:
    """Build the user message for refining an existing track while preserving loop lock."""
    target_bars = json.dumps(
        notes_to_compact_bars(target_track.notes, loop_bars=settings.bars),
        separators=(",", ":"),
    )
    mode_label = MODE_LABELS.get(settings.key_mode, settings.key_mode)
    chord_block = format_chord_chart_for_prompt(settings.chords, bars=settings.bars)
    chord_section = f"\n{chord_block}\n" if chord_block else ""
    genre_section = _genre_guidance_block(genre, key_root=settings.key_root, jev_role=None)
    ref_section = _reference_block(reference_name, reference_bars_json)
    others_json = tracks_to_compact_context(other_tracks, loop_bars=settings.bars)

    return (
        f"Loop settings: Key = {settings.key_root} {mode_label}, "
        f"Tempo = {settings.bpm} BPM, {settings.bars} bars of 4/4.\n"
        f"Target instrument_id: {instrument.id!r} "
        f"({instrument.label}, range {instrument.octave_range})."
        f"{genre_section}{chord_section}{ref_section}"
        f"\nOther tracks to stay locked with:\n{others_json}\n\n"
        f"Current target track '{target_track.name}' "
        f"(summary: {target_track.musical_summary}):\n{target_bars}\n\n"
        f"Refinement instruction: {refinement_prompt.strip()}\n"
        f"Return the complete updated {settings.bars}-bar JSON "
        f"(bars '1'..'{settings.bars}') for this target track."
    )
