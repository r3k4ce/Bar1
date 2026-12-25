import { describe, expect, it, vi } from "vitest";
import {
  DrumEngine,
  buildDampedStereoImpulseResponse,
  buildDampedStereoImpulseResponseAsync,
  computeVoiceAdsrSchedule,
} from "./drumEngine";
import { getGenreDrumMixProfile } from "./mixProfiles";
import type { DrumFxPreset } from "./types";

function createMockWebAudioContext(options: { withStereoPanner?: boolean; withConvolver?: boolean } = {}) {
  const { withStereoPanner = true, withConvolver = true } = options;

  const gainNodes: Array<{
    gain: {
      value: number;
      setValueAtTime: ReturnType<typeof vi.fn>;
      linearRampToValueAtTime: ReturnType<typeof vi.fn>;
      cancelScheduledValues: ReturnType<typeof vi.fn>;
      setTargetAtTime: ReturnType<typeof vi.fn>;
    };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const sourceNodes: Array<{
    buffer: AudioBuffer | null;
    playbackRate: { value: number };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];

  const biquadFilters: Array<{
    type: BiquadFilterType;
    frequency: { value: number; setValueAtTime?: ReturnType<typeof vi.fn> };
    Q: { value: number };
    gain: { value: number };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const convolverNodes: Array<{
    buffer: AudioBuffer | null;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const pannerNodes: Array<{
    pan: { setValueAtTime: ReturnType<typeof vi.fn> };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const delayNodes: Array<{
    delayTime: { setTargetAtTime: ReturnType<typeof vi.fn>; value: number };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const createGain = vi.fn(() => {
    const node = {
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        cancelScheduledValues: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    gainNodes.push(node);
    return node;
  });

  const createBufferSource = vi.fn(() => {
    const node = {
      buffer: null as AudioBuffer | null,
      playbackRate: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null as (() => void) | null,
    };
    sourceNodes.push(node);
    return node;
  });

  const context: Record<string, unknown> = {
    currentTime: 5.0,
    sampleRate: 44100,
    destination: { kind: "destination" },
    createGain,
    createBufferSource,
    createBiquadFilter: vi.fn(() => {
      const node = {
        type: "lowpass" as BiquadFilterType,
        frequency: { value: 2000, setValueAtTime: vi.fn() },
        Q: { value: 1 },
        gain: { value: 0 },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      biquadFilters.push(node);
      return node;
    }),
    createDynamicsCompressor: vi.fn(() => ({
      threshold: { value: -14 },
      knee: { value: 12 },
      ratio: { value: 3 },
      attack: { value: 0.005 },
      release: { value: 0.12 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createWaveShaper: vi.fn(() => ({
      curve: null,
      oversample: "none",
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createDelay: vi.fn(() => {
      const node = {
        delayTime: { value: 0.25, setTargetAtTime: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      delayNodes.push(node);
      return node;
    }),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const channelArrays = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (idx: number) => channelArrays[idx]!,
      };
    }),
    decodeAudioData: vi.fn(async () => ({ duration: 0.85, length: 37485, sampleRate: 44100 })),
  };

  if (withStereoPanner) {
    context.createStereoPanner = vi.fn(() => {
      const node = {
        pan: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      pannerNodes.push(node);
      return node;
    });
  }

  if (withConvolver) {
    context.createConvolver = vi.fn(() => {
      const node = {
        buffer: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      convolverNodes.push(node);
      return node;
    });
  }

  return {
    context: context as unknown as AudioContext,
    gainNodes,
    sourceNodes,
    biquadFilters,
    convolverNodes,
    pannerNodes,
    delayNodes,
    raw: context,
  };
}

function findConnectedGainForSource<
  T extends { gain: unknown; connect: ReturnType<typeof vi.fn> },
>(source: { connect: ReturnType<typeof vi.fn> }, gainNodes: T[]): T {
  const firstTarget = source.connect.mock.calls[0]?.[0];
  if (gainNodes.includes(firstTarget as T)) {
    return firstTarget as T;
  }
  // Source routed through velocityLpf -> voiceGain
  const secondTarget = (firstTarget as { connect?: ReturnType<typeof vi.fn> } | undefined)?.connect
    ?.mock?.calls[0]?.[0];
  return secondTarget as T;
}

function canReachTarget(startNode: unknown, targetNode: unknown, visited = new Set<unknown>()): boolean {
  if (!startNode || visited.has(startNode)) {
    return false;
  }
  if (startNode === targetNode) {
    return true;
  }
  visited.add(startNode);
  const connectFn = (startNode as { connect?: { mock?: { calls: Array<[unknown]> } } }).connect;
  const calls = connectFn?.mock?.calls ?? [];
  for (const [next] of calls) {
    if (canReachTarget(next, targetNode, visited)) {
      return true;
    }
  }
  return false;
}

describe("DrumEngine", () => {
  it("computes tighter ADSR schedules for Funk kicks vs Trap kicks and softens low-velocity ghost hits", () => {
    const funkKickAdsr = getGenreDrumMixProfile("funk").groups.kick.adsr;
    const trapKickAdsr = getGenreDrumMixProfile("trap_dark_rnb").groups.kick.adsr;

    const funkSched = computeVoiceAdsrSchedule(funkKickAdsr, 0.95, 0.55);
    const trapSched = computeVoiceAdsrSchedule(trapKickAdsr, 0.95, 0.85);
    expect(funkSched.totalDurationSec).toBeLessThan(0.32);
    expect(trapSched.totalDurationSec).toBeGreaterThan(0.6);

    const snareAdsr = getGenreDrumMixProfile("lofi_neosoul").groups.snare.adsr;
    const ghost = computeVoiceAdsrSchedule(snareAdsr, 0.25, 0.6);
    const accent = computeVoiceAdsrSchedule(snareAdsr, 0.95, 0.6);
    expect(ghost.attackSec).toBeGreaterThan(accent.attackSec);
    expect(ghost.decaySec).toBeLessThan(accent.decaySec);
  });

  it("builds damped stereo impulse responses with pre-delay and gated Synthwave tails", () => {
    const webAudio = createMockWebAudioContext();
    const lofiProfile = getGenreDrumMixProfile("lofi_neosoul");
    const ir = buildDampedStereoImpulseResponse(webAudio.context, lofiProfile.reverb);
    const left = ir.getChannelData(0);
    const preDelaySamples = Math.floor(44100 * lofiProfile.reverb.preDelaySec);
    for (let i = 0; i < preDelaySamples - 1; i += 1) {
      expect(left[i]).toBe(0);
    }

    // Measure high-frequency zero-crossings early vs late in the tail
    const countZeroCrossings = (start: number, end: number) => {
      let zc = 0;
      for (let i = start + 1; i < end; i += 1) {
        if ((left[i - 1]! >= 0 && left[i]! < 0) || (left[i - 1]! < 0 && left[i]! >= 0)) {
          zc += 1;
        }
      }
      return zc / Math.max(1, end - start);
    };
    const earlyZcr = countZeroCrossings(preDelaySamples, preDelaySamples + 2200);
    const lateZcr = countZeroCrossings(left.length - 2500, left.length - 100);
    expect(lateZcr).toBeLessThan(earlyZcr);

    // Synthwave gated IR stays energetic during plateau and gates sharply afterward
    const synthProfile = getGenreDrumMixProfile("synthwave");
    const gatedIr = buildDampedStereoImpulseResponse(webAudio.context, synthProfile.reverb);
    const gatedData = gatedIr.getChannelData(0);
    const plateauEnd = Math.floor(
      44100 * (synthProfile.reverb.preDelaySec + synthProfile.reverb.gated!.plateauSec),
    );
    const gateEnd =
      plateauEnd + Math.floor(44100 * synthProfile.reverb.gated!.gateDropSec) + 200;
    const plateauPeak = Math.max(...Array.from(gatedData.slice(plateauEnd - 500, plateauEnd)));
    const postGatePeak = Math.max(...Array.from(gatedData.slice(gateEnd)));
    expect(plateauPeak).toBeGreaterThan(0.1);
    expect(postGatePeak).toBeLessThan(0.03);
  });

  it("lazy-loads and caches kit buffers, deduplicates concurrent loads, and tracks loading deltas", async () => {
    const webAudio = createMockWebAudioContext();
    const loadingDeltas: number[] = [];
    const fetchFn = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    })) as unknown as typeof fetch;

    const engine = new DrumEngine(webAudio.context, {
      onLoadingDelta: (d) => loadingDeltas.push(d),
      fetchFn,
    });

    expect(engine.isKitReady("tr909")).toBe(false);

    await Promise.all([engine.preloadKit("tr909"), engine.preloadKit("tr909")]);

    expect(engine.isKitReady("tr909")).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(8);
    expect(loadingDeltas).toEqual([1, -1]);

    await engine.preloadKit("tr909");
    expect(fetchFn).toHaveBeenCalledTimes(8);
    engine.dispose();
  });

  it("handles fetch HTTP errors and decodeAudioData rejections gracefully without wedging loading state", async () => {
    const webAudio = createMockWebAudioContext();
    const deltas: number[] = [];
    const failingFetch = vi.fn(async () => ({
      ok: false,
      status: 404,
      arrayBuffer: async () => new ArrayBuffer(0),
    })) as unknown as typeof fetch;

    const engine1 = new DrumEngine(webAudio.context, {
      onLoadingDelta: (d) => deltas.push(d),
      fetchFn: failingFetch,
    });
    await expect(engine1.preloadKit("tr808")).resolves.toBeUndefined();
    expect(engine1.isKitReady("tr808")).toBe(false);
    expect(deltas.reduce((a, b) => a + b, 0)).toBe(0);

    expect(() =>
      engine1.triggerHit(
        "tr808",
        "club_glue",
        { voice: "kick", velocity: 0.9, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
        5.1,
        120,
        "trap_dark_rnb",
      ),
    ).not.toThrow();

    const okFetch = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    })) as unknown as typeof fetch;
    (webAudio.raw.decodeAudioData as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("bad wav"));

    const engine2 = new DrumEngine(webAudio.context, {
      onLoadingDelta: (d) => deltas.push(d),
      fetchFn: okFetch,
    });
    await expect(engine2.preloadKit("linndrum")).resolves.toBeUndefined();
    expect(engine2.isKitReady("linndrum")).toBe(false);
    expect(deltas.reduce((a, b) => a + b, 0)).toBe(0);

    engine1.dispose();
    engine2.dispose();
  });

  it("shapes hits with ADSR, velocity LPF, dry kicks, micro-pitch on hats only, hi-hat choke, and clean teardown", async () => {
    const webAudio = createMockWebAudioContext();
    const fetchFn = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    })) as unknown as typeof fetch;

    const engine = new DrumEngine(webAudio.context, { fetchFn });
    await engine.preloadKit("acoustic_studio");

    // 1. Funk kick: dry (no convolver send), tight ADSR stop, exact playbackRate = 1
    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "kick", velocity: 0.95, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      5.05,
      108,
      "funk",
    );
    const funkKickSrc = webAudio.sourceNodes[0]!;
    expect(funkKickSrc.playbackRate.value).toBe(1);
    expect(funkKickSrc.stop).toHaveBeenCalledTimes(1);
    const convolver = webAudio.convolverNodes[0]!;
    expect(canReachTarget(funkKickSrc, convolver)).toBe(false);

    // 2. Funk snare (loud vs ghost): snare reaches convolver, ghost hit gets lower velocity LPF
    const filtersBeforeSnare = webAudio.biquadFilters.length;
    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "snare", velocity: 0.95, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      5.1,
      108,
      "funk",
    );
    const loudSnareSrc = webAudio.sourceNodes[1]!;
    expect(canReachTarget(loudSnareSrc, convolver)).toBe(true);
    const filtersAfterLoud = webAudio.biquadFilters.length;

    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "snare", velocity: 0.28, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      5.2,
      108,
      "funk",
    );
    expect(webAudio.biquadFilters.length).toBeGreaterThan(filtersAfterLoud);
    const ghostFilter = webAudio.biquadFilters[filtersAfterLoud]!;
    expect(ghostFilter.type).toBe("lowpass");
    expect(ghostFilter.frequency.value).toBeLessThan(6500);
    expect(filtersAfterLoud).toBeGreaterThanOrEqual(filtersBeforeSnare);

    // 3. Open hat + closed hat choke + micro-pitch variation on hats
    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "open_hat", velocity: 0.7, offsetBeats: 0, offsetMs: 0, pan: 0.24, rate: 1 },
      5.3,
      108,
      "funk",
    );
    const openHatSrc = webAudio.sourceNodes[3]!;
    const openHatGain = findConnectedGainForSource(openHatSrc, webAudio.gainNodes);
    expect(openHatSrc.start).toHaveBeenCalledWith(5.3);
    expect(webAudio.pannerNodes.at(-1)?.pan.setValueAtTime).toHaveBeenCalledWith(0.24, 5.3);

    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "closed_hat", velocity: 0.65, offsetBeats: 0, offsetMs: 0, pan: 0.22, rate: 1 },
      5.45,
      108,
      "funk",
    );
    expect(openHatGain.gain.cancelScheduledValues).toHaveBeenCalledWith(5.45);
    expect(openHatGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.0001, 5.45 + 0.015);
    expect(openHatSrc.stop).toHaveBeenCalledWith(5.45 + 0.015);

    const closedHatSrc = webAudio.sourceNodes[4]!;
    expect(closedHatSrc.playbackRate.value).toBeGreaterThan(0.98);
    expect(closedHatSrc.playbackRate.value).toBeLessThan(1.02);

    // 4. Natural onended disconnects chain cleanly; stopAll + dispose clean up
    closedHatSrc.onended?.();
    expect(closedHatSrc.disconnect).toHaveBeenCalledTimes(1);

    engine.setVolume(1.5);
    expect(webAudio.gainNodes[0]?.gain.setTargetAtTime).toHaveBeenCalledWith(1, 5.0, 0.015);

    openHatSrc.stop.mockImplementationOnce(() => {
      throw new Error("already ended");
    });
    expect(() => engine.stopAll()).not.toThrow();

    engine.dispose();
    expect(engine.isKitReady("acoustic_studio")).toBe(false);
    expect(webAudio.gainNodes[0]?.disconnect).toHaveBeenCalled();
  });

  it("constructs all 6 FX presets / genres cleanly and routes only snare/rim (not kick) to Reggae dub delay", async () => {
    const webAudio = createMockWebAudioContext({ withStereoPanner: false, withConvolver: true });
    const fetchFn = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    })) as unknown as typeof fetch;

    const engine = new DrumEngine(webAudio.context, { fetchFn });
    await engine.preloadKit("world_cinematic");

    const presets: DrumFxPreset[] = [
      "club_glue",
      "synthwave_room",
      "lofi_warm",
      "acoustic_room",
      "dub_delay",
      "cinematic_hall",
    ];

    for (const fx of presets) {
      engine.triggerHit(
        "world_cinematic",
        fx,
        { voice: "rim", velocity: 0.8, offsetBeats: 0, offsetMs: 0, pan: 0.14, rate: 1 },
        5.2,
        120,
      );
    }

    // Reggae dub delay: kick never reaches DelayNode, snare reaches DelayNode, BPM updates dotted-eighth
    engine.triggerHit(
      "world_cinematic",
      "dub_delay",
      { voice: "kick", velocity: 0.9, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      5.35,
      80,
      "reggae_dub",
    );
    const reggaeKickSrc = webAudio.sourceNodes.at(-1)!;
    const dubDelay = webAudio.delayNodes[0]!;
    expect(canReachTarget(reggaeKickSrc, dubDelay)).toBe(false);

    engine.triggerHit(
      "world_cinematic",
      "dub_delay",
      { voice: "snare", velocity: 0.85, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      5.4,
      80,
      "reggae_dub",
    );
    const reggaeSnareSrc = webAudio.sourceNodes.at(-1)!;
    expect(canReachTarget(reggaeSnareSrc, dubDelay)).toBe(true);
    expect(dubDelay.delayTime.setTargetAtTime).toHaveBeenCalledWith(0.5625, 5.0, 0.03);

    const callCountAfterChange = dubDelay.delayTime.setTargetAtTime.mock.calls.length;
    engine.triggerHit(
      "world_cinematic",
      "dub_delay",
      { voice: "rim", velocity: 0.8, offsetBeats: 0, offsetMs: 0, pan: 0.14, rate: 1 },
      5.6,
      80,
      "reggae_dub",
    );
    expect(dubDelay.delayTime.setTargetAtTime).toHaveBeenCalledTimes(callCountAfterChange);

    // Non-tonal vs tonal log_drum rate stays exact
    engine.triggerHit(
      "world_cinematic",
      "dub_delay",
      { voice: "log_drum", velocity: Number.NaN, offsetBeats: 0, offsetMs: 0, pan: Number.NaN, rate: Number.NaN },
      5.7,
      80,
      "afrobeat",
    );
    expect(webAudio.sourceNodes.at(-1)!.playbackRate.value).toBe(1);
    engine.dispose();
  });

  it("handles minimal AudioContext without optional nodes/methods and ignores late dispose", async () => {
    const context = {
      currentTime: 2,
      sampleRate: 44100,
      destination: {},
      createGain: vi.fn(() => ({
        gain: { value: 1, setValueAtTime: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      })),
      createBufferSource: vi.fn(() => ({
        buffer: null,
        playbackRate: { value: 1 },
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null,
      })),
      decodeAudioData: vi.fn(async () => ({ duration: 0.2 })),
    } as unknown as AudioContext;

    const fetchFn = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    })) as unknown as typeof fetch;

    const engine = new DrumEngine(context, { fetchFn });
    await engine.preloadKit("tr909");
    engine.setVolume(0.4);
    engine.triggerHit(
      "tr909",
      "club_glue",
      { voice: "kick", velocity: 0.9, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      2.1,
      128,
      "classic_trance",
    );
    engine.triggerHit(
      "tr909",
      "lofi_warm",
      { voice: "snare", velocity: 0.8, offsetBeats: 0, offsetMs: 0, pan: 0.1, rate: 1 },
      2.2,
      128,
      "lofi_neosoul",
    );
    engine.triggerHit(
      "tr909",
      "dub_delay",
      { voice: "rim", velocity: 0.7, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      2.3,
      128,
      "reggae_dub",
    );
    engine.dispose();

    await engine.preloadKit("tr808");
    expect(engine.isKitReady("tr808")).toBe(false);
    engine.triggerHit(
      "tr909",
      "club_glue",
      { voice: "kick", velocity: 0.9, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      2.5,
      128,
    );
  });

  it("invokes onLoadError on fetch and decode failures and suppresses late callbacks after dispose", async () => {
    const webAudio = createMockWebAudioContext();
    const errors: Array<{ kitId: string; error: unknown }> = [];
    const deltas: number[] = [];

    const failingFetch = vi.fn(async () => ({
      ok: false,
      status: 503,
      arrayBuffer: async () => new ArrayBuffer(0),
    })) as unknown as typeof fetch;

    const engine1 = new DrumEngine(webAudio.context, {
      onLoadingDelta: (d) => deltas.push(d),
      onLoadError: (kitId, error) => errors.push({ kitId, error }),
      fetchFn: failingFetch,
    });
    await expect(engine1.preloadKit("tr909")).resolves.toBeUndefined();
    expect(engine1.isKitReady("tr909")).toBe(false);
    expect(deltas).toEqual([1, -1]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.kitId).toBe("tr909");
    expect(errors[0]?.error).toBeInstanceOf(Error);

    const okFetch = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    })) as unknown as typeof fetch;
    (webAudio.raw.decodeAudioData as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("decode failed"),
    );

    const engine2 = new DrumEngine(webAudio.context, {
      onLoadError: (kitId, error) => errors.push({ kitId, error }),
      fetchFn: okFetch,
    });
    await expect(engine2.preloadKit("linndrum")).resolves.toBeUndefined();
    expect(errors).toHaveLength(2);
    expect(errors[1]?.kitId).toBe("linndrum");
    expect((errors[1]?.error as Error).message).toBe("decode failed");

    // Disposing mid-fetch suppresses late onLoadError callbacks
    let rejectPendingFetch!: (err: Error) => void;
    const pendingFetch = vi.fn(
      () =>
        new Promise<Response>((_resolve, reject) => {
          rejectPendingFetch = reject;
        }),
    ) as unknown as typeof fetch;
    const lateErrors = vi.fn();
    const engine3 = new DrumEngine(webAudio.context, {
      onLoadError: lateErrors,
      fetchFn: pendingFetch,
    });
    const loadPromise = engine3.preloadKit("tr808");
    engine3.dispose();
    rejectPendingFetch(new Error("network aborted"));
    await loadPromise;
    expect(lateErrors).not.toHaveBeenCalled();

    engine1.dispose();
    engine2.dispose();
  });

  it("routes masterGain to a custom destination node when provided in options", () => {
    const webAudio = createMockWebAudioContext();
    const customDestination = { kind: "shared-master-bus" } as unknown as AudioNode;

    const engine = new DrumEngine(webAudio.context, {
      destination: customDestination,
    });

    // masterGain is the first gain node created by DrumEngine
    const masterGain = webAudio.gainNodes[0]!;
    expect(masterGain.connect).toHaveBeenCalledWith(customDestination);
    expect(masterGain.connect).not.toHaveBeenCalledWith(webAudio.raw.destination);

    engine.dispose();
  });

  it("synthesizes bit-for-bit identical stereo impulse responses asynchronously for non-gated and gated profiles", async () => {
    const webAudio = createMockWebAudioContext();
    const profiles = [
      getGenreDrumMixProfile("lofi_neosoul"),
      getGenreDrumMixProfile("synthwave"),
      getGenreDrumMixProfile("cinematic_ambient"),
    ];

    for (const profile of profiles) {
      let yieldCount = 0;
      const syncIr = buildDampedStereoImpulseResponse(webAudio.context, profile.reverb);
      const asyncIr = await buildDampedStereoImpulseResponseAsync(webAudio.context, profile.reverb, {
        chunkSize: 4096,
        yieldFn: async () => {
          yieldCount += 1;
        },
      });

      expect(asyncIr).not.toBeNull();
      expect(yieldCount).toBeGreaterThan(0);
      expect(asyncIr!.length).toBe(syncIr.length);
      for (let ch = 0; ch < 2; ch += 1) {
        expect(Array.from(asyncIr!.getChannelData(ch))).toEqual(
          Array.from(syncIr.getChannelData(ch)),
        );
      }
    }
  });

  it("aborts async impulse synthesis early and returns null when shouldAbort triggers", async () => {
    const webAudio = createMockWebAudioContext();
    const profile = getGenreDrumMixProfile("cinematic_ambient");
    let yields = 0;
    const result = await buildDampedStereoImpulseResponseAsync(webAudio.context, profile.reverb, {
      chunkSize: 4096,
      shouldAbort: () => yields >= 2,
      yieldFn: async () => {
        yields += 1;
      },
    });
    expect(result).toBeNull();
    expect(yields).toBe(2);
  });

  it("wires genre bus without synchronous impulse synthesis in triggerHit, attaches buffer after warmup, and handles dispose mid-synthesis", async () => {
    const webAudio = createMockWebAudioContext();
    const fetchFn = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    })) as unknown as typeof fetch;

    const engine = new DrumEngine(webAudio.context, { fetchFn });
    await engine.preloadKit("acoustic_studio");

    // 1. triggerHit wires the bus immediately without blocking on synchronous impulse synthesis
    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "snare", velocity: 0.9, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      5.1,
      108,
      "funk",
    );
    expect(webAudio.convolverNodes).toHaveLength(1);
    expect(webAudio.convolverNodes[0]!.buffer).toBeNull();

    // 2. Concurrent preloadGenreBus calls deduplicate and attach the synthesized buffer
    expect(webAudio.raw.createBuffer).not.toHaveBeenCalled();
    await Promise.all([
      engine.preloadGenreBus("funk", "acoustic_room"),
      engine.preloadGenreBus("funk", "acoustic_room"),
    ]);
    expect(webAudio.convolverNodes[0]!.buffer).not.toBeNull();
    // Only 1 impulse buffer created for funk (started by triggerHit and deduplicated by preloadGenreBus)
    expect(webAudio.raw.createBuffer).toHaveBeenCalledTimes(1);

    // 3. Disposing mid-synthesis skips convolver.buffer assignment
    const warmupPromise = engine.preloadGenreBus("cinematic_ambient", "cinematic_hall");
    const ambientConvolver = webAudio.convolverNodes[1]!;
    expect(ambientConvolver.buffer).toBeNull();
    engine.dispose();
    await warmupPromise;
    expect(ambientConvolver.buffer).toBeNull();
  });
});
