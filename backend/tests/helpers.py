"""Shared typed builders and mock HTTP helpers for backend tests."""

from __future__ import annotations

import io
import json
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any

import httpx
import mido

from bar1_backend.catalog import LoopBars, MusicalRole
from bar1_backend.jev import JevClient, JevConfig
from bar1_backend.openrouter import OpenRouterClient, OpenRouterConfig
from bar1_backend.schemas import NoteEvent, TrackData
from bar1_backend.theory import midi_to_pitch, pitch_to_midi


def make_note(
    pitch_or_midi: int | str,
    start_beat: float,
    duration_beats: float = 1.0,
    velocity: int = 80,
) -> NoteEvent:
    """Build a NoteEvent from either a MIDI number or scientific pitch name."""
    if isinstance(pitch_or_midi, int):
        midi = pitch_or_midi
        pitch = midi_to_pitch(midi)
    else:
        pitch = pitch_or_midi
        midi = pitch_to_midi(pitch)
    return NoteEvent(
        midi=midi,
        pitch=pitch,
        start_beat=start_beat,
        duration_beats=duration_beats,
        velocity=velocity,
    )


def make_track(
    notes: list[NoteEvent] | None = None,
    *,
    track_id: str = "t1",
    name: str = "Track",
    instrument_id: str = "electric_piano_1",
    prompt: str = "warm chords",
    musical_summary: str = "Am9 groove",
    bars: LoopBars = 4,
    muted: bool = False,
    solo: bool = False,
    volume: float = 0.8,
    role: MusicalRole | None = None,
    locked_bars: list[int] | None = None,
    is_starter: bool = False,
) -> TrackData:
    """Build a TrackData fixture with sensible defaults."""
    resolved_notes = [make_note(60, 0.0, 2.0, 84)] if notes is None else notes
    return TrackData(
        id=track_id,
        name=name,
        instrument_id=instrument_id,
        prompt=prompt,
        musical_summary=musical_summary,
        role=role,
        notes=resolved_notes,
        bars=bars,
        muted=muted,
        solo=solo,
        volume=volume,
        locked_bars=[] if locked_bars is None else locked_bars,
        is_starter=is_starter,
    )


def tile_two_bar_bars(
    bars_payload: dict[str, list[list[str | float | int]]],
    *,
    instrument_id: str,
    name: str,
) -> TrackData:
    """Tile 2-bar few-shot bar tuples across 4 bars as a TrackData fixture."""
    notes: list[NoteEvent] = []
    for cycle in range(2):
        bar_offset = cycle * 8.0
        for bar_key, tuples in bars_payload.items():
            bar_idx = int(bar_key) - 1
            for raw_pitch, beat_in_bar, dur, vel in tuples:
                notes.append(
                    make_note(
                        str(raw_pitch),
                        round(bar_offset + bar_idx * 4.0 + float(beat_in_bar), 4),
                        duration_beats=float(dur),
                        velocity=int(vel),
                    )
                )
    notes.sort(key=lambda item: (item.start_beat, item.midi))
    return make_track(notes, track_id="fixture", name=name, instrument_id=instrument_id, bars=4)


def chat_completion_response(
    payload: dict[str, Any] | str,
    *,
    model: str = "deepseek/deepseek-v4.1-flash",
    prompt_tokens: int = 100,
    completion_tokens: int = 40,
    cost: float | None = None,
    status_code: int = 200,
) -> httpx.Response:
    """Build a mock OpenRouter chat completion HTTP response."""
    usage: dict[str, Any] = {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
    }
    if cost is not None:
        usage["cost"] = cost
    text = payload if isinstance(payload, str) else json.dumps(payload)
    return httpx.Response(
        status_code,
        json={
            "model": model,
            "choices": [{"message": {"content": text}}],
            "usage": usage,
        },
    )


@asynccontextmanager
async def mock_openrouter_client(
    handler: Callable[[httpx.Request], httpx.Response],
    **config_kwargs: Any,
) -> AsyncIterator[OpenRouterClient]:
    """Yield an OpenRouterClient backed by an httpx.MockTransport."""
    cfg_args: dict[str, Any] = {"api_key": "sk-test", **config_kwargs}
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        yield OpenRouterClient(config=OpenRouterConfig(**cfg_args), http_client=http_client)


@asynccontextmanager
async def mock_jev_client(
    handler: Callable[[httpx.Request], httpx.Response],
    **config_kwargs: Any,
) -> AsyncIterator[JevClient]:
    """Yield a JevClient backed by an httpx.MockTransport."""
    cfg_args: dict[str, Any] = {"api_key": "sk-test", "enabled": True, **config_kwargs}
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        yield JevClient(config=JevConfig(**cfg_args), http_client=http_client)


def make_test_midi(key: str = "D", notes: list[tuple[int, int, int]] | None = None) -> bytes:
    """Build an in-memory Type 1 MIDI clip from `(pitch, start_tick, dur_tick)` note tuples."""
    resolved_notes = [(62, 0, 240), (66, 240, 240)] if notes is None else notes
    mid = mido.MidiFile(type=1, ticks_per_beat=480)
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("key_signature", key=key, time=0))
    meta.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(meta)

    tr = mido.MidiTrack()
    for pitch, start_tick, dur_tick in resolved_notes:
        tr.append(mido.Message("note_on", note=pitch, velocity=85, channel=0, time=start_tick))
        tr.append(mido.Message("note_off", note=pitch, velocity=0, channel=0, time=dur_tick))
    tr.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(tr)
    buf = io.BytesIO()
    mid.save(file=buf)
    return buf.getvalue()
