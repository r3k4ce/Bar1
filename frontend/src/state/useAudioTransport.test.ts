import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSettings, makeTrack } from "../test/fixtures";
import type { DrumVariation } from "../types/music";
import { useAudioTransport } from "./useAudioTransport";

const engineInstances = vi.hoisted(() => [] as Array<{
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  updateState: ReturnType<typeof vi.fn>;
  getCurrentBeat: ReturnType<typeof vi.fn>;
  seekToBeat: ReturnType<typeof vi.fn>;
  previewNote: ReturnType<typeof vi.fn>;
  retryFailedAudio: ReturnType<typeof vi.fn>;
}>);

const mockLoopAudioEngineCtor = vi.hoisted(() =>
  vi.fn(function () {
    const instance = {
      start: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn(),
      dispose: vi.fn(),
      updateState: vi.fn(),
      getCurrentBeat: vi.fn().mockReturnValue(0),
      seekToBeat: vi.fn(),
      previewNote: vi.fn().mockResolvedValue(undefined),
      retryFailedAudio: vi.fn().mockResolvedValue(true),
    };
    engineInstances.push(instance);
    return instance;
  }),
);

vi.mock("../audio/engine", () => ({
  LoopAudioEngine: mockLoopAudioEngineCtor,
}));

describe("useAudioTransport lazy audio engine loading", () => {
  beforeEach(() => {
    engineInstances.length = 0;
    mockLoopAudioEngineCtor.mockClear();
  });

  it("defers LoopAudioEngine instantiation on mount, buffers state updates, and keeps stop synchronous", async () => {
    const setErrorMessage = vi.fn();
    const initialSettings = makeSettings({ bpm: 100 });
    const updatedSettings = makeSettings({ bpm: 128 });
    const track = makeTrack();

    const { result, rerender, unmount } = renderHook(
      ({ tracks, settings, drumsEnabled }) =>
        useAudioTransport({
          tracks,
          settings,
          drumsEnabled,
          drumVariation: "A",
          drumVolume: 0.75,
          setErrorMessage,
        }),
      {
        initialProps: {
          tracks: [track],
          settings: initialSettings,
          drumsEnabled: false,
        },
      },
    );

    // Mount must not instantiate LoopAudioEngine eagerly.
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();
    expect(result.current.engineRef.current).toBeNull();

    // State changes while unloaded are buffered without loading the engine.
    rerender({
      tracks: [track],
      settings: updatedSettings,
      drumsEnabled: true,
    });
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();

    // Stop is a synchronous no-op when unloaded.
    act(() => {
      result.current.handleStop();
    });
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();
    expect(result.current.isPlaying).toBe(false);

    // Concurrent getEngine() calls deduplicate into a single LoopAudioEngine instance.
    let loadedA: unknown;
    let loadedB: unknown;
    await act(async () => {
      [loadedA, loadedB] = await Promise.all([
        result.current.getEngine(),
        result.current.getEngine(),
      ]);
    });

    expect(mockLoopAudioEngineCtor).toHaveBeenCalledTimes(1);
    expect(loadedA).toBe(loadedB);
    expect(result.current.engineRef.current).toBe(loadedA);

    // The latest buffered state is immediately synced to the newly loaded engine.
    const instance = engineInstances[0]!;
    expect(instance.updateState).toHaveBeenCalledWith(
      expect.objectContaining({
        bpm: 128,
        drumsEnabled: true,
        tracks: [track],
      }),
    );

    unmount();
    expect(instance.dispose).toHaveBeenCalledTimes(1);
  });

  it("disposes the newly created engine if the hook unmounts while loading is in flight", async () => {
    const setErrorMessage = vi.fn();
    const { result, unmount } = renderHook(() =>
      useAudioTransport({
        tracks: [makeTrack()],
        settings: makeSettings(),
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        setErrorMessage,
      }),
    );

    const pendingLoad = result.current.getEngine();
    unmount();

    await expect(pendingLoad).rejects.toThrow(/unmounted/i);
    expect(mockLoopAudioEngineCtor).toHaveBeenCalledTimes(1);
    expect(engineInstances[0]!.dispose).toHaveBeenCalledTimes(1);
  });

  it("syncs all 11 EngineState fields including humanize and masterVolume on initial load and updates", async () => {
    const setErrorMessage = vi.fn();
    const initialTrack = makeTrack({ id: "track-1" });
    const updatedTrack = makeTrack({ id: "track-2" });
    const initialSettings = makeSettings({
      bpm: 112,
      bars: 4,
      genre: "Lo-Fi",
      swing: 0.25,
      swing_grid: "16th",
      humanize: 0.3,
    });
    const updatedSettings = makeSettings({
      bpm: 132,
      bars: 8,
      genre: "House",
      swing: 0.5,
      swing_grid: "8th",
      humanize: 0.65,
    });

    const { result, rerender } = renderHook(
      ({ tracks, settings, drumsEnabled, drumVariation, drumVolume, masterVolume }) =>
        useAudioTransport({
          tracks,
          settings,
          drumsEnabled,
          drumVariation,
          drumVolume,
          masterVolume,
          setErrorMessage,
        }),
      {
        initialProps: {
          tracks: [initialTrack],
          settings: initialSettings,
          drumsEnabled: true,
          drumVariation: "A" as DrumVariation,
          drumVolume: 0.7,
          masterVolume: 0.85,
        },
      },
    );

    await act(async () => {
      await result.current.getEngine();
    });

    const instance = engineInstances[0]!;
    expect(instance.updateState).toHaveBeenCalledTimes(1);
    expect(instance.updateState).toHaveBeenLastCalledWith({
      tracks: [initialTrack],
      bpm: 112,
      bars: 4,
      genre: "Lo-Fi",
      drumsEnabled: true,
      drumVariation: "A",
      drumVolume: 0.7,
      masterVolume: 0.85,
      swing: 0.25,
      swingGrid: "16th",
      humanize: 0.3,
    });

    rerender({
      tracks: [updatedTrack],
      settings: updatedSettings,
      drumsEnabled: false,
      drumVariation: "B",
      drumVolume: 0.4,
      masterVolume: 0.6,
    });

    expect(instance.updateState).toHaveBeenCalledTimes(2);
    expect(instance.updateState).toHaveBeenLastCalledWith({
      tracks: [updatedTrack],
      bpm: 132,
      bars: 8,
      genre: "House",
      drumsEnabled: false,
      drumVariation: "B",
      drumVolume: 0.4,
      masterVolume: 0.6,
      swing: 0.5,
      swingGrid: "8th",
      humanize: 0.65,
    });
  });
});

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAudioTransport playback startup, seek, races, and error handling", () => {
  beforeEach(() => {
    engineInstances.length = 0;
    mockLoopAudioEngineCtor.mockClear();
  });

  it("starts playback from the current playhead beat (default 0) and ignores play when empty or already playing", async () => {
    const setErrorMessage = vi.fn();
    const onBeforeStart = vi.fn();
    const track = makeTrack();

    const { result, rerender } = renderHook(
      ({ tracks, drumsEnabled }) =>
        useAudioTransport({
          tracks,
          settings: makeSettings(),
          drumsEnabled,
          drumVariation: "A",
          drumVolume: 0.75,
          onBeforeStart,
          setErrorMessage,
        }),
      {
        initialProps: {
          tracks: [] as ReturnType<typeof makeTrack>[],
          drumsEnabled: false,
        },
      },
    );

    // No-op when neither tracks nor drums are enabled.
    await act(async () => {
      await result.current.handlePlay();
    });
    expect(onBeforeStart).not.toHaveBeenCalled();
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();
    expect(result.current.isPlaying).toBe(false);

    rerender({ tracks: [track], drumsEnabled: false });

    await act(async () => {
      await result.current.handlePlay();
    });

    const instance = engineInstances[0]!;
    expect(onBeforeStart).toHaveBeenCalledTimes(1);
    expect(setErrorMessage).toHaveBeenCalledWith(null);
    expect(instance.start).toHaveBeenCalledTimes(1);
    expect(instance.start).toHaveBeenCalledWith(0);
    expect(result.current.isPlaying).toBe(true);

    // Subsequent handlePlay while already playing is a no-op.
    await act(async () => {
      await result.current.handlePlay();
    });
    expect(onBeforeStart).toHaveBeenCalledTimes(1);
    expect(instance.start).toHaveBeenCalledTimes(1);
  });

  it("parks the edit cursor on stopped handleSeekToBeat without starting audio, plays from it, returns on stop, resets on second stop, and live-seeks while playing", async () => {
    const setErrorMessage = vi.fn();
    const onBeforeStart = vi.fn();
    const track = makeTrack();

    const { result, rerender } = renderHook(
      ({ tracks, drumsEnabled }) =>
        useAudioTransport({
          tracks,
          settings: makeSettings(),
          drumsEnabled,
          drumVariation: "A",
          drumVolume: 0.75,
          onBeforeStart,
          setErrorMessage,
        }),
      {
        initialProps: {
          tracks: [] as ReturnType<typeof makeTrack>[],
          drumsEnabled: false,
        },
      },
    );

    // Empty state no-op.
    act(() => {
      result.current.handleSeekToBeat(4);
    });
    expect(onBeforeStart).not.toHaveBeenCalled();
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();
    expect(result.current.playheadStore.getBeat()).toBe(0);

    rerender({ tracks: [track], drumsEnabled: false });

    // Seek from stopped state parks the edit cursor without instantiating or starting audio.
    act(() => {
      result.current.handleSeekToBeat(6.5);
    });
    expect(onBeforeStart).not.toHaveBeenCalled();
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();
    expect(result.current.isPlaying).toBe(false);
    expect(result.current.playheadStore.getBeat()).toBe(6.5);

    // Pressing Play starts playback from the parked edit cursor beat.
    await act(async () => {
      await result.current.handlePlay();
    });

    const instance = engineInstances[0]!;
    expect(onBeforeStart).toHaveBeenCalledTimes(1);
    expect(setErrorMessage).toHaveBeenCalledWith(null);
    expect(instance.start).toHaveBeenCalledTimes(1);
    expect(instance.start).toHaveBeenCalledWith(6.5);
    expect(result.current.isPlaying).toBe(true);
    expect(result.current.playheadStore.getBeat()).toBe(6.5);

    // Live seek while playing delegates to engine.seekToBeat without calling engine.start again.
    act(() => {
      result.current.handleSeekToBeat(2);
    });
    expect(instance.seekToBeat).toHaveBeenCalledWith(2);
    expect(instance.start).toHaveBeenCalledTimes(1);
    expect(result.current.playheadStore.getBeat()).toBe(2);

    // First Stop returns playhead to the last parked edit cursor beat (6.5).
    act(() => {
      result.current.handleStop();
    });
    expect(instance.stop).toHaveBeenCalledTimes(1);
    expect(result.current.isPlaying).toBe(false);
    expect(result.current.playheadStore.getBeat()).toBe(6.5);

    // Repeated Play starts again from the parked edit cursor beat (6.5).
    await act(async () => {
      await result.current.handlePlay();
    });
    expect(instance.start).toHaveBeenCalledTimes(2);
    expect(instance.start).toHaveBeenLastCalledWith(6.5);

    // Stop again -> returns to 6.5; second Stop while already stopped resets to 0.
    act(() => {
      result.current.handleStop();
    });
    expect(result.current.playheadStore.getBeat()).toBe(6.5);

    act(() => {
      result.current.handleStop();
    });
    expect(result.current.playheadStore.getBeat()).toBe(0);
  });

  it("uses getMasterBars so an 8-bar track can seek, play, and stop in bars 5-8 when settings.bars is 4", async () => {
    const setErrorMessage = vi.fn();
    const eightBarTrack = makeTrack({ id: "track-8bar", bars: 8 });

    const { result } = renderHook(() =>
      useAudioTransport({
        tracks: [eightBarTrack],
        settings: makeSettings({ bars: 4 }),
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        setErrorMessage,
      }),
    );

    // Seeking into bar 6 (beat 22.5) must not wrap back into bars 1-4 (6.5).
    act(() => {
      result.current.handleSeekToBeat(22.5);
    });
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();
    expect(result.current.playheadStore.getBeat()).toBe(22.5);

    // Playing starts from beat 22.5 without wrapping to 6.5.
    await act(async () => {
      await result.current.handlePlay();
    });
    const instance = engineInstances[0]!;
    expect(instance.start).toHaveBeenCalledWith(22.5);
    expect(result.current.isPlaying).toBe(true);
    expect(result.current.playheadStore.getBeat()).toBe(22.5);

    // Live-seeking into bar 7 (beat 26) does not wrap.
    act(() => {
      result.current.handleSeekToBeat(26);
    });
    expect(instance.seekToBeat).toHaveBeenCalledWith(26);
    expect(result.current.playheadStore.getBeat()).toBe(26);

    // First Stop returns to parked edit cursor beat 22.5 (still in bars 5-8).
    act(() => {
      result.current.handleStop();
    });
    expect(result.current.isPlaying).toBe(false);
    expect(result.current.playheadStore.getBeat()).toBe(22.5);

    // Second Stop resets to 0.
    act(() => {
      result.current.handleStop();
    });
    expect(result.current.playheadStore.getBeat()).toBe(0);

    // Beats beyond 8 bars (32 beats) still wrap cleanly at 32.
    act(() => {
      result.current.handleSeekToBeat(34);
    });
    expect(result.current.playheadStore.getBeat()).toBe(2);
  });

  it("resets edit cursor and playhead to 0 on handleReturnToStart while stopped or playing", async () => {
    const setErrorMessage = vi.fn();
    const track = makeTrack();

    const { result, rerender } = renderHook(
      ({ tracks, drumsEnabled }) =>
        useAudioTransport({
          tracks,
          settings: makeSettings({ bars: 4 }),
          drumsEnabled,
          drumVariation: "A",
          drumVolume: 0.75,
          setErrorMessage,
        }),
      {
        initialProps: {
          tracks: [] as ReturnType<typeof makeTrack>[],
          drumsEnabled: false,
        },
      },
    );

    // Empty state no-op
    act(() => {
      result.current.handleReturnToStart();
    });
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();
    expect(result.current.playheadStore.getBeat()).toBe(0);

    rerender({ tracks: [track], drumsEnabled: false });

    // Park at beat 6.5 while stopped, then return to start without instantiating audio engine
    act(() => {
      result.current.handleSeekToBeat(6.5);
    });
    expect(result.current.playheadStore.getBeat()).toBe(6.5);

    act(() => {
      result.current.handleReturnToStart();
    });
    expect(mockLoopAudioEngineCtor).not.toHaveBeenCalled();
    expect(result.current.playheadStore.getBeat()).toBe(0);

    // Play from beat 8, then return to start while playing -> seeks to 0 and resets parked cursor to 0
    act(() => {
      result.current.handleSeekToBeat(8);
    });
    await act(async () => {
      await result.current.handlePlay();
    });
    const instance = engineInstances[0]!;
    expect(instance.start).toHaveBeenCalledWith(8);

    act(() => {
      result.current.handleReturnToStart();
    });
    expect(instance.seekToBeat).toHaveBeenCalledWith(0);
    expect(result.current.playheadStore.getBeat()).toBe(0);
    expect(result.current.isPlaying).toBe(true);

    // Stopping after return-to-start stays at beat 0
    act(() => {
      result.current.handleStop();
    });
    expect(result.current.playheadStore.getBeat()).toBe(0);
  });

  it("cancels startup when handleStop is called while getEngine() is still in flight", async () => {
    const setErrorMessage = vi.fn();
    const { result } = renderHook(() =>
      useAudioTransport({
        tracks: [makeTrack()],
        settings: makeSettings(),
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        setErrorMessage,
      }),
    );

    let playPromise!: Promise<void>;
    act(() => {
      playPromise = result.current.handlePlay();
      // Stop synchronously before dynamic import / getEngine resolves.
      result.current.handleStop();
    });

    await act(async () => {
      await playPromise;
    });

    const instance = engineInstances[0]!;
    expect(instance.start).not.toHaveBeenCalled();
    expect(result.current.isPlaying).toBe(false);
  });

  it("stops the engine and ignores state updates when handleStop is called while engine.start() is pending", async () => {
    const setErrorMessage = vi.fn();
    const deferredStart = createDeferred();

    const { result } = renderHook(() =>
      useAudioTransport({
        tracks: [makeTrack()],
        settings: makeSettings(),
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        setErrorMessage,
      }),
    );

    // Preload engine so we can control engine.start().
    await act(async () => {
      await result.current.getEngine();
    });
    const instance = engineInstances[0]!;
    instance.start.mockReturnValueOnce(deferredStart.promise);

    act(() => {
      result.current.handleSeekToBeat(8);
    });
    act(() => {
      void result.current.handlePlay();
    });

    // Wait for getEngine() microtask so engine.start(8) has been invoked.
    await act(async () => {
      await Promise.resolve();
    });
    expect(instance.start).toHaveBeenCalledWith(8);

    // Stop while engine.start(8) is still pending returns playhead to parked beat 8.
    act(() => {
      result.current.handleStop();
    });
    expect(instance.stop).toHaveBeenCalledTimes(1);
    expect(result.current.playheadStore.getBeat()).toBe(8);

    // Resolve the stale start promise: engine.stop() should be called again and playhead stays at 8.
    await act(async () => {
      deferredStart.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(instance.stop).toHaveBeenCalledTimes(2);
    expect(result.current.isPlaying).toBe(false);
    expect(result.current.playheadStore.getBeat()).toBe(8);

    // Second stop while already stopped resets edit cursor and playhead to 0.
    act(() => {
      result.current.handleStop();
    });
    expect(result.current.playheadStore.getBeat()).toBe(0);
  });

  it("cancels an earlier play request when a newer handlePlay supersedes it during engine.start()", async () => {
    const setErrorMessage = vi.fn();
    const firstStart = createDeferred();
    const secondStart = createDeferred();

    const { result } = renderHook(() =>
      useAudioTransport({
        tracks: [makeTrack()],
        settings: makeSettings(),
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        setErrorMessage,
      }),
    );

    await act(async () => {
      await result.current.getEngine();
    });
    const instance = engineInstances[0]!;
    instance.start
      .mockReturnValueOnce(firstStart.promise)
      .mockReturnValueOnce(secondStart.promise);

    act(() => {
      result.current.handleSeekToBeat(4);
      void result.current.handlePlay();
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Park at a newer beat and trigger a newer play request before the first start finishes.
    act(() => {
      result.current.handleSeekToBeat(12);
      void result.current.handlePlay();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(instance.start).toHaveBeenNthCalledWith(1, 4);
    expect(instance.start).toHaveBeenNthCalledWith(2, 12);

    // Resolve the stale first request -> should stop and not overwrite playhead to 4.
    await act(async () => {
      firstStart.resolve();
      await Promise.resolve();
    });
    expect(instance.stop).toHaveBeenCalledTimes(1);
    expect(result.current.isPlaying).toBe(false);
    expect(result.current.playheadStore.getBeat()).toBe(12);

    // Resolve the latest request -> should start playing at beat 12.
    await act(async () => {
      secondStart.resolve();
      await Promise.resolve();
    });
    expect(result.current.isPlaying).toBe(true);
    expect(result.current.playheadStore.getBeat()).toBe(12);
  });

  it("stops the engine and suppresses errors when unmounted during engine.start() or getEngine()", async () => {
    const setErrorMessage = vi.fn();
    const deferredStart = createDeferred();

    const { result, unmount } = renderHook(() =>
      useAudioTransport({
        tracks: [makeTrack()],
        settings: makeSettings(),
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        setErrorMessage,
      }),
    );

    await act(async () => {
      await result.current.getEngine();
    });
    const instance = engineInstances[0]!;
    instance.start.mockReturnValueOnce(deferredStart.promise);

    let playPromise!: Promise<void>;
    act(() => {
      playPromise = result.current.handlePlay();
    });
    await act(async () => {
      await Promise.resolve();
    });

    unmount();

    await act(async () => {
      deferredStart.resolve();
      await playPromise;
    });

    expect(instance.stop).toHaveBeenCalledTimes(1);
    expect(setErrorMessage).toHaveBeenCalledTimes(1);
    expect(setErrorMessage).toHaveBeenCalledWith(null);

    // Also verify unmount during getEngine() suppresses error reporting in handlePlay.
    setErrorMessage.mockClear();
    const secondHook = renderHook(() =>
      useAudioTransport({
        tracks: [makeTrack()],
        settings: makeSettings(),
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        setErrorMessage,
      }),
    );

    let secondPlayPromise!: Promise<void>;
    act(() => {
      secondPlayPromise = secondHook.result.current.handlePlay();
      secondHook.unmount();
    });
    await act(async () => {
      await secondPlayPromise;
    });

    // Only the initial setErrorMessage(null) before getEngine() should have been called.
    expect(setErrorMessage).toHaveBeenCalledTimes(1);
    expect(setErrorMessage).toHaveBeenCalledWith(null);
  });

  it("reports Error messages and fallback text on startup failure, and suppresses errors for stale requests", async () => {
    const setErrorMessage = vi.fn();

    const { result } = renderHook(() =>
      useAudioTransport({
        tracks: [makeTrack()],
        settings: makeSettings(),
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        setErrorMessage,
      }),
    );

    await act(async () => {
      await result.current.getEngine();
    });
    const instance = engineInstances[0]!;

    // Error instance preserves its message.
    instance.start.mockRejectedValueOnce(new Error("AudioContext suspended"));
    await act(async () => {
      await result.current.handlePlay();
    });
    expect(setErrorMessage).toHaveBeenLastCalledWith("AudioContext suspended");
    expect(result.current.isPlaying).toBe(false);

    // Non-Error rejection falls back to default playback failure message.
    instance.start.mockRejectedValueOnce("unexpected failure");
    await act(async () => {
      result.current.handleSeekToBeat(0);
      await result.current.handlePlay();
    });
    expect(instance.start).toHaveBeenLastCalledWith(0);
    expect(setErrorMessage).toHaveBeenLastCalledWith("Audio playback failed.");
    expect(result.current.isPlaying).toBe(false);

    // Stale rejection after handleStop suppresses error message update.
    setErrorMessage.mockClear();
    const deferredRejection = createDeferred();
    instance.start.mockReturnValueOnce(deferredRejection.promise);

    let stalePlayPromise!: Promise<void>;
    act(() => {
      stalePlayPromise = result.current.handlePlay();
    });
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      result.current.handleStop();
    });

    await act(async () => {
      deferredRejection.reject(new Error("Should be suppressed"));
      await stalePlayPromise;
    });

    expect(setErrorMessage).toHaveBeenCalledTimes(1);
    expect(setErrorMessage).toHaveBeenCalledWith(null);
  });
});
