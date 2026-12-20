import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastBar } from "./ToastBar";

describe("ToastBar", () => {
  it("keeps a persistent empty role=status live region mounted when toast is null", () => {
    render(<ToastBar toast={null} onDismiss={vi.fn()} />);
    const status = screen.getByRole("status");
    expect(status).toBeInTheDocument();
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toBeEmptyDOMElement();
  });

  it("renders toast text, invokes action + dismiss, and supports manual dismiss", () => {
    const onAction = vi.fn();
    const onDismiss = vi.fn();

    render(
      <ToastBar
        toast={{
          id: 1,
          text: "Removed Warm Rhodes",
          actionLabel: "Undo",
          onAction,
        }}
        onDismiss={onDismiss}
      />,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Removed Warm Rhodes");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it("pauses on mouse enter / focus and resumes only when both hover and focus leave", () => {
    const onPause = vi.fn();
    const onResume = vi.fn();

    render(
      <ToastBar
        toast={{ id: 2, text: "Saved arrangement" }}
        onDismiss={vi.fn()}
        onPause={onPause}
        onResume={onResume}
      />,
    );

    const dismissBtn = screen.getByRole("button", { name: "Dismiss notification" });
    const toastCard = dismissBtn.parentElement!;

    fireEvent.mouseEnter(toastCard);
    expect(onPause).toHaveBeenCalledTimes(1);

    fireEvent.focus(dismissBtn);
    expect(onPause).toHaveBeenCalledTimes(2);

    // Leaving mouse while button still focused must not resume yet.
    fireEvent.mouseLeave(toastCard);
    expect(onResume).not.toHaveBeenCalled();

    // Blurring outside the toast card resumes the timer.
    fireEvent.blur(dismissBtn, { relatedTarget: document.body });
    expect(onResume).toHaveBeenCalledTimes(1);
  });
});
