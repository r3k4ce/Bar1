import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHORTCUT_PREFERENCES,
  SHORTCUT_PREFERENCES_STORAGE_KEY,
  SHORTCUT_REGISTRY,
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

  it("matches Shift on non-modifier defaults (Shift+K) and normalizes macOS Alt bracket codes", () => {
    const defaults = DEFAULT_SHORTCUT_PREFERENCES;

    // Default Shift+K matches Shift+K, rejects bare k and Ctrl+Shift+K
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "K", code: "KeyK", shiftKey: true }),
        "toggleMusicalTyping",
        defaults,
      ),
    ).toBe(true);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "k", code: "KeyK" }),
        "toggleMusicalTyping",
        defaults,
      ),
    ).toBe(false);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "K", code: "KeyK", shiftKey: true, ctrlKey: true }),
        "toggleMusicalTyping",
        defaults,
      ),
    ).toBe(false);
    // Non-shift defaults still reject Shift+key
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "D", code: "KeyD", shiftKey: true }),
        "toggleDrums",
        defaults,
      ),
    ).toBe(false);

    // Default bare [ and ] match without modifiers
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "[", code: "BracketLeft" }),
        "shortenDuration",
        defaults,
      ),
    ).toBe(true);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "]", code: "BracketRight" }),
        "lengthenDuration",
        defaults,
      ),
    ).toBe(true);

    // Disabling single-character shortcuts turns off Shift+K, [, and ]
    const disabled = { singleKeyShortcutsEnabled: false, overrides: {} };
    expect(isCharacterShortcutActive("toggleMusicalTyping", disabled)).toBe(false);
    expect(isCharacterShortcutActive("shortenDuration", disabled)).toBe(false);
    expect(isCharacterShortcutActive("lengthenDuration", disabled)).toBe(false);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "K", code: "KeyK", shiftKey: true }),
        "toggleMusicalTyping",
        disabled,
      ),
    ).toBe(false);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "[", code: "BracketLeft" }),
        "shortenDuration",
        disabled,
      ),
    ).toBe(false);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "]", code: "BracketRight" }),
        "lengthenDuration",
        disabled,
      ),
    ).toBe(false);

    // Shift-only is rejected when remapping
    const shiftOnlyRemap = validateRemapKeyDown(
      new KeyboardEvent("keydown", { key: "K", code: "KeyK", shiftKey: true }),
      "toggleMusicalTyping",
      defaults,
    );
    expect(shiftOnlyRemap.status).toBe("error");

    // macOS Option+[ ("“") and Option+] ("‘") normalize via event.code during remap and matching
    const altBracketLeft = validateRemapKeyDown(
      new KeyboardEvent("keydown", { key: "“", code: "BracketLeft", altKey: true }),
      "shortenDuration",
      defaults,
    );
    expect(altBracketLeft).toEqual({
      status: "ok",
      binding: { key: "[", ctrl: false, alt: true, meta: false, shift: false },
      warning: null,
    });

    const altBracketRight = validateRemapKeyDown(
      new KeyboardEvent("keydown", { key: "‘", code: "BracketRight", altKey: true }),
      "lengthenDuration",
      defaults,
    );
    expect(altBracketRight).toEqual({
      status: "ok",
      binding: { key: "]", ctrl: false, alt: true, meta: false, shift: false },
      warning: null,
    });

    const remappedBrackets = {
      singleKeyShortcutsEnabled: false,
      overrides: {
        shortenDuration: { key: "[", ctrl: false, alt: true, meta: false, shift: false },
        lengthenDuration: { key: "]", ctrl: false, alt: true, meta: false, shift: false },
      },
    };
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "“", code: "BracketLeft", altKey: true }),
        "shortenDuration",
        remappedBrackets,
      ),
    ).toBe(true);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "‘", code: "BracketRight", altKey: true }),
        "lengthenDuration",
        remappedBrackets,
      ),
    ).toBe(true);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "[", code: "BracketLeft" }),
        "shortenDuration",
        remappedBrackets,
      ),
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

  it("lists all 18 chromatic QWERTY keys in the playMusicalTyping shortcut help entry", () => {
    const entry = SHORTCUT_REGISTRY.find((item) => item.id === "playMusicalTyping");
    expect(entry).toBeDefined();
    expect(entry?.kind).toBe("fixed");
    if (entry?.kind === "fixed") {
      expect(entry.keys).toBe("ASDFGHJKL;' / WETYUOP");
      for (const keyLabel of ["L", ";", "'", "A", "K", "W", "P"]) {
        expect(entry.keys).toContain(keyLabel);
      }
    }
  });

  it("registers tapTempo as a remappable studio shortcut defaulting to T", () => {
    const entry = SHORTCUT_REGISTRY.find((item) => item.id === "tapTempo");
    expect(entry).toBeDefined();
    expect(entry?.kind).toBe("character");
    expect(entry?.scope).toBe("studio");

    const defaults = DEFAULT_SHORTCUT_PREFERENCES;
    expect(formatShortcutBinding(getEffectiveBinding("tapTempo", defaults))).toBe("T");
    expect(
      matchesShortcutBinding(new KeyboardEvent("keydown", { key: "t" }), "tapTempo", defaults),
    ).toBe(true);
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "T", shiftKey: true }),
        "tapTempo",
        defaults,
      ),
    ).toBe(false);

    const disabled = { singleKeyShortcutsEnabled: false, overrides: {} };
    expect(isCharacterShortcutActive("tapTempo", disabled)).toBe(false);
    expect(
      matchesShortcutBinding(new KeyboardEvent("keydown", { key: "t" }), "tapTempo", disabled),
    ).toBe(false);

    const remapped = {
      singleKeyShortcutsEnabled: false,
      overrides: {
        tapTempo: { key: "t", ctrl: false, alt: true, meta: false, shift: false },
      },
    };
    expect(isCharacterShortcutActive("tapTempo", remapped)).toBe(true);
    expect(formatShortcutBinding(getEffectiveBinding("tapTempo", remapped))).toBe("Alt + T");
    expect(
      matchesShortcutBinding(
        new KeyboardEvent("keydown", { key: "t", code: "KeyT", altKey: true }),
        "tapTempo",
        remapped,
      ),
    ).toBe(true);
  });

  it("documents piano key click and Shift-click pitch-row selection in SHORTCUT_REGISTRY", () => {
    const entry = SHORTCUT_REGISTRY.find((item) => item.id === "selectPitchRow");
    expect(entry).toBeDefined();
    expect(entry?.scope).toBe("pianoRoll");
    expect(entry?.kind).toBe("fixed");
    if (entry?.kind === "fixed") {
      expect(entry.keys).toContain("Shift");
    }
  });
});
