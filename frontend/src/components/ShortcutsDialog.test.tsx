import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortcutsDialog } from "./ShortcutsDialog";

afterEach(cleanup);

describe("ShortcutsDialog", () => {
  it("opens modal when open=true, shows Studio and Piano Roll shortcuts, and closes on X, cancel, or backdrop", () => {
    const originalShowModal = HTMLDialogElement.prototype.showModal;
    const originalClose = HTMLDialogElement.prototype.close;
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    const close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;

    try {
      const onClose = vi.fn();
      const { rerender } = render(<ShortcutsDialog open={false} onClose={onClose} />);
      expect(showModal).not.toHaveBeenCalled();

      rerender(<ShortcutsDialog open={true} onClose={onClose} />);
      expect(showModal).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("heading", { name: "Keyboard Shortcuts" })).toBeInTheDocument();
      expect(screen.getByText("Studio")).toBeInTheDocument();
      expect(screen.getByText("Piano Roll")).toBeInTheDocument();
      expect(screen.getByText("Play / Stop")).toBeInTheDocument();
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
    } finally {
      HTMLDialogElement.prototype.showModal = originalShowModal;
      HTMLDialogElement.prototype.close = originalClose;
    }
  });
});
