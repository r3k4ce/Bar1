import { useCallback, useEffect, useMemo, useState } from "react";
import { canShiftOctave, shiftNotesOctave } from "../music/pitch";
import type {
  DrumVariation,
  LoopBars,
  LoopSettings,
  SavedArrangement,
  TrackData,
  UsageStats,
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
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  selectedModel: string;
  customModel: string;
  selectedReferenceId: string;
  tracks: TrackData[];
  undoByTrackId: Record<string, TrackData>;
  activeArrangementId: string | null;
  activeArrangementName: string | null;
  savedSignature: string | null;
}

const DEFAULT_DRUM_VOLUME = 0.75;

const DEFAULT_PERSISTED_STATE: PersistedLoopState = {
  settings: DEFAULT_SETTINGS,
  drumsEnabled: false,
  drumVariation: "A",
  drumVolume: DEFAULT_DRUM_VOLUME,
  selectedModel: "deepseek/deepseek-v4.1-flash",
  customModel: "",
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

function normalizeTrackBars(track: TrackData, fallbackBars: LoopBars): TrackData {
  const rawBars = (track as Partial<TrackData>).bars;
  if (rawBars === 4 || rawBars === 8) {
    return track;
  }
  const hasLateNotes = Array.isArray(track.notes) && track.notes.some((n) => n.start_beat >= 16);
  const inferred: LoopBars = hasLateNotes ? 8 : fallbackBars;
  return { ...track, bars: inferred };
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
      drumsEnabled: Boolean(parsed.drumsEnabled),
      drumVariation: normalizeDrumVariation(parsed.drumVariation),
      drumVolume: clampDrumVolume(parsed.drumVolume),
      selectedModel:
        typeof parsed.selectedModel === "string" && parsed.selectedModel.trim()
          ? parsed.selectedModel
          : DEFAULT_PERSISTED_STATE.selectedModel,
      customModel: typeof parsed.customModel === "string" ? parsed.customModel : "",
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

export function useLoopStore() {
  const [state, setState] = useState<PersistedLoopState>(loadInitialState);
  const [lastUsage, setLastUsage] = useState<UsageStats | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors in restricted environments.
    }
  }, [state]);

  const updateSettings = useCallback((patch: Partial<LoopSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const setChords = useCallback((chords: string[]) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, chords: chords.slice(0, 8) },
    }));
  }, []);

  const updateChordBar = useCallback((barIndex: number, symbol: string) => {
    if (barIndex < 0 || barIndex >= 8) {
      return;
    }
    setState((prev) => {
      const length = Math.min(8, Math.max(prev.settings.bars, prev.settings.chords.length, barIndex + 1));
      const next = Array.from({ length }, (_, idx) => prev.settings.chords[idx] ?? "");
      next[barIndex] = symbol;
      return {
        ...prev,
        settings: { ...prev.settings, chords: next },
      };
    });
  }, []);

  const setDrumsEnabled = useCallback((enabled: boolean) => {
    setState((prev) => ({ ...prev, drumsEnabled: enabled }));
  }, []);

  const setDrumVariation = useCallback((variation: DrumVariation) => {
    setState((prev) => ({ ...prev, drumVariation: variation }));
  }, []);

  const setDrumVolume = useCallback((volume: number) => {
    setState((prev) => ({ ...prev, drumVolume: clampDrumVolume(volume) }));
  }, []);

  const setSelectedModel = useCallback((model: string) => {
    setState((prev) => ({ ...prev, selectedModel: model }));
  }, []);

  const setCustomModel = useCallback((customModel: string) => {
    setState((prev) => ({ ...prev, customModel }));
  }, []);

  const setSelectedReferenceId = useCallback((referenceId: string) => {
    setState((prev) => ({ ...prev, selectedReferenceId: referenceId }));
  }, []);

  const addTrack = useCallback((track: TrackData) => {
    setState((prev) => ({
      ...prev,
      tracks: [...prev.tracks, track],
    }));
  }, []);

  const updateTrackWithUndo = useCallback((updatedTrack: TrackData) => {
    setState((prev) => {
      const existing = prev.tracks.find((item) => item.id === updatedTrack.id);
      const nextUndo = existing
        ? { ...prev.undoByTrackId, [updatedTrack.id]: existing }
        : prev.undoByTrackId;
      return {
        ...prev,
        tracks: prev.tracks.map((item) => (item.id === updatedTrack.id ? updatedTrack : item)),
        undoByTrackId: nextUndo,
      };
    });
  }, []);

  const shiftTrackOctave = useCallback((trackId: string, deltaOctaves: number) => {
    setState((prev) => {
      const target = prev.tracks.find((item) => item.id === trackId);
      if (!target || !canShiftOctave(target.notes, deltaOctaves)) {
        return prev;
      }
      const shiftedNotes = shiftNotesOctave(target.notes, deltaOctaves);
      return {
        ...prev,
        tracks: prev.tracks.map((item) =>
          item.id === trackId ? { ...item, notes: shiftedNotes } : item,
        ),
      };
    });
  }, []);

  const replaceTrackContentWithUndo = useCallback((trackId: string, generatedTrack: TrackData) => {
    setState((prev) => {
      const existing = prev.tracks.find((item) => item.id === trackId);
      if (!existing) {
        return prev;
      }
      const replaced: TrackData = {
        ...generatedTrack,
        id: existing.id,
        muted: existing.muted,
        solo: existing.solo,
        volume: existing.volume,
      };
      return {
        ...prev,
        tracks: prev.tracks.map((item) => (item.id === trackId ? replaced : item)),
        undoByTrackId: { ...prev.undoByTrackId, [trackId]: existing },
      };
    });
  }, []);

  const undoTrack = useCallback((trackId: string) => {
    setState((prev) => {
      const snapshot = prev.undoByTrackId[trackId];
      if (!snapshot) {
        return prev;
      }
      const restUndo = { ...prev.undoByTrackId };
      delete restUndo[trackId];
      return {
        ...prev,
        tracks: prev.tracks.map((item) => (item.id === trackId ? snapshot : item)),
        undoByTrackId: restUndo,
      };
    });
  }, []);

  const deleteTrack = useCallback((trackId: string) => {
    setState((prev) => {
      const restUndo = { ...prev.undoByTrackId };
      delete restUndo[trackId];
      return {
        ...prev,
        tracks: prev.tracks.filter((item) => item.id !== trackId),
        undoByTrackId: restUndo,
      };
    });
  }, []);

  const toggleMute = useCallback((trackId: string) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((item) =>
        item.id === trackId ? { ...item, muted: !item.muted } : item,
      ),
    }));
  }, []);

  const toggleSolo = useCallback((trackId: string) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((item) =>
        item.id === trackId ? { ...item, solo: !item.solo } : item,
      ),
    }));
  }, []);

  const setVolume = useCallback((trackId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((item) =>
        item.id === trackId ? { ...item, volume: clamped } : item,
      ),
    }));
  }, []);

  const resetLoop = useCallback(() => {
    setLastUsage(null);
    setState((prev) => ({
      ...DEFAULT_PERSISTED_STATE,
      selectedModel: prev.selectedModel,
      customModel: prev.customModel,
      selectedReferenceId: prev.selectedReferenceId,
    }));
  }, []);

  const markArrangementSaved = useCallback((id: string, name: string) => {
    setState((prev) => ({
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
  }, []);

  const loadArrangement = useCallback((arrangement: SavedArrangement) => {
    setLastUsage(null);
    setState((prev) => {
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
        ...prev,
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
      };
    });
  }, []);

  const syncActiveArrangementName = useCallback((id: string, name: string) => {
    setState((prev) => {
      if (prev.activeArrangementId !== id) {
        return prev;
      }
      return { ...prev, activeArrangementName: name };
    });
  }, []);

  const detachArrangementIfActive = useCallback((id: string) => {
    setState((prev) => {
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
  }, []);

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
    lastUsage,
    setLastUsage,
    updateSettings,
    setChords,
    updateChordBar,
    setDrumsEnabled,
    setDrumVariation,
    setDrumVolume,
    setSelectedModel,
    setCustomModel,
    setSelectedReferenceId,
    addTrack,
    updateTrackWithUndo,
    shiftTrackOctave,
    replaceTrackContentWithUndo,
    undoTrack,
    deleteTrack,
    toggleMute,
    toggleSolo,
    setVolume,
    resetLoop,
    markArrangementSaved,
    loadArrangement,
    syncActiveArrangementName,
    detachArrangementIfActive,
  };
}
