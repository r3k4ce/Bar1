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

interface DragState {
  pointerId: number;
  startValue: number;
  startY: number;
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
  showSteppers = false,
  onValueChange,
}: DragNumberProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const formattedValue = value.toFixed(decimals);
  const isEditing = draft !== null;
  const wheelStateRef = useRef({ value, min, max, step, onValueChange });

  useLayoutEffect(() => {
    wheelStateRef.current = { value, min, max, step, onValueChange };
  }, [value, min, max, step, onValueChange]);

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
    dragRef.current = { pointerId: event.pointerId, startValue: value, startY: event.clientY };
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const deltaY = event.clientY - drag.startY;
    const steps = Math.round(deltaY / PIXELS_PER_STEP);
    commitValue(drag.startValue - steps * step);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      commitValue(value + step);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      commitValue(value - step);
    }
  };

  const beginTyping = () => {
    setDraft(formattedValue);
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
      commitDraft();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDraft(null);
    }
  };

  const sliderClasses = [
    "mc-mono inline-flex h-[28px] w-14 cursor-ns-resize touch-none select-none items-center justify-center rounded-[6px] border border-[var(--mc-control-border-header)] bg-[var(--mc-header-control)] px-2 text-[11.5px] font-medium leading-none text-[#e4e4e7] transition hover:border-[var(--mc-text-secondary)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-control-border-focus)]",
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
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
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
    "inline-flex h-[22px] w-[20px] items-center justify-center rounded-[4px] text-[var(--mc-text-muted)] transition hover:bg-[#232329] hover:text-[#e4e4e7] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-35";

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
