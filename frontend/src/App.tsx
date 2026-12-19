import { AlertCircle, Loader2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApiError, RequestTimeoutError, fetchConfig } from "./api/client";
import { getMasterBars } from "./audio/scheduler";
import { ArrangementsDialog } from "./components/ArrangementsDialog";
import { ChannelRack } from "./components/ChannelRack";
import { ComposerDock } from "./components/ComposerDock";
import { PianoRoll } from "./components/PianoRoll";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { ToastBar } from "./components/ToastBar";
import { Toolbar } from "./components/Toolbar";
import { useArrangementsLibrary } from "./state/useArrangementsLibrary";
import { useAudioTransport } from "./state/useAudioTransport";
import { useChordStudio } from "./state/useChordStudio";
import { useGlobalShortcuts } from "./state/useGlobalShortcuts";
import { useLoopStore } from "./state/useLoopStore";
import { useToast } from "./state/useToast";
import { useTrackOperations } from "./state/useTrackOperations";
import type { AppConfig, InstrumentOption, KeyMode, LoopSettings, ReferenceClip } from "./types/music";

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
  const [configLoaded, setConfigLoaded] = useState(false);
  const [isConfigError, setIsConfigError] = useState(false);
  const [isRetryingConfig, setIsRetryingConfig] = useState(false);
  const [configReloadToken, setConfigReloadToken] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const { toast, showToast, dismissToast } = useToast();

  const setAppErrorMessage = useCallback((message: string | null) => {
    setIsConfigError(false);
    setErrorMessage(message);
  }, []);

  const handleRetryConfig = useCallback(() => {
    setIsRetryingConfig(true);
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
        setConfigLoaded(true);
        setIsConfigError(false);
        setErrorMessage(null);
      })
      .catch((err: unknown) => {
        if (!active) {
          return;
        }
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
  const handleBeforeStartPlayback = useCallback(() => {
    stopChordPreviewRef.current();
  }, []);

  const transport = useAudioTransport({
    tracks: store.tracks,
    settings: store.settings,
    drumsEnabled: store.drumsEnabled,
    drumVariation: store.drumVariation,
    drumVolume: store.drumVolume,
    onBeforeStart: handleBeforeStartPlayback,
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
    configLoaded,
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

  const resetWorkspaceState = useCallback(
    (resetVariations: boolean) => {
      trackOps.resetTrackState(resetVariations);
      chordStudio.stopChordPreview();
      transport.handleStop();
      setAppErrorMessage(null);
      chordStudio.resetChordUiState({ resetSpice: true });
    },
    [chordStudio, setAppErrorMessage, trackOps, transport],
  );

  const handleResetLoop = useCallback(() => {
    resetWorkspaceState(true);
    store.resetLoop();
  }, [resetWorkspaceState, store]);

  const handleBeforeLoadArrangement = useCallback(() => {
    resetWorkspaceState(false);
  }, [resetWorkspaceState]);

  const arrangementsLib = useArrangementsLibrary({
    settings: store.settings,
    tracks: store.tracks,
    drumsEnabled: store.drumsEnabled,
    drumVariation: store.drumVariation,
    drumVolume: store.drumVolume,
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

  const handleToggleDrums = useCallback(() => {
    store.setDrumsEnabled(!store.drumsEnabled);
  }, [store]);

  const shortcuts = useGlobalShortcuts({
    dialogOpen: arrangementsLib.dialogMode !== "closed",
    hasTracks: store.tracks.length > 0,
    isSavingArrangement: arrangementsLib.isSavingArrangement,
    isPlaying: transport.isPlaying,
    drumsEnabled: store.drumsEnabled,
    selectedTrackId: trackOps.selectedTrackId,
    editingTrackId: trackOps.editingTrackId,
    alternativesBarIndex: chordStudio.visibleAlternativesBarIndex,
    chordDrawerOpen: chordStudio.chordDrawerOpen,
    undoByTrackId: store.undoByTrackId,
    onSave: arrangementsLib.handleToolbarSave,
    onTogglePlay: transport.handleTogglePlay,
    onToggleChordDrawer: chordStudio.handleToggleChordDrawer,
    onClearSelection: trackOps.handleClearSelection,
    onToggleDrums: handleToggleDrums,
    onToggleMute: store.toggleMute,
    onToggleSolo: store.toggleSolo,
    onUndoTrack: trackOps.handleUndoTrack,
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
        const nextBars = getMasterBars(store.tracks, patch.bars);
        if (nextBars !== masterBars) {
          chordStudio.stopChordPreview();
          chordStudio.pruneChordBarStateForBars(nextBars);
        }
      }
      if (patch.key_root !== undefined || patch.key_mode !== undefined) {
        store.setKeyLocked(true);
      }
      store.updateSettings(patch);
    },
    [chordStudio, masterBars, store],
  );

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
      onSuggestChords={() => void chordStudio.handleSuggestChords()}
      onClearChords={chordStudio.handleClearChords}
      onToggleChordPreview={() => void chordStudio.handleToggleChordPreview()}
      onToggleMute={store.toggleMute}
      onToggleSolo={store.toggleSolo}
      onVolumeChange={store.setVolume}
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
      apiKeyConfigured={configLoaded && config.api_key_configured}
      activeAlternativesBarIndex={chordStudio.visibleAlternativesBarIndex}
      barAlternatives={chordStudio.barAlternatives}
      isLoadingAlternatives={chordStudio.isLoadingAlternatives}
      showResyncBanner={chordStudio.chordsDirtyForSync && store.tracks.length > 0}
      isResyncingTracks={chordStudio.isResyncingTracks}
      onToggleChordDrawer={chordStudio.handleToggleChordDrawer}
      onDetectChords={() => void chordStudio.handleDetectChords()}
      onToggleChordLock={chordStudio.handleToggleChordLock}
      onOpenBarAlternatives={chordStudio.handleOpenBarAlternatives}
      onCloseBarAlternatives={chordStudio.handleCloseBarAlternatives}
      onPreviewSingleChord={chordStudio.handlePreviewSingleChord}
      onSelectAlternative={chordStudio.handleSelectAlternative}
      onChangeChordSpice={chordStudio.setChordSpice}
      onRespiceChords={() => void chordStudio.handleRespiceChords()}
      onPreviewProgression={(chords) => void chordStudio.handlePreviewProgression(chords)}
      onApplyProgression={chordStudio.handleApplyProgression}
      onAssistChords={(prompt, forceLlm) => void chordStudio.handleAssistChords(prompt, forceLlm)}
      onResyncTracks={(mode) => void chordStudio.handleResyncTracks(mode)}
      onDismissResyncBanner={() => chordStudio.setChordsDirtyForSync(false)}
      isRegeneratingUnlocked={trackOps.isRegeneratingUnlocked}
      onToggleTrackBarLock={store.toggleTrackBarLock}
      onToggleAllTracksBarLock={store.toggleAllTracksBarLock}
      onClearAllTrackBarLocks={store.clearAllTrackBarLocks}
      onRegenerateUnlocked={() => void trackOps.handleRegenerateUnlocked()}
      onCancelTrackOperation={trackOps.handleCancelTrackOperation}
      onCancelRegenerateUnlocked={trackOps.handleCancelRegenerateUnlocked}
    />
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--mc-shell)] text-[#e8e8e8]">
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
        autoGrooveEnabled={store.autoGrooveEnabled}
        keyLocked={store.keyLocked}
        isGeneratingStarter={trackOps.isGeneratingStarter}
        hasTracks={store.tracks.length > 0}
        activeArrangementName={store.activeArrangementName}
        isDirty={store.isDirty}
        savedCount={arrangementsLib.arrangements.length}
        isSaving={arrangementsLib.isSavingArrangement}
        libraryLoadFailed={arrangementsLib.libraryLoadFailed}
        isExportingFullMidi={trackOps.isExportingFullMidi}
        onTogglePlay={transport.handleTogglePlay}
        onUpdateSettings={handleUpdateSettings}
        onSelectGenre={trackOps.handleSelectGenre}
        onToggleDrums={handleToggleDrums}
        onChangeDrumVariation={store.setDrumVariation}
        onChangeDrumVolume={store.setDrumVolume}
        onToggleAutoGroove={() => store.setAutoGrooveEnabled(!store.autoGrooveEnabled)}
        onToggleKeyLock={() => store.setKeyLocked(!store.keyLocked)}
        onRegenerateStarter={trackOps.handleRegenerateStarter}
        onSave={() => void arrangementsLib.handleToolbarSave()}
        onOpenLibrary={arrangementsLib.handleOpenLibrary}
        onExportFullMidi={() => void trackOps.handleExportFullMidi()}
        onConfirmResetLoop={handleResetLoop}
        onOpenShortcuts={() => shortcuts.setShortcutsOpen(true)}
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
          className="flex items-center justify-between gap-3 border-b border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[10px] leading-tight text-rose-200"
        >
          <div className="flex items-center gap-1.5">
            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {isConfigError && (
              <button
                type="button"
                disabled={isRetryingConfig}
                onClick={handleRetryConfig}
                className="inline-flex items-center gap-1 rounded-[3px] border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-100 transition hover:bg-rose-500/30 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isRetryingConfig ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
                )}
                {isRetryingConfig ? "Retrying…" : "Retry"}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setAppErrorMessage(null)}
              className="rounded-[2px] p-0.5 text-rose-300 hover:bg-rose-500/20"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {!trackOps.editingTrack ? (
        <main
          onClick={(event) => {
            if (event.target === event.currentTarget && trackOps.selectedTrackId !== null) {
              trackOps.handleClearSelection();
            }
          }}
          className="min-h-0 flex-1 overflow-y-auto p-1.5"
        >
          {channelRackNode}
        </main>
      ) : (
        <main className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden p-1.5">
          {!trackOps.pianoRollExpanded && (
            <div className="max-h-[42%] shrink-0 overflow-y-auto">{channelRackNode}</div>
          )}
          <div className="flex min-h-0 flex-1 flex-col">
            <PianoRoll
              track={trackOps.editingTrack}
              tracks={store.tracks}
              trackIndex={trackOps.editingTrackIndex}
              instrument={instrumentMap.get(trackOps.editingTrack.instrument_id)}
              instrumentById={instrumentById}
              keyRoot={store.settings.key_root}
              keyMode={store.settings.key_mode}
              chords={store.settings.chords}
              canUndo={Boolean(store.undoByTrackId[trackOps.editingTrack.id])}
              isBusy={trackOps.isEditingBusy}
              busyMode={trackOps.editingBusyMode}
              isPlaying={transport.isPlaying}
              playheadStore={transport.playheadStore}
              isExpanded={trackOps.pianoRollExpanded}
              isDialogOpen={arrangementsLib.dialogMode !== "closed" || shortcuts.shortcutsOpen}
              onCommitNotes={store.updateTrackNotesWithUndo}
              onUndo={trackOps.handleUndoTrack}
              onPreviewNote={transport.handlePreviewNote}
              onSelectEditTrack={trackOps.handleOpenPianoRoll}
              onSeekToBeat={transport.handleSeekToBeat}
              onToggleBarLock={store.toggleTrackBarLock}
              onToggleExpanded={() => trackOps.setPianoRollExpanded((prev) => !prev)}
              onClose={trackOps.handleClosePianoRoll}
            />
          </div>
        </main>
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
        isRefiningSelected={trackOps.isRefiningSelected}
        ideas={trackOps.quickIdeas}
        isSuggestingIdeas={trackOps.isSuggestingIdeas}
        onRefreshIdeas={trackOps.handleRefreshIdeas}
        onSelectReferenceId={store.setSelectedReferenceId}
        onUploadReference={trackOps.handleUploadReference}
        onGenerate={trackOps.handleGenerateTrack}
        onComposeInstant={trackOps.handleComposeInstant}
        onRefine={trackOps.handleRefineTrack}
        onCancelGenerate={trackOps.handleCancelGenerate}
        onCancelRefine={trackOps.handleCancelTrackOperation}
        onClearSelection={trackOps.handleClearSelection}
      />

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

      <ShortcutsDialog
        open={shortcuts.shortcutsOpen}
        onClose={() => shortcuts.setShortcutsOpen(false)}
      />
      <ToastBar toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
