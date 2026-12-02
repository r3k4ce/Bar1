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
});
