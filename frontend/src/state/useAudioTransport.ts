import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AudioLoadError, EngineState, LoopAudioEngine } from "../audio/engine";
import { createPlayheadStore } from "../audio/playheadStore";
import { getMasterBars, wrapBeat } from "../audio/scheduler";
import type { DrumVariation, LoopSettings, TrackData } from "../types/music";
import { getErrorMessage } from "../utils/errors";

interface UseAudioTransportOptions {
  tracks: TrackData[];
  settings: LoopSettings;
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  masterVolume?: number;
  onBeforeStart?: () => void;
  onBeforeStop?: () => void;
  setErrorMessage: (message: string | null) => void;
}

export function useAudioTransport({
  tracks,
  settings,
  drumsEnabled,
  drumVariation,
  drumVolume,
  masterVolume = 1.0,
  onBeforeStart,
  onBeforeStop,
  setErrorMessage,
}: UseAudioTransportOptions) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [failedAudioAssets, setFailedAudioAssets] = useState<AudioLoadError[]>([]);
  const [isRetryingAudio, setIsRetryingAudio] = useState(false);
  const playheadStore = useMemo(() => createPlayheadStore(0), []);
  const engineRef = useRef<LoopAudioEngine | null>(null);
  const enginePromiseRef = useRef<Promise<LoopAudioEngine> | null>(null);
  const unmountedRef = useRef(false);
  const playRequestIdRef = useRef(0);
  const editCursorBeatRef = useRef(0);
  const isStartingRef = useRef(false);
  const engineState = useMemo<EngineState>(
    () => ({
      tracks,
      bpm: settings.bpm,
      bars: settings.bars,
      genre: settings.genre,
      drumsEnabled,
      drumVariation,
      drumVolume,
      masterVolume,
      swing: settings.swing,
      swingGrid: settings.swing_grid,
      humanize: settings.humanize,
    }),
    [
      tracks,
      settings.bpm,
      settings.bars,
      settings.genre,
      drumsEnabled,
      drumVariation,
      drumVolume,
      masterVolume,
      settings.swing,
      settings.swing_grid,
      settings.humanize,
    ],
  );
  const pendingStateRef = useRef<EngineState>(engineState);
  const latestRef = useRef({
    tracks,
    bars: settings.bars,
    drumsEnabled,
    isPlaying,
    onBeforeStart,
    onBeforeStop,
  });

  useLayoutEffect(() => {
    latestRef.current = {
      tracks,
      bars: settings.bars,
      drumsEnabled,
      isPlaying,
      onBeforeStart,
      onBeforeStop,
    };
  }, [tracks, settings.bars, drumsEnabled, isPlaying, onBeforeStart, onBeforeStop]);

  const getEngine = useCallback((): Promise<LoopAudioEngine> => {
    if (engineRef.current != null) {
      return Promise.resolve(engineRef.current);
    }
    if (enginePromiseRef.current == null) {
      const loadPromise = import("../audio/engine")
        .then(({ LoopAudioEngine }) => {
          const engine = new LoopAudioEngine({
            onLoadingChange: (count) => {
              if (!unmountedRef.current) {
                setIsLoadingAudio(count > 0);
              }
            },
            onLoadError: (loadError) => {
              if (unmountedRef.current) {
                return;
              }
              setFailedAudioAssets((prev) => {
                const idx = prev.findIndex(
                  (item) => item.kind === loadError.kind && item.id === loadError.id,
                );
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = loadError;
                  return next;
                }
                return [...prev, loadError];
              });
            },
            onLoadSuccess: ({ kind, id }) => {
              if (unmountedRef.current) {
                return;
              }
              setFailedAudioAssets((prev) =>
                prev.filter((item) => !(item.kind === kind && item.id === id)),
              );
            },
          });
          if (unmountedRef.current) {
            engine.dispose();
            throw new Error("Audio transport unmounted before audio engine finished loading.");
          }
          engine.updateState(pendingStateRef.current);
          engineRef.current = engine;
          return engine;
        })
        .catch((err: unknown) => {
          if (enginePromiseRef.current === loadPromise) {
            enginePromiseRef.current = null;
          }
          throw err;
        });
      enginePromiseRef.current = loadPromise;
    }
    return enginePromiseRef.current;
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      playRequestIdRef.current += 1;
      engineRef.current?.dispose();
      engineRef.current = null;
      enginePromiseRef.current = null;
    };
  }, []);

  useEffect(() => {
    pendingStateRef.current = engineState;
    engineRef.current?.updateState(engineState);
  }, [engineState]);

  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    return playheadStore.startLoop(() =>
      engineRef.current ? engineRef.current.getCurrentBeat() : 0,
    );
  }, [isPlaying, playheadStore]);

  const startPlayback = useCallback(
    async (startBeat?: number) => {
      latestRef.current.onBeforeStart?.();
      const requestId = ++playRequestIdRef.current;
      isStartingRef.current = true;
      try {
        setErrorMessage(null);
        const engine = await getEngine();
        if (playRequestIdRef.current !== requestId || unmountedRef.current) {
          return;
        }
        if (startBeat === undefined) {
          await engine.start();
        } else {
          await engine.start(startBeat);
        }
        if (playRequestIdRef.current !== requestId || unmountedRef.current) {
          engine.stop();
          return;
        }
        isStartingRef.current = false;
        setIsPlaying(true);
        if (startBeat !== undefined) {
          playheadStore.setBeat(startBeat);
        }
      } catch (err: unknown) {
        if (playRequestIdRef.current === requestId) {
          isStartingRef.current = false;
          if (!unmountedRef.current) {
            setErrorMessage(getErrorMessage(err, "Audio playback failed."));
            setIsPlaying(false);
          }
        }
      }
    },
    [getEngine, playheadStore, setErrorMessage],
  );

  const handlePlay = useCallback(async () => {
    const current = latestRef.current;
    if (current.isPlaying || (current.tracks.length === 0 && !current.drumsEnabled)) {
      return;
    }
    const masterBeats = getMasterBars(current.tracks, current.bars) * 4;
    const startBeat = wrapBeat(Math.max(0, playheadStore.getBeat()), masterBeats);
    editCursorBeatRef.current = startBeat;
    return startPlayback(startBeat);
  }, [playheadStore, startPlayback]);

  const handleStop = useCallback(() => {
    const current = latestRef.current;
    const wasActive = current.isPlaying || isStartingRef.current;
    isStartingRef.current = false;
    playRequestIdRef.current += 1;
    current.onBeforeStop?.();
    engineRef.current?.stop();
    setIsPlaying(false);
    if (wasActive) {
      const masterBeats = getMasterBars(current.tracks, current.bars) * 4;
      const parkedBeat = wrapBeat(Math.max(0, editCursorBeatRef.current), masterBeats);
      editCursorBeatRef.current = parkedBeat;
      playheadStore.setBeat(parkedBeat);
    } else {
      editCursorBeatRef.current = 0;
      playheadStore.setBeat(0);
    }
  }, [playheadStore]);

  const handleReturnToStart = useCallback(() => {
    const current = latestRef.current;
    if (current.tracks.length === 0 && !current.drumsEnabled && !current.isPlaying) {
      return;
    }
    editCursorBeatRef.current = 0;
    if (current.isPlaying) {
      engineRef.current?.seekToBeat(0);
    }
    playheadStore.setBeat(0);
  }, [playheadStore]);

  const handleTogglePlay = useCallback(() => {
    if (latestRef.current.isPlaying) {
      handleStop();
    } else {
      void handlePlay();
    }
  }, [handlePlay, handleStop]);

  const handleSeekToBeat = useCallback(
    (beat: number) => {
      const current = latestRef.current;
      if (current.tracks.length === 0 && !current.drumsEnabled) {
        return;
      }
      const masterBeats = getMasterBars(current.tracks, current.bars) * 4;
      const targetBeat = Number.isFinite(beat) ? wrapBeat(Math.max(0, beat), masterBeats) : 0;
      if (current.isPlaying) {
        engineRef.current?.seekToBeat(targetBeat);
        playheadStore.setBeat(targetBeat);
        return;
      }
      editCursorBeatRef.current = targetBeat;
      playheadStore.setBeat(targetBeat);
    },
    [playheadStore],
  );

  const handlePreviewNote = useCallback(
    (instrumentId: string, midi: number, velocity?: number) => {
      void getEngine()
        .then((engine) => engine.previewNote(instrumentId, midi, velocity))
        .catch(() => {
          // Ignore unmount or lazy-load failures during note audition
        });
    },
    [getEngine],
  );

  const handleRetryFailedAudio = useCallback(async () => {
    setIsRetryingAudio(true);
    try {
      const engine = await getEngine();
      const recovered = await engine.retryFailedAudio();
      if (recovered && !unmountedRef.current) {
        setFailedAudioAssets([]);
      }
    } finally {
      if (!unmountedRef.current) {
        setIsRetryingAudio(false);
      }
    }
  }, [getEngine]);

  const handleDismissAudioLoadError = useCallback(() => {
    setFailedAudioAssets([]);
  }, []);

  const getMasterPeakLevel = useCallback(() => {
    const engine = engineRef.current;
    return engine && typeof engine.getMasterPeakLevel === "function"
      ? engine.getMasterPeakLevel()
      : 0;
  }, []);

  return {
    isPlaying,
    isLoadingAudio,
    failedAudioAssets,
    isRetryingAudio,
    playheadStore,
    engineRef,
    getEngine,
    getMasterPeakLevel,
    handlePlay,
    handleStop,
    handleReturnToStart,
    handleTogglePlay,
    handleSeekToBeat,
    handlePreviewNote,
    handleRetryFailedAudio,
    handleDismissAudioLoadError,
  };
}
