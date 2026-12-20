import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { clamp } from "../music/pitch";

interface PanKnobProps {
  pan: number; // -1..1
  label: string; // e.g. "Pan for Warm Rhodes"
  defaultPan?: number; // -1..1, defaults to 0
  onPanChange: (pan: number) => void; // receives -1..1
}

const MIN_PERCENT = -100;
const MAX_PERCENT = 100;
const PIXELS_PER_PERCENT = 1;

interface DragState {
  pointerId: number;
  startPercent: number;
  startY: number;
}

function formatPanValueText(percent: number): string {
  if (percent === 0) {
    return "Center";
  }
  return percent < 0 ? `${Math.abs(percent)}% L` : `${percent}% R`;
}

export function PanKnob({
  pan,
  label,
  defaultPan = 0,
  onPanChange,
}: PanKnobProps) {
  const dragRef = useRef<DragState | null>(null);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const percent = Math.round(clamp(pan, -1, 1) * 100);
  const wheelStateRef = useRef({ percent, onPanChange });

  useLayoutEffect(() => {
    wheelStateRef.current = { percent, onPanChange };
  }, [percent, onPanChange]);

  const commitPercent = (next: number) => {
    const clamped = clamp(next, MIN_PERCENT, MAX_PERCENT);
    onPanChange(clamped === 0 ? 0 : clamped / 100);
  };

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
      current.onPanChange(next === 0 ? 0 : next / 100);
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startPercent: percent,
      startY: event.clientY,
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
    const deltaY = event.clientY - drag.startY;
    const percentDelta = Math.round(deltaY / PIXELS_PER_PERCENT);
    commitPercent(drag.startPercent - percentDelta);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowRight") {
      event.preventDefault();
      commitPercent(percent + 1);
    } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
      event.preventDefault();
      commitPercent(percent - 1);
    }
  };

  const notchAngle = clamp(percent, MIN_PERCENT, MAX_PERCENT) * 1.35;
  const valueText = formatPanValueText(percent);

  return (
    <div
      ref={elementRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={MIN_PERCENT}
      aria-valuemax={MAX_PERCENT}
      aria-valuenow={percent}
      aria-valuetext={valueText}
      title={`${label}: ${valueText} (double-click to reset)`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(event) => {
        event.stopPropagation();
        commitPercent(Math.round(clamp(defaultPan, -1, 1) * 100));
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
        <span
          className={`absolute left-1/2 top-[1px] h-[4px] w-[1.5px] -translate-x-1/2 rounded-full ${
            percent === 0 ? "bg-[#d8d8d8]" : "bg-[var(--mc-orange)]"
          }`}
        />
      </span>
    </div>
  );
}
