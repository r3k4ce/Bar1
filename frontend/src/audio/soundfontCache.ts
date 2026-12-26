import { Instrument, soundfontToPreset, type SmplrPreset, type Soundfont } from "smplr";

export const DEFAULT_SOUNDFONT_KIT = "MusyngKite";
export const DEFAULT_SOUNDFONT_EXTRA_GAIN = 5;
export const DEFAULT_MAX_CACHED_INSTRUMENTS = 16;

export type SoundfontAudioFormat = "ogg" | "mp3";

export interface CachedSoundfontData {
  preset: SmplrPreset;
  buffers: Map<string, AudioBuffer>;
}

export interface SoundfontCacheOptions {
  maxEntries?: number;
  fetchFn?: typeof fetch;
  format?: SoundfontAudioFormat;
}

export interface CachedSoundfontOptions {
  kit?: string;
  destination?: AudioNode;
  extraGain?: number;
}

interface CachedSoundfontPluginOptions {
  dataPromise: Promise<CachedSoundfontData>;
  extraGain: number;
}

function isSafari(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  const ua = navigator.userAgent;
  return ua.includes("Safari") && !ua.includes("Chrome") && !ua.includes("Chromium");
}

export function detectSoundfontFormat(): SoundfontAudioFormat {
  if (typeof document === "undefined") {
    return "mp3";
  }
  const audio = document.createElement("audio");
  if (typeof audio.canPlayType === "function") {
    if (!isSafari()) {
      const canOgg = audio.canPlayType("audio/ogg");
      if (canOgg === "probably" || canOgg === "maybe") {
        return "ogg";
      }
    }
    const canMp3 = audio.canPlayType("audio/mp3");
    if (canMp3 === "probably" || canMp3 === "maybe") {
      return "mp3";
    }
  }
  return "mp3";
}

export function getSoundfontUrl(
  instrumentName: string,
  kit: string = DEFAULT_SOUNDFONT_KIT,
  format: SoundfontAudioFormat = detectSoundfontFormat(),
): string {
  return `https://gleitz.github.io/midi-js-soundfonts/${kit}/${instrumentName}-${format}.js`;
}

export function midiJsToJson(source: string): Record<string, string> {
  const header = source.indexOf("MIDI.Soundfont.");
  if (header < 0) {
    throw new Error("Invalid MIDI.js Soundfont format");
  }
  const start = source.indexOf("=", header) + 2;
  const end = source.lastIndexOf(",");
  if (start < 2 || end <= start) {
    throw new Error("Invalid MIDI.js Soundfont format");
  }
  return JSON.parse(source.slice(start, end) + "}") as Record<string, string>;
}

function base64ToArrayBuffer(audioBase64: string): ArrayBuffer {
  const commaIdx = audioBase64.indexOf(",");
  const raw = commaIdx >= 0 ? audioBase64.slice(commaIdx + 1) : audioBase64;
  const decoded = atob(raw);
  const len = decoded.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = decoded.charCodeAt(i);
  }
  return bytes.buffer;
}

const CachedSoundfontInstrument = Instrument<CachedSoundfontPluginOptions>(
  (ctx, options, smplr) => {
    const gain = ctx.createGain();
    gain.gain.value = options.extraGain;
    smplr.output.addInsert(gain);
    return options.dataPromise.then(({ preset, buffers }) =>
      smplr.loadInstrument(preset, buffers),
    );
  },
);

export class SoundfontBufferCache {
  private readonly context: AudioContext;
  private readonly maxEntries: number;
  private readonly fetchFn: typeof fetch;
  private readonly format: SoundfontAudioFormat;
  private readonly entries = new Map<string, Promise<CachedSoundfontData>>();
  private readonly activeCounts = new Map<string, number>();

  constructor(context: AudioContext, options: SoundfontCacheOptions = {}) {
    this.context = context;
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_MAX_CACHED_INSTRUMENTS));
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.format = options.format ?? detectSoundfontFormat();
  }

  get size(): number {
    return this.entries.size;
  }

  has(instrumentName: string, kit: string = DEFAULT_SOUNDFONT_KIT): boolean {
    return this.entries.has(this.getKey(kit, instrumentName));
  }

  getOrLoad(
    instrumentName: string,
    kit: string = DEFAULT_SOUNDFONT_KIT,
  ): Promise<CachedSoundfontData> {
    const key = this.getKey(kit, instrumentName);
    const existing = this.entries.get(key);
    if (existing) {
      // Refresh LRU recency
      this.entries.delete(key);
      this.entries.set(key, existing);
      return existing;
    }

    const loadPromise = this.fetchAndDecode(instrumentName, kit).catch((err: unknown) => {
      if (this.entries.get(key) === loadPromise) {
        this.entries.delete(key);
      }
      throw err;
    });

    this.entries.set(key, loadPromise);
    this.evictIfNeeded(key);
    return loadPromise;
  }

  createInstrument(
    instrumentName: string,
    options: CachedSoundfontOptions = {},
  ): Soundfont {
    const kit = options.kit ?? DEFAULT_SOUNDFONT_KIT;
    const key = this.getKey(kit, instrumentName);
    const dataPromise = this.getOrLoad(instrumentName, kit);

    this.activeCounts.set(key, (this.activeCounts.get(key) ?? 0) + 1);
    let released = false;
    const releaseActive = () => {
      if (released) {
        return;
      }
      released = true;
      const nextCount = (this.activeCounts.get(key) ?? 1) - 1;
      if (nextCount <= 0) {
        this.activeCounts.delete(key);
      } else {
        this.activeCounts.set(key, nextCount);
      }
      this.evictIfNeeded();
    };

    const guardedDataPromise = dataPromise.catch((err: unknown) => {
      releaseActive();
      throw err;
    });

    const instance = CachedSoundfontInstrument(this.context, {
      dataPromise: guardedDataPromise,
      extraGain: options.extraGain ?? DEFAULT_SOUNDFONT_EXTRA_GAIN,
      ...(options.destination ? { destination: options.destination } : {}),
    });

    const originalDispose = instance.dispose.bind(instance);
    instance.dispose = () => {
      releaseActive();
      originalDispose();
    };

    return instance;
  }

  clear(): void {
    this.entries.clear();
    this.activeCounts.clear();
  }

  private getKey(kit: string, instrumentName: string): string {
    return `${kit}:${instrumentName}`;
  }

  private evictIfNeeded(protectedKey?: string): void {
    if (this.entries.size <= this.maxEntries) {
      return;
    }
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) {
        break;
      }
      if (key === protectedKey) {
        continue;
      }
      if ((this.activeCounts.get(key) ?? 0) > 0) {
        continue;
      }
      this.entries.delete(key);
    }
  }

  private async fetchAndDecode(
    instrumentName: string,
    kit: string,
  ): Promise<CachedSoundfontData> {
    const url = getSoundfontUrl(instrumentName, kit, this.format);
    const response = await this.fetchFn(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch soundfont ${url}: ${response.status}`);
    }
    const source = await response.text();
    const json = midiJsToJson(source);
    const noteNames = Object.keys(json);
    const buffers = new Map<string, AudioBuffer>();
    const decodedNames: string[] = [];

    await Promise.all(
      noteNames.map(async (noteName) => {
        const payload = json[noteName];
        if (typeof payload !== "string") {
          return;
        }
        try {
          const arrayBuffer = base64ToArrayBuffer(payload);
          const decoded = await this.context.decodeAudioData(arrayBuffer);
          buffers.set(noteName, decoded);
          decodedNames.push(noteName);
        } catch (error: unknown) {
          console.warn(
            `Soundfont: failed to decode note ${noteName}`,
            error instanceof Error ? error.message : error,
          );
        }
      }),
    );

    if (buffers.size === 0) {
      throw new Error(`Failed to decode any notes for soundfont ${instrumentName}`);
    }

    const preset = soundfontToPreset(decodedNames);
    return { preset, buffers };
  }
}
