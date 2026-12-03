import { Soundfont } from "smplr";
import type { LoopBars, SwingGrid, TrackData } from "../types/music";
import {
  DEFAULT_LOOP_BARS,
  barsToBeats,
  beatsToSeconds,
  collectEventsInWindow,
  collectMetronomeBeatsInWindow,
  getMasterBars,
  secondsToBeats,
  wrapBeat,
} from "./scheduler";

export interface EngineState {
  tracks: TrackData[];
  bpm: number;
  bars: LoopBars;
  metronomeEnabled: boolean;
  swing: number;
  swingGrid: SwingGrid;
}

export interface EngineOptions {
  onLoadingChange?: (loadingCount: number) => void;
  createSoundfont?: (context: AudioContext, instrumentName: string) => Soundfont;
}

const SCHEDULER_INTERVAL_MS = 25;
const LOOKAHEAD_SECONDS = 0.1;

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
  private readonly onLoadingChange?: (loadingCount: number) => void;

  private state: EngineState = {
    tracks: [],
    bpm: 110,
    bars: DEFAULT_LOOP_BARS,
    metronomeEnabled: false,
    swing: 0,
    swingGrid: "16th",
  };
  private isPlaying = false;
  private timerId: number | null = null;
  private anchorTime = 0;
  private anchorBeat = 0;
  private scheduledUntilBeat = 0;
  private loadingCount = 0;

  constructor(options: EngineOptions = {}) {
    this.createSoundfont = options.createSoundfont ?? defaultSoundfontFactory;
    this.onLoadingChange = options.onLoadingChange;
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
    if (this.isPlaying && this.context && next.bpm !== this.state.bpm) {
      const now = this.context.currentTime;
      const elapsedBeats = secondsToBeats(Math.max(0, now - this.anchorTime), this.state.bpm);
      this.anchorBeat = this.anchorBeat + elapsedBeats;
      this.anchorTime = now;
    }
    this.state = next;
    if (this.context) {
      for (const track of next.tracks) {
        this.getOrLoadInstrument(track.instrument_id);
      }
    }
  }

  async start(): Promise<void> {
    const context = this.ensureContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    await this.preloadInstruments(this.state.tracks.map((track) => track.instrument_id));
    if (this.isPlaying) {
      return;
    }

    this.isPlaying = true;
    this.anchorTime = context.currentTime + 0.03;
    this.anchorBeat = 0;
    this.scheduledUntilBeat = 0;
    this.tick();
    this.timerId = window.setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
  }

  stop(): void {
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const sf of this.instruments.values()) {
      sf.stop();
    }
  }

  private getMasterBeats(): number {
    return barsToBeats(getMasterBars(this.state.tracks, this.state.bars));
  }

  getCurrentBeat(): number {
    if (!this.isPlaying || !this.context) {
      return 0;
    }
    const elapsedSeconds = Math.max(0, this.context.currentTime - this.anchorTime);
    const loopBeats = this.getMasterBeats();
    return wrapBeat(this.anchorBeat + secondsToBeats(elapsedSeconds, this.state.bpm), loopBeats);
  }

  private scheduleMetronomeClick(audioTime: number, isDownbeat: boolean): void {
    if (!this.context) {
      return;
    }
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(isDownbeat ? 1200 : 840, audioTime);
    gain.gain.setValueAtTime(isDownbeat ? 0.16 : 0.09, audioTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioTime + 0.045);
    osc.connect(gain);
    gain.connect(this.context.destination);
    osc.start(audioTime);
    osc.stop(audioTime + 0.05);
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

    const loopBeats = this.getMasterBeats();
    const events = collectEventsInWindow(
      this.state.tracks,
      windowStart,
      windowEnd,
      this.state.swing,
      this.state.swingGrid,
      loopBeats,
    );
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

    if (this.state.metronomeEnabled) {
      const clicks = collectMetronomeBeatsInWindow(windowStart, windowEnd, loopBeats);
      for (const click of clicks) {
        const clickTime = windowStartTime + beatsToSeconds(click.offsetBeats, this.state.bpm);
        this.scheduleMetronomeClick(clickTime, click.isDownbeat);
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
    this.instruments.clear();
    this.readyPromises.clear();
    this.readyFlags.clear();
    if (this.context && typeof this.context.close === "function") {
      void this.context.close();
    }
    this.context = null;
  }
}
