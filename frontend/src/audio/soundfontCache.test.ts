import { describe, expect, it, vi } from "vitest";
import { SoundfontBufferCache, midiJsToJson } from "./soundfontCache";

const NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

function build88NoteMidiJsFixture(instrumentName: string): string {
  const entries: string[] = [];
  // Standard 88-key piano: MIDI 21 (A0) through MIDI 108 (C8)
  for (let midi = 21; midi <= 108; midi += 1) {
    const octave = Math.floor(midi / 12) - 1;
    const noteName = `${NOTE_NAMES[midi % 12]!}${octave}`;
    // Minimal base64 payload ("AAAA")
    entries.push(`  "${noteName}": "data:audio/mp3;base64,AAAA"`);
  }
  return `if (typeof(MIDI) === 'undefined') var MIDI = {};\nif (typeof(MIDI.Soundfont) === 'undefined') MIDI.Soundfont = {};\nMIDI.Soundfont.${instrumentName} = {\n${entries.join(",\n")},\n};\n`;
}

function createSmplrMockAudioContext() {
  const gainNodes: Array<{
    gain: {
      value: number;
      setValueAtTime: ReturnType<typeof vi.fn>;
      linearRampToValueAtTime: ReturnType<typeof vi.fn>;
      exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
      setTargetAtTime: ReturnType<typeof vi.fn>;
      cancelScheduledValues: ReturnType<typeof vi.fn>;
      cancelAndHoldAtTime: ReturnType<typeof vi.fn>;
    };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const sourceNodes: Array<{
    buffer: AudioBuffer | null;
    playbackRate: { value: number; setValueAtTime: ReturnType<typeof vi.fn> };
    detune: { value: number; setValueAtTime: ReturnType<typeof vi.fn> };
    loop: boolean;
    loopStart: number;
    loopEnd: number;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];

  const createGain = vi.fn(() => {
    const node = {
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
        cancelScheduledValues: vi.fn(),
        cancelAndHoldAtTime: vi.fn(),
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
      playbackRate: { value: 1, setValueAtTime: vi.fn() },
      detune: { value: 0, setValueAtTime: vi.fn() },
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null as (() => void) | null,
    };
    sourceNodes.push(node);
    return node;
  });

  const decodeAudioData = vi.fn(async () => ({
    duration: 1.0,
    length: 44100,
    sampleRate: 44100,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(44100),
  }));

  const createStereoPanner = vi.fn(() => ({
    pan: { value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));

  const context = {
    state: "running" as AudioContextState,
    currentTime: 0,
    sampleRate: 44100,
    destination: { kind: "destination" } as unknown as AudioDestinationNode,
    createGain,
    createStereoPanner,
    createBufferSource,
    decodeAudioData,
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  } as unknown as AudioContext;

  return { context, gainNodes, sourceNodes, decodeAudioData };
}

function createFixtureFetch() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const match = /\/([^/]+)-(?:ogg|mp3)\.js$/.exec(url);
    const instrumentName = match?.[1] ?? "acoustic_grand_piano";
    return {
      ok: true,
      status: 200,
      text: async () => build88NoteMidiJsFixture(instrumentName),
    } as unknown as Response;
  });
}

describe("SoundfontBufferCache", () => {
  it("deduplicates fetches and decodes across 4 tracks plus 1 preview on 1 instrument (1 fetch, 88 decodes)", async () => {
    const mockAudio = createSmplrMockAudioContext();
    const fetchFn = createFixtureFetch();
    const cache = new SoundfontBufferCache(mockAudio.context, {
      fetchFn: fetchFn as unknown as typeof fetch,
      format: "mp3",
    });

    const instances = [
      cache.createInstrument("acoustic_grand_piano"),
      cache.createInstrument("acoustic_grand_piano"),
      cache.createInstrument("acoustic_grand_piano"),
      cache.createInstrument("acoustic_grand_piano"),
      cache.createInstrument("acoustic_grand_piano"),
    ];

    await Promise.all(instances.map((inst) => inst.ready));

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(mockAudio.decodeAudioData).toHaveBeenCalledTimes(88);

    // Every lightweight Soundfont instance inserts an extraGain = 5 gain node
    const extraGainNodes = mockAudio.gainNodes.filter((n) => n.gain.value === 5);
    expect(extraGainNodes).toHaveLength(5);

    for (const inst of instances) {
      inst.dispose();
    }
    cache.clear();
  });

  it("shares buffers across 6 tracks + 2 previews on 2 instruments (2 fetches, 176 decodes) and A->B->A switches (0 extra)", async () => {
    const mockAudio = createSmplrMockAudioContext();
    const fetchFn = createFixtureFetch();
    const cache = new SoundfontBufferCache(mockAudio.context, {
      fetchFn: fetchFn as unknown as typeof fetch,
      format: "mp3",
    });

    // 6 tracks + 2 previews on 2 instruments
    const batch = [
      cache.createInstrument("acoustic_grand_piano"),
      cache.createInstrument("acoustic_grand_piano"),
      cache.createInstrument("acoustic_grand_piano"),
      cache.createInstrument("electric_piano_1"),
      cache.createInstrument("electric_piano_1"),
      cache.createInstrument("electric_piano_1"),
      cache.createInstrument("acoustic_grand_piano"),
      cache.createInstrument("electric_piano_1"),
    ];
    await Promise.all(batch.map((inst) => inst.ready));

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(mockAudio.decodeAudioData).toHaveBeenCalledTimes(176);

    // Simulate A -> B -> A switch with disposal in between
    const trackA1 = cache.createInstrument("acoustic_grand_piano");
    await trackA1.ready;
    trackA1.dispose();

    const trackB = cache.createInstrument("electric_piano_1");
    await trackB.ready;
    trackB.dispose();

    const trackA2 = cache.createInstrument("acoustic_grand_piano");
    await trackA2.ready;

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(mockAudio.decodeAudioData).toHaveBeenCalledTimes(176);

    for (const inst of batch) {
      inst.dispose();
    }
    trackA2.dispose();
    cache.clear();
  });

  it("isolates stop() and dispose() between instances sharing the same cached buffers", async () => {
    const mockAudio = createSmplrMockAudioContext();
    const fetchFn = createFixtureFetch();
    const cache = new SoundfontBufferCache(mockAudio.context, {
      fetchFn: fetchFn as unknown as typeof fetch,
      format: "mp3",
    });

    const destA = { kind: "strip-A" } as unknown as AudioNode;
    const destB = { kind: "strip-B" } as unknown as AudioNode;
    const instA = cache.createInstrument("acoustic_grand_piano", { destination: destA });
    const instB = cache.createInstrument("acoustic_grand_piano", { destination: destB });
    await Promise.all([instA.ready, instB.ready]);

    instA.start({ note: 60, velocity: 100, time: 0 });
    instB.start({ note: 64, velocity: 100, time: 0 });
    expect(mockAudio.sourceNodes).toHaveLength(2);

    // Stopping and disposing instA must not stop instB's active voice or prevent instB from playing
    instA.stop();
    instA.dispose();
    expect(mockAudio.sourceNodes[0]!.stop).toHaveBeenCalled();
    expect(mockAudio.sourceNodes[1]!.stop).not.toHaveBeenCalled();

    instB.start({ note: 67, velocity: 90, time: 0 });
    expect(mockAudio.sourceNodes).toHaveLength(3);

    instB.dispose();
    cache.clear();
  });

  it("evicts rejected load promises immediately so subsequent retries re-fetch", async () => {
    const mockAudio = createSmplrMockAudioContext();
    let attempt = 0;
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      attempt += 1;
      if (attempt === 1) {
        return {
          ok: false,
          status: 503,
          text: async () => "Service Unavailable",
        } as unknown as Response;
      }
      const url = String(input);
      const match = /\/([^/]+)-(?:ogg|mp3)\.js$/.exec(url);
      return {
        ok: true,
        status: 200,
        text: async () => build88NoteMidiJsFixture(match?.[1] ?? "acoustic_grand_piano"),
      } as unknown as Response;
    });

    const cache = new SoundfontBufferCache(mockAudio.context, {
      fetchFn: fetchFn as unknown as typeof fetch,
      format: "mp3",
    });

    const failedInst = cache.createInstrument("acoustic_grand_piano");
    await expect(failedInst.ready).rejects.toThrow("503");
    expect(cache.has("acoustic_grand_piano")).toBe(false);

    const retryInst = cache.createInstrument("acoustic_grand_piano");
    await expect(retryInst.ready).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(cache.has("acoustic_grand_piano")).toBe(true);

    retryInst.dispose();
    cache.clear();
  });

  it("enforces maxEntries with LRU eviction of unused instruments and clears on clear()", async () => {
    const mockAudio = createSmplrMockAudioContext();
    const fetchFn = createFixtureFetch();
    const cache = new SoundfontBufferCache(mockAudio.context, {
      maxEntries: 2,
      fetchFn: fetchFn as unknown as typeof fetch,
      format: "mp3",
    });

    const instA = cache.createInstrument("acoustic_grand_piano");
    await instA.ready;
    instA.dispose(); // unused -> eligible for LRU eviction

    const instB = cache.createInstrument("electric_piano_1");
    await instB.ready; // still active -> protected

    // Loading C exceeds maxEntries=2; unused A should be evicted, active B retained
    const instC = cache.createInstrument("lead_1_square");
    await instC.ready;

    expect(cache.size).toBe(2);
    expect(cache.has("acoustic_grand_piano")).toBe(false);
    expect(cache.has("electric_piano_1")).toBe(true);
    expect(cache.has("lead_1_square")).toBe(true);

    instB.dispose();
    instC.dispose();

    cache.clear();
    expect(cache.size).toBe(0);
  });

  it("throws on malformed MIDI.js Soundfont payloads", () => {
    expect(() => midiJsToJson("not a soundfont")).toThrow("Invalid MIDI.js Soundfont format");
  });
});
