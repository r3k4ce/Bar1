import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TYPING_OCTAVE,
  LiveInputService,
  MAX_TYPING_OCTAVE,
  MIN_TYPING_OCTAVE,
  QWERTY_KEY_MAPPINGS,
  QWERTY_SHORTCUT_HELP_KEYS,
  WebMidiController,
  checkMidiPermissionGranted,
  clampTypingOctave,
  getQwertyOctaveAction,
  isWebMidiSupported,
  parseMidiNoteMessage,
  resolveQwertyNote,
  type LiveNoteEvent,
  type MidiAccessLike,
  type MidiInputPortLike,
} from "./liveInput";

function createMockMidiPort(
  id: string,
  name: string,
  state: "connected" | "disconnected" = "connected",
): MidiInputPortLike {
  return {
    id,
    name,
    manufacturer: "TestCorp",
    state,
    onmidimessage: null,
  };
}

describe("liveInput", () => {
  describe("parseMidiNoteMessage", () => {
    it("parses note-on, velocity-0 note-off, and explicit note-off across channels", () => {
      expect(parseMidiNoteMessage(new Uint8Array([0x90, 60, 108]))).toEqual({
        type: "noteon",
        midi: 60,
        velocity: 108,
      });
      expect(parseMidiNoteMessage(new Uint8Array([0x94, 64, 0]))).toEqual({
        type: "noteoff",
        midi: 64,
        velocity: 0,
      });
      expect(parseMidiNoteMessage(new Uint8Array([0x82, 67, 40]))).toEqual({
        type: "noteoff",
        midi: 67,
        velocity: 0,
      });
    });

    it("safely ignores non-note MIDI messages and malformed buffers", () => {
      expect(parseMidiNoteMessage(new Uint8Array([0xb0, 64, 127]))).toBeNull(); // CC64 sustain
      expect(parseMidiNoteMessage(new Uint8Array([0xe0, 0, 64]))).toBeNull(); // pitch bend
      expect(parseMidiNoteMessage(new Uint8Array([0xf8]))).toBeNull(); // clock
      expect(parseMidiNoteMessage(new Uint8Array([0x90, 60]))).toBeNull(); // short
      expect(parseMidiNoteMessage(null)).toBeNull();
    });
  });

  describe("QWERTY chromatic layout and octave shifting", () => {
    it("maps white keys A-K and black keys W, E, T, Y, U, O, P cleanly", () => {
      expect(resolveQwertyNote("KeyA", "a", 4)).toBe(60); // C4
      expect(resolveQwertyNote("KeyW", "w", 4)).toBe(61); // C#4
      expect(resolveQwertyNote("KeyS", "s", 4)).toBe(62); // D4
      expect(resolveQwertyNote("KeyE", "e", 4)).toBe(63); // D#4
      expect(resolveQwertyNote("KeyD", "d", 4)).toBe(64); // E4
      expect(resolveQwertyNote("KeyF", "f", 4)).toBe(65); // F4
      expect(resolveQwertyNote("KeyT", "t", 4)).toBe(66); // F#4
      expect(resolveQwertyNote("KeyG", "g", 4)).toBe(67); // G4
      expect(resolveQwertyNote("KeyY", "y", 4)).toBe(68); // G#4
      expect(resolveQwertyNote("KeyH", "h", 4)).toBe(69); // A4
      expect(resolveQwertyNote("KeyU", "u", 4)).toBe(70); // A#4
      expect(resolveQwertyNote("KeyJ", "j", 4)).toBe(71); // B4
      expect(resolveQwertyNote("KeyK", "k", 4)).toBe(72); // C5
      expect(resolveQwertyNote("KeyO", "o", 4)).toBe(73); // C#5
      expect(resolveQwertyNote("KeyL", "l", 4)).toBe(74); // D5
      expect(resolveQwertyNote("KeyP", "p", 4)).toBe(75); // D#5
      expect(resolveQwertyNote("Semicolon", ";", 4)).toBe(76); // E5
      expect(resolveQwertyNote("Quote", "'", 4)).toBe(77); // F5
      expect(resolveQwertyNote("", "a", 4)).toBe(60); // fallback when code is empty
      expect(resolveQwertyNote("KeyQ", "q", 4)).toBeNull();

      expect(QWERTY_KEY_MAPPINGS).toHaveLength(18);
      expect(QWERTY_KEY_MAPPINGS.map((entry) => entry.label)).toEqual([
        "A",
        "W",
        "S",
        "E",
        "D",
        "F",
        "T",
        "G",
        "Y",
        "H",
        "U",
        "J",
        "K",
        "O",
        "L",
        "P",
        ";",
        "'",
      ]);
      expect(QWERTY_SHORTCUT_HELP_KEYS).toBe("ASDFGHJKL;' / WETYUOP");
    });

    it("clamps octaves and prevents out-of-range MIDI pitches > 127", () => {
      expect(clampTypingOctave(-5)).toBe(MIN_TYPING_OCTAVE);
      expect(clampTypingOctave(20)).toBe(MAX_TYPING_OCTAVE);
      expect(resolveQwertyNote("KeyA", "a", MIN_TYPING_OCTAVE)).toBe(0);
      expect(resolveQwertyNote("KeyG", "g", MAX_TYPING_OCTAVE)).toBe(127);
      expect(resolveQwertyNote("KeyY", "y", MAX_TYPING_OCTAVE)).toBeNull(); // 128 -> out of range

      expect(getQwertyOctaveAction("KeyZ", "z")).toBe(-1);
      expect(getQwertyOctaveAction("KeyX", "x")).toBe(1);
      expect(getQwertyOctaveAction("", "Z")).toBe(-1);
      expect(getQwertyOctaveAction("", "X")).toBe(1);
      expect(getQwertyOctaveAction("KeyA", "a")).toBeNull();
    });
  });

  describe("LiveInputService", () => {
    it("filters repeat keydowns and releases original pitch even if octave shifted while held", () => {
      const service = new LiveInputService();
      const events: LiveNoteEvent[] = [];
      const unsub = service.subscribe((event) => events.push(event));

      expect(service.handleQwertyKeyDown("KeyA", "a", DEFAULT_TYPING_OCTAVE, false)).toBe(true);
      expect(service.handleQwertyKeyDown("KeyA", "a", DEFAULT_TYPING_OCTAVE, true)).toBe(true);
      expect(service.handleQwertyKeyDown("KeyA", "a", DEFAULT_TYPING_OCTAVE, false)).toBe(true);
      expect(service.handleQwertyKeyDown("KeyQ", "q", DEFAULT_TYPING_OCTAVE, false)).toBe(false);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: "noteon", midi: 60, source: "qwerty" });
      expect(service.getHeldPitches()).toEqual([60]);

      // Release key A (octave shift doesn't change which pitch is released)
      expect(service.handleQwertyKeyUp("KeyA", "a")).toBe(true);
      expect(service.handleQwertyKeyUp("KeyA", "a")).toBe(false);
      expect(events).toHaveLength(2);
      expect(events[1]).toMatchObject({ type: "noteoff", midi: 60, source: "qwerty" });
      expect(service.getHeldPitches()).toEqual([]);

      // Release all clears both QWERTY and MIDI held notes
      service.handleQwertyKeyDown("KeyD", "d", 4, false);
      service.handleMidiEvent({
        type: "noteon",
        midi: 72,
        velocity: 90,
        source: "midi",
        deviceId: "dev-1",
        timestamp: 10,
      });
      expect(service.getHeldPitches().sort((a, b) => a - b)).toEqual([64, 72]);

      service.releaseAll("midi", "dev-1");
      expect(service.getHeldPitches()).toEqual([64]);

      service.releaseAll();
      expect(service.getHeldPitches()).toEqual([]);
      unsub();
    });

    it("tracks pointer note-on/off, glissando transitions, multi-pointer polyphony, and pointer releaseAll", () => {
      const service = new LiveInputService();
      const events: LiveNoteEvent[] = [];
      const unsub = service.subscribe((event) => events.push(event));

      // Out-of-range or NaN MIDI values are ignored
      expect(service.handlePointerNoteOn(1, -1)).toBe(false);
      expect(service.handlePointerNoteOn(1, 128)).toBe(false);
      expect(service.handlePointerNoteOn(1, Number.NaN)).toBe(false);
      expect(events).toHaveLength(0);

      // Press C4 with pointer 1; re-triggering same pitch is a no-op
      expect(service.handlePointerNoteOn(1, 60, 110)).toBe(true);
      expect(service.handlePointerNoteOn(1, 60, 110)).toBe(false);
      expect(service.getHeldPitches()).toEqual([60]);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: "noteon", midi: 60, velocity: 110, source: "pointer" });

      // Glissando pointer 1 from C4 (60) to D4 (62) releases 60 before triggering 62
      expect(service.handlePointerNoteOn(1, 62)).toBe(true);
      expect(service.getHeldPitches()).toEqual([62]);
      expect(events).toHaveLength(3);
      expect(events[1]).toMatchObject({ type: "noteoff", midi: 60, source: "pointer" });
      expect(events[2]).toMatchObject({ type: "noteon", midi: 62, source: "pointer" });

      // Second pointer holds G4 (67) simultaneously
      expect(service.handlePointerNoteOn(2, 67)).toBe(true);
      expect(service.getHeldPitches().sort((a, b) => a - b)).toEqual([62, 67]);

      // Release pointer 1 leaves pointer 2 active
      expect(service.handlePointerNoteOff(1)).toBe(true);
      expect(service.handlePointerNoteOff(1)).toBe(false);
      expect(service.getHeldPitches()).toEqual([67]);

      // releaseAll("pointer") releases remaining pointer notes without touching QWERTY
      service.handleQwertyKeyDown("KeyA", "a", 4, false);
      expect(service.getHeldPitches().sort((a, b) => a - b)).toEqual([60, 67]);
      service.releaseAll("pointer");
      expect(service.getHeldPitches()).toEqual([60]);

      service.releaseAll();
      expect(service.getHeldPitches()).toEqual([]);
      unsub();
    });
  });

  describe("WebMidiController", () => {
    it("reports unsupported when navigator.requestMIDIAccess is missing", async () => {
      const statusChanges: string[] = [];
      const controller = new WebMidiController(
        {
          onNoteEvent: vi.fn(),
          onStatusChange: (status) => statusChanges.push(status),
          onDevicesChange: vi.fn(),
        },
        { navigator: {} as Navigator },
      );

      expect(isWebMidiSupported({} as Navigator)).toBe(false);
      expect(controller.getStatus()).toBe("unsupported");
      expect(await controller.requestAccess()).toBe(false);
      controller.dispose();
    });

    it("does not prompt on initIfPermitted when permission is prompt, and connects when granted", async () => {
      const port = createMockMidiPort("in-1", "Keystep 37");
      const access: MidiAccessLike = {
        inputs: new Map([[port.id, port]]),
        onstatechange: null,
      };
      const requestMIDIAccess = vi.fn().mockResolvedValue(access);

      const promptNav = {
        requestMIDIAccess,
        permissions: { query: vi.fn().mockResolvedValue({ state: "prompt" }) },
      } as unknown as Navigator;
      expect(await checkMidiPermissionGranted(promptNav)).toBe("prompt");

      const controller1 = new WebMidiController(
        {
          onNoteEvent: vi.fn(),
          onStatusChange: vi.fn(),
          onDevicesChange: vi.fn(),
        },
        { navigator: promptNav },
      );
      await controller1.initIfPermitted();
      expect(requestMIDIAccess).not.toHaveBeenCalled();
      expect(controller1.getStatus()).toBe("idle");
      controller1.dispose();

      const grantedNav = {
        requestMIDIAccess,
        permissions: { query: vi.fn().mockResolvedValue({ state: "granted" }) },
      } as unknown as Navigator;
      const devicesUpdates: string[][] = [];
      const controller2 = new WebMidiController(
        {
          onNoteEvent: vi.fn(),
          onStatusChange: vi.fn(),
          onDevicesChange: (devices) => devicesUpdates.push(devices.map((d) => d.name)),
        },
        { navigator: grantedNav },
      );
      await controller2.initIfPermitted();
      expect(requestMIDIAccess).toHaveBeenCalledTimes(1);
      expect(controller2.getStatus()).toBe("ready");
      expect(devicesUpdates.at(-1)).toEqual(["Keystep 37"]);
      controller2.dispose();
    });

    it("handles device selection, hot-plug state changes, and permission denial", async () => {
      const port1 = createMockMidiPort("in-1", "MPK Mini");
      const port2 = createMockMidiPort("in-2", "Launchkey");
      const inputsMap = new Map<string, MidiInputPortLike>([
        [port1.id, port1],
        [port2.id, port2],
      ]);
      const access: MidiAccessLike = {
        inputs: inputsMap,
        onstatechange: null,
      };

      const noteEvents: LiveNoteEvent[] = [];
      const releasedDevices: Array<string | undefined> = [];
      const devicesUpdates: string[][] = [];

      const controller = new WebMidiController(
        {
          onNoteEvent: (event) => noteEvents.push(event),
          onStatusChange: vi.fn(),
          onDevicesChange: (devices) => devicesUpdates.push(devices.map((d) => d.id)),
          onReleaseDeviceNotes: (deviceId) => releasedDevices.push(deviceId),
        },
        { requestMIDIAccess: vi.fn().mockResolvedValue(access) },
      );

      expect(await controller.requestAccess()).toBe(true);
      expect(devicesUpdates.at(-1)).toEqual(["in-1", "in-2"]);

      // Both ports listen when selectedDeviceId === "all"
      port1.onmidimessage?.({ data: new Uint8Array([0x90, 60, 110]) });
      port2.onmidimessage?.({ data: new Uint8Array([0xb0, 1, 64]) }); // CC ignored
      port2.onmidimessage?.({ data: new Uint8Array([0x90, 67, 88]) });
      expect(noteEvents).toHaveLength(2);
      expect(noteEvents[0]).toMatchObject({ type: "noteon", midi: 60, velocity: 110, deviceId: "in-1" });
      expect(noteEvents[1]).toMatchObject({ type: "noteon", midi: 67, velocity: 88, deviceId: "in-2" });

      // Filter to port1 only
      controller.setSelectedDeviceId("in-1");
      expect(port2.onmidimessage).toBeNull();
      expect(port1.onmidimessage).not.toBeNull();

      // Hot-unplug port1 -> falls back to "all" and releases notes from port1
      port1.state = "disconnected";
      access.onstatechange?.({});
      expect(controller.getSelectedDeviceId()).toBe("all");
      expect(devicesUpdates.at(-1)).toEqual(["in-2"]);
      expect(releasedDevices).toContain("in-1");

      controller.dispose();

      // SecurityError -> denied status
      const securityErr = new Error("Blocked");
      securityErr.name = "SecurityError";
      const statuses: string[] = [];
      const deniedController = new WebMidiController(
        {
          onNoteEvent: vi.fn(),
          onStatusChange: (status) => statuses.push(status),
          onDevicesChange: vi.fn(),
        },
        { requestMIDIAccess: vi.fn().mockRejectedValue(securityErr) },
      );
      expect(await deniedController.requestAccess()).toBe(false);
      expect(deniedController.getStatus()).toBe("denied");
      expect(statuses).toContain("denied");
      deniedController.dispose();
    });
  });
});
