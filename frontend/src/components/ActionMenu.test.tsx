import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActionMenu, type ActionMenuItem } from "./ActionMenu";

function renderMenu(items: ActionMenuItem[]) {
  return render(
    <div>
      <ActionMenu
        triggerLabel="More actions"
        menuLabel="More toolbar actions"
        triggerContent="More"
        items={items}
      />
      <button type="button">Outside button</button>
    </div>,
  );
}

describe("ActionMenu", () => {
  it("focuses the first enabled item on open, supports roving Arrow/Home/End keys, skips disabled items, and returns focus on Escape", () => {
    const items: ActionMenuItem[] = [
      { id: "export", label: "Export Full MIDI", disabled: true, onSelect: vi.fn() },
      { id: "new-loop", label: "New Loop", onSelect: vi.fn() },
      { id: "shortcuts", label: "Keyboard shortcuts", onSelect: vi.fn() },
    ];
    renderMenu(items);

    const trigger = screen.getByRole("button", { name: "More actions" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    const menu = screen.getByRole("menu", { name: "More toolbar actions" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", menu.id);

    const exportItem = screen.getByRole("menuitem", { name: "Export Full MIDI" });
    const newLoopItem = screen.getByRole("menuitem", { name: "New Loop" });
    const shortcutsItem = screen.getByRole("menuitem", { name: "Keyboard shortcuts" });

    expect(exportItem).toBeDisabled();
    expect(exportItem).toHaveAttribute("tabindex", "-1");
    expect(newLoopItem).toHaveFocus();
    expect(newLoopItem).toHaveAttribute("tabindex", "0");
    expect(shortcutsItem).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(shortcutsItem).toHaveFocus();
    expect(shortcutsItem).toHaveAttribute("tabindex", "0");

    // Wraps around while skipping disabled first item
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(newLoopItem).toHaveFocus();

    // ArrowUp wraps to last enabled item
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(shortcutsItem).toHaveFocus();

    fireEvent.keyDown(menu, { key: "Home" });
    expect(newLoopItem).toHaveFocus();

    fireEvent.keyDown(menu, { key: "End" });
    expect(shortcutsItem).toHaveFocus();

    // Escape closes menu and returns focus to trigger
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("opens to the last enabled item on ArrowUp from trigger and dismisses on Tab or outside click without stealing focus", () => {
    const items: ActionMenuItem[] = [
      { id: "one", label: "Action One", onSelect: vi.fn() },
      { id: "two", label: "Action Two", onSelect: vi.fn() },
    ];
    renderMenu(items);

    const trigger = screen.getByRole("button", { name: "More actions" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(screen.getByRole("menuitem", { name: "Action Two" })).toHaveFocus();

    // Tab closes without forcing focus back to trigger
    const menu = screen.getByRole("menu");
    const outsideBtn = screen.getByRole("button", { name: "Outside button" });
    outsideBtn.focus();
    fireEvent.keyDown(menu, { key: "Tab" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(outsideBtn).toHaveFocus();

    // Outside click closes without pulling focus back to trigger
    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    outsideBtn.focus();
    fireEvent.mouseDown(outsideBtn);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(outsideBtn).toHaveFocus();
  });

  it("suppresses trigger focus return for items that open a dialog", () => {
    const onDialog = vi.fn();
    const items: ActionMenuItem[] = [
      { id: "modal", label: "Open Modal", opensDialog: true, onSelect: onDialog },
    ];
    renderMenu(items);

    const trigger = screen.getByRole("button", { name: "More actions" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open Modal" }));

    expect(onDialog).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).not.toHaveFocus();
  });
});
