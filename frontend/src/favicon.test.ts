import { describe, expect, it } from "vitest";
import faviconSvg from "../public/favicon.svg?raw";

describe("favicon.svg", () => {
  it("maintains >= 3.8 canvas-unit quadrant gaps (0.95px at 16x16) so gaps do not collapse at 16px/32px", () => {
    const scaleMatch = faviconSvg.match(/scale\(([0-9.]+)\)/);
    expect(scaleMatch).not.toBeNull();
    const scale = Number(scaleMatch![1]);

    const paths = [...faviconSvg.matchAll(/d="([^"]+)"/g)].map((m) => m[1]);
    expect(paths).toHaveLength(4);

    // paths[1]: TOP_RIGHT_ACTIVE_PATH ends outer arc at (x, y_top)
    const topRightOuterEnd = paths[1].match(
      /A\s+[0-9.]+\s+[0-9.]+\s+0\s+0\s+1\s+[0-9.]+\s+([0-9.]+)/,
    );
    // paths[2]: BOTTOM_RIGHT_ARC_PATH starts at M x y_bot and steps vertically at x_right_gap
    const bottomRightStart = paths[2].match(
      /^M\s+[0-9.]+\s+([0-9.]+)\s+A\s+[0-9.]+\s+[0-9.]+\s+0\s+0\s+1\s+([0-9.]+)/,
    );
    // paths[3]: BOTTOM_LEFT_ARC_PATH starts at M x_left_gap y
    const bottomLeftStart = paths[3].match(/^M\s+([0-9.]+)\s+[0-9.]+/);

    expect(topRightOuterEnd).not.toBeNull();
    expect(bottomRightStart).not.toBeNull();
    expect(bottomLeftStart).not.toBeNull();

    const yTop = Number(topRightOuterEnd![1]);
    const yBot = Number(bottomRightStart![1]);
    const xRightGap = Number(bottomRightStart![2]);
    const xLeftGap = Number(bottomLeftStart![1]);

    const horizontalGapCanvas = (yBot - yTop) * scale;
    const verticalGapCanvas = (xRightGap - xLeftGap) * scale;

    expect(horizontalGapCanvas).toBeGreaterThanOrEqual(3.8);
    expect(verticalGapCanvas).toBeGreaterThanOrEqual(3.8);
  });
});
