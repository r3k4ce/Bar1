import { Minus, Plus, RotateCcw } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { clamp } from "../music/pitch";

interface VolumeKnobProps {
  volume: number; // 0..1
  label: string; // e.g. "Volume for Warm Rhodes"
  defaultVolume?: number; // 0..1, defaults to 0.8
  onVolumeChange: (volume: number) => void; // receives 0..1
}

const MIN_PERCENT = 0;
const MAX_PERCENT = 100;
const PIXELS_PER_PERCENT = 2;
const DRAG_THRESHOLD_PX = 4;
const PAGE_STEP = 10;
const POPOVER_WIDTH = 224;
const POPOVER_HEIGHT = 104;
const VIEWPORT_MARGIN = 8;

interface DragState {
  pointerId: number;
  startPercent: number;
  startX: number;
  startY: number;
  didDrag: boolean;
}

export function VolumeKnob({
  volume,
  label,
  defaultVolume = 0.8,
  onVolumeChange,
}: VolumeKnobProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState({ top: 0, left: 0 });
  const [draftPercent, setDraftPercent] = useState<string | null>(null);
  const popoverId = useId();
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const rangeInputRef = useRef<HTMLInputElement | null>(null);
  const percent = Math.round(volume * 100);
  const defaultPercent = Math.round(defaultVolume * 100);
  const wheelStateRef = useRef({ percent, onVolumeChange });

  useLayoutEffect(() => {
    wheelStateRef.current = { percent, onVolumeChange };
  }, [percent, onVolumeChange]);

  const commitPercent = useCallback(
    (next: number) => {
      onVolumeChange(clamp(next, MIN_PERCENT, MAX_PERCENT) / 100);
    },
    [onVolumeChange],
  );

  const closePopover = useCallback((returnFocus = false) => {
    setIsOpen(false);
    setDraftPercent(null);
    if (returnFocus) {
      elementRef.current?.focus();
    }
  }, []);

  const updatePopoverPosition = useCallback(() => {
    const el = elementRef.current;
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
    rangeInputRef.current?.focus();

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
        (popoverRef.current?.contains(target) || elementRef.current?.contains(target))
      ) {
        return;
      }
      closePopover(false);
    };
    document.addEventListener("pointerdown", handleOutsidePointerDown);
    return () => document.removeEventListener("pointerdown", handleOutsidePointerDown);
  }, [isOpen, closePopover]);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) {
        return;
      }
      event.preventDefault();
      const current = wheelStateRef.current;
      const next = clamp(current.percent + (event.deltaY < 0 ? 1 : -1), MIN_PERCENT, MAX_PERCENT);
      current.onVolumeChange(next / 100);
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: event.pointerId,
      startPercent: percent,
      startX: event.clientX,
      startY: event.clientY,
      didDrag: false,
    };
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.didDrag) {
      if (Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) {
        return;
      }
      drag.didDrag = true;
      suppressClickRef.current = true;
    }
    const percentDelta = Math.round(deltaY / PIXELS_PER_PERCENT);
    commitPercent(drag.startPercent - percentDelta);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setIsOpen((prev) => {
      if (prev) {
        setDraftPercent(null);
      }
      return !prev;
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowRight") {
      event.preventDefault();
      commitPercent(percent + 1);
    } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
      event.preventDefault();
      commitPercent(percent - 1);
    } else if (event.key === "PageUp") {
      event.preventDefault();
      commitPercent(percent + PAGE_STEP);
    } else if (event.key === "PageDown") {
      event.preventDefault();
      commitPercent(percent - PAGE_STEP);
    } else if (event.key === "Home") {
      event.preventDefault();
      commitPercent(MIN_PERCENT);
    } else if (event.key === "End") {
      event.preventDefault();
      commitPercent(MAX_PERCENT);
    } else if (event.key === "Enter" || event.key === " " || event.code === "Space") {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(true);
    } else if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      closePopover(false);
    }
  };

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

  const commitDraftPercent = (raw: string | null) => {
    if (raw !== null && raw.trim() !== "") {
      const parsed = Number(raw.trim());
      if (Number.isFinite(parsed)) {
        commitPercent(Math.round(parsed));
      }
    }
    setDraftPercent(null);
  };

  const notchAngle = -135 + clamp(percent, MIN_PERCENT, MAX_PERCENT) * 2.7;

  const popover =
    isOpen && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="dialog"
            aria-label={`${label} controls`}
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
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="truncate text-[10px] font-semibold text-[#d4d4d8]">{label}</span>
              <button
                type="button"
                aria-label={`Reset ${label}`}
                title={`Reset to ${defaultPercent}%`}
                onClick={() => {
                  commitPercent(defaultPercent);
                  setDraftPercent(null);
                }}
                className="inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[4px] border border-[#32323a] bg-[#25252c] px-1.5 text-[10px] font-medium text-[#c4c4cc] transition hover:border-[#4c4c58] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)]"
              >
                <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                Reset
              </button>
            </div>

            <input
              ref={rangeInputRef}
              type="range"
              min={MIN_PERCENT}
              max={MAX_PERCENT}
              step={1}
              value={percent}
              aria-label={`${label} slider`}
              aria-valuetext={`${percent}%`}
              onChange={(event) => {
                commitPercent(Number(event.target.value));
                setDraftPercent(null);
              }}
              className="mb-2 h-1.5 w-full cursor-pointer accent-[var(--mc-orange)]"
            />

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                aria-label={`Decrease ${label}`}
                disabled={percent <= MIN_PERCENT}
                onClick={() => {
                  commitPercent(percent - 1);
                  setDraftPercent(null);
                }}
                className="inline-flex h-[24px] w-[26px] items-center justify-center rounded-[4px] border border-[#32323a] bg-[#25252c] text-[#d4d4d8] transition hover:border-[#4c4c58] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Minus className="h-3 w-3" aria-hidden="true" />
              </button>

              <div className="inline-flex flex-1 items-center justify-center gap-1">
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={`${label} percentage`}
                  value={draftPercent ?? String(percent)}
                  onFocus={(event) => {
                    setDraftPercent(String(percent));
                    event.currentTarget.select();
                  }}
                  onChange={(event) => {
                    const nextRaw = event.target.value;
                    setDraftPercent(nextRaw);
                    if (nextRaw.trim() !== "") {
                      const parsed = Number(nextRaw.trim());
                      if (Number.isFinite(parsed)) {
                        commitPercent(Math.round(parsed));
                      }
                    }
                  }}
                  onBlur={() => commitDraftPercent(draftPercent)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitDraftPercent(draftPercent);
                    }
                  }}
                  className="mc-mono h-[24px] w-14 rounded-[4px] border border-[#32323a] bg-[#121216] px-1.5 text-center text-[11px] font-medium text-[#f4f4f5] outline-none focus:border-[var(--mc-orange)]"
                />
                <span className="mc-mono text-[10px] text-[#9a9aa4]" aria-hidden="true">
                  %
                </span>
              </div>

              <button
                type="button"
                aria-label={`Increase ${label}`}
                disabled={percent >= MAX_PERCENT}
                onClick={() => {
                  commitPercent(percent + 1);
                  setDraftPercent(null);
                }}
                className="inline-flex h-[24px] w-[26px] items-center justify-center rounded-[4px] border border-[#32323a] bg-[#25252c] text-[#d4d4d8] transition hover:border-[#4c4c58] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <div
        ref={elementRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={MIN_PERCENT}
        aria-valuemax={MAX_PERCENT}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        title={`${label}: ${percent}% (double-click to reset)`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={handleClick}
        onDoubleClick={(event) => {
          event.stopPropagation();
          commitPercent(defaultPercent);
          closePopover(false);
        }}
        onKeyDown={handleKeyDown}
        className="relative h-[14px] w-[14px] shrink-0 cursor-ns-resize touch-none select-none rounded-full border border-[#232323] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)]"
        style={{
          background: "radial-gradient(circle at 35% 35%, #6e6e6e, #3a3a3a)",
        }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ transform: `rotate(${notchAngle}deg)` }}
        >
          <span className="absolute left-1/2 top-[1px] h-[4px] w-[1.5px] -translate-x-1/2 rounded-full bg-[#d8d8d8]" />
        </span>
      </div>
      {popover}
    </>
  );
}
