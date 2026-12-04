"""Pure-Python music-theory critic and deterministic safety clamp for generated tracks."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

from bar1_backend.catalog import INSTRUMENTS_BY_ID, InstrumentSpec
from bar1_backend.genres import ChromaticTolerance, GenrePack, expand_chords_for_bars
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import (
    BEATS_PER_BAR,
    chord_pitch_classes,
    midi_to_pitch,
    parse_octave_range,
    scale_pitch_classes,
    tile_notes_to_bars,
)

CLAMPABLE_CATEGORIES: frozenset[str] = frozenset(
    {"octave_range", "bass_polyphony", "scale_clash", "chord_clash"}
)

_HARD_BASE_PENALTY = 0.08
_HARD_CATEGORY_WEIGHTS: dict[str, float] = {
    "octave_range": 0.14,
    "bass_polyphony": 0.15,
    "scale_clash": 0.15,
    "chord_clash": 0.16,
    "genre_rhythm": 0.16,
}
_SOFT_MAX_PENALTY = 0.10
_SOFT_CATEGORY_WEIGHTS: dict[str, float] = {
    "register_masking": 0.06,
    "scale_clash": 0.025,
    "sparse_bars": 0.02,
}
_STRONG_BEATS: tuple[float, ...] = (0.0, 1.0, 2.0, 3.0)
_DOWNBEATS: tuple[float, ...] = (0.0, 2.0)


@dataclass(frozen=True)
class CriticIssue:
    """Single music-theory or stylistic diagnostic produced by the critic."""

    severity: Literal["hard", "soft"]
    bar: int | None
    category: str
    message: str


@dataclass(frozen=True)
class CriticReport:
    """Aggregated critic evaluation and normalized quality score in [0.0, 1.0]."""

    score: float
    hard_issues: list[CriticIssue]
    soft_issues: list[CriticIssue]
    summary: str


@dataclass(frozen=True)
class _BarHarmony:
    chord_symbol: str
    root_pc: int | None
    slash_bass_pc: int | None
    chord_tones: frozenset[int]
    allowed_pcs: frozenset[int]


def infer_role_from_instrument(instrument: InstrumentSpec) -> str | None:
    """Infer a lightweight musical role from InstrumentSpec when Jev role is absent."""
    if instrument.category == "Bass":
        return "bass"
    if instrument.id == "pad_2_warm":
        return "pad"
    if instrument.id == "lead_2_sawtooth":
        return "melody"
    return None


def _resolve_bar_window(
    track: TrackData, check_bar_range: tuple[int, int] | None
) -> tuple[int, int, int]:
    start_bar, end_bar = check_bar_range if check_bar_range is not None else (1, track.bars)
    start_bar = max(1, start_bar)
    end_bar = max(start_bar, end_bar)
    total_bars = 8 if max(track.bars, end_bar) > 4 else 4
    return start_bar, end_bar, total_bars


def _note_bar(note: NoteEvent) -> int:
    return int(note.start_beat // BEATS_PER_BAR) + 1


def _beat_in_bar(note: NoteEvent, bar_num: int) -> float:
    return note.start_beat - (bar_num - 1) * float(BEATS_PER_BAR)


def _is_bass_track(instrument: InstrumentSpec, role: str | None) -> bool:
    return role == "bass" or instrument.category == "Bass"


def _is_existing_bass(track: TrackData) -> bool:
    inst = INSTRUMENTS_BY_ID.get(track.instrument_id)
    if inst is not None:
        return inst.category == "Bass"
    return "bass" in track.instrument_id.lower()


def _build_bar_harmonies(
    settings: LoopSettings,
    total_bars: int,
    effective_chords: list[str] | None,
) -> dict[int, _BarHarmony]:
    scale_pcs = frozenset(scale_pitch_classes(settings.key_root, settings.key_mode))
    raw_chords = settings.chords if effective_chords is None else effective_chords
    expanded = expand_chords_for_bars(list(raw_chords), bars=total_bars)
    harmonies: dict[int, _BarHarmony] = {}
    for bar_num, symbol in enumerate(expanded, start=1):
        root_pc, slash_bass_pc, chord_tones = chord_pitch_classes(symbol)
        frozen_tones = frozenset(chord_tones)
        harmonies[bar_num] = _BarHarmony(
            chord_symbol=symbol,
            root_pc=root_pc,
            slash_bass_pc=slash_bass_pc,
            chord_tones=frozen_tones,
            allowed_pcs=scale_pcs | frozen_tones,
        )
    return harmonies


def _group_onset_clusters(notes: list[NoteEvent], window_beats: float) -> list[list[NoteEvent]]:
    clusters: list[list[NoteEvent]] = []
    for note in notes:
        if clusters and note.start_beat - clusters[-1][0].start_beat <= window_beats + 1e-9:
            clusters[-1].append(note)
        else:
            clusters.append([note])
    return clusters


def _first_strongest_early_bass_note(bar_notes: list[NoteEvent], bar_num: int) -> NoteEvent | None:
    early = [note for note in bar_notes if 0.0 <= _beat_in_bar(note, bar_num) < 1.5]
    if not early:
        return None
    return min(
        early,
        key=lambda note: (
            round(note.start_beat, 4),
            -note.velocity,
            -note.duration_beats,
            note.midi,
        ),
    )


def _near_whole_beat(beat_in_bar: float, targets: tuple[float, ...]) -> bool:
    return any(abs(beat_in_bar - target) < 0.08 for target in targets)


def _resolves_stepwise(
    idx: int,
    ordered_notes: list[NoteEvent],
    harmonies: dict[int, _BarHarmony],
) -> bool:
    note = ordered_notes[idx]
    note_end = note.start_beat + note.duration_beats
    next_onset: float | None = None
    for other in ordered_notes[idx + 1 :]:
        if other.start_beat <= note.start_beat + 0.05:
            continue
        if next_onset is None:
            if other.start_beat - note_end > 1.0 + 1e-6:
                return False
            next_onset = other.start_beat
        if other.start_beat - next_onset > 0.06:
            break
        other_harmony = harmonies[_note_bar(other)]
        if 1 <= abs(other.midi - note.midi) <= 2 and (other.midi % 12) in other_harmony.allowed_pcs:
            return True
    return False


def _classify_scale_clashes(
    ordered_notes: list[NoteEvent],
    harmonies: dict[int, _BarHarmony],
    tolerance: ChromaticTolerance,
) -> tuple[set[int], set[int]]:
    if not ordered_notes:
        return set(), set()

    max_ratio = {"strict": 0.15, "moderate": 0.10, "chromatic": 0.25}[tolerance]
    allowed_count = math.floor(len(ordered_notes) * max_ratio + 1e-9)

    hard_indices: set[int] = set()
    soft_candidates: list[tuple[tuple[bool, float, float, int], int, bool]] = []

    for idx, note in enumerate(ordered_notes):
        bar_num = _note_bar(note)
        if (note.midi % 12) in harmonies[bar_num].allowed_pcs:
            continue

        beat_in_bar = _beat_in_bar(note, bar_num)
        if tolerance == "strict":
            is_hard = note.duration_beats >= 0.5 - 1e-9 or _near_whole_beat(
                beat_in_bar, _STRONG_BEATS
            )
            soft_candidates.append(((False, note.duration_beats, note.start_beat, idx), idx, True))
        elif tolerance == "moderate":
            is_hard = note.duration_beats >= 0.75 - 1e-9 or _near_whole_beat(
                beat_in_bar, _DOWNBEATS
            )
            soft_candidates.append(((False, note.duration_beats, note.start_beat, idx), idx, True))
        else:
            resolves = _resolves_stepwise(idx, ordered_notes, harmonies)
            is_hard = note.duration_beats >= 1.0 - 1e-9 and not resolves
            is_allowed_approach = note.duration_beats < 0.75 - 1e-9 or resolves
            soft_candidates.append(
                (
                    (not resolves, note.duration_beats, note.start_beat, idx),
                    idx,
                    not is_allowed_approach,
                )
            )

        if is_hard:
            soft_candidates.pop()
            hard_indices.add(idx)

    soft_candidates.sort(key=lambda item: item[0])
    soft_indices: set[int] = set()
    for pos, (_, idx, emit_soft) in enumerate(soft_candidates):
        if pos < allowed_count:
            if emit_soft:
                soft_indices.add(idx)
        else:
            hard_indices.add(idx)

    return hard_indices, soft_indices


def _check_octave_range(
    ordered_notes: list[NoteEvent],
    min_midi: int,
    max_midi: int,
    instrument: InstrumentSpec,
) -> list[CriticIssue]:
    bad_by_bar: dict[int, list[str]] = {}
    for note in ordered_notes:
        if not min_midi <= note.midi <= max_midi:
            bad_by_bar.setdefault(_note_bar(note), []).append(note.pitch)

    return [
        CriticIssue(
            severity="hard",
            bar=bar_num,
            category="octave_range",
            message=(
                f"Bar {bar_num}: pitch(es) {', '.join(pitches)} outside "
                f"{instrument.label} range {instrument.octave_range}."
            ),
        )
        for bar_num, pitches in sorted(bad_by_bar.items())
    ]


def _check_bass_rules(
    ordered_notes: list[NoteEvent],
    harmonies: dict[int, _BarHarmony],
    start_bar: int,
    end_bar: int,
) -> list[CriticIssue]:
    issues: list[CriticIssue] = []
    notes_by_bar: dict[int, list[NoteEvent]] = {}
    for note in ordered_notes:
        notes_by_bar.setdefault(_note_bar(note), []).append(note)

    for bar_num in range(start_bar, end_bar + 1):
        bar_notes = notes_by_bar.get(bar_num, [])
        if not bar_notes:
            continue

        poly_beats = [
            round(_beat_in_bar(cluster[0], bar_num), 2)
            for cluster in _group_onset_clusters(bar_notes, 0.05)
            if len(cluster) > 1
        ]
        if poly_beats:
            beats_text = ", ".join(str(beat) for beat in poly_beats)
            issues.append(
                CriticIssue(
                    severity="hard",
                    bar=bar_num,
                    category="bass_polyphony",
                    message=(
                        f"Bar {bar_num}: simultaneous bass notes at beat(s) {beats_text}; "
                        "keep bass strictly monophonic."
                    ),
                )
            )

        harmony = harmonies[bar_num]
        if harmony.chord_tones:
            anchor = _first_strongest_early_bass_note(bar_notes, bar_num)
            if anchor is not None and (anchor.midi % 12) not in harmony.chord_tones:
                issues.append(
                    CriticIssue(
                        severity="hard",
                        bar=bar_num,
                        category="chord_clash",
                        message=(
                            f"Bar {bar_num}: early bass note {anchor.pitch} clashes with "
                            f"chord {harmony.chord_symbol}; lock to chord root or chord tone."
                        ),
                    )
                )
    return issues


def _check_scale_clashes(
    ordered_notes: list[NoteEvent],
    harmonies: dict[int, _BarHarmony],
    tolerance: ChromaticTolerance,
) -> tuple[list[CriticIssue], list[CriticIssue]]:
    hard_indices, soft_indices = _classify_scale_clashes(ordered_notes, harmonies, tolerance)

    hard_by_bar: dict[int, list[str]] = {}
    for idx in sorted(hard_indices):
        note = ordered_notes[idx]
        hard_by_bar.setdefault(_note_bar(note), []).append(note.pitch)

    soft_by_bar: dict[int, list[str]] = {}
    for idx in sorted(soft_indices):
        note = ordered_notes[idx]
        soft_by_bar.setdefault(_note_bar(note), []).append(note.pitch)

    hard_issues = [
        CriticIssue(
            severity="hard",
            bar=bar_num,
            category="scale_clash",
            message=(
                f"Bar {bar_num}: out-of-key/chord note(s) {', '.join(pitches)} "
                f"exceed {tolerance} harmonic tolerance."
            ),
        )
        for bar_num, pitches in sorted(hard_by_bar.items())
    ]
    soft_issues = [
        CriticIssue(
            severity="soft",
            bar=bar_num,
            category="scale_clash",
            message=f"Bar {bar_num}: brief non-diatonic passing tone(s) {', '.join(pitches)}.",
        )
        for bar_num, pitches in sorted(soft_by_bar.items())
    ]
    return hard_issues, soft_issues


def _check_genre_rhythm(
    ordered_notes: list[NoteEvent],
    instrument: InstrumentSpec,
    role: str | None,
    genre: GenrePack | None,
) -> list[CriticIssue]:
    if genre is None or len(ordered_notes) < 4:
        return []

    issues: list[CriticIssue] = []
    if genre.bass_avoid_downbeat and _is_bass_track(instrument, role):
        notes_by_bar: dict[int, list[NoteEvent]] = {}
        for note in ordered_notes:
            notes_by_bar.setdefault(_note_bar(note), []).append(note)
        downbeat_bars = [
            bar_num
            for bar_num, bar_notes in sorted(notes_by_bar.items())
            if any(_beat_in_bar(note, bar_num) <= 0.05 + 1e-9 for note in bar_notes)
        ]
        if notes_by_bar and len(downbeat_bars) / len(notes_by_bar) > 0.60:
            bars_text = ", ".join(str(bar_num) for bar_num in downbeat_bars)
            issues.append(
                CriticIssue(
                    severity="hard",
                    bar=None,
                    category="genre_rhythm",
                    message=(
                        f"{genre.label} bass places notes on beat 0.0 in {len(downbeat_bars)}/"
                        f"{len(notes_by_bar)} active bars (bars {bars_text}); dodge downbeat 0.0."
                    ),
                )
            )

    if genre.offbeat_chords_only and (
        role == "chords" or (role is None and instrument.category != "Bass")
    ):
        onset_groups = _group_onset_clusters(ordered_notes, 0.06)
        chord_groups = [group for group in onset_groups if len(group) >= 2]
        evaluated_groups: list[list[NoteEvent]] = []
        if role == "chords":
            evaluated_groups = onset_groups
        elif len(chord_groups) >= 2:
            evaluated_groups = chord_groups

        if evaluated_groups:
            downbeat_groups = [
                group
                for group in evaluated_groups
                if (mod_beat := (group[0].start_beat % float(BEATS_PER_BAR)) % 1.0) < 0.08
                or mod_beat > 0.92
            ]
            if len(downbeat_groups) / len(evaluated_groups) > 0.50:
                affected_bars = sorted({_note_bar(group[0]) for group in downbeat_groups})
                bars_text = ", ".join(str(bar_num) for bar_num in affected_bars)
                issues.append(
                    CriticIssue(
                        severity="hard",
                        bar=None,
                        category="genre_rhythm",
                        message=(
                            f"{genre.label} chords hit whole-beat downbeats in "
                            f"{len(downbeat_groups)}/{len(evaluated_groups)} chord groups "
                            f"(bars {bars_text}); move chops to off-beats (0.5, 1.5, 2.5, 3.5)."
                        ),
                    )
                )

    return issues


def _check_register_masking(
    ordered_notes: list[NoteEvent],
    existing_tracks: list[TrackData],
    total_bars: int,
    is_bass: bool,
) -> list[CriticIssue]:
    if is_bass or not ordered_notes or not existing_tracks:
        return []

    issues: list[CriticIssue] = []
    for existing in existing_tracks:
        if _is_existing_bass(existing) or not existing.notes:
            continue
        other_notes = (
            tile_notes_to_bars(existing.notes, source_bars=existing.bars, target_bars=total_bars)
            if existing.bars < total_bars
            else existing.notes
        )
        overlap_count = 0
        for note in ordered_notes:
            note_end = note.start_beat + note.duration_beats
            if any(
                abs(note.midi - other.midi) <= 3
                and note.start_beat < (other.start_beat + other.duration_beats) - 1e-6
                and other.start_beat < note_end - 1e-6
                for other in other_notes
            ):
                overlap_count += 1

        ratio = overlap_count / len(ordered_notes)
        if ratio > 0.60:
            pct = round(ratio * 100)
            issues.append(
                CriticIssue(
                    severity="soft",
                    bar=None,
                    category="register_masking",
                    message=(
                        f"{pct}% of notes overlap within +/-3 semitones of '{existing.name}'; "
                        "consider shifting register for clearer separation."
                    ),
                )
            )
    return issues


def _check_sparse_bars(
    ordered_notes: list[NoteEvent],
    start_bar: int,
    end_bar: int,
) -> list[CriticIssue]:
    populated = {_note_bar(note) for note in ordered_notes}
    empty_bars = [bar_num for bar_num in range(start_bar, end_bar + 1) if bar_num not in populated]
    if not empty_bars:
        return []
    bars_text = ", ".join(str(bar_num) for bar_num in empty_bars)
    return [
        CriticIssue(
            severity="soft",
            bar=empty_bars[0] if len(empty_bars) == 1 else None,
            category="sparse_bars",
            message=f"Empty bar(s) {bars_text} inside bars {start_bar}..{end_bar}.",
        )
    ]


def _compute_score_and_summary(
    hard_issues: list[CriticIssue],
    soft_issues: list[CriticIssue],
) -> tuple[float, str]:
    raw_soft = sum(_SOFT_CATEGORY_WEIGHTS.get(issue.category, 0.03) for issue in soft_issues)
    soft_penalty = min(_SOFT_MAX_PENALTY, raw_soft)

    hard_penalty = 0.0
    if hard_issues:
        raw_hard = _HARD_BASE_PENALTY + sum(
            _HARD_CATEGORY_WEIGHTS.get(issue.category, 0.15) for issue in hard_issues
        )
        if raw_hard <= 0.85:
            hard_penalty = raw_hard
        else:
            overflow = raw_hard - 0.85
            hard_penalty = 0.85 + 0.05 * (1.0 - 1.0 / (1.0 + overflow))

    score = round(max(0.0, min(1.0, 1.0 - hard_penalty - soft_penalty)), 4)

    if not hard_issues and not soft_issues:
        summary = "Clean: all music-theory, range, and genre checks passed."
    else:
        parts: list[str] = []
        if hard_issues:
            parts.append("Hard issues: " + "; ".join(issue.message for issue in hard_issues))
        if soft_issues:
            parts.append("Soft advisories: " + "; ".join(issue.message for issue in soft_issues))
        summary = " | ".join(parts)
    return score, summary


def critique_track(
    track: TrackData,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    existing_tracks: list[TrackData],
    genre: GenrePack | None = None,
    role: str | None = None,
    effective_chords: list[str] | None = None,
    check_bar_range: tuple[int, int] | None = None,
) -> CriticReport:
    """Evaluate a track for pitch, chord, range, genre rhythm, and masking issues."""
    start_bar, end_bar, total_bars = _resolve_bar_window(track, check_bar_range)
    min_midi, max_midi = parse_octave_range(instrument.octave_range)
    harmonies = _build_bar_harmonies(settings, total_bars, effective_chords)
    tolerance: ChromaticTolerance = genre.chromatic_tolerance if genre is not None else "moderate"
    is_bass = _is_bass_track(instrument, role)

    ordered_notes = sorted(
        (note for note in track.notes if start_bar <= _note_bar(note) <= end_bar),
        key=lambda item: (item.start_beat, item.midi),
    )

    hard_issues: list[CriticIssue] = []
    soft_issues: list[CriticIssue] = []

    hard_issues.extend(_check_octave_range(ordered_notes, min_midi, max_midi, instrument))
    if is_bass:
        hard_issues.extend(_check_bass_rules(ordered_notes, harmonies, start_bar, end_bar))

    scale_hard, scale_soft = _check_scale_clashes(ordered_notes, harmonies, tolerance)
    hard_issues.extend(scale_hard)
    soft_issues.extend(scale_soft)

    hard_issues.extend(_check_genre_rhythm(ordered_notes, instrument, role, genre))
    soft_issues.extend(_check_register_masking(ordered_notes, existing_tracks, total_bars, is_bass))
    soft_issues.extend(_check_sparse_bars(ordered_notes, start_bar, end_bar))

    score, summary = _compute_score_and_summary(hard_issues, soft_issues)
    return CriticReport(
        score=score,
        hard_issues=hard_issues,
        soft_issues=soft_issues,
        summary=summary,
    )


def _shift_into_range_by_octaves(midi: int, min_midi: int, max_midi: int) -> int:
    if min_midi <= midi <= max_midi:
        return midi
    pc = midi % 12
    candidates = [cand for cand in range(min_midi, max_midi + 1) if cand % 12 == pc]
    if candidates:
        return min(candidates, key=lambda cand: (abs(cand - midi), cand))
    return max(min_midi, min(max_midi, midi))


def _nearest_midi_for_pcs(
    midi: int,
    target_pcs: frozenset[int],
    min_midi: int,
    max_midi: int,
    preferred_pcs: frozenset[int] = frozenset(),
) -> int:
    candidates = [cand for cand in range(min_midi, max_midi + 1) if (cand % 12) in target_pcs]
    if not candidates:
        return max(min_midi, min(max_midi, midi))
    return min(
        candidates,
        key=lambda cand: (
            abs(cand - midi),
            0 if (cand % 12) in preferred_pcs else 1,
            cand,
        ),
    )


def _pick_bass_cluster_winner(
    cluster: list[tuple[int, NoteEvent]],
    harmonies: dict[int, _BarHarmony],
) -> tuple[int, NoteEvent]:
    harmony = harmonies[_note_bar(cluster[0][1])]
    preferred_roots = {pc for pc in (harmony.slash_bass_pc, harmony.root_pc) if pc is not None}

    def priority(item: tuple[int, NoteEvent]) -> tuple[int, int, int]:
        note = item[1]
        pc = note.midi % 12
        if pc in preferred_roots:
            tier = 0
        elif pc in harmony.chord_tones:
            tier = 1
        elif pc in harmony.allowed_pcs:
            tier = 2
        else:
            tier = 3
        return (tier, note.midi, -note.velocity)

    return min(cluster, key=priority)


def _clamp_bass_clusters(
    working: list[tuple[int, NoteEvent]],
    harmonies: dict[int, _BarHarmony],
    touched_orig_indices: set[int],
) -> list[tuple[int, NoteEvent]]:
    working.sort(key=lambda item: (item[1].start_beat, item[1].midi))
    kept: list[tuple[int, NoteEvent]] = []
    clusters: list[list[tuple[int, NoteEvent]]] = []
    for item in working:
        if clusters and item[1].start_beat - clusters[-1][0][1].start_beat <= 0.05 + 1e-9:
            clusters[-1].append(item)
        else:
            clusters.append([item])

    for cluster in clusters:
        if len(cluster) == 1:
            kept.append(cluster[0])
            continue
        winner = _pick_bass_cluster_winner(cluster, harmonies)
        kept.append(winner)
        for orig_idx, _ in cluster:
            if orig_idx != winner[0]:
                touched_orig_indices.add(orig_idx)
    return kept


def _clamp_bass_early_chords(
    working: list[tuple[int, NoteEvent]],
    harmonies: dict[int, _BarHarmony],
    start_bar: int,
    end_bar: int,
    min_midi: int,
    max_midi: int,
    touched_orig_indices: set[int],
) -> None:
    for bar_num in range(start_bar, end_bar + 1):
        harmony = harmonies[bar_num]
        if not harmony.chord_tones:
            continue
        early_positions = [
            pos
            for pos, (_, note) in enumerate(working)
            if _note_bar(note) == bar_num and 0.0 <= _beat_in_bar(note, bar_num) < 1.5
        ]
        if not early_positions:
            continue
        anchor_pos = min(
            early_positions,
            key=lambda pos: (
                round(working[pos][1].start_beat, 4),
                -working[pos][1].velocity,
                -working[pos][1].duration_beats,
                working[pos][1].midi,
            ),
        )
        orig_idx, anchor_note = working[anchor_pos]
        if (anchor_note.midi % 12) in harmony.chord_tones:
            continue

        preferred_pc = (
            harmony.slash_bass_pc if harmony.slash_bass_pc is not None else harmony.root_pc
        )
        preferred = frozenset({preferred_pc}) if preferred_pc is not None else harmony.chord_tones

        new_midi = _nearest_midi_for_pcs(anchor_note.midi, preferred, min_midi, max_midi)
        if (new_midi % 12) not in harmony.chord_tones:
            new_midi = _nearest_midi_for_pcs(
                anchor_note.midi, harmony.chord_tones, min_midi, max_midi
            )

        if new_midi != anchor_note.midi:
            working[anchor_pos] = (
                orig_idx,
                anchor_note.model_copy(update={"midi": new_midi, "pitch": midi_to_pitch(new_midi)}),
            )
            touched_orig_indices.add(orig_idx)


def _deduplicate_target_notes(
    working: list[tuple[int, NoteEvent]],
    touched_orig_indices: set[int],
) -> list[NoteEvent]:
    best_by_key: dict[tuple[float, int], tuple[bool, int, float, NoteEvent]] = {}
    for orig_idx, note in working:
        key = (round(note.start_beat, 4), note.midi)
        was_untouched = orig_idx not in touched_orig_indices
        rank = (was_untouched, note.velocity, note.duration_beats)
        existing = best_by_key.get(key)
        if existing is None or rank > existing[:3]:
            best_by_key[key] = (*rank, note)
    return [entry[3] for entry in best_by_key.values()]


def clamp_track_violations(
    track: TrackData,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    genre: GenrePack | None = None,
    role: str | None = None,
    effective_chords: list[str] | None = None,
    check_bar_range: tuple[int, int] | None = None,
) -> tuple[TrackData, int]:
    """Deterministically repair remaining range, polyphony, and pitch clashes in checked bars."""
    start_bar, end_bar, total_bars = _resolve_bar_window(track, check_bar_range)
    preserved_notes: list[NoteEvent] = []
    working: list[tuple[int, NoteEvent]] = []
    for idx, note in enumerate(track.notes):
        if start_bar <= _note_bar(note) <= end_bar:
            working.append((idx, note))
        else:
            preserved_notes.append(note)

    if not working:
        return track, 0

    min_midi, max_midi = parse_octave_range(instrument.octave_range)
    harmonies = _build_bar_harmonies(settings, total_bars, effective_chords)
    tolerance: ChromaticTolerance = genre.chromatic_tolerance if genre is not None else "moderate"
    is_bass = _is_bass_track(instrument, role)
    touched_orig_indices: set[int] = set()

    # 1. Shift out-of-range notes by whole octaves into [min_midi, max_midi].
    for pos, (orig_idx, note) in enumerate(working):
        shifted = _shift_into_range_by_octaves(note.midi, min_midi, max_midi)
        if shifted != note.midi:
            working[pos] = (
                orig_idx,
                note.model_copy(update={"midi": shifted, "pitch": midi_to_pitch(shifted)}),
            )
            touched_orig_indices.add(orig_idx)

    # 2. Enforce bass monophony and early-bar chord-tone lock.
    if is_bass:
        working = _clamp_bass_clusters(working, harmonies, touched_orig_indices)
        _clamp_bass_early_chords(
            working,
            harmonies,
            start_bar,
            end_bar,
            min_midi,
            max_midi,
            touched_orig_indices,
        )

    # 3. Snap remaining hard out-of-allowed-set notes (including ratio excess only).
    working.sort(key=lambda item: (item[1].start_beat, item[1].midi))
    hard_indices, _ = _classify_scale_clashes([note for _, note in working], harmonies, tolerance)
    for pos in hard_indices:
        orig_idx, note = working[pos]
        harmony = harmonies[_note_bar(note)]
        snapped = _nearest_midi_for_pcs(
            note.midi,
            harmony.allowed_pcs,
            min_midi,
            max_midi,
            preferred_pcs=harmony.chord_tones,
        )
        if snapped != note.midi:
            working[pos] = (
                orig_idx,
                note.model_copy(update={"midi": snapped, "pitch": midi_to_pitch(snapped)}),
            )
            touched_orig_indices.add(orig_idx)

    if not touched_orig_indices:
        return track, 0

    deduped_target = _deduplicate_target_notes(working, touched_orig_indices)
    combined = sorted(
        preserved_notes + deduped_target, key=lambda item: (item.start_beat, item.midi)
    )
    return track.model_copy(update={"notes": combined}), len(touched_orig_indices)
