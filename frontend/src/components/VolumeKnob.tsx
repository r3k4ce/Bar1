import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { clamp } from "../music/pitch";

interface VolumeKnobProps {
  volume: number; // 0..1
  label: string; // e.g. "Volume for Warm Rhodes"
  defaultVolume?: number; // 0..1, defaults to 0.8
  onVolumeChange: (volume: number) => void; // receives 0..1
}

const MIN_PERCENT = 0;
const MAX_PERCENT = 100;
const PIXELS_PER_PERCENT = 2;

interface DragState {
  pointerId: number;
  startPercent: number;
  startY: number;
}

export function VolumeKnob({
  volume,
  label,
  defaultVolume = 0.8,
  onVolumeChange,
}: VolumeKnobProps) {
  const dragRef = useRef<DragState | null>(null);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const percent = Math.round(volume * 100);
  const lastCommittedPercentRef = useRef(percent);
  const wheelStateRef = useRef({ percent, onVolumeChange });

  useLayoutEffect(() => {
    lastCommittedPercentRef.current = percent;
    wheelStateRef.current = { percent, onVolumeChange };
  }, [percent, onVolumeChange]);

  const commitPercent = (next: number) => {
    const clamped = clamp(Math.round(next), MIN_PERCENT, MAX_PERCENT);
    if (clamped === lastCommittedPercentRef.current) {
      return;
    }
    lastCommittedPercentRef.current = clamped;
    onVolumeChange(clamped / 100);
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
      if (next === lastCommittedPercentRef.current) {
        return;
      }
      lastCommittedPercentRef.current = next;
      current.onVolumeChange(next / 100);
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    lastCommittedPercentRef.current = percent;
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
      ref={elementRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      title={`${label}: ${percent}% (double-click to reset)`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(event) => {
        event.stopPropagation();
        commitPercent(Math.round(defaultVolume * 100));
      }}
      onKeyDown={handleKeyDown}
      className="mc-hit-target relative inline-flex h-6 w-6 shrink-0 cursor-ns-resize touch-none select-none items-center justify-center rounded-[4px] transition hover:bg-white/[0.08] focus-visible:bg-white/[0.08] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)]"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none relative block h-[14px] w-[14px] rounded-full border border-[#232323]"
        style={{
          background: "radial-gradient(circle at 35% 35%, #6e6e6e, #3a3a3a)",
        }}
      >
        <span
          className="pointer-events-none absolute inset-0"
          style={{ transform: `rotate(${notchAngle}deg)` }}
        >
          <span className="absolute left-1/2 top-[1px] h-[4px] w-[1.5px] -translate-x-1/2 rounded-full bg-[#d8d8d8]" />
        </span>
      </span>
    </div>
  );
}
