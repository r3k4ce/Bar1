import {
  ChevronDown,
  Layers,
  Loader2,
  Lock,
  Magnet,
  Maximize2,
  Minimize2,
  Music,
  SlidersHorizontal,
  Undo2,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  formatPlayheadTransform,
  usePlayheadTransform,
  type PlayheadStore,
} from "../audio/playheadStore";
import { barsToBeats, wrapBeat } from "../audio/scheduler";
import { getLockedBarState } from "../music/barLocks";
import { expandChordChart } from "../music/chords";
import {
  type ClipboardNote,
  addNoteAt,
  computePitchRange,
  copySelectedNotes,
  deleteSelectedNotes,
  duplicateSelectedNotes,
  findNotesInMarquee,
  getTrackAccentColor,
  moveSelectedNotes,
  notesEqual,
  nudgeSelectedNotes,
  pasteClipboardNotes,
  resizeSelectedNotes,
  setNotesVelocities,
  setSelectedNotesVelocity,
  transposeSelectedNotes,
} from "../music/pianoRollOps";
import { midiToPitch } from "../music/pitch";
import {
  FINE_NUDGE_BEATS,
  QUANTIZE_GRIDS,
  type QuantizeGrid,
  deduplicateAndSortNotes,
  getGridStepBeats,
  quantizeNotes,
  snapBeatToGrid,
} from "../music/quantize";
import { getScalePitchClasses, isBlackKey, rootToPitchClass } from "../music/scales";
import { getTrackBusyLabel, type TrackBusyMode } from "../music/trackRoles";
import type { InstrumentOption, KeyMode, NoteEvent, TrackData } from "../types/music";
import { isEditableEventTarget } from "../utils/dom";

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
  isBusy: boolean;
  busyMode?: TrackBusyMode;
  isPlaying: boolean;
  currentBeat?: number;
  playheadStore?: PlayheadStore;
  isExpanded: boolean;
  isDialogOpen: boolean;
  onCommitNotes(trackId: string, notes: NoteEvent[]): void;
  onUndo(trackId: string): void;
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

const KEYBOARD_WIDTH = 48;
const MIN_GRID_CONTAINER_WIDTH = 640;
const BASE_PX_PER_BEAT = 48;
const VELOCITY_LANE_HEIGHT = 76;

const HORIZONTAL_ZOOM_LEVELS = ["fit", "1x", "2x", "4x"] as const;
type HorizontalZoomLevel = (typeof HORIZONTAL_ZOOM_LEVELS)[number];

const HORIZONTAL_ZOOM_MULTIPLIER: Record<Exclude<HorizontalZoomLevel, "fit">, number> = {
  "1x": 1,
  "2x": 2,
  "4x": 4,
};

const ROW_HEIGHT_OPTIONS = [16, 20, 26] as const;
type RowHeightOption = (typeof ROW_HEIGHT_OPTIONS)[number];

let sessionClipboard: ClipboardNote[] = [];

function clientToGridCoords(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  trackBeats: number,
  minMidi: number,
  maxMidi: number,
  rowHeight: number,
): { beat: number; midi: number } {
  const rowCount = maxMidi - minMidi + 1;
  const width = rect.width > 0 ? rect.width : 1;
  const height = rect.height > 0 ? rect.height : rowCount * rowHeight;
  const relX = Math.max(0, Math.min(width, clientX - rect.left));
  const relY = Math.max(0, Math.min(height - 1, clientY - rect.top));
  const beat = (relX / width) * trackBeats;
  const rowIndex = Math.max(0, Math.min(rowCount - 1, Math.floor((relY / height) * rowCount)));
  return { beat, midi: maxMidi - rowIndex };
}

function clientToVelocity(clientY: number, rect: DOMRect): number {
  const height = rect.height > 0 ? rect.height : VELOCITY_LANE_HEIGHT;
  const ratio = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / height));
  return Math.max(1, Math.min(127, Math.round(1 + ratio * 126)));
}

function clientToLaneBeat(clientX: number, rect: DOMRect, trackBeats: number): number {
  const width = rect.width > 0 ? rect.width : 1;
  const relX = Math.max(0, Math.min(width, clientX - rect.left));
  return (relX / width) * trackBeats;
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

const TOOL_BUTTON_BASE =
  "inline-flex h-[22px] items-center gap-1 rounded-[3px] border px-2 text-[10px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40";

export function PianoRoll({
  track,
  tracks,
  trackIndex,
  instrument,
  instrumentById,
  keyRoot,
  keyMode,
  chords,
  canUndo,
  isBusy,
  busyMode,
  isPlaying,
  currentBeat = 0,
  playheadStore,
  isExpanded,
  isDialogOpen,
  onCommitNotes,
  onUndo,
  onPreviewNote,
  onSelectEditTrack,
  onSeekToBeat,
  onToggleBarLock,
  onToggleExpanded,
  onClose,
}: PianoRollProps) {
  const [grid, setGrid] = useState<QuantizeGrid>("1/16");
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [scaleHighlight, setScaleHighlight] = useState(true);
  const [showGhostNotes, setShowGhostNotes] = useState(true);
  const [horizontalZoom, setHorizontalZoom] = useState<HorizontalZoomLevel>("fit");
  const [rowHeight, setRowHeight] = useState<RowHeightOption>(16);
  const [velocityLaneOverride, setVelocityLaneOverride] = useState<boolean | null>(null);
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

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const velocityLaneRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const velocityPlayheadRef = useRef<HTMLDivElement | null>(null);
  const velDraggingRef = useRef(false);
  const velLatestNotesRef = useRef<NoteEvent[] | null>(null);
  const lastSeekBeatRef = useRef<number | null>(null);
  const zoomAnchorRef = useRef<{ beat: number; viewportX: number } | null>(null);
  const rowHeightRef = useRef<number>(rowHeight);

  const showVelocityLane = velocityLaneOverride ?? isExpanded;

  useLayoutEffect(() => {
    rowHeightRef.current = rowHeight;
  }, [rowHeight]);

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
  const midiRows = useMemo(() => {
    const rows: number[] = [];
    for (let midi = pitchRange.maxMidi; midi >= pitchRange.minMidi; midi -= 1) {
      rows.push(midi);
    }
    return rows;
  }, [pitchRange.maxMidi, pitchRange.minMidi]);

  const scalePitchClasses = useMemo(
    () => getScalePitchClasses(keyRoot, keyMode),
    [keyRoot, keyMode],
  );
  const rootPc = useMemo(() => rootToPitchClass(keyRoot), [keyRoot]);

  // Auto-scroll to the track's median pitch when opening or switching tracks.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    const centerRow = pitchRange.maxMidi - pitchRange.initialCenterMidi;
    const targetTop = Math.max(0, centerRow * rowHeightRef.current - container.clientHeight / 2);
    container.scrollTop = targetTop;
  }, [track.id, pitchRange.initialCenterMidi, pitchRange.maxMidi]);

  const zoomedGridWidthPx =
    horizontalZoom === "fit"
      ? null
      : Math.round(trackBeats * BASE_PX_PER_BEAT * HORIZONTAL_ZOOM_MULTIPLIER[horizontalZoom]);

  const innerContainerStyle = useMemo(
    () =>
      zoomedGridWidthPx === null
        ? { minWidth: `${MIN_GRID_CONTAINER_WIDTH}px`, width: "100%" }
        : {
            minWidth: "100%",
            width: `${Math.max(MIN_GRID_CONTAINER_WIDTH, KEYBOARD_WIDTH + zoomedGridWidthPx)}px`,
          },
    [zoomedGridWidthPx],
  );

  // Ctrl/Cmd + wheel horizontal zoom anchored on pointer beat.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }
      event.preventDefault();
      const direction = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0;
      if (direction === 0) {
        return;
      }
      const containerRect = container.getBoundingClientRect();
      const gridRect = gridRef.current?.getBoundingClientRect();
      if (gridRect && gridRect.width > 0) {
        const pointerBeat = Math.max(
          0,
          Math.min(trackBeats, ((event.clientX - gridRect.left) / gridRect.width) * trackBeats),
        );
        zoomAnchorRef.current = {
          beat: pointerBeat,
          viewportX: event.clientX - containerRect.left,
        };
      }
      setHorizontalZoom((prev) => {
        const currentIdx = HORIZONTAL_ZOOM_LEVELS.indexOf(prev);
        const nextIdx = Math.max(
          0,
          Math.min(HORIZONTAL_ZOOM_LEVELS.length - 1, currentIdx + direction),
        );
        return HORIZONTAL_ZOOM_LEVELS[nextIdx] ?? prev;
      });
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [trackBeats]);

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    zoomAnchorRef.current = null;
    if (!anchor) {
      return;
    }
    const container = scrollContainerRef.current;
    const gridEl = gridRef.current;
    if (!container || !gridEl) {
      return;
    }
    const nextGridWidth =
      gridEl.clientWidth ||
      gridEl.getBoundingClientRect().width ||
      zoomedGridWidthPx ||
      MIN_GRID_CONTAINER_WIDTH - KEYBOARD_WIDTH;
    const targetBeatPx = (anchor.beat / trackBeats) * nextGridWidth;
    container.scrollLeft = Math.max(0, KEYBOARD_WIDTH + targetBeatPx - anchor.viewportX);
  }, [horizontalZoom, trackBeats, zoomedGridWidthPx]);

  const handleSeek = useCallback(
    (beat: number) => {
      lastSeekBeatRef.current = beat;
      onSeekToBeat?.(beat);
    },
    [onSeekToBeat],
  );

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

  const handleDeleteSelected = useCallback(() => {
    if (isBusy || selectedIndices.size === 0) {
      return;
    }
    const result = deleteSelectedNotes(activeNotes, selectedIndices);
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(new Set());
    }
  }, [activeNotes, isBusy, onCommitNotes, selectedIndices, setSelectedIndices, track.id]);

  const handleDuplicateSelected = useCallback(() => {
    if (isBusy || selectedIndices.size === 0) {
      return;
    }
    const result = duplicateSelectedNotes(activeNotes, selectedIndices, trackBeats, stepBeats);
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(result.duplicatedIndices);
    }
  }, [
    activeNotes,
    isBusy,
    onCommitNotes,
    selectedIndices,
    setSelectedIndices,
    stepBeats,
    track.id,
    trackBeats,
  ]);

  const handleCopySelected = useCallback(() => {
    if (isBusy || selectedIndices.size === 0) {
      return;
    }
    const copied = copySelectedNotes(activeNotes, selectedIndices);
    if (copied.length > 0) {
      sessionClipboard = copied;
    }
  }, [activeNotes, isBusy, selectedIndices]);

  const handlePasteClipboard = useCallback(() => {
    if (isBusy || sessionClipboard.length === 0) {
      return;
    }
    let targetBeat: number;
    if (isPlaying) {
      const rawBeat = playheadStore ? playheadStore.getBeat() : currentBeat;
      const wrapped = wrapBeat(rawBeat, trackBeats);
      targetBeat = snapEnabled ? snapBeatToGrid(wrapped, stepBeats, trackBeats) : wrapped;
    } else if (lastSeekBeatRef.current !== null) {
      targetBeat = lastSeekBeatRef.current;
    } else if (playheadStore && playheadStore.getBeat() > 0) {
      targetBeat = wrapBeat(playheadStore.getBeat(), trackBeats);
    } else {
      targetBeat = currentBeat;
    }
    const result = pasteClipboardNotes(activeNotes, sessionClipboard, targetBeat, trackBeats);
    if (result.changed) {
      onCommitNotes(track.id, result.notes);
      setSelectedIndices(result.pastedIndices);
    }
  }, [
    activeNotes,
    currentBeat,
    isBusy,
    isPlaying,
    onCommitNotes,
    playheadStore,
    setSelectedIndices,
    snapEnabled,
    stepBeats,
    track.id,
    trackBeats,
  ]);

  // Global keyboard shortcuts while Piano Roll is open (never intercept Space).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isDialogOpen || isBusy || isEditableEventTarget(event.target)) {
        return;
      }

      const keyLower = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      if (mod && keyLower === "a") {
        event.preventDefault();
        setSelectedIndices(new Set(activeNotes.map((_, idx) => idx)));
        return;
      }

      if (mod && !event.shiftKey && keyLower === "c") {
        if (selectedIndices.size > 0) {
          event.preventDefault();
          handleCopySelected();
        }
        return;
      }

      if (mod && !event.shiftKey && keyLower === "v") {
        if (sessionClipboard.length > 0) {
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

      if (mod && !event.shiftKey && keyLower === "z") {
        event.preventDefault();
        if (canUndo) {
          onUndo(track.id);
        }
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedIndices.size > 0) {
          event.preventDefault();
          handleDeleteSelected();
        }
        return;
      }

      if (!mod && !event.altKey && keyLower === "q") {
        event.preventDefault();
        handleQuantize();
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        if (selectedIndices.size > 0) {
          setSelectedIndices(new Set());
        } else {
          onClose();
        }
        return;
      }

      if (selectedIndices.size === 0) {
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const useGrid = snapEnabled && !event.altKey;
        const delta = (event.key === "ArrowRight" ? 1 : -1) * (useGrid ? stepBeats : FINE_NUDGE_BEATS);
        const result = nudgeSelectedNotes(activeNotes, selectedIndices, delta, trackBeats);
        if (result.changed) {
          onCommitNotes(track.id, result.notes);
          setSelectedIndices(
            remapSelectionToFinalized(result.movedNotes, selectedIndices, result.notes),
          );
        }
        return;
      }

      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const semitones = (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 12 : 1);
        const result = transposeSelectedNotes(activeNotes, selectedIndices, semitones);
        if (result.changed) {
          const anchorIdx = selectedIndices.values().next().value;
          const movedAnchor = anchorIdx !== undefined ? result.movedNotes[anchorIdx] : undefined;
          onCommitNotes(track.id, result.notes);
          if (movedAnchor) {
            onPreviewNote(track.instrument_id, movedAnchor.midi, movedAnchor.velocity);
          }
          setSelectedIndices(
            remapSelectionToFinalized(result.movedNotes, selectedIndices, result.notes),
          );
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeNotes,
    canUndo,
    handleCopySelected,
    handleDeleteSelected,
    handleDuplicateSelected,
    handlePasteClipboard,
    handleQuantize,
    isBusy,
    isDialogOpen,
    onClose,
    onCommitNotes,
    onPreviewNote,
    onUndo,
    selectedIndices,
    setSelectedIndices,
    snapEnabled,
    stepBeats,
    track.id,
    track.instrument_id,
    trackBeats,
  ]);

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

    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const startCoords = clientToGridCoords(
      event.clientX,
      event.clientY,
      rect,
      trackBeats,
      pitchRange.minMidi,
      pitchRange.maxMidi,
      rowHeight,
    );
    const snapshot = activeNotes.map((n) => ({ ...n }));
    const anchorOrig = snapshot[noteIndex]!;
    let lastPreviewMidi = anchorOrig.midi;
    let latestNotes = snapshot;

    const handleMove = (moveEvent: PointerEvent) => {
      const currentRect = gridRef.current?.getBoundingClientRect() ?? rect;
      const moveCoords = clientToGridCoords(
        moveEvent.clientX,
        moveEvent.clientY,
        currentRect,
        trackBeats,
        pitchRange.minMidi,
        pitchRange.maxMidi,
        rowHeight,
      );
      const rawTargetBeat = anchorOrig.start_beat + (moveCoords.beat - startCoords.beat);
      const rawDeltaMidi = moveCoords.midi - startCoords.midi;
      const nextNotes = moveSelectedNotes(
        snapshot,
        workingSelection,
        noteIndex,
        rawTargetBeat,
        rawDeltaMidi,
        {
          snap: snapEnabled && !moveEvent.altKey,
          stepBeats,
          trackBeats,
        },
      );
      latestNotes = nextNotes;
      setDraftState({ trackId: track.id, baseNotes: track.notes, notes: nextNotes });

      const nextAnchorMidi = nextNotes[noteIndex]?.midi;
      if (nextAnchorMidi !== undefined && nextAnchorMidi !== lastPreviewMidi) {
        lastPreviewMidi = nextAnchorMidi;
        onPreviewNote(track.instrument_id, nextAnchorMidi, anchorOrig.velocity);
      }
    };

    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      setDraftState(null);
      if (!notesEqual(snapshot, latestNotes)) {
        const finalized = deduplicateAndSortNotes(latestNotes);
        commitNotes(latestNotes, remapSelectionToFinalized(latestNotes, workingSelection, finalized));
      }
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const handleResizePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    noteIndex: number,
  ) => {
    if (event.button !== 0 || isBusy) {
      return;
    }
    event.stopPropagation();

    const workingSelection = selectedIndices.has(noteIndex)
      ? new Set(selectedIndices)
      : new Set([noteIndex]);
    setSelectedIndices(workingSelection);

    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const snapshot = activeNotes.map((n) => ({ ...n }));
    let latestNotes = snapshot;

    const handleMove = (moveEvent: PointerEvent) => {
      const currentRect = gridRef.current?.getBoundingClientRect() ?? rect;
      const moveCoords = clientToGridCoords(
        moveEvent.clientX,
        moveEvent.clientY,
        currentRect,
        trackBeats,
        pitchRange.minMidi,
        pitchRange.maxMidi,
        rowHeight,
      );
      const nextNotes = resizeSelectedNotes(
        snapshot,
        workingSelection,
        noteIndex,
        moveCoords.beat,
        {
          snap: snapEnabled && !moveEvent.altKey,
          stepBeats,
          trackBeats,
        },
      );
      latestNotes = nextNotes;
      setDraftState({ trackId: track.id, baseNotes: track.notes, notes: nextNotes });
    };

    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      setDraftState(null);
      if (!notesEqual(snapshot, latestNotes)) {
        commitNotes(latestNotes);
      }
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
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
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const baseSelection = event.shiftKey ? new Set(selectedIndices) : new Set<number>();
    if (!event.shiftKey) {
      setSelectedIndices(new Set());
    }

    const startCoords = clientToGridCoords(
      event.clientX,
      event.clientY,
      rect,
      trackBeats,
      pitchRange.minMidi,
      pitchRange.maxMidi,
      rowHeight,
    );

    const handleMove = (moveEvent: PointerEvent) => {
      const currentRect = gridRef.current?.getBoundingClientRect() ?? rect;
      const moveCoords = clientToGridCoords(
        moveEvent.clientX,
        moveEvent.clientY,
        currentRect,
        trackBeats,
        pitchRange.minMidi,
        pitchRange.maxMidi,
        rowHeight,
      );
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
      setSelectedIndices(combined);
    };

    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      setMarquee(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const handleGridDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (isBusy) {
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
      pitchRange.minMidi,
      pitchRange.maxMidi,
      rowHeight,
    );
    const added = addNoteAt(activeNotes, coords.midi, coords.beat, {
      snap: snapEnabled && !event.altKey,
      stepBeats,
      trackBeats,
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

  const startVelocityDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    anchorNoteIndex: number | null,
  ) => {
    if (event.button !== 0 || isBusy) {
      return;
    }
    if (anchorNoteIndex !== null) {
      event.stopPropagation();
    }
    const rect = velocityLaneRef.current?.getBoundingClientRect();
    if (!rect || activeNotes.length === 0) {
      return;
    }

    const snapshot = activeNotes.map((n) => ({ ...n }));
    const pendingUpdates = new Map<number, number>();
    let latestNotes = snapshot;
    const startClientX = event.clientX;
    let prevBeat = clientToLaneBeat(event.clientX, rect, trackBeats);
    let prevVel = clientToVelocity(event.clientY, rect);
    let sweeping = anchorNoteIndex === null;

    const applyPending = () => {
      const result = setNotesVelocities(snapshot, pendingUpdates);
      latestNotes = result.notes;
      setDraftState({ trackId: track.id, baseNotes: track.notes, notes: result.notes });
    };

    const applySweepSegment = (
      fromBeat: number,
      fromVel: number,
      toBeat: number,
      toVel: number,
      currentRect: DOMRect,
    ): boolean => {
      const minBeat = Math.min(fromBeat, toBeat);
      const maxBeat = Math.max(fromBeat, toBeat);
      const beatTol = (6 / Math.max(1, currentRect.width)) * trackBeats;
      const span = toBeat - fromBeat;
      let touched = false;
      for (let i = 0; i < snapshot.length; i += 1) {
        const note = snapshot[i]!;
        if (note.start_beat >= minBeat - beatTol && note.start_beat <= maxBeat + beatTol) {
          const t =
            Math.abs(span) < 1e-6
              ? 1
              : Math.max(0, Math.min(1, (note.start_beat - fromBeat) / span));
          const interpVel = Math.round(fromVel + (toVel - fromVel) * t);
          pendingUpdates.set(i, Math.max(1, Math.min(127, interpVel)));
          touched = true;
        }
      }
      return touched;
    };

    if (anchorNoteIndex !== null) {
      if (!selectedIndices.has(anchorNoteIndex)) {
        setSelectedIndices(new Set([anchorNoteIndex]));
      }
      pendingUpdates.set(anchorNoteIndex, prevVel);
      applyPending();
    } else if (applySweepSegment(prevBeat, prevVel, prevBeat, prevVel, rect)) {
      applyPending();
    }

    const handleMove = (moveEvent: PointerEvent) => {
      const currentRect = velocityLaneRef.current?.getBoundingClientRect() ?? rect;
      const currBeat = clientToLaneBeat(moveEvent.clientX, currentRect, trackBeats);
      const currVel = clientToVelocity(moveEvent.clientY, currentRect);

      if (!sweeping && anchorNoteIndex !== null && Math.abs(moveEvent.clientX - startClientX) > 6) {
        sweeping = true;
      }

      if (sweeping) {
        if (applySweepSegment(prevBeat, prevVel, currBeat, currVel, currentRect)) {
          applyPending();
        }
      } else if (anchorNoteIndex !== null) {
        pendingUpdates.set(anchorNoteIndex, currVel);
        applyPending();
      }

      prevBeat = currBeat;
      prevVel = currVel;
    };

    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      setDraftState(null);
      if (!notesEqual(snapshot, latestNotes)) {
        onCommitNotes(track.id, latestNotes);
      }
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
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

  const subdivisionCount = Math.max(1, Math.round(trackBeats / stepBeats));
  const totalHeight = midiRows.length * rowHeight;

  usePlayheadTransform(playheadRef, isPlaying, playheadStore, trackBeats);
  usePlayheadTransform(
    velocityPlayheadRef,
    isPlaying && showVelocityLane,
    playheadStore,
    trackBeats,
  );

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
  const busyStatusLabel = getTrackBusyLabel(busyMode, track.name);

  const marqueeBounds = marquee
    ? {
        leftPct: (Math.min(marquee.startBeat, marquee.currentBeat) / trackBeats) * 100,
        widthPct: (Math.abs(marquee.currentBeat - marquee.startBeat) / trackBeats) * 100,
        topPx: (pitchRange.maxMidi - Math.max(marquee.startMidi, marquee.currentMidi)) * rowHeight,
        heightPx: (Math.abs(marquee.startMidi - marquee.currentMidi) + 1) * rowHeight,
      }
    : null;

  return (
    <section
      aria-label={`Piano Roll for ${track.name}`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[4px] border border-[#242424] bg-[var(--mc-panel)]"
    >
      {/* Header Bar */}
      <div
        className="flex flex-wrap items-center gap-2 border-b border-[#2c2c2c] px-2 py-1"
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
            <span className="relative inline-flex items-center">
              <select
                aria-label="Edit track"
                value={track.id}
                onChange={(event) => onSelectEditTrack(event.target.value)}
                className="mc-select h-[22px] max-w-[220px] appearance-none rounded-[3px] border border-[#2f2f34] bg-[#232327] py-0 pl-2 pr-6 text-[10.5px] font-semibold text-[#ececef] outline-none"
              >
                {tracks.map((item) => {
                  const instName = instrumentById(item.instrument_id)?.label ?? item.instrument_id;
                  return (
                    <option key={item.id} value={item.id}>
                      {item.name} · {instName}
                    </option>
                  );
                })}
              </select>
              <ChevronDown
                className="mc-select-chevron pointer-events-none absolute right-1.5 h-3 w-3 text-[#8a8a93]"
                aria-hidden="true"
              />
            </span>
          ) : (
            <span className="truncate text-[10.5px] font-semibold text-[#ececef]">
              {track.name} <span className="text-[#9e9ea6]">· {instrumentLabel}</span>
            </span>
          )}
          <span className="mc-mono rounded-[2px] border border-[#2c2c32] bg-[#202024] px-1.5 py-0.5 text-[9px] font-semibold text-[#a8a8b2]">
            {track.bars}B
          </span>
        </div>

        {/* Center Controls */}
        <div className="flex flex-wrap items-center gap-1.5 sm:mx-auto">
          <span className="relative inline-flex items-center">
            <select
              aria-label="Quantize grid"
              value={grid}
              onChange={(event) => setGrid(event.target.value as QuantizeGrid)}
              className="mc-select mc-mono h-[22px] appearance-none rounded-[3px] border border-[#2f2f34] bg-[#232327] py-0 pl-2 pr-5 text-[10px] font-semibold text-[#e4e4e7] outline-none"
            >
              {QUANTIZE_GRIDS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown
              className="mc-select-chevron pointer-events-none absolute right-1 h-3 w-3 text-[#8a8a93]"
              aria-hidden="true"
            />
          </span>

          <button
            type="button"
            aria-pressed={snapEnabled}
            aria-label="Snap to grid"
            title="Snap to grid — hold Alt while dragging to move freely"
            onClick={() => setSnapEnabled((prev) => !prev)}
            className={`${TOOL_BUTTON_BASE} ${
              snapEnabled
                ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]"
                : "border-[#2e2e34] bg-[#232327] text-[#9e9ea6] hover:text-[#e4e4e7]"
            }`}
          >
            <Magnet className="h-3 w-3" aria-hidden="true" />
            Snap
          </button>

          <button
            type="button"
            disabled={isBusy || activeNotes.length === 0}
            onClick={handleQuantize}
            title="Quantize notes to active grid (Q)"
            className={`${TOOL_BUTTON_BASE} border-[#e0861c] bg-[var(--mc-orange)] text-[#161618] hover:bg-[#ffb057]`}
          >
            <Wand2 className="h-3 w-3" aria-hidden="true" />
            {quantizeLabel}
          </button>

          <button
            type="button"
            aria-pressed={scaleHighlight}
            aria-label="Highlight scale"
            title={`Highlight ${keyRoot} ${keyMode} scale rows`}
            onClick={() => setScaleHighlight((prev) => !prev)}
            className={`${TOOL_BUTTON_BASE} ${
              scaleHighlight
                ? "border-[#4b7c35] bg-[#222c1e] text-[var(--mc-green)]"
                : "border-[#2e2e34] bg-[#232327] text-[#9e9ea6] hover:text-[#e4e4e7]"
            }`}
          >
            <Music className="h-3 w-3" aria-hidden="true" />
            Scale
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
                  ? "border-[#4c5564] bg-[#232832] text-[#a5c8ff]"
                  : "border-[#2e2e34] bg-[#232327] text-[#9e9ea6] hover:text-[#e4e4e7]"
              }`}
            >
              <Layers className="h-3 w-3" aria-hidden="true" />
              Ghost
            </button>
          )}

          <button
            type="button"
            aria-pressed={showVelocityLane}
            aria-label="Velocity lane"
            title="Toggle per-note velocity lane"
            onClick={() => setVelocityLaneOverride(!showVelocityLane)}
            className={`${TOOL_BUTTON_BASE} ${
              showVelocityLane
                ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]"
                : "border-[#2e2e34] bg-[#232327] text-[#9e9ea6] hover:text-[#e4e4e7]"
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
            Vel
          </button>

          <div
            role="group"
            aria-label="Horizontal zoom"
            className="inline-flex h-[22px] items-center overflow-hidden rounded-[3px] border border-[#2f2f34] bg-[#232327]"
          >
            {HORIZONTAL_ZOOM_LEVELS.map((level) => {
              const active = horizontalZoom === level;
              const label = level === "fit" ? "Fit" : level;
              return (
                <button
                  key={level}
                  type="button"
                  aria-pressed={active}
                  aria-label={`Horizontal zoom ${label}`}
                  title={`Horizontal zoom ${label} (Ctrl/Cmd + Wheel)`}
                  onClick={() => setHorizontalZoom(level)}
                  className={`mc-mono h-full px-1.5 text-[9.5px] font-semibold transition ${
                    active
                      ? "bg-[#32323a] text-[var(--mc-orange)]"
                      : "text-[#9e9ea6] hover:text-[#e4e4e7]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <span className="relative inline-flex items-center">
            <select
              aria-label="Row height"
              title="Vertical row height"
              value={rowHeight}
              onChange={(event) => setRowHeight(Number(event.target.value) as RowHeightOption)}
              className="mc-select mc-mono h-[22px] appearance-none rounded-[3px] border border-[#2f2f34] bg-[#232327] py-0 pl-1.5 pr-5 text-[10px] font-semibold text-[#e4e4e7] outline-none"
            >
              {ROW_HEIGHT_OPTIONS.map((px) => (
                <option key={px} value={px}>
                  {px}px
                </option>
              ))}
            </select>
            <ChevronDown
              className="mc-select-chevron pointer-events-none absolute right-1 h-3 w-3 text-[#8a8a93]"
              aria-hidden="true"
            />
          </span>

          {selectedAvgVelocity !== null && (
            <div className="inline-flex h-[22px] items-center gap-1.5 rounded-[3px] border border-[#2f2f34] bg-[#232327] px-2 text-[10px] text-[#d4d4d8]">
              <label
                htmlFor="piano-roll-velocity"
                className="text-[9px] font-semibold uppercase tracking-[0.05em] text-[#9e9ea6]"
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
                className="h-1 w-16 cursor-pointer accent-[var(--mc-orange)]"
              />
              <span className="mc-mono w-6 text-right text-[9.5px] font-semibold text-[#e8c47a]">
                {selectedAvgVelocity}
              </span>
            </div>
          )}

          <button
            type="button"
            disabled={!canUndo || isBusy}
            aria-label={`Undo ${track.name}`}
            title="Undo last edit (Ctrl/Cmd+Z)"
            onClick={() => onUndo(track.id)}
            className={`${TOOL_BUTTON_BASE} border-[#2e2e34] bg-[#232327] text-[#d4d4d8] hover:border-[#4b4b54] hover:text-white`}
          >
            <Undo2 className="h-3 w-3" aria-hidden="true" />
            Undo
          </button>
        </div>

        {/* Right Controls */}
        <div className="ml-auto flex items-center gap-1 sm:ml-0">
          <button
            type="button"
            aria-pressed={isExpanded}
            aria-label={isExpanded ? "Split view with Channel Rack" : "Expand piano roll"}
            onClick={onToggleExpanded}
            className={`${TOOL_BUTTON_BASE} border-[#2e2e34] bg-[#232327] text-[#d4d4d8] hover:border-[#4b4b54] hover:text-white`}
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

          <button
            type="button"
            aria-label="Close piano roll"
            title="Close piano roll (Esc)"
            onClick={onClose}
            className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-[3px] border border-[#2e2e34] bg-[#232327] text-[#a1a1aa] transition hover:border-[#4b4b54] hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable Piano Roll Viewport */}
      <div
        ref={scrollContainerRef}
        data-testid="piano-roll-scroll-container"
        className="relative min-h-0 flex-1 overflow-auto bg-[#1b1b1e] select-none"
      >
        <div
          data-testid="piano-roll-inner-container"
          data-horizontal-zoom={horizontalZoom}
          data-row-height={rowHeight}
          style={innerContainerStyle}
        >
          {/* Sticky Bar/Beat Ruler */}
          <div className="sticky top-0 z-20 flex h-[22px] border-b border-[#2c2c32] bg-[#202024]">
            <div className="sticky left-0 z-30 flex w-[48px] shrink-0 items-center justify-center border-r border-[#2c2c32] bg-[#1c1c20] text-[8.5px] font-semibold uppercase tracking-[0.06em] text-[#7a7a84]">
              Pitch
            </div>
            <div className="relative flex-1">
              {Array.from({ length: track.bars }, (_, barIndex) => {
                const barStartBeat = barIndex * 4;
                const leftPct = (barStartBeat / trackBeats) * 100;
                const barChord = expandedChords[barIndex] ?? "";
                const isLocked = lockedBarSet.has(barIndex);
                return (
                  <div
                    key={`bar-${barIndex}`}
                    style={{ left: `${leftPct}%`, width: `${(4 / trackBeats) * 100}%` }}
                    className={`mc-mono absolute top-0 bottom-0 flex items-center border-l border-[#44444d] text-[9px] leading-[22px] ${
                      isLocked ? "bg-[#2f2618]" : ""
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={`Play from Bar ${barIndex + 1}`}
                      title={
                        barChord
                          ? `Play from Bar ${barIndex + 1} (${barChord})`
                          : `Play from Bar ${barIndex + 1}`
                      }
                      onClick={() => handleSeek(barStartBeat)}
                      className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-hidden pl-1 pr-1 text-left font-bold text-[#d4d4d8] transition hover:bg-[#2a2a30] hover:text-white"
                    >
                      <span className="shrink-0">Bar {barIndex + 1}</span>
                      {barChord && (
                        <span className="truncate font-semibold text-[#e8c47a]">{barChord}</span>
                      )}
                    </button>
                    {[1, 2, 3].map((beatOffset) => {
                      const beat = barStartBeat + beatOffset;
                      const beatNum = beatOffset + 1;
                      const isBeat4WithLock = beatOffset === 3 && Boolean(onToggleBarLock);
                      return (
                        <div
                          key={beat}
                          className="flex h-full min-w-0 flex-1 items-center border-l border-[#2b2b31]"
                        >
                          <button
                            type="button"
                            aria-label={`Play from Bar ${barIndex + 1} Beat ${beatNum}`}
                            title={`Play from Bar ${barIndex + 1}, Beat ${beatNum}`}
                            onClick={() => handleSeek(beat)}
                            className="flex h-full min-w-0 flex-1 items-center pl-1 text-left text-[#6d6d76] transition hover:bg-[#2a2a30] hover:text-[#e4e4e7]"
                          >
                            {beatNum}
                          </button>
                          {isBeat4WithLock && (
                            <button
                              type="button"
                              aria-pressed={isLocked}
                              aria-label={`${isLocked ? "Unlock" : "Lock"} Bar ${barIndex + 1} of ${track.name}`}
                              title={
                                isLocked
                                  ? `Unlock Bar ${barIndex + 1} (locked for AI regeneration)`
                                  : `Lock Bar ${barIndex + 1} for AI regeneration`
                              }
                              onClick={(event) => {
                                event.stopPropagation();
                                onToggleBarLock!(track.id, barIndex);
                              }}
                              className={`mr-1 inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[2px] border transition ${
                                isLocked
                                  ? "border-amber-500/70 bg-[#3a2d18] text-[#f5c163] hover:border-amber-400"
                                  : "border-[#3a3a44] bg-[#25252b] text-[#7c7c86] hover:border-[#6a6a75] hover:text-[#e4e4e7]"
                              }`}
                            >
                              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Keys + Note Grid */}
          <div className="relative flex" style={{ height: `${totalHeight}px` }}>
            {/* Sticky Left Piano Keyboard */}
            <div className="sticky left-0 z-10 w-[48px] shrink-0 border-r border-[#2c2c32] bg-[#18181b]">
              {midiRows.map((midi) => {
                const black = isBlackKey(midi);
                const isOctaveC = midi % 12 === 0;
                const isRoot = scaleHighlight && midi % 12 === rootPc;
                const pitchLabel = midiToPitch(midi);
                return (
                  <button
                    key={midi}
                    type="button"
                    aria-label={`Audition ${pitchLabel}`}
                    onClick={() => onPreviewNote(track.instrument_id, midi)}
                    style={{ height: `${rowHeight}px` }}
                    className={`flex w-full items-center justify-between border-b border-[#242429] px-1.5 text-left text-[8.5px] leading-none transition hover:brightness-125 ${
                      black
                        ? "bg-[#151518] text-[#7c7c86]"
                        : "bg-[#26262b] text-[#b4b4bd]"
                    }`}
                  >
                    <span className="mc-mono">{isOctaveC ? pitchLabel : ""}</span>
                    {isRoot && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[var(--mc-green)]/80"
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
              data-testid="piano-roll-grid"
              onPointerDown={handleGridPointerDown}
              onDoubleClick={handleGridDoubleClick}
              className="relative flex-1 cursor-crosshair overflow-hidden"
              style={{ height: `${totalHeight}px` }}
            >
              {/* Pitch Rows */}
              {midiRows.map((midi) => {
                const black = isBlackKey(midi);
                const inScale = scaleHighlight && scalePitchClasses.has(((midi % 12) + 12) % 12);
                let rowBg = black ? "bg-[#18181c]" : "bg-[#1f1f24]";
                if (scaleHighlight) {
                  rowBg = inScale
                    ? black
                      ? "bg-[#202325]"
                      : "bg-[#26292c]"
                    : "bg-[#151518]";
                }
                return (
                  <div
                    key={midi}
                    data-midi={midi}
                    data-in-scale={inScale ? "true" : "false"}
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
              {Array.from({ length: subdivisionCount }, (_, idx) => {
                const beat = idx * stepBeats;
                const leftPct = (beat / trackBeats) * 100;
                const isBar = Math.abs(beat % 4) < 1e-4;
                const isBeat = Math.abs(beat % 1) < 1e-4;
                return (
                  <div
                    key={idx}
                    style={{ left: `${leftPct}%` }}
                    className={`pointer-events-none absolute top-0 bottom-0 border-l ${
                      isBar
                        ? "border-[#464650]"
                        : isBeat
                          ? "border-[#32323a]"
                          : "border-[#26262c]"
                    }`}
                  />
                );
              })}

              {/* Ghost Notes from other unmuted tracks */}
              {ghostNotes.map(({ note, startBeat, color }, idx) => {
                const rowIdx = pitchRange.maxMidi - note.midi;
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
                      height: `${rowHeight - 4}px`,
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      backgroundColor: color,
                      opacity: 0.18,
                    }}
                    className="pointer-events-none absolute rounded-[2px] border border-white/25"
                  />
                );
              })}

              {/* Notes */}
              {activeNotes.map((note, idx) => {
                const isSelected = selectedIndices.has(idx);
                const rowIdx = pitchRange.maxMidi - note.midi;
                const topPx = rowIdx * rowHeight + 1;
                const leftPct = (note.start_beat / trackBeats) * 100;
                const clippedDur = Math.min(note.duration_beats, trackBeats - note.start_beat);
                const widthPct = Math.max(0.5, (clippedDur / trackBeats) * 100);
                const opacity = 0.55 + (note.velocity / 127) * 0.45;
                return (
                  <div
                    key={idx}
                    data-testid="piano-roll-note"
                    data-note-index={idx}
                    data-midi={note.midi}
                    data-start-beat={note.start_beat}
                    data-selected={isSelected ? "true" : "false"}
                    title={`${note.pitch} · vel ${note.velocity}`}
                    onPointerDown={(event) => handleNotePointerDown(event, idx)}
                    onContextMenu={(event) => handleNoteContextMenu(event, idx)}
                    style={{
                      top: `${topPx}px`,
                      height: `${rowHeight - 2}px`,
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      backgroundColor: accentColor,
                      opacity,
                    }}
                    className={`group absolute flex cursor-grab items-center rounded-[2px] px-1 text-[8.5px] font-bold leading-none text-[#111214] active:cursor-grabbing ${
                      isSelected
                        ? "ring-2 ring-white shadow-[0_0_0_1px_var(--mc-orange)] z-10"
                        : "border border-black/35"
                    }`}
                  >
                    <span className="mc-mono pointer-events-none truncate">
                      {note.pitch}
                    </span>
                    <div
                      data-testid="note-resize-handle"
                      onPointerDown={(event) => handleResizePointerDown(event, idx)}
                      className="absolute top-0 right-0 bottom-0 w-[6px] cursor-ew-resize rounded-r-[2px] bg-black/20 opacity-0 transition group-hover:opacity-100"
                    />
                  </div>
                );
              })}

              {/* Marquee Selection Overlay */}
              {marqueeBounds && (
                <div
                  data-testid="piano-roll-marquee"
                  style={{
                    left: `${marqueeBounds.leftPct}%`,
                    width: `${marqueeBounds.widthPct}%`,
                    top: `${marqueeBounds.topPx}px`,
                    height: `${marqueeBounds.heightPx}px`,
                  }}
                  className="pointer-events-none absolute z-20 rounded-[2px] border border-[var(--mc-orange)] bg-[var(--mc-orange)]/20"
                />
              )}

              {/* Live Playhead */}
              {isPlaying && (
                <div
                  ref={playheadRef}
                  data-testid="piano-roll-playhead"
                  aria-hidden="true"
                  style={{ transform: playheadTransform }}
                  className="pointer-events-none absolute inset-0 z-20 will-change-transform"
                >
                  <div className="h-full w-[2px] bg-[var(--mc-playhead)]" />
                </div>
              )}
            </div>
          </div>

          {/* Collapsible Sticky Per-Note Velocity Lane */}
          {showVelocityLane && (
            <div
              className="sticky bottom-0 z-20 flex border-t border-[#2c2c32] bg-[#17171b]"
              style={{ height: `${VELOCITY_LANE_HEIGHT}px` }}
            >
              <div className="sticky left-0 z-30 flex w-[48px] shrink-0 flex-col items-center justify-between border-r border-[#2c2c32] bg-[#1c1c20] py-1.5 text-[8px] font-semibold uppercase tracking-[0.05em] text-[#7a7a84]">
                <span>Vel</span>
                <span className="mc-mono text-[7.5px] text-[#5e5e68]">127</span>
                <span className="mc-mono text-[7.5px] text-[#5e5e68]">1</span>
              </div>
              <div
                ref={velocityLaneRef}
                data-testid="piano-roll-velocity-lane"
                aria-label="Note velocity lane"
                onPointerDown={(event) => startVelocityDrag(event, null)}
                className="relative flex-1 cursor-ns-resize overflow-hidden bg-[#16161a]"
              >
                {/* Midline velocity guide */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute right-0 left-0 top-1/2 border-t border-dashed border-[#27272e]"
                />

                {/* Vertical Beat/Bar Guides */}
                {Array.from({ length: trackBeats }, (_, beat) => {
                  const leftPct = (beat / trackBeats) * 100;
                  const isBar = beat % 4 === 0;
                  return (
                    <div
                      key={`vel-grid-${beat}`}
                      aria-hidden="true"
                      style={{ left: `${leftPct}%` }}
                      className={`pointer-events-none absolute top-0 bottom-0 border-l ${
                        isBar ? "border-[#3c3c45]" : "border-[#24242b]"
                      }`}
                    />
                  );
                })}

                {/* Per-Note Velocity Stalks */}
                {activeNotes.map((note, idx) => {
                  const isSelected = selectedIndices.has(idx);
                  const leftPct = (note.start_beat / trackBeats) * 100;
                  const heightPct = Math.max(4, (note.velocity / 127) * 100);
                  return (
                    <div
                      key={`vel-stalk-${idx}`}
                      data-testid="piano-roll-velocity-stalk"
                      data-note-index={idx}
                      data-velocity={note.velocity}
                      data-selected={isSelected ? "true" : "false"}
                      title={`${note.pitch} · vel ${note.velocity}`}
                      onPointerDown={(event) => startVelocityDrag(event, idx)}
                      style={{ left: `${leftPct}%` }}
                      className={`group absolute top-0 bottom-0 -ml-[5px] flex w-[10px] cursor-ns-resize items-end justify-center ${
                        isSelected ? "z-10" : ""
                      }`}
                    >
                      <div
                        style={{
                          height: `${heightPct}%`,
                          backgroundColor: isSelected ? "var(--mc-orange)" : accentColor,
                          opacity: isSelected ? 1 : 0.78,
                        }}
                        className="relative w-[3px] rounded-t-[1px] transition-opacity group-hover:opacity-100"
                      >
                        <span
                          style={{
                            backgroundColor: isSelected ? "#ffffff" : accentColor,
                          }}
                          className={`absolute -top-[3px] left-1/2 h-[6px] w-[6px] -translate-x-1/2 rounded-full ${
                            isSelected ? "ring-1 ring-[var(--mc-orange)]" : "border border-black/40"
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}

                {/* Velocity Lane Live Playhead */}
                {isPlaying && (
                  <div
                    ref={velocityPlayheadRef}
                    aria-hidden="true"
                    style={{ transform: playheadTransform }}
                    className="pointer-events-none absolute inset-0 z-20 will-change-transform"
                  >
                    <div className="h-full w-[2px] bg-[var(--mc-playhead)]" />
                  </div>
                )}
              </div>
            </div>
          )}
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
    </section>
  );
}
