import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { normalizeLockedBars, toggleBarInLockedList } from "../music/barLocks";
import { notesEqual } from "../music/pianoRollOps";
import { canShiftOctave, clamp, shiftNotesOctave } from "../music/pitch";
import { deduplicateAndSortNotes } from "../music/quantize";
import type {
  DrumVariation,
  KeyMode,
  LoopBars,
  LoopSettings,
  NoteEvent,
  SavedArrangement,
  TrackData,
} from "../types/music";

export const STORAGE_KEY = "bar1:loop:v1";
const LEGACY_STORAGE_KEYS = ["barone:loop:v1", "midi-comp:loop:v1"] as const;
export const PERSIST_DEBOUNCE_MS = 150;

interface UseLoopStoreOptions {
  persistDebounceMs?: number;
}

const DEFAULT_SETTINGS: LoopSettings = {
  key_root: "A",
  key_mode: "minor",
  bpm: 110,
  bars: 4,
  genre: "auto",
  swing: 0,
  swing_grid: "16th",
  humanize: 0,
  chords: [],
};

export interface ArrangementSnapshot {
  settings: LoopSettings;
  tracks: TrackData[];
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  masterVolume: number;
}

export interface PersistedLoopState {
  settings: LoopSettings;
  autoGrooveEnabled: boolean;
  keyLocked: boolean;
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  masterVolume: number;
  selectedReferenceId: string;
  tracks: TrackData[];
  activeArrangementId: string | null;
  activeArrangementName: string | null;
  savedSignature: string | null;
}

const DEFAULT_DRUM_VOLUME = 0.75;
const DEFAULT_MASTER_VOLUME = 1.0;
const DEFAULT_TRACK_PAN = 0.0;
const DEFAULT_TRACK_REVERB_SEND = 0.0;
const DEFAULT_TRACK_EQ_DB = 0.0;
const MAX_TRACK_UNDO_HISTORY = 20;
export const MAX_UNDO_HISTORY = 50;
export const HISTORY_COALESCE_WINDOW_MS = 500;

interface HistoryCoalesceState {
  key: string;
  timestamp: number;
}

interface LoopStoreState {
  persisted: PersistedLoopState;
  undoByTrackId: Record<string, TrackData>;
  undoStacks: Record<string, TrackData[]>;
  undoHistory: ArrangementSnapshot[];
  redoHistory: ArrangementSnapshot[];
  lastCoalesce: HistoryCoalesceState | null;
  savedSnapshot: ArrangementSnapshot | null;
}

const DEFAULT_PERSISTED_STATE: PersistedLoopState = {
  settings: DEFAULT_SETTINGS,
  autoGrooveEnabled: true,
  keyLocked: false,
  drumsEnabled: false,
  drumVariation: "A",
  drumVolume: DEFAULT_DRUM_VOLUME,
  masterVolume: DEFAULT_MASTER_VOLUME,
  selectedReferenceId: "auto",
  tracks: [],
  activeArrangementId: null,
  activeArrangementName: null,
  savedSignature: null,
};

function clampDrumVolume(volume: unknown): number {
  if (typeof volume !== "number" || !Number.isFinite(volume)) {
    return DEFAULT_DRUM_VOLUME;
  }
  return clamp(volume, 0, 1);
}

function clampMasterVolume(volume: unknown): number {
  if (typeof volume !== "number" || !Number.isFinite(volume)) {
    return DEFAULT_MASTER_VOLUME;
  }
  return clamp(volume, 0, 1);
}

function normalizePan(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_TRACK_PAN;
  }
  return clamp(value, -1, 1);
}

function normalizeReverbSend(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_TRACK_REVERB_SEND;
  }
  return clamp(value, 0, 1);
}

function normalizeEqDb(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_TRACK_EQ_DB;
  }
  return clamp(value, -12, 12);
}

function normalizeDrumVariation(variation: unknown): DrumVariation {
  return variation === "B" ? "B" : "A";
}

function normalizeSettings(raw?: Partial<LoopSettings>): LoopSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...(raw ?? {}),
    bars: raw?.bars === 8 ? 8 : 4,
    chords: Array.isArray(raw?.chords) ? raw.chords.slice(0, 8) : [],
  };
}

function createArrangementSnapshot(
  state: Pick<
    PersistedLoopState,
    "settings" | "tracks" | "drumsEnabled" | "drumVariation" | "drumVolume" | "masterVolume"
  >,
): ArrangementSnapshot {
  return {
    settings: state.settings,
    tracks: state.tracks,
    drumsEnabled: state.drumsEnabled,
    drumVariation: state.drumVariation,
    drumVolume: state.drumVolume,
    masterVolume: state.masterVolume,
  };
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function numberArraysEqual(
  a: readonly number[] | undefined,
  b: readonly number[] | undefined,
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function notesExactEqual(a: readonly NoteEvent[], b: readonly NoteEvent[]): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (left === right) {
      continue;
    }
    if (
      left.midi !== right.midi ||
      left.pitch !== right.pitch ||
      left.start_beat !== right.start_beat ||
      left.duration_beats !== right.duration_beats ||
      left.velocity !== right.velocity
    ) {
      return false;
    }
  }
  return true;
}

function settingsEqual(a: LoopSettings, b: LoopSettings): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.key_root === b.key_root &&
    a.key_mode === b.key_mode &&
    a.bpm === b.bpm &&
    a.bars === b.bars &&
    a.genre === b.genre &&
    a.swing === b.swing &&
    a.swing_grid === b.swing_grid &&
    a.humanize === b.humanize &&
    stringArraysEqual(a.chords, b.chords)
  );
}

function tracksEqual(a: TrackData, b: TrackData): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.instrument_id === b.instrument_id &&
    a.prompt === b.prompt &&
    a.musical_summary === b.musical_summary &&
    a.role === b.role &&
    a.bars === b.bars &&
    a.muted === b.muted &&
    a.solo === b.solo &&
    a.volume === b.volume &&
    normalizePan(a.pan) === normalizePan(b.pan) &&
    normalizeReverbSend(a.reverb_send) === normalizeReverbSend(b.reverb_send) &&
    normalizeEqDb(a.eq_low_db) === normalizeEqDb(b.eq_low_db) &&
    normalizeEqDb(a.eq_high_db) === normalizeEqDb(b.eq_high_db) &&
    a.is_starter === b.is_starter &&
    numberArraysEqual(a.locked_bars, b.locked_bars) &&
    notesExactEqual(a.notes, b.notes)
  );
}

export function areArrangementsEqual(
  a: ArrangementSnapshot,
  b: ArrangementSnapshot,
): boolean {
  if (
    a.drumsEnabled !== b.drumsEnabled ||
    a.drumVariation !== b.drumVariation ||
    a.drumVolume !== b.drumVolume ||
    clampMasterVolume(a.masterVolume) !== clampMasterVolume(b.masterVolume) ||
    !settingsEqual(a.settings, b.settings)
  ) {
    return false;
  }
  if (a.tracks === b.tracks) {
    return true;
  }
  if (a.tracks.length !== b.tracks.length) {
    return false;
  }
  for (let i = 0; i < a.tracks.length; i += 1) {
    if (!tracksEqual(a.tracks[i]!, b.tracks[i]!)) {
      return false;
    }
  }
  return true;
}

const HASH_FLOAT64 = new Float64Array(1);
const HASH_UINT32 = new Uint32Array(HASH_FLOAT64.buffer);
const SIGNATURE_PREFIX = "v1:";

function parseSavedSnapshot(savedSignature: string | null): ArrangementSnapshot | null {
  if (!savedSignature || !savedSignature.startsWith("{")) {
    return null;
  }
  try {
    const parsed = JSON.parse(savedSignature) as Partial<ArrangementSnapshot> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !parsed.settings ||
      typeof parsed.settings !== "object" ||
      !Array.isArray(parsed.settings.chords) ||
      !Array.isArray(parsed.tracks) ||
      typeof parsed.drumsEnabled !== "boolean" ||
      (parsed.drumVariation !== "A" && parsed.drumVariation !== "B") ||
      typeof parsed.drumVolume !== "number"
    ) {
      return null;
    }
    const settings = normalizeSettings(parsed.settings);
    const tracks = parsed.tracks.map((track) => normalizeTrackBars(track, settings.bars));
    return {
      settings,
      tracks,
      drumsEnabled: parsed.drumsEnabled,
      drumVariation: parsed.drumVariation,
      drumVolume: clampDrumVolume(parsed.drumVolume),
      masterVolume: clampMasterVolume(parsed.masterVolume),
    };
  } catch {
    return null;
  }
}

function hydrateSavedSnapshot(
  persisted: PersistedLoopState,
  parsed: ArrangementSnapshot | null,
): ArrangementSnapshot | null {
  if (persisted.activeArrangementId === null || parsed === null) {
    return null;
  }
  if (areArrangementsEqual(persisted, parsed)) {
    return createArrangementSnapshot(persisted);
  }
  const settings = settingsEqual(persisted.settings, parsed.settings)
    ? persisted.settings
    : parsed.settings;
  const tracks = parsed.tracks.map((savedTrack, idx) => {
    const currentTrack = persisted.tracks[idx];
    return currentTrack && tracksEqual(currentTrack, savedTrack) ? currentTrack : savedTrack;
  });
  return {
    settings,
    tracks,
    drumsEnabled: parsed.drumsEnabled,
    drumVariation: parsed.drumVariation,
    drumVolume: parsed.drumVolume,
    masterVolume: clampMasterVolume(parsed.masterVolume),
  };
}

function fmix32(h: number): number {
  let x = h | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

export function computeArrangementSignature(
  state: Pick<
    PersistedLoopState,
    "settings" | "tracks" | "drumsEnabled" | "drumVariation" | "drumVolume"
  > & { masterVolume?: number },
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;

  const mixInt = (value: number) => {
    const v = value | 0;
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 ^ ((v + 0x9e3779b9) | 0), 0x85ebca6b);
  };

  const mixNumber = (value: number) => {
    HASH_FLOAT64[0] = value === 0 ? 0 : value;
    mixInt(HASH_UINT32[0]!);
    mixInt(HASH_UINT32[1]!);
  };

  const mixBoolean = (value: boolean) => {
    mixInt(value ? 0x101 : 0x100);
  };

  const mixString = (value: string) => {
    mixInt(0x200);
    mixInt(value.length);
    for (let i = 0; i < value.length; i += 1) {
      mixInt(value.charCodeAt(i));
    }
  };

  mixBoolean(state.drumsEnabled);
  mixString(state.drumVariation);
  mixNumber(state.drumVolume);
  mixNumber(clampMasterVolume(state.masterVolume));

  const { settings } = state;
  mixString(settings.key_root);
  mixString(settings.key_mode);
  mixNumber(settings.bpm);
  mixNumber(settings.bars);
  mixString(settings.genre);
  mixNumber(settings.swing);
  mixString(settings.swing_grid);
  mixNumber(settings.humanize);

  mixInt(0x300);
  mixInt(settings.chords.length);
  for (let i = 0; i < settings.chords.length; i += 1) {
    mixString(settings.chords[i]!);
  }

  mixInt(0x400);
  mixInt(state.tracks.length);
  for (let i = 0; i < state.tracks.length; i += 1) {
    const track = state.tracks[i]!;
    mixString(track.id);
    mixString(track.name);
    mixString(track.instrument_id);
    mixString(track.prompt);
    mixString(track.musical_summary);
    if (track.role === undefined) {
      mixInt(0x500);
    } else if (track.role === null) {
      mixInt(0x501);
    } else {
      mixInt(0x502);
      mixString(track.role);
    }
    mixNumber(track.bars);
    mixBoolean(track.muted);
    mixBoolean(track.solo);
    mixNumber(track.volume);
    mixNumber(normalizePan(track.pan));
    mixNumber(normalizeReverbSend(track.reverb_send));
    mixNumber(normalizeEqDb(track.eq_low_db));
    mixNumber(normalizeEqDb(track.eq_high_db));
    mixBoolean(Boolean(track.is_starter));

    const lockedBars = track.locked_bars;
    const lockedCount = lockedBars ? lockedBars.length : 0;
    mixInt(0x600);
    mixInt(lockedCount);
    for (let j = 0; j < lockedCount; j += 1) {
      mixNumber(lockedBars![j]!);
    }

    const notes = track.notes;
    mixInt(0x700);
    mixInt(notes.length);
    for (let j = 0; j < notes.length; j += 1) {
      const note = notes[j]!;
      mixNumber(note.midi);
      mixString(note.pitch);
      mixNumber(note.start_beat);
      mixNumber(note.duration_beats);
      mixNumber(note.velocity);
    }
  }

  const final1 = fmix32(h1 ^ (h2 >>> 11));
  const final2 = fmix32(h2 ^ (final1 >>> 7));
  return `${SIGNATURE_PREFIX}${final1.toString(16).padStart(8, "0")}${final2.toString(16).padStart(8, "0")}`;
}

function omitTrackKey<K extends keyof TrackData>(track: TrackData, key: K): TrackData {
  if (!(key in track)) {
    return track;
  }
  const copy = { ...track };
  delete copy[key];
  return copy;
}

function withLockedBars(track: TrackData, lockedBars: number[]): TrackData {
  return lockedBars.length === 0
    ? omitTrackKey(track, "locked_bars")
    : { ...track, locked_bars: lockedBars };
}

function normalizeTrackBars(track: TrackData, fallbackBars: LoopBars): TrackData {
  const rawBars = (track as Partial<TrackData>).bars;
  let resolvedBars: LoopBars;
  if (rawBars === 4 || rawBars === 8) {
    resolvedBars = rawBars;
  } else {
    const hasLateNotes = Array.isArray(track.notes) && track.notes.some((n) => n.start_beat >= 16);
    resolvedBars = hasLateNotes ? 8 : fallbackBars;
  }
  const withBars = track.bars === resolvedBars ? track : { ...track, bars: resolvedBars };
  return withLockedBars(withBars, normalizeLockedBars(withBars.locked_bars, resolvedBars));
}

function extractSnapshot(state: PersistedLoopState): ArrangementSnapshot {
  return {
    settings: state.settings,
    tracks: state.tracks,
    drumsEnabled: state.drumsEnabled,
    drumVariation: state.drumVariation,
    drumVolume: state.drumVolume,
    masterVolume: state.masterVolume,
  };
}

function lockedBarsEqual(a?: readonly number[], b?: readonly number[]): boolean {
  if (a === b) {
    return true;
  }
  const lenA = a?.length ?? 0;
  const lenB = b?.length ?? 0;
  if (lenA !== lenB) {
    return false;
  }
  for (let i = 0; i < lenA; i += 1) {
    if (a![i] !== b![i]) {
      return false;
    }
  }
  return true;
}

function trackEqual(a: TrackData, b: TrackData): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.instrument_id === b.instrument_id &&
    a.prompt === b.prompt &&
    a.musical_summary === b.musical_summary &&
    a.bars === b.bars &&
    a.muted === b.muted &&
    a.solo === b.solo &&
    a.volume === b.volume &&
    normalizePan(a.pan) === normalizePan(b.pan) &&
    normalizeReverbSend(a.reverb_send) === normalizeReverbSend(b.reverb_send) &&
    normalizeEqDb(a.eq_low_db) === normalizeEqDb(b.eq_low_db) &&
    normalizeEqDb(a.eq_high_db) === normalizeEqDb(b.eq_high_db) &&
    Boolean(a.is_starter) === Boolean(b.is_starter) &&
    lockedBarsEqual(a.locked_bars, b.locked_bars) &&
    notesEqual(a.notes, b.notes)
  );
}

function trackListsEqual(a: readonly TrackData[], b: readonly TrackData[]): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (!trackEqual(a[i]!, b[i]!)) {
      return false;
    }
  }
  return true;
}

function snapshotsEqual(a: ArrangementSnapshot, b: ArrangementSnapshot): boolean {
  return (
    a.drumsEnabled === b.drumsEnabled &&
    a.drumVariation === b.drumVariation &&
    a.drumVolume === b.drumVolume &&
    clampMasterVolume(a.masterVolume) === clampMasterVolume(b.masterVolume) &&
    settingsEqual(a.settings, b.settings) &&
    trackListsEqual(a.tracks, b.tracks)
  );
}

function writePersistedState(persisted: PersistedLoopState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  } catch {
    // Ignore storage quota errors in restricted environments.
  }
}

function loadInitialStoreState(): LoopStoreState {
  try {
    let raw = window.localStorage.getItem(STORAGE_KEY);
    let migratedFromLegacy = false;
    if (raw === null) {
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        const candidate = window.localStorage.getItem(legacyKey);
        if (candidate !== null) {
          raw = candidate;
          migratedFromLegacy = true;
          break;
        }
      }
    }
    if (!raw) {
      return {
        persisted: DEFAULT_PERSISTED_STATE,
        undoByTrackId: {},
        undoStacks: {},
        undoHistory: [],
        redoHistory: [],
        lastCoalesce: null,
        savedSnapshot: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedLoopState>;
    const mergedSettings = normalizeSettings(parsed.settings);
    const rawTracks = Array.isArray(parsed.tracks) ? parsed.tracks : [];
    const normalizedTracks = rawTracks.map((track) =>
      normalizeTrackBars(track, mergedSettings.bars),
    );
    const rawSavedSignature = typeof parsed.savedSignature === "string" ? parsed.savedSignature : null;
    const legacySavedSnapshot = parseSavedSnapshot(rawSavedSignature);
    const savedSignature = legacySavedSnapshot
      ? computeArrangementSignature(legacySavedSnapshot)
      : rawSavedSignature;
    const hydratedState: PersistedLoopState = {
      settings: mergedSettings,
      autoGrooveEnabled:
        typeof parsed.autoGrooveEnabled === "boolean" ? parsed.autoGrooveEnabled : true,
      keyLocked: Boolean(parsed.keyLocked),
      drumsEnabled: Boolean(parsed.drumsEnabled),
      drumVariation: normalizeDrumVariation(parsed.drumVariation),
      drumVolume: clampDrumVolume(parsed.drumVolume),
      masterVolume: clampMasterVolume(parsed.masterVolume),
      selectedReferenceId:
        typeof parsed.selectedReferenceId === "string" && parsed.selectedReferenceId.trim()
          ? parsed.selectedReferenceId
          : "auto",
      tracks: normalizedTracks,
      activeArrangementId:
        typeof parsed.activeArrangementId === "string" && parsed.activeArrangementId.trim()
          ? parsed.activeArrangementId
          : null,
      activeArrangementName:
        typeof parsed.activeArrangementName === "string" && parsed.activeArrangementName.trim()
          ? parsed.activeArrangementName
          : null,
      savedSignature,
    };
    const initialStoreState: LoopStoreState = {
      persisted: hydratedState,
      undoByTrackId: {},
      undoStacks: {},
      undoHistory: [],
      redoHistory: [],
      lastCoalesce: null,
      savedSnapshot: hydrateSavedSnapshot(hydratedState, legacySavedSnapshot),
    };
    if (migratedFromLegacy) {
      writePersistedState(hydratedState);
    }
    return initialStoreState;
  } catch {
    return {
      persisted: DEFAULT_PERSISTED_STATE,
      undoByTrackId: {},
      undoStacks: {},
      undoHistory: [],
      redoHistory: [],
      lastCoalesce: null,
      savedSnapshot: null,
    };
  }
}

function pruneOrphanedTrackUndo(
  undoStacks: Record<string, TrackData[]>,
  undoByTrackId: Record<string, TrackData>,
  tracks: readonly TrackData[],
): { undoStacks: Record<string, TrackData[]>; undoByTrackId: Record<string, TrackData> } {
  const ids = new Set(tracks.map((track) => track.id));
  const nextStacks: Record<string, TrackData[]> = {};
  const nextByTrackId: Record<string, TrackData> = {};
  for (const [id, stack] of Object.entries(undoStacks)) {
    if (ids.has(id)) {
      nextStacks[id] = stack;
    }
  }
  for (const [id, snap] of Object.entries(undoByTrackId)) {
    if (ids.has(id)) {
      nextByTrackId[id] = snap;
    }
  }
  return { undoStacks: nextStacks, undoByTrackId: nextByTrackId };
}

function commitWithHistory(
  prev: LoopStoreState,
  nextPersisted: PersistedLoopState,
  options?: {
    undoStacks?: Record<string, TrackData[]>;
    undoByTrackId?: Record<string, TrackData>;
    coalesceKey?: string | null;
    now?: number;
  },
): LoopStoreState {
  const prevSnap = extractSnapshot(prev.persisted);
  const nextSnap = extractSnapshot(nextPersisted);
  if (snapshotsEqual(prevSnap, nextSnap)) {
    if (
      nextPersisted === prev.persisted &&
      (options?.undoStacks === undefined || options.undoStacks === prev.undoStacks) &&
      (options?.undoByTrackId === undefined || options.undoByTrackId === prev.undoByTrackId)
    ) {
      return prev;
    }
    return {
      ...prev,
      persisted: nextPersisted,
      undoStacks: options?.undoStacks ?? prev.undoStacks,
      undoByTrackId: options?.undoByTrackId ?? prev.undoByTrackId,
    };
  }

  const now = options?.now ?? Date.now();
  const coalesceKey = options?.coalesceKey ?? null;
  const canCoalesce =
    coalesceKey !== null &&
    prev.lastCoalesce !== null &&
    prev.lastCoalesce.key === coalesceKey &&
    now - prev.lastCoalesce.timestamp <= HISTORY_COALESCE_WINDOW_MS &&
    prev.undoHistory.length > 0;

  let nextUndoHistory: ArrangementSnapshot[];
  let nextCoalesce: HistoryCoalesceState | null;

  if (canCoalesce) {
    const topSnap = prev.undoHistory[prev.undoHistory.length - 1]!;
    if (snapshotsEqual(topSnap, nextSnap)) {
      nextUndoHistory = prev.undoHistory.slice(0, -1);
      nextCoalesce = null;
    } else {
      nextUndoHistory = prev.undoHistory;
      nextCoalesce = { key: coalesceKey, timestamp: now };
    }
  } else {
    nextUndoHistory = [...prev.undoHistory, prevSnap].slice(-MAX_UNDO_HISTORY);
    nextCoalesce = coalesceKey !== null ? { key: coalesceKey, timestamp: now } : null;
  }

  return {
    ...prev,
    persisted: nextPersisted,
    undoStacks: options?.undoStacks ?? prev.undoStacks,
    undoByTrackId: options?.undoByTrackId ?? prev.undoByTrackId,
    undoHistory: nextUndoHistory,
    redoHistory: [],
    lastCoalesce: nextCoalesce,
  };
}

function getSettingsCoalesceKey(patch: Partial<LoopSettings>): string | null {
  const keys = Object.keys(patch);
  if (keys.length === 1) {
    if (keys[0] === "bpm") {
      return "settings-bpm";
    }
    if (keys[0] === "swing") {
      return "settings-swing";
    }
  }
  return null;
}

function pushTrackUndo(
  undoStacks: Record<string, TrackData[]>,
  undoByTrackId: Record<string, TrackData>,
  trackId: string,
  snapshot: TrackData,
): { undoStacks: Record<string, TrackData[]>; undoByTrackId: Record<string, TrackData> } {
  const existingStack = undoStacks[trackId] ?? (undoByTrackId[trackId] ? [undoByTrackId[trackId]] : []);
  const nextStack = [...existingStack, snapshot].slice(-MAX_TRACK_UNDO_HISTORY);
  return {
    undoStacks: { ...undoStacks, [trackId]: nextStack },
    undoByTrackId: { ...undoByTrackId, [trackId]: snapshot },
  };
}

function popTrackUndo(
  undoStacks: Record<string, TrackData[]>,
  undoByTrackId: Record<string, TrackData>,
  trackId: string,
): {
  snapshot: TrackData;
  undoStacks: Record<string, TrackData[]>;
  undoByTrackId: Record<string, TrackData>;
} | null {
  const stack = undoStacks[trackId] ?? (undoByTrackId[trackId] ? [undoByTrackId[trackId]] : []);
  if (stack.length === 0) {
    return null;
  }
  const snapshot = stack[stack.length - 1]!;
  const remaining = stack.slice(0, -1);
  const nextStacks = { ...undoStacks };
  const nextUndoByTrackId = { ...undoByTrackId };
  if (remaining.length > 0) {
    nextStacks[trackId] = remaining;
    nextUndoByTrackId[trackId] = remaining[remaining.length - 1]!;
  } else {
    delete nextStacks[trackId];
    delete nextUndoByTrackId[trackId];
  }
  return { snapshot, undoStacks: nextStacks, undoByTrackId: nextUndoByTrackId };
}

function removeTrackUndo(
  undoStacks: Record<string, TrackData[]>,
  undoByTrackId: Record<string, TrackData>,
  trackId: string,
): { undoStacks: Record<string, TrackData[]>; undoByTrackId: Record<string, TrackData> } {
  const nextStacks = { ...undoStacks };
  const nextUndoByTrackId = { ...undoByTrackId };
  delete nextStacks[trackId];
  delete nextUndoByTrackId[trackId];
  return { undoStacks: nextStacks, undoByTrackId: nextUndoByTrackId };
}

function asUserOwnedTrack(track: TrackData): TrackData {
  return track.is_starter ? omitTrackKey(track, "is_starter") : track;
}

function mapTrackById(
  tracks: TrackData[],
  trackId: string,
  updater: (track: TrackData) => TrackData,
): TrackData[] {
  return tracks.map((item) => (item.id === trackId ? updater(item) : item));
}

function mergeReplacedTrack(existing: TrackData, incoming: TrackData): TrackData {
  const normalizedLocks = normalizeLockedBars(existing.locked_bars, incoming.bars);
  return asUserOwnedTrack(
    withLockedBars(
      {
        ...incoming,
        id: existing.id,
        muted: existing.muted,
        solo: existing.solo,
        volume: existing.volume,
        ...(existing.pan !== undefined ? { pan: existing.pan } : {}),
        ...(existing.reverb_send !== undefined ? { reverb_send: existing.reverb_send } : {}),
        ...(existing.eq_low_db !== undefined ? { eq_low_db: existing.eq_low_db } : {}),
        ...(existing.eq_high_db !== undefined ? { eq_high_db: existing.eq_high_db } : {}),
      },
      normalizedLocks,
    ),
  );
}

function buildDuplicatedTrack(source: TrackData, existingTracks: readonly TrackData[]): TrackData {
  const existingNames = new Set(existingTracks.map((t) => t.name));
  let candidate = `${source.name} (Copy)`;
  let counter = 2;
  while (existingNames.has(candidate)) {
    candidate = `${source.name} (Copy ${counter})`;
    counter += 1;
  }
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const normalizedLocks = normalizeLockedBars(source.locked_bars, source.bars);
  return asUserOwnedTrack(
    withLockedBars(
      {
        ...source,
        id: `track-${suffix}`,
        name: candidate,
        solo: false,
        notes: source.notes.map((n) => ({ ...n })),
      },
      normalizedLocks,
    ),
  );
}

export function useLoopStore(options?: UseLoopStoreOptions) {
  const persistDebounceMs = options?.persistDebounceMs ?? PERSIST_DEBOUNCE_MS;
  const [storeState, setStoreState] = useState<LoopStoreState>(() => loadInitialStoreState());
  const state = storeState.persisted;
  const latestStoreStateRef = useRef<LoopStoreState>(storeState);
  const lastSavedPersistedRef = useRef<PersistedLoopState>(storeState.persisted);
  const hasPendingPersistRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);

  const clearPersistTimer = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
  }, []);

  const flushPersist = useCallback(() => {
    clearPersistTimer();
    if (!hasPendingPersistRef.current) {
      return;
    }
    hasPendingPersistRef.current = false;
    lastSavedPersistedRef.current = latestStoreStateRef.current.persisted;
    writePersistedState(latestStoreStateRef.current.persisted);
  }, [clearPersistTimer]);

  useLayoutEffect(() => {
    latestStoreStateRef.current = storeState;
  }, [storeState]);

  useEffect(() => {
    if (storeState.persisted === lastSavedPersistedRef.current) {
      return;
    }
    hasPendingPersistRef.current = true;
    if (persistDebounceMs <= 0) {
      flushPersist();
      return;
    }
    clearPersistTimer();
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      flushPersist();
    }, persistDebounceMs);
  }, [storeState.persisted, persistDebounceMs, clearPersistTimer, flushPersist]);

  useEffect(() => {
    const handleFlush = () => {
      flushPersist();
    };
    window.addEventListener("pagehide", handleFlush);
    window.addEventListener("beforeunload", handleFlush);
    return () => {
      window.removeEventListener("pagehide", handleFlush);
      window.removeEventListener("beforeunload", handleFlush);
      flushPersist();
    };
  }, [flushPersist]);

  const updatePersisted = useCallback((updater: (prev: PersistedLoopState) => PersistedLoopState) => {
    setStoreState((prev) => {
      const nextPersisted = updater(prev.persisted);
      return nextPersisted === prev.persisted ? prev : { ...prev, persisted: nextPersisted };
    });
  }, []);

  const updatePersistedWithHistory = useCallback(
    (
      updater: (prev: PersistedLoopState) => PersistedLoopState,
      coalesceKey: string | null = null,
    ) => {
      const now = Date.now();
      setStoreState((prev) => {
        const nextPersisted = updater(prev.persisted);
        return commitWithHistory(prev, nextPersisted, { coalesceKey, now });
      });
    },
    [],
  );

  const updateSettings = useCallback(
    (patch: Partial<LoopSettings>) => {
      const coalesceKey = getSettingsCoalesceKey(patch);
      updatePersistedWithHistory(
        (prev) => ({
          ...prev,
          settings: { ...prev.settings, ...patch },
        }),
        coalesceKey,
      );
    },
    [updatePersistedWithHistory],
  );

  const setChords = useCallback(
    (chords: string[]) => {
      updatePersistedWithHistory((prev) => ({
        ...prev,
        settings: { ...prev.settings, chords: chords.slice(0, 8) },
      }));
    },
    [updatePersistedWithHistory],
  );

  const updateChordBar = useCallback(
    (barIndex: number, symbol: string) => {
      if (barIndex < 0 || barIndex >= 8) {
        return;
      }
      updatePersistedWithHistory((prev) => {
        const length = Math.min(8, Math.max(prev.settings.bars, prev.settings.chords.length, barIndex + 1));
        const next = Array.from({ length }, (_, idx) => prev.settings.chords[idx] ?? "");
        next[barIndex] = symbol;
        return {
          ...prev,
          settings: { ...prev.settings, chords: next },
        };
      });
    },
    [updatePersistedWithHistory],
  );

  const setDrumsEnabled = useCallback(
    (enabled: boolean) => {
      updatePersistedWithHistory((prev) => ({ ...prev, drumsEnabled: enabled }));
    },
    [updatePersistedWithHistory],
  );

  const setAutoGrooveEnabled = useCallback(
    (enabled: boolean) => {
      updatePersisted((prev) => ({ ...prev, autoGrooveEnabled: enabled }));
    },
    [updatePersisted],
  );

  const setKeyLocked = useCallback(
    (locked: boolean) => {
      updatePersisted((prev) => ({ ...prev, keyLocked: locked }));
    },
    [updatePersisted],
  );

  const applyStarterGroove = useCallback(
    (payload: {
      tracks: TrackData[];
      chords?: string[];
      drumVariation: DrumVariation;
      enableDrums: boolean;
    }) => {
      setStoreState((prev) => {
        const preservedTracks: TrackData[] = [];
        let nextUndoStacks = prev.undoStacks;
        let nextUndoByTrackId = prev.undoByTrackId;

        for (const existing of prev.persisted.tracks) {
          if (existing.is_starter) {
            const cleared = removeTrackUndo(nextUndoStacks, nextUndoByTrackId, existing.id);
            nextUndoStacks = cleared.undoStacks;
            nextUndoByTrackId = cleared.undoByTrackId;
          } else {
            preservedTracks.push(existing);
          }
        }

        const nextSettings =
          payload.chords !== undefined
            ? { ...prev.persisted.settings, chords: payload.chords.slice(0, 8) }
            : prev.persisted.settings;
        const normalizedStarterTracks = payload.tracks.map((track) => ({
          ...normalizeTrackBars(track, nextSettings.bars),
          is_starter: true,
        }));

        const nextPersisted: PersistedLoopState = {
          ...prev.persisted,
          settings: nextSettings,
          tracks: [...normalizedStarterTracks, ...preservedTracks],
          drumVariation: normalizeDrumVariation(payload.drumVariation),
          drumsEnabled: payload.enableDrums ? true : prev.persisted.drumsEnabled,
        };
        return commitWithHistory(prev, nextPersisted, {
          undoStacks: nextUndoStacks,
          undoByTrackId: nextUndoByTrackId,
        });
      });
    },
    [],
  );

  const setDrumVariation = useCallback(
    (variation: DrumVariation) => {
      updatePersistedWithHistory((prev) => ({ ...prev, drumVariation: variation }));
    },
    [updatePersistedWithHistory],
  );

  const setDrumVolume = useCallback(
    (volume: number) => {
      updatePersistedWithHistory(
        (prev) => ({ ...prev, drumVolume: clampDrumVolume(volume) }),
        "drum-volume",
      );
    },
    [updatePersistedWithHistory],
  );

  const setMasterVolume = useCallback(
    (volume: number) => {
      updatePersistedWithHistory(
        (prev) => ({ ...prev, masterVolume: clampMasterVolume(volume) }),
        "master-volume",
      );
    },
    [updatePersistedWithHistory],
  );

  const setSelectedReferenceId = useCallback(
    (referenceId: string) => {
      updatePersisted((prev) => ({ ...prev, selectedReferenceId: referenceId }));
    },
    [updatePersisted],
  );

  const addTrack = useCallback(
    (track: TrackData) => {
      updatePersistedWithHistory((prev) => ({
        ...prev,
        tracks: [...prev.tracks, track],
      }));
    },
    [updatePersistedWithHistory],
  );

  const mapTrackItem = useCallback(
    (
      trackId: string,
      updater: (track: TrackData) => TrackData,
      coalesceKey: string | null = null,
    ) => {
      updatePersistedWithHistory(
        (prev) => ({
          ...prev,
          tracks: mapTrackById(prev.tracks, trackId, updater),
        }),
        coalesceKey,
      );
    },
    [updatePersistedWithHistory],
  );

  const commitTrackWithUndo = useCallback(
    (trackId: string, buildNextTrack: (existing: TrackData) => TrackData | null) => {
      setStoreState((prev) => {
        const existing = prev.persisted.tracks.find((item) => item.id === trackId);
        if (!existing) {
          return prev;
        }
        const nextTrack = buildNextTrack(existing);
        if (!nextTrack) {
          return prev;
        }
        const undoUpdate = pushTrackUndo(
          prev.undoStacks,
          prev.undoByTrackId,
          trackId,
          existing,
        );
        const nextPersisted: PersistedLoopState = {
          ...prev.persisted,
          tracks: mapTrackById(prev.persisted.tracks, trackId, () => nextTrack),
        };
        return commitWithHistory(prev, nextPersisted, {
          undoStacks: undoUpdate.undoStacks,
          undoByTrackId: undoUpdate.undoByTrackId,
        });
      });
    },
    [],
  );

  const updateTrackWithUndo = useCallback(
    (updatedTrack: TrackData) => {
      commitTrackWithUndo(updatedTrack.id, () => asUserOwnedTrack(updatedTrack));
    },
    [commitTrackWithUndo],
  );

  const updateTrackNotesWithUndo = useCallback(
    (trackId: string, notes: NoteEvent[]) => {
      commitTrackWithUndo(trackId, (existing) => {
        const finalized = deduplicateAndSortNotes(notes);
        if (notesEqual(existing.notes, finalized)) {
          return null;
        }
        return asUserOwnedTrack({ ...existing, notes: finalized });
      });
    },
    [commitTrackWithUndo],
  );

  const shiftTrackOctave = useCallback(
    (trackId: string, deltaOctaves: number) => {
      mapTrackItem(trackId, (target) => {
        if (!canShiftOctave(target.notes, deltaOctaves)) {
          return target;
        }
        return asUserOwnedTrack({
          ...target,
          notes: shiftNotesOctave(target.notes, deltaOctaves),
        });
      });
    },
    [mapTrackItem],
  );

  const replaceTrackContentWithUndo = useCallback(
    (trackId: string, generatedTrack: TrackData) => {
      commitTrackWithUndo(trackId, (existing) => mergeReplacedTrack(existing, generatedTrack));
    },
    [commitTrackWithUndo],
  );

  const replaceTracksWithUndo = useCallback((updatedTracks: TrackData[]) => {
    if (updatedTracks.length === 0) {
      return;
    }
    setStoreState((prev) => {
      const updatesById = new Map<string, TrackData>();
      for (const track of updatedTracks) {
        updatesById.set(track.id, track);
      }
      let nextUndoStacks = prev.undoStacks;
      let nextUndoByTrackId = prev.undoByTrackId;
      let changed = false;

      const nextTracks = prev.persisted.tracks.map((existing) => {
        const incoming = updatesById.get(existing.id);
        if (!incoming) {
          return existing;
        }
        changed = true;
        const undoUpdate = pushTrackUndo(
          nextUndoStacks,
          nextUndoByTrackId,
          existing.id,
          existing,
        );
        nextUndoStacks = undoUpdate.undoStacks;
        nextUndoByTrackId = undoUpdate.undoByTrackId;
        return mergeReplacedTrack(existing, incoming);
      });

      if (!changed) {
        return prev;
      }
      const nextPersisted: PersistedLoopState = {
        ...prev.persisted,
        tracks: nextTracks,
      };
      return commitWithHistory(prev, nextPersisted, {
        undoStacks: nextUndoStacks,
        undoByTrackId: nextUndoByTrackId,
      });
    });
  }, []);

  const undoTrack = useCallback((trackId: string) => {
    setStoreState((prev) => {
      const popped = popTrackUndo(prev.undoStacks, prev.undoByTrackId, trackId);
      if (!popped) {
        return prev;
      }
      const nextPersisted: PersistedLoopState = {
        ...prev.persisted,
        tracks: prev.persisted.tracks.map((item) =>
          item.id === trackId ? popped.snapshot : item,
        ),
      };
      return commitWithHistory(prev, nextPersisted, {
        undoStacks: popped.undoStacks,
        undoByTrackId: popped.undoByTrackId,
      });
    });
  }, []);

  const undo = useCallback(() => {
    setStoreState((prev) => {
      if (prev.undoHistory.length === 0) {
        return prev;
      }
      const target = prev.undoHistory[prev.undoHistory.length - 1]!;
      const currentSnap = extractSnapshot(prev.persisted);
      const pruned = pruneOrphanedTrackUndo(
        prev.undoStacks,
        prev.undoByTrackId,
        target.tracks,
      );
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          settings: target.settings,
          tracks: target.tracks,
          drumsEnabled: target.drumsEnabled,
          drumVariation: target.drumVariation,
          drumVolume: target.drumVolume,
          masterVolume: clampMasterVolume(target.masterVolume),
        },
        undoByTrackId: pruned.undoByTrackId,
        undoStacks: pruned.undoStacks,
        undoHistory: prev.undoHistory.slice(0, -1),
        redoHistory: [...prev.redoHistory, currentSnap].slice(-MAX_UNDO_HISTORY),
        lastCoalesce: null,
      };
    });
  }, []);

  const redo = useCallback(() => {
    setStoreState((prev) => {
      if (prev.redoHistory.length === 0) {
        return prev;
      }
      const target = prev.redoHistory[prev.redoHistory.length - 1]!;
      const currentSnap = extractSnapshot(prev.persisted);
      const pruned = pruneOrphanedTrackUndo(
        prev.undoStacks,
        prev.undoByTrackId,
        target.tracks,
      );
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          settings: target.settings,
          tracks: target.tracks,
          drumsEnabled: target.drumsEnabled,
          drumVariation: target.drumVariation,
          drumVolume: target.drumVolume,
          masterVolume: clampMasterVolume(target.masterVolume),
        },
        undoByTrackId: pruned.undoByTrackId,
        undoStacks: pruned.undoStacks,
        undoHistory: [...prev.undoHistory, currentSnap].slice(-MAX_UNDO_HISTORY),
        redoHistory: prev.redoHistory.slice(0, -1),
        lastCoalesce: null,
      };
    });
  }, []);

  const deleteTrack = useCallback((trackId: string) => {
    setStoreState((prev) => {
      if (!prev.persisted.tracks.some((item) => item.id === trackId)) {
        return prev;
      }
      const cleared = removeTrackUndo(prev.undoStacks, prev.undoByTrackId, trackId);
      const nextPersisted: PersistedLoopState = {
        ...prev.persisted,
        tracks: prev.persisted.tracks.filter((item) => item.id !== trackId),
      };
      return commitWithHistory(prev, nextPersisted, {
        undoStacks: cleared.undoStacks,
        undoByTrackId: cleared.undoByTrackId,
      });
    });
  }, []);

  const toggleMute = useCallback(
    (trackId: string) => {
      mapTrackItem(trackId, (item) => ({ ...item, muted: !item.muted }));
    },
    [mapTrackItem],
  );

  const toggleSolo = useCallback(
    (trackId: string) => {
      mapTrackItem(trackId, (item) => ({ ...item, solo: !item.solo }));
    },
    [mapTrackItem],
  );

  const setVolume = useCallback(
    (trackId: string, volume: number) => {
      const clamped = clamp(volume, 0, 1);
      mapTrackItem(trackId, (item) => ({ ...item, volume: clamped }), `track-volume:${trackId}`);
    },
    [mapTrackItem],
  );

  const setPan = useCallback(
    (trackId: string, pan: number) => {
      const clamped = normalizePan(pan);
      mapTrackItem(trackId, (item) => ({ ...item, pan: clamped }), `track-pan:${trackId}`);
    },
    [mapTrackItem],
  );

  const setReverbSend = useCallback(
    (trackId: string, reverbSend: number) => {
      const clamped = normalizeReverbSend(reverbSend);
      mapTrackItem(
        trackId,
        (item) => ({ ...item, reverb_send: clamped }),
        `track-reverb:${trackId}`,
      );
    },
    [mapTrackItem],
  );

  const setEqLowDb = useCallback(
    (trackId: string, eqLowDb: number) => {
      const clamped = normalizeEqDb(eqLowDb);
      mapTrackItem(
        trackId,
        (item) => ({ ...item, eq_low_db: clamped }),
        `track-eq-low:${trackId}`,
      );
    },
    [mapTrackItem],
  );

  const setEqHighDb = useCallback(
    (trackId: string, eqHighDb: number) => {
      const clamped = normalizeEqDb(eqHighDb);
      mapTrackItem(
        trackId,
        (item) => ({ ...item, eq_high_db: clamped }),
        `track-eq-high:${trackId}`,
      );
    },
    [mapTrackItem],
  );

  const setTrackInstrument = useCallback(
    (trackId: string, instrumentId: string) => {
      mapTrackItem(trackId, (item) => asUserOwnedTrack({ ...item, instrument_id: instrumentId }));
    },
    [mapTrackItem],
  );

  const renameTrack = useCallback(
    (trackId: string, name: string) => {
      const clean = name.trim();
      if (!clean) {
        return;
      }
      mapTrackItem(trackId, (item) => asUserOwnedTrack({ ...item, name: clean }));
    },
    [mapTrackItem],
  );

  const toggleTrackBarLock = useCallback(
    (trackId: string, barIndex: number) => {
      if (!Number.isInteger(barIndex) || barIndex < 0) {
        return;
      }
      mapTrackItem(trackId, (item) => {
        if (barIndex >= item.bars) {
          return item;
        }
        return asUserOwnedTrack(
          withLockedBars(item, toggleBarInLockedList(item.locked_bars, barIndex, item.bars)),
        );
      });
    },
    [mapTrackItem],
  );

  const toggleAllTracksBarLock = useCallback(
    (barIndex: number) => {
      if (!Number.isInteger(barIndex) || barIndex < 0) {
        return;
      }
      updatePersistedWithHistory((prev) => {
        const eligible = prev.tracks.filter((item) => barIndex < item.bars);
        if (eligible.length === 0) {
          return prev;
        }
        const allLocked = eligible.every((item) =>
          normalizeLockedBars(item.locked_bars, item.bars).includes(barIndex),
        );
        return {
          ...prev,
          tracks: prev.tracks.map((item) => {
            if (barIndex >= item.bars) {
              return item;
            }
            return asUserOwnedTrack(
              withLockedBars(
                item,
                toggleBarInLockedList(item.locked_bars, barIndex, item.bars, !allLocked),
              ),
            );
          }),
        };
      });
    },
    [updatePersistedWithHistory],
  );

  const clearAllTrackBarLocks = useCallback(() => {
    updatePersistedWithHistory((prev) => ({
      ...prev,
      tracks: prev.tracks.map((item) => withLockedBars(item, [])),
    }));
  }, [updatePersistedWithHistory]);

  const duplicateTrack = useCallback(
    (trackId: string): TrackData | null => {
      const currentTracks = latestStoreStateRef.current.persisted.tracks;
      const source = currentTracks.find((item) => item.id === trackId);
      if (!source) {
        return null;
      }
      const copy = buildDuplicatedTrack(source, currentTracks);
      updatePersistedWithHistory((prev) => {
        const idx = prev.tracks.findIndex((item) => item.id === trackId);
        if (idx < 0) {
          return prev;
        }
        const nextTracks = [...prev.tracks];
        nextTracks.splice(idx + 1, 0, copy);
        return { ...prev, tracks: nextTracks };
      });
      return copy;
    },
    [updatePersistedWithHistory],
  );

  const restoreTrack = useCallback(
    (track: TrackData, index: number) => {
      updatePersistedWithHistory((prev) => {
        if (prev.tracks.some((item) => item.id === track.id)) {
          return prev;
        }
        const insertAt = Math.max(0, Math.min(index, prev.tracks.length));
        const nextTracks = [...prev.tracks];
        nextTracks.splice(insertAt, 0, track);
        return { ...prev, tracks: nextTracks };
      });
    },
    [updatePersistedWithHistory],
  );

  const reorderTracks = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) {
        return;
      }
      if (fromIndex === toIndex) {
        return;
      }
      updatePersistedWithHistory((prev) => {
        const count = prev.tracks.length;
        if (fromIndex < 0 || fromIndex >= count || toIndex < 0 || toIndex >= count) {
          return prev;
        }
        const nextTracks = [...prev.tracks];
        const [moved] = nextTracks.splice(fromIndex, 1);
        if (!moved) {
          return prev;
        }
        nextTracks.splice(toIndex, 0, moved);
        return { ...prev, tracks: nextTracks };
      });
    },
    [updatePersistedWithHistory],
  );

  const resetLoop = useCallback(() => {
    setStoreState((prev) => ({
      persisted: {
        ...DEFAULT_PERSISTED_STATE,
        autoGrooveEnabled: prev.persisted.autoGrooveEnabled,
        selectedReferenceId: prev.persisted.selectedReferenceId,
      },
      undoByTrackId: {},
      undoStacks: {},
      undoHistory: [],
      redoHistory: [],
      lastCoalesce: null,
      savedSnapshot: null,
    }));
  }, []);

  const importMidiTracks = useCallback(
    (payload: {
      tracks: TrackData[];
      mode: "replace" | "append";
      applyBpm: boolean;
      bpm: number;
      applyKey: boolean;
      keyRoot: string;
      keyMode: KeyMode;
      applyChords: boolean;
      chords: string[];
      bars: LoopBars;
    }) => {
      setStoreState((prev) => {
        const existingTracks = prev.persisted.tracks;
        const nextBars: LoopBars =
          payload.mode === "replace"
            ? payload.bars
            : existingTracks.some((t) => t.bars === 8) ||
                prev.persisted.settings.bars === 8 ||
                payload.bars === 8
              ? 8
              : 4;

        const existingIds = new Set(
          payload.mode === "append" ? existingTracks.map((t) => t.id) : [],
        );
        const incomingTracks = payload.tracks.map((track, idx) => {
          let id = track.id;
          while (existingIds.has(id)) {
            id = `${track.id}-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`;
          }
          existingIds.add(id);
          return normalizeTrackBars(
            asUserOwnedTrack({ ...track, id, is_starter: false }),
            nextBars,
          );
        });

        const nextTracks =
          payload.mode === "replace" ? incomingTracks : [...existingTracks, ...incomingTracks];

        const nextSettings: LoopSettings = {
          ...prev.persisted.settings,
          bars: nextBars,
          ...(payload.applyBpm ? { bpm: payload.bpm } : {}),
          ...(payload.applyKey
            ? { key_root: payload.keyRoot, key_mode: payload.keyMode }
            : {}),
          ...(payload.applyChords ? { chords: payload.chords.slice(0, 8) } : {}),
        };

        const nextPersisted: PersistedLoopState = {
          ...prev.persisted,
          settings: nextSettings,
          tracks: nextTracks,
          keyLocked: payload.applyKey ? true : prev.persisted.keyLocked,
          ...(payload.mode === "replace"
            ? {
                activeArrangementId: null,
                activeArrangementName: null,
                savedSignature: null,
              }
            : {}),
        };

        const pruned = pruneOrphanedTrackUndo(
          prev.undoStacks,
          prev.undoByTrackId,
          nextTracks,
        );

        const committed = commitWithHistory(prev, nextPersisted, {
          undoStacks: pruned.undoStacks,
          undoByTrackId: pruned.undoByTrackId,
        });

        return payload.mode === "replace"
          ? { ...committed, savedSnapshot: null }
          : committed;
      });
    },
    [],
  );

  const markArrangementSaved = useCallback((id: string, name: string) => {
    setStoreState((prev) => {
      const snapshot = createArrangementSnapshot(prev.persisted);
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          activeArrangementId: id,
          activeArrangementName: name,
          savedSignature: computeArrangementSignature(snapshot),
        },
        savedSnapshot: snapshot,
      };
    });
  }, []);

  const loadArrangement = useCallback((arrangement: SavedArrangement) => {
    setStoreState((prev) => {
      const normalizedSettings = normalizeSettings(arrangement.settings);
      const normalizedTracks = arrangement.tracks.map((track) => {
        const base = normalizeTrackBars(track, normalizedSettings.bars);
        return {
          ...base,
          pan: normalizePan(base.pan),
          reverb_send: normalizeReverbSend(base.reverb_send),
          eq_low_db: normalizeEqDb(base.eq_low_db),
          eq_high_db: normalizeEqDb(base.eq_high_db),
        };
      });
      const drumsEnabled = Boolean(arrangement.drums_enabled);
      const drumVariation = normalizeDrumVariation(arrangement.drum_variation);
      const drumVolume = clampDrumVolume(arrangement.drum_volume);
      const masterVolume = clampMasterVolume(arrangement.master_volume);
      const nextPersisted = {
        ...prev.persisted,
        settings: normalizedSettings,
        tracks: normalizedTracks,
        drumsEnabled,
        drumVariation,
        drumVolume,
        masterVolume,
        activeArrangementId: arrangement.id,
        activeArrangementName: arrangement.name,
      };
      const snapshot = createArrangementSnapshot(nextPersisted);
      return {
        persisted: {
          ...nextPersisted,
          savedSignature: computeArrangementSignature(snapshot),
        },
        undoByTrackId: {},
        undoStacks: {},
        undoHistory: [],
        redoHistory: [],
        lastCoalesce: null,
        savedSnapshot: snapshot,
      };
    });
  }, []);

  const syncActiveArrangementName = useCallback(
    (id: string, name: string) => {
      updatePersisted((prev) => {
        if (prev.activeArrangementId !== id) {
          return prev;
        }
        return { ...prev, activeArrangementName: name };
      });
    },
    [updatePersisted],
  );

  const detachArrangementIfActive = useCallback((id: string) => {
    setStoreState((prev) => {
      if (prev.persisted.activeArrangementId !== id) {
        return prev;
      }
      return {
        ...prev,
        persisted: {
          ...prev.persisted,
          activeArrangementId: null,
          activeArrangementName: null,
          savedSignature: null,
        },
        savedSnapshot: null,
      };
    });
  }, []);

  const isDirty = useMemo(() => {
    if (state.activeArrangementId === null) {
      return state.tracks.length > 0;
    }
    if (storeState.savedSnapshot !== null) {
      return !areArrangementsEqual(
        {
          settings: state.settings,
          tracks: state.tracks,
          drumsEnabled: state.drumsEnabled,
          drumVariation: state.drumVariation,
          drumVolume: state.drumVolume,
          masterVolume: state.masterVolume,
        },
        storeState.savedSnapshot,
      );
    }
    const currentSignature = computeArrangementSignature({
      settings: state.settings,
      tracks: state.tracks,
      drumsEnabled: state.drumsEnabled,
      drumVariation: state.drumVariation,
      drumVolume: state.drumVolume,
      masterVolume: state.masterVolume,
    });
    return currentSignature !== state.savedSignature;
  }, [
    state.activeArrangementId,
    state.savedSignature,
    state.settings,
    state.tracks,
    state.drumsEnabled,
    state.drumVariation,
    state.drumVolume,
    state.masterVolume,
    storeState.savedSnapshot,
  ]);

  const canUndo = storeState.undoHistory.length > 0;
  const canRedo = storeState.redoHistory.length > 0;
  const nextUndoSnapshot =
    storeState.undoHistory.length > 0
      ? storeState.undoHistory[storeState.undoHistory.length - 1]!
      : null;
  const nextRedoSnapshot =
    storeState.redoHistory.length > 0
      ? storeState.redoHistory[storeState.redoHistory.length - 1]!
      : null;

  return {
    ...state,
    undoByTrackId: storeState.undoByTrackId,
    isDirty,
    canUndo,
    canRedo,
    nextUndoSnapshot,
    nextRedoSnapshot,
    updateSettings,
    setChords,
    updateChordBar,
    setDrumsEnabled,
    setAutoGrooveEnabled,
    setKeyLocked,
    applyStarterGroove,
    setDrumVariation,
    setDrumVolume,
    setMasterVolume,
    setSelectedReferenceId,
    addTrack,
    updateTrackWithUndo,
    updateTrackNotesWithUndo,
    shiftTrackOctave,
    replaceTrackContentWithUndo,
    replaceTracksWithUndo,
    undoTrack,
    undo,
    redo,
    deleteTrack,
    toggleMute,
    toggleSolo,
    setVolume,
    setPan,
    setReverbSend,
    setEqLowDb,
    setEqHighDb,
    setTrackInstrument,
    renameTrack,
    toggleTrackBarLock,
    toggleAllTracksBarLock,
    clearAllTrackBarLocks,
    duplicateTrack,
    restoreTrack,
    reorderTracks,
    importMidiTracks,
    resetLoop,
    markArrangementSaved,
    loadArrangement,
    syncActiveArrangementName,
    detachArrangementIfActive,
  };
}
