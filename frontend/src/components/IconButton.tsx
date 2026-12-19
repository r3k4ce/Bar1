import type { ComponentPropsWithRef } from "react";

export type IconButtonProps = ComponentPropsWithRef<"button">;

/**
 * Shared 24x24px hit-area button primitive (WCAG 2.2 SC 2.5.8 / Technique C42).
 * Keeps compact icons or LED indicators visually centered inside a full 24x24px
 * interactive box with subtle hover and focus-visible boundary feedback.
 */
export function IconButton({
  type = "button",
  className = "",
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={`mc-hit-target inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] border border-transparent transition hover:bg-white/[0.08] focus-visible:bg-white/[0.08] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
