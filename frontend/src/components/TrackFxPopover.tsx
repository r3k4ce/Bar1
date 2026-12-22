import { RotateCcw } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { clamp } from "../music/pitch";

export interface TrackFxPopoverProps {
  trackName: string;
  reverbSend: number; // 0..1
  eqLowDb: number; // -12..12
  eqHighDb: number; // -12..12
  onReverbSendChange: (value: number) => void;
  onEqLowChange: (db: number) => void;
  onEqHighChange: (db: number) => void;
}

const POPOVER_WIDTH = 236;
const POPOVER_HEIGHT = 178;
const VIEWPORT_MARGIN = 8;

function formatDb(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  if (Math.abs(rounded) < 0.05) {
    return "0 dB";
  }
  const sign = rounded > 0 ? "+" : "";
  return Number.isInteger(rounded) ? `${sign}${rounded} dB` : `${sign}${rounded.toFixed(1)} dB`;
}

export function TrackFxPopover({
  trackName,
  reverbSend,
  eqLowDb,
  eqHighDb,
  onReverbSendChange,
  onEqLowChange,
  onEqHighChange,
}: TrackFxPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState({ top: 0, left: 0 });
  const popoverId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  const reverbPercent = Math.round(clamp(reverbSend, 0, 1) * 100);
  const clampedLow = clamp(eqLowDb, -12, 12);
  const clampedHigh = clamp(eqHighDb, -12, 12);
  const hasActiveFx =
    reverbPercent > 0 || Math.abs(clampedLow) >= 0.05 || Math.abs(clampedHigh) >= 0.05;

  const closePopover = useCallback((returnFocus = false) => {
    setIsOpen(false);
    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const updatePopoverPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN);
    const left = clamp(
      rect.left + rect.width / 2 - POPOVER_WIDTH / 2,
      VIEWPORT_MARGIN,
      maxLeft,
    );
    const fitsBelow = rect.bottom + 6 + POPOVER_HEIGHT <= window.innerHeight - VIEWPORT_MARGIN;
    const top = fitsBelow
      ? rect.bottom + 6
      : Math.max(VIEWPORT_MARGIN, rect.top - POPOVER_HEIGHT - 6);
    setPopoverPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    updatePopoverPosition();
    firstInputRef.current?.focus();

    const handleReposition = () => updatePopoverPosition();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [isOpen, updatePopoverPosition]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleOutsidePointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (popoverRef.current?.contains(target) || triggerRef.current?.contains(target))
      ) {
        return;
      }
      closePopover(false);
    };
    document.addEventListener("pointerdown", handleOutsidePointerDown);
    return () => document.removeEventListener("pointerdown", handleOutsidePointerDown);
  }, [isOpen, closePopover]);

  const handlePopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePopover(true);
      return;
    }
    if (event.key === "Tab" && popoverRef.current) {
      const focusables = Array.from(
        popoverRef.current.querySelectorAll<HTMLElement>(
          'input:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const handleResetAll = () => {
    onReverbSendChange(0);
    onEqLowChange(0);
    onEqHighChange(0);
  };

  const popover =
    isOpen && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="dialog"
            aria-label={`FX controls for ${trackName}`}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handlePopoverKeyDown}
            style={{
              position: "fixed",
              top: `${popoverPos.top}px`,
              left: `${popoverPos.left}px`,
              width: `${POPOVER_WIDTH}px`,
            }}
            className="z-50 rounded-[7px] border border-[#3a3a42] bg-[#1c1c21] p-2.5 text-[#e4e4e7] shadow-xl"
          >
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="truncate text-[10px] font-semibold text-[#d4d4d8]">
                FX · {trackName}
              </span>
              <button
                type="button"
                aria-label={`Reset FX for ${trackName}`}
                title="Reset reverb and EQ to neutral"
                disabled={!hasActiveFx}
                onClick={handleResetAll}
                className="inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] px-1.5 text-[10px] font-medium text-[#c4c4cc] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                Reset
              </button>
            </div>

            <div className="flex flex-col gap-2.5">
              <div>
                <div className="mb-1 flex items-center justify-between text-[10px]">
                  <span className="font-medium text-[#b8b8c2]">Reverb Send</span>
                  <span className="mc-mono text-[#e4e4e7]">{reverbPercent}%</span>
                </div>
                <input
                  ref={firstInputRef}
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={reverbPercent}
                  aria-label={`Reverb send for ${trackName}`}
                  aria-valuetext={`${reverbPercent}%`}
                  title="Double-click to reset reverb send to 0%"
                  onDoubleClick={() => onReverbSendChange(0)}
                  onChange={(event) => onReverbSendChange(Number(event.target.value) / 100)}
                  className="h-1.5 w-full cursor-pointer accent-[var(--mc-orange)]"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-[10px]">
                  <span className="font-medium text-[#b8b8c2]">Low EQ (250 Hz)</span>
                  <span className="mc-mono text-[#e4e4e7]">{formatDb(clampedLow)}</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={clampedLow}
                  aria-label={`Low EQ for ${trackName}`}
                  aria-valuetext={formatDb(clampedLow)}
                  title="Double-click to reset Low EQ to 0 dB"
                  onDoubleClick={() => onEqLowChange(0)}
                  onChange={(event) => onEqLowChange(Number(event.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-[var(--mc-orange)]"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-[10px]">
                  <span className="font-medium text-[#b8b8c2]">High EQ (4 kHz)</span>
                  <span className="mc-mono text-[#e4e4e7]">{formatDb(clampedHigh)}</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={clampedHigh}
                  aria-label={`High EQ for ${trackName}`}
                  aria-valuetext={formatDb(clampedHigh)}
                  title="Double-click to reset High EQ to 0 dB"
                  onDoubleClick={() => onEqHighChange(0)}
                  onChange={(event) => onEqHighChange(Number(event.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-[var(--mc-orange)]"
                />
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`FX for ${trackName}`}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-controls={isOpen ? popoverId : undefined}
        title={
          hasActiveFx
            ? `Channel FX active (Reverb ${reverbPercent}%, Low ${formatDb(clampedLow)}, High ${formatDb(clampedHigh)})`
            : `Open FX for ${trackName}`
        }
        onClick={(event) => {
          event.stopPropagation();
          setIsOpen((prev) => !prev);
        }}
        className={`mc-hit-target mc-mono inline-flex h-[18px] shrink-0 items-center justify-center rounded-[var(--mc-radius-compact)] border px-1 text-[0.5625rem] font-bold leading-none transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] ${
          isOpen || hasActiveFx
            ? "border-[var(--mc-orange)]/75 bg-[#2c251d] text-[var(--mc-orange)]"
            : "border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] text-[var(--mc-text-secondary)] hover:border-[var(--mc-border-strong)] hover:text-[var(--mc-text-primary)]"
        }`}
      >
        FX
      </button>
      {popover}
    </>
  );
}
