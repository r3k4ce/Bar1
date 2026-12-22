import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MODE_LABELS } from "../test/fixtures";
import type { SavedArrangementSummary } from "../types/music";
import { ArrangementsDialog, type ArrangementsDialogProps } from "./ArrangementsDialog";

const ITEMS: SavedArrangementSummary[] = [
  {
    id: "arr-1",
    name: "Late Night Rhodes",
    created_at: "2026-12-02T19:00:00Z",
    updated_at: "2026-12-02T20:15:00Z",
    key_root: "A",
    key_mode: "minor",
    bpm: 110,
    bars: 8,
    genre: "lofi_neosoul",
    track_count: 3,
  },
  {
    id: "arr-2",
    name: "Funk Pocket",
    created_at: "2026-12-02T18:00:00Z",
    updated_at: "2026-12-02T18:30:00Z",
    key_root: "D",
    key_mode: "dorian",
    bpm: 104,
    bars: 4,
    genre: "funk",
    track_count: 2,
  },
];

function makeProps(overrides: Partial<ArrangementsDialogProps> = {}): ArrangementsDialogProps {
  return {
    openMode: "library",
    arrangements: ITEMS,
    activeArrangementId: "arr-1",
    hasTracks: true,
    isDirty: false,
    defaultSaveName: "A Minor · 110 BPM",
    modeLabels: MODE_LABELS,
    isBusy: false,
    errorMessage: null,
    onClose: vi.fn(),
    onSaveNew: vi.fn(async () => true),
    onLoad: vi.fn(async () => true),
    onRename: vi.fn(async () => true),
    onDelete: vi.fn(async () => true),
    ...overrides,
  };
}

describe("ArrangementsDialog", () => {
  it("save-new mode pre-fills default name, focuses the input after showModal, blocks blank input, and submits trimmed name", async () => {
    const props = makeProps({ openMode: "save-new", arrangements: [] });
    render(<ArrangementsDialog {...props} />);

    const input = screen.getByLabelText("Arrangement name");
    expect(input).toHaveValue("A Minor · 110 BPM");
    expect(input).toHaveFocus();

    fireEvent.change(input, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Save Arrangement" })).toBeDisabled();

    fireEvent.change(input, { target: { value: "  Midnight Groove  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save Arrangement" }));

    await waitFor(() => expect(props.onSaveNew).toHaveBeenCalledWith("Midnight Groove"));
  });

  it("library mode lists arrangements, supports Save Current As, immediate load, and dirty load confirm", async () => {
    const props = makeProps({ isDirty: false });
    const { rerender } = render(<ArrangementsDialog {...props} />);

    expect(screen.getByText("Late Night Rhodes")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText(/A Minor · 110 BPM · 3 tracks · 8B/)).toBeInTheDocument();
    expect(screen.getByText(/D Dorian · 104 BPM · 2 tracks · 4B/)).toBeInTheDocument();

    // Immediate load when workspace is clean.
    fireEvent.click(screen.getByRole("button", { name: "Load Funk Pocket" }));
    await waitFor(() => expect(props.onLoad).toHaveBeenCalledWith("arr-2"));

    // Dirty workspace requires inline confirmation before loading.
    const onLoadDirty = vi.fn(async () => true);
    rerender(<ArrangementsDialog {...props} isDirty onLoad={onLoadDirty} />);
    fireEvent.click(screen.getByRole("button", { name: "Load Funk Pocket" }));
    expect(onLoadDirty).not.toHaveBeenCalled();
    expect(screen.getByText(/Replace unsaved changes/i)).toBeInTheDocument();

    const confirmLoadBtn = screen.getByRole("button", { name: "Load Anyway: Funk Pocket" });
    expect(confirmLoadBtn).toHaveTextContent("Load Anyway");
    expect(confirmLoadBtn.getAttribute("aria-label")?.startsWith(confirmLoadBtn.textContent ?? "")).toBe(
      true,
    );
    fireEvent.click(confirmLoadBtn);
    await waitFor(() => expect(onLoadDirty).toHaveBeenCalledWith("arr-2"));

    // Save Current As opens inline form and calls onSaveNew.
    fireEvent.click(screen.getByRole("button", { name: /Save Current As/i }));
    const saveAsInput = screen.getByLabelText("Save as name");
    fireEvent.change(saveAsInput, { target: { value: "Rhodes Alt Take" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Copy" }));
    await waitFor(() => expect(props.onSaveNew).toHaveBeenCalledWith("Rhodes Alt Take"));
  });

  it("supports inline rename, inline delete confirm, and empty state", async () => {
    const props = makeProps();
    const { rerender } = render(<ArrangementsDialog {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "Rename Funk Pocket" }));
    const renameInput = screen.getByLabelText("New name for Funk Pocket");
    expect(renameInput).toHaveValue("Funk Pocket");
    fireEvent.change(renameInput, { target: { value: "Tight Funk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save rename" }));
    await waitFor(() => expect(props.onRename).toHaveBeenCalledWith("arr-2", "Tight Funk"));

    fireEvent.click(screen.getByRole("button", { name: "Delete Funk Pocket" }));
    expect(props.onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete Funk Pocket" }));
    await waitFor(() => expect(props.onDelete).toHaveBeenCalledWith("arr-2"));

    rerender(<ArrangementsDialog {...props} arrangements={[]} />);
    expect(screen.getByText(/No saved arrangements yet/i)).toBeInTheDocument();
  });

  it("announces inline load and delete confirmations with role=alert and manages focus on open and cancel", () => {
    const props = makeProps({ isDirty: true });
    render(<ArrangementsDialog {...props} />);

    // Dirty load confirmation: alert role, focus moves to Cancel, returns to Load button on cancel.
    const loadBtn = screen.getByRole("button", { name: "Load Funk Pocket" });
    fireEvent.click(loadBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(/Replace unsaved changes with “Funk Pocket”/i);
    const loadCancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(loadCancelBtn).toHaveFocus();

    fireEvent.click(loadCancelBtn);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(loadBtn).toHaveFocus();

    // Delete confirmation: alert role, focus moves to Cancel, returns to Delete button on cancel.
    const deleteBtn = screen.getByRole("button", { name: "Delete Funk Pocket" });
    fireEvent.click(deleteBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(/Delete “Funk Pocket” permanently/i);
    const deleteCancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(deleteCancelBtn).toHaveFocus();

    fireEvent.click(deleteCancelBtn);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(deleteBtn).toHaveFocus();
  });

  it("restores focus to the arrangement row Rename button after inline rename Cancel and Save", async () => {
    const props = makeProps();
    render(<ArrangementsDialog {...props} />);

    // Cancel returns focus to that row's Rename button
    fireEvent.click(screen.getByRole("button", { name: "Rename Funk Pocket" }));
    expect(screen.getByLabelText("New name for Funk Pocket")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Rename Funk Pocket" })).toHaveFocus();

    // Save returns focus to that row's Rename button after async completion
    fireEvent.click(screen.getByRole("button", { name: "Rename Funk Pocket" }));
    const renameInput = screen.getByLabelText("New name for Funk Pocket");
    fireEvent.change(renameInput, { target: { value: "Tight Funk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save rename" }));

    await waitFor(() => expect(props.onRename).toHaveBeenCalledWith("arr-2", "Tight Funk"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Rename Funk Pocket" })).toHaveFocus(),
    );
  });

  it("moves focus to Cancel when switching directly between load and delete confirmations on the same row and restores focus on cancel", () => {
    const props = makeProps({ isDirty: true });
    render(<ArrangementsDialog {...props} />);

    const loadBtn = screen.getByRole("button", { name: "Load Funk Pocket" });
    const deleteBtn = screen.getByRole("button", { name: "Delete Funk Pocket" });

    // Open load confirmation, then switch directly to delete confirmation on the same row.
    fireEvent.click(loadBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(/Replace unsaved changes with “Funk Pocket”/i);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();

    fireEvent.click(deleteBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(/Delete “Funk Pocket” permanently/i);
    const deleteCancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(deleteCancelBtn).toHaveFocus();

    // Canceling returns focus to the Delete button.
    fireEvent.click(deleteCancelBtn);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(deleteBtn).toHaveFocus();

    // Open delete confirmation, then switch directly to load confirmation on the same row.
    fireEvent.click(deleteBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(/Delete “Funk Pocket” permanently/i);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();

    fireEvent.click(loadBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(/Replace unsaved changes with “Funk Pocket”/i);
    const loadCancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(loadCancelBtn).toHaveFocus();

    // Canceling returns focus to the Load button.
    fireEvent.click(loadCancelBtn);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(loadBtn).toHaveFocus();
  });

  it("keeps active confirmation banner open when load or delete fails", async () => {
    const onLoad = vi.fn(async () => false);
    const onDelete = vi.fn(async () => false);
    const props = makeProps({ isDirty: true, onLoad, onDelete });
    render(<ArrangementsDialog {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "Load Funk Pocket" }));
    fireEvent.click(screen.getByRole("button", { name: "Load Anyway: Funk Pocket" }));
    await waitFor(() => expect(onLoad).toHaveBeenCalledWith("arr-2"));
    expect(screen.getByRole("alert")).toHaveTextContent(/Replace unsaved changes with “Funk Pocket”/i);

    fireEvent.click(screen.getByRole("button", { name: "Delete Funk Pocket" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete Funk Pocket" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith("arr-2"));
    expect(screen.getByRole("alert")).toHaveTextContent(/Delete “Funk Pocket” permanently/i);
  });
});
