import { describe, expect, it } from "vitest";
import { isEditableEventTarget, isInteractiveEventTarget } from "./dom";

describe("dom event target guards", () => {
  it("identifies editable targets and dialog descendants", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const div = document.createElement("div");
    const dialog = document.createElement("dialog");
    const dialogChild = document.createElement("span");
    dialog.appendChild(dialogChild);

    expect(isEditableEventTarget(null)).toBe(false);
    expect(isEditableEventTarget(document)).toBe(false);
    expect(isEditableEventTarget(div)).toBe(false);
    expect(isEditableEventTarget(input)).toBe(true);
    expect(isEditableEventTarget(textarea)).toBe(true);
    expect(isEditableEventTarget(select)).toBe(true);
    expect(isEditableEventTarget(dialogChild)).toBe(true);
  });

  it("identifies native interactive controls and nested children", () => {
    const button = document.createElement("button");
    const icon = document.createElement("span");
    button.appendChild(icon);

    const linkWithHref = document.createElement("a");
    linkWithHref.setAttribute("href", "#section");

    const linkWithoutHref = document.createElement("a");
    const summary = document.createElement("summary");
    const plainDiv = document.createElement("div");

    expect(isInteractiveEventTarget(null)).toBe(false);
    expect(isInteractiveEventTarget(document)).toBe(false);
    expect(isInteractiveEventTarget(document.body)).toBe(false);
    expect(isInteractiveEventTarget(plainDiv)).toBe(false);
    expect(isInteractiveEventTarget(linkWithoutHref)).toBe(false);

    expect(isInteractiveEventTarget(button)).toBe(true);
    expect(isInteractiveEventTarget(icon)).toBe(true);
    expect(isInteractiveEventTarget(linkWithHref)).toBe(true);
    expect(isInteractiveEventTarget(summary)).toBe(true);
  });

  it("identifies ARIA interactive widget roles", () => {
    const roles = [
      "button",
      "checkbox",
      "switch",
      "radio",
      "tab",
      "menuitem",
      "combobox",
      "slider",
    ];

    for (const role of roles) {
      const el = document.createElement("div");
      el.setAttribute("role", role);
      const child = document.createElement("span");
      el.appendChild(child);

      expect(isInteractiveEventTarget(el)).toBe(true);
      expect(isInteractiveEventTarget(child)).toBe(true);
    }

    const region = document.createElement("div");
    region.setAttribute("role", "region");
    expect(isInteractiveEventTarget(region)).toBe(false);
  });
});
