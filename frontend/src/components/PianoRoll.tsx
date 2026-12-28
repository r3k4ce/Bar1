import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  FoldVertical,
  Keyboard,
  Layers,
  Link2,
  Loader2,
  Lock,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  Music,
  Pencil,
  Plus,
  Redo2,
  Scissors,
  SlidersVertical,
  Sparkles,
  Undo2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  formatPlayheadTransform,
  usePlayheadTransform,
  type PlayheadStore,
} from "../audio/playheadStore";
import { barsToBeats, wrapBeat } from "../audio/scheduler";
import { getLockedBarState } from "../music/barLocks";
import { expandChordChart } from "../music/chords";
import {
  type NoteClipboard,
  addNoteAt,
  applyVelocityRampSegment,
  computePitchRange,
  copySelectedNotes,
  deleteSelectedNotes,
  duplicateSelectedNotes,
  findNotesByMidi,
  findNotesInMarquee,
  getTrackAccentColor,
  humanizeNotes,
  joinSelectedNotes,
  moveSelectedNotes,
  notesEqual,
  nudgeSelectedNotes,
  pasteClipboardNotes,
  resizeSelectedNotes,
  resizeSelectedNotesStart,
  resolveResizeStartBeat,
  setNoteVelocities,
  setSelectedNotesVelocity,
  splitNotesAtBeat,
  togglePitchRowSelection,
  transposeSelectedNotes,
} from "../music/pianoRollOps";
import { midiToPitch } from "../music/pitch";
import { useAnnounceOnChange } from "../state/useLiveAnnouncer";
import {
  COLLISION_EPSILON,
  FINE_NUDGE_BEATS,
  MIN_DURATION_BEATS,
  QUANTIZE_GRIDS,
  type QuantizeGrid,
  deduplicateAndSortNotes,
  getGridStepBeats,
  notesMatchPosition,
  quantizeNotes,
  roundBeat,
  snapBeatToGrid,
} from "../music/quantize";
import {
  getScalePitchClasses,
  isBlackKey,
  rootToPitchClass,
  snapMidiToScale,
  stepMidiInScale,
} from "../music/scales";
import { getTrackBusyLabel, type TrackBusyMode } from "../music/trackRoles";
import {
  formatShortcutBinding,
  getEffectiveBinding,
  hasRequiredModifier,
  isCharacterShortcutActive,
  matchesShortcutBinding,
  useShortcutPreferences,
} from "../state/shortcutPreferences";
import type { InstrumentOption, KeyMode, NoteEvent, TrackData } from "../types/music";
import { isEditableEventTarget, isInteractiveEventTarget } from "../utils/dom";
import { ButtonLabel } from "./ButtonLabel";
import { IconButton } from "./IconButton";
import { StudioSelect } from "./StudioSelect";

export interface PianoRollProps {
  track: TrackData;
  tracks: readonly TrackData[];
  trackIndex: number;
  instrument?: InstrumentOption;
  instrumentById(id: string): InstrumentOption | undefined;
  keyRoot: string;
  keyMode: KeyMode;
  chords?: readonly string[];
  canUndo: boolean;
  canRedo?: boolean;
  isBusy: boolean;
  busyMode?: TrackBusyMode;
  isPlaying: boolean;
  currentBeat?: number;
  playheadStore?: PlayheadStore;
  isExpanded: boolean;
  isDialogOpen: boolean;
  clipboard?: NoteClipboard | null;
  onCopyClipboard?: (clipboard: NoteClipboard | null) => void;
  musicalTypingEnabled?: boolean;
  typingOctave?: number;
  isRecordArmed?: boolean;
  isRecording?: boolean;
  activeLivePitches?: ReadonlySet<number>;
  recordedPreviewNotes?: readonly NoteEvent[];
  quantizeGrid?: QuantizeGrid;
  snapEnabled?: boolean;
  onChangeQuantizeGrid?(grid: QuantizeGrid): void;
  onToggleSnapEnabled?(): void;
  onToggleMusicalTyping?(): void;
  onToggleRecordArm?(): void;
  onCommitNotes(trackId: string, notes: NoteEvent[]): void;
  onUndo(trackId: string): void;
  onRedo?(): void;
  onPreviewNote(instrumentId: string, midi: number, velocity?: number): void;
  onSelectEditTrack(trackId: string): void;
  onSeekToBeat?(beat: number): void;
  onToggleBarLock?: (trackId: string, barIndex: number) => void;
  onToggleExpanded(): void;
  onClose(): void;
}

interface MarqueeRect {
  startBeat: number;
  startMidi: number;
  currentBeat: number;
  currentMidi: number;
}

const DEFAULT_ROW_HEIGHT = 24;
const MIN_ROW_HEIGHT = 14;
const MAX_ROW_HEIGHT = 40;
const ROW_HEIGHT_STEP = 4;
const DEFAULT_HORIZONTAL_ZOOM = 1;
const MIN_HORIZONTAL_ZOOM = 1;
const MAX_HORIZONTAL_ZOOM = 4;
const HORIZONTAL_ZOOM_STEP = 0.5;
const MIN_TIMELINE_WIDTH_PX = 640;
const PIANO_KEY_COLUMN_WIDTH_PX = 48;
const RULER_HEIGHT_PX = 24;
const VELOCITY_LANE_COMPACT_HEIGHT = 72;
const VELOCITY_LANE_EXPANDED_HEIGHT = 96;

function clientYToVelocity(clientY: number, rect: DOMRect): number {
  const height = rect.height > 0 ? rect.height : VELOCITY_LANE_COMPACT_HEIGHT;
  const relY = Math.max(0, Math.min(height, clientY - rect.top));
  const ratio = 1 - relY / height;
  return Math.max(1, Math.min(127, Math.round(1 + ratio * 126)));
}

function clientXToBeat(clientX: number, rect: DOMRect, trackBeats: number): number {
  const width = rect.width > 0 ? rect.width : 1;
  const relX = Math.max(0, Math.min(width, clientX - rect.left));
  return (relX / width) * trackBeats;
}

function clientXToRulerBeat(
  clientX: number,
  rect: DOMRect,
  trackBeats: number,
  snapEnabled: boolean,
  stepBeats: number,
): number {
  const rawBeat = clientXToBeat(clientX, rect, trackBeats);
  if (snapEnabled) {
    return snapBeatToGrid(rawBeat, stepBeats, trackBeats);
  }
  const maxFreeBeat = Math.max(0, roundBeat(trackBeats - COLLISION_EPSILON));
  return roundBeat(Math.max(0, Math.min(maxFreeBeat, rawBeat)));
}

function formatBeatValue(beat: number): string {
  return String(roundBeat(beat));
}

function formatNoteAriaLabel(note: NoteEvent): string {
  return `${note.pitch}, beat ${formatBeatValue(note.start_beat)}, duration ${formatBeatValue(note.duration_beats)} beats, velocity ${note.velocity}`;
}

function clientToGridCoords(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  trackBeats: number,
  midiRows: readonly number[],
  rowHeight = DEFAULT_ROW_HEIGHT,
): { beat: number; midi: number } {
  const rowCount = Math.max(1, midiRows.length);
  const width = rect.width > 0 ? rect.width : 1;
  const height = rect.height > 0 ? rect.height : rowCount * rowHeight;
  const relX = Math.max(0, Math.min(width, clientX - rect.left));
  const relY = Math.max(0, Math.min(height - 1, clientY - rect.top));
  const beat = (relX / width) * trackBeats;
  const rowIndex = Math.max(0, Math.min(rowCount - 1, Math.floor((relY / height) * rowCount)));
  return { beat, midi: midiRows[rowIndex] ?? 60 };
}

function findClosestRowIndex(
  midi: number,
  midiRows: readonly number[],
  midiToRowIndex: ReadonlyMap<number, number>,
): number {
  const exact = midiToRowIndex.get(midi);
  if (exact !== undefined) {
    return exact;
  }
  if (midiRows.length === 0) {
    return 0;
  }
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < midiRows.length; i += 1) {
    const dist = Math.abs(midiRows[i]! - midi);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function remapSelectionToFinalized(
  preFinalNotes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  finalizedNotes: readonly NoteEvent[],
): Set<number> {
  const next = new Set<number>();
  for (const idx of selectedIndices) {
    const target = preFinalNotes[idx];
    if (!target) {
      continue;
    }
    const matchIdx = finalizedNotes.findIndex(
      (candidate, cIdx) =>
        !next.has(cIdx) &&
        candidate.midi === target.midi &&
        Math.abs(candidate.start_beat - target.start_beat) < 1e-4,
    );
    if (matchIdx >= 0) {
      next.add(matchIdx);
    }
  }
  return next;
}

function setsEqual(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const value of a) {
    if (!b.has(value)) {
      return false;
    }
  }
  return true;
}

function renderVerticalBeatGrid(options: {
  subdivisionCount: number;
  stepBeats: number;
  trackBeats: number;
  barBorderClass: string;
  beatBorderClass: string;
  subdivisionBorderClass: string;
  keyPrefix?: string;
  ariaHidden?: boolean;
}) {
  const {
    subdivisionCount,
    stepBeats,
    trackBeats,
    barBorderClass,
    beatBorderClass,
    subdivisionBorderClass,
    keyPrefix = "",
    ariaHidden,
  } = options;
  return Array.from({ length: subdivisionCount }, (_, idx) => {
    const beat = idx * stepBeats;
    const leftPct = (beat / trackBeats) * 100;
    const isBar = Math.abs(beat % 4) < 1e-4;
    const isBeat = Math.abs(beat % 1) < 1e-4;
    return (
      <div
        key={`${keyPrefix}${idx}`}
        aria-hidden={ariaHidden ? "true" : undefined}
        style={{ left: `${leftPct}%` }}
        className={`pointer-events-none absolute top-0 bottom-0 border-l ${
          isBar ? barBorderClass : isBeat ? beatBorderClass : subdivisionBorderClass
        }`}
      />
    );
  });
}

type PianoRollTool = "select" | "pencil";

const TOOL_BUTTON_BASE =
  "mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 rounded-[var(--mc-radius-compact)] border px-2 text-[10px] font-semibold transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40";

const NOTE_ACTION_BUTTON_CLASS =
  "rounded-[var(--mc-radius-compact)] text-[var(--mc-text-secondary)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)] disabled:opacity-40";

export const PianoRoll = memo(function PianoRoll({
  track,
  tracks,
  trackIndex,
  instrument,
  instrumentById,
  keyRoot,
  keyMode,
  chords,
  canUndo,
  canRedo = false,
  isBusy,
  busyMode,
  isPlaying,
  currentBeat = 0,
  playheadStore,
  isExpanded,
  isDialogOpen,
  clipboard: externalClipboard,
  onCopyClipboard,
  musicalTypingEnabled = false,
  typingOctave = 4,
  isRecordArmed = false,
  isRecording = false,
  activeLivePitches,
  recordedPreviewNotes,
  quantizeGrid: controlledGrid,
  snapEnabled: controlledSnapEnabled,
  onChangeQuantizeGrid,
  onToggleSnapEnabled,
  onToggleMusicalTyping,
  onToggleRecordArm,
  onCommitNotes,
  onUndo,
  onRedo,
  onPreviewNote,
  onSelectEditTrack,
  onSeekToBeat,
  onToggleBarLock,
  onToggleExpanded,
  onClose,
}: PianoRollProps) {
  const { preferences: shortcutPreferences } = useShortcutPreferences();
  const [localGrid, setLocalGrid] = useState<QuantizeGrid>("1/16");
  const [localSnapEnabled, setLocalSnapEnabled] = useState(true);
  const grid = controlledGrid ?? localGrid;
  const snapEnabled = controlledSnapEnabled ?? localSnapEnabled;
  const setGrid = useCallback(
    (next: QuantizeGrid) => {
      if (onChangeQuantizeGrid) {
        onChangeQuantizeGrid(next);
      } else {
        setLocalGrid(next);
      }
    },
    [onChangeQuantizeGrid],
  );
  const toggleSnap = useCallback(() => {
    if (onToggleSnapEnabled) {
      onToggleSnapEnabled();
    } else {
      setLocalSnapEnabled((prev) => !prev);
    }
  }, [onToggleSnapEnabled]);
  const [activeTool, setActiveTool] = useState<PianoRollTool>("select");
  const [scaleHighlight, setScaleHighlight] = useState(true);
  const [scaleLock, setScaleLock] = useState(false);
  const [foldToScale, setFoldToScale] = useState(false);
  const [showGhostNotes, setShowGhostNotes] = useState(true);
  const [velocityLaneOpen, setVelocityLaneOpen] = useState(() => isExpanded);
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);
  const [horizontalZoom, setHorizontalZoom] = useState(DEFAULT_HORIZONTAL_ZOOM);
  const [viewportWidthPx, setViewportWidthPx] = useState(0);
  const [scrollbarGutterPx, setScrollbarGutterPx] = useState(0);
  const [activeVelocityNoteIndex, setActiveVelocityNoteIndex] = useState<number | null>(null);
  const [velocityFocusState, setVelocityFocusState] = useState<{
    trackId: string;
    activeIndex: number | null;
    rovingIndex: number | null;
  }>(() => ({ trackId: track.id, activeIndex: null, rovingIndex: null }));
  const [localClipboard, setLocalClipboard] = useState<NoteClipboard | null>(null);
  const [selectionState, setSelectionState] = useState<{
    trackId: string;
    indices: Set<number>;
  }>(() => ({ trackId: track.id, indices: new Set() }));
  const [draftState, setDraftState] = useState<{
    trackId: string;
    baseNotes: readonly NoteEvent[];
    notes: NoteEvent[];
  } | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [focusState, setFocusState] = useState<{
    trackId: string;
    index: number;
  }>(() => ({ trackId: track.id, index: 0 }));
  const [cursorState, setCursorState] = useState<{
    trackId: string;
    midi: number;
    beat: number;
  }>(() => ({ trackId: track.id, midi: computePitchRange(track.notes).initialCenterMidi, beat: 0 }));
  const [isGridFocused, setIsGridFocused] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  const gridInstructionsId = useId();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const velocityScrollRef = useRef<HTMLDivElement | null>(null);
  const velocityCanvasRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const noteRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const velocityStalkRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const pendingFocusRef = useRef<{ type: "note"; index: number } | { type: "grid" } | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const velocityPlayheadRef = useRef<HTMLDivElement | null>(null);
  const rulerPlayheadRef = useRef<HTMLDivElement | null>(null);
  const suppressNextBarButtonClickRef = useRef(false);
  const velDraggingRef = useRef(false);
  const velLatestNotesRef = useRef<NoteEvent[] | null>(null);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const hoveredVelocityNoteIndexRef = useRef<number | null>(null);
  const velocityReadoutRef = useRef<HTMLSpanElement | null>(null);
  const rowHeightRef = useRef(rowHeight);
  const pendingScrollAnchorRef = useRef<{ scrollLeft?: number; scrollTop?: number } | null>(null);

  useEffect(() => {
    rowHeightRef.current = rowHeight;
  }, [rowHeight]);

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
    };
  }, []);

  const startRafDrag = useCallback(
    (options: {
      elementRef: React.RefObject<HTMLDivElement | null>;
      initialRect: DOMRect;
      onMove: (moveEvent: PointerEvent, rect: DOMRect) => void;
      onEnd: () => void;
    }) => {
      activeDragCleanupRef.current?.();

      let cachedRect = options.initialRect;
      let rectDirty = false;
      let rafId: number | null = null;
      let pendingMove: PointerEvent | null = null;

      const markRectDirty = () => {
        rectDirty = true;
      };

      const getRect = (): DOMRect => {
        if (rectDirty) {
          cachedRect = options.elementRef.current?.getBoundingClientRect() ?? cachedRect;
          rectDirty = false;
        }
        return cachedRect;
      };

      const onFrame = () => {
        rafId = null;
        if (pendingMove !== null) {
          const next = pendingMove;
          pendingMove = null;
          options.onMove(next, getRect());
          rafId = window.requestAnimationFrame(onFrame);
        }
      };

      const handleMove = (moveEvent: PointerEvent) => {
        if (rafId === null) {
          options.onMove(moveEvent, getRect());
          rafId = window.requestAnimationFrame(onFrame);
        } else {
          pendingMove = moveEvent;
        }
      };

      const cleanup = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        pendingMove = null;
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleEnd);
        window.removeEventListener("pointercancel", handleEnd);
        window.removeEventListener("resize", markRectDirty);
        window.removeEventListener("scroll", markRectDirty, true);
        if (activeDragCleanupRef.current === cleanup) {
          activeDragCleanupRef.current = null;
        }
      };

      const handleEnd = () => {
        const finalMove = pendingMove;
        cleanup();
        if (finalMove !== null) {
          options.onMove(finalMove, getRect());
        }
        options.onEnd();
      };

      activeDragCleanupRef.current = cleanup;
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleEnd);
      window.addEventListener("pointercancel", handleEnd);
      window.addEventListener("resize", markRectDirty);
      window.addEventListener("scroll", markRectDirty, true);
    },
    [],
  );

  const clipboard = externalClipboard !== undefined ? externalClipboard : localClipboard;
  const setClipboard = useCallback(
    (next: NoteClipboard | null) => {
      if (onCopyClipboard) {
        onCopyClipboard(next);
      } else {
        setLocalClipboard(next);
      }
    },
    [onCopyClipboard],
  );

  const selectedIndices = useMemo(
    () => (selectionState.trackId === track.id ? selectionState.indices : new Set<number>()),
    [selectionState, track.id],
  );

  const activeNotes = useMemo(
    () =>
      draftState && draftState.trackId === track.id && draftState.baseNotes === track.notes
        ? draftState.notes
        : track.notes,
    [draftState, track.id, track.notes],
  );

  const setSelectedIndices = useCallback(
    (next: Set<number>) => {
      setSelectionState({ trackId: track.id, indices: next });
    },
    [track.id],
  );

  const trackBeats = barsToBeats(track.bars);
  const stepBeats = getGridStepBeats(grid);
  const accentColor = getTrackAccentColor(trackIndex);
  const instrumentLabel = instrument?.label ?? track.instrument_id;

  const pitchRange = useMemo(() => computePitchRange(track.notes), [track.notes]);
  const maxCursorBeat = Math.max(0, roundBeat(trackBeats - MIN_DURATION_BEATS));

  const focusedNoteIndex = useMemo(() => {
    if (activeNotes.length === 0) {
      return -1;
    }
    const raw = focusState.trackId === track.id ? focusState.index : 0;
    return Math.max(0, Math.min(activeNotes.length - 1, raw));
  }, [activeNotes.length, focusState, track.id]);

  const setFocusedNoteIndex = useCallback(
    (index: number) => {
      setFocusState({ trackId: track.id, index });
    },
    [track.id],
  );

  const cursor = useMemo(() => {
    if (cursorState.trackId !== track.id) {
      return { midi: pitchRange.initialCenterMidi, beat: 0 };
    }
    return {
      midi: Math.max(pitchRange.minMidi, Math.min(pitchRange.maxMidi, cursorState.midi)),
      beat: Math.max(0, Math.min(maxCursorBeat, cursorState.beat)),
    };
  }, [
    cursorState,
    maxCursorBeat,
    pitchRange.initialCenterMidi,
    pitchRange.maxMidi,
    pitchRange.minMidi,
    track.id,
  ]);

  const setCursor = useCallback(
    (next: { midi: number; beat: number }) => {
      setCursorState({ trackId: track.id, midi: next.midi, beat: next.beat });
    },
    [track.id],
  );

  const handlePianoKeyClick = useCallback(
    (midi: number, event: React.MouseEvent<HTMLButtonElement>) => {
      onPreviewNote(track.instrument_id, midi);
      const pitchLabel = midiToPitch(midi);
      const rowIndices = findNotesByMidi(activeNotes, midi);
      const nextSelection = togglePitchRowSelection(
        activeNotes,
        selectedIndices,
        midi,
        event.shiftKey,
      );
      setSelectedIndices(nextSelection);

      if (nextSelection.size > 0) {
        const sortedRow = Array.from(rowIndices).sort((a, b) => a - b);
        const focusCandidate =
          sortedRow.find((idx) => nextSelection.has(idx)) ??
          Math.min(...Array.from(nextSelection));
        const focusNote = activeNotes[focusCandidate];
        if (focusNote) {
          setFocusedNoteIndex(focusCandidate);
          setCursor({ midi: focusNote.midi, beat: focusNote.start_beat });
        } else {
          setCursor({ midi, beat: cursor.beat });
        }
      } else {
        setCursor({ midi, beat: cursor.beat });
      }

      if (event.shiftKey) {
        if (rowIndices.size === 0) {
          setLiveAnnouncement(`No notes on ${pitchLabel}`);
        } else {
          const allWereSelected = Array.from(rowIndices).every((idx) =>
            selectedIndices.has(idx),
          );
          if (allWereSelected) {
            setLiveAnnouncement(
              nextSelection.size === 0
                ? `Deselected ${pitchLabel}; selection cleared`
                : `Deselected ${pitchLabel}; ${nextSelection.size} ${nextSelection.size === 1 ? "note" : "notes"} selected`,
            );
          } else {
            setLiveAnnouncement(
              `Selected ${pitchLabel}; ${nextSelection.size} ${nextSelection.size === 1 ? "note" : "notes"} selected`,
            );
          }
        }
      } else if (nextSelection.size === 0) {
        setLiveAnnouncement(`No notes on ${pitchLabel}; selection cleared`);
      } else {
        setLiveAnnouncement(
          `Selected ${nextSelection.size} ${nextSelection.size === 1 ? "note" : "notes"} on ${pitchLabel}`,
        );
      }
    },
    [
      activeNotes,
      cursor.beat,
      onPreviewNote,
      selectedIndices,
      setCursor,
      setFocusedNoteIndex,
      setSelectedIndices,
      track.instrument_id,
    ],
  );

  const isFocusInsideGrid = useCallback(() => {
    const gridEl = gridRef.current;
    return Boolean(gridEl && document.activeElement && gridEl.contains(document.activeElement));
  }, []);

  const focusNoteElement = useCallback(
    (index: number) => {
      pendingFocusRef.current = null;
      if (activeNotes.length === 0) {
        gridRef.current?.focus();
        return;
      }
      const clamped = Math.max(0, Math.min(activeNotes.length - 1, index));
      setFocusedNoteIndex(clamped);
      const targetNote = activeNotes[clamped];
      if (targetNote) {
        setCursor({ midi: targetNote.midi, beat: targetNote.start_beat });
      }
      const el = noteRefs.current.get(clamped);
      if (el) {
        el.focus();
        if (typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }
    },
    [activeNotes, setCursor, setFocusedNoteIndex],
  );

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) {
      return;
    }
    pendingFocusRef.current = null;
    if (pending.type === "grid" || activeNotes.length === 0) {
      gridRef.current?.focus();
      return;
    }
    const targetIdx = Math.max(0, Math.min(activeNotes.length - 1, pending.index));
    const el = noteRefs.current.get(targetIdx);
    if (el) {
      el.focus();
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    } else {
      gridRef.current?.focus();
    }
  }, [activeNotes, focusedNoteIndex]);
  const scalePitchClasses = useMemo(
    () => getScalePitchClasses(keyRoot, keyMode),
    [keyRoot, keyMode],
  );
  const rootPc = useMemo(() => rootToPitchClass(keyRoot), [keyRoot]);

  const occupiedMidisKey = useMemo(() => {
    if (!foldToScale) {
      return "";
    }
    const set = new Set<number>();
    for (const note of track.notes) {
      set.add(note.midi);
    }
    for (const note of activeNotes) {
      set.add(note.midi);
    }
    return Array.from(set)
      .sort((a, b) => a - b)
      .join(",");
  }, [activeNotes, foldToScale, track.notes]);

  const occupiedMidis = useMemo(() => {
    const set = new Set<number>();
    if (occupiedMidisKey) {
      for (const part of occupiedMidisKey.split(",")) {
        set.add(Number(part));
      }
    }
    return set;
  }, [occupiedMidisKey]);

  const foldedScalePitchClasses = foldToScale ? scalePitchClasses : null;
  const foldedOccupiedMidis = foldToScale ? occupiedMidis : null;

  const midiRows = useMemo(() => {
    const rows: number[] = [];
    for (let midi = pitchRange.maxMidi; midi >= pitchRange.minMidi; midi -= 1) {
      if (
        !foldedScalePitchClasses ||
        foldedScalePitchClasses.has(((midi % 12) + 12) % 12) ||
        foldedOccupiedMidis?.has(midi)
      ) {
        rows.push(midi);
      }
    }
    if (rows.length === 0) {
      rows.push(Math.round((pitchRange.minMidi + pitchRange.maxMidi) / 2));
    }
    return rows;
  }, [
    foldedOccupiedMidis,
    foldedScalePitchClasses,
    pitchRange.maxMidi,
    pitchRange.minMidi,
  ]);

  const midiToRowIndex = useMemo(() => {
    const map = new Map<number, number>();
    for (let i = 0; i < midiRows.length; i += 1) {
      map.set(midiRows[i]!, i);
    }
    return map;
  }, [midiRows]);

  const scrollAnchorRef = useRef<{ trackId: string; midiRows: readonly number[] } | null>(null);

  // Auto-scroll to the track's median pitch on initial mount or track switch,
  // and preserve the visible center pitch across same-track row layout changes.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    const prev = scrollAnchorRef.current;
    if (!prev || prev.trackId !== track.id) {
      const centerRow = findClosestRowIndex(pitchRange.initialCenterMidi, midiRows, midiToRowIndex);
      const targetTop = Math.max(0, centerRow * rowHeightRef.current - container.clientHeight / 2);
      container.scrollTop = targetTop;
      scrollAnchorRef.current = { trackId: track.id, midiRows };
      return;
    }
    if (prev.midiRows === midiRows) {
      return;
    }
    if (prev.midiRows.length > 0) {
      const prevCenterRow = Math.max(
        0,
        Math.min(
          prev.midiRows.length - 1,
          Math.round((container.scrollTop + container.clientHeight / 2) / rowHeightRef.current),
        ),
      );
      const anchorMidi = prev.midiRows[prevCenterRow];
      if (anchorMidi !== undefined) {
        const nextCenterRow = findClosestRowIndex(anchorMidi, midiRows, midiToRowIndex);
        container.scrollTop = Math.max(
          0,
          nextCenterRow * rowHeightRef.current - container.clientHeight / 2,
        );
      }
    }
    scrollAnchorRef.current = { trackId: track.id, midiRows };
  }, [track.id, pitchRange.initialCenterMidi, midiRows, midiToRowIndex]);

  const selectTool = useCallback(
    (tool: PianoRollTool) => {
      if (tool === activeTool) {
        return;
      }
      setActiveTool(tool);
      setLiveAnnouncement(tool === "pencil" ? "Pencil tool active" : "Select tool active");
    },
    [activeTool],
  );

  const baseTimelineWidthPx = Math.max(MIN_TIMELINE_WIDTH_PX, viewportWidthPx);
  const zoomedContentWidthPx =
    horizontalZoom > DEFAULT_HORIZONTAL_ZOOM
      ? Math.round(baseTimelineWidthPx * horizontalZoom)
      : undefined;

  const applyHorizontalZoom = useCallback(
    (nextZoomRaw: number, anchorViewportX?: number) => {
      const clampedZoom = Math.max(
        MIN_HORIZONTAL_ZOOM,
        Math.min(MAX_HORIZONTAL_ZOOM, Math.round(nextZoomRaw * 10) / 10),
      );
      if (clampedZoom === horizontalZoom) {
        if (clampedZoom === DEFAULT_HORIZONTAL_ZOOM) {
          const scroller = scrollContainerRef.current;
          if (scroller) {
            scroller.scrollLeft = 0;
          }
          if (velocityScrollRef.current) {
            velocityScrollRef.current.scrollLeft = 0;
          }
        }
        return;
      }

      const scroller = scrollContainerRef.current;
      const measuredViewportWidth =
        scroller && scroller.clientWidth > 0 ? scroller.clientWidth : viewportWidthPx;
      const baseWidth = Math.max(MIN_TIMELINE_WIDTH_PX, measuredViewportWidth);
      const oldTotalWidth = Math.round(baseWidth * horizontalZoom);
      const newTotalWidth = Math.round(baseWidth * clampedZoom);

      let nextScrollLeft = 0;
      if (scroller && clampedZoom > DEFAULT_HORIZONTAL_ZOOM) {
        const visibleViewportWidth =
          scroller.clientWidth > 0 ? scroller.clientWidth : baseWidth;
        const resolvedAnchorX =
          anchorViewportX !== undefined
            ? anchorViewportX
            : PIANO_KEY_COLUMN_WIDTH_PX +
              Math.max(0, visibleViewportWidth - PIANO_KEY_COLUMN_WIDTH_PX) / 2;
        const offsetInTimeline = Math.max(0, resolvedAnchorX - PIANO_KEY_COLUMN_WIDTH_PX);
        const oldTimelineWidth = Math.max(1, oldTotalWidth - PIANO_KEY_COLUMN_WIDTH_PX);
        const newTimelineWidth = Math.max(1, newTotalWidth - PIANO_KEY_COLUMN_WIDTH_PX);
        const beatRatio = (scroller.scrollLeft + offsetInTimeline) / oldTimelineWidth;
        nextScrollLeft = Math.max(0, Math.round(beatRatio * newTimelineWidth - offsetInTimeline));
      }

      pendingScrollAnchorRef.current = {
        ...pendingScrollAnchorRef.current,
        scrollLeft: nextScrollLeft,
      };
      setHorizontalZoom(clampedZoom);
      setLiveAnnouncement(
        clampedZoom === DEFAULT_HORIZONTAL_ZOOM
          ? "Horizontal zoom fit to loop (100%)"
          : `Horizontal zoom ${Math.round(clampedZoom * 100)}%`,
      );
    },
    [horizontalZoom, viewportWidthPx],
  );

  const stepHorizontalZoom = useCallback(
    (direction: -1 | 1, anchorViewportX?: number) => {
      applyHorizontalZoom(horizontalZoom + direction * HORIZONTAL_ZOOM_STEP, anchorViewportX);
    },
    [applyHorizontalZoom, horizontalZoom],
  );

  const handleFitHorizontalZoom = useCallback(() => {
    applyHorizontalZoom(DEFAULT_HORIZONTAL_ZOOM);
  }, [applyHorizontalZoom]);

  const stepVerticalZoom = useCallback(
    (direction: -1 | 1, anchorViewportY?: number) => {
      const nextRowHeight = Math.max(
        MIN_ROW_HEIGHT,
        Math.min(MAX_ROW_HEIGHT, rowHeight + direction * ROW_HEIGHT_STEP),
      );
      if (nextRowHeight === rowHeight) {
        return;
      }

      const scroller = scrollContainerRef.current;
      if (scroller) {
        const oldHeight = Math.max(1, midiRows.length * rowHeight);
        const newHeight = Math.max(1, midiRows.length * nextRowHeight);
        const resolvedAnchorY =
          anchorViewportY !== undefined
            ? anchorViewportY
            : RULER_HEIGHT_PX + Math.max(0, scroller.clientHeight - RULER_HEIGHT_PX) / 2;
        const offsetInGridY = Math.max(0, resolvedAnchorY - RULER_HEIGHT_PX);
        const rowRatio = (scroller.scrollTop + offsetInGridY) / oldHeight;
        const nextScrollTop = Math.max(0, Math.round(rowRatio * newHeight - offsetInGridY));
        pendingScrollAnchorRef.current = {
          ...pendingScrollAnchorRef.current,
          scrollTop: nextScrollTop,
        };
      }

      setRowHeight(nextRowHeight);
      setLiveAnnouncement(`Vertical zoom ${nextRowHeight}px row height`);
    },
    [midiRows.length, rowHeight],
  );

  useLayoutEffect(() => {
    const pending = pendingScrollAnchorRef.current;
    if (!pending) {
      return;
    }
    pendingScrollAnchorRef.current = null;
    const scroller = scrollContainerRef.current;
    if (!scroller) {
      return;
    }
    if (pending.scrollLeft !== undefined) {
      scroller.scrollLeft = pending.scrollLeft;
      if (velocityScrollRef.current) {
        velocityScrollRef.current.scrollLeft = scroller.scrollLeft;
      }
    }
    if (pending.scrollTop !== undefined) {
      scroller.scrollTop = pending.scrollTop;
    }
  }, [horizontalZoom, rowHeight]);

  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (isDialogOpen || !(event.ctrlKey || event.metaKey || event.altKey)) {
        return;
      }
      const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX;
      if (delta === 0) {
        return;
      }
      event.preventDefault();
      const direction: -1 | 1 = delta < 0 ? 1 : -1;
      const rect = scroller.getBoundingClientRect();
      if (event.shiftKey) {
        stepVerticalZoom(direction, event.clientY - rect.top);
      } else {
        stepHorizontalZoom(direction, event.clientX - rect.left);
      }
    };
    scroller.addEventListener("wheel", handleWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", handleWheel);
  }, [isDialogOpen, stepHorizontalZoom, stepVerticalZoom]);
  const commitNotes = useCallback(
    (candidate: NoteEvent[], nextSelection?: Set<number>) => {
      const finalized = deduplicateAndSortNotes(candidate);
      if (!notesEqual(track.notes, finalized)) {
        onCommitNotes(track.id, finalized);
      }
      if (nextSelection !== undefined) {
        setSelectedIndices(nextSelection);
      }
    },
    [onCommitNotes, setSelectedIndices, track.id, track.notes],
  );

  const handleQuantize = useCallback(() => {
    if (isBusy || activeNotes.length === 0) {
      return;
    }
    const result = quantizeNotes(activeNotes, grid, trackBeats, selectedIndices);
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(new Set());
    }
  }, [activeNotes, grid, isBusy, onCommitNotes, selectedIndices, setSelectedIndices, track.id, trackBeats]);

  const handleHumanize = useCallback(() => {
    if (isBusy || activeNotes.length === 0) {
      return;
    }
    const result = humanizeNotes(activeNotes, selectedIndices, { trackBeats });
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      if (selectedIndices.size > 0) {
        setSelectedIndices(
          remapSelectionToFinalized(result.humanizedNotes, selectedIndices, result.notes),
        );
      }
      const targetCount = selectedIndices.size > 0 ? selectedIndices.size : activeNotes.length;
      setLiveAnnouncement(
        `Humanized ${targetCount} ${targetCount === 1 ? "note" : "notes"}`,
      );
    }
  }, [activeNotes, isBusy, onCommitNotes, selectedIndices, setSelectedIndices, track.id, trackBeats]);

  const handleDeleteSelected = useCallback(() => {
    if (isBusy || selectedIndices.size === 0) {
      return;
    }
    const deletedCount = selectedIndices.size;
    const shouldRestoreFocus = isFocusInsideGrid();
    const result = deleteSelectedNotes(activeNotes, selectedIndices);
    if (result.changed) {
      if (shouldRestoreFocus) {
        if (result.notes.length === 0) {
          pendingFocusRef.current = { type: "grid" };
        } else {
          const nextFocusIdx = Math.max(0, Math.min(focusedNoteIndex, result.notes.length - 1));
          setFocusedNoteIndex(nextFocusIdx);
          pendingFocusRef.current = { type: "note", index: nextFocusIdx };
        }
      }
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(new Set());
      setLiveAnnouncement(
        `Deleted ${deletedCount} ${deletedCount === 1 ? "note" : "notes"}`,
      );
    }
  }, [
    activeNotes,
    focusedNoteIndex,
    isBusy,
    isFocusInsideGrid,
    onCommitNotes,
    selectedIndices,
    setFocusedNoteIndex,
    setSelectedIndices,
    track.id,
  ]);

  const handleDuplicateSelected = useCallback(() => {
    if (isBusy || selectedIndices.size === 0) {
      return;
    }
    const shouldRestoreFocus = isFocusInsideGrid();
    const result = duplicateSelectedNotes(activeNotes, selectedIndices, trackBeats, stepBeats);
    if (result.changed) {
      const firstDupIdx = result.duplicatedIndices.values().next().value;
      if (shouldRestoreFocus && firstDupIdx !== undefined) {
        setFocusedNoteIndex(firstDupIdx);
        pendingFocusRef.current = { type: "note", index: firstDupIdx };
      }
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(result.duplicatedIndices);
    }
  }, [
    activeNotes,
    isBusy,
    isFocusInsideGrid,
    onCommitNotes,
    selectedIndices,
    setFocusedNoteIndex,
    setSelectedIndices,
    stepBeats,
    track.id,
    trackBeats,
  ]);

  const getCurrentPlayheadBeat = useCallback(() => {
    const rawBeat = playheadStore ? playheadStore.getBeat() : currentBeat;
    return wrapBeat(rawBeat, trackBeats);
  }, [currentBeat, playheadStore, trackBeats]);

  const handleCopySelected = useCallback(() => {
    if (isBusy || selectedIndices.size === 0) {
      return;
    }
    const copied = copySelectedNotes(activeNotes, selectedIndices);
    if (copied) {
      setClipboard(copied);
    }
  }, [activeNotes, isBusy, selectedIndices, setClipboard]);

  const handleCutSelected = useCallback(() => {
    if (isBusy || selectedIndices.size === 0) {
      return;
    }
    const copied = copySelectedNotes(activeNotes, selectedIndices);
    if (!copied) {
      return;
    }
    setClipboard(copied);
    const result = deleteSelectedNotes(activeNotes, selectedIndices);
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(new Set());
    }
  }, [activeNotes, isBusy, onCommitNotes, selectedIndices, setClipboard, setSelectedIndices, track.id]);

  const handlePasteClipboard = useCallback(() => {
    if (isBusy || !clipboard || clipboard.notes.length === 0) {
      return;
    }
    const pasteBeat = getCurrentPlayheadBeat();
    const result = pasteClipboardNotes(activeNotes, clipboard, pasteBeat, {
      snap: snapEnabled,
      stepBeats,
      trackBeats,
    });
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(result.pastedIndices);
    }
  }, [
    activeNotes,
    clipboard,
    getCurrentPlayheadBeat,
    isBusy,
    onCommitNotes,
    setSelectedIndices,
    snapEnabled,
    stepBeats,
    track.id,
    trackBeats,
  ]);

  const handleSplitSelected = useCallback(() => {
    if (isBusy || selectedIndices.size === 0) {
      return;
    }
    const splitBeat = getCurrentPlayheadBeat();
    const result = splitNotesAtBeat(activeNotes, selectedIndices, splitBeat);
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(result.splitIndices);
    }
  }, [
    activeNotes,
    getCurrentPlayheadBeat,
    isBusy,
    onCommitNotes,
    selectedIndices,
    setSelectedIndices,
    track.id,
  ]);

  const handleJoinSelected = useCallback(() => {
    if (isBusy || selectedIndices.size < 2) {
      return;
    }
    const result = joinSelectedNotes(activeNotes, selectedIndices);
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(result.joinedIndices);
    }
  }, [activeNotes, isBusy, onCommitNotes, selectedIndices, setSelectedIndices, track.id]);

  const insertNoteAtCursor = useCallback(
    (snapOverride?: boolean, bypassScaleLock = false) => {
      if (isBusy) {
        return;
      }
      const added = addNoteAt(activeNotes, cursor.midi, cursor.beat, {
        snap: snapOverride ?? snapEnabled,
        stepBeats,
        trackBeats,
        scaleLock: scaleLock && !bypassScaleLock ? { keyRoot, keyMode } : undefined,
      });
      const inserted = added.notes[added.insertedIndex];
      if (inserted) {
        onPreviewNote(track.instrument_id, inserted.midi, inserted.velocity);
        setLiveAnnouncement(
          `Inserted ${inserted.pitch} at beat ${formatBeatValue(inserted.start_beat)}`,
        );
      }
      if (added.insertedIndex >= 0) {
        setFocusedNoteIndex(added.insertedIndex);
        pendingFocusRef.current = { type: "note", index: added.insertedIndex };
        setSelectedIndices(new Set([added.insertedIndex]));
      }
      onCommitNotes(track.id, added.notes);
    },
    [
      activeNotes,
      cursor.beat,
      cursor.midi,
      isBusy,
      keyMode,
      keyRoot,
      onCommitNotes,
      onPreviewNote,
      scaleLock,
      setFocusedNoteIndex,
      setSelectedIndices,
      snapEnabled,
      stepBeats,
      track.id,
      track.instrument_id,
      trackBeats,
    ],
  );

  const commitRemappedTransform = useCallback(
    (
      preFinalNotes: readonly NoteEvent[],
      finalizedNotes: NoteEvent[],
      onAfterCommit?: () => void,
    ) => {
      const nextSelection = remapSelectionToFinalized(
        preFinalNotes,
        selectedIndices,
        finalizedNotes,
      );
      const remappedFocus = remapSelectionToFinalized(
        preFinalNotes,
        new Set([focusedNoteIndex]),
        finalizedNotes,
      );
      const nextFocusIdx =
        remappedFocus.values().next().value ?? nextSelection.values().next().value;
      if (nextFocusIdx !== undefined) {
        setFocusedNoteIndex(nextFocusIdx);
        if (isFocusInsideGrid()) {
          pendingFocusRef.current = { type: "note", index: nextFocusIdx };
        }
      }
      onCommitNotes(track.id, finalizedNotes);
      onAfterCommit?.();
      setSelectedIndices(nextSelection);
    },
    [
      focusedNoteIndex,
      isFocusInsideGrid,
      onCommitNotes,
      selectedIndices,
      setFocusedNoteIndex,
      setSelectedIndices,
      track.id,
    ],
  );

  const handleNudgeSelected = useCallback(
    (direction: -1 | 1, fine = false) => {
      if (isBusy || selectedIndices.size === 0) {
        return;
      }
      const useGrid = snapEnabled && !fine;
      const delta = direction * (useGrid ? stepBeats : FINE_NUDGE_BEATS);
      const result = nudgeSelectedNotes(activeNotes, selectedIndices, delta, trackBeats);
      if (result.changed) {
        commitRemappedTransform(result.movedNotes, result.notes);
      }
    },
    [
      activeNotes,
      commitRemappedTransform,
      isBusy,
      selectedIndices,
      snapEnabled,
      stepBeats,
      trackBeats,
    ],
  );

  const handleTransposeSelected = useCallback(
    (semitones: number, bypassScaleLock = false) => {
      if (isBusy || selectedIndices.size === 0 || semitones === 0) {
        return;
      }
      const result = transposeSelectedNotes(activeNotes, selectedIndices, semitones, {
        scaleLock: scaleLock && !bypassScaleLock ? { keyRoot, keyMode } : undefined,
      });
      if (result.changed) {
        const anchorIdx = selectedIndices.has(focusedNoteIndex)
          ? focusedNoteIndex
          : selectedIndices.values().next().value;
        const movedAnchor = anchorIdx !== undefined ? result.movedNotes[anchorIdx] : undefined;
        commitRemappedTransform(
          result.movedNotes,
          result.notes,
          movedAnchor
            ? () => onPreviewNote(track.instrument_id, movedAnchor.midi, movedAnchor.velocity)
            : undefined,
        );
      }
    },
    [
      activeNotes,
      commitRemappedTransform,
      focusedNoteIndex,
      isBusy,
      keyMode,
      keyRoot,
      onPreviewNote,
      scaleLock,
      selectedIndices,
      track.instrument_id,
    ],
  );

  const handleResizeSelectedDuration = useCallback(
    (direction: -1 | 1, fine = false) => {
      if (isBusy || selectedIndices.size === 0) {
        return;
      }
      const anchorIdx = selectedIndices.has(focusedNoteIndex)
        ? focusedNoteIndex
        : selectedIndices.values().next().value;
      if (anchorIdx === undefined) {
        return;
      }
      const anchor = activeNotes[anchorIdx];
      if (!anchor) {
        return;
      }
      const useGrid = snapEnabled && !fine;
      const delta = direction * (useGrid ? stepBeats : FINE_NUDGE_BEATS);
      const targetEndBeat = anchor.start_beat + anchor.duration_beats + delta;
      const resized = resizeSelectedNotes(activeNotes, selectedIndices, anchorIdx, targetEndBeat, {
        snap: useGrid,
        stepBeats,
        trackBeats,
      });
      const finalized = deduplicateAndSortNotes(resized);
      if (!notesEqual(activeNotes, finalized)) {
        if (isFocusInsideGrid()) {
          pendingFocusRef.current = { type: "note", index: focusedNoteIndex };
        }
        onCommitNotes(track.id, finalized);
        setSelectedIndices(remapSelectionToFinalized(resized, selectedIndices, finalized));
        const resizedAnchor = finalized.find(
          (candidate) =>
            candidate.midi === anchor.midi &&
            Math.abs(candidate.start_beat - anchor.start_beat) < 1e-4,
        );
        if (resizedAnchor) {
          setLiveAnnouncement(
            selectedIndices.size === 1
              ? `${resizedAnchor.pitch} duration ${formatBeatValue(resizedAnchor.duration_beats)} beats`
              : `Resized ${selectedIndices.size} notes, duration ${formatBeatValue(resizedAnchor.duration_beats)} beats`,
          );
        }
      }
    },
    [
      activeNotes,
      focusedNoteIndex,
      isBusy,
      isFocusInsideGrid,
      onCommitNotes,
      selectedIndices,
      setSelectedIndices,
      snapEnabled,
      stepBeats,
      track.id,
      trackBeats,
    ],
  );

  // Global keyboard shortcuts while Piano Roll is open (never intercept Space).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isDialogOpen || isBusy || isEditableEventTarget(event.target)) {
        return;
      }

      const interactiveTarget = isInteractiveEventTarget(event.target);
      const keyLower = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      if (mod && keyLower === "a") {
        event.preventDefault();
        const nextSelection = new Set(activeNotes.map((_, idx) => idx));
        setSelectedIndices(nextSelection);
        setLiveAnnouncement(
          `${nextSelection.size} ${nextSelection.size === 1 ? "note" : "notes"} selected`,
        );
        return;
      }

      if (mod && keyLower === "c") {
        if (selectedIndices.size > 0) {
          event.preventDefault();
          handleCopySelected();
        }
        return;
      }

      if (mod && keyLower === "x") {
        if (selectedIndices.size > 0) {
          event.preventDefault();
          handleCutSelected();
        }
        return;
      }

      if (mod && keyLower === "v") {
        if (clipboard && clipboard.notes.length > 0) {
          event.preventDefault();
          handlePasteClipboard();
        }
        return;
      }

      if (mod && keyLower === "d") {
        event.preventDefault();
        handleDuplicateSelected();
        return;
      }

      if (mod && !event.shiftKey && !event.altKey && keyLower === "z") {
        event.preventDefault();
        if (canUndo) {
          onUndo(track.id);
        }
        return;
      }

      if (
        (mod && event.shiftKey && !event.altKey && keyLower === "z") ||
        (event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && keyLower === "y")
      ) {
        event.preventDefault();
        if (canRedo) {
          onRedo?.();
        }
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        if (!interactiveTarget && selectedIndices.size > 0) {
          event.preventDefault();
          handleDeleteSelected();
        }
        return;
      }

      if (matchesShortcutBinding(event, "quantize", shortcutPreferences)) {
        const quantizeBinding = getEffectiveBinding("quantize", shortcutPreferences);
        if (!hasRequiredModifier(quantizeBinding) && (interactiveTarget || musicalTypingEnabled)) {
          return;
        }
        event.preventDefault();
        handleQuantize();
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey && (keyLower === "1" || keyLower === "v")) {
        if (
          !shortcutPreferences.singleKeyShortcutsEnabled ||
          interactiveTarget ||
          musicalTypingEnabled
        ) {
          return;
        }
        event.preventDefault();
        selectTool("select");
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey && (keyLower === "2" || keyLower === "b")) {
        if (
          !shortcutPreferences.singleKeyShortcutsEnabled ||
          interactiveTarget ||
          musicalTypingEnabled
        ) {
          return;
        }
        event.preventDefault();
        selectTool("pencil");
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey && keyLower === "s") {
        if (
          !shortcutPreferences.singleKeyShortcutsEnabled ||
          interactiveTarget ||
          musicalTypingEnabled
        ) {
          return;
        }
        event.preventDefault();
        handleSplitSelected();
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey && keyLower === "j") {
        if (
          !shortcutPreferences.singleKeyShortcutsEnabled ||
          interactiveTarget ||
          musicalTypingEnabled
        ) {
          return;
        }
        event.preventDefault();
        handleJoinSelected();
        return;
      }

      if (!mod && !event.altKey) {
        const isVerticalZoomOut =
          event.shiftKey && (event.key === "_" || event.key === "-" || event.code === "Minus");
        const isVerticalZoomIn =
          event.shiftKey && (event.key === "+" || event.key === "=" || event.code === "Equal");
        const isHorizontalZoomOut = !event.shiftKey && event.key === "-";
        const isHorizontalZoomIn = !event.shiftKey && (event.key === "=" || event.key === "+");
        const isZoomFit = !event.shiftKey && event.key === "0";

        if (
          isVerticalZoomOut ||
          isVerticalZoomIn ||
          isHorizontalZoomOut ||
          isHorizontalZoomIn ||
          isZoomFit
        ) {
          if (
            !shortcutPreferences.singleKeyShortcutsEnabled ||
            interactiveTarget ||
            musicalTypingEnabled
          ) {
            return;
          }
          event.preventDefault();
          if (isVerticalZoomOut) {
            stepVerticalZoom(-1);
          } else if (isVerticalZoomIn) {
            stepVerticalZoom(1);
          } else if (isHorizontalZoomOut) {
            stepHorizontalZoom(-1);
          } else if (isHorizontalZoomIn) {
            stepHorizontalZoom(1);
          } else if (isZoomFit) {
            handleFitHorizontalZoom();
          }
          return;
        }
      }

      if (event.key === "Escape") {
        event.preventDefault();
        if (selectedIndices.size > 0) {
          setSelectedIndices(new Set());
          setLiveAnnouncement("Selection cleared");
        } else {
          onClose();
        }
        return;
      }

      if (selectedIndices.size > 0) {
        for (const [id, direction] of [
          ["shortenDuration", -1],
          ["lengthenDuration", 1],
        ] as const) {
          if (matchesShortcutBinding(event, id, shortcutPreferences)) {
            const binding = getEffectiveBinding(id, shortcutPreferences);
            const hasMod = hasRequiredModifier(binding);
            if (!hasMod && (interactiveTarget || musicalTypingEnabled || isFocusInsideGrid())) {
              return;
            }
            event.preventDefault();
            handleResizeSelectedDuration(direction, false);
            return;
          }
        }
      }

      if (interactiveTarget || selectedIndices.size === 0) {
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const direction = event.key === "ArrowRight" ? 1 : -1;
        if (event.shiftKey) {
          handleResizeSelectedDuration(direction, event.altKey);
        } else {
          handleNudgeSelected(direction, event.altKey);
        }
        return;
      }

      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const semitones = (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 12 : 1);
        handleTransposeSelected(semitones, event.altKey);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeNotes,
    canRedo,
    canUndo,
    clipboard,
    focusedNoteIndex,
    handleCopySelected,
    handleCutSelected,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleFitHorizontalZoom,
    handleJoinSelected,
    handleNudgeSelected,
    handlePasteClipboard,
    handleQuantize,
    handleResizeSelectedDuration,
    handleSplitSelected,
    handleTransposeSelected,
    isBusy,
    isDialogOpen,
    musicalTypingEnabled,
    isFocusInsideGrid,
    onClose,
    onRedo,
    onUndo,
    selectTool,
    selectedIndices,
    setFocusedNoteIndex,
    setSelectedIndices,
    shortcutPreferences,
    snapEnabled,
    stepBeats,
    stepHorizontalZoom,
    stepVerticalZoom,
    track.id,
  ]);

  const handleGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isDialogOpen || isBusy || isEditableEventTarget(event.target)) {
      return;
    }

    const mod = event.ctrlKey || event.metaKey;
    const isOnGridContainer = event.target === gridRef.current;

    if (event.key === "Insert" && !mod) {
      event.preventDefault();
      insertNoteAtCursor(snapEnabled && !event.altKey, event.altKey);
      return;
    }

    if ((event.key === "[" || event.key === "]") && !mod && !event.altKey) {
      if (activeNotes.length === 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const baseIdx = focusedNoteIndex >= 0 ? focusedNoteIndex : 0;
      const nextIdx =
        event.key === "]"
          ? Math.min(activeNotes.length - 1, baseIdx + 1)
          : Math.max(0, baseIdx - 1);
      const nextNote = activeNotes[nextIdx];
      focusNoteElement(nextIdx);
      if (nextNote && nextIdx !== baseIdx) {
        onPreviewNote(track.instrument_id, nextNote.midi, nextNote.velocity);
      }
      return;
    }

    if (event.key === "Enter" && !mod && !event.altKey) {
      event.preventDefault();
      if (isOnGridContainer || activeNotes.length === 0) {
        insertNoteAtCursor(snapEnabled);
        return;
      }
      const targetIdx = focusedNoteIndex;
      const targetNote = activeNotes[targetIdx];
      if (targetIdx < 0 || !targetNote) {
        return;
      }
      if (event.shiftKey) {
        const nextSelection = new Set(selectedIndices);
        if (nextSelection.has(targetIdx)) {
          nextSelection.delete(targetIdx);
        } else {
          nextSelection.add(targetIdx);
          onPreviewNote(track.instrument_id, targetNote.midi, targetNote.velocity);
        }
        setSelectedIndices(nextSelection);
        setLiveAnnouncement(
          nextSelection.size === 0
            ? "Selection cleared"
            : `${nextSelection.size} ${nextSelection.size === 1 ? "note" : "notes"} selected`,
        );
      } else {
        setSelectedIndices(new Set([targetIdx]));
        onPreviewNote(track.instrument_id, targetNote.midi, targetNote.velocity);
        setLiveAnnouncement(`1 note selected: ${targetNote.pitch}`);
      }
      return;
    }

    if (selectedIndices.size > 0 || mod) {
      return;
    }

    const step = snapEnabled && !event.altKey ? stepBeats : FINE_NUDGE_BEATS;

    if (event.key === "Home") {
      event.preventDefault();
      if (!isOnGridContainer && activeNotes.length > 0) {
        focusNoteElement(0);
        const firstNote = activeNotes[0];
        if (firstNote && focusedNoteIndex !== 0) {
          onPreviewNote(track.instrument_id, firstNote.midi, firstNote.velocity);
        }
      } else {
        setCursor({ midi: cursor.midi, beat: 0 });
      }
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      if (!isOnGridContainer && activeNotes.length > 0) {
        const lastIdx = activeNotes.length - 1;
        focusNoteElement(lastIdx);
        const lastNote = activeNotes[lastIdx];
        if (lastNote && focusedNoteIndex !== lastIdx) {
          onPreviewNote(track.instrument_id, lastNote.midi, lastNote.velocity);
        }
      } else {
        setCursor({
          midi: cursor.midi,
          beat: Math.max(0, roundBeat(trackBeats - stepBeats)),
        });
      }
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const direction = event.key === "ArrowRight" ? 1 : -1;
      if (isOnGridContainer || activeNotes.length === 0) {
        const nextBeat = Math.max(0, Math.min(maxCursorBeat, roundBeat(cursor.beat + direction * step)));
        setCursor({ midi: cursor.midi, beat: nextBeat });
        return;
      }
      const focusedNote = activeNotes[focusedNoteIndex];
      if (direction === 1) {
        if (focusedNoteIndex < activeNotes.length - 1) {
          const nextIdx = focusedNoteIndex + 1;
          const nextNote = activeNotes[nextIdx];
          focusNoteElement(nextIdx);
          if (nextNote) {
            onPreviewNote(track.instrument_id, nextNote.midi, nextNote.velocity);
          }
        } else {
          const nextBeat = Math.min(maxCursorBeat, roundBeat(cursor.beat + step));
          setCursor({ midi: cursor.midi, beat: nextBeat });
        }
      } else {
        if (focusedNote && cursor.beat > focusedNote.start_beat + 1e-4) {
          const nextBeat = Math.max(focusedNote.start_beat, roundBeat(cursor.beat - step));
          setCursor({ midi: cursor.midi, beat: nextBeat });
        } else if (focusedNoteIndex > 0) {
          const prevIdx = focusedNoteIndex - 1;
          const prevNote = activeNotes[prevIdx];
          focusNoteElement(prevIdx);
          if (prevNote) {
            onPreviewNote(track.instrument_id, prevNote.midi, prevNote.velocity);
          }
        } else {
          const nextBeat = Math.max(0, roundBeat(cursor.beat - step));
          setCursor({ midi: cursor.midi, beat: nextBeat });
        }
      }
      return;
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const direction = event.key === "ArrowUp" ? 1 : -1;
      let nextMidi: number;
      if (foldToScale) {
        const currentRowIdx = findClosestRowIndex(cursor.midi, midiRows, midiToRowIndex);
        if (event.shiftKey) {
          const targetMidi = Math.max(
            pitchRange.minMidi,
            Math.min(pitchRange.maxMidi, cursor.midi + direction * 12),
          );
          const targetRowIdx = findClosestRowIndex(targetMidi, midiRows, midiToRowIndex);
          nextMidi = midiRows[targetRowIdx] ?? cursor.midi;
        } else {
          const nextRowIdx = Math.max(
            0,
            Math.min(midiRows.length - 1, currentRowIdx - direction),
          );
          nextMidi = midiRows[nextRowIdx] ?? cursor.midi;
        }
      } else if (scaleLock && !event.altKey) {
        if (event.shiftKey) {
          nextMidi = snapMidiToScale(cursor.midi + direction * 12, keyRoot, keyMode, {
            minMidi: pitchRange.minMidi,
            maxMidi: pitchRange.maxMidi,
            preferDirection: direction,
          });
        } else {
          nextMidi = stepMidiInScale(cursor.midi, direction, keyRoot, keyMode, {
            minMidi: pitchRange.minMidi,
            maxMidi: pitchRange.maxMidi,
          });
        }
      } else {
        const deltaMidi = direction * (event.shiftKey ? 12 : 1);
        nextMidi = Math.max(
          pitchRange.minMidi,
          Math.min(pitchRange.maxMidi, cursor.midi + deltaMidi),
        );
      }
      if (nextMidi !== cursor.midi) {
        setCursor({ midi: nextMidi, beat: cursor.beat });
        onPreviewNote(track.instrument_id, nextMidi);
      }
    }
  };

  const startGridDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    setup: (startCoords: { beat: number; midi: number }) => {
      onMove: (moveEvent: PointerEvent, moveCoords: { beat: number; midi: number }) => void;
      onEnd: () => void;
    } | null,
  ) => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    const startCoords = clientToGridCoords(
      event.clientX,
      event.clientY,
      rect,
      trackBeats,
      midiRows,
      rowHeight,
    );
    const handlers = setup(startCoords);
    if (!handlers) {
      return;
    }
    startRafDrag({
      elementRef: gridRef,
      initialRect: rect,
      onMove: (moveEvent, currentRect) => {
        const moveCoords = clientToGridCoords(
          moveEvent.clientX,
          moveEvent.clientY,
          currentRect,
          trackBeats,
          midiRows,
          rowHeight,
        );
        handlers.onMove(moveEvent, moveCoords);
      },
      onEnd: handlers.onEnd,
    });
  };

  const startGridDraftDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    setup: (ctx: { startCoords: { beat: number; midi: number }; snapshot: NoteEvent[] }) => {
      initialNotes?: NoteEvent[];
      computeNextNotes: (
        moveCoords: { beat: number; midi: number },
        effectiveSnap: boolean,
        moveEvent: PointerEvent,
      ) => NoteEvent[] | null;
      onDraftUpdated?: (nextNotes: NoteEvent[]) => void;
      getCommitSelection?: (latestNotes: NoteEvent[]) => Set<number> | undefined;
      onCommit?: (latestNotes: NoteEvent[]) => void;
    } | null,
  ) => {
    startGridDrag(event, (startCoords) => {
      const snapshot = activeNotes.map((n) => ({ ...n }));
      const config = setup({ startCoords, snapshot });
      if (!config) {
        return null;
      }
      let latestNotes = config.initialNotes ?? snapshot;
      if (config.initialNotes && !notesEqual(snapshot, config.initialNotes)) {
        setDraftState({ trackId: track.id, baseNotes: track.notes, notes: config.initialNotes });
        config.onDraftUpdated?.(config.initialNotes);
      }
      return {
        onMove: (moveEvent, moveCoords) => {
          const effectiveSnap = snapEnabled && !moveEvent.altKey;
          const nextNotes = config.computeNextNotes(moveCoords, effectiveSnap, moveEvent);
          if (!nextNotes || notesEqual(latestNotes, nextNotes)) {
            return;
          }
          latestNotes = nextNotes;
          setDraftState({ trackId: track.id, baseNotes: track.notes, notes: nextNotes });
          config.onDraftUpdated?.(nextNotes);
        },
        onEnd: () => {
          setDraftState(null);
          if (!notesEqual(snapshot, latestNotes)) {
            commitNotes(latestNotes, config.getCommitSelection?.(latestNotes));
            config.onCommit?.(latestNotes);
          }
        },
      };
    });
  };

  const handleNotePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    noteIndex: number,
  ) => {
    if (event.button !== 0 || isBusy) {
      return;
    }
    event.stopPropagation();

    const clickedNote = activeNotes[noteIndex];
    if (!clickedNote) {
      return;
    }

    if (activeTool === "pencil" && event.altKey) {
      const targets = selectedIndices.has(noteIndex)
        ? selectedIndices
        : new Set([noteIndex]);
      const result = deleteSelectedNotes(activeNotes, targets);
      if (result.changed) {
        onCommitNotes(track.id, result.notes);
        setSelectedIndices(new Set());
        setLiveAnnouncement(
          `Deleted ${targets.size} ${targets.size === 1 ? "note" : "notes"}`,
        );
      }
      return;
    }

    setFocusedNoteIndex(noteIndex);
    setCursor({ midi: clickedNote.midi, beat: clickedNote.start_beat });

    let workingSelection = new Set(selectedIndices);
    if (event.shiftKey) {
      if (workingSelection.has(noteIndex)) {
        workingSelection.delete(noteIndex);
      } else {
        workingSelection.add(noteIndex);
        onPreviewNote(track.instrument_id, clickedNote.midi, clickedNote.velocity);
      }
      setSelectedIndices(workingSelection);
      if (!workingSelection.has(noteIndex)) {
        return;
      }
    } else if (!workingSelection.has(noteIndex)) {
      workingSelection = new Set([noteIndex]);
      setSelectedIndices(workingSelection);
      onPreviewNote(track.instrument_id, clickedNote.midi, clickedNote.velocity);
    } else {
      onPreviewNote(track.instrument_id, clickedNote.midi, clickedNote.velocity);
    }

    startGridDraftDrag(event, ({ startCoords, snapshot }) => {
      const anchorOrig = snapshot[noteIndex]!;
      let lastPreviewMidi = anchorOrig.midi;
      let lastAppliedTargetBeat = anchorOrig.start_beat;
      let lastAppliedDeltaMidi = 0;
      let lastAppliedScaleLock = scaleLock && !event.altKey;

      return {
        computeNextNotes: (moveCoords, effectiveSnap, moveEvent) => {
          const rawTargetBeat = anchorOrig.start_beat + (moveCoords.beat - startCoords.beat);
          const rawDeltaMidi = moveCoords.midi - startCoords.midi;
          const effectiveScaleLockActive = scaleLock && !moveEvent.altKey;
          const effectiveTargetBeat = effectiveSnap
            ? snapBeatToGrid(rawTargetBeat, stepBeats, trackBeats)
            : roundBeat(rawTargetBeat);
          const effectiveDeltaMidi = Math.round(rawDeltaMidi);

          if (
            Math.abs(effectiveTargetBeat - lastAppliedTargetBeat) < 1e-6 &&
            effectiveDeltaMidi === lastAppliedDeltaMidi &&
            effectiveScaleLockActive === lastAppliedScaleLock
          ) {
            return null;
          }
          lastAppliedTargetBeat = effectiveTargetBeat;
          lastAppliedDeltaMidi = effectiveDeltaMidi;
          lastAppliedScaleLock = effectiveScaleLockActive;

          return moveSelectedNotes(
            snapshot,
            workingSelection,
            noteIndex,
            rawTargetBeat,
            rawDeltaMidi,
            {
              snap: effectiveSnap,
              stepBeats,
              trackBeats,
              scaleLock: effectiveScaleLockActive ? { keyRoot, keyMode } : undefined,
            },
          );
        },
        onDraftUpdated: (nextNotes) => {
          const nextAnchorMidi = nextNotes[noteIndex]?.midi;
          if (nextAnchorMidi !== undefined && nextAnchorMidi !== lastPreviewMidi) {
            lastPreviewMidi = nextAnchorMidi;
            onPreviewNote(track.instrument_id, nextAnchorMidi, anchorOrig.velocity);
          }
        },
        getCommitSelection: (latestNotes) => {
          const finalized = deduplicateAndSortNotes(latestNotes);
          return remapSelectionToFinalized(latestNotes, workingSelection, finalized);
        },
      };
    });
  };

  const handleResizePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    noteIndex: number,
    edge: "start" | "end" = "end",
  ) => {
    if (event.button !== 0 || isBusy) {
      return;
    }
    event.stopPropagation();

    const workingSelection = selectedIndices.has(noteIndex)
      ? new Set(selectedIndices)
      : new Set([noteIndex]);
    setSelectedIndices(workingSelection);

    startGridDraftDrag(event, ({ snapshot }) => {
      const anchorOrig = snapshot[noteIndex];
      if (!anchorOrig) {
        return null;
      }

      if (edge === "start") {
        let lastAppliedStartBeat = anchorOrig.start_beat;

        return {
          computeNextNotes: (moveCoords, effectiveSnap) => {
            const resolvedStartBeat = resolveResizeStartBeat(anchorOrig, moveCoords.beat, {
              snap: effectiveSnap,
              stepBeats,
            });

            if (Math.abs(resolvedStartBeat - lastAppliedStartBeat) < 1e-6) {
              return null;
            }
            lastAppliedStartBeat = resolvedStartBeat;

            return resizeSelectedNotesStart(
              snapshot,
              workingSelection,
              noteIndex,
              moveCoords.beat,
              {
                snap: effectiveSnap,
                stepBeats,
                trackBeats,
              },
            );
          },
          getCommitSelection: (latestNotes) => {
            const finalized = deduplicateAndSortNotes(latestNotes);
            return remapSelectionToFinalized(latestNotes, workingSelection, finalized);
          },
        };
      }

      let lastAppliedEndBeat = roundBeat(anchorOrig.start_beat + anchorOrig.duration_beats);

      return {
        computeNextNotes: (moveCoords, effectiveSnap) => {
          let resolvedEndBeat: number;
          if (effectiveSnap) {
            const snappedEnd = roundBeat(Math.round(moveCoords.beat / stepBeats) * stepBeats);
            const minEnd = roundBeat(
              anchorOrig.start_beat + Math.min(stepBeats, trackBeats - anchorOrig.start_beat),
            );
            resolvedEndBeat = Math.max(minEnd, Math.min(trackBeats, snappedEnd));
          } else {
            resolvedEndBeat = Math.max(
              roundBeat(anchorOrig.start_beat + MIN_DURATION_BEATS),
              Math.min(trackBeats, roundBeat(moveCoords.beat)),
            );
          }

          if (Math.abs(resolvedEndBeat - lastAppliedEndBeat) < 1e-6) {
            return null;
          }
          lastAppliedEndBeat = resolvedEndBeat;

          return resizeSelectedNotes(snapshot, workingSelection, noteIndex, moveCoords.beat, {
            snap: effectiveSnap,
            stepBeats,
            trackBeats,
          });
        },
      };
    });
  };

  const handleNoteContextMenu = (
    event: React.MouseEvent<HTMLDivElement>,
    noteIndex: number,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (isBusy) {
      return;
    }
    const targets = selectedIndices.has(noteIndex)
      ? selectedIndices
      : new Set([noteIndex]);
    const result = deleteSelectedNotes(activeNotes, targets);
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(new Set());
    }
  };

  const handleGridPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || isBusy) {
      return;
    }

    if (activeTool === "pencil" && !event.shiftKey) {
      startGridDraftDrag(event, ({ startCoords, snapshot }) => {
        const effectiveInitialSnap = snapEnabled && !event.altKey;
        const effectiveInitialScaleLock = scaleLock && !event.altKey;
        const initialAdd = addNoteAt(snapshot, startCoords.midi, startCoords.beat, {
          snap: effectiveInitialSnap,
          stepBeats,
          trackBeats,
          scaleLock: effectiveInitialScaleLock ? { keyRoot, keyMode } : undefined,
        });
        const inserted = initialAdd.notes[initialAdd.insertedIndex];
        if (!inserted) {
          return null;
        }

        onPreviewNote(track.instrument_id, inserted.midi, inserted.velocity);
        setCursor({ midi: inserted.midi, beat: inserted.start_beat });
        if (initialAdd.insertedIndex >= 0) {
          setSelectedIndices(new Set([initialAdd.insertedIndex]));
          setFocusedNoteIndex(initialAdd.insertedIndex);
        }

        let lastAppliedDuration = inserted.duration_beats;

        return {
          initialNotes: initialAdd.notes,
          computeNextNotes: (moveCoords, effectiveSnap) => {
            let resolvedEndBeat: number;
            if (effectiveSnap) {
              const snappedEnd = roundBeat(Math.round(moveCoords.beat / stepBeats) * stepBeats);
              const minEnd = roundBeat(
                inserted.start_beat + Math.min(stepBeats, trackBeats - inserted.start_beat),
              );
              resolvedEndBeat = Math.max(minEnd, Math.min(trackBeats, snappedEnd));
            } else {
              resolvedEndBeat = Math.max(
                roundBeat(inserted.start_beat + MIN_DURATION_BEATS),
                Math.min(trackBeats, roundBeat(moveCoords.beat)),
              );
            }
            const nextDuration = Math.max(
              MIN_DURATION_BEATS,
              roundBeat(resolvedEndBeat - inserted.start_beat),
            );
            if (Math.abs(nextDuration - lastAppliedDuration) < 1e-6) {
              return null;
            }
            lastAppliedDuration = nextDuration;

            return addNoteAt(snapshot, inserted.midi, inserted.start_beat, {
              snap: false,
              stepBeats,
              trackBeats,
              durationBeats: nextDuration,
              velocity: inserted.velocity,
            }).notes;
          },
          getCommitSelection: (latestNotes) => {
            const finalized = deduplicateAndSortNotes(latestNotes);
            const committedIndex = finalized.findIndex((note) =>
              notesMatchPosition(note, inserted),
            );
            return committedIndex >= 0 ? new Set([committedIndex]) : undefined;
          },
          onCommit: (latestNotes) => {
            const finalized = deduplicateAndSortNotes(latestNotes);
            const committed = finalized.find((note) => notesMatchPosition(note, inserted));
            if (committed) {
              setLiveAnnouncement(
                `Added ${committed.pitch} at beat ${formatBeatValue(committed.start_beat)}, duration ${formatBeatValue(committed.duration_beats)} beats`,
              );
            }
          },
        };
      });
      return;
    }

    startGridDrag(event, (startCoords) => {
      const baseSelection = event.shiftKey ? new Set(selectedIndices) : new Set<number>();
      if (!event.shiftKey && selectedIndices.size > 0) {
        setSelectedIndices(new Set());
      }

      let lastSelection = new Set(baseSelection);
      let lastMoveCoords: { beat: number; midi: number } | null = null;

      return {
        onMove: (_moveEvent, moveCoords) => {
          if (
            lastMoveCoords !== null &&
            Math.abs(moveCoords.beat - lastMoveCoords.beat) < 1e-6 &&
            moveCoords.midi === lastMoveCoords.midi
          ) {
            return;
          }
          lastMoveCoords = moveCoords;

          const nextRect: MarqueeRect = {
            startBeat: startCoords.beat,
            startMidi: startCoords.midi,
            currentBeat: moveCoords.beat,
            currentMidi: moveCoords.midi,
          };
          setMarquee(nextRect);

          const hits = findNotesInMarquee(activeNotes, {
            minBeat: Math.min(nextRect.startBeat, nextRect.currentBeat),
            maxBeat: Math.max(nextRect.startBeat, nextRect.currentBeat),
            minMidi: Math.min(nextRect.startMidi, nextRect.currentMidi),
            maxMidi: Math.max(nextRect.startMidi, nextRect.currentMidi),
          });
          const combined = new Set(baseSelection);
          for (const idx of hits) {
            combined.add(idx);
          }
          if (!setsEqual(lastSelection, combined)) {
            lastSelection = combined;
            setSelectedIndices(combined);
          }
        },
        onEnd: () => {
          setMarquee(null);
        },
      };
    });
  };

  const handleGridDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (isBusy || activeTool !== "select") {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-testid="piano-roll-note"]')) {
      return;
    }
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    const coords = clientToGridCoords(
      event.clientX,
      event.clientY,
      rect,
      trackBeats,
      midiRows,
      rowHeight,
    );
    const added = addNoteAt(activeNotes, coords.midi, coords.beat, {
      snap: snapEnabled && !event.altKey,
      stepBeats,
      trackBeats,
      scaleLock: scaleLock && !event.altKey ? { keyRoot, keyMode } : undefined,
    });
    const inserted = added.notes[added.insertedIndex];
    if (inserted) {
      onPreviewNote(track.instrument_id, inserted.midi, inserted.velocity);
    }
    onCommitNotes(track.id, added.notes);
    if (added.insertedIndex >= 0) {
      setSelectedIndices(new Set([added.insertedIndex]));
    }
  };

  const handleViewportScroll = useCallback(() => {
    if (scrollContainerRef.current && velocityScrollRef.current) {
      velocityScrollRef.current.scrollLeft = scrollContainerRef.current.scrollLeft;
    }
  }, []);

  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller) {
      return;
    }
    const updateViewportMetrics = () => {
      const nextGutter = Math.max(0, scroller.offsetWidth - scroller.clientWidth);
      setScrollbarGutterPx((prev) => (prev === nextGutter ? prev : nextGutter));
      const nextWidth = scroller.clientWidth;
      setViewportWidthPx((prev) => (prev === nextWidth ? prev : nextWidth));
    };
    updateViewportMetrics();
    if (velocityLaneOpen && velocityScrollRef.current) {
      velocityScrollRef.current.scrollLeft = scroller.scrollLeft;
    }
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateViewportMetrics);
      resizeObserver.observe(scroller);
    }
    window.addEventListener("resize", updateViewportMetrics);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateViewportMetrics);
    };
  }, [velocityLaneOpen, isExpanded, midiRows.length, horizontalZoom, rowHeight]);

  const startVelocityDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    options?: { stalkNoteIndex?: number },
  ) => {
    const rect = velocityCanvasRef.current?.getBoundingClientRect();
    const stalkNoteIndex = options?.stalkNoteIndex;
    if (!rect || (stalkNoteIndex !== undefined && !activeNotes[stalkNoteIndex])) {
      return;
    }

    const snapshot = activeNotes.map((n) => ({ ...n }));
    const targetIndices = selectedIndices.size > 0 ? selectedIndices : null;
    const getHitToleranceBeats = (r: DOMRect) => (6 / Math.max(1, r.width)) * trackBeats;
    const startX = event.clientX;
    let prevBeat = clientXToBeat(event.clientX, rect, trackBeats);
    let prevVel = clientYToVelocity(event.clientY, rect);
    let mode: "single" | "paint" = stalkNoteIndex !== undefined ? "single" : "paint";

    const initialUpdate =
      stalkNoteIndex !== undefined
        ? setNoteVelocities(snapshot, new Map([[stalkNoteIndex, prevVel]]))
        : applyVelocityRampSegment(
            snapshot,
            targetIndices,
            prevBeat,
            prevVel,
            prevBeat,
            prevVel,
            getHitToleranceBeats(rect),
          );
    let latestNotes = initialUpdate.notes;
    if (stalkNoteIndex !== undefined) {
      setActiveVelocityNoteIndex(stalkNoteIndex);
    }
    if (initialUpdate.changed) {
      setDraftState({ trackId: track.id, baseNotes: track.notes, notes: latestNotes });
    }

    startRafDrag({
      elementRef: velocityCanvasRef,
      initialRect: rect,
      onMove: (moveEvent, currentRect) => {
        const currentHitToleranceBeats = getHitToleranceBeats(currentRect);
        const currBeat = clientXToBeat(moveEvent.clientX, currentRect, trackBeats);
        const currVel = clientYToVelocity(moveEvent.clientY, currentRect);

        if (
          mode === "single" &&
          stalkNoteIndex !== undefined &&
          Math.abs(moveEvent.clientX - startX) >= 16
        ) {
          const minB = Math.min(prevBeat, currBeat);
          const maxB = Math.max(prevBeat, currBeat);
          const crossedOther = snapshot.some(
            (note, idx) =>
              idx !== stalkNoteIndex &&
              (!targetIndices || targetIndices.has(idx)) &&
              note.start_beat >= minB - currentHitToleranceBeats &&
              note.start_beat <= maxB + currentHitToleranceBeats,
          );
          if (crossedOther) {
            mode = "paint";
          }
        }

        const next =
          mode === "single" && stalkNoteIndex !== undefined
            ? setNoteVelocities(latestNotes, new Map([[stalkNoteIndex, currVel]]))
            : applyVelocityRampSegment(
                latestNotes,
                targetIndices,
                prevBeat,
                prevVel,
                currBeat,
                currVel,
                currentHitToleranceBeats,
              );

        latestNotes = next.notes;
        prevBeat = currBeat;
        prevVel = currVel;
        if (next.changed) {
          setDraftState({ trackId: track.id, baseNotes: track.notes, notes: latestNotes });
        }
      },
      onEnd: () => {
        if (stalkNoteIndex !== undefined) {
          setActiveVelocityNoteIndex(null);
        }
        setDraftState(null);
        if (!notesEqual(snapshot, latestNotes)) {
          onCommitNotes(track.id, latestNotes);
        }
      },
    });
  };

  const handleVelocityStalkPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    noteIndex: number,
  ) => {
    if (event.button !== 0 || isBusy) {
      return;
    }
    event.stopPropagation();
    startVelocityDrag(event, { stalkNoteIndex: noteIndex });
  };

  const handleVelocityLanePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || isBusy || activeNotes.length === 0) {
      return;
    }
    startVelocityDrag(event);
  };

  const expandedChords = useMemo(
    () => expandChordChart(chords ?? [], track.bars),
    [chords, track.bars],
  );

  const ghostNotes = useMemo(() => {
    if (!showGhostNotes || tracks.length <= 1) {
      return [];
    }
    const items: Array<{ note: NoteEvent; startBeat: number; color: string }> = [];
    for (let i = 0; i < tracks.length; i += 1) {
      const other = tracks[i]!;
      if (other.id === track.id || other.muted) {
        continue;
      }
      const color = getTrackAccentColor(i);
      const otherBeats = barsToBeats(other.bars);
      for (const note of other.notes) {
        if (note.start_beat >= otherBeats) {
          continue;
        }
        if (note.midi >= pitchRange.minMidi && note.midi <= pitchRange.maxMidi) {
          items.push({ note, startBeat: note.start_beat, color });
          if (other.bars === 4 && track.bars === 8) {
            items.push({ note, startBeat: note.start_beat + otherBeats, color });
          }
        }
      }
    }
    return items;
  }, [pitchRange.maxMidi, pitchRange.minMidi, showGhostNotes, track.bars, track.id, tracks]);

  const selectedAvgVelocity = useMemo(() => {
    if (selectedIndices.size === 0) {
      return null;
    }
    let total = 0;
    let count = 0;
    for (const idx of selectedIndices) {
      const n = activeNotes[idx];
      if (n) {
        total += n.velocity;
        count += 1;
      }
    }
    return count > 0 ? Math.round(total / count) : null;
  }, [activeNotes, selectedIndices]);

  const velocityNavOrder = useMemo(
    () =>
      activeNotes
        .map((note, idx) => ({ note, idx }))
        .sort(
          (a, b) =>
            a.note.start_beat - b.note.start_beat || a.note.midi - b.note.midi || a.idx - b.idx,
        )
        .map((item) => item.idx),
    [activeNotes],
  );

  const focusedVelocityNoteIndex = useMemo(() => {
    if (
      activeNotes.length === 0 ||
      velocityFocusState.trackId !== track.id ||
      velocityFocusState.activeIndex === null
    ) {
      return null;
    }
    return Math.max(0, Math.min(activeNotes.length - 1, velocityFocusState.activeIndex));
  }, [activeNotes.length, track.id, velocityFocusState]);

  const rovingVelocityNoteIndex = useMemo(() => {
    if (velocityNavOrder.length === 0) {
      return -1;
    }
    if (focusedVelocityNoteIndex !== null) {
      return focusedVelocityNoteIndex;
    }
    if (
      velocityFocusState.trackId === track.id &&
      velocityFocusState.rovingIndex !== null &&
      velocityFocusState.rovingIndex >= 0 &&
      velocityFocusState.rovingIndex < activeNotes.length
    ) {
      return velocityFocusState.rovingIndex;
    }
    return velocityNavOrder[0]!;
  }, [
    activeNotes.length,
    focusedVelocityNoteIndex,
    track.id,
    velocityFocusState,
    velocityNavOrder,
  ]);

  const velocityStepperTargetIndices = useMemo(() => {
    if (focusedVelocityNoteIndex !== null) {
      return [focusedVelocityNoteIndex];
    }
    if (selectedIndices.size > 0) {
      return Array.from(selectedIndices).filter((idx) => idx >= 0 && idx < activeNotes.length);
    }
    return [];
  }, [activeNotes.length, focusedVelocityNoteIndex, selectedIndices]);

  const canDecreaseVelocity =
    !isBusy && velocityStepperTargetIndices.some((idx) => (activeNotes[idx]?.velocity ?? 1) > 1);
  const canIncreaseVelocity =
    !isBusy && velocityStepperTargetIndices.some((idx) => (activeNotes[idx]?.velocity ?? 127) < 127);

  const commitSingleVelocity = useCallback(
    (noteIndex: number, nextVelocity: number) => {
      if (isBusy || !activeNotes[noteIndex]) {
        return;
      }
      const result = setNoteVelocities(activeNotes, new Map([[noteIndex, nextVelocity]]));
      if (result.changed) {
        onCommitNotes(track.id, result.notes);
      }
    },
    [activeNotes, isBusy, onCommitNotes, track.id],
  );

  const handleVelocityStepperStep = useCallback(
    (delta: number) => {
      if (isBusy || velocityStepperTargetIndices.length === 0) {
        return;
      }
      const updates = new Map<number, number>();
      for (const idx of velocityStepperTargetIndices) {
        const note = activeNotes[idx];
        if (note) {
          updates.set(idx, note.velocity + delta);
        }
      }
      const result = setNoteVelocities(activeNotes, updates);
      if (result.changed) {
        onCommitNotes(track.id, result.notes);
      }
    },
    [activeNotes, isBusy, onCommitNotes, track.id, velocityStepperTargetIndices],
  );

  const handleVelocityStalkKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, noteIndex: number) => {
      const note = activeNotes[noteIndex];
      if (!note) {
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const currentPos = velocityNavOrder.indexOf(noteIndex);
        if (currentPos < 0 || velocityNavOrder.length === 0) {
          return;
        }
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const nextPos = Math.max(0, Math.min(velocityNavOrder.length - 1, currentPos + delta));
        const nextIdx = velocityNavOrder[nextPos]!;
        setVelocityFocusState({ trackId: track.id, activeIndex: nextIdx, rovingIndex: nextIdx });
        const targetEl = velocityStalkRefs.current.get(nextIdx);
        if (targetEl) {
          targetEl.focus();
          if (typeof targetEl.scrollIntoView === "function") {
            targetEl.scrollIntoView({ block: "nearest", inline: "nearest" });
          }
        }
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        commitSingleVelocity(noteIndex, note.velocity + (event.shiftKey ? 10 : 1));
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        commitSingleVelocity(noteIndex, note.velocity - (event.shiftKey ? 10 : 1));
      } else if (event.key === "PageUp") {
        event.preventDefault();
        commitSingleVelocity(noteIndex, note.velocity + 10);
      } else if (event.key === "PageDown") {
        event.preventDefault();
        commitSingleVelocity(noteIndex, note.velocity - 10);
      } else if (event.key === "Home") {
        event.preventDefault();
        commitSingleVelocity(noteIndex, 1);
      } else if (event.key === "End") {
        event.preventDefault();
        commitSingleVelocity(noteIndex, 127);
      }
    },
    [activeNotes, commitSingleVelocity, track.id, velocityNavOrder],
  );

  const activeVelocityNote =
    activeVelocityNoteIndex !== null
      ? (activeNotes[activeVelocityNoteIndex] ?? null)
      : focusedVelocityNoteIndex !== null
        ? (activeNotes[focusedVelocityNoteIndex] ?? null)
        : null;
  const defaultVelocityReadout =
    selectedIndices.size > 0
      ? `Selected (${selectedIndices.size})`
      : "Drag across stalks to shape curve";

  useEffect(() => {
    hoveredVelocityNoteIndexRef.current = null;
  }, [track.id, velocityLaneOpen]);

  useEffect(() => {
    const readoutEl = velocityReadoutRef.current;
    if (!readoutEl || activeVelocityNote) {
      return;
    }
    const hoveredIdx = hoveredVelocityNoteIndexRef.current;
    const hoveredNote = hoveredIdx !== null ? activeNotes[hoveredIdx] : undefined;
    if (hoveredNote) {
      readoutEl.textContent = `${hoveredNote.pitch} · vel ${hoveredNote.velocity}`;
      readoutEl.className = "font-semibold text-[#e8c47a]";
    } else {
      hoveredVelocityNoteIndexRef.current = null;
      readoutEl.textContent = defaultVelocityReadout;
      readoutEl.className = "";
    }
  }, [activeNotes, activeVelocityNote, defaultVelocityReadout]);

  const velocityLaneHeight = isExpanded
    ? VELOCITY_LANE_EXPANDED_HEIGHT
    : VELOCITY_LANE_COMPACT_HEIGHT;

  const subdivisionCount = Math.max(1, Math.round(trackBeats / stepBeats));
  const totalHeight = midiRows.length * rowHeight;

  const seekToRulerBeat = useCallback(
    (beat: number) => {
      const targetBeat = Number.isFinite(beat) ? wrapBeat(Math.max(0, beat), trackBeats) : 0;
      playheadStore?.setBeat(targetBeat);
      onSeekToBeat?.(targetBeat);
    },
    [onSeekToBeat, playheadStore, trackBeats],
  );

  const handleRulerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return;
      }
      const targetEl = event.target as HTMLElement | null;
      if (targetEl?.closest('[data-ruler-lock="true"]')) {
        return;
      }
      const rect = rulerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) {
        return;
      }
      suppressNextBarButtonClickRef.current = true;
      event.preventDefault();

      const updateFromClientX = (clientX: number, currentRect: DOMRect) => {
        const targetBeat = clientXToRulerBeat(
          clientX,
          currentRect,
          trackBeats,
          snapEnabled,
          stepBeats,
        );
        seekToRulerBeat(targetBeat);
      };

      updateFromClientX(event.clientX, rect);

      startRafDrag({
        elementRef: rulerRef,
        initialRect: rect,
        onMove: (moveEvent, currentRect) => {
          updateFromClientX(moveEvent.clientX, currentRect);
        },
        onEnd: () => {
          window.setTimeout(() => {
            suppressNextBarButtonClickRef.current = false;
          }, 0);
        },
      });
    },
    [seekToRulerBeat, snapEnabled, startRafDrag, stepBeats, trackBeats],
  );

  usePlayheadTransform(playheadRef, isPlaying, playheadStore, trackBeats);
  usePlayheadTransform(velocityPlayheadRef, isPlaying, playheadStore, trackBeats);
  usePlayheadTransform(rulerPlayheadRef, isPlaying, playheadStore, trackBeats);

  const initialBeat = playheadStore ? playheadStore.getBeat() : currentBeat;
  const playheadTransform = formatPlayheadTransform(initialBeat, trackBeats);
  const { lockedBarSet, sortedLockedBars } = useMemo(() => {
    const { lockedBarSet: nextSet, lockedBarIndices } = getLockedBarState(
      track.locked_bars,
      track.bars,
    );
    return {
      lockedBarSet: nextSet,
      sortedLockedBars: lockedBarIndices,
    };
  }, [track.locked_bars, track.bars]);
  const quantizeLabel =
    selectedIndices.size > 0 ? `Quantize (${selectedIndices.size})` : "Quantize";
  const humanizeLabel =
    selectedIndices.size > 0 ? `Humanize (${selectedIndices.size})` : "Humanize";
  const busyStatusLabel = getTrackBusyLabel(busyMode, track.name);
  useAnnounceOnChange(isBusy, busyStatusLabel);

  const marqueeBounds = marquee
    ? (() => {
        const topRowIdx = findClosestRowIndex(
          Math.max(marquee.startMidi, marquee.currentMidi),
          midiRows,
          midiToRowIndex,
        );
        const bottomRowIdx = findClosestRowIndex(
          Math.min(marquee.startMidi, marquee.currentMidi),
          midiRows,
          midiToRowIndex,
        );
        return {
          leftPct: (Math.min(marquee.startBeat, marquee.currentBeat) / trackBeats) * 100,
          widthPct: (Math.abs(marquee.currentBeat - marquee.startBeat) / trackBeats) * 100,
          topPx: topRowIdx * rowHeight,
          heightPx: (Math.abs(bottomRowIdx - topRowIdx) + 1) * rowHeight,
        };
      })()
    : null;

  return (
    <section
      aria-label={`Piano Roll for ${track.name}`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--mc-radius-compact)] border border-[var(--mc-seam)] bg-[var(--mc-panel)]"
    >
      {/* Header Bar */}
      <div
        className="flex flex-wrap items-center gap-2 border-b border-[var(--mc-seam-2)] px-2 py-1"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--mc-caption-1), var(--mc-caption-2))",
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: accentColor }}
            aria-hidden="true"
          />
          {tracks.length > 1 ? (
            <StudioSelect
              size="compact"
              variant="caption"
              aria-label="Edit track"
              value={track.id}
              onChange={(event) => onSelectEditTrack(event.target.value)}
              selectClassName="max-w-full sm:max-w-[13.75rem]"
            >
              {tracks.map((item) => {
                const instName = instrumentById(item.instrument_id)?.label ?? item.instrument_id;
                return (
                  <option key={item.id} value={item.id}>
                    {item.name} · {instName}
                  </option>
                );
              })}
            </StudioSelect>
          ) : (
            <span className="truncate text-[10.5px] font-semibold text-[var(--mc-text-primary)]">
              {track.name}{" "}
              <span className="text-[var(--mc-text-on-caption)]">· {instrumentLabel}</span>
            </span>
          )}
          <span className="mc-mono rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--mc-text-muted)]">
            {track.bars}B
          </span>
        </div>

        {/* Center Controls */}
        <div className="flex flex-wrap items-center gap-1.5 sm:mx-auto">
          <div
            role="group"
            aria-label="Piano roll tools"
            className="inline-flex items-center overflow-hidden rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border-caption)] bg-[#1c1c20]"
          >
            <button
              type="button"
              aria-pressed={activeTool === "select"}
              title={
                shortcutPreferences.singleKeyShortcutsEnabled
                  ? "Select tool (1 or V) — drag to marquee-select, double-click to add note"
                  : "Select tool — drag to marquee-select, double-click to add note"
              }
              onClick={() => selectTool("select")}
              className={`mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 border-r border-[var(--mc-control-border-caption)] px-2 text-[10px] font-semibold transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-[var(--mc-orange)] ${
                activeTool === "select"
                  ? "bg-[#2c251d] text-[var(--mc-orange)]"
                  : "text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
              }`}
            >
              <MousePointer2 className="h-3 w-3" aria-hidden="true" />
              Select
            </button>
            <button
              type="button"
              aria-pressed={activeTool === "pencil"}
              title={
                shortcutPreferences.singleKeyShortcutsEnabled
                  ? "Pencil tool (2 or B) — click or drag to draw notes, Alt+click note to delete, Shift+drag to marquee-select"
                  : "Pencil tool — click or drag to draw notes, Alt+click note to delete, Shift+drag to marquee-select"
              }
              onClick={() => selectTool("pencil")}
              className={`mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 px-2 text-[10px] font-semibold transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-[var(--mc-orange)] ${
                activeTool === "pencil"
                  ? "bg-[#2c251d] text-[var(--mc-orange)]"
                  : "text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
              }`}
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
              Pencil
            </button>
          </div>

          <StudioSelect
            size="compact"
            variant="caption"
            aria-label="Quantize grid"
            value={grid}
            onChange={(event) => setGrid(event.target.value as QuantizeGrid)}
            selectClassName="mc-mono text-[10px]"
          >
            {QUANTIZE_GRIDS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </StudioSelect>

          <button
            type="button"
            aria-pressed={snapEnabled}
            aria-label="Snap to grid"
            title="Snap to grid — hold Alt while dragging to move freely"
            onClick={toggleSnap}
            className={`${TOOL_BUTTON_BASE} ${
              snapEnabled
                ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]"
                : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
            }`}
          >
            <Magnet className="h-3 w-3" aria-hidden="true" />
            Snap
          </button>

          <button
            type="button"
            disabled={isBusy || activeNotes.length === 0}
            onClick={handleQuantize}
            title={
              isCharacterShortcutActive("quantize", shortcutPreferences)
                ? `Quantize notes to active grid (${formatShortcutBinding(getEffectiveBinding("quantize", shortcutPreferences))})`
                : "Quantize notes to active grid"
            }
            className={`${TOOL_BUTTON_BASE} border-[#e0861c] bg-[var(--mc-orange)] text-[#161618] hover:bg-[#ffb057]`}
          >
            <Wand2 className="h-3 w-3" aria-hidden="true" />
            {quantizeLabel}
          </button>

          <button
            type="button"
            disabled={isBusy || activeNotes.length === 0}
            onClick={handleHumanize}
            title="Humanize timing and velocity of selected notes (or all notes)"
            className={`${TOOL_BUTTON_BASE} border-[var(--mc-control-border-caption)] bg-[#232327] text-[#d4d4d8] hover:border-white hover:text-white`}
          >
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            {humanizeLabel}
          </button>

          <button
            type="button"
            disabled={isBusy || selectedIndices.size === 0}
            aria-label="Split selected notes"
            title="Split selected notes at playhead or midpoint (S)"
            onClick={handleSplitSelected}
            className={`${TOOL_BUTTON_BASE} border-[var(--mc-control-border-caption)] bg-[#232327] text-[#d4d4d8] hover:border-white hover:text-white`}
          >
            <Scissors className="h-3 w-3" aria-hidden="true" />
            Split
          </button>

          <button
            type="button"
            disabled={isBusy || selectedIndices.size < 2}
            aria-label="Join selected notes"
            title="Join contiguous or overlapping same-pitch notes (J)"
            onClick={handleJoinSelected}
            className={`${TOOL_BUTTON_BASE} border-[var(--mc-control-border-caption)] bg-[#232327] text-[#d4d4d8] hover:border-white hover:text-white`}
          >
            <Link2 className="h-3 w-3" aria-hidden="true" />
            Join
          </button>

          <button
            type="button"
            aria-pressed={velocityLaneOpen}
            title="Toggle docked velocity stalk lane"
            onClick={() => setVelocityLaneOpen((prev) => !prev)}
            className={`${TOOL_BUTTON_BASE} ${
              velocityLaneOpen
                ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]"
                : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
            }`}
          >
            <SlidersVertical className="h-3 w-3" aria-hidden="true" />
            <ButtonLabel visible="Vel" srSuffix="velocity lane" />
          </button>

          <button
            type="button"
            aria-pressed={scaleHighlight}
            aria-label="Highlight scale"
            title={`Highlight ${keyRoot} ${keyMode} scale rows`}
            onClick={() => setScaleHighlight((prev) => !prev)}
            className={`${TOOL_BUTTON_BASE} ${
              scaleHighlight
                ? "mc-toggle-active-green"
                : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
            }`}
          >
            {scaleHighlight && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            )}
            <Music className="h-3 w-3" aria-hidden="true" />
            Scale
          </button>

          <button
            type="button"
            aria-pressed={scaleLock}
            aria-label="Scale lock"
            title={`Lock drawn, dragged, and transposed notes to ${keyRoot} ${keyMode} — hold Alt to bypass`}
            onClick={() => setScaleLock((prev) => !prev)}
            className={`${TOOL_BUTTON_BASE} ${
              scaleLock
                ? "mc-toggle-active-green"
                : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
            }`}
          >
            {scaleLock && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            )}
            <Lock className="h-3 w-3" aria-hidden="true" />
            Lock
          </button>

          <button
            type="button"
            aria-pressed={foldToScale}
            aria-label="Fold to scale"
            title={`Fold grid to ${keyRoot} ${keyMode} scale rows (keeps existing notes visible)`}
            onClick={() => setFoldToScale((prev) => !prev)}
            className={`${TOOL_BUTTON_BASE} ${
              foldToScale
                ? "mc-toggle-active-green"
                : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
            }`}
          >
            {foldToScale && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            )}
            <FoldVertical className="h-3 w-3" aria-hidden="true" />
            Fold
          </button>

          {tracks.length > 1 && (
            <button
              type="button"
              aria-pressed={showGhostNotes}
              aria-label="Ghost notes"
              title="Toggle ghost notes from other tracks"
              onClick={() => setShowGhostNotes((prev) => !prev)}
              className={`${TOOL_BUTTON_BASE} ${
                showGhostNotes
                  ? "mc-toggle-active-blue"
                  : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
              }`}
            >
              {showGhostNotes && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-current"
                  aria-hidden="true"
                />
              )}
              <Layers className="h-3 w-3" aria-hidden="true" />
              Ghost
            </button>
          )}

          {selectedAvgVelocity !== null && (
            <div className="inline-flex h-6 items-center gap-1.5 rounded-[3px] border border-[var(--mc-control-border-caption)] bg-[#232327] px-2 text-[10px] text-[#d4d4d8]">
              <label
                htmlFor="piano-roll-velocity"
                className="text-[9px] font-semibold uppercase tracking-[0.05em] text-[var(--mc-text-muted)]"
              >
                Vel
              </label>
              <input
                id="piano-roll-velocity"
                type="range"
                min={1}
                max={127}
                aria-label="Selected note velocity"
                disabled={isBusy}
                value={selectedAvgVelocity}
                onPointerDown={() => {
                  velDraggingRef.current = true;
                  velLatestNotesRef.current = null;
                }}
                onChange={(event) => {
                  const nextVel = Number(event.target.value);
                  const result = setSelectedNotesVelocity(activeNotes, selectedIndices, nextVel);
                  if (!result.changed) {
                    return;
                  }
                  if (velDraggingRef.current) {
                    velLatestNotesRef.current = result.notes;
                    setDraftState({ trackId: track.id, baseNotes: track.notes, notes: result.notes });
                  } else {
                    onCommitNotes(track.id, result.notes);
                  }
                }}
                onPointerUp={() => {
                  velDraggingRef.current = false;
                  const pending = velLatestNotesRef.current;
                  velLatestNotesRef.current = null;
                  setDraftState(null);
                  if (pending && !notesEqual(track.notes, pending)) {
                    onCommitNotes(track.id, pending);
                  }
                }}
                onPointerCancel={() => {
                  velDraggingRef.current = false;
                  velLatestNotesRef.current = null;
                  setDraftState(null);
                }}
                className="h-6 w-16 cursor-pointer accent-[var(--mc-orange)]"
              />
              <span className="mc-mono w-6 text-right text-[9.5px] font-semibold text-[#e8c47a]">
                {selectedAvgVelocity}
              </span>
            </div>
          )}

          {onToggleRecordArm && (
            <button
              type="button"
              disabled={isBusy}
              aria-pressed={isRecordArmed}
              title="Arm live recording into this track"
              onClick={onToggleRecordArm}
              className={`${TOOL_BUTTON_BASE} ${
                isRecording
                  ? "border-[var(--mc-danger-border)] bg-[var(--mc-danger-bg)] text-[var(--mc-danger-text)] hover:bg-[var(--mc-danger-bg-hover)]"
                  : isRecordArmed
                    ? "border-rose-500/70 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                    : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[#b4b4bd] hover:border-rose-500/50 hover:text-rose-200"
              }`}
            >
              <Circle
                className={`h-2.5 w-2.5 fill-current ${
                  isRecording
                    ? "animate-pulse text-[var(--mc-danger-text)]"
                    : isRecordArmed
                      ? "text-rose-400"
                      : "text-rose-500/70"
                }`}
                aria-hidden="true"
              />
              <ButtonLabel visible="Rec" srSuffix="arm track recording" />
            </button>
          )}

          {onToggleMusicalTyping && (
            <button
              type="button"
              aria-pressed={musicalTypingEnabled}
              title={
                isCharacterShortcutActive("toggleMusicalTyping", shortcutPreferences)
                  ? `Toggle QWERTY musical typing (${formatShortcutBinding(getEffectiveBinding("toggleMusicalTyping", shortcutPreferences))}) — Z/X shifts octave`
                  : "Toggle QWERTY musical typing — Z/X shifts octave"
              }
              onClick={onToggleMusicalTyping}
              className={`${TOOL_BUTTON_BASE} ${
                musicalTypingEnabled
                  ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]"
                  : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
              }`}
            >
              <Keyboard className="h-3 w-3" aria-hidden="true" />
              <ButtonLabel
                visible={musicalTypingEnabled ? `Keys C${typingOctave}` : "Keys"}
                srSuffix="toggle musical typing"
              />
            </button>
          )}

          {selectedIndices.size > 0 && (
            <div
              role="group"
              aria-label="Selected note actions"
              className="inline-flex min-h-[26px] items-center gap-0.5 rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border-caption)] bg-[var(--mc-control-bg-elevated)] px-1 text-[10px] text-[var(--mc-text-body)]"
            >
              <IconButton
                disabled={isBusy}
                aria-label="Nudge selected notes left"
                title="Nudge left (←)"
                onClick={() => handleNudgeSelected(-1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              </IconButton>
              <IconButton
                disabled={isBusy}
                aria-label="Nudge selected notes right"
                title="Nudge right (→)"
                onClick={() => handleNudgeSelected(1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </IconButton>
              <span className="mx-0.5 h-3 w-px bg-[#34343c]" aria-hidden="true" />
              <IconButton
                disabled={isBusy}
                aria-label="Transpose selected notes up"
                title="Transpose up (↑)"
                onClick={() => handleTransposeSelected(1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              </IconButton>
              <IconButton
                disabled={isBusy}
                aria-label="Transpose selected notes down"
                title="Transpose down (↓)"
                onClick={() => handleTransposeSelected(-1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </IconButton>
              <span className="mx-0.5 h-3 w-px bg-[#34343c]" aria-hidden="true" />
              <IconButton
                disabled={isBusy}
                aria-label="Shorten selected notes"
                title={
                  isCharacterShortcutActive("shortenDuration", shortcutPreferences)
                    ? `Shorten duration (${formatShortcutBinding(getEffectiveBinding("shortenDuration", shortcutPreferences))})`
                    : "Shorten duration"
                }
                onClick={() => handleResizeSelectedDuration(-1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <Minus className="h-3 w-3" aria-hidden="true" />
              </IconButton>
              <IconButton
                disabled={isBusy}
                aria-label="Lengthen selected notes"
                title={
                  isCharacterShortcutActive("lengthenDuration", shortcutPreferences)
                    ? `Lengthen duration (${formatShortcutBinding(getEffectiveBinding("lengthenDuration", shortcutPreferences))})`
                    : "Lengthen duration"
                }
                onClick={() => handleResizeSelectedDuration(1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </IconButton>
            </div>
          )}

          <div
            role="group"
            aria-label="Piano roll zoom"
            className="inline-flex min-h-[26px] items-center gap-0.5 rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border-caption)] bg-[var(--mc-control-bg-elevated)] px-1 text-[10px] text-[var(--mc-text-body)]"
          >
            <IconButton
              disabled={horizontalZoom <= MIN_HORIZONTAL_ZOOM}
              aria-label="Zoom out horizontally"
              title="Zoom out horizontally (-)"
              onClick={() => stepHorizontalZoom(-1)}
              className={NOTE_ACTION_BUTTON_CLASS}
            >
              <ZoomOut className="h-3 w-3" aria-hidden="true" />
            </IconButton>
            <button
              type="button"
              aria-label={`Fit loop to view (${Math.round(horizontalZoom * 100)}%)`}
              title="Fit loop to view (0)"
              onClick={handleFitHorizontalZoom}
              className={`${TOOL_BUTTON_BASE} min-h-6 border-transparent px-1.5 font-mono text-[9.5px] ${
                horizontalZoom === DEFAULT_HORIZONTAL_ZOOM
                  ? "text-[var(--mc-text-secondary)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
                  : "bg-[#2c251d] text-[var(--mc-orange)] hover:bg-[#382e23]"
              }`}
            >
              {horizontalZoom === DEFAULT_HORIZONTAL_ZOOM
                ? "Fit"
                : `${Math.round(horizontalZoom * 100)}%`}
            </button>
            <IconButton
              disabled={horizontalZoom >= MAX_HORIZONTAL_ZOOM}
              aria-label="Zoom in horizontally"
              title="Zoom in horizontally (=)"
              onClick={() => stepHorizontalZoom(1)}
              className={NOTE_ACTION_BUTTON_CLASS}
            >
              <ZoomIn className="h-3 w-3" aria-hidden="true" />
            </IconButton>
            <span className="mx-0.5 h-3 w-px bg-[#34343c]" aria-hidden="true" />
            <IconButton
              disabled={rowHeight <= MIN_ROW_HEIGHT}
              aria-label="Zoom out vertically"
              title="Decrease pitch row height (Shift+-)"
              onClick={() => stepVerticalZoom(-1)}
              className={NOTE_ACTION_BUTTON_CLASS}
            >
              <ChevronsDownUp className="h-3 w-3" aria-hidden="true" />
            </IconButton>
            <IconButton
              disabled={rowHeight >= MAX_ROW_HEIGHT}
              aria-label="Zoom in vertically"
              title="Increase pitch row height (Shift+=)"
              onClick={() => stepVerticalZoom(1)}
              className={NOTE_ACTION_BUTTON_CLASS}
            >
              <ChevronsUpDown className="h-3 w-3" aria-hidden="true" />
            </IconButton>
          </div>

          <button
            type="button"
            disabled={!canUndo || isBusy}
            aria-label={`Undo ${track.name}`}
            title="Undo last edit (Ctrl/Cmd+Z)"
            onClick={() => onUndo(track.id)}
            className={`${TOOL_BUTTON_BASE} border-[var(--mc-control-border-caption)] bg-[#232327] text-[#d4d4d8] hover:border-white hover:text-white`}
          >
            <Undo2 className="h-3 w-3" aria-hidden="true" />
            Undo
          </button>

          <button
            type="button"
            disabled={!canRedo || isBusy}
            aria-label={`Redo ${track.name}`}
            title="Redo last edit (Ctrl/Cmd+Shift+Z / Ctrl+Y)"
            onClick={() => onRedo?.()}
            className={`${TOOL_BUTTON_BASE} border-[var(--mc-control-border-caption)] bg-[#232327] text-[#d4d4d8] hover:border-white hover:text-white`}
          >
            <Redo2 className="h-3 w-3" aria-hidden="true" />
            Redo
          </button>
        </div>

        {/* Right Controls */}
        <div className="ml-auto flex items-center gap-1 sm:ml-0">
          <button
            type="button"
            aria-pressed={isExpanded}
            aria-label={isExpanded ? "Split view with Track Rack" : "Expand piano roll"}
            onClick={onToggleExpanded}
            className={`${TOOL_BUTTON_BASE} border-[var(--mc-control-border-caption)] bg-[var(--mc-control-bg-elevated)] text-[var(--mc-text-body)] hover:border-[var(--mc-text-primary)] hover:text-[var(--mc-text-primary)]`}
          >
            {isExpanded ? (
              <>
                <Minimize2 className="h-3 w-3" aria-hidden="true" />
                Split
              </>
            ) : (
              <>
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                Expand
              </>
            )}
          </button>

          <IconButton
            aria-label="Close piano roll"
            title="Close piano roll (Esc)"
            onClick={onClose}
            className="border-[var(--mc-control-border-caption)] bg-[var(--mc-control-bg-elevated)] text-[var(--mc-text-secondary)] hover:border-[var(--mc-text-primary)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {/* Scrollable Piano Roll Viewport — scroll padding clears the 24px sticky bar ruler (h-6), 48px sticky keyboard (w-[48px]), and 3px focus outline */}
      <div
        ref={scrollContainerRef}
        data-testid="piano-roll-scroll-viewport"
        onScroll={handleViewportScroll}
        className="relative min-h-0 flex-1 overflow-auto scroll-pt-7 scroll-pl-[52px] bg-[var(--mc-lane)] select-none"
      >
        <div
          data-testid="piano-roll-timeline-content"
          className="min-w-[640px]"
          style={zoomedContentWidthPx ? { width: `${zoomedContentWidthPx}px` } : undefined}
        >
          {/* Sticky Bar/Beat Ruler */}
          <div className="sticky top-0 z-20 flex h-6 border-b border-[var(--mc-seam-2)] bg-[var(--mc-row)]">
            <div className="sticky left-0 z-30 flex w-[48px] shrink-0 items-center justify-center border-r border-[var(--mc-seam-2)] bg-[var(--mc-header-sub)] text-[8.5px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]">
              Pitch
            </div>
            <div
              ref={rulerRef}
              data-testid="piano-roll-ruler"
              onPointerDown={handleRulerPointerDown}
              className="relative flex-1 cursor-ew-resize select-none"
            >
              {Array.from({ length: trackBeats }, (_, beat) => {
                const leftPct = (beat / trackBeats) * 100;
                const isBar = beat % 4 === 0;
                if (isBar) {
                  const barIndex = beat / 4;
                  const barChord = expandedChords[barIndex] ?? "";
                  const isLocked = lockedBarSet.has(barIndex);
                  return (
                    <div
                      key={beat}
                      style={{ left: `${leftPct}%`, width: `${(4 / trackBeats) * 100}%` }}
                      className={`mc-mono absolute top-0 bottom-0 flex items-center justify-between border-l border-[#44444d] text-[9px] leading-[24px] ${
                        isLocked ? "bg-[#2f2618]" : ""
                      }`}
                    >
                      <button
                        type="button"
                        title={
                          barChord
                            ? `Play from Bar ${barIndex + 1} (${barChord})`
                            : `Play from Bar ${barIndex + 1}`
                        }
                        onClick={(event) => {
                          if (suppressNextBarButtonClickRef.current) {
                            suppressNextBarButtonClickRef.current = false;
                            if (event.detail > 0) {
                              return;
                            }
                          }
                          seekToRulerBeat(beat);
                        }}
                        className="flex h-6 min-w-0 flex-1 items-center gap-1.5 pl-1 pr-1 text-left font-bold text-[#d4d4d8] transition hover:bg-[#2a2a30] hover:text-white"
                      >
                        <ButtonLabel
                          visible={
                            <>
                              <span>Bar {barIndex + 1}</span>
                              {barChord && (
                                <>
                                  {" "}
                                  <span className="font-semibold text-[#e8c47a]">{barChord}</span>
                                </>
                              )}
                            </>
                          }
                          srSuffix="play from this bar"
                        />
                      </button>
                      {onToggleBarLock && (
                        <IconButton
                          data-ruler-lock="true"
                          aria-pressed={isLocked}
                          aria-label={`${isLocked ? "Unlock" : "Lock"} Bar ${barIndex + 1} of ${track.name}`}
                          title={
                            isLocked
                              ? `Unlock Bar ${barIndex + 1} (locked for AI regeneration)`
                              : `Lock Bar ${barIndex + 1} for AI regeneration`
                          }
                          onPointerDown={(event) => {
                            event.stopPropagation();
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            onToggleBarLock(track.id, barIndex);
                          }}
                          className="group/lock"
                        >
                          <span
                            aria-hidden="true"
                            className={`inline-flex h-[15px] w-[15px] items-center justify-center rounded-[2px] border transition ${
                              isLocked
                                ? "border-amber-500/70 bg-[#3a2d18] text-[#f5c163] group-hover/lock:border-amber-400"
                                : "border-[var(--mc-control-border)] bg-[#25252b] text-[var(--mc-text-muted)] group-hover/lock:border-[var(--mc-text-secondary)] group-hover/lock:text-[#e4e4e7]"
                            }`}
                          >
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                          </span>
                        </IconButton>
                      )}
                    </div>
                  );
                }
                return (
                  <div
                    key={beat}
                    style={{ left: `${leftPct}%` }}
                    className="mc-mono pointer-events-none absolute top-0 bottom-0 border-l border-[#2b2b31] pl-1 text-[9px] leading-[24px] text-[var(--mc-text-muted)]"
                  >
                    {(beat % 4) + 1}
                  </div>
                );
              })}
              {/* Ruler Playhead Cap */}
              <div
                ref={rulerPlayheadRef}
                aria-hidden="true"
                style={{ transform: playheadTransform }}
                className="pointer-events-none absolute inset-0 z-10 will-change-transform"
              >
                <div className="h-full w-[2px] bg-[var(--mc-playhead)]" />
                <div
                  className="absolute top-0 -left-[4px] h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent"
                  style={{ borderTopColor: "var(--mc-playhead)" }}
                />
              </div>
            </div>
          </div>

          {/* Keys + Note Grid */}
          <div className="relative flex" style={{ height: `${totalHeight}px` }}>
            {/* Sticky Left Piano Keyboard */}
            <div className="sticky left-0 z-10 w-[48px] shrink-0 border-r border-[#2c2c32] bg-[#18181b]">
              {midiRows.map((midi) => {
                const black = isBlackKey(midi);
                const isOctaveC = midi % 12 === 0;
                const isPitchInScale = scalePitchClasses.has(((midi % 12) + 12) % 12);
                const isFoldedOutOfScale = foldToScale && !isPitchInScale;
                const isRoot = scaleHighlight && midi % 12 === rootPc;
                const isLiveHeld = activeLivePitches?.has(midi) ?? false;
                const pitchLabel = midiToPitch(midi);
                return (
                  <button
                    key={midi}
                    type="button"
                    aria-label={
                      isFoldedOutOfScale
                        ? `Audition ${pitchLabel} (out of scale)`
                        : `Audition ${pitchLabel}`
                    }
                    title={
                      isFoldedOutOfScale
                        ? `${pitchLabel} (out of scale) — Click to audition & select row, Shift+Click to toggle row`
                        : `${pitchLabel} — Click to audition & select row, Shift+Click to toggle row`
                    }
                    data-live-active={isLiveHeld ? "true" : "false"}
                    data-out-of-scale={isFoldedOutOfScale ? "true" : "false"}
                    onClick={(event) => handlePianoKeyClick(midi, event)}
                    style={{ height: `${rowHeight}px` }}
                    className={`flex w-full items-center justify-between overflow-hidden border-b border-[#242429] px-1.5 text-left text-[8.5px] leading-none transition hover:brightness-125 ${
                      isLiveHeld
                        ? "bg-[var(--mc-orange)] font-bold text-[#161618] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.4)]"
                        : isFoldedOutOfScale
                          ? "bg-[#261d1a] text-amber-300/90"
                          : black
                            ? "bg-[#151518] text-[var(--mc-text-muted)]"
                            : "bg-[#26262b] text-[#b4b4bd]"
                    }`}
                  >
                    <span className="mc-mono">
                      {isOctaveC || isLiveHeld || isFoldedOutOfScale ? pitchLabel : ""}
                    </span>
                    {isRoot && !isLiveHeld && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[var(--mc-green)]/80"
                        aria-hidden="true"
                      />
                    )}
                    {isFoldedOutOfScale && !isLiveHeld && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-amber-400/80"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Interactive Note Grid */}
            <div
              ref={gridRef}
              role="grid"
              aria-label={`${track.name} note grid`}
              aria-multiselectable="true"
              aria-describedby={gridInstructionsId}
              tabIndex={activeNotes.length === 0 ? 0 : -1}
              data-testid="piano-roll-grid"
              data-tool={activeTool}
              onKeyDown={handleGridKeyDown}
              onFocus={() => setIsGridFocused(true)}
              onBlur={(event) => {
                if (!gridRef.current?.contains(event.relatedTarget as Node | null)) {
                  setIsGridFocused(false);
                }
              }}
              onPointerDown={handleGridPointerDown}
              onDoubleClick={handleGridDoubleClick}
              className={`relative flex-1 overflow-hidden outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--mc-orange)] ${
                activeTool === "pencil" ? "cursor-crosshair" : "cursor-default"
              }`}
              style={{ height: `${totalHeight}px` }}
            >
              {/* Pitch Rows */}
              {midiRows.map((midi) => {
                const black = isBlackKey(midi);
                const isPitchInScale = scalePitchClasses.has(((midi % 12) + 12) % 12);
                const isFoldedOutOfScale = foldToScale && !isPitchInScale;
                const inScale = scaleHighlight && isPitchInScale;
                const isLiveHeld = activeLivePitches?.has(midi) ?? false;
                let rowBg = black ? "bg-[#18181c]" : "bg-[#1f1f24]";
                if (isLiveHeld) {
                  rowBg = "bg-[var(--mc-orange)]/15";
                } else if (isFoldedOutOfScale) {
                  rowBg = "bg-[#251d1a]";
                } else if (scaleHighlight) {
                  rowBg = inScale
                    ? black
                      ? "bg-[#202325]"
                      : "bg-[#26292c]"
                    : "bg-[#151518]";
                }
                return (
                  <div
                    key={midi}
                    aria-hidden="true"
                    data-midi={midi}
                    data-in-scale={inScale ? "true" : "false"}
                    data-out-of-scale={isFoldedOutOfScale ? "true" : "false"}
                    data-live-active={isLiveHeld ? "true" : "false"}
                    style={{ height: `${rowHeight}px` }}
                    className={`border-b border-[#25252b] ${rowBg}`}
                  />
                );
              })}

              {/* Locked Bar Column Tints */}
              {sortedLockedBars.map((barIndex) => (
                  <div
                    key={`locked-col-${barIndex}`}
                    data-testid={`piano-roll-locked-bar-${barIndex}`}
                    aria-hidden="true"
                    style={{
                      left: `${((barIndex * 4) / trackBeats) * 100}%`,
                      width: `${(4 / trackBeats) * 100}%`,
                    }}
                    className="pointer-events-none absolute top-0 bottom-0 bg-amber-500/[0.06]"
                  />
                ))}

              {/* Vertical Grid Lines */}
              {renderVerticalBeatGrid({
                subdivisionCount,
                stepBeats,
                trackBeats,
                barBorderClass: "border-[#464650]",
                beatBorderClass: "border-[#32323a]",
                subdivisionBorderClass: "border-[#26262c]",
                ariaHidden: true,
              })}

              {/* Ghost Notes from other unmuted tracks */}
              {ghostNotes.map(({ note, startBeat, color }, idx) => {
                const rowIdx = midiToRowIndex.get(note.midi);
                if (rowIdx === undefined) {
                  return null;
                }
                const topPx = rowIdx * rowHeight + 2;
                const leftPct = (startBeat / trackBeats) * 100;
                const clippedDur = Math.min(note.duration_beats, trackBeats - startBeat);
                const widthPct = Math.max(0.5, (clippedDur / trackBeats) * 100);
                return (
                  <div
                    key={`ghost-${idx}`}
                    data-testid="piano-roll-ghost-note"
                    aria-hidden="true"
                    style={{
                      top: `${topPx}px`,
                      height: `${Math.max(4, rowHeight - 4)}px`,
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      backgroundColor: color,
                      opacity: 0.18,
                    }}
                    className="pointer-events-none absolute rounded-[2px] border border-white/25"
                  />
                );
              })}

              {/* Live Recording Take Preview Notes */}
              {recordedPreviewNotes?.map((note, idx) => {
                const rowIdx = midiToRowIndex.get(note.midi);
                if (rowIdx === undefined) {
                  return null;
                }
                const topPx = rowIdx * rowHeight + 1;
                const leftPct = (note.start_beat / trackBeats) * 100;
                const clippedDur = Math.min(note.duration_beats, trackBeats - note.start_beat);
                const widthPct = Math.max(0.75, (clippedDur / trackBeats) * 100);
                return (
                  <div
                    key={`rec-preview-${note.midi}-${note.start_beat}-${idx}`}
                    data-testid="piano-roll-recorded-preview-note"
                    aria-hidden="true"
                    style={{
                      top: `${topPx}px`,
                      height: `${Math.max(6, rowHeight - 2)}px`,
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                    }}
                    className="pointer-events-none absolute rounded-[2px] border border-rose-300/80 bg-rose-500/65"
                  />
                );
              })}

              {/* Keyboard Insertion Cursor */}
              {isGridFocused && (
                <div
                  data-testid="piano-roll-cursor"
                  data-midi={cursor.midi}
                  data-beat={cursor.beat}
                  aria-hidden="true"
                  style={{
                    top: `${findClosestRowIndex(cursor.midi, midiRows, midiToRowIndex) * rowHeight + 1}px`,
                    height: `${Math.max(6, rowHeight - 2)}px`,
                    left: `${(cursor.beat / trackBeats) * 100}%`,
                    width: `${Math.max(0.5, (Math.min(stepBeats, trackBeats - cursor.beat) / trackBeats) * 100)}%`,
                  }}
                  className="pointer-events-none absolute z-10 rounded-[2px] border border-dashed border-[var(--mc-orange)] bg-[var(--mc-orange)]/15"
                />
              )}

              {/* Notes */}
              <div role="row" className="contents">
                {activeNotes.map((note, idx) => {
                  const isSelected = selectedIndices.has(idx);
                  const rowIdx = midiToRowIndex.get(note.midi) ?? 0;
                  const topPx = rowIdx * rowHeight + 1;
                  const leftPct = (note.start_beat / trackBeats) * 100;
                  const clippedDur = Math.min(note.duration_beats, trackBeats - note.start_beat);
                  const widthPct = Math.max(0.5, (clippedDur / trackBeats) * 100);
                  const velocityPct = Math.max(0, Math.min(100, (note.velocity / 127) * 100));
                  const showNotePitchText = rowHeight >= 18;
                  return (
                    <div
                      key={idx}
                      ref={(el) => {
                        if (el) {
                          noteRefs.current.set(idx, el);
                        } else {
                          noteRefs.current.delete(idx);
                        }
                      }}
                      role="gridcell"
                      tabIndex={idx === focusedNoteIndex ? 0 : -1}
                      aria-selected={isSelected}
                      aria-label={formatNoteAriaLabel(note)}
                      data-testid="piano-roll-note"
                      data-note-index={idx}
                      data-midi={note.midi}
                      data-start-beat={note.start_beat}
                      data-selected={isSelected ? "true" : "false"}
                      title={`${note.pitch} · vel ${note.velocity}`}
                      onFocus={() => {
                        setFocusedNoteIndex(idx);
                        setCursor({ midi: note.midi, beat: note.start_beat });
                      }}
                      onPointerDown={(event) => handleNotePointerDown(event, idx)}
                      onContextMenu={(event) => handleNoteContextMenu(event, idx)}
                      style={{
                        top: `${topPx}px`,
                        height: `${Math.max(6, rowHeight - 2)}px`,
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        backgroundColor: accentColor,
                      }}
                      className={`group absolute flex cursor-grab items-center overflow-hidden rounded-[2px] px-1 text-[8.5px] font-bold leading-none text-[#111214] outline-none focus-visible:z-20 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300 active:cursor-grabbing ${
                        isSelected
                          ? "ring-2 ring-white shadow-[0_0_0_1px_var(--mc-orange)] z-10"
                          : "border border-black/35"
                      }`}
                    >
                      {showNotePitchText && (
                        <span className="mc-mono pointer-events-none truncate">
                          {note.pitch}
                        </span>
                      )}
                      <div
                        data-testid="note-velocity-bar"
                        aria-hidden="true"
                        style={{ width: `${velocityPct}%` }}
                        className="pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-bl-[2px] bg-[#111214]/70"
                      />
                      <div
                        data-testid="note-resize-start-handle"
                        aria-hidden="true"
                        onPointerDown={(event) => handleResizePointerDown(event, idx, "start")}
                        className="absolute top-0 bottom-0 left-0 w-[6px] max-w-[30%] cursor-ew-resize rounded-l-[2px] bg-black/20 opacity-0 transition group-hover:opacity-100"
                      />
                      <div
                        data-testid="note-resize-handle"
                        aria-hidden="true"
                        onPointerDown={(event) => handleResizePointerDown(event, idx, "end")}
                        className="absolute top-0 right-0 bottom-0 w-[6px] max-w-[30%] cursor-ew-resize rounded-r-[2px] bg-black/20 opacity-0 transition group-hover:opacity-100"
                      />
                    </div>
                  );
                })}
              </div>

              {/* Marquee Selection Overlay */}
              {marqueeBounds && (
                <div
                  data-testid="piano-roll-marquee"
                  aria-hidden="true"
                  style={{
                    left: `${marqueeBounds.leftPct}%`,
                    width: `${marqueeBounds.widthPct}%`,
                    top: `${marqueeBounds.topPx}px`,
                    height: `${marqueeBounds.heightPx}px`,
                  }}
                  className="pointer-events-none absolute z-20 rounded-[2px] border border-[var(--mc-orange)] bg-[var(--mc-orange)]/20"
                />
              )}

              {/* Persistent Playhead / Edit Cursor */}
              <div
                ref={playheadRef}
                data-testid="piano-roll-playhead"
                aria-hidden="true"
                style={{ transform: playheadTransform }}
                className="pointer-events-none absolute inset-0 z-20 will-change-transform"
              >
                <div className="h-full w-[2px] bg-[var(--mc-playhead)]" />
              </div>
            </div>
          </div>
        </div>

        {/* Screen reader instructions & polite announcements */}
        <div id={gridInstructionsId} className="sr-only">
          Use arrow keys to navigate notes or move the insertion cursor. Press 1 or V for the Select
          tool and 2 or B for the Pencil tool. Press Enter to select a note, Shift+Enter to toggle
          multi-selection, Insert to add a note, brackets to step focus without clearing selection,
          Shift+Left or Shift+Right to resize selected notes, and Delete to remove selected notes.
        </div>
        <div
          aria-live="polite"
          aria-atomic="true"
          data-testid="piano-roll-live-region"
          className="sr-only"
        >
          {liveAnnouncement}
        </div>

        {/* Busy Overlay */}
        {isBusy && (
          <div
            role="status"
            aria-label={busyStatusLabel}
            className="absolute inset-0 z-40 flex items-center justify-center bg-black/50"
          >
            <Loader2 className="h-6 w-6 animate-spin text-[var(--mc-green)]" aria-hidden="true" />
          </div>
        )}
      </div>

      {/* Docked Collapsible Velocity Stalk Lane */}
      <div
        data-testid="velocity-lane"
        data-open={velocityLaneOpen ? "true" : "false"}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setVelocityFocusState((prev) =>
              prev.activeIndex === null ? prev : { ...prev, activeIndex: null },
            );
          }
        }}
        className="shrink-0 border-t border-[#2c2c32] bg-[#18181c] select-none"
      >
        <div className="flex min-h-6 items-center justify-between border-b border-[#24242a] bg-[#1d1d22] px-2 text-[9.5px]">
          <button
            type="button"
            aria-expanded={velocityLaneOpen}
            aria-label="Toggle velocity lane"
            onClick={() =>
              setVelocityLaneOpen((prev) => {
                const next = !prev;
                if (!next) {
                  setVelocityFocusState((focusPrev) =>
                    focusPrev.activeIndex === null ? focusPrev : { ...focusPrev, activeIndex: null },
                  );
                }
                return next;
              })
            }
            className="mc-hit-target inline-flex items-center gap-1 font-semibold uppercase tracking-[0.06em] text-[#a8a8b2] transition hover:text-white"
          >
            {velocityLaneOpen ? (
              <ChevronDown className="h-3 w-3 text-[#8a8a93]" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3 w-3 text-[#8a8a93]" aria-hidden="true" />
            )}
            <span>Velocity</span>
          </button>
          <div className="mc-mono flex items-center gap-1.5 text-[9px] text-[#8a8a93]">
            {velocityStepperTargetIndices.length > 0 && (
              <div className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Decrease velocity"
                  disabled={!canDecreaseVelocity}
                  onClick={() => handleVelocityStepperStep(-1)}
                  className="mc-hit-target inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--mc-text-muted)] transition hover:bg-[#232329] hover:text-[#e4e4e7] focus-visible:bg-[#232329] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Minus className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Increase velocity"
                  disabled={!canIncreaseVelocity}
                  onClick={() => handleVelocityStepperStep(1)}
                  className="mc-hit-target inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--mc-text-muted)] transition hover:bg-[#232329] hover:text-[#e4e4e7] focus-visible:bg-[#232329] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </div>
            )}
            <span
              ref={velocityReadoutRef}
              data-testid="velocity-readout"
              className={activeVelocityNote ? "font-semibold text-[#e8c47a]" : undefined}
            >
              {activeVelocityNote
                ? `${activeVelocityNote.pitch} · vel ${activeVelocityNote.velocity}`
                : defaultVelocityReadout}
            </span>
          </div>
        </div>

        {velocityLaneOpen && (
          <div
            ref={velocityScrollRef}
            className="overflow-x-hidden"
            style={scrollbarGutterPx > 0 ? { paddingRight: `${scrollbarGutterPx}px` } : undefined}
          >
            <div
              data-testid="velocity-lane-content"
              className="flex min-w-[640px]"
              style={{
                height: `${velocityLaneHeight}px`,
                ...(zoomedContentWidthPx ? { width: `${zoomedContentWidthPx}px` } : {}),
              }}
            >
              {/* 48px Left Gutter aligned with Piano Keyboard */}
              <div className="mc-mono sticky left-0 z-40 flex w-[48px] shrink-0 flex-col justify-between border-r border-[#2c2c32] bg-[#16161a] px-1.5 py-1 text-right text-[8px] leading-none text-[var(--mc-text-muted)]">
                <span>127</span>
                <span>64</span>
                <span>1</span>
              </div>

              {/* Velocity Stalk Canvas aligned with Beat Grid */}
              <div
                ref={velocityCanvasRef}
                data-testid="velocity-lane-canvas"
                onPointerDown={handleVelocityLanePointerDown}
                className="relative flex-1 cursor-crosshair overflow-hidden bg-[#17171b]"
                style={
                  {
                    height: `${velocityLaneHeight}px`,
                    "--vel-accent": accentColor,
                  } as React.CSSProperties
                }
              >
                {/* Horizontal velocity reference guides */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-1/4 border-t border-dashed border-[#26262e]"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-[#2a2a33]"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-3/4 border-t border-dashed border-[#24242c]"
                />

                {/* Vertical Beat Grid Lines */}
                {renderVerticalBeatGrid({
                  subdivisionCount,
                  stepBeats,
                  trackBeats,
                  barBorderClass: "border-[#464650]",
                  beatBorderClass: "border-[#2e2e36]",
                  subdivisionBorderClass: "border-[#222228]",
                  keyPrefix: "vel-grid-",
                  ariaHidden: false,
                })}

                {/* Velocity Stalks */}
                <div role="group" aria-label="Note velocities" className="absolute inset-0">
                  {activeNotes.map((note, idx) => {
                    const isSelected = selectedIndices.has(idx);
                    const isActive =
                      idx === activeVelocityNoteIndex || idx === focusedVelocityNoteIndex;
                    const leftPct = (note.start_beat / trackBeats) * 100;
                    const heightPct = Math.max(4, (note.velocity / 127) * 100);
                    const dimmed = selectedIndices.size > 0 && !isSelected && !isActive;
                    const zIndexClass = isActive ? "z-30" : isSelected ? "z-20" : "z-10";
                    const opacityClass = dimmed
                      ? "opacity-[0.35] hover:opacity-100"
                      : "opacity-100";
                    const barBgClass = isActive
                      ? "bg-white"
                      : "bg-[var(--vel-accent)] group-hover:bg-white";
                    const headBgClass =
                      isActive || isSelected
                        ? "bg-white"
                        : "bg-[var(--vel-accent)] group-hover:bg-white";
                    const headShadowClass = isActive
                      ? "shadow-[0_0_0_2px_var(--mc-orange)]"
                      : isSelected
                        ? "shadow-[0_0_0_1px_var(--mc-orange)] group-hover:shadow-[0_0_0_2px_var(--mc-orange)]"
                        : "group-hover:shadow-[0_0_0_2px_var(--mc-orange)]";
                    return (
                      <div
                        key={`vel-stalk-${idx}`}
                        ref={(el) => {
                          if (el) {
                            velocityStalkRefs.current.set(idx, el);
                          } else {
                            velocityStalkRefs.current.delete(idx);
                          }
                        }}
                        data-testid="velocity-stalk"
                        data-note-index={idx}
                        data-velocity={note.velocity}
                        data-selected={isSelected ? "true" : "false"}
                        data-active={isActive ? "true" : "false"}
                        role="slider"
                        tabIndex={idx === rovingVelocityNoteIndex ? 0 : -1}
                        aria-orientation="vertical"
                        aria-valuemin={1}
                        aria-valuemax={127}
                        aria-valuenow={note.velocity}
                        aria-valuetext={`${note.velocity} of 127`}
                        aria-disabled={isBusy}
                        aria-label={`${note.pitch}, beat ${formatBeatValue(note.start_beat)}, velocity ${note.velocity}`}
                        title={`${note.pitch} · vel ${note.velocity}`}
                        onFocus={() =>
                          setVelocityFocusState({
                            trackId: track.id,
                            activeIndex: idx,
                            rovingIndex: idx,
                          })
                        }
                        onKeyDown={(event) => handleVelocityStalkKeyDown(event, idx)}
                        onPointerDown={(event) => handleVelocityStalkPointerDown(event, idx)}
                        onPointerEnter={() => {
                          hoveredVelocityNoteIndexRef.current = idx;
                          if (!activeVelocityNote && velocityReadoutRef.current) {
                            velocityReadoutRef.current.textContent = `${note.pitch} · vel ${note.velocity}`;
                            velocityReadoutRef.current.className = "font-semibold text-[#e8c47a]";
                          }
                        }}
                        onPointerLeave={() => {
                          if (hoveredVelocityNoteIndexRef.current === idx) {
                            hoveredVelocityNoteIndexRef.current = null;
                            if (!activeVelocityNote && velocityReadoutRef.current) {
                              velocityReadoutRef.current.textContent = defaultVelocityReadout;
                              velocityReadoutRef.current.className = "";
                            }
                          }
                        }}
                        style={{ left: `${leftPct}%` }}
                        className={`mc-hit-target mc-focus-ring group absolute top-0 bottom-0 -ml-3 flex w-6 cursor-ns-resize items-end justify-center pt-[5px] hover:z-30 ${zIndexClass} ${opacityClass}`}
                      >
                        <div
                          style={{ height: `${heightPct}%` }}
                          className={`relative w-[2px] rounded-t-[1px] transition-[background-color] duration-75 ${barBgClass}`}
                        >
                          <span
                            className={`absolute -top-[3.5px] left-1/2 h-[7px] w-[7px] -translate-x-1/2 rounded-full border border-black/50 ${headBgClass} ${headShadowClass}`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Persistent Playhead in Velocity Lane */}
                <div
                  ref={velocityPlayheadRef}
                  data-testid="piano-roll-velocity-playhead"
                  aria-hidden="true"
                  style={{ transform: playheadTransform }}
                  className="pointer-events-none absolute inset-0 z-40 will-change-transform"
                >
                  <div className="h-full w-[2px] bg-[var(--mc-playhead)]" />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
