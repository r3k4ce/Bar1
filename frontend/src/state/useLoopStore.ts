import { useCallback, useEffect, useState } from "react";
import { canShiftOctave, shiftNotesOctave } from "../music/pitch";
import type { LoopSettings, TrackData, UsageStats } from "../types/music";

export const STORAGE_KEY = "midi-comp:loop:v1";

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
  metronomeEnabled: boolean;
  selectedModel: string;
  customModel: string;
  selectedReferenceId: string;
  tracks: TrackData[];
  undoByTrackId: Record<string, TrackData>;
}

const DEFAULT_PERSISTED_STATE: PersistedLoopState = {
  settings: DEFAULT_SETTINGS,
  metronomeEnabled: false,
  selectedModel: "deepseek/deepseek-v4.1-flash",
  customModel: "",
  selectedReferenceId: "auto",
  tracks: [],
  undoByTrackId: {},
};

function loadInitialState(): PersistedLoopState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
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
    return {
      settings: mergedSettings,
      metronomeEnabled: Boolean(parsed.metronomeEnabled),
      selectedModel:
        typeof parsed.selectedModel === "string" && parsed.selectedModel.trim()
          ? parsed.selectedModel
          : DEFAULT_PERSISTED_STATE.selectedModel,
      customModel: typeof parsed.customModel === "string" ? parsed.customModel : "",
      selectedReferenceId:
        typeof parsed.selectedReferenceId === "string" && parsed.selectedReferenceId.trim()
          ? parsed.selectedReferenceId
          : "auto",
      tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
      undoByTrackId:
        parsed.undoByTrackId && typeof parsed.undoByTrackId === "object"
          ? parsed.undoByTrackId
          : {},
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
    setState((prev) => {
      const next = Array.from(
        { length: prev.settings.bars },
        (_, idx) => prev.settings.chords[idx] ?? "",
      );
      next[barIndex] = symbol;
      return {
        ...prev,
        settings: { ...prev.settings, chords: next },
      };
    });
  }, []);

  const setMetronomeEnabled = useCallback((enabled: boolean) => {
    setState((prev) => ({ ...prev, metronomeEnabled: enabled }));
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

  return {
    ...state,
    lastUsage,
    setLastUsage,
    updateSettings,
    setChords,
    updateChordBar,
    setMetronomeEnabled,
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
  };
}
