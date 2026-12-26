import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { ChannelRack } from "./components/ChannelRack";
import { ComposerDock, type ComposerDockProps } from "./components/ComposerDock";
import { PianoRoll } from "./components/PianoRoll";
import { Toolbar } from "./components/Toolbar";
import * as composerDockReferences from "./components/composerDockReferences";
import { STORAGE_KEY } from "./state/useLoopStore";
import { GENERATED_TRACK, setupDefaultAppSpies } from "./test/appTestHarness";
import { MOCK_INSTRUMENTS, makeSettings } from "./test/fixtures";
import type { GenreOption, ReferenceClip } from "./types/music";

const REACT_MEMO_TYPE = vi.hoisted(() => Symbol.for("react.memo"));

interface MemoComponentLike {
  $$typeof?: symbol;
  type?: (...args: unknown[]) => unknown;
  compare?: unknown;
}

const renderCounts = vi.hoisted(() => ({
  toolbar: 0,
  channelRack: 0,
  composerDock: 0,
}));

const capturedToast = vi.hoisted(() => ({
  showToast: null as ((text: string) => void) | null,
  dismissToast: null as (() => void) | null,
}));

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

vi.mock("./state/useToast", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./state/useToast")>();
  return {
    ...actual,
    useToast: () => {
      const api = actual.useToast();
      capturedToast.showToast = api.showToast;
      capturedToast.dismissToast = api.dismissToast;
      return api;
    },
  };
});

vi.mock("./components/Toolbar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./components/Toolbar")>();
  const memoComponent = actual.Toolbar as unknown as MemoComponentLike;
  const originalType = memoComponent.type;
  if (memoComponent.$$typeof !== REACT_MEMO_TYPE || typeof originalType !== "function") {
    return actual;
  }
  return {
    ...actual,
    Toolbar: {
      ...memoComponent,
      type: (...args: unknown[]) => {
        renderCounts.toolbar += 1;
        return originalType(...args);
      },
    },
  };
});

vi.mock("./components/ChannelRack", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./components/ChannelRack")>();
  const memoComponent = actual.ChannelRack as unknown as MemoComponentLike;
  const originalType = memoComponent.type;
  if (memoComponent.$$typeof !== REACT_MEMO_TYPE || typeof originalType !== "function") {
    return actual;
  }
  return {
    ...actual,
    ChannelRack: {
      ...memoComponent,
      type: (...args: unknown[]) => {
        renderCounts.channelRack += 1;
        return originalType(...args);
      },
    },
  };
});

vi.mock("./components/ComposerDock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./components/ComposerDock")>();
  const memoComponent = actual.ComposerDock as unknown as MemoComponentLike;
  const originalType = memoComponent.type;
  if (memoComponent.$$typeof !== REACT_MEMO_TYPE || typeof originalType !== "function") {
    return actual;
  }
  return {
    ...actual,
    ComposerDock: {
      ...memoComponent,
      type: (...args: unknown[]) => {
        renderCounts.composerDock += 1;
        return originalType(...args);
      },
    },
  };
});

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

describe("Studio panel memoization", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
    renderCounts.toolbar = 0;
    renderCounts.channelRack = 0;
    renderCounts.composerDock = 0;
    capturedToast.showToast = null;
    capturedToast.dismissToast = null;
    engineMocks.liveNoteOn.mockClear();
    engineMocks.liveNoteOff.mockClear();
    engineMocks.stopAllLiveNotes.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exports PianoRoll, Toolbar, ChannelRack, and ComposerDock wrapped in React.memo with default shallow comparison", () => {
    for (const component of [PianoRoll, Toolbar, ChannelRack, ComposerDock]) {
      const memoComponent = component as unknown as MemoComponentLike;
      expect(memoComponent.$$typeof).toBe(REACT_MEMO_TYPE);
      expect(memoComponent.compare).toBeNull();
    }
  });

  it("skips re-rendering Toolbar, ChannelRack, and ComposerDock on activeLivePitches and toast changes", async () => {
    seedWorkspaceWithTrack();
    render(<App />);
    await screen.findByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` });

    // Open PianoRoll and enable QWERTY musical typing
    fireEvent.click(screen.getByRole("button", { name: `Edit notes for ${GENERATED_TRACK.name}` }));
    await screen.findByRole("region", { name: `Piano Roll for ${GENERATED_TRACK.name}` });
    fireEvent.click(screen.getByRole("button", { name: "Keys, musical typing" }));

    // Snapshot render counts after initial mount + opening PianoRoll + enabling typing
    const baseline = { ...renderCounts };
    expect(baseline.toolbar).toBeGreaterThan(0);
    expect(baseline.channelRack).toBeGreaterThan(0);
    expect(baseline.composerDock).toBeGreaterThan(0);

    // Trigger activeLivePitches note-on and note-off events
    fireEvent.keyDown(window, { code: "KeyA", key: "a" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Audition C4" })).toHaveAttribute(
        "data-live-active",
        "true",
      ),
    );
    fireEvent.keyUp(window, { code: "KeyA", key: "a" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Audition C4" })).toHaveAttribute(
        "data-live-active",
        "false",
      ),
    );

    expect(renderCounts).toEqual(baseline);

    // Trigger toast show and dismiss state updates in App
    expect(capturedToast.showToast).not.toBeNull();
    expect(capturedToast.dismissToast).not.toBeNull();

    act(() => {
      capturedToast.showToast!("Saved arrangement");
    });
    expect(screen.getByText("Saved arrangement")).toBeInTheDocument();
    expect(renderCounts).toEqual(baseline);

    act(() => {
      capturedToast.dismissToast!();
    });
    expect(screen.queryByText("Saved arrangement")).not.toBeInTheDocument();
    expect(renderCounts).toEqual(baseline);
  });

  it("does not re-run groupBuiltinReferences or resolveDisplayReferenceId while typing prompts in ComposerDock", () => {
    const genres: GenreOption[] = [
      {
        id: "lofi_neosoul",
        label: "Lo-fi / Neo-Soul",
        description: "",
        bpm_range: [72, 92],
        default_bpm: 84,
        recommended_modes: ["minor"],
        default_swing: 20,
        default_swing_grid: "16th",
        default_humanize: 15,
      },
      {
        id: "deep_house",
        label: "Deep House",
        description: "",
        bpm_range: [118, 126],
        default_bpm: 122,
        recommended_modes: ["minor"],
        default_swing: 10,
        default_swing_grid: "16th",
        default_humanize: 8,
      },
      {
        id: "jazz_swing",
        label: "Jazz Swing",
        description: "",
        bpm_range: [110, 150],
        default_bpm: 130,
        recommended_modes: ["major"],
        default_swing: 50,
        default_swing_grid: "8th",
        default_humanize: 20,
      },
    ];
    const references: ReferenceClip[] = [
      {
        id: "upload-1",
        name: "My Uploaded Clip",
        genre_id: "lofi_neosoul",
        key_root: "C",
        note_count: 12,
        source: "upload",
      },
      ...Array.from({ length: 52 }, (_, index) => ({
        id: `builtin-clip-${index}`,
        name: `Built-in Clip ${index}`,
        genre_id: genres[index % genres.length]!.id,
        key_root: "C",
        note_count: 16,
        source: "builtin" as const,
      })),
    ];

    const groupSpy = vi.spyOn(composerDockReferences, "groupBuiltinReferences");
    const resolveSpy = vi.spyOn(composerDockReferences, "resolveDisplayReferenceId");

    const props: ComposerDockProps = {
      loopBars: 4,
      instruments: MOCK_INSTRUMENTS,
      references,
      genres,
      selectedReferenceId: "auto",
      selectedTrack: null,
      isGenerating: false,
      isUploadingRef: false,
      isRefiningSelected: false,
      onSelectReferenceId: vi.fn(),
      onUploadReference: vi.fn(async () => {}),
      onGenerate: vi.fn(async () => {}),
      onRefine: vi.fn(async () => true),
      onClearSelection: vi.fn(),
    };

    const { rerender } = render(<ComposerDock {...props} />);
    expect(groupSpy).toHaveBeenCalledTimes(1);
    expect(resolveSpy).toHaveBeenCalledTimes(1);

    // Type a 50-character prompt one character at a time in Add Track mode
    const promptInput = screen.getByLabelText("Track Prompt");
    const promptText = "Warm lush neo-soul chords with syncopated pocket!!";
    expect(promptText).toHaveLength(50);

    for (let i = 1; i <= promptText.length; i += 1) {
      fireEvent.change(promptInput, { target: { value: promptText.slice(0, i) } });
    }

    expect(groupSpy).toHaveBeenCalledTimes(1);
    expect(resolveSpy).toHaveBeenCalledTimes(1);

    // Updating selectedReferenceId recomputes displayReferenceId but not builtinReferenceGroups
    rerender(<ComposerDock {...props} selectedReferenceId="builtin-clip-0" />);
    expect(groupSpy).toHaveBeenCalledTimes(1);
    expect(resolveSpy).toHaveBeenCalledTimes(2);

    // Updating references recomputes both
    const nextReferences = [...references];
    rerender(
      <ComposerDock
        {...props}
        references={nextReferences}
        selectedReferenceId="builtin-clip-0"
      />,
    );
    expect(groupSpy).toHaveBeenCalledTimes(2);
    expect(resolveSpy).toHaveBeenCalledTimes(3);
  });
});
