import { useCallback, useEffect, useMemo, useState } from "react";
import { notesEqual } from "../music/pianoRollOps";
import { canShiftOctave, shiftNotesOctave } from "../music/pitch";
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
export const LEGACY_STORAGE_KEYS = ["barone:loop:v1", "midi-comp:loop:v1"] as const;

export const DEFAULT_SETTINGS: LoopSettings = {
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

interface LoopStoreState {
  persisted: PersistedLoopState;
  undoStacks: Record<string, TrackData[]>;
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
  return Math.max(0, Math.min(1, volume));
}

function normalizeDrumVariation(variation: unknown): DrumVariation {
  return variation === "B" ? "B" : "A";
}

function computeArrangementSignature(
  settings: LoopSettings,
  tracks: TrackData[],
  drumsEnabled: boolean,
  drumVariation: DrumVariation,
  drumVolume: number,
): string {
  return JSON.stringify({ settings, tracks, drumsEnabled, drumVariation, drumVolume });
}

function normalizeLockedBars(lockedBars: unknown, bars: LoopBars): number[] {
  if (!Array.isArray(lockedBars)) {
    return [];
  }
  const unique = new Set<number>();
  for (const item of lockedBars) {
    if (typeof item === "number" && Number.isInteger(item) && item >= 0 && item < bars) {
      unique.add(item);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

function withLockedBars(track: TrackData, lockedBars: number[]): TrackData {
  if (lockedBars.length === 0) {
    if (!("locked_bars" in track)) {
      return track;
    }
    const { locked_bars: _omitted, ...rest } = track;
    void _omitted;
    return rest;
  }
  return { ...track, locked_bars: lockedBars };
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
    if (raw === null) {
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        const candidate = window.localStorage.getItem(legacyKey);
        if (candidate !== null) {
          raw = candidate;
          break;
        }
      }
    }
    if (!raw) {
      return DEFAULT_PERSISTED_STATE;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedLoopState>;
    const mergedSettings: LoopSettings = {
      ...DEFAULT_SETTINGS,
      ...(parsed.settings ?? {}),
      bars: parsed.settings?.bars === 8 ? 8 : 4,
      chords: Array.isArray(parsed.settings?.chords) ? parsed.settings.chords.slice(0, 8) : [],
    };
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
    return {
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
  if (!track.is_starter) {
    return track;
  }
  const { is_starter: _omitted, ...rest } = track;
  void _omitted;
  return rest;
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

export function useLoopStore() {
  const [storeState, setStoreState] = useState<LoopStoreState>(() => {
    const persisted = loadInitialState();
    return {
      persisted,
      undoStacks: seedUndoStacks(persisted.undoByTrackId),
    };
  });
  const state = storeState.persisted;

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(storeState.persisted));
    } catch {
      // Ignore storage quota errors in restricted environments.
    }
  }, [storeState.persisted]);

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

  const updateTrackWithUndo = useCallback((updatedTrack: TrackData) => {
    setStoreState((prev) => {
      const existing = prev.persisted.tracks.find((item) => item.id === updatedTrack.id);
      const ownedTrack = asUserOwnedTrack(updatedTrack);
      const undoUpdate = existing
        ? pushTrackUndo(prev.undoStacks, prev.persisted.undoByTrackId, updatedTrack.id, existing)
        : { undoStacks: prev.undoStacks, undoByTrackId: prev.persisted.undoByTrackId };
      return {
        persisted: {
          ...prev.persisted,
          tracks: prev.persisted.tracks.map((item) =>
            item.id === updatedTrack.id ? ownedTrack : item,
          ),
          undoByTrackId: undoUpdate.undoByTrackId,
        },
        undoStacks: undoUpdate.undoStacks,
      };
    });
  }, []);

  const updateTrackNotesWithUndo = useCallback((trackId: string, notes: NoteEvent[]) => {
    setStoreState((prev) => {
      const existing = prev.persisted.tracks.find((item) => item.id === trackId);
      if (!existing) {
        return prev;
      }
      const finalized = deduplicateAndSortNotes(notes);
      if (notesEqual(existing.notes, finalized)) {
        return prev;
      }
      const undoUpdate = pushTrackUndo(
        prev.undoStacks,
        prev.persisted.undoByTrackId,
        trackId,
        existing,
      );
      const updatedTrack: TrackData = asUserOwnedTrack({ ...existing, notes: finalized });
      return {
        persisted: {
          ...prev.persisted,
          tracks: prev.persisted.tracks.map((item) => (item.id === trackId ? updatedTrack : item)),
          undoByTrackId: undoUpdate.undoByTrackId,
        },
        undoStacks: undoUpdate.undoStacks,
      };
    });
  }, []);

  const shiftTrackOctave = useCallback(
    (trackId: string, deltaOctaves: number) => {
      updatePersisted((prev) => {
        const target = prev.tracks.find((item) => item.id === trackId);
        if (!target || !canShiftOctave(target.notes, deltaOctaves)) {
          return prev;
        }
        const shiftedNotes = shiftNotesOctave(target.notes, deltaOctaves);
        return {
          ...prev,
          tracks: prev.tracks.map((item) =>
            item.id === trackId ? asUserOwnedTrack({ ...item, notes: shiftedNotes }) : item,
          ),
        };
      });
    },
    [updatePersisted],
  );

  const replaceTrackContentWithUndo = useCallback((trackId: string, generatedTrack: TrackData) => {
    setStoreState((prev) => {
      const existing = prev.persisted.tracks.find((item) => item.id === trackId);
      if (!existing) {
        return prev;
      }
      const replaced = mergeReplacedTrack(existing, generatedTrack);
      const undoUpdate = pushTrackUndo(
        prev.undoStacks,
        prev.persisted.undoByTrackId,
        trackId,
        existing,
      );
      return {
        persisted: {
          ...prev.persisted,
          tracks: prev.persisted.tracks.map((item) => (item.id === trackId ? replaced : item)),
          undoByTrackId: undoUpdate.undoByTrackId,
        },
        undoStacks: undoUpdate.undoStacks,
      };
    });
  }, []);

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
      updatePersisted((prev) => ({
        ...prev,
        tracks: prev.tracks.map((item) =>
          item.id === trackId ? { ...item, muted: !item.muted } : item,
        ),
      }));
    },
    [updatePersisted],
  );

  const toggleSolo = useCallback(
    (trackId: string) => {
      updatePersisted((prev) => ({
        ...prev,
        tracks: prev.tracks.map((item) =>
          item.id === trackId ? { ...item, solo: !item.solo } : item,
        ),
      }));
    },
    [updatePersisted],
  );

  const setVolume = useCallback(
    (trackId: string, volume: number) => {
      const clamped = Math.max(0, Math.min(1, volume));
      updatePersisted((prev) => ({
        ...prev,
        tracks: prev.tracks.map((item) =>
          item.id === trackId ? { ...item, volume: clamped } : item,
        ),
      }));
    },
    [updatePersisted],
  );

  const setTrackInstrument = useCallback(
    (trackId: string, instrumentId: string) => {
      updatePersisted((prev) => ({
        ...prev,
        tracks: prev.tracks.map((item) =>
          item.id === trackId ? asUserOwnedTrack({ ...item, instrument_id: instrumentId }) : item,
        ),
      }));
    },
    [updatePersisted],
  );

  const renameTrack = useCallback(
    (trackId: string, name: string) => {
      const clean = name.trim();
      if (!clean) {
        return;
      }
      updatePersisted((prev) => ({
        ...prev,
        tracks: prev.tracks.map((item) =>
          item.id === trackId ? asUserOwnedTrack({ ...item, name: clean }) : item,
        ),
      }));
    },
    [updatePersisted],
  );

  const toggleTrackBarLock = useCallback(
    (trackId: string, barIndex: number) => {
      updatePersisted((prev) => ({
        ...prev,
        tracks: prev.tracks.map((item) => {
          if (item.id !== trackId || !Number.isInteger(barIndex) || barIndex < 0 || barIndex >= item.bars) {
            return item;
          }
          const current = new Set(normalizeLockedBars(item.locked_bars, item.bars));
          if (current.has(barIndex)) {
            current.delete(barIndex);
          } else {
            current.add(barIndex);
          }
          return asUserOwnedTrack(withLockedBars(item, Array.from(current).sort((a, b) => a - b)));
        }),
      }));
    },
    [updatePersisted],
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
            const current = new Set(normalizeLockedBars(item.locked_bars, item.bars));
            if (allLocked) {
              current.delete(barIndex);
            } else {
              current.add(barIndex);
            }
            return asUserOwnedTrack(withLockedBars(item, Array.from(current).sort((a, b) => a - b)));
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
      const sourceIndex = state.tracks.findIndex((item) => item.id === trackId);
      if (sourceIndex < 0) {
        return null;
      }
      const copy = buildDuplicatedTrack(state.tracks[sourceIndex]!, state.tracks);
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
    [state.tracks, updatePersisted],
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
    }));
  }, []);

  const markArrangementSaved = useCallback(
    (id: string, name: string) => {
      updatePersisted((prev) => ({
        ...prev,
        activeArrangementId: id,
        activeArrangementName: name,
        savedSignature: computeArrangementSignature(
          prev.settings,
          prev.tracks,
          prev.drumsEnabled,
          prev.drumVariation,
          prev.drumVolume,
        ),
      }));
    },
    [updatePersisted],
  );

  const loadArrangement = useCallback((arrangement: SavedArrangement) => {
    setStoreState((prev) => {
      const normalizedSettings: LoopSettings = {
        ...DEFAULT_SETTINGS,
        ...arrangement.settings,
        bars: arrangement.settings.bars === 8 ? 8 : 4,
        chords: Array.isArray(arrangement.settings.chords)
          ? arrangement.settings.chords.slice(0, 8)
          : [],
      };
      const normalizedTracks = arrangement.tracks.map((track) =>
        normalizeTrackBars(track, normalizedSettings.bars),
      );
      const drumsEnabled = Boolean(arrangement.drums_enabled);
      const drumVariation = normalizeDrumVariation(arrangement.drum_variation);
      const drumVolume = clampDrumVolume(arrangement.drum_volume);
      return {
        persisted: {
          ...prev.persisted,
          settings: normalizedSettings,
          tracks: normalizedTracks,
          drumsEnabled,
          drumVariation,
          drumVolume,
          undoByTrackId: {},
          activeArrangementId: arrangement.id,
          activeArrangementName: arrangement.name,
          savedSignature: computeArrangementSignature(
            normalizedSettings,
            normalizedTracks,
            drumsEnabled,
            drumVariation,
            drumVolume,
          ),
        },
        undoStacks: {},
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

  const detachArrangementIfActive = useCallback(
    (id: string) => {
      updatePersisted((prev) => {
        if (prev.activeArrangementId !== id) {
          return prev;
        }
        return {
          ...prev,
          activeArrangementId: null,
          activeArrangementName: null,
          savedSignature: null,
        };
      });
    },
    [updatePersisted],
  );

  const currentSignature = useMemo(
    () =>
      computeArrangementSignature(
        state.settings,
        state.tracks,
        state.drumsEnabled,
        state.drumVariation,
        state.drumVolume,
      ),
    [
      state.settings,
      state.tracks,
      state.drumsEnabled,
      state.drumVariation,
      state.drumVolume,
    ],
  );
  const isDirty =
    state.activeArrangementId !== null
      ? currentSignature !== state.savedSignature
      : state.tracks.length > 0;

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
