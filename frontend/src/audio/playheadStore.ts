import { useEffect, type RefObject } from "react";
import { wrapBeat } from "./scheduler";

/** External beat position store decoupling 60 FPS playhead updates from React renders. */
export interface PlayheadStore {
  getBeat(): number;
  setBeat(nextBeat: number): void;
  subscribe(listener: (beat: number) => void): () => void;
  startLoop(readBeat: () => number): () => void;
}

export function createPlayheadStore(initialBeat = 0): PlayheadStore {
  let beat = initialBeat;
  const listeners = new Set<(nextBeat: number) => void>();

  const getBeat = () => beat;

  const setBeat = (nextBeat: number) => {
    if (Object.is(beat, nextBeat)) {
      return;
    }
    beat = nextBeat;
    for (const listener of Array.from(listeners)) {
      listener(nextBeat);
    }
  };

  const subscribe = (listener: (nextBeat: number) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const startLoop = (readBeat: () => number) => {
    let active = true;
    let frameId = 0;

    const step = () => {
      if (!active) {
        return;
      }
      setBeat(readBeat());
      if (!active) {
        return;
      }
      frameId = window.requestAnimationFrame(step);
    };

    frameId = window.requestAnimationFrame(step);
    return () => {
      active = false;
      window.cancelAnimationFrame(frameId);
    };
  };

  return {
    getBeat,
    setBeat,
    subscribe,
    startLoop,
  };
}

export function formatPlayheadTransform(beat: number, totalBeats: number): string {
  const pct = (wrapBeat(beat, totalBeats) / totalBeats) * 100;
  return `translateX(${pct}%)`;
}

export function usePlayheadTransform(
  playheadRef: RefObject<HTMLDivElement | null>,
  isPlaying: boolean,
  playheadStore: PlayheadStore | undefined,
  totalBeats: number,
): void {
  useEffect(() => {
    void isPlaying;
    if (!playheadStore) {
      return;
    }
    const syncPlayhead = (beat: number) => {
      if (playheadRef.current) {
        playheadRef.current.style.transform = formatPlayheadTransform(beat, totalBeats);
      }
    };
    syncPlayhead(playheadStore.getBeat());
    return playheadStore.subscribe(syncPlayhead);
  }, [playheadRef, isPlaying, playheadStore, totalBeats]);
}
