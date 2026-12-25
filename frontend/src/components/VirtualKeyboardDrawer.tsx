import { ChevronDown, Circle, Keyboard } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import {
  MAX_TYPING_OCTAVE,
  MIN_TYPING_OCTAVE,
  QWERTY_KEY_MAPPINGS,
  clampTypingOctave,
  type QwertyKeyMapping,
} from "../audio/liveInput";
import { midiToPitch } from "../music/pitch";
import { IconButton } from "./IconButton";

export interface VirtualKeyboardDrawerProps {
  typingOctave: number;
  activeLivePitches: ReadonlySet<number>;
  targetTrackName: string | null;
  targetInstrumentLabel?: string | null;
  isRecordArmed?: boolean;
  isRecording?: boolean;
  onShiftTypingOctave: (delta: -1 | 1) => void;
  onNoteOn: (pointerId: string | number, midi: number, velocity?: number) => void;
  onNoteOff: (pointerId: string | number) => void;
  onReleasePointerNotes: () => void;
  onCollapse: () => void;
}

interface PositionedPianoKey {
  mapping: QwertyKeyMapping;
  midi: number;
  isValidMidi: boolean;
  pitchLabel: string;
  isOctaveRoot: boolean;
  /** Number of white keys strictly to the left of this black key (used for horizontal placement). */
  whiteBoundaryIndex: number;
}

const WHITE_KEY_COUNT = QWERTY_KEY_MAPPINGS.filter((entry) => !entry.isBlack).length;

export function VirtualKeyboardDrawer({
  typingOctave,
  activeLivePitches,
  targetTrackName,
  targetInstrumentLabel,
  isRecordArmed = false,
  isRecording = false,
  onShiftTypingOctave,
  onNoteOn,
  onNoteOff,
  onReleasePointerNotes,
  onCollapse,
}: VirtualKeyboardDrawerProps) {
  const clampedOctave = clampTypingOctave(typingOctave);
  const baseMidi = (clampedOctave + 1) * 12;

  const activePointersRef = useRef<Map<number, number>>(new Map());
  const callbacksRef = useRef({ onNoteOn, onNoteOff, onReleasePointerNotes });
  useEffect(() => {
    callbacksRef.current = { onNoteOn, onNoteOff, onReleasePointerNotes };
  }, [onNoteOn, onNoteOff, onReleasePointerNotes]);

  const { whiteKeys, blackKeys } = useMemo(() => {
    const whites: PositionedPianoKey[] = [];
    const blacks: PositionedPianoKey[] = [];
    let whiteCountSoFar = 0;

    for (const mapping of QWERTY_KEY_MAPPINGS) {
      const midi = baseMidi + mapping.semitoneOffset;
      const isValidMidi = midi >= 0 && midi <= 127;
      const pitchLabel = isValidMidi ? midiToPitch(midi) : "Out of range";
      const keyEntry: PositionedPianoKey = {
        mapping,
        midi,
        isValidMidi,
        pitchLabel,
        isOctaveRoot: isValidMidi && midi % 12 === 0,
        whiteBoundaryIndex: whiteCountSoFar,
      };
      if (mapping.isBlack) {
        blacks.push(keyEntry);
      } else {
        whites.push(keyEntry);
        whiteCountSoFar += 1;
      }
    }

    return { whiteKeys: whites, blackKeys: blacks };
  }, [baseMidi]);

  const triggerKeyDown = (pointerId: number, midi: number) => {
    if (activePointersRef.current.get(pointerId) === midi) {
      return;
    }
    activePointersRef.current.set(pointerId, midi);
    callbacksRef.current.onNoteOn(pointerId, midi);
  };

  const releasePointer = (pointerId: number) => {
    if (!activePointersRef.current.has(pointerId)) {
      return;
    }
    activePointersRef.current.delete(pointerId);
    callbacksRef.current.onNoteOff(pointerId);
  };

  useEffect(() => {
    const activePointers = activePointersRef.current;

    const handleWindowPointerUp = (event: PointerEvent) => {
      if (!activePointers.has(event.pointerId)) {
        return;
      }
      activePointers.delete(event.pointerId);
      callbacksRef.current.onNoteOff(event.pointerId);
    };

    const handleWindowBlur = () => {
      if (activePointers.size === 0) {
        return;
      }
      activePointers.clear();
      callbacksRef.current.onReleasePointerNotes();
    };

    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerUp);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerUp);
      window.removeEventListener("blur", handleWindowBlur);
      activePointers.clear();
      callbacksRef.current.onReleasePointerNotes();
    };
  }, []);

  const targetDisplay = targetTrackName
    ? targetInstrumentLabel && targetInstrumentLabel !== targetTrackName
      ? `${targetTrackName} · ${targetInstrumentLabel}`
      : targetTrackName
    : targetInstrumentLabel || "Acoustic Grand Piano";

  const whiteWidthPercent = 100 / WHITE_KEY_COUNT;
  const blackWidthPercent = whiteWidthPercent * 0.62;

  return (
    <section
      aria-label="Virtual Keyboard"
      data-testid="virtual-keyboard-drawer"
      className="shrink-0 select-none border-t border-[var(--mc-header-border)] bg-[var(--mc-header-top)] px-2.5 pb-1.5 pt-1"
    >
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-[var(--mc-text-primary)]">
            <Keyboard className="h-3.5 w-3.5 text-[var(--mc-orange)]" aria-hidden="true" />
            <span>Virtual Keyboard</span>
          </span>
          <span
            data-testid="virtual-keyboard-target"
            title={`Playing target: ${targetDisplay}`}
            className="truncate rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-surface-well)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--mc-text-secondary)]"
          >
            {targetDisplay}
          </span>
          {(isRecordArmed || isRecording) && (
            <span
              data-testid="virtual-keyboard-rec-badge"
              className={`inline-flex shrink-0 items-center gap-1 rounded-[var(--mc-radius-compact)] border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.04em] ${
                isRecording
                  ? "border-[var(--mc-danger-border)] bg-[var(--mc-danger-bg)]/80 text-[var(--mc-danger-text)]"
                  : "border-rose-500/40 bg-rose-500/15 text-rose-200"
              }`}
            >
              <Circle
                className={`h-2 w-2 fill-current ${isRecording ? "animate-pulse" : ""}`}
                aria-hidden="true"
              />
              {isRecording ? "Recording" : "Armed"}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div
            role="group"
            aria-label="Virtual keyboard octave"
            className="inline-flex min-h-6 items-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-surface-well)] px-0.5 text-[10px]"
          >
            <IconButton
              aria-label="Virtual keyboard octave down"
              title="Shift octave down (Z)"
              disabled={clampedOctave <= MIN_TYPING_OCTAVE}
              onClick={() => onShiftTypingOctave(-1)}
              className="text-[var(--mc-text-muted)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
            >
              -
            </IconButton>
            <span
              data-testid="virtual-keyboard-octave"
              className="mc-mono px-1.5 text-[10px] font-semibold text-[#e8c47a]"
            >
              C{clampedOctave}
            </span>
            <IconButton
              aria-label="Virtual keyboard octave up"
              title="Shift octave up (X)"
              disabled={clampedOctave >= MAX_TYPING_OCTAVE}
              onClick={() => onShiftTypingOctave(1)}
              className="text-[var(--mc-text-muted)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
            >
              +
            </IconButton>
          </div>

          <button
            type="button"
            onClick={onCollapse}
            aria-label="Hide virtual keyboard"
            title="Hide virtual keyboard (musical typing stays active)"
            className="mc-hit-target inline-flex h-6 items-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg)] px-2 text-[10px] font-medium text-[var(--mc-text-secondary)] transition hover:border-[var(--mc-border-strong)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
          >
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
            <span>Hide</span>
          </button>
        </div>
      </div>

      <div
        role="group"
        aria-label="Virtual piano keyboard"
        data-testid="virtual-keyboard-strip"
        style={{ touchAction: "none" }}
        onPointerMove={(event) => {
          if (!activePointersRef.current.has(event.pointerId)) {
            return;
          }
          if (typeof document.elementFromPoint !== "function") {
            return;
          }
          const hit = document.elementFromPoint(event.clientX, event.clientY);
          const keyEl = hit?.closest<HTMLElement>("[data-piano-key-midi]");
          if (!keyEl) {
            releasePointer(event.pointerId);
            return;
          }
          const rawMidi = keyEl.dataset.pianoKeyMidi;
          if (rawMidi === undefined) {
            releasePointer(event.pointerId);
            return;
          }
          const nextMidi = Number(rawMidi);
          if (Number.isFinite(nextMidi)) {
            triggerKeyDown(event.pointerId, nextMidi);
          }
        }}
        onPointerLeave={(event) => {
          if (activePointersRef.current.has(event.pointerId)) {
            releasePointer(event.pointerId);
          }
        }}
        onPointerUp={(event) => {
          releasePointer(event.pointerId);
        }}
        onPointerCancel={(event) => {
          releasePointer(event.pointerId);
        }}
        className="relative flex h-[86px] w-full touch-none select-none overflow-hidden rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-surface-well)]"
      >
        {whiteKeys.map((keyItem) => {
          const isActive = keyItem.isValidMidi && activeLivePitches.has(keyItem.midi);
          return (
            <button
              key={keyItem.mapping.code}
              type="button"
              tabIndex={-1}
              disabled={!keyItem.isValidMidi}
              aria-label={
                keyItem.isValidMidi
                  ? `${keyItem.pitchLabel} (key ${keyItem.mapping.label})`
                  : `Out of range (key ${keyItem.mapping.label})`
              }
              aria-pressed={isActive}
              data-piano-key-midi={keyItem.isValidMidi ? keyItem.midi : undefined}
              data-qwerty-key={keyItem.mapping.label}
              data-key-type="white"
              data-live-active={isActive ? "true" : "false"}
              onPointerDown={(event) => {
                if (event.pointerType === "mouse" && event.button !== 0) {
                  return;
                }
                event.preventDefault();
                if (!keyItem.isValidMidi) {
                  return;
                }
                triggerKeyDown(event.pointerId, keyItem.midi);
              }}
              onPointerEnter={(event) => {
                if (!keyItem.isValidMidi) {
                  return;
                }
                if (activePointersRef.current.has(event.pointerId)) {
                  triggerKeyDown(event.pointerId, keyItem.midi);
                }
              }}
              className={`relative z-0 flex h-full flex-1 flex-col items-center justify-end border-r border-[#b5b5c0]/70 pb-1.5 transition-colors last:border-r-0 ${
                !keyItem.isValidMidi
                  ? "cursor-not-allowed bg-[#2a2a32] text-[#6b6b76]"
                  : isActive
                    ? "bg-[var(--mc-orange)] text-[#141418] shadow-[inset_0_-3px_0_rgba(0,0,0,0.22)]"
                    : "bg-[#e5e5ec] text-[#18181e] hover:bg-[#f2f2f7]"
              }`}
            >
              {keyItem.isOctaveRoot && (
                <span
                  data-testid={`octave-root-${keyItem.pitchLabel}`}
                  className={`mc-mono mb-0.5 text-[9px] font-bold leading-none ${
                    isActive ? "text-[#141418]" : "text-[#52525b]"
                  }`}
                >
                  {keyItem.pitchLabel}
                </span>
              )}
              <span
                className={`mc-mono inline-flex min-w-[18px] items-center justify-center rounded-[3px] border px-1 py-0.5 text-[10px] font-bold leading-none ${
                  !keyItem.isValidMidi
                    ? "border-[#3f3f49] bg-[#1e1e24] text-[#6b6b76]"
                    : isActive
                      ? "border-[#141418]/30 bg-[#141418]/15 text-[#141418]"
                      : "border-[#a1a1aa]/70 bg-white/80 text-[#18181e]"
                }`}
              >
                {keyItem.mapping.label}
              </span>
            </button>
          );
        })}

        {blackKeys.map((keyItem) => {
          const isActive = keyItem.isValidMidi && activeLivePitches.has(keyItem.midi);
          const leftPercent =
            keyItem.whiteBoundaryIndex * whiteWidthPercent - blackWidthPercent / 2;
          return (
            <button
              key={keyItem.mapping.code}
              type="button"
              tabIndex={-1}
              disabled={!keyItem.isValidMidi}
              aria-label={
                keyItem.isValidMidi
                  ? `${keyItem.pitchLabel} (key ${keyItem.mapping.label})`
                  : `Out of range (key ${keyItem.mapping.label})`
              }
              aria-pressed={isActive}
              data-piano-key-midi={keyItem.isValidMidi ? keyItem.midi : undefined}
              data-qwerty-key={keyItem.mapping.label}
              data-key-type="black"
              data-live-active={isActive ? "true" : "false"}
              style={{
                left: `${leftPercent}%`,
                width: `${blackWidthPercent}%`,
              }}
              onPointerDown={(event) => {
                if (event.pointerType === "mouse" && event.button !== 0) {
                  return;
                }
                event.preventDefault();
                if (!keyItem.isValidMidi) {
                  return;
                }
                triggerKeyDown(event.pointerId, keyItem.midi);
              }}
              onPointerEnter={(event) => {
                if (!keyItem.isValidMidi) {
                  return;
                }
                if (activePointersRef.current.has(event.pointerId)) {
                  triggerKeyDown(event.pointerId, keyItem.midi);
                }
              }}
              className={`absolute top-0 z-10 flex h-[56%] flex-col items-center justify-end rounded-b-[4px] border border-t-0 pb-1.5 transition-colors ${
                !keyItem.isValidMidi
                  ? "cursor-not-allowed border-[#1e1e24] bg-[#1a1a20] text-[#52525b]"
                  : isActive
                    ? "border-[var(--mc-orange-border)] bg-[var(--mc-orange)] text-[#141418] shadow-[0_0_10px_rgba(255,158,44,0.45)]"
                    : "border-[#09090b] bg-[#191920] text-[#e4e4e7] shadow-[0_3px_6px_rgba(0,0,0,0.55)] hover:bg-[#262630]"
              }`}
            >
              <span
                className={`mc-mono inline-flex min-w-[16px] items-center justify-center rounded-[3px] border px-0.5 py-0.5 text-[9.5px] font-bold leading-none ${
                  !keyItem.isValidMidi
                    ? "border-[#2c2c34] bg-[#141418] text-[#52525b]"
                    : isActive
                      ? "border-[#141418]/30 bg-[#141418]/15 text-[#141418]"
                      : "border-[#3a3a46] bg-[#25252e] text-[#f4f4f5]"
                }`}
              >
                {keyItem.mapping.label}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
