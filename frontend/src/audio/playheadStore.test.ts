import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  createPlayheadStore,
  formatPlayheadTransform,
  usePlayheadTransform,
} from "./playheadStore";

describe("createPlayheadStore", () => {
  it("tracks beat updates, deduplicates identical values, and supports unsubscribing", () => {
    const store = createPlayheadStore(2);
    expect(store.getBeat()).toBe(2);

    const listenerA = vi.fn();
    const listenerB = vi.fn();
    let unsubA = () => {};
    unsubA = store.subscribe((beat) => {
      listenerA(beat);
      unsubA();
    });
    const unsubB = store.subscribe(listenerB);

    store.setBeat(2);
    expect(listenerA).not.toHaveBeenCalled();
    expect(listenerB).not.toHaveBeenCalled();

    store.setBeat(4.5);
    expect(store.getBeat()).toBe(4.5);
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerA).toHaveBeenCalledWith(4.5);
    expect(listenerB).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledWith(4.5);

    store.setBeat(6);
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(2);
    expect(listenerB).toHaveBeenLastCalledWith(6);

    unsubB();
    store.setBeat(8);
    expect(listenerB).toHaveBeenCalledTimes(2);
  });

  it("drives requestAnimationFrame in startLoop and stops cleanly without stale updates", () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        const id = nextId;
        nextId += 1;
        callbacks.set(id, cb);
        return id;
      });
    const cancelSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id: number) => {
        callbacks.delete(id);
      });

    try {
      const store = createPlayheadStore();
      let beat = 1.25;
      const stop = store.startLoop(() => beat);
      expect(rafSpy).toHaveBeenCalledTimes(1);

      const firstCb = callbacks.get(1);
      expect(firstCb).toBeDefined();
      firstCb?.(16);
      expect(store.getBeat()).toBe(1.25);
      expect(rafSpy).toHaveBeenCalledTimes(2);

      beat = 3.75;
      const secondCb = callbacks.get(2);
      stop();
      expect(cancelSpy).toHaveBeenCalledWith(2);

      // Even if a canceled rAF callback fires late, beat must not advance or reschedule.
      secondCb?.(32);
      expect(store.getBeat()).toBe(1.25);
      expect(rafSpy).toHaveBeenCalledTimes(2);
    } finally {
      rafSpy.mockRestore();
      cancelSpy.mockRestore();
    }
  });
});

describe("usePlayheadTransform", () => {
  it("synchronizes DOM transform with playheadStore both when stopped and when playing", () => {
    const store = createPlayheadStore(2);
    const el = document.createElement("div");
    const ref = { current: el };

    const { rerender, unmount } = renderHook(
      ({ isPlaying, totalBeats }) => usePlayheadTransform(ref, isPlaying, store, totalBeats),
      { initialProps: { isPlaying: false, totalBeats: 16 } },
    );

    expect(el.style.transform).toBe(formatPlayheadTransform(2, 16));
    expect(el.style.transform).toBe("translateX(12.5%)");

    // Updates while stopped must continue syncing DOM transform directly.
    store.setBeat(6);
    expect(el.style.transform).toBe("translateX(37.5%)");

    // Transitions to playing keep syncing and wrap across loop length.
    rerender({ isPlaying: true, totalBeats: 16 });
    store.setBeat(20);
    expect(el.style.transform).toBe("translateX(25%)");

    // Unmount unsubscribes cleanly.
    unmount();
    store.setBeat(12);
    expect(el.style.transform).toBe("translateX(25%)");
  });
});
