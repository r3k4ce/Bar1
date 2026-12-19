import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type AudioLoadError, LoopAudioEngine } from "../audio/engine";
import { createPlayheadStore } from "../audio/playheadStore";
import type { DrumVariation, LoopSettings, TrackData } from "../types/music";
import { getErrorMessage } from "../utils/errors";

interface UseAudioTransportOptions {
  tracks: TrackData[];
  settings: LoopSettings;
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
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
  const latestRef = useRef({ tracks, drumsEnabled, isPlaying, onBeforeStart, onBeforeStop });

  useLayoutEffect(() => {
    latestRef.current = { tracks, drumsEnabled, isPlaying, onBeforeStart, onBeforeStop };
  }, [tracks, drumsEnabled, isPlaying, onBeforeStart, onBeforeStop]);

  const getEngine = useCallback((): LoopAudioEngine => {
    if (engineRef.current == null) {
      engineRef.current = new LoopAudioEngine({
        onLoadingChange: (count) => setIsLoadingAudio(count > 0),
        onLoadError: (loadError) => {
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
          setFailedAudioAssets((prev) =>
            prev.filter((item) => !(item.kind === kind && item.id === id)),
          );
        },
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
    getEngine().updateState({
      tracks,
      bpm: settings.bpm,
      bars: settings.bars,
      genre: settings.genre,
      drumsEnabled,
      drumVariation,
      drumVolume,
      swing: settings.swing,
      swingGrid: settings.swing_grid,
    });
  }, [
    getEngine,
    tracks,
    settings.bpm,
    settings.bars,
    settings.genre,
    drumsEnabled,
    drumVariation,
    drumVolume,
    settings.swing,
    settings.swing_grid,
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
    const engine = getEngine();
    try {
      setErrorMessage(null);
      await engine.start();
      setIsPlaying(true);
    } catch (err: unknown) {
      setErrorMessage(getErrorMessage(err, "Audio playback failed."));
      setIsPlaying(false);
    }
  }, [getEngine, setErrorMessage]);

  const handleStop = useCallback(() => {
    latestRef.current.onBeforeStop?.();
    getEngine().stop();
    setIsPlaying(false);
    playheadStore.setBeat(0);
  }, [getEngine, playheadStore]);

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
        getEngine().seekToBeat(beat);
        playheadStore.setBeat(beat);
        return;
      }
      current.onBeforeStart?.();
      setErrorMessage(null);
      void getEngine()
        .start(beat)
        .then(() => {
          setIsPlaying(true);
          playheadStore.setBeat(beat);
        })
        .catch((err: unknown) => {
          setErrorMessage(getErrorMessage(err, "Audio playback failed."));
          setIsPlaying(false);
        });
    },
    [getEngine, playheadStore, setErrorMessage],
  );

  const handlePreviewNote = useCallback(
    (instrumentId: string, midi: number, velocity?: number) => {
      void getEngine().previewNote(instrumentId, midi, velocity);
    },
    [getEngine],
  );

  const handleRetryFailedAudio = useCallback(async () => {
    setIsRetryingAudio(true);
    try {
      const recovered = await getEngine().retryFailedAudio();
      if (recovered) {
        setFailedAudioAssets([]);
      }
    } finally {
      setIsRetryingAudio(false);
    }
  }, [getEngine]);

  const handleDismissAudioLoadError = useCallback(() => {
    setFailedAudioAssets([]);
  }, []);

  return {
    isPlaying,
    isLoadingAudio,
    failedAudioAssets,
    isRetryingAudio,
    playheadStore,
    engineRef,
    getEngine,
    handlePlay,
    handleStop,
    handleTogglePlay,
    handleSeekToBeat,
    handlePreviewNote,
    handleRetryFailedAudio,
    handleDismissAudioLoadError,
  };
}
