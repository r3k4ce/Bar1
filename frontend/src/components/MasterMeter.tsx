import { useEffect, useRef } from "react";
import { clamp } from "../music/pitch";

export interface MasterMeterProps {
  isPlaying: boolean;
  getMasterPeakLevel?: () => number;
}

const SEGMENT_COUNT = 10;
const SEGMENT_THRESHOLDS = Array.from(
  { length: SEGMENT_COUNT },
  (_, index) => (index + 1) / SEGMENT_COUNT,
);

function getSegmentColorClass(index: number): string {
  if (index >= 9) {
    return "bg-rose-500";
  }
  if (index >= 7) {
    return "bg-amber-400";
  }
  return "bg-[var(--mc-green)]";
}

export function MasterMeter({ isPlaying, getMasterPeakLevel }: MasterMeterProps) {
  const meterRef = useRef<HTMLDivElement | null>(null);
  const segmentRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const smoothedPeakRef = useRef(0);

  useEffect(() => {
    const applyLevel = (level: number) => {
      const clamped = clamp(level, 0, 1);
      const percent = Math.round(clamped * 100);
      meterRef.current?.setAttribute("aria-valuenow", String(percent));
      for (let i = 0; i < SEGMENT_COUNT; i += 1) {
        const seg = segmentRefs.current[i];
        if (!seg) {
          continue;
        }
        const threshold = SEGMENT_THRESHOLDS[i]!;
        const lit = clamped >= threshold - 0.06 && clamped > 0.01;
        seg.style.opacity = lit ? "1" : "0.18";
      }
    };

    if (!isPlaying || !getMasterPeakLevel) {
      smoothedPeakRef.current = 0;
      applyLevel(0);
      return;
    }

    let rafId: number | null = null;
    const tick = () => {
      const raw = clamp(getMasterPeakLevel(), 0, 1);
      // Fast attack, smooth release so peak transients are readable.
      const prev = smoothedPeakRef.current;
      const next = raw >= prev ? raw : prev * 0.86;
      smoothedPeakRef.current = next < 0.005 ? 0 : next;
      applyLevel(smoothedPeakRef.current);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      smoothedPeakRef.current = 0;
      applyLevel(0);
    };
  }, [isPlaying, getMasterPeakLevel]);

  return (
    <div
      ref={meterRef}
      role="meter"
      aria-label="Master output level"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      title="Master output peak level"
      className="inline-flex h-3.5 items-center gap-[2px] rounded-[3px] border border-[#26262c] bg-[#0e0e12] px-1 py-0.5"
    >
      {SEGMENT_THRESHOLDS.map((_, index) => (
        <span
          key={index}
          ref={(el) => {
            segmentRefs.current[index] = el;
          }}
          aria-hidden="true"
          style={{ opacity: 0.18 }}
          className={`h-2 w-[3px] rounded-[1px] transition-opacity duration-75 ${getSegmentColorClass(index)}`}
        />
      ))}
    </div>
  );
}
