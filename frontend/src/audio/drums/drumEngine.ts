import { DRUM_KITS, getDrumSampleUrl } from "./kits";
import type { DrumFxPreset, DrumKitId, ScheduledDrumHit } from "./types";

export interface DrumEngineInterface {
  preloadKit(kitId: DrumKitId): Promise<void>;
  isKitReady(kitId: DrumKitId): boolean;
  triggerHit(
    kitId: DrumKitId,
    fxPreset: DrumFxPreset,
    hit: ScheduledDrumHit,
    audioTime: number,
    bpm: number,
  ): void;
  setVolume(volume: number): void;
  stopAll(): void;
  dispose(): void;
}

export interface DrumEngineOptions {
  onLoadingDelta?: (delta: number) => void;
  fetchFn?: typeof fetch;
}

interface ActiveVoice {
  voice: string;
  source: AudioBufferSourceNode;
  gainNode: GainNode;
  baseGain: number;
  choked: boolean;
  disconnectChain: () => void;
}

interface FxBus {
  input: AudioNode;
  dubSend?: AudioNode;
  dubDelay?: DelayNode;
  lastDubDelayTime?: number;
  cleanup: () => void;
}

const CHOKE_FADE_SECONDS = 0.015;
const VOICE_GAIN_HEADROOM = 0.85;

function clamp(value: number, min: number, max: number, fallback = min): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function buildSoftClipCurve(): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(1.6 * x);
  }
  return curve;
}

function buildSyntheticImpulseResponse(
  context: AudioContext,
  durationSeconds: number,
  decayPower: number,
): AudioBuffer {
  const sampleRate = context.sampleRate || 44100;
  const length = Math.max(64, Math.floor(sampleRate * durationSeconds));
  const buffer = context.createBuffer(2, length, sampleRate);
  let seed = 0x51a7e123;
  const nextNoise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      const env = Math.pow(1 - i / length, decayPower);
      data[i] = nextNoise() * env;
    }
  }
  return buffer;
}

export class DrumEngine implements DrumEngineInterface {
  private readonly context: AudioContext;
  private readonly fetchFn: typeof fetch;
  private readonly onLoadingDelta?: (delta: number) => void;
  private readonly masterGain: GainNode;
  private readonly kits = new Map<DrumKitId, Map<string, AudioBuffer>>();
  private readonly loadingPromises = new Map<DrumKitId, Promise<void>>();
  private readonly fxBuses = new Map<DrumFxPreset, FxBus>();
  private readonly activeVoices = new Set<ActiveVoice>();
  private disposed = false;

  constructor(context: AudioContext, options: DrumEngineOptions = {}) {
    this.context = context;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.onLoadingDelta = options.onLoadingDelta;
    this.masterGain = context.createGain();
    this.masterGain.gain.value = 0.75;
    this.masterGain.connect(context.destination);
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
    } catch {
      // Degrade gracefully: keep kit unloaded rather than rejecting playback.
    }
  }

  private createConvolverSend(
    input: GainNode,
    durationSeconds: number,
    decayPower: number,
    wetGainValue: number,
    cleanupNodes: AudioNode[],
  ): void {
    if (typeof this.context.createConvolver !== "function" || typeof this.context.createBuffer !== "function") {
      return;
    }
    const convolver = this.context.createConvolver();
    convolver.buffer = buildSyntheticImpulseResponse(this.context, durationSeconds, decayPower);
    const wetGain = this.context.createGain();
    wetGain.gain.value = wetGainValue;
    input.connect(convolver);
    convolver.connect(wetGain);
    wetGain.connect(this.masterGain);
    cleanupNodes.push(convolver, wetGain);
  }

  private getOrCreateFxBus(fxPreset: DrumFxPreset): FxBus {
    const cached = this.fxBuses.get(fxPreset);
    if (cached) {
      return cached;
    }

    const input = this.context.createGain();
    const cleanupNodes: AudioNode[] = [input];
    let dubSend: AudioNode | undefined;
    let dubDelay: DelayNode | undefined;

    if (fxPreset === "club_glue") {
      if (typeof this.context.createDynamicsCompressor === "function") {
        const comp = this.context.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 10;
        comp.ratio.value = 3;
        comp.attack.value = 0.004;
        comp.release.value = 0.1;
        input.connect(comp);
        comp.connect(this.masterGain);
        cleanupNodes.push(comp);
      } else {
        input.connect(this.masterGain);
      }
    } else if (fxPreset === "synthwave_room") {
      input.connect(this.masterGain);
      this.createConvolverSend(input, 0.72, 2.8, 0.24, cleanupNodes);
    } else if (fxPreset === "lofi_warm") {
      let tail: AudioNode = input;
      if (typeof this.context.createBiquadFilter === "function") {
        const lpf = this.context.createBiquadFilter();
        lpf.type = "lowpass";
        lpf.frequency.value = 6500;
        lpf.Q.value = 0.7;
        tail.connect(lpf);
        cleanupNodes.push(lpf);
        tail = lpf;
      }
      if (typeof this.context.createWaveShaper === "function") {
        const shaper = this.context.createWaveShaper();
        shaper.curve = buildSoftClipCurve();
        tail.connect(shaper);
        cleanupNodes.push(shaper);
        tail = shaper;
      }
      tail.connect(this.masterGain);
      this.createConvolverSend(input, 0.36, 3.4, 0.12, cleanupNodes);
    } else if (fxPreset === "dub_delay") {
      input.connect(this.masterGain);
      this.createConvolverSend(input, 0.45, 3.0, 0.14, cleanupNodes);
      if (typeof this.context.createDelay === "function") {
        const send = this.context.createGain();
        send.gain.value = 0.38;
        const delay = this.context.createDelay(2.0);
        delay.delayTime.value = 0.375;
        const feedback = this.context.createGain();
        feedback.gain.value = 0.36;
        let wetTarget: AudioNode = delay;
        if (typeof this.context.createBiquadFilter === "function") {
          const lpf = this.context.createBiquadFilter();
          lpf.type = "lowpass";
          lpf.frequency.value = 2100;
          delay.connect(lpf);
          cleanupNodes.push(lpf);
          wetTarget = lpf;
        }
        send.connect(delay);
        wetTarget.connect(feedback);
        feedback.connect(delay);
        wetTarget.connect(this.masterGain);
        cleanupNodes.push(send, delay, feedback);
        dubSend = send;
        dubDelay = delay;
      }
    } else if (fxPreset === "cinematic_hall") {
      input.connect(this.masterGain);
      this.createConvolverSend(input, 1.55, 2.2, 0.42, cleanupNodes);
    } else {
      input.connect(this.masterGain);
      this.createConvolverSend(input, 0.42, 3.2, 0.16, cleanupNodes);
    }

    const bus: FxBus = {
      input,
      dubSend,
      dubDelay,
      cleanup: () => {
        for (const node of cleanupNodes) {
          try {
            node.disconnect();
          } catch {
            // Ignore disconnect errors during teardown
          }
        }
      },
    };
    this.fxBuses.set(fxPreset, bus);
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

    const bus = this.getOrCreateFxBus(fxPreset);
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

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = clamp(hit.rate, 0.25, 4, 1);

    const voiceGain = this.context.createGain();
    const scaledGain = clamp(hit.velocity, 0.01, 1, 0.75) * VOICE_GAIN_HEADROOM;
    voiceGain.gain.value = scaledGain;
    voiceGain.gain.setValueAtTime(scaledGain, startTime);

    const nodesToDisconnect: AudioNode[] = [source, voiceGain];
    source.connect(voiceGain);

    const panValue = clamp(hit.pan, -1, 1, 0);
    if (typeof this.context.createStereoPanner === "function" && panValue !== 0) {
      const panner = this.context.createStereoPanner();
      panner.pan.setValueAtTime(panValue, startTime);
      voiceGain.connect(panner);
      panner.connect(bus.input);
      nodesToDisconnect.push(panner);
    } else {
      voiceGain.connect(bus.input);
    }

    if (bus.dubSend && (hit.voice === "rim" || hit.voice === "snare")) {
      voiceGain.connect(bus.dubSend);
    }

    const activeRecord: ActiveVoice = {
      voice: hit.voice,
      source,
      gainNode: voiceGain,
      baseGain: scaledGain,
      choked: false,
      disconnectChain: () => {
        for (const node of nodesToDisconnect) {
          try {
            node.disconnect();
          } catch {
            // Ignore cleanup errors
          }
        }
      },
    };
    this.activeVoices.add(activeRecord);
    source.onended = () => {
      this.activeVoices.delete(activeRecord);
      activeRecord.disconnectChain();
    };

    source.start(startTime);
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
    for (const bus of this.fxBuses.values()) {
      bus.cleanup();
    }
    this.fxBuses.clear();
    this.kits.clear();
    this.loadingPromises.clear();
    try {
      this.masterGain.disconnect();
    } catch {
      // Ignore cleanup errors
    }
  }
}
