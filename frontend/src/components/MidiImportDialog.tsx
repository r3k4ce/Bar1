import { AlertTriangle, FileMusic, X } from "lucide-react";
import { useState } from "react";
import type { ImportMidiResponse, InstrumentOption, KeyMode } from "../types/music";
import { ModalDialog } from "./ModalDialog";

export type MidiImportMode = "replace" | "append";

export interface MidiImportCommitOptions {
  mode: MidiImportMode;
  selectedTrackIds: string[];
  applyBpm: boolean;
  applyKey: boolean;
  applyChords: boolean;
}

export interface MidiImportDialogProps {
  result: ImportMidiResponse | null;
  hasExistingTracks: boolean;
  isDirty?: boolean;
  modeLabels: Record<KeyMode, string>;
  instrumentById: (id: string) => InstrumentOption | undefined;
  onClose: () => void;
  onConfirm: (options: MidiImportCommitOptions) => void;
}

interface MidiImportFormProps {
  result: ImportMidiResponse;
  hasExistingTracks: boolean;
  isDirty: boolean;
  modeLabels: Record<KeyMode, string>;
  instrumentById: (id: string) => InstrumentOption | undefined;
  onClose: () => void;
  onConfirm: (options: MidiImportCommitOptions) => void;
}

function MidiImportForm({
  result,
  hasExistingTracks,
  isDirty,
  modeLabels,
  instrumentById,
  onClose,
  onConfirm,
}: MidiImportFormProps) {
  const hasDetectedChords = result.chords.some((chord) => chord.trim().length > 0);
  const [mode, setMode] = useState<MidiImportMode>(hasExistingTracks ? "append" : "replace");
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>(() =>
    result.tracks.map((track) => track.id),
  );
  const [applyBpm, setApplyBpm] = useState(true);
  const [applyKey, setApplyKey] = useState(true);
  const [applyChords, setApplyChords] = useState(hasDetectedChords);

  const keyModeLabel = modeLabels[result.key_mode] ?? result.key_mode;
  const selectedIdSet = new Set(selectedTrackIds);
  const selectedCount = selectedTrackIds.length;
  const totalCount = result.tracks.length;
  const allSelected = totalCount > 0 && selectedCount === totalCount;
  const showUnsavedReplaceWarning = mode === "replace" && isDirty;

  const toggleTrackSelection = (trackId: string) => {
    setSelectedTrackIds((prev) =>
      prev.includes(trackId)
        ? prev.filter((id) => id !== trackId)
        : result.tracks
            .map((track) => track.id)
            .filter((id) => id === trackId || prev.includes(id)),
    );
  };

  const handleToggleAllTracks = () => {
    setSelectedTrackIds(allSelected ? [] : result.tracks.map((track) => track.id));
  };

  const trackNoun = selectedCount === 1 ? "Track" : "Tracks";
  const confirmLabel =
    mode === "replace"
      ? hasExistingTracks || isDirty
        ? `Replace & Import ${selectedCount} ${trackNoun}`
        : `Import ${selectedCount} ${trackNoun}`
      : `Append ${selectedCount} ${trackNoun}`;

  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--mc-radius-standard)] border border-[var(--mc-orange)]/40 bg-[var(--mc-orange)]/10 text-[var(--mc-orange)]">
            <FileMusic className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2
              id="midi-import-dialog-title"
              className="text-[14px] font-bold tracking-[0.02em] text-[var(--mc-text-primary)]"
            >
              Import MIDI
            </h2>
            <p
              className="mc-mono truncate text-[11px] text-[var(--mc-text-muted)]"
              title={result.filename}
            >
              {result.filename}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close import dialog"
          onClick={onClose}
          className="mc-hit-target inline-flex items-center justify-center rounded-[var(--mc-radius-compact)] p-1 text-[var(--mc-text-muted)] transition hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Detected metadata summary */}
      <div className="mt-3.5 grid grid-cols-4 divide-x divide-[var(--mc-border-subtle)] rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-subtle)] bg-[var(--mc-surface-well)] py-2">
        <div className="px-2 text-center">
          <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]">
            Tracks
          </div>
          <div className="mc-mono mt-0.5 text-[12px] font-bold text-[var(--mc-text-primary)]">
            {totalCount}
          </div>
        </div>
        <div className="px-2 text-center">
          <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]">
            Tempo
          </div>
          <div className="mc-mono mt-0.5 text-[12px] font-bold text-[var(--mc-text-primary)]">
            {result.bpm} BPM
          </div>
        </div>
        <div className="px-2 text-center">
          <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]">
            Key
          </div>
          <div className="mc-mono mt-0.5 text-[12px] font-bold text-[var(--mc-text-primary)]">
            {result.key_root} {keyModeLabel}
          </div>
        </div>
        <div className="px-2 text-center">
          <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]">
            Length
          </div>
          <div className="mc-mono mt-0.5 text-[12px] font-bold text-[var(--mc-text-primary)]">
            {result.bars} Bars
          </div>
        </div>
      </div>

      {/* Warnings */}
      {result.warnings.length > 0 && (
        <div
          role="status"
          aria-label="Import warnings"
          className="mt-3 rounded-[var(--mc-radius-standard)] border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200"
        >
          <div className="flex items-center gap-1.5 font-semibold text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Import notes</span>
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Track preview & selection list */}
      <div className="mt-3">
        <div className="flex items-center justify-between gap-2">
          <div
            id="midi-import-tracks-heading"
            className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]"
          >
            Detected tracks ({selectedCount} of {totalCount} selected)
          </div>
          <button
            type="button"
            onClick={handleToggleAllTracks}
            className="mc-hit-target inline-flex items-center rounded-[var(--mc-radius-compact)] px-1.5 text-[11px] font-semibold text-[var(--mc-orange)] transition hover:underline"
          >
            {allSelected ? "Deselect all" : "Select all"}
          </button>
        </div>
        <div
          role="region"
          tabIndex={0}
          aria-labelledby="midi-import-tracks-heading"
          className="mc-focus-ring mt-1 max-h-40 overflow-y-auto rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-subtle)] bg-[var(--mc-surface-well)] p-1.5"
        >
          <ul className="space-y-1">
            {result.tracks.map((track) => {
              const instrumentLabel =
                instrumentById(track.instrument_id)?.label ?? track.instrument_id;
              const isSelected = selectedIdSet.has(track.id);
              return (
                <li key={track.id}>
                  <label
                    className={`mc-hit-target flex min-h-6 cursor-pointer items-center justify-between gap-2 rounded-[var(--mc-radius-compact)] bg-[var(--mc-row)] px-2.5 py-1.5 text-[11px] transition hover:bg-[var(--mc-row-hover)] ${
                      isSelected ? "" : "opacity-60"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleTrackSelection(track.id)}
                        className="h-4 w-4 shrink-0 accent-[var(--mc-orange)]"
                      />
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[var(--mc-text-primary)]">
                          {track.name}
                        </div>
                        <div className="truncate text-[10px] text-[var(--mc-text-muted)]">
                          {instrumentLabel}
                        </div>
                      </div>
                    </div>
                    <span className="mc-mono shrink-0 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-surface-well)] px-1.5 py-0.5 text-[10px] text-[var(--mc-text-secondary)]">
                      {track.notes.length} {track.notes.length === 1 ? "note" : "notes"}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {/* Mode selector */}
      <fieldset className="mt-3.5">
        <legend className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]">
          Import mode
        </legend>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <label
            className={`mc-hit-target flex cursor-pointer items-center gap-2 rounded-[var(--mc-radius-standard)] border px-2.5 py-2 text-[11px] font-semibold transition ${
              mode === "replace"
                ? "border-[var(--mc-orange)] bg-[var(--mc-orange)]/10 text-[var(--mc-text-primary)]"
                : "border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)] text-[var(--mc-text-secondary)] hover:border-[var(--mc-border-strong)]"
            }`}
          >
            <input
              type="radio"
              name="midi-import-mode"
              value="replace"
              checked={mode === "replace"}
              onChange={() => setMode("replace")}
              className="accent-[var(--mc-orange)]"
            />
            <span>Replace loop</span>
          </label>
          <label
            className={`mc-hit-target flex cursor-pointer items-center gap-2 rounded-[var(--mc-radius-standard)] border px-2.5 py-2 text-[11px] font-semibold transition ${
              mode === "append"
                ? "border-[var(--mc-orange)] bg-[var(--mc-orange)]/10 text-[var(--mc-text-primary)]"
                : "border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)] text-[var(--mc-text-secondary)] hover:border-[var(--mc-border-strong)]"
            }`}
          >
            <input
              type="radio"
              name="midi-import-mode"
              value="append"
              checked={mode === "append"}
              onChange={() => setMode("append")}
              className="accent-[var(--mc-orange)]"
            />
            <span>Append tracks{hasExistingTracks ? "" : " (empty rack)"}</span>
          </label>
        </div>
      </fieldset>

      {/* Unsaved-changes guard banner */}
      {showUnsavedReplaceWarning && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-[var(--mc-radius-standard)] border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-snug text-amber-200"
        >
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300"
            aria-hidden="true"
          />
          <span>
            Unsaved changes in the current loop will be replaced. You can press Undo anytime to
            restore it.
          </span>
        </div>
      )}

      {/* Metadata toggles */}
      <div className="mt-3 space-y-1.5 rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-subtle)] bg-[var(--mc-surface-well)] p-2.5 text-[11px] text-[var(--mc-text-body)]">
        <label className="mc-hit-target flex min-h-6 cursor-pointer items-center gap-2 py-0.5">
          <input
            type="checkbox"
            checked={applyBpm}
            onChange={(event) => setApplyBpm(event.target.checked)}
            className="h-4 w-4 shrink-0 accent-[var(--mc-orange)]"
          />
          <span>
            Apply {result.bpm_detected ? "detected" : "default"} tempo (
            <span className="mc-mono">{result.bpm} BPM</span>)
          </span>
        </label>
        <label className="mc-hit-target flex min-h-6 cursor-pointer items-center gap-2 py-0.5">
          <input
            type="checkbox"
            checked={applyKey}
            onChange={(event) => setApplyKey(event.target.checked)}
            className="h-4 w-4 shrink-0 accent-[var(--mc-orange)]"
          />
          <span>
            Apply detected key (
            <span className="mc-mono">
              {result.key_root} {keyModeLabel}
            </span>
            )
          </span>
        </label>
        <label className="mc-hit-target flex min-h-6 cursor-pointer items-center gap-2 py-0.5">
          <input
            type="checkbox"
            checked={applyChords}
            disabled={!hasDetectedChords}
            onChange={(event) => setApplyChords(event.target.checked)}
            className="h-4 w-4 shrink-0 accent-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40"
          />
          <span className={hasDetectedChords ? "" : "text-[var(--mc-text-placeholder)]"}>
            {hasDetectedChords
              ? `Apply inferred chords (${result.chords.filter(Boolean).join(" – ")})`
              : "Apply inferred chords (none detected)"}
          </span>
        </label>
      </div>

      {/* Footer actions */}
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-[var(--mc-control-h-dialog)] rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg-elevated)] px-3.5 text-[11px] font-semibold text-[var(--mc-text-body)] transition hover:bg-[var(--mc-control-bg-hover)]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={selectedCount === 0}
          onClick={() =>
            onConfirm({
              mode,
              selectedTrackIds,
              applyBpm,
              applyKey,
              applyChords: applyChords && hasDetectedChords,
            })
          }
          className="h-[var(--mc-control-h-dialog)] rounded-[var(--mc-radius-standard)] border border-[var(--mc-orange-border)] bg-[var(--mc-orange)] px-3.5 text-[11px] font-bold text-[var(--mc-shell)] transition hover:bg-[var(--mc-orange-hover)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

export function MidiImportDialog({
  result,
  hasExistingTracks,
  isDirty = false,
  modeLabels,
  instrumentById,
  onClose,
  onConfirm,
}: MidiImportDialogProps) {
  const formKey = result
    ? `${result.filename}:${result.tracks.map((t) => t.id).join(",")}`
    : "closed";

  return (
    <ModalDialog
      open={result !== null}
      openKey={formKey}
      onClose={onClose}
      closeOnBackdropClick
      ariaLabelledBy="midi-import-dialog-title"
      className="m-auto w-full max-w-md rounded-[var(--mc-radius-dialog)] border border-[var(--mc-border-default)] bg-[var(--mc-dialog-bg)] p-5 text-[var(--mc-text-body)] shadow-2xl backdrop:bg-black/75"
    >
      {result && (
        <MidiImportForm
          key={formKey}
          result={result}
          hasExistingTracks={hasExistingTracks}
          isDirty={isDirty}
          modeLabels={modeLabels}
          instrumentById={instrumentById}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      )}
    </ModalDialog>
  );
}
