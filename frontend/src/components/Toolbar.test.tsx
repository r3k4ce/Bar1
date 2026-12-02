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

  it("keeps Key, Mode, Genre, Swing grid, Model selects with labels", () => {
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

    const swingGrid = screen.getByLabelText("Swing grid");
    expect(swingGrid).toHaveValue("16th");
    expect(swingGrid).toHaveClass("appearance-none");

    const model = screen.getByLabelText("Model");
    expect(model).toHaveValue("deepseek/deepseek-v4.1-flash");
    expect(model).toHaveClass("appearance-none");

    fireEvent.change(key, { target: { value: "D" } });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ key_root: "D" });

    fireEvent.change(mode, { target: { value: "dorian" } });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ key_mode: "dorian" });

    fireEvent.change(swingGrid, { target: { value: "8th" } });
    expect(props.onUpdateSettings).toHaveBeenCalledWith({ swing_grid: "8th" });

    fireEvent.change(model, { target: { value: "qwen/qwen3.8-flash" } });
    expect(props.onSelectModel).toHaveBeenCalledWith("qwen/qwen3.8-flash");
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

    renderToolbar({ lastUsage });

    const readout = screen
      .getByText(/Jev Instant \(transpose_up_octave\)/)
      .closest("[aria-live='polite']");
    expect(readout).toHaveTextContent("1110 tok");
    expect(readout).toHaveTextContent("$0.00025");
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
});
