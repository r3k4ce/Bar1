import { describe, expect, it, vi } from "vitest";
import { DrumEngine } from "./drumEngine";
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
    createBiquadFilter: vi.fn(() => ({
      type: "lowpass",
      frequency: { value: 2000 },
      Q: { value: 1 },
      gain: { value: 0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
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
    decodeAudioData: vi.fn(async () => ({ duration: 0.4, length: 17640, sampleRate: 44100 })),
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
    context.createConvolver = vi.fn(() => ({
      buffer: null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    }));
  }

  return {
    context: context as unknown as AudioContext,
    gainNodes,
    sourceNodes,
    pannerNodes,
    delayNodes,
    raw: context,
  };
}

describe("DrumEngine", () => {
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
    // tr909 has 8 voices; concurrent call should reuse the same inflight promise
    expect(fetchFn).toHaveBeenCalledTimes(8);
    expect(loadingDeltas).toEqual([1, -1]);

    // Subsequent preloadKit is cached and does not refetch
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

    // Safe no-op triggerHit when kit isn't loaded
    expect(() =>
      engine1.triggerHit(
        "tr808",
        "club_glue",
        { voice: "kick", velocity: 0.9, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
        5.1,
        120,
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

  it("schedules hits with rate, velocity, panning, hi-hat choke, volume clamping, and stopAll/dispose", async () => {
    const webAudio = createMockWebAudioContext();
    const fetchFn = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    })) as unknown as typeof fetch;

    const engine = new DrumEngine(webAudio.context, { fetchFn });
    await engine.preloadKit("acoustic_studio");

    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "open_hat", velocity: 0.7, offsetBeats: 0, offsetMs: 0, pan: 0.24, rate: 1 },
      5.1,
      110,
    );
    expect(webAudio.sourceNodes).toHaveLength(1);
    const openHatSrc = webAudio.sourceNodes[0]!;
    // Find the per-voice GainNode created right before triggering open_hat (masterGain + fx bus input + voiceGain)
    const openHatGain = webAudio.gainNodes[3]!;
    expect(openHatGain.gain.value).toBeCloseTo(0.7 * 0.85, 5);
    expect(openHatSrc.start).toHaveBeenCalledWith(5.1);
    expect(webAudio.pannerNodes[0]?.pan.setValueAtTime).toHaveBeenCalledWith(0.24, 5.1);

    // Simulate gain.value still matching lookahead value and choke with closed_hat at 5.35s
    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "closed_hat", velocity: 0.65, offsetBeats: 0, offsetMs: 0, pan: 0.22, rate: 1.05 },
      5.35,
      110,
    );
    expect(openHatGain.gain.setValueAtTime).toHaveBeenCalledWith(0.7 * 0.85, 5.35);
    expect(openHatSrc.stop).toHaveBeenCalledWith(5.35 + 0.015);
    expect(webAudio.sourceNodes[1]?.playbackRate.value).toBe(1.05);

    // Second closed_hat does NOT re-choke the already-choked open_hat
    engine.triggerHit(
      "acoustic_studio",
      "acoustic_room",
      { voice: "pedal_hat", velocity: 0.6, offsetBeats: 0, offsetMs: 0, pan: 0.2, rate: 1 },
      5.4,
      110,
    );
    expect(openHatSrc.stop).toHaveBeenCalledTimes(1);

    // Natural onended on a running voice disconnects its audio chain cleanly before stopAll()
    const runningVoice = webAudio.sourceNodes[2]!;
    expect(runningVoice.disconnect).not.toHaveBeenCalled();
    runningVoice.onended?.();
    expect(runningVoice.disconnect).toHaveBeenCalledTimes(1);

    // Smooth volume clamp & stopAll (resilient even if stop() throws on ended node)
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

  it("constructs all 6 FX presets cleanly and updates dotted-eighth dub delay time on BPM change", async () => {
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

    // Update BPM on dub_delay to verify dotted-eighth delay time calculation (0.75 * 60 / 80 = 0.5625)
    engine.triggerHit(
      "world_cinematic",
      "dub_delay",
      { voice: "snare", velocity: 0.85, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      5.4,
      80,
    );
    expect(webAudio.delayNodes.length).toBeGreaterThanOrEqual(1);
    expect(webAudio.delayNodes[0]?.delayTime.setTargetAtTime).toHaveBeenCalledWith(
      0.5625,
      5.0,
      0.03,
    );

    // Repeating at same BPM reuses cached delay time without redundant AudioParam automation
    const callCountAfterChange = webAudio.delayNodes[0]!.delayTime.setTargetAtTime.mock.calls.length;
    engine.triggerHit(
      "world_cinematic",
      "dub_delay",
      { voice: "rim", velocity: 0.8, offsetBeats: 0, offsetMs: 0, pan: 0.14, rate: 1 },
      5.6,
      80,
    );
    expect(webAudio.delayNodes[0]!.delayTime.setTargetAtTime).toHaveBeenCalledTimes(
      callCountAfterChange,
    );

    // Non-finite velocity/rate values degrade cleanly without NaN
    engine.triggerHit(
      "world_cinematic",
      "dub_delay",
      { voice: "kick", velocity: Number.NaN, offsetBeats: 0, offsetMs: 0, pan: Number.NaN, rate: Number.NaN },
      5.7,
      80,
    );
    expect(Number.isFinite(webAudio.sourceNodes.at(-1)!.playbackRate.value)).toBe(true);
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
    );
    engine.triggerHit(
      "tr909",
      "lofi_warm",
      { voice: "snare", velocity: 0.8, offsetBeats: 0, offsetMs: 0, pan: 0.1, rate: 1 },
      2.2,
      128,
    );
    engine.triggerHit(
      "tr909",
      "dub_delay",
      { voice: "rim", velocity: 0.7, offsetBeats: 0, offsetMs: 0, pan: 0, rate: 1 },
      2.3,
      128,
    );
    engine.dispose();

    // Preload and trigger after dispose are safe no-ops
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
});
