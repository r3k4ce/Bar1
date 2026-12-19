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
  disabled?: boolean;
  onValueChange: (value: number) => void;
}

export interface UseVerticalSliderResult<T extends HTMLElement = HTMLDivElement> {
  elementRef: RefObject<T | null>;
  commitValue: (next: number) => void;
  onPointerDown: (event: PointerEvent<T>) => void;
  onPointerMove: (event: PointerEvent<T>) => void;
  onPointerUp: (event: PointerEvent<T>) => void;
  onPointerCancel: (event: PointerEvent<T>) => void;
  onKeyDown: (event: KeyboardEvent<T>) => void;
}

interface DragState {
  pointerId: number;
  startValue: number;
  startY: number;
}

export function useVerticalSlider<T extends HTMLElement = HTMLDivElement>({
  value,
  min,
  max,
  step,
  pixelsPerStep,
  disabled = false,
  onValueChange,
}: UseVerticalSliderOptions): UseVerticalSliderResult<T> {
  const dragRef = useRef<DragState | null>(null);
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
    lastCommittedValueRef.current = value;
    dragRef.current = { pointerId: event.pointerId, startValue: value, startY: event.clientY };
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
    const deltaY = event.clientY - drag.startY;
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
    if (event.key === "ArrowUp") {
      event.preventDefault();
      commitValue(value + step);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      commitValue(value - step);
    }
  };

  return {
    elementRef,
    commitValue,
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onKeyDown,
  };
}
