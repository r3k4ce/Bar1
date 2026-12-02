"""Deterministic swing, pocket, and humanization engine for 4-bar and 8-bar loops."""

from __future__ import annotations

import hashlib

from midi_comp_backend.catalog import SwingGrid
from midi_comp_backend.schemas import NoteEvent
from midi_comp_backend.theory import LOOP_BARS, MIN_DURATION_BEATS, loop_beats_for_bars


def _deterministic_unit(track_seed: str, index: int, channel: str) -> float:
    """Return a repeatable float in [-1.0, 1.0] derived from track_seed and note index."""
    digest = hashlib.md5(f"{track_seed}:{index}:{channel}".encode()).digest()
    raw = int.from_bytes(digest[:4], "big")
    return (raw / 0x7FFFFFFF) - 1.0


def apply_swing_to_beat(beat: float, swing_amount: float, swing_grid: SwingGrid) -> float:
    """Shift off-beat 8th or 16th subdivisions forward to match MPC/DAW swing feel."""
    if swing_amount <= 0.0:
        return beat

    if swing_grid == "8th":
        frac = beat % 1.0
        if abs(frac - 0.5) <= 0.05:
            return beat + swing_amount * (1.0 / 6.0)
        return beat

    # 16th-note swing: delay the 2nd and 4th 16ths inside each quarter-note beat.
    frac = beat % 0.5
    if abs(frac - 0.25) <= 0.04:
        return beat + swing_amount * (1.0 / 12.0)
    return beat


def apply_groove(
    notes: list[NoteEvent],
    swing_amount: float = 0.0,
    swing_grid: SwingGrid = "16th",
    humanize: float = 0.0,
    pocket_offset_beats: float = 0.0,
    track_seed: str = "",
    loop_bars: int = LOOP_BARS,
) -> list[NoteEvent]:
    """Apply deterministic swing, pocket lag/push, and humanization to a note list."""
    loop_beats = loop_beats_for_bars(loop_bars)
    if swing_amount <= 0.0 and humanize <= 0.0 and pocket_offset_beats == 0.0:
        return [note for note in notes if note.start_beat < loop_beats]

    grooved: list[NoteEvent] = []
    for idx, note in enumerate(notes):
        if note.start_beat >= loop_beats:
            continue
        beat = apply_swing_to_beat(note.start_beat, swing_amount, swing_grid)
        beat += pocket_offset_beats
        if humanize > 0.0:
            beat += _deterministic_unit(track_seed, idx, "time") * humanize

        clamped_beat = round(max(0.0, min(loop_beats - MIN_DURATION_BEATS, beat)), 4)
        max_dur = loop_beats - clamped_beat
        clamped_dur = round(max(MIN_DURATION_BEATS, min(note.duration_beats, max_dur)), 4)

        vel = note.velocity
        if humanize > 0.0:
            vel_delta = round(_deterministic_unit(track_seed, idx, "vel") * (humanize * 200.0))
            vel = max(1, min(127, vel + vel_delta))

        grooved.append(
            note.model_copy(
                update={
                    "start_beat": clamped_beat,
                    "duration_beats": clamped_dur,
                    "velocity": vel,
                }
            )
        )

    grooved.sort(key=lambda item: (item.start_beat, item.midi))
    return grooved
