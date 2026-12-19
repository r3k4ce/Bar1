import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DrumKitId } from "../audio/drums/types";
import { LoopAudioEngine } from "../audio/engine";
import {
  AudioLoadFailureError,
  formatAudioLoadErrorMessage,
  type AudioLoadError,
  type FailedAudioSources,
} from "../audio/errors";
import { createPlayheadStore } from "../audio/playheadStore";
import type { DrumVariation, LoopSettings, TrackData } from "../types/music";
import { getErrorMessage } from "../utils/errors";

export interface ErrorBannerAction {
  label: string;
  onAction: () => void;
}

interface UseAudioTransportOptions {
  tracks: TrackData[];
  settings: LoopSettings;
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  instrumentById?: (id: string) => { label: string } | undefined;
  onBeforeStart?: () => void;
  setErrorMessage: (message: string | null) => void;
  setAudioError?: (message: string | null, action?: ErrorBannerAction | null) => void;
}

export function useAudioTransport({
  tracks,
  settings,
  drumsEnabled,
  drumVariation,
  drumVolume,
  instrumentById,
  onBeforeStart,
  setErrorMessage,
  setAudioError,
}: UseAudioTransportOptions) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const playheadStore = useMemo(() => createPlayheadStore(0), []);
  const engineRef = useRef<LoopAudioEngine | null>(null);
  const failedSourcesRef = useRef<{
    instrumentIds: Set<string>;
    drumKitIds: Set<DrumKitId>;
  }>({
    instrumentIds: new Set(),
    drumKitIds: new Set(),
  });
  const latestRef = useRef({
    tracks,
    drumsEnabled,
    isPlaying,
    onBeforeStart,
    instrumentById,
    setErrorMessage,
    setAudioError,
  });

  useLayoutEffect(() => {
    latestRef.current = {
      tracks,
      drumsEnabled,
      isPlaying,
      onBeforeStart,
      instrumentById,
      setErrorMessage,
      setAudioError,
    };
  }, [tracks, drumsEnabled, isPlaying, onBeforeStart, instrumentById, setErrorMessage, setAudioError]);

  const reportAudioError = useCallback(
    (message: string | null, action: ErrorBannerAction | null = null) => {
      const { setAudioError: setAudio, setErrorMessage: setMsg } = latestRef.current;
      if (setAudio) {
        setAudio(message, action);
      } else {
        setMsg(message);
      }
    },
    [],
  );

  const retrySourcesRef = useRef<(sources: FailedAudioSources) => Promise<void>>(async () => {});
  const handlePlayRef = useRef<() => Promise<void>>(async () => {});
  const handleSeekRef = useRef<(beat: number) => void>(() => {});
  const handlePreviewNoteRef = useRef<
    (instrumentId: string, midi: number, velocity?: number) => void
  >(() => {});

  const handleEngineLoadError = useCallback(
    (error: AudioLoadError) => {
      if (error.kind === "instrument") {
        failedSourcesRef.current.instrumentIds.add(error.instrumentId);
      } else {
        failedSourcesRef.current.drumKitIds.add(error.kitId);
      }
      const sources: FailedAudioSources = {
        instrumentIds: Array.from(failedSourcesRef.current.instrumentIds),
        drumKitIds: Array.from(failedSourcesRef.current.drumKitIds),
      };
      const message = formatAudioLoadErrorMessage(sources, {
        context: latestRef.current.isPlaying ? "partial" : "preload",
        instrumentById: latestRef.current.instrumentById,
      });
      reportAudioError(message, {
        label: "Retry",
        onAction: () => {
          void retrySourcesRef.current(sources);
        },
      });
    },
    [reportAudioError],
  );

  const getEngine = useCallback((): LoopAudioEngine => {
    if (engineRef.current == null) {
      engineRef.current = new LoopAudioEngine({
        onLoadingChange: (count) => setIsLoadingAudio(count > 0),
        onLoadError: handleEngineLoadError,
      });
    }
    return engineRef.current;
  }, [handleEngineLoadError]);

  const retryFailedSources = useCallback(
    async (sources: FailedAudioSources) => {
      for (const id of sources.instrumentIds) {
        failedSourcesRef.current.instrumentIds.delete(id);
      }
      for (const kitId of sources.drumKitIds) {
        failedSourcesRef.current.drumKitIds.delete(kitId);
      }
      reportAudioError(null, null);
      const engine = getEngine();
      if (typeof engine.retryAudioLoad !== "function") {
        return;
      }
      const remaining = await engine.retryAudioLoad(sources);
      if (remaining.instrumentIds.length > 0 || remaining.drumKitIds.length > 0) {
        for (const id of remaining.instrumentIds) {
          failedSourcesRef.current.instrumentIds.add(id);
        }
        for (const kitId of remaining.drumKitIds) {
          failedSourcesRef.current.drumKitIds.add(kitId);
        }
        const message = formatAudioLoadErrorMessage(remaining, {
          context: latestRef.current.isPlaying ? "partial" : "preload",
          instrumentById: latestRef.current.instrumentById,
        });
        reportAudioError(message, {
          label: "Retry",
          onAction: () => {
            void retrySourcesRef.current(remaining);
          },
        });
      }
    },
    [getEngine, reportAudioError],
  );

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
    failedSourcesRef.current.instrumentIds.clear();
    failedSourcesRef.current.drumKitIds.clear();
    try {
      reportAudioError(null, null);
      await engine.start();
      setIsPlaying(true);
      const partialSources: FailedAudioSources = {
        instrumentIds: Array.from(failedSourcesRef.current.instrumentIds),
        drumKitIds: Array.from(failedSourcesRef.current.drumKitIds),
      };
      if (partialSources.instrumentIds.length > 0 || partialSources.drumKitIds.length > 0) {
        const message = formatAudioLoadErrorMessage(partialSources, {
          context: "partial",
          instrumentById: latestRef.current.instrumentById,
        });
        reportAudioError(message, {
          label: "Retry",
          onAction: () => {
            void retrySourcesRef.current(partialSources);
          },
        });
      }
    } catch (err: unknown) {
      setIsPlaying(false);
      if (err instanceof AudioLoadFailureError) {
        const sources: FailedAudioSources = {
          instrumentIds: err.instrumentIds,
          drumKitIds: err.drumKitIds,
        };
        const message = formatAudioLoadErrorMessage(sources, {
          context: "playback",
          instrumentById: latestRef.current.instrumentById,
        });
        reportAudioError(message, {
          label: "Retry",
          onAction: () => {
            getEngine().clearFailedAudioCache?.(sources);
            void handlePlayRef.current();
          },
        });
      } else {
        reportAudioError(getErrorMessage(err, "Audio playback failed."), null);
      }
    }
  }, [getEngine, reportAudioError]);

  const handleStop = useCallback(() => {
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
      failedSourcesRef.current.instrumentIds.clear();
      failedSourcesRef.current.drumKitIds.clear();
      reportAudioError(null, null);
      void getEngine()
        .start(beat)
        .then(() => {
          setIsPlaying(true);
          playheadStore.setBeat(beat);
          const partialSources: FailedAudioSources = {
            instrumentIds: Array.from(failedSourcesRef.current.instrumentIds),
            drumKitIds: Array.from(failedSourcesRef.current.drumKitIds),
          };
          if (partialSources.instrumentIds.length > 0 || partialSources.drumKitIds.length > 0) {
            const message = formatAudioLoadErrorMessage(partialSources, {
              context: "partial",
              instrumentById: latestRef.current.instrumentById,
            });
            reportAudioError(message, {
              label: "Retry",
              onAction: () => {
                void retrySourcesRef.current(partialSources);
              },
            });
          }
        })
        .catch((err: unknown) => {
          setIsPlaying(false);
          if (err instanceof AudioLoadFailureError) {
            const sources: FailedAudioSources = {
              instrumentIds: err.instrumentIds,
              drumKitIds: err.drumKitIds,
            };
            const message = formatAudioLoadErrorMessage(sources, {
              context: "playback",
              instrumentById: latestRef.current.instrumentById,
            });
            reportAudioError(message, {
              label: "Retry",
              onAction: () => {
                getEngine().clearFailedAudioCache?.(sources);
                handleSeekRef.current(beat);
              },
            });
          } else {
            reportAudioError(getErrorMessage(err, "Audio playback failed."), null);
          }
        });
    },
    [getEngine, playheadStore, reportAudioError],
  );

  const handlePreviewNote = useCallback(
    (instrumentId: string, midi: number, velocity?: number) => {
      void getEngine()
        .previewNote(instrumentId, midi, velocity)
        .catch((err: unknown) => {
          const sources: FailedAudioSources =
            err instanceof AudioLoadFailureError
              ? { instrumentIds: err.instrumentIds, drumKitIds: err.drumKitIds }
              : { instrumentIds: [instrumentId], drumKitIds: [] };
          const message =
            err instanceof AudioLoadFailureError
              ? formatAudioLoadErrorMessage(sources, {
                  context: "preview",
                  instrumentById: latestRef.current.instrumentById,
                })
              : getErrorMessage(
                  err,
                  formatAudioLoadErrorMessage(sources, {
                    context: "preview",
                    instrumentById: latestRef.current.instrumentById,
                  }),
                );
          reportAudioError(message, {
            label: "Retry",
            onAction: () => {
              reportAudioError(null, null);
              getEngine().clearFailedAudioCache?.(sources);
              handlePreviewNoteRef.current(instrumentId, midi, velocity);
            },
          });
        });
    },
    [getEngine, reportAudioError],
  );

  useLayoutEffect(() => {
    retrySourcesRef.current = retryFailedSources;
    handlePlayRef.current = handlePlay;
    handleSeekRef.current = handleSeekToBeat;
    handlePreviewNoteRef.current = handlePreviewNote;
  }, [retryFailedSources, handlePlay, handleSeekToBeat, handlePreviewNote]);

  return {
    isPlaying,
    isLoadingAudio,
    playheadStore,
    engineRef,
    getEngine,
    handlePlay,
    handleStop,
    handleTogglePlay,
    handleSeekToBeat,
    handlePreviewNote,
  };
}
