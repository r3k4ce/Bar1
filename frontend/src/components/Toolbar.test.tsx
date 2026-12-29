import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_TYPING_OCTAVE, MIN_TYPING_OCTAVE } from "../audio/liveInput";
import { createPlayheadStore } from "../audio/playheadStore";
import {
  resetShortcutPreferences,
  setCharacterShortcutOverride,
  setSingleKeyShortcutsEnabled,
} from "../state/shortcutPreferences";
import { MOCK_GENRES, MODE_LABELS, makeSettings } from "../test/fixtures";
import { Toolbar, type ToolbarProps } from "./Toolbar";

const SETTINGS = makeSettings({
  key_root: "C",
  bpm: 92,
  swing: 0.35,
  humanize: 0.01,
});

function makeProps(overrides: Partial<ToolbarProps> = {}): ToolbarProps {
  return {
    settings: SETTINGS,
    keyRoots: ["C", "D", "A"],
    keyModes: ["major", "minor", "dorian"],
    modeLabels: MODE_LABELS,
    genres: MOCK_GENRES,
    isPlaying: false,
    isLoadingAudio: false,
    currentBeat: 0,
    drumsEnabled: false,
    drumVariation: "A",
    drumVolume: 0.75,
    hasTracks: true,
    onTogglePlay: vi.fn(),
    onUpdateSettings: vi.fn(),
    onSelectGenre: vi.fn(),
    onToggleDrums: vi.fn(),
    onChangeDrumVariation: vi.fn(),
    onChangeDrumVolume: vi.fn(),
    onExportFullMidi: vi.fn(),
    onConfirmResetLoop: vi.fn(),
    ...overrides,
  };
}

function renderToolbar(overrides: Partial<ToolbarProps> = {}) {
  const props = makeProps(overrides);
  const result = render(<Toolbar {...props} />);
  return { props, ...result };
}

describe("Toolbar", () => {
  it("renders a single Play/Stop toggle button and disables Play only when stopped with no tracks", () => {
    const { props, rerender } = renderToolbar({ isPlaying: false, hasTracks: true });

    const playBtn = screen.getByRole("button", { name: "Play" });
    expect(playBtn).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    fireEvent.click(playBtn);
    expect(props.onTogglePlay).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} isPlaying hasTracks={false} />);
    const stopBtn = screen.getByRole("button", { name: "Stop" });
    expect(stopBtn).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Play" })).not.toBeInTheDocument();
    fireEvent.click(stopBtn);
    expect(props.onTogglePlay).toHaveBeenCalledTimes(2);

    rerender(<Toolbar {...props} isPlaying={false} hasTracks={false} drumsEnabled={false} />);
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();

    rerender(<Toolbar {...props} isPlaying={false} hasTracks={false} drumsEnabled />);
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
  });

  it("renders the Drums backing companion cluster without Metronome and triggers callbacks", () => {
    const { props } = renderToolbar({ drumsEnabled: true, drumVariation: "B", drumVolume: 0.8 });

    expect(screen.queryByRole("button", { name: /Metronome/i })).not.toBeInTheDocument();

    const drumsBtn = screen.getByRole("button", { name: /Drums/i });
    expect(drumsBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(drumsBtn);
    expect(props.onToggleDrums).toHaveBeenCalledTimes(1);

    const varGroup = screen.getByRole("group", { name: "Drum variation" });
    expect(varGroup).toBeInTheDocument();
    const varA = screen.getByRole("button", { name: "A" });
    const varB = screen.getByRole("button", { name: "B" });
    expect(varA).toHaveAttribute("aria-pressed", "false");
    expect(varB).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(varA);
    expect(props.onChangeDrumVariation).toHaveBeenCalledWith("A");

    const drumVol = screen.getByRole("slider", { name: "Drum volume" });
    expect(drumVol).toHaveAttribute("aria-valuenow", "80");
    fireEvent.keyDown(drumVol, { key: "ArrowUp" });
    expect(props.onChangeDrumVolume).toHaveBeenCalledWith(0.81);
  });

  it("renders BPM and Swing as role=slider with clamped ranges", () => {
    const { props } = renderToolbar();

    const bpm = screen.getByRole("slider", { name: "BPM" });
    expect(bpm).toHaveAttribute("aria-valuemin", "60");
    expect(bpm).toHaveAttribute("aria-valuemax", "200");
    expect(bpm).toHaveAttribute("aria-valuenow", "92");
    expect(bpm).toHaveTextContent("92.0");

    const swing = screen.getByRole("slider", { name: "Swing" });
    expect(swing).toHaveAttribute("aria-valuemin", "0");
    expect(swing).toHaveAttribute("aria-valuemax", "100");
    expect(swing).toHaveAttribute("aria-valuenow", "35");
    expect(swing).toHaveTextContent("35%");

    fireEvent.keyDown(bpm, { key: "ArrowUp" });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ bpm: 93 });

    fireEvent.keyDown(swing, { key: "ArrowUp" });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ swing: 0.36 });
  });

  it("keeps Key, Mode, Genre selects and Swing grid segmented toggle with labels, without Model picker or Jev mentions", () => {
    const { props, container } = renderToolbar();

    const key = screen.getByLabelText("Key");
    expect(key).toHaveValue("C");
    expect(key).toHaveClass("appearance-none");

    const mode = screen.getByLabelText("Scale mode");
    expect(mode).toHaveValue("minor");
    expect(mode).toHaveClass("appearance-none");

    const genre = screen.getByLabelText("Genre");
    expect(genre).toHaveValue("auto");
    expect(genre).toHaveClass("appearance-none");
    expect(screen.getByRole("option", { name: "Auto (from prompt)" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\bjev\b/i);

    const swingGridGroup = screen.getByRole("group", { name: "Swing grid" });
    expect(swingGridGroup).toBeInTheDocument();
    const sixteenth = screen.getByRole("button", { name: "16th" });
    const eighth = screen.getByRole("button", { name: "8th" });
    expect(sixteenth).toHaveAttribute("aria-pressed", "true");
    expect(eighth).toHaveAttribute("aria-pressed", "false");

    expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();

    fireEvent.change(key, { target: { value: "D" } });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ key_root: "D" });

    fireEvent.change(mode, { target: { value: "dorian" } });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ key_mode: "dorian" });

    fireEvent.click(eighth);
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ swing_grid: "8th" });
  });

  it("supports BPM and Swing stepper buttons and Drum volume popover", () => {
    const { props } = renderToolbar();

    fireEvent.click(screen.getByRole("button", { name: "Increase BPM" }));
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ bpm: 93 });

    fireEvent.click(screen.getByRole("button", { name: "Decrease BPM" }));
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ bpm: 91 });

    fireEvent.click(screen.getByRole("button", { name: "Increase Swing" }));
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ swing: 0.36 });

    fireEvent.click(screen.getByRole("button", { name: "Decrease Swing" }));
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ swing: 0.34 });

    const drumVol = screen.getByRole("slider", { name: "Drum volume" });
    fireEvent.click(drumVol);
    expect(screen.getByRole("dialog", { name: "Drum volume" })).toBeInTheDocument();
  });

  it("renders Loading audio state in the position LCD", () => {
    renderToolbar({ isLoadingAudio: true });
    const lcd = screen.getByRole("status", { name: "Loop playback position" });
    expect(lcd.tagName).toBe("OUTPUT");
    expect(lcd).toHaveAttribute("aria-live", "off");
    expect(lcd).toHaveTextContent("Loading audio...");
  });

  it("genre select applies genre defaults via onSelectGenre", () => {
    const { props } = renderToolbar();

    fireEvent.change(screen.getByLabelText("Genre"), { target: { value: "jazz_swing" } });

    expect(props.onSelectGenre).toHaveBeenCalledWith("jazz_swing");
    expect(props.onUpdateSettings).not.toHaveBeenCalled();
  });

  afterEach(() => {
    act(() => {
      resetShortcutPreferences();
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("new loop button opens the confirm dialog", () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");

    const { props } = renderToolbar();

    fireEvent.click(screen.getByRole("button", { name: "New Loop" }));

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(props.onConfirmResetLoop).not.toHaveBeenCalled();

    cleanup();

    const emptyRack = renderToolbar({ hasTracks: false });
    fireEvent.click(screen.getByRole("button", { name: "New Loop" }));

    expect(emptyRack.props.onConfirmResetLoop).toHaveBeenCalledTimes(1);
    expect(showModal).toHaveBeenCalledTimes(1);
  });

  it("renders Save, Library count, active arrangement name, and unsaved indicator", () => {
    const onSave = vi.fn();
    const onOpenLibrary = vi.fn();
    const { props, rerender } = renderToolbar({
      activeArrangementName: "Late Night Rhodes",
      isDirty: true,
      savedCount: 3,
      onSave,
      onOpenLibrary,
    });

    expect(screen.getByText("Late Night Rhodes")).toBeInTheDocument();
    const unsavedText = screen.getByText("Unsaved changes");
    expect(unsavedText).toHaveClass("sr-only");
    expect(unsavedText.parentElement).not.toHaveAttribute("aria-label");

    const saveBtn = screen.getByRole("button", { name: "Save" });
    const libBtn = screen.getByRole("button", { name: /Library/i });
    expect(saveBtn).toBeEnabled();
    expect(libBtn).toHaveTextContent("Library (3)");

    fireEvent.click(saveBtn);
    fireEvent.click(libBtn);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onOpenLibrary).toHaveBeenCalledTimes(1);

    rerender(
      <Toolbar
        {...props}
        hasTracks={false}
        activeArrangementName={null}
        isDirty={false}
        savedCount={0}
      />,
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Library/i })).toHaveTextContent("Library");
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("renders the Bar1 studio wordmark and logo mark", () => {
    renderToolbar();
    const mark = screen.getByTestId("bar1-logo-mark");
    expect(mark.tagName.toLowerCase()).toBe("svg");
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("BAR1");
  });

  it("renders keyboard shortcuts button when onOpenShortcuts is provided", () => {
    const onOpenShortcuts = vi.fn();
    renderToolbar({ onOpenShortcuts });

    const btn = screen.getByRole("button", { name: "Keyboard shortcuts" });
    expect(btn).toHaveAttribute("title", "Keyboard shortcuts (?)");
    fireEvent.click(btn);
    expect(onOpenShortcuts).toHaveBeenCalledTimes(1);
  });

  it("renders Auto-Groove toggle and Regenerate starter button with proper disabled/active states", () => {
    const onToggleAutoGroove = vi.fn();
    const onRegenerateStarter = vi.fn();
    const { props, rerender } = renderToolbar({
      settings: { ...SETTINGS, genre: "auto" },
      autoGrooveEnabled: true,
      isGeneratingStarter: false,
      onToggleAutoGroove,
      onRegenerateStarter,
    });

    const toggle = screen.getByRole("button", { name: /Auto-Groove/i });
    const regen = screen.getByRole("button", { name: "Regenerate starter groove" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(regen).toBeDisabled();

    fireEvent.click(toggle);
    expect(onToggleAutoGroove).toHaveBeenCalledTimes(1);

    rerender(
      <Toolbar
        {...props}
        settings={{ ...SETTINGS, genre: "lofi_neosoul" }}
        autoGrooveEnabled={false}
        isGeneratingStarter={false}
        onToggleAutoGroove={onToggleAutoGroove}
        onRegenerateStarter={onRegenerateStarter}
      />,
    );

    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(regen).toBeEnabled();
    fireEvent.click(regen);
    expect(onRegenerateStarter).toHaveBeenCalledTimes(1);

    rerender(
      <Toolbar
        {...props}
        settings={{ ...SETTINGS, genre: "lofi_neosoul" }}
        autoGrooveEnabled={true}
        isGeneratingStarter={true}
        onToggleAutoGroove={onToggleAutoGroove}
        onRegenerateStarter={onRegenerateStarter}
      />,
    );
    expect(regen).toBeDisabled();
  });

  it("renders Key Lock button with accessible state and toggles on click", () => {
    const onToggleKeyLock = vi.fn();
    const { props, rerender } = renderToolbar({
      keyLocked: false,
      onToggleKeyLock,
    });

    const lockBtn = screen.getByRole("button", { name: "Lock key" });
    expect(lockBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(lockBtn);
    expect(onToggleKeyLock).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} keyLocked={true} onToggleKeyLock={onToggleKeyLock} />);
    const unlockBtn = screen.getByRole("button", { name: "Unlock key" });
    expect(unlockBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("reads beat updates from playheadStore via integer-beat readout without Toolbar re-renders", () => {
    const playheadStore = createPlayheadStore(0);
    renderToolbar({ isPlaying: true, currentBeat: undefined, playheadStore });

    const readout = screen.getByLabelText("Loop playback position");
    expect(readout).toHaveTextContent("Bar 1 · Beat 1");

    act(() => {
      playheadStore.setBeat(0.25);
      playheadStore.setBeat(0.95);
    });
    expect(readout).toHaveTextContent("Bar 1 · Beat 1");

    act(() => {
      playheadStore.setBeat(1.05);
    });
    expect(readout).toHaveTextContent("Bar 1 · Beat 2");

    act(() => {
      playheadStore.setBeat(5.5);
    });
    expect(readout).toHaveTextContent("Bar 2 · Beat 2");
  });

  it("keeps fixed width on PlaybackBeatDisplay across isLoadingAudio toggles and renders export/library states", () => {
    const { props, rerender } = renderToolbar({
      isLoadingAudio: false,
      libraryLoadFailed: true,
      isExportingFullMidi: true,
      onOpenLibrary: vi.fn(),
    });

    const readout = screen.getByLabelText("Loop playback position");
    expect(readout).toHaveClass("w-[144px]");

    const libraryBtn = screen.getByRole("button", { name: /Library/i });
    expect(libraryBtn).toHaveAttribute("data-library-degraded", "true");
    expect(libraryBtn).toHaveAttribute("title", "Saved library unavailable — click to retry");

    const exportBtn = screen.getByRole("button", { name: /Export Full MIDI/i });
    expect(exportBtn).toBeDisabled();
    expect(exportBtn).toHaveAttribute("aria-busy", "true");
    expect(exportBtn.querySelector("svg")).toHaveClass("animate-spin");

    rerender(
      <Toolbar
        {...props}
        isLoadingAudio
        libraryLoadFailed={false}
        isExportingFullMidi={false}
        onOpenLibrary={props.onOpenLibrary}
      />,
    );
    expect(screen.getByLabelText("Loop playback position")).toHaveClass("w-[144px]");
    expect(screen.getByRole("button", { name: /Library/i })).not.toHaveAttribute(
      "data-library-degraded",
    );
    expect(screen.getByRole("button", { name: /Export Full MIDI/i })).toBeEnabled();
  });

  it("renders accessible global Undo and Redo buttons whose disabled states reflect canUndo and canRedo", () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const { props, rerender } = renderToolbar({
      canUndo: false,
      canRedo: false,
      onUndo,
      onRedo,
    });

    const undoBtn = screen.getByRole("button", { name: "Undo last edit" });
    const redoBtn = screen.getByRole("button", { name: "Redo last edit" });
    expect(undoBtn).toBeDisabled();
    expect(redoBtn).toBeDisabled();

    rerender(<Toolbar {...props} canUndo={true} canRedo={true} onUndo={onUndo} onRedo={onRedo} />);
    expect(undoBtn).toBeEnabled();
    expect(redoBtn).toBeEnabled();

    fireEvent.click(undoBtn);
    fireEvent.click(redoBtn);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(1);
  });

  it("uses whitespace-nowrap and min-h-[28px] on Tier 1 file buttons and groups secondary actions into More menu below xl", () => {
    const onSave = vi.fn();
    const onOpenLibrary = vi.fn();
    const onExportFullMidi = vi.fn();
    const onConfirmResetLoop = vi.fn();
    const onOpenShortcuts = vi.fn();

    renderToolbar({
      hasTracks: true,
      onSave,
      onOpenLibrary,
      onExportFullMidi,
      onConfirmResetLoop,
      onOpenShortcuts,
    });

    const saveBtn = screen.getByRole("button", { name: "Save" });
    const libraryBtn = screen.getByRole("button", { name: /Library/i });
    const inlineExportBtn = screen.getByRole("button", { name: "Export Full MIDI" });
    const inlineNewLoopBtn = screen.getByRole("button", { name: "New Loop" });
    const moreBtn = screen.getByRole("button", { name: "More actions" });

    for (const btn of [saveBtn, libraryBtn, inlineExportBtn, inlineNewLoopBtn, moreBtn]) {
      expect(btn).toHaveClass("whitespace-nowrap", "min-h-[var(--mc-control-h-standard)]");
    }
    expect(inlineExportBtn).toHaveClass("hidden", "xl:inline-flex");
    expect(inlineNewLoopBtn).toHaveClass("hidden", "xl:inline-flex");
    expect(moreBtn).toHaveAttribute("aria-expanded", "false");

    // Open More overflow menu
    fireEvent.click(moreBtn);
    expect(moreBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menu", { name: "More toolbar actions" })).toBeInTheDocument();

    // Trigger Export Full MIDI from menu
    fireEvent.click(screen.getByRole("menuitem", { name: "Export Full MIDI" }));
    expect(onExportFullMidi).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    // Reopen and trigger Keyboard shortcuts
    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "Keyboard shortcuts" }));
    expect(onOpenShortcuts).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    // Reopen and close via Escape
    fireEvent.click(moreBtn);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    // Reopen and close via outside click
    fireEvent.click(moreBtn);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("renders a collapsible mobile Tier 2 summary toggle showing bars, key, genre, and swing", () => {
    const { rerender, props } = renderToolbar({
      settings: {
        ...SETTINGS,
        bars: 4,
        key_root: "C",
        key_mode: "minor",
        genre: "auto",
        swing: 0.35,
      },
    });

    const toggle = screen.getByRole("button", { name: /Session parameters/i });
    const paramsDrawer = document.getElementById("toolbar-session-params");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("4 Bars · C Minor · Auto · 35%");
    expect(paramsDrawer).toHaveClass("hidden", "sm:flex");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(paramsDrawer).toHaveClass("flex", "sm:flex");
    expect(paramsDrawer).not.toHaveClass("hidden");

    rerender(
      <Toolbar
        {...props}
        settings={{
          ...SETTINGS,
          bars: 8,
          key_root: "D",
          key_mode: "dorian",
          genre: "lofi_neosoul",
          swing: 0.2,
        }}
      />,
    );
    expect(toggle).toHaveTextContent("8 Bars · D Dorian · Lo-Fi / Neo-Soul · 20%");
  });

  it("supports keyboard roving focus, disabled item skipping, Escape focus return, and dialog focus precedence in More actions menu", () => {
    const onOpenShortcuts = vi.fn();
    const { rerender, props } = renderToolbar({
      hasTracks: false,
      onOpenShortcuts,
    });

    const moreBtn = screen.getByRole("button", { name: "More actions" });

    // With no tracks, Export Full MIDI is disabled so opening focuses New Loop
    fireEvent.click(moreBtn);
    const menu = screen.getByRole("menu", { name: "More toolbar actions" });
    const exportItem = screen.getByRole("menuitem", { name: "Export Full MIDI" });
    const newLoopItem = screen.getByRole("menuitem", { name: "New Loop" });
    const shortcutsItem = screen.getByRole("menuitem", { name: "Keyboard shortcuts" });

    expect(exportItem).toBeDisabled();
    expect(newLoopItem).toHaveFocus();

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(shortcutsItem).toHaveFocus();

    // Wraps past disabled Export Full MIDI back to New Loop
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(newLoopItem).toHaveFocus();

    fireEvent.keyDown(menu, { key: "End" });
    expect(shortcutsItem).toHaveFocus();

    fireEvent.keyDown(menu, { key: "Home" });
    expect(newLoopItem).toHaveFocus();

    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(moreBtn).toHaveFocus();

    // Activating Keyboard shortcuts does not pull focus back to More actions
    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "Keyboard shortcuts" }));
    expect(onOpenShortcuts).toHaveBeenCalledTimes(1);
    expect(moreBtn).not.toHaveFocus();

    // With tracks present, opening focuses Export Full MIDI and activating New Loop focuses the confirm modal
    rerender(<Toolbar {...props} hasTracks={true} onOpenShortcuts={onOpenShortcuts} />);
    fireEvent.click(moreBtn);
    expect(screen.getByRole("menuitem", { name: "Export Full MIDI" })).toHaveFocus();

    fireEvent.click(screen.getByRole("menuitem", { name: "New Loop" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(moreBtn).not.toHaveFocus();
  });

  it("renders Musical Typing and Typing octave buttons with 24x24px mc-hit-target primitives", () => {
    const onToggleMusicalTyping = vi.fn();
    const onShiftTypingOctave = vi.fn();
    const { props, rerender } = renderToolbar({
      musicalTypingEnabled: false,
      typingOctave: 4,
      onToggleMusicalTyping,
      onShiftTypingOctave,
    });

    const keysBtn = screen.getByRole("button", { name: "Keys, musical typing" });
    expect(keysBtn).toHaveAttribute("aria-pressed", "false");
    expect(keysBtn).toHaveClass("mc-hit-target", "min-h-6");
    expect(keysBtn).not.toHaveClass("h-[22px]");
    expect(screen.queryByRole("group", { name: "Typing octave" })).not.toBeInTheDocument();

    fireEvent.click(keysBtn);
    expect(onToggleMusicalTyping).toHaveBeenCalledTimes(1);

    rerender(
      <Toolbar
        {...props}
        musicalTypingEnabled={true}
        typingOctave={4}
        onToggleMusicalTyping={onToggleMusicalTyping}
        onShiftTypingOctave={onShiftTypingOctave}
      />,
    );

    expect(keysBtn).toHaveAttribute("aria-pressed", "true");
    expect(keysBtn).toHaveClass("mc-hit-target", "min-h-6");

    const octaveGroup = screen.getByRole("group", { name: "Typing octave" });
    expect(octaveGroup).toHaveClass("min-h-6");
    expect(octaveGroup).not.toHaveClass("h-[22px]");

    const octaveDown = screen.getByRole("button", { name: "Octave down" });
    const octaveUp = screen.getByRole("button", { name: "Octave up" });
    expect(octaveDown).toHaveClass("mc-hit-target", "h-6", "w-6");
    expect(octaveUp).toHaveClass("mc-hit-target", "h-6", "w-6");
    expect(screen.getByTestId("typing-octave-badge")).toHaveTextContent("C4");

    fireEvent.click(octaveDown);
    fireEvent.click(octaveUp);
    expect(onShiftTypingOctave).toHaveBeenNthCalledWith(1, -1);
    expect(onShiftTypingOctave).toHaveBeenNthCalledWith(2, 1);

    rerender(
      <Toolbar
        {...props}
        musicalTypingEnabled={true}
        typingOctave={MIN_TYPING_OCTAVE}
        onToggleMusicalTyping={onToggleMusicalTyping}
        onShiftTypingOctave={onShiftTypingOctave}
      />,
    );
    expect(screen.getByRole("button", { name: "Octave down" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Octave up" })).toBeEnabled();

    rerender(
      <Toolbar
        {...props}
        musicalTypingEnabled={true}
        typingOctave={MAX_TYPING_OCTAVE}
        onToggleMusicalTyping={onToggleMusicalTyping}
        onShiftTypingOctave={onShiftTypingOctave}
      />,
    );
    expect(screen.getByRole("button", { name: "Octave down" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Octave up" })).toBeDisabled();
  });

  it("renders Humanize control mapped 0%..100% to 0.0..0.04 beside Swing", () => {
    const { props } = renderToolbar({
      settings: makeSettings({ humanize: 0.02 }),
    });

    const humanize = screen.getByRole("slider", { name: "Humanize" });
    expect(humanize).toHaveAttribute("aria-valuemin", "0");
    expect(humanize).toHaveAttribute("aria-valuemax", "100");
    expect(humanize).toHaveAttribute("aria-valuenow", "50");
    expect(humanize).toHaveTextContent("50%");

    fireEvent.keyDown(humanize, { key: "ArrowUp" });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ humanize: 0.0204 });

    fireEvent.keyDown(humanize, { key: "End" });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ humanize: 0.04 });

    fireEvent.keyDown(humanize, { key: "Home" });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ humanize: 0 });
  });

  it("renders the Master volume knob and MasterMeter and forwards volume changes", () => {
    const onChangeMasterVolume = vi.fn();
    const getMasterPeakLevel = vi.fn(() => 0.5);

    render(
      <Toolbar
        {...makeProps()}
        masterVolume={0.8}
        onChangeMasterVolume={onChangeMasterVolume}
        getMasterPeakLevel={getMasterPeakLevel}
        isPlaying={true}
      />,
    );

    const masterSlider = screen.getByRole("slider", { name: "Master volume" });
    expect(masterSlider).toHaveAttribute("aria-valuenow", "80");
    fireEvent.keyDown(masterSlider, { key: "ArrowUp" });
    expect(onChangeMasterVolume).toHaveBeenCalledWith(0.81);

    expect(screen.getByRole("meter", { name: "Master output level" })).toBeInTheDocument();
  });

  it("hides the MIDI file input from Tab order and assistive tech, triggers it from Import MIDI, and disables both during import", () => {
    const onImportMidi = vi.fn();
    const { props, rerender } = renderToolbar({
      onImportMidi,
      isImportingMidi: false,
    });

    const importBtn = screen.getByRole("button", { name: "Import MIDI" });
    const fileInput = screen.getByLabelText("Import MIDI file") as HTMLInputElement;

    expect(importBtn).toBeEnabled();
    expect(fileInput).toHaveAttribute("type", "file");
    expect(fileInput).toHaveAttribute("hidden");
    expect(fileInput).toHaveClass("hidden");
    expect(fileInput).not.toHaveClass("sr-only");
    expect(fileInput).toHaveAttribute("tabindex", "-1");
    expect(fileInput).toHaveAttribute("aria-hidden", "true");
    expect(fileInput).toBeEnabled();

    const clickSpy = vi.spyOn(fileInput, "click");
    fireEvent.click(importBtn);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const midiFile = new File(["MThd"], "sketch.mid", { type: "audio/midi" });
    fireEvent.change(fileInput, { target: { files: [midiFile] } });
    expect(onImportMidi).toHaveBeenCalledWith(midiFile);
    expect(fileInput.value).toBe("");

    rerender(<Toolbar {...props} onImportMidi={onImportMidi} isImportingMidi={true} />);
    expect(screen.getByRole("button", { name: "Import MIDI" })).toBeDisabled();
    expect(screen.getByLabelText("Import MIDI file")).toBeDisabled();
  });

  it("renders a Return to start button when onReturnToStart is provided and disables it only when empty and stopped", () => {
    const onReturnToStart = vi.fn();
    const { props, rerender } = renderToolbar({
      onReturnToStart,
      isPlaying: false,
      hasTracks: true,
    });

    const returnBtn = screen.getByRole("button", { name: "Return to start" });
    expect(returnBtn).toBeEnabled();
    expect(returnBtn).toHaveAttribute("title", "Return to start (Home)");
    fireEvent.click(returnBtn);
    expect(onReturnToStart).toHaveBeenCalledTimes(1);

    rerender(
      <Toolbar
        {...props}
        onReturnToStart={onReturnToStart}
        isPlaying={false}
        hasTracks={false}
        drumsEnabled={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Return to start" })).toBeDisabled();

    rerender(
      <Toolbar
        {...props}
        onReturnToStart={onReturnToStart}
        isPlaying={false}
        hasTracks={false}
        drumsEnabled
      />,
    );
    expect(screen.getByRole("button", { name: "Return to start" })).toBeEnabled();
  });

  it("renders a compact Tap button in the BPM group with pulse state and active shortcut tooltip", () => {
    vi.useFakeTimers();
    const onTapTempo = vi.fn();
    renderToolbar({ onTapTempo });

    const tapBtn = screen.getByRole("button", { name: "Tap, tempo" });
    expect(tapBtn).toHaveAttribute("title", "Tap tempo (T)");
    expect(tapBtn).not.toHaveAttribute("data-pulsing");

    fireEvent.click(tapBtn);
    expect(onTapTempo).toHaveBeenCalledTimes(1);
    expect(tapBtn).toHaveAttribute("data-pulsing", "true");

    act(() => {
      vi.advanceTimersByTime(160);
    });
    expect(tapBtn).not.toHaveAttribute("data-pulsing");

    act(() => {
      setSingleKeyShortcutsEnabled(false);
    });
    expect(tapBtn).toHaveAttribute("title", "Tap tempo");

    act(() => {
      setCharacterShortcutOverride("tapTempo", {
        key: "t",
        ctrl: false,
        alt: true,
        meta: false,
        shift: false,
      });
    });
    expect(tapBtn).toHaveAttribute("title", "Tap tempo (Alt + T)");
  });

  it("updates BPM via onUpdateSettings when Tap is clicked without an external onTapTempo handler", () => {
    vi.useFakeTimers();
    const { props } = renderToolbar();
    const tapBtn = screen.getByRole("button", { name: "Tap, tempo" });

    fireEvent.click(tapBtn);
    expect(props.onUpdateSettings).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.click(tapBtn);
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ bpm: 120 });
  });
});
