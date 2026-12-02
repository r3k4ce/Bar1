import {
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";

export interface DragNumberProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  suffix?: string;
  onValueChange: (value: number) => void;
}

const PIXELS_PER_STEP = 4;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

interface DragState {
  pointerId: number;
  startValue: number;
  deltaY: number;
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
  onValueChange,
}: DragNumberProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const formattedValue = value.toFixed(decimals);

  const commitValue = (next: number) => {
    onValueChange(clamp(next, min, max));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    dragRef.current = { pointerId: event.pointerId, startValue: value, deltaY: 0 };
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    drag.deltaY += event.movementY;
    const steps = Math.round(drag.deltaY / PIXELS_PER_STEP);
    commitValue(drag.startValue - steps * step);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (event.deltaY === 0) {
      return;
    }
    commitValue(value + (event.deltaY < 0 ? step : -step));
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

  if (draft !== null) {
    return (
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
        className="mc-mono h-5 w-14 rounded-[3px] border border-[var(--mc-seam-2)] bg-[var(--mc-shell)] px-1.5 text-center text-[10px] text-[#e8e8e8] outline-none"
      />
    );
  }

  return (
    <div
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
      onWheel={handleWheel}
      onKeyDown={handleKeyDown}
      onDoubleClick={beginTyping}
      className="mc-mono inline-flex h-5 w-14 cursor-ns-resize touch-none select-none items-center justify-center rounded-[3px] border border-[var(--mc-seam-2)] bg-[var(--mc-panel)] px-1.5 text-[10px] leading-none text-[#e8e8e8] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)]"
    >
      {`${formattedValue}${suffix}`}
    </div>
  );
}
