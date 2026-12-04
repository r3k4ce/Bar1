"""Reference MIDI RAG library: bundled starter clips + user-uploaded .mid files."""

from __future__ import annotations

import io
import json
import re
import uuid
from pathlib import Path
from typing import Any

import mido

from bar1_backend.genres import GENRES_BY_ID
from bar1_backend.schemas import ReferenceClipMeta
from bar1_backend.theory import (
    BEATS_PER_BAR,
    LOOP_BARS,
    midi_to_pitch,
    root_semitone,
    transpose_pitch_name,
)

MAX_REFERENCE_BYTES = 256 * 1024
MAX_REFERENCE_BARS = 4
MAX_REFERENCE_NOTES = 48

_PACKAGE_DIR = Path(__file__).resolve().parent
_DEFAULT_BUILTIN_DIR = _PACKAGE_DIR / "reference_midis"
_DEFAULT_UPLOADS_DIR = _PACKAGE_DIR.parents[2] / "reference_midis" / "uploads"

_KEY_ROOT_PREFIX_RE = re.compile(r"^([A-G][#b]?)")


def _quantize_quarter(value: float, step: float = 0.25) -> float:
    return round(round(value / step) * step, 4)


def parse_midi_reference_bytes(
    raw_bytes: bytes,
    max_bars: int = MAX_REFERENCE_BARS,
) -> tuple[dict[str, list[list[Any]]], str, int]:
    """Parse raw .mid bytes into compact bar tuples (up to max_bars), root key, and count."""
    try:
        midi_file = mido.MidiFile(file=io.BytesIO(raw_bytes))
    except Exception as exc:
        raise ValueError(f"Could not parse MIDI file: {exc}") from exc

    tpb = max(1, midi_file.ticks_per_beat)
    detected_root = "C"
    max_beats = float(max_bars * BEATS_PER_BAR)

    extracted: list[tuple[float, int, float, int]] = []
    for track in midi_file.tracks:
        abs_ticks = 0
        active: dict[tuple[int, int], tuple[int, int]] = {}
        for msg in track:
            abs_ticks += msg.time
            if msg.type == "key_signature":
                raw_key = str(getattr(msg, "key", "C"))
                match = _KEY_ROOT_PREFIX_RE.match(raw_key)
                if match:
                    detected_root = match.group(1)
            elif msg.type == "note_on" and msg.velocity > 0:
                channel = getattr(msg, "channel", 0)
                if channel == 9:
                    continue
                active[(channel, msg.note)] = (abs_ticks, msg.velocity)
            elif msg.type == "note_off" or (msg.type == "note_on" and msg.velocity == 0):
                channel = getattr(msg, "channel", 0)
                started = active.pop((channel, msg.note), None)
                if started is None:
                    continue
                start_tick, velocity = started
                start_beat = _quantize_quarter(start_tick / tpb)
                if start_beat >= max_beats:
                    continue
                dur_beats = max(0.25, _quantize_quarter((abs_ticks - start_tick) / tpb))
                extracted.append((start_beat, msg.note, dur_beats, velocity))

    if not extracted:
        raise ValueError("MIDI file contained no pitched notes within the first bars.")

    extracted.sort(key=lambda item: (item[0], item[1]))
    trimmed = extracted[:MAX_REFERENCE_NOTES]

    bars: dict[str, list[list[Any]]] = {}
    for start_beat, midi_note, dur_beats, velocity in trimmed:
        bar_num = min(LOOP_BARS, max(1, int(start_beat // BEATS_PER_BAR) + 1))
        beat_in_bar = round(start_beat - (bar_num - 1) * BEATS_PER_BAR, 4)
        bars.setdefault(str(bar_num), []).append(
            [midi_to_pitch(midi_note), beat_in_bar, dur_beats, velocity]
        )
    return bars, detected_root, len(trimmed)


def _transpose_reference_bars(
    bars: dict[str, list[list[Any]]],
    source_root: str,
    target_root: str,
) -> dict[str, list[list[Any]]]:
    try:
        semitones = root_semitone(target_root) - root_semitone(source_root)
    except ValueError:
        semitones = 0
    if semitones > 6:
        semitones -= 12
    elif semitones < -6:
        semitones += 12

    out: dict[str, list[list[Any]]] = {}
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


def _compile_starter_midi(
    notes: list[tuple[int, float, float, int]],
    program: int,
    key_sig: str = "Cm",
) -> bytes:
    tpb = 480
    mid = mido.MidiFile(type=1, ticks_per_beat=tpb)
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("key_signature", key=key_sig, time=0))
    meta.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(meta)

    tr = mido.MidiTrack()
    tr.append(mido.Message("program_change", program=program, channel=0, time=0))
    edges: list[tuple[int, int, int, int]] = []
    for pitch, start, dur, vel in notes:
        s_tick = round(start * tpb)
        e_tick = max(s_tick + 60, round((start + dur) * tpb))
        edges.append((s_tick, 1, pitch, vel))
        edges.append((e_tick, 0, pitch, 0))
    edges.sort(key=lambda e: (e[0], e[1], e[2]))
    cursor = 0
    for tick, is_on, pitch, vel in edges:
        delta = tick - cursor
        cursor = tick
        tr.append(
            mido.Message(
                "note_on" if is_on else "note_off",
                note=pitch,
                velocity=vel,
                channel=0,
                time=delta,
            )
        )
    tr.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(tr)
    buf = io.BytesIO()
    mid.save(file=buf)
    return buf.getvalue()


_STARTER_SPECS: tuple[tuple[str, str, str, int, str, list[tuple[int, float, float, int]]], ...] = (
    (
        "builtin-lofi",
        "Starter: Neo-Soul Rhodes 9ths",
        "lofi_neosoul",
        4,
        "Cm",
        [
            (60, 0.0, 2.5, 74),
            (63, 0.0, 2.5, 78),
            (67, 0.0, 2.5, 76),
            (70, 0.0, 2.5, 72),
            (74, 0.0, 2.5, 70),
            (56, 3.5, 1.5, 78),
            (60, 3.5, 1.5, 74),
            (63, 3.5, 1.5, 76),
            (67, 3.5, 1.5, 72),
            (53, 5.5, 2.0, 76),
            (56, 5.5, 2.0, 74),
            (60, 5.5, 2.0, 78),
            (63, 5.5, 2.0, 72),
        ],
    ),
    (
        "builtin-deep-house",
        "Starter: Deep House Dorian Stabs",
        "deep_house",
        4,
        "Cm",
        [
            (63, 0.75, 0.5, 90),
            (67, 0.75, 0.5, 86),
            (70, 0.75, 0.5, 84),
            (74, 0.75, 0.5, 82),
            (63, 2.5, 0.75, 92),
            (67, 2.5, 0.75, 88),
            (70, 2.5, 0.75, 86),
            (65, 4.0, 0.5, 84),
            (68, 4.0, 0.5, 82),
            (72, 4.0, 0.5, 86),
            (63, 7.25, 0.5, 78),
            (67, 7.25, 0.5, 76),
        ],
    ),
    (
        "builtin-jazz",
        "Starter: Jazz ii-V-I Comping",
        "jazz_swing",
        0,
        "C",
        [
            (53, 0.0, 0.75, 76),
            (60, 0.0, 0.75, 74),
            (64, 0.0, 0.75, 78),
            (53, 1.5, 1.25, 84),
            (60, 1.5, 1.25, 80),
            (64, 1.5, 1.25, 82),
            (53, 4.5, 0.5, 74),
            (59, 4.5, 0.5, 78),
            (64, 4.5, 0.5, 76),
            (53, 6.5, 1.0, 82),
            (59, 6.5, 1.0, 80),
            (64, 6.5, 1.0, 84),
        ],
    ),
    (
        "builtin-bossa",
        "Starter: Bossa Clave Nylon",
        "bossa_nova",
        24,
        "C",
        [
            (64, 0.0, 0.75, 76),
            (67, 0.0, 0.75, 74),
            (71, 0.0, 0.75, 72),
            (64, 1.5, 1.0, 82),
            (67, 1.5, 1.0, 78),
            (71, 1.5, 1.0, 76),
            (64, 3.0, 0.75, 78),
            (67, 3.0, 0.75, 74),
            (64, 4.5, 0.75, 74),
            (67, 4.5, 0.75, 72),
            (64, 6.0, 1.0, 80),
            (67, 6.0, 1.0, 76),
            (64, 7.5, 0.5, 72),
            (67, 7.5, 0.5, 70),
        ],
    ),
    (
        "builtin-funk",
        "Starter: Funk 16th Pocket Bass",
        "funk",
        33,
        "Cm",
        [
            (36, 0.0, 0.5, 108),
            (36, 0.75, 0.25, 82),
            (39, 1.5, 0.25, 88),
            (43, 2.25, 0.25, 84),
            (46, 2.75, 0.25, 92),
            (48, 3.25, 0.35, 96),
            (36, 4.0, 0.35, 104),
            (41, 5.0, 0.5, 94),
            (43, 6.5, 0.25, 86),
            (46, 7.0, 0.25, 90),
            (48, 7.5, 0.25, 94),
        ],
    ),
    (
        "builtin-synthwave",
        "Starter: Synthwave Octave Pulse",
        "synthwave",
        38,
        "Cm",
        [
            (36, 0.0, 0.35, 96),
            (36, 0.5, 0.35, 88),
            (48, 1.0, 0.35, 92),
            (36, 1.5, 0.35, 88),
            (36, 2.0, 0.35, 94),
            (36, 2.5, 0.35, 86),
            (48, 3.0, 0.35, 92),
            (36, 3.5, 0.35, 88),
            (32, 4.0, 0.35, 96),
            (32, 4.5, 0.35, 88),
            (44, 5.0, 0.35, 92),
            (34, 7.5, 0.35, 88),
        ],
    ),
    (
        "builtin-classic-trance",
        "Starter: Classic Trance 16th Arp",
        "classic_trance",
        81,
        "Cm",
        [
            (72, 0.0, 0.25, 88),
            (67, 0.25, 0.25, 78),
            (75, 0.5, 0.25, 94),
            (67, 0.75, 0.25, 78),
            (74, 1.0, 0.25, 90),
            (67, 1.25, 0.25, 78),
            (75, 1.5, 0.25, 96),
            (67, 1.75, 0.25, 80),
            (72, 2.0, 0.25, 88),
            (67, 2.25, 0.25, 78),
            (75, 2.5, 0.25, 94),
            (67, 2.75, 0.25, 80),
            (77, 3.0, 0.25, 96),
            (75, 3.25, 0.25, 90),
            (74, 3.5, 0.5, 92),
            (72, 4.0, 1.25, 98),
            (70, 5.5, 0.5, 88),
            (67, 6.0, 1.25, 94),
            (75, 7.5, 0.5, 96),
        ],
    ),
)


class ReferenceLibrary:
    """Manages bundled starter and user-uploaded reference MIDI files."""

    def __init__(
        self,
        builtin_dir: Path | None = None,
        uploads_dir: Path | None = None,
    ) -> None:
        self._builtin_dir = builtin_dir or _DEFAULT_BUILTIN_DIR
        self._uploads_dir = uploads_dir or _DEFAULT_UPLOADS_DIR
        self._ensure_starters()

    def _ensure_starters(self) -> None:
        self._builtin_dir.mkdir(parents=True, exist_ok=True)
        for ref_id, _name, _genre, program, key_sig, notes in _STARTER_SPECS:
            target = self._builtin_dir / f"{ref_id}.mid"
            if not target.exists():
                target.write_bytes(_compile_starter_midi(notes, program=program, key_sig=key_sig))

    def _index_path(self) -> Path:
        return self._uploads_dir / "index.json"

    def _read_upload_index(self) -> list[dict[str, Any]]:
        index_path = self._index_path()
        if not index_path.exists():
            return []
        try:
            raw = json.loads(index_path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, list) else []
        except (OSError, ValueError):
            return []

    def _write_upload_index(self, entries: list[dict[str, Any]]) -> None:
        self._uploads_dir.mkdir(parents=True, exist_ok=True)
        self._index_path().write_text(json.dumps(entries, indent=2), encoding="utf-8")

    def list_references(self) -> list[ReferenceClipMeta]:
        """List all bundled starter and user-uploaded reference MIDI clips."""
        clips: list[ReferenceClipMeta] = []
        for ref_id, name, genre_id, _prog, key_sig, notes in _STARTER_SPECS:
            clips.append(
                ReferenceClipMeta(
                    id=ref_id,
                    name=name,
                    genre_id=genre_id,
                    key_root=key_sig.rstrip("m"),
                    note_count=len(notes),
                    source="builtin",
                )
            )
        for entry in self._read_upload_index():
            try:
                clips.append(ReferenceClipMeta.model_validate(entry))
            except Exception:
                continue
        return clips

    def save_uploaded_reference(
        self,
        filename: str,
        raw_bytes: bytes,
        genre_id: str | None = None,
        custom_name: str | None = None,
    ) -> ReferenceClipMeta:
        """Validate, parse, and store a user-uploaded .mid reference file."""
        clean_name = Path(filename).name
        if not clean_name.lower().endswith((".mid", ".midi")):
            raise ValueError("Reference file must have a .mid or .midi extension.")
        if not raw_bytes or len(raw_bytes) > MAX_REFERENCE_BYTES:
            raise ValueError("Reference MIDI file must be between 1 byte and 256 KB.")
        if genre_id and genre_id not in GENRES_BY_ID:
            genre_id = None

        _bars, key_root, note_count = parse_midi_reference_bytes(raw_bytes)
        ref_id = f"up-{uuid.uuid4().hex[:10]}"
        self._uploads_dir.mkdir(parents=True, exist_ok=True)
        (self._uploads_dir / f"{ref_id}.mid").write_bytes(raw_bytes)

        meta = ReferenceClipMeta(
            id=ref_id,
            name=(custom_name or "").strip() or Path(clean_name).stem[:80] or "Uploaded MIDI",
            genre_id=genre_id,
            key_root=key_root,
            note_count=note_count,
            source="upload",
        )
        entries = self._read_upload_index()
        entries.append(meta.model_dump())
        self._write_upload_index(entries)
        return meta

    def delete_uploaded_reference(self, ref_id: str) -> bool:
        """Delete a user-uploaded reference MIDI file; returns False if not found/builtin."""
        entries = self._read_upload_index()
        kept = [item for item in entries if item.get("id") != ref_id]
        if len(kept) == len(entries):
            return False
        self._write_upload_index(kept)
        midi_path = self._uploads_dir / f"{ref_id}.mid"
        if midi_path.exists():
            midi_path.unlink()
        return True

    def _load_clip_bytes(self, ref_id: str) -> bytes | None:
        builtin_path = self._builtin_dir / f"{ref_id}.mid"
        if builtin_path.exists():
            return builtin_path.read_bytes()
        upload_path = self._uploads_dir / f"{ref_id}.mid"
        if upload_path.exists():
            return upload_path.read_bytes()
        return None

    def retrieve_reference_context(
        self,
        genre_id: str | None,
        reference_id: str | None,
        target_key_root: str,
    ) -> tuple[str | None, str | None]:
        """Select the best matching reference MIDI clip and format transposed compact bars."""
        if reference_id == "none":
            return None, None

        clips = self.list_references()
        selected: ReferenceClipMeta | None = None
        if reference_id and reference_id != "auto":
            selected = next((clip for clip in clips if clip.id == reference_id), None)
        elif genre_id:
            # Prefer user uploads tagged with this genre over bundled starters.
            uploads = [c for c in clips if c.source == "upload" and c.genre_id == genre_id]
            builtins = [c for c in clips if c.source == "builtin" and c.genre_id == genre_id]
            selected = uploads[0] if uploads else (builtins[0] if builtins else None)

        if selected is None:
            return None, None

        raw_bytes = self._load_clip_bytes(selected.id)
        if raw_bytes is None:
            return None, None

        bars, source_root, _count = parse_midi_reference_bytes(raw_bytes)
        transposed = _transpose_reference_bars(
            bars, source_root=source_root, target_root=target_key_root
        )
        return selected.name, json.dumps(transposed, separators=(",", ":"))
