import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Soundfont } from "smplr";
import type { TrackData } from "../types/music";
import { LoopAudioEngine } from "./engine";

function createMockAudioContext() {
  const oscMock = {
    type: "sine",
    frequency: { setValueAtTime: vi.fn() },
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  const gainMock = {
    gain: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: vi.fn(),
  };
  return {
    state: "suspended" as AudioContextState,
    currentTime: 10,
    destination: {} as AudioDestinationNode,
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    createOscillator: vi.fn(() => oscMock),
    createGain: vi.fn(() => gainMock),
    oscMock,
    gainMock,
  };
}

function createMockSoundfont(): Soundfont & {
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
} {
  return {
    ready: Promise.resolve(),
    start: vi.fn(),
    stop: vi.fn(),
    dispose: vi.fn(),
  } as unknown as Soundfont & {
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  };
}

const sampleTrack: TrackData = {
  id: "t1",
  name: "Piano",
  instrument_id: "acoustic_grand_piano",
  prompt: "chords",
  musical_summary: "C major",
  notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 100 }],
  bars: 4,
  muted: false,
  solo: false,
  volume: 0.75,
};

describe("LoopAudioEngine", () => {
  let mockContext: ReturnType<typeof createMockAudioContext>;

  beforeEach(() => {
    vi.useFakeTimers();
    mockContext = createMockAudioContext();
    vi.stubGlobal(
      "AudioContext",
      vi.fn(function () {
        return mockContext;
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads soundfonts, schedules notes and metronome, and cleans up on stop/dispose", async () => {
    const sf = createMockSoundfont();
    const loadingStates: number[] = [];
    const engine = new LoopAudioEngine({
      onLoadingChange: (count) => loadingStates.push(count),
      createSoundfont: () => sf,
    });

    engine.updateState({
      tracks: [sampleTrack],
      bpm: 120,
      bars: 4,
      metronomeEnabled: true,
      swing: 0,
      swingGrid: "16th",
    });

    await engine.preloadInstruments([]);
    await engine.start();
    await engine.start(); // second start while playing is a no-op

    expect(mockContext.resume).toHaveBeenCalled();
    expect(sf.start).toHaveBeenCalledWith(
      expect.objectContaining({
        note: 60,
        velocity: 75,
      }),
    );
    expect(mockContext.createOscillator).toHaveBeenCalled();
    expect(loadingStates).toContain(1);
    expect(loadingStates.at(-1)).toBe(0);

    mockContext.currentTime = 11.03;
    expect(engine.getCurrentBeat()).toBeGreaterThan(0);

    engine.updateState({
      tracks: [sampleTrack],
      bpm: 130,
      bars: 8,
      metronomeEnabled: false,
      swing: 0.5,
      swingGrid: "16th",
    });
    vi.advanceTimersByTime(30);

    engine.stop();
    expect(sf.stop).toHaveBeenCalled();
    expect(engine.getCurrentBeat()).toBe(0);

    engine.dispose();
    expect(sf.dispose).toHaveBeenCalled();
    expect(mockContext.close).toHaveBeenCalled();
  });

  it("uses an 8-bar master cycle when any track is 8 bars even if state.bars is 4", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
    });
    const track4: TrackData = {
      ...sampleTrack,
      id: "t4",
      bars: 4,
      notes: [{ midi: 48, pitch: "C3", start_beat: 0, duration_beats: 1, velocity: 90 }],
    };
    const track8: TrackData = {
      ...sampleTrack,
      id: "t8",
      bars: 8,
      notes: [{ midi: 67, pitch: "G4", start_beat: 16, duration_beats: 1, velocity: 90 }],
    };

    engine.updateState({
      tracks: [track4, track8],
      bpm: 120,
      bars: 4,
      metronomeEnabled: false,
      swing: 0,
      swingGrid: "16th",
    });

    await engine.start();
    // At 120 BPM, 16 beats = 8 seconds. Move to beat 16.0 (anchorTime=10.03 -> 18.03s).
    mockContext.currentTime = 18.03;
    expect(engine.getCurrentBeat()).toBeCloseTo(16, 1);

    vi.advanceTimersByTime(30);
    const playedNotes = sf.start.mock.calls.map(
      (call) => (call[0] as { note: number }).note,
    );
    expect(playedNotes).toContain(48); // 4-bar track looped at beat 16
    expect(playedNotes).toContain(67); // 8-bar track played its bar-5 note

    engine.dispose();
  });
});
