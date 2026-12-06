"""Arrangement occupancy analysis, register-lane allocation, and prompt formatting."""

from __future__ import annotations

import statistics
from dataclasses import dataclass

from bar1_backend.catalog import INSTRUMENTS_BY_ID, InstrumentSpec, MusicalRole
from bar1_backend.genres import GenrePack
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import (
    BEATS_PER_BAR,
    loop_beats_for_bars,
    midi_to_pitch,
    parse_octave_range,
    tile_notes_to_bars,
)

_EIGHTH_SLOTS: tuple[float, ...] = (0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5)
_UPPER_ROLES: frozenset[MusicalRole] = frozenset({"melody", "counter_melody", "arp"})
_LOWER_ROLES: frozenset[MusicalRole] = frozenset({"chords", "pad"})
_DEFAULT_ROLE_RANGES: dict[MusicalRole | None, tuple[int, int]] = {
    "bass": (28, 55),
    "melody": (55, 84),
    "counter_melody": (55, 84),
    "arp": (55, 84),
    "chords": (48, 76),
    "pad": (48, 76),
    None: (48, 76),
}
_OVERLAP_THRESHOLD = 0.60
_MIN_SHIFT_SPAN = 12


@dataclass(frozen=True)
class TrackOccupancy:
    """Pitch-register and rhythmic-density summary for one active arrangement layer."""

    name: str
    instrument_id: str
    is_bass: bool
    min_midi: int
    max_midi: int
    median_midi: float
    notes_per_bar: float
    active_quarter_slots: tuple[float, ...]


@dataclass(frozen=True)
class ArrangementContext:
    """Aggregated pitch-lane occupancy, open rhythmic pockets, and target register."""

    loop_bars: int
    track_occupancies: tuple[TrackOccupancy, ...]
    occupied_non_bass_range: tuple[int, int] | None
    open_pockets: tuple[float, ...]
    target_low_midi: int
    target_high_midi: int
    bar_active_pcs: dict[int, frozenset[int]]


def _select_active_tracks(existing_tracks: list[TrackData]) -> list[TrackData]:
    non_empty = [track for track in existing_tracks if track.notes]
    unmuted = [track for track in non_empty if not track.muted]
    return unmuted if unmuted else non_empty


def _is_bass_track(track: TrackData, median_midi: float) -> bool:
    inst = INSTRUMENTS_BY_ID.get(track.instrument_id)
    if inst is not None:
        return inst.category == "Bass"
    ident = f"{track.instrument_id} {track.name}".lower()
    return "bass" in ident or median_midi < 48.0


def _slot_for_beat(start_beat: float) -> float:
    beat_in_bar = start_beat % float(BEATS_PER_BAR)
    slot_idx = int(((beat_in_bar + 0.06) % float(BEATS_PER_BAR)) * 2.0)
    return _EIGHTH_SLOTS[slot_idx % len(_EIGHTH_SLOTS)]


def _tiled_notes_in_loop(track: TrackData, resolved_bars: int) -> list[NoteEvent]:
    loop_beats = loop_beats_for_bars(resolved_bars)
    tiled = tile_notes_to_bars(track.notes, source_bars=track.bars, target_bars=resolved_bars)
    return [note for note in tiled if 0.0 <= note.start_beat < loop_beats]


def _compute_open_pockets(slot_counts: dict[float, int], has_tracks: bool) -> tuple[float, ...]:
    if not has_tracks:
        return ()
    min_count = min(slot_counts.values())
    return tuple(slot for slot in _EIGHTH_SLOTS if slot_counts[slot] == min_count)


def _base_instrument_bounds(
    instrument: InstrumentSpec | None,
    role: MusicalRole | None,
) -> tuple[int, int]:
    if instrument is not None:
        return parse_octave_range(instrument.octave_range)
    return _DEFAULT_ROLE_RANGES.get(role, (48, 76))


def _resolve_candidate_window(
    inst_low: int,
    inst_high: int,
    instrument: InstrumentSpec | None,
    genre: GenrePack | None,
    role: MusicalRole | None,
) -> tuple[int, int, int, int]:
    if genre is not None and role is not None and role in genre.role_recipes:
        hint_raw = genre.role_recipes[role].register_hint
        try:
            hint_low, hint_high = parse_octave_range(hint_raw)
        except ValueError:
            return inst_low, inst_high, inst_low, inst_high
        if instrument is None:
            return (
                hint_low,
                hint_high,
                min(inst_low, hint_low),
                max(inst_high, hint_high),
            )
        inter_low = max(inst_low, hint_low)
        inter_high = min(inst_high, hint_high)
        if inter_low < inter_high:
            return inter_low, inter_high, inst_low, inst_high
    return inst_low, inst_high, inst_low, inst_high


def _shift_register_around_occupancy(
    cand_low: int,
    cand_high: int,
    inst_low: int,
    inst_high: int,
    occ_low: int,
    occ_high: int,
    role: MusicalRole | None,
) -> tuple[int, int]:
    span = max(1, cand_high - cand_low)
    min_width = min(_MIN_SHIFT_SPAN, span)
    overlap = max(0, min(cand_high, occ_high) - max(cand_low, occ_low))
    if overlap <= 0:
        return cand_low, cand_high

    occ_span = max(1, occ_high - occ_low)
    heavy_overlap = (overlap / span > _OVERLAP_THRESHOLD) or (
        overlap / occ_span > _OVERLAP_THRESHOLD
    )
    upper_collision = role in _UPPER_ROLES and cand_low <= occ_high
    if not (heavy_overlap or upper_collision):
        return cand_low, cand_high

    above_low = occ_high + 1
    above_width = inst_high - above_low
    below_high = occ_low - 1
    below_width = below_high - inst_low
    can_above = above_width >= min_width
    can_below = below_width >= min_width

    direction: str | None = None
    if role in _UPPER_ROLES:
        direction = "above" if can_above else ("below" if can_below else None)
    elif role in _LOWER_ROLES:
        direction = "below" if can_below else ("above" if can_above else None)
    elif can_above or can_below:
        direction = "above" if above_width >= below_width else "below"

    desired_span = max(span, min_width)
    if direction == "above":
        return above_low, min(inst_high, above_low + desired_span)
    if direction == "below":
        return max(inst_low, below_high - desired_span), below_high
    return cand_low, cand_high


def _resolve_target_register(
    instrument: InstrumentSpec | None,
    genre: GenrePack | None,
    role: MusicalRole | None,
    occupied_non_bass_range: tuple[int, int] | None,
) -> tuple[int, int]:
    base_low, base_high = _base_instrument_bounds(instrument, role)
    cand_low, cand_high, inst_low, inst_high = _resolve_candidate_window(
        base_low, base_high, instrument, genre, role
    )
    if occupied_non_bass_range is not None and role != "bass":
        occ_low, occ_high = occupied_non_bass_range
        cand_low, cand_high = _shift_register_around_occupancy(
            cand_low, cand_high, inst_low, inst_high, occ_low, occ_high, role
        )
    clamped_low = max(inst_low, cand_low)
    clamped_high = min(inst_high, cand_high)
    if clamped_low >= clamped_high:
        return inst_low, inst_high
    return clamped_low, clamped_high


def analyze_arrangement(
    existing_tracks: list[TrackData],
    settings: LoopSettings,
    instrument: InstrumentSpec | None,
    genre: GenrePack | None,
    role: MusicalRole | None,
    loop_bars: int | None = None,
) -> ArrangementContext:
    """Summarize occupied registers, active pitch classes, and open pockets across tracks."""
    resolved_bars = max(1, loop_bars if loop_bars is not None else settings.bars)
    active_tracks = _select_active_tracks(existing_tracks)

    slot_counts: dict[float, int] = dict.fromkeys(_EIGHTH_SLOTS, 0)
    raw_bar_pcs: dict[int, set[int]] = {}
    occupancies: list[TrackOccupancy] = []
    non_bass_lows: list[int] = []
    non_bass_highs: list[int] = []

    for track in active_tracks:
        notes = _tiled_notes_in_loop(track, resolved_bars)
        if not notes:
            continue
        midis = [note.midi for note in notes]
        min_midi = min(midis)
        max_midi = max(midis)
        median_midi = float(statistics.median(midis))
        is_bass = _is_bass_track(track, median_midi)

        track_slots: set[float] = set()
        seen_onsets: set[tuple[int, float]] = set()
        for note in notes:
            slot = _slot_for_beat(note.start_beat)
            track_slots.add(slot)
            onset_cluster = round(note.start_beat / 0.125)
            if (onset_cluster, slot) not in seen_onsets:
                seen_onsets.add((onset_cluster, slot))
                slot_counts[slot] += 1
            bar_num = min(resolved_bars, max(1, int(note.start_beat // BEATS_PER_BAR) + 1))
            raw_bar_pcs.setdefault(bar_num, set()).add(note.midi % 12)

        occupancies.append(
            TrackOccupancy(
                name=track.name,
                instrument_id=track.instrument_id,
                is_bass=is_bass,
                min_midi=min_midi,
                max_midi=max_midi,
                median_midi=median_midi,
                notes_per_bar=round(len(notes) / resolved_bars, 2),
                active_quarter_slots=tuple(sorted(track_slots)),
            )
        )
        if not is_bass:
            non_bass_lows.append(min_midi)
            non_bass_highs.append(max_midi)

    occupied_non_bass_range = (
        (min(non_bass_lows), max(non_bass_highs)) if non_bass_lows and non_bass_highs else None
    )
    open_pockets = _compute_open_pockets(slot_counts, has_tracks=bool(occupancies))
    target_low_midi, target_high_midi = _resolve_target_register(
        instrument=instrument,
        genre=genre,
        role=role,
        occupied_non_bass_range=occupied_non_bass_range,
    )
    bar_active_pcs = {
        bar_num: frozenset(pcs) for bar_num, pcs in sorted(raw_bar_pcs.items()) if pcs
    }
    return ArrangementContext(
        loop_bars=resolved_bars,
        track_occupancies=tuple(occupancies),
        occupied_non_bass_range=occupied_non_bass_range,
        open_pockets=open_pockets,
        target_low_midi=target_low_midi,
        target_high_midi=target_high_midi,
        bar_active_pcs=bar_active_pcs,
    )


def format_arrangement_for_prompt(
    ctx: ArrangementContext,
    instrument: InstrumentSpec | None,
    role: MusicalRole | None,
) -> str:
    """Format an ArrangementContext into a concise prompt guidance block, or '' if empty."""
    if not ctx.track_occupancies:
        return ""

    lines: list[str] = ["Arrangement space & rhythmic pockets:"]
    for occ in ctx.track_occupancies:
        pitch_range = f"{midi_to_pitch(occ.min_midi)}-{midi_to_pitch(occ.max_midi)}"
        bass_tag = ", bass" if occ.is_bass else ""
        slots_text = ", ".join(f"{slot:g}" for slot in occ.active_quarter_slots)
        lines.append(
            f"- {occ.name} ({occ.instrument_id}{bass_tag}): {pitch_range}, "
            f"~{occ.notes_per_bar:.1f} notes/bar, beats [{slots_text}]"
        )

    if ctx.open_pockets:
        pockets_text = ", ".join(f"{slot:.1f}" for slot in ctx.open_pockets)
        lines.append(f"- Open rhythmic pockets (least-occupied beats): {pockets_text}")

    target_range = f"{midi_to_pitch(ctx.target_low_midi)}-{midi_to_pitch(ctx.target_high_midi)}"
    descriptor_parts = [part for part in (role, instrument.label if instrument else None) if part]
    descriptor = f" ({', '.join(descriptor_parts)})" if descriptor_parts else ""
    collision_note = ""
    if ctx.occupied_non_bass_range is not None and role != "bass":
        occ_low, occ_high = ctx.occupied_non_bass_range
        collision_note = (
            f" (leave mid-band {midi_to_pitch(occ_low)}-{midi_to_pitch(occ_high)} breathing room)"
        )
    lines.append(f"- Recommended target register{descriptor}: {target_range}{collision_note}")
    return "\n".join(lines)
