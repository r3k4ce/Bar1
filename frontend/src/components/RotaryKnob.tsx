import {
  useCallback,
  useId,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { getRotaryKnobAriaProps, useVerticalSlider } from "./useVerticalSlider";

const PIXELS_PER_PERCENT = 2;
const DRAG_THRESHOLD_PX = 4;
const PAGE_STEP = 10;

export interface RotaryKnobPopoverRenderProps {
  isOpen: boolean;
  popoverId: string;
  anchorRef: RefObject<HTMLDivElement | null>;
  closePopover: (returnFocus?: boolean) => void;
  commitValue: (next: number) => void;
}

export interface RotaryKnobProps {
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  label: string;
  valueText: string;
  title: string;
  size: "sm" | "md";
  notchAngle: number;
  dialBackground: string;
  dialBorderClass?: string;
  mdDialSizeClass?: string;
  mdNotchClass?: string;
  notchColorClass?: string;
  onValueChange: (next: number) => void;
  onPopoverClose?: () => void;
  renderPopover: (props: RotaryKnobPopoverRenderProps) => ReactNode;
}

export function RotaryKnob({
  value,
  min,
  max,
  defaultValue,
  label,
  valueText,
  title,
  size,
  notchAngle,
  dialBackground,
  dialBorderClass = "border-[var(--mc-knob-border)]",
  mdDialSizeClass = "h-6 w-6",
  mdNotchClass = "top-[2px] h-[6px] w-[2px]",
  notchColorClass = "bg-[#d8d8d8]",
  onValueChange,
  onPopoverClose,
  renderPopover,
}: RotaryKnobProps) {
  const [isOpen, setIsOpen] = useState(false);
  const popoverId = useId();
  const hintId = useId();

  const {
    elementRef,
    commitValue,
    consumeDragClick,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onKeyDown: onSliderKeyDown,
  } = useVerticalSlider({
    value,
    min,
    max,
    step: 1,
    pixelsPerStep: PIXELS_PER_PERCENT,
    pageStep: PAGE_STEP,
    dragThresholdPx: DRAG_THRESHOLD_PX,
    onValueChange,
  });

  const closePopover = useCallback(
    (returnFocus = false) => {
      setIsOpen(false);
      onPopoverClose?.();
      if (returnFocus) {
        elementRef.current?.focus();
      }
    },
    [elementRef, onPopoverClose],
  );

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (consumeDragClick()) {
      return;
    }
    setIsOpen((prev) => {
      if (prev) {
        onPopoverClose?.();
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

  const ariaProps = getRotaryKnobAriaProps({
    label,
    min,
    max,
    valueNow: value,
    valueText,
    isOpen,
    popoverId,
    hintId,
  });

  return (
    <>
      <div
        ref={elementRef}
        {...ariaProps}
        title={title}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={handleClick}
        onDoubleClick={(event) => {
          event.stopPropagation();
          commitValue(defaultValue);
          closePopover(false);
        }}
        onKeyDown={handleKeyDown}
        className="mc-hit-target relative inline-flex h-6 w-6 shrink-0 cursor-ns-resize touch-none select-none items-center justify-center rounded-[4px] transition hover:bg-white/[0.08] focus-visible:bg-white/[0.08] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)]"
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none relative block rounded-full border ${dialBorderClass} ${
            size === "md" ? mdDialSizeClass : "h-[14px] w-[14px]"
          }`}
          style={{
            background: dialBackground,
          }}
        >
          <span
            className="pointer-events-none absolute inset-0"
            style={{ transform: `rotate(${notchAngle}deg)` }}
          >
            <span
              className={`absolute left-1/2 -translate-x-1/2 rounded-full ${notchColorClass} ${
                size === "md" ? mdNotchClass : "top-[1px] h-[4px] w-[1.5px]"
              }`}
            />
          </span>
        </span>
      </div>
      <span id={hintId} className="sr-only">
        Press Enter or Space to open fine controls
      </span>
      {renderPopover({
        isOpen,
        popoverId,
        anchorRef: elementRef,
        closePopover,
        commitValue,
      })}
    </>
  );
}
