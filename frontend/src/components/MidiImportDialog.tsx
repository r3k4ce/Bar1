import { AlertTriangle, FileMusic, X } from "lucide-react";
import { useState } from "react";
import type { ImportMidiResponse, InstrumentOption, KeyMode } from "../types/music";
import { ModalDialog } from "./ModalDialog";

export type MidiImportMode = "replace" | "append";

export interface MidiImportCommitOptions {
  mode: MidiImportMode;
  applyBpm: boolean;
  applyKey: boolean;
  applyChords: boolean;
}

export interface MidiImportDialogProps {
  result: ImportMidiResponse | null;
  hasExistingTracks: boolean;
  modeLabels: Record<KeyMode, string>;
  instrumentById: (id: string) => InstrumentOption | undefined;
  onClose: () => void;
  onConfirm: (options: MidiImportCommitOptions) => void;
}

interface MidiImportFormProps {
  result: ImportMidiResponse;
  hasExistingTracks: boolean;
  modeLabels: Record<KeyMode, string>;
  instrumentById: (id: string) => InstrumentOption | undefined;
  onClose: () => void;
  onConfirm: (options: MidiImportCommitOptions) => void;
}

function MidiImportForm({
  result,
  hasExistingTracks,
  modeLabels,
  instrumentById,
  onClose,
  onConfirm,
}: MidiImportFormProps) {
  const hasDetectedChords = result.chords.some((chord) => chord.trim().length > 0);
  const [mode, setMode] = useState<MidiImportMode>("replace");
  const [applyBpm, setApplyBpm] = useState(true);
  const [applyKey, setApplyKey] = useState(true);
  const [applyChords, setApplyChords] = useState(hasDetectedChords);

  const keyModeLabel = modeLabels[result.key_mode] ?? result.key_mode;

  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--mc-orange)]/40 bg-[var(--mc-orange)]/10 text-[var(--mc-orange)]">
            <FileMusic className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2
              id="midi-import-dialog-title"
              className="text-[14px] font-bold tracking-[0.02em] text-[#f4f4f5]"
            >
              Import MIDI
            </h2>
            <p className="mc-mono truncate text-[11px] text-[#a1a1aa]" title={result.filename}>
              {result.filename}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close import dialog"
          onClick={onClose}
          className="rounded-[4px] p-1 text-[#a1a1aa] transition hover:bg-[#2a2a30] hover:text-[#f4f4f5]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Detected metadata summary */}
      <div className="mt-3.5 grid grid-cols-4 gap-1.5 rounded-[6px] border border-[#2d2d34] bg-[#151519] p-2">
        <div className="text-center">
          <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[#8a8a94]">
            Tracks
          </div>
          <div className="mc-mono mt-0.5 text-[12px] font-bold text-[#f4f4f5]">
            {result.tracks.length}
          </div>
        </div>
        <div className="text-center">
          <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[#8a8a94]">
            Tempo
          </div>
          <div className="mc-mono mt-0.5 text-[12px] font-bold text-[#f4f4f5]">
            {result.bpm} BPM
          </div>
        </div>
        <div className="text-center">
          <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[#8a8a94]">
            Key
          </div>
          <div className="mc-mono mt-0.5 text-[12px] font-bold text-[#f4f4f5]">
            {result.key_root} {keyModeLabel}
          </div>
        </div>
        <div className="text-center">
          <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[#8a8a94]">
            Length
          </div>
          <div className="mc-mono mt-0.5 text-[12px] font-bold text-[#f4f4f5]">
            {result.bars} Bars
          </div>
        </div>
      </div>

      {/* Warnings */}
      {result.warnings.length > 0 && (
        <div
          role="status"
          aria-label="Import warnings"
          className="mt-3 rounded-[6px] border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200"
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

      {/* Track preview list */}
      <div className="mt-3">
        <div
          id="midi-import-tracks-heading"
          className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8a8a94]"
        >
          Detected tracks ({result.tracks.length})
        </div>
        <div
          role="region"
          tabIndex={0}
          aria-labelledby="midi-import-tracks-heading"
          className="mc-focus-ring mt-1.5 max-h-40 overflow-y-auto rounded-[6px] border border-[#2d2d34] bg-[#151519] p-1.5"
        >
          <ul className="space-y-1">
            {result.tracks.map((track) => {
              const instrumentLabel =
                instrumentById(track.instrument_id)?.label ?? track.instrument_id;
              return (
                <li
                  key={track.id}
                  className="flex items-center justify-between gap-2 rounded-[4px] bg-[#1e1e24] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#f4f4f5]">{track.name}</div>
                    <div className="truncate text-[10px] text-[#9a9aa4]">{instrumentLabel}</div>
                  </div>
                  <span className="mc-mono shrink-0 rounded-[3px] border border-[#32323a] bg-[#151519] px-1.5 py-0.5 text-[10px] text-[#d4d4d8]">
                    {track.notes.length} {track.notes.length === 1 ? "note" : "notes"}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {/* Mode selector */}
      <fieldset className="mt-3.5">
        <legend className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8a8a94]">
          Import mode
        </legend>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <label
            className={`flex cursor-pointer items-center gap-2 rounded-[6px] border px-2.5 py-2 text-[11px] font-semibold transition ${
              mode === "replace"
                ? "border-[var(--mc-orange)] bg-[var(--mc-orange)]/10 text-[#f4f4f5]"
                : "border-[#2f2f36] bg-[#18181d] text-[#a1a1aa] hover:border-[#44444e]"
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
            className={`flex cursor-pointer items-center gap-2 rounded-[6px] border px-2.5 py-2 text-[11px] font-semibold transition ${
              mode === "append"
                ? "border-[var(--mc-orange)] bg-[var(--mc-orange)]/10 text-[#f4f4f5]"
                : "border-[#2f2f36] bg-[#18181d] text-[#a1a1aa] hover:border-[#44444e]"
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

      {/* Metadata toggles */}
      <div className="mt-3 space-y-1.5 rounded-[6px] border border-[#2d2d34] bg-[#151519] p-2.5 text-[11px] text-[#d4d4d8]">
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
          <span className={hasDetectedChords ? "" : "text-[#71717a]"}>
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
          className="h-[30px] rounded-[6px] border border-[#34343a] bg-[#26262b] px-3.5 text-[11px] font-semibold text-[#d4d4d8] transition hover:bg-[#303036]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() =>
            onConfirm({
              mode,
              applyBpm,
              applyKey,
              applyChords: applyChords && hasDetectedChords,
            })
          }
          className="h-[30px] rounded-[6px] border border-[#c97a1d] bg-[var(--mc-orange)] px-3.5 text-[11px] font-bold text-[#141416] transition hover:bg-[#ffb057]"
        >
          Import {result.tracks.length} {result.tracks.length === 1 ? "Track" : "Tracks"}
        </button>
      </div>
    </div>
  );
}

export function MidiImportDialog({
  result,
  hasExistingTracks,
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
      className="m-auto w-full max-w-md rounded-[10px] border border-[#34343a] bg-[#1c1c20] p-5 text-[#e8e8e8] shadow-2xl backdrop:bg-black/75"
    >
      {result && (
        <MidiImportForm
          key={formKey}
          result={result}
          hasExistingTracks={hasExistingTracks}
          modeLabels={modeLabels}
          instrumentById={instrumentById}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      )}
    </ModalDialog>
  );
}
