import type { ComponentPropsWithRef } from "react";

export interface StudioSwitchProps
  extends Omit<ComponentPropsWithRef<"button">, "role" | "type" | "onClick"> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  showStateLabel?: boolean;
}

/**
 * Shared accessible toggle switch primitive (WCAG 2.2 SC 1.4.11, SC 2.5.8, G195).
 * Renders a native `<button type="button" role="switch" aria-checked={checked}>`
 * with a >= 3:1 unchecked track border (`--mc-control-border`), distinct thumb
 * position, `.mc-focus-ring` focus indicator, and `>= 24x24px` hit target.
 */
export function StudioSwitch({
  checked,
  onCheckedChange,
  showStateLabel = false,
  disabled = false,
  className = "",
  ...rest
}: StudioSwitchProps) {
  const switchButton = (
    <button
      {...rest}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={`mc-focus-ring mc-hit-target relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-45 ${
        checked
          ? "border-[var(--mc-orange-border)] bg-[var(--mc-orange)]"
          : "border-[var(--mc-control-border)] bg-[var(--mc-surface-well)] hover:border-[var(--mc-text-secondary)] focus-visible:border-[var(--mc-control-border-focus)]"
      } ${className}`.trim()}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full transition-transform ${
          checked
            ? "translate-x-[20px] bg-[var(--mc-surface-well)]"
            : "translate-x-[3px] bg-[var(--mc-text-secondary)]"
        }`}
      />
    </button>
  );

  if (!showStateLabel) {
    return switchButton;
  }

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {switchButton}
      <span
        aria-hidden="true"
        className={`w-5 text-[10px] font-semibold ${
          checked ? "text-[var(--mc-orange)]" : "text-[var(--mc-text-secondary)]"
        }`}
      >
        {checked ? "On" : "Off"}
      </span>
    </span>
  );
}
