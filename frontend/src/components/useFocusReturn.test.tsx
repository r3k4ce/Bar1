import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { useFocusReturn } from "./useFocusReturn";

function InlineEditorHarness() {
  const [editing, setEditing] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const { requestFocusReturn, suppressFocusReturn } = useFocusReturn({
    active: editing,
    target: triggerRef,
  });

  return (
    <div>
      {editing ? (
        <input
          aria-label="Inline input"
          autoFocus
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              requestFocusReturn();
              setEditing(false);
            }
          }}
          onBlur={(event) => {
            if (event.relatedTarget) {
              suppressFocusReturn();
            }
            setEditing(false);
          }}
        />
      ) : (
        <button ref={triggerRef} type="button" onClick={() => setEditing(true)}>
          Open editor
        </button>
      )}
      <button type="button">Outside control</button>
    </div>
  );
}

describe("useFocusReturn", () => {
  it("restores focus to a remounted target after explicit keyboard dismissal", () => {
    render(<InlineEditorHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Open editor" }));
    const input = screen.getByLabelText("Inline input");
    expect(input).toHaveFocus();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Open editor" })).toHaveFocus();
  });

  it("preserves focus on another control when blurred by pointer or Tab navigation", () => {
    render(<InlineEditorHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Open editor" }));
    const input = screen.getByLabelText("Inline input");
    const outsideBtn = screen.getByRole("button", { name: "Outside control" });

    outsideBtn.focus();
    fireEvent.blur(input, { relatedTarget: outsideBtn });

    expect(outsideBtn).toHaveFocus();
  });

  it("restores focus when activeElement drops to document.body without suppression", () => {
    function CallbackTargetHarness() {
      const [open, setOpen] = useState(false);
      const targets = useRef<Map<string, HTMLButtonElement>>(new Map());
      useFocusReturn({
        active: open,
        target: () => targets.current.get("row-1"),
      });

      return (
        <div>
          <button
            ref={(el) => {
              if (el) {
                targets.current.set("row-1", el);
              } else {
                targets.current.delete("row-1");
              }
            }}
            type="button"
            onClick={() => setOpen(true)}
          >
            Trigger row
          </button>
          {open && (
            <button type="button" autoFocus onClick={() => setOpen(false)}>
              Dismiss
            </button>
          )}
        </div>
      );
    }

    render(<CallbackTargetHarness />);

    const trigger = screen.getByRole("button", { name: "Trigger row" });
    fireEvent.click(trigger);
    const dismiss = screen.getByRole("button", { name: "Dismiss" });
    expect(dismiss).toHaveFocus();

    fireEvent.click(dismiss);
    expect(trigger).toHaveFocus();
  });
});
