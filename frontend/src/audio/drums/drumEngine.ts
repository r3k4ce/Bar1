import { clamp } from "../../music/pitch";
import { DRUM_KITS, getDrumSampleUrl } from "./kits";
import { NON_JITTER_VOICES, getGenreDrumMixProfile, resolveVoiceGroup } from "./mixProfiles";
import type {
  DrumAdsrEnvelope,
  DrumFxPreset,
  DrumKitId,
  DrumVoiceGroup,
  GenreDrumMixProfile,
  GenreReverbSpec,
  ScheduledDrumHit,
  VoiceGroupMix,
} from "./types";

export interface DrumEngineInterface {
  preloadKit(kitId: DrumKitId): Promise<void>;
  preloadGenreBus(genreId?: string, fxPreset?: DrumFxPreset): Promise<void>;
  isKitReady(kitId: DrumKitId): boolean;
  triggerHit(
    kitId: DrumKitId,
    fxPreset: DrumFxPreset,
    hit: ScheduledDrumHit,
    audioTime: number,
    bpm: number,
    genreId?: string,
  ): void;
  setVolume(volume: number): void;
  stopAll(): void;
  dispose(): void;
}

export interface DrumEngineOptions {
  onLoadingDelta?: (delta: number) => void;
  onLoadError?: (kitId: DrumKitId, error: unknown) => void;
  fetchFn?: typeof fetch;
  destination?: AudioNode;
}

interface ComputedAdsrSchedule {
  attackSec: number;
  holdSec: number;
  decaySec: number;
  sustainLevel: number;
  releaseSec: number;
  totalDurationSec: number;
}

interface ActiveVoice {
  voice: string;
  source: AudioBufferSourceNode;
  gainNode: GainNode;
  baseGain: number;
  choked: boolean;
  disconnectChain: () => void;
}

interface GenreMixBus {
  groupInputs: Record<DrumVoiceGroup, GainNode>;
  convolver?: ConvolverNode;
  dubDelay?: DelayNode;
  lastDubDelayTime?: number;
  cleanup: () => void;
}

const CHOKE_FADE_SECONDS = 0.015;
const VOICE_GAIN_HEADROOM = 0.85;
const DEFAULT_IMPULSE_CHUNK_SIZE = 4096;
const MICRO_JITTER_PATTERN = [0.35, -0.65, 0.85, -0.25, -0.8, 0.55, -0.45, 0.7] as const;

export function disconnectNodes(nodes: readonly AudioNode[]): void {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      // Ignore cleanup errors during teardown
    }
  }
}

function connectFilter(
  context: AudioContext,
  upstream: AudioNode,
  cleanupNodes: AudioNode[],
  options: { type: BiquadFilterType; frequency: number; q?: number; gainDb?: number },
): AudioNode {
  const filter = context.createBiquadFilter();
  filter.type = options.type;
  filter.frequency.value = options.frequency;
  if (options.q !== undefined) {
    filter.Q.value = options.q;
  }
  if (options.gainDb !== undefined) {
    filter.gain.value = options.gainDb;
  }
  upstream.connect(filter);
  cleanupNodes.push(filter);
  return filter;
}

function dbToLinear(db: number): number {
  return Math.pow(10, clamp(db, -36, 18, 0) / 20);
}

function buildSoftClipCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  const norm = Math.tanh(drive) || 1;
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(drive * x) / norm;
  }
  return curve;
}

export function computeVoiceAdsrSchedule(
  adsr: DrumAdsrEnvelope,
  velocity: number,
  bufferDurationSec: number,
): ComputedAdsrSchedule {
  const vel = clamp(velocity, 0.01, 1, 0.75);
  const softFactor = Math.max(0, 1 - vel / 0.85);
  const attackMs = Math.max(0, adsr.attackMs + (adsr.velocityAttackBoostMs ?? 0) * softFactor);
  const decayMinScale = clamp(adsr.velocityDecayMinScale ?? 1, 0.25, 1, 1);
  const decayScale = decayMinScale + (1 - decayMinScale) * vel;

  let attackSec = attackMs / 1000;
  let holdSec = Math.max(0, (adsr.holdMs / 1000) * (0.7 + 0.3 * vel));
  let decaySec = Math.max(0.01, (adsr.decayMs / 1000) * decayScale);
  let releaseSec = Math.max(0.01, (adsr.releaseMs / 1000) * (0.75 + 0.25 * vel));
  const sustainLevel = clamp(adsr.sustainLevel, 0, 1, 0.1);

  if (Number.isFinite(bufferDurationSec) && bufferDurationSec > 0.02) {
    const bodyTotal = holdSec + decaySec + releaseSec;
    if (attackSec + bodyTotal > bufferDurationSec) {
      attackSec = Math.min(attackSec, bufferDurationSec * 0.2);
      const availableBody = Math.max(0.015, bufferDurationSec - attackSec);
      const ratio = availableBody / Math.max(0.001, bodyTotal);
      holdSec *= ratio;
      decaySec *= ratio;
      releaseSec *= ratio;
    }
  }

  return {
    attackSec,
    holdSec,
    decaySec,
    sustainLevel,
    releaseSec,
    totalDurationSec: attackSec + holdSec + decaySec + releaseSec,
  };
}

export function buildDampedStereoImpulseResponse(
  context: AudioContext,
  spec: GenreReverbSpec,
): AudioBuffer {
  const sampleRate = context.sampleRate || 44100;
  const length = Math.max(64, Math.floor(sampleRate * Math.max(0.05, spec.durationSec)));
  const buffer = context.createBuffer(2, length, sampleRate);
  const preDelaySamples = Math.min(length - 1, Math.max(0, Math.floor(sampleRate * spec.preDelaySec)));
  const tailLength = Math.max(1, length - preDelaySamples);
  const earlyWindow = Math.floor(sampleRate * 0.035);
  const plateauSamples = spec.gated ? Math.floor(sampleRate * spec.gated.plateauSec) : 0;
  const gateDropSamples = spec.gated
    ? Math.max(1, Math.floor(sampleRate * spec.gated.gateDropSec))
    : 0;
  const lpfRatio = Math.max(0.05, spec.lpfEndHz / Math.max(100, spec.lpfStartHz));
  const dt = 1 / sampleRate;

  let maxAbs = 0;
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let seed = (0x51a7e123 ^ (ch * 0x9e3779b9)) >>> 0;
    const nextNoise = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff) * 2 - 1;
    };
    let prevFiltered = 0;

    for (let i = preDelaySamples; i < length; i += 1) {
      const relIdx = i - preDelaySamples;
      const progress = relIdx / tailLength;

      let env: number;
      if (spec.gated) {
        if (relIdx < plateauSamples) {
          env = 0.88 + 0.12 * Math.cos((relIdx / Math.max(1, plateauSamples)) * Math.PI * 0.25);
        } else if (relIdx < plateauSamples + gateDropSamples) {
          const dropFrac = (relIdx - plateauSamples) / gateDropSamples;
          env = 0.88 * Math.pow(1 - dropFrac, 3);
        } else {
          env = 0;
        }
      } else {
        const earlyBoost = relIdx < earlyWindow ? 1.25 : 1.0;
        env = Math.pow(Math.max(0, 1 - progress), spec.decayPower) * earlyBoost;
      }

      const cutoff = Math.max(200, spec.lpfStartHz * Math.pow(lpfRatio, progress));
      const rc = 1 / (2 * Math.PI * cutoff);
      const alpha = dt / (rc + dt);
      prevFiltered += alpha * (nextNoise() - prevFiltered);

      const sample = prevFiltered * env;
      data[i] = sample;
      const absVal = Math.abs(sample);
      if (absVal > maxAbs) {
        maxAbs = absVal;
      }
    }
  }

  if (maxAbs > 0) {
    const normScale = 0.9 / maxAbs;
    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      for (let i = preDelaySamples; i < length; i += 1) {
        data[i] = (data[i] ?? 0) * normScale;
      }
    }
  }

  return buffer;
}

export interface AsyncImpulseOptions {
  chunkSize?: number;
  shouldAbort?: () => boolean;
  yieldFn?: () => Promise<void>;
}

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function buildDampedStereoImpulseResponseAsync(
  context: AudioContext,
  spec: GenreReverbSpec,
  options: AsyncImpulseOptions = {},
): Promise<AudioBuffer | null> {
  if (options.shouldAbort?.()) {
    return null;
  }

  const chunkSize = Math.max(256, Math.floor(options.chunkSize ?? DEFAULT_IMPULSE_CHUNK_SIZE));
  const yieldFn = options.yieldFn ?? yieldMacrotask;
  await yieldFn();
  if (options.shouldAbort?.()) {
    return null;
  }
  const sampleRate = context.sampleRate || 44100;
  const length = Math.max(64, Math.floor(sampleRate * Math.max(0.05, spec.durationSec)));
  const buffer = context.createBuffer(2, length, sampleRate);
  const preDelaySamples = Math.min(length - 1, Math.max(0, Math.floor(sampleRate * spec.preDelaySec)));
  const tailLength = Math.max(1, length - preDelaySamples);
  const earlyWindow = Math.floor(sampleRate * 0.035);
  const plateauSamples = spec.gated ? Math.floor(sampleRate * spec.gated.plateauSec) : 0;
  const gateDropSamples = spec.gated
    ? Math.max(1, Math.floor(sampleRate * spec.gated.gateDropSec))
    : 0;
  const lpfRatio = Math.max(0.05, spec.lpfEndHz / Math.max(100, spec.lpfStartHz));
  const dt = 1 / sampleRate;

  let maxAbs = 0;
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let seed = (0x51a7e123 ^ (ch * 0x9e3779b9)) >>> 0;
    const nextNoise = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff) * 2 - 1;
    };
    let prevFiltered = 0;

    for (let start = preDelaySamples; start < length; start += chunkSize) {
      if (options.shouldAbort?.()) {
        return null;
      }
      const end = Math.min(length, start + chunkSize);
      for (let i = start; i < end; i += 1) {
        const relIdx = i - preDelaySamples;
        const progress = relIdx / tailLength;

        let env: number;
        if (spec.gated) {
          if (relIdx < plateauSamples) {
            env = 0.88 + 0.12 * Math.cos((relIdx / Math.max(1, plateauSamples)) * Math.PI * 0.25);
          } else if (relIdx < plateauSamples + gateDropSamples) {
            const dropFrac = (relIdx - plateauSamples) / gateDropSamples;
            env = 0.88 * Math.pow(1 - dropFrac, 3);
          } else {
            env = 0;
          }
        } else {
          const earlyBoost = relIdx < earlyWindow ? 1.25 : 1.0;
          env = Math.pow(Math.max(0, 1 - progress), spec.decayPower) * earlyBoost;
        }

        const cutoff = Math.max(200, spec.lpfStartHz * Math.pow(lpfRatio, progress));
        const rc = 1 / (2 * Math.PI * cutoff);
        const alpha = dt / (rc + dt);
        prevFiltered += alpha * (nextNoise() - prevFiltered);

        const sample = prevFiltered * env;
        data[i] = sample;
        const absVal = Math.abs(sample);
        if (absVal > maxAbs) {
          maxAbs = absVal;
        }
      }
      if (end < length || ch === 0) {
        await yieldFn();
      }
    }
  }

  if (options.shouldAbort?.()) {
    return null;
  }

  if (maxAbs > 0) {
    const normScale = 0.9 / maxAbs;
    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      for (let start = preDelaySamples; start < length; start += chunkSize) {
        if (options.shouldAbort?.()) {
          return null;
        }
        const end = Math.min(length, start + chunkSize);
        for (let i = start; i < end; i += 1) {
          data[i] = (data[i] ?? 0) * normScale;
        }
        if (end < length || ch === 0) {
          await yieldFn();
        }
      }
    }
  }

  return options.shouldAbort?.() ? null : buffer;
}

export class DrumEngine implements DrumEngineInterface {
  private readonly context: AudioContext;
  private readonly fetchFn: typeof fetch;
  private readonly onLoadingDelta?: (delta: number) => void;
  private readonly onLoadError?: (kitId: DrumKitId, error: unknown) => void;
  private readonly masterGain: GainNode;
  private readonly kits = new Map<DrumKitId, Map<string, AudioBuffer>>();
  private readonly loadingPromises = new Map<DrumKitId, Promise<void>>();
  private readonly genreBuses = new Map<string, GenreMixBus>();
  private readonly reverbImpulseCache = new Map<string, AudioBuffer>();
  private readonly reverbWarmupPromises = new Map<string, Promise<void>>();
  private readonly activeVoices = new Set<ActiveVoice>();
  private hitCounter = 0;
  private disposed = false;

  constructor(context: AudioContext, options: DrumEngineOptions = {}) {
    this.context = context;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.onLoadingDelta = options.onLoadingDelta;
    this.onLoadError = options.onLoadError;
    this.masterGain = context.createGain();
    this.masterGain.gain.value = 0.75;
    this.masterGain.connect(options.destination ?? context.destination);
  }

  isKitReady(kitId: DrumKitId): boolean {
    return this.kits.has(kitId);
  }

  async preloadKit(kitId: DrumKitId): Promise<void> {
    if (this.disposed || this.kits.has(kitId)) {
      return;
    }
    const existing = this.loadingPromises.get(kitId);
    if (existing) {
      await existing;
      return;
    }

    this.onLoadingDelta?.(1);
    const loadTask = this.loadKitBuffers(kitId).finally(() => {
      this.loadingPromises.delete(kitId);
      this.onLoadingDelta?.(-1);
    });
    this.loadingPromises.set(kitId, loadTask);
    await loadTask;
  }

  async preloadGenreBus(genreId?: string, fxPreset?: DrumFxPreset): Promise<void> {
    if (this.disposed) {
      return;
    }
    const profile = getGenreDrumMixProfile(genreId, fxPreset);
    this.getOrCreateGenreBus(profile);
    await this.ensureReverbImpulseAsync(profile);
  }

  private ensureReverbImpulseAsync(profile: GenreDrumMixProfile): Promise<void> {
    if (
      this.disposed ||
      typeof this.context.createConvolver !== "function" ||
      typeof this.context.createBuffer !== "function"
    ) {
      return Promise.resolve();
    }

    const cached = this.reverbImpulseCache.get(profile.id);
    if (cached) {
      const bus = this.genreBuses.get(profile.id);
      if (bus?.convolver && !bus.convolver.buffer) {
        bus.convolver.buffer = cached;
      }
      return Promise.resolve();
    }

    const existing = this.reverbWarmupPromises.get(profile.id);
    if (existing) {
      return existing;
    }

    const warmupPromise = buildDampedStereoImpulseResponseAsync(this.context, profile.reverb, {
      shouldAbort: () => this.disposed,
    })
      .then((buffer) => {
        if (this.disposed || !buffer) {
          return;
        }
        this.reverbImpulseCache.set(profile.id, buffer);
        const bus = this.genreBuses.get(profile.id);
        if (bus?.convolver) {
          bus.convolver.buffer = buffer;
        }
      })
      .finally(() => {
        this.reverbWarmupPromises.delete(profile.id);
      });

    this.reverbWarmupPromises.set(profile.id, warmupPromise);
    return warmupPromise;
  }

  private async loadKitBuffers(kitId: DrumKitId): Promise<void> {
    const definition = DRUM_KITS[kitId];
    const bufferMap = new Map<string, AudioBuffer>();
    try {
      const entries = await Promise.all(
        definition.voices.map(async (voice) => {
          const url = getDrumSampleUrl(kitId, voice);
          const response = await this.fetchFn(url);
          if (!response.ok) {
            throw new Error(`Failed to fetch drum sample ${url}: ${response.status}`);
          }
          const arrayBuffer = await response.arrayBuffer();
          const decoded = await this.context.decodeAudioData(arrayBuffer);
          return [voice, decoded] as const;
        }),
      );
      if (this.disposed) {
        return;
      }
      for (const [voice, buffer] of entries) {
        bufferMap.set(voice, buffer);
      }
      this.kits.set(kitId, bufferMap);
    } catch (err: unknown) {
      if (!this.disposed) {
        this.onLoadError?.(kitId, err);
      }
      // Degrade gracefully: keep kit unloaded rather than rejecting playback.
    }
  }

  private buildGroupSubBus(
    groupMix: VoiceGroupMix,
    busInput: AudioNode,
    reverbSendInput: AudioNode | undefined,
    dubSendInput: AudioNode | undefined,
    cleanupNodes: AudioNode[],
  ): GainNode {
    const groupInput = this.context.createGain();
    cleanupNodes.push(groupInput);
    let tail: AudioNode = groupInput;

    if (typeof this.context.createBiquadFilter === "function") {
      if (groupMix.hpfHz !== undefined) {
        tail = connectFilter(this.context, tail, cleanupNodes, {
          type: "highpass",
          frequency: groupMix.hpfHz,
          q: 0.7,
        });
      }
      if (groupMix.lpfHz !== undefined) {
        tail = connectFilter(this.context, tail, cleanupNodes, {
          type: "lowpass",
          frequency: groupMix.lpfHz,
          q: 0.7,
        });
      }
      if (groupMix.eqBell) {
        tail = connectFilter(this.context, tail, cleanupNodes, {
          type: "peaking",
          frequency: groupMix.eqBell.freqHz,
          q: groupMix.eqBell.q,
          gainDb: groupMix.eqBell.gainDb,
        });
      }
    }

    const groupGain = this.context.createGain();
    groupGain.gain.value = dbToLinear(groupMix.gainDb);
    tail.connect(groupGain);
    groupGain.connect(busInput);
    cleanupNodes.push(groupGain);

    if (groupMix.reverbSend > 0 && reverbSendInput) {
      const send = this.context.createGain();
      send.gain.value = clamp(groupMix.reverbSend, 0, 1, 0);
      groupGain.connect(send);
      send.connect(reverbSendInput);
      cleanupNodes.push(send);
    }

    if ((groupMix.dubSend ?? 0) > 0 && dubSendInput) {
      const send = this.context.createGain();
      send.gain.value = clamp(groupMix.dubSend ?? 0, 0, 1, 0);
      groupGain.connect(send);
      send.connect(dubSendInput);
      cleanupNodes.push(send);
    }

    return groupInput;
  }

  private getOrCreateGenreBus(profile: GenreDrumMixProfile): GenreMixBus {
    const cached = this.genreBuses.get(profile.id);
    if (cached) {
      return cached;
    }

    const cleanupNodes: AudioNode[] = [];
    const busInput = this.context.createGain();
    cleanupNodes.push(busInput);

    // Master drum bus chain: busInput -> [busLpf] -> [WaveShaper] -> [Compressor] -> outputTrim -> masterGain
    let masterTail: AudioNode = busInput;
    if (profile.bus.busLpfHz !== undefined && typeof this.context.createBiquadFilter === "function") {
      masterTail = connectFilter(this.context, masterTail, cleanupNodes, {
        type: "lowpass",
        frequency: profile.bus.busLpfHz,
        q: 0.7,
      });
    }
    if (profile.bus.saturationDrive > 0 && typeof this.context.createWaveShaper === "function") {
      const shaper = this.context.createWaveShaper();
      shaper.curve = buildSoftClipCurve(profile.bus.saturationDrive);
      masterTail.connect(shaper);
      cleanupNodes.push(shaper);
      masterTail = shaper;
    }
    if (typeof this.context.createDynamicsCompressor === "function") {
      const comp = this.context.createDynamicsCompressor();
      comp.threshold.value = profile.bus.compThresholdDb;
      comp.knee.value = profile.bus.compKneeDb;
      comp.ratio.value = profile.bus.compRatio;
      comp.attack.value = profile.bus.compAttackSec;
      comp.release.value = profile.bus.compReleaseSec;
      masterTail.connect(comp);
      cleanupNodes.push(comp);
      masterTail = comp;
    }
    const outputTrim = this.context.createGain();
    outputTrim.gain.value = dbToLinear(profile.bus.outputGainDb);
    masterTail.connect(outputTrim);
    outputTrim.connect(this.masterGain);
    cleanupNodes.push(outputTrim);

    // Shared high-passed damped/gated stereo reverb send bus
    let reverbSendInput: AudioNode | undefined;
    let convolver: ConvolverNode | undefined;
    if (typeof this.context.createConvolver === "function" && typeof this.context.createBuffer === "function") {
      const sendInput = this.context.createGain();
      cleanupNodes.push(sendInput);
      let revTarget: AudioNode = sendInput;

      if (typeof this.context.createBiquadFilter === "function") {
        revTarget = connectFilter(this.context, revTarget, cleanupNodes, {
          type: "highpass",
          frequency: profile.reverb.hpfHz,
          q: 0.7,
        });
      }

      convolver = this.context.createConvolver();
      const cachedImpulse = this.reverbImpulseCache.get(profile.id);
      if (cachedImpulse) {
        convolver.buffer = cachedImpulse;
      }
      const wetGain = this.context.createGain();
      wetGain.gain.value = profile.reverb.wetGain;
      revTarget.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(this.masterGain);
      cleanupNodes.push(convolver, wetGain);
      reverbSendInput = sendInput;
    }

    // Optional tempo-synced filtered dub delay send bus
    let dubSendInput: AudioNode | undefined;
    let dubDelay: DelayNode | undefined;
    if (profile.dubDelay && typeof this.context.createDelay === "function") {
      const sendInput = this.context.createGain();
      sendInput.gain.value = profile.dubDelay.sendGain;
      const delay = this.context.createDelay(2.0);
      delay.delayTime.value = 0.375;
      const feedback = this.context.createGain();
      feedback.gain.value = profile.dubDelay.feedback;
      cleanupNodes.push(sendInput, delay, feedback);

      let wetTarget: AudioNode = delay;
      if (typeof this.context.createBiquadFilter === "function") {
        const lpf = connectFilter(this.context, delay, cleanupNodes, {
          type: "lowpass",
          frequency: profile.dubDelay.lpfHz,
        });
        wetTarget = connectFilter(this.context, lpf, cleanupNodes, {
          type: "highpass",
          frequency: profile.dubDelay.hpfHz,
        });
      }

      sendInput.connect(delay);
      wetTarget.connect(feedback);
      feedback.connect(delay);
      wetTarget.connect(this.masterGain);
      dubSendInput = sendInput;
      dubDelay = delay;
    }

    const buildGroup = (groupMix: VoiceGroupMix) =>
      this.buildGroupSubBus(groupMix, busInput, reverbSendInput, dubSendInput, cleanupNodes);
    const groupInputs: Record<DrumVoiceGroup, GainNode> = {
      kick: buildGroup(profile.groups.kick),
      snare: buildGroup(profile.groups.snare),
      hats: buildGroup(profile.groups.hats),
      perc: buildGroup(profile.groups.perc),
    };

    const bus: GenreMixBus = {
      groupInputs,
      convolver,
      dubDelay,
      cleanup: () => disconnectNodes(cleanupNodes),
    };
    this.genreBuses.set(profile.id, bus);
    if (convolver && !convolver.buffer) {
      void this.ensureReverbImpulseAsync(profile);
    }
    return bus;
  }

  private chokeVoices(targets: readonly string[], atTime: number): void {
    if (targets.length === 0) {
      return;
    }
    const fadeStart = Math.max(this.context.currentTime, atTime);
    const stopTime = fadeStart + CHOKE_FADE_SECONDS;
    for (const active of [...this.activeVoices]) {
      if (active.choked || !targets.includes(active.voice)) {
        continue;
      }
      active.choked = true;
      active.gainNode.gain.cancelScheduledValues?.(fadeStart);
      active.gainNode.gain.setValueAtTime?.(active.baseGain, fadeStart);
      active.gainNode.gain.linearRampToValueAtTime?.(0.0001, stopTime);
      try {
        active.source.stop(stopTime);
      } catch {
        // Ignore already-stopped nodes
      }
    }
  }

  triggerHit(
    kitId: DrumKitId,
    fxPreset: DrumFxPreset,
    hit: ScheduledDrumHit,
    audioTime: number,
    bpm: number,
    genreId?: string,
  ): void {
    if (this.disposed) {
      return;
    }
    const kitBuffers = this.kits.get(kitId);
    const buffer = kitBuffers?.get(hit.voice);
    if (!buffer) {
      return;
    }

    const definition = DRUM_KITS[kitId];
    const startTime = Math.max(this.context.currentTime, audioTime);
    const chokeTargets = definition.chokeTargets[hit.voice];
    if (chokeTargets) {
      this.chokeVoices(chokeTargets, startTime);
    }

    const profile = getGenreDrumMixProfile(genreId, fxPreset);
    const bus = this.getOrCreateGenreBus(profile);
    if (bus.dubDelay && bpm > 0) {
      const dottedEighth = clamp((0.75 * 60) / bpm, 0.05, 1.8);
      if (bus.lastDubDelayTime !== dottedEighth) {
        bus.lastDubDelayTime = dottedEighth;
        if (typeof bus.dubDelay.delayTime.setTargetAtTime === "function") {
          bus.dubDelay.delayTime.setTargetAtTime(dottedEighth, this.context.currentTime, 0.03);
        } else {
          bus.dubDelay.delayTime.value = dottedEighth;
        }
      }
    }

    const group = resolveVoiceGroup(hit.voice);
    const groupMix = profile.groups[group];
    const adsr = profile.voiceAdsrOverrides?.[hit.voice] ?? groupMix.adsr;
    const velocity = clamp(hit.velocity, 0.01, 1, 0.75);
    const baseRate = clamp(hit.rate, 0.25, 4, 1);

    let finalRate = baseRate;
    const jitterMax = groupMix.pitchJitterCents ?? 0;
    if (jitterMax > 0 && !NON_JITTER_VOICES.has(hit.voice)) {
      const factor = MICRO_JITTER_PATTERN[this.hitCounter % MICRO_JITTER_PATTERN.length] ?? 0;
      this.hitCounter += 1;
      finalRate = baseRate * Math.pow(2, (factor * jitterMax) / 1200);
    }

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = finalRate;

    const voiceGain = this.context.createGain();
    const peakGain = velocity * VOICE_GAIN_HEADROOM;
    const bufferDuration = Number.isFinite(buffer.duration) ? buffer.duration : 0.6;
    const schedule = computeVoiceAdsrSchedule(adsr, velocity, bufferDuration / Math.max(0.25, finalRate));

    voiceGain.gain.value = peakGain;
    if (schedule.attackSec > 0.0005 && typeof voiceGain.gain.linearRampToValueAtTime === "function") {
      voiceGain.gain.setValueAtTime?.(0.0001, startTime);
      voiceGain.gain.linearRampToValueAtTime(peakGain, startTime + schedule.attackSec);
    } else {
      voiceGain.gain.setValueAtTime?.(peakGain, startTime);
    }

    const decayStart = startTime + schedule.attackSec + schedule.holdSec;
    const sustainGain = Math.max(0.0001, peakGain * schedule.sustainLevel);
    const sustainStart = decayStart + schedule.decaySec;
    const endTime = sustainStart + schedule.releaseSec;

    if (typeof voiceGain.gain.linearRampToValueAtTime === "function") {
      voiceGain.gain.setValueAtTime?.(peakGain, decayStart);
      voiceGain.gain.linearRampToValueAtTime(sustainGain, sustainStart);
      voiceGain.gain.linearRampToValueAtTime(0.0001, endTime);
    }

    const nodesToDisconnect: AudioNode[] = [source, voiceGain];
    let sourceTail: AudioNode = source;
    if (
      groupMix.velocityLpfMinHz !== undefined &&
      velocity < 0.85 &&
      typeof this.context.createBiquadFilter === "function"
    ) {
      const t = clamp((velocity - 0.15) / 0.7, 0, 1, 1);
      const minHz = Math.max(400, groupMix.velocityLpfMinHz);
      const cutoff = minHz * Math.pow(16000 / minHz, t);
      sourceTail = connectFilter(this.context, sourceTail, nodesToDisconnect, {
        type: "lowpass",
        frequency: cutoff,
        q: 0.7,
      });
    }

    sourceTail.connect(voiceGain);

    const groupInput = bus.groupInputs[group];
    const panValue = clamp(hit.pan, -1, 1, 0);
    if (typeof this.context.createStereoPanner === "function" && panValue !== 0) {
      const panner = this.context.createStereoPanner();
      panner.pan.setValueAtTime(panValue, startTime);
      voiceGain.connect(panner);
      panner.connect(groupInput);
      nodesToDisconnect.push(panner);
    } else {
      voiceGain.connect(groupInput);
    }

    const activeRecord: ActiveVoice = {
      voice: hit.voice,
      source,
      gainNode: voiceGain,
      baseGain: peakGain,
      choked: false,
      disconnectChain: () => disconnectNodes(nodesToDisconnect),
    };
    this.activeVoices.add(activeRecord);
    source.onended = () => {
      this.activeVoices.delete(activeRecord);
      activeRecord.disconnectChain();
    };

    source.start(startTime);
    if (Number.isFinite(buffer.duration) && endTime < startTime + buffer.duration - 0.008) {
      try {
        source.stop(endTime + 0.005);
      } catch {
        // Ignore stop scheduling errors
      }
    }
  }

  setVolume(volume: number): void {
    const clamped = clamp(volume, 0, 1);
    if (typeof this.masterGain.gain.setTargetAtTime === "function") {
      this.masterGain.gain.setTargetAtTime(clamped, this.context.currentTime, 0.015);
    } else {
      this.masterGain.gain.value = clamped;
    }
  }

  stopAll(): void {
    for (const active of [...this.activeVoices]) {
      try {
        active.source.stop();
      } catch {
        // Ignore already-ended nodes
      }
      active.disconnectChain();
      this.activeVoices.delete(active);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopAll();
    for (const bus of this.genreBuses.values()) {
      bus.cleanup();
    }
    this.genreBuses.clear();
    this.reverbImpulseCache.clear();
    this.reverbWarmupPromises.clear();
    this.kits.clear();
    this.loadingPromises.clear();
    try {
      this.masterGain.disconnect();
    } catch {
      // Ignore cleanup errors
    }
  }
}
