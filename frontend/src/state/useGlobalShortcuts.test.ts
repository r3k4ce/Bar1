import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resetShortcutPreferences,
  setCharacterShortcutOverride,
  setSingleKeyShortcutsEnabled,
} from "./shortcutPreferences";
import { useGlobalShortcuts } from "./useGlobalShortcuts";

function makeOptions(overrides: Partial<Parameters<typeof useGlobalShortcuts>[0]> = {}) {
  return {
    dialogOpen: false,
    hasTracks: true,
    isSavingArrangement: false,
    isPlaying: false,
    drumsEnabled: false,
    selectedTrackId: null,
    editingTrackId: null,
    alternativesBarIndex: null,
    chordDrawerOpen: false,
    musicalTypingEnabled: false,
    canUndo: false,
    canRedo: false,
    onSave: vi.fn(async () => {}),
    onTogglePlay: vi.fn(),
    onToggleChordDrawer: vi.fn(),
    onClearSelection: vi.fn(),
    onToggleDrums: vi.fn(),
    onTapTempo: vi.fn(),
    onToggleMute: vi.fn(),
    onToggleSolo: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onToggleMusicalTyping: vi.fn(),
    onOpenShortcuts: vi.fn(),
    ...overrides,
  };
}

describe("useGlobalShortcuts tapTempo", () => {
  afterEach(() => {
    act(() => {
      resetShortcutPreferences();
    });
  });

  it("triggers onTapTempo on bare T and ignores key repeat", () => {
    const options = makeOptions();
    renderHook(() => useGlobalShortcuts(options));

    const first = new KeyboardEvent("keydown", { key: "t", cancelable: true });
    document.dispatchEvent(first);
    expect(first.defaultPrevented).toBe(true);
    expect(options.onTapTempo).toHaveBeenCalledTimes(1);

    const repeated = new KeyboardEvent("keydown", { key: "t", repeat: true, cancelable: true });
    document.dispatchEvent(repeated);
    expect(repeated.defaultPrevented).toBe(true);
    expect(options.onTapTempo).toHaveBeenCalledTimes(1);
  });

  it("suppresses bare T when musicalTypingEnabled is active, but allows modifier remaps", () => {
    const options = makeOptions({ musicalTypingEnabled: true });
    renderHook(() => useGlobalShortcuts(options));

    const bareEvent = new KeyboardEvent("keydown", { key: "t", cancelable: true });
    document.dispatchEvent(bareEvent);
    expect(bareEvent.defaultPrevented).toBe(false);
    expect(options.onTapTempo).not.toHaveBeenCalled();

    act(() => {
      setCharacterShortcutOverride("tapTempo", {
        key: "t",
        ctrl: false,
        alt: true,
        meta: false,
        shift: false,
      });
    });

    const remappedEvent = new KeyboardEvent("keydown", {
      key: "t",
      code: "KeyT",
      altKey: true,
      cancelable: true,
    });
    document.dispatchEvent(remappedEvent);
    expect(remappedEvent.defaultPrevented).toBe(true);
    expect(options.onTapTempo).toHaveBeenCalledTimes(1);
  });

  it("suppresses bare T inside editable and interactive elements and when single-key shortcuts are off", () => {
    const options = makeOptions();
    renderHook(() => useGlobalShortcuts(options));

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true }));
    expect(options.onTapTempo).not.toHaveBeenCalled();
    input.remove();

    const button = document.createElement("button");
    document.body.appendChild(button);
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true }));
    expect(options.onTapTempo).not.toHaveBeenCalled();
    button.remove();

    act(() => {
      setSingleKeyShortcutsEnabled(false);
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "t", cancelable: true }));
    expect(options.onTapTempo).not.toHaveBeenCalled();
  });
});
