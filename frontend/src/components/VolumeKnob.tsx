import { clamp } from "../music/pitch";
import { useVerticalSlider } from "./useVerticalSlider";

interface VolumeKnobProps {
  volume: number; // 0..1
  label: string; // e.g. "Volume for Warm Rhodes"
  defaultVolume?: number; // 0..1, defaults to 0.8
  onVolumeChange: (volume: number) => void; // receives 0..1
}

const MIN_PERCENT = 0;
const MAX_PERCENT = 100;
const PIXELS_PER_PERCENT = 2;

export function VolumeKnob({
  volume,
  label,
  defaultVolume = 0.8,
  onVolumeChange,
}: VolumeKnobProps) {
  const percent = Math.round(volume * 100);
  const {
    elementRef,
    commitValue: commitPercent,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onKeyDown,
  } = useVerticalSlider({
    value: percent,
    min: MIN_PERCENT,
    max: MAX_PERCENT,
    step: 1,
    pixelsPerStep: PIXELS_PER_PERCENT,
    onValueChange: (nextPercent) => onVolumeChange(nextPercent / 100),
  });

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
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onDoubleClick={(event) => {
        event.stopPropagation();
        commitPercent(Math.round(defaultVolume * 100));
      }}
      onKeyDown={onKeyDown}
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
