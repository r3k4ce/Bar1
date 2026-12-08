export interface Bar1LogoMarkProps {
  className?: string;
  label?: string;
  "data-testid"?: string;
}

// 4-quadrant clockwise loop mark centered at (32, 33.5), R_outer=26.5, R_inner=19.6, 2.6-unit gaps for crisp 16-20px legibility.
const TOP_LEFT_ARROW_PATH =
  "M 5.53 32.20 A 26.50 26.50 0 0 1 30.40 7.05 L 30.40 2.90 L 39.50 10.45 L 30.40 18.00 L 30.40 13.97 A 19.60 19.60 0 0 0 12.44 32.20 Z";
const TOP_RIGHT_ACTIVE_PATH =
  "M 44.17 9.96 A 26.50 26.50 0 0 1 58.47 32.20 L 51.56 32.20 A 19.60 19.60 0 0 0 38.20 14.91 Z";
const BOTTOM_RIGHT_ARC_PATH =
  "M 58.47 34.80 A 26.50 26.50 0 0 1 33.30 59.97 L 33.30 53.06 A 19.60 19.60 0 0 0 51.56 34.80 Z";
const BOTTOM_LEFT_ARC_PATH =
  "M 30.70 59.97 A 26.50 26.50 0 0 1 5.53 34.80 L 12.44 34.80 A 19.60 19.60 0 0 0 30.70 53.06 Z";

export function Bar1LogoMark({
  className,
  label,
  "data-testid": testId,
}: Bar1LogoMarkProps) {
  const accessibilityProps = label
    ? { role: "img" as const, "aria-label": label }
    : { "aria-hidden": true as const };

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      data-testid={testId}
      {...accessibilityProps}
    >
      <path d={TOP_LEFT_ARROW_PATH} fill="#f0f0f2" />
      <path d={TOP_RIGHT_ACTIVE_PATH} fill="var(--mc-orange, #ff9e2c)" />
      <path d={BOTTOM_RIGHT_ARC_PATH} fill="#f0f0f2" />
      <path d={BOTTOM_LEFT_ARC_PATH} fill="#f0f0f2" />
    </svg>
  );
}
