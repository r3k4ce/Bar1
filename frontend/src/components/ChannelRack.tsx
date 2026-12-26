import {
  ChevronDown,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  Fragment,
  Suspense,
  lazy,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from "react";
import type { PlayheadStore } from "../audio/playheadStore";
import { useAnnounceOnChange, useLiveAnnouncer } from "../state/useLiveAnnouncer";
import type {
  ActiveChordMeta,
  ChordAlternative,
  ChordProgressionItem,
  ChordSpice,
  ConfigStatus,
  GenreOption,
  InstrumentOption,
  LoopBars,
  ResyncMode,
  SymbolicRole,
  TrackData,
} from "../types/music";
import { normalizeLockedBars } from "../music/barLocks";
import { isValidChordBar } from "../music/chords";
import { isSymbolicBackingTrack } from "../music/trackRoles";
import { ChannelRow, TRACK_DRAG_MIME, type TrackReorderControl } from "./ChannelRow";
import { IconButton } from "./IconButton";
import {
  RACK_CENTER_COL,
  RACK_CHORD_LABEL,
  RACK_CHORD_ROW,
  RACK_LEFT_COL,
  RACK_RIGHT_COL,
  RACK_THREE_COL_ROW,
} from "./rackLayout";

const ChordBarAlternatives = lazy(() =>
  import("./ChordBarAlternatives").then((module) => ({ default: module.ChordBarAlternatives })),
);
const ChordDrawer = lazy(() =>
  import("./ChordDrawer").then((module) => ({ default: module.ChordDrawer })),
);

export interface ChannelRackProps {
  displayBars: LoopBars;
  chords: string[];
  isSuggesting: boolean;
  isPreviewingChords?: boolean;
  previewChordBarIndex?: number | null;
  tracks: TrackData[];
  selectedTrackId: string | null;
  editingTrackId?: string | null;
  undoByTrackId: Record<string, TrackData>;
  refiningTrackIds: ReadonlySet<string>;
  regeneratingTrackIds?: ReadonlySet<string>;
  extendingTrackIds?: ReadonlySet<string>;
  exportingTrackIds?: ReadonlySet<string>;
  isPlaying: boolean;
  currentBeat?: number;
  playheadStore?: PlayheadStore;
  instruments?: InstrumentOption[];
  previewingProgressionKey?: string | null;
  instrumentById(id: string): InstrumentOption | undefined;
  onUpdateChordBar(barIndex: number, symbol: string): void;
  onSuggestChords(): void;
  onClearChords(): void;
  onToggleChordPreview?: () => void;
  onToggleMute(trackId: string): void;
  onToggleSolo(trackId: string): void;
  onVolumeChange(trackId: string, volume: number): void;
  onPanChange?(trackId: string, pan: number): void;
  onReverbSendChange?(trackId: string, reverbSend: number): void;
  onEqLowChange?(trackId: string, eqLowDb: number): void;
  onEqHighChange?(trackId: string, eqHighDb: number): void;
  onShiftOctave(trackId: string, deltaOctaves: number): void;
  onExtend(track: TrackData): void;
  onRegenerate(track: TrackData): void;
  onUndo(trackId: string): void;
  onDelete(trackId: string): void;
  onDownloadMidi(track: TrackData): void;
  onSelect(trackId: string): void;
  onEditNotes?(trackId: string): void;
  onChangeInstrument?(trackId: string, instrumentId: string): void;
  onRenameTrack?(trackId: string, name: string): void;
  onDuplicateTrack?(trackId: string): void;
  onReorderTracks?(fromIndex: number, toIndex: number): void;
  chordDrawerOpen?: boolean;
  chordGenreLabel?: string;
  chordGenreInferred?: boolean;
  chordKeyLabel?: string;
  chordSpice?: ChordSpice;
  activeChordMeta?: ActiveChordMeta | null;
  lockedChordBars?: ReadonlySet<number>;
  chordProgressions?: ChordProgressionItem[];
  isLoadingChordLibrary?: boolean;
  isTransformingChords?: boolean;
  isAssistingChords?: boolean;
  isDetectingChords?: boolean;
  configStatus?: ConfigStatus;
  apiKeyConfigured?: boolean;
  activeAlternativesBarIndex?: number | null;
  barAlternatives?: ChordAlternative[];
  isLoadingAlternatives?: boolean;
  showResyncBanner?: boolean;
  isResyncingTracks?: boolean;
  onToggleChordDrawer?: () => void;
  onDetectChords?: () => void;
  onToggleChordLock?: (barIndex: number) => void;
  onOpenBarAlternatives?: (barIndex: number) => void;
  onCloseBarAlternatives?: () => void;
  onPreviewSingleChord?: (symbol: string) => void;
  onSelectAlternative?: (barIndex: number, symbol: string) => void;
  onChangeChordSpice?: (spice: ChordSpice) => void;
  onRespiceChords?: () => void;
  onPreviewProgression?: (chords: string[]) => void;
  onApplyProgression?: (item: ChordProgressionItem) => void;
  onAssistChords?: (prompt: string, forceLlm: boolean) => void;
  onResyncTracks?: (mode: ResyncMode) => void;
  onDismissResyncBanner?: () => void;
  isRegeneratingUnlocked?: boolean;
  onToggleTrackBarLock?: (trackId: string, barIndex: number) => void;
  onToggleAllTracksBarLock?: (barIndex: number) => void;
  onClearAllTrackBarLocks?: () => void;
  onRegenerateUnlocked?: () => void;
  isImportingMidi?: boolean;
  onDropMidiFile?: (file: File) => void;
  onCancelTrackOperation?: (trackId: string) => void;
  onCancelRegenerateUnlocked?: () => void;
  genres?: GenreOption[];
  isGeneratingStarter?: boolean;
  activeStarterGenreId?: string | null;
  isComposingInstant?: boolean;
  activeInstantRole?: SymbolicRole | null;
  onSelectGenre?: (genreId: string) => void;
  onComposeInstant?: (role: SymbolicRole, instrumentId: string | null) => Promise<void> | void;
}

const SKELETON_GENRE_BAR_WIDTHS: readonly (readonly [string, string])[] = [
  ["w-28", "w-14"],
  ["w-24", "w-16"],
  ["w-32", "w-14"],
  ["w-24", "w-16"],
  ["w-20", "w-14"],
  ["w-28", "w-16"],
];

const CAPTION_BUTTON_BASE_CLASS =
  "mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 whitespace-nowrap rounded-[var(--mc-radius-compact)] border px-2 py-0.5 text-[0.53125rem] transition focus-visible:border-[var(--mc-control-border-focus)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40";

const CAPTION_BUTTON_CLASS = `${CAPTION_BUTTON_BASE_CLASS} border-[var(--mc-control-border-caption)] text-[var(--mc-text-on-caption)] hover:border-[var(--mc-text-primary)] hover:text-[var(--mc-text-primary)]`;

const RESYNC_PRIMARY_BUTTON_CLASS =
  "mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 whitespace-nowrap rounded-[var(--mc-radius-compact)] border border-[var(--mc-orange-border)] bg-[var(--mc-orange)] px-2 py-0.5 text-[0.5625rem] font-bold text-[var(--mc-shell)] transition hover:bg-[var(--mc-orange-hover)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40";

const AI_RESYNC_DISABLED_TOOLTIP =
  "AI is not configured — melody re-sync unavailable";

const CHORD_CELL_CLASS =
  "mc-mono mc-focus-ring min-h-[var(--mc-control-h-standard)] w-full min-w-0 rounded-[var(--mc-radius-compact)] border bg-transparent px-1 text-center text-[0.8125rem] font-bold leading-none text-[#e8c47a] placeholder:text-[var(--mc-text-placeholder)] transition focus-visible:border-[var(--mc-control-border-focus)]";

const EMPTY_LOCKED_BARS: ReadonlySet<number> = new Set();
const EMPTY_ALTERNATIVES: ChordAlternative[] = [];
const EMPTY_PROGRESSIONS: ChordProgressionItem[] = [];
const EMPTY_GENRES: GenreOption[] = [];

const FEATURED_GENRE_IDS = [
  "lofi_neosoul",
  "deep_house",
  "synthwave",
  "jazz_swing",
  "funk",
  "trap_dark_rnb",
] as const;

const STARTER_INSTANT_ROLES: readonly { role: SymbolicRole; label: string }[] = [
  { role: "chords", label: "Chords" },
  { role: "pad", label: "Pad" },
  { role: "bass", label: "Bass" },
  { role: "arp", label: "Arp" },
];

function selectFeaturedGenres(genres: GenreOption[], limit = 6): GenreOption[] {
  if (genres.length <= limit) {
    return genres;
  }
  const byId = new Map(genres.map((genre) => [genre.id, genre]));
  const picked: GenreOption[] = [];
  const pickedIds = new Set<string>();
  for (const id of FEATURED_GENRE_IDS) {
    const match = byId.get(id);
    if (match) {
      picked.push(match);
      pickedIds.add(id);
      if (picked.length >= limit) {
        return picked;
      }
    }
  }
  for (const genre of genres) {
    if (!pickedIds.has(genre.id)) {
      picked.push(genre);
      if (picked.length >= limit) {
        break;
      }
    }
  }
  return picked;
}

export const ChannelRack = memo(function ChannelRack({
  displayBars,
  chords,
  isSuggesting,
  isPreviewingChords = false,
  previewChordBarIndex = null,
  tracks,
  selectedTrackId,
  editingTrackId = null,
  undoByTrackId,
  refiningTrackIds,
  regeneratingTrackIds,
  extendingTrackIds,
  exportingTrackIds,
  isPlaying,
  currentBeat,
  playheadStore,
  instruments,
  previewingProgressionKey = null,
  instrumentById,
  onUpdateChordBar,
  onSuggestChords,
  onClearChords,
  onToggleChordPreview,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onPanChange,
  onReverbSendChange,
  onEqLowChange,
  onEqHighChange,
  onShiftOctave,
  onExtend,
  onRegenerate,
  onUndo,
  onDelete,
  onDownloadMidi,
  onSelect,
  onEditNotes,
  onChangeInstrument,
  onRenameTrack,
  onDuplicateTrack,
  onReorderTracks,
  chordDrawerOpen = false,
  chordGenreLabel = "Genre",
  chordGenreInferred = false,
  chordKeyLabel = "",
  chordSpice = "lush",
  activeChordMeta = null,
  lockedChordBars = EMPTY_LOCKED_BARS,
  chordProgressions = EMPTY_PROGRESSIONS,
  isLoadingChordLibrary = false,
  isTransformingChords = false,
  isAssistingChords = false,
  isDetectingChords = false,
  configStatus = "ready",
  apiKeyConfigured = true,
  activeAlternativesBarIndex = null,
  barAlternatives = EMPTY_ALTERNATIVES,
  isLoadingAlternatives = false,
  showResyncBanner = false,
  isResyncingTracks = false,
  onToggleChordDrawer,
  onDetectChords,
  onToggleChordLock,
  onOpenBarAlternatives,
  onCloseBarAlternatives,
  onPreviewSingleChord,
  onSelectAlternative,
  onChangeChordSpice,
  onRespiceChords,
  onPreviewProgression,
  onApplyProgression,
  onAssistChords,
  onResyncTracks,
  onDismissResyncBanner,
  isRegeneratingUnlocked = false,
  onToggleTrackBarLock,
  onToggleAllTracksBarLock,
  onClearAllTrackBarLocks,
  onRegenerateUnlocked,
  isImportingMidi = false,
  onDropMidiFile,
  onCancelTrackOperation,
  onCancelRegenerateUnlocked,
  genres = EMPTY_GENRES,
  isGeneratingStarter = false,
  activeStarterGenreId = null,
  isComposingInstant = false,
  activeInstantRole = null,
  onSelectGenre,
  onComposeInstant,
}: ChannelRackProps) {
  const hasSolo = useMemo(() => tracks.some((item) => item.solo), [tracks]);
  const announce = useLiveAnnouncer();
  const rackSectionRef = useRef<HTMLElement | null>(null);
  const alternativesTriggerRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const [draggingTrackId, setDraggingTrackId] = useState<string | null>(null);
  const [dropInsertIndex, setDropInsertIndex] = useState<number | null>(null);
  const draggingTrackIdRef = useRef<string | null>(null);
  const dropInsertIndexRef = useRef<number | null>(null);
  const pendingFocusRef = useRef<{ trackId: string; control: TrackReorderControl } | null>(null);

  const canReorderTracks = Boolean(onReorderTracks) && tracks.length > 1;
  const draggingTrackIndex = useMemo(
    () => (draggingTrackId ? tracks.findIndex((item) => item.id === draggingTrackId) : -1),
    [draggingTrackId, tracks],
  );

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) {
      return;
    }
    pendingFocusRef.current = null;
    const section = rackSectionRef.current;
    if (!section) {
      return;
    }
    const buttons = section.querySelectorAll<HTMLButtonElement>("[data-track-reorder-control]");
    const preferredKey = `${pending.trackId}:${pending.control}`;
    const fallbackKey = `${pending.trackId}:handle`;
    let preferred: HTMLButtonElement | null = null;
    let fallback: HTMLButtonElement | null = null;
    for (const button of buttons) {
      const key = button.getAttribute("data-track-reorder-control");
      if (key === preferredKey) {
        preferred = button;
      } else if (key === fallbackKey) {
        fallback = button;
      }
    }
    const target = preferred && !preferred.disabled ? preferred : fallback;
    target?.focus();
  }, [tracks]);

  const clearTrackDragState = useCallback(() => {
    draggingTrackIdRef.current = null;
    dropInsertIndexRef.current = null;
    setDraggingTrackId(null);
    setDropInsertIndex(null);
  }, []);

  const handleMoveTrack = useCallback(
    (trackId: string, direction: -1 | 1, source: TrackReorderControl) => {
      if (!onReorderTracks) {
        return;
      }
      const fromIndex = tracks.findIndex((item) => item.id === trackId);
      if (fromIndex < 0) {
        return;
      }
      const toIndex = fromIndex + direction;
      if (toIndex < 0 || toIndex >= tracks.length) {
        return;
      }
      const movedTrack = tracks[fromIndex]!;
      const nextFocusControl: TrackReorderControl =
        source === "up" && toIndex === 0
          ? "handle"
          : source === "down" && toIndex === tracks.length - 1
            ? "handle"
            : source;
      pendingFocusRef.current = { trackId, control: nextFocusControl };
      onReorderTracks(fromIndex, toIndex);
      announce(`Moved ${movedTrack.name} to position ${toIndex + 1} of ${tracks.length}`);
    },
    [announce, onReorderTracks, tracks],
  );

  const handleTrackDragStart = useCallback(
    (trackId: string, _index: number, event: ReactDragEvent<HTMLElement>) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(TRACK_DRAG_MIME, trackId);
      draggingTrackIdRef.current = trackId;
      dropInsertIndexRef.current = null;
      setDraggingTrackId(trackId);
      setDropInsertIndex(null);
    },
    [],
  );

  const computeRowInsertIndex = useCallback(
    (rowIndex: number, event: ReactDragEvent<HTMLDivElement>, sourceId: string | null) => {
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.height > 0) {
        return event.clientY < rect.top + rect.height / 2 ? rowIndex : rowIndex + 1;
      }
      const fromIndex = sourceId ? tracks.findIndex((item) => item.id === sourceId) : -1;
      return fromIndex >= 0 && fromIndex < rowIndex ? rowIndex + 1 : rowIndex;
    },
    [tracks],
  );

  const handleTrackDragOver = useCallback(
    (rowIndex: number, event: ReactDragEvent<HTMLDivElement>) => {
      if (!canReorderTracks) {
        return;
      }
      const types = Array.from(event.dataTransfer.types ?? []);
      if (types.includes("Files")) {
        return;
      }
      const sourceId = draggingTrackIdRef.current;
      if (!sourceId && !types.includes(TRACK_DRAG_MIME)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      const nextInsertIndex = computeRowInsertIndex(rowIndex, event, sourceId);
      if (dropInsertIndexRef.current !== nextInsertIndex) {
        dropInsertIndexRef.current = nextInsertIndex;
        setDropInsertIndex(nextInsertIndex);
      }
    },
    [canReorderTracks, computeRowInsertIndex],
  );

  const handleTrackDrop = useCallback(
    (rowIndex: number, event: ReactDragEvent<HTMLDivElement>) => {
      const types = Array.from(event.dataTransfer.types ?? []);
      if (types.includes("Files")) {
        return;
      }
      const sourceId =
        draggingTrackIdRef.current || event.dataTransfer.getData(TRACK_DRAG_MIME) || null;
      if (!sourceId || !onReorderTracks) {
        clearTrackDragState();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const fromIndex = tracks.findIndex((item) => item.id === sourceId);
      const insertIndex =
        dropInsertIndexRef.current ?? computeRowInsertIndex(rowIndex, event, sourceId);
      clearTrackDragState();
      if (fromIndex < 0) {
        return;
      }
      if (insertIndex === fromIndex || insertIndex === fromIndex + 1) {
        return;
      }
      const toIndex = insertIndex > fromIndex ? insertIndex - 1 : insertIndex;
      if (toIndex < 0 || toIndex >= tracks.length || toIndex === fromIndex) {
        return;
      }
      const movedTrack = tracks[fromIndex]!;
      onReorderTracks(fromIndex, toIndex);
      announce(`Moved ${movedTrack.name} to position ${toIndex + 1} of ${tracks.length}`);
    },
    [announce, clearTrackDragState, computeRowInsertIndex, onReorderTracks, tracks],
  );

  const visibleDropInsertIndex =
    dropInsertIndex !== null &&
    draggingTrackIndex !== -1 &&
    dropInsertIndex !== draggingTrackIndex &&
    dropInsertIndex !== draggingTrackIndex + 1
      ? dropInsertIndex
      : null;
  const resyncBannerVisible = showResyncBanner && tracks.length > 0;
  useAnnounceOnChange(
    resyncBannerVisible,
    isResyncingTracks
      ? "Re-syncing tracks to match updated chords…"
      : "Chords updated — re-sync existing tracks to match.",
  );
  useAnnounceOnChange(isGeneratingStarter, "Generating starter groove…");
  const visibleChords = chords.slice(0, displayBars);
  const hasChords = visibleChords.some((chord) => chord.trim().length > 0);
  const invalidChordBars = Array.from({ length: displayBars }, (_, idx) => {
    const trimmed = (chords[idx] ?? "").trim();
    return trimmed.length > 0 && !isValidChordBar(trimmed)
      ? { barNumber: idx + 1, symbol: trimmed }
      : null;
  }).filter((item): item is { barNumber: number; symbol: string } => item !== null);
  const hasLockedBars = Array.from(lockedChordBars).some(
    (idx) => idx >= 0 && idx < displayBars,
  );

  let symbolicCount = 0;
  let aiCount = 0;
  let totalLockedSlots = 0;
  let totalUnlockedSlots = 0;
  let unlockedAiCount = 0;
  if (tracks.length > 0) {
    for (const track of tracks) {
      const isSym = isSymbolicBackingTrack(track, instrumentById(track.instrument_id));
      if (showResyncBanner) {
        if (isSym) {
          symbolicCount += 1;
        } else {
          aiCount += 1;
        }
      }
      const trackLockedCount = normalizeLockedBars(track.locked_bars, track.bars).length;
      totalLockedSlots += trackLockedCount;
      const trackUnlockedCount = Math.max(0, track.bars - trackLockedCount);
      totalUnlockedSlots += trackUnlockedCount;
      if (trackUnlockedCount > 0 && !isSym) {
        unlockedAiCount += 1;
      }
    }
  }
  const aiResyncDisabled = isResyncingTracks || !apiKeyConfigured;
  const aiResyncTitle = !apiKeyConfigured ? AI_RESYNC_DISABLED_TOOLTIP : undefined;
  const hasAnyLockedLayerBar = totalLockedSlots > 0;
  const hasAnyUnlockedLayerBar = totalUnlockedSlots > 0;
  const needsApiKeyForRegenUnlocked = unlockedAiCount > 0 && !apiKeyConfigured;
  const regenUnlockedDisabled =
    !hasAnyLockedLayerBar ||
    !hasAnyUnlockedLayerBar ||
    isRegeneratingUnlocked ||
    isResyncingTracks ||
    needsApiKeyForRegenUnlocked;
  const regenUnlockedTitle = needsApiKeyForRegenUnlocked
    ? "AI is not configured — cannot regenerate AI tracks"
    : !hasAnyLockedLayerBar
      ? "Lock at least one bar to regenerate unlocked bars"
      : !hasAnyUnlockedLayerBar
        ? "All bars are locked — unlock a bar to regenerate"
        : "Regenerate all unlocked bars across tracks while keeping locked bars";
  const showLayerBarControls =
    tracks.length > 0 &&
    Boolean(onToggleAllTracksBarLock || onRegenerateUnlocked || onClearAllTrackBarLocks);
  const featuredGenres = useMemo(() => selectFeaturedGenres(genres, 6), [genres]);
  const isStarterBusy = isGeneratingStarter || isComposingInstant;
  const showStarterGenreSkeletons = configStatus === "loading" && featuredGenres.length === 0;
  const hasSpecificStarterTarget = Boolean(
    (isGeneratingStarter && activeStarterGenreId) || (isComposingInstant && activeInstantRole),
  );

  return (
    <section
      ref={rackSectionRef}
      aria-labelledby="track-rack-heading"
      onDragOver={
        onDropMidiFile
          ? (event) => {
              if (Array.from(event.dataTransfer.types).includes("Files")) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }
            }
          : undefined
      }
      onDrop={
        onDropMidiFile
          ? (event) => {
              const file = event.dataTransfer.files?.[0];
              if (!file) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              onDropMidiFile(file);
            }
          : undefined
      }
      className={`rounded-[var(--mc-radius-compact)] border border-[var(--mc-seam)] bg-[var(--mc-panel)] ${
        tracks.length === 0 ? "flex flex-1 flex-col" : ""
      }`}
    >
      <div
        className="flex flex-wrap items-center gap-2 rounded-t-[var(--mc-radius-compact)] border-b border-[var(--mc-seam-2)] px-2 py-1"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--mc-caption-1), var(--mc-caption-2))",
        }}
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--mc-green)]" aria-hidden="true" />
        <h2
          id="track-rack-heading"
          className="mc-mono text-[0.625rem] font-bold uppercase tracking-[0.08em] text-[var(--mc-text-on-caption)]"
        >
          TRACK RACK — {displayBars} BARS
        </h2>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <button
            type="button"
            aria-label="Chords drawer"
            aria-expanded={chordDrawerOpen}
            onClick={onToggleChordDrawer}
            className={
              chordDrawerOpen
                ? `${CAPTION_BUTTON_BASE_CLASS} border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]`
                : CAPTION_BUTTON_CLASS
            }
          >
            <ChevronDown
              className={`h-2.5 w-2.5 transition-transform ${
                chordDrawerOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
            Chords
          </button>
          {tracks.length > 0 && onDetectChords && (
            <button
              type="button"
              disabled={isDetectingChords}
              onClick={onDetectChords}
              title="Infer chord progression from current rack tracks"
              className={CAPTION_BUTTON_CLASS}
            >
              {isDetectingChords ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="h-2.5 w-2.5" aria-hidden="true" />
              )}
              Detect
            </button>
          )}
          <button
            type="button"
            disabled={isSuggesting}
            onClick={onSuggestChords}
            className={CAPTION_BUTTON_CLASS}
          >
            <Shuffle className="h-2.5 w-2.5" aria-hidden="true" />
            {hasChords ? "Shuffle Chords" : "Suggest Chords"}
          </button>
          {hasChords && (
            <button
              type="button"
              aria-label="Clear chord chart"
              onClick={onClearChords}
              className={CAPTION_BUTTON_CLASS}
            >
              <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      </div>

      <div className={`${RACK_CHORD_ROW} border-b border-[var(--mc-seam-2)] bg-[var(--mc-row)] px-1.5 py-1`}>
        <div className={`${RACK_CHORD_LABEL} rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg-elevated)] px-2 py-1 text-[0.5625rem] font-semibold uppercase tracking-[0.08em] text-[var(--mc-text-body)] md:py-0`}>
          <div className="flex min-w-0 flex-1 flex-row items-center gap-1.5 md:flex-col md:items-start md:justify-center md:gap-0">
            <span className="shrink-0 leading-none">CHORDS</span>
            {activeChordMeta?.title && (
              <span
                title={activeChordMeta.feeling ?? undefined}
                className="truncate text-[0.46875rem] font-medium normal-case tracking-normal text-[#e8c47a] md:mt-0.5 md:w-full"
              >
                {activeChordMeta.title}
              </span>
            )}
          </div>
          <IconButton
            aria-label={isPreviewingChords ? "Stop chord preview" : "Preview chord progression"}
            title={isPreviewingChords ? "Stop chord preview" : "Preview chord progression"}
            disabled={!isPreviewingChords && !hasChords}
            onClick={onToggleChordPreview}
            className="group/preview disabled:opacity-40"
          >
            <span
              aria-hidden="true"
              className={`inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] border transition ${
                isPreviewingChords
                  ? "border-[var(--mc-orange)] bg-[var(--mc-orange)]/20 text-[var(--mc-orange)] group-hover/preview:bg-[var(--mc-orange)]/30"
                  : "border-[var(--mc-control-border)] bg-[#3b3b3b] text-[#d4d4d4] group-hover/preview:border-[var(--mc-text-secondary)] group-hover/preview:text-white"
              }`}
            >
              {isPreviewingChords ? (
                <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
              )}
            </span>
          </IconButton>
        </div>
        <div
          className={
            displayBars === 4
              ? "grid w-full min-w-0 grid-cols-2 gap-1 sm:grid-cols-4 md:flex-1"
              : "grid w-full min-w-0 grid-cols-2 gap-1 sm:grid-cols-4 md:flex-1 md:grid-cols-8"
          }
        >
          {Array.from({ length: displayBars }, (_, idx) => {
            const value = chords[idx] ?? "";
            const isActivePreviewBar = previewChordBarIndex === idx;
            const isLocked = lockedChordBars.has(idx);
            const isAlternativesOpen = activeAlternativesBarIndex === idx;
            const roman = activeChordMeta?.romanNumerals[idx]?.trim() ?? "";
            const isInvalidChord = value.trim().length > 0 && !isValidChordBar(value);
            const mirroredPlaceholder =
              displayBars === 8 && idx >= 4 && !value.trim() && chords[idx - 4]?.trim()
                ? chords[idx - 4]!.trim()
                : "—";
            return (
              <div
                key={idx}
                className={`group/bar relative flex min-w-0 flex-col justify-between rounded-[2px] border transition ${
                  displayBars === 8 ? "px-1 py-1" : "px-1.5 py-1"
                } ${
                  isActivePreviewBar
                    ? "border-[var(--mc-orange)]/75 bg-[#2a251d]"
                    : isInvalidChord
                      ? "border-rose-500/75 bg-[#2a1f22]"
                      : isLocked
                        ? "border-amber-500/60 bg-[#25211a]"
                        : "border-[var(--mc-seam-2)] bg-[var(--mc-lane)]"
                }`}
              >
                <div className="mb-0.5 flex h-6 items-center justify-between gap-0.5 overflow-hidden pl-0.5 pr-0">
                  <div className="mc-mono flex min-w-0 items-center gap-1 truncate text-[0.53125rem] uppercase leading-none tracking-[0.05em] text-[var(--mc-text-muted)]">
                    <label
                      htmlFor={`chord-bar-${idx + 1}`}
                      className="shrink-0 cursor-pointer font-semibold"
                    >
                      Bar {idx + 1}
                    </label>
                    {roman && (
                      <span className="min-w-0 truncate normal-case tracking-normal text-[#b59c6a]">
                        {roman}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton
                      aria-label={`Lock bar ${idx + 1}`}
                      aria-pressed={isLocked}
                      title={isLocked ? `Unlock bar ${idx + 1}` : `Lock bar ${idx + 1}`}
                      onClick={() => onToggleChordLock?.(idx)}
                      className={
                        isLocked
                          ? "border-amber-500/60 bg-[var(--mc-orange)]/20 text-[var(--mc-orange)] hover:bg-[var(--mc-orange)]/30"
                          : "border-[var(--mc-control-border)] bg-[#2a2a2e] text-[var(--mc-text-muted)] hover:border-[#52525b] hover:text-[#e2e2e2]"
                      }
                    >
                      <Lock className="h-3 w-3" aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      ref={(el) => {
                        alternativesTriggerRefs.current[idx] = el;
                      }}
                      aria-label={`Alternatives for bar ${idx + 1}`}
                      aria-expanded={isAlternativesOpen}
                      title={`Chord alternatives for Bar ${idx + 1}`}
                      onClick={() => onOpenBarAlternatives?.(idx)}
                      className={
                        isAlternativesOpen
                          ? "border-[var(--mc-orange)]/60 bg-[#3a3a40] text-[var(--mc-orange)]"
                          : "border-[var(--mc-control-border)] bg-[#2a2a2e] text-[var(--mc-text-muted)] hover:border-[#52525b] hover:text-[#e2e2e2]"
                      }
                    >
                      <ChevronDown className="h-3 w-3" aria-hidden="true" />
                    </IconButton>
                  </div>
                </div>
                <input
                  id={`chord-bar-${idx + 1}`}
                  type="text"
                  value={value}
                  data-locked={isLocked ? "true" : "false"}
                  aria-invalid={isInvalidChord ? "true" : undefined}
                  aria-describedby={isInvalidChord ? `chord-bar-${idx + 1}-error` : undefined}
                  title={
                    isInvalidChord ? `Unrecognized chord symbol: "${value.trim()}"` : undefined
                  }
                  onChange={(event) => onUpdateChordBar(idx, event.target.value)}
                  placeholder={mirroredPlaceholder}
                  className={`${CHORD_CELL_CLASS} ${
                    isActivePreviewBar
                      ? "border-[var(--mc-orange)] ring-1 ring-[var(--mc-orange)]/40"
                      : isInvalidChord
                        ? "border-rose-500/75 text-rose-200"
                        : isLocked
                          ? "border-amber-500/40 bg-[#1f1c16]"
                          : "border-transparent"
                  }`}
                />
                {isAlternativesOpen && (
                  <div
                    className={`absolute top-full z-30 mt-1 ${
                      idx >= displayBars / 2 ? "right-0" : "left-0"
                    }`}
                  >
                    <Suspense fallback={null}>
                      <ChordBarAlternatives
                        barIndex={idx}
                        currentSymbol={value}
                        nextSymbol={chords[(idx + 1) % displayBars] ?? null}
                        alternatives={barAlternatives}
                        isLoading={isLoadingAlternatives}
                        getReturnFocusElement={() => alternativesTriggerRefs.current[idx] ?? null}
                        onPreviewChord={(symbol) => onPreviewSingleChord?.(symbol)}
                        onSelectAlternative={(symbol) => {
                          if (onSelectAlternative) {
                            onSelectAlternative(idx, symbol);
                          } else {
                            onUpdateChordBar(idx, symbol);
                            onCloseBarAlternatives?.();
                          }
                        }}
                        onClose={() => onCloseBarAlternatives?.()}
                      />
                    </Suspense>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div
        aria-live="polite"
        aria-atomic="false"
        className={
          invalidChordBars.length > 0
            ? "flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-rose-500/30 bg-[#291a1d] px-2 py-1 text-[10px] leading-tight text-rose-200"
            : "sr-only"
        }
      >
        {invalidChordBars.map(({ barNumber, symbol }) => (
          <span key={barNumber} id={`chord-bar-${barNumber}-error`}>
            Bar {barNumber}: Unrecognized chord symbol &ldquo;{symbol}&rdquo;
          </span>
        ))}
      </div>

      {chordDrawerOpen && (
        <Suspense fallback={null}>
          <ChordDrawer
            genreLabel={chordGenreLabel}
            genreInferred={chordGenreInferred}
            keyLabel={chordKeyLabel}
            spice={chordSpice}
            hasChords={hasChords}
            hasLockedBars={hasLockedBars}
            progressions={chordProgressions}
            activeProgressionId={activeChordMeta?.progressionId ?? null}
            isLoadingLibrary={isLoadingChordLibrary}
            isTransforming={isTransformingChords}
            isAssisting={isAssistingChords}
            apiKeyConfigured={apiKeyConfigured}
            previewingProgressionKey={previewingProgressionKey}
            onChangeSpice={(spice) => onChangeChordSpice?.(spice)}
            onRespice={() => onRespiceChords?.()}
            onPreviewProgression={(nextChords) => onPreviewProgression?.(nextChords)}
            onApplyProgression={(item) => onApplyProgression?.(item)}
            onAssist={(prompt, forceLlm) => onAssistChords?.(prompt, forceLlm)}
          />
        </Suspense>
      )}

      {showResyncBanner && tracks.length > 0 && (
        <div
          role="region"
          aria-label="Track re-sync banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-[#2a2319] px-2 py-1 text-[0.625rem] text-[#f3dfb8]"
        >
          <span className="flex items-center gap-1.5">
            {isResyncingTracks ? (
              <Loader2 className="h-3 w-3 animate-spin text-[var(--mc-orange)]" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3 w-3 text-[var(--mc-orange)]" aria-hidden="true" />
            )}
            <span>Chords updated — re-sync existing tracks to match.</span>
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-1">
            {symbolicCount > 0 && aiCount === 0 && (
              <button
                type="button"
                disabled={isResyncingTracks}
                onClick={() => onResyncTracks?.("backing_only")}
                className={RESYNC_PRIMARY_BUTTON_CLASS}
              >
                Re-sync Tracks
              </button>
            )}
            {symbolicCount === 0 && aiCount > 0 && (
              <button
                type="button"
                disabled={aiResyncDisabled}
                title={aiResyncTitle}
                onClick={() => onResyncTracks?.("all")}
                className={RESYNC_PRIMARY_BUTTON_CLASS}
              >
                Sync Melodies (AI)
              </button>
            )}
            {symbolicCount > 0 && aiCount > 0 && (
              <>
                <button
                  type="button"
                  disabled={isResyncingTracks}
                  onClick={() => onResyncTracks?.("backing_only")}
                  className={RESYNC_PRIMARY_BUTTON_CLASS}
                >
                  Sync Backing
                </button>
                <button
                  type="button"
                  disabled={aiResyncDisabled}
                  title={aiResyncTitle}
                  onClick={() => onResyncTracks?.("all")}
                  className="mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-strong)] bg-[var(--mc-control-bg-elevated)] px-2 py-0.5 text-[0.5625rem] font-semibold text-[var(--mc-text-primary)] transition hover:border-[var(--mc-orange)] hover:text-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Sync All (+ AI Melodies)
                </button>
              </>
            )}
            <button
              type="button"
              aria-label="Dismiss re-sync banner"
              onClick={onDismissResyncBanner}
              className="mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-0.5 rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] px-1.5 py-0.5 text-[0.5625rem] text-[var(--mc-text-secondary)] transition hover:border-[var(--mc-text-primary)] hover:text-[var(--mc-text-primary)]"
            >
              <X className="h-2.5 w-2.5" aria-hidden="true" />
              Dismiss
            </button>
          </div>
        </div>
      )}

      {isImportingMidi && (
        <div
          role="status"
          aria-live="polite"
          data-testid="midi-parsing-banner"
          className="flex items-center gap-2 border-b border-[var(--mc-orange)]/40 bg-[var(--mc-orange)]/10 px-2.5 py-1.5 text-[0.6875rem] font-medium text-[var(--mc-text-primary)]"
        >
          <Loader2
            className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--mc-orange)]"
            aria-hidden="true"
          />
          <span>Parsing MIDI file…</span>
        </div>
      )}

      {tracks.length === 0 ? (
        <div
          data-testid="starter-hub"
          className="flex flex-1 items-center justify-center bg-[var(--mc-lane)] px-4 py-6"
        >
          <div className="w-full max-w-[720px] rounded-[var(--mc-radius-dialog)] border border-[var(--mc-border-default)] bg-[var(--mc-panel)] p-6 shadow-xl">
            <div className="mb-5 text-center">
              <h3 className="text-[15px] font-semibold tracking-tight text-[var(--mc-text-primary)]">
                Start a groove — no API key needed
              </h3>
              <p className="mt-1 text-xs text-[var(--mc-text-muted)]">
                Pick a genre starter pack or drop in an instant track.
              </p>
            </div>

            {showStarterGenreSkeletons ? (
              <div
                aria-busy="true"
                aria-label="Loading genre starter packs"
                data-testid="starter-genre-skeletons"
                className="mb-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3"
              >
                {SKELETON_GENRE_BAR_WIDTHS.map(([titleWidth, bpmWidth], index) => (
                  <div
                    key={index}
                    data-testid="starter-genre-skeleton-card"
                    className="flex h-[62px] flex-col justify-center gap-2 rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg)] px-3.5"
                    aria-hidden="true"
                  >
                    <div
                      className={`mc-skeleton-shimmer h-2.5 ${titleWidth} max-w-full rounded bg-[var(--mc-border-strong)]`}
                    />
                    <div
                      className={`mc-skeleton-shimmer h-2 ${bpmWidth} rounded bg-[var(--mc-border-default)]`}
                    />
                  </div>
                ))}
              </div>
            ) : (
              featuredGenres.length > 0 && (
                <div className="mb-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
                  {featuredGenres.map((genre) => {
                    const isActiveGenre =
                      isGeneratingStarter && activeStarterGenreId === genre.id;
                    const isGenreBusy =
                      isActiveGenre || (isStarterBusy && !hasSpecificStarterTarget);
                    return (
                      <button
                        key={genre.id}
                        type="button"
                        aria-disabled={isStarterBusy ? "true" : undefined}
                        aria-busy={isGenreBusy ? "true" : undefined}
                        onClick={(event) => {
                          if (isStarterBusy) {
                            event.preventDefault();
                            return;
                          }
                          onSelectGenre?.(genre.id);
                        }}
                        className={`group flex h-[62px] items-center justify-between rounded-[var(--mc-radius-standard)] border px-3.5 text-left transition ${
                          isActiveGenre
                            ? "border-[var(--mc-orange)] bg-[var(--mc-control-bg-elevated)] aria-disabled:cursor-wait"
                            : "border-[var(--mc-control-border)] bg-[var(--mc-control-bg)] hover:border-[var(--mc-text-secondary)] hover:bg-[var(--mc-control-bg-elevated)] aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        }`}
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="text-xs font-medium leading-snug text-[var(--mc-text-body)] group-hover:text-[var(--mc-text-primary)]">
                            {genre.label} ·{" "}
                            <span className="whitespace-nowrap">{genre.default_bpm} BPM</span>
                          </span>
                          {isActiveGenre && (
                            <span className="text-[10px] font-medium text-[var(--mc-orange)]">
                              Generating…
                            </span>
                          )}
                        </span>
                        {isActiveGenre ? (
                          <Loader2
                            data-testid="starter-genre-spinner"
                            className="ml-2 h-3.5 w-3.5 shrink-0 text-[var(--mc-orange)] motion-safe:animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Play
                            className="ml-2 h-3.5 w-3.5 shrink-0 fill-current text-[var(--mc-green)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )
            )}

            <div className="my-4 border-t border-[var(--mc-border-default)]" />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--mc-text-muted)]">
                OR BUILD TRACK BY TRACK
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {STARTER_INSTANT_ROLES.map(({ role, label }) => {
                  const isActiveRole = isComposingInstant && activeInstantRole === role;
                  const isRoleBusy =
                    isActiveRole || (isStarterBusy && !hasSpecificStarterTarget);
                  return (
                    <button
                      key={role}
                      type="button"
                      aria-disabled={isStarterBusy ? "true" : undefined}
                      aria-busy={isRoleBusy ? "true" : undefined}
                      onClick={(event) => {
                        if (isStarterBusy) {
                          event.preventDefault();
                          return;
                        }
                        void onComposeInstant?.(role, null);
                      }}
                      className={`inline-flex min-h-[var(--mc-control-h-standard)] items-center gap-1.5 rounded-[var(--mc-radius-compact)] border px-3.5 py-1.5 text-xs font-medium transition ${
                        isActiveRole
                          ? "border-[var(--mc-orange)] bg-[var(--mc-control-bg-hover)] text-[var(--mc-text-primary)] aria-disabled:cursor-wait"
                          : "border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] text-[var(--mc-text-body)] hover:border-[var(--mc-text-secondary)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)] aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                      }`}
                    >
                      {isActiveRole && (
                        <Loader2
                          data-testid="starter-instant-spinner"
                          className="h-3 w-3 shrink-0 text-[var(--mc-orange)] motion-safe:animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      {isActiveRole ? `${label}…` : label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          {showLayerBarControls && (
            <div
              role="region"
              aria-label="Track bar locks"
              className={`${RACK_THREE_COL_ROW} flex-wrap border-b border-[var(--mc-seam)] bg-[var(--mc-header-sub)] px-2 py-1.5 lg:flex-nowrap lg:px-1.5 lg:py-1`}
            >
              <div className={`${RACK_LEFT_COL} order-1 lg:justify-between`}>
                <span className="whitespace-nowrap text-[0.53125rem] font-bold uppercase tracking-[0.08em] text-[var(--mc-text-muted)]">
                  TRACK BARS
                </span>
                {hasAnyLockedLayerBar && (
                  <span className="mc-mono whitespace-nowrap rounded-[var(--mc-radius-compact)] border border-amber-500/40 bg-[#3a2d18] px-1 py-px text-[0.5rem] font-semibold text-[#f5c163]">
                    {totalLockedSlots} locked
                  </span>
                )}
              </div>

              <div
                className={`order-3 grid ${RACK_CENTER_COL} gap-1 lg:order-2 lg:w-auto lg:gap-0.5 ${
                  displayBars === 8 ? "grid-cols-4 sm:grid-cols-8" : "grid-cols-4"
                }`}
              >
                {Array.from({ length: displayBars }, (_, barIndex) => {
                  const eligibleTracks = tracks.filter((t) => barIndex < t.bars);
                  const lockedCount = eligibleTracks.filter((t) =>
                    (t.locked_bars ?? []).includes(barIndex),
                  ).length;
                  const state =
                    eligibleTracks.length === 0 || lockedCount === 0
                      ? "none"
                      : lockedCount === eligibleTracks.length
                        ? "all"
                        : "mixed";
                  const ariaPressed: boolean | "mixed" =
                    state === "all" ? true : state === "mixed" ? "mixed" : false;
                  const ariaLabel =
                    state === "all"
                      ? `Unlock Bar ${barIndex + 1} on all tracks`
                      : `Lock Bar ${barIndex + 1} on all tracks`;
                  const title =
                    state === "all"
                      ? `Bar ${barIndex + 1} locked on all tracks — click to unlock`
                      : state === "mixed"
                        ? `Bar ${barIndex + 1} locked on ${lockedCount}/${eligibleTracks.length} tracks — click to lock all`
                        : `Lock Bar ${barIndex + 1} on all tracks`;

                  return (
                    <button
                      key={barIndex}
                      type="button"
                      disabled={eligibleTracks.length === 0 || isRegeneratingUnlocked}
                      aria-pressed={ariaPressed}
                      aria-label={ariaLabel}
                      title={title}
                      onClick={() => onToggleAllTracksBarLock?.(barIndex)}
                      className={`mc-hit-target mc-mono relative inline-flex min-h-[var(--mc-control-h-compact)] items-center justify-center gap-0.5 rounded-[var(--mc-radius-compact)] border text-[0.5625rem] font-semibold transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35 sm:gap-1 ${
                        state === "all"
                          ? "border-amber-500/70 bg-[#3a2d18] text-[#f5c163] hover:border-amber-400"
                          : state === "mixed"
                            ? "border-dashed border-amber-500/60 bg-[#2d261a] text-[#e8be72] hover:border-amber-400"
                            : "border-[var(--mc-control-border)] bg-[var(--mc-control-bg)] text-[var(--mc-text-muted)] hover:border-[var(--mc-text-secondary)] hover:text-[var(--mc-text-body)]"
                      }`}
                    >
                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>{barIndex + 1}</span>
                      {state === "mixed" && (
                        <span
                          className="h-1 w-1 rounded-full bg-amber-400"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className={`${RACK_RIGHT_COL} order-2 justify-end gap-1 lg:order-3`}>
                <button
                  type="button"
                  disabled={regenUnlockedDisabled}
                  aria-label="Regen Unlocked bars"
                  title={regenUnlockedTitle}
                  onClick={() => onRegenerateUnlocked?.()}
                  className={
                    regenUnlockedDisabled
                      ? "mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 whitespace-nowrap rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)] px-1.5 text-[0.53125rem] font-semibold text-[var(--mc-text-muted)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-50"
                      : RESYNC_PRIMARY_BUTTON_CLASS
                  }
                >
                  {isRegeneratingUnlocked ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
                  )}
                  Regen Unlocked
                </button>
                {isRegeneratingUnlocked && onCancelRegenerateUnlocked && (
                  <button
                    type="button"
                    aria-label="Cancel regenerating unlocked bars"
                    onClick={onCancelRegenerateUnlocked}
                    className={CAPTION_BUTTON_CLASS}
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  disabled={!hasAnyLockedLayerBar || isRegeneratingUnlocked}
                  aria-label="Unlock all track bars"
                  title="Clear all track bar locks"
                  onClick={() => onClearAllTrackBarLocks?.()}
                  className={`${CAPTION_BUTTON_CLASS} whitespace-nowrap focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)]`}
                >
                  Unlock All
                </button>
              </div>
            </div>
          )}

          {tracks.map((track, index) => {
            const isExtending = extendingTrackIds?.has(track.id) ?? false;
            const isRegenerating = regeneratingTrackIds?.has(track.id) ?? false;
            const isBusy = refiningTrackIds.has(track.id) || isRegenerating || isExtending;
            const busyMode = isExtending ? "extend" : isRegenerating ? "regenerate" : "refine";
            return (
              <Fragment key={track.id}>
                {visibleDropInsertIndex === index && (
                  <div
                    data-testid="track-drop-indicator"
                    aria-hidden="true"
                    className="pointer-events-none relative z-20 -my-px h-0.5 bg-[var(--mc-orange)] shadow-[0_0_6px_var(--mc-orange)]"
                  />
                )}
                <ChannelRow
                  track={track}
                  displayBars={displayBars}
                  index={index}
                  totalTracks={tracks.length}
                  instrument={instrumentById(track.instrument_id)}
                  instruments={instruments}
                  isAudible={hasSolo ? track.solo : !track.muted}
                  canUndo={Boolean(undoByTrackId[track.id])}
                  isBusy={isBusy}
                  busyMode={busyMode}
                  isExportingMidi={exportingTrackIds?.has(track.id) ?? false}
                  isSelected={selectedTrackId === track.id}
                  isEditingNotes={editingTrackId === track.id}
                  isPlaying={isPlaying}
                  currentBeat={currentBeat}
                  playheadStore={playheadStore}
                  canReorder={canReorderTracks}
                  canMoveUp={canReorderTracks && index > 0}
                  canMoveDown={canReorderTracks && index < tracks.length - 1}
                  isDragging={draggingTrackId === track.id}
                  onToggleMute={onToggleMute}
                  onToggleSolo={onToggleSolo}
                  onVolumeChange={onVolumeChange}
                  onPanChange={onPanChange}
                  onReverbSendChange={onReverbSendChange}
                  onEqLowChange={onEqLowChange}
                  onEqHighChange={onEqHighChange}
                  onShiftOctave={onShiftOctave}
                  onExtend={onExtend}
                  onRegenerate={onRegenerate}
                  onUndo={onUndo}
                  onDelete={onDelete}
                  onDownloadMidi={onDownloadMidi}
                  onSelect={onSelect}
                  onEditNotes={onEditNotes}
                  onChangeInstrument={onChangeInstrument}
                  onRename={onRenameTrack}
                  onDuplicate={onDuplicateTrack}
                  onToggleBarLock={onToggleTrackBarLock}
                  onCancelBusy={onCancelTrackOperation}
                  onMoveTrack={onReorderTracks ? handleMoveTrack : undefined}
                  onTrackDragStart={onReorderTracks ? handleTrackDragStart : undefined}
                  onTrackDragOver={onReorderTracks ? handleTrackDragOver : undefined}
                  onTrackDrop={onReorderTracks ? handleTrackDrop : undefined}
                  onTrackDragEnd={onReorderTracks ? clearTrackDragState : undefined}
                />
              </Fragment>
            );
          })}
          {visibleDropInsertIndex === tracks.length && (
            <div
              data-testid="track-drop-indicator"
              aria-hidden="true"
              className="pointer-events-none relative z-20 -my-px h-0.5 bg-[var(--mc-orange)] shadow-[0_0_6px_var(--mc-orange)]"
            />
          )}
        </>
      )}
    </section>
  );
});
