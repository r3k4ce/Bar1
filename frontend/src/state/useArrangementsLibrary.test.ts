import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apiClient from "../api/client";
import type { LoopSettings, SavedArrangementSummary } from "../types/music";
import { useArrangementsLibrary } from "./useArrangementsLibrary";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof import("../api/client")>("../api/client");
  return {
    ...actual,
    listArrangements: vi.fn(),
  };
});

const SAMPLE_SUMMARY: SavedArrangementSummary = {
  id: "arr-1",
  name: "Late Night Rhodes",
  created_at: "2026-01-01T00:00:00+00:00",
  updated_at: "2026-01-01T00:00:01+00:00",
  key_root: "A",
  key_mode: "minor",
  bpm: 110,
  bars: 4,
  genre: "auto",
  track_count: 2,
};

const DEFAULT_SETTINGS: LoopSettings = {
  key_root: "A",
  key_mode: "minor",
  bpm: 110,
  bars: 4,
  genre: "auto",
  swing: 0,
  swing_grid: "16th",
  humanize: 0,
  chords: [],
};

function makeHookOptions() {
  return {
    settings: DEFAULT_SETTINGS,
    tracks: [],
    drumsEnabled: false,
    drumVariation: "A" as const,
    drumVolume: 0.75,
    activeArrangementId: null,
    activeArrangementName: null,
    modeLabels: {
      major: "Major",
      minor: "Minor",
      dorian: "Dorian",
      phrygian: "Phrygian",
      lydian: "Lydian",
      mixolydian: "Mixolydian",
      harmonic_minor: "Harmonic Minor",
      pentatonic_minor: "Pentatonic Minor",
    },
    markArrangementSaved: vi.fn(),
    detachArrangementIfActive: vi.fn(),
    syncActiveArrangementName: vi.fn(),
    loadArrangement: vi.fn(),
    onBeforeLoadArrangement: vi.fn(),
    setErrorMessage: vi.fn(),
    showToast: vi.fn(),
  };
}

describe("useArrangementsLibrary", () => {
  const listArrangementsMock = vi.mocked(apiClient.listArrangements);

  beforeEach(() => {
    listArrangementsMock.mockReset();
  });

  it("skips redundant listArrangements fetches when opening the library after a clean mount", async () => {
    listArrangementsMock.mockResolvedValue([SAMPLE_SUMMARY]);

    const { result } = renderHook(() => useArrangementsLibrary(makeHookOptions()));

    await waitFor(() => {
      expect(result.current.arrangements).toEqual([SAMPLE_SUMMARY]);
    });
    expect(result.current.libraryLoadFailed).toBe(false);
    expect(listArrangementsMock).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleOpenLibrary();
    });
    expect(result.current.dialogMode).toBe("library");
    expect(listArrangementsMock).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.closeDialog();
      result.current.handleOpenLibrary();
    });
    expect(result.current.dialogMode).toBe("library");
    expect(listArrangementsMock).toHaveBeenCalledTimes(1);
  });

  it("retries listArrangements when opening the library after a failed mount and stops re-fetching once loaded", async () => {
    listArrangementsMock
      .mockRejectedValueOnce(new Error("Backend unavailable"))
      .mockResolvedValueOnce([SAMPLE_SUMMARY]);

    const { result } = renderHook(() => useArrangementsLibrary(makeHookOptions()));

    await waitFor(() => {
      expect(result.current.libraryLoadFailed).toBe(true);
    });
    expect(listArrangementsMock).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleOpenLibrary();
    });

    await waitFor(() => {
      expect(result.current.arrangements).toEqual([SAMPLE_SUMMARY]);
      expect(result.current.libraryLoadFailed).toBe(false);
    });
    expect(listArrangementsMock).toHaveBeenCalledTimes(2);

    // Subsequent library open does not re-fetch once loaded cleanly.
    act(() => {
      result.current.closeDialog();
      result.current.handleOpenLibrary();
    });
    expect(listArrangementsMock).toHaveBeenCalledTimes(2);
  });

  it("fetches on library open if initial mount has not completed yet and supports manual retry on error", async () => {
    let resolveInitial: ((items: SavedArrangementSummary[]) => void) | undefined;
    const initialPromise = new Promise<SavedArrangementSummary[]>((resolve) => {
      resolveInitial = resolve;
    });

    listArrangementsMock
      .mockReturnValueOnce(initialPromise)
      .mockRejectedValueOnce(new Error("Temporary failure"))
      .mockResolvedValueOnce([SAMPLE_SUMMARY]);

    const { result } = renderHook(() => useArrangementsLibrary(makeHookOptions()));
    expect(listArrangementsMock).toHaveBeenCalledTimes(1);

    // Opening while initial load is still pending triggers a fetch.
    act(() => {
      result.current.handleOpenLibrary();
    });
    expect(listArrangementsMock).toHaveBeenCalledTimes(2);

    await waitFor(() => {
      expect(result.current.libraryLoadFailed).toBe(true);
      expect(result.current.dialogError).toBe("Temporary failure");
    });

    // Manual retry still works on error.
    act(() => {
      result.current.handleRetryLibrary();
    });
    expect(listArrangementsMock).toHaveBeenCalledTimes(3);

    await waitFor(() => {
      expect(result.current.arrangements).toEqual([SAMPLE_SUMMARY]);
      expect(result.current.libraryLoadFailed).toBe(false);
      expect(result.current.dialogError).toBeNull();
    });

    resolveInitial?.([SAMPLE_SUMMARY]);
  });
});
