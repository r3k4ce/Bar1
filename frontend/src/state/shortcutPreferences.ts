import { useCallback, useSyncExternalStore } from "react";
import { QWERTY_SHORTCUT_HELP_KEYS } from "../audio/liveInput";

export const SHORTCUT_PREFERENCES_STORAGE_KEY = "bar1:shortcuts:v1";

export type ShortcutScope = "studio" | "pianoRoll";

export type CharacterShortcutId =
  | "toggleMusicalTyping"
  | "toggleDrums"
  | "tapTempo"
  | "muteTrack"
  | "soloTrack"
  | "showShortcuts"
  | "quantize"
  | "shortenDuration"
  | "lengthenDuration";

export interface ShortcutBinding {
  key: string;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  shift: boolean;
}

export interface ShortcutPreferences {
  singleKeyShortcutsEnabled: boolean;
  overrides: Partial<Record<CharacterShortcutId, ShortcutBinding>>;
}

export interface FixedShortcutDefinition {
  kind: "fixed";
  id: string;
  scope: ShortcutScope;
  keys: string;
  description: string;
}

export interface CharacterShortcutDefinition {
  kind: "character";
  id: CharacterShortcutId;
  scope: ShortcutScope;
  description: string;
  defaultBinding: ShortcutBinding;
}

export type ShortcutDefinition = FixedShortcutDefinition | CharacterShortcutDefinition;

function bareKey(key: string): ShortcutBinding {
  return {
    key,
    ctrl: false,
    alt: false,
    meta: false,
    shift: false,
  };
}

export const CHARACTER_SHORTCUT_DEFAULTS: Record<CharacterShortcutId, ShortcutBinding> = {
  toggleMusicalTyping: {
    key: "k",
    ctrl: false,
    alt: false,
    meta: false,
    shift: true,
  },
  toggleDrums: bareKey("d"),
  tapTempo: bareKey("t"),
  muteTrack: bareKey("m"),
  soloTrack: bareKey("s"),
  showShortcuts: bareKey("?"),
  quantize: bareKey("q"),
  shortenDuration: bareKey("["),
  lengthenDuration: bareKey("]"),
};

export const SHORTCUT_REGISTRY: readonly ShortcutDefinition[] = [
  // Studio shortcuts
  { kind: "fixed", id: "playToggle", scope: "studio", keys: "Space", description: "Play / Stop" },
  {
    kind: "fixed",
    id: "returnToStart",
    scope: "studio",
    keys: "Home",
    description: "Return to start (Bar 1)",
  },
  {
    kind: "fixed",
    id: "saveArrangement",
    scope: "studio",
    keys: "Ctrl/Cmd + S",
    description: "Save arrangement",
  },
  {
    kind: "fixed",
    id: "undoSelectedTrack",
    scope: "studio",
    keys: "Ctrl/Cmd + Z",
    description: "Undo",
  },
  {
    kind: "fixed",
    id: "redoStudio",
    scope: "studio",
    keys: "Ctrl/Cmd + Shift + Z / Ctrl + Y",
    description: "Redo",
  },
  {
    kind: "character",
    id: "toggleMusicalTyping",
    scope: "studio",
    description: "Toggle musical typing",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.toggleMusicalTyping,
  },
  {
    kind: "fixed",
    id: "playMusicalTyping",
    scope: "studio",
    keys: QWERTY_SHORTCUT_HELP_KEYS,
    description: "Play musical typing keys",
  },
  {
    kind: "fixed",
    id: "shiftTypingOctave",
    scope: "studio",
    keys: "Z / X",
    description: "Shift typing octave down / up",
  },
  {
    kind: "character",
    id: "toggleDrums",
    scope: "studio",
    description: "Toggle drums",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.toggleDrums,
  },
  {
    kind: "character",
    id: "tapTempo",
    scope: "studio",
    description: "Tap tempo",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.tapTempo,
  },
  {
    kind: "character",
    id: "muteTrack",
    scope: "studio",
    description: "Mute selected track",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.muteTrack,
  },
  {
    kind: "character",
    id: "soloTrack",
    scope: "studio",
    description: "Solo selected track",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.soloTrack,
  },
  {
    kind: "fixed",
    id: "escapeStudio",
    scope: "studio",
    keys: "Esc",
    description: "Exit Refine / Close drawer",
  },
  {
    kind: "character",
    id: "showShortcuts",
    scope: "studio",
    description: "Show shortcuts",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.showShortcuts,
  },

  // Piano Roll shortcuts
  {
    kind: "fixed",
    id: "selectTool",
    scope: "pianoRoll",
    keys: "1 / V",
    description: "Select tool (marquee & double-click add)",
  },
  {
    kind: "fixed",
    id: "pencilTool",
    scope: "pianoRoll",
    keys: "2 / B",
    description: "Pencil tool (click/drag draw, Alt-click delete)",
  },
  {
    kind: "fixed",
    id: "addNote",
    scope: "pianoRoll",
    keys: "Click (Pencil) / Double-click / Insert",
    description: "Add note (drag in Pencil for duration, Enter on empty grid)",
  },
  {
    kind: "fixed",
    id: "selectToggleNote",
    scope: "pianoRoll",
    keys: "Enter / Shift + Enter",
    description: "Select / toggle note",
  },
  {
    kind: "fixed",
    id: "selectPitchRow",
    scope: "pianoRoll",
    keys: "Click key / Shift + Click key",
    description: "Audition & select / toggle pitch row",
  },
  {
    kind: "fixed",
    id: "stepNoteFocus",
    scope: "pianoRoll",
    keys: "[ / ]",
    description: "Step note focus",
  },
  {
    kind: "fixed",
    id: "deleteNotes",
    scope: "pianoRoll",
    keys: "Right-click / Alt-click (Pencil) / Del",
    description: "Delete note(s)",
  },
  {
    kind: "character",
    id: "quantize",
    scope: "pianoRoll",
    description: "Quantize",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.quantize,
  },
  {
    kind: "fixed",
    id: "splitSelected",
    scope: "pianoRoll",
    keys: "S",
    description: "Split selected",
  },
  {
    kind: "fixed",
    id: "joinSelected",
    scope: "pianoRoll",
    keys: "J",
    description: "Join selected",
  },
  {
    kind: "fixed",
    id: "selectAll",
    scope: "pianoRoll",
    keys: "Ctrl/Cmd + A",
    description: "Select all",
  },
  {
    kind: "fixed",
    id: "copySelected",
    scope: "pianoRoll",
    keys: "Ctrl/Cmd + C",
    description: "Copy selected",
  },
  {
    kind: "fixed",
    id: "cutSelected",
    scope: "pianoRoll",
    keys: "Ctrl/Cmd + X",
    description: "Cut selected",
  },
  {
    kind: "fixed",
    id: "pasteClipboard",
    scope: "pianoRoll",
    keys: "Ctrl/Cmd + V",
    description: "Paste at playhead",
  },
  {
    kind: "fixed",
    id: "duplicateSelected",
    scope: "pianoRoll",
    keys: "Ctrl/Cmd + D",
    description: "Duplicate selected",
  },
  {
    kind: "fixed",
    id: "undoPianoRoll",
    scope: "pianoRoll",
    keys: "Ctrl/Cmd + Z",
    description: "Undo",
  },
  {
    kind: "fixed",
    id: "redoPianoRoll",
    scope: "pianoRoll",
    keys: "Ctrl/Cmd + Shift + Z / Ctrl + Y",
    description: "Redo",
  },
  {
    kind: "fixed",
    id: "nudgeNotes",
    scope: "pianoRoll",
    keys: "← / →",
    description: "Nudge (Alt fine)",
  },
  {
    kind: "character",
    id: "shortenDuration",
    scope: "pianoRoll",
    description: "Shorten note duration",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.shortenDuration,
  },
  {
    kind: "character",
    id: "lengthenDuration",
    scope: "pianoRoll",
    description: "Lengthen note duration",
    defaultBinding: CHARACTER_SHORTCUT_DEFAULTS.lengthenDuration,
  },
  {
    kind: "fixed",
    id: "resizeDuration",
    scope: "pianoRoll",
    keys: "Shift + ← / →",
    description: "Resize duration (Alt fine)",
  },
  {
    kind: "fixed",
    id: "transposeNotes",
    scope: "pianoRoll",
    keys: "↑ / ↓",
    description: "Transpose (Shift octave)",
  },
  {
    kind: "fixed",
    id: "freeMove",
    scope: "pianoRoll",
    keys: "Alt + Drag",
    description: "Free move",
  },
  {
    kind: "fixed",
    id: "playFromBar",
    scope: "pianoRoll",
    keys: "Click ruler",
    description: "Play from bar",
  },
  {
    kind: "fixed",
    id: "zoomHorizontal",
    scope: "pianoRoll",
    keys: "- / = / Ctrl/Cmd or Alt + Wheel",
    description: "Zoom timeline out / in",
  },
  {
    kind: "fixed",
    id: "zoomVertical",
    scope: "pianoRoll",
    keys: "Shift + - / = / + Wheel",
    description: "Zoom pitch rows out / in",
  },
  {
    kind: "fixed",
    id: "zoomFit",
    scope: "pianoRoll",
    keys: "0",
    description: "Fit loop to view",
  },
  {
    kind: "fixed",
    id: "escapePianoRoll",
    scope: "pianoRoll",
    keys: "Esc",
    description: "Clear selection / Close",
  },
];

export const DEFAULT_SHORTCUT_PREFERENCES: ShortcutPreferences = {
  singleKeyShortcutsEnabled: true,
  overrides: {},
};

const VALID_CHARACTER_IDS = new Set<string>(Object.keys(CHARACTER_SHORTCUT_DEFAULTS));

const MODIFIER_ONLY_KEYS = new Set(["Control", "Alt", "Meta", "Shift", "AltGraph"]);

const RESERVED_PRIMARY_KEYS = new Set([
  "a",
  "c",
  "d",
  "f",
  "l",
  "n",
  "p",
  "q",
  "r",
  "s",
  "t",
  "v",
  "w",
  "x",
  "z",
]);

export function hasRequiredModifier(binding: ShortcutBinding): boolean {
  return binding.ctrl || binding.alt || binding.meta;
}

export function isValidOverrideBinding(value: unknown): value is ShortcutBinding {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Partial<ShortcutBinding>;
  if (typeof candidate.key !== "string" || candidate.key.length !== 1 || candidate.key.trim().length !== 1) {
    return false;
  }
  if (
    typeof candidate.ctrl !== "boolean" ||
    typeof candidate.alt !== "boolean" ||
    typeof candidate.meta !== "boolean" ||
    typeof candidate.shift !== "boolean"
  ) {
    return false;
  }
  return candidate.ctrl || candidate.alt || candidate.meta;
}

export function parseShortcutPreferences(raw: string | null): ShortcutPreferences {
  if (!raw) {
    return DEFAULT_SHORTCUT_PREFERENCES;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return DEFAULT_SHORTCUT_PREFERENCES;
    }
    const obj = parsed as Record<string, unknown>;
    const singleKeyShortcutsEnabled =
      typeof obj.singleKeyShortcutsEnabled === "boolean"
        ? obj.singleKeyShortcutsEnabled
        : true;
    const overrides: Partial<Record<CharacterShortcutId, ShortcutBinding>> = {};
    if (obj.overrides && typeof obj.overrides === "object") {
      for (const [id, binding] of Object.entries(obj.overrides as Record<string, unknown>)) {
        if (VALID_CHARACTER_IDS.has(id) && isValidOverrideBinding(binding)) {
          overrides[id as CharacterShortcutId] = {
            key: binding.key.toLowerCase(),
            ctrl: binding.ctrl,
            alt: binding.alt,
            meta: binding.meta,
            shift: binding.shift,
          };
        }
      }
    }
    return { singleKeyShortcutsEnabled, overrides };
  } catch {
    return DEFAULT_SHORTCUT_PREFERENCES;
  }
}

export function getEffectiveBinding(
  id: CharacterShortcutId,
  preferences: ShortcutPreferences,
): ShortcutBinding {
  return preferences.overrides[id] ?? CHARACTER_SHORTCUT_DEFAULTS[id];
}

export function isCharacterShortcutActive(
  id: CharacterShortcutId,
  preferences: ShortcutPreferences,
): boolean {
  const binding = getEffectiveBinding(id, preferences);
  return preferences.singleKeyShortcutsEnabled || hasRequiredModifier(binding);
}

export function isDefaultShortcutPreferences(preferences: ShortcutPreferences): boolean {
  return (
    preferences.singleKeyShortcutsEnabled && Object.keys(preferences.overrides).length === 0
  );
}

function extractNormalizedKey(event: KeyboardEvent): string | null {
  if (event.altKey && event.code) {
    if (event.code.startsWith("Key") && event.code.length === 4) {
      return event.code.slice(3).toLowerCase();
    }
    if (event.code.startsWith("Digit") && event.code.length === 6) {
      return event.code.slice(5);
    }
    if (event.code === "BracketLeft") {
      return "[";
    }
    if (event.code === "BracketRight") {
      return "]";
    }
  }
  if (event.key.length === 1 && event.key.trim().length === 1) {
    return event.key.toLowerCase();
  }
  return null;
}

export function matchesShortcutBinding(
  event: KeyboardEvent,
  id: CharacterShortcutId,
  preferences: ShortcutPreferences,
): boolean {
  const binding = getEffectiveBinding(id, preferences);
  const bindingHasMod = hasRequiredModifier(binding);

  if (!bindingHasMod && !preferences.singleKeyShortcutsEnabled) {
    return false;
  }

  const eventKey = extractNormalizedKey(event);
  if (!eventKey) {
    return false;
  }

  if (!bindingHasMod) {
    if (event.ctrlKey || event.altKey || event.metaKey) {
      return false;
    }
    if (binding.key === "?") {
      return event.key === "?";
    }
    return Boolean(event.shiftKey) === binding.shift && eventKey === binding.key.toLowerCase();
  }

  if (
    Boolean(event.ctrlKey) !== binding.ctrl ||
    Boolean(event.altKey) !== binding.alt ||
    Boolean(event.metaKey) !== binding.meta
  ) {
    return false;
  }

  if (binding.key === "?") {
    return event.key === "?";
  }

  return Boolean(event.shiftKey) === binding.shift && eventKey === binding.key.toLowerCase();
}

export function formatShortcutBinding(binding: ShortcutBinding): string {
  const parts: string[] = [];
  if (binding.ctrl) {
    parts.push("Ctrl");
  }
  if (binding.alt) {
    parts.push("Alt");
  }
  if (binding.meta) {
    parts.push("Cmd");
  }
  if (binding.shift && binding.key !== "?") {
    parts.push("Shift");
  }
  const keyLabel = binding.key.length === 1 ? binding.key.toUpperCase() : binding.key;
  parts.push(keyLabel);
  return parts.join(" + ");
}

export function bindingsEqual(a: ShortcutBinding, b: ShortcutBinding): boolean {
  return (
    a.key.toLowerCase() === b.key.toLowerCase() &&
    a.ctrl === b.ctrl &&
    a.alt === b.alt &&
    a.meta === b.meta &&
    a.shift === b.shift
  );
}

export function isReservedBrowserBinding(binding: ShortcutBinding): boolean {
  if (!binding.alt && !binding.shift && (binding.ctrl || binding.meta)) {
    return RESERVED_PRIMARY_KEYS.has(binding.key.toLowerCase());
  }
  return false;
}

export type RemapValidationResult =
  | { status: "ignore" }
  | { status: "error"; message: string }
  | { status: "ok"; binding: ShortcutBinding; warning: string | null };

export function validateRemapKeyDown(
  event: KeyboardEvent,
  targetId: CharacterShortcutId,
  preferences: ShortcutPreferences,
): RemapValidationResult {
  if (MODIFIER_ONLY_KEYS.has(event.key)) {
    return { status: "ignore" };
  }

  const normalizedKey = extractNormalizedKey(event);
  if (!normalizedKey) {
    return {
      status: "error",
      message: "Press a letter, number, or symbol together with Ctrl, Alt, or Cmd/Meta.",
    };
  }

  const binding: ShortcutBinding = {
    key: normalizedKey,
    ctrl: Boolean(event.ctrlKey),
    alt: Boolean(event.altKey),
    meta: Boolean(event.metaKey),
    shift: normalizedKey === "?" ? false : Boolean(event.shiftKey),
  };

  if (!hasRequiredModifier(binding)) {
    return {
      status: "error",
      message: "Remapped shortcuts must include Ctrl, Alt, or Cmd/Meta.",
    };
  }

  let warning: string | null = null;
  if (isReservedBrowserBinding(binding)) {
    warning = `Warning: ${formatShortcutBinding(binding)} may conflict with a browser or studio shortcut.`;
  } else {
    for (const def of SHORTCUT_REGISTRY) {
      if (def.kind === "character" && def.id !== targetId) {
        const existing = getEffectiveBinding(def.id, preferences);
        if (bindingsEqual(existing, binding)) {
          warning = `Warning: ${formatShortcutBinding(binding)} is already assigned to ${def.description}.`;
          break;
        }
      }
    }
  }

  return { status: "ok", binding, warning };
}

// --- Shared external store backed by localStorage ---

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined = undefined;
let cachedPreferences: ShortcutPreferences = DEFAULT_SHORTCUT_PREFERENCES;

function readRawStorage(): string | null {
  try {
    return window.localStorage.getItem(SHORTCUT_PREFERENCES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function getSnapshot(): ShortcutPreferences {
  const raw = readRawStorage();
  if (cachedRaw !== undefined && raw === cachedRaw) {
    return cachedPreferences;
  }
  cachedRaw = raw;
  cachedPreferences = parseShortcutPreferences(raw);
  return cachedPreferences;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function commitPreferences(next: ShortcutPreferences): void {
  const serialized = JSON.stringify(next);
  try {
    window.localStorage.setItem(SHORTCUT_PREFERENCES_STORAGE_KEY, serialized);
    cachedRaw = serialized;
  } catch {
    cachedRaw = readRawStorage();
  }
  cachedPreferences = next;
  notifyListeners();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SHORTCUT_PREFERENCES_STORAGE_KEY) {
      cachedRaw = undefined;
      listener();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

export function setSingleKeyShortcutsEnabled(enabled: boolean): void {
  const current = getSnapshot();
  if (current.singleKeyShortcutsEnabled === enabled) {
    return;
  }
  commitPreferences({
    ...current,
    singleKeyShortcutsEnabled: enabled,
  });
}

export function setCharacterShortcutOverride(
  id: CharacterShortcutId,
  binding: ShortcutBinding,
): void {
  const current = getSnapshot();
  commitPreferences({
    ...current,
    overrides: {
      ...current.overrides,
      [id]: binding,
    },
  });
}

export function resetShortcutPreferences(): void {
  try {
    window.localStorage.removeItem(SHORTCUT_PREFERENCES_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted environments.
  }
  cachedRaw = null;
  cachedPreferences = DEFAULT_SHORTCUT_PREFERENCES;
  notifyListeners();
}

export function useShortcutPreferences() {
  const preferences = useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_SHORTCUT_PREFERENCES);

  const toggleSingleKeyShortcuts = useCallback((enabled: boolean) => {
    setSingleKeyShortcutsEnabled(enabled);
  }, []);

  const remapShortcut = useCallback((id: CharacterShortcutId, binding: ShortcutBinding) => {
    setCharacterShortcutOverride(id, binding);
  }, []);

  const resetPreferences = useCallback(() => {
    resetShortcutPreferences();
  }, []);

  return {
    preferences,
    setSingleKeyShortcutsEnabled: toggleSingleKeyShortcuts,
    remapShortcut,
    resetPreferences,
  };
}
