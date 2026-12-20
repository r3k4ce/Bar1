import { AlertCircle, Upload, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fetchConfig, importMidiFile } from "./api/client";
import { getMasterBars } from "./audio/scheduler";
import { ArrangementsDialog } from "./components/ArrangementsDialog";
import { ChannelRack } from "./components/ChannelRack";
import { ComposerDock } from "./components/ComposerDock";
import { MidiImportDialog, type MidiImportCommitOptions } from "./components/MidiImportDialog";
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
import type {
  AppConfig,
  ImportMidiResponse,
  InstrumentOption,
  KeyMode,
  LoopSettings,
  ReferenceClip,
} from "./types/music";
import { getErrorMessage } from "./utils/errors";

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
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isImportingMidi, setIsImportingMidi] = useState(false);
  const [pendingMidiImport, setPendingMidiImport] = useState<ImportMidiResponse | null>(null);
  const [isMidiDragOver, setIsMidiDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const { toast, showToast, dismissToast } = useToast();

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
        if (active) {
          setErrorMessage(getErrorMessage(err, "Could not reach backend /api/config."));
        }
      });
    return () => {
      active = false;
    };
  }, []);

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
    setErrorMessage,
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
    setErrorMessage,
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
    setErrorMessage,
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
      setErrorMessage(null);
      chordStudio.resetChordUiState({ resetSpice: true });
    },
    [chordStudio, trackOps, transport],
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
    setErrorMessage,
    showToast,
  });

  const handleToggleDrums = useCallback(() => {
    store.setDrumsEnabled(!store.drumsEnabled);
  }, [store]);

  const handleImportMidiFile = useCallback(
    async (file: File) => {
      dragDepthRef.current = 0;
      setIsMidiDragOver(false);
      if (!/\.midi?$/i.test(file.name)) {
        setErrorMessage("Unsupported file type. Please choose a .mid or .midi file.");
        return;
      }
      setErrorMessage(null);
      setIsImportingMidi(true);
      try {
        const parsed = await importMidiFile(file);
        setPendingMidiImport(parsed);
      } catch (err: unknown) {
        setErrorMessage(getErrorMessage(err, "Failed to import MIDI file."));
      } finally {
        setIsImportingMidi(false);
      }
    },
    [],
  );

  const handleConfirmMidiImport = useCallback(
    (options: MidiImportCommitOptions) => {
      if (!pendingMidiImport) {
        return;
      }
      chordStudio.stopChordPreview();
      transport.handleStop();
      setErrorMessage(null);
      if (options.mode === "replace") {
        trackOps.resetTrackState(false);
        chordStudio.resetChordUiState({ resetSpice: false });
      }
      store.importMidiTracks({
        tracks: pendingMidiImport.tracks,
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
      const count = pendingMidiImport.tracks.length;
      showToast(
        `Imported ${count} ${count === 1 ? "track" : "tracks"} from ${pendingMidiImport.filename}`,
      );
      setPendingMidiImport(null);
    },
    [chordStudio, pendingMidiImport, showToast, store, trackOps, transport],
  );

  const shortcuts = useGlobalShortcuts({
    dialogOpen: arrangementsLib.dialogMode !== "closed" || pendingMidiImport !== null,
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
      onDropMidiFile={(file) => void handleImportMidiFile(file)}
    />
  );

  const hasDraggedFiles = (dataTransfer: DataTransfer | null): boolean =>
    Boolean(dataTransfer && Array.from(dataTransfer.types).includes("Files"));

  return (
    <div
      className="relative flex h-screen flex-col overflow-hidden bg-[var(--mc-shell)] text-[#e8e8e8]"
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
        autoGrooveEnabled={store.autoGrooveEnabled}
        keyLocked={store.keyLocked}
        isGeneratingStarter={trackOps.isGeneratingStarter}
        hasTracks={store.tracks.length > 0}
        activeArrangementName={store.activeArrangementName}
        isDirty={store.isDirty}
        savedCount={arrangementsLib.arrangements.length}
        isSaving={arrangementsLib.isSavingArrangement}
        isImportingMidi={isImportingMidi}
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
        onImportMidi={(file) => void handleImportMidiFile(file)}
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
              isDialogOpen={
                arrangementsLib.dialogMode !== "closed" ||
                shortcuts.shortcutsOpen ||
                pendingMidiImport !== null
              }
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
      />

      <MidiImportDialog
        result={pendingMidiImport}
        hasExistingTracks={store.tracks.length > 0}
        modeLabels={config.mode_labels}
        instrumentById={instrumentById}
        onClose={() => setPendingMidiImport(null)}
        onConfirm={handleConfirmMidiImport}
      />

      <ShortcutsDialog
        open={shortcuts.shortcutsOpen}
        onClose={() => shortcuts.setShortcutsOpen(false)}
      />
      <ToastBar toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
