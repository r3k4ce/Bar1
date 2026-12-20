import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSettings, makeTrack } from "../test/fixtures";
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
});
