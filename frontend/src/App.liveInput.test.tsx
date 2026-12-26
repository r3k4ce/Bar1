import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { MidiAccessLike, MidiInputPortLike } from "./audio/liveInput";
import { STORAGE_KEY } from "./state/useLoopStore";
import {
  GENERATED_TRACK,
  setupDefaultAppSpies,
} from "./test/appTestHarness";
import { makeSettings } from "./test/fixtures";

function seedWorkspaceWithTrack() {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      settings: makeSettings(),
      tracks: [GENERATED_TRACK],
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
    }),
  );
}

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
  liveNoteOn: vi.fn().mockResolvedValue(undefined),
  liveNoteOff: vi.fn(),
  stopAllLiveNotes: vi.fn(),
}));

vi.mock("./audio/engine", () => ({
  LoopAudioEngine: vi.fn(function () {
    return engineMocks;
  }),
}));

describe("App live input (Web MIDI + QWERTY + Recording)", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
    engineMocks.start.mockClear();
    engineMocks.stop.mockClear();
    engineMocks.getCurrentBeat.mockReset().mockReturnValue(0);
    engineMocks.liveNoteOn.mockClear();
    engineMocks.liveNoteOff.mockClear();
    engineMocks.stopAllLiveNotes.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // Clean up any stubbed navigator.requestMIDIAccess
    if ("requestMIDIAccess" in navigator) {
      delete (navigator as unknown as { requestMIDIAccess?: unknown }).requestMIDIAccess;
    }
  });

  it("supports QWERTY musical typing, octave shift, PianoRoll key highlighting, shortcut suppression, and blur cleanup", async () => {
    seedWorkspaceWithTrack();
    render(<App />);
    await screen.findByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` });

    // Browser without Web MIDI shows clean MIDI N/A with no error banner
    expect(screen.getByTestId("midi-unavailable")).toHaveTextContent("MIDI N/A");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Open Piano Roll for the generated track
    fireEvent.click(screen.getByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` }));
    expect(
      await screen.findByRole("region", { name: `Piano Roll for ${GENERATED_TRACK.name}` }),
    ).toBeInTheDocument();

    // Enable Musical Typing via Toolbar button
    const typingBtn = screen.getByRole("button", { name: "Keys, musical typing" });
    expect(typingBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(typingBtn);
    expect(typingBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("typing-octave-badge")).toHaveTextContent("C4");

    // Play polyphonic chord: A (C4=60) + D (E4=64) + G (G4=67)
    fireEvent.keyDown(window, { code: "KeyA", key: "a" });
    fireEvent.keyDown(window, { code: "KeyD", key: "d" });
    fireEvent.keyDown(window, { code: "KeyG", key: "g" });
    // Repeat keydown should be filtered
    fireEvent.keyDown(window, { code: "KeyA", key: "a", repeat: true });

    await waitFor(() => expect(engineMocks.liveNoteOn).toHaveBeenCalledTimes(3));
    expect(engineMocks.liveNoteOn).toHaveBeenNthCalledWith(1, GENERATED_TRACK.instrument_id, 60, 100);
    expect(engineMocks.liveNoteOn).toHaveBeenNthCalledWith(2, GENERATED_TRACK.instrument_id, 64, 100);
    expect(engineMocks.liveNoteOn).toHaveBeenNthCalledWith(3, GENERATED_TRACK.instrument_id, 67, 100);

    // Sticky left piano keys highlight held pitches
    expect(screen.getByRole("button", { name: "Audition C4" })).toHaveAttribute("data-live-active", "true");
    expect(screen.getByRole("button", { name: "Audition E4" })).toHaveAttribute("data-live-active", "true");
    expect(screen.getByRole("button", { name: "Audition G4" })).toHaveAttribute("data-live-active", "true");

    // Bare D did NOT toggle Drums while Musical Typing is active
    expect(screen.getByRole("button", { name: /Drums/i })).toHaveAttribute("aria-pressed", "false");

    // Spacebar transport still works while Musical Typing is active
    fireEvent.keyDown(document, { code: "Space", key: " " });
    await waitFor(() => {
      expect(engineMocks.start).toHaveBeenCalledTimes(1);
    });
    fireEvent.keyDown(document, { code: "Space", key: " " });
    expect(engineMocks.stop).toHaveBeenCalled();

    // Shift octave up with X and down with Z
    fireEvent.keyDown(window, { code: "KeyX", key: "x" });
    expect(screen.getByTestId("typing-octave-badge")).toHaveTextContent("C5");
    fireEvent.keyDown(window, { code: "KeyZ", key: "z" });
    expect(screen.getByTestId("typing-octave-badge")).toHaveTextContent("C4");

    // Window blur releases all held notes and clears piano key highlights
    fireEvent.blur(window);
    expect(engineMocks.stopAllLiveNotes).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Audition C4" })).toHaveAttribute("data-live-active", "false");

    // Ignore typing inside an editable input
    const promptInput = screen.getAllByRole("textbox")[0]!;
    engineMocks.liveNoteOn.mockClear();
    fireEvent.keyDown(promptInput, { code: "KeyA", key: "a" });
    expect(engineMocks.liveNoteOn).not.toHaveBeenCalled();

    // Turn off Musical Typing with Shift+K -> bare D shortcut is immediately restored
    fireEvent.keyDown(document, { code: "KeyK", key: "K", shiftKey: true });
    expect(typingBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.keyDown(document, { code: "KeyD", key: "d" });
    expect(screen.getByRole("button", { name: /Drums/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("discovers Web MIDI devices only on explicit user action and routes note-on/off with velocity", async () => {
    const port: MidiInputPortLike = {
      id: "midi-1",
      name: "Arturia KeyLab",
      manufacturer: "Arturia",
      state: "connected",
      onmidimessage: null,
    };
    const access: MidiAccessLike = {
      inputs: new Map([[port.id, port]]),
      onstatechange: null,
    };
    const requestMIDIAccess = vi.fn().mockResolvedValue(access);
    Object.defineProperty(navigator, "requestMIDIAccess", {
      value: requestMIDIAccess,
      configurable: true,
    });

    seedWorkspaceWithTrack();
    render(<App />);
    await screen.findByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` });

    // Does NOT request Web MIDI permission automatically on mount
    expect(requestMIDIAccess).not.toHaveBeenCalled();

    const midiBtn = screen.getByRole("button", { name: "MIDI" });
    fireEvent.click(midiBtn);

    await waitFor(() => {
      expect(screen.getByLabelText("MIDI input device")).toBeInTheDocument();
    });
    expect(requestMIDIAccess).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("option", { name: "Arturia KeyLab" })).toBeInTheDocument();

    // Select specific device and send MIDI note-on and note-off
    fireEvent.change(screen.getByLabelText("MIDI input device"), { target: { value: "midi-1" } });

    act(() => {
      port.onmidimessage?.({ data: new Uint8Array([0x90, 62, 118]) });
    });
    await waitFor(() =>
      expect(engineMocks.liveNoteOn).toHaveBeenCalledWith(GENERATED_TRACK.instrument_id, 62, 118),
    );

    act(() => {
      port.onmidimessage?.({ data: new Uint8Array([0x80, 62, 0]) });
    });
    expect(engineMocks.liveNoteOff).toHaveBeenCalledWith(GENERATED_TRACK.instrument_id, 62);
  });

  it("arms Record, captures live polyphonic notes during playback, and reverts the whole take with a single Undo", async () => {
    seedWorkspaceWithTrack();
    render(<App />);
    await screen.findByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` });

    // Open Piano Roll to observe note count
    fireEvent.click(screen.getByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` }));
    const initialCount = screen.getAllByTestId("piano-roll-note").length;

    // Enable Musical Typing and Arm Record
    fireEvent.click(screen.getByRole("button", { name: "Keys, musical typing" }));
    const recBtn = screen.getByRole("button", { name: "Rec, arm record" });
    fireEvent.click(recBtn);
    expect(recBtn).toHaveAttribute("aria-pressed", "true");

    // Start playback
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    });

    // Play two live notes during loop playback at distinct beats
    engineMocks.getCurrentBeat.mockReturnValue(4.02);
    fireEvent.keyDown(window, { code: "KeyA", key: "a" }); // C4 (60)
    engineMocks.getCurrentBeat.mockReturnValue(4.52);
    fireEvent.keyUp(window, { code: "KeyA", key: "a" });

    engineMocks.getCurrentBeat.mockReturnValue(6.01);
    fireEvent.keyDown(window, { code: "KeyD", key: "d" }); // E4 (64)
    engineMocks.getCurrentBeat.mockReturnValue(7.01);
    fireEvent.keyUp(window, { code: "KeyD", key: "d" });

    // Live preview notes appear while recording
    expect(screen.getAllByTestId("piano-roll-recorded-preview-note")).toHaveLength(2);

    // Stop playback -> commits recorded take in one undoable step
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => {
      expect(screen.getAllByTestId("piano-roll-note")).toHaveLength(initialCount + 2);
    });

    // Single Undo reverts the entire recorded take back to initialCount
    fireEvent.click(screen.getByRole("button", { name: `Undo ${GENERATED_TRACK.name}` }));
    await waitFor(() => {
      expect(screen.getAllByTestId("piano-roll-note")).toHaveLength(initialCount);
    });
  });

  it("opens VirtualKeyboardDrawer from Toolbar and PianoRoll, plays and records pointer glissando, releases notes on octave shift, and collapses independently", async () => {
    seedWorkspaceWithTrack();
    render(<App />);
    await screen.findByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` });

    // Drawer is closed initially
    expect(screen.queryByTestId("virtual-keyboard-drawer")).not.toBeInTheDocument();

    // Enabling Keys in Toolbar opens VirtualKeyboardDrawer in Channel Rack view (PianoRoll closed)
    const typingBtn = screen.getByRole("button", { name: "Keys, musical typing" });
    fireEvent.click(typingBtn);
    expect(screen.getByTestId("virtual-keyboard-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("virtual-keyboard-target")).toHaveTextContent(GENERATED_TRACK.name);
    expect(screen.getByTestId("virtual-keyboard-octave")).toHaveTextContent("C4");

    // Pointer press and glissando across keys triggers sustained audio and live illumination
    const keyC4 = screen.getByRole("button", { name: "C4 (key A)" });
    const keyE4 = screen.getByRole("button", { name: "E4 (key D)" });
    fireEvent.pointerDown(keyC4, { pointerId: 1, pointerType: "mouse", button: 0 });
    await waitFor(() =>
      expect(engineMocks.liveNoteOn).toHaveBeenCalledWith(GENERATED_TRACK.instrument_id, 60, 100),
    );
    expect(keyC4).toHaveAttribute("data-live-active", "true");

    fireEvent.pointerEnter(keyE4, { pointerId: 1, pointerType: "mouse" });
    await waitFor(() =>
      expect(engineMocks.liveNoteOff).toHaveBeenCalledWith(GENERATED_TRACK.instrument_id, 60),
    );
    expect(engineMocks.liveNoteOn).toHaveBeenCalledWith(GENERATED_TRACK.instrument_id, 64, 100);
    expect(keyC4).toHaveAttribute("data-live-active", "false");
    expect(keyE4).toHaveAttribute("data-live-active", "true");

    // Shifting octave with drawer stepper releases held notes cleanly and updates labels
    engineMocks.liveNoteOff.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Virtual keyboard octave up" }));
    expect(screen.getByTestId("virtual-keyboard-octave")).toHaveTextContent("C5");
    expect(engineMocks.liveNoteOff).toHaveBeenCalledWith(GENERATED_TRACK.instrument_id, 64);
    expect(screen.getByRole("button", { name: "C5 (key A)" })).toHaveAttribute(
      "data-live-active",
      "false",
    );

    // Shift back to C4 and open Piano Roll; drawer remains visible above ComposerDock
    fireEvent.click(screen.getByRole("button", { name: "Virtual keyboard octave down" }));
    fireEvent.click(screen.getByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` }));
    expect(
      await screen.findByRole("region", { name: `Piano Roll for ${GENERATED_TRACK.name}` }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("virtual-keyboard-drawer")).toBeInTheDocument();

    // Collapse drawer -> hides piano strip while keeping musical typing active
    fireEvent.click(screen.getByRole("button", { name: "Hide virtual keyboard" }));
    expect(screen.queryByTestId("virtual-keyboard-drawer")).not.toBeInTheDocument();
    expect(typingBtn).toHaveAttribute("aria-pressed", "true");

    // QWERTY musical typing still plays while drawer is collapsed
    engineMocks.liveNoteOn.mockClear();
    fireEvent.keyDown(window, { code: "KeyA", key: "a" });
    await waitFor(() =>
      expect(engineMocks.liveNoteOn).toHaveBeenCalledWith(GENERATED_TRACK.instrument_id, 60, 100),
    );
    fireEvent.keyUp(window, { code: "KeyA", key: "a" });

    // Reopen drawer from Toolbar toggle button
    fireEvent.click(screen.getByRole("button", { name: "Show virtual keyboard drawer" }));
    expect(screen.getByTestId("virtual-keyboard-drawer")).toBeInTheDocument();

    // Record pointer performance into active track during playback
    const initialCount = screen.getAllByTestId("piano-roll-note").length;
    fireEvent.click(screen.getByRole("button", { name: "Rec, arm record" }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    });

    engineMocks.getCurrentBeat.mockReturnValue(4.02);
    fireEvent.pointerDown(screen.getByRole("button", { name: "C4 (key A)" }), {
      pointerId: 5,
      pointerType: "touch",
      button: 0,
    });
    engineMocks.getCurrentBeat.mockReturnValue(4.52);
    fireEvent.pointerUp(window, { pointerId: 5 });

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => {
      expect(screen.getAllByTestId("piano-roll-note")).toHaveLength(initialCount + 1);
    });

    // Toggling Keys off and back on from PianoRoll reopens the drawer
    const pianoRollKeysBtn = screen.getByRole("button", { name: "Keys C4, toggle musical typing" });
    fireEvent.click(pianoRollKeysBtn);
    expect(screen.queryByTestId("virtual-keyboard-drawer")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keys, toggle musical typing" }));
    expect(screen.getByTestId("virtual-keyboard-drawer")).toBeInTheDocument();
  });
});
