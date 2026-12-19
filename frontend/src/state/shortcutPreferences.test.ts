import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHORTCUT_PREFERENCES,
  SHORTCUT_PREFERENCES_STORAGE_KEY,
  formatShortcutBinding,
  getEffectiveBinding,
  isCharacterShortcutActive,
  matchesShortcutBinding,
  parseShortcutPreferences,
  resetShortcutPreferences,
  setCharacterShortcutOverride,
  setSingleKeyShortcutsEnabled,
  validateRemapKeyDown,
} from "./shortcutPreferences";

describe("shortcutPreferences", () => {
  it("falls back safely to defaults on corrupt or invalid localStorage payloads", () => {
    expect(parseShortcutPreferences(null)).toEqual(DEFAULT_SHORTCUT_PREFERENCES);
    expect(parseShortcutPreferences("{invalid-json")).toEqual(DEFAULT_SHORTCUT_PREFERENCES);
    expect(parseShortcutPreferences("null")).toEqual(DEFAULT_SHORTCUT_PREFERENCES);
    expect(
      parseShortcutPreferences(
        JSON.stringify({
          singleKeyShortcutsEnabled: "yes",
          overrides: {
            toggleDrums: { key: "x", ctrl: false, alt: false, meta: false, shift: false },
            unknownId: { key: "k", ctrl: true, alt: false, meta: false, shift: false },
            quantize: { key: "q", ctrl: false, alt: true, meta: false, shift: false },
          },
        }),
      ),
    ).toEqual({
      singleKeyShortcutsEnabled: true,
      overrides: {
        quantize: { key: "q", ctrl: false, alt: true, meta: false, shift: false },
      },
    });
  });

  it("matches default, disabled, and remapped bindings including macOS Alt key codes", () => {
    const defaults = DEFAULT_SHORTCUT_PREFERENCES;
    expect(
      matchesShortcutBinding(new KeyboardEvent("keydown", { key: "d" }), "toggleDrums", defaults),
    ).toBe(true);
    expect(
      matchesShortcutBinding(new KeyboardEvent("keydown", { key: "?" }), "showShortcuts", defaults),
    ).toBe(true);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "?", shiftKey: true }),
        "showShortcuts",
        defaults,
      ),
    ).toBe(true);

    const disabled = { singleKeyShortcutsEnabled: false, overrides: {} };
    expect(
      matchesShortcutBinding(new KeyboardEvent("keydown", { key: "d" }), "toggleDrums", disabled),
    ).toBe(false);
    expect(
      matchesShortcutBinding(new KeyboardEvent("keydown", { key: "?" }), "showShortcuts", disabled),
    ).toBe(false);
    expect(isCharacterShortcutActive("toggleDrums", disabled)).toBe(false);

    const remapped = {
      singleKeyShortcutsEnabled: false,
      overrides: {
        toggleDrums: { key: "d", ctrl: false, alt: true, meta: false, shift: false },
      },
    };
    expect(isCharacterShortcutActive("toggleDrums", remapped)).toBe(true);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "d", altKey: true }),
        "toggleDrums",
        remapped,
      ),
    ).toBe(true);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "∂", code: "KeyD", altKey: true }),
        "toggleDrums",
        remapped,
      ),
    ).toBe(true);
    expect(
      matchesShortcutBinding(new KeyboardEvent("keydown", { key: "d" }), "toggleDrums", remapped),
    ).toBe(false);
  });

  it("validates remapped key events, rejects bare keys, and warns on reserved or duplicate combos", () => {
    expect(
      validateRemapKeyDown(
        new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }),
        "toggleDrums",
        DEFAULT_SHORTCUT_PREFERENCES,
      ),
    ).toEqual({ status: "ignore" });

    const bareResult = validateRemapKeyDown(
      new KeyboardEvent("keydown", { key: "k" }),
      "toggleDrums",
      DEFAULT_SHORTCUT_PREFERENCES,
    );
    expect(bareResult.status).toBe("error");

    const reservedCtrlS = validateRemapKeyDown(
      new KeyboardEvent("keydown", { key: "s", ctrlKey: true }),
      "soloTrack",
      DEFAULT_SHORTCUT_PREFERENCES,
    );
    expect(reservedCtrlS.status).toBe("ok");
    if (reservedCtrlS.status === "ok") {
      expect(reservedCtrlS.warning).toMatch(/Ctrl \+ S/i);
    }

    const reservedCmdQ = validateRemapKeyDown(
      new KeyboardEvent("keydown", { key: "q", metaKey: true }),
      "quantize",
      DEFAULT_SHORTCUT_PREFERENCES,
    );
    expect(reservedCmdQ.status).toBe("ok");
    if (reservedCmdQ.status === "ok") {
      expect(reservedCmdQ.warning).toMatch(/Cmd \+ Q/i);
    }

    const validAltD = validateRemapKeyDown(
      new KeyboardEvent("keydown", { key: "d", altKey: true }),
      "toggleDrums",
      DEFAULT_SHORTCUT_PREFERENCES,
    );
    expect(validAltD).toEqual({
      status: "ok",
      binding: { key: "d", ctrl: false, alt: true, meta: false, shift: false },
      warning: null,
    });
  });

  it("formats bindings and persists updates and resets in localStorage", () => {
    expect(
      formatShortcutBinding({ key: "d", ctrl: true, alt: false, meta: false, shift: true }),
    ).toBe("Ctrl + Shift + D");
    expect(
      formatShortcutBinding({ key: "q", ctrl: false, alt: false, meta: true, shift: false }),
    ).toBe("Cmd + Q");

    setSingleKeyShortcutsEnabled(false);
    setCharacterShortcutOverride("quantize", {
      key: "q",
      ctrl: false,
      alt: true,
      meta: false,
      shift: false,
    });

    const saved = parseShortcutPreferences(
      window.localStorage.getItem(SHORTCUT_PREFERENCES_STORAGE_KEY),
    );
    expect(saved.singleKeyShortcutsEnabled).toBe(false);
    expect(getEffectiveBinding("quantize", saved)).toEqual({
      key: "q",
      ctrl: false,
      alt: true,
      meta: false,
      shift: false,
    });

    resetShortcutPreferences();
    expect(window.localStorage.getItem(SHORTCUT_PREFERENCES_STORAGE_KEY)).toBeNull();
  });
});
