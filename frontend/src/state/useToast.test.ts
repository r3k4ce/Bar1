import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useToast } from "./useToast";

describe("useToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps action toasts with onAction open without a 3000ms auto-dismiss timeout", () => {
    const onAction = vi.fn();
    const { result } = renderHook(() => useToast());

    act(() => {
      result.current.showToast("Removed Warm Rhodes", {
        actionLabel: "Undo",
        onAction,
      });
    });

    expect(result.current.toast?.text).toBe("Removed Warm Rhodes");

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.toast?.text).toBe("Removed Warm Rhodes");

    act(() => {
      result.current.dismissToast();
    });
    expect(result.current.toast).toBeNull();
  });

  it("auto-dismisses passive toasts after 3000ms and pauses/resumes remaining time", () => {
    const { result } = renderHook(() => useToast());

    act(() => {
      result.current.showToast("Saved arrangement");
    });
    expect(result.current.toast?.text).toBe("Saved arrangement");

    // Advance 1800ms, then pause: 1200ms should remain.
    act(() => {
      vi.advanceTimersByTime(1800);
      result.current.pauseToast();
    });

    // While paused, advancing far past 3000ms must not dismiss.
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.toast?.text).toBe("Saved arrangement");

    // Resume and advance 1100ms: still visible.
    act(() => {
      result.current.resumeToast();
      vi.advanceTimersByTime(1100);
    });
    expect(result.current.toast?.text).toBe("Saved arrangement");

    // Final 100ms expires the toast.
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current.toast).toBeNull();
  });

  it("replaces an open action toast when a new toast arrives", () => {
    const { result } = renderHook(() => useToast());

    act(() => {
      result.current.showToast("Removed Track A", {
        actionLabel: "Undo",
        onAction: vi.fn(),
      });
    });
    expect(result.current.toast?.text).toBe("Removed Track A");

    act(() => {
      result.current.showToast("Saved arrangement");
    });
    expect(result.current.toast?.text).toBe("Saved arrangement");

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current.toast).toBeNull();
  });
});
