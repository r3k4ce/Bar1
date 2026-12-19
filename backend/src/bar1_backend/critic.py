"""Pure-Python music-theory critic and deterministic safety clamp for generated tracks."""

from __future__ import annotations

import math
import re
import statistics
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass
from typing import Literal

from bar1_backend.catalog import (
    INSTRUMENTS_BY_ID,
    InstrumentSpec,
    MusicalRole,
    as_musical_role,
    infer_role_from_instrument,
)
from bar1_backend.genres import (
    ChromaticTolerance,
    GenrePack,
    expand_chords_for_bars,
    get_genre_metrics_profile,
)
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import (
    BEATS_PER_BAR,
    MIN_DURATION_BEATS,
    chord_pitch_classes,
    clamp_midi_by_octave,
    group_onset_clusters,
    midi_to_pitch,
    nearest_midi_for_pcs,
    nearest_non_clashing_midi,
    notes_inter_track_clash,
    parse_bar_chords,
    parse_octave_range,
    scale_pitch_classes,
    tile_notes_to_bars,
)

CLAMPABLE_CATEGORIES: frozenset[str] = frozenset(
    {
        "octave_range",
        "bass_polyphony",
        "lead_polyphony",
        "scale_clash",
        "chord_clash",
        "inter_track_clash",
        "register_crowding",
    }
)

_HARD_BASE_PENALTY = 0.08
_HARD_CATEGORY_WEIGHTS: dict[str, float] = {
    "octave_range": 0.14,
    "bass_polyphony": 0.15,
    "lead_polyphony": 0.14,
    "scale_clash": 0.15,
    "chord_clash": 0.16,
    "inter_track_clash": 0.16,
    "register_crowding": 0.14,
    "genre_rhythm": 0.16,
}
_SOFT_MAX_PENALTY = 0.10
_SOFT_CATEGORY_WEIGHTS: dict[str, float] = {
    "register_masking": 0.06,
    "scale_clash": 0.025,
    "sparse_bars": 0.02,
    "genre_profile": 0.0,
}
_STRONG_BEATS: tuple[float, ...] = (0.0, 1.0, 2.0, 3.0)
_DOWNBEATS: tuple[float, ...] = (0.0, 2.0)
_HARMONIZED_LEAD_RE = re.compile(
    r"\b(harmoniz\w*|octave|octaves|double[- ]?stop|chord|chords|dyad|thirds|sixths|unison)\b",
    re.IGNORECASE,
)
_LEAD_MONOPHONIC_ROLES: frozenset[str] = frozenset({"melody", "counter_melody"})
_MONOPHONIC_ONSET_TOLERANCE = 0.05
_GENRE_PROFILE_SOFT_THRESHOLD = 0.55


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
class _ChordHarmony:
    chord_symbol: str
    root_pc: int | None
    slash_bass_pc: int | None
    chord_tones: frozenset[int]
    allowed_pcs: frozenset[int]


@dataclass(frozen=True)
class _BarHarmony:
    segments: tuple[tuple[float, float, _ChordHarmony], ...]
    fallback: _ChordHarmony

    def at(self, beat_in_bar: float) -> _ChordHarmony:
        wrapped = beat_in_bar % float(BEATS_PER_BAR)
        for start_beat, end_beat, harmony in self.segments:
            if start_beat <= wrapped < end_beat:
                return harmony
        return self.segments[-1][2] if self.segments else self.fallback


def _harmony_at(
    harmonies: dict[int, _BarHarmony],
    bar_num: int,
    beat_in_bar: float,
) -> _ChordHarmony:
    return harmonies[bar_num].at(beat_in_bar)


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
    fallback = _ChordHarmony(
        chord_symbol="",
        root_pc=None,
        slash_bass_pc=None,
        chord_tones=frozenset(),
        allowed_pcs=scale_pcs,
    )
    raw_chords = settings.chords if effective_chords is None else effective_chords
    expanded = expand_chords_for_bars(list(raw_chords), bars=total_bars)
    harmonies: dict[int, _BarHarmony] = {}
    for bar_num, symbol in enumerate(expanded, start=1):
        parsed_segments = parse_bar_chords(symbol)
        built_segments: list[tuple[float, float, _ChordHarmony]] = []
        for seg in parsed_segments:
            root_pc, slash_bass_pc, chord_tones = chord_pitch_classes(seg.symbol)
            frozen_tones = frozenset(chord_tones)
            built_segments.append(
                (
                    seg.start_beat,
                    seg.end_beat,
                    _ChordHarmony(
                        chord_symbol=seg.symbol,
                        root_pc=root_pc,
                        slash_bass_pc=slash_bass_pc,
                        chord_tones=frozen_tones,
                        allowed_pcs=scale_pcs | frozen_tones,
                    ),
                )
            )
        harmonies[bar_num] = _BarHarmony(segments=tuple(built_segments), fallback=fallback)
    return harmonies


def _bucket_notes_by_overlapped_bar(
    notes: Sequence[NoteEvent],
) -> dict[int, list[tuple[int, NoteEvent]]]:
    buckets: dict[int, list[tuple[int, NoteEvent]]] = {}
    for uid, note in enumerate(notes):
        start_bar = int(note.start_beat // BEATS_PER_BAR)
        end_beat = max(note.start_beat, note.start_beat + note.duration_beats - 1e-9)
        end_bar = int(end_beat // BEATS_PER_BAR)
        for bar_idx in range(start_bar, end_bar + 1):
            buckets.setdefault(bar_idx, []).append((uid, note))
    return buckets


def _bucket_tracks_by_overlapped_bar(
    tracks: Sequence[tuple[TrackData, list[NoteEvent]]],
) -> dict[int, list[tuple[int, NoteEvent]]]:
    buckets: dict[int, list[tuple[int, NoteEvent]]] = {}
    uid = 0
    for _, track_notes in tracks:
        for note in track_notes:
            start_bar = int(note.start_beat // BEATS_PER_BAR)
            end_beat = max(note.start_beat, note.start_beat + note.duration_beats - 1e-9)
            end_bar = int(end_beat // BEATS_PER_BAR)
            for bar_idx in range(start_bar, end_bar + 1):
                buckets.setdefault(bar_idx, []).append((uid, note))
            uid += 1
    return buckets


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
        other_bar = _note_bar(other)
        other_harmony = _harmony_at(harmonies, other_bar, _beat_in_bar(other, other_bar))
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
        beat_in_bar = _beat_in_bar(note, bar_num)
        if (note.midi % 12) in _harmony_at(harmonies, bar_num, beat_in_bar).allowed_pcs:
            continue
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


def _format_polyphonic_beats(bar_notes: Sequence[NoteEvent], bar_num: int) -> str | None:
    poly_beats = [
        round(_beat_in_bar(cluster[0], bar_num), 2)
        for cluster in group_onset_clusters(
            bar_notes, _MONOPHONIC_ONSET_TOLERANCE, lambda item: item.start_beat
        )
        if len(cluster) > 1
    ]
    if not poly_beats:
        return None
    return ", ".join(str(beat) for beat in poly_beats)


def _check_bass_rules(
    notes_by_bar: dict[int, list[NoteEvent]],
    harmonies: dict[int, _BarHarmony],
    start_bar: int,
    end_bar: int,
) -> list[CriticIssue]:
    issues: list[CriticIssue] = []

    for bar_num in range(start_bar, end_bar + 1):
        bar_notes = notes_by_bar.get(bar_num, [])
        if not bar_notes:
            continue

        beats_text = _format_polyphonic_beats(bar_notes, bar_num)
        if beats_text is not None:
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

        anchor = _first_strongest_early_bass_note(bar_notes, bar_num)
        if anchor is not None:
            harmony = _harmony_at(harmonies, bar_num, _beat_in_bar(anchor, bar_num))
            if harmony.chord_tones and (anchor.midi % 12) not in harmony.chord_tones:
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
    notes_by_bar: dict[int, list[NoteEvent]],
    instrument: InstrumentSpec,
    role: str | None,
    genre: GenrePack | None,
) -> list[CriticIssue]:
    if genre is None or len(ordered_notes) < 4:
        return []

    issues: list[CriticIssue] = []
    if genre.bass_avoid_downbeat and _is_bass_track(instrument, role):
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
        onset_groups = group_onset_clusters(ordered_notes, 0.06, lambda item: item.start_beat)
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


def _prompt_allows_lead_harmony(prompt: str) -> bool:
    return bool(prompt and _HARMONIZED_LEAD_RE.search(prompt))


def _check_lead_monophony(
    notes_by_bar: dict[int, list[NoteEvent]],
    role: str | None,
    prompt: str,
    start_bar: int,
    end_bar: int,
) -> list[CriticIssue]:
    if role not in _LEAD_MONOPHONIC_ROLES or _prompt_allows_lead_harmony(prompt):
        return []

    issues: list[CriticIssue] = []
    for bar_num in range(start_bar, end_bar + 1):
        bar_notes = notes_by_bar.get(bar_num, [])
        if len(bar_notes) < 2:
            continue
        beats_text = _format_polyphonic_beats(bar_notes, bar_num)
        if beats_text is not None:
            issues.append(
                CriticIssue(
                    severity="hard",
                    bar=bar_num,
                    category="lead_polyphony",
                    message=(
                        f"Bar {bar_num}: simultaneous lead notes at beat(s) {beats_text}; "
                        "keep melody strictly monophonic unless harmonized lines were requested."
                    ),
                )
            )
    return issues


def _tiled_existing_tracks(
    existing_tracks: list[TrackData],
    total_bars: int,
    *,
    skip_bass: bool = False,
) -> list[tuple[TrackData, list[NoteEvent]]]:
    tiled: list[tuple[TrackData, list[NoteEvent]]] = []
    for existing in existing_tracks:
        if existing.muted or not existing.notes:
            continue
        if skip_bass and _is_existing_bass(existing):
            continue
        notes = (
            tile_notes_to_bars(existing.notes, source_bars=existing.bars, target_bars=total_bars)
            if existing.bars < total_bars
            else existing.notes
        )
        tiled.append((existing, notes))
    return tiled


def _find_inter_track_clashes(
    ordered_notes: list[NoteEvent],
    existing_tracks: list[TrackData],
    harmonies: dict[int, _BarHarmony],
    total_bars: int,
) -> dict[int, list[NoteEvent]]:
    if not ordered_notes or not existing_tracks:
        return {}
    others_by_bar = _bucket_tracks_by_overlapped_bar(
        _tiled_existing_tracks(existing_tracks, total_bars)
    )
    if not others_by_bar:
        return {}

    clashes: dict[int, list[NoteEvent]] = {}
    for idx, note in enumerate(ordered_notes):
        bar_num = _note_bar(note)
        beat_in_bar = _beat_in_bar(note, bar_num)
        is_prominent = note.duration_beats >= 0.5 - 1e-9 or _near_whole_beat(
            beat_in_bar, _STRONG_BEATS
        )
        if not is_prominent:
            continue
        harmony = _harmony_at(harmonies, bar_num, beat_in_bar)
        if (note.midi % 12) in harmony.chord_tones:
            continue
        if note.duration_beats < 0.5 - 1e-9 and _resolves_stepwise(idx, ordered_notes, harmonies):
            continue

        note_end = note.start_beat + note.duration_beats
        first_bar = int(note.start_beat // BEATS_PER_BAR)
        last_bar = int(max(note.start_beat, note_end - 1e-9) // BEATS_PER_BAR)
        seen_ids: set[int] | None = set() if last_bar > first_bar else None
        overlapping: list[NoteEvent] = []
        has_clash = False
        for bar_idx in range(first_bar, last_bar + 1):
            for other_id, other in others_by_bar.get(bar_idx, ()):
                if seen_ids is not None:
                    if other_id in seen_ids:
                        continue
                    seen_ids.add(other_id)
                other_end = other.start_beat + other.duration_beats
                overlap = min(note_end, other_end) - max(note.start_beat, other.start_beat)
                if overlap < 0.25 - 1e-9:
                    continue
                overlapping.append(other)
                if notes_inter_track_clash(note.midi, other.midi, harmony.root_pc):
                    has_clash = True
        if has_clash:
            clashes[idx] = overlapping
    return clashes


def _check_inter_track_clashes(
    ordered_notes: list[NoteEvent],
    existing_tracks: list[TrackData],
    harmonies: dict[int, _BarHarmony],
    total_bars: int,
) -> list[CriticIssue]:
    clashes = _find_inter_track_clashes(ordered_notes, existing_tracks, harmonies, total_bars)
    if not clashes:
        return []
    by_bar: dict[int, list[str]] = {}
    for idx in sorted(clashes):
        note = ordered_notes[idx]
        by_bar.setdefault(_note_bar(note), []).append(note.pitch)
    return [
        CriticIssue(
            severity="hard",
            bar=bar_num,
            category="inter_track_clash",
            message=(
                f"Bar {bar_num}: note(s) {', '.join(pitches)} clash (minor 2nd/9th or "
                "major-vs-minor 3rd rub) against sustained harmony in existing tracks."
            ),
        )
        for bar_num, pitches in sorted(by_bar.items())
    ]


def _overlap_stats_against_track(
    notes: list[NoteEvent],
    other_buckets: dict[int, list[tuple[int, NoteEvent]]],
    shift: int = 0,
) -> tuple[int, float]:
    if not notes:
        return 0, 0.0
    overlap_count = 0
    for note in notes:
        shifted_midi = note.midi + shift
        note_end = note.start_beat + note.duration_beats
        first_bar = int(note.start_beat // BEATS_PER_BAR)
        last_bar = int(max(note.start_beat, note_end - 1e-9) // BEATS_PER_BAR)
        matched = False
        for bar_idx in range(first_bar, last_bar + 1):
            for _, other in other_buckets.get(bar_idx, ()):
                if (
                    abs(shifted_midi - other.midi) <= 3
                    and note.start_beat < (other.start_beat + other.duration_beats) - 1e-6
                    and other.start_beat < note_end - 1e-6
                ):
                    matched = True
                    break
            if matched:
                break
        if matched:
            overlap_count += 1
    return overlap_count, overlap_count / len(notes)


def _check_register_overlap(
    ordered_notes: list[NoteEvent],
    existing_tracks: list[TrackData],
    total_bars: int,
    is_bass: bool,
    min_midi: int,
    max_midi: int,
) -> tuple[list[CriticIssue], list[CriticIssue]]:
    if is_bass or not ordered_notes or not existing_tracks:
        return [], []

    hard_issues: list[CriticIssue] = []
    soft_issues: list[CriticIssue] = []
    can_promote_crowding = (max_midi - min_midi) >= 24

    for existing, other_notes in _tiled_existing_tracks(
        existing_tracks, total_bars, skip_bass=True
    ):
        other_buckets = _bucket_notes_by_overlapped_bar(other_notes)
        _, ratio = _overlap_stats_against_track(ordered_notes, other_buckets)
        pct = round(ratio * 100)
        if ratio > 0.65 and can_promote_crowding:
            hard_issues.append(
                CriticIssue(
                    severity="hard",
                    bar=None,
                    category="register_crowding",
                    message=(
                        f"{pct}% of notes crowd within +/-3 semitones of '{existing.name}'; "
                        "shift register by an octave into open arrangement space."
                    ),
                )
            )
        elif ratio > 0.60:
            soft_issues.append(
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
    return hard_issues, soft_issues


def _range_fit(value: float, lo: float, hi: float, falloff: float) -> float:
    if lo <= value <= hi:
        return 1.0
    dist = (lo - value) if value < lo else (value - hi)
    scale = max(falloff, (hi - lo) * 0.5)
    return max(0.0, 1.0 - dist / scale)


def score_genre_fit(
    track: TrackData,
    genre: GenrePack | None,
    role: MusicalRole | None,
    check_bar_range: tuple[int, int] | None = None,
    *,
    _ordered_notes: list[NoteEvent] | None = None,
    _window: tuple[int, int] | None = None,
) -> float:
    """Return normalized [0.0, 1.0] fit of track metrics against the genre/role profile."""
    profile = get_genre_metrics_profile(genre, role)
    if profile is None:
        return 0.5

    if _window is not None:
        start_bar, end_bar = _window
    else:
        start_bar, end_bar, _ = _resolve_bar_window(track, check_bar_range)
    ordered = (
        _ordered_notes
        if _ordered_notes is not None
        else sorted(
            (note for note in track.notes if start_bar <= _note_bar(note) <= end_bar),
            key=lambda item: (item.start_beat, item.midi),
        )
    )
    if not ordered:
        return 0.0

    window_bars = max(1, end_bar - start_bar + 1)
    notes_per_bar = len(ordered) / float(window_bars)
    clusters = group_onset_clusters(ordered, 0.05, lambda item: item.start_beat)
    syncopation = sum(
        1
        for cluster in clusters
        if min(cluster[0].start_beat % 1.0, 1.0 - (cluster[0].start_beat % 1.0)) > 0.08
    ) / len(clusters)
    median_duration = float(statistics.median(note.duration_beats for note in ordered))

    density_fit = _range_fit(
        notes_per_bar,
        profile.notes_per_bar_range[0],
        profile.notes_per_bar_range[1],
        falloff=2.0,
    )
    sync_fit = _range_fit(
        syncopation,
        profile.syncopation_range[0],
        profile.syncopation_range[1],
        falloff=0.35,
    )
    dur_fit = _range_fit(
        median_duration,
        profile.median_duration_range[0],
        profile.median_duration_range[1],
        falloff=0.5,
    )

    band_low, band_high = parse_octave_range(profile.register_band)
    reg_scores: list[float] = []
    for note in ordered:
        if band_low <= note.midi <= band_high:
            reg_scores.append(1.0)
        else:
            outside = (band_low - note.midi) if note.midi < band_low else (note.midi - band_high)
            reg_scores.append(max(0.0, 1.0 - outside / 12.0))
    register_fit = sum(reg_scores) / len(reg_scores)

    total = 0.30 * density_fit + 0.30 * sync_fit + 0.25 * dur_fit + 0.15 * register_fit
    return round(max(0.0, min(1.0, total)), 4)


def _check_genre_profile(
    track: TrackData,
    ordered_notes: list[NoteEvent],
    genre: GenrePack | None,
    resolved_role: MusicalRole | None,
    check_bar_range: tuple[int, int] | None,
    window: tuple[int, int],
) -> tuple[list[CriticIssue], float | None]:
    if genre is None or resolved_role is None or not ordered_notes:
        return [], None
    if get_genre_metrics_profile(genre, resolved_role) is None:
        return [], None
    fit = score_genre_fit(
        track,
        genre,
        resolved_role,
        check_bar_range=check_bar_range,
        _ordered_notes=ordered_notes,
        _window=window,
    )
    if fit >= _GENRE_PROFILE_SOFT_THRESHOLD:
        return [], fit
    return [
        CriticIssue(
            severity="soft",
            bar=None,
            category="genre_profile",
            message=(
                f"{genre.label} {resolved_role} metrics fit is {fit:.2f} (< "
                f"{_GENRE_PROFILE_SOFT_THRESHOLD:.2f}); adjust density, syncopation, "
                "or note durations to match genre style."
            ),
        )
    ], fit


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


def _evaluate_track_core(
    track: TrackData,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    existing_tracks: list[TrackData],
    genre: GenrePack | None = None,
    role: str | None = None,
    effective_chords: list[str] | None = None,
    check_bar_range: tuple[int, int] | None = None,
    prompt: str = "",
) -> tuple[
    CriticReport,
    list[NoteEvent],
    dict[int, _BarHarmony],
    tuple[int, int],
    tuple[int, int],
    MusicalRole | None,
    float | None,
]:
    start_bar, end_bar, total_bars = _resolve_bar_window(track, check_bar_range)
    min_midi, max_midi = parse_octave_range(instrument.octave_range)
    harmonies = _build_bar_harmonies(settings, total_bars, effective_chords)
    tolerance: ChromaticTolerance = genre.chromatic_tolerance if genre is not None else "moderate"
    is_bass = _is_bass_track(instrument, role)
    resolved_role = as_musical_role(role) or infer_role_from_instrument(instrument)

    ordered_notes = sorted(
        (note for note in track.notes if start_bar <= _note_bar(note) <= end_bar),
        key=lambda item: (item.start_beat, item.midi),
    )
    notes_by_bar: dict[int, list[NoteEvent]] = {}
    for note in ordered_notes:
        notes_by_bar.setdefault(_note_bar(note), []).append(note)

    hard_issues: list[CriticIssue] = []
    soft_issues: list[CriticIssue] = []

    hard_issues.extend(_check_octave_range(ordered_notes, min_midi, max_midi, instrument))
    if is_bass:
        hard_issues.extend(_check_bass_rules(notes_by_bar, harmonies, start_bar, end_bar))
    hard_issues.extend(_check_lead_monophony(notes_by_bar, role, prompt, start_bar, end_bar))

    scale_hard, scale_soft = _check_scale_clashes(ordered_notes, harmonies, tolerance)
    hard_issues.extend(scale_hard)
    soft_issues.extend(scale_soft)

    hard_issues.extend(
        _check_inter_track_clashes(ordered_notes, existing_tracks, harmonies, total_bars)
    )
    hard_issues.extend(_check_genre_rhythm(ordered_notes, notes_by_bar, instrument, role, genre))

    reg_hard, reg_soft = _check_register_overlap(
        ordered_notes, existing_tracks, total_bars, is_bass, min_midi, max_midi
    )
    hard_issues.extend(reg_hard)
    soft_issues.extend(reg_soft)

    soft_issues.extend(_check_sparse_bars(ordered_notes, start_bar, end_bar))
    profile_soft, genre_fit = _check_genre_profile(
        track,
        ordered_notes,
        genre,
        resolved_role,
        check_bar_range,
        (start_bar, end_bar),
    )
    soft_issues.extend(profile_soft)

    score, summary = _compute_score_and_summary(hard_issues, soft_issues)
    report = CriticReport(
        score=score,
        hard_issues=hard_issues,
        soft_issues=soft_issues,
        summary=summary,
    )
    return (
        report,
        ordered_notes,
        harmonies,
        (start_bar, end_bar),
        (min_midi, max_midi),
        resolved_role,
        genre_fit,
    )


def critique_track(
    track: TrackData,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    existing_tracks: list[TrackData],
    genre: GenrePack | None = None,
    role: str | None = None,
    effective_chords: list[str] | None = None,
    check_bar_range: tuple[int, int] | None = None,
    prompt: str = "",
) -> CriticReport:
    """Evaluate a track for pitch, chord, range, polyphony, inter-track, and genre issues."""
    report, *_ = _evaluate_track_core(
        track=track,
        settings=settings,
        instrument=instrument,
        existing_tracks=existing_tracks,
        genre=genre,
        role=role,
        effective_chords=effective_chords,
        check_bar_range=check_bar_range,
        prompt=prompt,
    )
    return report


def evaluate_candidate_metrics(
    track: TrackData,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    existing_tracks: list[TrackData],
    genre: GenrePack | None = None,
    role: str | None = None,
    effective_chords: list[str] | None = None,
    check_bar_range: tuple[int, int] | None = None,
    prompt: str = "",
) -> tuple[CriticReport, float]:
    """Compute CriticReport and melodic craft score in a single shared pass."""
    report, ordered_notes, harmonies, window, min_max_midi, resolved_role, genre_fit = (
        _evaluate_track_core(
            track=track,
            settings=settings,
            instrument=instrument,
            existing_tracks=existing_tracks,
            genre=genre,
            role=role,
            effective_chords=effective_chords,
            check_bar_range=check_bar_range,
            prompt=prompt,
        )
    )
    craft = score_melodic_craft(
        track=track,
        settings=settings,
        instrument=instrument,
        effective_chords=effective_chords,
        check_bar_range=check_bar_range,
        genre=genre,
        role=resolved_role,
        _ordered_notes=ordered_notes,
        _harmonies=harmonies,
        _min_max_midi=min_max_midi,
        _genre_fit=genre_fit,
        _window=window,
    )
    return report, craft


def _snap_pcs_or_clamp(
    midi: int,
    target_pcs: Collection[int],
    min_midi: int,
    max_midi: int,
    preferred_pcs: Collection[int] = (),
) -> int:
    snapped = nearest_midi_for_pcs(
        midi, target_pcs, min_midi, max_midi, preferred_pcs=preferred_pcs
    )
    return snapped if snapped is not None else max(min_midi, min(max_midi, midi))


def _pick_bass_cluster_winner(
    cluster: list[tuple[int, NoteEvent]],
    harmonies: dict[int, _BarHarmony],
) -> tuple[int, NoteEvent]:
    lead_note = cluster[0][1]
    lead_bar = _note_bar(lead_note)
    harmony = _harmony_at(harmonies, lead_bar, _beat_in_bar(lead_note, lead_bar))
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


def _collapse_monophonic_clusters(
    working: list[tuple[int, NoteEvent]],
    touched_orig_indices: set[int],
    pick_winner: Callable[
        [tuple[int, NoteEvent], tuple[int, NoteEvent]],
        tuple[int, NoteEvent],
    ],
) -> list[tuple[int, NoteEvent]]:
    working.sort(key=lambda item: (item[1].start_beat, item[1].midi))
    kept: list[tuple[int, NoteEvent]] = []
    for item in working:
        if (
            kept
            and _note_bar(kept[-1][1]) == _note_bar(item[1])
            and item[1].start_beat - kept[-1][1].start_beat <= _MONOPHONIC_ONSET_TOLERANCE + 1e-9
        ):
            winner = pick_winner(kept[-1], item)
            loser_idx = item[0] if winner[0] == kept[-1][0] else kept[-1][0]
            touched_orig_indices.add(loser_idx)
            kept[-1] = winner
        else:
            kept.append(item)
    return kept


def _clamp_bass_clusters(
    working: list[tuple[int, NoteEvent]],
    harmonies: dict[int, _BarHarmony],
    touched_orig_indices: set[int],
) -> list[tuple[int, NoteEvent]]:
    return _collapse_monophonic_clusters(
        working,
        touched_orig_indices,
        lambda prev, curr: _pick_bass_cluster_winner([prev, curr], harmonies),
    )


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
        harmony = _harmony_at(harmonies, bar_num, _beat_in_bar(anchor_note, bar_num))
        if not harmony.chord_tones or (anchor_note.midi % 12) in harmony.chord_tones:
            continue

        preferred_pc = (
            harmony.slash_bass_pc if harmony.slash_bass_pc is not None else harmony.root_pc
        )
        preferred = frozenset({preferred_pc}) if preferred_pc is not None else harmony.chord_tones

        new_midi = _snap_pcs_or_clamp(anchor_note.midi, preferred, min_midi, max_midi)
        if (new_midi % 12) not in harmony.chord_tones:
            new_midi = _snap_pcs_or_clamp(anchor_note.midi, harmony.chord_tones, min_midi, max_midi)

        if new_midi != anchor_note.midi:
            working[anchor_pos] = (
                orig_idx,
                anchor_note.model_copy(update={"midi": new_midi, "pitch": midi_to_pitch(new_midi)}),
            )
            touched_orig_indices.add(orig_idx)


def _clamp_lead_monophony(
    working: list[tuple[int, NoteEvent]],
    touched_orig_indices: set[int],
) -> list[tuple[int, NoteEvent]]:
    kept = _collapse_monophonic_clusters(
        working,
        touched_orig_indices,
        lambda prev, curr: max((prev, curr), key=lambda pair: (pair[1].midi, pair[1].velocity)),
    )

    # Trim overlapping note tails so consecutive lead notes never sound simultaneously.
    for idx in range(len(kept) - 1):
        orig_idx, note = kept[idx]
        next_start = kept[idx + 1][1].start_beat
        if note.start_beat + note.duration_beats > next_start + 1e-6:
            trimmed = round(max(MIN_DURATION_BEATS, next_start - note.start_beat), 4)
            if trimmed < note.duration_beats - 1e-6:
                kept[idx] = (orig_idx, note.model_copy(update={"duration_beats": trimmed}))
                touched_orig_indices.add(orig_idx)
    return kept


def _nearest_non_clashing_midi(
    midi: int,
    harmony: _ChordHarmony,
    overlapping_others: list[NoteEvent],
    min_midi: int,
    max_midi: int,
) -> int:
    replacement = nearest_non_clashing_midi(
        midi,
        harmony.chord_tones,
        harmony.allowed_pcs,
        overlapping_others,
        harmony.root_pc,
        min_midi,
        max_midi,
    )
    if replacement is not None:
        return replacement
    fallback_pool = harmony.chord_tones or harmony.allowed_pcs
    return _snap_pcs_or_clamp(midi, fallback_pool, min_midi, max_midi)


def _clamp_register_crowding(
    working: list[tuple[int, NoteEvent]],
    existing_tracks: list[TrackData],
    total_bars: int,
    min_midi: int,
    max_midi: int,
    role: str | None,
    touched_orig_indices: set[int],
) -> None:
    if (max_midi - min_midi) < 24 or not working:
        return
    non_bass_existing = _tiled_existing_tracks(existing_tracks, total_bars, skip_bass=True)
    if not non_bass_existing:
        return

    other_bucket_list = [
        _bucket_notes_by_overlapped_bar(other_notes) for _, other_notes in non_bass_existing
    ]
    notes = [note for _, note in working]
    base_stats = [
        _overlap_stats_against_track(notes, other_buckets, shift=0)
        for other_buckets in other_bucket_list
    ]
    current_max_ratio = max(ratio for _, ratio in base_stats)
    if current_max_ratio <= 0.65:
        return
    current_total_overlap = sum(count for count, _ in base_stats)

    prefer_up = role in {"melody", "counter_melody", "arp"}
    best_shift: int | None = None
    best_rank: tuple[float, int, int] | None = None
    for delta in (12, -12):
        if not all(min_midi <= note.midi + delta <= max_midi for note in notes):
            continue
        shifted_stats = [
            _overlap_stats_against_track(notes, other_buckets, shift=delta)
            for other_buckets in other_bucket_list
        ]
        new_max_ratio = max(ratio for _, ratio in shifted_stats)
        new_total_overlap = sum(count for count, _ in shifted_stats)
        if new_total_overlap >= current_total_overlap:
            continue
        dir_pref = 0 if ((delta > 0) == prefer_up) else 1
        rank = (new_max_ratio, new_total_overlap, dir_pref)
        if best_rank is None or rank < best_rank:
            best_rank = rank
            best_shift = delta

    if best_shift is None:
        return

    for pos, (orig_idx, note) in enumerate(working):
        shifted = note.midi + best_shift
        working[pos] = (
            orig_idx,
            note.model_copy(update={"midi": shifted, "pitch": midi_to_pitch(shifted)}),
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
    existing_tracks: list[TrackData] | None = None,
    prompt: str = "",
) -> tuple[TrackData, int]:
    """Deterministically repair range, polyphony, pitch, inter-track, and register clashes."""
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
        shifted = clamp_midi_by_octave(note.midi, min_midi, max_midi)
        if shifted != note.midi:
            working[pos] = (
                orig_idx,
                note.model_copy(update={"midi": shifted, "pitch": midi_to_pitch(shifted)}),
            )
            touched_orig_indices.add(orig_idx)

    # 2. Enforce bass monophony + early-bar chord-tone lock, or lead monophony.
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
    elif role in _LEAD_MONOPHONIC_ROLES and not _prompt_allows_lead_harmony(prompt):
        working = _clamp_lead_monophony(working, touched_orig_indices)

    # 3. Snap remaining hard out-of-allowed-set notes (including ratio excess only).
    working.sort(key=lambda item: (item[1].start_beat, item[1].midi))
    hard_indices, _ = _classify_scale_clashes([note for _, note in working], harmonies, tolerance)
    for pos in hard_indices:
        orig_idx, note = working[pos]
        bar_num = _note_bar(note)
        harmony = _harmony_at(harmonies, bar_num, _beat_in_bar(note, bar_num))
        snapped = _snap_pcs_or_clamp(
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

    # 4. Shift severe register crowding by +/-12 into open arrangement space if feasible.
    if not is_bass and existing_tracks:
        _clamp_register_crowding(
            working,
            existing_tracks,
            total_bars,
            min_midi,
            max_midi,
            role,
            touched_orig_indices,
        )

    # 5. Snap remaining inter-track clashes to nearest non-clashing chord/scale tone.
    if existing_tracks:
        working.sort(key=lambda item: (item[1].start_beat, item[1].midi))
        inter_clashes = _find_inter_track_clashes(
            [note for _, note in working], existing_tracks, harmonies, total_bars
        )
        for pos, overlapping_others in inter_clashes.items():
            orig_idx, note = working[pos]
            bar_num = _note_bar(note)
            harmony = _harmony_at(harmonies, bar_num, _beat_in_bar(note, bar_num))
            snapped = _nearest_non_clashing_midi(
                note.midi, harmony, overlapping_others, min_midi, max_midi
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


def _motif_similarity_score(sim: float) -> float:
    if 0.40 <= sim <= 0.85:
        return 1.0
    if sim < 0.15:
        return 0.20 * (sim / 0.15)
    if sim < 0.40:
        return 0.20 + 0.80 * ((sim - 0.15) / 0.25)
    if sim <= 0.97:
        return 1.0 - 0.55 * ((sim - 0.85) / 0.12)
    return max(0.15, 0.45 - 0.30 * ((sim - 0.97) / 0.03))


def _bar_pair_motif_similarity(
    bar_a: list[NoteEvent],
    bar_a_num: int,
    bar_b: list[NoteEvent],
    bar_b_num: int,
) -> float:
    sig_a = tuple(
        (round(_beat_in_bar(n, bar_a_num), 3), n.midi, round(n.duration_beats, 3)) for n in bar_a
    )
    sig_b = tuple(
        (round(_beat_in_bar(n, bar_b_num), 3), n.midi, round(n.duration_beats, 3)) for n in bar_b
    )
    if sig_a == sig_b:
        return 1.0

    onsets_a = {round(_beat_in_bar(n, bar_a_num) * 4) for n in bar_a}
    onsets_b = {round(_beat_in_bar(n, bar_b_num) * 4) for n in bar_b}
    union_len = len(onsets_a | onsets_b)
    onset_sim = (len(onsets_a & onsets_b) / union_len) if union_len > 0 else 0.0

    signs_a = [
        0 if (d := bar_a[i].midi - bar_a[i - 1].midi) == 0 else (1 if d > 0 else -1)
        for i in range(1, len(bar_a))
    ]
    signs_b = [
        0 if (d := bar_b[i].midi - bar_b[i - 1].midi) == 0 else (1 if d > 0 else -1)
        for i in range(1, len(bar_b))
    ]
    max_signs = max(len(signs_a), len(signs_b))
    if max_signs > 0:
        matches = sum(1 for a, b in zip(signs_a, signs_b, strict=False) if a == b)
        interval_sim = matches / max_signs
    else:
        interval_sim = 1.0 if bar_a[0].midi == bar_b[0].midi else 0.4

    max_notes = max(len(bar_a), len(bar_b))
    pitch_same = sum(1 for a, b in zip(bar_a, bar_b, strict=False) if a.midi == b.midi) / max_notes
    return 0.45 * onset_sim + 0.35 * interval_sim + 0.20 * pitch_same


def _score_motif_coherence(ordered: list[NoteEvent], start_bar: int, end_bar: int) -> float:
    by_bar: dict[int, list[NoteEvent]] = {}
    for note in ordered:
        by_bar.setdefault(_note_bar(note), []).append(note)

    pairs: list[tuple[int, int]] = []
    window_bars = end_bar - start_bar + 1
    if window_bars >= 3:
        for bar_num in range(start_bar, end_bar - 1):
            pairs.append((bar_num, bar_num + 2))
        for bar_num in range(start_bar, end_bar - 3):
            pairs.append((bar_num, bar_num + 4))
    elif window_bars == 2:
        pairs.append((start_bar, end_bar))

    scores: list[float] = []
    for bar_a_num, bar_b_num in pairs:
        bar_a = by_bar.get(bar_a_num)
        bar_b = by_bar.get(bar_b_num)
        if not bar_a or not bar_b:
            continue
        sim = _bar_pair_motif_similarity(bar_a, bar_a_num, bar_b, bar_b_num)
        scores.append(_motif_similarity_score(sim))
    return (sum(scores) / len(scores)) if scores else 0.5


def _score_melody_contour(ordered: list[NoteEvent]) -> float:
    if len(ordered) < 2:
        return 0.5
    scores: list[float] = []
    zero_count = 0
    for idx in range(1, len(ordered)):
        signed_delta = ordered[idx].midi - ordered[idx - 1].midi
        delta = abs(signed_delta)
        if delta == 0:
            zero_count += 1
            step_score = 0.2
        elif delta <= 5:
            step_score = 1.0
        elif delta <= 9:
            step_score = 0.65
        elif delta <= 12:
            step_score = 0.35
        else:
            step_score = 0.0

        # Reward classic leap-recovery: leap >= 5 semitones followed by 1..3 semitones opposite.
        if delta >= 5 and idx + 1 < len(ordered):
            next_delta = ordered[idx + 1].midi - ordered[idx].midi
            if (signed_delta > 0 and -3 <= next_delta <= -1) or (
                signed_delta < 0 and 1 <= next_delta <= 3
            ):
                step_score = min(1.0, step_score + 0.25)
        scores.append(step_score)

    avg = sum(scores) / len(scores)
    if zero_count / len(scores) > 0.5:
        avg = max(0.0, avg - 0.25)
    return avg


def _score_harmonic_phrasing(ordered: list[NoteEvent], harmonies: dict[int, _BarHarmony]) -> float:
    strong_hits = 0
    strong_total = 0
    for note in ordered:
        bar_num = _note_bar(note)
        beat = _beat_in_bar(note, bar_num)
        if beat % 2.0 < 0.08 or (2.0 - (beat % 2.0)) < 0.08:
            strong_total += 1
            harmony = _harmony_at(harmonies, bar_num, beat)
            targets = harmony.chord_tones or harmony.allowed_pcs
            if (note.midi % 12) in targets:
                strong_hits += 1

    strong_rate = (strong_hits / strong_total) if strong_total > 0 else 0.5
    last_note = ordered[-1]
    last_bar = _note_bar(last_note)
    last_harmony = _harmony_at(harmonies, last_bar, _beat_in_bar(last_note, last_bar))
    last_targets = last_harmony.chord_tones or last_harmony.allowed_pcs
    end_score = 1.0 if (last_note.midi % 12) in last_targets else 0.25
    return 0.7 * strong_rate + 0.3 * end_score


def _score_phrase_breathing_and_rhythm(
    ordered: list[NoteEvent],
    start_bar: int,
    end_bar: int,
) -> float:
    window_start = (start_bar - 1) * float(BEATS_PER_BAR)
    window_end = end_bar * float(BEATS_PER_BAR)
    window_beats = max(float(BEATS_PER_BAR), window_end - window_start)

    merged: list[tuple[float, float]] = []
    for note in ordered:
        seg_start = max(window_start, note.start_beat)
        seg_end = min(window_end, note.start_beat + note.duration_beats)
        if seg_end <= seg_start:
            continue
        if merged and seg_start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], seg_end))
        else:
            merged.append((seg_start, seg_end))

    sounding_beats = sum(end - start for start, end in merged)
    rest_ratio = max(0.0, min(1.0, 1.0 - sounding_beats / window_beats))
    if 0.15 <= rest_ratio <= 0.45:
        breathing_score = 1.0
    elif rest_ratio < 0.15:
        breathing_score = 0.30 + 0.70 * (rest_ratio / 0.15)
    else:
        breathing_score = max(0.0, 1.0 - (rest_ratio - 0.45) / 0.45)

    distinct_pcs = len({note.midi % 12 for note in ordered})
    pitch_variety = min(1.0, distinct_pcs / 4.0)
    distinct_durs = len({round(note.duration_beats, 2) for note in ordered})
    rhythm_variety = min(1.0, distinct_durs / 3.0)
    return 0.45 * breathing_score + 0.30 * rhythm_variety + 0.25 * pitch_variety


def score_melodic_craft(
    track: TrackData,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    effective_chords: list[str] | None = None,
    check_bar_range: tuple[int, int] | None = None,
    genre: GenrePack | None = None,
    role: MusicalRole | None = None,
    *,
    _ordered_notes: list[NoteEvent] | None = None,
    _harmonies: dict[int, _BarHarmony] | None = None,
    _min_max_midi: tuple[int, int] | None = None,
    _genre_fit: float | None = None,
    _window: tuple[int, int] | None = None,
) -> float:
    """Return normalized [0.0, 1.0] melodic craft score for Best-of-N tie-breaking."""
    if _window is not None:
        start_bar, end_bar = _window
        total_bars = 8 if max(track.bars, end_bar) > 4 else 4
    else:
        start_bar, end_bar, total_bars = _resolve_bar_window(track, check_bar_range)
    ordered = (
        _ordered_notes
        if _ordered_notes is not None
        else sorted(
            (note for note in track.notes if start_bar <= _note_bar(note) <= end_bar),
            key=lambda item: (item.start_beat, item.midi),
        )
    )
    if not ordered:
        return 0.0

    min_midi, max_midi = (
        _min_max_midi if _min_max_midi is not None else parse_octave_range(instrument.octave_range)
    )
    harmonies = (
        _harmonies
        if _harmonies is not None
        else _build_bar_harmonies(settings, total_bars, effective_chords)
    )

    motif = _score_motif_coherence(ordered, start_bar, end_bar)
    contour = _score_melody_contour(ordered)
    phrasing = _score_harmonic_phrasing(ordered, harmonies)
    breathing_rhythm = _score_phrase_breathing_and_rhythm(ordered, start_bar, end_bar)

    velocities = [note.velocity for note in ordered]
    vel_spread = max(velocities) - min(velocities)
    velocity_expr = min(1.0, vel_spread / 16.0)
    resolved_role = role or infer_role_from_instrument(instrument)
    genre_fit = (
        _genre_fit
        if _genre_fit is not None
        else score_genre_fit(
            track,
            genre,
            resolved_role,
            check_bar_range=check_bar_range,
            _ordered_notes=ordered,
            _window=(start_bar, end_bar),
        )
    )
    in_range_ratio = sum(1 for note in ordered if min_midi <= note.midi <= max_midi) / len(ordered)
    expr_and_genre = (0.50 * velocity_expr + 0.50 * genre_fit) * in_range_ratio

    total = (
        0.24 * motif
        + 0.20 * contour
        + 0.20 * phrasing
        + 0.16 * breathing_rhythm
        + 0.20 * expr_and_genre
    )
    return round(max(0.0, min(1.0, total)), 4)
