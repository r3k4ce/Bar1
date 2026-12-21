import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STORAGE_KEY } from "../state/useLoopStore";
import { ErrorBoundary } from "./ErrorBoundary";

function Boom({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error("Audio graph exploded");
  }
  return <div>Studio OK</div>;
}

describe("ErrorBoundary", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders children normally when no error is thrown", () => {
    render(
      <ErrorBoundary>
        <Boom shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Studio OK")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("catches render errors, preserves localStorage on Reload, and clears it on Reset Workspace", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const savedLoop = JSON.stringify({ tracks: [{ id: "t1" }] });
    window.localStorage.setItem(STORAGE_KEY, savedLoop);

    const onReload = vi.fn();
    const onReset = vi.fn();

    render(
      <ErrorBoundary onReload={onReload} onReset={onReset}>
        <Boom shouldThrow />
      </ErrorBoundary>,
    );

    const mainLandmark = screen.getByRole("main");
    expect(screen.getAllByRole("main")).toHaveLength(1);

    const alertRegion = screen.getByRole("alert");
    expect(mainLandmark).toContainElement(alertRegion);
    expect(alertRegion).toContainElement(screen.getByText("Bar1 ran into an unexpected error"));
    expect(alertRegion).toContainElement(screen.getByText("Audio graph exploded"));

    const reloadBtn = screen.getByRole("button", { name: "Reload" });
    const resetBtn = screen.getByRole("button", { name: "Reset Workspace" });
    expect(mainLandmark).toContainElement(reloadBtn);
    expect(mainLandmark).toContainElement(resetBtn);
    expect(alertRegion).not.toContainElement(reloadBtn);
    expect(alertRegion).not.toContainElement(resetBtn);

    fireEvent.click(reloadBtn);
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(savedLoop);

    fireEvent.click(resetBtn);
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
