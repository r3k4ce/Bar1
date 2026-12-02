import {
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";

export interface VolumeKnobProps {
  volume: number; // 0..1
  label: string; // e.g. "Volume for Warm Rhodes"
  onVolumeChange: (volume: number) => void; // receives 0..1
}

const MIN_PERCENT = 0;
const MAX_PERCENT = 100;
const PIXELS_PER_PERCENT = 2;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

interface DragState {
  pointerId: number;
  startPercent: number;
  deltaY: number;
}

export function VolumeKnob({ volume, label, onVolumeChange }: VolumeKnobProps) {
  const dragRef = useRef<DragState | null>(null);
  const percent = Math.round(volume * 100);

  const commitPercent = (next: number) => {
    onVolumeChange(clamp(next, MIN_PERCENT, MAX_PERCENT) / 100);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startPercent: percent,
      deltaY: 0,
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
    drag.deltaY += event.movementY;
    const percentDelta = Math.round(drag.deltaY / PIXELS_PER_PERCENT);
    commitPercent(drag.startPercent - percentDelta);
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
    commitPercent(percent + (event.deltaY < 0 ? 1 : -1));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      commitPercent(percent + 1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      commitPercent(percent - 1);
    }
  };

  const notchAngle = -135 + clamp(percent, MIN_PERCENT, MAX_PERCENT) * 2.7;

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onWheel={handleWheel}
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
        <span className="absolute left-1/2 top-[1px] h-[4px] w-[1.5px] -translate-x-1/2 rounded-full bg-[#d8d8d8]" />
      </span>
    </div>
  );
}
