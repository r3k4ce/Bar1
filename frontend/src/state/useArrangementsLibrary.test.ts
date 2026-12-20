import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apiClient from "../api/client";
import { MODE_LABELS, makeSettings, makeTrack } from "../test/fixtures";
import type { SavedArrangement, SavedArrangementSummary } from "../types/music";
import { useArrangementsLibrary } from "./useArrangementsLibrary";

vi.mock("../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/client")>();
  return {
    ...actual,
    listArrangements: vi.fn(),
    createArrangement: vi.fn(),
    getArrangement: vi.fn(),
    renameArrangement: vi.fn(),
    deleteArrangement: vi.fn(),
    updateArrangement: vi.fn(),
  };
});

const INITIAL_SUMMARY: SavedArrangementSummary = {
  id: "arr-1",
  name: "Late Night Rhodes",
  created_at: "2026-12-02T19:00:00Z",
  updated_at: "2026-12-02T20:15:00Z",
  key_root: "A",
  key_mode: "minor",
  bpm: 110,
  bars: 4,
  genre: "lofi_neosoul",
  track_count: 1,
};

function makeSavedArrangement(overrides: Partial<SavedArrangement> = {}): SavedArrangement {
  return {
    id: "arr-2",
    name: "Midnight Groove",
    created_at: "2026-12-02T21:00:00Z",
    updated_at: "2026-12-02T21:00:00Z",
    settings: makeSettings(),
    tracks: [makeTrack()],
    drums_enabled: true,
    drum_variation: "A",
    drum_volume: 0.75,
    ...overrides,
  };
}

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeOptions(overrides: Partial<Parameters<typeof useArrangementsLibrary>[0]> = {}) {
  return {
    settings: makeSettings(),
    tracks: [makeTrack()],
    drumsEnabled: true,
    drumVariation: "A" as const,
    drumVolume: 0.75,
    activeArrangementId: "arr-1",
    activeArrangementName: "Late Night Rhodes",
    modeLabels: MODE_LABELS,
    markArrangementSaved: vi.fn(),
    detachArrangementIfActive: vi.fn(),
    syncActiveArrangementName: vi.fn(),
    loadArrangement: vi.fn(),
    onBeforeLoadArrangement: vi.fn(),
    setErrorMessage: vi.fn(),
    showToast: vi.fn(),
    ...overrides,
  };
}

describe("useArrangementsLibrary", () => {
  const listArrangementsMock = vi.mocked(apiClient.listArrangements);

  beforeEach(() => {
    vi.clearAllMocks();
    listArrangementsMock.mockReset();
    listArrangementsMock.mockResolvedValue([INITIAL_SUMMARY]);
  });

  it("blocks handleSaveNewArrangement when tracks is empty", async () => {
    const options = makeOptions({ tracks: [] });
    const { result } = renderHook(() => useArrangementsLibrary(options));
    await waitFor(() => expect(result.current.arrangements).toHaveLength(1));

    let ok = true;
    await act(async () => {
      ok = await result.current.handleSaveNewArrangement("Empty Loop");
    });

    expect(ok).toBe(false);
    expect(apiClient.createArrangement).not.toHaveBeenCalled();
    expect(result.current.arrangementBusy).toBe(false);
    expect(result.current.dialogError).toBeNull();
  });

  it("guards all four actions while arrangementBusy is true and resets busy in finally", async () => {
    const deferred = makeDeferred<SavedArrangement>();
    vi.mocked(apiClient.createArrangement).mockReturnValue(deferred.promise);

    const options = makeOptions();
    const { result } = renderHook(() => useArrangementsLibrary(options));
    await waitFor(() => expect(result.current.arrangements).toHaveLength(1));

    let savePromise!: Promise<boolean>;
    act(() => {
      savePromise = result.current.handleSaveNewArrangement("Midnight Groove");
    });

    expect(result.current.arrangementBusy).toBe(true);

    let blockedSave = true;
    let blockedLoad = true;
    let blockedRename = true;
    let blockedDelete = true;
    await act(async () => {
      blockedSave = await result.current.handleSaveNewArrangement("Duplicate");
      blockedLoad = await result.current.handleLoadArrangement("arr-1");
      blockedRename = await result.current.handleRenameArrangement("arr-1", "Renamed");
      blockedDelete = await result.current.handleDeleteArrangement("arr-1");
    });

    expect(blockedSave).toBe(false);
    expect(blockedLoad).toBe(false);
    expect(blockedRename).toBe(false);
    expect(blockedDelete).toBe(false);
    expect(apiClient.createArrangement).toHaveBeenCalledTimes(1);
    expect(apiClient.getArrangement).not.toHaveBeenCalled();
    expect(apiClient.renameArrangement).not.toHaveBeenCalled();
    expect(apiClient.deleteArrangement).not.toHaveBeenCalled();

    const saved = makeSavedArrangement();
    await act(async () => {
      deferred.resolve(saved);
      expect(await savePromise).toBe(true);
    });

    expect(result.current.arrangementBusy).toBe(false);
    expect(options.markArrangementSaved).toHaveBeenCalledWith(saved.id, saved.name);
    expect(options.showToast).toHaveBeenCalledWith(`Saved "${saved.name}"`);
    expect(result.current.dialogMode).toBe("closed");
  });

  it("formats errors, resets arrangementBusy in finally, and clears prior dialogError for all four actions", async () => {
    const options = makeOptions();
    const { result } = renderHook(() => useArrangementsLibrary(options));
    await waitFor(() => expect(result.current.arrangements).toHaveLength(1));

    // 1. Save failure with Error message, then fallback message
    vi.mocked(apiClient.createArrangement).mockRejectedValueOnce(new Error("Disk full"));
    await act(async () => {
      expect(await result.current.handleSaveNewArrangement("Fail Save")).toBe(false);
    });
    expect(result.current.dialogError).toBe("Disk full");
    expect(result.current.arrangementBusy).toBe(false);

    vi.mocked(apiClient.createArrangement).mockRejectedValueOnce("non-error");
    await act(async () => {
      expect(await result.current.handleSaveNewArrangement("Fail Save 2")).toBe(false);
    });
    expect(result.current.dialogError).toBe("Failed to save arrangement.");
    expect(result.current.arrangementBusy).toBe(false);

    // 2. Load failure with fallback message, then success clears dialogError
    vi.mocked(apiClient.getArrangement).mockRejectedValueOnce(null);
    await act(async () => {
      expect(await result.current.handleLoadArrangement("arr-1")).toBe(false);
    });
    expect(result.current.dialogError).toBe("Failed to load arrangement.");
    expect(result.current.arrangementBusy).toBe(false);

    const loaded = makeSavedArrangement({ id: "arr-1", name: "Late Night Rhodes" });
    vi.mocked(apiClient.getArrangement).mockResolvedValueOnce(loaded);
    await act(async () => {
      expect(await result.current.handleLoadArrangement("arr-1")).toBe(true);
    });
    expect(result.current.dialogError).toBeNull();
    expect(result.current.arrangementBusy).toBe(false);
    expect(options.onBeforeLoadArrangement).toHaveBeenCalledTimes(1);
    expect(options.loadArrangement).toHaveBeenCalledWith(loaded);

    // 3. Rename failure with Error message and fallback, then success
    vi.mocked(apiClient.renameArrangement).mockRejectedValueOnce(new Error("Name conflict"));
    await act(async () => {
      expect(await result.current.handleRenameArrangement("arr-1", "Dup")).toBe(false);
    });
    expect(result.current.dialogError).toBe("Name conflict");
    expect(result.current.arrangementBusy).toBe(false);

    vi.mocked(apiClient.renameArrangement).mockRejectedValueOnce(undefined);
    await act(async () => {
      expect(await result.current.handleRenameArrangement("arr-1", "Dup")).toBe(false);
    });
    expect(result.current.dialogError).toBe("Failed to rename arrangement.");
    expect(result.current.arrangementBusy).toBe(false);

    const renamedSummary: SavedArrangementSummary = {
      ...INITIAL_SUMMARY,
      name: "Warm Rhodes v2",
    };
    vi.mocked(apiClient.renameArrangement).mockResolvedValueOnce(renamedSummary);
    await act(async () => {
      expect(await result.current.handleRenameArrangement("arr-1", "Warm Rhodes v2")).toBe(true);
    });
    expect(result.current.dialogError).toBeNull();
    expect(result.current.arrangementBusy).toBe(false);
    expect(options.syncActiveArrangementName).toHaveBeenCalledWith("arr-1", "Warm Rhodes v2");

    // 4. Delete failure with Error message and fallback, then success
    vi.mocked(apiClient.deleteArrangement).mockRejectedValueOnce(new Error("Server busy"));
    await act(async () => {
      expect(await result.current.handleDeleteArrangement("arr-1")).toBe(false);
    });
    expect(result.current.dialogError).toBe("Server busy");
    expect(result.current.arrangementBusy).toBe(false);

    vi.mocked(apiClient.deleteArrangement).mockRejectedValueOnce(42);
    await act(async () => {
      expect(await result.current.handleDeleteArrangement("arr-1")).toBe(false);
    });
    expect(result.current.dialogError).toBe("Failed to delete arrangement.");
    expect(result.current.arrangementBusy).toBe(false);

    vi.mocked(apiClient.deleteArrangement).mockResolvedValueOnce(undefined);
    await act(async () => {
      expect(await result.current.handleDeleteArrangement("arr-1")).toBe(true);
    });
    expect(result.current.dialogError).toBeNull();
    expect(result.current.arrangementBusy).toBe(false);
    expect(options.detachArrangementIfActive).toHaveBeenCalledWith("arr-1");
    expect(result.current.arrangements).toHaveLength(0);
  });

  it("skips redundant listArrangements fetches when opening the library after a clean mount", async () => {
    const options = makeOptions({
      tracks: [],
      drumsEnabled: false,
      activeArrangementId: null,
      activeArrangementName: null,
    });
    const { result } = renderHook(() => useArrangementsLibrary(options));

    await waitFor(() => {
      expect(result.current.arrangements).toEqual([INITIAL_SUMMARY]);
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
      .mockResolvedValueOnce([INITIAL_SUMMARY]);

    const options = makeOptions({
      tracks: [],
      drumsEnabled: false,
      activeArrangementId: null,
      activeArrangementName: null,
    });
    const { result } = renderHook(() => useArrangementsLibrary(options));

    await waitFor(() => {
      expect(result.current.libraryLoadFailed).toBe(true);
    });
    expect(listArrangementsMock).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleOpenLibrary();
    });

    await waitFor(() => {
      expect(result.current.arrangements).toEqual([INITIAL_SUMMARY]);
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
    const initial = makeDeferred<SavedArrangementSummary[]>();

    listArrangementsMock
      .mockReturnValueOnce(initial.promise)
      .mockRejectedValueOnce(new Error("Temporary failure"))
      .mockResolvedValueOnce([INITIAL_SUMMARY]);

    const options = makeOptions({
      tracks: [],
      drumsEnabled: false,
      activeArrangementId: null,
      activeArrangementName: null,
    });
    const { result } = renderHook(() => useArrangementsLibrary(options));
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
      expect(result.current.arrangements).toEqual([INITIAL_SUMMARY]);
      expect(result.current.libraryLoadFailed).toBe(false);
      expect(result.current.dialogError).toBeNull();
    });

    initial.resolve([INITIAL_SUMMARY]);
  });
});
