import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { AudioLoadFailureError, type AudioLoadError } from "./audio/errors";
import { GENERATED_TRACK, generate, setupDefaultAppSpies } from "./test/appTestHarness";

const engineHarness = vi.hoisted(() => ({
  onLoadError: undefined as ((error: AudioLoadError) => void) | undefined,
  mocks: {
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
    dispose: vi.fn(),
    updateState: vi.fn(),
    getCurrentBeat: vi.fn().mockReturnValue(0),
    seekToBeat: vi.fn(),
    previewChords: vi.fn().mockResolvedValue(true),
    previewSingleChord: vi.fn().mockResolvedValue(true),
    previewNote: vi.fn().mockResolvedValue(undefined),
    stopPreview: vi.fn(),
    clearFailedAudioCache: vi.fn(),
    retryAudioLoad: vi.fn().mockResolvedValue({ instrumentIds: [], drumKitIds: [] }),
  },
}));

vi.mock("./audio/engine", () => ({
  LoopAudioEngine: vi.fn(function (options?: { onLoadError?: (error: AudioLoadError) => void }) {
    engineHarness.onLoadError = options?.onLoadError;
    return engineHarness.mocks;
  }),
}));

describe("App audio error recovery", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
    engineHarness.onLoadError = undefined;
    engineHarness.mocks.start.mockReset().mockResolvedValue(undefined);
    engineHarness.mocks.previewNote.mockReset().mockResolvedValue(undefined);
    engineHarness.mocks.clearFailedAudioCache.mockReset();
    engineHarness.mocks.retryAudioLoad
      .mockReset()
      .mockResolvedValue({ instrumentIds: [], drumKitIds: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps Play stopped on failed soundfont load and recovers when Retry is clicked", async () => {
    generate(GENERATED_TRACK);
    engineHarness.mocks.start
      .mockRejectedValueOnce(
        new AudioLoadFailureError(
          { instrumentIds: ["electric_piano_1"], drumKitIds: [] },
          "playback",
        ),
      )
      .mockResolvedValueOnce(undefined);

    render(<App />);
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Electric Piano \(Rhodes\)/);
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(engineHarness.mocks.clearFailedAudioCache).toHaveBeenCalledWith({
        instrumentIds: ["electric_piano_1"],
        drumKitIds: [],
      });
      expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("surfaces drum kit load warnings with a working Retry action", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /Drums/i });

    act(() => {
      engineHarness.onLoadError?.({
        kind: "drumKit",
        kitId: "tr909",
        label: "TR-909 Club Kit",
        cause: new Error("404"),
      });
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/TR-909 Club Kit/);
    expect(alert).not.toHaveTextContent("404");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(engineHarness.mocks.retryAudioLoad).toHaveBeenCalledWith({
        instrumentIds: [],
        drumKitIds: ["tr909"],
      });
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("surfaces Piano Roll note audition failures with Retry instead of silent clicks", async () => {
    generate(GENERATED_TRACK);
    engineHarness.mocks.previewNote
      .mockRejectedValueOnce(
        new AudioLoadFailureError(
          { instrumentIds: ["electric_piano_1"], drumKitIds: [] },
          "preview",
        ),
      )
      .mockResolvedValueOnce(undefined);

    render(<App />);
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    fireEvent.click(screen.getByRole("button", { name: "Audition C4" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Electric Piano \(Rhodes\)/);
    expect(alert).toHaveTextContent(/note preview/i);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(engineHarness.mocks.clearFailedAudioCache).toHaveBeenCalledWith({
        instrumentIds: ["electric_piano_1"],
        drumKitIds: [],
      });
      expect(engineHarness.mocks.previewNote).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
