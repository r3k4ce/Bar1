"""Standard MIDI File (Type 0 & Type 1) importer built on mido."""

from __future__ import annotations

import io
import re
import unicodedata
import uuid
from collections import defaultdict, deque

import mido

from bar1_backend.catalog import (
    INSTRUMENTS,
    INSTRUMENTS_BY_ID,
    KEY_ROOTS,
    InstrumentSpec,
    KeyMode,
    LoopBars,
)
from bar1_backend.references import detect_midi_key_and_mode
from bar1_backend.schemas import ImportMidiResponse, NoteEvent, TrackData
from bar1_backend.theory import (
    BEATS_PER_BAR,
    infer_chords_from_tracks,
    midi_to_pitch,
    root_semitone,
)

MAX_MIDI_IMPORT_BYTES = 512 * 1024
MAX_IMPORT_BARS: LoopBars = 8
MAX_IMPORT_BEATS = float(MAX_IMPORT_BARS * BEATS_PER_BAR)  # 32.0
MIN_DURATION_BEATS = 0.0625
MAX_START_BEAT = 31.9375
DEFAULT_IMPORT_BPM = 110
MIN_BPM = 60
MAX_BPM = 200
DRUM_CHANNEL = 9

_KEY_ROOT_PREFIX_RE = re.compile(r"^([A-G][#b]?)")
_INSTRUMENT_BY_GM_PROGRAM: dict[int, InstrumentSpec] = {
    inst.gm_program: inst for inst in INSTRUMENTS
}


def _sanitize_text(value: str | None, *, max_length: int) -> str:
    """Strip control characters, collapse whitespace, and cap length."""
    if not value:
        return ""
    cleaned = "".join(" " if unicodedata.category(ch) == "Cc" else ch for ch in value)
    normalized = " ".join(cleaned.split())
    return normalized[:max_length]


def _normalize_key_root(raw_root: str) -> str:
    """Normalize any valid pitch root (including enharmonics like Db/G#) into KEY_ROOTS."""
    if raw_root in KEY_ROOTS:
        return raw_root
    return KEY_ROOTS[root_semitone(raw_root) % 12]


def map_gm_program_to_instrument(program: int | None) -> InstrumentSpec:
    """Map a General MIDI program number (0..127) to the closest curated Bar1 instrument."""
    if program is None or not 0 <= program <= 127:
        return INSTRUMENTS_BY_ID["acoustic_grand_piano"]

    exact = _INSTRUMENT_BY_GM_PROGRAM.get(program)
    if exact is not None:
        return exact

    if program <= 3:
        return INSTRUMENTS_BY_ID["acoustic_grand_piano"]
    if program <= 7:
        return INSTRUMENTS_BY_ID["electric_piano_1"]
    if program <= 11:
        return INSTRUMENTS_BY_ID["vibraphone"]
    if program <= 15:
        return INSTRUMENTS_BY_ID["marimba"]
    if program <= 23:
        return INSTRUMENTS_BY_ID["drawbar_organ"]
    if program <= 25:
        return INSTRUMENTS_BY_ID["acoustic_guitar_nylon"]
    if program <= 31:
        return INSTRUMENTS_BY_ID["electric_guitar_clean"]
    if program <= 37:
        return INSTRUMENTS_BY_ID["electric_bass_finger"]
    if program <= 39:
        return INSTRUMENTS_BY_ID["synth_bass_1"]
    if program == 45:
        return INSTRUMENTS_BY_ID["pizzicato_strings"]
    if program <= 55:
        return INSTRUMENTS_BY_ID["string_ensemble_1"]
    if program <= 79:
        return INSTRUMENTS_BY_ID["brass_section"]
    if program <= 87:
        return INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    if program <= 103:
        return INSTRUMENTS_BY_ID["pad_2_warm"]
    if program <= 111:
        return INSTRUMENTS_BY_ID["acoustic_guitar_nylon"]
    return INSTRUMENTS_BY_ID["marimba"]


def _clamp_note_event(
    start_beat: float,
    midi_note: int,
    duration_beats: float,
    velocity: int,
) -> tuple[NoteEvent | None, bool]:
    """Clamp a raw MIDI note to Bar1's 8-bar schema bounds.

    Returns `(note_event, was_truncated_or_skipped)`.
    """
    rounded_start = round(max(0.0, start_beat), 4)
    if rounded_start >= MAX_IMPORT_BEATS:
        return None, True

    clamped_start = min(rounded_start, MAX_START_BEAT)
    raw_end = clamped_start + max(MIN_DURATION_BEATS, duration_beats)
    trimmed_tail = raw_end > MAX_IMPORT_BEATS
    clamped_end = min(MAX_IMPORT_BEATS, raw_end)
    clamped_dur = round(
        max(MIN_DURATION_BEATS, min(MAX_IMPORT_BEATS, clamped_end - clamped_start)), 4
    )

    clamped_midi = max(0, min(127, int(midi_note)))
    clamped_vel = max(1, min(127, int(velocity)))
    return (
        NoteEvent(
            midi=clamped_midi,
            pitch=midi_to_pitch(clamped_midi),
            start_beat=clamped_start,
            duration_beats=clamped_dur,
            velocity=clamped_vel,
        ),
        trimmed_tail,
    )


def _unique_track_name(base_name: str, used_names: set[str]) -> str:
    candidate = base_name
    suffix = 2
    while candidate in used_names:
        tail = f" {suffix}"
        candidate = f"{base_name[: 120 - len(tail)]}{tail}"
        suffix += 1
    used_names.add(candidate)
    return candidate


def import_midi_bytes(
    raw_bytes: bytes,
    *,
    filename: str = "imported.mid",
) -> ImportMidiResponse:
    """Parse a Type 0 or Type 1 Standard MIDI File into editable Bar1 tracks."""
    if not raw_bytes:
        raise ValueError("Uploaded MIDI file is empty.")

    try:
        midi_file = mido.MidiFile(file=io.BytesIO(raw_bytes))
    except Exception as exc:
        raise ValueError(f"Could not parse MIDI file: {exc}") from exc

    tpb = midi_file.ticks_per_beat
    if not isinstance(tpb, int) or tpb <= 0:
        raise ValueError("MIDI file has an invalid ticks-per-beat header.")

    clean_filename = _sanitize_text(filename, max_length=255) or "imported.mid"
    warnings: list[str] = []

    detected_bpm: int | None = None
    bpm_clamped_from: int | None = None
    detected_root = "C"
    has_key_sig = False
    key_sig_is_minor = False
    non_4_4_time_sig: tuple[int, int] | None = None

    skipped_drum_notes = 0
    truncated_notes = 0

    # Keyed by (source_track_index, channel) -> list of raw (start_beat, midi, dur_beats, velocity)
    channel_notes: dict[tuple[int, int], list[tuple[float, int, float, int]]] = defaultdict(list)
    channel_programs: dict[tuple[int, int], int] = {}
    track_names: dict[int, str] = {}
    track_channel_order: list[tuple[int, int]] = []
    seen_track_channels: set[tuple[int, int]] = set()

    for track_idx, midi_track in enumerate(midi_file.tracks):
        abs_ticks = 0
        active: dict[tuple[int, int], deque[tuple[int, int]]] = defaultdict(deque)
        for msg in midi_track:
            abs_ticks += msg.time
            msg_type = msg.type
            if msg_type == "set_tempo" and detected_bpm is None:
                raw_bpm = round(mido.tempo2bpm(msg.tempo))
                if raw_bpm < MIN_BPM:
                    bpm_clamped_from = raw_bpm
                    detected_bpm = MIN_BPM
                elif raw_bpm > MAX_BPM:
                    bpm_clamped_from = raw_bpm
                    detected_bpm = MAX_BPM
                else:
                    detected_bpm = raw_bpm
            elif msg_type == "time_signature" and non_4_4_time_sig is None:
                numerator = int(getattr(msg, "numerator", 4))
                denominator = int(getattr(msg, "denominator", 4))
                if numerator != 4 or denominator != 4:
                    non_4_4_time_sig = (numerator, denominator)
            elif msg_type == "key_signature" and not has_key_sig:
                raw_key = str(getattr(msg, "key", "C"))
                match = _KEY_ROOT_PREFIX_RE.match(raw_key)
                if match:
                    detected_root = _normalize_key_root(match.group(1))
                    has_key_sig = True
                    key_sig_is_minor = raw_key.endswith("m")
            elif msg_type == "track_name" and track_idx not in track_names:
                cleaned = _sanitize_text(str(getattr(msg, "name", "")), max_length=120)
                if cleaned:
                    track_names[track_idx] = cleaned
            elif msg_type == "program_change":
                channel = int(getattr(msg, "channel", 0))
                if channel != DRUM_CHANNEL:
                    key = (track_idx, channel)
                    channel_programs.setdefault(key, int(msg.program))
            elif msg_type == "note_on" and msg.velocity > 0:
                channel = int(getattr(msg, "channel", 0))
                if channel == DRUM_CHANNEL:
                    skipped_drum_notes += 1
                    continue
                active[(channel, int(msg.note))].append((abs_ticks, int(msg.velocity)))
            elif msg_type == "note_off" or (msg_type == "note_on" and msg.velocity == 0):
                channel = int(getattr(msg, "channel", 0))
                if channel == DRUM_CHANNEL:
                    continue
                queue = active.get((channel, int(msg.note)))
                if not queue:
                    continue
                start_tick, velocity = queue.popleft()
                start_beat = start_tick / tpb
                dur_beats = max(MIN_DURATION_BEATS, (abs_ticks - start_tick) / tpb)
                key = (track_idx, channel)
                if key not in seen_track_channels:
                    seen_track_channels.add(key)
                    track_channel_order.append(key)
                channel_notes[key].append((start_beat, int(msg.note), dur_beats, velocity))

        # Flush any unterminated notes at end of track.
        for (channel, midi_note), queue in active.items():
            while queue:
                start_tick, velocity = queue.popleft()
                start_beat = start_tick / tpb
                end_tick = max(abs_ticks, start_tick + max(1, tpb // 4))
                dur_beats = max(MIN_DURATION_BEATS, (end_tick - start_tick) / tpb)
                key = (track_idx, channel)
                if key not in seen_track_channels:
                    seen_track_channels.add(key)
                    track_channel_order.append(key)
                channel_notes[key].append((start_beat, midi_note, dur_beats, velocity))

    # Build clamped notes per track/channel.
    channels_per_source_track: dict[int, int] = defaultdict(int)
    clamped_groups: list[tuple[int, int, list[NoteEvent]]] = []
    all_key_events: list[tuple[float, int, float, int]] = []
    max_start_beat = 0.0

    for track_idx, channel in track_channel_order:
        raw_notes = channel_notes[(track_idx, channel)]
        raw_notes.sort(key=lambda item: (item[0], item[1]))
        notes: list[NoteEvent] = []
        for start_beat, midi_note, dur_beats, velocity in raw_notes:
            note_event, was_truncated = _clamp_note_event(
                start_beat, midi_note, dur_beats, velocity
            )
            if note_event is None:
                truncated_notes += 1
                continue
            if was_truncated:
                truncated_notes += 1
            notes.append(note_event)
            all_key_events.append(
                (
                    note_event.start_beat,
                    note_event.midi,
                    note_event.duration_beats,
                    note_event.velocity,
                )
            )
            if note_event.start_beat > max_start_beat:
                max_start_beat = note_event.start_beat
        if notes:
            channels_per_source_track[track_idx] += 1
            clamped_groups.append((track_idx, channel, notes))

    if not clamped_groups:
        if skipped_drum_notes > 0:
            raise ValueError(
                "MIDI file only contains channel 9 drum/percussion notes and no pitched "
                "tracks to import."
            )
        if truncated_notes > 0:
            raise ValueError("MIDI file contains no pitched notes within the first 8 bars.")
        raise ValueError("MIDI file contains no pitched notes to import.")

    inferred_bars: LoopBars = 8 if max_start_beat >= 16.0 else 4
    key_root, mode_family = detect_midi_key_and_mode(
        all_key_events,
        meta_root=detected_root,
        has_key_sig=has_key_sig,
        meta_is_minor=key_sig_is_minor,
    )
    key_mode: KeyMode = "minor" if mode_family == "minor" else "major"

    used_names: set[str] = set()
    summary_text = f"Imported from {clean_filename}"[:500]
    imported_tracks: list[TrackData] = []
    for track_idx, channel, notes in clamped_groups:
        program = channel_programs.get((track_idx, channel))
        instrument = map_gm_program_to_instrument(program)
        source_name = track_names.get(track_idx, "")
        if source_name and channels_per_source_track[track_idx] == 1:
            base_name = source_name
        elif source_name:
            base_name = f"{source_name} ({instrument.label})"[:120]
        else:
            base_name = instrument.label
        track_name = _unique_track_name(base_name, used_names)
        imported_tracks.append(
            TrackData(
                id=f"import-{uuid.uuid4().hex[:8]}",
                name=track_name,
                instrument_id=instrument.id,
                prompt="",
                musical_summary=summary_text,
                notes=notes,
                bars=inferred_bars,
            )
        )

    inferred_chords = infer_chords_from_tracks(
        imported_tracks,
        key_root=key_root,
        key_mode=key_mode,
        loop_bars=inferred_bars,
    )

    if skipped_drum_notes > 0:
        warnings.append(
            f"Skipped {skipped_drum_notes} GM percussion note(s) on MIDI channel 9 "
            "(Bar1 uses its built-in drum engine)."
        )
    if truncated_notes > 0:
        warnings.append(
            f"Clamped or omitted {truncated_notes} note(s) extending beyond Bar1's 8-bar "
            "(32-beat) limit."
        )
    if bpm_clamped_from is not None and detected_bpm is not None:
        warnings.append(
            f"Detected tempo {bpm_clamped_from} BPM was clamped to {detected_bpm} BPM "
            f"(supported range {MIN_BPM}-{MAX_BPM} BPM)."
        )
    if non_4_4_time_sig is not None:
        num, den = non_4_4_time_sig
        warnings.append(
            f"Detected {num}/{den} time signature; notes were mapped onto Bar1's 4/4 beat grid."
        )

    return ImportMidiResponse(
        filename=clean_filename,
        tracks=imported_tracks,
        bpm=detected_bpm if detected_bpm is not None else DEFAULT_IMPORT_BPM,
        bpm_detected=detected_bpm is not None,
        key_root=key_root,
        key_mode=key_mode,
        bars=inferred_bars,
        chords=inferred_chords,
        warnings=warnings,
    )
