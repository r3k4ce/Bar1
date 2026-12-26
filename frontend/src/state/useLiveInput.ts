import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { LoopAudioEngine } from "../audio/engine";
import {
  DEFAULT_TYPING_OCTAVE,
  LiveInputService,
  type LiveNoteEvent,
  type MidiAccessStatus,
  type MidiInputDeviceInfo,
  WebMidiController,
  clampTypingOctave,
  getQwertyOctaveAction,
  isWebMidiSupported,
} from "../audio/liveInput";
import { LiveTakeRecorder, mergeRecordedTake } from "../audio/liveRecorder";
import { barsToBeats } from "../audio/scheduler";
import type { QuantizeGrid } from "../music/quantize";
import type { NoteEvent, TrackData } from "../types/music";
import { isEditableEventTarget } from "../utils/dom";

const FALLBACK_LIVE_INSTRUMENT = "acoustic_grand_piano";

export interface UseLiveInputOptions {
  activeTrack: TrackData | null;
  isPlaying: boolean;
  dialogOpen: boolean;
  quantizeGrid: QuantizeGrid;
  snapToGrid: boolean;
  engineRef: RefObject<LoopAudioEngine | null>;
  getEngine: () => Promise<LoopAudioEngine>;
  onCommitNotes: (trackId: string, notes: NoteEvent[]) => void;
}

export function useLiveInput({
  activeTrack,
  isPlaying,
  dialogOpen,
  quantizeGrid,
  snapToGrid,
  engineRef,
  getEngine,
  onCommitNotes,
}: UseLiveInputOptions) {
  const [musicalTypingEnabled, setMusicalTypingEnabled] = useState(false);
  const [keyboardDrawerOpen, setKeyboardDrawerOpen] = useState(false);
  const [typingOctave, setTypingOctave] = useState(DEFAULT_TYPING_OCTAVE);
  const [recordArmedState, setRecordArmedState] = useState(false);
  const isRecordArmed = Boolean(activeTrack) && recordArmedState;
  const [midiStatus, setMidiStatus] = useState<MidiAccessStatus>(() =>
    isWebMidiSupported() ? "idle" : "unsupported",
  );
  const [midiDevices, setMidiDevices] = useState<MidiInputDeviceInfo[]>([]);
  const [selectedMidiDeviceId, setSelectedMidiDeviceId] = useState<string>("all");
  const [activeLivePitches, setActiveLivePitches] = useState<ReadonlySet<number>>(() => new Set());
  const [recordedPreviewNotes, setRecordedPreviewNotes] = useState<NoteEvent[]>([]);

  const serviceRef = useRef<LiveInputService | null>(null);
  const recorderRef = useRef<LiveTakeRecorder | null>(null);
  const midiControllerRef = useRef<WebMidiController | null>(null);

  const getService = useCallback((): LiveInputService => {
    if (!serviceRef.current) {
      serviceRef.current = new LiveInputService();
    }
    return serviceRef.current;
  }, []);

  const getRecorder = useCallback((): LiveTakeRecorder => {
    if (!recorderRef.current) {
      recorderRef.current = new LiveTakeRecorder();
    }
    return recorderRef.current;
  }, []);

  const latestRef = useRef({
    activeTrack,
    isPlaying,
    isRecordArmed,
    dialogOpen,
    musicalTypingEnabled,
    keyboardDrawerOpen,
    typingOctave,
    quantizeGrid,
    snapToGrid,
    engineRef,
    getEngine,
    onCommitNotes,
  });

  useLayoutEffect(() => {
    latestRef.current = {
      activeTrack,
      isPlaying,
      isRecordArmed,
      dialogOpen,
      musicalTypingEnabled,
      keyboardDrawerOpen,
      typingOctave,
      quantizeGrid,
      snapToGrid,
      engineRef,
      getEngine,
      onCommitNotes,
    };
  }, [
    activeTrack,
    isPlaying,
    isRecordArmed,
    dialogOpen,
    musicalTypingEnabled,
    keyboardDrawerOpen,
    typingOctave,
    quantizeGrid,
    snapToGrid,
    engineRef,
    getEngine,
    onCommitNotes,
  ]);

  const syncHeldPitches = useCallback(() => {
    const held = getService().getHeldPitches();
    setActiveLivePitches((prev) => {
      if (prev.size === held.length && held.every((pitch) => prev.has(pitch))) {
        return prev;
      }
      return new Set(held);
    });
  }, [getService]);

  const flushRecordingTake = useCallback(
    (targetTrackOverride?: TrackData | null, beatOverride?: number) => {
      const recorder = getRecorder();
      if (!recorder.hasPendingOrCompleted()) {
        return;
      }
      const current = latestRef.current;
      const targetTrack = targetTrackOverride !== undefined ? targetTrackOverride : current.activeTrack;
      if (!targetTrack) {
        recorder.clear();
        setRecordedPreviewNotes([]);
        return;
      }
      const trackBeats = barsToBeats(targetTrack.bars);
      const endBeat = beatOverride ?? (current.engineRef.current?.getCurrentBeat() ?? 0);
      const captured = recorder.flush(endBeat, trackBeats);
      setRecordedPreviewNotes([]);
      if (captured.length > 0) {
        const merged = mergeRecordedTake(targetTrack.notes, captured);
        current.onCommitNotes(targetTrack.id, merged);
      }
    },
    [getRecorder],
  );

  const releaseAllLiveNotes = useCallback(() => {
    getService().releaseAll();
    latestRef.current.engineRef.current?.stopAllLiveNotes?.();
    setActiveLivePitches(new Set());
  }, [getService]);

  const handleBeforeStopPlayback = useCallback(() => {
    const current = latestRef.current;
    const endBeat = current.engineRef.current?.getCurrentBeat() ?? 0;
    flushRecordingTake(current.activeTrack, endBeat);
    releaseAllLiveNotes();
  }, [flushRecordingTake, releaseAllLiveNotes]);

  // Subscribe to unified LiveInputService stream (both Web MIDI and QWERTY).
  useEffect(() => {
    const service = getService();
    const unsubscribe = service.subscribe((event: LiveNoteEvent) => {
      const current = latestRef.current;
      const instrumentId = current.activeTrack?.instrument_id ?? FALLBACK_LIVE_INSTRUMENT;
      const engine = current.engineRef.current;

      syncHeldPitches();

      if (event.type === "noteon") {
        if (engine) {
          void engine.liveNoteOn?.(instrumentId, event.midi, event.velocity);
        } else {
          void current
            .getEngine()
            .then((loadedEngine) => {
              if (service.getHeldPitches().includes(event.midi)) {
                void loadedEngine.liveNoteOn?.(instrumentId, event.midi, event.velocity);
              }
            })
            .catch(() => {
              // Ignore unmount or lazy-load failures during live input
            });
        }
        if (current.isPlaying && current.isRecordArmed && current.activeTrack) {
          const recorder = getRecorder();
          recorder.noteOn(event.midi, event.velocity, engine?.getCurrentBeat() ?? 0, {
            trackBeats: barsToBeats(current.activeTrack.bars),
            snapToGrid: current.snapToGrid,
            quantizeGrid: current.quantizeGrid,
          });
        }
        return;
      }

      if (!service.getHeldPitches().includes(event.midi)) {
        engine?.liveNoteOff?.(instrumentId, event.midi);
      }
      if (current.isPlaying && current.isRecordArmed && current.activeTrack) {
        const recorder = getRecorder();
        const completed = recorder.noteOff(
          event.midi,
          engine?.getCurrentBeat() ?? 0,
          barsToBeats(current.activeTrack.bars),
        );
        if (completed) {
          setRecordedPreviewNotes(recorder.getCompletedNotes());
        }
      }
    });

    return () => {
      unsubscribe();
      service.releaseAll();
    };
  }, [getRecorder, getService, syncHeldPitches]);

  // Initialize Web MIDI controller without prompting on initial load.
  useEffect(() => {
    const service = getService();
    const controller = new WebMidiController({
      onNoteEvent: (event) => service.handleMidiEvent(event),
      onStatusChange: (status) => setMidiStatus(status),
      onDevicesChange: (devices) => {
        setMidiDevices(devices);
        setSelectedMidiDeviceId(controller.getSelectedDeviceId());
      },
      onReleaseDeviceNotes: (deviceId) => {
        service.releaseAll("midi", deviceId);
        syncHeldPitches();
      },
    });
    midiControllerRef.current = controller;
    setMidiStatus(controller.getStatus());
    void controller.initIfPermitted();

    return () => {
      controller.dispose();
      midiControllerRef.current = null;
    };
  }, [getService, syncHeldPitches]);

  const shiftTypingOctave = useCallback(
    (delta: -1 | 1) => {
      const prev = latestRef.current.typingOctave;
      const next = clampTypingOctave(prev + delta);
      if (next === prev) {
        return;
      }
      latestRef.current.typingOctave = next;
      const service = getService();
      service.releaseAll("qwerty");
      service.releaseAll("pointer");
      setTypingOctave(next);
    },
    [getService],
  );

  // QWERTY musical typing keyboard listener.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const current = latestRef.current;
      if (!current.musicalTypingEnabled || current.dialogOpen) {
        return;
      }
      if (isEditableEventTarget(event.target)) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        return;
      }

      const octaveDelta = getQwertyOctaveAction(event.code, event.key);
      if (octaveDelta !== null) {
        event.preventDefault();
        if (!event.repeat) {
          shiftTypingOctave(octaveDelta);
        }
        return;
      }

      const handled = getService().handleQwertyKeyDown(
        event.code,
        event.key,
        current.typingOctave,
        event.repeat,
      );
      if (handled) {
        event.preventDefault();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const handled = getService().handleQwertyKeyUp(event.code, event.key);
      if (handled) {
        event.preventDefault();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [getService, shiftTypingOctave]);

  // Release all held notes and flush recording on window blur or tab visibility change.
  useEffect(() => {
    const handleBlurOrHide = () => {
      const current = latestRef.current;
      if (current.isPlaying && current.isRecordArmed) {
        flushRecordingTake(current.activeTrack);
      }
      releaseAllLiveNotes();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        handleBlurOrHide();
      }
    };

    window.addEventListener("blur", handleBlurOrHide);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("blur", handleBlurOrHide);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [flushRecordingTake, releaseAllLiveNotes]);

  // Release QWERTY and pointer notes when Musical Typing is turned off or a modal opens.
  useEffect(() => {
    if (!musicalTypingEnabled) {
      getService().releaseAll("qwerty");
      getService().releaseAll("pointer");
      latestRef.current.engineRef.current?.stopAllLiveNotes?.();
    }
  }, [getService, musicalTypingEnabled]);

  useEffect(() => {
    if (dialogOpen) {
      getService().releaseAll();
      latestRef.current.engineRef.current?.stopAllLiveNotes?.();
    }
  }, [dialogOpen, getService]);

  // Flush any in-progress recording and release held notes when switching active tracks or instruments.
  const prevTrackRef = useRef<TrackData | null>(activeTrack);
  useEffect(() => {
    const prevTrack = prevTrackRef.current;
    prevTrackRef.current = activeTrack;
    if (
      prevTrack &&
      (prevTrack.id !== activeTrack?.id || prevTrack.instrument_id !== activeTrack?.instrument_id)
    ) {
      flushRecordingTake(prevTrack);
      getService().releaseAll();
      latestRef.current.engineRef.current?.stopAllLiveNotes?.();
    }
  }, [activeTrack, flushRecordingTake, getService]);

  // Flush recording take when stopping playback or disarming record.
  const prevRecordingRef = useRef(false);
  const isRecording = isPlaying && isRecordArmed && Boolean(activeTrack);
  useEffect(() => {
    if (prevRecordingRef.current && !isRecording) {
      flushRecordingTake(activeTrack);
    }
    prevRecordingRef.current = isRecording;
  }, [activeTrack, flushRecordingTake, isRecording]);

  const releasePointerNotes = useCallback(() => {
    getService().releaseAll("pointer");
  }, [getService]);

  const handlePointerNoteOn = useCallback(
    (pointerId: string | number, midi: number, velocity?: number) => {
      if (latestRef.current.dialogOpen) {
        return;
      }
      getService().handlePointerNoteOn(pointerId, midi, velocity);
    },
    [getService],
  );

  const handlePointerNoteOff = useCallback(
    (pointerId: string | number) => {
      getService().handlePointerNoteOff(pointerId);
    },
    [getService],
  );

  const toggleMusicalTyping = useCallback(() => {
    const next = !latestRef.current.musicalTypingEnabled;
    latestRef.current.musicalTypingEnabled = next;
    latestRef.current.keyboardDrawerOpen = next;
    setMusicalTypingEnabled(next);
    setKeyboardDrawerOpen(next);
    if (!next) {
      getService().releaseAll("pointer");
    }
  }, [getService]);

  const closeKeyboardDrawer = useCallback(() => {
    latestRef.current.keyboardDrawerOpen = false;
    setKeyboardDrawerOpen(false);
    getService().releaseAll("pointer");
  }, [getService]);

  const toggleKeyboardDrawer = useCallback(() => {
    const next = !latestRef.current.keyboardDrawerOpen;
    latestRef.current.keyboardDrawerOpen = next;
    setKeyboardDrawerOpen(next);
    if (!next) {
      getService().releaseAll("pointer");
    }
  }, [getService]);

  const toggleRecordArm = useCallback(() => {
    if (!latestRef.current.activeTrack) {
      return;
    }
    setRecordArmedState((prev) => !prev);
  }, []);

  const enableMidi = useCallback(async () => {
    const controller = midiControllerRef.current;
    if (!controller) {
      return false;
    }
    return controller.requestAccess();
  }, []);

  const selectMidiDevice = useCallback((deviceId: string) => {
    setSelectedMidiDeviceId(deviceId);
    midiControllerRef.current?.setSelectedDeviceId(deviceId);
  }, []);

  return {
    musicalTypingEnabled,
    keyboardDrawerOpen,
    typingOctave,
    isRecordArmed,
    isRecording,
    midiStatus,
    midiDevices,
    selectedMidiDeviceId,
    activeLivePitches,
    recordedPreviewNotes,
    toggleMusicalTyping,
    closeKeyboardDrawer,
    toggleKeyboardDrawer,
    shiftTypingOctave,
    toggleRecordArm,
    enableMidi,
    selectMidiDevice,
    handlePointerNoteOn,
    handlePointerNoteOff,
    releasePointerNotes,
    releaseAllLiveNotes,
    handleBeforeStopPlayback,
  };
}
