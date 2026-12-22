import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AudioLoadError, EngineState, LoopAudioEngine } from "../audio/engine";
import { createPlayheadStore } from "../audio/playheadStore";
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
  const pendingStateRef = useRef<EngineState>({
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
  });
  const latestRef = useRef({ tracks, drumsEnabled, isPlaying, onBeforeStart, onBeforeStop });

  useLayoutEffect(() => {
    latestRef.current = { tracks, drumsEnabled, isPlaying, onBeforeStart, onBeforeStop };
  }, [tracks, drumsEnabled, isPlaying, onBeforeStart, onBeforeStop]);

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
    const nextState: EngineState = {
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
    };
    pendingStateRef.current = nextState;
    engineRef.current?.updateState(nextState);
  }, [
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
  ]);

  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    return playheadStore.startLoop(() =>
      engineRef.current ? engineRef.current.getCurrentBeat() : 0,
    );
  }, [isPlaying, playheadStore]);

  const handlePlay = useCallback(async () => {
    const current = latestRef.current;
    if (current.isPlaying || (current.tracks.length === 0 && !current.drumsEnabled)) {
      return;
    }
    current.onBeforeStart?.();
    const requestId = ++playRequestIdRef.current;
    try {
      setErrorMessage(null);
      const engine = await getEngine();
      if (playRequestIdRef.current !== requestId || unmountedRef.current) {
        return;
      }
      await engine.start();
      if (playRequestIdRef.current !== requestId || unmountedRef.current) {
        engine.stop();
        return;
      }
      setIsPlaying(true);
    } catch (err: unknown) {
      if (playRequestIdRef.current === requestId && !unmountedRef.current) {
        setErrorMessage(getErrorMessage(err, "Audio playback failed."));
        setIsPlaying(false);
      }
    }
  }, [getEngine, setErrorMessage]);

  const handleStop = useCallback(() => {
    playRequestIdRef.current += 1;
    latestRef.current.onBeforeStop?.();
    engineRef.current?.stop();
    setIsPlaying(false);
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
      if (current.isPlaying) {
        engineRef.current?.seekToBeat(beat);
        playheadStore.setBeat(beat);
        return;
      }
      current.onBeforeStart?.();
      const requestId = ++playRequestIdRef.current;
      setErrorMessage(null);
      void getEngine()
        .then(async (engine) => {
          if (playRequestIdRef.current !== requestId || unmountedRef.current) {
            return;
          }
          await engine.start(beat);
          if (playRequestIdRef.current !== requestId || unmountedRef.current) {
            engine.stop();
            return;
          }
          setIsPlaying(true);
          playheadStore.setBeat(beat);
        })
        .catch((err: unknown) => {
          if (playRequestIdRef.current === requestId && !unmountedRef.current) {
            setErrorMessage(getErrorMessage(err, "Audio playback failed."));
            setIsPlaying(false);
          }
        });
    },
    [getEngine, playheadStore, setErrorMessage],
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
    handleTogglePlay,
    handleSeekToBeat,
    handlePreviewNote,
    handleRetryFailedAudio,
    handleDismissAudioLoadError,
  };
}
