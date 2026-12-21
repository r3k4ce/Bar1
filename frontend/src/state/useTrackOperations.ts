import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  composeTrack,
  deleteReferenceMidi,
  downloadLoopMidi,
  downloadTrackMidi,
  extendTrack,
  generateStarterGroove,
  generateTrack,
  refineTrack,
  regenerateUnlockedTracks,
  suggestIdeas,
  uploadReferenceMidi,
} from "../api/client";
import { getMasterBars } from "../audio/scheduler";
import { QUICK_IDEAS } from "../components/ComposerDock";
import { normalizeLockedBars } from "../music/barLocks";
import { pickRandomGenreKey } from "../music/scales";
import type { TrackBusyMode } from "../music/trackRoles";
import type {
  ActiveChordMeta,
  DrumVariation,
  GenreOption,
  InstrumentOption,
  LoopBars,
  LoopSettings,
  QuickIdea,
  ReferenceClip,
  SymbolicRole,
  TrackData,
} from "../types/music";
import { getErrorMessage, isAbortError } from "../utils/errors";
import type { ToastOptions } from "./useToast";

const INITIAL_INSTANT_VARIATIONS: Record<SymbolicRole, number> = {
  chords: 0,
  pad: 0,
  bass: 0,
  arp: 0,
};

function updateIdSet(
  setter: Dispatch<SetStateAction<ReadonlySet<string>>>,
  ids: string | readonly string[],
  add: boolean,
): void {
  const list = typeof ids === "string" ? [ids] : ids;
  setter((current) => {
    const next = new Set(current);
    for (const id of list) {
      if (add) {
        next.add(id);
      } else {
        next.delete(id);
      }
    }
    return next;
  });
}

function hasAnyVisibleChord(chords: readonly string[], bars: number): boolean {
  return chords.slice(0, bars).some((chord) => chord.trim().length > 0);
}

interface UseTrackOperationsOptions {
  tracks: TrackData[];
  settings: LoopSettings;
  drumsEnabled: boolean;
  autoGrooveEnabled: boolean;
  keyLocked: boolean;
  selectedReferenceId: string;
  undoByTrackId: Record<string, TrackData>;
  masterBars: LoopBars;
  genres: GenreOption[];
  keyRoots: string[];
  apiKeyConfigured: boolean;
  configLoaded: boolean;
  instrumentMap: ReadonlyMap<string, InstrumentOption>;
  isPlaying: boolean;
  isResyncingTracks: boolean;
  stopPlayback: () => void;
  stopChordPreview: () => void;
  pruneChordBarStateForBars: (nextBars: LoopBars) => void;
  setChordsDirtyForSync: (dirty: boolean) => void;
  setActiveChordMeta: (meta: ActiveChordMeta | null) => void;
  setErrorMessage: (message: string | null) => void;
  showToast: (text: string, options?: ToastOptions) => void;
  onAddReference: (clip: ReferenceClip) => void;
  onRemoveReference?: (refId: string) => void;
  addTrack: (track: TrackData) => void;
  applyStarterGroove: (payload: {
    tracks: TrackData[];
    chords?: string[];
    drumVariation: DrumVariation;
    enableDrums: boolean;
  }) => void;
  replaceTrackContentWithUndo: (trackId: string, generatedTrack: TrackData) => void;
  replaceTracksWithUndo: (updatedTracks: TrackData[]) => void;
  updateTrackWithUndo: (updatedTrack: TrackData) => void;
  deleteTrack: (trackId: string) => void;
  restoreTrack: (track: TrackData, index: number) => void;
  duplicateTrack: (trackId: string) => TrackData | null;
  undoTrack: (trackId: string) => void;
  setChords: (chords: string[]) => void;
  updateSettings: (patch: Partial<LoopSettings>) => void;
  setSelectedReferenceId: (referenceId: string) => void;
}

export function useTrackOperations({
  tracks,
  settings,
  drumsEnabled,
  autoGrooveEnabled,
  keyLocked,
  selectedReferenceId,
  undoByTrackId,
  masterBars,
  genres,
  keyRoots,
  apiKeyConfigured,
  configLoaded,
  instrumentMap,
  isPlaying,
  isResyncingTracks,
  stopPlayback,
  stopChordPreview,
  pruneChordBarStateForBars,
  setChordsDirtyForSync,
  setActiveChordMeta,
  setErrorMessage,
  showToast,
  onAddReference,
  onRemoveReference,
  addTrack,
  applyStarterGroove,
  replaceTrackContentWithUndo,
  replaceTracksWithUndo,
  updateTrackWithUndo,
  deleteTrack,
  restoreTrack,
  duplicateTrack,
  undoTrack,
  setChords,
  updateSettings,
  setSelectedReferenceId,
}: UseTrackOperationsOptions) {
  const [isGenerating, setIsGenerating] = useState(false);
  const [isGeneratingStarter, setIsGeneratingStarter] = useState(false);
  const [isComposingInstant, setIsComposingInstant] = useState(false);
  const [instantVariationByRole, setInstantVariationByRole] = useState<
    Record<SymbolicRole, number>
  >(INITIAL_INSTANT_VARIATIONS);
  const [quickIdeas, setQuickIdeas] = useState<QuickIdea[]>(QUICK_IDEAS);
  const [isSuggestingIdeas, setIsSuggestingIdeas] = useState(false);
  const [isUploadingRef, setIsUploadingRef] = useState(false);
  const [deletingReferenceIds, setDeletingReferenceIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [refiningTrackIds, setRefiningTrackIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [regeneratingTrackIds, setRegeneratingTrackIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [extendingTrackIds, setExtendingTrackIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [isRegeneratingUnlocked, setIsRegeneratingUnlocked] = useState(false);
  const [isExportingFullMidi, setIsExportingFullMidi] = useState(false);
  const [exportingTrackIds, setExportingTrackIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [pianoRollExpanded, setPianoRollExpanded] = useState(true);

  const suggestionRequestIdRef = useRef(0);
  const suggestionAbortRef = useRef<AbortController | null>(null);
  const prevTrackSignatureRef = useRef("");
  const starterRequestIdRef = useRef(0);
  const starterAbortRef = useRef<AbortController | null>(null);
  const starterVariationByGenreRef = useRef<Record<string, number>>({});
  const regenVariationRef = useRef(1);
  const generateAbortRef = useRef<AbortController | null>(null);
  const trackOpAbortByIdRef = useRef<Map<string, AbortController>>(new Map());
  const regenUnlockedAbortRef = useRef<AbortController | null>(null);
  const regenUnlockedTargetIdsRef = useRef<string[]>([]);

  const latestRef = useRef({
    settings,
    tracks,
    drumsEnabled,
    selectedReferenceId,
    undoByTrackId,
    masterBars,
    isPlaying,
    editingTrackId,
    deletingReferenceIds,
    refiningTrackIds,
    regeneratingTrackIds,
    extendingTrackIds,
    exportingTrackIds,
  });

  useLayoutEffect(() => {
    latestRef.current = {
      settings,
      tracks,
      drumsEnabled,
      selectedReferenceId,
      undoByTrackId,
      masterBars,
      isPlaying,
      editingTrackId,
      deletingReferenceIds,
      refiningTrackIds,
      regeneratingTrackIds,
      extendingTrackIds,
      exportingTrackIds,
    };
  });

  useEffect(() => {
    const trackAbortMap = trackOpAbortByIdRef.current;
    return () => {
      suggestionRequestIdRef.current += 1;
      suggestionAbortRef.current?.abort();
      suggestionAbortRef.current = null;
      starterRequestIdRef.current += 1;
      starterAbortRef.current?.abort();
      starterAbortRef.current = null;
      generateAbortRef.current?.abort();
      generateAbortRef.current = null;
      regenUnlockedAbortRef.current?.abort();
      regenUnlockedAbortRef.current = null;
      regenUnlockedTargetIdsRef.current = [];
      for (const controller of trackAbortMap.values()) {
        controller.abort();
      }
      trackAbortMap.clear();
    };
  }, []);

  const trackSignature = useMemo(
    () =>
      tracks
        .map((track) => track.id)
        .sort()
        .join(","),
    [tracks],
  );
  const suggestionsEnabled = configLoaded && apiKeyConfigured;

  const startSuggestionFetch = useCallback(
    (
      params: {
        settings: LoopSettings;
        existing_tracks: TrackData[];
        exclude_labels?: string[];
      },
      source: "auto" | "manual" = "auto",
    ) => {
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
        .catch((err: unknown) => {
          if (suggestionRequestIdRef.current !== requestId || isAbortError(err, controller.signal)) {
            return;
          }
          if (source === "manual") {
            showToast(getErrorMessage(err, "Could not refresh prompt ideas. Try again."));
          }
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
    [showToast],
  );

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

    startSuggestionFetch(
      {
        settings: latestRef.current.settings,
        existing_tracks: latestRef.current.tracks,
      },
      "auto",
    );

    return () => {
      suggestionRequestIdRef.current += 1;
      suggestionAbortRef.current?.abort();
      suggestionAbortRef.current = null;
    };
  }, [trackSignature, suggestionsEnabled, startSuggestionFetch]);

  const handleRefreshIdeas = useCallback(() => {
    startSuggestionFetch(
      {
        settings,
        existing_tracks: tracks,
        exclude_labels: quickIdeas.map((item) => item.label),
      },
      "manual",
    );
  }, [quickIdeas, settings, startSuggestionFetch, tracks]);

  const selectedTrack = useMemo(
    () => tracks.find((track) => track.id === selectedTrackId) ?? null,
    [tracks, selectedTrackId],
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
    () => (editingTrackId ? tracks.findIndex((track) => track.id === editingTrackId) : -1),
    [editingTrackId, tracks],
  );
  const editingTrack = editingTrackIndex >= 0 ? tracks[editingTrackIndex]! : null;
  const editingIsExtending = editingTrack ? extendingTrackIds.has(editingTrack.id) : false;
  const editingIsRegenerating = editingTrack ? regeneratingTrackIds.has(editingTrack.id) : false;
  const isEditingBusy = editingTrack
    ? refiningTrackIds.has(editingTrack.id) || editingIsRegenerating || editingIsExtending
    : false;
  const editingBusyMode: TrackBusyMode = editingIsExtending
    ? "extend"
    : editingIsRegenerating
      ? "regenerate"
      : "refine";

  const cancelStarterGroove = useCallback((resetVariations = false) => {
    starterRequestIdRef.current += 1;
    starterAbortRef.current?.abort();
    starterAbortRef.current = null;
    setIsGeneratingStarter(false);
    if (resetVariations) {
      starterVariationByGenreRef.current = {};
    }
  }, []);

  const handleCancelGenerate = useCallback(() => {
    const controller = generateAbortRef.current;
    generateAbortRef.current = null;
    controller?.abort();
    setIsGenerating(false);
  }, []);

  const handleCancelRegenerateUnlocked = useCallback(() => {
    const controller = regenUnlockedAbortRef.current;
    const targetIds = regenUnlockedTargetIdsRef.current;
    regenUnlockedAbortRef.current = null;
    regenUnlockedTargetIdsRef.current = [];
    controller?.abort();
    setIsRegeneratingUnlocked(false);
    if (targetIds.length > 0) {
      updateIdSet(setRegeneratingTrackIds, targetIds, false);
    }
  }, []);

  const handleCancelTrackOperation = useCallback(
    (trackId: string) => {
      const controller = trackOpAbortByIdRef.current.get(trackId);
      if (controller) {
        trackOpAbortByIdRef.current.delete(trackId);
        controller.abort();
        updateIdSet(setRefiningTrackIds, trackId, false);
        updateIdSet(setRegeneratingTrackIds, trackId, false);
        updateIdSet(setExtendingTrackIds, trackId, false);
        return;
      }
      if (
        regenUnlockedAbortRef.current &&
        regenUnlockedTargetIdsRef.current.includes(trackId)
      ) {
        handleCancelRegenerateUnlocked();
      }
    },
    [handleCancelRegenerateUnlocked],
  );

  const cancelAllTrackOperations = useCallback(() => {
    handleCancelGenerate();
    handleCancelRegenerateUnlocked();
    const controllers = Array.from(trackOpAbortByIdRef.current.values());
    trackOpAbortByIdRef.current.clear();
    for (const controller of controllers) {
      controller.abort();
    }
    setRefiningTrackIds(new Set<string>());
    setRegeneratingTrackIds(new Set<string>());
    setExtendingTrackIds(new Set<string>());
  }, [handleCancelGenerate, handleCancelRegenerateUnlocked]);

  const resetTrackState = useCallback(
    (resetVariations = false) => {
      cancelStarterGroove(resetVariations);
      cancelAllTrackOperations();
      setSelectedTrackId(null);
      setEditingTrackId(null);
      setInstantVariationByRole(INITIAL_INSTANT_VARIATIONS);
    },
    [cancelAllTrackOperations, cancelStarterGroove],
  );

  const reconcileTrackSelection = useCallback((nextTracks: readonly TrackData[]) => {
    const ids = new Set(nextTracks.map((item) => item.id));
    setSelectedTrackId((cur) => (cur && !ids.has(cur) ? null : cur));
    setEditingTrackId((cur) => (cur && !ids.has(cur) ? null : cur));
  }, []);

  const runStarterGroove = useCallback(
    async (
      targetSettings: LoopSettings,
      mode: "genre_switch" | "regenerate",
      genreLabel?: string,
    ) => {
      if (targetSettings.genre === "auto") {
        return;
      }

      const currentTracks = latestRef.current.tracks;
      const hasUserTracks = currentTracks.some((track) => !track.is_starter);
      if (mode === "genre_switch" && hasUserTracks) {
        cancelStarterGroove();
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
          latestRef.current.tracks.filter((t) => t.is_starter).map((t) => t.id),
        );
        if (replacedStarterIds.size > 0) {
          setSelectedTrackId((current) =>
            current && replacedStarterIds.has(current) ? null : current,
          );
          setEditingTrackId((current) =>
            current && replacedStarterIds.has(current) ? null : current,
          );
        }
        stopChordPreview();
        applyStarterGroove({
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
        setErrorMessage(getErrorMessage(err, "Failed to generate genre starter groove."));
      } finally {
        if (starterRequestIdRef.current === requestId) {
          setIsGeneratingStarter(false);
          if (starterAbortRef.current === controller) {
            starterAbortRef.current = null;
          }
        }
      }
    },
    [
      applyStarterGroove,
      cancelStarterGroove,
      setActiveChordMeta,
      setChordsDirtyForSync,
      setErrorMessage,
      showToast,
      stopChordPreview,
    ],
  );

  const handleSelectGenre = useCallback(
    (genreId: string) => {
      const match = genres.find((item) => item.id === genreId);
      if (!match) {
        cancelStarterGroove();
        updateSettings({ genre: genreId });
        return;
      }
      const hasUserTracks = latestRef.current.tracks.some((track) => !track.is_starter);
      const shouldRandomizeKey = autoGrooveEnabled && !keyLocked && !hasUserTracks;
      const pickedKey = shouldRandomizeKey
        ? pickRandomGenreKey(
            keyRoots,
            match.recommended_modes,
            settings.key_root,
            settings.key_mode,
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
      updateSettings(patch);
      if (autoGrooveEnabled) {
        const nextSettings: LoopSettings = { ...settings, ...patch };
        void runStarterGroove(nextSettings, "genre_switch", match.label);
      }
    },
    [
      autoGrooveEnabled,
      cancelStarterGroove,
      genres,
      keyLocked,
      keyRoots,
      runStarterGroove,
      settings,
      updateSettings,
    ],
  );

  const handleRegenerateStarter = useCallback(() => {
    const match = genres.find((item) => item.id === settings.genre);
    const hasUserTracks = latestRef.current.tracks.some((track) => !track.is_starter);
    let targetSettings = settings;
    if (match && !keyLocked && !hasUserTracks) {
      const pickedKey = pickRandomGenreKey(
        keyRoots,
        match.recommended_modes,
        settings.key_root,
        settings.key_mode,
      );
      updateSettings(pickedKey);
      targetSettings = { ...settings, ...pickedKey };
    }
    void runStarterGroove(targetSettings, "regenerate", match?.label);
  }, [genres, keyLocked, keyRoots, runStarterGroove, settings, updateSettings]);

  // Ref-backed stable callbacks for ChannelRow
  const handleSelectTrack = useCallback((trackId: string) => {
    setSelectedTrackId((current) => (current === trackId ? null : trackId));
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedTrackId(null);
  }, []);

  const handleOpenPianoRoll = useCallback((trackId: string) => {
    if (latestRef.current.editingTrackId === null) {
      setPianoRollExpanded(true);
    }
    setEditingTrackId(trackId);
    setSelectedTrackId(trackId);
  }, []);

  const handleClosePianoRoll = useCallback(() => {
    setEditingTrackId(null);
    setSelectedTrackId(null);
  }, []);

  const handleUploadReference = useCallback(
    async (file: File) => {
      setErrorMessage(null);
      setIsUploadingRef(true);
      try {
        const uploaded = await uploadReferenceMidi({
          file,
          genre_id: settings.genre,
        });
        onAddReference(uploaded);
        setSelectedReferenceId(uploaded.id);
      } catch (err: unknown) {
        setErrorMessage(getErrorMessage(err, "Failed to upload reference MIDI."));
      } finally {
        setIsUploadingRef(false);
      }
    },
    [onAddReference, setErrorMessage, setSelectedReferenceId, settings.genre],
  );

  const handleDeleteReference = useCallback(
    async (clip: ReferenceClip) => {
      if (clip.source !== "upload" || latestRef.current.deletingReferenceIds.has(clip.id)) {
        return;
      }
      setErrorMessage(null);
      updateIdSet(setDeletingReferenceIds, clip.id, true);
      try {
        await deleteReferenceMidi(clip.id);
        onRemoveReference?.(clip.id);
        if (latestRef.current.selectedReferenceId === clip.id) {
          setSelectedReferenceId("auto");
        }
        showToast(`Deleted reference "${clip.name}"`);
      } catch (err: unknown) {
        setErrorMessage(getErrorMessage(err, "Failed to delete reference MIDI."));
      } finally {
        updateIdSet(setDeletingReferenceIds, clip.id, false);
      }
    },
    [onRemoveReference, setErrorMessage, setSelectedReferenceId, showToast],
  );

  const handleGenerateTrack = useCallback(
    async (instrumentId: string | null, prompt: string): Promise<boolean> => {
      if (isGenerating || isComposingInstant) {
        return false;
      }
      const controller = new AbortController();
      generateAbortRef.current = controller;
      setErrorMessage(null);
      setIsGenerating(true);
      try {
        const response = await generateTrack(
          {
            settings,
            prompt,
            instrument_id: instrumentId,
            existing_tracks: tracks,
            reference_id: selectedReferenceId,
          },
          controller.signal,
        );
        if (controller.signal.aborted) {
          return false;
        }
        addTrack(response.track);
        return true;
      } catch (err: unknown) {
        if (isAbortError(err, controller.signal)) {
          return false;
        }
        setErrorMessage(getErrorMessage(err, "Failed to generate track."));
        return false;
      } finally {
        if (generateAbortRef.current === controller) {
          generateAbortRef.current = null;
          setIsGenerating(false);
        }
      }
    },
    [
      addTrack,
      isComposingInstant,
      isGenerating,
      selectedReferenceId,
      setErrorMessage,
      settings,
      tracks,
    ],
  );

  const handleComposeInstant = useCallback(
    async (role: SymbolicRole, instrumentId: string | null) => {
      if (isGenerating || isComposingInstant) {
        return;
      }
      setErrorMessage(null);
      setIsComposingInstant(true);
      const variation = instantVariationByRole[role];
      try {
        const response = await composeTrack({
          settings,
          role,
          instrument_id: instrumentId,
          existing_tracks: tracks,
          variation,
        });
        addTrack(response.track);
        if (response.chords_auto_generated) {
          stopChordPreview();
          setChords(response.chords_used);
        }
        setInstantVariationByRole((prev) => ({
          ...prev,
          [role]: prev[role] + 1,
        }));
      } catch (err: unknown) {
        setErrorMessage(getErrorMessage(err, "Failed to compose instant track."));
      } finally {
        setIsComposingInstant(false);
      }
    },
    [
      addTrack,
      instantVariationByRole,
      isComposingInstant,
      isGenerating,
      setChords,
      setErrorMessage,
      settings,
      stopChordPreview,
      tracks,
    ],
  );

  const handleRefineTrack = useCallback(
    async (track: TrackData, refinementPrompt: string): Promise<boolean> => {
      const controller = new AbortController();
      trackOpAbortByIdRef.current.set(track.id, controller);
      setErrorMessage(null);
      updateIdSet(setRefiningTrackIds, track.id, true);
      try {
        const otherTracks = latestRef.current.tracks.filter((item) => item.id !== track.id);
        const response = await refineTrack(
          {
            settings: latestRef.current.settings,
            target_track: track,
            refinement_prompt: refinementPrompt,
            other_tracks: otherTracks,
            instrument_id: track.instrument_id,
            reference_id: latestRef.current.selectedReferenceId,
          },
          controller.signal,
        );
        if (controller.signal.aborted) {
          return false;
        }
        updateTrackWithUndo(response.track);
        return true;
      } catch (err: unknown) {
        if (isAbortError(err, controller.signal)) {
          return false;
        }
        setErrorMessage(getErrorMessage(err, "Failed to refine track."));
        return false;
      } finally {
        if (trackOpAbortByIdRef.current.get(track.id) === controller) {
          trackOpAbortByIdRef.current.delete(track.id);
          updateIdSet(setRefiningTrackIds, track.id, false);
        }
      }
    },
    [setErrorMessage, updateTrackWithUndo],
  );

  const handleRegenerateTrack = useCallback(
    (track: TrackData): void => {
      const current = latestRef.current;
      const lockedCount = normalizeLockedBars(track.locked_bars, track.bars).length;
      if (
        lockedCount >= track.bars ||
        current.refiningTrackIds.has(track.id) ||
        current.regeneratingTrackIds.has(track.id) ||
        current.extendingTrackIds.has(track.id)
      ) {
        return;
      }
      const controller = new AbortController();
      trackOpAbortByIdRef.current.set(track.id, controller);
      setErrorMessage(null);
      updateIdSet(setRegeneratingTrackIds, track.id, true);

      void (async () => {
        try {
          const snapshot = latestRef.current;
          const prompt = track.prompt.trim() || track.musical_summary.trim() || track.name;
          const otherTracks = snapshot.tracks.filter((item) => item.id !== track.id);
          if (lockedCount > 0) {
            const response = await regenerateUnlockedTracks(
              {
                settings: { ...snapshot.settings, bars: track.bars },
                tracks: snapshot.tracks,
                target_track_ids: [track.id],
                variation: regenVariationRef.current++,
                reference_id: snapshot.selectedReferenceId,
              },
              controller.signal,
            );
            if (controller.signal.aborted) {
              return;
            }
            const updatedTrack = response.tracks.find((item) => item.id === track.id);
            if (updatedTrack) {
              replaceTrackContentWithUndo(track.id, updatedTrack);
            }
            if (response.warnings.length > 0) {
              setErrorMessage(response.warnings.join(" "));
            }
          } else {
            const response = await generateTrack(
              {
                settings: { ...snapshot.settings, bars: track.bars },
                prompt,
                instrument_id: track.instrument_id,
                existing_tracks: otherTracks,
                reference_id: snapshot.selectedReferenceId,
              },
              controller.signal,
            );
            if (controller.signal.aborted) {
              return;
            }
            if (response.track.bars > latestRef.current.masterBars) {
              stopChordPreview();
            }
            replaceTrackContentWithUndo(track.id, response.track);
          }
        } catch (err: unknown) {
          if (isAbortError(err, controller.signal)) {
            return;
          }
          setErrorMessage(getErrorMessage(err, "Failed to regenerate track."));
        } finally {
          if (trackOpAbortByIdRef.current.get(track.id) === controller) {
            trackOpAbortByIdRef.current.delete(track.id);
            updateIdSet(setRegeneratingTrackIds, track.id, false);
          }
        }
      })();
    },
    [replaceTrackContentWithUndo, setErrorMessage, stopChordPreview],
  );

  const handleRegenerateUnlocked = useCallback(async (): Promise<void> => {
    if (isRegeneratingUnlocked || isResyncingTracks || tracks.length === 0) {
      return;
    }
    const targetIds = tracks
      .filter((t) => normalizeLockedBars(t.locked_bars, t.bars).length < t.bars)
      .map((t) => t.id);
    if (targetIds.length === 0) {
      return;
    }
    const controller = new AbortController();
    regenUnlockedAbortRef.current = controller;
    regenUnlockedTargetIdsRef.current = targetIds;
    setErrorMessage(null);
    setIsRegeneratingUnlocked(true);
    updateIdSet(setRegeneratingTrackIds, targetIds, true);
    try {
      const response = await regenerateUnlockedTracks(
        {
          settings: { ...settings, bars: masterBars },
          tracks,
          variation: regenVariationRef.current++,
          reference_id: selectedReferenceId,
        },
        controller.signal,
      );
      if (controller.signal.aborted) {
        return;
      }
      const regenSet = new Set(response.regenerated_track_ids);
      const tracksToReplace = response.tracks.filter((item) => regenSet.has(item.id));
      if (tracksToReplace.length > 0) {
        replaceTracksWithUndo(tracksToReplace);
        showToast(
          `Regenerated unlocked bars (${tracksToReplace.length} ${tracksToReplace.length === 1 ? "track" : "tracks"})`,
        );
      }
      if (response.warnings.length > 0) {
        setErrorMessage(response.warnings.join(" "));
      }
    } catch (err: unknown) {
      if (isAbortError(err, controller.signal)) {
        return;
      }
      setErrorMessage(getErrorMessage(err, "Failed to regenerate unlocked bars."));
    } finally {
      if (regenUnlockedAbortRef.current === controller) {
        regenUnlockedAbortRef.current = null;
        regenUnlockedTargetIdsRef.current = [];
        setIsRegeneratingUnlocked(false);
        updateIdSet(setRegeneratingTrackIds, targetIds, false);
      }
    }
  }, [
    isRegeneratingUnlocked,
    isResyncingTracks,
    masterBars,
    replaceTracksWithUndo,
    selectedReferenceId,
    setErrorMessage,
    settings,
    showToast,
    tracks,
  ]);

  const handleExtendTrack = useCallback(
    (track: TrackData): void => {
      const current = latestRef.current;
      if (
        track.bars !== 4 ||
        current.refiningTrackIds.has(track.id) ||
        current.regeneratingTrackIds.has(track.id) ||
        current.extendingTrackIds.has(track.id)
      ) {
        return;
      }
      const controller = new AbortController();
      trackOpAbortByIdRef.current.set(track.id, controller);
      setErrorMessage(null);
      updateIdSet(setExtendingTrackIds, track.id, true);

      void (async () => {
        try {
          const snapshot = latestRef.current;
          const otherTracks = snapshot.tracks.filter((item) => item.id !== track.id);
          const response = await extendTrack(
            {
              settings: snapshot.settings,
              target_track: track,
              other_tracks: otherTracks,
              reference_id: snapshot.selectedReferenceId,
            },
            controller.signal,
          );
          if (controller.signal.aborted) {
            return;
          }
          if (response.track.bars > latestRef.current.masterBars) {
            stopChordPreview();
          }
          replaceTrackContentWithUndo(track.id, response.track);
        } catch (err: unknown) {
          if (isAbortError(err, controller.signal)) {
            return;
          }
          setErrorMessage(getErrorMessage(err, "Failed to extend track."));
        } finally {
          if (trackOpAbortByIdRef.current.get(track.id) === controller) {
            trackOpAbortByIdRef.current.delete(track.id);
            updateIdSet(setExtendingTrackIds, track.id, false);
          }
        }
      })();
    },
    [replaceTrackContentWithUndo, setErrorMessage, stopChordPreview],
  );

  const handleUndoTrack = useCallback(
    (trackId: string) => {
      const current = latestRef.current;
      const remaining = current.tracks.map((item) =>
        item.id === trackId && current.undoByTrackId[trackId] ? current.undoByTrackId[trackId] : item,
      );
      const nextBars = getMasterBars(remaining, current.settings.bars);
      if (nextBars !== current.masterBars) {
        stopChordPreview();
        pruneChordBarStateForBars(nextBars);
      }
      undoTrack(trackId);
    },
    [pruneChordBarStateForBars, stopChordPreview, undoTrack],
  );

  const handleDuplicateTrack = useCallback(
    (trackId: string) => {
      const copy = duplicateTrack(trackId);
      if (copy) {
        showToast(`Duplicated ${copy.name}`);
      }
    },
    [duplicateTrack, showToast],
  );

  const handleDeleteTrack = useCallback(
    (trackId: string) => {
      const current = latestRef.current;
      const deletedIndex = current.tracks.findIndex((item) => item.id === trackId);
      const deletedTrack = deletedIndex >= 0 ? current.tracks[deletedIndex]! : null;
      const remaining = current.tracks.filter((item) => item.id !== trackId);
      const nextBars = getMasterBars(remaining, current.settings.bars);
      if (nextBars !== current.masterBars) {
        stopChordPreview();
        pruneChordBarStateForBars(nextBars);
      }
      deleteTrack(trackId);
      handleCancelTrackOperation(trackId);
      setSelectedTrackId((cur) => (cur === trackId ? null : cur));
      setEditingTrackId((cur) => (cur === trackId ? null : cur));
      if (remaining.length === 0) {
        setChordsDirtyForSync(false);
      }
      if (current.tracks.length === 1 && !current.drumsEnabled && current.isPlaying) {
        stopPlayback();
      }
      if (deletedTrack) {
        showToast(`Removed ${deletedTrack.name}`, {
          actionLabel: "Undo",
          durationMs: 5000,
          onAction: () => restoreTrack(deletedTrack, deletedIndex),
        });
      }
    },
    [
      deleteTrack,
      handleCancelTrackOperation,
      pruneChordBarStateForBars,
      restoreTrack,
      setChordsDirtyForSync,
      showToast,
      stopChordPreview,
      stopPlayback,
    ],
  );

  const handleExportFullMidi = useCallback(async () => {
    if (isExportingFullMidi) {
      return;
    }
    setErrorMessage(null);
    setIsExportingFullMidi(true);
    try {
      await downloadLoopMidi(settings, tracks);
      showToast("Exported full loop MIDI");
    } catch (err: unknown) {
      setErrorMessage(getErrorMessage(err, "Failed to export MIDI."));
    } finally {
      setIsExportingFullMidi(false);
    }
  }, [isExportingFullMidi, setErrorMessage, settings, showToast, tracks]);

  const handleExportTrackMidi = useCallback(
    (track: TrackData): void => {
      if (latestRef.current.exportingTrackIds.has(track.id)) {
        return;
      }
      setErrorMessage(null);
      updateIdSet(setExportingTrackIds, track.id, true);
      void (async () => {
        try {
          await downloadTrackMidi(latestRef.current.settings, track);
          showToast(`Exported ${track.name} MIDI`);
        } catch (err: unknown) {
          setErrorMessage(getErrorMessage(err, "Failed to export track MIDI."));
        } finally {
          updateIdSet(setExportingTrackIds, track.id, false);
        }
      })();
    },
    [setErrorMessage, showToast],
  );

  return {
    isGenerating,
    isGeneratingStarter,
    isComposingInstant,
    quickIdeas,
    isSuggestingIdeas,
    isUploadingRef,
    deletingReferenceIds,
    refiningTrackIds,
    regeneratingTrackIds,
    extendingTrackIds,
    isRegeneratingUnlocked,
    isExportingFullMidi,
    exportingTrackIds,
    selectedTrackId,
    editingTrackId,
    pianoRollExpanded,
    setPianoRollExpanded,
    selectedTrack,
    selectedInstrument,
    isRefiningSelected,
    editingTrackIndex,
    editingTrack,
    isEditingBusy,
    editingBusyMode,
    cancelStarterGroove,
    handleCancelGenerate,
    handleCancelTrackOperation,
    handleCancelRegenerateUnlocked,
    resetTrackState,
    reconcileTrackSelection,
    handleRefreshIdeas,
    handleSelectGenre,
    handleRegenerateStarter,
    handleSelectTrack,
    handleClearSelection,
    handleOpenPianoRoll,
    handleClosePianoRoll,
    handleUploadReference,
    handleDeleteReference,
    handleGenerateTrack,
    handleComposeInstant,
    handleRefineTrack,
    handleRegenerateTrack,
    handleRegenerateUnlocked,
    handleExtendTrack,
    handleUndoTrack,
    handleDuplicateTrack,
    handleDeleteTrack,
    handleExportFullMidi,
    handleExportTrackMidi,
  };
}
