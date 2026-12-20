import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortcutsDialog } from "./ShortcutsDialog";

describe("ShortcutsDialog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens modal when open=true, shows Studio and Piano Roll shortcuts, and closes on X, cancel, or backdrop", () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    const close = vi.spyOn(HTMLDialogElement.prototype, "close");

    const onClose = vi.fn();
    const { rerender } = render(<ShortcutsDialog open={false} onClose={onClose} />);
    expect(showModal).not.toHaveBeenCalled();

    rerender(<ShortcutsDialog open={true} onClose={onClose} />);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Keyboard Shortcuts" })).toBeInTheDocument();
    expect(screen.getByText("Studio")).toBeInTheDocument();
    expect(screen.getByText("Piano Roll")).toBeInTheDocument();
    expect(screen.getByText("Play / Stop")).toBeInTheDocument();
    expect(screen.getByText("Copy selected")).toBeInTheDocument();
    expect(screen.getByText("Paste at playhead")).toBeInTheDocument();
    expect(screen.getByText("Zoom timeline")).toBeInTheDocument();
    expect(screen.getByText("Play from bar / beat")).toBeInTheDocument();
    expect(screen.getByText("Duplicate selected")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close shortcuts" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    const dialog = screen.getByRole("dialog");
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(3);

    rerender(<ShortcutsDialog open={false} onClose={onClose} />);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
