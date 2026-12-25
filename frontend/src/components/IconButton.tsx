import type { ComponentPropsWithRef } from "react";

export type IconButtonVariant = "ghost" | "surface" | "dialog";

export interface IconButtonProps extends ComponentPropsWithRef<"button"> {
  variant?: IconButtonVariant;
}

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  ghost: "border border-transparent",
  surface: "mc-control-surface",
  dialog: "mc-control-dialog",
};

/**
 * Shared 24x24px hit-area button primitive (WCAG 2.2 SC 2.5.8 / Technique C42).
 * Keeps compact icons or LED indicators visually centered inside a full 24x24px
 * interactive box with subtle hover and focus-visible boundary feedback.
 */
export function IconButton({
  type = "button",
  variant = "ghost",
  className = "",
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={`mc-hit-target inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] transition hover:bg-white/[0.08] focus-visible:bg-white/[0.08] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35 ${VARIANT_CLASSES[variant]} ${className}`.trim()}
      {...props}
    >
      {children}
    </button>
  );
}
