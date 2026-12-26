import type { Soundfont } from "smplr";
import { buildChordPreviewSegments, parseChordToMidiVoicing } from "../music/chords";
import { clamp } from "../music/pitch";
import type { DrumVariation, LoopBars, SwingGrid, TrackData } from "../types/music";
import {
  DrumEngine,
  buildDampedStereoImpulseResponse,
  disconnectNodes,
  type DrumEngineInterface,
} from "./drums/drumEngine";
import { DRUM_KITS } from "./drums/kits";
import { getGenreDrumPreset } from "./drums/patterns";
import type { DrumKitId, GenreDrumPreset, GenreReverbSpec } from "./drums/types";
import { getErrorMessage } from "../utils/errors";
import { DEFAULT_SOUNDFONT_KIT, SoundfontBufferCache } from "./soundfontCache";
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

export interface EngineState {
  tracks: TrackData[];
  bpm: number;
  bars: LoopBars;
  genre: string;
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  masterVolume?: number;
  swing: number;
  swingGrid: SwingGrid;
  humanize?: number;
}

export interface AudioAssetRef {
  kind: "instrument" | "drum_kit";
  id: string;
}

export interface AudioLoadError extends AudioAssetRef {
  message: string;
}

interface InstrumentFailureRecord {
  attempts: number;
  nextRetryAt: number;
  exhausted: boolean;
  message: string;
}

export interface EngineOptions {
  onLoadingChange?: (loadingCount: number) => void;
  onLoadError?: (error: AudioLoadError) => void;
  onLoadSuccess?: (asset: AudioAssetRef) => void;
  createSoundfont?: (
    context: AudioContext,
    instrumentName: string,
    destination?: AudioNode,
  ) => Soundfont;
  createDrumEngine?: (
    context: AudioContext,
    onLoadingDelta: (delta: number) => void,
    onLoadError: (kitId: DrumKitId, error: unknown) => void,
    destination?: AudioNode,
  ) => DrumEngineInterface;
}

interface TrackChannelStrip {
  trackId: string;
  instrumentId: string;
  input: AudioNode | undefined;
  lowEq: BiquadFilterNode | null;
  highEq: BiquadFilterNode | null;
  gainNode: GainNode | null;
  panner: StereoPannerNode | null;
  reverbSend: GainNode | null;
  nodes: AudioNode[];
  soundfont: Soundfont | null;
  readyPromise: Promise<void> | null;
  ready: boolean;
  loadGeneration: number;
}

interface ChordPreviewOptions {
  bars: LoopBars;
  bpm: number;
  onBarChange?: (barIndex: number | null) => void;
  onComplete?: () => void;
}

const SCHEDULER_INTERVAL_MS = 25;
const LOOKAHEAD_SECONDS = 0.1;
const MAX_INSTRUMENT_LOAD_ATTEMPTS = 3;
const INSTRUMENT_RETRY_BACKOFF_MS = [500, 1500] as const;
const PREVIEW_INSTRUMENT_ID = "electric_piano_1";
const PREVIEW_ROLL_STEP_SECONDS = 0.015;
const PREVIEW_NOTE_DURATION_BEATS = 3.85;
const SINGLE_CHORD_PREVIEW_DURATION_SECONDS = 1.2;
const PREVIEW_BASE_VELOCITY = 74;
const PREVIEW_MAX_VELOCITY = 82;
const PARAM_SMOOTH_TIME_CONSTANT = 0.015;
const EQ_LOW_SHELF_HZ = 250;
const EQ_HIGH_SHELF_HZ = 4000;
const MASTER_ANALYSER_FFT_SIZE = 256;
const MELODIC_REVERB_SPEC: GenreReverbSpec = {
  durationSec: 1.8,
  decayPower: 2.6,
  preDelaySec: 0.018,
  hpfHz: 220,
  lpfStartHz: 7500,
  lpfEndHz: 2200,
  wetGain: 0.75,
};

function setAudioParamSmooth(param: AudioParam, value: number, currentTime: number): void {
  if (typeof param.setTargetAtTime === "function") {
    param.setTargetAtTime(value, currentTime, PARAM_SMOOTH_TIME_CONSTANT);
  } else {
    param.value = value;
  }
}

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

function tracksScheduleChanged(prev: readonly TrackData[], next: readonly TrackData[]): boolean {
  if (prev === next) {
    return false;
  }
  if (prev.length !== next.length) {
    return true;
  }
  for (let i = 0; i < next.length; i += 1) {
    const prevTrack = prev[i]!;
    const nextTrack = next[i]!;
    if (prevTrack === nextTrack) {
      continue;
    }
    if (
      prevTrack.id !== nextTrack.id ||
      prevTrack.notes !== nextTrack.notes ||
      prevTrack.bars !== nextTrack.bars ||
      prevTrack.instrument_id !== nextTrack.instrument_id
    ) {
      return true;
    }
  }
  return false;
}

export class LoopAudioEngine {
  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private analyserFloatBuffer: Float32Array<ArrayBuffer> | null = null;
  private analyserByteBuffer: Uint8Array<ArrayBuffer> | null = null;
  private reverbSendInput: GainNode | null = null;
  private reverbBusNodes: AudioNode[] = [];
  private readonly trackStrips = new Map<string, TrackChannelStrip>();
  private readonly instruments = new Map<string, Soundfont>();
  private readonly readyPromises = new Map<string, Promise<void>>();
  private readonly readyFlags = new Set<string>();
  private readonly failedInstruments = new Map<string, InstrumentFailureRecord>();
  private readonly failedDrumKits = new Set<DrumKitId>();
  private readonly customCreateSoundfont?: (
    context: AudioContext,
    instrumentName: string,
    destination?: AudioNode,
  ) => Soundfont;
  private soundfontCache: SoundfontBufferCache | null = null;
  private readonly createDrumEngine: (
    context: AudioContext,
    onLoadingDelta: (delta: number) => void,
    onLoadError: (kitId: DrumKitId, error: unknown) => void,
    destination?: AudioNode,
  ) => DrumEngineInterface;
  private readonly onLoadingChange?: (loadingCount: number) => void;
  private readonly onLoadError?: (error: AudioLoadError) => void;
  private readonly onLoadSuccess?: (asset: AudioAssetRef) => void;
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
    masterVolume: 1.0,
    swing: 0,
    swingGrid: "16th",
    humanize: 0,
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
  private readonly audibleVolumeByTrackId = new Map<string, number>();
  private compiledDrumSchedule: IndexedDrumSchedule | null = null;
  private cachedDrumPreset: GenreDrumPreset | null = null;

  constructor(options: EngineOptions = {}) {
    this.customCreateSoundfont = options.createSoundfont;
    this.createDrumEngine =
      options.createDrumEngine ??
      ((context, onLoadingDelta, onLoadError, destination) =>
        new DrumEngine(context, { onLoadingDelta, onLoadError, destination }));
    this.onLoadingChange = options.onLoadingChange;
    this.onLoadError = options.onLoadError;
    this.onLoadSuccess = options.onLoadSuccess;
  }

  private getOrCreateDrumEngine(): DrumEngineInterface {
    const context = this.ensureContext();
    if (!this.drumEngine) {
      this.drumEngine = this.createDrumEngine(
        context,
        (delta) => this.setLoadingDelta(delta),
        (kitId, error) => this.handleDrumKitLoadError(kitId, error),
        this.masterGain ?? undefined,
      );
    }
    return this.drumEngine;
  }

  private handleDrumKitLoadError(kitId: DrumKitId, error: unknown): void {
    if (this.disposed) {
      return;
    }
    this.failedDrumKits.add(kitId);
    this.onLoadError?.({
      kind: "drum_kit",
      id: kitId,
      message: getErrorMessage(error, `Failed to load drum kit ${kitId}.`),
    });
  }

  private ensureAudioGraph(context: AudioContext): void {
    if (!this.masterGain && typeof context.createGain === "function") {
      const masterGain = context.createGain();
      masterGain.gain.value = clamp(this.state.masterVolume ?? 1.0, 0, 1);
      if (typeof context.createAnalyser === "function") {
        const analyser = context.createAnalyser();
        analyser.fftSize = MASTER_ANALYSER_FFT_SIZE;
        analyser.smoothingTimeConstant = 0.8;
        masterGain.connect(analyser);
        analyser.connect(context.destination);
        this.masterAnalyser = analyser;
      } else {
        masterGain.connect(context.destination);
      }
      this.masterGain = masterGain;
    }

    if (
      this.masterGain &&
      !this.reverbSendInput &&
      typeof context.createGain === "function" &&
      typeof context.createConvolver === "function" &&
      typeof context.createBuffer === "function"
    ) {
      const sendInput = context.createGain();
      const busNodes: AudioNode[] = [sendInput];
      let target: AudioNode = sendInput;

      if (typeof context.createBiquadFilter === "function") {
        const hpf = context.createBiquadFilter();
        hpf.type = "highpass";
        hpf.frequency.value = MELODIC_REVERB_SPEC.hpfHz;
        hpf.Q.value = 0.7;
        target.connect(hpf);
        busNodes.push(hpf);
        target = hpf;
      }

      const convolver = context.createConvolver();
      convolver.buffer = buildDampedStereoImpulseResponse(context, MELODIC_REVERB_SPEC);
      const wetGain = context.createGain();
      wetGain.gain.value = MELODIC_REVERB_SPEC.wetGain;
      target.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(this.masterGain);
      busNodes.push(convolver, wetGain);

      this.reverbSendInput = sendInput;
      this.reverbBusNodes = busNodes;
    }
  }

  private ensureContext(): AudioContext {
    if (!this.context) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.context = new AudioCtx();
    }
    this.ensureAudioGraph(this.context);
    return this.context;
  }

  getMasterPeakLevel(): number {
    if (!this.masterAnalyser || this.disposed) {
      return 0;
    }
    const fftSize = this.masterAnalyser.fftSize || MASTER_ANALYSER_FFT_SIZE;
    if (typeof this.masterAnalyser.getFloatTimeDomainData === "function") {
      if (!this.analyserFloatBuffer || this.analyserFloatBuffer.length !== fftSize) {
        this.analyserFloatBuffer = new Float32Array(
          new ArrayBuffer(fftSize * Float32Array.BYTES_PER_ELEMENT),
        );
      }
      this.masterAnalyser.getFloatTimeDomainData(this.analyserFloatBuffer);
      let peak = 0;
      for (let i = 0; i < this.analyserFloatBuffer.length; i += 1) {
        const abs = Math.abs(this.analyserFloatBuffer[i]!);
        if (abs > peak) {
          peak = abs;
        }
      }
      return clamp(peak, 0, 1);
    }
    if (typeof this.masterAnalyser.getByteTimeDomainData === "function") {
      if (!this.analyserByteBuffer || this.analyserByteBuffer.length !== fftSize) {
        this.analyserByteBuffer = new Uint8Array(new ArrayBuffer(fftSize));
      }
      this.masterAnalyser.getByteTimeDomainData(this.analyserByteBuffer);
      let peak = 0;
      for (let i = 0; i < this.analyserByteBuffer.length; i += 1) {
        const abs = Math.abs((this.analyserByteBuffer[i]! - 128) / 128);
        if (abs > peak) {
          peak = abs;
        }
      }
      return clamp(peak, 0, 1);
    }
    return 0;
  }

  private recordInstrumentLoadFailure(instrumentName: string, err: unknown): void {
    const prev = this.failedInstruments.get(instrumentName);
    const attempts = (prev?.attempts ?? 0) + 1;
    const exhausted = attempts >= MAX_INSTRUMENT_LOAD_ATTEMPTS;
    const backoffMs =
      INSTRUMENT_RETRY_BACKOFF_MS[Math.min(attempts - 1, INSTRUMENT_RETRY_BACKOFF_MS.length - 1)] ??
      1500;
    const message = getErrorMessage(err, `Failed to load instrument ${instrumentName}.`);
    this.failedInstruments.set(instrumentName, {
      attempts,
      nextRetryAt: exhausted ? Number.POSITIVE_INFINITY : Date.now() + backoffMs,
      exhausted,
      message,
    });
    this.onLoadError?.({
      kind: "instrument",
      id: instrumentName,
      message,
    });
  }

  private createTrackChannelStrip(context: AudioContext, track: TrackData): TrackChannelStrip {
    const nodes: AudioNode[] = [];
    let lowEq: BiquadFilterNode | null = null;
    let highEq: BiquadFilterNode | null = null;
    let gainNode: GainNode | null = null;
    let panner: StereoPannerNode | null = null;
    let reverbSend: GainNode | null = null;
    let input: AudioNode | undefined;

    if (this.masterGain && typeof context.createGain === "function") {
      const chain: AudioNode[] = [];

      if (typeof context.createBiquadFilter === "function") {
        lowEq = context.createBiquadFilter();
        lowEq.type = "lowshelf";
        lowEq.frequency.value = EQ_LOW_SHELF_HZ;
        lowEq.gain.value = clamp(track.eq_low_db ?? 0, -12, 12);
        chain.push(lowEq);
        nodes.push(lowEq);

        highEq = context.createBiquadFilter();
        highEq.type = "highshelf";
        highEq.frequency.value = EQ_HIGH_SHELF_HZ;
        highEq.gain.value = clamp(track.eq_high_db ?? 0, -12, 12);
        chain.push(highEq);
        nodes.push(highEq);
      }

      gainNode = context.createGain();
      gainNode.gain.value = this.audibleVolumeByTrackId.get(track.id) ?? 0;
      chain.push(gainNode);
      nodes.push(gainNode);

      if (typeof context.createStereoPanner === "function") {
        panner = context.createStereoPanner();
        panner.pan.value = clamp(track.pan ?? 0, -1, 1);
        chain.push(panner);
        nodes.push(panner);
      }

      for (let i = 0; i < chain.length - 1; i += 1) {
        chain[i]!.connect(chain[i + 1]!);
      }
      chain[chain.length - 1]!.connect(this.masterGain);
      input = chain[0];

      if (this.reverbSendInput) {
        reverbSend = context.createGain();
        reverbSend.gain.value = clamp(track.reverb_send ?? 0, 0, 1);
        gainNode.connect(reverbSend);
        reverbSend.connect(this.reverbSendInput);
        nodes.push(reverbSend);
      }
    }

    return {
      trackId: track.id,
      instrumentId: track.instrument_id,
      input,
      lowEq,
      highEq,
      gainNode,
      panner,
      reverbSend,
      nodes,
      soundfont: null,
      readyPromise: null,
      ready: false,
      loadGeneration: 0,
    };
  }

  private resetTrackStripSoundfont(strip: TrackChannelStrip): void {
    strip.loadGeneration += 1;
    if (strip.soundfont) {
      strip.soundfont.stop();
      strip.soundfont.dispose();
      strip.soundfont = null;
    }
    strip.readyPromise = null;
    strip.ready = false;
  }

  private disposeTrackStrip(strip: TrackChannelStrip): void {
    this.resetTrackStripSoundfont(strip);
    disconnectNodes(strip.nodes);
    strip.nodes = [];
  }

  private createSoundfontInstance(
    context: AudioContext,
    instrumentName: string,
    destination?: AudioNode,
  ): Soundfont {
    if (this.customCreateSoundfont) {
      return this.customCreateSoundfont(context, instrumentName, destination);
    }
    if (!this.soundfontCache) {
      this.soundfontCache = new SoundfontBufferCache(context);
    }
    return this.soundfontCache.createInstrument(instrumentName, {
      kit: DEFAULT_SOUNDFONT_KIT,
      destination,
    });
  }

  private loadSoundfontAsset(options: {
    instrumentName: string;
    getDestination: () => AudioNode | undefined;
    isStale: () => boolean;
    onCreated: (sf: Soundfont, readyPromise: Promise<void>) => void;
    onReady: () => void;
    onFailed: () => void;
  }): Soundfont | null {
    if (this.disposed || this.isInstrumentLoadBlocked(options.instrumentName)) {
      return null;
    }

    const context = this.ensureContext();
    const sf = this.createSoundfontInstance(
      context,
      options.instrumentName,
      options.getDestination(),
    );
    this.setLoadingDelta(1);
    const readyPromise = sf.ready
      .then(() => {
        if (this.disposed || options.isStale()) {
          return;
        }
        options.onReady();
        this.failedInstruments.delete(options.instrumentName);
        this.onLoadSuccess?.({ kind: "instrument", id: options.instrumentName });
      })
      .catch((err: unknown) => {
        if (this.disposed || options.isStale()) {
          return;
        }
        options.onFailed();
        this.recordInstrumentLoadFailure(options.instrumentName, err);
      })
      .finally(() => {
        this.setLoadingDelta(-1);
      });
    options.onCreated(sf, readyPromise);
    return sf;
  }

  private ensureTrackSoundfont(strip: TrackChannelStrip): Soundfont | null {
    if (this.disposed) {
      return null;
    }
    if (strip.soundfont) {
      return strip.soundfont;
    }
    let generation = 0;
    return this.loadSoundfontAsset({
      instrumentName: strip.instrumentId,
      getDestination: () => strip.input,
      isStale: () =>
        strip.loadGeneration !== generation || this.trackStrips.get(strip.trackId) !== strip,
      onCreated: (sf, readyPromise) => {
        strip.soundfont = sf;
        strip.ready = false;
        generation = ++strip.loadGeneration;
        strip.readyPromise = readyPromise;
      },
      onReady: () => {
        strip.ready = true;
      },
      onFailed: () => {
        strip.soundfont = null;
        strip.readyPromise = null;
        strip.ready = false;
      },
    });
  }

  private syncTrackStrips(tracks: readonly TrackData[], loadSoundfonts: boolean): void {
    const activeIds = new Set<string>();
    for (const track of tracks) {
      activeIds.add(track.id);
    }

    for (const [trackId, strip] of this.trackStrips.entries()) {
      if (!activeIds.has(trackId)) {
        this.disposeTrackStrip(strip);
        this.trackStrips.delete(trackId);
      }
    }

    if (!this.context) {
      return;
    }
    const context = this.context;
    const now = context.currentTime;

    for (const track of tracks) {
      let strip = this.trackStrips.get(track.id);
      if (!strip) {
        strip = this.createTrackChannelStrip(context, track);
        this.trackStrips.set(track.id, strip);
      } else {
        if (strip.instrumentId !== track.instrument_id) {
          this.resetTrackStripSoundfont(strip);
          strip.instrumentId = track.instrument_id;
        }

        const targetGain = this.audibleVolumeByTrackId.get(track.id) ?? 0;
        if (strip.gainNode) {
          setAudioParamSmooth(strip.gainNode.gain, targetGain, now);
        }
        if (strip.panner) {
          setAudioParamSmooth(strip.panner.pan, clamp(track.pan ?? 0, -1, 1), now);
        }
        if (strip.lowEq) {
          setAudioParamSmooth(strip.lowEq.gain, clamp(track.eq_low_db ?? 0, -12, 12), now);
        }
        if (strip.highEq) {
          setAudioParamSmooth(strip.highEq.gain, clamp(track.eq_high_db ?? 0, -12, 12), now);
        }
        if (strip.reverbSend) {
          setAudioParamSmooth(
            strip.reverbSend.gain,
            clamp(track.reverb_send ?? 0, 0, 1),
            now,
          );
        }
      }

      if (loadSoundfonts) {
        this.ensureTrackSoundfont(strip);
      }
    }
  }

  private setLoadingDelta(delta: number): void {
    if (this.disposed) {
      return;
    }
    this.loadingCount = Math.max(0, this.loadingCount + delta);
    this.onLoadingChange?.(this.loadingCount);
  }

  private isInstrumentLoadBlocked(instrumentName: string): boolean {
    const failure = this.failedInstruments.get(instrumentName);
    if (!failure) {
      return false;
    }
    return failure.exhausted || Date.now() < failure.nextRetryAt;
  }

  private getOrLoadInstrument(instrumentName: string): Soundfont | null {
    if (this.disposed) {
      return null;
    }
    const existing = this.instruments.get(instrumentName);
    if (existing) {
      return existing;
    }
    return this.loadSoundfontAsset({
      instrumentName,
      getDestination: () => this.masterGain ?? undefined,
      isStale: () => false,
      onCreated: (sf, readyPromise) => {
        this.instruments.set(instrumentName, sf);
        this.readyPromises.set(instrumentName, readyPromise);
      },
      onReady: () => {
        this.readyFlags.add(instrumentName);
      },
      onFailed: () => {
        this.instruments.delete(instrumentName);
        this.readyPromises.delete(instrumentName);
      },
    });
  }

  async preloadInstruments(instrumentNames: string[]): Promise<void> {
    if (this.disposed || instrumentNames.length === 0) {
      return;
    }
    const unique = Array.from(new Set(instrumentNames));
    const promises = unique.map((name) => {
      const sf = this.getOrLoadInstrument(name);
      if (!sf) {
        return Promise.resolve();
      }
      return this.readyPromises.get(name) ?? Promise.resolve();
    });
    await Promise.all(promises);
  }

  private syncTrackMixer(tracks: readonly TrackData[]): void {
    let hasSolo = false;
    for (const track of tracks) {
      if (track.solo) {
        hasSolo = true;
        break;
      }
    }
    this.audibleVolumeByTrackId.clear();
    for (const track of tracks) {
      const audible = hasSolo ? track.solo : !track.muted;
      if (audible && track.volume > 0) {
        this.audibleVolumeByTrackId.set(track.id, track.volume);
      }
    }
  }

  async retryFailedAudio(): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    const failedInstrumentIds = Array.from(this.failedInstruments.keys());
    const failedKitIds = Array.from(this.failedDrumKits.values());
    if (failedInstrumentIds.length === 0 && failedKitIds.length === 0) {
      return true;
    }

    this.failedInstruments.clear();
    this.failedDrumKits.clear();

    const tasks: Array<Promise<void>> = [];
    if (failedInstrumentIds.length > 0) {
      const failedSet = new Set(failedInstrumentIds);
      const retriedByTrack = new Set<string>();
      for (const strip of this.trackStrips.values()) {
        if (failedSet.has(strip.instrumentId)) {
          retriedByTrack.add(strip.instrumentId);
          this.ensureTrackSoundfont(strip);
          if (strip.readyPromise) {
            tasks.push(strip.readyPromise);
          }
        }
      }
      const remainingPreviewIds = failedInstrumentIds.filter((id) => !retriedByTrack.has(id));
      if (remainingPreviewIds.length > 0) {
        tasks.push(this.preloadInstruments(remainingPreviewIds));
      }
    }
    if (failedKitIds.length > 0) {
      const drums = this.getOrCreateDrumEngine();
      for (const kitId of failedKitIds) {
        tasks.push(
          drums.preloadKit(kitId).then(() => {
            if (!this.disposed && drums.isKitReady(kitId)) {
              this.onLoadSuccess?.({ kind: "drum_kit", id: kitId });
            }
          }),
        );
      }
    }

    await Promise.all(tasks);
    if (this.disposed) {
      return false;
    }
    return this.failedInstruments.size === 0 && this.failedDrumKits.size === 0;
  }

  updateState(next: EngineState): void {
    const prev = this.state;
    if (this.isPlaying && this.context && next.bpm !== prev.bpm) {
      const now = this.context.currentTime;
      const elapsedBeats = secondsToBeats(Math.max(0, now - this.anchorTime), prev.bpm);
      this.anchorBeat = this.anchorBeat + elapsedBeats;
      this.anchorTime = now;
    }
    const prevHumanize = prev.humanize ?? 0;
    const nextHumanize = next.humanize ?? 0;
    const nextMasterBeats = barsToBeats(getMasterBars(next.tracks, next.bars));
    const trackScheduleDirty =
      tracksScheduleChanged(prev.tracks, next.tracks) ||
      next.swing !== prev.swing ||
      next.swingGrid !== prev.swingGrid ||
      nextHumanize !== prevHumanize ||
      nextMasterBeats !== this.cachedMasterBeats;
    const drumScheduleDirty =
      next.drumsEnabled !== prev.drumsEnabled ||
      (next.drumsEnabled &&
        (this.compiledDrumSchedule === null ||
          next.genre !== prev.genre ||
          next.drumVariation !== prev.drumVariation ||
          next.swing !== prev.swing ||
          next.swingGrid !== prev.swingGrid));

    this.state = { ...next, humanize: nextHumanize };
    this.cachedMasterBeats = nextMasterBeats;

    if (next.tracks !== prev.tracks) {
      this.syncTrackMixer(next.tracks);
    }

    if (trackScheduleDirty) {
      this.compiledTrackSchedule = compileTrackSchedule(
        next.tracks,
        next.swing,
        next.swingGrid,
        nextMasterBeats,
        nextHumanize,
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

    if (this.masterGain && this.context) {
      const targetMaster = clamp(next.masterVolume ?? 1.0, 0, 1);
      if (targetMaster !== clamp(prev.masterVolume ?? 1.0, 0, 1)) {
        setAudioParamSmooth(this.masterGain.gain, targetMaster, this.context.currentTime);
      }
    }

    if (this.drumEngine) {
      this.drumEngine.setVolume(next.drumVolume);
      if (prev.drumsEnabled && !next.drumsEnabled) {
        this.drumEngine.stopAll();
      }
    }
    if (this.context) {
      this.syncTrackStrips(next.tracks, true);
      if (next.drumsEnabled) {
        const preset = this.cachedDrumPreset ?? getGenreDrumPreset(next.genre);
        const drums = this.getOrCreateDrumEngine();
        drums.setVolume(next.drumVolume);
        if (!this.failedDrumKits.has(preset.kitId)) {
          void drums.preloadKit(preset.kitId);
        }
        if (!prev.drumsEnabled || next.genre !== prev.genre) {
          void drums.preloadGenreBus(preset.genreId, preset.fxPreset);
        }
      }
    } else if (next.tracks !== prev.tracks) {
      this.syncTrackStrips(next.tracks, false);
    }
  }

  async start(startBeat = 0): Promise<void> {
    this.stopPreview();
    const context = this.ensureContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    this.syncTrackStrips(this.state.tracks, true);
    const preloadTasks: Array<Promise<void>> = [];
    for (const track of this.state.tracks) {
      const strip = this.trackStrips.get(track.id);
      if (strip?.readyPromise) {
        preloadTasks.push(strip.readyPromise);
      }
    }
    if (this.state.drumsEnabled) {
      const preset = getGenreDrumPreset(this.state.genre);
      const drums = this.getOrCreateDrumEngine();
      drums.setVolume(this.state.drumVolume);
      preloadTasks.push(
        drums.preloadKit(preset.kitId),
        drums.preloadGenreBus(preset.genreId, preset.fxPreset),
      );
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

  private stopAllPlaybackVoices(): void {
    for (const sf of this.instruments.values()) {
      sf.stop();
    }
    for (const strip of this.trackStrips.values()) {
      strip.soundfont?.stop();
    }
    this.drumEngine?.stopAll();
  }

  seekToBeat(beat: number): void {
    const target = wrapBeat(Math.max(0, beat), this.getMasterBeats());
    if (!this.isPlaying || !this.context) {
      this.anchorBeat = target;
      this.scheduledUntilBeat = target;
      return;
    }
    this.stopAllPlaybackVoices();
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
    this.stopAllPlaybackVoices();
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

  private async prepareSharedInstrument(
    instrumentId: string,
    isStale: () => boolean,
  ): Promise<{ context: AudioContext; sf: Soundfont } | null> {
    const context = this.ensureContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    if (isStale() || !this.context) {
      return null;
    }

    const sf = this.getOrLoadInstrument(instrumentId);
    if (!sf) {
      return null;
    }
    if (!this.readyFlags.has(instrumentId)) {
      await (this.readyPromises.get(instrumentId) ?? Promise.resolve());
    }
    if (isStale() || !this.context || !this.readyFlags.has(instrumentId)) {
      return null;
    }
    return { context: this.context, sf };
  }

  private async preparePreviewInstrument(
    token: number,
  ): Promise<{ context: AudioContext; sf: Soundfont } | null> {
    return this.prepareSharedInstrument(
      PREVIEW_INSTRUMENT_ID,
      () => token !== this.previewToken,
    );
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
    const prepared = await this.prepareSharedInstrument(
      instrumentId,
      () => token !== this.notePreviewToken,
    );
    if (!prepared) {
      return;
    }

    const clampedMidi = Math.max(0, Math.min(127, Math.round(midi)));
    const clampedVelocity = Math.max(1, Math.min(127, Math.round(velocity)));
    prepared.sf.start({
      note: clampedMidi,
      velocity: clampedVelocity,
      time: prepared.context.currentTime,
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

    const prepared = await this.prepareSharedInstrument(
      instrumentId,
      () =>
        generation !== this.liveGeneration || this.liveNoteTokens.get(voiceKey) !== token,
    );
    if (!prepared) {
      return;
    }

    const stopId = `live-${++this.liveVoiceCounter}`;
    const handle = prepared.sf.start({
      note: clampedMidi,
      velocity: clampedVelocity,
      time: prepared.context.currentTime,
      stopId,
    });
    this.liveVoices.set(voiceKey, {
      instrumentId,
      midi: clampedMidi,
      stopId,
      stopHandle: typeof handle === "function" ? handle : undefined,
    });
  }

  private releaseLiveVoice(active: {
    instrumentId: string;
    stopId: string;
    stopHandle?: () => void;
  }): void {
    if (active.stopHandle) {
      active.stopHandle();
    } else {
      this.instruments.get(active.instrumentId)?.stop({ stopId: active.stopId });
    }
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
    this.releaseLiveVoice(active);
  }

  stopAllLiveNotes(): void {
    this.liveGeneration += 1;
    this.liveNoteTokens.clear();
    for (const active of this.liveVoices.values()) {
      this.releaseLiveVoice(active);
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
    if (this.audibleVolumeByTrackId.size > 0) {
      const events = collectIndexedEventsInWindow(this.compiledTrackSchedule, windowStart, windowEnd);
      for (const item of events) {
        const volume = this.audibleVolumeByTrackId.get(item.trackId);
        if (volume === undefined) {
          continue;
        }
        const strip = this.trackStrips.get(item.trackId);
        if (!strip) {
          continue;
        }
        if (this.isInstrumentLoadBlocked(strip.instrumentId)) {
          continue;
        }
        const sf = this.ensureTrackSoundfont(strip);
        if (!sf || !strip.ready) {
          continue;
        }
        const noteTime = windowStartTime + beatsToSeconds(item.offsetBeats, this.state.bpm);
        const durationSec = beatsToSeconds(item.note.duration_beats, this.state.bpm);
        const rawVelocity = Math.max(1, Math.min(127, Math.round(item.note.velocity)));
        sf.start({
          note: item.note.midi,
          velocity: rawVelocity,
          time: noteTime,
          duration: durationSec,
        });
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
    for (const strip of this.trackStrips.values()) {
      this.disposeTrackStrip(strip);
    }
    this.trackStrips.clear();
    for (const sf of this.instruments.values()) {
      sf.dispose();
    }
    this.drumEngine?.dispose();
    this.drumEngine = null;
    disconnectNodes(this.reverbBusNodes);
    this.reverbBusNodes = [];
    this.reverbSendInput = null;
    const masterNodes: AudioNode[] = [];
    if (this.masterGain) {
      masterNodes.push(this.masterGain);
    }
    if (this.masterAnalyser) {
      masterNodes.push(this.masterAnalyser);
    }
    disconnectNodes(masterNodes);
    this.masterGain = null;
    this.masterAnalyser = null;
    this.analyserFloatBuffer = null;
    this.analyserByteBuffer = null;
    this.instruments.clear();
    this.readyPromises.clear();
    this.readyFlags.clear();
    this.failedInstruments.clear();
    this.failedDrumKits.clear();
    this.soundfontCache?.clear();
    this.soundfontCache = null;
    this.loadingCount = 0;
    if (this.context && typeof this.context.close === "function") {
      void this.context.close();
    }
    this.context = null;
  }
}
