import { AlertCircle, Music2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  downloadLoopMidi,
  downloadTrackMidi,
  fetchConfig,
  generateTrack,
  refineTrack,
  suggestChords,
  uploadReferenceMidi,
} from "./api/client";
import { LoopAudioEngine } from "./audio/engine";
import { AddTrackComposer } from "./components/AddTrackComposer";
import { ChordStrip } from "./components/ChordStrip";
import { CUSTOM_MODEL_OPTION, Toolbar } from "./components/Toolbar";
import { TrackCard } from "./components/TrackCard";
import { useLoopStore } from "./state/useLoopStore";
import type { AppConfig, InstrumentOption, KeyMode, TrackData } from "./types/music";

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
  const [refiningTrackId, setRefiningTrackId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [currentBeat, setCurrentBeat] = useState(0);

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

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" && event.key !== " ") {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if (store.tracks.length === 0 && !isPlaying) {
        return;
      }
      event.preventDefault();
      if (isPlaying) {
        handleStop();
      } else {
        void handlePlay();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handlePlay, handleStop, isPlaying, store.tracks.length]);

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

  const handleSuggestChords = async () => {
    setErrorMessage(null);
    setIsSuggestingChords(true);
    try {
      const result = await suggestChords({
        genre: store.settings.genre === "auto" ? "lofi_neosoul" : store.settings.genre,
        key_root: store.settings.key_root,
        key_mode: store.settings.key_mode,
        bars: store.settings.bars,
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

  const handleRefineTrack = async (track: TrackData, refinementPrompt: string) => {
    setErrorMessage(null);
    setRefiningTrackId(track.id);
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
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to refine part.");
    } finally {
      setRefiningTrackId(null);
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
    store.resetLoop();
  }, [store]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <Toolbar
        settings={store.settings}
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
        onPlay={() => void handlePlay()}
        onStop={handleStop}
        onUpdateSettings={store.updateSettings}
        onSelectGenre={handleSelectGenre}
        onToggleMetronome={() => store.setMetronomeEnabled(!store.metronomeEnabled)}
        onSelectModel={store.setSelectedModel}
        onCustomModelChange={store.setCustomModel}
        onExportFullMidi={() => void handleExportFullMidi()}
        onConfirmResetLoop={handleResetLoop}
      />

      {configLoaded && !config.api_key_configured && (
        <div
          role="status"
          className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-1.5 text-[10px] text-amber-200"
        >
          <strong>OPENROUTER_API_KEY</strong> is not set on the backend yet. Copy{" "}
          <code className="rounded bg-zinc-900 px-1 py-0.5">.env.example</code> to{" "}
          <code className="rounded bg-zinc-900 px-1 py-0.5">.env</code>, add your key, and restart
          uvicorn.
        </div>
      )}

      <main className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-5">
        {errorMessage && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setErrorMessage(null)}
              className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <ChordStrip
          loopBars={store.settings.bars}
          chords={store.settings.chords}
          isSuggesting={isSuggestingChords}
          onUpdateBar={store.updateChordBar}
          onSuggestChords={() => void handleSuggestChords()}
          onClearChords={() => store.setChords([])}
        />

        <AddTrackComposer
          loopBars={store.settings.bars}
          instruments={config.instruments}
          references={config.references}
          selectedReferenceId={store.selectedReferenceId}
          hasExistingTracks={store.tracks.length > 0}
          isGenerating={isGenerating}
          isUploadingRef={isUploadingRef}
          jevEnabled={config.jev_enabled}
          onSelectReferenceId={store.setSelectedReferenceId}
          onUploadReference={handleUploadReference}
          onGenerate={handleGenerateTrack}
        />

        {store.tracks.length === 0 ? (
          <section className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 px-6 py-12 text-center">
            <Music2 className="mb-3 h-10 w-10 text-zinc-600" aria-hidden="true" />
            <h2 className="text-base font-semibold text-zinc-200">
              Your {store.settings.bars}-bar loop is empty
            </h2>
            <p className="mt-1 max-w-md text-xs text-zinc-400">
              Pick a Key, Mode, and Genre above (optionally click Suggest Chords), then prompt your
              first part. Layer more instruments one by one and press Space to audition.
            </p>
          </section>
        ) : (
          <section aria-label="Loop tracks" className="flex flex-col gap-3">
            {store.tracks.map((track, idx) => (
              <TrackCard
                key={track.id}
                loopBars={store.settings.bars}
                track={track}
                index={idx}
                instrument={instrumentMap.get(track.instrument_id)}
                canUndo={Boolean(store.undoByTrackId[track.id])}
                isBusy={refiningTrackId === track.id}
                isPlaying={isPlaying}
                currentBeat={currentBeat}
                onToggleMute={store.toggleMute}
                onToggleSolo={store.toggleSolo}
                onVolumeChange={store.setVolume}
                onUndo={store.undoTrack}
                onDelete={(id) => {
                  store.deleteTrack(id);
                  if (store.tracks.length === 1 && isPlaying) {
                    engineRef.current?.stop();
                    setIsPlaying(false);
                    setCurrentBeat(0);
                  }
                }}
                onDownloadMidi={(target) => void handleExportTrackMidi(target)}
                onRefine={handleRefineTrack}
              />
            ))}
          </section>
        )}
      </main>
    </div>
  );
}
