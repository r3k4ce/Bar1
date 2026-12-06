"""Motif-first relative melody blueprint parser and deterministic compiler."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Literal, cast

from bar1_backend.arrangement import ArrangementContext, analyze_arrangement
from bar1_backend.catalog import InstrumentSpec, LoopBars
from bar1_backend.genres import ChromaticTolerance, GenrePack, expand_chords_for_bars
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import (
    BEATS_PER_BAR,
    MIN_DURATION_BEATS,
    chord_for_beat_in_bar,
    chord_pitch_classes,
    loop_beats_for_bars,
    midi_to_pitch,
    parse_octave_range,
    root_semitone,
    scale_pitch_classes,
    tile_notes_to_bars,
)

MelodyRegister = Literal["low", "mid", "high"]
MelodyBarOp = Literal[
    "state",
    "repeat",
    "sequence",
    "answer",
    "embellish",
    "turnaround",
    "rest",
]

_VALID_REGISTERS: frozenset[str] = frozenset({"low", "mid", "high"})
_VALID_OPS: frozenset[str] = frozenset(
    {"state", "repeat", "sequence", "answer", "embellish", "turnaround", "rest"}
)
_CHORD_DEGREE_OFFSETS: dict[str, tuple[int, ...]] = {
    "1": (0,),
    "3": (3, 4, 5, 2),
    "5": (7, 6, 8),
    "7": (10, 11, 9),
    "9": (2, 1, 3),
    "11": (5, 6, 4),
    "13": (9, 8, 10),
}
_RELATIVE_TOKEN_RE = re.compile(r"^(step|leap)([+-]\d+)$")
_ACCENT_VEL_DELTA: dict[str, int] = {
    "ghost": -18,
    "soft": -10,
    "normal": 0,
    "accent": 12,
}
_ACCENT_PRIORITY: dict[str, int] = {
    "accent": 3,
    "normal": 2,
    "soft": 1,
    "ghost": 0,
}
_MONO_GAP_BEATS = 0.01
_STRONG_BEAT_TOLERANCE = 0.08
_REGISTER_CLEARANCE_SEMITONES = 4
_MIN_BAND_SPAN = 12


@dataclass(frozen=True)
class MelodyBarPlan:
    """Per-bar motif assignment and transformational operation."""

    bar: int
    motif: str
    op: MelodyBarOp
    shift: int = 0
    resolve: str | None = None


@dataclass(frozen=True, kw_only=True)
class MelodyBlueprint:
    """Structured motif-first melody plan compiled deterministically to NoteEvents."""

    register: MelodyRegister = "mid"
    motifs: dict[str, list[list[Any]]]
    bars: list[MelodyBarPlan]
    chords: list[str] | None = None
    base_velocity: int = 84


@dataclass
class _CompiledSlot:
    bar_num: int
    beat_in_bar: float
    start_beat: float
    duration_beats: float
    token: str
    accent: str
    chord_symbol: str
    midi: int | None
    is_approach: bool = False


def _is_valid_token(token: str) -> bool:
    if token in _CHORD_DEGREE_OFFSETS or token in {"same", "approach"}:
        return True
    return _RELATIVE_TOKEN_RE.match(token) is not None


def _parse_motif_events(motif_name: str, raw_events: Any) -> list[list[Any]]:
    if not isinstance(raw_events, list) or not raw_events:
        raise ValueError(f"Motif {motif_name!r} must be a non-empty list of note specs.")
    parsed: list[list[Any]] = []
    for idx, item in enumerate(raw_events):
        if not isinstance(item, (list, tuple)) or len(item) < 3 or len(item) > 4:
            raise ValueError(
                f"Motif {motif_name!r} event {idx} must be [beat, duration, token, accent?]."
            )
        try:
            beat_in_bar = float(item[0])
            duration = float(item[1])
        except (TypeError, ValueError) as exc:
            raise ValueError(
                f"Motif {motif_name!r} event {idx} has invalid numeric beat/duration."
            ) from exc
        if not 0.0 <= beat_in_bar < float(BEATS_PER_BAR):
            raise ValueError(f"Motif {motif_name!r} event {idx} beat {beat_in_bar} out of [0, 4).")
        if duration <= 0.0:
            raise ValueError(f"Motif {motif_name!r} event {idx} duration must be positive.")

        if not isinstance(item[2], str):
            raise ValueError(f"Motif {motif_name!r} event {idx} token must be a string.")
        token = item[2].strip().lower()
        if not _is_valid_token(token):
            raise ValueError(f"Motif {motif_name!r} event {idx} has unsupported token {item[2]!r}.")

        accent = "normal"
        if len(item) == 4 and item[3] is not None:
            raw_accent = str(item[3]).strip().lower()
            if raw_accent in _ACCENT_VEL_DELTA:
                accent = raw_accent

        parsed.append([round(beat_in_bar, 4), round(duration, 4), token, accent])
    parsed.sort(key=lambda ev: float(ev[0]))
    return parsed


def parse_melody_blueprint(raw: dict[str, Any]) -> MelodyBlueprint:
    """Validate and normalize a raw blueprint dict into a `MelodyBlueprint`."""
    if not isinstance(raw, dict):
        raise ValueError("Melody blueprint payload must be a JSON object.")

    raw_motifs = raw.get("motifs")
    if not isinstance(raw_motifs, dict) or not raw_motifs:
        raise ValueError("Melody blueprint must define a non-empty 'motifs' mapping.")

    motifs: dict[str, list[list[Any]]] = {}
    for raw_name, raw_events in raw_motifs.items():
        name = str(raw_name).strip()
        if not name:
            raise ValueError("Motif names must be non-empty strings.")
        motifs[name] = _parse_motif_events(name, raw_events)

    raw_bars = raw.get("bars")
    if not isinstance(raw_bars, list) or not raw_bars:
        raise ValueError("Melody blueprint must define a non-empty 'bars' list.")

    bars: list[MelodyBarPlan] = []
    for idx, raw_bar in enumerate(raw_bars):
        if isinstance(raw_bar, MelodyBarPlan):
            bar_dict: dict[str, Any] = {
                "bar": raw_bar.bar,
                "motif": raw_bar.motif,
                "op": raw_bar.op,
                "shift": raw_bar.shift,
                "resolve": raw_bar.resolve,
            }
        elif isinstance(raw_bar, dict):
            bar_dict = raw_bar
        else:
            raise ValueError(f"Bar plan at index {idx} must be an object.")

        raw_op = str(bar_dict.get("op", "")).strip().lower()
        if raw_op not in _VALID_OPS:
            raise ValueError(f"Bar plan at index {idx} has unsupported op {raw_op!r}.")
        op = cast(MelodyBarOp, raw_op)

        raw_motif = bar_dict.get("motif")
        motif_name = "" if raw_motif is None else str(raw_motif).strip()
        if op != "rest":
            if not motif_name or motif_name not in motifs:
                raise ValueError(
                    f"Unknown motif {motif_name!r} referenced in bar plan index {idx}."
                )
        elif motif_name and motif_name not in motifs:
            raise ValueError(f"Unknown motif {motif_name!r} referenced in bar plan index {idx}.")

        try:
            bar_num = int(bar_dict["bar"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"Bar plan at index {idx} must specify integer 'bar' 1..8.") from exc
        if not 1 <= bar_num <= 8:
            raise ValueError(f"Bar plan bar={bar_num} is outside 1..8.")

        raw_shift = bar_dict.get("shift", 0)
        try:
            shift = max(-3, min(3, int(raw_shift)))
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Bar plan at index {idx} has invalid shift {raw_shift!r}.") from exc

        raw_resolve = bar_dict.get("resolve")
        resolve: str | None = None
        if raw_resolve is not None and str(raw_resolve).strip():
            clean_resolve = str(raw_resolve).strip().lower()
            if clean_resolve not in _CHORD_DEGREE_OFFSETS:
                raise ValueError(
                    f"Bar plan at index {idx} has invalid resolve degree {raw_resolve!r}."
                )
            resolve = clean_resolve

        bars.append(
            MelodyBarPlan(bar=bar_num, motif=motif_name, op=op, shift=shift, resolve=resolve)
        )

    raw_register = str(raw.get("register", "mid")).strip().lower()
    if raw_register not in _VALID_REGISTERS:
        raw_register = "mid"
    register = cast(MelodyRegister, raw_register)

    raw_chords = raw.get("chords")
    chords: list[str] | None = None
    if isinstance(raw_chords, list):
        chords = [str(item).strip() for item in raw_chords if str(item).strip()] or None

    raw_vel = raw.get("base_velocity", 84)
    try:
        base_velocity = max(40, min(120, int(raw_vel)))
    except (TypeError, ValueError):
        base_velocity = 84

    return MelodyBlueprint(
        register=register,
        motifs=motifs,
        bars=bars,
        chords=chords,
        base_velocity=base_velocity,
    )


def _resolve_target_band(
    blueprint: MelodyBlueprint,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    genre: GenrePack | None,
    loop_bars: LoopBars,
    existing_tracks: list[TrackData] | None,
    arrangement: ArrangementContext | None,
) -> tuple[int, int, int]:
    inst_low, inst_high = parse_octave_range(instrument.octave_range)
    ctx = arrangement
    if ctx is None:
        ctx = analyze_arrangement(
            existing_tracks=existing_tracks or [],
            settings=settings,
            instrument=instrument,
            genre=genre,
            role="melody",
            loop_bars=loop_bars,
        )

    band_low = max(inst_low, ctx.target_low_midi)
    band_high = min(inst_high, ctx.target_high_midi)
    if band_low >= band_high:
        band_low, band_high = inst_low, inst_high

    # Keep clear of the +/-3 semitone register-crowding zone when space allows.
    min_floor = inst_low
    max_ceil = inst_high
    if ctx.occupied_non_bass_range is not None:
        occ_low, occ_high = ctx.occupied_non_bass_range
        if band_low > occ_high:
            min_floor = max(min_floor, occ_high + 1)
            nudged_low = occ_high + _REGISTER_CLEARANCE_SEMITONES
            if band_high - nudged_low >= _MIN_BAND_SPAN:
                band_low = max(band_low, nudged_low)
                min_floor = max(min_floor, nudged_low)
        elif band_high < occ_low:
            max_ceil = min(max_ceil, occ_low - 1)
            nudged_high = occ_low - _REGISTER_CLEARANCE_SEMITONES
            if nudged_high - band_low >= _MIN_BAND_SPAN:
                band_high = min(band_high, nudged_high)
                max_ceil = min(max_ceil, nudged_high)

    span = band_high - band_low
    if span > 18:
        sub_span = max(14, round(span * 0.65))
        if blueprint.register == "low":
            target_low = band_low
            target_high = min(band_high, band_low + sub_span)
        elif blueprint.register == "high":
            target_high = band_high
            target_low = max(band_low, band_high - sub_span)
        else:
            margin = (span - sub_span) // 2
            target_low = band_low + margin
            target_high = band_high - margin
    elif blueprint.register == "low":
        shift_down = min(7, max(0, band_low - min_floor))
        target_low = band_low - shift_down
        target_high = band_high - shift_down
    elif blueprint.register == "high":
        shift_up = min(7, max(0, max_ceil - band_high))
        target_low = band_low + shift_up
        target_high = band_high + shift_up
    else:
        target_low, target_high = band_low, band_high

    target_low = max(inst_low, target_low)
    target_high = min(inst_high, target_high)
    if target_low >= target_high:
        target_low, target_high = inst_low, inst_high

    center_ratio = {"low": 0.35, "mid": 0.50, "high": 0.70}[blueprint.register]
    target_center = round(target_low + (target_high - target_low) * center_ratio)
    return target_low, target_high, target_center


def _build_scale_ladder(
    scale_pcs: set[int],
    target_low: int,
    target_high: int,
    inst_low: int,
    inst_high: int,
) -> list[int]:
    ladder = [m for m in range(target_low, target_high + 1) if (m % 12) in scale_pcs]
    if ladder:
        return ladder
    wider = [m for m in range(inst_low, inst_high + 1) if (m % 12) in scale_pcs]
    return wider if wider else list(range(target_low, target_high + 1))


def _nearest_ladder_index(ladder: list[int], midi: int) -> int:
    return min(range(len(ladder)), key=lambda idx: (abs(ladder[idx] - midi), ladder[idx]))


def _nearest_midi_for_pcs(
    anchor: int,
    target_pcs: set[int] | frozenset[int],
    low_midi: int,
    high_midi: int,
    *,
    prefer_down: bool = False,
) -> int | None:
    candidates = [m for m in range(low_midi, high_midi + 1) if (m % 12) in target_pcs]
    if not candidates:
        return None
    if prefer_down:
        below_or_eq = [m for m in candidates if m <= anchor]
        if below_or_eq:
            return max(below_or_eq)
    return min(candidates, key=lambda m: (abs(m - anchor), m))


def _resolve_chord_degree_pc(
    chord_symbol: str,
    degree: str,
    scale_pcs: set[int],
    key_root_pc: int,
) -> int:
    root_pc, _, tone_pcs = chord_pitch_classes(chord_symbol)
    base_root = root_pc if root_pc is not None else key_root_pc
    offsets = _CHORD_DEGREE_OFFSETS[degree]

    for offset in offsets:
        cand_pc = (base_root + offset) % 12
        if cand_pc in tone_pcs:
            return cand_pc
    for offset in offsets:
        cand_pc = (base_root + offset) % 12
        if cand_pc in scale_pcs:
            return cand_pc
    if tone_pcs:
        ideal_pc = (base_root + offsets[0]) % 12
        return min(tone_pcs, key=lambda pc: min((pc - ideal_pc) % 12, (ideal_pc - pc) % 12))
    return (base_root + offsets[0]) % 12


def _parse_relative_delta(token: str) -> int:
    if token == "same":
        return 0
    match = _RELATIVE_TOKEN_RE.match(token)
    if match is None:
        return 0
    return int(match.group(2))


def _is_strong_beat(beat_in_bar: float) -> bool:
    return any(abs(beat_in_bar - target) <= _STRONG_BEAT_TOLERANCE for target in (0.0, 2.0))


def _snap_to_chord_tone(
    midi: int,
    chord_symbol: str,
    target_low: int,
    target_high: int,
) -> int:
    _, _, tone_pcs = chord_pitch_classes(chord_symbol)
    if not tone_pcs or (midi % 12) in tone_pcs:
        return midi
    snapped = _nearest_midi_for_pcs(midi, tone_pcs, target_low, target_high)
    return snapped if snapped is not None else midi


def _apply_answer_op(
    bar_slots: list[_CompiledSlot],
    scale_pcs: set[int],
    key_root_pc: int,
    target_low: int,
    target_high: int,
) -> None:
    realized = [slot for slot in bar_slots if slot.midi is not None]
    if not realized:
        return
    last = realized[-1]
    assert last.midi is not None
    answer_pcs = {
        _resolve_chord_degree_pc(last.chord_symbol, deg, scale_pcs, key_root_pc)
        for deg in ("1", "3", "5")
    }
    snapped = _nearest_midi_for_pcs(
        last.midi, answer_pcs, target_low, target_high, prefer_down=True
    )
    if snapped is not None:
        last.midi = snapped

    # Leave breathing space at the end of an answer bar.
    max_end = 3.5
    if last.beat_in_bar + last.duration_beats > max_end:
        trimmed = round(max(MIN_DURATION_BEATS, max_end - last.beat_in_bar), 4)
        last.duration_beats = min(last.duration_beats, trimmed)


def _apply_turnaround_op(
    bar_slots: list[_CompiledSlot],
    resolve: str | None,
    bar1_chord: str,
    scale_pcs: set[int],
    key_root_pc: int,
    target_low: int,
    target_high: int,
) -> None:
    realized = [slot for slot in bar_slots if slot.midi is not None]
    if not realized:
        return
    last = realized[-1]
    assert last.midi is not None
    _, _, cur_tones = chord_pitch_classes(last.chord_symbol)

    if resolve is not None:
        target_pc = _resolve_chord_degree_pc(
            last.chord_symbol or bar1_chord, resolve, scale_pcs, key_root_pc
        )
    else:
        bar1_5 = _resolve_chord_degree_pc(bar1_chord, "5", scale_pcs, key_root_pc)
        bar1_1 = _resolve_chord_degree_pc(bar1_chord, "1", scale_pcs, key_root_pc)
        if cur_tones and bar1_5 in cur_tones:
            target_pc = bar1_5
        elif cur_tones and bar1_1 in cur_tones:
            target_pc = bar1_1
        else:
            target_pc = _resolve_chord_degree_pc(
                last.chord_symbol or bar1_chord, "5", scale_pcs, key_root_pc
            )

    snapped = _nearest_midi_for_pcs(last.midi, {target_pc}, target_low, target_high)
    if snapped is not None:
        last.midi = snapped


def _apply_embellish_op(
    bar_slots: list[_CompiledSlot],
    bar_chord: str,
    ladder: list[int],
) -> None:
    mid_candidates = [
        (idx, slot)
        for idx, slot in enumerate(bar_slots)
        if slot.midi is not None and slot.beat_in_bar >= 1.0
    ]
    if not mid_candidates:
        return

    target_idx, target = max(
        mid_candidates,
        key=lambda pair: (_ACCENT_PRIORITY.get(pair[1].accent, 2), -pair[1].beat_in_bar),
    )
    assert target.midi is not None

    prev_end = 0.0
    if target_idx > 0:
        prev = bar_slots[target_idx - 1]
        prev_end = prev.beat_in_bar + prev.duration_beats

    gap = target.beat_in_bar - prev_end
    if gap < 0.5 - 1e-6:
        return

    pickup_dur = 0.25
    pickup_beat = round(target.beat_in_bar - pickup_dur, 4)
    ladder_idx = _nearest_ladder_index(ladder, target.midi)
    pickup_idx = max(0, ladder_idx - 1) if ladder_idx > 0 else min(len(ladder) - 1, ladder_idx + 1)
    pickup_midi = ladder[pickup_idx]
    pickup_start = round((target.bar_num - 1) * float(BEATS_PER_BAR) + pickup_beat, 4)

    bar_slots.insert(
        target_idx,
        _CompiledSlot(
            bar_num=target.bar_num,
            beat_in_bar=pickup_beat,
            start_beat=pickup_start,
            duration_beats=pickup_dur,
            token="step-1",
            accent="soft",
            chord_symbol=chord_for_beat_in_bar(bar_chord, pickup_beat),
            midi=pickup_midi,
            is_approach=False,
        ),
    )


def _resolve_approach_slots(
    slots: list[_CompiledSlot],
    tolerance: ChromaticTolerance,
    ladder: list[int],
    target_low: int,
    target_high: int,
    scale_pcs: set[int],
    key_root_pc: int,
) -> None:
    for idx, slot in enumerate(slots):
        if not slot.is_approach or slot.midi is not None:
            continue

        prev_midi: int | None = None
        for back in range(idx - 1, -1, -1):
            if slots[back].midi is not None:
                prev_midi = slots[back].midi
                break

        next_midi: int | None = None
        for fwd in range(idx + 1, len(slots)):
            if slots[fwd].midi is not None:
                next_midi = slots[fwd].midi
                break

        if next_midi is None:
            fallback_pc = _resolve_chord_degree_pc(slot.chord_symbol, "5", scale_pcs, key_root_pc)
            anchor = prev_midi if prev_midi is not None else ladder[len(ladder) // 2]
            resolved = _nearest_midi_for_pcs(anchor, {fallback_pc}, target_low, target_high)
            slot.midi = resolved if resolved is not None else anchor
            continue

        from_above = prev_midi is not None and prev_midi > next_midi
        if tolerance == "chromatic":
            preferred = next_midi + 1 if from_above else next_midi - 1
            alternate = next_midi - 1 if from_above else next_midi + 1
            if target_low <= preferred <= target_high:
                slot.midi = preferred
            elif target_low <= alternate <= target_high:
                slot.midi = alternate
            else:
                slot.midi = max(target_low, min(target_high, next_midi))
            slot.duration_beats = min(slot.duration_beats, 0.5)
        else:
            below = [m for m in ladder if target_low <= m < next_midi]
            above = [m for m in ladder if next_midi < m <= target_high]
            if from_above and above:
                slot.midi = above[0]
            elif below:
                slot.midi = below[-1]
            elif above:
                slot.midi = above[0]
            else:
                slot.midi = max(target_low, min(target_high, next_midi))


def _notes_clash(midi: int, other_midi: int, root_pc: int | None) -> bool:
    if abs(midi - other_midi) in (1, 13):
        return True
    if root_pc is not None:
        m3_pc = (root_pc + 3) % 12
        maj3_pc = (root_pc + 4) % 12
        if {midi % 12, other_midi % 12} == {m3_pc, maj3_pc}:
            return True
    return False


def _guard_inter_track_clashes(
    slots: list[_CompiledSlot],
    existing_tracks: list[TrackData] | None,
    loop_bars: LoopBars,
    scale_pcs: set[int],
    target_low: int,
    target_high: int,
) -> None:
    if not existing_tracks:
        return
    other_notes: list[NoteEvent] = []
    for track in existing_tracks:
        if track.muted or not track.notes:
            continue
        tiled = (
            tile_notes_to_bars(track.notes, source_bars=track.bars, target_bars=loop_bars)
            if track.bars < loop_bars
            else track.notes
        )
        other_notes.extend(tiled)
    if not other_notes:
        return

    for slot in slots:
        if slot.midi is None:
            continue
        current_midi = slot.midi
        slot_end = slot.start_beat + slot.duration_beats
        overlapping = [
            other
            for other in other_notes
            if min(slot_end, other.start_beat + other.duration_beats)
            - max(slot.start_beat, other.start_beat)
            >= 0.25 - 1e-9
        ]
        if not overlapping:
            continue

        root_pc, _, chord_tones = chord_pitch_classes(slot.chord_symbol)
        if not any(_notes_clash(current_midi, other.midi, root_pc) for other in overlapping):
            continue

        allowed_pcs = scale_pcs | chord_tones
        for pool in (chord_tones, allowed_pcs):
            if not pool:
                continue
            candidates = [
                cand
                for cand in range(target_low, target_high + 1)
                if (cand % 12) in pool
                and not any(_notes_clash(cand, other.midi, root_pc) for other in overlapping)
            ]
            if candidates:
                slot.midi = min(
                    candidates,
                    key=lambda cand: (
                        abs(cand - current_midi),
                        0 if (cand % 12) in chord_tones else 1,
                        cand,
                    ),
                )
                break


def _shape_velocity(
    base_velocity: int,
    slot: _CompiledSlot,
    loop_beats: float,
    target_low: int,
    target_high: int,
) -> int:
    accent_delta = _ACCENT_VEL_DELTA.get(slot.accent, 0)
    progress = slot.start_beat / max(1.0, loop_beats)
    # Gentle phrase arc: swell slightly toward 60% of the loop, ease at phrase tail.
    arc_delta = round(4.0 * (1.0 - abs(progress - 0.6) * 2.0))
    beat_delta = 3 if _is_strong_beat(slot.beat_in_bar) else -2
    pitch_delta = 0
    if slot.midi is not None and target_high > target_low:
        rel_height = (slot.midi - target_low) / (target_high - target_low)
        pitch_delta = round((rel_height - 0.5) * 4.0)
    raw = base_velocity + accent_delta + arc_delta + beat_delta + pitch_delta
    return max(30, min(120, raw))


def _finalize_monophonic_notes(
    slots: list[_CompiledSlot],
    base_velocity: int,
    loop_beats: float,
    target_low: int,
    target_high: int,
) -> list[NoteEvent]:
    realized = [
        slot for slot in slots if slot.midi is not None and 0.0 <= slot.start_beat < loop_beats
    ]
    realized.sort(key=lambda s: (s.start_beat, s.midi or 0))

    # Deduplicate simultaneous onsets within 0.05 beats (keep higher accent / later slot).
    deduped: list[_CompiledSlot] = []
    for slot in realized:
        if deduped and slot.start_beat - deduped[-1].start_beat <= 0.05 + 1e-9:
            prev = deduped[-1]
            if _ACCENT_PRIORITY.get(slot.accent, 2) >= _ACCENT_PRIORITY.get(prev.accent, 2):
                deduped[-1] = slot
        else:
            deduped.append(slot)

    notes: list[NoteEvent] = []
    for idx, slot in enumerate(deduped):
        assert slot.midi is not None
        max_end = loop_beats
        if idx + 1 < len(deduped):
            max_end = min(max_end, deduped[idx + 1].start_beat - _MONO_GAP_BEATS)
        avail = max_end - slot.start_beat
        if avail <= 1e-6:
            continue
        clamped_dur = round(min(slot.duration_beats, avail), 4)
        if clamped_dur <= 0.0:
            continue
        velocity = _shape_velocity(base_velocity, slot, loop_beats, target_low, target_high)
        notes.append(
            NoteEvent(
                midi=slot.midi,
                pitch=midi_to_pitch(slot.midi),
                start_beat=round(slot.start_beat, 4),
                duration_beats=clamped_dur,
                velocity=velocity,
            )
        )
    return notes


def compile_melody_blueprint(
    blueprint: MelodyBlueprint,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    genre: GenrePack | None,
    effective_chords: list[str],
    loop_bars: LoopBars,
    existing_tracks: list[TrackData] | None = None,
    arrangement: ArrangementContext | None = None,
) -> list[NoteEvent]:
    """Compile a `MelodyBlueprint` into clash-free, strictly monophonic `NoteEvent`s."""
    inst_low, inst_high = parse_octave_range(instrument.octave_range)
    target_low, target_high, target_center = _resolve_target_band(
        blueprint=blueprint,
        settings=settings,
        instrument=instrument,
        genre=genre,
        loop_bars=loop_bars,
        existing_tracks=existing_tracks,
        arrangement=arrangement,
    )

    scale_pcs = scale_pitch_classes(settings.key_root, settings.key_mode)
    key_root_pc = root_semitone(settings.key_root) % 12
    ladder = _build_scale_ladder(scale_pcs, target_low, target_high, inst_low, inst_high)

    raw_chords = blueprint.chords or effective_chords or settings.chords
    expanded_chords = expand_chords_for_bars(list(raw_chords), bars=loop_bars)
    bar1_chord = chord_for_beat_in_bar(expanded_chords[0], 0.0) if expanded_chords else ""

    bar_plans = sorted(
        (plan for plan in blueprint.bars if 1 <= plan.bar <= loop_bars),
        key=lambda plan: plan.bar,
    )

    all_slots: list[_CompiledSlot] = []
    prev_midi: int | None = None

    for plan in bar_plans:
        if plan.op == "rest":
            continue
        motif_events = blueprint.motifs.get(plan.motif)
        if not motif_events:
            continue

        bar_chord = expanded_chords[plan.bar - 1]
        bar_slots: list[_CompiledSlot] = []

        for event in motif_events:
            beat_in_bar = float(event[0])
            duration = float(event[1])
            token = str(event[2]).strip().lower()
            accent = str(event[3]).strip().lower() if len(event) >= 4 else "normal"
            chord_symbol = chord_for_beat_in_bar(bar_chord, beat_in_bar)
            start_beat = round((plan.bar - 1) * float(BEATS_PER_BAR) + beat_in_bar, 4)

            if token == "approach":
                bar_slots.append(
                    _CompiledSlot(
                        bar_num=plan.bar,
                        beat_in_bar=beat_in_bar,
                        start_beat=start_beat,
                        duration_beats=duration,
                        token=token,
                        accent=accent,
                        chord_symbol=chord_symbol,
                        midi=None,
                        is_approach=True,
                    )
                )
                continue

            anchor = prev_midi if prev_midi is not None else target_center
            if token in _CHORD_DEGREE_OFFSETS:
                degree_pc = _resolve_chord_degree_pc(chord_symbol, token, scale_pcs, key_root_pc)
                resolved = _nearest_midi_for_pcs(anchor, {degree_pc}, target_low, target_high)
                if resolved is None:
                    resolved = _nearest_midi_for_pcs(anchor, {degree_pc}, inst_low, inst_high)
                midi = (
                    resolved
                    if resolved is not None
                    else ladder[_nearest_ladder_index(ladder, anchor)]
                )
                if plan.op == "sequence" and plan.shift != 0:
                    shifted_idx = max(
                        0, min(len(ladder) - 1, _nearest_ladder_index(ladder, midi) + plan.shift)
                    )
                    midi = ladder[shifted_idx]
                    if _is_strong_beat(beat_in_bar):
                        midi = _snap_to_chord_tone(midi, chord_symbol, target_low, target_high)
            else:
                delta = _parse_relative_delta(token)
                base_idx = _nearest_ladder_index(ladder, anchor)
                new_idx = max(0, min(len(ladder) - 1, base_idx + delta))
                midi = ladder[new_idx]
                if plan.op == "sequence" and _is_strong_beat(beat_in_bar):
                    midi = _snap_to_chord_tone(midi, chord_symbol, target_low, target_high)

            prev_midi = midi
            bar_slots.append(
                _CompiledSlot(
                    bar_num=plan.bar,
                    beat_in_bar=beat_in_bar,
                    start_beat=start_beat,
                    duration_beats=duration,
                    token=token,
                    accent=accent,
                    chord_symbol=chord_symbol,
                    midi=midi,
                    is_approach=False,
                )
            )

        if plan.op == "answer":
            _apply_answer_op(bar_slots, scale_pcs, key_root_pc, target_low, target_high)
        elif plan.op == "turnaround":
            _apply_turnaround_op(
                bar_slots, plan.resolve, bar1_chord, scale_pcs, key_root_pc, target_low, target_high
            )
        elif plan.op == "embellish":
            _apply_embellish_op(bar_slots, bar_chord, ladder)

        for slot in reversed(bar_slots):
            if slot.midi is not None:
                prev_midi = slot.midi
                break

        all_slots.extend(bar_slots)

    tolerance: ChromaticTolerance = genre.chromatic_tolerance if genre is not None else "moderate"
    _resolve_approach_slots(
        slots=all_slots,
        tolerance=tolerance,
        ladder=ladder,
        target_low=target_low,
        target_high=target_high,
        scale_pcs=scale_pcs,
        key_root_pc=key_root_pc,
    )
    _guard_inter_track_clashes(
        slots=all_slots,
        existing_tracks=existing_tracks,
        loop_bars=loop_bars,
        scale_pcs=scale_pcs,
        target_low=target_low,
        target_high=target_high,
    )

    loop_beats = loop_beats_for_bars(loop_bars)
    return _finalize_monophonic_notes(
        slots=all_slots,
        base_velocity=blueprint.base_velocity,
        loop_beats=loop_beats,
        target_low=target_low,
        target_high=target_high,
    )
