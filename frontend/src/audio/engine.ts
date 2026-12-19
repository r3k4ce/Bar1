import { Soundfont } from "smplr";
import { buildChordPreviewSegments, parseChordToMidiVoicing } from "../music/chords";
import type { DrumVariation, LoopBars, SwingGrid, TrackData } from "../types/music";
import { DrumEngine, type DrumEngineInterface } from "./drums/drumEngine";
import { DRUM_KITS } from "./drums/kits";
import { getGenreDrumPreset } from "./drums/patterns";
import type { GenreDrumPreset } from "./drums/types";
import {
  BEATS_PER_BAR,
  DEFAULT_LOOP_BARS,
  type IndexedDrumSchedule,
  type IndexedTrackSchedule,
  barsToBeats,
  beatsToSeconds,
  collectIndexedDrumHitsInWindow,
  collectIndexedEventsInWindow,
  compileDrumSchedule,
  compileTrackSchedule,
  getMasterBars,
  secondsToBeats,
  wrapBeat,
} from "./scheduler";

interface EngineState {
  tracks: TrackData[];
  bpm: number;
  bars: LoopBars;
  genre: string;
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  swing: number;
  swingGrid: SwingGrid;
}

interface EngineOptions {
  onLoadingChange?: (loadingCount: number) => void;
  createSoundfont?: (context: AudioContext, instrumentName: string) => Soundfont;
  createDrumEngine?: (
    context: AudioContext,
    onLoadingDelta: (delta: number) => void,
  ) => DrumEngineInterface;
}

interface ChordPreviewOptions {
  bars: LoopBars;
  bpm: number;
  onBarChange?: (barIndex: number | null) => void;
  onComplete?: () => void;
}

const SCHEDULER_INTERVAL_MS = 25;
const LOOKAHEAD_SECONDS = 0.1;
const PREVIEW_INSTRUMENT_ID = "electric_piano_1";
const PREVIEW_ROLL_STEP_SECONDS = 0.015;
const PREVIEW_NOTE_DURATION_BEATS = 3.85;
const SINGLE_CHORD_PREVIEW_DURATION_SECONDS = 1.2;
const PREVIEW_BASE_VELOCITY = 74;
const PREVIEW_MAX_VELOCITY = 82;

function scheduleRolledChordVoices(
  sf: Soundfont,
  midiNotes: readonly number[],
  startTime: number,
  durationSeconds: number,
): void {
  for (let voiceIndex = 0; voiceIndex < midiNotes.length; voiceIndex += 1) {
    const midi = midiNotes[voiceIndex]!;
    const velocity = Math.min(PREVIEW_MAX_VELOCITY, PREVIEW_BASE_VELOCITY + voiceIndex * 2);
    sf.start({
      note: midi,
      velocity,
      time: startTime + voiceIndex * PREVIEW_ROLL_STEP_SECONDS,
      duration: durationSeconds,
    });
  }
}

function defaultSoundfontFactory(context: AudioContext, instrumentName: string): Soundfont {
  return Soundfont(context, {
    instrument: instrumentName,
    kit: "MusyngKite",
  });
}

export class LoopAudioEngine {
  private context: AudioContext | null = null;
  private readonly instruments = new Map<string, Soundfont>();
  private readonly readyPromises = new Map<string, Promise<void>>();
  private readonly readyFlags = new Set<string>();
  private readonly createSoundfont: (context: AudioContext, instrumentName: string) => Soundfont;
  private readonly createDrumEngine: (
    context: AudioContext,
    onLoadingDelta: (delta: number) => void,
  ) => DrumEngineInterface;
  private readonly onLoadingChange?: (loadingCount: number) => void;
  private drumEngine: DrumEngineInterface | null = null;

  private state: EngineState = {
    tracks: [],
    bpm: 110,
    bars: DEFAULT_LOOP_BARS,
    genre: "auto",
    drumsEnabled: false,
    drumVariation: "A",
    drumVolume: 0.75,
    swing: 0,
    swingGrid: "16th",
  };
  private isPlaying = false;
  private timerId: number | null = null;
  private anchorTime = 0;
  private anchorBeat = 0;
  private scheduledUntilBeat = 0;
  private loadingCount = 0;
  private previewToken = 0;
  private notePreviewToken = 0;
  private liveGeneration = 0;
  private liveVoiceCounter = 0;
  private readonly liveVoices = new Map<
    string,
    { instrumentId: string; midi: number; stopId: string; stopHandle?: () => void }
  >();
  private readonly liveNoteTokens = new Map<string, number>();
  private previewTimerIds: number[] = [];
  private cachedMasterBeats = barsToBeats(DEFAULT_LOOP_BARS);
  private compiledTrackSchedule: IndexedTrackSchedule = { buckets: [] };
  private compiledDrumSchedule: IndexedDrumSchedule | null = null;
  private cachedDrumPreset: GenreDrumPreset | null = null;

  constructor(options: EngineOptions = {}) {
    this.createSoundfont = options.createSoundfont ?? defaultSoundfontFactory;
    this.createDrumEngine =
      options.createDrumEngine ??
      ((context, onLoadingDelta) => new DrumEngine(context, { onLoadingDelta }));
    this.onLoadingChange = options.onLoadingChange;
  }

  private getOrCreateDrumEngine(): DrumEngineInterface {
    const context = this.ensureContext();
    if (!this.drumEngine) {
      this.drumEngine = this.createDrumEngine(context, (delta) => this.setLoadingDelta(delta));
    }
    return this.drumEngine;
  }

  private ensureContext(): AudioContext {
    if (!this.context) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.context = new AudioCtx();
    }
    return this.context;
  }

  private setLoadingDelta(delta: number): void {
    this.loadingCount = Math.max(0, this.loadingCount + delta);
    this.onLoadingChange?.(this.loadingCount);
  }

  private getOrLoadInstrument(instrumentName: string): Soundfont {
    const context = this.ensureContext();
    const existing = this.instruments.get(instrumentName);
    if (existing) {
      return existing;
    }

    const sf = this.createSoundfont(context, instrumentName);
    this.instruments.set(instrumentName, sf);
    this.setLoadingDelta(1);
    const readyPromise = sf.ready
      .then(() => {
        this.readyFlags.add(instrumentName);
      })
      .catch(() => {
        this.instruments.delete(instrumentName);
      })
      .finally(() => {
        this.setLoadingDelta(-1);
      });
    this.readyPromises.set(instrumentName, readyPromise);
    return sf;
  }

  async preloadInstruments(instrumentNames: string[]): Promise<void> {
    if (instrumentNames.length === 0) {
      return;
    }
    const unique = Array.from(new Set(instrumentNames));
    const promises = unique.map((name) => {
      this.getOrLoadInstrument(name);
      return this.readyPromises.get(name) ?? Promise.resolve();
    });
    await Promise.all(promises);
  }

  updateState(next: EngineState): void {
    const prev = this.state;
    if (this.isPlaying && this.context && next.bpm !== prev.bpm) {
      const now = this.context.currentTime;
      const elapsedBeats = secondsToBeats(Math.max(0, now - this.anchorTime), prev.bpm);
      this.anchorBeat = this.anchorBeat + elapsedBeats;
      this.anchorTime = now;
    }
    const nextMasterBeats = barsToBeats(getMasterBars(next.tracks, next.bars));
    const trackScheduleDirty =
      next.tracks !== prev.tracks ||
      next.swing !== prev.swing ||
      next.swingGrid !== prev.swingGrid ||
      nextMasterBeats !== this.cachedMasterBeats;
    const drumScheduleDirty =
      next.drumsEnabled !== prev.drumsEnabled ||
      (next.drumsEnabled &&
        (this.compiledDrumSchedule === null ||
          next.genre !== prev.genre ||
          next.drumVariation !== prev.drumVariation ||
          next.swing !== prev.swing ||
          next.swingGrid !== prev.swingGrid));

    this.state = next;
    this.cachedMasterBeats = nextMasterBeats;

    if (trackScheduleDirty) {
      this.compiledTrackSchedule = compileTrackSchedule(
        next.tracks,
        next.swing,
        next.swingGrid,
        nextMasterBeats,
      );
    }

    if (drumScheduleDirty) {
      if (next.drumsEnabled) {
        const preset = getGenreDrumPreset(next.genre);
        const pattern = preset.patterns[next.drumVariation];
        const defaultPan = DRUM_KITS[preset.kitId].defaultPan;
        this.cachedDrumPreset = preset;
        this.compiledDrumSchedule = compileDrumSchedule(
          pattern,
          next.swing,
          next.swingGrid,
          defaultPan,
        );
      } else {
        this.cachedDrumPreset = null;
        this.compiledDrumSchedule = null;
      }
    }

    if (this.drumEngine) {
      this.drumEngine.setVolume(next.drumVolume);
      if (prev.drumsEnabled && !next.drumsEnabled) {
        this.drumEngine.stopAll();
      }
    }
    if (this.context) {
      for (const track of next.tracks) {
        this.getOrLoadInstrument(track.instrument_id);
      }
      if (next.drumsEnabled) {
        const preset = this.cachedDrumPreset ?? getGenreDrumPreset(next.genre);
        const drums = this.getOrCreateDrumEngine();
        drums.setVolume(next.drumVolume);
        void drums.preloadKit(preset.kitId);
      }
    }
  }

  async start(startBeat = 0): Promise<void> {
    this.stopPreview();
    const context = this.ensureContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    const preloadTasks: Array<Promise<void>> = [
      this.preloadInstruments(this.state.tracks.map((track) => track.instrument_id)),
    ];
    if (this.state.drumsEnabled) {
      const preset = getGenreDrumPreset(this.state.genre);
      const drums = this.getOrCreateDrumEngine();
      drums.setVolume(this.state.drumVolume);
      preloadTasks.push(drums.preloadKit(preset.kitId));
    }
    await Promise.all(preloadTasks);
    if (this.isPlaying) {
      return;
    }

    const initialBeat = wrapBeat(Math.max(0, startBeat), this.getMasterBeats());
    this.isPlaying = true;
    this.anchorTime = context.currentTime + 0.03;
    this.anchorBeat = initialBeat;
    this.scheduledUntilBeat = initialBeat;
    this.tick();
    this.timerId = window.setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
  }

  seekToBeat(beat: number): void {
    const target = wrapBeat(Math.max(0, beat), this.getMasterBeats());
    if (!this.isPlaying || !this.context) {
      this.anchorBeat = target;
      this.scheduledUntilBeat = target;
      return;
    }
    for (const sf of this.instruments.values()) {
      sf.stop();
    }
    this.drumEngine?.stopAll();
    this.anchorTime = this.context.currentTime + 0.02;
    this.anchorBeat = target;
    this.scheduledUntilBeat = target;
    this.tick();
  }

  stop(): void {
    this.stopPreview();
    this.stopAllLiveNotes();
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const sf of this.instruments.values()) {
      sf.stop();
    }
    this.drumEngine?.stopAll();
  }

  stopPreview(): void {
    this.previewToken += 1;
    for (const timerId of this.previewTimerIds) {
      window.clearTimeout(timerId);
    }
    this.previewTimerIds = [];
    if (!this.isPlaying) {
      this.instruments.get(PREVIEW_INSTRUMENT_ID)?.stop();
    }
  }

  private async preparePreviewInstrument(
    token: number,
  ): Promise<{ context: AudioContext; sf: Soundfont } | null> {
    const context = this.ensureContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    if (token !== this.previewToken) {
      return null;
    }

    await this.preloadInstruments([PREVIEW_INSTRUMENT_ID]);
    if (token !== this.previewToken) {
      return null;
    }

    const sf = this.instruments.get(PREVIEW_INSTRUMENT_ID);
    if (!sf || !this.readyFlags.has(PREVIEW_INSTRUMENT_ID)) {
      return null;
    }
    return { context, sf };
  }

  async previewChords(
    chords: readonly string[],
    options: ChordPreviewOptions,
  ): Promise<boolean> {
    const segments = buildChordPreviewSegments(chords, options.bars);
    if (segments.length === 0) {
      return false;
    }

    this.stop();
    const token = ++this.previewToken;

    const prepared = await this.preparePreviewInstrument(token);
    if (!prepared) {
      return false;
    }
    const { context, sf } = prepared;

    const bpm = options.bpm > 0 ? options.bpm : 110;
    const startTime = context.currentTime + 0.03;

    for (const segment of segments) {
      const segmentOffsetBeats = segment.barIndex * BEATS_PER_BAR + segment.startBeatInBar;
      const segmentAudioTime = startTime + beatsToSeconds(segmentOffsetBeats, bpm);
      const durationBeats =
        (segment.durationBeats / BEATS_PER_BAR) * PREVIEW_NOTE_DURATION_BEATS;
      const noteDurationSeconds = beatsToSeconds(durationBeats, bpm);
      scheduleRolledChordVoices(sf, segment.midiNotes, segmentAudioTime, noteDurationSeconds);
    }

    for (let barIndex = 0; barIndex < options.bars; barIndex += 1) {
      const barOffsetSeconds = beatsToSeconds(barIndex * BEATS_PER_BAR, bpm);
      const barTimerId = window.setTimeout(() => {
        if (token !== this.previewToken) {
          return;
        }
        options.onBarChange?.(barIndex);
      }, Math.round(barOffsetSeconds * 1000));
      this.previewTimerIds.push(barTimerId);
    }

    const totalDurationMs = Math.round(beatsToSeconds(barsToBeats(options.bars), bpm) * 1000);
    const completeTimerId = window.setTimeout(() => {
      if (token !== this.previewToken) {
        return;
      }
      this.previewTimerIds = [];
      options.onBarChange?.(null);
      options.onComplete?.();
    }, totalDurationMs);
    this.previewTimerIds.push(completeTimerId);

    return true;
  }

  async previewSingleChord(symbol: string): Promise<boolean> {
    const midiNotes = parseChordToMidiVoicing(symbol);
    if (midiNotes.length === 0) {
      return false;
    }

    this.stopPreview();
    const token = ++this.previewToken;

    const prepared = await this.preparePreviewInstrument(token);
    if (!prepared) {
      return false;
    }

    scheduleRolledChordVoices(
      prepared.sf,
      midiNotes,
      prepared.context.currentTime + 0.02,
      SINGLE_CHORD_PREVIEW_DURATION_SECONDS,
    );
    return true;
  }

  async previewNote(
    instrumentId: string,
    midi: number,
    velocity = 96,
    durationSec = 0.25,
  ): Promise<void> {
    const token = ++this.notePreviewToken;
    const context = this.ensureContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    if (token !== this.notePreviewToken || !this.context) {
      return;
    }

    const sf = this.getOrLoadInstrument(instrumentId);
    if (!this.readyFlags.has(instrumentId)) {
      await (this.readyPromises.get(instrumentId) ?? Promise.resolve());
    }
    if (
      token !== this.notePreviewToken ||
      !this.context ||
      !this.readyFlags.has(instrumentId)
    ) {
      return;
    }

    const clampedMidi = Math.max(0, Math.min(127, Math.round(midi)));
    const clampedVelocity = Math.max(1, Math.min(127, Math.round(velocity)));
    sf.start({
      note: clampedMidi,
      velocity: clampedVelocity,
      time: this.context.currentTime,
      duration: Math.max(0.05, durationSec),
    });
  }

  async liveNoteOn(instrumentId: string, midi: number, velocity = 100): Promise<void> {
    const clampedMidi = Math.max(0, Math.min(127, Math.round(midi)));
    const clampedVelocity = Math.max(1, Math.min(127, Math.round(velocity)));
    const voiceKey = `${instrumentId}:${clampedMidi}`;

    // Release any existing live voice on the same instrument+pitch before re-triggering.
    if (this.liveVoices.has(voiceKey)) {
      this.liveNoteOff(instrumentId, clampedMidi);
    }

    const generation = this.liveGeneration;
    const token = (this.liveNoteTokens.get(voiceKey) ?? 0) + 1;
    this.liveNoteTokens.set(voiceKey, token);

    const context = this.ensureContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    if (
      generation !== this.liveGeneration ||
      this.liveNoteTokens.get(voiceKey) !== token ||
      !this.context
    ) {
      return;
    }

    const sf = this.getOrLoadInstrument(instrumentId);
    if (!this.readyFlags.has(instrumentId)) {
      await (this.readyPromises.get(instrumentId) ?? Promise.resolve());
    }
    if (
      generation !== this.liveGeneration ||
      this.liveNoteTokens.get(voiceKey) !== token ||
      !this.context ||
      !this.readyFlags.has(instrumentId)
    ) {
      return;
    }

    const stopId = `live-${++this.liveVoiceCounter}`;
    const handle = sf.start({
      note: clampedMidi,
      velocity: clampedVelocity,
      time: this.context.currentTime,
      stopId,
    });
    this.liveVoices.set(voiceKey, {
      instrumentId,
      midi: clampedMidi,
      stopId,
      stopHandle: typeof handle === "function" ? handle : undefined,
    });
  }

  liveNoteOff(instrumentId: string, midi: number): void {
    const clampedMidi = Math.max(0, Math.min(127, Math.round(midi)));
    const voiceKey = `${instrumentId}:${clampedMidi}`;
    // Invalidate any in-flight liveNoteOn for this key so it won't sound after release.
    this.liveNoteTokens.set(voiceKey, (this.liveNoteTokens.get(voiceKey) ?? 0) + 1);

    const active = this.liveVoices.get(voiceKey);
    if (!active) {
      return;
    }
    this.liveVoices.delete(voiceKey);
    if (active.stopHandle) {
      active.stopHandle();
    } else {
      this.instruments.get(active.instrumentId)?.stop({ stopId: active.stopId });
    }
  }

  stopAllLiveNotes(): void {
    this.liveGeneration += 1;
    this.liveNoteTokens.clear();
    for (const active of this.liveVoices.values()) {
      if (active.stopHandle) {
        active.stopHandle();
      } else {
        this.instruments.get(active.instrumentId)?.stop({ stopId: active.stopId });
      }
    }
    this.liveVoices.clear();
  }

  private getMasterBeats(): number {
    return this.cachedMasterBeats;
  }

  getCurrentBeat(): number {
    if (!this.isPlaying || !this.context) {
      return 0;
    }
    const elapsedSeconds = Math.max(0, this.context.currentTime - this.anchorTime);
    const loopBeats = this.getMasterBeats();
    return wrapBeat(this.anchorBeat + secondsToBeats(elapsedSeconds, this.state.bpm), loopBeats);
  }

  private tick(): void {
    if (!this.isPlaying || !this.context) {
      return;
    }
    const now = this.context.currentTime;
    const lookaheadBeat =
      this.anchorBeat + secondsToBeats(Math.max(0, now + LOOKAHEAD_SECONDS - this.anchorTime), this.state.bpm);

    if (lookaheadBeat <= this.scheduledUntilBeat) {
      return;
    }

    const windowStart = this.scheduledUntilBeat;
    const windowEnd = lookaheadBeat;
    const windowStartTime =
      this.anchorTime + beatsToSeconds(windowStart - this.anchorBeat, this.state.bpm);

    const loopBeats = this.cachedMasterBeats;
    const events = collectIndexedEventsInWindow(this.compiledTrackSchedule, windowStart, windowEnd);
    for (const item of events) {
      const sf = this.getOrLoadInstrument(item.instrumentId);
      if (!this.readyFlags.has(item.instrumentId)) {
        continue;
      }
      const noteTime = windowStartTime + beatsToSeconds(item.offsetBeats, this.state.bpm);
      const durationSec = beatsToSeconds(item.note.duration_beats, this.state.bpm);
      const scaledVelocity = Math.max(1, Math.min(127, Math.round(item.note.velocity * item.volume)));
      sf.start({
        note: item.note.midi,
        velocity: scaledVelocity,
        time: noteTime,
        duration: durationSec,
      });
    }

    if (
      this.state.drumsEnabled &&
      this.drumEngine &&
      this.cachedDrumPreset &&
      this.compiledDrumSchedule
    ) {
      const preset = this.cachedDrumPreset;
      const hits = collectIndexedDrumHitsInWindow(this.compiledDrumSchedule, windowStart, windowEnd);
      for (const hit of hits) {
        const hitTime = Math.max(
          now,
          windowStartTime + beatsToSeconds(hit.offsetBeats, this.state.bpm) + hit.offsetMs / 1000,
        );
        this.drumEngine.triggerHit(
          preset.kitId,
          preset.fxPreset,
          hit,
          hitTime,
          this.state.bpm,
          preset.genreId,
        );
      }
    }

    // Normalize anchorBeat occasionally so long playback sessions stay bounded.
    if (windowEnd >= loopBeats * 4) {
      const shift = Math.floor(windowEnd / loopBeats) * loopBeats;
      this.anchorBeat -= shift;
      this.scheduledUntilBeat = windowEnd - shift;
    } else {
      this.scheduledUntilBeat = windowEnd;
    }
  }

  dispose(): void {
    this.stop();
    for (const sf of this.instruments.values()) {
      sf.dispose();
    }
    this.drumEngine?.dispose();
    this.drumEngine = null;
    this.instruments.clear();
    this.readyPromises.clear();
    this.readyFlags.clear();
    if (this.context && typeof this.context.close === "function") {
      void this.context.close();
    }
    this.context = null;
  }
}
