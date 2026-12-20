import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Soundfont } from "smplr";
import { parseChordToMidiVoicing } from "../music/chords";
import { makeTrack } from "../test/fixtures";
import type { TrackData } from "../types/music";
import type { DrumEngineInterface } from "./drums/drumEngine";
import { LoopAudioEngine } from "./engine";
import * as scheduler from "./scheduler";

function createMockAudioContext() {
  return {
    state: "suspended" as AudioContextState,
    currentTime: 10,
    destination: {} as AudioDestinationNode,
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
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

function createMockDrumEngine() {
  return {
    preloadKit: vi.fn<DrumEngineInterface["preloadKit"]>().mockResolvedValue(undefined),
    isKitReady: vi.fn<DrumEngineInterface["isKitReady"]>().mockReturnValue(true),
    triggerHit: vi.fn<DrumEngineInterface["triggerHit"]>(),
    setVolume: vi.fn<DrumEngineInterface["setVolume"]>(),
    stopAll: vi.fn<DrumEngineInterface["stopAll"]>(),
    dispose: vi.fn<DrumEngineInterface["dispose"]>(),
  } satisfies DrumEngineInterface;
}

const sampleTrack = makeTrack({
  id: "t1",
  name: "Piano",
  instrument_id: "acoustic_grand_piano",
  prompt: "chords",
  musical_summary: "C major",
  notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 100 }],
  volume: 0.75,
});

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

  it("loads soundfonts and drum kit, schedules notes and drum hits, and cleans up on stop/dispose", async () => {
    const sf = createMockSoundfont();
    const drumEngine = createMockDrumEngine();
    const loadingStates: number[] = [];
    const engine = new LoopAudioEngine({
      onLoadingChange: (count) => loadingStates.push(count),
      createSoundfont: () => sf,
      createDrumEngine: () => drumEngine,
    });

    engine.updateState({
      tracks: [sampleTrack],
      bpm: 120,
      bars: 4,
      genre: "classic_trance",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });

    await engine.preloadInstruments([]);
    await engine.start();
    await engine.start(); // second start while playing is a no-op

    expect(mockContext.resume).toHaveBeenCalled();
    expect(drumEngine.preloadKit).toHaveBeenCalledWith("tr909");
    expect(drumEngine.setVolume).toHaveBeenCalledWith(0.75);
    expect(sf.start).toHaveBeenCalledWith(
      expect.objectContaining({
        note: 60,
        velocity: 100,
      }),
    );
    expect(drumEngine.triggerHit).toHaveBeenCalled();
    expect(drumEngine.triggerHit.mock.calls[0]?.[5]).toBe("classic_trance");
    expect(loadingStates).toContain(1);
    expect(loadingStates.at(-1)).toBe(0);

    mockContext.currentTime = 11.03;
    expect(engine.getCurrentBeat()).toBeGreaterThan(0);

    // Turning drumsEnabled off while playing immediately stops active drum voices and preloads new kits on genre switch
    engine.updateState({
      tracks: [sampleTrack],
      bpm: 130,
      bars: 8,
      genre: "lofi_neosoul",
      drumsEnabled: false,
      drumVariation: "B",
      drumVolume: 0.5,
      swing: 0.5,
      swingGrid: "16th",
    });
    expect(drumEngine.stopAll).toHaveBeenCalled();
    expect(drumEngine.setVolume).toHaveBeenCalledWith(0.5);

    engine.updateState({
      tracks: [sampleTrack],
      bpm: 90,
      bars: 4,
      genre: "jazz_swing",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.65,
      swing: 0.85,
      swingGrid: "8th",
    });
    expect(drumEngine.preloadKit).toHaveBeenCalledWith("jazz_brush");

    vi.advanceTimersByTime(30);

    engine.stop();
    expect(sf.stop).toHaveBeenCalled();
    expect(drumEngine.stopAll).toHaveBeenCalled();
    expect(engine.getCurrentBeat()).toBe(0);

    engine.dispose();
    expect(sf.dispose).toHaveBeenCalled();
    expect(drumEngine.dispose).toHaveBeenCalled();
    expect(mockContext.close).toHaveBeenCalled();
  });

  it("supports solo drum auditioning, schedules micro-timing offsets, and clamps past hit times", async () => {
    const sf = createMockSoundfont();
    const drumEngine = createMockDrumEngine();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
      createDrumEngine: () => drumEngine,
    });

    engine.updateState({
      tracks: [],
      bpm: 120,
      bars: 4,
      genre: "lofi_neosoul",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.8,
      swing: 0.35,
      swingGrid: "16th",
    });

    await engine.start();
    // Window [0, 0.26] at start; advance time so next tick processes beat 1 (snare at beat 1.0 + 14ms offset)
    mockContext.currentTime = 10.6;
    vi.advanceTimersByTime(25);

    expect(drumEngine.preloadKit).toHaveBeenCalledWith("acoustic_studio");
    const calls = drumEngine.triggerHit.mock.calls;
    expect(calls.some((c) => c[2].voice === "kick" && c[3] === 10.03)).toBe(true);
    // Snare at beat 1 (10.53s at 120 BPM + 0.014s offsetMs = 10.544s) falls behind now (10.6s) and clamps to now!
    const snareCall = calls.find((c) => c[2].voice === "snare");
    expect(snareCall).toBeDefined();
    expect(snareCall?.[3]).toBe(10.6);

    // Jump into clean lookahead range for Bar 2 beat 5 snare (2.5s after 10.03 = 12.53 + 0.014 = 12.544s)
    mockContext.currentTime = 12.48;
    vi.advanceTimersByTime(25);
    const laterSnare = drumEngine.triggerHit.mock.calls.find(
      (c) => c[2].voice === "snare" && c[3] > 12.5,
    );
    expect(laterSnare?.[3]).toBeCloseTo(12.544, 3);
    expect(laterSnare?.[5]).toBe("lofi_neosoul");

    engine.dispose();
  });

  it("uses an 8-bar master cycle when any track is 8 bars even if state.bars is 4", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
      createDrumEngine: () => createMockDrumEngine(),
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
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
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

  it("previews a 4-bar chord progression with rolled electric_piano_1 notes and bar callbacks", async () => {
    const requestedInstruments: string[] = [];
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: (_ctx, instrumentName) => {
        requestedInstruments.push(instrumentName);
        return sf;
      },
    });

    const barChanges: Array<number | null> = [];
    const onComplete = vi.fn();

    const started = await engine.previewChords(["Cmaj7", "Am7", "Dm7", "G7"], {
      bars: 4,
      bpm: 120,
      onBarChange: (barIndex) => barChanges.push(barIndex),
      onComplete,
    });

    expect(started).toBe(true);
    expect(mockContext.resume).toHaveBeenCalledTimes(1);
    expect(requestedInstruments).toEqual(["electric_piano_1"]);

    // 4 chords x 5 notes (bass C3/A3/D3/G3 + 4 upper tones each) = 20 notes
    expect(sf.start).toHaveBeenCalledTimes(20);
    const firstBarCalls = sf.start.mock.calls.slice(0, 5).map((call) => call[0]);
    expect(firstBarCalls.map((c) => c.note)).toEqual([48, 60, 64, 67, 71]);
    expect(firstBarCalls[0].time).toBeCloseTo(10.03, 5);
    expect(firstBarCalls[1].time).toBeCloseTo(10.045, 5);
    expect(firstBarCalls[2].time).toBeCloseTo(10.06, 5);
    for (const call of firstBarCalls) {
      expect(call.duration).toBeCloseTo((3.85 * 60) / 120, 5);
      expect(call.velocity).toBeGreaterThanOrEqual(74);
      expect(call.velocity).toBeLessThanOrEqual(82);
    }

    // Bar 1 (index 1, Am7) starts at beat 4 -> +2.0s at 120 BPM
    const secondBarCalls = sf.start.mock.calls.slice(5, 10).map((call) => call[0]);
    expect(secondBarCalls[0].time).toBeCloseTo(12.03, 5);

    vi.advanceTimersByTime(0);
    expect(barChanges).toEqual([0]);
    expect(onComplete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(barChanges).toEqual([0, 1]);

    vi.advanceTimersByTime(2000);
    expect(barChanges).toEqual([0, 1, 2]);

    vi.advanceTimersByTime(2000);
    expect(barChanges).toEqual([0, 1, 2, 3]);
    expect(onComplete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(barChanges).toEqual([0, 1, 2, 3, null]);
    expect(onComplete).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it("mirrors 4-bar chord charts across 8 bars during previewChords", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
    });
    const barChanges: Array<number | null> = [];
    const onComplete = vi.fn();

    const started = await engine.previewChords(["C", "G", "Am", "F"], {
      bars: 8,
      bpm: 120,
      onBarChange: (barIndex) => barChanges.push(barIndex),
      onComplete,
    });

    expect(started).toBe(true);
    // 8 bars x 4 notes each = 32 notes
    expect(sf.start).toHaveBeenCalledTimes(32);
    // Bar 5 (index 4) mirrors Bar 1 (index 0) at beat 16 -> +8.0s at 120 BPM
    const bar0Notes = sf.start.mock.calls.slice(0, 4).map((c) => c[0].note);
    const bar4Calls = sf.start.mock.calls.slice(16, 20).map((c) => c[0]);
    expect(bar4Calls.map((c) => c.note)).toEqual(bar0Notes);
    expect(bar4Calls[0].time).toBeCloseTo(18.03, 5);

    vi.advanceTimersByTime(16000);
    expect(barChanges).toEqual([0, 1, 2, 3, 4, 5, 6, 7, null]);
    expect(onComplete).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it("stops soundfont and clears scheduled timers on stopPreview, stop, start, and dispose", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
    });

    const barChanges: Array<number | null> = [];
    const onComplete = vi.fn();

    await engine.previewChords(["C", "F", "G", "C"], {
      bars: 4,
      bpm: 120,
      onBarChange: (barIndex) => barChanges.push(barIndex),
      onComplete,
    });

    vi.advanceTimersByTime(2000);
    expect(barChanges).toEqual([0, 1]);

    engine.stopPreview();
    expect(sf.stop).toHaveBeenCalled();

    vi.advanceTimersByTime(10000);
    expect(barChanges).toEqual([0, 1]);
    expect(onComplete).not.toHaveBeenCalled();

    // Starting main loop also cancels an active preview
    const barChangesBeforeStart: Array<number | null> = [];
    const onCompleteBeforeStart = vi.fn();
    await engine.previewChords(["C", "F", "G", "C"], {
      bars: 4,
      bpm: 120,
      onBarChange: (barIndex) => barChangesBeforeStart.push(barIndex),
      onComplete: onCompleteBeforeStart,
    });
    vi.advanceTimersByTime(0);
    expect(barChangesBeforeStart).toEqual([0]);

    await engine.start();
    vi.advanceTimersByTime(10000);
    expect(barChangesBeforeStart).toEqual([0]);
    expect(onCompleteBeforeStart).not.toHaveBeenCalled();

    // stop() and dispose() also clear active preview timers
    const barChangesBeforeStop: Array<number | null> = [];
    await engine.previewChords(["C", "F", "G", "C"], {
      bars: 4,
      bpm: 120,
      onBarChange: (barIndex) => barChangesBeforeStop.push(barIndex),
    });
    engine.stop();
    vi.advanceTimersByTime(10000);
    expect(barChangesBeforeStop).toEqual([]);

    const barChangesBeforeDispose: Array<number | null> = [];
    await engine.previewChords(["C", "F", "G", "C"], {
      bars: 4,
      bpm: 120,
      onBarChange: (barIndex) => barChangesBeforeDispose.push(barIndex),
    });
    engine.dispose();
    vi.advanceTimersByTime(10000);
    expect(barChangesBeforeDispose).toEqual([]);
  });

  it("cancels pending previewChords if stopPreview or start is called while electric_piano_1 is loading", async () => {
    let resolveReady!: () => void;
    const deferredReady = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const sf = createMockSoundfont();
    (sf as unknown as { ready: Promise<void> }).ready = deferredReady;

    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
    });

    const onBarChange = vi.fn();
    const onComplete = vi.fn();
    const previewPromise = engine.previewChords(["Cmaj7", "Fmaj7", "G7", "Cmaj7"], {
      bars: 4,
      bpm: 120,
      onBarChange,
      onComplete,
    });

    // Cancel while still awaiting soundfont load
    engine.stopPreview();
    resolveReady();
    const result = await previewPromise;

    expect(result).toBe(false);
    expect(sf.start).not.toHaveBeenCalled();

    vi.advanceTimersByTime(10000);
    expect(onBarChange).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();

    // Also verify start() cancels a pending preview while loading
    let resolveSecondReady!: () => void;
    const secondDeferredReady = new Promise<void>((resolve) => {
      resolveSecondReady = resolve;
    });
    const engine2 = new LoopAudioEngine({
      createSoundfont: (_ctx, name) => {
        const inst = createMockSoundfont();
        if (name === "electric_piano_1") {
          (inst as unknown as { ready: Promise<void> }).ready = secondDeferredReady;
        }
        return inst;
      },
    });
    const onBarChange2 = vi.fn();
    const pendingPreview = engine2.previewChords(["C", "G", "Am", "F"], {
      bars: 4,
      bpm: 120,
      onBarChange: onBarChange2,
    });
    const startPromise = engine2.start();
    resolveSecondReady();
    expect(await pendingPreview).toBe(false);
    await startPromise;
    vi.advanceTimersByTime(10000);
    expect(onBarChange2).not.toHaveBeenCalled();

    engine.dispose();
    engine2.dispose();
  });

  it("returns false cleanly without starting audio or timers when all bars are blank or unparseable", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
    });
    const onBarChange = vi.fn();
    const onComplete = vi.fn();

    const blankResult = await engine.previewChords(["", "   ", "", ""], {
      bars: 4,
      bpm: 120,
      onBarChange,
      onComplete,
    });
    const invalidResult = await engine.previewChords(["Hmaj7", "notachord", "??", ""], {
      bars: 4,
      bpm: 120,
      onBarChange,
      onComplete,
    });

    expect(blankResult).toBe(false);
    expect(invalidResult).toBe(false);
    expect(mockContext.resume).not.toHaveBeenCalled();
    expect(sf.start).not.toHaveBeenCalled();

    vi.advanceTimersByTime(10000);
    expect(onBarChange).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();

    engine.dispose();
  });

  it("auditions individual notes via previewNote without interrupting active loop playback", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
      createDrumEngine: () => createMockDrumEngine(),
    });

    engine.updateState({
      tracks: [sampleTrack],
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });

    await engine.start();
    sf.start.mockClear();
    sf.stop.mockClear();

    await engine.previewNote("acoustic_grand_piano", 67, 150, 0.3);
    expect(sf.stop).not.toHaveBeenCalled();
    expect(sf.start).toHaveBeenCalledWith({
      note: 67,
      velocity: 127,
      time: mockContext.currentTime,
      duration: 0.3,
    });

    // Rapid previewNote calls during pending instrument ready only play the latest pitch
    let resolveReady!: () => void;
    const deferredReady = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const pendingSf = createMockSoundfont();
    (pendingSf as unknown as { ready: Promise<void> }).ready = deferredReady;
    const engine2 = new LoopAudioEngine({
      createSoundfont: () => pendingSf,
    });

    const first = engine2.previewNote("electric_piano_1", 60);
    const second = engine2.previewNote("electric_piano_1", 64, 88, 0.2);
    resolveReady();
    await Promise.all([first, second]);

    expect(pendingSf.start).toHaveBeenCalledTimes(1);
    expect(pendingSf.start).toHaveBeenCalledWith({
      note: 64,
      velocity: 88,
      time: mockContext.currentTime,
      duration: 0.2,
    });

    engine.dispose();
    engine2.dispose();
  });

  it("schedules half-bar 'A | B' chords at beat offsets 0 and 2 while firing onBarChange once per bar", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
    });
    const barChanges: Array<number | null> = [];
    const onComplete = vi.fn();

    const started = await engine.previewChords(["Am9", "Dm7 | G7", "", "C"], {
      bars: 4,
      bpm: 120,
      onBarChange: (barIndex) => barChanges.push(barIndex),
      onComplete,
    });

    expect(started).toBe(true);
    const dm7Notes = parseChordToMidiVoicing("Dm7");
    const g7Notes = parseChordToMidiVoicing("G7");
    const am9Notes = parseChordToMidiVoicing("Am9");
    const cNotes = parseChordToMidiVoicing("C");

    // Bar 0 (Am9) at beat 0 (+0s -> 10.03s)
    const bar0Calls = sf.start.mock.calls.slice(0, am9Notes.length).map((c) => c[0]);
    expect(bar0Calls[0].time).toBeCloseTo(10.03, 5);
    expect(bar0Calls[0].duration).toBeCloseTo((3.85 * 60) / 120, 5);

    // Bar 1 first half (Dm7) at beat 4 (+2.0s -> 12.03s), second half (G7) at beat 6 (+3.0s -> 13.03s)
    const dm7Calls = sf.start.mock.calls
      .slice(am9Notes.length, am9Notes.length + dm7Notes.length)
      .map((c) => c[0]);
    const g7Calls = sf.start.mock.calls
      .slice(am9Notes.length + dm7Notes.length, am9Notes.length + dm7Notes.length + g7Notes.length)
      .map((c) => c[0]);

    expect(dm7Calls.map((c) => c.note)).toEqual(dm7Notes);
    expect(dm7Calls[0].time).toBeCloseTo(12.03, 5);
    expect(dm7Calls[0].duration).toBeLessThan(1.0);
    expect(dm7Calls[0].duration).toBeGreaterThan(0.5);

    expect(g7Calls.map((c) => c.note)).toEqual(g7Notes);
    expect(g7Calls[0].time).toBeCloseTo(13.03, 5);
    expect(g7Calls[0].duration).toBeLessThan(1.0);
    expect(g7Calls[0].duration).toBeGreaterThan(0.5);

    // Bar 3 (C) at beat 12 (+6.0s -> 16.03s); blank bar 2 emits no notes
    const bar3Calls = sf.start.mock.calls.slice(-cNotes.length).map((c) => c[0]);
    expect(bar3Calls.map((c) => c.note)).toEqual(cNotes);
    expect(bar3Calls[0].time).toBeCloseTo(16.03, 5);

    vi.advanceTimersByTime(0);
    expect(barChanges).toEqual([0]);
    vi.advanceTimersByTime(2000);
    expect(barChanges).toEqual([0, 1]);
    vi.advanceTimersByTime(1000);
    expect(barChanges).toEqual([0, 1]); // Half-bar beat 6 does NOT re-trigger onBarChange(1)
    vi.advanceTimersByTime(1000);
    expect(barChanges).toEqual([0, 1, 2]);
    vi.advanceTimersByTime(2000);
    expect(barChanges).toEqual([0, 1, 2, 3]);
    vi.advanceTimersByTime(2000);
    expect(barChanges).toEqual([0, 1, 2, 3, null]);
    expect(onComplete).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it("auditions a single chord with rolled notes via previewSingleChord and returns false on invalid chords", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
    });

    const invalidResult = await engine.previewSingleChord("Xyz?");
    expect(invalidResult).toBe(false);
    expect(mockContext.resume).not.toHaveBeenCalled();
    expect(sf.start).not.toHaveBeenCalled();

    const expectedNotes = parseChordToMidiVoicing("Am9");
    const validResult = await engine.previewSingleChord("Am9");
    expect(validResult).toBe(true);
    expect(mockContext.resume).toHaveBeenCalledTimes(1);
    expect(sf.start).toHaveBeenCalledTimes(expectedNotes.length);

    const played = sf.start.mock.calls.map((c) => c[0]);
    expect(played.map((c) => c.note)).toEqual(expectedNotes);
    for (let i = 0; i < played.length; i += 1) {
      expect(played[i].velocity).toBeGreaterThanOrEqual(74);
      expect(played[i].velocity).toBeLessThanOrEqual(82);
      expect(played[i].duration).toBeGreaterThan(0.5);
      if (i > 0) {
        expect(played[i].time).toBeCloseTo(played[i - 1].time + 0.015, 5);
      }
    }

    // Cancels cleanly if stopPreview is called while loading
    let resolveReady!: () => void;
    const pendingSf = createMockSoundfont();
    (pendingSf as unknown as { ready: Promise<void> }).ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const engine2 = new LoopAudioEngine({
      createSoundfont: () => pendingSf,
    });
    const pending = engine2.previewSingleChord("Fmaj7");
    engine2.stopPreview();
    resolveReady();
    expect(await pending).toBe(false);
    expect(pendingSf.start).not.toHaveBeenCalled();

    engine.dispose();
    engine2.dispose();
  });

  it("supports starting at a seek beat and seeking mid-playback", async () => {
    const sf = createMockSoundfont();
    const drumEngine = createMockDrumEngine();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
      createDrumEngine: () => drumEngine,
    });
    const trackWithLateNote: TrackData = {
      ...sampleTrack,
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 100 },
        { midi: 67, pitch: "G4", start_beat: 8, duration_beats: 1, velocity: 100 },
      ],
    };

    engine.updateState({
      tracks: [trackWithLateNote],
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });

    // Seeking while stopped updates beat offset cleanly without throwing
    engine.seekToBeat(4);

    // Start directly at beat 8 (Bar 3)
    await engine.start(8);
    expect(engine.getCurrentBeat()).toBeCloseTo(8, 1);
    const notesAtStart = sf.start.mock.calls.map((c) => (c[0] as { note: number }).note);
    expect(notesAtStart).toContain(67);
    expect(notesAtStart).not.toContain(60);

    // Seek mid-playback back to beat 0 (Bar 1)
    sf.start.mockClear();
    sf.stop.mockClear();
    drumEngine.stopAll.mockClear();
    engine.seekToBeat(0);

    expect(sf.stop).toHaveBeenCalled();
    expect(drumEngine.stopAll).toHaveBeenCalled();
    expect(engine.getCurrentBeat()).toBeCloseTo(0, 1);
    const notesAfterSeek = sf.start.mock.calls.map((c) => (c[0] as { note: number }).note);
    expect(notesAfterSeek).toContain(60);

    engine.dispose();
  });

  it("caches compiled track/drum schedules across BPM and volume drags and rebuilds on musical edits", async () => {
    const sf = createMockSoundfont();
    const drumEngine = createMockDrumEngine();
    const compileTrackSpy = vi.spyOn(scheduler, "compileTrackSchedule");
    const compileDrumSpy = vi.spyOn(scheduler, "compileDrumSchedule");

    try {
      const engine = new LoopAudioEngine({
        createSoundfont: () => sf,
        createDrumEngine: () => drumEngine,
      });

      const baseTracks = [sampleTrack];
      engine.updateState({
        tracks: baseTracks,
        bpm: 120,
        bars: 4,
        genre: "lofi_neosoul",
        drumsEnabled: true,
        drumVariation: "A",
        drumVolume: 0.75,
        swing: 0,
        swingGrid: "16th",
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);
      expect(compileDrumSpy).toHaveBeenCalledTimes(1);

      // BPM and drum volume changes must NOT recompile note or drum schedules
      engine.updateState({
        tracks: baseTracks,
        bpm: 132,
        bars: 4,
        genre: "lofi_neosoul",
        drumsEnabled: true,
        drumVariation: "A",
        drumVolume: 0.5,
        swing: 0,
        swingGrid: "16th",
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);
      expect(compileDrumSpy).toHaveBeenCalledTimes(1);

      await engine.start(0);

      // Mute track mid-playback -> rebuilds track schedule immediately on next tick
      const mutedTracks = [{ ...sampleTrack, muted: true }];
      engine.updateState({
        tracks: mutedTracks,
        bpm: 132,
        bars: 4,
        genre: "lofi_neosoul",
        drumsEnabled: true,
        drumVariation: "A",
        drumVolume: 0.5,
        swing: 0,
        swingGrid: "16th",
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(2);
      expect(compileDrumSpy).toHaveBeenCalledTimes(1);

      // Next bar tick must not schedule notes for the newly muted track
      sf.start.mockClear();
      mockContext.currentTime += 1.0;
      vi.advanceTimersByTime(100);
      expect(sf.start).not.toHaveBeenCalled();

      // Switch drum variation mid-playback -> rebuilds drum schedule without rebuilding notes
      drumEngine.triggerHit.mockClear();
      engine.updateState({
        tracks: mutedTracks,
        bpm: 132,
        bars: 4,
        genre: "lofi_neosoul",
        drumsEnabled: true,
        drumVariation: "B",
        drumVolume: 0.5,
        swing: 0,
        swingGrid: "16th",
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(2);
      expect(compileDrumSpy).toHaveBeenCalledTimes(2);

      engine.dispose();
    } finally {
      compileTrackSpy.mockRestore();
      compileDrumSpy.mockRestore();
    }
  });

  it("routes each melodic track through GainNode and StereoPannerNode into shared masterGain, passes unscaled velocity, updates in real time, and disconnects on removal/dispose", async () => {
    const gainNodes: Array<{
      gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> };
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];
    const pannerNodes: Array<{
      pan: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> };
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];

    const richContext = {
      ...createMockAudioContext(),
      createGain: vi.fn(() => {
        const node = {
          gain: { value: 1, setTargetAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        gainNodes.push(node);
        return node;
      }),
      createStereoPanner: vi.fn(() => {
        const node = {
          pan: { value: 0, setTargetAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        pannerNodes.push(node);
        return node;
      }),
    };

    vi.stubGlobal(
      "AudioContext",
      vi.fn(function () {
        return richContext;
      }),
    );

    const soundfontDestinations: Array<{ instrument: string; destination?: AudioNode }> = [];
    const soundfonts: Array<ReturnType<typeof createMockSoundfont>> = [];
    let drumDestination: AudioNode | undefined;
    const drumEngine = createMockDrumEngine();

    const engine = new LoopAudioEngine({
      createSoundfont: (_ctx, instrumentName, destination) => {
        soundfontDestinations.push({ instrument: instrumentName, destination });
        const sf = createMockSoundfont();
        soundfonts.push(sf);
        return sf;
      },
      createDrumEngine: (_ctx, _onDelta, destination) => {
        drumDestination = destination;
        return drumEngine;
      },
    });

    const trackLeft = makeTrack({
      id: "t-left",
      instrument_id: "electric_piano_1",
      volume: 0.6,
      pan: -0.5,
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 2, velocity: 100 }],
    });
    const trackRight = makeTrack({
      id: "t-right",
      instrument_id: "electric_piano_1",
      volume: 0.4,
      pan: 0.75,
      notes: [{ midi: 64, pitch: "E4", start_beat: 0, duration_beats: 2, velocity: 92 }],
    });

    engine.updateState({
      tracks: [trackLeft, trackRight],
      bpm: 120,
      bars: 4,
      genre: "lofi_neosoul",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.75,
      masterVolume: 0.85,
      swing: 0,
      swingGrid: "16th",
    });

    await engine.start();

    // gainNodes[0] = masterGain, gainNodes[1] = t-left, gainNodes[2] = t-right
    expect(gainNodes).toHaveLength(3);
    expect(pannerNodes).toHaveLength(2);

    const [masterGain, leftGain, rightGain] = gainNodes;
    const [leftPanner, rightPanner] = pannerNodes;

    expect(masterGain!.connect).toHaveBeenCalledWith(richContext.destination);
    expect(leftGain!.connect).toHaveBeenCalledWith(leftPanner);
    expect(leftPanner!.connect).toHaveBeenCalledWith(masterGain);
    expect(rightGain!.connect).toHaveBeenCalledWith(rightPanner);
    expect(rightPanner!.connect).toHaveBeenCalledWith(masterGain);
    expect(drumDestination).toBe(masterGain);

    // Each track Soundfont routes into its own track GainNode
    expect(soundfontDestinations[0]?.destination).toBe(leftGain);
    expect(soundfontDestinations[1]?.destination).toBe(rightGain);

    // Unscaled MIDI velocities are passed to Soundfont.start()
    expect(soundfonts[0]!.start).toHaveBeenCalledWith(
      expect.objectContaining({ note: 60, velocity: 100 }),
    );
    expect(soundfonts[1]!.start).toHaveBeenCalledWith(
      expect.objectContaining({ note: 64, velocity: 92 }),
    );

    // Real-time volume, pan, and master updates use setTargetAtTime immediately
    engine.updateState({
      tracks: [
        { ...trackLeft, volume: 0.25, pan: -0.9 },
        { ...trackRight, volume: 0.9, pan: 0.2 },
      ],
      bpm: 120,
      bars: 4,
      genre: "lofi_neosoul",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.75,
      masterVolume: 0.5,
      swing: 0,
      swingGrid: "16th",
    });

    expect(masterGain!.gain.setTargetAtTime).toHaveBeenCalledWith(0.5, richContext.currentTime, 0.015);
    expect(leftGain!.gain.setTargetAtTime).toHaveBeenCalledWith(0.25, richContext.currentTime, 0.015);
    expect(leftPanner!.pan.setTargetAtTime).toHaveBeenCalledWith(-0.9, richContext.currentTime, 0.015);
    expect(rightGain!.gain.setTargetAtTime).toHaveBeenCalledWith(0.9, richContext.currentTime, 0.015);
    expect(rightPanner!.pan.setTargetAtTime).toHaveBeenCalledWith(0.2, richContext.currentTime, 0.015);

    // Removing a track disconnects its GainNode & StereoPannerNode and disposes its Soundfont
    engine.updateState({
      tracks: [{ ...trackLeft, volume: 0.25, pan: -0.9 }],
      bpm: 120,
      bars: 4,
      genre: "lofi_neosoul",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.75,
      masterVolume: 0.5,
      swing: 0,
      swingGrid: "16th",
    });

    expect(rightGain!.disconnect).toHaveBeenCalledTimes(1);
    expect(rightPanner!.disconnect).toHaveBeenCalledTimes(1);
    expect(soundfonts[1]!.dispose).toHaveBeenCalledTimes(1);
    expect(leftGain!.disconnect).not.toHaveBeenCalled();

    // Disposing the engine disconnects remaining track nodes and masterGain
    engine.dispose();
    expect(leftGain!.disconnect).toHaveBeenCalledTimes(1);
    expect(leftPanner!.disconnect).toHaveBeenCalledTimes(1);
    expect(masterGain!.disconnect).toHaveBeenCalledTimes(1);
    expect(soundfonts[0]!.dispose).toHaveBeenCalledTimes(1);
  });

  it("degrades gracefully when createStereoPanner is absent on AudioContext", async () => {
    const gainNodes: Array<{
      gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> };
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];

    const noPannerContext = {
      ...createMockAudioContext(),
      createGain: vi.fn(() => {
        const node = {
          gain: { value: 1, setTargetAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        gainNodes.push(node);
        return node;
      }),
    };

    vi.stubGlobal(
      "AudioContext",
      vi.fn(function () {
        return noPannerContext;
      }),
    );

    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
      createDrumEngine: () => createMockDrumEngine(),
    });

    engine.updateState({
      tracks: [{ ...sampleTrack, pan: -0.7 }],
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      masterVolume: 0.9,
      swing: 0,
      swingGrid: "16th",
    });

    await engine.start();

    expect(gainNodes).toHaveLength(2);
    const [masterGain, trackGain] = gainNodes;
    expect(masterGain!.connect).toHaveBeenCalledWith(noPannerContext.destination);
    expect(trackGain!.connect).toHaveBeenCalledWith(masterGain);
    expect(sf.start).toHaveBeenCalledWith(expect.objectContaining({ note: 60, velocity: 100 }));

    engine.dispose();
    expect(trackGain!.disconnect).toHaveBeenCalledTimes(1);
    expect(masterGain!.disconnect).toHaveBeenCalledTimes(1);
  });
});
