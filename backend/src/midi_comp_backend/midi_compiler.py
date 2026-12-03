"""Deterministic Standard MIDI File (Type 1) compiler built on mido."""

from __future__ import annotations

import io
from dataclasses import dataclass

import mido

from midi_comp_backend.catalog import get_instrument
from midi_comp_backend.genres import GENRES_BY_ID
from midi_comp_backend.groove import apply_groove
from midi_comp_backend.schemas import LoopSettings, TrackData
from midi_comp_backend.theory import (
    format_mido_key_signature,
    loop_beats_for_bars,
    tile_notes_to_bars,
)

TICKS_PER_BEAT = 480

# General MIDI allocates channel 9 (0-indexed) to percussion; skip it for pitched tracks.
_PITCHED_CHANNELS: tuple[int, ...] = tuple(ch for ch in range(16) if ch != 9)


@dataclass(frozen=True)
class _MidiNoteEdge:
    tick: int
    is_on: bool
    midi: int
    velocity: int


def allocate_channel(track_index: int) -> int:
    """Assign a pitched MIDI channel (0..15 excluding 9) for track_index."""
    return _PITCHED_CHANNELS[track_index % len(_PITCHED_CHANNELS)]


def select_audible_tracks(tracks: list[TrackData], include_muted: bool) -> list[TrackData]:
    """Filter tracks respecting solo/mute state unless include_muted is True."""
    if include_muted:
        return list(tracks)
    soloed = [track for track in tracks if track.solo]
    if soloed:
        return soloed
    return [track for track in tracks if not track.muted]


def _build_meta_track(settings: LoopSettings) -> mido.MidiTrack:
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(settings.bpm), time=0))
    meta.append(
        mido.MetaMessage(
            "time_signature",
            numerator=4,
            denominator=4,
            clocks_per_click=24,
            notated_32nd_notes_per_beat=8,
            time=0,
        )
    )
    meta.append(
        mido.MetaMessage(
            "key_signature",
            key=format_mido_key_signature(settings.key_root, settings.key_mode),
            time=0,
        )
    )
    meta.append(mido.MetaMessage("end_of_track", time=0))
    return meta


def _build_music_track(
    track: TrackData,
    channel: int,
    settings: LoopSettings,
    export_bars: int,
) -> mido.MidiTrack:
    spec = get_instrument(track.instrument_id)
    midi_track = mido.MidiTrack()
    midi_track.append(mido.MetaMessage("track_name", name=track.name[:64], time=0))
    midi_track.append(
        mido.Message("program_change", program=spec.gm_program, channel=channel, time=0)
    )

    loop_beats = loop_beats_for_bars(export_bars)
    loop_ticks = int(loop_beats * TICKS_PER_BEAT)
    genre_pack = GENRES_BY_ID.get(settings.genre)
    pocket = genre_pack.default_pocket_beats if genre_pack is not None else 0.0
    grooved_cycle = apply_groove(
        track.notes,
        swing_amount=settings.swing,
        swing_grid=settings.swing_grid,
        humanize=settings.humanize,
        pocket_offset_beats=pocket,
        track_seed=track.id,
        loop_bars=track.bars,
    )
    grooved_notes = (
        tile_notes_to_bars(grooved_cycle, source_bars=track.bars, target_bars=export_bars)
        if track.bars < export_bars
        else grooved_cycle
    )

    # Build overlap-safe on/off pairs per pitch so retriggers never leave stuck notes.
    intervals_by_pitch: dict[int, list[tuple[int, int, int]]] = {}
    for note in grooved_notes:
        if note.start_beat >= loop_beats:
            continue
        start_tick = max(0, min(loop_ticks - 1, round(note.start_beat * TICKS_PER_BEAT)))
        end_tick = max(
            start_tick + 1,
            min(loop_ticks, round((note.start_beat + note.duration_beats) * TICKS_PER_BEAT)),
        )
        scaled_velocity = max(1, min(127, round(note.velocity * track.volume)))
        intervals_by_pitch.setdefault(note.midi, []).append((start_tick, end_tick, scaled_velocity))

    edges: list[_MidiNoteEdge] = []
    for midi_note, intervals in intervals_by_pitch.items():
        intervals.sort(key=lambda item: item[0])
        for idx, (start_tick, end_tick, velocity) in enumerate(intervals):
            safe_end = end_tick
            if idx + 1 < len(intervals):
                next_start = intervals[idx + 1][0]
                if safe_end > next_start:
                    safe_end = next_start
            if safe_end <= start_tick:
                continue
            edges.append(
                _MidiNoteEdge(tick=start_tick, is_on=True, midi=midi_note, velocity=velocity)
            )
            edges.append(_MidiNoteEdge(tick=safe_end, is_on=False, midi=midi_note, velocity=0))

    # Process note_off before note_on at identical ticks to prevent overlapping triggers.
    edges.sort(key=lambda edge: (edge.tick, 0 if not edge.is_on else 1, edge.midi))

    cursor = 0
    for edge in edges:
        delta = max(0, edge.tick - cursor)
        cursor = edge.tick
        if edge.is_on:
            midi_track.append(
                mido.Message(
                    "note_on",
                    note=edge.midi,
                    velocity=edge.velocity,
                    channel=channel,
                    time=delta,
                )
            )
        else:
            midi_track.append(
                mido.Message(
                    "note_off",
                    note=edge.midi,
                    velocity=0,
                    channel=channel,
                    time=delta,
                )
            )

    end_delta = max(0, loop_ticks - cursor)
    midi_track.append(mido.MetaMessage("end_of_track", time=end_delta))
    return midi_track


def compile_loop_midi(
    settings: LoopSettings,
    tracks: list[TrackData],
    include_muted: bool = False,
) -> bytes:
    """Compile selected tracks into a Type 1 4-bar or 8-bar Standard MIDI File."""
    selected = select_audible_tracks(tracks, include_muted=include_muted)
    if not selected:
        raise ValueError("No audible tracks available to export.")

    export_bars = max(track.bars for track in selected)
    midi_file = mido.MidiFile(type=1, ticks_per_beat=TICKS_PER_BEAT)
    midi_file.tracks.append(_build_meta_track(settings))
    for idx, track in enumerate(selected):
        midi_file.tracks.append(
            _build_music_track(
                track,
                channel=allocate_channel(idx),
                settings=settings,
                export_bars=export_bars,
            )
        )

    buffer = io.BytesIO()
    midi_file.save(file=buffer)
    return buffer.getvalue()


def compile_track_midi(settings: LoopSettings, track: TrackData) -> bytes:
    """Compile a single track into a 4-bar or 8-bar Standard MIDI File."""
    return compile_loop_midi(settings=settings, tracks=[track], include_muted=True)
