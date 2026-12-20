import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHORTCUT_PREFERENCES_STORAGE_KEY } from "../state/shortcutPreferences";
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
    expect(screen.getByText("Toggle musical typing")).toBeInTheDocument();
    expect(screen.getByText("Shift typing octave down / up")).toBeInTheDocument();
    expect(screen.getByText("Duplicate selected")).toBeInTheDocument();
    expect(screen.getAllByText("Ctrl/Cmd + Z")).toHaveLength(2);
    expect(screen.getAllByText("Ctrl/Cmd + Shift + Z / Ctrl + Y")).toHaveLength(2);
    expect(screen.getAllByText("Undo")).toHaveLength(2);
    expect(screen.getAllByText("Redo")).toHaveLength(2);
    expect(screen.getByText("Select / toggle note")).toBeInTheDocument();
    expect(screen.getByText("Step note focus")).toBeInTheDocument();
    expect(screen.getByText("Shorten note duration")).toBeInTheDocument();
    expect(screen.getByText("Lengthen note duration")).toBeInTheDocument();
    expect(screen.getByText("Resize duration (Alt fine)")).toBeInTheDocument();
    expect(
      within(screen.getByText("Resize duration (Alt fine)").closest("li")!).getByText(
        "Shift + ← / →",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remap Toggle musical typing" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remap Shorten note duration" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remap Lengthen note duration" })).toBeInTheDocument();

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

  it("toggles single-character shortcuts off and persists across remounts", () => {
    const onClose = vi.fn();
    const { unmount } = render(<ShortcutsDialog open={true} onClose={onClose} />);

    const toggle = screen.getByRole("switch", { name: "Single-character shortcuts" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Reset defaults" })).toBeDisabled();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("button", { name: "Reset defaults" })).toBeEnabled();

    const drumsRow = screen.getByText("Toggle drums").closest("li")!;
    expect(within(drumsRow).getByText("Off")).toBeInTheDocument();
    expect(
      within(screen.getByText("Toggle musical typing").closest("li")!).getByText("Off"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByText("Shorten note duration").closest("li")!).getByText("Off"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByText("Lengthen note duration").closest("li")!).getByText("Off"),
    ).toBeInTheDocument();

    unmount();

    // Remounting reads persisted preference from localStorage
    render(<ShortcutsDialog open={true} onClose={onClose} />);
    expect(
      screen.getByRole("switch", { name: "Single-character shortcuts" }),
    ).toHaveAttribute("aria-checked", "false");
    expect(
      within(screen.getByText("Quantize").closest("li")!).getByText("Off"),
    ).toBeInTheDocument();
  });

  it("remaps character shortcuts with modifiers, rejects bare keys, warns on reserved combos, and resets", () => {
    const onClose = vi.fn();
    render(<ShortcutsDialog open={true} onClose={onClose} />);

    // Start remapping Toggle drums
    fireEvent.click(screen.getByRole("button", { name: "Remap Toggle drums" }));
    expect(screen.getByText("Press modifier + key…")).toBeInTheDocument();

    // Bare key is rejected
    fireEvent.keyDown(window, { key: "k" });
    expect(screen.getByRole("alert")).toHaveTextContent(/Ctrl, Alt, or Cmd\/Meta/i);
    expect(screen.getByText("Press modifier + key…")).toBeInTheDocument();

    // Escape cancels capture without closing modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("Press modifier + key…")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Remap Toggle drums to Alt + D
    fireEvent.click(screen.getByRole("button", { name: "Remap Toggle drums" }));
    fireEvent.keyDown(window, { key: "d", altKey: true });
    const drumsRow = screen.getByText("Toggle drums").closest("li")!;
    expect(within(drumsRow).getByText("Alt + D")).toBeInTheDocument();

    // Remap Quantize to Cmd + Q -> warns on reserved browser combo
    fireEvent.click(screen.getByRole("button", { name: "Remap Quantize" }));
    fireEvent.keyDown(window, { key: "q", metaKey: true });
    expect(screen.getByRole("status")).toHaveTextContent(/Cmd \+ Q/i);
    expect(within(screen.getByText("Quantize").closest("li")!).getByText("Cmd + Q")).toBeInTheDocument();

    // Remap Toggle musical typing to Alt + K and Shorten/Lengthen duration to Alt + [ / Alt + ]
    fireEvent.click(screen.getByRole("button", { name: "Remap Toggle musical typing" }));
    fireEvent.keyDown(window, { key: "k", code: "KeyK", altKey: true });
    expect(
      within(screen.getByText("Toggle musical typing").closest("li")!).getByText("Alt + K"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remap Shorten note duration" }));
    fireEvent.keyDown(window, { key: "“", code: "BracketLeft", altKey: true });
    expect(
      within(screen.getByText("Shorten note duration").closest("li")!).getByText("Alt + ["),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remap Lengthen note duration" }));
    fireEvent.keyDown(window, { key: "‘", code: "BracketRight", altKey: true });
    expect(
      within(screen.getByText("Lengthen note duration").closest("li")!).getByText("Alt + ]"),
    ).toBeInTheDocument();

    // Reset defaults restores D, Q, Shift + K, [, and ]
    fireEvent.click(screen.getByRole("button", { name: "Reset defaults" }));
    expect(within(screen.getByText("Toggle drums").closest("li")!).getByText("D")).toBeInTheDocument();
    expect(within(screen.getByText("Quantize").closest("li")!).getByText("Q")).toBeInTheDocument();
    expect(
      within(screen.getByText("Toggle musical typing").closest("li")!).getByText("Shift + K"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByText("Shorten note duration").closest("li")!).getByText("["),
    ).toBeInTheDocument();
    expect(
      within(screen.getByText("Lengthen note duration").closest("li")!).getByText("]"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset defaults" })).toBeDisabled();
  });

  it("falls back safely to default shortcuts when localStorage contains corrupt data", () => {
    window.localStorage.setItem(SHORTCUT_PREFERENCES_STORAGE_KEY, "{not-json");
    render(<ShortcutsDialog open={true} onClose={vi.fn()} />);

    expect(
      screen.getByRole("switch", { name: "Single-character shortcuts" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(within(screen.getByText("Toggle drums").closest("li")!).getByText("D")).toBeInTheDocument();
  });
});
