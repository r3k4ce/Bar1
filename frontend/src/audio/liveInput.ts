export type LiveInputSource = "midi" | "qwerty";

export interface LiveNoteEvent {
  type: "noteon" | "noteoff";
  midi: number;
  velocity: number;
  source: LiveInputSource;
  deviceId?: string;
  timestamp: number;
}

export interface MidiInputDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}

export type MidiAccessStatus =
  | "unsupported"
  | "idle"
  | "requesting"
  | "ready"
  | "denied"
  | "error";

export interface ParsedMidiNote {
  type: "noteon" | "noteoff";
  midi: number;
  velocity: number;
}

export const MIN_TYPING_OCTAVE = -1;
export const MAX_TYPING_OCTAVE = 9;
export const DEFAULT_TYPING_OCTAVE = 4;
export const DEFAULT_QWERTY_VELOCITY = 100;

/**
 * Chromatic QWERTY musical typing layout:
 * White keys: A(C), S(D), D(E), F(F), G(G), H(A), J(B), K(C+1), L(D+1), ;(E+1), '(F+1)
 * Black keys: W(C#), E(D#), T(F#), Y(G#), U(A#), O(C#+1), P(D#+1)
 */
const QWERTY_CODE_OFFSETS: Readonly<Record<string, number>> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
  Quote: 17,
};

const QWERTY_KEY_OFFSETS: Readonly<Record<string, number>> = {
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
  ";": 16,
  "'": 17,
};

export function clampTypingOctave(octave: number): number {
  return Math.max(MIN_TYPING_OCTAVE, Math.min(MAX_TYPING_OCTAVE, Math.round(octave)));
}

export function getQwertyKeyId(code: string, key: string): string | null {
  if (code && Object.prototype.hasOwnProperty.call(QWERTY_CODE_OFFSETS, code)) {
    return code;
  }
  const keyLower = key.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(QWERTY_KEY_OFFSETS, keyLower)) {
    return `key:${keyLower}`;
  }
  return null;
}

export function getQwertyOctaveAction(code: string, key: string): -1 | 1 | null {
  if (code === "KeyZ" || (!code && key.toLowerCase() === "z")) {
    return -1;
  }
  if (code === "KeyX" || (!code && key.toLowerCase() === "x")) {
    return 1;
  }
  const keyLower = key.toLowerCase();
  if (keyLower === "z") {
    return -1;
  }
  if (keyLower === "x") {
    return 1;
  }
  return null;
}

export function resolveQwertyNote(code: string, key: string, octave: number): number | null {
  let offset: number | undefined;
  if (code && Object.prototype.hasOwnProperty.call(QWERTY_CODE_OFFSETS, code)) {
    offset = QWERTY_CODE_OFFSETS[code];
  } else {
    const keyLower = key.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(QWERTY_KEY_OFFSETS, keyLower)) {
      offset = QWERTY_KEY_OFFSETS[keyLower];
    }
  }
  if (offset === undefined) {
    return null;
  }
  const clampedOctave = clampTypingOctave(octave);
  const midi = (clampedOctave + 1) * 12 + offset;
  if (midi < 0 || midi > 127) {
    return null;
  }
  return midi;
}

/**
 * Parse raw Web MIDI message bytes into normalized note-on / note-off events.
 * Safely ignores non-note messages (CC, pitch bend, program change, clock, etc.).
 */
export function parseMidiNoteMessage(
  data: ArrayLike<number> | null | undefined,
): ParsedMidiNote | null {
  if (!data || data.length < 3) {
    return null;
  }
  const status = (data[0] ?? 0) & 0xf0;
  if (status !== 0x80 && status !== 0x90) {
    return null;
  }
  const midi = (data[1] ?? 0) & 0x7f;
  const velocity = (data[2] ?? 0) & 0x7f;
  if (status === 0x80 || velocity === 0) {
    return { type: "noteoff", midi, velocity: 0 };
  }
  return { type: "noteon", midi, velocity };
}

export interface MidiInputPortLike {
  id: string;
  name?: string | null;
  manufacturer?: string | null;
  state?: string;
  onmidimessage: ((event: { data: Uint8Array | null; timeStamp?: number }) => void) | null;
}

export interface MidiAccessLike {
  inputs: {
    values(): IterableIterator<MidiInputPortLike>;
  };
  onstatechange: ((event: unknown) => void) | null;
}

export type RequestMidiAccessFn = (options?: { sysex?: boolean }) => Promise<MidiAccessLike>;

export function isWebMidiSupported(nav: Partial<Navigator> | undefined = getNavigator()): boolean {
  return Boolean(nav && typeof (nav as { requestMIDIAccess?: unknown }).requestMIDIAccess === "function");
}

function getNavigator(): Navigator | undefined {
  return typeof navigator !== "undefined" ? navigator : undefined;
}

export async function checkMidiPermissionGranted(
  nav: Partial<Navigator> | undefined = getNavigator(),
): Promise<"granted" | "denied" | "prompt" | "unknown"> {
  if (!nav?.permissions || typeof nav.permissions.query !== "function") {
    return "unknown";
  }
  try {
    const result = await nav.permissions.query({ name: "midi" as PermissionName });
    if (result.state === "granted" || result.state === "denied" || result.state === "prompt") {
      return result.state;
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

export interface WebMidiControllerCallbacks {
  onNoteEvent: (event: LiveNoteEvent) => void;
  onStatusChange: (status: MidiAccessStatus) => void;
  onDevicesChange: (devices: MidiInputDeviceInfo[]) => void;
  onReleaseDeviceNotes?: (deviceId?: string) => void;
}

export class WebMidiController {
  private access: MidiAccessLike | null = null;
  private status: MidiAccessStatus;
  private selectedDeviceId: string = "all";
  private attachedPorts = new Map<string, MidiInputPortLike>();
  private readonly callbacks: WebMidiControllerCallbacks;
  private readonly requestAccessFn?: RequestMidiAccessFn;
  private readonly nav?: Partial<Navigator>;
  private disposed = false;

  constructor(
    callbacks: WebMidiControllerCallbacks,
    options: { requestMIDIAccess?: RequestMidiAccessFn; navigator?: Partial<Navigator> } = {},
  ) {
    this.callbacks = callbacks;
    this.nav = options.navigator ?? getNavigator();
    this.requestAccessFn =
      options.requestMIDIAccess ??
      (isWebMidiSupported(this.nav)
        ? (opts) =>
            (
              this.nav as unknown as {
                requestMIDIAccess: RequestMidiAccessFn;
              }
            ).requestMIDIAccess(opts)
        : undefined);
    this.status = this.requestAccessFn ? "idle" : "unsupported";
  }

  getStatus(): MidiAccessStatus {
    return this.status;
  }

  getSelectedDeviceId(): string {
    return this.selectedDeviceId;
  }

  private setStatus(next: MidiAccessStatus): void {
    if (this.status === next) {
      return;
    }
    this.status = next;
    this.callbacks.onStatusChange(next);
  }

  /**
   * Check permission status without triggering a browser prompt.
   * Only initializes MIDI automatically if permission is already granted.
   */
  async initIfPermitted(): Promise<void> {
    if (!this.requestAccessFn || this.disposed) {
      return;
    }
    const perm = await checkMidiPermissionGranted(this.nav);
    if (this.disposed) {
      return;
    }
    if (perm === "granted") {
      await this.requestAccess();
    } else if (perm === "denied") {
      this.setStatus("denied");
    }
  }

  async requestAccess(): Promise<boolean> {
    if (!this.requestAccessFn || this.disposed) {
      this.setStatus("unsupported");
      return false;
    }
    if (this.access) {
      this.syncPorts();
      this.setStatus("ready");
      return true;
    }

    this.setStatus("requesting");
    try {
      const access = await this.requestAccessFn({ sysex: false });
      if (this.disposed) {
        return false;
      }
      this.access = access;
      access.onstatechange = () => {
        if (!this.disposed) {
          this.syncPorts();
        }
      };
      this.syncPorts();
      this.setStatus("ready");
      return true;
    } catch (err: unknown) {
      if (this.disposed) {
        return false;
      }
      const name = err instanceof Error ? err.name : "";
      if (name === "SecurityError" || name === "NotAllowedError") {
        this.setStatus("denied");
      } else {
        this.setStatus("error");
      }
      this.callbacks.onDevicesChange([]);
      return false;
    }
  }

  setSelectedDeviceId(deviceId: string): void {
    if (this.selectedDeviceId === deviceId) {
      return;
    }
    this.selectedDeviceId = deviceId;
    this.callbacks.onReleaseDeviceNotes?.();
    if (this.access) {
      this.syncPorts();
    }
  }

  private detachAllPorts(): void {
    for (const port of this.attachedPorts.values()) {
      port.onmidimessage = null;
    }
    this.attachedPorts.clear();
  }

  private syncPorts(): void {
    if (!this.access) {
      return;
    }
    const connectedPorts: MidiInputPortLike[] = [];
    for (const port of this.access.inputs.values()) {
      if (port.state !== "disconnected") {
        connectedPorts.push(port);
      }
    }

    const connectedIds = new Set(connectedPorts.map((port) => port.id));
    for (const [portId, port] of this.attachedPorts.entries()) {
      if (!connectedIds.has(portId)) {
        port.onmidimessage = null;
        this.attachedPorts.delete(portId);
        this.callbacks.onReleaseDeviceNotes?.(portId);
      }
    }

    const devices: MidiInputDeviceInfo[] = connectedPorts.map((port) => ({
      id: port.id,
      name: port.name?.trim() || "MIDI Input",
      manufacturer: port.manufacturer?.trim() || "",
      state: port.state ?? "connected",
    }));

    const selectedStillConnected =
      this.selectedDeviceId === "all" || connectedIds.has(this.selectedDeviceId);
    if (!selectedStillConnected) {
      this.selectedDeviceId = "all";
    }

    for (const port of connectedPorts) {
      const shouldListen =
        this.selectedDeviceId === "all" || port.id === this.selectedDeviceId;
      if (shouldListen) {
        if (!this.attachedPorts.has(port.id)) {
          port.onmidimessage = (event) => {
            const parsed = parseMidiNoteMessage(event.data);
            if (!parsed) {
              return;
            }
            this.callbacks.onNoteEvent({
              type: parsed.type,
              midi: parsed.midi,
              velocity: parsed.velocity,
              source: "midi",
              deviceId: port.id,
              timestamp: event.timeStamp ?? performance.now(),
            });
          };
          this.attachedPorts.set(port.id, port);
        }
      } else if (this.attachedPorts.has(port.id)) {
        port.onmidimessage = null;
        this.attachedPorts.delete(port.id);
        this.callbacks.onReleaseDeviceNotes?.(port.id);
      }
    }

    this.callbacks.onDevicesChange(devices);
  }

  dispose(): void {
    this.disposed = true;
    this.detachAllPorts();
    if (this.access) {
      this.access.onstatechange = null;
      this.access = null;
    }
  }
}

export type LiveNoteListener = (event: LiveNoteEvent) => void;

/**
 * Unified live input service normalizing Web MIDI and QWERTY note-on/note-off
 * into a single event stream while tracking held keys to prevent stuck notes.
 */
export class LiveInputService {
  private readonly listeners = new Set<LiveNoteListener>();
  private readonly heldQwertyKeys = new Map<string, number>();
  private readonly heldMidiNotes = new Map<string, { midi: number; deviceId?: string }>();

  subscribe(listener: LiveNoteListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: LiveNoteEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  getHeldPitches(): number[] {
    const pitches = new Set<number>();
    for (const midi of this.heldQwertyKeys.values()) {
      pitches.add(midi);
    }
    for (const entry of this.heldMidiNotes.values()) {
      pitches.add(entry.midi);
    }
    return Array.from(pitches);
  }

  handleQwertyKeyDown(
    code: string,
    key: string,
    octave: number,
    repeat = false,
    velocity = DEFAULT_QWERTY_VELOCITY,
  ): boolean {
    const keyId = getQwertyKeyId(code, key);
    if (!keyId) {
      return false;
    }
    if (repeat || this.heldQwertyKeys.has(keyId)) {
      return true;
    }
    const midi = resolveQwertyNote(code, key, octave);
    if (midi === null) {
      return true;
    }
    this.heldQwertyKeys.set(keyId, midi);
    this.emit({
      type: "noteon",
      midi,
      velocity: Math.max(1, Math.min(127, Math.round(velocity))),
      source: "qwerty",
      timestamp: performance.now(),
    });
    return true;
  }

  handleQwertyKeyUp(code: string, key: string): boolean {
    const keyId = getQwertyKeyId(code, key);
    if (!keyId) {
      return false;
    }
    const midi = this.heldQwertyKeys.get(keyId);
    if (midi === undefined) {
      return false;
    }
    this.heldQwertyKeys.delete(keyId);
    this.emit({
      type: "noteoff",
      midi,
      velocity: 0,
      source: "qwerty",
      timestamp: performance.now(),
    });
    return true;
  }

  handleMidiEvent(event: LiveNoteEvent): void {
    const mapKey = `${event.deviceId ?? "midi"}:${event.midi}`;
    if (event.type === "noteon") {
      this.heldMidiNotes.set(mapKey, { midi: event.midi, deviceId: event.deviceId });
      this.emit(event);
      return;
    }
    this.heldMidiNotes.delete(mapKey);
    this.emit(event);
  }

  releaseAll(source?: LiveInputSource, deviceId?: string): void {
    const now = performance.now();
    if (!source || source === "qwerty") {
      const qwertyEntries = Array.from(this.heldQwertyKeys.entries());
      this.heldQwertyKeys.clear();
      for (const [, midi] of qwertyEntries) {
        this.emit({
          type: "noteoff",
          midi,
          velocity: 0,
          source: "qwerty",
          timestamp: now,
        });
      }
    }
    if (!source || source === "midi") {
      for (const [key, entry] of Array.from(this.heldMidiNotes.entries())) {
        if (deviceId && entry.deviceId !== deviceId) {
          continue;
        }
        this.heldMidiNotes.delete(key);
        this.emit({
          type: "noteoff",
          midi: entry.midi,
          velocity: 0,
          source: "midi",
          deviceId: entry.deviceId,
          timestamp: now,
        });
      }
    }
  }
}
