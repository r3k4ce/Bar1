export interface Bar1LogoMarkProps {
  className?: string;
  label?: string;
  "data-testid"?: string;
}

const RING_PATH =
  "M 45.48 11.69 A 26.50 26.50 0 1 1 30.20 8.06 L 30.20 3.50 L 40.50 11.15 L 30.20 18.80 L 30.20 14.38 A 20.20 20.20 0 1 0 39.83 15.88 Z";
const ONE_PATH =
  "M 30.2 23.5 H 36.2 V 45.5 H 30.2 V 29.9 L 26.1 33.2 L 23.1 29.4 Z";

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
      <path d={RING_PATH} fill="#f0f0f2" />
      <path d={ONE_PATH} fill="var(--mc-orange, #ff9e2c)" />
    </svg>
  );
}
