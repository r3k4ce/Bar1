import { useCallback, useId, useRef, useState } from "react";
import { clamp } from "../music/pitch";
import { ChannelPopover } from "./ChannelPopover";
import { LabeledRangeField } from "./LabeledRangeField";

export interface TrackFxPopoverProps {
  trackName: string;
  reverbSend: number; // 0..1
  eqLowDb: number; // -12..12
  eqHighDb: number; // -12..12
  onReverbSendChange: (value: number) => void;
  onEqLowChange: (db: number) => void;
  onEqHighChange: (db: number) => void;
}

const POPOVER_WIDTH = 236;
const POPOVER_HEIGHT = 236;

function formatDb(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  if (Math.abs(rounded) < 0.05) {
    return "0 dB";
  }
  const sign = rounded > 0 ? "+" : "";
  return Number.isInteger(rounded) ? `${sign}${rounded} dB` : `${sign}${rounded.toFixed(1)} dB`;
}

export function TrackFxPopover({
  trackName,
  reverbSend,
  eqLowDb,
  eqHighDb,
  onReverbSendChange,
  onEqLowChange,
  onEqHighChange,
}: TrackFxPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const popoverId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  const reverbPercent = Math.round(clamp(reverbSend, 0, 1) * 100);
  const clampedLow = clamp(eqLowDb, -12, 12);
  const clampedHigh = clamp(eqHighDb, -12, 12);
  const hasActiveFx =
    reverbPercent > 0 || Math.abs(clampedLow) >= 0.05 || Math.abs(clampedHigh) >= 0.05;

  const closePopover = useCallback((returnFocus = false) => {
    setIsOpen(false);
    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const handleResetAll = () => {
    onReverbSendChange(0);
    onEqLowChange(0);
    onEqHighChange(0);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`FX for ${trackName}`}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-controls={isOpen ? popoverId : undefined}
        title={
          hasActiveFx
            ? `Channel FX active (Reverb ${reverbPercent}%, Low ${formatDb(clampedLow)}, High ${formatDb(clampedHigh)})`
            : `Open FX for ${trackName}`
        }
        onClick={(event) => {
          event.stopPropagation();
          setIsOpen((prev) => !prev);
        }}
        className={`mc-hit-target mc-mono inline-flex h-[18px] shrink-0 items-center justify-center rounded-[var(--mc-radius-compact)] border px-1 text-[0.5625rem] font-bold leading-none transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] ${
          isOpen || hasActiveFx
            ? "border-[var(--mc-orange)]/75 bg-[#2c251d] text-[var(--mc-orange)]"
            : "border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] text-[var(--mc-text-secondary)] hover:border-[var(--mc-border-strong)] hover:text-[var(--mc-text-primary)]"
        }`}
      >
        FX
      </button>

      <ChannelPopover
        id={popoverId}
        isOpen={isOpen}
        anchorRef={triggerRef}
        width={POPOVER_WIDTH}
        fallbackHeight={POPOVER_HEIGHT}
        initialFocusRef={firstInputRef}
        title={`FX · ${trackName}`}
        headerClassName="mb-2.5"
        resetVisibleLabel="Reset"
        resetSrSuffix={`FX for ${trackName}`}
        resetTitle="Reset reverb and EQ to neutral"
        resetDisabled={!hasActiveFx}
        onReset={handleResetAll}
        onClose={closePopover}
      >
        <div className="flex flex-col gap-2.5">
          <LabeledRangeField
            inputRef={firstInputRef}
            label="Reverb Send"
            srContext={`for ${trackName}`}
            valueDisplay={`${reverbPercent}%`}
            min={0}
            max={100}
            step={1}
            value={reverbPercent}
            aria-valuetext={`${reverbPercent}%`}
            title="Double-click to reset reverb send to 0%"
            onDoubleClick={() => onReverbSendChange(0)}
            onChange={(event) => onReverbSendChange(Number(event.target.value) / 100)}
          />

          <LabeledRangeField
            label="Low EQ (250 Hz)"
            srContext={`for ${trackName}`}
            valueDisplay={formatDb(clampedLow)}
            min={-12}
            max={12}
            step={0.5}
            value={clampedLow}
            aria-valuetext={formatDb(clampedLow)}
            title="Double-click to reset Low EQ to 0 dB"
            onDoubleClick={() => onEqLowChange(0)}
            onChange={(event) => onEqLowChange(Number(event.target.value))}
          />

          <LabeledRangeField
            label="High EQ (4 kHz)"
            srContext={`for ${trackName}`}
            valueDisplay={formatDb(clampedHigh)}
            min={-12}
            max={12}
            step={0.5}
            value={clampedHigh}
            aria-valuetext={formatDb(clampedHigh)}
            title="Double-click to reset High EQ to 0 dB"
            onDoubleClick={() => onEqHighChange(0)}
            onChange={(event) => onEqHighChange(Number(event.target.value))}
          />
        </div>
      </ChannelPopover>
    </>
  );
}
