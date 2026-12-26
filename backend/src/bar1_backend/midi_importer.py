"""Standard MIDI File (Type 0 & Type 1) streaming importer."""

from __future__ import annotations

import struct
import unicodedata
import uuid
from collections import defaultdict, deque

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

_INSTRUMENT_BY_GM_PROGRAM: dict[int, InstrumentSpec] = {
    inst.gm_program: inst for inst in INSTRUMENTS
}

# SMF key signature meta event (0xFF 0x59): (signed sharps/flats, mode) -> (root, is_minor)
_KEY_SIGNATURE_DECODE: dict[tuple[int, int], tuple[str, bool]] = {
    (-7, 0): ("Cb", False),
    (-6, 0): ("Gb", False),
    (-5, 0): ("Db", False),
    (-4, 0): ("Ab", False),
    (-3, 0): ("Eb", False),
    (-2, 0): ("Bb", False),
    (-1, 0): ("F", False),
    (0, 0): ("C", False),
    (1, 0): ("G", False),
    (2, 0): ("D", False),
    (3, 0): ("A", False),
    (4, 0): ("E", False),
    (5, 0): ("B", False),
    (6, 0): ("F#", False),
    (7, 0): ("C#", False),
    (-7, 1): ("Ab", True),
    (-6, 1): ("Eb", True),
    (-5, 1): ("Bb", True),
    (-4, 1): ("F", True),
    (-3, 1): ("C", True),
    (-2, 1): ("G", True),
    (-1, 1): ("D", True),
    (0, 1): ("A", True),
    (1, 1): ("E", True),
    (2, 1): ("B", True),
    (3, 1): ("F#", True),
    (4, 1): ("C#", True),
    (5, 1): ("G#", True),
    (6, 1): ("D#", True),
    (7, 1): ("A#", True),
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


def _read_vlq(view: memoryview, pos: int, end: int) -> tuple[int, int]:
    """Read a Standard MIDI File variable-length quantity (up to 4 bytes)."""
    value = 0
    for _ in range(4):
        if pos >= end:
            raise ValueError("Could not parse MIDI file: truncated variable-length quantity.")
        byte = view[pos]
        pos += 1
        value = (value << 7) | (byte & 0x7F)
        if not (byte & 0x80):
            return value, pos
    raise ValueError("Could not parse MIDI file: variable-length quantity exceeds 4 bytes.")


def _parse_smf_header(view: memoryview) -> tuple[int, int]:
    """Validate the MThd header and return (ticks_per_beat, first_chunk_offset)."""
    total_len = len(view)
    if total_len < 14:
        raise ValueError("Could not parse MIDI file: truncated MThd header.")
    if view[0:4] != b"MThd":
        raise ValueError("Could not parse MIDI file: missing MThd header.")

    header_len = struct.unpack_from(">I", view, 4)[0]
    if header_len < 6 or 8 + header_len > total_len:
        raise ValueError("Could not parse MIDI file: invalid MThd header length.")

    file_format, _num_tracks, division = struct.unpack_from(">HHH", view, 8)
    if file_format not in (0, 1, 2):
        raise ValueError(f"Could not parse MIDI file: unsupported SMF format {file_format}.")
    if (division & 0x8000) or division <= 0:
        raise ValueError("MIDI file has an invalid ticks-per-beat header.")

    return division, 8 + header_len


def import_midi_bytes(
    raw_bytes: bytes,
    *,
    filename: str = "imported.mid",
) -> ImportMidiResponse:
    """Parse a Type 0 or Type 1 Standard MIDI File into editable Bar1 tracks."""
    if not raw_bytes:
        raise ValueError("Uploaded MIDI file is empty.")

    view = memoryview(raw_bytes)
    tpb, offset = _parse_smf_header(view)
    total_len = len(view)
    max_ticks = int(MAX_IMPORT_BEATS * tpb)

    clean_filename = _sanitize_text(filename, max_length=255) or "imported.mid"
    warnings: list[str] = []

    detected_bpm: int | None = None
    bpm_clamped_from: int | None = None
    detected_root = "C"
    has_key_sig = False
    key_sig_is_minor = False
    non_4_4_time_sig: tuple[int, int] | None = None

    skipped_drum_notes = 0
    has_truncated_data = False

    # Keyed by (source_track_index, channel) -> list of raw (start_beat, midi, dur_beats, velocity)
    channel_notes: dict[tuple[int, int], list[tuple[float, int, float, int]]] = defaultdict(list)
    channel_programs: dict[tuple[int, int], int] = {}
    track_names: dict[int, str] = {}
    track_channel_order: list[tuple[int, int]] = []
    seen_track_channels: set[tuple[int, int]] = set()

    track_idx = 0
    while offset < total_len:
        if offset + 8 > total_len:
            raise ValueError("Could not parse MIDI file: truncated chunk header.")
        chunk_type = view[offset : offset + 4]
        chunk_len = struct.unpack_from(">I", view, offset + 4)[0]
        chunk_start = offset + 8
        chunk_end = chunk_start + chunk_len
        if chunk_end > total_len:
            raise ValueError("Could not parse MIDI file: truncated chunk payload.")
        offset = chunk_end

        if chunk_type != b"MTrk":
            continue

        abs_ticks = 0
        running_status = 0
        pos = chunk_start
        active: dict[tuple[int, int], deque[tuple[int, int]]] = defaultdict(deque)

        while pos < chunk_end:
            delta, pos = _read_vlq(view, pos, chunk_end)
            abs_ticks += delta
            if pos >= chunk_end:
                raise ValueError("Could not parse MIDI file: unexpected end of track.")

            if abs_ticks > max_ticks:
                is_eot = (
                    view[pos] == 0xFF
                    and pos + 2 < chunk_end
                    and view[pos + 1] == 0x2F
                    and view[pos + 2] == 0x00
                )
                if not is_eot:
                    has_truncated_data = True
                break

            first_byte = view[pos]
            if first_byte >= 0x80:
                status = first_byte
                pos += 1
                running_status = status if status < 0xF0 else 0
            else:
                if running_status == 0:
                    raise ValueError("Could not parse MIDI file: invalid running status.")
                status = running_status

            if status < 0xF0:
                event_type = status & 0xF0
                channel = status & 0x0F
                if event_type in (0xC0, 0xD0):
                    if pos >= chunk_end:
                        raise ValueError("Could not parse MIDI file: truncated channel message.")
                    data1 = view[pos]
                    pos += 1
                    if event_type == 0xC0 and channel != DRUM_CHANNEL:
                        channel_programs.setdefault((track_idx, channel), data1)
                else:
                    if pos + 2 > chunk_end:
                        raise ValueError("Could not parse MIDI file: truncated channel message.")
                    data1 = view[pos]
                    data2 = view[pos + 1]
                    pos += 2
                    if event_type == 0x90 and data2 > 0:
                        if channel == DRUM_CHANNEL:
                            skipped_drum_notes += 1
                        elif abs_ticks >= max_ticks:
                            has_truncated_data = True
                        else:
                            active[(channel, data1)].append((abs_ticks, data2))
                    elif event_type == 0x80 or (event_type == 0x90 and data2 == 0):
                        if channel == DRUM_CHANNEL:
                            continue
                        queue = active.get((channel, data1))
                        if not queue:
                            continue
                        start_tick, velocity = queue.popleft()
                        start_beat = start_tick / tpb
                        dur_beats = max(MIN_DURATION_BEATS, (abs_ticks - start_tick) / tpb)
                        key = (track_idx, channel)
                        if key not in seen_track_channels:
                            seen_track_channels.add(key)
                            track_channel_order.append(key)
                        channel_notes[key].append((start_beat, data1, dur_beats, velocity))
            elif status == 0xFF:
                if pos >= chunk_end:
                    raise ValueError("Could not parse MIDI file: truncated meta event.")
                meta_type = view[pos]
                pos += 1
                meta_len, pos = _read_vlq(view, pos, chunk_end)
                meta_end = pos + meta_len
                if meta_end > chunk_end:
                    raise ValueError("Could not parse MIDI file: truncated meta event payload.")
                if meta_type == 0x2F:
                    pos = meta_end
                    break
                if meta_type == 0x51 and detected_bpm is None and meta_len == 3:
                    tempo = (view[pos] << 16) | (view[pos + 1] << 8) | view[pos + 2]
                    if tempo > 0:
                        raw_bpm = round(60_000_000 / tempo)
                        if raw_bpm < MIN_BPM:
                            bpm_clamped_from = raw_bpm
                            detected_bpm = MIN_BPM
                        elif raw_bpm > MAX_BPM:
                            bpm_clamped_from = raw_bpm
                            detected_bpm = MAX_BPM
                        else:
                            detected_bpm = raw_bpm
                elif meta_type == 0x58 and non_4_4_time_sig is None and meta_len >= 2:
                    numerator = view[pos]
                    den_pow = view[pos + 1]
                    if den_pow <= 16:
                        denominator = 1 << den_pow
                        if numerator != 4 or denominator != 4:
                            non_4_4_time_sig = (numerator, denominator)
                elif meta_type == 0x59 and not has_key_sig and meta_len == 2:
                    sf_raw = view[pos]
                    sf = sf_raw - 256 if sf_raw >= 128 else sf_raw
                    mi = view[pos + 1]
                    decoded_key = _KEY_SIGNATURE_DECODE.get((sf, mi))
                    if decoded_key is not None:
                        root_str, is_minor = decoded_key
                        detected_root = _normalize_key_root(root_str)
                        has_key_sig = True
                        key_sig_is_minor = is_minor
                elif meta_type == 0x03 and track_idx not in track_names and meta_len > 0:
                    raw_name = bytes(view[pos:meta_end]).decode("latin1")
                    cleaned = _sanitize_text(raw_name, max_length=120)
                    if cleaned:
                        track_names[track_idx] = cleaned
                pos = meta_end
            elif status in (0xF0, 0xF7):
                sysex_len, pos = _read_vlq(view, pos, chunk_end)
                sysex_end = pos + sysex_len
                if sysex_end > chunk_end:
                    raise ValueError("Could not parse MIDI file: truncated SysEx event.")
                pos = sysex_end
            else:
                raise ValueError(f"Could not parse MIDI file: unsupported status 0x{status:02x}.")

        # Flush any unterminated notes or notes still sounding past the 8-bar cutoff.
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

        track_idx += 1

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
                has_truncated_data = True
                continue
            if was_truncated:
                has_truncated_data = True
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
        if has_truncated_data:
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
    if has_truncated_data:
        warnings.append("Clamped or omitted notes extending beyond Bar1's 8-bar (32-beat) limit.")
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
