import { Minus, Plus, RotateCcw } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { clamp } from "../music/pitch";
import { useVerticalSlider } from "./useVerticalSlider";

interface VolumeKnobProps {
  volume: number; // 0..1
  label: string; // e.g. "Volume for Warm Rhodes"
  defaultVolume?: number; // 0..1, defaults to 0.8
  size?: "sm" | "md";
  onVolumeChange: (volume: number) => void; // receives 0..1
}

const MIN_PERCENT = 0;
const MAX_PERCENT = 100;
const PIXELS_PER_PERCENT = 2;
const DRAG_THRESHOLD_PX = 4;
const PAGE_STEP = 10;
const POPOVER_WIDTH = 224;
const POPOVER_HEIGHT = 126;
const VIEWPORT_MARGIN = 8;

export function VolumeKnob({
  volume,
  label,
  defaultVolume = 0.8,
  size = "sm",
  onVolumeChange,
}: VolumeKnobProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState({ top: 0, left: 0 });
  const [draftPercent, setDraftPercent] = useState<string | null>(null);
  const popoverId = useId();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const rangeInputRef = useRef<HTMLInputElement | null>(null);
  const percent = Math.round(volume * 100);
  const defaultPercent = Math.round(defaultVolume * 100);

  const {
    elementRef,
    commitValue: commitPercent,
    consumeDragClick,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onKeyDown: onSliderKeyDown,
  } = useVerticalSlider({
    value: percent,
    min: MIN_PERCENT,
    max: MAX_PERCENT,
    step: 1,
    pixelsPerStep: PIXELS_PER_PERCENT,
    pageStep: PAGE_STEP,
    dragThresholdPx: DRAG_THRESHOLD_PX,
    onValueChange: (nextPercent) => onVolumeChange(nextPercent / 100),
  });

  const closePopover = useCallback(
    (returnFocus = false) => {
      setIsOpen(false);
      setDraftPercent(null);
      if (returnFocus) {
        elementRef.current?.focus();
      }
    },
    [elementRef],
  );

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
    const measuredHeight = popoverRef.current?.getBoundingClientRect().height ?? 0;
    const popoverHeight = measuredHeight > 0 ? measuredHeight : POPOVER_HEIGHT;
    const fitsBelow = rect.bottom + 6 + popoverHeight <= window.innerHeight - VIEWPORT_MARGIN;
    const top = fitsBelow
      ? rect.bottom + 6
      : Math.max(VIEWPORT_MARGIN, rect.top - popoverHeight - 6);
    setPopoverPos({ top, left });
  }, [elementRef]);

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
  }, [isOpen, closePopover, elementRef]);

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (consumeDragClick()) {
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
    if (event.key === "Enter" || event.key === " " || event.code === "Space") {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(true);
    } else if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      closePopover(false);
    } else {
      onSliderKeyDown(event);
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
                className="mc-hit-target inline-flex min-h-6 shrink-0 items-center gap-1 rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] px-1.5 text-[10px] font-medium text-[#c4c4cc] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)]"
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
              className="mc-hit-target mb-2 block h-6 w-full cursor-pointer accent-[var(--mc-orange)]"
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
                className="mc-hit-target inline-flex h-6 w-[26px] items-center justify-center rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] text-[#d4d4d8] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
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
                  className="mc-mono mc-focus-ring h-[24px] w-14 rounded-[4px] border border-[var(--mc-control-border)] bg-[#121216] px-1.5 text-center text-[11px] font-medium text-[#f4f4f5] focus-visible:border-[var(--mc-control-border-focus)]"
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
                className="mc-hit-target inline-flex h-6 w-[26px] items-center justify-center rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] text-[#d4d4d8] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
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
        aria-controls={isOpen ? popoverId : undefined}
        title={`${label}: ${percent}% (double-click to reset)`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={handleClick}
        onDoubleClick={(event) => {
          event.stopPropagation();
          commitPercent(defaultPercent);
          closePopover(false);
        }}
        onKeyDown={handleKeyDown}
        className="mc-hit-target relative inline-flex h-6 w-6 shrink-0 cursor-ns-resize touch-none select-none items-center justify-center rounded-[4px] transition hover:bg-white/[0.08] focus-visible:bg-white/[0.08] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)]"
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none relative block rounded-full border border-[#232323] ${
            size === "md" ? "h-6 w-6" : "h-[14px] w-[14px]"
          }`}
          style={{
            background: "radial-gradient(circle at 35% 35%, #6e6e6e, #3a3a3a)",
          }}
        >
          <span
            className="pointer-events-none absolute inset-0"
            style={{ transform: `rotate(${notchAngle}deg)` }}
          >
            <span
              className={`absolute left-1/2 -translate-x-1/2 rounded-full bg-[#d8d8d8] ${
                size === "md" ? "top-[2px] h-[6px] w-[2px]" : "top-[1px] h-[4px] w-[1.5px]"
              }`}
            />
          </span>
        </span>
      </div>
      {popover}
    </>
  );
}
