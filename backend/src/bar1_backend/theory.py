"""Music theory utilities, LLM bar-tuple normalization, and deterministic track edits."""

import json
import re
from bisect import bisect_right
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

from pychord import Chord

from bar1_backend.catalog import DEFAULT_LOOP_BARS, KeyMode, mode_family_for_key_mode
from bar1_backend.schemas import NoteEvent, TrackData

LOOP_BARS = 8
BEATS_PER_BAR = 4
MIN_DURATION_BEATS = 0.0625


def loop_beats_for_bars(loop_bars: int = LOOP_BARS) -> float:
    """Return total beats in a 4/4 loop of `loop_bars` bars."""
    return float(loop_bars * BEATS_PER_BAR)


_PITCH_RE = re.compile(r"^\s*([A-Ga-g])([#b]?)(-?\d+)\s*$")
_NOTE_BASE_SEMITONES: dict[str, int] = {
    "C": 0,
    "D": 2,
    "E": 4,
    "F": 5,
    "G": 7,
    "A": 9,
    "B": 11,
}
SHARP_PC_NAMES: tuple[str, ...] = (
    "C",
    "C#",
    "D",
    "D#",
    "E",
    "F",
    "F#",
    "G",
    "G#",
    "A",
    "A#",
    "B",
)
_ROOT_SEMITONES: dict[str, int] = {
    "C": 0,
    "B#": 0,
    "C#": 1,
    "Db": 1,
    "D": 2,
    "D#": 3,
    "Eb": 3,
    "E": 4,
    "Fb": 4,
    "F": 5,
    "E#": 5,
    "F#": 6,
    "Gb": 6,
    "G": 7,
    "G#": 8,
    "Ab": 8,
    "A": 9,
    "A#": 10,
    "Bb": 10,
    "B": 11,
    "Cb": 11,
}

# Valid mido key_signature strings for all 12 roots x major/minor.
# Enharmonic adjustments (e.g. Eb minor -> D#m, Ab minor -> G#m) keep mido happy.
_MIDO_MAJOR_KEYS: dict[str, str] = {
    "C": "C",
    "C#": "C#",
    "D": "D",
    "Eb": "Eb",
    "E": "E",
    "F": "F",
    "F#": "F#",
    "G": "G",
    "Ab": "Ab",
    "A": "A",
    "Bb": "Bb",
    "B": "B",
}
_MIDO_MINOR_KEYS: dict[str, str] = {
    "C": "Cm",
    "C#": "C#m",
    "D": "Dm",
    "Eb": "D#m",
    "E": "Em",
    "F": "Fm",
    "F#": "F#m",
    "G": "Gm",
    "Ab": "G#m",
    "A": "Am",
    "Bb": "Bbm",
    "B": "Bm",
}


def pitch_to_midi(pitch: str) -> int:
    """Convert scientific pitch notation (e.g. 'C4', 'Bb2', 'F#3') to MIDI note 0..127."""
    match = _PITCH_RE.match(pitch)
    if match is None:
        raise ValueError(f"Invalid pitch string: {pitch!r}")
    letter, accidental, octave_str = match.groups()
    semitone = _NOTE_BASE_SEMITONES[letter.upper()]
    if accidental == "#":
        semitone += 1
    elif accidental == "b":
        semitone -= 1
    octave = int(octave_str)
    midi = (octave + 1) * 12 + semitone
    if not 0 <= midi <= 127:
        raise ValueError(f"Pitch {pitch!r} resolves to out-of-range MIDI {midi}")
    return midi


def midi_to_pitch(midi: int) -> str:
    """Convert MIDI note 0..127 to canonical sharp scientific pitch notation."""
    if not 0 <= midi <= 127:
        raise ValueError(f"MIDI note out of range: {midi}")
    octave = (midi // 12) - 1
    return f"{SHARP_PC_NAMES[midi % 12]}{octave}"


def transpose_pitch_name(pitch: str, semitones: int) -> str:
    """Transpose a scientific pitch name by semitones, clamping cleanly to MIDI 0..127."""
    midi = pitch_to_midi(pitch)
    shifted = max(0, min(127, midi + semitones))
    return midi_to_pitch(shifted)


def root_semitone(key_root: str) -> int:
    """Return pitch-class semitone 0..11 for a supported key_root."""
    cached = _ROOT_SEMITONES.get(key_root)
    if cached is not None:
        return cached
    return pitch_to_midi(f"{key_root}4") % 12


def format_mido_key_signature(key_root: str, key_mode: KeyMode) -> str:
    """Map loop key_root and any KeyMode to a valid mido key_signature string."""
    table = _MIDO_MINOR_KEYS if mode_family_for_key_mode(key_mode) == "minor" else _MIDO_MAJOR_KEYS
    if key_root not in table:
        raise ValueError(f"Unsupported key root: {key_root!r}")
    return table[key_root]


def _parse_pitch_value(raw_pitch: Any) -> tuple[int, str]:
    if isinstance(raw_pitch, int) and not isinstance(raw_pitch, bool):
        return raw_pitch, midi_to_pitch(raw_pitch)
    if isinstance(raw_pitch, str):
        midi = pitch_to_midi(raw_pitch)
        return midi, raw_pitch.strip()
    raise ValueError(f"Unsupported pitch value: {raw_pitch!r}")


def _parse_note_tuple(bar_num: int, raw_item: Any, loop_bars: int = LOOP_BARS) -> NoteEvent | None:
    if not isinstance(raw_item, (list, tuple)) or len(raw_item) < 3:
        return None
    try:
        midi, pitch = _parse_pitch_value(raw_item[0])
        beat_in_bar = float(raw_item[1])
        duration = float(raw_item[2])
        raw_velocity = float(raw_item[3]) if len(raw_item) >= 4 else 84.0
    except (TypeError, ValueError):
        return None

    loop_beats = loop_beats_for_bars(loop_bars)
    if not 0.0 <= beat_in_bar < float(BEATS_PER_BAR):
        return None
    start_beat = round((bar_num - 1) * float(BEATS_PER_BAR) + beat_in_bar, 4)
    if not 0.0 <= start_beat < loop_beats:
        return None

    max_duration = loop_beats - start_beat
    if duration <= 0.0:
        return None
    clamped_duration = round(max(MIN_DURATION_BEATS, min(duration, max_duration)), 4)
    velocity = max(1, min(127, round(raw_velocity)))
    return NoteEvent(
        midi=midi,
        pitch=pitch,
        start_beat=start_beat,
        duration_beats=clamped_duration,
        velocity=velocity,
    )


def _normalize_bar_map(
    bars_payload: Mapping[str, Any],
    *,
    min_bar: int,
    max_bar: int,
    loop_bars: int,
    error_message: str,
) -> list[NoteEvent]:
    notes: list[NoteEvent] = []
    for bar_key, raw_events in bars_payload.items():
        try:
            bar_num = int(str(bar_key).strip())
        except ValueError:
            continue
        if not min_bar <= bar_num <= max_bar or not isinstance(raw_events, list):
            continue
        for raw_item in raw_events:
            parsed = _parse_note_tuple(bar_num, raw_item, loop_bars=loop_bars)
            if parsed is not None:
                notes.append(parsed)

    if not notes:
        raise ValueError(error_message)
    notes.sort(key=lambda note: (note.start_beat, note.midi))
    return notes


def normalize_llm_bars(
    bars_payload: Mapping[str, Any], loop_bars: int = LOOP_BARS
) -> list[NoteEvent]:
    """Flatten and clamp bar-indexed note tuples ('1'..str(loop_bars)) into sorted NoteEvents."""
    return _normalize_bar_map(
        bars_payload,
        min_bar=1,
        max_bar=loop_bars,
        loop_bars=loop_bars,
        error_message="No valid notes remained after normalizing bar output.",
    )


def normalize_extend_bars(bars_payload: Mapping[str, Any]) -> list[NoteEvent]:
    """Parse only bars '5'..'8' from an extend LLM response into sorted NoteEvents."""
    return _normalize_bar_map(
        bars_payload,
        min_bar=5,
        max_bar=LOOP_BARS,
        loop_bars=LOOP_BARS,
        error_message="No valid notes remained for bars 5-8.",
    )


def splice_extended_notes(
    original_notes: list[NoteEvent],
    extension_notes: list[NoteEvent],
) -> list[NoteEvent]:
    """Preserve bars 1-4 verbatim (clamping any beat-16 overhang) and append bars 5-8."""
    first_half_beats = loop_beats_for_bars(4)
    full_beats = loop_beats_for_bars(8)
    combined: list[NoteEvent] = []
    for note in original_notes:
        if note.start_beat >= first_half_beats:
            continue
        max_dur = round(first_half_beats - note.start_beat, 4)
        if note.duration_beats > max_dur:
            clamped = round(max(MIN_DURATION_BEATS, max_dur), 4)
            combined.append(note.model_copy(update={"duration_beats": clamped}))
        else:
            combined.append(note)

    for note in extension_notes:
        if not first_half_beats <= note.start_beat < full_beats:
            continue
        max_dur = round(full_beats - note.start_beat, 4)
        if note.duration_beats > max_dur:
            clamped = round(max(MIN_DURATION_BEATS, max_dur), 4)
            combined.append(note.model_copy(update={"duration_beats": clamped}))
        else:
            combined.append(note)

    combined.sort(key=lambda item: (item.start_beat, item.midi))
    return combined


def tile_notes_to_bars(
    notes: list[NoteEvent],
    source_bars: int,
    target_bars: int,
) -> list[NoteEvent]:
    """Repeat notes from a shorter loop (`source_bars`) across `target_bars`."""
    source_beats = loop_beats_for_bars(source_bars)
    base_notes = [note for note in notes if note.start_beat < source_beats]
    if target_bars <= source_bars:
        return sorted(base_notes, key=lambda item: (item.start_beat, item.midi))

    cycles = target_bars // source_bars
    target_beats = loop_beats_for_bars(target_bars)
    tiled: list[NoteEvent] = []
    for cycle in range(cycles):
        offset = cycle * source_beats
        for note in base_notes:
            start = round(note.start_beat + offset, 4)
            if start >= target_beats:
                continue
            max_dur = round(min(source_beats - note.start_beat, target_beats - start), 4)
            dur = round(max(MIN_DURATION_BEATS, min(note.duration_beats, max_dur)), 4)
            tiled.append(note.model_copy(update={"start_beat": start, "duration_beats": dur}))
    tiled.sort(key=lambda item: (item.start_beat, item.midi))
    return tiled


def notes_to_compact_bars(
    notes: list[NoteEvent], loop_bars: int = LOOP_BARS
) -> dict[str, list[list[str | float | int]]]:
    """Group NoteEvents back into compact bar-indexed 4-tuples for LLM context."""
    loop_beats = loop_beats_for_bars(loop_bars)
    bars: dict[str, list[list[str | float | int]]] = {}
    for note in sorted(notes, key=lambda item: (item.start_beat, item.midi)):
        if note.start_beat >= loop_beats:
            continue
        bar_num = min(loop_bars, max(1, int(note.start_beat // BEATS_PER_BAR) + 1))
        beat_in_bar = round(note.start_beat - (bar_num - 1) * BEATS_PER_BAR, 4)
        bar_key = str(bar_num)
        bars.setdefault(bar_key, []).append(
            [note.pitch, beat_in_bar, round(note.duration_beats, 4), note.velocity]
        )
    return bars


def tracks_to_compact_context(tracks: list[TrackData], loop_bars: int = LOOP_BARS) -> str:
    """Serialize existing tracks into a compact JSON string to minimize input tokens."""
    if not tracks:
        return "None yet (this is the first layer)."
    compact_tracks = [
        {
            "name": track.name,
            "instrument_id": track.instrument_id,
            "bars_length": track.bars,
            "musical_summary": track.musical_summary,
            "bars": notes_to_compact_bars(
                tile_notes_to_bars(track.notes, source_bars=track.bars, target_bars=loop_bars)
                if track.bars < loop_bars
                else track.notes,
                loop_bars=loop_bars,
            ),
        }
        for track in tracks
    ]
    return json.dumps(compact_tracks, separators=(",", ":"))


def _transpose_notes(notes: list[NoteEvent], semitones: int) -> list[NoteEvent]:
    if not notes:
        return []
    shift = semitones
    if semitones > 0 and max(n.midi for n in notes) + semitones > 127:
        shift = 0
    if semitones < 0 and min(n.midi for n in notes) + semitones < 12:
        shift = 0
    updated: list[NoteEvent] = []
    for note in notes:
        new_midi = max(0, min(127, note.midi + shift))
        updated.append(note.model_copy(update={"midi": new_midi, "pitch": midi_to_pitch(new_midi)}))
    return updated


def _scale_velocities(notes: list[NoteEvent], factor: float, floor: int) -> list[NoteEvent]:
    return [
        note.model_copy(update={"velocity": max(floor, min(127, round(note.velocity * factor)))})
        for note in notes
    ]


def _scale_durations(
    notes: list[NoteEvent], factor: float, loop_bars: int = LOOP_BARS
) -> list[NoteEvent]:
    loop_beats = loop_beats_for_bars(loop_bars)
    ordered = sorted(
        (note for note in notes if note.start_beat < loop_beats),
        key=lambda item: (item.start_beat, item.midi),
    )
    next_onset_by_pitch: dict[int, list[float]] = {}
    for note in ordered:
        next_onset_by_pitch.setdefault(note.midi, []).append(note.start_beat)

    updated: list[NoteEvent] = []
    for note in ordered:
        target = max(MIN_DURATION_BEATS, note.duration_beats * factor)
        max_len = loop_beats - note.start_beat
        if factor > 1.0:
            onsets = next_onset_by_pitch[note.midi]
            next_idx = bisect_right(onsets, note.start_beat + 1e-6)
            if next_idx < len(onsets):
                max_len = min(
                    max_len,
                    max(MIN_DURATION_BEATS, onsets[next_idx] - note.start_beat - 0.02),
                )
        clamped = round(max(MIN_DURATION_BEATS, min(target, max_len)), 4)
        updated.append(note.model_copy(update={"duration_beats": clamped}))
    return updated


def _repeat_first_half(notes: list[NoteEvent], loop_bars: int = LOOP_BARS) -> list[NoteEvent]:
    loop_beats = loop_beats_for_bars(loop_bars)
    half_beats = loop_beats / 2.0
    first_half = [note for note in notes if note.start_beat < half_beats]
    if not first_half:
        return list(notes)
    cloned: list[NoteEvent] = []
    for note in first_half:
        clamped_first = note.model_copy(
            update={"duration_beats": min(note.duration_beats, half_beats - note.start_beat)}
        )
        mirrored_start = round(note.start_beat + half_beats, 4)
        mirrored_dur = round(
            max(
                MIN_DURATION_BEATS,
                min(clamped_first.duration_beats, loop_beats - mirrored_start),
            ),
            4,
        )
        cloned.append(clamped_first)
        cloned.append(
            clamped_first.model_copy(
                update={"start_beat": mirrored_start, "duration_beats": mirrored_dur}
            )
        )
    cloned.sort(key=lambda item: (item.start_beat, item.midi))
    return cloned


_TRANSFORM_LABELS: dict[str, str] = {
    "transpose_up_octave": "transposed +1 octave",
    "transpose_down_octave": "transposed -1 octave",
    "softer": "softened dynamics",
    "louder": "boosted dynamics",
    "more_legato": "extended note durations (legato)",
    "more_staccato": "shortened note durations (staccato)",
}


def apply_deterministic_transform(
    track: TrackData,
    transform: str,
    refinement_prompt: str,
    loop_bars: int = DEFAULT_LOOP_BARS,
) -> TrackData:
    """Apply a deterministic musical edit to a TrackData without invoking an LLM."""
    if transform == "transpose_up_octave":
        new_notes = _transpose_notes(track.notes, 12)
    elif transform == "transpose_down_octave":
        new_notes = _transpose_notes(track.notes, -12)
    elif transform == "softer":
        new_notes = _scale_velocities(track.notes, 0.75, floor=15)
    elif transform == "louder":
        new_notes = _scale_velocities(track.notes, 1.25, floor=1)
    elif transform == "more_legato":
        new_notes = _scale_durations(track.notes, 1.35, loop_bars=loop_bars)
    elif transform == "more_staccato":
        new_notes = _scale_durations(track.notes, 0.55, loop_bars=loop_bars)
    elif transform == "repeat_first_half":
        new_notes = _repeat_first_half(track.notes, loop_bars=loop_bars)
    else:
        raise ValueError(f"Unsupported deterministic transform: {transform!r}")

    if transform == "repeat_first_half":
        edit_label = (
            "mirrored bars 1-2 into bars 3-4"
            if loop_bars == 4
            else "mirrored bars 1-4 into bars 5-8"
        )
    else:
        edit_label = _TRANSFORM_LABELS[transform]
    base_summary = track.musical_summary.strip()
    updated_summary = f"{base_summary} [{edit_label}]" if base_summary else edit_label
    return track.model_copy(
        update={
            "notes": new_notes,
            "prompt": track.prompt.strip() or refinement_prompt,
            "musical_summary": updated_summary[:500],
        }
    )


SCALE_INTERVALS: dict[KeyMode, tuple[int, ...]] = {
    "major": (0, 2, 4, 5, 7, 9, 11),
    "minor": (0, 2, 3, 5, 7, 8, 10),
    "dorian": (0, 2, 3, 5, 7, 9, 10),
    "phrygian": (0, 1, 3, 5, 7, 8, 10),
    "lydian": (0, 2, 4, 6, 7, 9, 11),
    "mixolydian": (0, 2, 4, 5, 7, 9, 10),
    "harmonic_minor": (0, 2, 3, 5, 7, 8, 11),
    "pentatonic_minor": (0, 3, 5, 7, 10),
}

_OCTAVE_RANGE_RE = re.compile(r"^\s*([A-Ga-g][#b]?-?\d+)\s*-\s*([A-Ga-g][#b]?-?\d+)\s*$")
_SLASH_BASS_RE = re.compile(r"^(.+?)/([A-Ga-g][#b]?)$")
_CHORD_ROOT_RE = re.compile(r"^([A-Ga-g])([#b]?)(.*)$")
_ALT_CHORD_RE = re.compile(r"^7?\(?alt\)?$", re.IGNORECASE)
_MAJ_TOKEN_RE = re.compile(r"maj", re.IGNORECASE)
_PAREN_ALTERATION_RE = re.compile(r"(?<=\w)\(([#b](?:5|9|11|13))\)")
_ALT_DOMINANT_INTERVALS: tuple[int, ...] = (0, 4, 10, 13, 15, 20)

FLAT_PC_NAMES: tuple[str, ...] = (
    "C",
    "Db",
    "D",
    "Eb",
    "E",
    "F",
    "Gb",
    "G",
    "Ab",
    "A",
    "Bb",
    "B",
)
MODE_REL_MAJOR_OFFSET: dict[KeyMode, int] = {
    "major": 0,
    "minor": 9,
    "dorian": 2,
    "phrygian": 4,
    "lydian": 5,
    "mixolydian": 7,
    "harmonic_minor": 9,
    "pentatonic_minor": 9,
}
SHARP_MAJOR_PCS: frozenset[int] = frozenset({0, 7, 2, 9, 4, 11, 6, 1})
TRIAD_QUALITIES: dict[tuple[int, int, int], str] = {
    (0, 4, 7): "",
    (0, 3, 7): "m",
    (0, 3, 6): "dim",
    (0, 4, 8): "aug",
}
SEVENTH_QUALITIES: dict[tuple[int, int, int, int], str] = {
    (0, 4, 7, 11): "maj7",
    (0, 4, 7, 10): "7",
    (0, 3, 7, 10): "m7",
    (0, 3, 6, 10): "m7b5",
    (0, 3, 7, 11): "mmaj7",
    (0, 4, 8, 11): "maj7+5",
    (0, 3, 6, 9): "dim7",
}
_PENTATONIC_MINOR_DEGREES: tuple[int, ...] = (0, 2, 3, 4, 6)
_BASS_REGISTER_CUTOFF_MIDI = 52


@dataclass(frozen=True)
class DiatonicDegreeSpec:
    """Diatonic triad and seventh degree metadata for a root pitch class."""

    degree_rank: int
    root_pc: int
    root_name: str
    triad_suffix: str
    triad_tones: frozenset[int]
    seventh_suffix: str
    seventh_tones: frozenset[int]


@dataclass(frozen=True)
class _ChordCandidate:
    symbol: str
    root_pc: int
    tones: frozenset[int]
    degree_rank: int
    is_seventh: bool


def _scale_intervals(key_mode: KeyMode) -> tuple[int, ...]:
    if key_mode not in SCALE_INTERVALS:
        raise ValueError(f"Unsupported key mode: {key_mode!r}")
    return SCALE_INTERVALS[key_mode]


@lru_cache(maxsize=128)
def scale_pitch_classes(key_root: str, key_mode: KeyMode) -> frozenset[int]:
    """Return pitch classes 0..11 belonging to `(key_root, key_mode)`."""
    intervals = _scale_intervals(key_mode)
    root_pc = root_semitone(key_root)
    return frozenset((root_pc + interval) % 12 for interval in intervals)


@lru_cache(maxsize=64)
def parse_octave_range(octave_range: str) -> tuple[int, int]:
    """Parse an instrument range like 'E1-G3' into inclusive `(low_midi, high_midi)`."""
    match = _OCTAVE_RANGE_RE.match(octave_range)
    if match is None:
        raise ValueError(f"Invalid octave range: {octave_range!r}")
    low_midi = pitch_to_midi(match.group(1))
    high_midi = pitch_to_midi(match.group(2))
    if low_midi > high_midi:
        raise ValueError(f"Octave range lower bound exceeds upper bound: {octave_range!r}")
    return low_midi, high_midi


@dataclass(frozen=True)
class BarChordSegment:
    """Chord symbol active over a beat span within a single 4/4 bar."""

    start_beat: float
    end_beat: float
    symbol: str


def parse_bar_chords(bar_symbol: str) -> list[BarChordSegment]:
    """Parse a single chord or 'A | B' half-bar split into beat segments within [0.0, 4.0)."""
    tokens = [part.strip() for part in bar_symbol.split("|") if part.strip()][:2]
    if not tokens:
        return []
    bar_beats = float(BEATS_PER_BAR)
    if len(tokens) == 1:
        return [BarChordSegment(0.0, bar_beats, tokens[0])]
    half_beats = bar_beats / 2.0
    return [
        BarChordSegment(0.0, half_beats, tokens[0]),
        BarChordSegment(half_beats, bar_beats, tokens[1]),
    ]


def chord_for_beat_in_bar(bar_symbol: str, beat_in_bar: float) -> str:
    """Return the active chord symbol at `beat_in_bar` (mod 4.0), or '' if the bar is empty."""
    segments = parse_bar_chords(bar_symbol)
    if not segments:
        return ""
    wrapped = beat_in_bar % float(BEATS_PER_BAR)
    for segment in segments:
        if segment.start_beat <= wrapped < segment.end_beat:
            return segment.symbol
    return segments[-1].symbol


@lru_cache(maxsize=1024)
def chord_pitch_classes(symbol: str) -> tuple[int | None, int | None, frozenset[int]]:
    """Resolve a chord symbol to `(root_pc, slash_bass_pc, tone_pcs)` in pitch classes 0..11."""
    raw = symbol.strip()
    if not raw:
        return None, None, frozenset()

    chord_part = raw
    slash_bass_pc: int | None = None
    slash_match = _SLASH_BASS_RE.match(raw)
    if slash_match is not None:
        chord_part = slash_match.group(1).strip()
        bass_token = slash_match.group(2)
        slash_bass_pc = root_semitone(bass_token[0].upper() + bass_token[1:])

    root_match = _CHORD_ROOT_RE.match(chord_part)
    if root_match is None:
        return None, None, frozenset()

    canonical_root = root_match.group(1).upper() + root_match.group(2)
    root_pc = root_semitone(canonical_root)
    suffix = root_match.group(3).strip()

    if _ALT_CHORD_RE.match(suffix):
        tone_pcs = {(root_pc + interval) % 12 for interval in _ALT_DOMINANT_INTERVALS}
    else:
        normalized_suffix = _MAJ_TOKEN_RE.sub("maj", suffix).replace("6/9", "69")
        normalized_suffix = _PAREN_ALTERATION_RE.sub(r"\1", normalized_suffix)
        try:
            parsed = Chord(f"{canonical_root}{normalized_suffix}")
            tone_pcs = {
                value % 12 for value in parsed.components(visible=False) if isinstance(value, int)
            }
        except ValueError:
            tone_pcs = {root_pc}

    if slash_bass_pc is not None:
        tone_pcs.add(slash_bass_pc)
    return root_pc, slash_bass_pc, frozenset(tone_pcs)


def use_flat_spellings(key_root: str, key_mode: KeyMode) -> bool:
    """Return True when note spellings in `(key_root, key_mode)` prefer flats."""
    if "b" in key_root:
        return True
    if "#" in key_root:
        return False
    rel_major_pc = (root_semitone(key_root) - MODE_REL_MAJOR_OFFSET[key_mode]) % 12
    return rel_major_pc not in SHARP_MAJOR_PCS


def pc_name(pc: int, key_root: str, key_mode: KeyMode) -> str:
    """Return key-appropriate pitch-class name for `pc` (0..11)."""
    names = FLAT_PC_NAMES if use_flat_spellings(key_root, key_mode) else SHARP_PC_NAMES
    return names[pc % 12]


@lru_cache(maxsize=128)
def diatonic_degree_specs(
    key_root: str,
    key_mode: KeyMode,
    *,
    restrict_pentatonic: bool = False,
) -> tuple[DiatonicDegreeSpec, ...]:
    """Return cached diatonic triad and seventh degree specs for `(key_root, key_mode)`."""
    base_scale = _scale_intervals("minor" if key_mode == "pentatonic_minor" else key_mode)
    root_pc = root_semitone(key_root)
    degrees = (
        _PENTATONIC_MINOR_DEGREES
        if restrict_pentatonic and key_mode == "pentatonic_minor"
        else tuple(range(len(base_scale)))
    )
    pc_names = FLAT_PC_NAMES if use_flat_spellings(key_root, key_mode) else SHARP_PC_NAMES
    scale_len = len(base_scale)

    specs: list[DiatonicDegreeSpec] = []
    for rank, deg in enumerate(degrees):
        deg_interval = base_scale[deg]
        chord_root_pc = (root_pc + deg_interval) % 12
        chord_root_name = pc_names[chord_root_pc]
        third = (base_scale[(deg + 2) % scale_len] - deg_interval) % 12
        fifth = (base_scale[(deg + 4) % scale_len] - deg_interval) % 12
        seventh = (base_scale[(deg + 6) % scale_len] - deg_interval) % 12

        triad_suffix = TRIAD_QUALITIES.get((0, third, fifth), "")
        triad_tones = frozenset(
            {chord_root_pc, (chord_root_pc + third) % 12, (chord_root_pc + fifth) % 12}
        )
        seventh_suffix = SEVENTH_QUALITIES.get((0, third, fifth, seventh), "")
        seventh_tones = triad_tones | {(chord_root_pc + seventh) % 12}
        specs.append(
            DiatonicDegreeSpec(
                degree_rank=rank,
                root_pc=chord_root_pc,
                root_name=chord_root_name,
                triad_suffix=triad_suffix,
                triad_tones=triad_tones,
                seventh_suffix=seventh_suffix,
                seventh_tones=seventh_tones,
            )
        )
    return tuple(specs)


@lru_cache(maxsize=128)
def _diatonic_chord_candidates(key_root: str, key_mode: KeyMode) -> tuple[_ChordCandidate, ...]:
    specs = diatonic_degree_specs(key_root, key_mode, restrict_pentatonic=True)
    candidates: list[_ChordCandidate] = []
    for spec in specs:
        candidates.append(
            _ChordCandidate(
                symbol=f"{spec.root_name}{spec.triad_suffix}",
                root_pc=spec.root_pc,
                tones=spec.triad_tones,
                degree_rank=spec.degree_rank,
                is_seventh=False,
            )
        )
        candidates.append(
            _ChordCandidate(
                symbol=f"{spec.root_name}{spec.seventh_suffix}",
                root_pc=spec.root_pc,
                tones=spec.seventh_tones,
                degree_rank=spec.degree_rank,
                is_seventh=True,
            )
        )
    return tuple(candidates)


def _strong_beat_weight(start_beat: float) -> float:
    beat_in_bar = start_beat % BEATS_PER_BAR
    if beat_in_bar < 0.08:
        return 1.6
    nearest = round(beat_in_bar)
    if nearest in (1, 2, 3) and abs(beat_in_bar - nearest) < 0.08:
        return 1.3
    return 1.0


def _score_bar_candidate(
    cand: _ChordCandidate,
    pc_weights: dict[int, float],
    total_weight: float,
    bass_weights: dict[int, float],
    total_bass_weight: float,
    present_pcs: set[int],
    pentatonic_pcs: frozenset[int] | None,
) -> tuple[float, int, bool, int]:
    in_ratio = sum(pc_weights.get(pc, 0.0) for pc in cand.tones) / total_weight
    out_ratio = 1.0 - in_ratio
    bass_bonus = 0.25 * (bass_weights.get(cand.root_pc, 0.0) / total_bass_weight)

    missing = cand.tones - present_pcs
    missing_penalty = 0.0
    for tone in missing:
        if pentatonic_pcs is not None and tone not in pentatonic_pcs:
            missing_penalty += 3.0
        else:
            missing_penalty += 0.18
    if cand.root_pc not in present_pcs:
        missing_penalty += 0.10

    score = in_ratio - out_ratio + bass_bonus - missing_penalty
    return (round(score, 9), -len(missing), not cand.is_seventh, -cand.degree_rank)


def _infer_bar_chord(
    bar_notes: list[NoteEvent],
    candidates: Sequence[_ChordCandidate],
    pentatonic_pcs: frozenset[int] | None,
) -> str:
    if not bar_notes:
        return ""

    lowest_midi = min(note.midi for note in bar_notes)
    pc_weights: dict[int, float] = {}
    bass_weights: dict[int, float] = {}
    present_pcs: set[int] = set()

    for note in bar_notes:
        pc = note.midi % 12
        present_pcs.add(pc)
        dur_weight = max(0.25, min(float(BEATS_PER_BAR), note.duration_beats))
        beat_weight = _strong_beat_weight(note.start_beat)
        is_bass = note.midi < _BASS_REGISTER_CUTOFF_MIDI or note.midi == lowest_midi
        bass_mult = 1.6 if is_bass else 1.0
        weight = dur_weight * beat_weight * bass_mult
        pc_weights[pc] = pc_weights.get(pc, 0.0) + weight
        if is_bass:
            bass_weights[pc] = bass_weights.get(pc, 0.0) + weight

    total_weight = sum(pc_weights.values())
    total_bass_weight = sum(bass_weights.values())
    best = max(
        candidates,
        key=lambda cand: _score_bar_candidate(
            cand=cand,
            pc_weights=pc_weights,
            total_weight=total_weight,
            bass_weights=bass_weights,
            total_bass_weight=total_bass_weight,
            present_pcs=present_pcs,
            pentatonic_pcs=pentatonic_pcs,
        ),
    )
    return best.symbol


def infer_chords_from_tracks(
    tracks: list[TrackData],
    key_root: str,
    key_mode: KeyMode,
    loop_bars: int = 4,
) -> list[str]:
    """Infer one pychord-parseable chord symbol per bar from existing tracks, or '' if empty."""
    if loop_bars <= 0:
        return []
    candidates = _diatonic_chord_candidates(key_root, key_mode)
    if not tracks:
        return [""] * loop_bars

    bars_notes: list[list[NoteEvent]] = [[] for _ in range(loop_bars)]
    for track in tracks:
        notes = (
            tile_notes_to_bars(track.notes, source_bars=track.bars, target_bars=loop_bars)
            if track.bars < loop_bars
            else track.notes
        )
        for note in notes:
            bar_idx = int(note.start_beat // BEATS_PER_BAR)
            if 0 <= bar_idx < loop_bars:
                bars_notes[bar_idx].append(note)

    pentatonic_pcs = (
        scale_pitch_classes(key_root, key_mode) if key_mode == "pentatonic_minor" else None
    )
    return [_infer_bar_chord(bar_notes, candidates, pentatonic_pcs) for bar_notes in bars_notes]


def splice_locked_bars(
    original_notes: Sequence[NoteEvent],
    generated_notes: Sequence[NoteEvent],
    locked_bars: Sequence[int],
    loop_bars: int = LOOP_BARS,
) -> list[NoteEvent]:
    """Combine verbatim locked notes from `original_notes` with unlocked `generated_notes`.

    Unlocked notes whose duration sustains into an immediately following locked bar are
    clamped at that locked-bar boundary (and dropped if shorter than MIN_DURATION_BEATS).
    """
    valid_locked = {b for b in locked_bars if 0 <= b < loop_bars}
    if not valid_locked:
        return [note.model_copy() for note in generated_notes]

    kept_original = [
        note.model_copy()
        for note in original_notes
        if int(note.start_beat // BEATS_PER_BAR) in valid_locked
    ]
    kept_generated: list[NoteEvent] = []
    for note in generated_notes:
        bar_idx = int(note.start_beat // BEATS_PER_BAR)
        if bar_idx in valid_locked or bar_idx < 0 or bar_idx >= loop_bars:
            continue
        next_locked = min((b for b in valid_locked if b > bar_idx), default=None)
        if next_locked is not None:
            boundary = float(next_locked * BEATS_PER_BAR)
            if note.start_beat + note.duration_beats > boundary:
                clamped = round(boundary - note.start_beat, 4)
                if clamped < MIN_DURATION_BEATS:
                    continue
                kept_generated.append(note.model_copy(update={"duration_beats": clamped}))
                continue
        kept_generated.append(note.model_copy())

    combined = kept_original + kept_generated
    combined.sort(key=lambda n: (n.start_beat, n.midi, -n.duration_beats))
    return combined


def expand_chords_for_bars(chords: Sequence[str], bars: int) -> list[str]:
    """Pad/truncate chord entries to `bars`, mirroring bars 1-4 into 5-8 when empty."""
    padded = [chords[i].strip() if i < len(chords) else "" for i in range(bars)]
    if bars == 8 and any(padded[:4]):
        for i in range(4, 8):
            if not padded[i] and padded[i - 4]:
                padded[i] = padded[i - 4]
    return padded


def _closest_pc_in_range(
    target_midi: int,
    pc: int,
    min_midi: int,
    max_midi: int,
    *,
    prefer_down: bool = False,
) -> int | None:
    first = min_midi + ((pc - min_midi) % 12)
    if first > max_midi:
        return None
    last = max_midi - ((max_midi - pc) % 12)
    if prefer_down and first <= target_midi:
        return min(last, first + 12 * ((target_midi - first) // 12))
    if target_midi <= first:
        return first
    if target_midi >= last:
        return last
    cand_low = first + 12 * ((target_midi - first) // 12)
    cand_high = cand_low + 12
    return cand_low if target_midi - cand_low <= cand_high - target_midi else cand_high


def nearest_midi_for_pcs(
    target_midi: int,
    allowed_pcs: Collection[int],
    min_midi: int,
    max_midi: int,
    *,
    preferred_pcs: Collection[int] = (),
    prefer_down: bool = False,
) -> int | None:
    """Return nearest MIDI note in `[min_midi, max_midi]` matching `allowed_pcs`, in O(1)."""
    if min_midi > max_midi or not allowed_pcs:
        return None
    if prefer_down:
        below: list[int] = []
        for pc in allowed_pcs:
            cand = _closest_pc_in_range(target_midi, pc % 12, min_midi, max_midi, prefer_down=True)
            if cand is not None and cand <= target_midi:
                below.append(cand)
        if below:
            return max(below)

    best_cand: int | None = None
    best_key: tuple[int, int, int] | None = None
    pref_set = frozenset(preferred_pcs) if preferred_pcs else frozenset()
    for pc in allowed_pcs:
        cand = _closest_pc_in_range(target_midi, pc % 12, min_midi, max_midi)
        if cand is None:
            continue
        key = (abs(cand - target_midi), 0 if (cand % 12) in pref_set else 1, cand)
        if best_key is None or key < best_key:
            best_key = key
            best_cand = cand
    return best_cand


def clamp_midi_by_octave(midi: int, min_midi: int, max_midi: int) -> int:
    """Move `midi` into `[min_midi, max_midi]` by octaves when possible, else hard-clamp."""
    if min_midi <= midi <= max_midi:
        return midi
    snapped = nearest_midi_for_pcs(midi, (midi % 12,), min_midi, max_midi)
    return snapped if snapped is not None else max(min_midi, min(max_midi, midi))


def notes_inter_track_clash(midi: int, other_midi: int, root_pc: int | None) -> bool:
    """Return True if two simultaneous pitches form a m2/m9 rub or minor-vs-major 3rd clash."""
    if abs(midi - other_midi) in (1, 13):
        return True
    if root_pc is not None:
        m3_pc = (root_pc + 3) % 12
        maj3_pc = (root_pc + 4) % 12
        if {midi % 12, other_midi % 12} == {m3_pc, maj3_pc}:
            return True
    return False


def nearest_non_clashing_midi(
    midi: int,
    chord_tones: Collection[int],
    allowed_pcs: Collection[int],
    overlapping_others: Sequence[NoteEvent],
    root_pc: int | None,
    min_midi: int,
    max_midi: int,
) -> int | None:
    """Find nearest in-range MIDI note in `chord_tones` or `allowed_pcs` without clash."""
    for pool in (chord_tones, allowed_pcs):
        if not pool:
            continue
        candidates: list[int] = []
        for pc in pool:
            first = min_midi + ((pc % 12 - min_midi) % 12)
            for cand in range(first, max_midi + 1, 12):
                if not any(
                    notes_inter_track_clash(cand, other.midi, root_pc)
                    for other in overlapping_others
                ):
                    candidates.append(cand)
        if candidates:
            return min(
                candidates,
                key=lambda cand: (
                    abs(cand - midi),
                    0 if (cand % 12) in chord_tones else 1,
                    cand,
                ),
            )
    return None


def group_onset_clusters[T](
    items: Sequence[T],
    window_beats: float,
    start_key: Callable[[T], float],
) -> list[list[T]]:
    """Group onset-sorted items whose start times fall within `window_beats` of cluster start."""
    clusters: list[list[T]] = []
    for item in items:
        if clusters and start_key(item) - start_key(clusters[-1][0]) <= window_beats + 1e-9:
            clusters[-1].append(item)
        else:
            clusters.append([item])
    return clusters


def transpose_bar_notes(
    bars: Mapping[str, Sequence[Sequence[Any]]],
    semitones: int,
) -> dict[str, list[list[str | float | int]]]:
    """Transpose bar-indexed `[pitch, start, dur, vel]` tuples by `semitones`."""
    out: dict[str, list[list[str | float | int]]] = {}
    for bar_key, items in bars.items():
        out[bar_key] = [
            [
                transpose_pitch_name(str(item[0]), semitones) if semitones != 0 else str(item[0]),
                item[1],
                item[2],
                item[3],
            ]
            for item in items
        ]
    return out
