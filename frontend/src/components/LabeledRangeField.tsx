import { useId, type Ref } from "react";
import {
  ChannelPopoverSlider,
  type ChannelPopoverSliderProps,
} from "./ChannelPopoverControls";

export interface LabeledRangeFieldProps
  extends Omit<ChannelPopoverSliderProps, "id" | "aria-label"> {
  label: string;
  srContext?: string;
  valueDisplay?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export function LabeledRangeField({
  label,
  srContext,
  valueDisplay,
  inputRef,
  ...sliderProps
}: LabeledRangeFieldProps) {
  const inputId = useId();
  const trimmedContext = srContext?.trim();

  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[10px]">
        <label htmlFor={inputId} className="font-medium text-[#b8b8c2]">
          {label}
          {trimmedContext ? (
            <>
              {" "}
              <span className="sr-only">{trimmedContext}</span>
            </>
          ) : null}
        </label>
        {valueDisplay !== undefined ? (
          <span className="mc-mono text-[#e4e4e7]">{valueDisplay}</span>
        ) : null}
      </div>
      <ChannelPopoverSlider ref={inputRef} id={inputId} {...sliderProps} />
    </div>
  );
}
