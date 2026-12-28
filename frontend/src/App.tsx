import { AlertCircle, Loader2, RefreshCw, RotateCw, Upload, X } from "lucide-react";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, RequestTimeoutError, fetchConfig, importMidiFile } from "./api/client";
import { DRUM_KITS } from "./audio/drums/kits";
import type { DrumKitId } from "./audio/drums/types";
import { getMasterBars } from "./audio/scheduler";
import type { NoteClipboard } from "./music/pianoRollOps";
import { createTapTempoTracker, type TapTempoTracker } from "./music/tapTempo";
import { ChannelRack } from "./components/ChannelRack";
import { ComposerDock } from "./components/ComposerDock";
import { IconButton } from "./components/IconButton";
import { LiveAnnouncerProvider } from "./components/LiveAnnouncer";
import { MidiImportDialog, type MidiImportCommitOptions } from "./components/MidiImportDialog";
import { ToastBar } from "./components/ToastBar";
import { Toolbar } from "./components/Toolbar";
import { VirtualKeyboardDrawer } from "./components/VirtualKeyboardDrawer";
import { useArrangementsLibrary } from "./state/useArrangementsLibrary";
import { useAudioTransport } from "./state/useAudioTransport";
import { useChordStudio } from "./state/useChordStudio";
import { useGlobalShortcuts } from "./state/useGlobalShortcuts";
import { useLiveInput } from "./state/useLiveInput";
import { useLoopStore, type ArrangementSnapshot } from "./state/useLoopStore";
import { useToast } from "./state/useToast";
import { useTrackOperations } from "./state/useTrackOperations";
import type { QuantizeGrid } from "./music/quantize";
import type {
  AppConfig,
  ConfigStatus,
  ImportMidiResponse,
  InstrumentOption,
  KeyMode,
  LoopSettings,
  ReferenceClip,
  ResyncMode,
} from "./types/music";
import { getErrorMessage } from "./utils/errors";

const ArrangementsDialog = lazy(() =>
  import("./components/ArrangementsDialog").then((module) => ({
    default: module.ArrangementsDialog,
  })),
);
const PianoRoll = lazy(() =>
  import("./components/PianoRoll").then((module) => ({ default: module.PianoRoll })),
);
const ShortcutsDialog = lazy(() =>
  import("./components/ShortcutsDialog").then((module) => ({ default: module.ShortcutsDialog })),
);

const CONFIG_ERROR_FALLBACK =
  "Could not connect to the studio server. Make sure the backend is running and try again.";

function formatConfigLoadError(err: unknown): string {
  if (err instanceof RequestTimeoutError) {
    return err.message;
  }
  if (err instanceof ApiError) {
    if (
      err.message.trim() &&
      !err.message.includes("/api/") &&
      !(err.status >= 500 && err.message.startsWith("Request failed with status "))
    ) {
      return err.message;
    }
    return CONFIG_ERROR_FALLBACK;
  }
  if (
    err instanceof Error &&
    err.message.trim() &&
    err.message !== "Failed to fetch" &&
    !err.message.includes("/api/")
  ) {
    return err.message;
  }
  return CONFIG_ERROR_FALLBACK;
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
      id: "minimax/minimax-m3.1-flash",
      label: "MiniMax M3.1 Flash",
      provider: "MiniMax",
      pricing_hint: "~$0.15 / $0.60 per 1M",
      notes: "Default composition model.",
    },
  ],
  default_model: "minimax/minimax-m3.1-flash",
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
  const [configStatus, setConfigStatus] = useState<ConfigStatus>("loading");
  const [isConfigError, setIsConfigError] = useState(false);
  const [isRetryingConfig, setIsRetryingConfig] = useState(false);
  const [configReloadToken, setConfigReloadToken] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isImportingMidi, setIsImportingMidi] = useState(false);
  const [pendingMidiImport, setPendingMidiImport] = useState<ImportMidiResponse | null>(null);
  const [isMidiDragOver, setIsMidiDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const [noteClipboard, setNoteClipboard] = useState<NoteClipboard | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [quantizeGrid, setQuantizeGrid] = useState<QuantizeGrid>("1/16");
  const [snapEnabled, setSnapEnabled] = useState(true);
  const { toast, showToast, dismissToast, pauseToast, resumeToast } = useToast();

  const setAppErrorMessage = useCallback((message: string | null) => {
    setIsConfigError(false);
    setErrorMessage(message);
  }, []);

  const handleRetryConfig = useCallback(() => {
    setIsRetryingConfig(true);
    setConfigStatus("loading");
    setConfigReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    let active = true;
    fetchConfig()
      .then((loaded) => {
        if (!active) {
          return;
        }
        setConfig(loaded);
        setConfigStatus("ready");
        setIsConfigError(false);
        setErrorMessage(null);
      })
      .catch((err: unknown) => {
        if (!active) {
          return;
        }
        setConfigStatus("error");
        setIsConfigError(true);
        setErrorMessage(formatConfigLoadError(err));
      })
      .finally(() => {
        if (active) {
          setIsRetryingConfig(false);
        }
      });
    return () => {
      active = false;
    };
  }, [configReloadToken]);

  const instrumentMap = useMemo(() => {
    const map = new Map<string, InstrumentOption>();
    for (const item of config.instruments) {
      map.set(item.id, item);
    }
    return map;
  }, [config.instruments]);

  const instrumentById = useCallback(
    (id: string) => instrumentMap.get(id),
    [instrumentMap],
  );

  const masterBars = useMemo(
    () => getMasterBars(store.tracks, store.settings.bars),
    [store.tracks, store.settings.bars],
  );

  const hasVisibleChords = useMemo(
    () => store.settings.chords.slice(0, masterBars).some((chord) => chord.trim().length > 0),
    [masterBars, store.settings.chords],
  );

  const stopChordPreviewRef = useRef<() => void>(() => {});
  const beforeStopLiveInputRef = useRef<() => void>(() => {});
  const handleUndoRef = useRef<() => void>(() => {});
  const handleBeforeStartPlayback = useCallback(() => {
    stopChordPreviewRef.current();
  }, []);
  const handleBeforeStopPlayback = useCallback(() => {
    beforeStopLiveInputRef.current();
  }, []);

  const transport = useAudioTransport({
    tracks: store.tracks,
    settings: store.settings,
    drumsEnabled: store.drumsEnabled,
    drumVariation: store.drumVariation,
    drumVolume: store.drumVolume,
    masterVolume: store.masterVolume,
    onBeforeStart: handleBeforeStartPlayback,
    onBeforeStop: handleBeforeStopPlayback,
    setErrorMessage: setAppErrorMessage,
  });

  const chordStudio = useChordStudio({
    settings: store.settings,
    tracks: store.tracks,
    masterBars,
    hasVisibleChords,
    genres: config.genres,
    modeLabels: config.mode_labels,
    selectedReferenceId: store.selectedReferenceId,
    isPlaying: transport.isPlaying,
    engineRef: transport.engineRef,
    getEngine: transport.getEngine,
    stopPlayback: transport.handleStop,
    setChords: store.setChords,
    updateChordBar: store.updateChordBar,
    replaceTracksWithUndo: store.replaceTracksWithUndo,
    setErrorMessage: setAppErrorMessage,
    showToast,
  });

  useLayoutEffect(() => {
    stopChordPreviewRef.current = chordStudio.stopChordPreview;
  }, [chordStudio.stopChordPreview]);

  const handleAddReference = useCallback((uploaded: ReferenceClip) => {
    setConfig((prev) => ({
      ...prev,
      references: [...prev.references, uploaded],
    }));
  }, []);

  const handleRemoveReference = useCallback((refId: string) => {
    setConfig((prev) => ({
      ...prev,
      references: prev.references.filter((clip) => clip.id !== refId),
    }));
  }, []);

  const configReady = configStatus === "ready";
  const apiKeyConfigured = configReady && config.api_key_configured;

  const trackOps = useTrackOperations({
    tracks: store.tracks,
    settings: store.settings,
    drumsEnabled: store.drumsEnabled,
    autoGrooveEnabled: store.autoGrooveEnabled,
    keyLocked: store.keyLocked,
    selectedReferenceId: store.selectedReferenceId,
    undoByTrackId: store.undoByTrackId,
    masterBars,
    genres: config.genres,
    keyRoots: config.key_roots,
    apiKeyConfigured: config.api_key_configured,
    configLoaded: configReady,
    instrumentMap,
    isPlaying: transport.isPlaying,
    isResyncingTracks: chordStudio.isResyncingTracks,
    stopPlayback: transport.handleStop,
    stopChordPreview: chordStudio.stopChordPreview,
    pruneChordBarStateForBars: chordStudio.pruneChordBarStateForBars,
    setChordsDirtyForSync: chordStudio.setChordsDirtyForSync,
    setActiveChordMeta: chordStudio.setActiveChordMeta,
    setErrorMessage: setAppErrorMessage,
    showToast,
    onAddReference: handleAddReference,
    onRemoveReference: handleRemoveReference,
    addTrack: store.addTrack,
    applyStarterGroove: store.applyStarterGroove,
    replaceTrackContentWithUndo: store.replaceTrackContentWithUndo,
    replaceTracksWithUndo: store.replaceTracksWithUndo,
    updateTrackWithUndo: store.updateTrackWithUndo,
    deleteTrack: store.deleteTrack,
    restoreTrack: store.restoreTrack,
    duplicateTrack: store.duplicateTrack,
    undoTrack: store.undoTrack,
    setChords: store.setChords,
    updateSettings: store.updateSettings,
    setSelectedReferenceId: store.setSelectedReferenceId,
  });

  const {
    tracks: storeTracks,
    drumsEnabled: storeDrumsEnabled,
    autoGrooveEnabled: storeAutoGrooveEnabled,
    keyLocked: storeKeyLocked,
    resetLoop: storeResetLoop,
    setDrumsEnabled: storeSetDrumsEnabled,
    setAutoGrooveEnabled: storeSetAutoGrooveEnabled,
    setKeyLocked: storeSetKeyLocked,
    updateSettings: storeUpdateSettings,
    importMidiTracks: storeImportMidiTracks,
  } = store;

  const {
    handleStop: stopPlayback,
    handleDismissAudioLoadError: dismissAudioLoadError,
  } = transport;

  const {
    stopChordPreview,
    pruneChordBarStateForBars,
    resetChordUiState,
    setChordsDirtyForSync,
    handleSuggestChords: suggestChords,
    handleToggleChordPreview: toggleChordPreview,
    handleDetectChords: detectChords,
    handleRespiceChords: respiceChords,
    handlePreviewProgression: previewProgression,
    handleAssistChords: assistChords,
    handleResyncTracks: resyncTracks,
  } = chordStudio;

  const {
    resetTrackState,
    reconcileTrackSelection,
    setPianoRollExpanded,
    handleRegenerateUnlocked: regenerateUnlocked,
    handleExportFullMidi: exportFullMidi,
  } = trackOps;

  const resetWorkspaceState = useCallback(
    (resetVariations: boolean) => {
      resetTrackState(resetVariations);
      stopChordPreview();
      stopPlayback();
      setAppErrorMessage(null);
      setNoteClipboard(null);
      dismissAudioLoadError();
      resetChordUiState({ resetSpice: true });
    },
    [
      dismissAudioLoadError,
      resetChordUiState,
      resetTrackState,
      setAppErrorMessage,
      stopChordPreview,
      stopPlayback,
    ],
  );

  const handleResetLoop = useCallback(() => {
    resetWorkspaceState(true);
    storeResetLoop();
  }, [resetWorkspaceState, storeResetLoop]);

  const handleBeforeLoadArrangement = useCallback(() => {
    resetWorkspaceState(false);
  }, [resetWorkspaceState]);

  const arrangementsLib = useArrangementsLibrary({
    settings: store.settings,
    tracks: store.tracks,
    drumsEnabled: store.drumsEnabled,
    drumVariation: store.drumVariation,
    drumVolume: store.drumVolume,
    masterVolume: store.masterVolume,
    activeArrangementId: store.activeArrangementId,
    activeArrangementName: store.activeArrangementName,
    modeLabels: config.mode_labels,
    markArrangementSaved: store.markArrangementSaved,
    detachArrangementIfActive: store.detachArrangementIfActive,
    syncActiveArrangementName: store.syncActiveArrangementName,
    loadArrangement: store.loadArrangement,
    onBeforeLoadArrangement: handleBeforeLoadArrangement,
    setErrorMessage: setAppErrorMessage,
    showToast,
  });

  const { handleToolbarSave: toolbarSave } = arrangementsLib;

  const handleToggleDrums = useCallback(() => {
    storeSetDrumsEnabled(!storeDrumsEnabled);
  }, [storeDrumsEnabled, storeSetDrumsEnabled]);

  const handleToggleAutoGroove = useCallback(() => {
    storeSetAutoGrooveEnabled(!storeAutoGrooveEnabled);
  }, [storeAutoGrooveEnabled, storeSetAutoGrooveEnabled]);

  const handleToggleKeyLock = useCallback(() => {
    storeSetKeyLocked(!storeKeyLocked);
  }, [storeKeyLocked, storeSetKeyLocked]);

  const handleImportMidiFile = useCallback(
    async (file: File) => {
      dragDepthRef.current = 0;
      setIsMidiDragOver(false);
      if (!/\.midi?$/i.test(file.name)) {
        setAppErrorMessage("Unsupported file type. Please choose a .mid or .midi file.");
        return;
      }
      setAppErrorMessage(null);
      setIsImportingMidi(true);
      try {
        const parsed = await importMidiFile(file);
        setPendingMidiImport(parsed);
      } catch (err: unknown) {
        setAppErrorMessage(getErrorMessage(err, "Failed to import MIDI file."));
      } finally {
        setIsImportingMidi(false);
      }
    },
    [setAppErrorMessage],
  );

  const handleImportMidiFileVoid = useCallback(
    (file: File) => {
      void handleImportMidiFile(file);
    },
    [handleImportMidiFile],
  );

  const handleCloseMidiImport = useCallback(() => {
    setPendingMidiImport(null);
  }, []);

  const handleConfirmMidiImport = useCallback(
    (options: MidiImportCommitOptions) => {
      if (!pendingMidiImport) {
        return;
      }
      const selectedIdSet = new Set(options.selectedTrackIds);
      const selectedTracks = pendingMidiImport.tracks.filter((track) =>
        selectedIdSet.has(track.id),
      );
      if (selectedTracks.length === 0) {
        return;
      }
      stopChordPreview();
      stopPlayback();
      setAppErrorMessage(null);
      if (options.mode === "replace") {
        resetTrackState(false);
        resetChordUiState({ resetSpice: false });
      }
      storeImportMidiTracks({
        tracks: selectedTracks,
        mode: options.mode,
        applyBpm: options.applyBpm,
        bpm: pendingMidiImport.bpm,
        applyKey: options.applyKey,
        keyRoot: pendingMidiImport.key_root,
        keyMode: pendingMidiImport.key_mode,
        applyChords: options.applyChords,
        chords: pendingMidiImport.chords,
        bars: pendingMidiImport.bars,
      });
      const count = selectedTracks.length;
      showToast(
        `Imported ${count} ${count === 1 ? "track" : "tracks"} from ${pendingMidiImport.filename}`,
        {
          actionLabel: "Undo",
          onAction: () => handleUndoRef.current(),
        },
      );
      setPendingMidiImport(null);
    },
    [
      pendingMidiImport,
      resetChordUiState,
      resetTrackState,
      setAppErrorMessage,
      showToast,
      stopChordPreview,
      stopPlayback,
      storeImportMidiTracks,
    ],
  );

  const activeLiveTrack = trackOps.editingTrack ?? trackOps.selectedTrack ?? store.tracks[0] ?? null;
  const anyDialogOpen =
    arrangementsLib.dialogMode !== "closed" || shortcutsOpen || pendingMidiImport !== null;

  const liveInput = useLiveInput({
    activeTrack: activeLiveTrack,
    isPlaying: transport.isPlaying,
    dialogOpen: anyDialogOpen,
    quantizeGrid,
    snapToGrid: snapEnabled,
    engineRef: transport.engineRef,
    getEngine: transport.getEngine,
    onCommitNotes: store.updateTrackNotesWithUndo,
  });

  const { enableMidi } = liveInput;

  useLayoutEffect(() => {
    beforeStopLiveInputRef.current = liveInput.handleBeforeStopPlayback;
  }, [liveInput.handleBeforeStopPlayback]);

  const applyHistoryTransition = useCallback(
    (
      target: ArrangementSnapshot | null,
      perform: () => void,
    ) => {
      if (!target) {
        return;
      }
      const nextBars = getMasterBars(target.tracks, target.settings.bars);
      if (nextBars !== masterBars) {
        stopChordPreview();
        pruneChordBarStateForBars(nextBars);
      }
      perform();
      reconcileTrackSelection(target.tracks);
      if (target.tracks.length === 0) {
        setChordsDirtyForSync(false);
      }
    },
    [
      masterBars,
      pruneChordBarStateForBars,
      reconcileTrackSelection,
      setChordsDirtyForSync,
      stopChordPreview,
    ],
  );

  const handleUndo = useCallback(() => {
    applyHistoryTransition(store.nextUndoSnapshot, store.undo);
  }, [applyHistoryTransition, store.nextUndoSnapshot, store.undo]);

  useLayoutEffect(() => {
    handleUndoRef.current = handleUndo;
  }, [handleUndo]);

  const handleRedo = useCallback(() => {
    applyHistoryTransition(store.nextRedoSnapshot, store.redo);
  }, [applyHistoryTransition, store.nextRedoSnapshot, store.redo]);

  const handleOpenShortcuts = useCallback(() => {
    setShortcutsOpen(true);
  }, []);

  const handleSuggestChords = useCallback(() => {
    void suggestChords();
  }, [suggestChords]);

  const handleToggleChordPreview = useCallback(() => {
    void toggleChordPreview();
  }, [toggleChordPreview]);

  const handleDetectChords = useCallback(() => {
    void detectChords();
  }, [detectChords]);

  const handleRespiceChords = useCallback(() => {
    void respiceChords();
  }, [respiceChords]);

  const handlePreviewProgression = useCallback(
    (chords: string[]) => {
      void previewProgression(chords);
    },
    [previewProgression],
  );

  const handleAssistChords = useCallback(
    (prompt: string, forceLlm: boolean) => {
      void assistChords(prompt, forceLlm);
    },
    [assistChords],
  );

  const handleResyncTracks = useCallback(
    (mode: ResyncMode) => {
      void resyncTracks(mode);
    },
    [resyncTracks],
  );

  const handleDismissResyncBanner = useCallback(() => {
    setChordsDirtyForSync(false);
  }, [setChordsDirtyForSync]);

  const handleRegenerateUnlocked = useCallback(() => {
    void regenerateUnlocked();
  }, [regenerateUnlocked]);

  const handleEnableMidi = useCallback(() => {
    void enableMidi();
  }, [enableMidi]);

  const handleToolbarSave = useCallback(() => {
    void toolbarSave();
  }, [toolbarSave]);

  const handleExportFullMidi = useCallback(() => {
    void exportFullMidi();
  }, [exportFullMidi]);

  const handleToggleSnapEnabled = useCallback(() => {
    setSnapEnabled((prev) => !prev);
  }, []);

  const handleTogglePianoRollExpanded = useCallback(() => {
    setPianoRollExpanded((prev) => !prev);
  }, [setPianoRollExpanded]);

  const tapTempoTrackerRef = useRef<TapTempoTracker | null>(null);
  const handleTapTempo = useCallback(() => {
    tapTempoTrackerRef.current ??= createTapTempoTracker();
    const nextBpm = tapTempoTrackerRef.current.tap();
    if (nextBpm !== null) {
      storeUpdateSettings({ bpm: nextBpm });
    }
  }, [storeUpdateSettings]);

  useGlobalShortcuts({
    dialogOpen: anyDialogOpen,
    hasTracks: store.tracks.length > 0,
    isSavingArrangement: arrangementsLib.isSavingArrangement,
    isPlaying: transport.isPlaying,
    drumsEnabled: store.drumsEnabled,
    selectedTrackId: trackOps.selectedTrackId,
    editingTrackId: trackOps.editingTrackId,
    alternativesBarIndex: chordStudio.visibleAlternativesBarIndex,
    chordDrawerOpen: chordStudio.chordDrawerOpen,
    musicalTypingEnabled: liveInput.musicalTypingEnabled,
    canUndo: store.canUndo,
    canRedo: store.canRedo,
    onSave: arrangementsLib.handleToolbarSave,
    onTogglePlay: transport.handleTogglePlay,
    onReturnToStart: transport.handleReturnToStart,
    onToggleChordDrawer: chordStudio.handleToggleChordDrawer,
    onClearSelection: trackOps.handleClearSelection,
    onToggleDrums: handleToggleDrums,
    onTapTempo: handleTapTempo,
    onToggleMute: store.toggleMute,
    onToggleSolo: store.toggleSolo,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onToggleMusicalTyping: liveInput.toggleMusicalTyping,
    onOpenShortcuts: handleOpenShortcuts,
  });

  useEffect(() => {
    if (!store.activeArrangementName && store.tracks.length === 0 && !transport.isPlaying) {
      document.title = "Bar1 — MIDI Idea Studio";
      return;
    }
    const prefix = transport.isPlaying ? "▶ " : "";
    const modeLabel = config.mode_labels[store.settings.key_mode] ?? store.settings.key_mode;
    const label = store.activeArrangementName
      ? `${store.activeArrangementName}${store.isDirty ? "*" : ""}`
      : `${store.settings.key_root} ${modeLabel} · ${store.settings.bpm} BPM`;
    document.title = `${prefix}${label} — Bar1`;
  }, [
    config.mode_labels,
    transport.isPlaying,
    store.activeArrangementName,
    store.isDirty,
    store.settings.bpm,
    store.settings.key_mode,
    store.settings.key_root,
    store.tracks.length,
  ]);

  const handleUpdateSettings = useCallback(
    (patch: Partial<LoopSettings>) => {
      if (patch.bars !== undefined) {
        const nextBars = getMasterBars(storeTracks, patch.bars);
        if (nextBars !== masterBars) {
          stopChordPreview();
          pruneChordBarStateForBars(nextBars);
        }
      }
      if (patch.key_root !== undefined || patch.key_mode !== undefined) {
        storeSetKeyLocked(true);
      }
      storeUpdateSettings(patch);
    },
    [
      masterBars,
      pruneChordBarStateForBars,
      stopChordPreview,
      storeSetKeyLocked,
      storeTracks,
      storeUpdateSettings,
    ],
  );

  const audioLoadErrorMessage = useMemo(() => {
    if (transport.failedAudioAssets.length === 0) {
      return null;
    }
    const labels = transport.failedAudioAssets.map((asset) => {
      if (asset.kind === "drum_kit") {
        return DRUM_KITS[asset.id as DrumKitId]?.label ?? asset.id;
      }
      return instrumentById(asset.id)?.label ?? asset.id.replace(/_/g, " ");
    });
    return `Failed to load audio: ${labels.join(", ")}.`;
  }, [instrumentById, transport.failedAudioAssets]);

  const hasAlert = Boolean(errorMessage || audioLoadErrorMessage);

  const handleDismissAlert = useCallback(() => {
    setAppErrorMessage(null);
    dismissAudioLoadError();
  }, [dismissAudioLoadError, setAppErrorMessage]);

  const channelRackNode = (
    <ChannelRack
      displayBars={masterBars}
      chords={store.settings.chords}
      isSuggesting={chordStudio.isSuggestingChords}
      isPreviewingChords={chordStudio.isPreviewingChords}
      previewChordBarIndex={chordStudio.previewChordBarIndex}
      tracks={store.tracks}
      selectedTrackId={trackOps.selectedTrackId}
      editingTrackId={trackOps.editingTrackId}
      undoByTrackId={store.undoByTrackId}
      refiningTrackIds={trackOps.refiningTrackIds}
      regeneratingTrackIds={trackOps.regeneratingTrackIds}
      extendingTrackIds={trackOps.extendingTrackIds}
      exportingTrackIds={trackOps.exportingTrackIds}
      isPlaying={transport.isPlaying}
      playheadStore={transport.playheadStore}
      instruments={config.instruments}
      previewingProgressionKey={chordStudio.previewingProgressionKey}
      instrumentById={instrumentById}
      onUpdateChordBar={chordStudio.handleUpdateChordBar}
      onSuggestChords={handleSuggestChords}
      onClearChords={chordStudio.handleClearChords}
      onToggleChordPreview={handleToggleChordPreview}
      onToggleMute={store.toggleMute}
      onToggleSolo={store.toggleSolo}
      onVolumeChange={store.setVolume}
      onPanChange={store.setPan}
      onReverbSendChange={store.setReverbSend}
      onEqLowChange={store.setEqLowDb}
      onEqHighChange={store.setEqHighDb}
      onShiftOctave={store.shiftTrackOctave}
      onExtend={trackOps.handleExtendTrack}
      onRegenerate={trackOps.handleRegenerateTrack}
      onUndo={trackOps.handleUndoTrack}
      onDelete={trackOps.handleDeleteTrack}
      onDownloadMidi={trackOps.handleExportTrackMidi}
      onSelect={trackOps.handleSelectTrack}
      onEditNotes={trackOps.handleOpenPianoRoll}
      onChangeInstrument={store.setTrackInstrument}
      onRenameTrack={store.renameTrack}
      onDuplicateTrack={trackOps.handleDuplicateTrack}
      onReorderTracks={store.reorderTracks}
      chordDrawerOpen={chordStudio.chordDrawerOpen}
      chordGenreLabel={chordStudio.chordGenreLabel}
      chordGenreInferred={chordStudio.chordGenreInferred}
      chordKeyLabel={chordStudio.chordKeyLabel}
      chordSpice={chordStudio.chordSpice}
      activeChordMeta={chordStudio.activeChordMeta}
      lockedChordBars={chordStudio.visibleLockedChordBars}
      chordProgressions={chordStudio.chordProgressions}
      isLoadingChordLibrary={chordStudio.isLoadingChordLibrary}
      isTransformingChords={chordStudio.isTransformingChords}
      isAssistingChords={chordStudio.isAssistingChords}
      isDetectingChords={chordStudio.isDetectingChords}
      configStatus={configStatus}
      apiKeyConfigured={apiKeyConfigured}
      activeAlternativesBarIndex={chordStudio.visibleAlternativesBarIndex}
      barAlternatives={chordStudio.barAlternatives}
      isLoadingAlternatives={chordStudio.isLoadingAlternatives}
      showResyncBanner={chordStudio.chordsDirtyForSync && store.tracks.length > 0}
      isResyncingTracks={chordStudio.isResyncingTracks}
      onToggleChordDrawer={chordStudio.handleToggleChordDrawer}
      onDetectChords={handleDetectChords}
      onToggleChordLock={chordStudio.handleToggleChordLock}
      onOpenBarAlternatives={chordStudio.handleOpenBarAlternatives}
      onCloseBarAlternatives={chordStudio.handleCloseBarAlternatives}
      onPreviewSingleChord={chordStudio.handlePreviewSingleChord}
      onSelectAlternative={chordStudio.handleSelectAlternative}
      onChangeChordSpice={chordStudio.setChordSpice}
      onRespiceChords={handleRespiceChords}
      onPreviewProgression={handlePreviewProgression}
      onApplyProgression={chordStudio.handleApplyProgression}
      onAssistChords={handleAssistChords}
      onResyncTracks={handleResyncTracks}
      onDismissResyncBanner={handleDismissResyncBanner}
      isRegeneratingUnlocked={trackOps.isRegeneratingUnlocked}
      onToggleTrackBarLock={store.toggleTrackBarLock}
      onToggleAllTracksBarLock={store.toggleAllTracksBarLock}
      onClearAllTrackBarLocks={store.clearAllTrackBarLocks}
      onRegenerateUnlocked={handleRegenerateUnlocked}
      isImportingMidi={isImportingMidi}
      onDropMidiFile={handleImportMidiFileVoid}
      onCancelTrackOperation={trackOps.handleCancelTrackOperation}
      onCancelRegenerateUnlocked={trackOps.handleCancelRegenerateUnlocked}
      genres={config.genres}
      isGeneratingStarter={trackOps.isGeneratingStarter}
      activeStarterGenreId={trackOps.activeStarterGenreId}
      isComposingInstant={trackOps.isComposingInstant}
      activeInstantRole={trackOps.activeInstantRole}
      onSelectGenre={trackOps.handleSelectGenre}
      onComposeInstant={trackOps.handleComposeInstant}
    />
  );

  const hasDraggedFiles = (dataTransfer: DataTransfer | null): boolean =>
    Boolean(dataTransfer && Array.from(dataTransfer.types).includes("Files"));

  return (
    <LiveAnnouncerProvider>
      <div
        className="mc-app-shell relative flex flex-col bg-[var(--mc-shell)] text-[#e8e8e8]"
        onDragEnter={(event) => {
          if (!hasDraggedFiles(event.dataTransfer)) {
            return;
          }
          event.preventDefault();
          dragDepthRef.current += 1;
          setIsMidiDragOver(true);
        }}
        onDragOver={(event) => {
          if (!hasDraggedFiles(event.dataTransfer)) {
            return;
          }
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(event) => {
          if (!hasDraggedFiles(event.dataTransfer)) {
            return;
          }
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) {
            setIsMidiDragOver(false);
          }
        }}
        onDrop={(event) => {
          dragDepthRef.current = 0;
          setIsMidiDragOver(false);
          const file = event.dataTransfer.files?.[0];
          if (!file) {
            return;
          }
          event.preventDefault();
          void handleImportMidiFile(file);
        }}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-[4px] focus:border focus:border-[var(--mc-orange)] focus:bg-[#18181c] focus:px-3 focus:py-1.5 focus:text-[0.75rem] focus:font-semibold focus:text-[#f4f4f5] focus:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mc-orange)]"
        >
          Skip to main content
        </a>
        {isMidiDragOver && (
          <div
            data-testid="midi-drop-overlay"
            className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-[2px]"
          >
            <div className="flex flex-col items-center gap-2.5 rounded-[12px] border-2 border-dashed border-[var(--mc-orange)] bg-[#1c1c22]/95 px-10 py-8 text-center shadow-2xl">
              <Upload className="h-8 w-8 text-[var(--mc-orange)]" aria-hidden="true" />
              <div className="text-[15px] font-bold text-[#f4f4f5]">
                Drop .mid file to import tracks
              </div>
              <div className="text-[12px] text-[#a1a1aa]">
                Multi-track Standard MIDI Files (.mid / .midi) up to 8 bars
              </div>
            </div>
          </div>
        )}
      <Toolbar
        settings={store.settings}
        displayBars={masterBars}
        keyRoots={config.key_roots}
        keyModes={config.key_modes}
        modeLabels={config.mode_labels}
        genres={config.genres}
        isPlaying={transport.isPlaying}
        isLoadingAudio={transport.isLoadingAudio}
        playheadStore={transport.playheadStore}
        drumsEnabled={store.drumsEnabled}
        drumVariation={store.drumVariation}
        drumVolume={store.drumVolume}
        masterVolume={store.masterVolume}
        getMasterPeakLevel={transport.getMasterPeakLevel}
        autoGrooveEnabled={store.autoGrooveEnabled}
        keyLocked={store.keyLocked}
        isGeneratingStarter={trackOps.isGeneratingStarter}
        hasTracks={store.tracks.length > 0}
        activeArrangementName={store.activeArrangementName}
        isDirty={store.isDirty}
        savedCount={arrangementsLib.arrangements.length}
        isSaving={arrangementsLib.isSavingArrangement}
        isImportingMidi={isImportingMidi}
        libraryLoadFailed={arrangementsLib.libraryLoadFailed}
        isExportingFullMidi={trackOps.isExportingFullMidi}
        isRecordArmed={liveInput.isRecordArmed}
        isRecording={liveInput.isRecording}
        musicalTypingEnabled={liveInput.musicalTypingEnabled}
        keyboardDrawerOpen={liveInput.keyboardDrawerOpen}
        typingOctave={liveInput.typingOctave}
        midiStatus={liveInput.midiStatus}
        midiDevices={liveInput.midiDevices}
        selectedMidiDeviceId={liveInput.selectedMidiDeviceId}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onTogglePlay={transport.handleTogglePlay}
        onReturnToStart={transport.handleReturnToStart}
        onToggleRecordArm={liveInput.toggleRecordArm}
        onToggleMusicalTyping={liveInput.toggleMusicalTyping}
        onToggleKeyboardDrawer={liveInput.toggleKeyboardDrawer}
        onShiftTypingOctave={liveInput.shiftTypingOctave}
        onEnableMidi={handleEnableMidi}
        onSelectMidiDevice={liveInput.selectMidiDevice}
        onUpdateSettings={handleUpdateSettings}
        onTapTempo={handleTapTempo}
        onSelectGenre={trackOps.handleSelectGenre}
        onToggleDrums={handleToggleDrums}
        onChangeDrumVariation={store.setDrumVariation}
        onChangeDrumVolume={store.setDrumVolume}
        onChangeMasterVolume={store.setMasterVolume}
        onToggleAutoGroove={handleToggleAutoGroove}
        onToggleKeyLock={handleToggleKeyLock}
        onRegenerateStarter={trackOps.handleRegenerateStarter}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSave={handleToolbarSave}
        onOpenLibrary={arrangementsLib.handleOpenLibrary}
        onImportMidi={handleImportMidiFileVoid}
        onExportFullMidi={handleExportFullMidi}
        onConfirmResetLoop={handleResetLoop}
        onOpenShortcuts={handleOpenShortcuts}
      />

      {hasAlert && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 border-b border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[0.625rem] leading-tight text-rose-200"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
            {errorMessage && <span>{errorMessage}</span>}
            {audioLoadErrorMessage && <span>{audioLoadErrorMessage}</span>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {transport.failedAudioAssets.length > 0 && (
              <button
                type="button"
                disabled={transport.isRetryingAudio}
                onClick={() => void transport.handleRetryFailedAudio()}
                className="mc-hit-target inline-flex items-center gap-1 rounded-[2px] border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 text-[10px] font-medium text-rose-100 hover:bg-rose-500/30 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RotateCw
                  className={`h-2.5 w-2.5 ${transport.isRetryingAudio ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>{transport.isRetryingAudio ? "Retrying…" : "Retry"}</span>
              </button>
            )}
            {isConfigError && (
              <button
                type="button"
                disabled={isRetryingConfig}
                onClick={handleRetryConfig}
                className="mc-hit-target inline-flex items-center gap-1 rounded-[3px] border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-100 transition hover:bg-rose-500/30 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isRetryingConfig ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
                )}
                {isRetryingConfig ? "Retrying…" : "Retry"}
              </button>
            )}
            <IconButton
              aria-label="Dismiss error"
              onClick={handleDismissAlert}
              className="rounded-[2px] text-rose-300 hover:bg-rose-500/20"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      )}

      {!trackOps.editingTrack ? (
        <main
          id="main-content"
          tabIndex={-1}
          onClick={(event) => {
            if (event.target === event.currentTarget && trackOps.selectedTrackId !== null) {
              trackOps.handleClearSelection();
            }
          }}
          className="flex min-h-[16rem] flex-1 flex-col p-1.5 outline-none md:overflow-y-auto"
        >
          {channelRackNode}
        </main>
      ) : (
        <main
          id="main-content"
          tabIndex={-1}
          className="flex min-h-[18rem] flex-1 flex-col gap-1.5 p-1.5 outline-none md:overflow-hidden"
        >
          {!trackOps.pianoRollExpanded && (
            <div className="shrink-0 md:max-h-[42%] md:overflow-y-auto">{channelRackNode}</div>
          )}
          <div className="flex min-h-[24rem] flex-1 flex-col md:min-h-0">
            <Suspense fallback={null}>
              <PianoRoll
                track={trackOps.editingTrack}
                tracks={store.tracks}
                trackIndex={trackOps.editingTrackIndex}
                instrument={instrumentMap.get(trackOps.editingTrack.instrument_id)}
                instrumentById={instrumentById}
                keyRoot={store.settings.key_root}
                keyMode={store.settings.key_mode}
                chords={store.settings.chords}
                canUndo={store.canUndo}
                canRedo={store.canRedo}
                isBusy={trackOps.isEditingBusy}
                busyMode={trackOps.editingBusyMode}
                isPlaying={transport.isPlaying}
                playheadStore={transport.playheadStore}
                isExpanded={trackOps.pianoRollExpanded}
                isDialogOpen={anyDialogOpen}
                clipboard={noteClipboard}
                onCopyClipboard={setNoteClipboard}
                musicalTypingEnabled={liveInput.musicalTypingEnabled}
                typingOctave={liveInput.typingOctave}
                isRecordArmed={liveInput.isRecordArmed}
                isRecording={liveInput.isRecording}
                activeLivePitches={liveInput.activeLivePitches}
                recordedPreviewNotes={liveInput.recordedPreviewNotes}
                quantizeGrid={quantizeGrid}
                snapEnabled={snapEnabled}
                onChangeQuantizeGrid={setQuantizeGrid}
                onToggleSnapEnabled={handleToggleSnapEnabled}
                onToggleMusicalTyping={liveInput.toggleMusicalTyping}
                onToggleRecordArm={liveInput.toggleRecordArm}
                onCommitNotes={store.updateTrackNotesWithUndo}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onPreviewNote={transport.handlePreviewNote}
                onSelectEditTrack={trackOps.handleOpenPianoRoll}
                onSeekToBeat={transport.handleSeekToBeat}
                onToggleBarLock={store.toggleTrackBarLock}
                onToggleExpanded={handleTogglePianoRollExpanded}
                onClose={trackOps.handleClosePianoRoll}
              />
            </Suspense>
          </div>
        </main>
      )}

      {liveInput.keyboardDrawerOpen && (
        <VirtualKeyboardDrawer
          typingOctave={liveInput.typingOctave}
          activeLivePitches={liveInput.activeLivePitches}
          targetTrackName={activeLiveTrack?.name ?? null}
          targetInstrumentLabel={
            activeLiveTrack ? instrumentById(activeLiveTrack.instrument_id)?.label : null
          }
          isRecordArmed={liveInput.isRecordArmed}
          isRecording={liveInput.isRecording}
          onShiftTypingOctave={liveInput.shiftTypingOctave}
          onNoteOn={liveInput.handlePointerNoteOn}
          onNoteOff={liveInput.handlePointerNoteOff}
          onReleasePointerNotes={liveInput.releasePointerNotes}
          onCollapse={liveInput.closeKeyboardDrawer}
        />
      )}

      <ComposerDock
        loopBars={store.settings.bars}
        instruments={config.instruments}
        references={config.references}
        genres={config.genres}
        selectedReferenceId={store.selectedReferenceId}
        selectedTrack={trackOps.selectedTrack}
        selectedInstrument={trackOps.selectedInstrument}
        isGenerating={trackOps.isGenerating}
        isComposingInstant={trackOps.isComposingInstant}
        isUploadingRef={trackOps.isUploadingRef}
        deletingReferenceIds={trackOps.deletingReferenceIds}
        isRefiningSelected={trackOps.isRefiningSelected}
        configStatus={configStatus}
        apiKeyConfigured={apiKeyConfigured}
        ideas={trackOps.quickIdeas}
        isSuggestingIdeas={trackOps.isSuggestingIdeas}
        onRefreshIdeas={trackOps.handleRefreshIdeas}
        onSelectReferenceId={store.setSelectedReferenceId}
        onUploadReference={trackOps.handleUploadReference}
        onDeleteReference={trackOps.handleDeleteReference}
        onGenerate={trackOps.handleGenerateTrack}
        onComposeInstant={trackOps.handleComposeInstant}
        onRefine={trackOps.handleRefineTrack}
        onCancelGenerate={trackOps.handleCancelGenerate}
        onCancelRefine={trackOps.handleCancelTrackOperation}
        onClearSelection={trackOps.handleClearSelection}
      />

      {arrangementsLib.dialogMode !== "closed" && (
        <Suspense fallback={null}>
          <ArrangementsDialog
            openMode={arrangementsLib.dialogMode}
            arrangements={arrangementsLib.arrangements}
            activeArrangementId={store.activeArrangementId}
            hasTracks={store.tracks.length > 0}
            isDirty={store.isDirty}
            defaultSaveName={arrangementsLib.saveDefaultName}
            modeLabels={config.mode_labels}
            isBusy={arrangementsLib.arrangementBusy}
            errorMessage={arrangementsLib.dialogError}
            onClose={arrangementsLib.closeDialog}
            onSaveNew={arrangementsLib.handleSaveNewArrangement}
            onLoad={arrangementsLib.handleLoadArrangement}
            onRename={arrangementsLib.handleRenameArrangement}
            onDelete={arrangementsLib.handleDeleteArrangement}
            onRetryLoad={arrangementsLib.handleRetryLibrary}
          />
        </Suspense>
      )}

      <MidiImportDialog
        result={pendingMidiImport}
        hasExistingTracks={store.tracks.length > 0}
        isDirty={store.isDirty}
        modeLabels={config.mode_labels}
        instrumentById={instrumentById}
        onClose={handleCloseMidiImport}
        onConfirm={handleConfirmMidiImport}
      />

      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      )}
      <ToastBar
        toast={toast}
        onDismiss={dismissToast}
        onPause={pauseToast}
        onResume={resumeToast}
      />
      </div>
    </LiveAnnouncerProvider>
  );
}
