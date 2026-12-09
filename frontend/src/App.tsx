import { AlertCircle, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  assistChords,
  composeTrack,
  createArrangement,
  deleteArrangement,
  detectChords,
  downloadLoopMidi,
  downloadTrackMidi,
  extendTrack,
  fetchChordAlternatives,
  fetchChordLibrary,
  fetchConfig,
  generateStarterGroove,
  generateTrack,
  getArrangement,
  listArrangements,
  refineTrack,
  regenerateUnlockedTracks,
  renameArrangement,
  resyncTracks,
  suggestChords,
  suggestIdeas,
  transformChords,
  updateArrangement,
  uploadReferenceMidi,
} from "./api/client";
import { LoopAudioEngine } from "./audio/engine";
import { getMasterBars } from "./audio/scheduler";
import { ArrangementsDialog, type ArrangementsDialogMode } from "./components/ArrangementsDialog";
import { ChannelRack } from "./components/ChannelRack";
import { getProgressionPreviewKey } from "./components/ChordDrawer";
import { ComposerDock, QUICK_IDEAS } from "./components/ComposerDock";
import { PianoRoll } from "./components/PianoRoll";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { ToastBar, type ToastMessage } from "./components/ToastBar";
import { Toolbar } from "./components/Toolbar";
import { pickRandomGenreKey } from "./music/scales";
import { useLoopStore } from "./state/useLoopStore";
import type {
  ActiveChordMeta,
  AppConfig,
  ChordAlternative,
  ChordLibraryResponse,
  ChordProgressionItem,
  ChordSpice,
  InstrumentOption,
  KeyMode,
  LoopBars,
  LoopSettings,
  QuickIdea,
  ResyncMode,
  SavedArrangement,
  SavedArrangementSummary,
  SymbolicRole,
  TrackData,
} from "./types/music";

const EMPTY_PROGRESSIONS: ChordProgressionItem[] = [];

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name: unknown }).name === "AbortError"
  );
}

function hasAnyVisibleChord(chords: readonly string[], bars: number): boolean {
  return chords.slice(0, bars).some((chord) => chord.trim().length > 0);
}

const INITIAL_INSTANT_VARIATIONS: Record<SymbolicRole, number> = {
  chords: 0,
  pad: 0,
  bass: 0,
  arp: 0,
};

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
  const [isGenerating, setIsGenerating] = useState(false);
  const [isGeneratingStarter, setIsGeneratingStarter] = useState(false);
  const [isComposingInstant, setIsComposingInstant] = useState(false);
  const [instantVariationByRole, setInstantVariationByRole] = useState<
    Record<SymbolicRole, number>
  >(INITIAL_INSTANT_VARIATIONS);
  const [isSuggestingChords, setIsSuggestingChords] = useState(false);
  const [chordDrawerOpen, setChordDrawerOpen] = useState(false);
  const [chordSpice, setChordSpice] = useState<ChordSpice>("lush");
  const [lockedChordBars, setLockedChordBars] = useState<ReadonlySet<number>>(
    () => new Set<number>(),
  );
  const [activeChordMeta, setActiveChordMeta] = useState<ActiveChordMeta | null>(null);
  const [chordLibrary, setChordLibrary] = useState<ChordLibraryResponse | null>(null);
  const [chordLibraryResolvedKey, setChordLibraryResolvedKey] = useState<string | null>(null);
  const [isTransformingChords, setIsTransformingChords] = useState(false);
  const [isAssistingChords, setIsAssistingChords] = useState(false);
  const [isDetectingChords, setIsDetectingChords] = useState(false);
  const [isResyncingTracks, setIsResyncingTracks] = useState(false);
  const [isRegeneratingUnlocked, setIsRegeneratingUnlocked] = useState(false);
  const [chordsDirtyForSync, setChordsDirtyForSync] = useState(false);
  const [alternativesBarIndex, setAlternativesBarIndex] = useState<number | null>(null);
  const [barAlternatives, setBarAlternatives] = useState<ChordAlternative[]>([]);
  const [isLoadingAlternatives, setIsLoadingAlternatives] = useState(false);
  const [quickIdeas, setQuickIdeas] = useState<QuickIdea[]>(QUICK_IDEAS);
  const [isSuggestingIdeas, setIsSuggestingIdeas] = useState(false);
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
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [pianoRollExpanded, setPianoRollExpanded] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [currentBeat, setCurrentBeat] = useState(0);
  const [isPreviewingChords, setIsPreviewingChords] = useState(false);
  const [previewChordBarIndex, setPreviewChordBarIndex] = useState<number | null>(null);
  const [previewingProgressionKey, setPreviewingProgressionKey] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [arrangements, setArrangements] = useState<SavedArrangementSummary[]>([]);
  const [dialogMode, setDialogMode] = useState<ArrangementsDialogMode>("closed");
  const [saveDefaultName, setSaveDefaultName] = useState("");
  const [isSavingArrangement, setIsSavingArrangement] = useState(false);
  const [arrangementBusy, setArrangementBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const engineRef = useRef<LoopAudioEngine | null>(null);
  const spaceHandledRef = useRef(false);
  const keyDownHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);
  const suggestionRequestIdRef = useRef(0);
  const suggestionAbortRef = useRef<AbortController | null>(null);
  const prevTrackSignatureRef = useRef("");
  const latestLoopRef = useRef({ settings: store.settings, tracks: store.tracks });
  const chordPreviewRequestIdRef = useRef(0);
  const isPreviewingChordsRef = useRef(false);
  const chordLibraryRequestIdRef = useRef(0);
  const chordLibraryAbortRef = useRef<AbortController | null>(null);
  const alternativesRequestIdRef = useRef(0);
  const alternativesAbortRef = useRef<AbortController | null>(null);
  const starterRequestIdRef = useRef(0);
  const starterAbortRef = useRef<AbortController | null>(null);
  const starterVariationByGenreRef = useRef<Record<string, number>>({});
  const regenVariationRef = useRef(1);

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
      genre: store.settings.genre,
      drumsEnabled: store.drumsEnabled,
      drumVariation: store.drumVariation,
      drumVolume: store.drumVolume,
      swing: store.settings.swing,
      swingGrid: store.settings.swing_grid,
    });
  }, [
    getEngine,
    store.tracks,
    store.settings.bpm,
    store.settings.bars,
    store.settings.genre,
    store.drumsEnabled,
    store.drumVariation,
    store.drumVolume,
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

  const trackSignature = useMemo(
    () => store.tracks.map((track) => track.id).join(","),
    [store.tracks],
  );
  const suggestionsEnabled = configLoaded && config.api_key_configured;

  const startSuggestionFetch = useCallback(
    (params: {
      settings: LoopSettings;
      existing_tracks: TrackData[];
      exclude_labels?: string[];
    }) => {
      suggestionAbortRef.current?.abort();
      const controller = new AbortController();
      suggestionAbortRef.current = controller;
      const requestId = ++suggestionRequestIdRef.current;
      setIsSuggestingIdeas(true);

      void suggestIdeas(params, controller.signal)
        .then((response) => {
          if (suggestionRequestIdRef.current !== requestId) {
            return;
          }
          if (response.ideas.length > 0) {
            setQuickIdeas(response.ideas);
          }
        })
        .catch(() => {
          // Fail open silently: keep existing quick-idea chips on abort or transient failure.
        })
        .finally(() => {
          if (suggestionRequestIdRef.current !== requestId) {
            return;
          }
          setIsSuggestingIdeas(false);
          if (suggestionAbortRef.current === controller) {
            suggestionAbortRef.current = null;
          }
        });
    },
    [],
  );

  useEffect(() => {
    latestLoopRef.current = { settings: store.settings, tracks: store.tracks };
  });

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      suggestionRequestIdRef.current += 1;
      suggestionAbortRef.current?.abort();
      suggestionAbortRef.current = null;
      alternativesRequestIdRef.current += 1;
      alternativesAbortRef.current?.abort();
      alternativesAbortRef.current = null;
      starterRequestIdRef.current += 1;
      starterAbortRef.current?.abort();
      starterAbortRef.current = null;
    };
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (
      text: string,
      options?: { actionLabel?: string; onAction?: () => void; durationMs?: number },
    ) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const id = ++toastIdRef.current;
      setToast({
        id,
        text,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      });
      const duration = options?.durationMs ?? 3000;
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast((current) => (current?.id === id ? null : current));
      }, duration);
    },
    [],
  );

  useEffect(() => {
    if (!store.activeArrangementName && store.tracks.length === 0 && !isPlaying) {
      document.title = "Bar1 — MIDI Idea Studio";
      return;
    }
    const prefix = isPlaying ? "▶ " : "";
    const modeLabel = config.mode_labels[store.settings.key_mode] ?? store.settings.key_mode;
    const label = store.activeArrangementName
      ? `${store.activeArrangementName}${store.isDirty ? "*" : ""}`
      : `${store.settings.key_root} ${modeLabel} · ${store.settings.bpm} BPM`;
    document.title = `${prefix}${label} — Bar1`;
  }, [
    config.mode_labels,
    isPlaying,
    store.activeArrangementName,
    store.isDirty,
    store.settings.bpm,
    store.settings.key_mode,
    store.settings.key_root,
    store.tracks.length,
  ]);

  useEffect(() => {
    if (!trackSignature) {
      if (prevTrackSignatureRef.current) {
        prevTrackSignatureRef.current = "";
        suggestionRequestIdRef.current += 1;
        suggestionAbortRef.current?.abort();
        suggestionAbortRef.current = null;
        setIsSuggestingIdeas(false);
        setQuickIdeas(QUICK_IDEAS);
      }
      return;
    }

    prevTrackSignatureRef.current = trackSignature;
    if (!suggestionsEnabled) {
      return;
    }

    const { settings, tracks } = latestLoopRef.current;
    startSuggestionFetch({
      settings,
      existing_tracks: tracks,
    });

    return () => {
      suggestionRequestIdRef.current += 1;
      suggestionAbortRef.current?.abort();
      suggestionAbortRef.current = null;
    };
  }, [trackSignature, suggestionsEnabled, startSuggestionFetch]);

  const handleRefreshIdeas = useCallback(() => {
    startSuggestionFetch({
      settings: store.settings,
      existing_tracks: store.tracks,
      exclude_labels: quickIdeas.map((item) => item.label),
    });
  }, [quickIdeas, startSuggestionFetch, store.settings, store.tracks]);

  const masterBars = useMemo(
    () => getMasterBars(store.tracks, store.settings.bars),
    [store.tracks, store.settings.bars],
  );
  const hasVisibleChords = useMemo(
    () => hasAnyVisibleChord(store.settings.chords, masterBars),
    [masterBars, store.settings.chords],
  );
  const chordGenreLabel = useMemo(() => {
    const genreId =
      store.settings.genre === "auto"
        ? (chordLibrary?.genre_used ?? null)
        : store.settings.genre;
    if (!genreId) {
      return "Auto";
    }
    return config.genres.find((item) => item.id === genreId)?.label ?? genreId;
  }, [chordLibrary?.genre_used, config.genres, store.settings.genre]);
  const chordGenreInferred =
    store.settings.genre === "auto" ? (chordLibrary?.genre_inferred ?? true) : false;
  const chordKeyLabel = useMemo(() => {
    const modeLabel = config.mode_labels[store.settings.key_mode] ?? store.settings.key_mode;
    return `${store.settings.key_root} ${modeLabel}`;
  }, [config.mode_labels, store.settings.key_mode, store.settings.key_root]);
  const chordLibraryQueryKey = `${store.settings.genre}|${store.settings.key_root}|${store.settings.key_mode}|${masterBars}|${Math.round(store.settings.bpm)}`;
  const isLoadingChordLibrary = chordDrawerOpen && chordLibraryResolvedKey !== chordLibraryQueryKey;

  const visibleLockedChordBars = useMemo(() => {
    if (lockedChordBars.size === 0) {
      return lockedChordBars;
    }
    let needsPrune = false;
    for (const idx of lockedChordBars) {
      if (idx < 0 || idx >= masterBars) {
        needsPrune = true;
        break;
      }
    }
    if (!needsPrune) {
      return lockedChordBars;
    }
    const next = new Set<number>();
    for (const idx of lockedChordBars) {
      if (idx >= 0 && idx < masterBars) {
        next.add(idx);
      }
    }
    return next;
  }, [lockedChordBars, masterBars]);

  const visibleAlternativesBarIndex =
    alternativesBarIndex !== null && alternativesBarIndex < masterBars
      ? alternativesBarIndex
      : null;

  const handleCloseBarAlternatives = useCallback(() => {
    alternativesRequestIdRef.current += 1;
    alternativesAbortRef.current?.abort();
    alternativesAbortRef.current = null;
    setAlternativesBarIndex(null);
    setBarAlternatives([]);
    setIsLoadingAlternatives(false);
  }, []);

  const pruneChordBarStateForBars = useCallback(
    (nextBars: LoopBars) => {
      setLockedChordBars((prev) => {
        let changed = false;
        const next = new Set<number>();
        for (const idx of prev) {
          if (idx >= 0 && idx < nextBars) {
            next.add(idx);
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      if (alternativesBarIndex !== null && alternativesBarIndex >= nextBars) {
        handleCloseBarAlternatives();
      }
    },
    [alternativesBarIndex, handleCloseBarAlternatives],
  );

  const resetChordUiState = useCallback(
    (options?: { resetSpice?: boolean }) => {
      setLockedChordBars(new Set());
      setActiveChordMeta(null);
      setChordsDirtyForSync(false);
      handleCloseBarAlternatives();
      if (options?.resetSpice) {
        setChordSpice("lush");
        setChordVariation(0);
      }
    },
    [handleCloseBarAlternatives],
  );

  const getActiveLockedBars = useCallback(
    () => Array.from(visibleLockedChordBars).sort((a, b) => a - b),
    [visibleLockedChordBars],
  );

  useEffect(() => {
    if (!chordDrawerOpen) {
      return;
    }

    chordLibraryAbortRef.current?.abort();
    const controller = new AbortController();
    chordLibraryAbortRef.current = controller;
    const requestId = ++chordLibraryRequestIdRef.current;
    const queryKey = chordLibraryQueryKey;

    void fetchChordLibrary(
      {
        genre: store.settings.genre,
        key_root: store.settings.key_root,
        key_mode: store.settings.key_mode,
        bars: masterBars,
        bpm: Math.round(store.settings.bpm),
      },
      controller.signal,
    )
      .then((response) => {
        if (chordLibraryRequestIdRef.current !== requestId) {
          return;
        }
        setChordLibrary(response);
        setChordLibraryResolvedKey(queryKey);
      })
      .catch((err: unknown) => {
        if (chordLibraryRequestIdRef.current !== requestId || isAbortError(err, controller.signal)) {
          return;
        }
        setChordLibraryResolvedKey(queryKey);
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to load chord library.",
        );
      })
      .finally(() => {
        if (chordLibraryAbortRef.current === controller) {
          chordLibraryAbortRef.current = null;
        }
      });

    return () => {
      chordLibraryRequestIdRef.current += 1;
      controller.abort();
      if (chordLibraryAbortRef.current === controller) {
        chordLibraryAbortRef.current = null;
      }
    };
  }, [
    chordDrawerOpen,
    chordLibraryQueryKey,
    store.settings.genre,
    store.settings.key_root,
    store.settings.key_mode,
    masterBars,
    store.settings.bpm,
  ]);

  const stopChordPreview = useCallback(() => {
    chordPreviewRequestIdRef.current += 1;
    if (isPreviewingChordsRef.current) {
      isPreviewingChordsRef.current = false;
      engineRef.current?.stopPreview();
    }
    setIsPreviewingChords(false);
    setPreviewChordBarIndex(null);
    setPreviewingProgressionKey(null);
  }, []);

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
  const editingTrackIndex = useMemo(
    () => (editingTrackId ? store.tracks.findIndex((track) => track.id === editingTrackId) : -1),
    [editingTrackId, store.tracks],
  );
  const editingTrack = editingTrackIndex >= 0 ? store.tracks[editingTrackIndex]! : null;

  const handlePlay = useCallback(async () => {
    if (isPlaying || (store.tracks.length === 0 && !store.drumsEnabled)) {
      return;
    }
    stopChordPreview();
    const engine = getEngine();
    try {
      setErrorMessage(null);
      await engine.start();
      setIsPlaying(true);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Audio playback failed.");
      setIsPlaying(false);
    }
  }, [getEngine, isPlaying, stopChordPreview, store.drumsEnabled, store.tracks.length]);

  const handleStop = useCallback(() => {
    getEngine().stop();
    setIsPlaying(false);
    setCurrentBeat(0);
  }, [getEngine]);

  const handleToggleChordPreview = useCallback(async () => {
    if (isPreviewingChords) {
      stopChordPreview();
      return;
    }
    if (isPlaying) {
      handleStop();
    }
    const requestId = ++chordPreviewRequestIdRef.current;
    setErrorMessage(null);
    isPreviewingChordsRef.current = true;
    setIsPreviewingChords(true);
    setPreviewChordBarIndex(null);

    try {
      const started = await getEngine().previewChords(store.settings.chords, {
        bars: masterBars,
        bpm: store.settings.bpm,
        onBarChange: (barIndex) => {
          if (chordPreviewRequestIdRef.current !== requestId) {
            return;
          }
          setPreviewChordBarIndex(barIndex);
        },
        onComplete: () => {
          if (chordPreviewRequestIdRef.current !== requestId) {
            return;
          }
          isPreviewingChordsRef.current = false;
          setIsPreviewingChords(false);
          setPreviewChordBarIndex(null);
        },
      });
      if (chordPreviewRequestIdRef.current !== requestId) {
        return;
      }
      if (!started) {
        isPreviewingChordsRef.current = false;
        setIsPreviewingChords(false);
        setPreviewChordBarIndex(null);
        if (hasVisibleChords) {
          setErrorMessage("Could not parse any chord symbols to preview.");
        }
      }
    } catch (err: unknown) {
      if (chordPreviewRequestIdRef.current !== requestId) {
        return;
      }
      isPreviewingChordsRef.current = false;
      setIsPreviewingChords(false);
      setPreviewChordBarIndex(null);
      setErrorMessage(err instanceof Error ? err.message : "Chord preview failed.");
    }
  }, [
    getEngine,
    handleStop,
    hasVisibleChords,
    isPlaying,
    isPreviewingChords,
    masterBars,
    stopChordPreview,
    store.settings.bpm,
    store.settings.chords,
  ]);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      handleStop();
    } else {
      void handlePlay();
    }
  }, [handlePlay, handleStop, isPlaying]);

  const handleSeekToBeat = useCallback(
    (beat: number) => {
      if (store.tracks.length === 0 && !store.drumsEnabled) {
        return;
      }
      if (isPlaying) {
        getEngine().seekToBeat(beat);
        setCurrentBeat(beat);
        return;
      }
      stopChordPreview();
      setErrorMessage(null);
      void getEngine()
        .start(beat)
        .then(() => {
          setIsPlaying(true);
          setCurrentBeat(beat);
        })
        .catch((err: unknown) => {
          setErrorMessage(err instanceof Error ? err.message : "Audio playback failed.");
          setIsPlaying(false);
        });
    },
    [getEngine, isPlaying, stopChordPreview, store.drumsEnabled, store.tracks.length],
  );

  const runStarterGroove = useCallback(
    async (
      targetSettings: LoopSettings,
      mode: "genre_switch" | "regenerate",
      genreLabel?: string,
    ) => {
      if (targetSettings.genre === "auto") {
        return;
      }

      const currentTracks = latestLoopRef.current.tracks;
      const hasUserTracks = currentTracks.some((track) => !track.is_starter);
      if (mode === "genre_switch" && hasUserTracks) {
        starterRequestIdRef.current += 1;
        starterAbortRef.current?.abort();
        starterAbortRef.current = null;
        setIsGeneratingStarter(false);
        const label = genreLabel ?? targetSettings.genre;
        showToast(`Kept your custom tracks — click ↻ to load ${label} starter`);
        return;
      }

      const keepExistingChords =
        mode === "regenerate" &&
        hasUserTracks &&
        hasAnyVisibleChord(targetSettings.chords, targetSettings.bars);

      const currentVar =
        mode === "genre_switch"
          ? 0
          : (starterVariationByGenreRef.current[targetSettings.genre] ??
            (currentTracks.some((track) => track.is_starter) ? 1 : 0));
      starterVariationByGenreRef.current[targetSettings.genre] = currentVar + 1;

      starterAbortRef.current?.abort();
      const controller = new AbortController();
      starterAbortRef.current = controller;
      const requestId = ++starterRequestIdRef.current;
      setIsGeneratingStarter(true);
      setErrorMessage(null);

      try {
        const response = await generateStarterGroove(
          {
            settings: targetSettings,
            variation: currentVar,
            keep_existing_chords: keepExistingChords,
          },
          controller.signal,
        );
        if (starterRequestIdRef.current !== requestId) {
          return;
        }
        const replacedStarterIds = new Set(
          latestLoopRef.current.tracks.filter((t) => t.is_starter).map((t) => t.id),
        );
        if (replacedStarterIds.size > 0) {
          setSelectedTrackId((current) => (current && replacedStarterIds.has(current) ? null : current));
          setEditingTrackId((current) => (current && replacedStarterIds.has(current) ? null : current));
        }
        stopChordPreview();
        store.applyStarterGroove({
          tracks: response.tracks,
          chords: keepExistingChords ? undefined : response.chords,
          drumVariation: response.drum_variation,
          enableDrums: true,
        });
        if (!keepExistingChords) {
          setActiveChordMeta({
            title: response.chord_title ?? null,
            feeling: response.chord_feeling ?? null,
            progressionId: response.progression_id ?? null,
            romanNumerals: response.roman_numerals ?? [],
          });
          setChordsDirtyForSync(false);
        }
      } catch (err: unknown) {
        if (starterRequestIdRef.current !== requestId || isAbortError(err, controller.signal)) {
          return;
        }
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to generate genre starter groove.",
        );
      } finally {
        if (starterRequestIdRef.current === requestId) {
          setIsGeneratingStarter(false);
          if (starterAbortRef.current === controller) {
            starterAbortRef.current = null;
          }
        }
      }
    },
    [showToast, stopChordPreview, store],
  );

  const handleSelectGenre = (genreId: string) => {
    const match = config.genres.find((item) => item.id === genreId);
    if (!match) {
      starterRequestIdRef.current += 1;
      starterAbortRef.current?.abort();
      starterAbortRef.current = null;
      setIsGeneratingStarter(false);
      store.updateSettings({ genre: genreId });
      return;
    }
    const hasUserTracks = latestLoopRef.current.tracks.some((track) => !track.is_starter);
    const shouldRandomizeKey = store.autoGrooveEnabled && !store.keyLocked && !hasUserTracks;
    const pickedKey = shouldRandomizeKey
      ? pickRandomGenreKey(
          config.key_roots,
          match.recommended_modes,
          store.settings.key_root,
          store.settings.key_mode,
        )
      : {};
    const patch: Partial<LoopSettings> = {
      genre: genreId,
      bpm: match.default_bpm,
      swing: match.default_swing,
      swing_grid: match.default_swing_grid,
      humanize: match.default_humanize,
      ...pickedKey,
    };
    store.updateSettings(patch);
    if (store.autoGrooveEnabled) {
      const nextSettings: LoopSettings = { ...store.settings, ...patch };
      void runStarterGroove(nextSettings, "genre_switch", match.label);
    }
  };

  const handleRegenerateStarter = useCallback(() => {
    const match = config.genres.find((item) => item.id === store.settings.genre);
    const hasUserTracks = latestLoopRef.current.tracks.some((track) => !track.is_starter);
    let targetSettings = store.settings;
    if (match && !store.keyLocked && !hasUserTracks) {
      const pickedKey = pickRandomGenreKey(
        config.key_roots,
        match.recommended_modes,
        store.settings.key_root,
        store.settings.key_mode,
      );
      store.updateSettings(pickedKey);
      targetSettings = { ...store.settings, ...pickedKey };
    }
    void runStarterGroove(targetSettings, "regenerate", match?.label);
  }, [config.genres, config.key_roots, runStarterGroove, store]);

  const handleSelectTrack = useCallback((trackId: string) => {
    setSelectedTrackId((current) => (current === trackId ? null : trackId));
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedTrackId(null);
  }, []);

  const handleOpenPianoRoll = useCallback(
    (trackId: string) => {
      if (editingTrackId === null) {
        setPianoRollExpanded(true);
      }
      setEditingTrackId(trackId);
      setSelectedTrackId(trackId);
    },
    [editingTrackId],
  );

  const handleClosePianoRoll = useCallback(() => {
    setEditingTrackId(null);
    setSelectedTrackId(null);
  }, []);

  const handlePreviewNote = useCallback(
    (instrumentId: string, midi: number, velocity?: number) => {
      void getEngine().previewNote(instrumentId, midi, velocity);
    },
    [getEngine],
  );

  const applyChordChart = useCallback(
    (
      nextChords: string[],
      options: {
        meta: ActiveChordMeta | null;
        markDirty: boolean;
      },
    ) => {
      stopChordPreview();
      handleCloseBarAlternatives();
      store.setChords(nextChords);
      setActiveChordMeta(options.meta);
      if (options.markDirty) {
        if (store.tracks.length > 0 && hasAnyVisibleChord(nextChords, masterBars)) {
          setChordsDirtyForSync(true);
        }
      } else {
        setChordsDirtyForSync(false);
      }
    },
    [handleCloseBarAlternatives, masterBars, stopChordPreview, store],
  );

  const handleClearChords = useCallback(() => {
    stopChordPreview();
    store.setChords([]);
    resetChordUiState();
  }, [resetChordUiState, stopChordPreview, store]);

  const handleUpdateChordBar = useCallback(
    (barIndex: number, symbol: string) => {
      const nextChords = Array.from({ length: masterBars }, (_, idx) =>
        idx === barIndex ? symbol : (store.settings.chords[idx] ?? ""),
      );
      if (!hasAnyVisibleChord(nextChords, masterBars)) {
        stopChordPreview();
        setChordsDirtyForSync(false);
      } else if (store.tracks.length > 0) {
        setChordsDirtyForSync(true);
      }
      setActiveChordMeta(null);
      store.updateChordBar(barIndex, symbol);
    },
    [masterBars, stopChordPreview, store],
  );

  const handleToggleChordLock = useCallback(
    (barIndex: number) => {
      if (barIndex < 0 || barIndex >= masterBars) {
        return;
      }
      setLockedChordBars((prev) => {
        const next = new Set(prev);
        if (next.has(barIndex)) {
          next.delete(barIndex);
        } else {
          next.add(barIndex);
        }
        return next;
      });
    },
    [masterBars],
  );

  const handleOpenBarAlternatives = useCallback(
    (barIndex: number) => {
      if (barIndex < 0 || barIndex >= masterBars) {
        return;
      }
      if (alternativesBarIndex === barIndex) {
        handleCloseBarAlternatives();
        return;
      }
      alternativesAbortRef.current?.abort();
      const controller = new AbortController();
      alternativesAbortRef.current = controller;
      const requestId = ++alternativesRequestIdRef.current;
      setAlternativesBarIndex(barIndex);
      setBarAlternatives([]);
      setIsLoadingAlternatives(true);

      const paddedChords = Array.from(
        { length: masterBars },
        (_, idx) => store.settings.chords[idx] ?? "",
      );

      void fetchChordAlternatives(
        {
          genre: store.settings.genre,
          key_root: store.settings.key_root,
          key_mode: store.settings.key_mode,
          bars: masterBars,
          bpm: Math.round(store.settings.bpm),
          spice: chordSpice,
          chords: paddedChords,
          bar_index: barIndex,
        },
        controller.signal,
      )
        .then((response) => {
          if (alternativesRequestIdRef.current !== requestId) {
            return;
          }
          setBarAlternatives(response.alternatives);
        })
        .catch((err: unknown) => {
          if (
            alternativesRequestIdRef.current !== requestId ||
            isAbortError(err, controller.signal)
          ) {
            return;
          }
          setErrorMessage(
            err instanceof Error ? err.message : "Failed to load chord alternatives.",
          );
        })
        .finally(() => {
          if (alternativesRequestIdRef.current !== requestId) {
            return;
          }
          setIsLoadingAlternatives(false);
          if (alternativesAbortRef.current === controller) {
            alternativesAbortRef.current = null;
          }
        });
    },
    [
      alternativesBarIndex,
      chordSpice,
      handleCloseBarAlternatives,
      masterBars,
      store.settings.bpm,
      store.settings.chords,
      store.settings.genre,
      store.settings.key_mode,
      store.settings.key_root,
    ],
  );

  const handlePreviewSingleChord = useCallback(
    (symbol: string) => {
      stopChordPreview();
      void getEngine()
        .previewSingleChord(symbol)
        .catch((err: unknown) => {
          setErrorMessage(err instanceof Error ? err.message : "Chord preview failed.");
        });
    },
    [getEngine, stopChordPreview],
  );

  const handleSelectAlternative = useCallback(
    (barIndex: number, symbol: string) => {
      handleCloseBarAlternatives();
      stopChordPreview();
      handleUpdateChordBar(barIndex, symbol);
    },
    [handleCloseBarAlternatives, handleUpdateChordBar, stopChordPreview],
  );

  const handlePreviewProgression = useCallback(
    async (chords: string[]) => {
      const key = getProgressionPreviewKey(chords);
      if (previewingProgressionKey === key) {
        stopChordPreview();
        return;
      }
      if (isPlaying) {
        handleStop();
      }
      stopChordPreview();
      const requestId = ++chordPreviewRequestIdRef.current;
      setErrorMessage(null);
      isPreviewingChordsRef.current = true;
      setPreviewingProgressionKey(key);

      try {
        const started = await getEngine().previewChords(chords, {
          bars: masterBars,
          bpm: Math.round(store.settings.bpm),
          onComplete: () => {
            if (chordPreviewRequestIdRef.current !== requestId) {
              return;
            }
            isPreviewingChordsRef.current = false;
            setPreviewingProgressionKey(null);
          },
        });
        if (chordPreviewRequestIdRef.current === requestId && !started) {
          isPreviewingChordsRef.current = false;
          setPreviewingProgressionKey(null);
        }
      } catch (err: unknown) {
        if (chordPreviewRequestIdRef.current === requestId) {
          isPreviewingChordsRef.current = false;
          setPreviewingProgressionKey(null);
          setErrorMessage(err instanceof Error ? err.message : "Chord preview failed.");
        }
      }
    },
    [
      getEngine,
      handleStop,
      isPlaying,
      masterBars,
      previewingProgressionKey,
      stopChordPreview,
      store.settings.bpm,
    ],
  );

  const handleToggleChordDrawer = useCallback(() => {
    if (chordDrawerOpen) {
      chordLibraryRequestIdRef.current += 1;
      chordLibraryAbortRef.current?.abort();
      chordLibraryAbortRef.current = null;
      setChordDrawerOpen(false);
    } else {
      setChordLibraryResolvedKey(null);
      setChordDrawerOpen(true);
    }
  }, [chordDrawerOpen]);

  const handleUpdateSettings = useCallback(
    (patch: Partial<LoopSettings>) => {
      if (patch.bars !== undefined) {
        const nextBars = getMasterBars(store.tracks, patch.bars);
        if (nextBars !== masterBars) {
          stopChordPreview();
          pruneChordBarStateForBars(nextBars);
        }
      }
      if (patch.key_root !== undefined || patch.key_mode !== undefined) {
        store.setKeyLocked(true);
      }
      store.updateSettings(patch);
    },
    [masterBars, pruneChordBarStateForBars, stopChordPreview, store],
  );

  const handleSuggestChords = async () => {
    setErrorMessage(null);
    setIsSuggestingChords(true);
    try {
      const result = await suggestChords({
        genre: store.settings.genre,
        key_root: store.settings.key_root,
        key_mode: store.settings.key_mode,
        bars: masterBars,
        bpm: Math.round(store.settings.bpm),
        variation: chordVariation,
        spice: chordSpice,
        current_chords: store.settings.chords.slice(0, masterBars),
        locked_bars: getActiveLockedBars(),
      });
      const hasMeta =
        Boolean(result.title) ||
        Boolean(result.progression_id) ||
        Boolean(result.feeling) ||
        Boolean(result.roman_numerals && result.roman_numerals.length > 0);
      applyChordChart(result.chords, {
        meta: hasMeta
          ? {
              title: result.title ?? null,
              feeling: result.feeling ?? null,
              progressionId: result.progression_id ?? null,
              romanNumerals: result.roman_numerals ?? [],
            }
          : null,
        markDirty: true,
      });
      setChordVariation((prev) => prev + 1);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to suggest chords.");
    } finally {
      setIsSuggestingChords(false);
    }
  };

  const handleApplyProgression = useCallback(
    (item: ChordProgressionItem) => {
      const activeLocks = new Set(getActiveLockedBars());
      const nextChords = Array.from({ length: masterBars }, (_, idx) =>
        activeLocks.has(idx) ? (store.settings.chords[idx] ?? "") : (item.chords[idx] ?? ""),
      );
      setChordSpice(item.spice);
      applyChordChart(nextChords, {
        meta: {
          title: item.title,
          feeling: item.feeling,
          progressionId: item.id,
          romanNumerals: item.roman_numerals,
        },
        markDirty: true,
      });
    },
    [applyChordChart, getActiveLockedBars, masterBars, store.settings.chords],
  );

  const handleRespiceChords = async () => {
    if (isTransformingChords || !hasVisibleChords) {
      return;
    }
    setErrorMessage(null);
    setIsTransformingChords(true);
    try {
      const result = await transformChords({
        genre: store.settings.genre,
        key_root: store.settings.key_root,
        key_mode: store.settings.key_mode,
        bars: masterBars,
        bpm: Math.round(store.settings.bpm),
        chords: store.settings.chords.slice(0, masterBars),
        locked_bars: getActiveLockedBars(),
        spice: chordSpice,
      });
      applyChordChart(result.chords, { meta: null, markDirty: true });
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to re-spice chords.");
    } finally {
      setIsTransformingChords(false);
    }
  };

  const handleAssistChords = async (prompt: string, forceLlm: boolean) => {
    if (isAssistingChords) {
      return;
    }
    setErrorMessage(null);
    setIsAssistingChords(true);
    try {
      const result = await assistChords({
        settings: {
          ...store.settings,
          bars: masterBars,
        },
        prompt,
        spice: chordSpice,
        locked_bars: getActiveLockedBars(),
        existing_tracks: store.tracks,
        force_llm: forceLlm,
      });
      applyChordChart(result.chords, {
        meta: {
          title: result.title || null,
          feeling: result.feeling || null,
          progressionId: result.progression_id,
          romanNumerals: result.roman_numerals ?? [],
        },
        markDirty: true,
      });
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to assist chords.");
    } finally {
      setIsAssistingChords(false);
    }
  };

  const handleDetectChords = async () => {
    if (isDetectingChords || store.tracks.length === 0) {
      return;
    }
    setErrorMessage(null);
    setIsDetectingChords(true);
    try {
      const result = await detectChords({
        settings: {
          ...store.settings,
          bars: masterBars,
        },
        existing_tracks: store.tracks,
      });
      applyChordChart(result.chords, { meta: null, markDirty: false });
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to detect chords.");
    } finally {
      setIsDetectingChords(false);
    }
  };

  const handleResyncTracks = async (mode: ResyncMode) => {
    if (isResyncingTracks || store.tracks.length === 0) {
      return;
    }
    setErrorMessage(null);
    setIsResyncingTracks(true);
    try {
      const response = await resyncTracks({
        settings: {
          ...store.settings,
          bars: masterBars,
        },
        tracks: store.tracks,
        mode,
        reference_id: store.selectedReferenceId,
      });
      const syncedSet = new Set(response.synced_track_ids);
      const tracksToReplace =
        syncedSet.size > 0
          ? response.tracks.filter((track) => syncedSet.has(track.id))
          : response.skipped_track_ids.length === 0 && response.failed_track_ids.length === 0
            ? response.tracks
            : [];
      if (tracksToReplace.length > 0) {
        store.replaceTracksWithUndo(tracksToReplace);
        showToast(
          `Re-synced ${tracksToReplace.length} ${tracksToReplace.length === 1 ? "track" : "tracks"}`,
        );
      }
      if (response.warnings.length > 0) {
        setErrorMessage(response.warnings.join(" "));
      }
      if (response.failed_track_ids.length === 0) {
        setChordsDirtyForSync(false);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to re-sync tracks.");
    } finally {
      setIsResyncingTracks(false);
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

  const handleGenerateTrack = async (
    instrumentId: string | null,
    prompt: string,
  ): Promise<boolean> => {
    if (isGenerating || isComposingInstant) {
      return false;
    }
    setErrorMessage(null);
    setIsGenerating(true);
    try {
      const response = await generateTrack({
        settings: store.settings,
        prompt,
        instrument_id: instrumentId,
        existing_tracks: store.tracks,
        reference_id: store.selectedReferenceId,
      });
      store.addTrack(response.track);
      return true;
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to generate part.");
      return false;
    } finally {
      setIsGenerating(false);
    }
  };

  const handleComposeInstant = async (role: SymbolicRole, instrumentId: string | null) => {
    if (isGenerating || isComposingInstant) {
      return;
    }
    setErrorMessage(null);
    setIsComposingInstant(true);
    const variation = instantVariationByRole[role];
    try {
      const response = await composeTrack({
        settings: store.settings,
        role,
        instrument_id: instrumentId,
        existing_tracks: store.tracks,
        variation,
      });
      store.addTrack(response.track);
      if (response.chords_auto_generated) {
        stopChordPreview();
        store.setChords(response.chords_used);
      }
      setInstantVariationByRole((prev) => ({
        ...prev,
        [role]: prev[role] + 1,
      }));
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to compose instant part.");
    } finally {
      setIsComposingInstant(false);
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
        reference_id: store.selectedReferenceId,
      });
      store.updateTrackWithUndo(response.track);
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
    const lockedCount = (track.locked_bars ?? []).filter(
      (bar) => bar >= 0 && bar < track.bars,
    ).length;
    if (
      lockedCount >= track.bars ||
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
      if (lockedCount > 0) {
        const response = await regenerateUnlockedTracks({
          settings: { ...store.settings, bars: track.bars },
          tracks: store.tracks,
          target_track_ids: [track.id],
          variation: regenVariationRef.current++,
          reference_id: store.selectedReferenceId,
        });
        const updatedTrack = response.tracks.find((item) => item.id === track.id);
        if (updatedTrack) {
          store.replaceTrackContentWithUndo(track.id, updatedTrack);
        }
        if (response.warnings.length > 0) {
          setErrorMessage(response.warnings.join(" "));
        }
      } else {
        const response = await generateTrack({
          settings: { ...store.settings, bars: track.bars },
          prompt,
          instrument_id: track.instrument_id,
          existing_tracks: otherTracks,
          reference_id: store.selectedReferenceId,
        });
        if (response.track.bars > masterBars) {
          stopChordPreview();
        }
        store.replaceTrackContentWithUndo(track.id, response.track);
      }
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

  const handleRegenerateUnlocked = async (): Promise<void> => {
    if (isRegeneratingUnlocked || isResyncingTracks || store.tracks.length === 0) {
      return;
    }
    const targetIds = store.tracks
      .filter(
        (t) =>
          (t.locked_bars ?? []).filter((bar) => bar >= 0 && bar < t.bars).length < t.bars,
      )
      .map((t) => t.id);
    if (targetIds.length === 0) {
      return;
    }
    setErrorMessage(null);
    setIsRegeneratingUnlocked(true);
    setRegeneratingTrackIds((current) => {
      const next = new Set(current);
      for (const id of targetIds) {
        next.add(id);
      }
      return next;
    });
    try {
      const response = await regenerateUnlockedTracks({
        settings: { ...store.settings, bars: masterBars },
        tracks: store.tracks,
        variation: regenVariationRef.current++,
        reference_id: store.selectedReferenceId,
      });
      const regenSet = new Set(response.regenerated_track_ids);
      const tracksToReplace = response.tracks.filter((item) => regenSet.has(item.id));
      if (tracksToReplace.length > 0) {
        store.replaceTracksWithUndo(tracksToReplace);
        showToast(
          `Regenerated unlocked bars (${tracksToReplace.length} ${tracksToReplace.length === 1 ? "layer" : "layers"})`,
        );
      }
      if (response.warnings.length > 0) {
        setErrorMessage(response.warnings.join(" "));
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to regenerate unlocked bars.",
      );
    } finally {
      setIsRegeneratingUnlocked(false);
      setRegeneratingTrackIds((current) => {
        const next = new Set(current);
        for (const id of targetIds) {
          next.delete(id);
        }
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
        reference_id: store.selectedReferenceId,
      });
      if (response.track.bars > masterBars) {
        stopChordPreview();
      }
      store.replaceTrackContentWithUndo(track.id, response.track);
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

  const handleUndoTrack = useCallback(
    (trackId: string) => {
      const remaining = store.tracks.map((item) =>
        item.id === trackId && store.undoByTrackId[trackId] ? store.undoByTrackId[trackId] : item,
      );
      const nextBars = getMasterBars(remaining, store.settings.bars);
      if (nextBars !== masterBars) {
        stopChordPreview();
        pruneChordBarStateForBars(nextBars);
      }
      store.undoTrack(trackId);
    },
    [masterBars, pruneChordBarStateForBars, stopChordPreview, store],
  );

  const handleDuplicateTrack = useCallback(
    (trackId: string) => {
      const copy = store.duplicateTrack(trackId);
      if (copy) {
        showToast(`Duplicated ${copy.name}`);
      }
    },
    [showToast, store],
  );

  const handleDeleteTrack = (trackId: string) => {
    const deletedIndex = store.tracks.findIndex((item) => item.id === trackId);
    const deletedTrack = deletedIndex >= 0 ? store.tracks[deletedIndex]! : null;
    const remaining = store.tracks.filter((item) => item.id !== trackId);
    const nextBars = getMasterBars(remaining, store.settings.bars);
    if (nextBars !== masterBars) {
      stopChordPreview();
      pruneChordBarStateForBars(nextBars);
    }
    store.deleteTrack(trackId);
    setSelectedTrackId((current) => (current === trackId ? null : current));
    setEditingTrackId((current) => (current === trackId ? null : current));
    if (remaining.length === 0) {
      setChordsDirtyForSync(false);
    }
    if (store.tracks.length === 1 && !store.drumsEnabled && isPlaying) {
      engineRef.current?.stop();
      setIsPlaying(false);
      setCurrentBeat(0);
    }
    if (deletedTrack) {
      showToast(`Removed ${deletedTrack.name}`, {
        actionLabel: "Undo",
        durationMs: 5000,
        onAction: () => store.restoreTrack(deletedTrack, deletedIndex),
      });
    }
  };

  const handleExportFullMidi = async () => {
    setErrorMessage(null);
    try {
      await downloadLoopMidi(store.settings, store.tracks);
      showToast("Exported full loop MIDI");
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to export MIDI.");
    }
  };

  const handleExportTrackMidi = async (track: TrackData) => {
    setErrorMessage(null);
    try {
      await downloadTrackMidi(store.settings, track);
      showToast(`Exported ${track.name} MIDI`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to export track MIDI.");
    }
  };

  const handleResetLoop = useCallback(() => {
    starterRequestIdRef.current += 1;
    starterAbortRef.current?.abort();
    starterAbortRef.current = null;
    setIsGeneratingStarter(false);
    starterVariationByGenreRef.current = {};
    stopChordPreview();
    engineRef.current?.stop();
    setIsPlaying(false);
    setCurrentBeat(0);
    setErrorMessage(null);
    setSelectedTrackId(null);
    setEditingTrackId(null);
    setInstantVariationByRole(INITIAL_INSTANT_VARIATIONS);
    resetChordUiState({ resetSpice: true });
    store.resetLoop();
  }, [resetChordUiState, stopChordPreview, store]);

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
        drums_enabled: store.drumsEnabled,
        drum_variation: store.drumVariation,
        drum_volume: store.drumVolume,
      });
      upsertArrangementSummary(toArrangementSummary(updated));
      store.markArrangementSaved(updated.id, updated.name);
      showToast(`Saved "${updated.name}"`);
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
        drums_enabled: store.drumsEnabled,
        drum_variation: store.drumVariation,
        drum_volume: store.drumVolume,
      });
      upsertArrangementSummary(toArrangementSummary(saved));
      store.markArrangementSaved(saved.id, saved.name);
      setDialogMode("closed");
      showToast(`Saved "${saved.name}"`);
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
      starterRequestIdRef.current += 1;
      starterAbortRef.current?.abort();
      starterAbortRef.current = null;
      setIsGeneratingStarter(false);
      stopChordPreview();
      engineRef.current?.stop();
      setIsPlaying(false);
      setCurrentBeat(0);
      setSelectedTrackId(null);
      setEditingTrackId(null);
      setErrorMessage(null);
      setInstantVariationByRole(INITIAL_INSTANT_VARIATIONS);
      resetChordUiState({ resetSpice: true });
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

  useLayoutEffect(() => {
    const isSpace = (event: KeyboardEvent) => event.code === "Space" || event.key === " ";

    keyDownHandlerRef.current = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const keyLower = event.key.toLowerCase();

      if (mod && keyLower === "s") {
        event.preventDefault();
        if (
          dialogMode === "closed" &&
          !shortcutsOpen &&
          store.tracks.length > 0 &&
          !isSavingArrangement
        ) {
          void handleToolbarSave();
        }
        return;
      }

      if (dialogMode !== "closed" || shortcutsOpen) {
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

      if (isSpace(event)) {
        if (store.tracks.length === 0 && !store.drumsEnabled && !isPlaying) {
          return;
        }
        spaceHandledRef.current = true;
        event.preventDefault();
        handleTogglePlay();
        return;
      }

      if (event.key === "?" && !mod && !event.altKey) {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      if (event.key === "Escape") {
        if (editingTrackId || alternativesBarIndex !== null) {
          return;
        }
        if (chordDrawerOpen) {
          handleToggleChordDrawer();
        } else if (selectedTrackId !== null) {
          handleClearSelection();
        }
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey) {
        if (keyLower === "d") {
          event.preventDefault();
          store.setDrumsEnabled(!store.drumsEnabled);
          return;
        }
        if (keyLower === "m" && selectedTrackId && !editingTrackId) {
          event.preventDefault();
          store.toggleMute(selectedTrackId);
          return;
        }
        if (keyLower === "s" && selectedTrackId && !editingTrackId) {
          event.preventDefault();
          store.toggleSolo(selectedTrackId);
          return;
        }
      }

      if (
        mod &&
        !event.shiftKey &&
        keyLower === "z" &&
        !editingTrackId &&
        selectedTrackId &&
        store.undoByTrackId[selectedTrackId]
      ) {
        event.preventDefault();
        handleUndoTrack(selectedTrackId);
      }
    };
  });

  useEffect(() => {
    const isSpace = (event: KeyboardEvent) => event.code === "Space" || event.key === " ";

    const handleKeyDown = (event: KeyboardEvent) => {
      keyDownHandlerRef.current(event);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (!isSpace(event) || !spaceHandledRef.current) {
        return;
      }
      spaceHandledRef.current = false;
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "BUTTON") {
        event.preventDefault();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("keyup", handleKeyUp);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("keyup", handleKeyUp);
    };
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--mc-shell)] text-[#e8e8e8]">
      <Toolbar
        settings={store.settings}
        displayBars={masterBars}
        keyRoots={config.key_roots}
        keyModes={config.key_modes}
        modeLabels={config.mode_labels}
        genres={config.genres}
        isPlaying={isPlaying}
        isLoadingAudio={isLoadingAudio}
        currentBeat={currentBeat}
        drumsEnabled={store.drumsEnabled}
        drumVariation={store.drumVariation}
        drumVolume={store.drumVolume}
        autoGrooveEnabled={store.autoGrooveEnabled}
        keyLocked={store.keyLocked}
        isGeneratingStarter={isGeneratingStarter}
        hasTracks={store.tracks.length > 0}
        activeArrangementName={store.activeArrangementName}
        isDirty={store.isDirty}
        savedCount={arrangements.length}
        isSaving={isSavingArrangement}
        onTogglePlay={handleTogglePlay}
        onUpdateSettings={handleUpdateSettings}
        onSelectGenre={handleSelectGenre}
        onToggleDrums={() => store.setDrumsEnabled(!store.drumsEnabled)}
        onChangeDrumVariation={store.setDrumVariation}
        onChangeDrumVolume={store.setDrumVolume}
        onToggleAutoGroove={() => store.setAutoGrooveEnabled(!store.autoGrooveEnabled)}
        onToggleKeyLock={() => store.setKeyLocked(!store.keyLocked)}
        onRegenerateStarter={handleRegenerateStarter}
        onSave={() => void handleToolbarSave()}
        onOpenLibrary={handleOpenLibrary}
        onExportFullMidi={() => void handleExportFullMidi()}
        onConfirmResetLoop={handleResetLoop}
        onOpenShortcuts={() => setShortcutsOpen(true)}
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

      {(() => {
        const channelRackNode = (
          <ChannelRack
            displayBars={masterBars}
            chords={store.settings.chords}
            isSuggesting={isSuggestingChords}
            isPreviewingChords={isPreviewingChords}
            previewChordBarIndex={previewChordBarIndex}
            tracks={store.tracks}
            selectedTrackId={selectedTrackId}
            editingTrackId={editingTrackId}
            undoByTrackId={store.undoByTrackId}
            refiningTrackIds={refiningTrackIds}
            regeneratingTrackIds={regeneratingTrackIds}
            extendingTrackIds={extendingTrackIds}
            isPlaying={isPlaying}
            currentBeat={currentBeat}
            instruments={config.instruments}
            previewingProgressionKey={previewingProgressionKey}
            instrumentById={(id) => instrumentMap.get(id)}
            onUpdateChordBar={handleUpdateChordBar}
            onSuggestChords={() => void handleSuggestChords()}
            onClearChords={handleClearChords}
            onToggleChordPreview={() => void handleToggleChordPreview()}
            onToggleMute={store.toggleMute}
            onToggleSolo={store.toggleSolo}
            onVolumeChange={store.setVolume}
            onShiftOctave={store.shiftTrackOctave}
            onExtend={(track) => void handleExtendTrack(track)}
            onRegenerate={(track) => void handleRegenerateTrack(track)}
            onUndo={handleUndoTrack}
            onDelete={handleDeleteTrack}
            onDownloadMidi={(track) => void handleExportTrackMidi(track)}
            onSelect={handleSelectTrack}
            onEditNotes={handleOpenPianoRoll}
            onChangeInstrument={store.setTrackInstrument}
            onRenameTrack={store.renameTrack}
            onDuplicateTrack={handleDuplicateTrack}
            chordDrawerOpen={chordDrawerOpen}
            chordGenreLabel={chordGenreLabel}
            chordGenreInferred={chordGenreInferred}
            chordKeyLabel={chordKeyLabel}
            chordSpice={chordSpice}
            activeChordMeta={activeChordMeta}
            lockedChordBars={visibleLockedChordBars}
            chordProgressions={chordLibrary?.progressions ?? EMPTY_PROGRESSIONS}
            isLoadingChordLibrary={isLoadingChordLibrary}
            isTransformingChords={isTransformingChords}
            isAssistingChords={isAssistingChords}
            isDetectingChords={isDetectingChords}
            apiKeyConfigured={configLoaded && config.api_key_configured}
            activeAlternativesBarIndex={visibleAlternativesBarIndex}
            barAlternatives={barAlternatives}
            isLoadingAlternatives={isLoadingAlternatives}
            showResyncBanner={chordsDirtyForSync && store.tracks.length > 0}
            isResyncingTracks={isResyncingTracks}
            onToggleChordDrawer={handleToggleChordDrawer}
            onDetectChords={() => void handleDetectChords()}
            onToggleChordLock={handleToggleChordLock}
            onOpenBarAlternatives={handleOpenBarAlternatives}
            onCloseBarAlternatives={handleCloseBarAlternatives}
            onPreviewSingleChord={handlePreviewSingleChord}
            onSelectAlternative={handleSelectAlternative}
            onChangeChordSpice={setChordSpice}
            onRespiceChords={() => void handleRespiceChords()}
            onPreviewProgression={(chords) => void handlePreviewProgression(chords)}
            onApplyProgression={handleApplyProgression}
            onAssistChords={(prompt, forceLlm) => void handleAssistChords(prompt, forceLlm)}
            onResyncTracks={(mode) => void handleResyncTracks(mode)}
            onDismissResyncBanner={() => setChordsDirtyForSync(false)}
            isRegeneratingUnlocked={isRegeneratingUnlocked}
            onToggleTrackBarLock={store.toggleTrackBarLock}
            onToggleAllTracksBarLock={store.toggleAllTracksBarLock}
            onClearAllTrackBarLocks={store.clearAllTrackBarLocks}
            onRegenerateUnlocked={() => void handleRegenerateUnlocked()}
          />
        );

        if (!editingTrack) {
          return (
            <main
              onClick={(event) => {
                if (event.target === event.currentTarget && selectedTrackId !== null) {
                  handleClearSelection();
                }
              }}
              className="min-h-0 flex-1 overflow-y-auto p-1.5"
            >
              {channelRackNode}
            </main>
          );
        }

        const isEditingExtending = extendingTrackIds.has(editingTrack.id);
        const isEditingRegenerating = regeneratingTrackIds.has(editingTrack.id);
        const isEditingBusy =
          refiningTrackIds.has(editingTrack.id) || isEditingRegenerating || isEditingExtending;
        const editingBusyMode = isEditingExtending
          ? "extend"
          : isEditingRegenerating
            ? "regenerate"
            : "refine";

        const pianoRollNode = (
          <PianoRoll
            track={editingTrack}
            tracks={store.tracks}
            trackIndex={editingTrackIndex}
            instrument={instrumentMap.get(editingTrack.instrument_id)}
            instrumentById={(id) => instrumentMap.get(id)}
            keyRoot={store.settings.key_root}
            keyMode={store.settings.key_mode}
            chords={store.settings.chords}
            canUndo={Boolean(store.undoByTrackId[editingTrack.id])}
            isBusy={isEditingBusy}
            busyMode={editingBusyMode}
            isPlaying={isPlaying}
            currentBeat={currentBeat}
            isExpanded={pianoRollExpanded}
            isDialogOpen={dialogMode !== "closed" || shortcutsOpen}
            onCommitNotes={store.updateTrackNotesWithUndo}
            onUndo={handleUndoTrack}
            onPreviewNote={handlePreviewNote}
            onSelectEditTrack={handleOpenPianoRoll}
            onSeekToBeat={handleSeekToBeat}
            onToggleBarLock={store.toggleTrackBarLock}
            onToggleExpanded={() => setPianoRollExpanded((prev) => !prev)}
            onClose={handleClosePianoRoll}
          />
        );

        if (pianoRollExpanded) {
          return (
            <main className="flex min-h-0 flex-1 flex-col overflow-hidden p-1.5">
              {pianoRollNode}
            </main>
          );
        }

        return (
          <main className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden p-1.5">
            <div className="max-h-[42%] shrink-0 overflow-y-auto">{channelRackNode}</div>
            <div className="flex min-h-0 flex-1 flex-col">{pianoRollNode}</div>
          </main>
        );
      })()}

      <ComposerDock
        loopBars={store.settings.bars}
        instruments={config.instruments}
        references={config.references}
        genres={config.genres}
        selectedReferenceId={store.selectedReferenceId}
        selectedTrack={selectedTrack}
        selectedInstrument={selectedInstrument}
        isGenerating={isGenerating}
        isComposingInstant={isComposingInstant}
        isUploadingRef={isUploadingRef}
        isRefiningSelected={isRefiningSelected}
        ideas={quickIdeas}
        isSuggestingIdeas={isSuggestingIdeas}
        onRefreshIdeas={handleRefreshIdeas}
        onSelectReferenceId={store.setSelectedReferenceId}
        onUploadReference={handleUploadReference}
        onGenerate={handleGenerateTrack}
        onComposeInstant={handleComposeInstant}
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

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <ToastBar toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
