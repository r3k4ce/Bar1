import { Minus, Plus } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { clamp } from "../music/pitch";
import { ChannelPopover } from "./ChannelPopover";
import { ChannelPopoverSlider } from "./ChannelPopoverControls";
import { RotaryKnob } from "./RotaryKnob";

export interface VolumeKnobProps {
  volume: number; // 0..1
  label: string; // e.g. "Volume for Warm Rhodes"
  defaultVolume?: number; // 0..1, defaults to 0.8
  size?: "sm" | "md";
  onVolumeChange: (volume: number) => void; // receives 0..1
}

const MIN_PERCENT = 0;
const MAX_PERCENT = 100;
const POPOVER_WIDTH = 224;
const POPOVER_HEIGHT = 126;

export function VolumeKnob({
  volume,
  label,
  defaultVolume = 0.8,
  size = "sm",
  onVolumeChange,
}: VolumeKnobProps) {
  const [draftPercent, setDraftPercent] = useState<string | null>(null);
  const rangeInputId = useId();
  const rangeInputRef = useRef<HTMLInputElement | null>(null);
  const percent = Math.round(volume * 100);
  const defaultPercent = Math.round(defaultVolume * 100);

  const handlePopoverClose = useCallback(() => {
    setDraftPercent(null);
  }, []);

  const notchAngle = -135 + clamp(percent, MIN_PERCENT, MAX_PERCENT) * 2.7;

  return (
    <RotaryKnob
      value={percent}
      min={MIN_PERCENT}
      max={MAX_PERCENT}
      defaultValue={defaultPercent}
      label={label}
      valueText={`${percent}%`}
      title={`${label}: ${percent}% (double-click to reset)`}
      size={size}
      notchAngle={notchAngle}
      dialBackground="radial-gradient(circle at 35% 35%, #6e6e6e, #3a3a3a)"
      dialBorderClass="border-[var(--mc-knob-border)]"
      onValueChange={(nextPercent) => onVolumeChange(nextPercent / 100)}
      onPopoverClose={handlePopoverClose}
      renderPopover={({ isOpen, popoverId, anchorRef, closePopover, commitValue }) => {
        const commitDraftPercent = (raw: string | null) => {
          if (raw !== null && raw.trim() !== "") {
            const parsed = Number(raw.trim());
            if (Number.isFinite(parsed)) {
              commitValue(Math.round(parsed));
            }
          }
          setDraftPercent(null);
        };

        return (
          <ChannelPopover
            id={popoverId}
            isOpen={isOpen}
            anchorRef={anchorRef}
            width={POPOVER_WIDTH}
            fallbackHeight={POPOVER_HEIGHT}
            initialFocusRef={rangeInputRef}
            title={label}
            titleHtmlFor={rangeInputId}
            resetVisibleLabel="Reset"
            resetSrSuffix={label}
            resetTitle={`Reset to ${defaultPercent}%`}
            onReset={() => {
              commitValue(defaultPercent);
              setDraftPercent(null);
            }}
            onClose={closePopover}
          >
            <ChannelPopoverSlider
              ref={rangeInputRef}
              id={rangeInputId}
              min={MIN_PERCENT}
              max={MAX_PERCENT}
              step={1}
              value={percent}
              aria-valuetext={`${percent}%`}
              onChange={(event) => {
                commitValue(Number(event.target.value));
                setDraftPercent(null);
              }}
              className="mb-2"
            />

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                aria-label={`Decrease ${label}`}
                disabled={percent <= MIN_PERCENT}
                onClick={() => {
                  commitValue(percent - 1);
                  setDraftPercent(null);
                }}
                className="mc-hit-target inline-flex h-6 w-[26px] items-center justify-center rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] text-[#d4d4d8] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Minus className="h-3 w-3" aria-hidden="true" />
              </button>

              <div className="inline-flex flex-1 items-center justify-center gap-1">
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={`${label} percentage`}
                  value={draftPercent ?? String(percent)}
                  onFocus={(event) => {
                    setDraftPercent(String(percent));
                    event.currentTarget.select();
                  }}
                  onChange={(event) => {
                    const nextRaw = event.target.value;
                    setDraftPercent(nextRaw);
                    if (nextRaw.trim() !== "") {
                      const parsed = Number(nextRaw.trim());
                      if (Number.isFinite(parsed)) {
                        commitValue(Math.round(parsed));
                      }
                    }
                  }}
                  onBlur={() => commitDraftPercent(draftPercent)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitDraftPercent(draftPercent);
                    }
                  }}
                  className="mc-mono mc-focus-ring h-[24px] w-14 rounded-[4px] border border-[var(--mc-control-border)] bg-[#121216] px-1.5 text-center text-[11px] font-medium text-[#f4f4f5] focus-visible:border-[var(--mc-control-border-focus)]"
                />
                <span className="mc-mono text-[10px] text-[#9a9aa4]" aria-hidden="true">
                  %
                </span>
              </div>

              <button
                type="button"
                aria-label={`Increase ${label}`}
                disabled={percent >= MAX_PERCENT}
                onClick={() => {
                  commitValue(percent + 1);
                  setDraftPercent(null);
                }}
                className="mc-hit-target inline-flex h-6 w-[26px] items-center justify-center rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] text-[#d4d4d8] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </ChannelPopover>
        );
      }}
    />
  );
}
