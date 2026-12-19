import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { normalizeLockedBars, toggleBarInLockedList } from "../music/barLocks";
import { notesEqual } from "../music/pianoRollOps";
import { canShiftOctave, clamp, shiftNotesOctave } from "../music/pitch";
import { deduplicateAndSortNotes } from "../music/quantize";
import type {
  DrumVariation,
  LoopBars,
  LoopSettings,
  NoteEvent,
  SavedArrangement,
  TrackData,
} from "../types/music";

export const STORAGE_KEY = "bar1:loop:v1";
const LEGACY_STORAGE_KEYS = ["barone:loop:v1", "midi-comp:loop:v1"] as const;
export const PERSIST_DEBOUNCE_MS = 150;

interface UseLoopStoreOptions {
  persistDebounceMs?: number;
}

const DEFAULT_SETTINGS: LoopSettings = {
  key_root: "A",
  key_mode: "minor",
  bpm: 110,
  bars: 4,
  genre: "auto",
  swing: 0,
  swing_grid: "16th",
  humanize: 0,
  chords: [],
};

export interface PersistedLoopState {
  settings: LoopSettings;
  autoGrooveEnabled: boolean;
  keyLocked: boolean;
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  selectedReferenceId: string;
  tracks: TrackData[];
  undoByTrackId: Record<string, TrackData>;
  activeArrangementId: string | null;
  activeArrangementName: string | null;
  savedSignature: string | null;
}

const DEFAULT_DRUM_VOLUME = 0.75;
const MAX_TRACK_UNDO_HISTORY = 20;

export interface ArrangementSnapshot {
  settings: LoopSettings;
  tracks: TrackData[];
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
}

interface LoopStoreState {
  persisted: PersistedLoopState;
  undoStacks: Record<string, TrackData[]>;
  savedSnapshot: ArrangementSnapshot | null;
}

const DEFAULT_PERSISTED_STATE: PersistedLoopState = {
  settings: DEFAULT_SETTINGS,
  autoGrooveEnabled: true,
  keyLocked: false,
  drumsEnabled: false,
  drumVariation: "A",
  drumVolume: DEFAULT_DRUM_VOLUME,
  selectedReferenceId: "auto",
  tracks: [],
  undoByTrackId: {},
  activeArrangementId: null,
  activeArrangementName: null,
  savedSignature: null,
};

function clampDrumVolume(volume: unknown): number {
  if (typeof volume !== "number" || !Number.isFinite(volume)) {
    return DEFAULT_DRUM_VOLUME;
  }
  return clamp(volume, 0, 1);
}

function normalizeDrumVariation(variation: unknown): DrumVariation {
  return variation === "B" ? "B" : "A";
}

function normalizeSettings(raw?: Partial<LoopSettings>): LoopSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...(raw ?? {}),
    bars: raw?.bars === 8 ? 8 : 4,
    chords: Array.isArray(raw?.chords) ? raw.chords.slice(0, 8) : [],
  };
}

function createArrangementSnapshot(
  state: Pick<
    PersistedLoopState,
    "settings" | "tracks" | "drumsEnabled" | "drumVariation" | "drumVolume"
  >,
): ArrangementSnapshot {
  return {
    settings: state.settings,
    tracks: state.tracks,
    drumsEnabled: state.drumsEnabled,
    drumVariation: state.drumVariation,
    drumVolume: state.drumVolume,
  };
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function numberArraysEqual(
  a: readonly number[] | undefined,
  b: readonly number[] | undefined,
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function notesExactEqual(a: readonly NoteEvent[], b: readonly NoteEvent[]): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (left === right) {
      continue;
    }
    if (
      left.midi !== right.midi ||
      left.pitch !== right.pitch ||
      left.start_beat !== right.start_beat ||
      left.duration_beats !== right.duration_beats ||
      left.velocity !== right.velocity
    ) {
      return false;
    }
  }
  return true;
}

function settingsEqual(a: LoopSettings, b: LoopSettings): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.key_root === b.key_root &&
    a.key_mode === b.key_mode &&
    a.bpm === b.bpm &&
    a.bars === b.bars &&
    a.genre === b.genre &&
    a.swing === b.swing &&
    a.swing_grid === b.swing_grid &&
    a.humanize === b.humanize &&
    stringArraysEqual(a.chords, b.chords)
  );
}

function tracksEqual(a: TrackData, b: TrackData): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.instrument_id === b.instrument_id &&
    a.prompt === b.prompt &&
    a.musical_summary === b.musical_summary &&
    a.role === b.role &&
    a.bars === b.bars &&
    a.muted === b.muted &&
    a.solo === b.solo &&
    a.volume === b.volume &&
    a.is_starter === b.is_starter &&
    numberArraysEqual(a.locked_bars, b.locked_bars) &&
    notesExactEqual(a.notes, b.notes)
  );
}

export function areArrangementsEqual(
  a: ArrangementSnapshot,
  b: ArrangementSnapshot,
): boolean {
  if (
    a.drumsEnabled !== b.drumsEnabled ||
    a.drumVariation !== b.drumVariation ||
    a.drumVolume !== b.drumVolume ||
    !settingsEqual(a.settings, b.settings)
  ) {
    return false;
  }
  if (a.tracks === b.tracks) {
    return true;
  }
  if (a.tracks.length !== b.tracks.length) {
    return false;
  }
  for (let i = 0; i < a.tracks.length; i += 1) {
    if (!tracksEqual(a.tracks[i]!, b.tracks[i]!)) {
      return false;
    }
  }
  return true;
}

function parseSavedSnapshot(savedSignature: string | null): ArrangementSnapshot | null {
  if (!savedSignature) {
    return null;
  }
  try {
    const parsed = JSON.parse(savedSignature) as Partial<ArrangementSnapshot> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !parsed.settings ||
      typeof parsed.settings !== "object" ||
      !Array.isArray(parsed.settings.chords) ||
      !Array.isArray(parsed.tracks) ||
      typeof parsed.drumsEnabled !== "boolean" ||
      (parsed.drumVariation !== "A" && parsed.drumVariation !== "B") ||
      typeof parsed.drumVolume !== "number"
    ) {
      return null;
    }
    return {
      settings: parsed.settings,
      tracks: parsed.tracks,
      drumsEnabled: parsed.drumsEnabled,
      drumVariation: parsed.drumVariation,
      drumVolume: parsed.drumVolume,
    };
  } catch {
    return null;
  }
}

function hydrateSavedSnapshot(persisted: PersistedLoopState): ArrangementSnapshot | null {
  if (persisted.activeArrangementId === null || persisted.savedSignature === null) {
    return null;
  }
  const parsed = parseSavedSnapshot(persisted.savedSignature);
  if (!parsed) {
    return null;
  }
  if (areArrangementsEqual(persisted, parsed)) {
    return createArrangementSnapshot(persisted);
  }
  const settings = settingsEqual(persisted.settings, parsed.settings)
    ? persisted.settings
    : parsed.settings;
  const tracks = parsed.tracks.map((savedTrack, idx) => {
    const currentTrack = persisted.tracks[idx];
    return currentTrack && tracksEqual(currentTrack, savedTrack) ? currentTrack : savedTrack;
  });
  return {
    settings,
    tracks,
    drumsEnabled: parsed.drumsEnabled,
    drumVariation: parsed.drumVariation,
    drumVolume: parsed.drumVolume,
  };
}

function computeArrangementSignature(
  state: Pick<
    PersistedLoopState,
    "settings" | "tracks" | "drumsEnabled" | "drumVariation" | "drumVolume"
  >,
): string {
  return JSON.stringify({
    settings: state.settings,
    tracks: state.tracks,
    drumsEnabled: state.drumsEnabled,
    drumVariation: state.drumVariation,
    drumVolume: state.drumVolume,
  });
}

function omitTrackKey<K extends keyof TrackData>(track: TrackData, key: K): TrackData {
  if (!(key in track)) {
    return track;
  }
  const copy = { ...track };
  delete copy[key];
  return copy;
}

function withLockedBars(track: TrackData, lockedBars: number[]): TrackData {
  return lockedBars.length === 0
    ? omitTrackKey(track, "locked_bars")
    : { ...track, locked_bars: lockedBars };
}

function normalizeTrackBars(track: TrackData, fallbackBars: LoopBars): TrackData {
  const rawBars = (track as Partial<TrackData>).bars;
  let resolvedBars: LoopBars;
  if (rawBars === 4 || rawBars === 8) {
    resolvedBars = rawBars;
  } else {
    const hasLateNotes = Array.isArray(track.notes) && track.notes.some((n) => n.start_beat >= 16);
    resolvedBars = hasLateNotes ? 8 : fallbackBars;
  }
  const withBars = track.bars === resolvedBars ? track : { ...track, bars: resolvedBars };
  return withLockedBars(withBars, normalizeLockedBars(withBars.locked_bars, resolvedBars));
}

function loadInitialState(): PersistedLoopState {
  try {
    let raw = window.localStorage.getItem(STORAGE_KEY);
    let migratedFromLegacy = false;
    if (raw === null) {
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        const candidate = window.localStorage.getItem(legacyKey);
        if (candidate !== null) {
          raw = candidate;
          migratedFromLegacy = true;
          break;
        }
      }
    }
    if (!raw) {
      return DEFAULT_PERSISTED_STATE;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedLoopState>;
    const mergedSettings = normalizeSettings(parsed.settings);
    const rawTracks = Array.isArray(parsed.tracks) ? parsed.tracks : [];
    const normalizedTracks = rawTracks.map((track) =>
      normalizeTrackBars(track, mergedSettings.bars),
    );
    const normalizedUndo: Record<string, TrackData> = {};
    if (parsed.undoByTrackId && typeof parsed.undoByTrackId === "object") {
      for (const [trackId, snapshot] of Object.entries(parsed.undoByTrackId)) {
        if (snapshot && typeof snapshot === "object") {
          normalizedUndo[trackId] = normalizeTrackBars(snapshot, mergedSettings.bars);
        }
      }
    }
    const hydratedState: PersistedLoopState = {
      settings: mergedSettings,
      autoGrooveEnabled:
        typeof parsed.autoGrooveEnabled === "boolean" ? parsed.autoGrooveEnabled : true,
      keyLocked: Boolean(parsed.keyLocked),
      drumsEnabled: Boolean(parsed.drumsEnabled),
      drumVariation: normalizeDrumVariation(parsed.drumVariation),
      drumVolume: clampDrumVolume(parsed.drumVolume),
      selectedReferenceId:
        typeof parsed.selectedReferenceId === "string" && parsed.selectedReferenceId.trim()
          ? parsed.selectedReferenceId
          : "auto",
      tracks: normalizedTracks,
      undoByTrackId: normalizedUndo,
      activeArrangementId:
        typeof parsed.activeArrangementId === "string" && parsed.activeArrangementId.trim()
          ? parsed.activeArrangementId
          : null,
      activeArrangementName:
        typeof parsed.activeArrangementName === "string" && parsed.activeArrangementName.trim()
          ? parsed.activeArrangementName
          : null,
      savedSignature: typeof parsed.savedSignature === "string" ? parsed.savedSignature : null,
    };
    if (migratedFromLegacy) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(hydratedState));
      } catch {
        // Ignore storage quota errors in restricted environments.
      }
    }
    return hydratedState;
  } catch {
    return DEFAULT_PERSISTED_STATE;
  }
}

function seedUndoStacks(undoByTrackId: Record<string, TrackData>): Record<string, TrackData[]> {
  const stacks: Record<string, TrackData[]> = {};
  for (const [trackId, snapshot] of Object.entries(undoByTrackId)) {
    stacks[trackId] = [snapshot];
  }
  return stacks;
}

function pushTrackUndo(
  undoStacks: Record<string, TrackData[]>,
  undoByTrackId: Record<string, TrackData>,
  trackId: string,
  snapshot: TrackData,
): { undoStacks: Record<string, TrackData[]>; undoByTrackId: Record<string, TrackData> } {
  const existingStack = undoStacks[trackId] ?? (undoByTrackId[trackId] ? [undoByTrackId[trackId]] : []);
  const nextStack = [...existingStack, snapshot].slice(-MAX_TRACK_UNDO_HISTORY);
  return {
    undoStacks: { ...undoStacks, [trackId]: nextStack },
    undoByTrackId: { ...undoByTrackId, [trackId]: snapshot },
  };
}

function popTrackUndo(
  undoStacks: Record<string, TrackData[]>,
  undoByTrackId: Record<string, TrackData>,
  trackId: string,
): {
  snapshot: TrackData;
  undoStacks: Record<string, TrackData[]>;
  undoByTrackId: Record<string, TrackData>;
} | null {
  const stack = undoStacks[trackId] ?? (undoByTrackId[trackId] ? [undoByTrackId[trackId]] : []);
  if (stack.length === 0) {
    return null;
  }
  const snapshot = stack[stack.length - 1]!;
  const remaining = stack.slice(0, -1);
  const nextStacks = { ...undoStacks };
  const nextUndoByTrackId = { ...undoByTrackId };
  if (remaining.length > 0) {
    nextStacks[trackId] = remaining;
    nextUndoByTrackId[trackId] = remaining[remaining.length - 1]!;
  } else {
    delete nextStacks[trackId];
    delete nextUndoByTrackId[trackId];
  }
  return { snapshot, undoStacks: nextStacks, undoByTrackId: nextUndoByTrackId };
}

function removeTrackUndo(
  undoStacks: Record<string, TrackData[]>,
  undoByTrackId: Record<string, TrackData>,
  trackId: string,
): { undoStacks: Record<string, TrackData[]>; undoByTrackId: Record<string, TrackData> } {
  const nextStacks = { ...undoStacks };
  const nextUndoByTrackId = { ...undoByTrackId };
  delete nextStacks[trackId];
  delete nextUndoByTrackId[trackId];
  return { undoStacks: nextStacks, undoByTrackId: nextUndoByTrackId };
}

function asUserOwnedTrack(track: TrackData): TrackData {
  return track.is_starter ? omitTrackKey(track, "is_starter") : track;
}

function mapTrackById(
  tracks: TrackData[],
  trackId: string,
  updater: (track: TrackData) => TrackData,
): TrackData[] {
  return tracks.map((item) => (item.id === trackId ? updater(item) : item));
}

function mergeReplacedTrack(existing: TrackData, incoming: TrackData): TrackData {
  const normalizedLocks = normalizeLockedBars(existing.locked_bars, incoming.bars);
  return asUserOwnedTrack(
    withLockedBars(
      {
        ...incoming,
        id: existing.id,
        muted: existing.muted,
        solo: existing.solo,
        volume: existing.volume,
      },
      normalizedLocks,
    ),
  );
}

function buildDuplicatedTrack(source: TrackData, existingTracks: readonly TrackData[]): TrackData {
  const existingNames = new Set(existingTracks.map((t) => t.name));
  let candidate = `${source.name} (Copy)`;
  let counter = 2;
  while (existingNames.has(candidate)) {
    candidate = `${source.name} (Copy ${counter})`;
    counter += 1;
  }
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const normalizedLocks = normalizeLockedBars(source.locked_bars, source.bars);
  return asUserOwnedTrack(
    withLockedBars(
      {
        ...source,
        id: `track-${suffix}`,
        name: candidate,
        solo: false,
        notes: source.notes.map((n) => ({ ...n })),
      },
      normalizedLocks,
    ),
  );
}

export function useLoopStore(options?: UseLoopStoreOptions) {
  const persistDebounceMs = options?.persistDebounceMs ?? PERSIST_DEBOUNCE_MS;
  const [storeState, setStoreState] = useState<LoopStoreState>(() => {
    const persisted = loadInitialState();
    return {
      persisted,
      undoStacks: seedUndoStacks(persisted.undoByTrackId),
      savedSnapshot: hydrateSavedSnapshot(persisted),
    };
  });
  const state = storeState.persisted;
  const latestPersistedRef = useRef<PersistedLoopState>(storeState.persisted);
  const lastSavedStateRef = useRef<PersistedLoopState>(storeState.persisted);
  const hasPendingPersistRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);

  const clearPersistTimer = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
  }, []);

  const flushPersist = useCallback(() => {
    clearPersistTimer();
    if (!hasPendingPersistRef.current) {
      return;
    }
    hasPendingPersistRef.current = false;
    lastSavedStateRef.current = latestPersistedRef.current;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(latestPersistedRef.current));
    } catch {
      // Ignore storage quota errors in restricted environments.
    }
  }, [clearPersistTimer]);

  useLayoutEffect(() => {
    latestPersistedRef.current = storeState.persisted;
  }, [storeState.persisted]);

  useEffect(() => {
    latestPersistedRef.current = storeState.persisted;
    if (storeState.persisted === lastSavedStateRef.current) {
      return;
    }
    hasPendingPersistRef.current = true;
    if (persistDebounceMs <= 0) {
      flushPersist();
      return;
    }
    clearPersistTimer();
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      flushPersist();
    }, persistDebounceMs);
  }, [storeState.persisted, persistDebounceMs, clearPersistTimer, flushPersist]);

  useEffect(() => {
    const handleFlush = () => {
      flushPersist();
    };
    window.addEventListener("pagehide", handleFlush);
    window.addEventListener("beforeunload", handleFlush);
    return () => {
      window.removeEventListener("pagehide", handleFlush);
      window.removeEventListener("beforeunload", handleFlush);
      flushPersist();
    };
  }, [flushPersist]);

  const updatePersisted = useCallback((updater: (prev: PersistedLoopState) => PersistedLoopState) => {
    setStoreState((prev) => ({
      ...prev,
      persisted: updater(prev.persisted),
    }));
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<LoopSettings>) => {
      updatePersisted((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
      }));
    },
    [updatePersisted],
  );

  const setChords = useCallback(
    (chords: string[]) => {
      updatePersisted((prev) => ({
        ...prev,
        settings: { ...prev.settings, chords: chords.slice(0, 8) },
      }));
    },
    [updatePersisted],
  );

  const updateChordBar = useCallback(
    (barIndex: number, symbol: string) => {
      if (barIndex < 0 || barIndex >= 8) {
        return;
      }
      updatePersisted((prev) => {
        const length = Math.min(8, Math.max(prev.settings.bars, prev.settings.chords.length, barIndex + 1));
        const next = Array.from({ length }, (_, idx) => prev.settings.chords[idx] ?? "");
        next[barIndex] = symbol;
        return {
          ...prev,
          settings: { ...prev.settings, chords: next },
        };
      });
    },
    [updatePersisted],
  );

  const setDrumsEnabled = useCallback(
    (enabled: boolean) => {
      updatePersisted((prev) => ({ ...prev, drumsEnabled: enabled }));
    },
    [updatePersisted],
  );

  const setAutoGrooveEnabled = useCallback(
    (enabled: boolean) => {
      updatePersisted((prev) => ({ ...prev, autoGrooveEnabled: enabled }));
    },
    [updatePersisted],
  );

  const setKeyLocked = useCallback(
    (locked: boolean) => {
      updatePersisted((prev) => ({ ...prev, keyLocked: locked }));
    },
    [updatePersisted],
  );

  const applyStarterGroove = useCallback(
    (payload: {
      tracks: TrackData[];
      chords?: string[];
      drumVariation: DrumVariation;
      enableDrums: boolean;
    }) => {
      setStoreState((prev) => {
        const preservedTracks: TrackData[] = [];
        let nextUndoStacks = prev.undoStacks;
        let nextUndoByTrackId = prev.persisted.undoByTrackId;

        for (const existing of prev.persisted.tracks) {
          if (existing.is_starter) {
            const cleared = removeTrackUndo(nextUndoStacks, nextUndoByTrackId, existing.id);
            nextUndoStacks = cleared.undoStacks;
            nextUndoByTrackId = cleared.undoByTrackId;
          } else {
            preservedTracks.push(existing);
          }
        }

        const nextSettings =
          payload.chords !== undefined
            ? { ...prev.persisted.settings, chords: payload.chords.slice(0, 8) }
            : prev.persisted.settings;
        const normalizedStarterTracks = payload.tracks.map((track) => ({
          ...normalizeTrackBars(track, nextSettings.bars),
          is_starter: true,
        }));

        return {
          ...prev,
          persisted: {
            ...prev.persisted,
            settings: nextSettings,
            tracks: [...normalizedStarterTracks, ...preservedTracks],
            undoByTrackId: nextUndoByTrackId,
            drumVariation: normalizeDrumVariation(payload.drumVariation),
            drumsEnabled: payload.enableDrums ? true : prev.persisted.drumsEnabled,
          },
          undoStacks: nextUndoStacks,
        };
      });
    },
    [],
  );

  const setDrumVariation = useCallback(
    (variation: DrumVariation) => {
      updatePersisted((prev) => ({ ...prev, drumVariation: variation }));
    },
    [updatePersisted],
  );

  const setDrumVolume = useCallback(
    (volume: number) => {
      updatePersisted((prev) => ({ ...prev, drumVolume: clampDrumVolume(volume) }));
    },
    [updatePersisted],
  );

  const setSelectedReferenceId = useCallback(
    (referenceId: string) => {
      updatePersisted((prev) => ({ ...prev, selectedReferenceId: referenceId }));
    },
    [updatePersisted],
  );

  const addTrack = useCallback(
    (track: TrackData) => {
      updatePersisted((prev) => ({
        ...prev,
        tracks: [...prev.tracks, track],
      }));
    },
    [updatePersisted],
  );

  const mapTrackItem = useCallback(
    (trackId: string, updater: (track: TrackData) => TrackData) => {
      updatePersisted((prev) => ({
        ...prev,
        tracks: mapTrackById(prev.tracks, trackId, updater),
      }));
    },
    [updatePersisted],
  );

  const commitTrackWithUndo = useCallback(
    (trackId: string, buildNextTrack: (existing: TrackData) => TrackData | null) => {
      setStoreState((prev) => {
        const existing = prev.persisted.tracks.find((item) => item.id === trackId);
        if (!existing) {
          return prev;
        }
        const nextTrack = buildNextTrack(existing);
        if (!nextTrack) {
          return prev;
        }
        const undoUpdate = pushTrackUndo(
          prev.undoStacks,
          prev.persisted.undoByTrackId,
          trackId,
          existing,
        );
        return {
          ...prev,
          persisted: {
            ...prev.persisted,
            tracks: mapTrackById(prev.persisted.tracks, trackId, () => nextTrack),
            undoByTrackId: undoUpdate.undoByTrackId,
          },
          undoStacks: undoUpdate.undoStacks,
        };
      });
    },
    [],
  );

  const updateTrackWithUndo = useCallback(
    (updatedTrack: TrackData) => {
      commitTrackWithUndo(updatedTrack.id, () => asUserOwnedTrack(updatedTrack));
    },
    [commitTrackWithUndo],
  );

  const updateTrackNotesWithUndo = useCallback(
    (trackId: string, notes: NoteEvent[]) => {
      commitTrackWithUndo(trackId, (existing) => {
        const finalized = deduplicateAndSortNotes(notes);
        if (notesEqual(existing.notes, finalized)) {
          return null;
        }
        return asUserOwnedTrack({ ...existing, notes: finalized });
      });
    },
    [commitTrackWithUndo],
  );

  const shiftTrackOctave = useCallback(
    (trackId: string, deltaOctaves: number) => {
      mapTrackItem(trackId, (target) => {
        if (!canShiftOctave(target.notes, deltaOctaves)) {
          return target;
        }
        return asUserOwnedTrack({
          ...target,
          notes: shiftNotesOctave(target.notes, deltaOctaves),
        });
      });
    },
    [mapTrackItem],
  );

  const replaceTrackContentWithUndo = useCallback(
    (trackId: string, generatedTrack: TrackData) => {
      commitTrackWithUndo(trackId, (existing) => mergeReplacedTrack(existing, generatedTrack));
    },
    [commitTrackWithUndo],
  );

  const replaceTracksWithUndo = useCallback((updatedTracks: TrackData[]) => {
    if (updatedTracks.length === 0) {
      return;
    }
    setStoreState((prev) => {
      const updatesById = new Map<string, TrackData>();
      for (const track of updatedTracks) {
        updatesById.set(track.id, track);
      }
      let nextUndoStacks = prev.undoStacks;
      let nextUndoByTrackId = prev.persisted.undoByTrackId;
      let changed = false;

      const nextTracks = prev.persisted.tracks.map((existing) => {
        const incoming = updatesById.get(existing.id);
        if (!incoming) {
          return existing;
        }
        changed = true;
        const undoUpdate = pushTrackUndo(
          nextUndoStacks,
          nextUndoByTrackId,
          existing.id,
          existing,
        );
        nextUndoStacks = undoUpdate.undoStacks;
        nextUndoByTrackId = undoUpdate.undoByTrackId;
        return mergeReplacedTrack(existing, incoming);
      });

      if (!changed) {
        return prev;
      }
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          tracks: nextTracks,
          undoByTrackId: nextUndoByTrackId,
        },
        undoStacks: nextUndoStacks,
      };
    });
  }, []);

  const undoTrack = useCallback((trackId: string) => {
    setStoreState((prev) => {
      const popped = popTrackUndo(prev.undoStacks, prev.persisted.undoByTrackId, trackId);
      if (!popped) {
        return prev;
      }
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          tracks: prev.persisted.tracks.map((item) =>
            item.id === trackId ? popped.snapshot : item,
          ),
          undoByTrackId: popped.undoByTrackId,
        },
        undoStacks: popped.undoStacks,
      };
    });
  }, []);

  const deleteTrack = useCallback((trackId: string) => {
    setStoreState((prev) => {
      const cleared = removeTrackUndo(prev.undoStacks, prev.persisted.undoByTrackId, trackId);
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          tracks: prev.persisted.tracks.filter((item) => item.id !== trackId),
          undoByTrackId: cleared.undoByTrackId,
        },
        undoStacks: cleared.undoStacks,
      };
    });
  }, []);

  const toggleMute = useCallback(
    (trackId: string) => {
      mapTrackItem(trackId, (item) => ({ ...item, muted: !item.muted }));
    },
    [mapTrackItem],
  );

  const toggleSolo = useCallback(
    (trackId: string) => {
      mapTrackItem(trackId, (item) => ({ ...item, solo: !item.solo }));
    },
    [mapTrackItem],
  );

  const setVolume = useCallback(
    (trackId: string, volume: number) => {
      const clamped = clamp(volume, 0, 1);
      mapTrackItem(trackId, (item) => ({ ...item, volume: clamped }));
    },
    [mapTrackItem],
  );

  const setTrackInstrument = useCallback(
    (trackId: string, instrumentId: string) => {
      mapTrackItem(trackId, (item) => asUserOwnedTrack({ ...item, instrument_id: instrumentId }));
    },
    [mapTrackItem],
  );

  const renameTrack = useCallback(
    (trackId: string, name: string) => {
      const clean = name.trim();
      if (!clean) {
        return;
      }
      mapTrackItem(trackId, (item) => asUserOwnedTrack({ ...item, name: clean }));
    },
    [mapTrackItem],
  );

  const toggleTrackBarLock = useCallback(
    (trackId: string, barIndex: number) => {
      if (!Number.isInteger(barIndex) || barIndex < 0) {
        return;
      }
      mapTrackItem(trackId, (item) => {
        if (barIndex >= item.bars) {
          return item;
        }
        return asUserOwnedTrack(
          withLockedBars(item, toggleBarInLockedList(item.locked_bars, barIndex, item.bars)),
        );
      });
    },
    [mapTrackItem],
  );

  const toggleAllTracksBarLock = useCallback(
    (barIndex: number) => {
      if (!Number.isInteger(barIndex) || barIndex < 0) {
        return;
      }
      updatePersisted((prev) => {
        const eligible = prev.tracks.filter((item) => barIndex < item.bars);
        if (eligible.length === 0) {
          return prev;
        }
        const allLocked = eligible.every((item) =>
          normalizeLockedBars(item.locked_bars, item.bars).includes(barIndex),
        );
        return {
          ...prev,
          tracks: prev.tracks.map((item) => {
            if (barIndex >= item.bars) {
              return item;
            }
            return asUserOwnedTrack(
              withLockedBars(
                item,
                toggleBarInLockedList(item.locked_bars, barIndex, item.bars, !allLocked),
              ),
            );
          }),
        };
      });
    },
    [updatePersisted],
  );

  const clearAllTrackBarLocks = useCallback(() => {
    updatePersisted((prev) => ({
      ...prev,
      tracks: prev.tracks.map((item) => withLockedBars(item, [])),
    }));
  }, [updatePersisted]);

  const duplicateTrack = useCallback(
    (trackId: string): TrackData | null => {
      const currentTracks = latestPersistedRef.current.tracks;
      const source = currentTracks.find((item) => item.id === trackId);
      if (!source) {
        return null;
      }
      const copy = buildDuplicatedTrack(source, currentTracks);
      updatePersisted((prev) => {
        const idx = prev.tracks.findIndex((item) => item.id === trackId);
        if (idx < 0) {
          return prev;
        }
        const nextTracks = [...prev.tracks];
        nextTracks.splice(idx + 1, 0, copy);
        return { ...prev, tracks: nextTracks };
      });
      return copy;
    },
    [updatePersisted],
  );

  const restoreTrack = useCallback(
    (track: TrackData, index: number) => {
      updatePersisted((prev) => {
        if (prev.tracks.some((item) => item.id === track.id)) {
          return prev;
        }
        const insertAt = Math.max(0, Math.min(index, prev.tracks.length));
        const nextTracks = [...prev.tracks];
        nextTracks.splice(insertAt, 0, track);
        return { ...prev, tracks: nextTracks };
      });
    },
    [updatePersisted],
  );

  const resetLoop = useCallback(() => {
    setStoreState((prev) => ({
      persisted: {
        ...DEFAULT_PERSISTED_STATE,
        autoGrooveEnabled: prev.persisted.autoGrooveEnabled,
        selectedReferenceId: prev.persisted.selectedReferenceId,
      },
      undoStacks: {},
      savedSnapshot: null,
    }));
  }, []);

  const markArrangementSaved = useCallback((id: string, name: string) => {
    setStoreState((prev) => {
      const snapshot = createArrangementSnapshot(prev.persisted);
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          activeArrangementId: id,
          activeArrangementName: name,
          savedSignature: computeArrangementSignature(snapshot),
        },
        savedSnapshot: snapshot,
      };
    });
  }, []);

  const loadArrangement = useCallback((arrangement: SavedArrangement) => {
    setStoreState((prev) => {
      const normalizedSettings = normalizeSettings(arrangement.settings);
      const normalizedTracks = arrangement.tracks.map((track) =>
        normalizeTrackBars(track, normalizedSettings.bars),
      );
      const drumsEnabled = Boolean(arrangement.drums_enabled);
      const drumVariation = normalizeDrumVariation(arrangement.drum_variation);
      const drumVolume = clampDrumVolume(arrangement.drum_volume);
      const nextPersisted = {
        ...prev.persisted,
        settings: normalizedSettings,
        tracks: normalizedTracks,
        drumsEnabled,
        drumVariation,
        drumVolume,
        undoByTrackId: {},
        activeArrangementId: arrangement.id,
        activeArrangementName: arrangement.name,
      };
      const snapshot = createArrangementSnapshot(nextPersisted);
      return {
        persisted: {
          ...nextPersisted,
          savedSignature: computeArrangementSignature(snapshot),
        },
        undoStacks: {},
        savedSnapshot: snapshot,
      };
    });
  }, []);

  const syncActiveArrangementName = useCallback(
    (id: string, name: string) => {
      updatePersisted((prev) => {
        if (prev.activeArrangementId !== id) {
          return prev;
        }
        return { ...prev, activeArrangementName: name };
      });
    },
    [updatePersisted],
  );

  const detachArrangementIfActive = useCallback((id: string) => {
    setStoreState((prev) => {
      if (prev.persisted.activeArrangementId !== id) {
        return prev;
      }
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          activeArrangementId: null,
          activeArrangementName: null,
          savedSignature: null,
        },
        savedSnapshot: null,
      };
    });
  }, []);

  const isDirty = useMemo(() => {
    if (state.activeArrangementId === null) {
      return state.tracks.length > 0;
    }
    if (storeState.savedSnapshot !== null) {
      return !areArrangementsEqual(
        {
          settings: state.settings,
          tracks: state.tracks,
          drumsEnabled: state.drumsEnabled,
          drumVariation: state.drumVariation,
          drumVolume: state.drumVolume,
        },
        storeState.savedSnapshot,
      );
    }
    const currentSignature = computeArrangementSignature({
      settings: state.settings,
      tracks: state.tracks,
      drumsEnabled: state.drumsEnabled,
      drumVariation: state.drumVariation,
      drumVolume: state.drumVolume,
    });
    return currentSignature !== state.savedSignature;
  }, [
    state.activeArrangementId,
    state.savedSignature,
    state.settings,
    state.tracks,
    state.drumsEnabled,
    state.drumVariation,
    state.drumVolume,
    storeState.savedSnapshot,
  ]);

  return {
    ...state,
    isDirty,
    updateSettings,
    setChords,
    updateChordBar,
    setDrumsEnabled,
    setAutoGrooveEnabled,
    setKeyLocked,
    applyStarterGroove,
    setDrumVariation,
    setDrumVolume,
    setSelectedReferenceId,
    addTrack,
    updateTrackWithUndo,
    updateTrackNotesWithUndo,
    shiftTrackOctave,
    replaceTrackContentWithUndo,
    replaceTracksWithUndo,
    undoTrack,
    deleteTrack,
    toggleMute,
    toggleSolo,
    setVolume,
    setTrackInstrument,
    renameTrack,
    toggleTrackBarLock,
    toggleAllTracksBarLock,
    clearAllTrackBarLocks,
    duplicateTrack,
    restoreTrack,
    resetLoop,
    markArrangementSaved,
    loadArrangement,
    syncActiveArrangementName,
    detachArrangementIfActive,
  };
}
