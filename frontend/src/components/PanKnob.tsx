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

export interface PanKnobProps {
  pan: number; // -1..1
  label: string; // e.g. "Pan for Warm Rhodes"
  size?: "sm" | "md";
  onPanChange: (pan: number) => void; // receives -1..1
}

const MIN_PAN_PERCENT = -100;
const MAX_PAN_PERCENT = 100;
const DEFAULT_PAN_PERCENT = 0;
const PIXELS_PER_PERCENT = 2;
const DRAG_THRESHOLD_PX = 4;
const PAGE_STEP = 10;
const POPOVER_WIDTH = 224;
const POPOVER_HEIGHT = 104;
const VIEWPORT_MARGIN = 8;

function formatPanShort(panPercent: number): string {
  if (panPercent === 0) {
    return "C";
  }
  return panPercent < 0 ? `L${Math.abs(panPercent)}` : `R${panPercent}`;
}

function formatPanText(panPercent: number): string {
  if (panPercent === 0) {
    return "Center";
  }
  return panPercent < 0 ? `${Math.abs(panPercent)}% Left` : `${panPercent}% Right`;
}

export function PanKnob({ pan, label, size = "md", onPanChange }: PanKnobProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState({ top: 0, left: 0 });
  const popoverId = useId();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const rangeInputRef = useRef<HTMLInputElement | null>(null);
  const panPercent = Math.round(clamp(pan, -1, 1) * 100);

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
    value: panPercent,
    min: MIN_PAN_PERCENT,
    max: MAX_PAN_PERCENT,
    step: 1,
    pixelsPerStep: PIXELS_PER_PERCENT,
    pageStep: PAGE_STEP,
    dragThresholdPx: DRAG_THRESHOLD_PX,
    onValueChange: (nextPercent) => onPanChange(nextPercent / 100),
  });

  const closePopover = useCallback(
    (returnFocus = false) => {
      setIsOpen(false);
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
    const fitsBelow = rect.bottom + 6 + POPOVER_HEIGHT <= window.innerHeight - VIEWPORT_MARGIN;
    const top = fitsBelow
      ? rect.bottom + 6
      : Math.max(VIEWPORT_MARGIN, rect.top - POPOVER_HEIGHT - 6);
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
    setIsOpen((prev) => !prev);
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

  const notchAngle = clamp(panPercent, MIN_PAN_PERCENT, MAX_PAN_PERCENT) * 1.35;
  const isCentered = panPercent === 0;
  const valueText = formatPanText(panPercent);
  const shortLabel = formatPanShort(panPercent);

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
                title="Reset to Center"
                onClick={() => commitPercent(DEFAULT_PAN_PERCENT)}
                className="inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] px-1.5 text-[10px] font-medium text-[#c4c4cc] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)]"
              >
                <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                Center
              </button>
            </div>

            <input
              ref={rangeInputRef}
              type="range"
              min={MIN_PAN_PERCENT}
              max={MAX_PAN_PERCENT}
              step={1}
              value={panPercent}
              aria-label={`${label} slider`}
              aria-valuetext={valueText}
              onDoubleClick={() => commitPercent(DEFAULT_PAN_PERCENT)}
              onChange={(event) => commitPercent(Number(event.target.value))}
              className="mb-2 h-1.5 w-full cursor-pointer accent-[var(--mc-orange)]"
            />

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                aria-label={`Pan left ${label}`}
                disabled={panPercent <= MIN_PAN_PERCENT}
                onClick={() => commitPercent(panPercent - 5)}
                className="inline-flex h-[24px] w-[26px] items-center justify-center rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] text-[#d4d4d8] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Minus className="h-3 w-3" aria-hidden="true" />
              </button>

              <span className="mc-mono flex-1 text-center text-[11px] font-semibold text-[#f4f4f5]">
                {shortLabel}
              </span>

              <button
                type="button"
                aria-label={`Pan right ${label}`}
                disabled={panPercent >= MAX_PAN_PERCENT}
                onClick={() => commitPercent(panPercent + 5)}
                className="inline-flex h-[24px] w-[26px] items-center justify-center rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] text-[#d4d4d8] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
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
        aria-valuemin={MIN_PAN_PERCENT}
        aria-valuemax={MAX_PAN_PERCENT}
        aria-valuenow={panPercent}
        aria-valuetext={valueText}
        aria-haspopup="dialog"
        aria-controls={isOpen ? popoverId : undefined}
        title={`${label}: ${valueText} (double-click to center)`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={handleClick}
        onDoubleClick={(event) => {
          event.stopPropagation();
          commitPercent(DEFAULT_PAN_PERCENT);
          closePopover(false);
        }}
        onKeyDown={handleKeyDown}
        className="mc-hit-target relative inline-flex h-6 w-6 shrink-0 cursor-ns-resize touch-none select-none items-center justify-center rounded-[4px] transition hover:bg-white/[0.08] focus-visible:bg-white/[0.08] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)]"
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none relative block rounded-full border ${
            isCentered ? "border-[#232323]" : "border-[var(--mc-orange)]/75"
          } ${size === "md" ? "h-5 w-5" : "h-[14px] w-[14px]"}`}
          style={{
            background: "radial-gradient(circle at 35% 35%, #5c5c64, #2f2f35)",
          }}
        >
          <span
            className="pointer-events-none absolute inset-0"
            style={{ transform: `rotate(${notchAngle}deg)` }}
          >
            <span
              className={`absolute left-1/2 -translate-x-1/2 rounded-full ${
                isCentered ? "bg-[#c8c8d0]" : "bg-[var(--mc-orange)]"
              } ${size === "md" ? "top-[2px] h-[5px] w-[2px]" : "top-[1px] h-[4px] w-[1.5px]"}`}
            />
          </span>
        </span>
      </div>
      {popover}
    </>
  );
}
