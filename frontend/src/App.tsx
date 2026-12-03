import { AlertCircle, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  createArrangement,
  deleteArrangement,
  downloadLoopMidi,
  downloadTrackMidi,
  extendTrack,
  fetchConfig,
  generateTrack,
  getArrangement,
  listArrangements,
  refineTrack,
  renameArrangement,
  suggestChords,
  updateArrangement,
  uploadReferenceMidi,
} from "./api/client";
import { LoopAudioEngine } from "./audio/engine";
import { getMasterBars } from "./audio/scheduler";
import { ArrangementsDialog, type ArrangementsDialogMode } from "./components/ArrangementsDialog";
import { ChannelRack } from "./components/ChannelRack";
import { ComposerDock } from "./components/ComposerDock";
import { CUSTOM_MODEL_OPTION, Toolbar } from "./components/Toolbar";
import { useLoopStore } from "./state/useLoopStore";
import type {
  AppConfig,
  InstrumentOption,
  KeyMode,
  SavedArrangement,
  SavedArrangementSummary,
  TrackData,
} from "./types/music";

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

const DEFAULT_MODE_LABELS: Record<KeyMode, string> = {
  major: "Major",
  minor: "Minor",
  dorian: "Dorian",
  phrygian: "Phrygian",
  lydian: "Lydian",
  mixolydian: "Mixolydian",
  harmonic_minor: "Harmonic Minor",
  pentatonic_minor: "Minor Pentatonic",
};

const FALLBACK_CONFIG: AppConfig = {
  instruments: [],
  models: [
    {
      id: "deepseek/deepseek-v4.1-flash",
      label: "DeepSeek V4.1 Flash",
      provider: "DeepSeek",
      pricing_hint: "~$0.05-0.15 / $0.20-0.57 per 1M",
      notes: "Default model",
    },
  ],
  default_model: "deepseek/deepseek-v4.1-flash",
  jev_enabled: true,
  jev_model: "typesafe/jev-latest",
  key_roots: ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"],
  key_modes: [
    "major",
    "minor",
    "dorian",
    "phrygian",
    "lydian",
    "mixolydian",
    "harmonic_minor",
    "pentatonic_minor",
  ],
  mode_labels: DEFAULT_MODE_LABELS,
  genres: [],
  references: [],
  api_key_configured: true,
};

export default function App() {
  const store = useLoopStore();
  const [config, setConfig] = useState<AppConfig>(FALLBACK_CONFIG);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSuggestingChords, setIsSuggestingChords] = useState(false);
  const [isUploadingRef, setIsUploadingRef] = useState(false);
  const [chordVariation, setChordVariation] = useState(0);
  const [refiningTrackIds, setRefiningTrackIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [regeneratingTrackIds, setRegeneratingTrackIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [extendingTrackIds, setExtendingTrackIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [currentBeat, setCurrentBeat] = useState(0);
  const [arrangements, setArrangements] = useState<SavedArrangementSummary[]>([]);
  const [dialogMode, setDialogMode] = useState<ArrangementsDialogMode>("closed");
  const [saveDefaultName, setSaveDefaultName] = useState("");
  const [isSavingArrangement, setIsSavingArrangement] = useState(false);
  const [arrangementBusy, setArrangementBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const engineRef = useRef<LoopAudioEngine | null>(null);

  const getEngine = useCallback((): LoopAudioEngine => {
    if (engineRef.current == null) {
      engineRef.current = new LoopAudioEngine({
        onLoadingChange: (count) => setIsLoadingAudio(count > 0),
      });
    }
    return engineRef.current;
  }, []);

  useEffect(() => {
    const engine = getEngine();
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [getEngine]);

  useEffect(() => {
    let active = true;
    fetchConfig()
      .then((loaded) => {
        if (!active) {
          return;
        }
        setConfig(loaded);
        setConfigLoaded(true);
      })
      .catch((err: unknown) => {
        if (!active) {
          return;
        }
        setErrorMessage(
          err instanceof Error ? err.message : "Could not reach backend /api/config.",
        );
      });
    listArrangements()
      .then((items) => {
        if (!active) {
          return;
        }
        setArrangements(items);
      })
      .catch(() => {
        // Soft-fail on startup; user sees errors if they open Library or save.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    getEngine().updateState({
      tracks: store.tracks,
      bpm: store.settings.bpm,
      bars: store.settings.bars,
      metronomeEnabled: store.metronomeEnabled,
      swing: store.settings.swing,
      swingGrid: store.settings.swing_grid,
    });
  }, [
    getEngine,
    store.tracks,
    store.settings.bpm,
    store.settings.bars,
    store.metronomeEnabled,
    store.settings.swing,
    store.settings.swing_grid,
  ]);

  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    let frameId = 0;
    const step = () => {
      if (engineRef.current) {
        setCurrentBeat(engineRef.current.getCurrentBeat());
      }
      frameId = window.requestAnimationFrame(step);
    };
    frameId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frameId);
  }, [isPlaying]);

  const instrumentMap = useMemo(() => {
    const map = new Map<string, InstrumentOption>();
    for (const item of config.instruments) {
      map.set(item.id, item);
    }
    return map;
  }, [config.instruments]);

  const masterBars = useMemo(
    () => getMasterBars(store.tracks, store.settings.bars),
    [store.tracks, store.settings.bars],
  );

  const selectedTrack = useMemo(
    () => store.tracks.find((track) => track.id === selectedTrackId) ?? null,
    [store.tracks, selectedTrackId],
  );
  const selectedInstrument = selectedTrack
    ? instrumentMap.get(selectedTrack.instrument_id)
    : undefined;
  const isRefiningSelected = selectedTrack
    ? refiningTrackIds.has(selectedTrack.id) ||
      regeneratingTrackIds.has(selectedTrack.id) ||
      extendingTrackIds.has(selectedTrack.id)
    : false;

  const effectiveModel = useMemo(() => {
    if (store.selectedModel === CUSTOM_MODEL_OPTION) {
      return store.customModel.trim() || config.default_model;
    }
    return store.selectedModel || config.default_model;
  }, [store.selectedModel, store.customModel, config.default_model]);

  const handlePlay = useCallback(async () => {
    if (isPlaying || store.tracks.length === 0) {
      return;
    }
    const engine = getEngine();
    try {
      setErrorMessage(null);
      await engine.start();
      setIsPlaying(true);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Audio playback failed.");
      setIsPlaying(false);
    }
  }, [getEngine, isPlaying, store.tracks.length]);

  const handleStop = useCallback(() => {
    getEngine().stop();
    setIsPlaying(false);
    setCurrentBeat(0);
  }, [getEngine]);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      handleStop();
    } else {
      void handlePlay();
    }
  }, [handlePlay, handleStop, isPlaying]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" && event.key !== " ") {
        return;
      }
      if (dialogMode !== "closed") {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable ||
        (typeof target?.closest === "function" && target.closest("dialog"))
      ) {
        return;
      }
      if (store.tracks.length === 0 && !isPlaying) {
        return;
      }
      event.preventDefault();
      handleTogglePlay();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [dialogMode, handleTogglePlay, isPlaying, store.tracks.length]);

  const handleSelectGenre = (genreId: string) => {
    const match = config.genres.find((item) => item.id === genreId);
    if (!match) {
      store.updateSettings({ genre: genreId });
      return;
    }
    store.updateSettings({
      genre: genreId,
      swing: match.default_swing,
      swing_grid: match.default_swing_grid,
      humanize: match.default_humanize,
    });
  };

  const handleSelectTrack = useCallback((trackId: string) => {
    setSelectedTrackId((current) => (current === trackId ? null : trackId));
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedTrackId(null);
  }, []);

  const handleSuggestChords = async () => {
    setErrorMessage(null);
    setIsSuggestingChords(true);
    try {
      const result = await suggestChords({
        genre: store.settings.genre === "auto" ? "lofi_neosoul" : store.settings.genre,
        key_root: store.settings.key_root,
        key_mode: store.settings.key_mode,
        bars: masterBars,
        variation: chordVariation,
      });
      store.setChords(result.chords);
      setChordVariation((prev) => prev + 1);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to suggest chords.");
    } finally {
      setIsSuggestingChords(false);
    }
  };

  const handleUploadReference = async (file: File) => {
    setErrorMessage(null);
    setIsUploadingRef(true);
    try {
      const uploaded = await uploadReferenceMidi({
        file,
        genre_id: store.settings.genre,
      });
      setConfig((prev) => ({
        ...prev,
        references: [...prev.references, uploaded],
      }));
      store.setSelectedReferenceId(uploaded.id);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to upload reference MIDI.");
    } finally {
      setIsUploadingRef(false);
    }
  };

  const handleGenerateTrack = async (instrumentId: string | null, prompt: string) => {
    setErrorMessage(null);
    setIsGenerating(true);
    try {
      const response = await generateTrack({
        settings: store.settings,
        prompt,
        instrument_id: instrumentId,
        existing_tracks: store.tracks,
        model: effectiveModel,
        reference_id: store.selectedReferenceId,
      });
      store.addTrack(response.track);
      store.setLastUsage(response.usage);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to generate part.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRefineTrack = async (
    track: TrackData,
    refinementPrompt: string,
  ): Promise<boolean> => {
    setErrorMessage(null);
    setRefiningTrackIds((current) => {
      const next = new Set(current);
      next.add(track.id);
      return next;
    });
    try {
      const otherTracks = store.tracks.filter((item) => item.id !== track.id);
      const response = await refineTrack({
        settings: store.settings,
        target_track: track,
        refinement_prompt: refinementPrompt,
        other_tracks: otherTracks,
        instrument_id: track.instrument_id,
        model: effectiveModel,
        reference_id: store.selectedReferenceId,
      });
      store.updateTrackWithUndo(response.track);
      store.setLastUsage(response.usage);
      return true;
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to refine part.");
      return false;
    } finally {
      setRefiningTrackIds((current) => {
        const next = new Set(current);
        next.delete(track.id);
        return next;
      });
    }
  };

  const handleRegenerateTrack = async (track: TrackData): Promise<void> => {
    if (
      refiningTrackIds.has(track.id) ||
      regeneratingTrackIds.has(track.id) ||
      extendingTrackIds.has(track.id)
    ) {
      return;
    }
    setErrorMessage(null);
    setRegeneratingTrackIds((current) => {
      const next = new Set(current);
      next.add(track.id);
      return next;
    });
    try {
      const prompt = track.prompt.trim() || track.musical_summary.trim() || track.name;
      const otherTracks = store.tracks.filter((item) => item.id !== track.id);
      const response = await generateTrack({
        settings: { ...store.settings, bars: track.bars },
        prompt,
        instrument_id: track.instrument_id,
        existing_tracks: otherTracks,
        model: effectiveModel,
        reference_id: store.selectedReferenceId,
      });
      store.replaceTrackContentWithUndo(track.id, response.track);
      store.setLastUsage(response.usage);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to regenerate part.");
    } finally {
      setRegeneratingTrackIds((current) => {
        const next = new Set(current);
        next.delete(track.id);
        return next;
      });
    }
  };

  const handleExtendTrack = async (track: TrackData): Promise<void> => {
    if (
      track.bars !== 4 ||
      refiningTrackIds.has(track.id) ||
      regeneratingTrackIds.has(track.id) ||
      extendingTrackIds.has(track.id)
    ) {
      return;
    }
    setErrorMessage(null);
    setExtendingTrackIds((current) => {
      const next = new Set(current);
      next.add(track.id);
      return next;
    });
    try {
      const otherTracks = store.tracks.filter((item) => item.id !== track.id);
      const response = await extendTrack({
        settings: store.settings,
        target_track: track,
        other_tracks: otherTracks,
        model: effectiveModel,
        reference_id: store.selectedReferenceId,
      });
      store.replaceTrackContentWithUndo(track.id, response.track);
      store.setLastUsage(response.usage);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to extend part.");
    } finally {
      setExtendingTrackIds((current) => {
        const next = new Set(current);
        next.delete(track.id);
        return next;
      });
    }
  };

  const handleDeleteTrack = (trackId: string) => {
    store.deleteTrack(trackId);
    setSelectedTrackId((current) => (current === trackId ? null : current));
    if (store.tracks.length === 1 && isPlaying) {
      engineRef.current?.stop();
      setIsPlaying(false);
      setCurrentBeat(0);
    }
  };

  const handleExportFullMidi = async () => {
    setErrorMessage(null);
    try {
      await downloadLoopMidi(store.settings, store.tracks);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to export MIDI.");
    }
  };

  const handleExportTrackMidi = async (track: TrackData) => {
    setErrorMessage(null);
    try {
      await downloadTrackMidi(store.settings, track);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to export track MIDI.");
    }
  };

  const handleResetLoop = useCallback(() => {
    engineRef.current?.stop();
    setIsPlaying(false);
    setCurrentBeat(0);
    setErrorMessage(null);
    setSelectedTrackId(null);
    store.resetLoop();
  }, [store]);

  const computeDefaultArrangementName = useCallback((): string => {
    const modeLabel = config.mode_labels[store.settings.key_mode] ?? store.settings.key_mode;
    return `${store.settings.key_root} ${modeLabel} · ${store.settings.bpm} BPM`;
  }, [config.mode_labels, store.settings.bpm, store.settings.key_mode, store.settings.key_root]);

  const upsertArrangementSummary = useCallback((summary: SavedArrangementSummary) => {
    setArrangements((prev) => {
      const filtered = prev.filter((item) => item.id !== summary.id);
      return [summary, ...filtered].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    });
  }, []);

  const handleToolbarSave = async (): Promise<void> => {
    if (store.tracks.length === 0 || isSavingArrangement) {
      return;
    }
    setErrorMessage(null);
    setDialogError(null);
    if (!store.activeArrangementId || !store.activeArrangementName) {
      setSaveDefaultName(computeDefaultArrangementName());
      setDialogMode("save-new");
      return;
    }

    const activeId = store.activeArrangementId;
    const activeName = store.activeArrangementName;
    setIsSavingArrangement(true);
    try {
      const updated = await updateArrangement(activeId, {
        name: activeName,
        settings: store.settings,
        tracks: store.tracks,
        metronome_enabled: store.metronomeEnabled,
      });
      upsertArrangementSummary(toArrangementSummary(updated));
      store.markArrangementSaved(updated.id, updated.name);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 404) {
        store.detachArrangementIfActive(activeId);
        setArrangements((prev) => prev.filter((item) => item.id !== activeId));
        setSaveDefaultName(activeName);
        setDialogMode("save-new");
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : "Failed to save arrangement.");
    } finally {
      setIsSavingArrangement(false);
    }
  };

  const handleOpenLibrary = () => {
    setDialogError(null);
    setSaveDefaultName(store.activeArrangementName || computeDefaultArrangementName());
    setDialogMode("library");
    void listArrangements()
      .then((items) => setArrangements(items))
      .catch((err: unknown) => {
        setDialogError(err instanceof Error ? err.message : "Failed to load saved library.");
      });
  };

  const handleSaveNewArrangement = async (name: string): Promise<boolean> => {
    if (store.tracks.length === 0 || arrangementBusy) {
      return false;
    }
    setDialogError(null);
    setArrangementBusy(true);
    try {
      const saved = await createArrangement({
        name,
        settings: store.settings,
        tracks: store.tracks,
        metronome_enabled: store.metronomeEnabled,
      });
      upsertArrangementSummary(toArrangementSummary(saved));
      store.markArrangementSaved(saved.id, saved.name);
      setDialogMode("closed");
      return true;
    } catch (err: unknown) {
      setDialogError(err instanceof Error ? err.message : "Failed to save arrangement.");
      return false;
    } finally {
      setArrangementBusy(false);
    }
  };

  const handleLoadArrangement = async (id: string): Promise<boolean> => {
    if (arrangementBusy) {
      return false;
    }
    setDialogError(null);
    setArrangementBusy(true);
    try {
      const loaded = await getArrangement(id);
      engineRef.current?.stop();
      setIsPlaying(false);
      setCurrentBeat(0);
      setSelectedTrackId(null);
      setErrorMessage(null);
      store.loadArrangement(loaded);
      setDialogMode("closed");
      return true;
    } catch (err: unknown) {
      setDialogError(err instanceof Error ? err.message : "Failed to load arrangement.");
      return false;
    } finally {
      setArrangementBusy(false);
    }
  };

  const handleRenameArrangement = async (id: string, name: string): Promise<boolean> => {
    if (arrangementBusy) {
      return false;
    }
    setDialogError(null);
    setArrangementBusy(true);
    try {
      const summary = await renameArrangement(id, name);
      upsertArrangementSummary(summary);
      store.syncActiveArrangementName(id, summary.name);
      return true;
    } catch (err: unknown) {
      setDialogError(err instanceof Error ? err.message : "Failed to rename arrangement.");
      return false;
    } finally {
      setArrangementBusy(false);
    }
  };

  const handleDeleteArrangement = async (id: string): Promise<boolean> => {
    if (arrangementBusy) {
      return false;
    }
    setDialogError(null);
    setArrangementBusy(true);
    try {
      await deleteArrangement(id);
      setArrangements((prev) => prev.filter((item) => item.id !== id));
      store.detachArrangementIfActive(id);
      return true;
    } catch (err: unknown) {
      setDialogError(err instanceof Error ? err.message : "Failed to delete arrangement.");
      return false;
    } finally {
      setArrangementBusy(false);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--mc-shell)] text-[#e8e8e8]">
      <Toolbar
        settings={store.settings}
        displayBars={masterBars}
        keyRoots={config.key_roots}
        keyModes={config.key_modes}
        modeLabels={config.mode_labels}
        genres={config.genres}
        models={config.models}
        selectedModel={store.selectedModel}
        customModel={store.customModel}
        jevEnabled={config.jev_enabled}
        isPlaying={isPlaying}
        isLoadingAudio={isLoadingAudio}
        currentBeat={currentBeat}
        metronomeEnabled={store.metronomeEnabled}
        hasTracks={store.tracks.length > 0}
        lastUsage={store.lastUsage}
        activeArrangementName={store.activeArrangementName}
        isDirty={store.isDirty}
        savedCount={arrangements.length}
        isSaving={isSavingArrangement}
        onPlay={() => void handlePlay()}
        onStop={handleStop}
        onUpdateSettings={store.updateSettings}
        onSelectGenre={handleSelectGenre}
        onToggleMetronome={() => store.setMetronomeEnabled(!store.metronomeEnabled)}
        onSelectModel={store.setSelectedModel}
        onCustomModelChange={store.setCustomModel}
        onSave={() => void handleToolbarSave()}
        onOpenLibrary={handleOpenLibrary}
        onExportFullMidi={() => void handleExportFullMidi()}
        onConfirmResetLoop={handleResetLoop}
      />

      {configLoaded && !config.api_key_configured && (
        <div
          role="status"
          className="border-b border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] leading-tight text-amber-200"
        >
          <strong>OPENROUTER_API_KEY</strong> is not set on the backend yet. Copy{" "}
          <code className="rounded-[2px] bg-[var(--mc-lane)] px-1 py-0.5">.env.example</code> to{" "}
          <code className="rounded-[2px] bg-[var(--mc-lane)] px-1 py-0.5">.env</code>, add your key,
          and restart uvicorn.
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 border-b border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[10px] leading-tight text-rose-200"
        >
          <div className="flex items-center gap-1.5">
            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setErrorMessage(null)}
            className="rounded-[2px] p-0.5 text-rose-300 hover:bg-rose-500/20"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto p-1.5">
        <ChannelRack
          displayBars={masterBars}
          chords={store.settings.chords}
          isSuggesting={isSuggestingChords}
          tracks={store.tracks}
          selectedTrackId={selectedTrackId}
          undoByTrackId={store.undoByTrackId}
          refiningTrackIds={refiningTrackIds}
          regeneratingTrackIds={regeneratingTrackIds}
          extendingTrackIds={extendingTrackIds}
          isPlaying={isPlaying}
          currentBeat={currentBeat}
          instrumentById={(id) => instrumentMap.get(id)}
          onUpdateChordBar={store.updateChordBar}
          onSuggestChords={() => void handleSuggestChords()}
          onClearChords={() => store.setChords([])}
          onToggleMute={store.toggleMute}
          onToggleSolo={store.toggleSolo}
          onVolumeChange={store.setVolume}
          onShiftOctave={store.shiftTrackOctave}
          onExtend={(track) => void handleExtendTrack(track)}
          onRegenerate={(track) => void handleRegenerateTrack(track)}
          onUndo={store.undoTrack}
          onDelete={handleDeleteTrack}
          onDownloadMidi={(track) => void handleExportTrackMidi(track)}
          onSelect={handleSelectTrack}
        />
      </main>

      <ComposerDock
        loopBars={store.settings.bars}
        instruments={config.instruments}
        references={config.references}
        selectedReferenceId={store.selectedReferenceId}
        jevEnabled={config.jev_enabled}
        selectedTrack={selectedTrack}
        selectedInstrument={selectedInstrument}
        isGenerating={isGenerating}
        isUploadingRef={isUploadingRef}
        isRefiningSelected={isRefiningSelected}
        onSelectReferenceId={store.setSelectedReferenceId}
        onUploadReference={handleUploadReference}
        onGenerate={handleGenerateTrack}
        onRefine={handleRefineTrack}
        onClearSelection={handleClearSelection}
      />

      <ArrangementsDialog
        openMode={dialogMode}
        arrangements={arrangements}
        activeArrangementId={store.activeArrangementId}
        hasTracks={store.tracks.length > 0}
        isDirty={store.isDirty}
        defaultSaveName={saveDefaultName}
        modeLabels={config.mode_labels}
        isBusy={arrangementBusy}
        errorMessage={dialogError}
        onClose={() => {
          setDialogError(null);
          setDialogMode("closed");
        }}
        onSaveNew={handleSaveNewArrangement}
        onLoad={handleLoadArrangement}
        onRename={handleRenameArrangement}
        onDelete={handleDeleteArrangement}
      />
    </div>
  );
}
