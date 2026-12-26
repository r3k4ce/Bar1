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
    preloadGenreBus: vi.fn<DrumEngineInterface["preloadGenreBus"]>().mockResolvedValue(undefined),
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
    expect(drumEngine.preloadGenreBus).toHaveBeenCalledWith("classic_trance", "club_glue");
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
    expect(drumEngine.preloadGenreBus).toHaveBeenCalledWith("jazz_swing", "acoustic_room");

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

      // Mute track mid-playback -> applies immediately on next tick WITHOUT recompiling track schedule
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
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);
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
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);
      expect(compileDrumSpy).toHaveBeenCalledTimes(2);

      engine.dispose();
    } finally {
      compileTrackSpy.mockRestore();
      compileDrumSpy.mockRestore();
    }
  });

  it("supports polyphonic liveNoteOn/liveNoteOff with sustained voices, re-triggers, and stopAllLiveNotes", async () => {
    const stopHandle60 = vi.fn();
    const stopHandle64 = vi.fn();
    const sf = createMockSoundfont();
    sf.start.mockImplementation((opts: { note: number }) => {
      if (opts.note === 60) {
        return stopHandle60;
      }
      if (opts.note === 64) {
        return stopHandle64;
      }
      return undefined; // test sf.stop({ stopId }) fallback for note 67
    });

    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
      createDrumEngine: () => createMockDrumEngine(),
    });

    await engine.liveNoteOn("acoustic_grand_piano", 60, 100);
    await engine.liveNoteOn("acoustic_grand_piano", 64, 92);
    await engine.liveNoteOn("acoustic_grand_piano", 67, 88);

    expect(sf.start).toHaveBeenCalledTimes(3);
    expect(sf.start).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ note: 60, velocity: 100, stopId: "live-1" }),
    );
    expect(sf.start).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ note: 64, velocity: 92, stopId: "live-2" }),
    );
    expect(sf.start).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ note: 67, velocity: 88, stopId: "live-3" }),
    );

    // Releasing note 60 stops only note 60 via its stopHandle
    engine.liveNoteOff("acoustic_grand_piano", 60);
    expect(stopHandle60).toHaveBeenCalledTimes(1);
    expect(stopHandle64).not.toHaveBeenCalled();

    // Releasing note 67 falls back to sf.stop({ stopId })
    engine.liveNoteOff("acoustic_grand_piano", 67);
    expect(sf.stop).toHaveBeenCalledWith({ stopId: "live-3" });

    // Re-triggering note 64 releases the previous voice before starting a new one
    await engine.liveNoteOn("acoustic_grand_piano", 64, 110);
    expect(stopHandle64).toHaveBeenCalledTimes(1);

    // stopAllLiveNotes stops all remaining voices
    engine.stopAllLiveNotes();
    expect(stopHandle64).toHaveBeenCalledTimes(2);

    engine.dispose();
  });

  it("skips compileTrackSchedule on volume, mute, solo, rename, and bar-lock edits, and recompiles on musical edits", () => {
    const sf = createMockSoundfont();
    const compileTrackSpy = vi.spyOn(scheduler, "compileTrackSchedule");

    try {
      const engine = new LoopAudioEngine({
        createSoundfont: () => sf,
        createDrumEngine: () => createMockDrumEngine(),
      });

      const baseState = {
        tracks: [sampleTrack],
        bpm: 120,
        bars: 4 as const,
        genre: "auto",
        drumsEnabled: false,
        drumVariation: "A" as const,
        drumVolume: 0.75,
        swing: 0,
        swingGrid: "16th" as const,
      };

      engine.updateState(baseState);
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      // Volume edit -> no recompile
      const volTrack = { ...sampleTrack, volume: 0.4 };
      engine.updateState({ ...baseState, tracks: [volTrack] });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      // Mute edit -> no recompile
      const mutedTrack = { ...volTrack, muted: true };
      engine.updateState({ ...baseState, tracks: [mutedTrack] });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      // Solo edit -> no recompile
      const soloTrack = { ...mutedTrack, solo: true };
      engine.updateState({ ...baseState, tracks: [soloTrack] });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      // Rename edit -> no recompile
      const renamedTrack = { ...soloTrack, name: "Warm Grand" };
      engine.updateState({ ...baseState, tracks: [renamedTrack] });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      // Bar-lock edit -> no recompile
      const lockedTrack = { ...renamedTrack, locked_bars: [0, 2] };
      engine.updateState({ ...baseState, tracks: [lockedTrack] });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      // Musical note edit -> recompiles
      const notesTrack: TrackData = {
        ...lockedTrack,
        notes: [
          ...lockedTrack.notes,
          { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 1, velocity: 90 },
        ],
      };
      engine.updateState({ ...baseState, tracks: [notesTrack] });
      expect(compileTrackSpy).toHaveBeenCalledTimes(2);

      // Track bars edit -> recompiles
      const eightBarTrack: TrackData = { ...notesTrack, bars: 8 };
      engine.updateState({ ...baseState, tracks: [eightBarTrack] });
      expect(compileTrackSpy).toHaveBeenCalledTimes(3);

      // Track instrument_id edit -> recompiles
      const swappedInstTrack: TrackData = { ...eightBarTrack, instrument_id: "electric_piano_1" };
      engine.updateState({ ...baseState, tracks: [swappedInstTrack] });
      expect(compileTrackSpy).toHaveBeenCalledTimes(4);

      // Swing edit -> recompiles
      engine.updateState({ ...baseState, tracks: [swappedInstTrack], swing: 0.4 });
      expect(compileTrackSpy).toHaveBeenCalledTimes(5);

      // Swing grid edit -> recompiles
      engine.updateState({ ...baseState, tracks: [swappedInstTrack], swing: 0.4, swingGrid: "8th" });
      expect(compileTrackSpy).toHaveBeenCalledTimes(6);

      engine.dispose();
    } finally {
      compileTrackSpy.mockRestore();
    }
  });

  it("applies mid-playback volume, mute, and solo changes without recompiling and preserves raw note velocity", async () => {
    const sf = createMockSoundfont();
    const compileTrackSpy = vi.spyOn(scheduler, "compileTrackSchedule");

    try {
      const engine = new LoopAudioEngine({
        createSoundfont: () => sf,
        createDrumEngine: () => createMockDrumEngine(),
      });

      const trackA: TrackData = {
        ...sampleTrack,
        id: "tA",
        volume: 0.8,
        notes: [
          { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 100 },
          { midi: 62, pitch: "D4", start_beat: 2, duration_beats: 0.5, velocity: 100 },
          { midi: 64, pitch: "E4", start_beat: 4, duration_beats: 0.5, velocity: 100 },
          { midi: 65, pitch: "F4", start_beat: 6, duration_beats: 0.5, velocity: 100 },
        ],
      };
      const trackB: TrackData = {
        ...sampleTrack,
        id: "tB",
        volume: 0.5,
        notes: [
          { midi: 48, pitch: "C3", start_beat: 0, duration_beats: 0.5, velocity: 90 },
          { midi: 50, pitch: "D3", start_beat: 2, duration_beats: 0.5, velocity: 90 },
          { midi: 52, pitch: "E3", start_beat: 4, duration_beats: 0.5, velocity: 90 },
          { midi: 53, pitch: "F3", start_beat: 6, duration_beats: 0.5, velocity: 90 },
        ],
      };

      const baseState = {
        tracks: [trackA, trackB],
        bpm: 120, // 2 beats/sec
        bars: 4 as const,
        genre: "auto",
        drumsEnabled: false,
        drumVariation: "A" as const,
        drumVolume: 0.75,
        swing: 0,
        swingGrid: "16th" as const,
      };

      engine.updateState(baseState);
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      await engine.start(0);
      // Beat 0: raw note velocities are passed to Soundfont while GainNode handles volume
      expect(sf.start).toHaveBeenCalledWith(expect.objectContaining({ note: 60, velocity: 100 }));
      expect(sf.start).toHaveBeenCalledWith(expect.objectContaining({ note: 48, velocity: 90 }));

      // Change trackA volume to 0.35 and mute trackB before beat 2 (t = 10.03 + 1.0 = 11.03)
      sf.start.mockClear();
      engine.updateState({
        ...baseState,
        tracks: [
          { ...trackA, volume: 0.35 },
          { ...trackB, muted: true },
        ],
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      mockContext.currentTime = 11.0; // lookahead 11.1 -> covers beat 2 (11.03)
      vi.advanceTimersByTime(25);
      expect(sf.start).toHaveBeenCalledTimes(1);
      expect(sf.start).toHaveBeenCalledWith(expect.objectContaining({ note: 62, velocity: 100 }));

      // Solo trackB (even while muted, solo takes precedence!) before beat 4 (t = 12.03)
      sf.start.mockClear();
      engine.updateState({
        ...baseState,
        tracks: [
          { ...trackA, volume: 0.35 },
          { ...trackB, muted: true, solo: true, volume: 0.6 },
        ],
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      mockContext.currentTime = 12.0; // lookahead 12.1 -> covers beat 4 (12.03)
      vi.advanceTimersByTime(25);
      expect(sf.start).toHaveBeenCalledTimes(1);
      expect(sf.start).toHaveBeenCalledWith(expect.objectContaining({ note: 52, velocity: 90 }));

      // Set soloed trackB volume to 0 -> silences on next tick (beat 6, t = 13.03)
      sf.start.mockClear();
      engine.updateState({
        ...baseState,
        tracks: [
          { ...trackA, volume: 0.35 },
          { ...trackB, muted: true, solo: true, volume: 0 },
        ],
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      mockContext.currentTime = 13.0;
      vi.advanceTimersByTime(25);
      expect(sf.start).not.toHaveBeenCalled();

      engine.dispose();
    } finally {
      compileTrackSpy.mockRestore();
    }
  });

  it("caps SoundFont retries with backoff, stops 25ms tick retries, keeps healthy tracks playing, and recovers via retryFailedAudio", async () => {
    let failPiano = true;
    const pianoAttempts: Array<ReturnType<typeof createMockSoundfont>> = [];
    const healthyRhodes = createMockSoundfont();
    const loadingStates: number[] = [];
    const loadErrors: Array<{ kind: string; id: string; message: string }> = [];
    const loadSuccesses: Array<{ kind: string; id: string }> = [];

    const engine = new LoopAudioEngine({
      onLoadingChange: (count) => loadingStates.push(count),
      onLoadError: (err) => loadErrors.push(err),
      onLoadSuccess: (asset) => loadSuccesses.push(asset),
      createSoundfont: (_ctx, instrumentName) => {
        if (instrumentName === "electric_piano_1") {
          return healthyRhodes;
        }
        const sf = createMockSoundfont();
        if (failPiano) {
          (sf as unknown as { ready: Promise<void> }).ready = Promise.reject(
            new Error("CDN 503"),
          );
        }
        pianoAttempts.push(sf);
        return sf;
      },
      createDrumEngine: () => createMockDrumEngine(),
    });

    const healthyTrack: TrackData = makeTrack({
      id: "t2",
      name: "Rhodes",
      instrument_id: "electric_piano_1",
      notes: [
        { midi: 64, pitch: "E4", start_beat: 0, duration_beats: 1, velocity: 90 },
        { midi: 67, pitch: "G4", start_beat: 2, duration_beats: 1, velocity: 90 },
      ],
    });
    const failingTrack: TrackData = makeTrack({
      id: "t1",
      name: "Piano",
      instrument_id: "acoustic_grand_piano",
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.25, velocity: 100 },
        { midi: 62, pitch: "D4", start_beat: 0.5, duration_beats: 0.25, velocity: 100 },
        { midi: 64, pitch: "E4", start_beat: 1.0, duration_beats: 0.25, velocity: 100 },
        { midi: 65, pitch: "F4", start_beat: 1.5, duration_beats: 0.25, velocity: 100 },
        { midi: 67, pitch: "G4", start_beat: 2.0, duration_beats: 0.25, velocity: 100 },
        { midi: 69, pitch: "A4", start_beat: 2.5, duration_beats: 0.25, velocity: 100 },
        { midi: 71, pitch: "B4", start_beat: 3.0, duration_beats: 0.25, velocity: 100 },
        { midi: 72, pitch: "C5", start_beat: 3.5, duration_beats: 0.25, velocity: 100 },
      ],
    });

    engine.updateState({
      tracks: [failingTrack, healthyTrack],
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });

    // Attempt 1 fails during start(); healthy track still plays without blocking start()
    await engine.start();
    expect(pianoAttempts).toHaveLength(1);
    expect(loadErrors).toEqual([
      { kind: "instrument", id: "acoustic_grand_piano", message: "CDN 503" },
    ]);
    expect(healthyRhodes.start).toHaveBeenCalled();
    expect(loadingStates.at(-1)).toBe(0);

    // During the 500ms backoff window, 25ms ticks must NOT retry the failed instrument
    for (let i = 0; i < 16; i += 1) {
      mockContext.currentTime += 0.025;
      vi.advanceTimersByTime(25);
    }
    await Promise.resolve();
    expect(pianoAttempts).toHaveLength(1);

    // After 500ms backoff elapses, attempt 2 runs on the next scheduled note and fails
    vi.advanceTimersByTime(150);
    mockContext.currentTime += 0.35;
    await vi.advanceTimersByTimeAsync(25);
    expect(pianoAttempts).toHaveLength(2);
    expect(loadingStates.at(-1)).toBe(0);

    // After 1500ms backoff elapses, attempt 3 runs and exhausts automatic retries
    vi.advanceTimersByTime(1550);
    mockContext.currentTime += 0.5;
    await vi.advanceTimersByTimeAsync(25);
    expect(pianoAttempts).toHaveLength(3);
    expect(loadingStates.at(-1)).toBe(0);

    // Advancing far past any backoff must NOT trigger further automatic retries
    for (let i = 0; i < 20; i += 1) {
      mockContext.currentTime += 0.5;
      vi.advanceTimersByTime(500);
    }
    await Promise.resolve();
    expect(pianoAttempts).toHaveLength(3);

    // Manual retry recovers once CDN is healthy again
    failPiano = false;
    const recovered = await engine.retryFailedAudio();
    expect(recovered).toBe(true);
    expect(pianoAttempts).toHaveLength(4);
    expect(loadSuccesses).toContainEqual({ kind: "instrument", id: "acoustic_grand_piano" });
    expect(loadingStates.at(-1)).toBe(0);

    // Subsequent tick schedules notes on the recovered SoundFont
    engine.seekToBeat(0);
    expect(pianoAttempts[3]?.start).toHaveBeenCalled();

    engine.dispose();
  });

  it("cancels in-flight liveNoteOn if released or stopped before instrument finishes loading", async () => {
    let resolveReady!: () => void;
    const baseSf = createMockSoundfont();
    const sf = {
      ...baseSf,
      ready: new Promise<void>((resolve) => {
        resolveReady = resolve;
      }),
    } as typeof baseSf;

    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
      createDrumEngine: () => createMockDrumEngine(),
    });

    const pending = engine.liveNoteOn("electric_piano_1", 60, 95);
    // Release key before soundfont finishes loading
    engine.liveNoteOff("electric_piano_1", 60);
    resolveReady();
    await pending;

    expect(sf.start).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("forwards drum kit load errors, recovers via retryFailedAudio, and suppresses late callbacks after dispose", async () => {
    let drumShouldFail = true;
    const loadErrors: Array<{ kind: string; id: string; message: string }> = [];
    const loadSuccesses: Array<{ kind: string; id: string }> = [];
    const loadingStates: number[] = [];

    let drumReady = false;
    const drumEngine: DrumEngineInterface = {
      preloadKit: vi.fn(async (kitId) => {
        if (drumShouldFail) {
          drumReady = false;
          capturedDrumOnLoadError?.(kitId, new Error("kit 404"));
          return;
        }
        drumReady = true;
      }),
      preloadGenreBus: vi.fn(async () => undefined),
      isKitReady: vi.fn(() => drumReady),
      triggerHit: vi.fn(),
      setVolume: vi.fn(),
      stopAll: vi.fn(),
      dispose: vi.fn(),
    };
    let capturedDrumOnLoadError: ((kitId: "tr909" | "tr808" | "linndrum" | "acoustic_studio" | "jazz_brush" | "world_cinematic", error: unknown) => void) | null = null;

    const engine = new LoopAudioEngine({
      onLoadingChange: (count) => loadingStates.push(count),
      onLoadError: (err) => loadErrors.push(err),
      onLoadSuccess: (asset) => loadSuccesses.push(asset),
      createSoundfont: () => createMockSoundfont(),
      createDrumEngine: (_ctx, _onDelta, onLoadError) => {
        capturedDrumOnLoadError = onLoadError;
        return drumEngine;
      },
    });

    engine.updateState({
      tracks: [],
      bpm: 120,
      bars: 4,
      genre: "classic_trance",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.8,
      swing: 0,
      swingGrid: "16th",
    });

    await engine.start();
    expect(loadErrors).toEqual([
      { kind: "drum_kit", id: "tr909", message: "kit 404" },
    ]);

    // Subsequent updateState while kit is failed does not spam preloadKit
    const callsBeforeUpdate = (drumEngine.preloadKit as ReturnType<typeof vi.fn>).mock.calls.length;
    engine.updateState({
      tracks: [],
      bpm: 124,
      bars: 4,
      genre: "classic_trance",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.7,
      swing: 0,
      swingGrid: "16th",
    });
    expect(drumEngine.preloadKit).toHaveBeenCalledTimes(callsBeforeUpdate);

    // Retry while still failing returns false
    expect(await engine.retryFailedAudio()).toBe(false);

    // Retry after recovery succeeds and emits onLoadSuccess
    drumShouldFail = false;
    expect(await engine.retryFailedAudio()).toBe(true);
    expect(loadSuccesses).toContainEqual({ kind: "drum_kit", id: "tr909" });

    engine.dispose();

    // Disposing while an instrument load is in-flight suppresses late error & loading callbacks
    let rejectInFlight!: (err: Error) => void;
    const lateOnLoadError = vi.fn();
    const lateLoadingChanges: number[] = [];
    const engine2 = new LoopAudioEngine({
      onLoadingChange: (count) => lateLoadingChanges.push(count),
      onLoadError: lateOnLoadError,
      createSoundfont: () => {
        const sf = createMockSoundfont();
        (sf as unknown as { ready: Promise<void> }).ready = new Promise<void>((_resolve, reject) => {
          rejectInFlight = reject;
        });
        return sf;
      },
    });

    const preloadPromise = engine2.preloadInstruments(["acoustic_grand_piano"]);
    expect(lateLoadingChanges).toEqual([1]);
    engine2.dispose();
    rejectInFlight(new Error("late failure"));
    await preloadPromise;

    expect(lateOnLoadError).not.toHaveBeenCalled();
    expect(lateLoadingChanges).toEqual([1]);
    expect(await engine2.retryFailedAudio()).toBe(false);
  });

  it("rebuilds track schedule immediately when humanize changes", async () => {
    const sf = createMockSoundfont();
    const engine = new LoopAudioEngine({
      createSoundfont: () => sf,
    });
    const track = makeTrack({
      id: "t1",
      bars: 4,
      volume: 1,
      notes: [{ midi: 60, pitch: "C4", start_beat: 0.0, duration_beats: 1.0, velocity: 80 }],
    });
    const baseState = {
      tracks: [track],
      bpm: 120,
      bars: 4 as const,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A" as const,
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th" as const,
      humanize: 0,
    };

    engine.updateState(baseState);
    await engine.start();
    const dryCall = (sf.start as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(dryCall?.velocity).toBe(80);
    const dryTime = dryCall?.time as number;

    engine.stop();
    (sf.start as ReturnType<typeof vi.fn>).mockClear();

    engine.updateState({ ...baseState, humanize: 0.04 });
    await engine.start();
    const wetCall = (sf.start as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(wetCall?.velocity).toBe(86);
    expect((wetCall?.time as number) - dryTime).toBeGreaterThan(0.01);

    engine.dispose();
  });

  it("builds per-track channel strips, shared reverb bus, and master bus with real-time param updates and cleanup", async () => {
    const gainNodes: Array<{
      gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> };
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];
    const biquadNodes: Array<{
      type: BiquadFilterType;
      frequency: { value: number };
      gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> };
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];
    const pannerNodes: Array<{
      pan: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> };
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];
    const convolverNodes: Array<{
      buffer: AudioBuffer | null;
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];
    let analyserSamples = new Float32Array([0, 0.25, -0.6, 0.4]);
    const analyserNode = {
      fftSize: 256,
      smoothingTimeConstant: 0.6,
      connect: vi.fn(),
      disconnect: vi.fn(),
      getFloatTimeDomainData: vi.fn((out: Float32Array) => {
        out.fill(0);
        out.set(analyserSamples.subarray(0, out.length));
      }),
    };

    const fullContext = {
      state: "running" as AudioContextState,
      currentTime: 10,
      sampleRate: 44100,
      destination: { kind: "audio-destination" } as unknown as AudioDestinationNode,
      resume: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      createGain: vi.fn(() => {
        const node = {
          gain: { value: 1, setTargetAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        gainNodes.push(node);
        return node;
      }),
      createBiquadFilter: vi.fn(() => {
        const node = {
          type: "lowpass" as BiquadFilterType,
          frequency: { value: 350 },
          Q: { value: 1 },
          gain: { value: 0, setTargetAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        biquadNodes.push(node);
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
      createConvolver: vi.fn(() => {
        const node = {
          buffer: null as AudioBuffer | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        convolverNodes.push(node);
        return node;
      }),
      createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
        const arrays = Array.from({ length: channels }, () => new Float32Array(length));
        return {
          numberOfChannels: channels,
          length,
          sampleRate,
          getChannelData: (idx: number) => arrays[idx]!,
        };
      }),
      createAnalyser: vi.fn(() => analyserNode),
    };

    vi.stubGlobal(
      "AudioContext",
      vi.fn(function () {
        return fullContext;
      }),
    );

    const sfDestinations: Array<{ name: string; destination?: AudioNode; sf: ReturnType<typeof createMockSoundfont> }> = [];
    let drumDestination: AudioNode | undefined;
    const compileTrackSpy = vi.spyOn(scheduler, "compileTrackSchedule");

    try {
      const engine = new LoopAudioEngine({
        createSoundfont: (_ctx, name, destination) => {
          const sf = createMockSoundfont();
          sfDestinations.push({ name, destination, sf });
          return sf;
        },
        createDrumEngine: (_ctx, _onDelta, _onError, destination) => {
          drumDestination = destination;
          return createMockDrumEngine();
        },
      });

      const track1 = makeTrack({
        id: "t1",
        name: "Lead",
        instrument_id: "lead_1_square",
        volume: 0.8,
        pan: -0.5,
        reverb_send: 0.3,
        eq_low_db: -3,
        eq_high_db: 4,
        notes: [{ midi: 64, pitch: "E4", start_beat: 0, duration_beats: 1, velocity: 100 }],
      });

      engine.updateState({
        tracks: [track1],
        bpm: 120,
        bars: 4,
        genre: "classic_trance",
        drumsEnabled: true,
        drumVariation: "A",
        drumVolume: 0.75,
        masterVolume: 0.85,
        swing: 0,
        swingGrid: "16th",
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);

      await engine.start();

      // Master bus: masterGain (gainNodes[0]) -> analyserNode -> destination
      const masterGain = gainNodes[0]!;
      expect(masterGain.connect).toHaveBeenCalledWith(analyserNode);
      expect(analyserNode.connect).toHaveBeenCalledWith(fullContext.destination);
      expect(masterGain.gain.value).toBe(0.85);

      // DrumEngine routed to masterGain
      expect(drumDestination).toBe(masterGain);

      // Shared melodic reverb bus created with damped stereo IR and routed into masterGain
      expect(convolverNodes).toHaveLength(1);
      expect(convolverNodes[0]!.buffer).not.toBeNull();
      const reverbReturnGain = gainNodes[2]!;
      expect(reverbReturnGain.connect).toHaveBeenCalledWith(masterGain);

      // Per-track channel strip: lowEq (250Hz) -> highEq (4000Hz) -> trackGain -> panner -> masterGain
      const lowEq = biquadNodes.find((n) => n.type === "lowshelf");
      const highEq = biquadNodes.find((n) => n.type === "highshelf");
      expect(lowEq).toBeDefined();
      expect(lowEq!.frequency.value).toBe(250);
      expect(highEq).toBeDefined();
      expect(highEq!.frequency.value).toBe(4000);
      expect(pannerNodes).toHaveLength(1);
      expect(pannerNodes[0]!.connect).toHaveBeenCalledWith(masterGain);

      // Soundfont received strip.input (lowEq) as its destination
      const leadSf = sfDestinations.find((entry) => entry.name === "lead_1_square");
      expect(leadSf?.destination).toBe(lowEq);

      // Peak meter reads absolute peak from masterAnalyser
      expect(engine.getMasterPeakLevel()).toBeCloseTo(0.6, 5);
      analyserSamples = new Float32Array([0.1, -0.95, 0.2]);
      expect(engine.getMasterPeakLevel()).toBeCloseTo(0.95, 5);

      // Real-time mixer updates adjust AudioParams without recompiling schedules
      engine.updateState({
        tracks: [
          {
            ...track1,
            volume: 0.4,
            pan: 0.75,
            reverb_send: 0.65,
            eq_low_db: 5,
            eq_high_db: -6,
          },
        ],
        bpm: 120,
        bars: 4,
        genre: "classic_trance",
        drumsEnabled: true,
        drumVariation: "A",
        drumVolume: 0.75,
        masterVolume: 0.5,
        swing: 0,
        swingGrid: "16th",
      });
      expect(compileTrackSpy).toHaveBeenCalledTimes(1);
      expect(masterGain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.5, 10, 0.015);
      expect(pannerNodes[0]!.pan.setTargetAtTime).toHaveBeenLastCalledWith(0.75, 10, 0.015);
      expect(lowEq!.gain.setTargetAtTime).toHaveBeenLastCalledWith(5, 10, 0.015);
      expect(highEq!.gain.setTargetAtTime).toHaveBeenLastCalledWith(-6, 10, 0.015);

      // Deleting the track disposes its per-track Soundfont and disconnects its channel strip nodes
      engine.updateState({
        tracks: [],
        bpm: 120,
        bars: 4,
        genre: "classic_trance",
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        masterVolume: 0.5,
        swing: 0,
        swingGrid: "16th",
      });
      expect(leadSf!.sf.stop).toHaveBeenCalled();
      expect(leadSf!.sf.dispose).toHaveBeenCalled();
      expect(lowEq!.disconnect).toHaveBeenCalled();
      expect(highEq!.disconnect).toHaveBeenCalled();
      expect(pannerNodes[0]!.disconnect).toHaveBeenCalled();

      // Dispose tears down master & reverb bus nodes
      engine.dispose();
      expect(masterGain.disconnect).toHaveBeenCalled();
      expect(analyserNode.disconnect).toHaveBeenCalled();
      expect(convolverNodes[0]!.disconnect).toHaveBeenCalled();
      expect(engine.getMasterPeakLevel()).toBe(0);
    } finally {
      compileTrackSpy.mockRestore();
    }
  });

  it("hot-swaps a track instrument mid-playback, disposes the old soundfont, and ignores stale loads", async () => {
    let resolveInitialLoad!: () => void;
    const initialReady = new Promise<void>((resolve) => {
      resolveInitialLoad = resolve;
    });
    const initialSf = {
      ...createMockSoundfont(),
      ready: initialReady,
    } as ReturnType<typeof createMockSoundfont>;
    const swappedSf = createMockSoundfont();
    const created: Array<{ name: string; sf: ReturnType<typeof createMockSoundfont> }> = [];
    const loadSuccesses: Array<{ kind: string; id: string }> = [];

    const engine = new LoopAudioEngine({
      onLoadSuccess: (asset) => loadSuccesses.push(asset),
      createSoundfont: (_ctx, name) => {
        const sf = name === "acoustic_grand_piano" ? initialSf : swappedSf;
        created.push({ name, sf });
        return sf;
      },
      createDrumEngine: () => createMockDrumEngine(),
    });

    const track = makeTrack({
      id: "t1",
      name: "Keys",
      instrument_id: "acoustic_grand_piano",
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 100 },
        { midi: 64, pitch: "E4", start_beat: 1, duration_beats: 1, velocity: 100 },
      ],
      volume: 0.8,
    });

    engine.updateState({
      tracks: [track],
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });

    // Start playback while initial instrument is still loading, then swap instrument before it resolves
    const startPromise = engine.start();
    await Promise.resolve();

    engine.updateState({
      tracks: [{ ...track, instrument_id: "electric_piano_1" }],
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });

    // Old soundfont must be stopped & disposed immediately on hot-swap
    expect(initialSf.stop).toHaveBeenCalledTimes(1);
    expect(initialSf.dispose).toHaveBeenCalledTimes(1);

    // Resolving the stale initial promise must not emit onLoadSuccess for the old instrument
    resolveInitialLoad();
    await startPromise;
    expect(loadSuccesses).toEqual([{ kind: "instrument", id: "electric_piano_1" }]);

    // Advance playback to beat 1 and verify the swapped soundfont plays
    mockContext.currentTime = 10.5;
    vi.advanceTimersByTime(25);
    expect(swappedSf.start).toHaveBeenCalledWith(expect.objectContaining({ note: 64 }));
    expect(initialSf.start).not.toHaveBeenCalled();

    engine.dispose();
  });

  it("shares decoded SoundFont buffers across tracks, previews, and A->B->A switches by default and clears cache on dispose", async () => {
    const noteNames = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
    const makeFixture = (name: string) => {
      const lines: string[] = [];
      for (let midi = 21; midi <= 108; midi += 1) {
        const note = `${noteNames[midi % 12]!}${Math.floor(midi / 12) - 1}`;
        lines.push(`  "${note}": "data:audio/mp3;base64,AAAA"`);
      }
      return `MIDI.Soundfont.${name} = {\n${lines.join(",\n")},\n};\n`;
    };

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const match = /\/([^/]+)-(?:ogg|mp3)\.js$/.exec(url);
      return {
        ok: true,
        status: 200,
        text: async () => makeFixture(match?.[1] ?? "acoustic_grand_piano"),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchSpy);

    const decodeAudioData = vi.fn(async () => ({
      duration: 1.0,
      length: 44100,
      sampleRate: 44100,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(44100),
    }));

    const fullCtx = {
      state: "running" as AudioContextState,
      currentTime: 0,
      sampleRate: 44100,
      destination: { kind: "destination" } as unknown as AudioDestinationNode,
      resume: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      createGain: vi.fn(() => ({
        gain: {
          value: 1,
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
          setTargetAtTime: vi.fn(),
          cancelScheduledValues: vi.fn(),
          cancelAndHoldAtTime: vi.fn(),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      })),
      createStereoPanner: vi.fn(() => ({
        pan: { value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      })),
      createBufferSource: vi.fn(() => ({
        buffer: null as AudioBuffer | null,
        playbackRate: { value: 1, setValueAtTime: vi.fn() },
        detune: { value: 0, setValueAtTime: vi.fn() },
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      })),
      decodeAudioData,
    };

    vi.stubGlobal(
      "AudioContext",
      vi.fn(function () {
        return fullCtx;
      }),
    );

    const engine = new LoopAudioEngine({
      createDrumEngine: () => createMockDrumEngine(),
    });

    const tracks = [1, 2, 3, 4].map((idx) =>
      makeTrack({
        id: `t${idx}`,
        name: `Piano ${idx}`,
        instrument_id: "acoustic_grand_piano",
        notes: [{ midi: 60 + idx, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 90 }],
        volume: 0.8,
      }),
    );

    engine.updateState({
      tracks,
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });

    // 4 tracks + 1 preview of the same instrument -> 1 fetch, 88 decodes
    await engine.start();
    await engine.previewNote("acoustic_grand_piano", 60, 96, 0.25);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(decodeAudioData).toHaveBeenCalledTimes(88);

    // Switch track 1 from A -> B -> A -> 2 total fetches, 176 total decodes
    engine.updateState({
      tracks: [{ ...tracks[0]!, instrument_id: "electric_piano_1" }, ...tracks.slice(1)],
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });
    await engine.preloadInstruments(["electric_piano_1"]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(decodeAudioData).toHaveBeenCalledTimes(176);

    engine.updateState({
      tracks,
      bpm: 120,
      bars: 4,
      genre: "auto",
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      swing: 0,
      swingGrid: "16th",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(decodeAudioData).toHaveBeenCalledTimes(176);

    // Dispose clears the cache before closing AudioContext
    engine.dispose();
    expect(fullCtx.close).toHaveBeenCalledTimes(1);

    // A fresh engine / AudioContext does not reuse disposed buffers
    const engine2 = new LoopAudioEngine({
      createDrumEngine: () => createMockDrumEngine(),
    });
    await engine2.previewNote("acoustic_grand_piano", 60, 96, 0.25);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(decodeAudioData).toHaveBeenCalledTimes(264);
    engine2.dispose();
  });
});
