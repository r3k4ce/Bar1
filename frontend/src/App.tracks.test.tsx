import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import {
  DEFAULT_USAGE,
} from "./test/fixtures";
import {
  GENERATED_TRACK,
  SECOND_TRACK,
  generate,
  rowFor,
  setupDefaultAppSpies,
} from "./test/appTestHarness";
import type {
  TrackData,
  TrackGenerationResponse,
} from "./types/music";

const engineMocks = vi.hoisted(() => ({
  start: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn(),
  dispose: vi.fn(),
  updateState: vi.fn(),
  getCurrentBeat: vi.fn().mockReturnValue(2.0),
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

describe("App track actions", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("selecting a channel toggles: second click deselects, back button clears, retarget follows clicks", async () => {
    generate(GENERATED_TRACK);
    generate(SECOND_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    const rowA = () => rowFor("Warm Rhodes");
    const rowB = () => rowFor("Finger Bass");
    expect(rowA()).toHaveAttribute("aria-pressed", "false");
    expect(rowB()).toHaveAttribute("aria-pressed", "false");

    // First click selects.
    fireEvent.click(rowA());
    expect(rowA()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();

    // Second click on the same row deselects.
    fireEvent.click(rowA());
    expect(rowA()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Refine Warm Rhodes/i)).not.toBeInTheDocument();

    // Back button also clears the selection.
    fireEvent.click(rowA());
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Back to add track/i }));
    expect(rowA()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();

    // Retarget follows the clicked row.
    fireEvent.click(rowA());
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(rowB());
    expect(rowA()).toHaveAttribute("aria-pressed", "false");
    expect(rowB()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("AI — REFINE: Finger Bass")).toBeInTheDocument();
    expect(screen.queryByText("AI — REFINE: Warm Rhodes")).not.toBeInTheDocument();
    expect(screen.getByText("Root-fifth pocket")).toBeInTheDocument();
    expect(screen.getByText("3 notes")).toBeInTheDocument();
  });

  it("deleting the selected channel returns the dock to add mode", async () => {
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(rowFor("Warm Rhodes"));
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));

    expect(await screen.findByTestId("starter-hub")).toBeInTheDocument();
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Refine Warm Rhodes/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Track Prompt/i)).toBeInTheDocument();
  });

  it("selection retargets refine while another track is busy", async () => {
    generate(GENERATED_TRACK);
    generate(SECOND_TRACK);

    let resolveRefine!: (response: TrackGenerationResponse) => void;
    const refinePromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveRefine = resolve;
    });
    const refineSpy = vi.spyOn(client, "refineTrack").mockReturnValue(refinePromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    // Start refining Warm Rhodes and leave it pending.
    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "more syncopation" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));

    expect(
      await screen.findByRole("status", { name: "Refining Warm Rhodes" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Refine Warm Rhodes/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /Refining…/i })).toBeDisabled();
    expect(refineSpy).toHaveBeenCalledTimes(1);

    // Retarget to Finger Bass while Warm Rhodes is still busy.
    fireEvent.click(rowFor("Finger Bass"));
    expect(screen.getByText("AI — REFINE: Finger Bass")).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Refining Finger Bass" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Refining Warm Rhodes" })).toBeInTheDocument();

    const refineBass = screen.getByLabelText(/Refine Finger Bass/i);
    expect(refineBass).toBeEnabled();
    fireEvent.change(refineBass, { target: { value: "add slides" } });
    expect(screen.getByRole("button", { name: /^Refine$/i })).toBeEnabled();

    // Resolve the background refine: the busy row clears and the retarget stays put.
    await act(async () => {
      resolveRefine({
        track: {
          ...GENERATED_TRACK,
          musical_summary: "Am9 to Fmaj7 progression [refined]",
        },
        usage: DEFAULT_USAGE,
      });
      await refinePromise;
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("status", { name: "Refining Warm Rhodes" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText("AI — REFINE: Finger Bass")).toBeInTheDocument();
    expect(rowFor("Finger Bass")).toHaveAttribute("aria-pressed", "true");
    expect(refineSpy).toHaveBeenCalledTimes(1);
  });

  it("overlapping refines stay busy until each track's own call settles", async () => {
    generate(GENERATED_TRACK);
    generate(SECOND_TRACK);

    let resolveRhodes!: (response: TrackGenerationResponse) => void;
    let resolveBass!: (response: TrackGenerationResponse) => void;
    const rhodesPromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveRhodes = resolve;
    });
    const bassPromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveBass = resolve;
    });
    const refineSpy = vi
      .spyOn(client, "refineTrack")
      .mockReturnValueOnce(rhodesPromise)
      .mockReturnValueOnce(bassPromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    // Start refining Warm Rhodes, then retarget and start Finger Bass while it is in flight.
    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "tighten Rhodes" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));
    expect(
      await screen.findByRole("status", { name: "Refining Warm Rhodes" }),
    ).toBeInTheDocument();

    fireEvent.click(rowFor("Finger Bass"));
    fireEvent.change(screen.getByLabelText(/Refine Finger Bass/i), {
      target: { value: "add bass slides" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));
    expect(
      await screen.findByRole("status", { name: "Refining Finger Bass" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Refining Warm Rhodes" })).toBeInTheDocument();
    expect(refineSpy).toHaveBeenCalledTimes(2);

    // Resolving Rhodes first must only clear Rhodes; Bass keeps its own busy state.
    await act(async () => {
      resolveRhodes({
        track: {
          ...GENERATED_TRACK,
          musical_summary: "Am9 to Fmaj7 progression [refined]",
        },
        usage: DEFAULT_USAGE,
      });
      await rhodesPromise;
    });

    expect(
      screen.queryByRole("status", { name: "Refining Warm Rhodes" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Refining Finger Bass" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Refine Finger Bass/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /Refining…/i })).toBeDisabled();

    await act(async () => {
      resolveBass({
        track: {
          ...SECOND_TRACK,
          musical_summary: "Root-fifth pocket [refined]",
        },
        usage: DEFAULT_USAGE,
      });
      await bassPromise;
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("status", { name: "Refining Finger Bass" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText(/Refine Finger Bass/i)).toBeEnabled();
  });

  it("shifts part octaves for playback and export without clobbering refine undo", async () => {
    generate(GENERATED_TRACK);
    const refineSpy = vi.spyOn(client, "refineTrack").mockResolvedValueOnce({
      track: {
        ...GENERATED_TRACK,
        musical_summary: "Am9 to Fmaj7 progression [softer]",
        notes: GENERATED_TRACK.notes.map((n) => ({ ...n, velocity: 60 })),
      },
      usage: DEFAULT_USAGE,
    });
    const trackExportSpy = vi.spyOn(client, "downloadTrackMidi").mockResolvedValue(undefined);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    expect(screen.getByText("A3\u2013C4")).toBeInTheDocument();

    // Refine first so an Undo snapshot exists, then shift octave up.
    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "softer" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));
    expect(await screen.findByText(/\[softer\]/)).toBeInTheDocument();
    expect(refineSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Octave up for Warm Rhodes" }));
    expect(screen.getByText("A4\u2013C5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));
    const lastEngineUpdate = engineMocks.updateState.mock.calls.at(-1)?.[0] as {
      tracks: TrackData[];
    };
    expect(lastEngineUpdate.tracks[0]?.notes.map((n) => n.midi)).toEqual([69, 72]);

    fireEvent.click(screen.getByRole("button", { name: "Download MIDI for Warm Rhodes" }));
    await waitFor(() => expect(trackExportSpy).toHaveBeenCalledTimes(1));
    expect(trackExportSpy.mock.calls[0]?.[1].notes.map((n) => n.midi)).toEqual([69, 72]);

    fireEvent.click(screen.getByRole("button", { name: "Octave down for Warm Rhodes" }));
    expect(screen.getByText("A3\u2013C4")).toBeInTheDocument();

    // Undo still reverts to pre-refine track (not clobbered by octave shifts).
    fireEvent.click(screen.getByRole("button", { name: "Octave up for Warm Rhodes" }));
    expect(screen.getByText("A4\u2013C5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Undo Warm Rhodes/i }));
    expect(screen.getByText("Am9 to Fmaj7 progression")).toBeInTheDocument();
    expect(screen.getByText("A3\u2013C4")).toBeInTheDocument();
  });
});
