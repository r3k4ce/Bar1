import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import { GENERATED_TRACK, setupDefaultAppSpies } from "./test/appTestHarness";
import { MOCK_CONFIG, makeNote, makeTrack } from "./test/fixtures";
import type { ImportMidiResponse } from "./types/music";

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

const IMPORTED_RESPONSE: ImportMidiResponse = {
  filename: "sketch.mid",
  tracks: [
    makeTrack({
      id: "import-1",
      name: "Imported Rhodes",
      instrument_id: "electric_piano_1",
      notes: [makeNote(57, 0, 2, 90), makeNote(60, 0, 2, 86)],
      bars: 8,
    }),
    makeTrack({
      id: "import-2",
      name: "Imported Bass",
      instrument_id: "electric_bass_finger",
      notes: [makeNote(45, 0, 1, 96), makeNote(40, 16, 2, 92)],
      bars: 8,
    }),
  ],
  bpm: 128,
  bpm_detected: true,
  key_root: "D",
  key_mode: "minor",
  bars: 8,
  chords: ["Dm", "Bb", "F", "C", "Dm", "Bb", "Gm", "A"],
  warnings: [
    "Skipped 12 GM percussion note(s) on MIDI channel 9 (Bar1 uses its built-in drum engine).",
    "Clamped or omitted 4 note(s) extending beyond Bar1's 8-bar (32-beat) limit.",
  ],
};

describe("App MIDI import", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("imports a .mid file via Toolbar even when AI is disabled and replaces loop with detected metadata", async () => {
    vi.spyOn(client, "fetchConfig").mockResolvedValue({
      ...MOCK_CONFIG,
      api_key_configured: false,
    });
    const importSpy = vi.spyOn(client, "importMidiFile").mockResolvedValue(IMPORTED_RESPONSE);

    render(<App />);

    const importBtn = await screen.findByRole("button", { name: /Import MIDI/i });
    expect(importBtn).not.toBeDisabled();

    const fileInput = screen.getByLabelText("Import MIDI file") as HTMLInputElement;
    const midiFile = new File(["MThd"], "sketch.mid", { type: "audio/midi" });
    fireEvent.change(fileInput, { target: { files: [midiFile] } });

    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledWith(midiFile);
    });

    const dialog = await screen.findByRole("dialog", { name: /Import MIDI/i });
    expect(within(dialog).getByText("sketch.mid")).toBeInTheDocument();
    expect(within(dialog).getByText("Imported Rhodes")).toBeInTheDocument();
    expect(within(dialog).getByText("Imported Bass")).toBeInTheDocument();
    expect(within(dialog).getByText(/Skipped 12 GM percussion note/)).toBeInTheDocument();
    expect(within(dialog).getByText(/extending beyond Bar1's 8-bar/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /Import 2 Tracks/i }));

    await waitFor(() => {
      expect(screen.getByText("Imported Rhodes")).toBeInTheDocument();
      expect(screen.getByText("Imported Bass")).toBeInTheDocument();
    });
    expect(screen.getByText(/TRACK RACK — 8 BARS/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Key")).toHaveValue("D");
    expect(screen.getByLabelText("Scale mode")).toHaveValue("minor");
    expect(screen.getByLabelText("BPM")).toHaveAttribute("aria-valuenow", "128");
  });

  it("supports drag-and-drop onto Channel Rack and Append tracks mode without overwriting BPM/key", async () => {
    window.localStorage.setItem(
      "bar1:loop:v1",
      JSON.stringify({
        settings: {
          key_root: "A",
          key_mode: "minor",
          bpm: 110,
          bars: 4,
          genre: "auto",
          swing: 0,
          swing_grid: "16th",
          humanize: 0,
          chords: [],
        },
        autoGrooveEnabled: true,
        keyLocked: false,
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        selectedReferenceId: "auto",
        tracks: [GENERATED_TRACK],
        undoByTrackId: {},
        activeArrangementId: null,
        activeArrangementName: null,
        savedSignature: null,
      }),
    );

    const importSpy = vi.spyOn(client, "importMidiFile").mockResolvedValue({
      ...IMPORTED_RESPONSE,
      tracks: [IMPORTED_RESPONSE.tracks[0]!],
      bars: 4,
      chords: ["Dm", "Bb", "F", "C"],
      warnings: [],
    });

    render(<App />);
    await screen.findByText(GENERATED_TRACK.name);

    const rack = screen.getByRole("region", { name: /TRACK RACK/i });
    const droppedFile = new File(["MThd"], "drop-sketch.midi", { type: "audio/midi" });
    fireEvent.dragEnter(rack, {
      dataTransfer: { types: ["Files"], files: [droppedFile] },
    });
    expect(screen.getByTestId("midi-drop-overlay")).toBeInTheDocument();

    fireEvent.drop(rack, {
      dataTransfer: { types: ["Files"], files: [droppedFile] },
    });

    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledWith(droppedFile);
    });
    expect(screen.queryByTestId("midi-drop-overlay")).not.toBeInTheDocument();

    const dialog = await screen.findByRole("dialog", { name: /Import MIDI/i });
    expect(within(dialog).getByLabelText(/Append tracks/i)).toBeChecked();
    fireEvent.click(within(dialog).getByLabelText(/Apply detected tempo/i));
    fireEvent.click(within(dialog).getByLabelText(/Apply detected key/i));
    fireEvent.click(within(dialog).getByRole("button", { name: /Append 1 Track/i }));

    await waitFor(() => {
      expect(screen.getByText("Imported Rhodes")).toBeInTheDocument();
    });
    // Existing track preserved, key and BPM stayed at A minor / 110 BPM
    expect(screen.getByText(GENERATED_TRACK.name)).toBeInTheDocument();
    expect(screen.getByLabelText("Key")).toHaveValue("A");
    expect(screen.getByLabelText("BPM")).toHaveAttribute("aria-valuenow", "110");
  });

  it("shows a rack parsing banner while uploading, filters deselected tracks, and undoes replace import via toast Undo", async () => {
    window.localStorage.setItem(
      "bar1:loop:v1",
      JSON.stringify({
        settings: {
          key_root: "A",
          key_mode: "minor",
          bpm: 110,
          bars: 4,
          genre: "auto",
          swing: 0,
          swing_grid: "16th",
          humanize: 0,
          chords: ["Am7", "Dm7", "G7", "Cmaj7"],
        },
        autoGrooveEnabled: true,
        keyLocked: false,
        drumsEnabled: true,
        drumVariation: "B",
        drumVolume: 0.75,
        selectedReferenceId: "auto",
        tracks: [GENERATED_TRACK],
        undoByTrackId: {},
        activeArrangementId: null,
        activeArrangementName: null,
        savedSignature: null,
      }),
    );

    let resolveImport!: (value: ImportMidiResponse) => void;
    const pendingPromise = new Promise<ImportMidiResponse>((resolve) => {
      resolveImport = resolve;
    });
    vi.spyOn(client, "importMidiFile").mockReturnValue(pendingPromise);

    render(<App />);
    await screen.findByText(GENERATED_TRACK.name);

    const rack = screen.getByRole("region", { name: /TRACK RACK/i });
    const droppedFile = new File(["MThd"], "groove.mid", { type: "audio/midi" });
    fireEvent.drop(rack, {
      dataTransfer: { types: ["Files"], files: [droppedFile] },
    });

    // Inline parsing banner appears in ChannelRack while importMidiFile is pending
    const parsingBanner = await within(rack).findByTestId("midi-parsing-banner");
    expect(parsingBanner).toHaveTextContent(/Parsing MIDI file/i);

    resolveImport(IMPORTED_RESPONSE);

    const dialog = await screen.findByRole("dialog", { name: /Import MIDI/i });
    expect(within(rack).queryByTestId("midi-parsing-banner")).not.toBeInTheDocument();

    // Uncheck Imported Bass, switch to Replace loop (dirty -> shows unsaved warning)
    fireEvent.click(within(dialog).getByLabelText(/Imported Bass/i));
    fireEvent.click(within(dialog).getByLabelText(/Replace loop/i));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /Unsaved changes in the current loop will be replaced/i,
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Replace & Import 1 Track" }));

    await waitFor(() => {
      expect(screen.getByText("Imported Rhodes")).toBeInTheDocument();
    });
    expect(screen.queryByText("Imported Bass")).not.toBeInTheDocument();
    expect(screen.queryByText(GENERATED_TRACK.name)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Key")).toHaveValue("D");
    expect(screen.getByLabelText("BPM")).toHaveAttribute("aria-valuenow", "128");

    // Click Undo in the post-import toast to restore pre-import arrangement
    const toastStatus = screen.getByText(/Imported 1 track from sketch\.mid/i).closest("[role='status']");
    expect(toastStatus).not.toBeNull();
    fireEvent.click(within(toastStatus as HTMLElement).getByRole("button", { name: "Undo" }));

    await waitFor(() => {
      expect(screen.getByText(GENERATED_TRACK.name)).toBeInTheDocument();
    });
    expect(screen.queryByText("Imported Rhodes")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Key")).toHaveValue("A");
    expect(screen.getByLabelText("BPM")).toHaveAttribute("aria-valuenow", "110");
  });

  it("handles invalid files and backend errors gracefully without altering existing tracks", async () => {
    window.localStorage.setItem(
      "bar1:loop:v1",
      JSON.stringify({
        settings: {
          key_root: "A",
          key_mode: "minor",
          bpm: 110,
          bars: 4,
          genre: "auto",
          swing: 0,
          swing_grid: "16th",
          humanize: 0,
          chords: [],
        },
        autoGrooveEnabled: true,
        keyLocked: false,
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        selectedReferenceId: "auto",
        tracks: [GENERATED_TRACK],
        undoByTrackId: {},
        activeArrangementId: null,
        activeArrangementName: null,
        savedSignature: null,
      }),
    );

    const importSpy = vi
      .spyOn(client, "importMidiFile")
      .mockRejectedValue(new client.ApiError("Could not parse MIDI file.", 400));

    render(<App />);
    await screen.findByText(GENERATED_TRACK.name);

    // 1. Non-MIDI file dropped -> rejected client-side without calling API
    const rack = screen.getByRole("region", { name: /TRACK RACK/i });
    const wavFile = new File(["RIFF"], "audio.wav", { type: "audio/wav" });
    fireEvent.drop(rack, {
      dataTransfer: { types: ["Files"], files: [wavFile] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Unsupported file type/i);
    expect(importSpy).not.toHaveBeenCalled();

    // 2. Corrupt .mid file -> API 400 error shown, existing track intact
    const badMidi = new File(["bad"], "corrupt.mid", { type: "audio/midi" });
    fireEvent.drop(rack, {
      dataTransfer: { types: ["Files"], files: [badMidi] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not parse MIDI file/i);
    expect(screen.getByText(GENERATED_TRACK.name)).toBeInTheDocument();
  });
});
