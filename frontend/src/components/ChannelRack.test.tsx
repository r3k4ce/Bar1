import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { LiveAnnouncerContext } from "../state/useLiveAnnouncer";
import { MOCK_INSTRUMENT_MAP, makeTrack as makeBaseTrack } from "../test/fixtures";
import type { ChordAlternative, ChordProgressionItem, TrackData } from "../types/music";
import { ChannelRack, type ChannelRackProps } from "./ChannelRack";
import { TRACK_DRAG_MIME } from "./ChannelRow";
import { LiveAnnouncerProvider } from "./LiveAnnouncer";

const INSTRUMENTS = MOCK_INSTRUMENT_MAP;

function makeTrack(overrides: Partial<TrackData> = {}): TrackData {
  return makeBaseTrack({
    prompt: "lush neo-soul chords",
    musical_summary: "Cm9 · Fm9 · G13 · A7b9",
    notes: [
      { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 96 },
      { midi: 67, pitch: "G4", start_beat: 0.5, duration_beats: 0.5, velocity: 82 },
    ],
    ...overrides,
  });
}

const TRACK_A = makeTrack();
const TRACK_B = makeTrack({
  id: "track-2",
  name: "Finger Bass",
  instrument_id: "electric_bass_finger",
  musical_summary: "Root-fifth pocket",
  notes: [
    { midi: 36, pitch: "C2", start_beat: 0, duration_beats: 1, velocity: 104 },
    { midi: 43, pitch: "G2", start_beat: 1, duration_beats: 0.5, velocity: 98 },
    { midi: 36, pitch: "C2", start_beat: 1.5, duration_beats: 0.5, velocity: 92 },
  ],
  volume: 0.7,
});

function makeProps(overrides: Partial<ChannelRackProps> = {}): ChannelRackProps {
  return {
    displayBars: 4,
    chords: [],
    isSuggesting: false,
    tracks: [TRACK_A],
    selectedTrackId: null,
    undoByTrackId: {},
    refiningTrackIds: new Set<string>(),
    isPlaying: false,
    currentBeat: 0,
    instrumentById: (id) => INSTRUMENTS[id],
    onUpdateChordBar: vi.fn(),
    onSuggestChords: vi.fn(),
    onClearChords: vi.fn(),
    onToggleMute: vi.fn(),
    onToggleSolo: vi.fn(),
    onVolumeChange: vi.fn(),
    onUndo: vi.fn(),
    onDelete: vi.fn(),
    onDownloadMidi: vi.fn(),
    onSelect: vi.fn(),
    onShiftOctave: vi.fn(),
    onRegenerate: vi.fn(),
    onExtend: vi.fn(),
    ...overrides,
  };
}

describe("ChannelRack", () => {
  it("renders caption, chord inputs labeled Bar 1..N, and suggest/clear buttons", () => {
    const props = makeProps({ chords: ["Cm9", "", "G7", ""] });
    const { rerender } = render(<ChannelRack {...props} />);

    expect(screen.getByText("TRACK RACK — 4 BARS")).toBeInTheDocument();
    expect(screen.getByLabelText("Bar 1")).toHaveValue("Cm9");
    expect(screen.getByLabelText("Bar 2")).toHaveValue("");
    expect(screen.getByLabelText("Bar 4")).toHaveAttribute("placeholder", "—");
    expect(screen.queryByLabelText("Bar 5")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "Fm9" } });
    expect(props.onUpdateChordBar).toHaveBeenCalledWith(1, "Fm9");

    fireEvent.click(screen.getByRole("button", { name: "Shuffle Chords" }));
    expect(props.onSuggestChords).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Clear chord chart" }));
    expect(props.onClearChords).toHaveBeenCalledTimes(1);

    rerender(<ChannelRack {...props} chords={[]} />);
    expect(screen.getByRole("button", { name: "Suggest Chords" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear chord chart" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Bar 3")).toHaveValue("");
  });

  it("shows the Starter Hub with up to 6 featured genre cards and instant layer buttons when empty", () => {
    const onSelectGenre = vi.fn();
    const onComposeInstant = vi.fn();
    const eightGenres = [
      {
        id: "bossa_nova",
        label: "Bossa Nova",
        description: "Bossa",
        bpm_range: [110, 140] as [number, number],
        default_bpm: 124,
        recommended_modes: ["major" as const],
        default_swing: 0.1,
        default_swing_grid: "16th" as const,
        default_humanize: 0.01,
      },
      {
        id: "lofi_neosoul",
        label: "Lo-Fi / Neo-Soul",
        description: "Warm 9ths",
        bpm_range: [72, 96] as [number, number],
        default_bpm: 84,
        recommended_modes: ["minor" as const],
        default_swing: 0.35,
        default_swing_grid: "16th" as const,
        default_humanize: 0.018,
      },
      {
        id: "deep_house",
        label: "Deep House",
        description: "House",
        bpm_range: [118, 126] as [number, number],
        default_bpm: 122,
        recommended_modes: ["minor" as const],
        default_swing: 0.2,
        default_swing_grid: "16th" as const,
        default_humanize: 0.01,
      },
      {
        id: "synthwave",
        label: "Synthwave / Retrowave",
        description: "Retro",
        bpm_range: [96, 120] as [number, number],
        default_bpm: 108,
        recommended_modes: ["minor" as const],
        default_swing: 0,
        default_swing_grid: "16th" as const,
        default_humanize: 0.008,
      },
      {
        id: "jazz_swing",
        label: "Jazz / Swing",
        description: "Swing",
        bpm_range: [105, 165] as [number, number],
        default_bpm: 130,
        recommended_modes: ["major" as const],
        default_swing: 0.85,
        default_swing_grid: "8th" as const,
        default_humanize: 0.015,
      },
      {
        id: "funk",
        label: "Funk",
        description: "Funk",
        bpm_range: [98, 120] as [number, number],
        default_bpm: 108,
        recommended_modes: ["dorian" as const],
        default_swing: 0.25,
        default_swing_grid: "16th" as const,
        default_humanize: 0.012,
      },
      {
        id: "trap_dark_rnb",
        label: "Trap / Dark R&B",
        description: "Trap",
        bpm_range: [120, 155] as [number, number],
        default_bpm: 140,
        recommended_modes: ["minor" as const],
        default_swing: 0.1,
        default_swing_grid: "16th" as const,
        default_humanize: 0.01,
      },
      {
        id: "classic_trance",
        label: "Classic Trance (Dutch)",
        description: "Trance",
        bpm_range: [134, 142] as [number, number],
        default_bpm: 138,
        recommended_modes: ["minor" as const],
        default_swing: 0,
        default_swing_grid: "16th" as const,
        default_humanize: 0.005,
      },
    ];

    const { rerender } = render(
      <ChannelRack
        {...makeProps({
          tracks: [],
          chords: [],
          genres: eightGenres,
          onSelectGenre,
          onComposeInstant,
        })}
      />,
    );

    const hub = screen.getByTestId("starter-hub");
    expect(hub).toHaveTextContent("Start a groove — no API key needed");
    expect(screen.queryByTestId("ghost-row")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Select Warm Rhodes")).not.toBeInTheDocument();
    expect(screen.getByText("TRACK RACK — 4 BARS")).toBeInTheDocument();

    // Displays up to 6 featured genre starter cards with label and default BPM
    const lofiCard = screen.getByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" });
    expect(lofiCard).toBeEnabled();
    expect(screen.getByRole("button", { name: "Deep House · 122 BPM" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Synthwave / Retrowave · 108 BPM" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Jazz / Swing · 130 BPM" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Funk · 108 BPM" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trap / Dark R&B · 140 BPM" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Classic Trance (Dutch) · 138 BPM" }),
    ).not.toBeInTheDocument();

    fireEvent.click(lofiCard);
    expect(onSelectGenre).toHaveBeenCalledWith("lofi_neosoul");

    // One-click Instant Layer buttons invoke onComposeInstant(role, null)
    fireEvent.click(screen.getByRole("button", { name: "Chords" }));
    fireEvent.click(screen.getByRole("button", { name: "Pad" }));
    fireEvent.click(screen.getByRole("button", { name: "Bass" }));
    fireEvent.click(screen.getByRole("button", { name: "Arp" }));
    expect(onComposeInstant).toHaveBeenCalledWith("chords", null);
    expect(onComposeInstant).toHaveBeenCalledWith("pad", null);
    expect(onComposeInstant).toHaveBeenCalledWith("bass", null);
    expect(onComposeInstant).toHaveBeenCalledWith("arp", null);

    // Disables starter cards and instant buttons while generating
    rerender(
      <ChannelRack
        {...makeProps({
          tracks: [],
          chords: [],
          genres: eightGenres,
          isGeneratingStarter: true,
          onSelectGenre,
          onComposeInstant,
        })}
      />,
    );
    const busyLofiCard = screen.getByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" });
    const busyBassBtn = screen.getByRole("button", { name: "Bass" });
    expect(busyLofiCard).toBeEnabled();
    expect(busyLofiCard).toHaveAttribute("aria-disabled", "true");
    expect(busyLofiCard).toHaveAttribute("aria-busy", "true");
    expect(busyBassBtn).toBeEnabled();
    expect(busyBassBtn).toHaveAttribute("aria-disabled", "true");
    expect(busyBassBtn).toHaveAttribute("aria-busy", "true");

    fireEvent.click(busyLofiCard);
    fireEvent.click(busyBassBtn);
    expect(onSelectGenre).toHaveBeenCalledTimes(1);
    expect(onComposeInstant).toHaveBeenCalledTimes(4);
  });

  it("renders one row per track with instrument labels", () => {
    const props = makeProps({
      tracks: [TRACK_A, TRACK_B],
      selectedTrackId: TRACK_B.id,
      undoByTrackId: { [TRACK_A.id]: TRACK_A },
    });
    render(<ChannelRack {...props} />);

    const rowA = screen.getByLabelText("Select Warm Rhodes");
    const rowB = screen.getByLabelText("Select Finger Bass");
    expect(rowA).toHaveAttribute("aria-pressed", "false");
    expect(rowB).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Electric Piano/)).toBeInTheDocument();
    expect(screen.getByText(/Electric Bass/)).toBeInTheDocument();
    expect(screen.getAllByLabelText(/piano roll preview/)).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Undo Warm Rhodes" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Undo Finger Bass" })).toBeDisabled();

    const [stripA, stripB] = screen.getAllByLabelText(/piano roll preview/);
    const fillsA = Array.from(stripA?.querySelectorAll("rect") ?? []).map((rect) =>
      rect.getAttribute("fill"),
    );
    const fillsB = Array.from(stripB?.querySelectorAll("rect") ?? []).map((rect) =>
      rect.getAttribute("fill"),
    );
    expect(new Set(fillsA).size).toBe(1);
    expect(new Set(fillsB).size).toBe(1);
    expect(fillsA[0]).not.toBe(fillsB[0]);

    fireEvent.click(rowA);
    expect(props.onSelect).toHaveBeenCalledWith("track-1");
  });

  it("forwards octave shift, regenerate, and regeneratingTrackIds busy state to rows", () => {
    const props = makeProps({
      tracks: [TRACK_A, TRACK_B],
      regeneratingTrackIds: new Set([TRACK_B.id]),
    });
    render(<ChannelRack {...props} />);

    expect(screen.getByRole("status", { name: "Regenerating Finger Bass" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Regenerating Warm Rhodes" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Octave up for Warm Rhodes" }));
    expect(props.onShiftOctave).toHaveBeenCalledWith("track-1", 1);

    fireEvent.click(screen.getByRole("button", { name: "Regenerate Warm Rhodes" }));
    expect(props.onRegenerate).toHaveBeenCalledWith(TRACK_A);
  });

  it("forwards extendingTrackIds, onExtend, mixed 4/8 bar tracks, and mirrored chord placeholders", () => {
    const track8 = makeTrack({ id: "track-8", name: "Lead 8B", bars: 8 });
    const props = makeProps({
      displayBars: 8,
      chords: ["Am9", "Fmaj7", "Dm9", "E7"],
      tracks: [track8, TRACK_B],
      extendingTrackIds: new Set([TRACK_B.id]),
    });
    render(<ChannelRack {...props} />);

    expect(screen.getByText("TRACK RACK — 8 BARS")).toBeInTheDocument();
    expect(screen.getByLabelText("Bar 5")).toHaveAttribute("placeholder", "Am9");
    expect(screen.getByLabelText("Bar 8")).toHaveAttribute("placeholder", "E7");
    expect(screen.getByRole("status", { name: "Extending Finger Bass" })).toBeInTheDocument();
    expect(screen.getByText("8-bar track")).toHaveClass("sr-only");
    expect(screen.getByTestId("loop-repeat-overlay")).toBeInTheDocument();
  });

  it("renders chord preview toggle in CHORDS label cell and highlights active preview bar", () => {
    const onToggleChordPreview = vi.fn();
    const { rerender } = render(
      <ChannelRack
        {...makeProps({
          chords: ["   ", ""],
          onToggleChordPreview,
        })}
      />,
    );

    const previewBtn = screen.getByRole("button", { name: "Preview chord progression" });
    expect(previewBtn).toBeDisabled();

    rerender(
      <ChannelRack
        {...makeProps({
          chords: ["Cm9", "", "G7", ""],
          isPreviewingChords: false,
          previewChordBarIndex: null,
          onToggleChordPreview,
        })}
      />,
    );

    const enabledBtn = screen.getByRole("button", { name: "Preview chord progression" });
    expect(enabledBtn).toBeEnabled();
    expect(screen.getByLabelText("Bar 1")).not.toHaveClass("border-[var(--mc-orange)]");
    expect(screen.getByLabelText("Bar 2")).not.toHaveClass("border-[var(--mc-orange)]");

    fireEvent.click(enabledBtn);
    expect(onToggleChordPreview).toHaveBeenCalledTimes(1);

    rerender(
      <ChannelRack
        {...makeProps({
          chords: ["Cm9", "", "G7", ""],
          isPreviewingChords: true,
          previewChordBarIndex: 1,
          onToggleChordPreview,
        })}
      />,
    );

    const stopBtn = screen.getByRole("button", { name: "Stop chord preview" });
    expect(stopBtn).toBeEnabled();
    expect(screen.getByLabelText("Bar 2")).toHaveClass("border-[var(--mc-orange)]", "ring-1");
    expect(screen.getByLabelText("Bar 1")).not.toHaveClass("border-[var(--mc-orange)]");

    fireEvent.click(stopBtn);
    expect(onToggleChordPreview).toHaveBeenCalledTimes(2);
  });

  it("forwards editingTrackId and onEditNotes to the matching ChannelRow", () => {
    const onEditNotes = vi.fn();
    render(
      <ChannelRack
        {...makeProps({
          tracks: [TRACK_A, TRACK_B],
          editingTrackId: TRACK_B.id,
          onEditNotes,
        })}
      />,
    );

    const editA = screen.getByRole("button", { name: "Edit notes for Warm Rhodes" });
    const editB = screen.getByRole("button", { name: "Edit notes for Finger Bass" });
    expect(editA).toHaveAttribute("aria-pressed", "false");
    expect(editB).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(editA);
    expect(onEditNotes).toHaveBeenCalledWith(TRACK_A.id);
  });

  it("renders per-bar Lock toggle with locked styling and calls onToggleChordLock", () => {
    const onToggleChordLock = vi.fn();
    render(
      <ChannelRack
        {...makeProps({
          chords: ["Cm9", "Fm9", "Bbmaj9", "G7alt"],
          lockedChordBars: new Set([0]),
          onToggleChordLock,
        })}
      />,
    );

    const lockBar1 = screen.getByRole("button", { name: "Lock bar 1" });
    const lockBar2 = screen.getByRole("button", { name: "Lock bar 2" });
    expect(lockBar1).toHaveAttribute("aria-pressed", "true");
    expect(lockBar2).toHaveAttribute("aria-pressed", "false");
    expect(lockBar1.className).toContain("text-[var(--mc-orange)]");
    expect(screen.getByLabelText("Bar 1").getAttribute("data-locked")).toBe("true");
    expect(screen.getByLabelText("Bar 2").getAttribute("data-locked")).toBe("false");

    fireEvent.click(lockBar1);
    expect(onToggleChordLock).toHaveBeenCalledWith(0);
  });

  it("opens bar alternatives popover without outer overflow-hidden clipping and forwards actions", async () => {
    const onOpenBarAlternatives = vi.fn();
    const onPreviewSingleChord = vi.fn();
    const onSelectAlternative = vi.fn();
    const onCloseBarAlternatives = vi.fn();
    const alternatives: ChordAlternative[] = [
      { symbol: "Cm11", category: "color", label: "Add 11th color" },
      { symbol: "Ebmaj7", category: "substitute", label: "Relative major sub" },
    ];

    const { rerender } = render(
      <ChannelRack
        {...makeProps({
          chords: ["Cm9", "Fm9", "Bbmaj9", "G7alt"],
          activeAlternativesBarIndex: 0,
          barAlternatives: alternatives,
          onOpenBarAlternatives,
          onPreviewSingleChord,
          onSelectAlternative,
          onCloseBarAlternatives,
        })}
      />,
    );

    const rackSection = screen.getByRole("region", { name: /track rack/i });
    expect(rackSection).not.toHaveClass("overflow-hidden");

    fireEvent.click(screen.getByRole("button", { name: "Alternatives for bar 1" }));
    expect(onOpenBarAlternatives).toHaveBeenCalledWith(0);

    const dialog = await screen.findByRole("dialog", { name: /chord alternatives for bar 1/i });
    expect(dialog).toBeInTheDocument();
    expect(dialog.parentElement).toHaveClass("left-0");

    fireEvent.click(screen.getByRole("button", { name: "Preview Cm11" }));
    expect(onPreviewSingleChord).toHaveBeenCalledWith("Cm11");

    fireEvent.click(screen.getByText("Ebmaj7"));
    expect(onSelectAlternative).toHaveBeenCalledWith(0, "Ebmaj7");

    fireEvent.click(screen.getByRole("button", { name: "Close alternatives" }));
    expect(onCloseBarAlternatives).toHaveBeenCalledTimes(1);

    rerender(
      <ChannelRack
        {...makeProps({
          chords: ["Cm9", "Fm9", "Bbmaj9", "G7alt"],
          activeAlternativesBarIndex: 3,
          barAlternatives: alternatives,
          onOpenBarAlternatives,
          onPreviewSingleChord,
          onSelectAlternative,
          onCloseBarAlternatives,
        })}
      />,
    );

    const bar4Dialog = screen.getByRole("dialog", { name: /chord alternatives for bar 4/i });
    expect(bar4Dialog.parentElement).toHaveClass("right-0");
  });

  it("renders Chords drawer toggle, Detect button when tracks exist, active title badge, and ChordDrawer", async () => {
    const onToggleChordDrawer = vi.fn();
    const onDetectChords = vi.fn();
    const onChangeChordSpice = vi.fn();
    const onRespiceChords = vi.fn();
    const onPreviewProgression = vi.fn();
    const onApplyProgression = vi.fn();
    const onAssistChords = vi.fn();
    const progressions: ChordProgressionItem[] = [
      {
        id: "neo-soul-lush-1",
        genre_id: "neo_soul",
        title: "Velvet Turnaround",
        feeling: "Warm late-night sway",
        mode: "minor",
        spice: "lush",
        mode_match: "exact",
        chords: ["Cm9", "Fm9", "Bbmaj9", "G7alt"],
        roman_numerals: ["i9", "iv9", "bVIImaj9", "V7alt"],
      },
    ];

    const { rerender } = render(
      <ChannelRack
        {...makeProps({
          tracks: [],
          chordDrawerOpen: false,
          activeChordMeta: {
            title: "Velvet Turnaround",
            feeling: "Warm late-night sway",
            progressionId: "neo-soul-lush-1",
            romanNumerals: ["i9", "iv9", "bVIImaj9", "V7alt"],
          },
          onToggleChordDrawer,
          onDetectChords,
        })}
      />,
    );

    const drawerToggle = screen.getByRole("button", { name: "Chords drawer" });
    expect(drawerToggle).toHaveTextContent("Chords");
    expect(drawerToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /detect/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Chord progression drawer" })).not.toBeInTheDocument();

    const titleBadge = screen.getByText("Velvet Turnaround");
    expect(titleBadge).toHaveAttribute("title", "Warm late-night sway");

    fireEvent.click(drawerToggle);
    expect(onToggleChordDrawer).toHaveBeenCalledTimes(1);

    rerender(
      <ChannelRack
        {...makeProps({
          tracks: [TRACK_A],
          chords: ["Cm9", "Fm9", "Bbmaj9", "G7alt"],
          chordDrawerOpen: true,
          chordGenreLabel: "Neo-Soul",
          chordKeyLabel: "C Minor",
          chordSpice: "lush",
          chordProgressions: progressions,
          apiKeyConfigured: true,
          activeChordMeta: {
            title: "Velvet Turnaround",
            feeling: "Warm late-night sway",
            progressionId: "neo-soul-lush-1",
            romanNumerals: ["i9", "iv9", "bVIImaj9", "V7alt"],
          },
          onToggleChordDrawer,
          onDetectChords,
          onChangeChordSpice,
          onRespiceChords,
          onPreviewProgression,
          onApplyProgression,
          onAssistChords,
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Chords drawer" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const detectBtn = screen.getByRole("button", { name: /detect/i });
    expect(detectBtn).toBeEnabled();
    fireEvent.click(detectBtn);
    expect(onDetectChords).toHaveBeenCalledTimes(1);

    expect(
      await screen.findByRole("region", { name: "Chord progression drawer" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("progression-card-neo-soul-lush-1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Adventurous" }));
    expect(onChangeChordSpice).toHaveBeenCalledWith("adventurous");

    fireEvent.click(screen.getByRole("button", { name: /re-spice/i }));
    expect(onRespiceChords).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Preview Velvet Turnaround" }));
    expect(onPreviewProgression).toHaveBeenCalledWith(["Cm9", "Fm9", "Bbmaj9", "G7alt"]);

    fireEvent.click(screen.getByRole("button", { name: "Apply Velvet Turnaround" }));
    expect(onApplyProgression).toHaveBeenCalledWith(progressions[0]);

    fireEvent.change(screen.getByLabelText(/harmonic vibe/i), {
      target: { value: "darker turnaround" },
    });
    fireEvent.click(screen.getByRole("button", { name: "AI Invent" }));
    expect(onAssistChords).toHaveBeenCalledWith("darker turnaround", true);
  });

  it("renders adaptive Re-sync banner for backing-only, melody-only, and mixed tracks", () => {
    const onResyncTracks = vi.fn();
    const onDismissResyncBanner = vi.fn();

    const backingChords = makeTrack({ id: "t-chords", role: "chords" });
    const backingPadFallback = makeTrack({
      id: "t-pad",
      instrument_id: "pad_2_warm",
      prompt: "warm nocturnal texture",
      role: null,
    });
    const melodyExplicit = makeTrack({
      id: "t-mel",
      instrument_id: "lead_2_sawtooth",
      prompt: "nocturnal phrase",
      role: null,
    });
    const unclassifiedAiFallback = makeTrack({
      id: "t-unclassified",
      instrument_id: "electric_piano_1",
      prompt: "gentle accompaniment",
      role: null,
    });

    // 1. Backing-only tracks -> Re-sync Tracks only
    const { rerender } = render(
      <ChannelRack
        {...makeProps({
          tracks: [backingChords, backingPadFallback],
          showResyncBanner: true,
          onResyncTracks,
          onDismissResyncBanner,
        })}
      />,
    );

    const backingOnlyBtn = screen.getByRole("button", { name: "Re-sync Tracks" });
    expect(backingOnlyBtn).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync Melodies (AI)" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync Backing" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync All (+ AI Melodies)" })).not.toBeInTheDocument();
    expect(screen.queryByText(/\$0/)).not.toBeInTheDocument();
    fireEvent.click(backingOnlyBtn);
    expect(onResyncTracks).toHaveBeenCalledWith("backing_only");

    // 2. Melody-only / AI-refined tracks -> Sync Melodies (AI) only
    rerender(
      <ChannelRack
        {...makeProps({
          tracks: [melodyExplicit, unclassifiedAiFallback],
          showResyncBanner: true,
          apiKeyConfigured: true,
          onResyncTracks,
          onDismissResyncBanner,
        })}
      />,
    );

    const melodyOnlyBtn = screen.getByRole("button", { name: "Sync Melodies (AI)" });
    expect(melodyOnlyBtn).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Re-sync Tracks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync Backing" })).not.toBeInTheDocument();
    fireEvent.click(melodyOnlyBtn);
    expect(onResyncTracks).toHaveBeenCalledWith("all");

    // 2b. Missing API key disables Sync Melodies (AI) with tooltip
    rerender(
      <ChannelRack
        {...makeProps({
          tracks: [melodyExplicit, unclassifiedAiFallback],
          showResyncBanner: true,
          apiKeyConfigured: false,
          onResyncTracks,
          onDismissResyncBanner,
        })}
      />,
    );

    const disabledMelodyBtn = screen.getByRole("button", { name: "Sync Melodies (AI)" });
    expect(disabledMelodyBtn).toBeDisabled();
    expect(disabledMelodyBtn).toHaveAttribute(
      "title",
      "AI is not configured — melody re-sync unavailable",
    );
    fireEvent.click(disabledMelodyBtn);
    expect(onResyncTracks).toHaveBeenCalledTimes(2);

    // 2c. Legacy callers omitting apiKeyConfigured keep Sync Melodies (AI) enabled by default
    rerender(
      <ChannelRack
        {...makeProps({
          tracks: [melodyExplicit],
          showResyncBanner: true,
          onResyncTracks,
          onDismissResyncBanner,
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Sync Melodies (AI)" })).toBeEnabled();

    // 3. Mixed tracks -> Sync Backing + Sync All (+ AI Melodies) + Dismiss
    rerender(
      <ChannelRack
        {...makeProps({
          tracks: [backingChords, melodyExplicit],
          showResyncBanner: true,
          apiKeyConfigured: true,
          onResyncTracks,
          onDismissResyncBanner,
        })}
      />,
    );

    const syncBackingBtn = screen.getByRole("button", { name: "Sync Backing" });
    const syncAllBtn = screen.getByRole("button", { name: "Sync All (+ AI Melodies)" });
    const dismissBtn = screen.getByRole("button", { name: /dismiss/i });
    expect(syncBackingBtn).toBeEnabled();
    expect(syncAllBtn).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Re-sync Tracks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync Melodies (AI)" })).not.toBeInTheDocument();

    fireEvent.click(syncBackingBtn);
    expect(onResyncTracks).toHaveBeenCalledWith("backing_only");
    fireEvent.click(syncAllBtn);
    expect(onResyncTracks).toHaveBeenCalledWith("all");
    fireEvent.click(dismissBtn);
    expect(onDismissResyncBanner).toHaveBeenCalledTimes(1);

    // 3b. Missing API key disables Sync All (+ AI Melodies) with tooltip while Sync Backing stays enabled
    rerender(
      <ChannelRack
        {...makeProps({
          tracks: [backingChords, melodyExplicit],
          showResyncBanner: true,
          apiKeyConfigured: false,
          onResyncTracks,
          onDismissResyncBanner,
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Sync Backing" })).toBeEnabled();
    const disabledSyncAllBtn = screen.getByRole("button", { name: "Sync All (+ AI Melodies)" });
    expect(disabledSyncAllBtn).toBeDisabled();
    expect(disabledSyncAllBtn).toHaveAttribute(
      "title",
      "AI is not configured — melody re-sync unavailable",
    );

    // 4. Companion-clause prompt parity + Bass category fallback + resyncing busy state
    const companionBacking = makeTrack({
      id: "t-comp-chords",
      instrument_id: "electric_piano_1",
      prompt: "Over the 808 bass, warm Rhodes chords",
      role: null,
    });
    const companionAi = makeTrack({
      id: "t-comp-ai",
      instrument_id: "electric_piano_1",
      prompt: "Warm Rhodes leaving room for the bass",
      role: null,
    });
    const bassFallback = makeTrack({
      id: "t-bass-fallback",
      instrument_id: "electric_bass_finger",
      prompt: "Deep pocket",
      role: null,
    });

    rerender(
      <ChannelRack
        {...makeProps({
          tracks: [companionBacking, companionAi, bassFallback],
          showResyncBanner: true,
          isResyncingTracks: true,
          onResyncTracks,
          onDismissResyncBanner,
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Sync Backing" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sync All (+ AI Melodies)" })).toBeDisabled();
  });

  it("renders Roman numerals in bar cells, flags invalid chord symbols, and dims non-soloed tracks", () => {
    const soloedTrack = { ...TRACK_A, solo: true };
    const silencedTrack = { ...TRACK_B, solo: false };

    render(
      <ChannelRack
        {...makeProps({
          tracks: [soloedTrack, silencedTrack],
          chords: ["Am9", "Hmaj7", "Dm7 | G7", ""],
          activeChordMeta: {
            title: "Late Night",
            feeling: "Lush",
            progressionId: "p1",
            romanNumerals: ["i9", "VI7", "iv7", "V7"],
          },
        })}
      />,
    );

    expect(screen.getByText("i9")).toBeInTheDocument();
    expect(screen.getByText("V7")).toBeInTheDocument();

    const bar1 = screen.getByLabelText(/Bar 1/);
    const bar2 = screen.getByLabelText(/Bar 2/);
    const bar3 = screen.getByLabelText(/Bar 3/);
    const bar4 = screen.getByLabelText(/Bar 4/);
    expect(bar1).not.toHaveAttribute("aria-invalid");
    expect(bar1).not.toHaveAttribute("aria-describedby");
    expect(bar2).toHaveAttribute("aria-invalid", "true");
    expect(bar2).toHaveAttribute("aria-describedby", "chord-bar-2-error");
    expect(bar2).toHaveAttribute("title", 'Unrecognized chord symbol: "Hmaj7"');
    const bar2Error = document.getElementById("chord-bar-2-error");
    expect(bar2Error).toBeInTheDocument();
    expect(bar2Error).toHaveTextContent('Bar 2: Unrecognized chord symbol “Hmaj7”');
    expect(bar2Error?.parentElement).toHaveAttribute("aria-live", "polite");
    expect(bar3).not.toHaveAttribute("aria-invalid");
    expect(bar4).not.toHaveAttribute("aria-invalid");

    // Non-soloed track B should be dimmed
    expect(screen.getByLabelText("Mute Finger Bass")).toHaveAttribute("data-solo-dimmed", "true");
  });

  it("supports per-track bar locks, aligned LAYER BARS 3-state toggles, Unlock All, and Regen Unlocked gating", () => {
    const onSelect = vi.fn();
    const onEditNotes = vi.fn();
    const onToggleTrackBarLock = vi.fn();
    const onToggleAllTracksBarLock = vi.fn();
    const onClearAllTrackBarLocks = vi.fn();
    const onRegenerateUnlocked = vi.fn();

    const trackPartial: TrackData = {
      ...TRACK_A,
      id: "t-rhodes",
      name: "Warm Rhodes",
      role: "chords",
      bars: 4,
      locked_bars: [0],
    };
    const trackAi: TrackData = {
      ...TRACK_B,
      id: "t-lead",
      name: "Top Lead",
      instrument_id: "lead_2_sawtooth",
      role: "melody",
      bars: 8,
      locked_bars: [0, 1],
    };

    const { rerender } = render(
      <ChannelRack
        {...makeProps({
          displayBars: 8,
          tracks: [trackPartial, trackAi],
          onSelect,
          onEditNotes,
          onToggleTrackBarLock,
          onToggleAllTracksBarLock,
          onClearAllTrackBarLocks,
          onRegenerateUnlocked,
          apiKeyConfigured: true,
        })}
      />,
    );

    const trackStrip = screen.getByRole("region", { name: "Track bar locks" });
    expect(trackStrip).toHaveTextContent("3 locked");

    // 4-bar track in 8-bar rack renders locks only for real bars 1-4
    expect(screen.getByRole("button", { name: "Unlock Bar 1 of Warm Rhodes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Lock Bar 4 of Warm Rhodes" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Lock Bar 5 of Warm Rhodes" }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByTestId("locked-bar-tint-0")).toHaveLength(2);

    // Clicking or double-clicking a bar lock does not select row or open Piano Roll
    const lockBar2 = screen.getByRole("button", { name: "Lock Bar 2 of Warm Rhodes" });
    fireEvent.click(lockBar2);
    fireEvent.doubleClick(lockBar2);
    expect(onToggleTrackBarLock).toHaveBeenCalledWith("t-rhodes", 1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onEditNotes).not.toHaveBeenCalled();

    // Aligned all-track bar toggles show all ("true"), mixed ("mixed"), and none ("false")
    const allBar1 = screen.getByRole("button", { name: "Unlock Bar 1 on all tracks" });
    const mixedBar2 = screen.getByRole("button", { name: "Lock Bar 2 on all tracks" });
    const noneBar3 = screen.getByRole("button", { name: "Lock Bar 3 on all tracks" });
    expect(allBar1).toHaveAttribute("aria-pressed", "true");
    expect(mixedBar2).toHaveAttribute("aria-pressed", "mixed");
    expect(noneBar3).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(mixedBar2);
    expect(onToggleAllTracksBarLock).toHaveBeenCalledWith(1);

    // Partial locks + unlocked bars -> Regen Unlocked & Unlock All enabled
    const regenBtn = screen.getByRole("button", { name: "Regen Unlocked bars" });
    const unlockAllBtn = screen.getByRole("button", { name: "Unlock all track bars" });
    expect(regenBtn).toBeEnabled();
    expect(unlockAllBtn).toBeEnabled();
    expect(screen.getByRole("button", { name: "Regenerate Warm Rhodes" })).toHaveAttribute(
      "title",
      "Regenerate unlocked bars",
    );

    fireEvent.click(regenBtn);
    expect(onRegenerateUnlocked).toHaveBeenCalledTimes(1);
    fireEvent.click(unlockAllBtn);
    expect(onClearAllTrackBarLocks).toHaveBeenCalledTimes(1);

    // 0 locked bars disables Regen Unlocked & Unlock All
    rerender(
      <ChannelRack
        {...makeProps({
          displayBars: 4,
          tracks: [{ ...trackPartial, locked_bars: [] }],
          onToggleTrackBarLock,
          onToggleAllTracksBarLock,
          onClearAllTrackBarLocks,
          onRegenerateUnlocked,
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Regen Unlocked bars" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Unlock all track bars" })).toBeDisabled();

    // All bars locked disables both Regen Unlocked and single-track Regenerate
    rerender(
      <ChannelRack
        {...makeProps({
          displayBars: 4,
          tracks: [{ ...trackPartial, locked_bars: [0, 1, 2, 3] }],
          onToggleTrackBarLock,
          onToggleAllTracksBarLock,
          onClearAllTrackBarLocks,
          onRegenerateUnlocked,
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Regen Unlocked bars" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Regenerate Warm Rhodes" })).toBeDisabled();

    // Missing API key disables Regen Unlocked when unlocked AI tracks exist, stays enabled for symbolic-only unlocked
    rerender(
      <ChannelRack
        {...makeProps({
          displayBars: 8,
          tracks: [trackPartial, trackAi],
          apiKeyConfigured: false,
          onToggleTrackBarLock,
          onToggleAllTracksBarLock,
          onClearAllTrackBarLocks,
          onRegenerateUnlocked,
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Regen Unlocked bars" })).toBeDisabled();
  });

  it("stacks CHORDS header below md, pads bar labels from icons, and reflows LAYER BARS below lg", () => {
    render(
      <ChannelRack
        {...makeProps({
          chords: ["Abm9", "Db9", "Gb9", "Abm9"],
          activeChordMeta: {
            title: "Velvet Rhodes Pocket",
            feeling: "Warm",
            progressionId: "p1",
            romanNumerals: ["i9", "IV9", "bVII9", "i9"],
          },
          onToggleAllTracksBarLock: vi.fn(),
          onRegenerateUnlocked: vi.fn(),
          onClearAllTrackBarLocks: vi.fn(),
        })}
      />,
    );

    const chordsHeader = screen.getByText("CHORDS").parentElement?.parentElement;
    expect(chordsHeader).toHaveClass("w-full", "md:w-[9.375rem]");
    expect(chordsHeader?.parentElement).toHaveClass("flex-col", "md:flex-row");

    const bar1LabelRow = screen.getByText("Bar 1").parentElement;
    expect(bar1LabelRow).toHaveClass("min-w-0", "truncate");
    expect(bar1LabelRow?.parentElement).toHaveClass("justify-between", "overflow-hidden");

    const trackStrip = screen.getByRole("region", { name: "Track bar locks" });
    expect(trackStrip).toHaveClass("flex-wrap", "lg:flex-nowrap");

    const bar1Lock = screen.getByRole("button", { name: "Lock Bar 1 on all tracks" });
    expect(bar1Lock.parentElement).toHaveClass("order-3", "w-full", "lg:order-2", "lg:flex-1");
  });

  it("renders 24px native chord bar controls and aligns TRACK BARS columns with 21rem/23rem left and 18.125rem right widths", () => {
    render(
      <ChannelRack
        {...makeProps({
          chords: ["Am9", "Fmaj9", "Cmaj9", "Gmaj9"],
          tracks: [TRACK_A],
          onToggleAllTracksBarLock: vi.fn(),
        })}
      />,
    );

    const lockBtn = screen.getByRole("button", { name: "Lock bar 1" });
    const altBtn = screen.getByRole("button", { name: "Alternatives for bar 1" });
    expect(lockBtn.tagName).toBe("BUTTON");
    expect(altBtn.tagName).toBe("BUTTON");
    expect(lockBtn).toHaveClass("h-6", "w-6");
    expect(altBtn).toHaveClass("h-6", "w-6");

    const trackStrip = screen.getByRole("region", { name: "Track bar locks" });
    expect(trackStrip.firstElementChild).toHaveClass("lg:w-[21rem]", "xl:w-[23rem]");
    expect(trackStrip.lastElementChild).toHaveClass("lg:w-[18.125rem]");
  });

  it("supports button, keyboard, and drag-and-drop track reordering with focus preservation, live announcements, and MIDI drop isolation", () => {
    const TRACK_C = makeTrack({
      id: "track-3",
      name: "Synth Lead",
      instrument_id: "lead_2_sawtooth",
    });
    const announce = vi.fn();
    const onDropMidiFile = vi.fn();

    function ReorderHarness() {
      const [tracks, setTracks] = useState([TRACK_A, TRACK_B, TRACK_C]);
      const handleReorder = (fromIndex: number, toIndex: number) => {
        setTracks((prev) => {
          const next = [...prev];
          const [moved] = next.splice(fromIndex, 1);
          if (!moved) return prev;
          next.splice(toIndex, 0, moved);
          return next;
        });
      };
      return (
        <LiveAnnouncerContext.Provider value={announce}>
          <ChannelRack
            {...makeProps({
              tracks,
              onReorderTracks: handleReorder,
              onDropMidiFile,
            })}
          />
        </LiveAnnouncerContext.Provider>
      );
    }

    const { container } = render(<ReorderHarness />);
    const getOrder = () =>
      Array.from(container.querySelectorAll<HTMLElement>("[data-track-id]")).map((el) =>
        el.getAttribute("data-track-id"),
      );

    expect(getOrder()).toEqual(["track-1", "track-2", "track-3"]);

    // 1. Move Up button on middle track moves it to top and shifts focus to its drag handle (since Move Up becomes disabled)
    const moveBassUp = screen.getByRole("button", { name: "Move Finger Bass up" });
    moveBassUp.focus();
    fireEvent.click(moveBassUp);
    expect(getOrder()).toEqual(["track-2", "track-1", "track-3"]);
    expect(announce).toHaveBeenLastCalledWith("Moved Finger Bass to position 1 of 3");
    expect(
      screen.getByRole("button", { name: "Reorder Finger Bass, position 1 of 3" }),
    ).toHaveFocus();

    // 2. Keyboard ArrowDown on the focused drag handle moves it back down and keeps focus on the handle
    const bassHandle = screen.getByRole("button", { name: "Reorder Finger Bass, position 1 of 3" });
    fireEvent.keyDown(bassHandle, { key: "ArrowDown" });
    expect(getOrder()).toEqual(["track-1", "track-2", "track-3"]);
    expect(announce).toHaveBeenLastCalledWith("Moved Finger Bass to position 2 of 3");
    expect(
      screen.getByRole("button", { name: "Reorder Finger Bass, position 2 of 3" }),
    ).toHaveFocus();

    // 3. Drag-and-drop track-3 above track-1 shows drop indicator and does not trigger MIDI file drop
    const leadHandle = screen.getByRole("button", { name: "Reorder Synth Lead, position 3 of 3" });
    const firstRow = container.querySelector<HTMLElement>('[data-track-id="track-1"]')!;
    const dragData: Record<string, string> = {};
    const trackDataTransfer = {
      effectAllowed: "none",
      dropEffect: "none",
      types: [TRACK_DRAG_MIME],
      files: [],
      setData: (type: string, value: string) => {
        dragData[type] = value;
      },
      getData: (type: string) => dragData[type] ?? "",
    };

    fireEvent.dragStart(leadHandle, { dataTransfer: trackDataTransfer });
    fireEvent.dragOver(firstRow, { dataTransfer: trackDataTransfer });
    expect(screen.getByTestId("track-drop-indicator")).toBeInTheDocument();

    fireEvent.drop(firstRow, { dataTransfer: trackDataTransfer });
    expect(getOrder()).toEqual(["track-3", "track-1", "track-2"]);
    expect(screen.queryByTestId("track-drop-indicator")).not.toBeInTheDocument();
    expect(announce).toHaveBeenLastCalledWith("Moved Synth Lead to position 1 of 3");
    expect(onDropMidiFile).not.toHaveBeenCalled();

    // 4. MIDI file drop on a track row still bubbles through to onDropMidiFile
    const midiFile = new File([new Uint8Array([77, 84, 104, 100])], "idea.mid", {
      type: "audio/midi",
    });
    const fileDataTransfer = {
      types: ["Files"],
      files: [midiFile],
      dropEffect: "none",
      getData: () => "",
    };
    fireEvent.dragOver(firstRow, { dataTransfer: fileDataTransfer });
    expect(screen.queryByTestId("track-drop-indicator")).not.toBeInTheDocument();
    fireEvent.drop(firstRow, { dataTransfer: fileDataTransfer });
    expect(onDropMidiFile).toHaveBeenCalledWith(midiFile);
  });

  it("announces starter groove generation in both empty and populated rack states without duplicating instant layer announcements", () => {
    const emptyProps = makeProps({ tracks: [], isGeneratingStarter: false, isComposingInstant: false });
    const { rerender } = render(
      <LiveAnnouncerProvider>
        <ChannelRack {...emptyProps} />
      </LiveAnnouncerProvider>,
    );

    const announcer = screen.getByTestId("app-live-announcer");
    expect(announcer).toHaveTextContent("");

    // Empty rack: announces starter groove generation
    rerender(
      <LiveAnnouncerProvider>
        <ChannelRack {...emptyProps} isGeneratingStarter />
      </LiveAnnouncerProvider>,
    );
    expect(
      screen.getAllByRole("status").some((node) => node.textContent === "Generating starter groove…"),
    ).toBe(true);

    // Populated rack (e.g. Toolbar regenerate): also announces starter groove generation
    rerender(
      <LiveAnnouncerProvider>
        <ChannelRack {...makeProps({ tracks: [TRACK_A], isGeneratingStarter: false })} />
      </LiveAnnouncerProvider>,
    );
    rerender(
      <LiveAnnouncerProvider>
        <ChannelRack {...makeProps({ tracks: [TRACK_A], isGeneratingStarter: true })} />
      </LiveAnnouncerProvider>,
    );
    expect(
      screen.getAllByRole("status").some((node) => node.textContent === "Generating starter groove…"),
    ).toBe(true);

    // Does not emit a duplicate announcement for isComposingInstant (owned by ComposerDock)
    rerender(
      <LiveAnnouncerProvider>
        <ChannelRack {...emptyProps} isGeneratingStarter={false} isComposingInstant />
      </LiveAnnouncerProvider>,
    );
    expect(announcer).not.toHaveTextContent("Composing instant layer…");
  });

  it("keeps focus on starter hub buttons and blocks duplicate clicks while busy", () => {
    const onSelectGenre = vi.fn();
    const onComposeInstant = vi.fn();
    const genres = [
      {
        id: "lofi_neosoul",
        label: "Lo-Fi / Neo-Soul",
        description: "Warm 9ths",
        bpm_range: [72, 96] as [number, number],
        default_bpm: 84,
        recommended_modes: ["minor" as const],
        default_swing: 0.35,
        default_swing_grid: "16th" as const,
        default_humanize: 0.018,
      },
    ];
    const baseProps = makeProps({
      tracks: [],
      genres,
      onSelectGenre,
      onComposeInstant,
    });

    const { rerender } = render(
      <LiveAnnouncerProvider>
        <ChannelRack {...baseProps} />
      </LiveAnnouncerProvider>,
    );

    const genreCard = screen.getByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" });
    genreCard.focus();
    expect(genreCard).toHaveFocus();
    fireEvent.click(genreCard);
    expect(onSelectGenre).toHaveBeenCalledTimes(1);

    rerender(
      <LiveAnnouncerProvider>
        <ChannelRack {...baseProps} isGeneratingStarter />
      </LiveAnnouncerProvider>,
    );
    expect(genreCard).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    expect(genreCard).toHaveAttribute("aria-disabled", "true");
    expect(genreCard).toHaveAttribute("aria-busy", "true");
    fireEvent.click(genreCard);
    expect(onSelectGenre).toHaveBeenCalledTimes(1);

    rerender(
      <LiveAnnouncerProvider>
        <ChannelRack {...baseProps} isGeneratingStarter={false} />
      </LiveAnnouncerProvider>,
    );

    const chordsBtn = screen.getByRole("button", { name: "Chords" });
    chordsBtn.focus();
    expect(chordsBtn).toHaveFocus();
    fireEvent.click(chordsBtn);
    expect(onComposeInstant).toHaveBeenCalledTimes(1);

    rerender(
      <LiveAnnouncerProvider>
        <ChannelRack {...baseProps} isComposingInstant />
      </LiveAnnouncerProvider>,
    );
    expect(chordsBtn).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    expect(chordsBtn).toHaveAttribute("aria-disabled", "true");
    expect(chordsBtn).toHaveAttribute("aria-busy", "true");
    fireEvent.click(chordsBtn);
    expect(onComposeInstant).toHaveBeenCalledTimes(1);
  });

  it("renders 6 fixed-height genre skeleton cards while configStatus is loading and genres are empty", () => {
    const genres = [
      {
        id: "lofi_neosoul",
        label: "Lo-Fi / Neo-Soul",
        description: "Warm 9ths",
        bpm_range: [72, 96] as [number, number],
        default_bpm: 84,
        recommended_modes: ["minor" as const],
        default_swing: 0.35,
        default_swing_grid: "16th" as const,
        default_humanize: 0.018,
      },
    ];
    const baseProps = makeProps({
      tracks: [],
      genres: [],
      configStatus: "loading",
    });

    const { rerender } = render(<ChannelRack {...baseProps} />);

    const skeletonGrid = screen.getByTestId("starter-genre-skeletons");
    expect(skeletonGrid).toHaveAttribute("aria-busy", "true");
    expect(skeletonGrid).toHaveAttribute("aria-label", "Loading genre starter packs");
    const skeletonCards = screen.getAllByTestId("starter-genre-skeleton-card");
    expect(skeletonCards).toHaveLength(6);
    for (const card of skeletonCards) {
      expect(card).toHaveClass("h-[62px]");
    }

    // Error state with empty genres does not stay stuck on loading skeletons
    rerender(<ChannelRack {...baseProps} configStatus="error" genres={[]} />);
    expect(screen.queryByTestId("starter-genre-skeletons")).not.toBeInTheDocument();

    // Ready state replaces skeletons with real fixed-height genre cards
    rerender(<ChannelRack {...baseProps} configStatus="ready" genres={genres} />);
    expect(screen.queryByTestId("starter-genre-skeletons")).not.toBeInTheDocument();
    const genreCard = screen.getByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" });
    expect(genreCard).toHaveClass("h-[62px]");
  });

  it("highlights and spins only the active Starter Hub genre card or instant button while dimming siblings", () => {
    const genres = [
      {
        id: "lofi_neosoul",
        label: "Lo-Fi / Neo-Soul",
        description: "Warm 9ths",
        bpm_range: [72, 96] as [number, number],
        default_bpm: 84,
        recommended_modes: ["minor" as const],
        default_swing: 0.35,
        default_swing_grid: "16th" as const,
        default_humanize: 0.018,
      },
      {
        id: "deep_house",
        label: "Deep House",
        description: "Club chords",
        bpm_range: [118, 126] as [number, number],
        default_bpm: 122,
        recommended_modes: ["minor" as const],
        default_swing: 0.18,
        default_swing_grid: "16th" as const,
        default_humanize: 0.01,
      },
    ];
    const baseProps = makeProps({
      tracks: [],
      genres,
      configStatus: "ready",
    });

    const { rerender } = render(
      <ChannelRack
        {...baseProps}
        isGeneratingStarter
        activeStarterGenreId="lofi_neosoul"
      />,
    );

    const activeGenreCard = screen.getByRole("button", {
      name: /Lo-Fi \/ Neo-Soul · 84 BPM/i,
    });
    const siblingGenreCard = screen.getByRole("button", {
      name: "Deep House · 122 BPM",
    });
    const chordsBtn = screen.getByRole("button", { name: "Chords" });

    expect(activeGenreCard).toHaveAttribute("aria-busy", "true");
    expect(activeGenreCard).toHaveAttribute("aria-disabled", "true");
    expect(activeGenreCard).toHaveClass("border-[var(--mc-orange)]");
    expect(activeGenreCard).not.toHaveClass("aria-disabled:opacity-50");
    expect(activeGenreCard).toHaveTextContent("Generating…");
    expect(screen.getByTestId("starter-genre-spinner")).toHaveClass("motion-safe:animate-spin");

    expect(siblingGenreCard).toHaveAttribute("aria-disabled", "true");
    expect(siblingGenreCard).not.toHaveAttribute("aria-busy");
    expect(siblingGenreCard).toHaveClass("aria-disabled:opacity-50");
    expect(chordsBtn).toHaveAttribute("aria-disabled", "true");
    expect(chordsBtn).not.toHaveAttribute("aria-busy");

    // Active instant role button
    rerender(
      <ChannelRack
        {...baseProps}
        isGeneratingStarter={false}
        activeStarterGenreId={null}
        isComposingInstant
        activeInstantRole="chords"
      />,
    );

    const activeChordsBtn = screen.getByRole("button", { name: "Chords…" });
    const siblingPadBtn = screen.getByRole("button", { name: "Pad" });
    const idleLofiCard = screen.getByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" });

    expect(activeChordsBtn).toHaveAttribute("aria-busy", "true");
    expect(activeChordsBtn).toHaveAttribute("aria-disabled", "true");
    expect(activeChordsBtn).toHaveClass("border-[var(--mc-orange)]");
    expect(activeChordsBtn).not.toHaveClass("aria-disabled:opacity-50");
    expect(screen.getByTestId("starter-instant-spinner")).toHaveClass("motion-safe:animate-spin");

    expect(siblingPadBtn).toHaveAttribute("aria-disabled", "true");
    expect(siblingPadBtn).not.toHaveAttribute("aria-busy");
    expect(siblingPadBtn).toHaveClass("aria-disabled:opacity-50");
    expect(idleLofiCard).toHaveAttribute("aria-disabled", "true");
    expect(idleLofiCard).not.toHaveAttribute("aria-busy");
  });
});
