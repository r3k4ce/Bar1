import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChordProgressionItem } from "../types/music";
import { ChordDrawer, getProgressionPreviewKey, type ChordDrawerProps } from "./ChordDrawer";

afterEach(cleanup);

const SAMPLE_PROGRESSIONS: ChordProgressionItem[] = [
  {
    id: "neo-soul-lush-1",
    genre_id: "neo_soul",
    title: "Velvet Turnaround",
    feeling: "Warm, nostalgic late-night sway",
    mode: "minor",
    spice: "lush",
    mode_match: "exact",
    chords: ["Cm9", "Fm9", "Bbmaj9", "G7alt"],
    roman_numerals: ["i9", "iv9", "bVIImaj9", "V7alt"],
  },
  {
    id: "neo-soul-classic-1",
    genre_id: "neo_soul",
    title: "Sunday Rhodes",
    feeling: "Grounded gospel-soul pocket",
    mode: "minor",
    spice: "classic",
    mode_match: "family",
    chords: ["Cm7", "Abmaj7", "Fm7", "G7"],
    roman_numerals: ["i7", "bVImaj7", "iv7", "V7"],
  },
];

function makeProps(overrides: Partial<ChordDrawerProps> = {}): ChordDrawerProps {
  return {
    genreLabel: "Neo-Soul",
    genreInferred: false,
    keyLabel: "C Minor",
    spice: "lush",
    hasChords: true,
    hasLockedBars: false,
    progressions: SAMPLE_PROGRESSIONS,
    activeProgressionId: "neo-soul-lush-1",
    isLoadingLibrary: false,
    isTransforming: false,
    isAssisting: false,
    apiKeyConfigured: true,
    onChangeSpice: vi.fn(),
    onRespice: vi.fn(),
    onPreviewProgression: vi.fn(),
    onApplyProgression: vi.fn(),
    onAssist: vi.fn(),
    ...overrides,
  };
}

describe("ChordDrawer", () => {
  it("renders genre and key readout and shows (Auto) badge only when genreInferred is true", () => {
    const { rerender } = render(<ChordDrawer {...makeProps({ genreInferred: false })} />);

    expect(screen.getByText("Neo-Soul")).toBeInTheDocument();
    expect(screen.getByText("C Minor")).toBeInTheDocument();
    expect(screen.queryByText("(Auto)")).not.toBeInTheDocument();

    rerender(<ChordDrawer {...makeProps({ genreInferred: true })} />);
    expect(screen.getByText("(Auto)")).toBeInTheDocument();
  });

  it("renders Spice segmented buttons and calls onChangeSpice", () => {
    const props = makeProps({ spice: "lush" });
    render(<ChordDrawer {...props} />);

    const classicBtn = screen.getByRole("button", { name: "Classic" });
    const lushBtn = screen.getByRole("button", { name: "Lush" });
    const adventurousBtn = screen.getByRole("button", { name: "Adventurous" });

    expect(classicBtn).toHaveAttribute("aria-pressed", "false");
    expect(lushBtn).toHaveAttribute("aria-pressed", "true");
    expect(adventurousBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(adventurousBtn);
    expect(props.onChangeSpice).toHaveBeenCalledWith("adventurous");
  });

  it("enables Re-spice only when hasChords is true and invokes onRespice", () => {
    const props = makeProps({ hasChords: false });
    const { rerender } = render(<ChordDrawer {...props} />);

    expect(screen.getByRole("button", { name: /re-spice/i })).toBeDisabled();

    rerender(<ChordDrawer {...props} hasChords={true} />);
    const respiceBtn = screen.getByRole("button", { name: /re-spice/i });
    expect(respiceBtn).toBeEnabled();

    fireEvent.click(respiceBtn);
    expect(props.onRespice).toHaveBeenCalledTimes(1);
  });

  it("renders progression cards with title, feeling, chords, Roman numerals, and preview/apply callbacks", () => {
    const props = makeProps();
    render(<ChordDrawer {...props} />);

    const card = screen.getByTestId("progression-card-neo-soul-lush-1");
    expect(within(card).getByText("Velvet Turnaround")).toBeInTheDocument();
    expect(within(card).getByText("Warm, nostalgic late-night sway")).toBeInTheDocument();
    expect(within(card).getByText("Cm9")).toBeInTheDocument();
    expect(within(card).getByText("G7alt")).toBeInTheDocument();
    expect(within(card).getByText("i9")).toBeInTheDocument();
    expect(within(card).getByText("V7alt")).toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: /preview/i }));
    expect(props.onPreviewProgression).toHaveBeenCalledWith([
      "Cm9",
      "Fm9",
      "Bbmaj9",
      "G7alt",
    ]);

    fireEvent.click(within(card).getByRole("button", { name: /apply/i }));
    expect(props.onApplyProgression).toHaveBeenCalledWith(SAMPLE_PROGRESSIONS[0]);
  });

  it("submits AI Vibe form with forceLlm=false on Apply and forceLlm=true on AI Invent", () => {
    const props = makeProps({ apiKeyConfigured: true });
    render(<ChordDrawer {...props} />);

    const input = screen.getByLabelText(/vibe|reharmonize/i);
    fireEvent.change(input, { target: { value: "darker floating turnaround" } });

    fireEvent.click(screen.getByRole("button", { name: /^apply$/i }));
    expect(props.onAssist).toHaveBeenNthCalledWith(1, "darker floating turnaround", false);

    fireEvent.click(screen.getByRole("button", { name: /ai invent/i }));
    expect(props.onAssist).toHaveBeenNthCalledWith(2, "darker floating turnaround", true);
  });

  it("disables AI Invent with a helpful hint when apiKeyConfigured is false", () => {
    const props = makeProps({ apiKeyConfigured: false });
    render(<ChordDrawer {...props} />);

    const input = screen.getByLabelText(/vibe|reharmonize/i);
    fireEvent.change(input, { target: { value: "dreamy neo-soul" } });

    const inventBtn = screen.getByRole("button", { name: /ai invent/i });
    expect(inventBtn).toBeDisabled();
    expect(inventBtn).toHaveAttribute("title", "AI is not configured — AI Invent disabled");
    expect(screen.getByText("AI is not configured — AI Invent disabled")).toBeInTheDocument();

    // Deterministic/Jev Apply still remains available
    const applyBtn = screen.getByRole("button", { name: /^apply$/i });
    expect(applyBtn).toBeEnabled();
  });

  it("shows locked-bars hint when hasLockedBars is true and loading/empty states", () => {
    const { rerender } = render(
      <ChordDrawer {...makeProps({ hasLockedBars: true, isLoadingLibrary: true })} />,
    );
    expect(screen.getByText(/locked bars/i)).toBeInTheDocument();
    expect(screen.getByText(/loading/i)).toBeInTheDocument();

    rerender(<ChordDrawer {...makeProps({ progressions: [], isLoadingLibrary: false })} />);
    expect(screen.getByText(/no progressions/i)).toBeInTheDocument();
  });

  it("disables prompt input and assist buttons while isAssisting is true", () => {
    render(<ChordDrawer {...makeProps({ isAssisting: true })} />);

    expect(screen.getByLabelText(/vibe|reharmonize/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /^apply$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /ai invent/i })).toBeDisabled();
  });

  it("shows active Stop state on the currently previewing progression card", () => {
    const props = makeProps({
      previewingProgressionKey: getProgressionPreviewKey(SAMPLE_PROGRESSIONS[0]!.chords),
    });
    render(<ChordDrawer {...props} />);

    const card1 = screen.getByTestId("progression-card-neo-soul-lush-1");
    const stopBtn = screen.getByRole("button", { name: "Stop previewing Velvet Turnaround" });
    expect(stopBtn).toHaveAttribute("aria-pressed", "true");
    expect(card1).toContainElement(stopBtn);

    fireEvent.click(stopBtn);
    expect(props.onPreviewProgression).toHaveBeenCalledWith(SAMPLE_PROGRESSIONS[0]!.chords);

    const card2 = screen.getByTestId("progression-card-neo-soul-classic-1");
    const previewBtn2 = within(card2).getByRole("button", { name: "Preview Sunday Rhodes" });
    expect(previewBtn2).toHaveAttribute("aria-pressed", "false");
  });
});
