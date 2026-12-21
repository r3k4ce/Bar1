import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ButtonLabel } from "./ButtonLabel";

describe("ButtonLabel", () => {
  it("renders visible text before sr-only suffix so accessible name begins with visible text", () => {
    render(
      <button type="button">
        <ButtonLabel visible="Rec" srSuffix="arm record" />
      </button>,
    );

    const button = screen.getByRole("button", { name: "Rec, arm record" });
    expect(button).not.toHaveAttribute("aria-label");
    expect(button.textContent).toBe("Rec, arm record");

    const srNode = button.querySelector(".sr-only");
    expect(srNode).not.toBeNull();
    expect(srNode).toHaveTextContent(", arm record");
  });

  it("wraps visible content with visibleClassName when provided", () => {
    render(
      <button type="button">
        <ButtonLabel visible="Esc" visibleClassName="mc-mono" srSuffix="deselect track" />
      </button>,
    );

    const button = screen.getByRole("button", { name: "Esc, deselect track" });
    const visibleSpan = screen.getByText("Esc");
    expect(visibleSpan.tagName).toBe("SPAN");
    expect(visibleSpan).toHaveClass("mc-mono");
    expect(button.querySelector(".sr-only")).toHaveTextContent(", deselect track");
  });

  it("omits sr-only element when srSuffix is empty or whitespace", () => {
    render(
      <button type="button">
        <ButtonLabel visible="Play" srSuffix="   " />
      </button>,
    );

    const button = screen.getByRole("button", { name: "Play" });
    expect(button.querySelector(".sr-only")).toBeNull();
  });

  it("supports composite ReactNode visible labels with explicit whitespace", () => {
    render(
      <button type="button">
        <ButtonLabel
          visible={
            <>
              <span>Bar 1</span> <span>Am7</span>
            </>
          }
          srSuffix="play from this bar"
        />
      </button>,
    );

    const button = screen.getByRole("button", { name: "Bar 1 Am7, play from this bar" });
    expect(button.textContent).toBe("Bar 1 Am7, play from this bar");
  });
});
