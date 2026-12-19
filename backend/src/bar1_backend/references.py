"""Reference MIDI RAG library: bundled starter clips + user-uploaded .mid files."""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
import re
import statistics
import tempfile
import threading
import unicodedata
import uuid
from collections import OrderedDict
from collections.abc import Sequence
from functools import lru_cache
from pathlib import Path
from typing import Any

import mido

from bar1_backend.catalog import (
    KEY_ROOTS,
    KeyMode,
    ModeFamily,
    MusicalRole,
    as_musical_role,
    mode_family_for_key_mode,
)
from bar1_backend.genres import GENRES_BY_ID
from bar1_backend.midi_compiler import build_starter_midi_bytes
from bar1_backend.reference_starters import LEGACY_STARTER_ALIASES, STARTER_SPECS, StarterSpec
from bar1_backend.schemas import MAX_REFERENCE_NAME_LENGTH, ReferenceClipMeta
from bar1_backend.theory import (
    BEATS_PER_BAR,
    LOOP_BARS,
    group_onset_clusters,
    midi_to_pitch,
    root_semitone,
    transpose_bar_notes,
)

MAX_REFERENCE_BYTES = 256 * 1024
MAX_REFERENCE_BARS = 4
MAX_REFERENCE_NOTES = 48
_MAX_UPLOAD_CLIP_CACHE_SIZE = 64


def _sanitize_reference_name(value: str | None) -> str:
    """Strip control/newline characters, normalize whitespace, and cap reference name length."""
    if not value:
        return ""
    cleaned = "".join(" " if unicodedata.category(ch) == "Cc" else ch for ch in value)
    normalized = " ".join(cleaned.split())
    return normalized[:MAX_REFERENCE_NAME_LENGTH]


_PACKAGE_DIR = Path(__file__).resolve().parent
_DEFAULT_BUILTIN_DIR = _PACKAGE_DIR / "reference_midis"
_DEFAULT_UPLOADS_DIR = _PACKAGE_DIR.parents[2] / "reference_midis" / "uploads"

_KEY_ROOT_PREFIX_RE = re.compile(r"^([A-G][#b]?)")
_COMPATIBLE_ROLES: dict[MusicalRole, frozenset[MusicalRole]] = {
    "bass": frozenset({"bass"}),
    "chords": frozenset({"chords"}),
    "pad": frozenset({"pad", "chords"}),
    "arp": frozenset({"arp"}),
    "melody": frozenset({"melody"}),
    "counter_melody": frozenset({"counter_melody", "melody"}),
}


_KS_MAJOR_PROFILE: tuple[float, ...] = (
    6.35,
    2.23,
    3.48,
    2.33,
    4.38,
    4.09,
    2.52,
    5.19,
    2.39,
    3.66,
    2.29,
    2.88,
)
_KS_MINOR_PROFILE: tuple[float, ...] = (
    6.33,
    2.68,
    3.52,
    5.38,
    2.60,
    3.53,
    2.54,
    4.75,
    3.98,
    2.69,
    3.34,
    3.17,
)
_KS_OVERRIDE_MARGIN = 0.20


def _quantize_quarter(value: float, step: float = 0.25) -> float:
    return round(round(value / step) * step, 4)


def _pearson_corr(xs: list[float], ys: tuple[float, ...]) -> float:
    n = len(xs)
    if n == 0 or n != len(ys):
        return 0.0
    mean_x = sum(xs) / n
    mean_y = sum(ys) / n
    num = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys, strict=True))
    den_x = sum((x - mean_x) ** 2 for x in xs)
    den_y = sum((y - mean_y) ** 2 for y in ys)
    denom = math.sqrt(den_x * den_y)
    return (num / denom) if denom > 1e-12 else 0.0


def _density_bucket_from_label(label: str | None) -> str | None:
    if not label:
        return None
    low = label.strip().lower()
    if any(tok in low for tok in ("sparse", "minimal", "airy", "light", "open", "sustained")):
        return "sparse"
    if any(tok in low for tok in ("dense", "busy", "driving", "energetic", "fast", "active")):
        return "dense"
    if any(tok in low for tok in ("balanced", "moderate", "medium", "groove", "steady")):
        return "balanced"
    return None


def _clip_density_bucket(clip: ReferenceClipMeta) -> str:
    if clip.note_count <= 12:
        return "sparse"
    if clip.note_count <= 28:
        return "balanced"
    return "dense"


def _extract_midi_notes(
    raw_bytes: bytes,
    max_bars: int = MAX_REFERENCE_BARS,
) -> tuple[list[tuple[float, int, float, int]], str, bool, bool]:
    """Parse raw .mid bytes into unquantized `(start_beat, midi, dur_beats, vel)` events."""
    try:
        midi_file = mido.MidiFile(file=io.BytesIO(raw_bytes))
    except Exception as exc:
        raise ValueError(f"Could not parse MIDI file: {exc}") from exc

    tpb = max(1, midi_file.ticks_per_beat)
    detected_root = "C"
    has_key_sig = False
    key_sig_is_minor = False
    max_beats = float(max_bars * BEATS_PER_BAR)

    non_empty_tracks: list[list[tuple[float, int, float, int]]] = []
    for track in midi_file.tracks:
        abs_ticks = 0
        active: dict[tuple[int, int], tuple[int, int]] = {}
        track_notes: list[tuple[float, int, float, int]] = []
        for msg in track:
            abs_ticks += msg.time
            if msg.type == "key_signature":
                raw_key = str(getattr(msg, "key", "C"))
                match = _KEY_ROOT_PREFIX_RE.match(raw_key)
                if match:
                    detected_root = match.group(1)
                    has_key_sig = True
                    key_sig_is_minor = raw_key.endswith("m")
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
                start_beat = start_tick / tpb
                if _quantize_quarter(start_beat) >= max_beats:
                    continue
                dur_beats = max(0.0625, (abs_ticks - start_tick) / tpb)
                track_notes.append((start_beat, msg.note, dur_beats, velocity))
        if track_notes:
            track_notes.sort(key=lambda item: (item[0], item[1]))
            non_empty_tracks.append(track_notes)

    if not non_empty_tracks:
        raise ValueError("MIDI file contained no pitched notes within the first bars.")

    if len(non_empty_tracks) == 1:
        extracted = non_empty_tracks[0]
    else:
        extracted = max(non_empty_tracks, key=lambda notes: (len(notes), -notes[0][0]))

    return extracted, detected_root, has_key_sig, key_sig_is_minor


def detect_midi_key_and_mode(
    events: list[tuple[float, int, float, int]],
    meta_root: str,
    has_key_sig: bool,
    meta_is_minor: bool,
) -> tuple[str, ModeFamily]:
    """Infer MIDI key root and mode family using Krumhansl-Schmuckler correlation."""
    if not events:
        return meta_root, ("minor" if meta_is_minor else "major")

    ordered = sorted(events, key=lambda item: (item[0], item[1]))
    clusters = group_onset_clusters(ordered, 0.08, lambda item: item[0])

    global_min_midi = min(midi for _start, midi, _dur, _vel in ordered)
    hist = [0.0] * 12
    for cluster in clusters:
        cluster_min = min(midi for _start, midi, _dur, _vel in cluster)
        for _start, midi, dur, _vel in cluster:
            is_bass_or_lowest = (
                (len(cluster) >= 2 and midi == cluster_min) or midi < 55 or midi == global_min_midi
            )
            weight = max(0.0625, dur) * (1.5 if is_bass_or_lowest else 1.0)
            hist[midi % 12] += weight

    best_pc = 0
    best_mode: ModeFamily = "major"
    best_corr = -2.0
    c_major_corr = _pearson_corr(hist, _KS_MAJOR_PROFILE)

    for pc in range(12):
        rotated = [hist[(pc + offset) % 12] for offset in range(12)]
        maj_corr = _pearson_corr(rotated, _KS_MAJOR_PROFILE)
        if maj_corr > best_corr:
            best_corr = maj_corr
            best_pc = pc
            best_mode = "major"
        min_corr = _pearson_corr(rotated, _KS_MINOR_PROFILE)
        if min_corr > best_corr:
            best_corr = min_corr
            best_pc = pc
            best_mode = "minor"

    if not has_key_sig:
        return KEY_ROOTS[best_pc], best_mode

    distinct_pcs = sum(1 for weight in hist if weight > 0.0)
    total_weight = sum(hist)
    c_major_weight = sum(hist[pc] for pc in (0, 2, 4, 5, 7, 9, 11))
    c_major_ratio = (c_major_weight / total_weight) if total_weight > 0.0 else 1.0
    if (
        meta_root == "C"
        and not meta_is_minor
        and distinct_pcs >= 4
        and c_major_ratio < 0.80
        and (best_corr - c_major_corr) >= _KS_OVERRIDE_MARGIN
    ):
        return KEY_ROOTS[best_pc], best_mode

    root_pc = root_semitone(meta_root) % 12
    minor_score = 0
    major_score = 0
    for _start, midi_note, _dur, _vel in ordered:
        interval = (midi_note - root_pc) % 12
        if interval == 3:
            minor_score += 2
        elif interval in {8, 10}:
            minor_score += 1
        elif interval == 4:
            major_score += 2
        elif interval in {9, 11}:
            major_score += 1

    if minor_score > major_score:
        mode_family: ModeFamily = "minor"
    elif major_score > minor_score:
        mode_family = "major"
    else:
        mode_family = "minor" if meta_is_minor else "major"
    return meta_root, mode_family


def _events_to_bars(
    extracted: list[tuple[float, int, float, int]],
) -> tuple[dict[str, list[list[Any]]], int]:
    quantized = [
        (
            _quantize_quarter(start_beat),
            midi_note,
            max(0.25, _quantize_quarter(dur_beats)),
            velocity,
        )
        for start_beat, midi_note, dur_beats, velocity in extracted
    ]
    quantized.sort(key=lambda item: (item[0], item[1]))
    trimmed = quantized[:MAX_REFERENCE_NOTES]

    bars: dict[str, list[list[Any]]] = {}
    for start_beat, midi_note, dur_beats, velocity in trimmed:
        bar_num = min(LOOP_BARS, max(1, int(start_beat // BEATS_PER_BAR) + 1))
        beat_in_bar = round(start_beat - (bar_num - 1) * BEATS_PER_BAR, 4)
        bars.setdefault(str(bar_num), []).append(
            [midi_to_pitch(midi_note), beat_in_bar, dur_beats, velocity]
        )
    return bars, len(trimmed)


def _classify_midi_role(
    events: list[tuple[float, int, float, int]],
    mode_family: ModeFamily,
) -> tuple[MusicalRole, ModeFamily]:
    clusters = group_onset_clusters(events, 0.08, lambda item: item[0])

    poly_notes = sum(len(cluster) for cluster in clusters if len(cluster) >= 2)
    poly_note_ratio = poly_notes / len(events)
    poly_cluster_ratio = sum(1 for cluster in clusters if len(cluster) >= 2) / len(clusters)

    durations = [dur for _start, _midi, dur, _vel in events]
    median_dur = statistics.median(durations)
    mean_dur = sum(durations) / len(durations)

    if poly_note_ratio >= 0.40 or poly_cluster_ratio >= 0.35:
        role: MusicalRole = "pad" if median_dur >= 2.0 else "chords"
        return role, mode_family

    pitches = [float(midi) for _start, midi, _dur, _vel in events]
    median_midi = statistics.median(pitches)
    max_midi = max(pitches)
    if median_midi <= 53.0 and max_midi <= 58.0:
        return "bass", mode_family

    span_bars = max(1, int(max(start for start, _midi, _dur, _vel in events) // BEATS_PER_BAR) + 1)
    notes_per_bar = len(events) / span_bars
    cluster_starts = [cluster[0][0] for cluster in clusters]
    iois = [cluster_starts[idx + 1] - cluster_starts[idx] for idx in range(len(cluster_starts) - 1)]
    short_dur_ratio = sum(1 for dur in durations if dur <= 0.5 + 1e-9) / len(durations)
    short_ioi_ratio = (sum(1 for gap in iois if gap <= 0.55 + 1e-9) / len(iois)) if iois else 0.0

    if (notes_per_bar >= 5.0 and short_dur_ratio >= 0.75 and mean_dur <= 0.58) or (
        notes_per_bar >= 6.0 and short_ioi_ratio >= 0.70 and mean_dur <= 1.05
    ):
        return "arp", mode_family

    return "melody", mode_family


def _analyze_midi_reference_bytes(
    raw_bytes: bytes,
    max_bars: int = MAX_REFERENCE_BARS,
) -> tuple[dict[str, list[list[Any]]], str, int, MusicalRole, ModeFamily]:
    extracted, detected_root, has_key_sig, key_sig_is_minor = _extract_midi_notes(
        raw_bytes, max_bars=max_bars
    )
    resolved_root, mode_family = detect_midi_key_and_mode(
        extracted,
        meta_root=detected_root,
        has_key_sig=has_key_sig,
        meta_is_minor=key_sig_is_minor,
    )
    bars, note_count = _events_to_bars(extracted)
    role, detected_mode_family = _classify_midi_role(extracted, mode_family)
    return bars, resolved_root, note_count, role, detected_mode_family


def parse_midi_reference_bytes(
    raw_bytes: bytes,
    max_bars: int = MAX_REFERENCE_BARS,
) -> tuple[dict[str, list[list[Any]]], str, int]:
    """Parse raw .mid bytes into compact bar tuples (up to max_bars), root key, and count."""
    extracted, detected_root, has_key_sig, key_sig_is_minor = _extract_midi_notes(
        raw_bytes, max_bars=max_bars
    )
    resolved_root, _mode_family = detect_midi_key_and_mode(
        extracted,
        meta_root=detected_root,
        has_key_sig=has_key_sig,
        meta_is_minor=key_sig_is_minor,
    )
    bars, note_count = _events_to_bars(extracted)
    return bars, resolved_root, note_count


def detect_midi_role_and_mode(raw_bytes: bytes) -> tuple[MusicalRole, ModeFamily]:
    """Heuristically classify a MIDI clip's musical role and minor/major mode family."""
    events, detected_root, has_key_sig, key_sig_is_minor = _extract_midi_notes(raw_bytes)
    _resolved_root, mode_family = detect_midi_key_and_mode(
        events,
        meta_root=detected_root,
        has_key_sig=has_key_sig,
        meta_is_minor=key_sig_is_minor,
    )
    return _classify_midi_role(events, mode_family)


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
    return transpose_bar_notes(bars, semitones)


def _compile_starter_midi(
    notes: tuple[tuple[int, float, float, int], ...] | list[tuple[int, float, float, int]],
    program: int,
    key_sig: str = "Cm",
) -> bytes:
    return build_starter_midi_bytes(notes, program=program, key_sig=key_sig)


_BUILTIN_CLIPS: tuple[ReferenceClipMeta, ...] = tuple(
    ReferenceClipMeta(
        id=spec.id,
        name=spec.name,
        genre_id=spec.genre_id,
        key_root=spec.key_sig.rstrip("m"),
        note_count=len(spec.notes),
        source="builtin",
        role=spec.role,
        mode_family=spec.mode_family,
    )
    for spec in STARTER_SPECS
)
_STARTER_SPECS_BY_ID: dict[str, StarterSpec] = {spec.id: spec for spec in STARTER_SPECS}


@lru_cache(maxsize=64)
def _builtin_starter_bars(spec_id: str) -> tuple[dict[str, list[list[Any]]], str]:
    spec = _STARTER_SPECS_BY_ID[spec_id]
    tpb = 480
    max_beats = float(MAX_REFERENCE_BARS * BEATS_PER_BAR)
    extracted: list[tuple[float, int, float, int]] = []
    for midi_note, start, dur, vel in spec.notes:
        s_tick = round(start * tpb)
        e_tick = max(s_tick + 60, round((start + dur) * tpb))
        start_beat = s_tick / tpb
        if _quantize_quarter(start_beat) >= max_beats:
            continue
        dur_beats = max(0.0625, (e_tick - s_tick) / tpb)
        extracted.append((start_beat, midi_note, dur_beats, vel))
    extracted.sort(key=lambda item: (item[0], item[1]))

    match = _KEY_ROOT_PREFIX_RE.match(spec.key_sig)
    meta_root = match.group(1) if match else "C"
    meta_is_minor = spec.key_sig.endswith("m")
    resolved_root, _mode_family = detect_midi_key_and_mode(
        extracted,
        meta_root=meta_root,
        has_key_sig=match is not None,
        meta_is_minor=meta_is_minor,
    )
    bars, _count = _events_to_bars(extracted)
    return bars, resolved_root


class ReferenceLibrary:
    """Manages bundled starter and user-uploaded reference MIDI files."""

    def __init__(
        self,
        builtin_dir: Path | None = None,
        uploads_dir: Path | None = None,
        *,
        max_cached_uploads: int = _MAX_UPLOAD_CLIP_CACHE_SIZE,
    ) -> None:
        self._builtin_dir = builtin_dir or _DEFAULT_BUILTIN_DIR
        self._uploads_dir = uploads_dir or _DEFAULT_UPLOADS_DIR
        self._lock = threading.RLock()
        self._max_cached_uploads = max(1, max_cached_uploads)
        self._index_cache_stat: tuple[int, int] | None = None
        self._index_cache_entries: list[dict[str, Any]] | None = None
        self._index_cache_clips: tuple[ReferenceClipMeta, ...] | None = None
        self._clip_cache: OrderedDict[
            str, tuple[tuple[int, int], dict[str, list[list[Any]]], str]
        ] = OrderedDict()
        self._ensure_starters()

    def _ensure_starters(self) -> None:
        self._builtin_dir.mkdir(parents=True, exist_ok=True)
        for spec in STARTER_SPECS:
            target = self._builtin_dir / f"{spec.id}.mid"
            if not target.exists():
                target.write_bytes(
                    _compile_starter_midi(spec.notes, program=spec.program, key_sig=spec.key_sig)
                )

    def _index_path(self) -> Path:
        return self._uploads_dir / "index.json"

    @staticmethod
    def _validate_upload_entries(entries: list[dict[str, Any]]) -> tuple[ReferenceClipMeta, ...]:
        clips: list[ReferenceClipMeta] = []
        for entry in entries:
            try:
                if isinstance(entry, dict) and isinstance(entry.get("name"), str):
                    sanitized_name = _sanitize_reference_name(entry["name"])
                    if sanitized_name != entry["name"]:
                        entry = {
                            **entry,
                            "name": sanitized_name or "Uploaded MIDI",
                        }
                clips.append(ReferenceClipMeta.model_validate(entry))
            except Exception:
                continue
        return tuple(clips)

    def _clear_index_cache(self) -> None:
        self._index_cache_stat = None
        self._index_cache_entries = None
        self._index_cache_clips = None

    def _refresh_index_cache_locked(
        self,
    ) -> tuple[list[dict[str, Any]], tuple[ReferenceClipMeta, ...]]:
        index_path = self._index_path()
        try:
            st = index_path.stat()
        except OSError:
            self._clear_index_cache()
            return [], ()

        stat_key = (st.st_mtime_ns, st.st_size)
        if (
            self._index_cache_stat == stat_key
            and self._index_cache_entries is not None
            and self._index_cache_clips is not None
        ):
            return self._index_cache_entries, self._index_cache_clips

        try:
            raw = json.loads(index_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self._clear_index_cache()
            return [], ()

        if not isinstance(raw, list):
            self._clear_index_cache()
            return [], ()

        entries = [dict(item) for item in raw if isinstance(item, dict)]
        clips = self._validate_upload_entries(entries)
        self._index_cache_stat = stat_key
        self._index_cache_entries = entries
        self._index_cache_clips = clips
        return entries, clips

    def _read_upload_index(self) -> list[dict[str, Any]]:
        with self._lock:
            entries, _clips = self._refresh_index_cache_locked()
            return [dict(item) for item in entries]

    def _write_upload_index(self, entries: list[dict[str, Any]]) -> None:
        with self._lock:
            self._uploads_dir.mkdir(parents=True, exist_ok=True)
            index_path = self._index_path()
            payload = json.dumps(entries, indent=2)
            tmp_path: Path | None = None
            try:
                with tempfile.NamedTemporaryFile(
                    mode="w",
                    encoding="utf-8",
                    dir=self._uploads_dir,
                    prefix=".index-",
                    suffix=".tmp",
                    delete=False,
                ) as tmp_file:
                    tmp_file.write(payload)
                    tmp_path = Path(tmp_file.name)
                os.replace(tmp_path, index_path)
            except Exception:
                if tmp_path is not None and tmp_path.exists():
                    tmp_path.unlink(missing_ok=True)
                raise

            try:
                st = index_path.stat()
            except OSError:
                self._clear_index_cache()
                return
            cached_entries = [dict(item) for item in entries]
            self._index_cache_stat = (st.st_mtime_ns, st.st_size)
            self._index_cache_entries = cached_entries
            self._index_cache_clips = self._validate_upload_entries(cached_entries)

    def _cache_uploaded_clip(
        self,
        ref_id: str,
        stat_key: tuple[int, int],
        bars: dict[str, list[list[Any]]],
        source_root: str,
    ) -> None:
        with self._lock:
            self._clip_cache[ref_id] = (stat_key, bars, source_root)
            self._clip_cache.move_to_end(ref_id)
            while len(self._clip_cache) > self._max_cached_uploads:
                self._clip_cache.popitem(last=False)

    def _evict_cached_clip(self, ref_id: str) -> None:
        with self._lock:
            self._clip_cache.pop(ref_id, None)

    def list_references(self) -> list[ReferenceClipMeta]:
        """List all bundled starter and user-uploaded reference MIDI clips."""
        with self._lock:
            _entries, uploaded_clips = self._refresh_index_cache_locked()
        return [*_BUILTIN_CLIPS, *uploaded_clips]

    def save_uploaded_reference(
        self,
        filename: str,
        raw_bytes: bytes,
        genre_id: str | None = None,
        custom_name: str | None = None,
        role: MusicalRole | None = None,
    ) -> ReferenceClipMeta:
        """Validate, parse, auto-tag role/mode, and store a user-uploaded .mid reference file."""
        clean_name = Path(filename).name
        if not clean_name.lower().endswith((".mid", ".midi")):
            raise ValueError("Reference file must have a .mid or .midi extension.")
        if not raw_bytes or len(raw_bytes) > MAX_REFERENCE_BYTES:
            raise ValueError("Reference MIDI file must be between 1 byte and 256 KB.")
        if genre_id and genre_id not in GENRES_BY_ID:
            genre_id = None
        if role is not None and as_musical_role(role) is None:
            raise ValueError(f"Unsupported musical role: {role!r}")

        bars, key_root, note_count, detected_role, mode_family = _analyze_midi_reference_bytes(
            raw_bytes
        )
        resolved_role: MusicalRole = role if role is not None else detected_role

        ref_id = f"up-{uuid.uuid4().hex[:10]}"
        safe_name = (
            _sanitize_reference_name(custom_name)
            or _sanitize_reference_name(Path(clean_name).stem)
            or "Uploaded MIDI"
        )
        meta = ReferenceClipMeta(
            id=ref_id,
            name=safe_name,
            genre_id=genre_id,
            key_root=key_root,
            note_count=note_count,
            source="upload",
            role=resolved_role,
            mode_family=mode_family,
        )
        with self._lock:
            self._uploads_dir.mkdir(parents=True, exist_ok=True)
            midi_path = self._uploads_dir / f"{ref_id}.mid"
            midi_path.write_bytes(raw_bytes)
            st = midi_path.stat()
            entries = self._read_upload_index()
            entries.append(meta.model_dump())
            self._write_upload_index(entries)
            self._cache_uploaded_clip(ref_id, (st.st_mtime_ns, st.st_size), bars, key_root)
        return meta

    def delete_uploaded_reference(self, ref_id: str) -> bool:
        """Delete a user-uploaded reference MIDI file; returns False if not found/builtin."""
        with self._lock:
            entries = self._read_upload_index()
            kept = [item for item in entries if item.get("id") != ref_id]
            if len(kept) == len(entries):
                return False
            self._write_upload_index(kept)
            self._evict_cached_clip(ref_id)
            midi_path = self._uploads_dir / f"{ref_id}.mid"
            midi_path.unlink(missing_ok=True)
            return True

    def _resolve_clip_path(self, ref_id: str, *, source: str = "upload") -> Path | None:
        if source == "upload":
            upload_path = self._uploads_dir / f"{ref_id}.mid"
            if upload_path.is_file():
                return upload_path
            builtin_path = self._builtin_dir / f"{ref_id}.mid"
            return builtin_path if builtin_path.is_file() else None
        builtin_path = self._builtin_dir / f"{ref_id}.mid"
        if builtin_path.is_file():
            return builtin_path
        upload_path = self._uploads_dir / f"{ref_id}.mid"
        return upload_path if upload_path.is_file() else None

    def _load_clip_bytes(self, ref_id: str) -> bytes | None:
        clip_path = self._resolve_clip_path(ref_id, source="builtin")
        if clip_path is None:
            return None
        return clip_path.read_bytes()

    def _load_cached_clip_bars(
        self,
        ref_id: str,
        *,
        source: str = "upload",
    ) -> tuple[dict[str, list[list[Any]]], str] | None:
        clip_path = self._resolve_clip_path(ref_id, source=source)
        if clip_path is None:
            self._evict_cached_clip(ref_id)
            return None
        try:
            st = clip_path.stat()
        except OSError:
            self._evict_cached_clip(ref_id)
            return None

        stat_key = (st.st_mtime_ns, st.st_size)
        with self._lock:
            cached = self._clip_cache.get(ref_id)
            if cached is not None and cached[0] == stat_key:
                self._clip_cache.move_to_end(ref_id)
                return cached[1], cached[2]

        try:
            raw_bytes = clip_path.read_bytes()
        except OSError:
            self._evict_cached_clip(ref_id)
            return None

        bars, source_root, _count = parse_midi_reference_bytes(raw_bytes)
        self._cache_uploaded_clip(ref_id, stat_key, bars, source_root)
        return bars, source_root

    def retrieve_reference_context(
        self,
        genre_id: str | None,
        reference_id: str | None,
        target_key_root: str,
        role: MusicalRole | None = None,
        key_mode: KeyMode | None = None,
        prompt: str = "",
        density_label: str | None = None,
        *,
        clips: Sequence[ReferenceClipMeta] | None = None,
    ) -> tuple[str | None, str | None]:
        """Select the best role-safe reference MIDI clip and format transposed compact bars."""
        if reference_id == "none":
            return None, None

        catalog = clips if clips is not None else self.list_references()
        selected: ReferenceClipMeta | None = None
        if reference_id and reference_id != "auto":
            resolved_id = LEGACY_STARTER_ALIASES.get(reference_id, reference_id)
            selected = next((clip for clip in catalog if clip.id == resolved_id), None)
        elif genre_id and genre_id in GENRES_BY_ID:
            if role is None:
                candidates = [c for c in catalog if c.genre_id == genre_id]
            else:
                allowed_roles = _COMPATIBLE_ROLES.get(role)
                if allowed_roles is None:
                    return None, None
                candidates = [
                    c for c in catalog if c.genre_id == genre_id and c.role in allowed_roles
                ]

            if candidates:
                target_mode_family: ModeFamily | None = (
                    mode_family_for_key_mode(key_mode) if key_mode is not None else None
                )
                target_density = _density_bucket_from_label(density_label)

                def _candidate_score(clip: ReferenceClipMeta) -> tuple[bool, bool, bool, bool]:
                    return (
                        clip.source == "upload",
                        (clip.role == "chords") if role is None else (clip.role == role),
                        target_mode_family is not None and clip.mode_family == target_mode_family,
                        target_density is not None and _clip_density_bucket(clip) == target_density,
                    )

                best_score = max(_candidate_score(c) for c in candidates)
                top_candidates = sorted(
                    (c for c in candidates if _candidate_score(c) == best_score),
                    key=lambda c: c.id,
                )
                if len(top_candidates) == 1:
                    selected = top_candidates[0]
                else:
                    digest = hashlib.md5(f"{prompt}:{target_key_root}".encode()).hexdigest()
                    selected = top_candidates[int(digest, 16) % len(top_candidates)]

        if selected is None:
            return None, None

        if selected.source == "builtin" and selected.id in _STARTER_SPECS_BY_ID:
            bars, source_root = _builtin_starter_bars(selected.id)
        else:
            loaded = self._load_cached_clip_bars(selected.id, source=selected.source)
            if loaded is None:
                return None, None
            bars, source_root = loaded

        transposed = _transpose_reference_bars(
            bars, source_root=source_root, target_root=target_key_root
        )
        return selected.name, json.dumps(transposed, separators=(",", ":"))
