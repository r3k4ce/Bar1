import { Minus, Plus } from "lucide-react";
import { useId, useRef } from "react";
import { clamp } from "../music/pitch";
import { ChannelPopover } from "./ChannelPopover";
import { ChannelPopoverSlider } from "./ChannelPopoverControls";
import { RotaryKnob } from "./RotaryKnob";

export interface PanKnobProps {
  pan: number; // -1..1
  label: string; // e.g. "Pan for Warm Rhodes"
  size?: "sm" | "md";
  onPanChange: (pan: number) => void; // receives -1..1
}

const MIN_PAN_PERCENT = -100;
const MAX_PAN_PERCENT = 100;
const DEFAULT_PAN_PERCENT = 0;
const POPOVER_WIDTH = 224;
const POPOVER_HEIGHT = 126;

function formatPanShort(panPercent: number): string {
  if (panPercent === 0) {
    return "C";
  }
  return panPercent < 0 ? `L${Math.abs(panPercent)}` : `R${panPercent}`;
}

function formatPanText(panPercent: number): string {
  if (panPercent === 0) {
    return "Center";
  }
  return panPercent < 0 ? `${Math.abs(panPercent)}% Left` : `${panPercent}% Right`;
}

export function PanKnob({ pan, label, size = "md", onPanChange }: PanKnobProps) {
  const rangeInputId = useId();
  const rangeInputRef = useRef<HTMLInputElement | null>(null);
  const panPercent = Math.round(clamp(pan, -1, 1) * 100);

  const notchAngle = clamp(panPercent, MIN_PAN_PERCENT, MAX_PAN_PERCENT) * 1.35;
  const isCentered = panPercent === 0;
  const valueText = formatPanText(panPercent);
  const shortLabel = formatPanShort(panPercent);

  return (
    <RotaryKnob
      value={panPercent}
      min={MIN_PAN_PERCENT}
      max={MAX_PAN_PERCENT}
      defaultValue={DEFAULT_PAN_PERCENT}
      label={label}
      valueText={valueText}
      title={`${label}: ${valueText} (double-click to center)`}
      size={size}
      notchAngle={notchAngle}
      dialBackground="radial-gradient(circle at 35% 35%, #5c5c64, #2f2f35)"
      dialBorderClass={
        isCentered ? "border-[var(--mc-knob-border)]" : "border-[var(--mc-orange)]/75"
      }
      mdDialSizeClass="h-5 w-5"
      mdNotchClass="top-[2px] h-[5px] w-[2px]"
      notchColorClass={isCentered ? "bg-[#c8c8d0]" : "bg-[var(--mc-orange)]"}
      onValueChange={(nextPercent) => onPanChange(nextPercent / 100)}
      renderPopover={({ isOpen, popoverId, anchorRef, closePopover, commitValue }) => (
        <ChannelPopover
          id={popoverId}
          isOpen={isOpen}
          anchorRef={anchorRef}
          width={POPOVER_WIDTH}
          fallbackHeight={POPOVER_HEIGHT}
          initialFocusRef={rangeInputRef}
          title={label}
          titleHtmlFor={rangeInputId}
          resetVisibleLabel="Center"
          resetSrSuffix={`reset ${label}`}
          resetTitle="Reset to Center"
          onReset={() => commitValue(DEFAULT_PAN_PERCENT)}
          onClose={closePopover}
        >
          <ChannelPopoverSlider
            ref={rangeInputRef}
            id={rangeInputId}
            min={MIN_PAN_PERCENT}
            max={MAX_PAN_PERCENT}
            step={1}
            value={panPercent}
            aria-valuetext={valueText}
            onDoubleClick={() => commitValue(DEFAULT_PAN_PERCENT)}
            onChange={(event) => commitValue(Number(event.target.value))}
            className="mb-2"
          />

          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              aria-label={`Pan left ${label}`}
              disabled={panPercent <= MIN_PAN_PERCENT}
              onClick={() => commitValue(panPercent - 5)}
              className="mc-hit-target inline-flex h-6 w-[26px] items-center justify-center rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] text-[#d4d4d8] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Minus className="h-3 w-3" aria-hidden="true" />
            </button>

            <span className="mc-mono flex-1 text-center text-[11px] font-semibold text-[#f4f4f5]">
              {shortLabel}
            </span>

            <button
              type="button"
              aria-label={`Pan right ${label}`}
              disabled={panPercent >= MAX_PAN_PERCENT}
              onClick={() => commitValue(panPercent + 5)}
              className="mc-hit-target inline-flex h-6 w-[26px] items-center justify-center rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] text-[#d4d4d8] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </ChannelPopover>
      )}
    />
  );
}
