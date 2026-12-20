import { ChevronDown } from "lucide-react";
import type { SelectHTMLAttributes } from "react";

export type StudioSelectSize = "compact" | "standard";
export type StudioSelectVariant = "default" | "caption" | "bare";

export interface StudioSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  size?: StudioSelectSize;
  variant?: StudioSelectVariant;
  wrapperClassName?: string;
  selectClassName?: string;
}

const SIZE_CLASSES: Record<StudioSelectSize, string> = {
  compact:
    "min-h-[var(--mc-control-h-compact)] rounded-[var(--mc-radius-compact)] py-0.5 pl-2 pr-6 text-[0.65625rem] leading-snug",
  standard:
    "min-h-[var(--mc-control-h-standard)] rounded-[var(--mc-radius-standard)] py-0.5 pl-2.5 pr-6 text-[0.71875rem] font-medium leading-snug",
};

const VARIANT_CLASSES: Record<StudioSelectVariant, string> = {
  default:
    "border border-[var(--mc-control-border)] bg-[var(--mc-control-bg)] text-[var(--mc-text-body)] hover:border-[var(--mc-text-secondary)] hover:text-[var(--mc-text-primary)] focus-visible:border-[var(--mc-control-border-focus)]",
  caption:
    "border border-[var(--mc-control-border-caption)] bg-[var(--mc-control-bg-elevated)] font-semibold text-[var(--mc-text-primary)] hover:border-[var(--mc-text-primary)] focus-visible:border-[var(--mc-control-border-focus)]",
  bare: "border-0 bg-transparent text-[var(--mc-text-body)] focus-visible:relative focus-visible:z-10",
};

const CHEVRON_SIZE_CLASSES: Record<StudioSelectSize, string> = {
  compact: "right-1.5 h-3 w-3",
  standard: "right-2 h-3 w-3",
};

export function StudioSelect({
  size = "compact",
  variant = "default",
  wrapperClassName = "",
  selectClassName = "",
  className = "",
  children,
  ...rest
}: StudioSelectProps) {
  return (
    <span className={`relative inline-flex min-w-0 max-w-full items-center ${wrapperClassName}`}>
      <select
        {...rest}
        className={`mc-select mc-focus-ring min-w-0 appearance-none cursor-pointer transition disabled:cursor-not-allowed disabled:opacity-45 ${SIZE_CLASSES[size]} ${VARIANT_CLASSES[variant]} ${selectClassName} ${className}`.trim()}
      >
        {children}
      </select>
      <ChevronDown
        className={`mc-select-chevron pointer-events-none absolute text-[var(--mc-text-placeholder)] ${CHEVRON_SIZE_CLASSES[size]}`}
        aria-hidden="true"
      />
    </span>
  );
}
