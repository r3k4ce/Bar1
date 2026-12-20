import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  createArrangement,
  deleteArrangement,
  getArrangement,
  listArrangements,
  renameArrangement,
  updateArrangement,
} from "../api/client";
import { getMasterBars } from "../audio/scheduler";
import type { ArrangementsDialogMode } from "../components/ArrangementsDialog";
import type {
  DrumVariation,
  KeyMode,
  LoopSettings,
  SavedArrangement,
  SavedArrangementSummary,
  TrackData,
} from "../types/music";
import { getErrorMessage } from "../utils/errors";
import type { ToastOptions } from "./useToast";

function toArrangementSummary(saved: SavedArrangement): SavedArrangementSummary {
  return {
    id: saved.id,
    name: saved.name,
    created_at: saved.created_at,
    updated_at: saved.updated_at,
    key_root: saved.settings.key_root,
    key_mode: saved.settings.key_mode,
    bpm: saved.settings.bpm,
    bars: getMasterBars(saved.tracks, saved.settings.bars),
    genre: saved.settings.genre,
    track_count: saved.tracks.length,
  };
}

interface UseArrangementsLibraryOptions {
  settings: LoopSettings;
  tracks: TrackData[];
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  masterVolume: number;
  activeArrangementId: string | null;
  activeArrangementName: string | null;
  modeLabels: Record<KeyMode, string>;
  markArrangementSaved: (id: string, name: string) => void;
  detachArrangementIfActive: (id: string) => void;
  syncActiveArrangementName: (id: string, name: string) => void;
  loadArrangement: (arrangement: SavedArrangement) => void;
  onBeforeLoadArrangement: () => void;
  setErrorMessage: (message: string | null) => void;
  showToast: (text: string, options?: ToastOptions) => void;
}

export function useArrangementsLibrary({
  settings,
  tracks,
  drumsEnabled,
  drumVariation,
  drumVolume,
  masterVolume,
  activeArrangementId,
  activeArrangementName,
  modeLabels,
  markArrangementSaved,
  detachArrangementIfActive,
  syncActiveArrangementName,
  loadArrangement,
  onBeforeLoadArrangement,
  setErrorMessage,
  showToast,
}: UseArrangementsLibraryOptions) {
  const [arrangements, setArrangements] = useState<SavedArrangementSummary[]>([]);
  const [dialogMode, setDialogMode] = useState<ArrangementsDialogMode>("closed");
  const [saveDefaultName, setSaveDefaultName] = useState("");
  const [isSavingArrangement, setIsSavingArrangement] = useState(false);
  const [arrangementBusy, setArrangementBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listArrangements()
      .then((items) => {
        if (active) {
          setArrangements(items);
        }
      })
      .catch(() => {
        // Soft-fail on startup; user sees errors if they open Library or save.
      });
    return () => {
      active = false;
    };
  }, []);

  const computeDefaultArrangementName = useCallback((): string => {
    const modeLabel = modeLabels[settings.key_mode] ?? settings.key_mode;
    return `${settings.key_root} ${modeLabel} · ${settings.bpm} BPM`;
  }, [modeLabels, settings.bpm, settings.key_mode, settings.key_root]);

  const upsertArrangementSummary = useCallback((summary: SavedArrangementSummary) => {
    setArrangements((prev) => {
      const filtered = prev.filter((item) => item.id !== summary.id);
      return [summary, ...filtered].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    });
  }, []);

  const handleToolbarSave = useCallback(async (): Promise<void> => {
    if (tracks.length === 0 || isSavingArrangement) {
      return;
    }
    setErrorMessage(null);
    setDialogError(null);
    if (!activeArrangementId || !activeArrangementName) {
      setSaveDefaultName(computeDefaultArrangementName());
      setDialogMode("save-new");
      return;
    }

    const activeId = activeArrangementId;
    const activeName = activeArrangementName;
    setIsSavingArrangement(true);
    try {
      const updated = await updateArrangement(activeId, {
        name: activeName,
        settings,
        tracks,
        drums_enabled: drumsEnabled,
        drum_variation: drumVariation,
        drum_volume: drumVolume,
        master_volume: masterVolume,
      });
      upsertArrangementSummary(toArrangementSummary(updated));
      markArrangementSaved(updated.id, updated.name);
      showToast(`Saved "${updated.name}"`);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 404) {
        detachArrangementIfActive(activeId);
        setArrangements((prev) => prev.filter((item) => item.id !== activeId));
        setSaveDefaultName(activeName);
        setDialogMode("save-new");
        return;
      }
      setErrorMessage(getErrorMessage(err, "Failed to save arrangement."));
    } finally {
      setIsSavingArrangement(false);
    }
  }, [
    activeArrangementId,
    activeArrangementName,
    computeDefaultArrangementName,
    detachArrangementIfActive,
    drumVariation,
    drumVolume,
    drumsEnabled,
    isSavingArrangement,
    markArrangementSaved,
    masterVolume,
    setErrorMessage,
    settings,
    showToast,
    tracks,
    upsertArrangementSummary,
  ]);

  const handleOpenLibrary = useCallback(() => {
    setDialogError(null);
    setSaveDefaultName(activeArrangementName || computeDefaultArrangementName());
    setDialogMode("library");
    void listArrangements()
      .then((items) => setArrangements(items))
      .catch((err: unknown) => {
        setDialogError(getErrorMessage(err, "Failed to load saved library."));
      });
  }, [activeArrangementName, computeDefaultArrangementName]);

  const handleSaveNewArrangement = useCallback(
    async (name: string): Promise<boolean> => {
      if (tracks.length === 0 || arrangementBusy) {
        return false;
      }
      setDialogError(null);
      setArrangementBusy(true);
      try {
        const saved = await createArrangement({
          name,
          settings,
          tracks,
          drums_enabled: drumsEnabled,
          drum_variation: drumVariation,
          drum_volume: drumVolume,
          master_volume: masterVolume,
        });
        upsertArrangementSummary(toArrangementSummary(saved));
        markArrangementSaved(saved.id, saved.name);
        setDialogMode("closed");
        showToast(`Saved "${saved.name}"`);
        return true;
      } catch (err: unknown) {
        setDialogError(getErrorMessage(err, "Failed to save arrangement."));
        return false;
      } finally {
        setArrangementBusy(false);
      }
    },
    [
      arrangementBusy,
      drumVariation,
      drumVolume,
      drumsEnabled,
      markArrangementSaved,
      masterVolume,
      settings,
      showToast,
      tracks,
      upsertArrangementSummary,
    ],
  );

  const handleLoadArrangement = useCallback(
    async (id: string): Promise<boolean> => {
      if (arrangementBusy) {
        return false;
      }
      setDialogError(null);
      setArrangementBusy(true);
      try {
        const loaded = await getArrangement(id);
        onBeforeLoadArrangement();
        loadArrangement(loaded);
        setDialogMode("closed");
        return true;
      } catch (err: unknown) {
        setDialogError(getErrorMessage(err, "Failed to load arrangement."));
        return false;
      } finally {
        setArrangementBusy(false);
      }
    },
    [arrangementBusy, loadArrangement, onBeforeLoadArrangement],
  );

  const handleRenameArrangement = useCallback(
    async (id: string, name: string): Promise<boolean> => {
      if (arrangementBusy) {
        return false;
      }
      setDialogError(null);
      setArrangementBusy(true);
      try {
        const summary = await renameArrangement(id, name);
        upsertArrangementSummary(summary);
        syncActiveArrangementName(id, summary.name);
        return true;
      } catch (err: unknown) {
        setDialogError(getErrorMessage(err, "Failed to rename arrangement."));
        return false;
      } finally {
        setArrangementBusy(false);
      }
    },
    [arrangementBusy, syncActiveArrangementName, upsertArrangementSummary],
  );

  const handleDeleteArrangement = useCallback(
    async (id: string): Promise<boolean> => {
      if (arrangementBusy) {
        return false;
      }
      setDialogError(null);
      setArrangementBusy(true);
      try {
        await deleteArrangement(id);
        setArrangements((prev) => prev.filter((item) => item.id !== id));
        detachArrangementIfActive(id);
        return true;
      } catch (err: unknown) {
        setDialogError(getErrorMessage(err, "Failed to delete arrangement."));
        return false;
      } finally {
        setArrangementBusy(false);
      }
    },
    [arrangementBusy, detachArrangementIfActive],
  );

  const closeDialog = useCallback(() => {
    setDialogError(null);
    setDialogMode("closed");
  }, []);

  return {
    arrangements,
    dialogMode,
    saveDefaultName,
    isSavingArrangement,
    arrangementBusy,
    dialogError,
    handleToolbarSave,
    handleOpenLibrary,
    handleSaveNewArrangement,
    handleLoadArrangement,
    handleRenameArrangement,
    handleDeleteArrangement,
    closeDialog,
  };
}
