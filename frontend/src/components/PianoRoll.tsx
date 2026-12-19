import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Layers,
  Loader2,
  Lock,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  Music,
  Plus,
  Undo2,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatPlayheadTransform,
  usePlayheadTransform,
  type PlayheadStore,
} from "../audio/playheadStore";
import { barsToBeats } from "../audio/scheduler";
import { getLockedBarState } from "../music/barLocks";
import { expandChordChart } from "../music/chords";
import {
  addNoteAt,
  computePitchRange,
  deleteSelectedNotes,
  duplicateSelectedNotes,
  findNotesInMarquee,
  getTrackAccentColor,
  moveSelectedNotes,
  notesEqual,
  nudgeSelectedNotes,
  resizeSelectedNotes,
  setSelectedNotesVelocity,
  transposeSelectedNotes,
} from "../music/pianoRollOps";
import { midiToPitch } from "../music/pitch";
import { useAnnounceOnChange } from "../state/useLiveAnnouncer";
import {
  FINE_NUDGE_BEATS,
  QUANTIZE_GRIDS,
  type QuantizeGrid,
  deduplicateAndSortNotes,
  getGridStepBeats,
  quantizeNotes,
} from "../music/quantize";
import { getScalePitchClasses, isBlackKey, rootToPitchClass } from "../music/scales";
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
import { IconButton } from "./IconButton";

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

const ROW_HEIGHT = 24;

function clientToGridCoords(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  trackBeats: number,
  minMidi: number,
  maxMidi: number,
): { beat: number; midi: number } {
  const rowCount = maxMidi - minMidi + 1;
  const width = rect.width > 0 ? rect.width : 1;
  const height = rect.height > 0 ? rect.height : rowCount * ROW_HEIGHT;
  const relX = Math.max(0, Math.min(width, clientX - rect.left));
  const relY = Math.max(0, Math.min(height - 1, clientY - rect.top));
  const beat = (relX / width) * trackBeats;
  const rowIndex = Math.max(0, Math.min(rowCount - 1, Math.floor((relY / height) * rowCount)));
  return { beat, midi: maxMidi - rowIndex };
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
  "mc-hit-target inline-flex h-6 items-center gap-1 rounded-[3px] border px-2 text-[10px] font-semibold transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40";

const NOTE_ACTION_BUTTON_CLASS =
  "inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] text-[#c4c4cc] transition hover:bg-[#32323a] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40";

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
  const { preferences: shortcutPreferences } = useShortcutPreferences();
  const [grid, setGrid] = useState<QuantizeGrid>("1/16");
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [scaleHighlight, setScaleHighlight] = useState(true);
  const [showGhostNotes, setShowGhostNotes] = useState(true);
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
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const velDraggingRef = useRef(false);
  const velLatestNotesRef = useRef<NoteEvent[] | null>(null);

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
    const targetTop = Math.max(0, centerRow * ROW_HEIGHT - container.clientHeight / 2);
    container.scrollTop = targetTop;
  }, [track.id, pitchRange.initialCenterMidi, pitchRange.maxMidi]);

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

  const handleNudgeSelected = useCallback(
    (direction: -1 | 1, fine = false) => {
      if (isBusy || selectedIndices.size === 0) {
        return;
      }
      const useGrid = snapEnabled && !fine;
      const delta = direction * (useGrid ? stepBeats : FINE_NUDGE_BEATS);
      const result = nudgeSelectedNotes(activeNotes, selectedIndices, delta, trackBeats);
      if (result.changed) {
        onCommitNotes(track.id, result.notes);
        setSelectedIndices(
          remapSelectionToFinalized(result.movedNotes, selectedIndices, result.notes),
        );
      }
    },
    [
      activeNotes,
      isBusy,
      onCommitNotes,
      selectedIndices,
      setSelectedIndices,
      snapEnabled,
      stepBeats,
      track.id,
      trackBeats,
    ],
  );

  const handleTransposeSelected = useCallback(
    (semitones: number) => {
      if (isBusy || selectedIndices.size === 0 || semitones === 0) {
        return;
      }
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
    },
    [
      activeNotes,
      isBusy,
      onCommitNotes,
      onPreviewNote,
      selectedIndices,
      setSelectedIndices,
      track.id,
      track.instrument_id,
    ],
  );

  const handleResizeSelectedDuration = useCallback(
    (direction: -1 | 1, fine = false) => {
      if (isBusy || selectedIndices.size === 0) {
        return;
      }
      const anchorIdx = selectedIndices.values().next().value;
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
        onCommitNotes(track.id, finalized);
        setSelectedIndices(remapSelectionToFinalized(resized, selectedIndices, finalized));
      }
    },
    [
      activeNotes,
      isBusy,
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
        setSelectedIndices(new Set(activeNotes.map((_, idx) => idx)));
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
        if (!interactiveTarget && selectedIndices.size > 0) {
          event.preventDefault();
          handleDeleteSelected();
        }
        return;
      }

      if (matchesShortcutBinding(event, "quantize", shortcutPreferences)) {
        const quantizeBinding = getEffectiveBinding("quantize", shortcutPreferences);
        if (!hasRequiredModifier(quantizeBinding) && interactiveTarget) {
          return;
        }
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

      if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        handleResizeSelectedDuration(event.key === "]" ? 1 : -1, event.altKey);
        return;
      }

      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const semitones = (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 12 : 1);
        handleTransposeSelected(semitones);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeNotes,
    canUndo,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleNudgeSelected,
    handleQuantize,
    handleResizeSelectedDuration,
    handleTransposeSelected,
    isBusy,
    isDialogOpen,
    onClose,
    onUndo,
    selectedIndices,
    setSelectedIndices,
    shortcutPreferences,
    snapEnabled,
    stepBeats,
    track.id,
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

  const handleNoteKeyDown = (event: React.KeyboardEvent<HTMLDivElement>, noteIndex: number) => {
    if (isBusy || event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const note = activeNotes[noteIndex];
    if (!note) {
      return;
    }
    if (event.shiftKey) {
      const next = new Set(selectedIndices);
      if (next.has(noteIndex)) {
        next.delete(noteIndex);
      } else {
        next.add(noteIndex);
        onPreviewNote(track.instrument_id, note.midi, note.velocity);
      }
      setSelectedIndices(next);
    } else {
      setSelectedIndices(new Set([noteIndex]));
      onPreviewNote(track.instrument_id, note.midi, note.velocity);
    }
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
  const totalHeight = midiRows.length * ROW_HEIGHT;

  usePlayheadTransform(playheadRef, isPlaying, playheadStore, trackBeats);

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
  useAnnounceOnChange(isBusy, busyStatusLabel);

  const marqueeBounds = marquee
    ? {
        leftPct: (Math.min(marquee.startBeat, marquee.currentBeat) / trackBeats) * 100,
        widthPct: (Math.abs(marquee.currentBeat - marquee.startBeat) / trackBeats) * 100,
        topPx: (pitchRange.maxMidi - Math.max(marquee.startMidi, marquee.currentMidi)) * ROW_HEIGHT,
        heightPx: (Math.abs(marquee.startMidi - marquee.currentMidi) + 1) * ROW_HEIGHT,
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
            <span className="relative inline-flex min-w-0 max-w-full items-center">
              <select
                aria-label="Edit track"
                value={track.id}
                onChange={(event) => onSelectEditTrack(event.target.value)}
                className="mc-select mc-focus-ring min-h-6 max-w-full appearance-none rounded-[3px] border border-[var(--mc-control-border-caption)] bg-[#232327] py-0.5 pl-2 pr-6 text-[0.65625rem] font-semibold text-[#ececef] focus-visible:border-[var(--mc-control-border-focus)] sm:max-w-[13.75rem]"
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
                className="mc-select-chevron pointer-events-none absolute right-1.5 h-3 w-3 text-[var(--mc-text-placeholder)]"
                aria-hidden="true"
              />
            </span>
          ) : (
            <span className="truncate text-[10.5px] font-semibold text-[#ececef]">
              {track.name}{" "}
              <span className="text-[var(--mc-text-on-caption)]">· {instrumentLabel}</span>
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
              className="mc-select mc-focus-ring mc-mono h-6 appearance-none rounded-[3px] border border-[var(--mc-control-border-caption)] bg-[#232327] py-0 pl-2 pr-5 text-[10px] font-semibold text-[#e4e4e7] focus-visible:border-[var(--mc-control-border-focus)]"
            >
              {QUANTIZE_GRIDS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown
              className="mc-select-chevron pointer-events-none absolute right-1 h-3 w-3 text-[var(--mc-text-placeholder)]"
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
            aria-pressed={scaleHighlight}
            aria-label="Highlight scale"
            title={`Highlight ${keyRoot} ${keyMode} scale rows`}
            onClick={() => setScaleHighlight((prev) => !prev)}
            className={`${TOOL_BUTTON_BASE} ${
              scaleHighlight
                ? "border-[#4b7c35] bg-[#222c1e] text-[var(--mc-green)]"
                : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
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
                  : "border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
              }`}
            >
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

          {selectedIndices.size > 0 && (
            <div
              role="group"
              aria-label="Selected note actions"
              className="inline-flex h-[22px] items-center gap-0.5 rounded-[3px] border border-[#2f2f34] bg-[#232327] px-1 text-[10px] text-[#d4d4d8]"
            >
              <button
                type="button"
                disabled={isBusy}
                aria-label="Nudge selected notes left"
                title="Nudge left (←)"
                onClick={() => handleNudgeSelected(-1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={isBusy}
                aria-label="Nudge selected notes right"
                title="Nudge right (→)"
                onClick={() => handleNudgeSelected(1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
              <span className="mx-0.5 h-3 w-px bg-[#34343c]" aria-hidden="true" />
              <button
                type="button"
                disabled={isBusy}
                aria-label="Transpose selected notes up"
                title="Transpose up (↑)"
                onClick={() => handleTransposeSelected(1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={isBusy}
                aria-label="Transpose selected notes down"
                title="Transpose down (↓)"
                onClick={() => handleTransposeSelected(-1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </button>
              <span className="mx-0.5 h-3 w-px bg-[#34343c]" aria-hidden="true" />
              <button
                type="button"
                disabled={isBusy}
                aria-label="Shorten selected notes"
                title="Shorten duration ([)"
                onClick={() => handleResizeSelectedDuration(-1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <Minus className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={isBusy}
                aria-label="Lengthen selected notes"
                title="Lengthen duration (])"
                onClick={() => handleResizeSelectedDuration(1)}
                className={NOTE_ACTION_BUTTON_CLASS}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          )}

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
        </div>

        {/* Right Controls */}
        <div className="ml-auto flex items-center gap-1 sm:ml-0">
          <button
            type="button"
            aria-pressed={isExpanded}
            aria-label={isExpanded ? "Split view with Channel Rack" : "Expand piano roll"}
            onClick={onToggleExpanded}
            className={`${TOOL_BUTTON_BASE} border-[var(--mc-control-border-caption)] bg-[#232327] text-[#d4d4d8] hover:border-white hover:text-white`}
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
            className="border-[var(--mc-control-border-caption)] bg-[#232327] text-[var(--mc-text-secondary)] hover:border-white hover:bg-[#232327] hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {/* Scrollable Piano Roll Viewport */}
      <div
        ref={scrollContainerRef}
        className="relative min-h-0 flex-1 overflow-auto bg-[#1b1b1e] select-none"
      >
        <div className="min-w-[640px]">
          {/* Sticky Bar/Beat Ruler */}
          <div className="sticky top-0 z-20 flex h-6 border-b border-[#2c2c32] bg-[#202024]">
            <div className="sticky left-0 z-30 flex w-[48px] shrink-0 items-center justify-center border-r border-[#2c2c32] bg-[#1c1c20] text-[8.5px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]">
              Pitch
            </div>
            <div className="relative flex-1">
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
                        aria-label={
                          barChord
                            ? `Play from Bar ${barIndex + 1} ${barChord}`
                            : `Play from Bar ${barIndex + 1}`
                        }
                        title={
                          barChord
                            ? `Play from Bar ${barIndex + 1} (${barChord})`
                            : `Play from Bar ${barIndex + 1}`
                        }
                        onClick={() => onSeekToBeat?.(beat)}
                        className="flex h-6 min-w-0 flex-1 items-center gap-1.5 pl-1 pr-1 text-left font-bold text-[#d4d4d8] transition hover:bg-[#2a2a30] hover:text-white"
                      >
                        <span>Bar {barIndex + 1}</span>
                        {barChord && (
                          <span className="font-semibold text-[#e8c47a]">{barChord}</span>
                        )}
                      </button>
                      {onToggleBarLock && (
                        <IconButton
                          aria-pressed={isLocked}
                          aria-label={`${isLocked ? "Unlock" : "Lock"} Bar ${barIndex + 1} of ${track.name}`}
                          title={
                            isLocked
                              ? `Unlock Bar ${barIndex + 1} (locked for AI regeneration)`
                              : `Lock Bar ${barIndex + 1} for AI regeneration`
                          }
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
                    className="mc-mono absolute top-0 bottom-0 border-l border-[#2b2b31] pl-1 text-[9px] leading-[24px] text-[var(--mc-text-muted)]"
                  >
                    {(beat % 4) + 1}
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
                    style={{ height: `${ROW_HEIGHT}px` }}
                    className={`flex w-full items-center justify-between border-b border-[#242429] px-1.5 text-left text-[8.5px] leading-none transition hover:brightness-125 ${
                      black
                        ? "bg-[#151518] text-[var(--mc-text-muted)]"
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
                    style={{ height: `${ROW_HEIGHT}px` }}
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
                const topPx = rowIdx * ROW_HEIGHT + 2;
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
                      height: `${ROW_HEIGHT - 4}px`,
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
                const topPx = rowIdx * ROW_HEIGHT + 1;
                const leftPct = (note.start_beat / trackBeats) * 100;
                const clippedDur = Math.min(note.duration_beats, trackBeats - note.start_beat);
                const widthPct = Math.max(0.5, (clippedDur / trackBeats) * 100);
                const opacity = 0.55 + (note.velocity / 127) * 0.45;
                return (
                  <div
                    key={idx}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    aria-label={`Note ${note.pitch}, beat ${Number((note.start_beat + 1).toFixed(2))}, duration ${Number(note.duration_beats.toFixed(2))} beats`}
                    data-testid="piano-roll-note"
                    data-note-index={idx}
                    data-midi={note.midi}
                    data-start-beat={note.start_beat}
                    data-selected={isSelected ? "true" : "false"}
                    title={`${note.pitch} · vel ${note.velocity}`}
                    onPointerDown={(event) => handleNotePointerDown(event, idx)}
                    onKeyDown={(event) => handleNoteKeyDown(event, idx)}
                    onFocus={(event) => {
                      if (typeof event.currentTarget.scrollIntoView === "function") {
                        event.currentTarget.scrollIntoView({
                          block: "nearest",
                          inline: "nearest",
                        });
                      }
                    }}
                    onContextMenu={(event) => handleNoteContextMenu(event, idx)}
                    style={{
                      top: `${topPx}px`,
                      height: `${ROW_HEIGHT - 2}px`,
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      backgroundColor: accentColor,
                      opacity,
                    }}
                    className={`group absolute flex cursor-grab items-center rounded-[2px] px-1 text-[8.5px] font-bold leading-none text-[#111214] focus-visible:z-20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white active:cursor-grabbing ${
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
