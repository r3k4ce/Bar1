import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  assistChords,
  detectChords,
  fetchChordAlternatives,
  fetchChordLibrary,
  resyncTracks,
  suggestChords,
  transformChords,
} from "../api/client";
import type { LoopAudioEngine } from "../audio/engine";
import { getProgressionPreviewKey } from "../music/chords";
import type {
  ActiveChordMeta,
  ChordAlternative,
  ChordLibraryResponse,
  ChordProgressionItem,
  ChordSpice,
  GenreOption,
  KeyMode,
  LoopBars,
  LoopSettings,
  ResyncMode,
  TrackData,
} from "../types/music";
import { getErrorMessage, isAbortError } from "../utils/errors";
import type { ToastOptions } from "./useToast";

const EMPTY_PROGRESSIONS: ChordProgressionItem[] = [];
const CHORD_LIBRARY_CACHE_MAX_ENTRIES = 64;
const AUTO_BPM_DEBOUNCE_MS = 180;

function writeChordLibraryCache(
  cache: Map<string, ChordLibraryResponse>,
  key: string,
  value: ChordLibraryResponse,
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, value);
  if (cache.size > CHORD_LIBRARY_CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
}

function findCachedResponseForBaseKey(
  cache: ReadonlyMap<string, ChordLibraryResponse>,
  baseKey: string,
): ChordLibraryResponse | null {
  const prefix = `${baseKey}|`;
  let match: ChordLibraryResponse | null = null;
  for (const [key, value] of cache) {
    if (key.startsWith(prefix)) {
      match = value;
    }
  }
  return match;
}

interface UseChordStudioOptions {
  settings: LoopSettings;
  tracks: TrackData[];
  masterBars: LoopBars;
  hasVisibleChords: boolean;
  genres: GenreOption[];
  modeLabels: Record<KeyMode, string>;
  selectedReferenceId: string;
  isPlaying: boolean;
  engineRef: RefObject<LoopAudioEngine | null>;
  getEngine: () => Promise<LoopAudioEngine>;
  stopPlayback: () => void;
  setChords: (chords: string[]) => void;
  updateChordBar: (barIndex: number, symbol: string) => void;
  replaceTracksWithUndo: (tracks: TrackData[]) => void;
  setErrorMessage: (message: string | null) => void;
  showToast: (text: string, options?: ToastOptions) => void;
}

export function useChordStudio({
  settings,
  tracks,
  masterBars,
  hasVisibleChords,
  genres,
  modeLabels,
  selectedReferenceId,
  isPlaying,
  engineRef,
  getEngine,
  stopPlayback,
  setChords,
  updateChordBar,
  replaceTracksWithUndo,
  setErrorMessage,
  showToast,
}: UseChordStudioOptions) {
  const [isSuggestingChords, setIsSuggestingChords] = useState(false);
  const [chordDrawerOpen, setChordDrawerOpen] = useState(false);
  const [chordSpice, setChordSpice] = useState<ChordSpice>("lush");
  const [lockedChordBars, setLockedChordBars] = useState<ReadonlySet<number>>(
    () => new Set<number>(),
  );
  const [activeChordMeta, setActiveChordMeta] = useState<ActiveChordMeta | null>(null);
  const [chordLibraryCache, setChordLibraryCache] = useState<
    ReadonlyMap<string, ChordLibraryResponse>
  >(() => new Map());
  const [chordLibraryFailedKey, setChordLibraryFailedKey] = useState<string | null>(null);
  const [isTransformingChords, setIsTransformingChords] = useState(false);
  const [isAssistingChords, setIsAssistingChords] = useState(false);
  const [isDetectingChords, setIsDetectingChords] = useState(false);
  const [isResyncingTracks, setIsResyncingTracks] = useState(false);
  const [chordsDirtyForSync, setChordsDirtyForSync] = useState(false);
  const [alternativesBarIndex, setAlternativesBarIndex] = useState<number | null>(null);
  const [barAlternatives, setBarAlternatives] = useState<ChordAlternative[]>([]);
  const [isLoadingAlternatives, setIsLoadingAlternatives] = useState(false);
  const [chordVariation, setChordVariation] = useState(0);
  const [isPreviewingChords, setIsPreviewingChords] = useState(false);
  const [previewChordBarIndex, setPreviewChordBarIndex] = useState<number | null>(null);
  const [previewingProgressionKey, setPreviewingProgressionKey] = useState<string | null>(null);

  const roundedBpm = Math.round(settings.bpm);
  const chordLibraryBaseKey = `${settings.genre}|${settings.key_root}|${settings.key_mode}|${masterBars}`;
  const chordLibraryQueryKey =
    settings.genre === "auto" ? `${chordLibraryBaseKey}|${roundedBpm}` : chordLibraryBaseKey;

  const chordPreviewRequestIdRef = useRef(0);
  const isPreviewingChordsRef = useRef(false);
  const chordLibraryRequestIdRef = useRef(0);
  const chordLibraryAbortRef = useRef<AbortController | null>(null);
  const chordLibraryDebounceRef = useRef<number | null>(null);
  const chordLibraryCacheRef = useRef<Map<string, ChordLibraryResponse>>(new Map());
  const latestRoundedBpmRef = useRef(roundedBpm);
  const prevChordLibraryEffectRef = useRef<{
    open: boolean;
    baseKey: string;
    queryKey: string;
  } | null>(null);
  const alternativesRequestIdRef = useRef(0);
  const alternativesAbortRef = useRef<AbortController | null>(null);
  const alternativesBarIndexRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    alternativesBarIndexRef.current = alternativesBarIndex;
  }, [alternativesBarIndex]);

  useLayoutEffect(() => {
    latestRoundedBpmRef.current = roundedBpm;
  }, [roundedBpm]);

  useEffect(() => {
    return () => {
      alternativesRequestIdRef.current += 1;
      alternativesAbortRef.current?.abort();
      alternativesAbortRef.current = null;
    };
  }, []);

  const cachedChordLibrary = chordLibraryCache.get(chordLibraryQueryKey) ?? null;
  const fallbackAutoLibrary = useMemo(
    () =>
      cachedChordLibrary === null && settings.genre === "auto"
        ? findCachedResponseForBaseKey(chordLibraryCache, chordLibraryBaseKey)
        : null,
    [cachedChordLibrary, chordLibraryBaseKey, chordLibraryCache, settings.genre],
  );
  const chordLibrary = cachedChordLibrary ?? fallbackAutoLibrary;
  const isAutoBpmRefreshWithCards =
    settings.genre === "auto" && (fallbackAutoLibrary?.progressions.length ?? 0) > 0;
  const isLoadingChordLibrary =
    chordDrawerOpen &&
    cachedChordLibrary === null &&
    chordLibraryFailedKey !== chordLibraryQueryKey &&
    !isAutoBpmRefreshWithCards;

  const chordGenreLabel = useMemo(() => {
    const genreId = settings.genre === "auto" ? (chordLibrary?.genre_used ?? null) : settings.genre;
    if (!genreId) {
      return "Auto";
    }
    return genres.find((item) => item.id === genreId)?.label ?? genreId;
  }, [chordLibrary?.genre_used, genres, settings.genre]);

  const chordGenreInferred =
    settings.genre === "auto" ? (chordLibrary?.genre_inferred ?? true) : false;

  const chordKeyLabel = useMemo(() => {
    const modeLabel = modeLabels[settings.key_mode] ?? settings.key_mode;
    return `${settings.key_root} ${modeLabel}`;
  }, [modeLabels, settings.key_mode, settings.key_root]);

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
      if (alternativesBarIndexRef.current !== null && alternativesBarIndexRef.current >= nextBars) {
        handleCloseBarAlternatives();
      }
    },
    [handleCloseBarAlternatives],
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
      prevChordLibraryEffectRef.current = {
        open: false,
        baseKey: chordLibraryBaseKey,
        queryKey: chordLibraryQueryKey,
      };
      return;
    }

    const prev = prevChordLibraryEffectRef.current;
    const isAutoBpmOnlyChange =
      settings.genre === "auto" &&
      prev !== null &&
      prev.open &&
      prev.baseKey === chordLibraryBaseKey &&
      prev.queryKey !== chordLibraryQueryKey;
    prevChordLibraryEffectRef.current = {
      open: true,
      baseKey: chordLibraryBaseKey,
      queryKey: chordLibraryQueryKey,
    };

    if (chordLibraryDebounceRef.current !== null) {
      window.clearTimeout(chordLibraryDebounceRef.current);
      chordLibraryDebounceRef.current = null;
    }
    chordLibraryAbortRef.current?.abort();
    chordLibraryAbortRef.current = null;

    const queryKey = chordLibraryQueryKey;
    const cached = chordLibraryCacheRef.current.get(queryKey);
    if (cached) {
      chordLibraryRequestIdRef.current += 1;
      writeChordLibraryCache(chordLibraryCacheRef.current, queryKey, cached);
      return;
    }

    const runFetch = () => {
      chordLibraryAbortRef.current?.abort();
      const controller = new AbortController();
      chordLibraryAbortRef.current = controller;
      const requestId = ++chordLibraryRequestIdRef.current;

      void fetchChordLibrary(
        {
          genre: settings.genre,
          key_root: settings.key_root,
          key_mode: settings.key_mode,
          bars: masterBars,
          bpm: latestRoundedBpmRef.current,
        },
        controller.signal,
      )
        .then((response) => {
          if (chordLibraryRequestIdRef.current !== requestId) {
            return;
          }
          writeChordLibraryCache(chordLibraryCacheRef.current, queryKey, response);
          setChordLibraryCache(new Map(chordLibraryCacheRef.current));
          setChordLibraryFailedKey((prevFailed) => (prevFailed === queryKey ? null : prevFailed));
        })
        .catch((err: unknown) => {
          if (
            chordLibraryRequestIdRef.current !== requestId ||
            isAbortError(err, controller.signal)
          ) {
            return;
          }
          setChordLibraryFailedKey(queryKey);
          setErrorMessage(getErrorMessage(err, "Failed to load chord library."));
        })
        .finally(() => {
          if (chordLibraryAbortRef.current === controller) {
            chordLibraryAbortRef.current = null;
          }
        });
    };

    if (isAutoBpmOnlyChange) {
      chordLibraryDebounceRef.current = window.setTimeout(() => {
        chordLibraryDebounceRef.current = null;
        runFetch();
      }, AUTO_BPM_DEBOUNCE_MS);
    } else {
      runFetch();
    }

    return () => {
      if (chordLibraryDebounceRef.current !== null) {
        window.clearTimeout(chordLibraryDebounceRef.current);
        chordLibraryDebounceRef.current = null;
      }
      chordLibraryRequestIdRef.current += 1;
      chordLibraryAbortRef.current?.abort();
      chordLibraryAbortRef.current = null;
    };
  }, [
    chordDrawerOpen,
    chordLibraryBaseKey,
    chordLibraryQueryKey,
    settings.genre,
    settings.key_root,
    settings.key_mode,
    masterBars,
    setErrorMessage,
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
  }, [engineRef]);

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
      setChords(nextChords);
      setActiveChordMeta(options.meta);
      if (options.markDirty) {
        if (tracks.length > 0 && nextChords.slice(0, masterBars).some((c) => c.trim().length > 0)) {
          setChordsDirtyForSync(true);
        }
      } else {
        setChordsDirtyForSync(false);
      }
    },
    [handleCloseBarAlternatives, masterBars, setChords, stopChordPreview, tracks.length],
  );

  const handleClearChords = useCallback(() => {
    stopChordPreview();
    setChords([]);
    resetChordUiState();
  }, [resetChordUiState, setChords, stopChordPreview]);

  const handleUpdateChordBar = useCallback(
    (barIndex: number, symbol: string) => {
      const nextChords = Array.from({ length: masterBars }, (_, idx) =>
        idx === barIndex ? symbol : (settings.chords[idx] ?? ""),
      );
      if (!nextChords.some((chord) => chord.trim().length > 0)) {
        stopChordPreview();
        setChordsDirtyForSync(false);
      } else if (tracks.length > 0) {
        setChordsDirtyForSync(true);
      }
      setActiveChordMeta(null);
      updateChordBar(barIndex, symbol);
    },
    [masterBars, settings.chords, stopChordPreview, tracks.length, updateChordBar],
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

      const paddedChords = Array.from({ length: masterBars }, (_, idx) => settings.chords[idx] ?? "");

      void fetchChordAlternatives(
        {
          genre: settings.genre,
          key_root: settings.key_root,
          key_mode: settings.key_mode,
          bars: masterBars,
          bpm: Math.round(settings.bpm),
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
          setErrorMessage(getErrorMessage(err, "Failed to load chord alternatives."));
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
      setErrorMessage,
      settings.bpm,
      settings.chords,
      settings.genre,
      settings.key_mode,
      settings.key_root,
    ],
  );

  const handlePreviewSingleChord = useCallback(
    (symbol: string) => {
      stopChordPreview();
      void getEngine()
        .then((engine) => engine.previewSingleChord(symbol))
        .catch((err: unknown) => {
          setErrorMessage(getErrorMessage(err, "Chord preview failed."));
        });
    },
    [getEngine, setErrorMessage, stopChordPreview],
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
        stopPlayback();
      }
      stopChordPreview();
      const requestId = ++chordPreviewRequestIdRef.current;
      setErrorMessage(null);
      isPreviewingChordsRef.current = true;
      setPreviewingProgressionKey(key);

      try {
        const engine = await getEngine();
        if (chordPreviewRequestIdRef.current !== requestId) {
          return;
        }
        const started = await engine.previewChords(chords, {
          bars: masterBars,
          bpm: Math.round(settings.bpm),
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
          setErrorMessage(getErrorMessage(err, "Chord preview failed."));
        }
      }
    },
    [
      getEngine,
      isPlaying,
      masterBars,
      previewingProgressionKey,
      setErrorMessage,
      settings.bpm,
      stopChordPreview,
      stopPlayback,
    ],
  );

  const handleToggleChordPreview = useCallback(async () => {
    if (isPreviewingChords) {
      stopChordPreview();
      return;
    }
    if (isPlaying) {
      stopPlayback();
    }
    const requestId = ++chordPreviewRequestIdRef.current;
    setErrorMessage(null);
    isPreviewingChordsRef.current = true;
    setIsPreviewingChords(true);
    setPreviewChordBarIndex(null);

    try {
      const engine = await getEngine();
      if (chordPreviewRequestIdRef.current !== requestId) {
        return;
      }
      const started = await engine.previewChords(settings.chords, {
        bars: masterBars,
        bpm: settings.bpm,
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
      if (chordPreviewRequestIdRef.current === requestId) {
        isPreviewingChordsRef.current = false;
        setIsPreviewingChords(false);
        setPreviewChordBarIndex(null);
        setErrorMessage(getErrorMessage(err, "Chord preview failed."));
      }
    }
  }, [
    getEngine,
    hasVisibleChords,
    isPlaying,
    isPreviewingChords,
    masterBars,
    setErrorMessage,
    settings.bpm,
    settings.chords,
    stopChordPreview,
    stopPlayback,
  ]);

  const handleToggleChordDrawer = useCallback(() => {
    if (chordDrawerOpen) {
      if (chordLibraryDebounceRef.current !== null) {
        window.clearTimeout(chordLibraryDebounceRef.current);
        chordLibraryDebounceRef.current = null;
      }
      chordLibraryRequestIdRef.current += 1;
      chordLibraryAbortRef.current?.abort();
      chordLibraryAbortRef.current = null;
      setChordDrawerOpen(false);
    } else {
      setChordLibraryFailedKey(null);
      setChordDrawerOpen(true);
    }
  }, [chordDrawerOpen]);

  const handleSuggestChords = useCallback(async () => {
    setErrorMessage(null);
    setIsSuggestingChords(true);
    try {
      const result = await suggestChords({
        genre: settings.genre,
        key_root: settings.key_root,
        key_mode: settings.key_mode,
        bars: masterBars,
        bpm: Math.round(settings.bpm),
        variation: chordVariation,
        spice: chordSpice,
        current_chords: settings.chords.slice(0, masterBars),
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
      setErrorMessage(getErrorMessage(err, "Failed to suggest chords."));
    } finally {
      setIsSuggestingChords(false);
    }
  }, [
    applyChordChart,
    chordSpice,
    chordVariation,
    getActiveLockedBars,
    masterBars,
    setErrorMessage,
    settings.bpm,
    settings.chords,
    settings.genre,
    settings.key_mode,
    settings.key_root,
  ]);

  const handleApplyProgression = useCallback(
    (item: ChordProgressionItem) => {
      const activeLocks = new Set(getActiveLockedBars());
      const nextChords = Array.from({ length: masterBars }, (_, idx) =>
        activeLocks.has(idx) ? (settings.chords[idx] ?? "") : (item.chords[idx] ?? ""),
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
    [applyChordChart, getActiveLockedBars, masterBars, settings.chords],
  );

  const handleRespiceChords = useCallback(async () => {
    if (isTransformingChords || !hasVisibleChords) {
      return;
    }
    setErrorMessage(null);
    setIsTransformingChords(true);
    try {
      const result = await transformChords({
        genre: settings.genre,
        key_root: settings.key_root,
        key_mode: settings.key_mode,
        bars: masterBars,
        bpm: Math.round(settings.bpm),
        chords: settings.chords.slice(0, masterBars),
        locked_bars: getActiveLockedBars(),
        spice: chordSpice,
      });
      applyChordChart(result.chords, { meta: null, markDirty: true });
    } catch (err: unknown) {
      setErrorMessage(getErrorMessage(err, "Failed to re-spice chords."));
    } finally {
      setIsTransformingChords(false);
    }
  }, [
    applyChordChart,
    chordSpice,
    getActiveLockedBars,
    hasVisibleChords,
    isTransformingChords,
    masterBars,
    setErrorMessage,
    settings.bpm,
    settings.chords,
    settings.genre,
    settings.key_mode,
    settings.key_root,
  ]);

  const handleAssistChords = useCallback(
    async (prompt: string, forceLlm: boolean) => {
      if (isAssistingChords) {
        return;
      }
      setErrorMessage(null);
      setIsAssistingChords(true);
      try {
        const result = await assistChords({
          settings: {
            ...settings,
            bars: masterBars,
          },
          prompt,
          spice: chordSpice,
          locked_bars: getActiveLockedBars(),
          existing_tracks: tracks,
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
        setErrorMessage(getErrorMessage(err, "Failed to assist chords."));
      } finally {
        setIsAssistingChords(false);
      }
    },
    [
      applyChordChart,
      chordSpice,
      getActiveLockedBars,
      isAssistingChords,
      masterBars,
      setErrorMessage,
      settings,
      tracks,
    ],
  );

  const handleDetectChords = useCallback(async () => {
    if (isDetectingChords || tracks.length === 0) {
      return;
    }
    setErrorMessage(null);
    setIsDetectingChords(true);
    try {
      const result = await detectChords({
        settings: {
          ...settings,
          bars: masterBars,
        },
        existing_tracks: tracks,
      });
      applyChordChart(result.chords, { meta: null, markDirty: false });
    } catch (err: unknown) {
      setErrorMessage(getErrorMessage(err, "Failed to detect chords."));
    } finally {
      setIsDetectingChords(false);
    }
  }, [applyChordChart, isDetectingChords, masterBars, setErrorMessage, settings, tracks]);

  const handleResyncTracks = useCallback(
    async (mode: ResyncMode) => {
      if (isResyncingTracks || tracks.length === 0) {
        return;
      }
      setErrorMessage(null);
      setIsResyncingTracks(true);
      try {
        const response = await resyncTracks({
          settings: {
            ...settings,
            bars: masterBars,
          },
          tracks,
          mode,
          reference_id: selectedReferenceId,
        });
        const syncedSet = new Set(response.synced_track_ids);
        const tracksToReplace =
          syncedSet.size > 0
            ? response.tracks.filter((track) => syncedSet.has(track.id))
            : response.skipped_track_ids.length === 0 && response.failed_track_ids.length === 0
              ? response.tracks
              : [];
        if (tracksToReplace.length > 0) {
          replaceTracksWithUndo(tracksToReplace);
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
        setErrorMessage(getErrorMessage(err, "Failed to re-sync tracks."));
      } finally {
        setIsResyncingTracks(false);
      }
    },
    [
      isResyncingTracks,
      masterBars,
      replaceTracksWithUndo,
      selectedReferenceId,
      setErrorMessage,
      settings,
      showToast,
      tracks,
    ],
  );

  return {
    isSuggestingChords,
    chordDrawerOpen,
    chordSpice,
    setChordSpice,
    activeChordMeta,
    setActiveChordMeta,
    chordProgressions: chordLibrary?.progressions ?? EMPTY_PROGRESSIONS,
    isLoadingChordLibrary,
    chordGenreLabel,
    chordGenreInferred,
    chordKeyLabel,
    visibleLockedChordBars,
    isTransformingChords,
    isAssistingChords,
    isDetectingChords,
    isResyncingTracks,
    chordsDirtyForSync,
    setChordsDirtyForSync,
    visibleAlternativesBarIndex,
    barAlternatives,
    isLoadingAlternatives,
    isPreviewingChords,
    previewChordBarIndex,
    previewingProgressionKey,
    stopChordPreview,
    pruneChordBarStateForBars,
    resetChordUiState,
    handleClearChords,
    handleUpdateChordBar,
    handleToggleChordLock,
    handleOpenBarAlternatives,
    handleCloseBarAlternatives,
    handlePreviewSingleChord,
    handleSelectAlternative,
    handlePreviewProgression,
    handleToggleChordPreview,
    handleToggleChordDrawer,
    handleSuggestChords,
    handleApplyProgression,
    handleRespiceChords,
    handleAssistChords,
    handleDetectChords,
    handleResyncTracks,
  };
}
