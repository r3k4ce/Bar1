"""Music theory utilities, LLM bar-tuple normalization, and deterministic track edits."""

import json
import re
from collections.abc import Mapping
from typing import Any

from midi_comp_backend.catalog import DEFAULT_LOOP_BARS, KeyMode
from midi_comp_backend.schemas import NoteEvent, TrackData

LOOP_BARS = 8
BEATS_PER_BAR = 4
LOOP_BEATS = float(LOOP_BARS * BEATS_PER_BAR)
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
_SHARP_NAMES: tuple[str, ...] = (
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
_MINOR_FAMILY_MODES: set[KeyMode] = {
    "minor",
    "dorian",
    "phrygian",
    "harmonic_minor",
    "pentatonic_minor",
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
    return f"{_SHARP_NAMES[midi % 12]}{octave}"


def transpose_pitch_name(pitch: str, semitones: int) -> str:
    """Transpose a scientific pitch name by semitones, clamping cleanly to MIDI 0..127."""
    midi = pitch_to_midi(pitch)
    shifted = max(0, min(127, midi + semitones))
    return midi_to_pitch(shifted)


def root_semitone(key_root: str) -> int:
    """Return pitch-class semitone 0..11 for a supported key_root."""
    return pitch_to_midi(f"{key_root}4") % 12


def format_mido_key_signature(key_root: str, key_mode: KeyMode) -> str:
    """Map loop key_root and any KeyMode to a valid mido key_signature string."""
    table = _MIDO_MINOR_KEYS if key_mode in _MINOR_FAMILY_MODES else _MIDO_MAJOR_KEYS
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


def normalize_llm_bars(
    bars_payload: Mapping[str, Any], loop_bars: int = LOOP_BARS
) -> list[NoteEvent]:
    """Flatten and clamp bar-indexed note tuples ('1'..str(loop_bars)) into sorted NoteEvents."""
    notes: list[NoteEvent] = []
    for bar_key, raw_events in bars_payload.items():
        try:
            bar_num = int(str(bar_key).strip())
        except ValueError:
            continue
        if not 1 <= bar_num <= loop_bars or not isinstance(raw_events, list):
            continue
        for raw_item in raw_events:
            parsed = _parse_note_tuple(bar_num, raw_item, loop_bars=loop_bars)
            if parsed is not None:
                notes.append(parsed)

    if not notes:
        raise ValueError("No valid notes remained after normalizing bar output.")
    notes.sort(key=lambda note: (note.start_beat, note.midi))
    return notes


def normalize_extend_bars(bars_payload: Mapping[str, Any]) -> list[NoteEvent]:
    """Parse only bars '5'..'8' from an extend LLM response into sorted NoteEvents."""
    notes: list[NoteEvent] = []
    for bar_key, raw_events in bars_payload.items():
        try:
            bar_num = int(str(bar_key).strip())
        except ValueError:
            continue
        if not 5 <= bar_num <= LOOP_BARS or not isinstance(raw_events, list):
            continue
        for raw_item in raw_events:
            parsed = _parse_note_tuple(bar_num, raw_item, loop_bars=LOOP_BARS)
            if parsed is not None:
                notes.append(parsed)

    if not notes:
        raise ValueError("No valid notes remained for bars 5-8.")
    notes.sort(key=lambda note: (note.start_beat, note.midi))
    return notes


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
            later = [beat for beat in onsets if beat > note.start_beat + 1e-6]
            if later:
                max_len = min(max_len, max(MIN_DURATION_BEATS, later[0] - note.start_beat - 0.02))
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
