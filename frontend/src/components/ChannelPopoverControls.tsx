import { RotateCcw } from "lucide-react";
import {
  forwardRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
} from "react";
import { ButtonLabel } from "./ButtonLabel";

export interface ChannelPopoverResetButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children"> {
  visibleLabel: string;
  srSuffix?: string;
}

export const ChannelPopoverResetButton = forwardRef<
  HTMLButtonElement,
  ChannelPopoverResetButtonProps
>(function ChannelPopoverResetButton(
  { visibleLabel, srSuffix, className = "", ...buttonProps },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      className={`mc-hit-target inline-flex min-h-6 shrink-0 items-center gap-1 rounded-[4px] border border-[var(--mc-control-border)] bg-[#25252c] px-1.5 text-[10px] font-medium text-[#c4c4cc] transition hover:border-[var(--mc-text-secondary)] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40 ${className}`.trim()}
      {...buttonProps}
    >
      <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
      <ButtonLabel visible={visibleLabel} srSuffix={srSuffix} />
    </button>
  );
});

export type ChannelPopoverSliderProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
>;

export const ChannelPopoverSlider = forwardRef<
  HTMLInputElement,
  ChannelPopoverSliderProps
>(function ChannelPopoverSlider({ className = "", ...inputProps }, ref) {
  return (
    <input
      ref={ref}
      type="range"
      className={`mc-hit-target block h-6 w-full cursor-pointer accent-[var(--mc-orange)] ${className}`.trim()}
      {...inputProps}
    />
  );
});
