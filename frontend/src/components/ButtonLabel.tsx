import type { ReactNode } from "react";

export interface ButtonLabelProps {
  /** Visible compact label rendered first so it begins the accessible name. */
  visible: ReactNode;
  /** Screen-reader-only descriptive suffix appended after the visible label. */
  srSuffix?: string;
  /** Optional className applied to a wrapper around the visible label. */
  visibleClassName?: string;
}

/**
 * Shared compact button naming helper (WCAG 2.2 SC 2.5.3 Label in Name /
 * Techniques G208 & G211). Renders visible label text first and appends
 * screen-reader-only context instead of overriding `aria-label`, keeping
 * compact toolbar density while ensuring voice-control and assistive
 * technologies always match the visible text at the start of the name.
 */
export function ButtonLabel({ visible, srSuffix, visibleClassName }: ButtonLabelProps) {
  const trimmedSuffix = srSuffix?.trim();
  return (
    <>
      {visibleClassName ? <span className={visibleClassName}>{visible}</span> : visible}
      {trimmedSuffix ? <span className="sr-only">{`, ${trimmedSuffix}`}</span> : null}
    </>
  );
}
