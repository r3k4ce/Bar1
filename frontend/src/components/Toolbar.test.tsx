import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  GenreOption,
  KeyMode,
  LoopSettings,
  ModelOption,
  UsageStats,
} from "../types/music";
import { Toolbar, type ToolbarProps } from "./Toolbar";

afterEach(cleanup);

const SETTINGS: LoopSettings = {
  key_root: "C",
  key_mode: "minor",
  bpm: 92,
  bars: 4,
  genre: "auto",
  swing: 0.35,
  swing_grid: "16th",
  humanize: 0.01,
  chords: [],
};

const MODE_LABELS: Record<KeyMode, string> = {
  major: "Major",
  minor: "Minor",
  dorian: "Dorian",
  phrygian: "Phrygian",
  lydian: "Lydian",
  mixolydian: "Mixolydian",
  harmonic_minor: "Harmonic Minor",
  pentatonic_minor: "Minor Pentatonic",
};

const GENRES: GenreOption[] = [
  {
    id: "lofi_neosoul",
    label: "Lo-Fi / Neo-Soul",
    description: "Warm 9ths",
    bpm_range: [72, 96],
    recommended_modes: ["minor", "dorian"],
    default_swing: 0.35,
    default_swing_grid: "16th",
    default_humanize: 0.018,
  },
  {
    id: "jazz_swing",
    label: "Jazz / Swing",
    description: "Swing comping",
    bpm_range: [105, 165],
    recommended_modes: ["major", "dorian"],
    default_swing: 0.85,
    default_swing_grid: "8th",
    default_humanize: 0.015,
  },
];

const MODELS: ModelOption[] = [
  {
    id: "deepseek/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    provider: "DeepSeek",
    pricing_hint: "$0.05/$0.20",
    notes: "Default",
  },
  {
    id: "qwen/qwen3.8-flash",
    label: "Qwen 3.8 Flash",
    provider: "Qwen",
    pricing_hint: "$0.15/$0.47",
    notes: "Fast",
  },
];

function makeProps(overrides: Partial<ToolbarProps> = {}): ToolbarProps {
  return {
    settings: SETTINGS,
    keyRoots: ["C", "D", "A"],
    keyModes: ["major", "minor", "dorian"],
    modeLabels: MODE_LABELS,
    genres: GENRES,
    models: MODELS,
    selectedModel: "deepseek/deepseek-v4.1-flash",
    customModel: "",
    jevEnabled: true,
    isPlaying: false,
    isLoadingAudio: false,
    currentBeat: 0,
    metronomeEnabled: false,
    hasTracks: true,
    lastUsage: null,
    onPlay: vi.fn(),
    onStop: vi.fn(),
    onUpdateSettings: vi.fn(),
    onSelectGenre: vi.fn(),
    onToggleMetronome: vi.fn(),
    onSelectModel: vi.fn(),
    onCustomModelChange: vi.fn(),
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
  it("disables play while playing and stop while stopped", () => {
    const { props, rerender } = renderToolbar({ isPlaying: true });

    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();

    rerender(<Toolbar {...props} isPlaying={false} />);
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Stop" })).toBeDisabled();

    // Keep today's guard: no tracks means nothing to play.
    rerender(<Toolbar {...props} hasTracks={false} />);
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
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

  it("keeps Key, Mode, Genre, Model selects and Swing grid segmented toggle with labels", () => {
    const { props } = renderToolbar();

    const key = screen.getByLabelText("Key");
    expect(key).toHaveValue("C");
    expect(key).toHaveClass("appearance-none");

    const mode = screen.getByLabelText("Scale mode");
    expect(mode).toHaveValue("minor");
    expect(mode).toHaveClass("appearance-none");

    const genre = screen.getByLabelText("Genre");
    expect(genre).toHaveValue("auto");
    expect(genre).toHaveClass("appearance-none");

    const swingGridGroup = screen.getByRole("group", { name: "Swing grid" });
    expect(swingGridGroup).toBeInTheDocument();
    const sixteenth = screen.getByRole("button", { name: "16th" });
    const eighth = screen.getByRole("button", { name: "8th" });
    expect(sixteenth).toHaveAttribute("aria-pressed", "true");
    expect(eighth).toHaveAttribute("aria-pressed", "false");

    const model = screen.getByLabelText("Model");
    expect(model).toHaveValue("deepseek/deepseek-v4.1-flash");
    expect(model).toHaveClass("appearance-none");

    fireEvent.change(key, { target: { value: "D" } });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ key_root: "D" });

    fireEvent.change(mode, { target: { value: "dorian" } });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ key_mode: "dorian" });

    fireEvent.click(eighth);
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ swing_grid: "8th" });

    fireEvent.change(model, { target: { value: "qwen/qwen3.8-flash" } });
    expect(props.onSelectModel).toHaveBeenCalledWith("qwen/qwen3.8-flash");
  });

  it("supports BPM stepper buttons in the transport", () => {
    const { props } = renderToolbar();

    fireEvent.click(screen.getByRole("button", { name: "Increase BPM" }));
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ bpm: 93 });

    fireEvent.click(screen.getByRole("button", { name: "Decrease BPM" }));
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ bpm: 91 });
  });

  it("renders custom model input when custom option is selected", () => {
    const { props } = renderToolbar({
      selectedModel: "__custom__",
      customModel: "anthropic/claude-sonnet",
    });

    const input = screen.getByLabelText("Custom OpenRouter model ID");
    expect(input).toHaveValue("anthropic/claude-sonnet");

    fireEvent.change(input, { target: { value: "openai/gpt-5" } });
    expect(props.onCustomModelChange).toHaveBeenCalledWith("openai/gpt-5");
  });

  it("renders Loading audio state in the position LCD", () => {
    renderToolbar({ isLoadingAudio: true });
    expect(screen.getByLabelText("Loop playback position")).toHaveTextContent("Loading audio...");
  });

  it("genre select applies genre defaults via onSelectGenre", () => {
    const { props } = renderToolbar();

    fireEvent.change(screen.getByLabelText("Genre"), { target: { value: "jazz_swing" } });

    expect(props.onSelectGenre).toHaveBeenCalledWith("jazz_swing");
    expect(props.onUpdateSettings).not.toHaveBeenCalled();
  });

  it("usage readout shows jev routing, tokens and cost", () => {
    const lastUsage: UsageStats = {
      model: "typesafe/jev-latest",
      prompt_tokens: 110,
      completion_tokens: 0,
      total_tokens: 1110,
      cost_usd: 0.00025,
      routed_via: "jev_deterministic",
      jev_action: "transpose_up_octave",
    };

    const { rerender, props } = renderToolbar({ lastUsage });

    const readout = screen
      .getByText(/Jev Instant \(transpose_up_octave\)/)
      .closest("[aria-live='polite']");
    expect(readout).toHaveTextContent("1110 tok");
    expect(readout).toHaveTextContent("$0.00025");

    rerender(
      <Toolbar
        {...props}
        lastUsage={{
          model: "deepseek/deepseek-v4.1-flash",
          prompt_tokens: 400,
          completion_tokens: 100,
          total_tokens: 500,
          cost_usd: null,
          routed_via: "jev_assisted_llm",
          jev_action: "chords",
        }}
      />,
    );
    const assistedReadout = screen
      .getByText(/Jev \+ deepseek\/deepseek-v4\.1-flash \(chords\)/)
      .closest("[aria-live='polite']");
    expect(assistedReadout).toHaveTextContent("500 tok");
    expect(assistedReadout).not.toHaveTextContent("$");

    rerender(
      <Toolbar
        {...props}
        lastUsage={{
          model: "qwen/qwen3.8-flash",
          prompt_tokens: 300,
          completion_tokens: 100,
          total_tokens: 400,
          cost_usd: null,
          routed_via: "llm",
          jev_action: null,
        }}
      />,
    );
    const llmReadout = screen.getByText(/qwen\/qwen3\.8-flash/).closest("[aria-live='polite']");
    expect(llmReadout).toHaveTextContent("400 tok");
    expect(llmReadout).not.toHaveTextContent("Jev");
  });

  it("new loop button opens the confirm dialog", () => {
    const originalShowModal = HTMLDialogElement.prototype.showModal;
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.showModal = showModal;

    try {
      const { props } = renderToolbar();

      fireEvent.click(screen.getByRole("button", { name: "New Loop" }));

      expect(showModal).toHaveBeenCalledTimes(1);
      expect(props.onConfirmResetLoop).not.toHaveBeenCalled();

      cleanup();

      const emptyRack = renderToolbar({ hasTracks: false });
      fireEvent.click(screen.getByRole("button", { name: "New Loop" }));

      expect(emptyRack.props.onConfirmResetLoop).toHaveBeenCalledTimes(1);
      expect(showModal).toHaveBeenCalledTimes(1);
    } finally {
      HTMLDialogElement.prototype.showModal = originalShowModal;
    }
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
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();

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
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  });
});
