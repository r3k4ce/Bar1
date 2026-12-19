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

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Bar1 ran into an unexpected error")).toBeInTheDocument();
    expect(screen.getByText("Audio graph exploded")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(savedLoop);

    fireEvent.click(screen.getByRole("button", { name: "Reset Workspace" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
