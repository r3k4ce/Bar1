import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { clamp } from "../music/pitch";

export interface UseVerticalSliderOptions {
  value: number;
  min: number;
  max: number;
  step: number;
  pixelsPerStep: number;
  pageStep?: number;
  dragThresholdPx?: number;
  disabled?: boolean;
  onValueChange: (value: number) => void;
}

export interface UseVerticalSliderResult<T extends HTMLElement = HTMLDivElement> {
  elementRef: RefObject<T | null>;
  commitValue: (next: number) => void;
  consumeDragClick: () => boolean;
  onPointerDown: (event: PointerEvent<T>) => void;
  onPointerMove: (event: PointerEvent<T>) => void;
  onPointerUp: (event: PointerEvent<T>) => void;
  onPointerCancel: (event: PointerEvent<T>) => void;
  onKeyDown: (event: KeyboardEvent<T>) => void;
}

export interface RotaryKnobAriaOptions {
  label: string;
  min: number;
  max: number;
  valueNow: number;
  valueText: string;
  isOpen: boolean;
  popoverId: string;
  hintId: string;
}

export interface RotaryKnobAriaProps {
  role: "slider";
  tabIndex: 0;
  "aria-label": string;
  "aria-valuemin": number;
  "aria-valuemax": number;
  "aria-valuenow": number;
  "aria-valuetext": string;
  "aria-controls": string | undefined;
  "aria-keyshortcuts": "Enter Space";
  "aria-describedby": string;
}

/**
 * Shared WAI-ARIA 1.2 slider attributes for rotary mixer knobs (WCAG 2.2 SC 4.1.2).
 * Intentionally omits `aria-haspopup` and `aria-expanded`, which are disallowed on
 * `role="slider"`, and exposes the precision-dialog shortcut via `aria-keyshortcuts`
 * and a visually hidden `aria-describedby` hint.
 */
export function getRotaryKnobAriaProps({
  label,
  min,
  max,
  valueNow,
  valueText,
  isOpen,
  popoverId,
  hintId,
}: RotaryKnobAriaOptions): RotaryKnobAriaProps {
  return {
    role: "slider",
    tabIndex: 0,
    "aria-label": label,
    "aria-valuemin": min,
    "aria-valuemax": max,
    "aria-valuenow": valueNow,
    "aria-valuetext": valueText,
    "aria-controls": isOpen ? popoverId : undefined,
    "aria-keyshortcuts": "Enter Space",
    "aria-describedby": hintId,
  };
}

interface DragState {
  pointerId: number;
  startValue: number;
  startX: number;
  startY: number;
  didDrag: boolean;
}

export function useVerticalSlider<T extends HTMLElement = HTMLDivElement>({
  value,
  min,
  max,
  step,
  pixelsPerStep,
  pageStep = step * 10,
  dragThresholdPx = 0,
  disabled = false,
  onValueChange,
}: UseVerticalSliderOptions): UseVerticalSliderResult<T> {
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const elementRef = useRef<T | null>(null);
  const lastCommittedValueRef = useRef(value);
  const wheelStateRef = useRef({ value, min, max, step, onValueChange });

  useLayoutEffect(() => {
    lastCommittedValueRef.current = value;
    wheelStateRef.current = { value, min, max, step, onValueChange };
  }, [value, min, max, step, onValueChange]);

  const commitValue = (next: number) => {
    const clamped = clamp(next, min, max);
    if (clamped === lastCommittedValueRef.current) {
      return;
    }
    lastCommittedValueRef.current = clamped;
    onValueChange(clamped);
  };

  const consumeDragClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (disabled) {
      dragRef.current = null;
      return;
    }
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
      const next = clamp(current.value + (event.deltaY < 0 ? current.step : -current.step), current.min, current.max);
      if (next === lastCommittedValueRef.current) {
        return;
      }
      lastCommittedValueRef.current = next;
      current.onValueChange(next);
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [disabled]);

  const onPointerDown = (event: PointerEvent<T>) => {
    if (disabled || event.button !== 0) {
      return;
    }
    suppressClickRef.current = false;
    lastCommittedValueRef.current = value;
    dragRef.current = {
      pointerId: event.pointerId,
      startValue: value,
      startX: event.clientX,
      startY: event.clientY,
      didDrag: dragThresholdPx <= 0,
    };
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const onPointerMove = (event: PointerEvent<T>) => {
    if (disabled) {
      dragRef.current = null;
      return;
    }
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.didDrag) {
      if (Math.hypot(deltaX, deltaY) < dragThresholdPx) {
        return;
      }
      drag.didDrag = true;
      suppressClickRef.current = true;
    }
    const steps = Math.round(deltaY / pixelsPerStep);
    commitValue(drag.startValue - steps * step);
  };

  const endDrag = (event: PointerEvent<T>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const onKeyDown = (event: KeyboardEvent<T>) => {
    if (disabled) {
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowRight") {
      event.preventDefault();
      commitValue(value + step);
    } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
      event.preventDefault();
      commitValue(value - step);
    } else if (event.key === "PageUp") {
      event.preventDefault();
      commitValue(value + pageStep);
    } else if (event.key === "PageDown") {
      event.preventDefault();
      commitValue(value - pageStep);
    } else if (event.key === "Home") {
      event.preventDefault();
      commitValue(min);
    } else if (event.key === "End") {
      event.preventDefault();
      commitValue(max);
    }
  };

  return {
    elementRef,
    commitValue,
    consumeDragClick,
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onKeyDown,
  };
}
