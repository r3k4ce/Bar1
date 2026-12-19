import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useAnnounceOnChange, useLiveAnnouncer } from "../state/useLiveAnnouncer";
import { LiveAnnouncerProvider } from "./LiveAnnouncer";

function TestHarness({
  active = false,
  statusText = "",
}: {
  active?: boolean;
  statusText?: string;
}) {
  const announce = useLiveAnnouncer();
  useAnnounceOnChange(active, statusText);
  return (
    <div>
      <button type="button" onClick={() => announce("Loading progressions…")}>
        Announce polite
      </button>
      <button type="button" onClick={() => announce("Urgent status", "assertive")}>
        Announce assertive
      </button>
    </div>
  );
}

describe("LiveAnnouncerProvider", () => {
  it("mounts persistent polite role=status regions on initial load and alternates slots for repeated messages", () => {
    render(
      <LiveAnnouncerProvider>
        <TestHarness />
      </LiveAnnouncerProvider>,
    );

    const statusRegions = screen.getAllByRole("status");
    expect(statusRegions.length).toBeGreaterThanOrEqual(2);
    expect(statusRegions[0]).toBeEmptyDOMElement();
    expect(statusRegions[1]).toBeEmptyDOMElement();

    const trigger = screen.getByRole("button", { name: "Announce polite" });
    fireEvent.click(trigger);
    expect(statusRegions[0]).toHaveTextContent("Loading progressions…");
    expect(statusRegions[1]).toBeEmptyDOMElement();

    // Identical repeated announcement alternates to the second polite slot.
    fireEvent.click(trigger);
    expect(statusRegions[0]).toBeEmptyDOMElement();
    expect(statusRegions[1]).toHaveTextContent("Loading progressions…");

    // Assertive announcement populates assertive live region without adding role="alert".
    fireEvent.click(screen.getByRole("button", { name: "Announce assertive" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("app-live-announcer")).toHaveTextContent("Urgent status");
  });

  it("announces status transitions via useAnnounceOnChange", () => {
    const { rerender } = render(
      <LiveAnnouncerProvider>
        <TestHarness active={false} statusText="Refining Warm Rhodes" />
      </LiveAnnouncerProvider>,
    );

    expect(screen.getByTestId("app-live-announcer")).toHaveTextContent("");

    rerender(
      <LiveAnnouncerProvider>
        <TestHarness active={true} statusText="Refining Warm Rhodes" />
      </LiveAnnouncerProvider>,
    );

    expect(screen.getByTestId("app-live-announcer")).toHaveTextContent("Refining Warm Rhodes");
  });
});
