import { Soundfont } from "smplr";
import { buildChordPreviewSegments, parseChordToMidiVoicing } from "../music/chords";
import type { DrumVariation, LoopBars, SwingGrid, TrackData } from "../types/music";
import {
  DrumEngine,
  type DrumEngineInterface,
  type DrumKitLoadError,
} from "./drums/drumEngine";
import { DRUM_KITS } from "./drums/kits";
import { getGenreDrumPreset } from "./drums/patterns";
import type { DrumKitId, GenreDrumPreset } from "./drums/types";
import {
  AudioLoadFailureError,
  type AudioLoadError,
  type FailedAudioSources,
} from "./errors";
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
  getAudibleTrackIds,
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
  onLoadError?: (error: AudioLoadError) => void;
  createSoundfont?: (context: AudioContext, instrumentName: string) => Soundfont;
  createDrumEngine?: (
    context: AudioContext,
    onLoadingDelta: (delta: number) => void,
    onLoadError: (error: DrumKitLoadError) => void,
  ) => DrumEngineInterface;
}

interface ActiveTrackVoice {
  stop: () => void;
  endTime: number;
}

function extractVoiceStopFn(handle: unknown): (() => void) | null {
  if (typeof handle === "function") {
    return () => {
      (handle as () => void)();
    };
  }
  if (
    typeof handle === "object" &&
    handle !== null &&
    "stop" in handle &&
    typeof (handle as { stop: unknown }).stop === "function"
  ) {
    return () => {
      (handle as { stop: () => void }).stop();
    };
  }
  return null;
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
  private readonly failedInstruments = new Set<string>();
  private readonly failedDrumKits = new Set<DrumKitId>();
  private readonly activeTrackVoices = new Map<string, Set<ActiveTrackVoice>>();
  private readonly createSoundfont: (context: AudioContext, instrumentName: string) => Soundfont;
  private readonly createDrumEngine: (
    context: AudioContext,
    onLoadingDelta: (delta: number) => void,
    onLoadError: (error: DrumKitLoadError) => void,
  ) => DrumEngineInterface;
  private readonly onLoadingChange?: (loadingCount: number) => void;
  private readonly onLoadError?: (error: AudioLoadError) => void;
  private drumEngine: DrumEngineInterface | null = null;
  private disposed = false;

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
  private previewTimerIds: number[] = [];
  private cachedMasterBeats = barsToBeats(DEFAULT_LOOP_BARS);
  private compiledTrackSchedule: IndexedTrackSchedule = { buckets: [] };
  private compiledDrumSchedule: IndexedDrumSchedule | null = null;
  private cachedDrumPreset: GenreDrumPreset | null = null;

  constructor(options: EngineOptions = {}) {
    this.createSoundfont = options.createSoundfont ?? defaultSoundfontFactory;
    this.createDrumEngine =
      options.createDrumEngine ??
      ((context, onLoadingDelta, onLoadError) =>
        new DrumEngine(context, { onLoadingDelta, onLoadError }));
    this.onLoadingChange = options.onLoadingChange;
    this.onLoadError = options.onLoadError;
  }

  private getOrCreateDrumEngine(): DrumEngineInterface {
    const context = this.ensureContext();
    if (!this.drumEngine) {
      this.drumEngine = this.createDrumEngine(
        context,
        (delta) => this.setLoadingDelta(delta),
        (error) => {
          if (this.disposed) {
            return;
          }
          this.failedDrumKits.add(error.kitId);
          this.onLoadError?.({
            kind: "drumKit",
            kitId: error.kitId,
            label: error.label,
            cause: error.cause,
          });
        },
      );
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

    this.failedInstruments.delete(instrumentName);
    const sf = this.createSoundfont(context, instrumentName);
    this.instruments.set(instrumentName, sf);
    this.setLoadingDelta(1);
    const readyPromise = sf.ready
      .then(() => {
        if (this.disposed) {
          return;
        }
        this.readyFlags.add(instrumentName);
        this.failedInstruments.delete(instrumentName);
      })
      .catch((cause: unknown) => {
        this.instruments.delete(instrumentName);
        this.readyPromises.delete(instrumentName);
        this.readyFlags.delete(instrumentName);
        if (this.disposed) {
          return;
        }
        this.failedInstruments.add(instrumentName);
        this.onLoadError?.({
          kind: "instrument",
          instrumentId: instrumentName,
          cause,
        });
      })
      .finally(() => {
        this.setLoadingDelta(-1);
      });
    this.readyPromises.set(instrumentName, readyPromise);
    return sf;
  }

  clearFailedAudioCache(sources?: Partial<FailedAudioSources>): void {
    const instrumentIds = sources?.instrumentIds ?? Array.from(this.failedInstruments);
    for (const id of instrumentIds) {
      this.failedInstruments.delete(id);
      if (!this.readyFlags.has(id)) {
        this.instruments.delete(id);
        this.readyPromises.delete(id);
      }
    }
    const drumKitIds = sources?.drumKitIds ?? Array.from(this.failedDrumKits);
    for (const kitId of drumKitIds) {
      this.failedDrumKits.delete(kitId);
    }
  }

  async retryAudioLoad(sources?: Partial<FailedAudioSources>): Promise<FailedAudioSources> {
    const instrumentIds = Array.from(
      new Set(sources?.instrumentIds ?? Array.from(this.failedInstruments)),
    );
    const drumKitIds = Array.from(
      new Set(sources?.drumKitIds ?? Array.from(this.failedDrumKits)),
    );
    this.clearFailedAudioCache({ instrumentIds, drumKitIds });

    const tasks: Array<Promise<void>> = [];
    if (instrumentIds.length > 0) {
      tasks.push(this.preloadInstruments(instrumentIds));
    }
    if (drumKitIds.length > 0) {
      const drums = this.getOrCreateDrumEngine();
      drums.setVolume(this.state.drumVolume);
      for (const kitId of drumKitIds) {
        tasks.push(
          drums.preloadKit(kitId).then(() => {
            if (drums.isKitReady(kitId)) {
              this.failedDrumKits.delete(kitId);
            }
          }),
        );
      }
    }

    await Promise.all(tasks);

    return {
      instrumentIds: instrumentIds.filter((id) => !this.readyFlags.has(id)),
      drumKitIds: drumKitIds.filter((kitId) => !this.drumEngine?.isKitReady(kitId)),
    };
  }

  private removeActiveTrackVoice(trackId: string, voice: ActiveTrackVoice): void {
    const voices = this.activeTrackVoices.get(trackId);
    if (!voices) {
      return;
    }
    voices.delete(voice);
    if (voices.size === 0) {
      this.activeTrackVoices.delete(trackId);
    }
  }

  private registerActiveTrackVoice(
    trackId: string,
    voice: ActiveTrackVoice,
    now: number,
  ): void {
    let voices = this.activeTrackVoices.get(trackId);
    if (!voices) {
      voices = new Set<ActiveTrackVoice>();
      this.activeTrackVoices.set(trackId, voices);
    } else if (voices.size > 0) {
      for (const existing of voices) {
        if (existing.endTime < now - 0.5) {
          voices.delete(existing);
        }
      }
    }
    voices.add(voice);
  }

  private stopTrackVoices(trackId: string): void {
    const voices = this.activeTrackVoices.get(trackId);
    if (!voices) {
      return;
    }
    this.activeTrackVoices.delete(trackId);
    for (const voice of voices) {
      try {
        voice.stop();
      } catch {
        // Ignore already-stopped voice cleanup errors
      }
    }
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

    const prevAudibleIds =
      this.isPlaying && next.tracks !== prev.tracks ? getAudibleTrackIds(prev.tracks) : null;

    this.state = next;
    this.cachedMasterBeats = nextMasterBeats;

    if (prevAudibleIds) {
      const nextAudibleIds = getAudibleTrackIds(next.tracks);
      for (const trackId of prevAudibleIds) {
        if (!nextAudibleIds.has(trackId)) {
          this.stopTrackVoices(trackId);
        }
      }
    }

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
      const audibleIds = getAudibleTrackIds(next.tracks);
      for (const track of next.tracks) {
        if (audibleIds.has(track.id) && !this.failedInstruments.has(track.instrument_id)) {
          this.getOrLoadInstrument(track.instrument_id);
        }
      }
      if (next.drumsEnabled) {
        const preset = this.cachedDrumPreset ?? getGenreDrumPreset(next.genre);
        const drums = this.getOrCreateDrumEngine();
        drums.setVolume(next.drumVolume);
        if (!this.failedDrumKits.has(preset.kitId)) {
          void drums.preloadKit(preset.kitId).then(() => {
            if (drums.isKitReady(preset.kitId)) {
              this.failedDrumKits.delete(preset.kitId);
            }
          });
        }
      }
    }
  }

  async start(startBeat = 0): Promise<void> {
    this.stopPreview();
    const context = this.ensureContext();
    if (context.state === "suspended") {
      await context.resume();
    }

    const audibleTrackIds = getAudibleTrackIds(this.state.tracks);
    const audibleInstrumentIds = Array.from(
      new Set(
        this.state.tracks
          .filter((track) => audibleTrackIds.has(track.id))
          .map((track) => track.instrument_id),
      ),
    );
    const activeDrumKitId = this.state.drumsEnabled
      ? getGenreDrumPreset(this.state.genre).kitId
      : null;

    this.clearFailedAudioCache({
      instrumentIds: audibleInstrumentIds,
      drumKitIds: activeDrumKitId ? [activeDrumKitId] : [],
    });

    const preloadTasks: Array<Promise<void>> = [
      this.preloadInstruments(audibleInstrumentIds),
    ];
    if (activeDrumKitId) {
      const drums = this.getOrCreateDrumEngine();
      drums.setVolume(this.state.drumVolume);
      preloadTasks.push(
        drums.preloadKit(activeDrumKitId).then(() => {
          if (drums.isKitReady(activeDrumKitId)) {
            this.failedDrumKits.delete(activeDrumKitId);
          }
        }),
      );
    }
    await Promise.all(preloadTasks);
    if (this.isPlaying) {
      return;
    }

    const failedInstrumentIds = audibleInstrumentIds.filter((id) => !this.readyFlags.has(id));
    const drumKitFailed = activeDrumKitId ? !this.drumEngine?.isKitReady(activeDrumKitId) : false;
    const totalAudibleSources = audibleInstrumentIds.length + (activeDrumKitId ? 1 : 0);
    const readyAudibleCount =
      (audibleInstrumentIds.length - failedInstrumentIds.length) +
      (activeDrumKitId && !drumKitFailed ? 1 : 0);

    if (totalAudibleSources > 0 && readyAudibleCount === 0) {
      throw new AudioLoadFailureError(
        {
          instrumentIds: failedInstrumentIds,
          drumKitIds: activeDrumKitId && drumKitFailed ? [activeDrumKitId] : [],
        },
        "playback",
      );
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
    this.activeTrackVoices.clear();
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
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.activeTrackVoices.clear();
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

    this.failedInstruments.delete(instrumentId);
    const sf = this.getOrLoadInstrument(instrumentId);
    if (!this.readyFlags.has(instrumentId)) {
      await (this.readyPromises.get(instrumentId) ?? Promise.resolve());
    }
    if (token !== this.notePreviewToken || !this.context) {
      return;
    }
    if (!this.readyFlags.has(instrumentId)) {
      throw new AudioLoadFailureError(
        { instrumentIds: [instrumentId], drumKitIds: [] },
        "preview",
      );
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
      if (this.failedInstruments.has(item.instrumentId)) {
        continue;
      }
      const sf = this.getOrLoadInstrument(item.instrumentId);
      if (!this.readyFlags.has(item.instrumentId)) {
        continue;
      }
      const noteTime = windowStartTime + beatsToSeconds(item.offsetBeats, this.state.bpm);
      const durationSec = beatsToSeconds(item.note.duration_beats, this.state.bpm);
      const scaledVelocity = Math.max(1, Math.min(127, Math.round(item.note.velocity * item.volume)));
      let voiceRecord: ActiveTrackVoice | null = null;
      const handle = sf.start({
        note: item.note.midi,
        velocity: scaledVelocity,
        time: noteTime,
        duration: durationSec,
        onEnded: () => {
          if (voiceRecord) {
            this.removeActiveTrackVoice(item.trackId, voiceRecord);
          }
        },
      });
      const stopFn = extractVoiceStopFn(handle);
      if (stopFn) {
        voiceRecord = {
          stop: stopFn,
          endTime: noteTime + durationSec,
        };
        this.registerActiveTrackVoice(item.trackId, voiceRecord, now);
      }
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
    this.disposed = true;
    this.stop();
    for (const sf of this.instruments.values()) {
      sf.dispose();
    }
    this.drumEngine?.dispose();
    this.drumEngine = null;
    this.instruments.clear();
    this.readyPromises.clear();
    this.readyFlags.clear();
    this.failedInstruments.clear();
    this.failedDrumKits.clear();
    this.activeTrackVoices.clear();
    if (this.context && typeof this.context.close === "function") {
      void this.context.close();
    }
    this.context = null;
  }
}
