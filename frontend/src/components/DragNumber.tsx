import { Minus, Plus } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { clamp } from "../music/pitch";

export interface DragNumberProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  suffix?: string;
  className?: string;
  showSteppers?: boolean;
  onValueChange: (value: number) => void;
}

const PIXELS_PER_STEP = 4;
const DRAG_THRESHOLD_PX = 4;
const PAGE_STEP_MULTIPLIER = 10;

interface DragState {
  pointerId: number;
  startValue: number;
  startX: number;
  startY: number;
  didDrag: boolean;
}

export function DragNumber({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  decimals = 0,
  suffix = "",
  className = "",
  showSteppers = true,
  onValueChange,
}: DragNumberProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const shouldRefocusSliderRef = useRef(false);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const formattedValue = value.toFixed(decimals);
  const isEditing = draft !== null;
  const wheelStateRef = useRef({ value, min, max, step, onValueChange });

  useLayoutEffect(() => {
    wheelStateRef.current = { value, min, max, step, onValueChange };
  }, [value, min, max, step, onValueChange]);

  useEffect(() => {
    if (!isEditing && shouldRefocusSliderRef.current) {
      shouldRefocusSliderRef.current = false;
      elementRef.current?.focus();
    }
  }, [isEditing]);

  const commitValue = (next: number) => {
    onValueChange(clamp(next, min, max));
  };

  useEffect(() => {
    if (isEditing) {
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
      const next = current.value + (event.deltaY < 0 ? current.step : -current.step);
      current.onValueChange(clamp(next, current.min, current.max));
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [isEditing]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: event.pointerId,
      startValue: value,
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
    const steps = Math.round(deltaY / PIXELS_PER_STEP);
    commitValue(drag.startValue - steps * step);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const beginTyping = () => {
    setDraft(formattedValue);
  };

  const handleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    beginTyping();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowRight") {
      event.preventDefault();
      commitValue(value + step);
    } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
      event.preventDefault();
      commitValue(value - step);
    } else if (event.key === "PageUp") {
      event.preventDefault();
      commitValue(value + step * PAGE_STEP_MULTIPLIER);
    } else if (event.key === "PageDown") {
      event.preventDefault();
      commitValue(value - step * PAGE_STEP_MULTIPLIER);
    } else if (event.key === "Home") {
      event.preventDefault();
      commitValue(min);
    } else if (event.key === "End") {
      event.preventDefault();
      commitValue(max);
    } else if (event.key === "Enter") {
      event.preventDefault();
      beginTyping();
    }
  };

  const commitDraft = () => {
    if (draft !== null && draft.trim() !== "") {
      const parsed = Number(draft.trim());
      if (Number.isFinite(parsed)) {
        commitValue(parsed);
      }
    }
    setDraft(null);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      shouldRefocusSliderRef.current = true;
      commitDraft();
    } else if (event.key === "Escape") {
      event.preventDefault();
      shouldRefocusSliderRef.current = true;
      setDraft(null);
    }
  };

  const sliderClasses = [
    "mc-mono inline-flex h-[28px] w-14 cursor-ns-resize touch-none select-none items-center justify-center rounded-[6px] border border-[#2e2e34] bg-[var(--mc-header-control)] px-2 text-[11.5px] font-medium leading-none text-[#e4e4e7] transition hover:border-[#3f3f48] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)]",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const inputClasses = [
    "mc-mono h-[28px] w-14 rounded-[6px] border border-[var(--mc-orange)] bg-[var(--mc-header-well)] px-2 text-center text-[11.5px] font-medium leading-none text-[#f4f4f5] outline-none",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const control =
    draft !== null ? (
      <input
        id={id}
        type="text"
        aria-label={label}
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={commitDraft}
        onKeyDown={handleInputKeyDown}
        className={inputClasses}
      />
    ) : (
      <div
        ref={elementRef}
        id={id}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={`${formattedValue}${suffix}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onDoubleClick={beginTyping}
        className={sliderClasses}
      >
        {`${formattedValue}${suffix}`}
      </div>
    );

  if (!showSteppers) {
    return control;
  }

  const stepperClass =
    "inline-flex h-[22px] w-[20px] items-center justify-center rounded-[4px] text-[#8c8c94] transition hover:bg-[#232329] hover:text-[#e4e4e7] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35";

  return (
    <div className="inline-flex items-center gap-0.5">
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={draft !== null || value <= min}
        onClick={() => commitValue(value - step)}
        className={stepperClass}
      >
        <Minus className="h-2.5 w-2.5" aria-hidden="true" />
      </button>
      {control}
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={draft !== null || value >= max}
        onClick={() => commitValue(value + step)}
        className={stepperClass}
      >
        <Plus className="h-2.5 w-2.5" aria-hidden="true" />
      </button>
    </div>
  );
}
