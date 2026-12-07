import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastBar } from "./ToastBar";

afterEach(cleanup);

describe("ToastBar", () => {
  it("renders nothing when toast is null", () => {
    const { container } = render(<ToastBar toast={null} onDismiss={vi.fn()} />);
    expect(container.firstChild).toBeNull();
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
});
