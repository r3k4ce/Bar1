import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useVerticalSlider } from "./useVerticalSlider";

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
  const shouldRefocusSliderRef = useRef(false);
  const formattedValue = value.toFixed(decimals);
  const isEditing = draft !== null;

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
    step,
    pixelsPerStep: PIXELS_PER_STEP,
    pageStep: step * PAGE_STEP_MULTIPLIER,
    dragThresholdPx: DRAG_THRESHOLD_PX,
    disabled: isEditing,
    onValueChange,
  });

  useEffect(() => {
    if (!isEditing && shouldRefocusSliderRef.current) {
      shouldRefocusSliderRef.current = false;
      elementRef.current?.focus();
    }
  }, [isEditing, elementRef]);

  const beginTyping = () => {
    setDraft(formattedValue);
  };

  const handleClick = () => {
    if (consumeDragClick()) {
      return;
    }
    beginTyping();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      beginTyping();
      return;
    }
    onSliderKeyDown(event);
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
    "mc-mono inline-flex min-h-[1.75rem] min-w-[3.5rem] cursor-ns-resize touch-none select-none items-center justify-center rounded-[6px] border border-[var(--mc-control-border-header)] bg-[var(--mc-header-control)] px-2 py-0.5 text-[0.71875rem] font-medium leading-none text-[#e4e4e7] transition hover:border-[var(--mc-text-secondary)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-control-border-focus)]",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const inputClasses = [
    "mc-mono mc-focus-ring min-h-[1.75rem] min-w-[3.5rem] rounded-[6px] border border-[var(--mc-orange)] bg-[var(--mc-header-well)] px-2 py-0.5 text-center text-[0.71875rem] font-medium leading-none text-[#f4f4f5]",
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
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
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
    "mc-hit-target inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--mc-text-muted)] transition hover:bg-[#232329] hover:text-[#e4e4e7] focus-visible:bg-[#232329] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-35";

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
