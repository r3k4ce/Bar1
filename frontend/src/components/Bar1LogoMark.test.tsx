import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Bar1LogoMark } from "./Bar1LogoMark";

afterEach(cleanup);

describe("Bar1LogoMark", () => {
  it("renders a decorative 64x64 SVG mark with 4 quadrant paths by default", () => {
    render(<Bar1LogoMark data-testid="logo-mark" className="h-5 w-5" />);

    const svg = screen.getByTestId("logo-mark");
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg).toHaveAttribute("viewBox", "0 0 64 64");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).not.toHaveAttribute("role");
    expect(svg).toHaveClass("h-5", "w-5");

    const paths = svg.querySelectorAll("path");
    expect(paths).toHaveLength(4);
    expect(paths[0]).toHaveAttribute("fill", "#f0f0f2");
    expect(paths[1]).toHaveAttribute("fill", "var(--mc-orange, #ff9e2c)");
    expect(paths[2]).toHaveAttribute("fill", "#f0f0f2");
    expect(paths[3]).toHaveAttribute("fill", "#f0f0f2");
  });

  it("exposes img role and aria-label when label is provided", () => {
    render(<Bar1LogoMark label="Bar1 logo" />);

    const svg = screen.getByRole("img", { name: "Bar1 logo" });
    expect(svg).not.toHaveAttribute("aria-hidden");
  });
});
