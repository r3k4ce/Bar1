import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import {
  GENERATED_TRACK,
  generate,
  makeResponse,
  rowFor,
  setupDefaultAppSpies,
} from "./test/appTestHarness";
import { MOCK_CONFIG } from "./test/fixtures";
import type { TrackGenerationResponse } from "./types/music";

const engineMocks = vi.hoisted(() => ({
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
}));

vi.mock("./audio/engine", () => ({
  LoopAudioEngine: vi.fn(function () {
    return engineMocks;
  }),
}));

describe("App recovery controls and pending states", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows plain-language config failure banner with Retry button that recovers when backend returns", async () => {
    const fetchConfigSpy = vi
      .spyOn(client, "fetchConfig")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(MOCK_CONFIG);

    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("/api/config");
    expect(alert).toHaveTextContent(/Could not connect to the studio server/i);

    const retryBtn = within(alert).getByRole("button", { name: "Retry" });
    fireEvent.click(retryBtn);

    await waitFor(() => expect(fetchConfigSpy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("cancels in-flight generate, refine, regenerate, and extend requests without showing an error banner", async () => {
    const abortablePending = () => {
      let capturedSignal: AbortSignal | undefined;
      const impl = (_params: unknown, signal?: AbortSignal) => {
        capturedSignal = signal;
        return new Promise<TrackGenerationResponse>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      };
      return { impl, getSignal: () => capturedSignal };
    };

    const genPending = abortablePending();
    const generateSpy = vi.spyOn(client, "generateTrack").mockImplementationOnce(genPending.impl);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    // 1. Cancel generation
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "warm rhodes" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    const composingBtn = await screen.findByRole("button", { name: "Composing…" });
    expect(composingBtn).toHaveAttribute("aria-disabled", "true");
    expect(composingBtn).toHaveAttribute("aria-busy", "true");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(genPending.getSignal()?.aborted).toBe(true);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Generate Track/i })).toBeEnabled(),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Generate a track cleanly for track-level operations
    generateSpy.mockResolvedValueOnce(makeResponse(GENERATED_TRACK));
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    await screen.findByText("Warm Rhodes");

    // 2. Cancel refine from ComposerDock
    const refinePending = abortablePending();
    vi.spyOn(client, "refineTrack").mockImplementationOnce(refinePending.impl);

    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.change(screen.getByLabelText("Refine Warm Rhodes"), { target: { value: "softer" } });
    fireEvent.click(screen.getByRole("button", { name: "Refine" }));
    expect(await screen.findByRole("button", { name: "Refining…" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(refinePending.getSignal()?.aborted).toBe(true);
    await waitFor(() => expect(screen.getByRole("button", { name: "Refine" })).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // 3. Cancel regenerate from ChannelRow busy overlay
    const regenPending = abortablePending();
    generateSpy.mockImplementationOnce(regenPending.impl);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate Warm Rhodes" }));
    expect(await screen.findByRole("status", { name: "Regenerating Warm Rhodes" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel Warm Rhodes" }));
    expect(regenPending.getSignal()?.aborted).toBe(true);
    await waitFor(() =>
      expect(screen.queryByRole("status", { name: "Regenerating Warm Rhodes" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // 4. Cancel extend from ChannelRow busy overlay
    const extendPending = abortablePending();
    vi.spyOn(client, "extendTrack").mockImplementationOnce(extendPending.impl);
    fireEvent.click(screen.getByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" }));
    expect(await screen.findByRole("status", { name: "Extending Warm Rhodes" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel Warm Rhodes" }));
    expect(extendPending.getSignal()?.aborted).toBe(true);
    await waitFor(() =>
      expect(screen.queryByRole("status", { name: "Extending Warm Rhodes" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows toast feedback on manual idea refresh failure while keeping auto suggestion failures silent", async () => {
    vi.spyOn(client, "fetchConfig").mockResolvedValue({
      ...MOCK_CONFIG,
      api_key_configured: true,
    });
    const suggestSpy = vi
      .spyOn(client, "suggestIdeas")
      .mockRejectedValueOnce(new Error("Suggestions offline"))
      .mockRejectedValueOnce(new Error("Auto background blip"));

    generate(GENERATED_TRACK);
    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh prompt ideas" })).toBeEnabled(),
    );

    // Manual refresh failure surfaces toast feedback
    fireEvent.click(screen.getByRole("button", { name: "Refresh prompt ideas" }));
    expect(await screen.findByText("Suggestions offline")).toBeInTheDocument();

    // Dismiss toast so we can verify auto failure stays silent
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Suggestions offline")).not.toBeInTheDocument();

    // Generating a track triggers automatic suggestion fetch which fails silently
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    await screen.findByText("Warm Rhodes");
    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(2));

    expect(screen.queryByText("Auto background blip")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("marks Library degraded on startup listArrangements failure and recovers on Retry inside dialog", async () => {
    const listSpy = vi
      .spyOn(client, "listArrangements")
      .mockRejectedValueOnce(new Error("Library offline"))
      .mockRejectedValueOnce(new Error("Still offline"))
      .mockResolvedValueOnce([
        {
          id: "arr-1",
          name: "Saved Groove",
          created_at: "2026-12-02T20:00:00Z",
          updated_at: "2026-12-02T20:00:00Z",
          key_root: "A",
          key_mode: "minor",
          bpm: 110,
          bars: 4,
          genre: "auto",
          track_count: 1,
        },
      ]);

    render(<App />);
    const libBtn = await screen.findByRole("button", { name: /Library/i });
    await waitFor(() => expect(libBtn).toHaveAttribute("data-library-degraded", "true"));

    fireEvent.click(libBtn);
    const dialogAlert = await screen.findByRole("alert");
    expect(dialogAlert).toHaveTextContent("Still offline");

    fireEvent.click(within(dialogAlert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Saved Groove")).toBeInTheDocument();
    expect(listSpy).toHaveBeenCalledTimes(3);
    expect(libBtn).not.toHaveAttribute("data-library-degraded");
  });

  it("disables full and single-track MIDI export buttons with loading state while downloads are in flight", async () => {
    let resolveFull!: () => void;
    let resolveTrack!: () => void;
    vi.spyOn(client, "downloadLoopMidi").mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveFull = resolve; }),
    );
    vi.spyOn(client, "downloadTrackMidi").mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveTrack = resolve; }),
    );

    generate(GENERATED_TRACK);
    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    await screen.findByText("Warm Rhodes");

    const fullExportBtn = screen.getByRole("button", { name: /Export Full MIDI/i });
    fireEvent.click(fullExportBtn);
    expect(fullExportBtn).toBeDisabled();
    expect(fullExportBtn).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      resolveFull();
    });
    await waitFor(() => expect(fullExportBtn).toBeEnabled());

    const trackExportBtn = screen.getByRole("button", { name: "Download MIDI for Warm Rhodes" });
    fireEvent.click(trackExportBtn);
    expect(trackExportBtn).toBeDisabled();
    expect(trackExportBtn).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      resolveTrack();
    });
    await waitFor(() => expect(trackExportBtn).toBeEnabled());
  });
});
