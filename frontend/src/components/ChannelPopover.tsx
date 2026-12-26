import { useId, type ReactNode, type RefObject } from "react";
import { AnchoredPopover } from "./AnchoredPopover";
import { ChannelPopoverResetButton } from "./ChannelPopoverControls";

export interface ChannelPopoverProps {
  id: string;
  isOpen: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  width: number;
  fallbackHeight: number;
  initialFocusRef?: RefObject<HTMLElement | null>;
  title: string;
  /** When provided, renders the header title as a `<label htmlFor={titleHtmlFor}>` for a single-slider popover. */
  titleHtmlFor?: string;
  headerClassName?: string;
  resetVisibleLabel?: string;
  resetSrSuffix?: string;
  resetTitle?: string;
  resetDisabled?: boolean;
  onReset?: () => void;
  onClose: (returnFocus: boolean) => void;
  children: ReactNode;
}

export function ChannelPopover({
  id,
  isOpen,
  anchorRef,
  width,
  fallbackHeight,
  initialFocusRef,
  title,
  titleHtmlFor,
  headerClassName = "mb-2",
  resetVisibleLabel,
  resetSrSuffix,
  resetTitle,
  resetDisabled = false,
  onReset,
  onClose,
  children,
}: ChannelPopoverProps) {
  const titleId = useId();

  return (
    <AnchoredPopover
      id={id}
      isOpen={isOpen}
      anchorRef={anchorRef}
      width={width}
      fallbackHeight={fallbackHeight}
      initialFocusRef={initialFocusRef}
      ariaLabelledBy={titleId}
      onClose={onClose}
    >
      <div className={`${headerClassName} flex items-center justify-between gap-2`}>
        {titleHtmlFor ? (
          <label
            htmlFor={titleHtmlFor}
            className="truncate text-[10px] font-semibold text-[#d4d4d8]"
          >
            <span id={titleId}>{title}</span>{" "}
            <span className="sr-only">slider</span>
          </label>
        ) : (
          <span id={titleId} className="truncate text-[10px] font-semibold text-[#d4d4d8]">
            {title}
          </span>
        )}
        {resetVisibleLabel && onReset ? (
          <ChannelPopoverResetButton
            visibleLabel={resetVisibleLabel}
            srSuffix={resetSrSuffix}
            title={resetTitle}
            disabled={resetDisabled}
            onClick={onReset}
          />
        ) : null}
      </div>
      {children}
    </AnchoredPopover>
  );
}
