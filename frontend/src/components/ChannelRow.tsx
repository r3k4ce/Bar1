import { Copy, Download, Loader2, Pencil, Piano, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { PlayheadStore } from "../audio/playheadStore";
import { getLockedBarState } from "../music/barLocks";
import { getTrackAccentColor } from "../music/pianoRollOps";
import { canShiftOctave, formatPitchRange } from "../music/pitch";
import { getTrackBusyLabel, type TrackBusyMode } from "../music/trackRoles";
import type {
  InstrumentOption,
  LoopBars,
  TrackData,
} from "../types/music";
import { InstrumentOptions } from "./InstrumentOptions";
import { NoteStrip } from "./NoteStrip";
import { VolumeKnob } from "./VolumeKnob";

export interface ChannelRowProps {
  track: TrackData;
  displayBars: LoopBars;
  index: number;
  instrument?: InstrumentOption;
  instruments?: InstrumentOption[];
  isAudible?: boolean;
  canUndo: boolean;
  isBusy: boolean;
  busyMode?: TrackBusyMode;
  isSelected: boolean;
  isEditingNotes?: boolean;
  isPlaying: boolean;
  currentBeat?: number;
  playheadStore?: PlayheadStore;
  onToggleMute(trackId: string): void;
  onToggleSolo(trackId: string): void;
  onVolumeChange(trackId: string, volume: number): void;
  onShiftOctave(trackId: string, deltaOctaves: number): void;
  onExtend(track: TrackData): void;
  onRegenerate(track: TrackData): void;
  onUndo(trackId: string): void;
  onDelete(trackId: string): void;
  onDownloadMidi(track: TrackData): void;
  onSelect(trackId: string): void;
  onEditNotes?(trackId: string): void;
  onChangeInstrument?(trackId: string, instrumentId: string): void;
  onRename?(trackId: string, name: string): void;
  onDuplicate?(trackId: string): void;
  onToggleBarLock?: (trackId: string, barIndex: number) => void;
}

const ACTION_BUTTON_CLASS =
  "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-[#34343a] bg-[#2a2a2e] text-[#9a9a9a] transition hover:border-[#52525b] hover:bg-[#3a3a3e] hover:text-[#f0f0f0] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35";

const OCTAVE_BUTTON_CLASS =
  "mc-mono inline-flex h-6 w-6 shrink-0 items-center justify-center text-[12px] leading-none text-[#bdbdbd] transition hover:bg-[#353535] hover:text-[#f0f0f0] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-30";

export const ChannelRow = memo(function ChannelRow({
  track,
  displayBars,
  index,
  instrument,
  instruments,
  isAudible,
  canUndo,
  isBusy,
  busyMode = "refine",
  isSelected,
  isEditingNotes = false,
  isPlaying,
  currentBeat,
  playheadStore,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onShiftOctave,
  onExtend,
  onRegenerate,
  onUndo,
  onDelete,
  onDownloadMidi,
  onSelect,
  onEditNotes,
  onChangeInstrument,
  onRename,
  onDuplicate,
  onToggleBarLock,
}: ChannelRowProps) {
  const [isRenaming, setIsRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const cancelRenameRef = useRef(false);

  const handleToggleBarLock = useCallback(
    (barIndex: number) => {
      onToggleBarLock?.(track.id, barIndex);
    },
    [onToggleBarLock, track.id],
  );
  const accentColor = getTrackAccentColor(index);
  const instrumentLabel = instrument?.label ?? track.instrument_id;
  const pitchRange = formatPitchRange(track.notes);
  const canShiftDown = canShiftOctave(track.notes, -1);
  const canShiftUp = canShiftOctave(track.notes, 1);
  const isSilenced = !(isAudible ?? !track.muted);
  const isSoloDimmed = !track.muted && isSilenced;
  const { lockedBarIndices: lockedBars } = useMemo(
    () => getLockedBarState(track.locked_bars, track.bars),
    [track.locked_bars, track.bars],
  );
  const hasLockedBars = lockedBars.length > 0;
  const allBarsLocked = lockedBars.length >= track.bars;

  const startRename = () => {
    if (!onRename || isBusy) {
      return;
    }
    cancelRenameRef.current = false;
    setNameDraft(track.name);
    setIsRenaming(true);
  };

  const commitRename = () => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      setIsRenaming(false);
      return;
    }
    const clean = nameDraft.trim();
    setIsRenaming(false);
    if (clean && clean !== track.name) {
      onRename?.(track.id, clean);
    }
  };

  const handleRowKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && event.target === event.currentTarget) {
      event.preventDefault();
      onSelect(track.id);
    }
  };

  return (
    <div
      tabIndex={0}
      aria-pressed={isSelected}
      aria-label={`Select ${track.name}`}
      onClick={() => onSelect(track.id)}
      onKeyDown={handleRowKeyDown}
      className={`group relative flex cursor-pointer items-center gap-1.5 border-b border-[#242424] px-1.5 py-1.5 outline-none transition-colors last:border-b-0 focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-[#9a9a9a] ${
        isSelected
          ? "bg-[#333333] shadow-[inset_2px_0_0_var(--mc-orange)]"
          : "bg-[#2a2a2a] hover:bg-[#2e2e2e]"
      }`}
    >
      <div className="flex w-[256px] shrink-0 items-center gap-2">
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-pressed={track.muted}
            aria-label={`Mute ${track.name}`}
            data-solo-dimmed={isSoloDimmed ? "true" : undefined}
            title={
              track.muted
                ? `Unmute ${track.name}`
                : isSoloDimmed
                  ? "Muted by solo on another track"
                  : `Mute ${track.name}`
            }
            onClick={(event) => {
              event.stopPropagation();
              onToggleMute(track.id);
            }}
            className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] border text-[11px] font-bold leading-none transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)] ${
              track.muted
                ? "border-[#6e333c] bg-[#46252a] text-[#e5989b] hover:border-[#8c434e]"
                : isSoloDimmed
                  ? "border-[#3a4236] bg-[#30362d] text-[#7c8a76]"
                  : "border-[#3f6d24] bg-[#57b447] text-[#102009] shadow-[0_0_6px_rgba(87,180,71,0.35)] hover:bg-[#62c251]"
            }`}
          >
            M
          </button>

          <button
            type="button"
            aria-pressed={track.solo}
            aria-label={`Solo ${track.name}`}
            title={track.solo ? `Unsolo ${track.name}` : `Solo ${track.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSolo(track.id);
            }}
            className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] border text-[11px] font-bold leading-none transition focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)] ${
              track.solo
                ? "border-[#3f6d24] bg-[#57b447] text-[#102009]"
                : "border-[#34343a] bg-[#2a2a2e] text-[#8a8a8a] hover:border-[#52525b] hover:text-[#e2e2e2]"
            }`}
          >
            S
          </button>

          <span className="ml-0.5 shrink-0" onClick={(event) => event.stopPropagation()}>
            <VolumeKnob
              volume={track.volume}
              size="md"
              label={`Volume for ${track.name}`}
              onVolumeChange={(volume) => onVolumeChange(track.id, volume)}
            />
          </span>
        </div>

        <div
          className="flex min-w-0 flex-1 flex-col justify-center gap-1"
          title={track.musical_summary || undefined}
        >
          {isRenaming ? (
            <input
              type="text"
              aria-label={`Rename ${track.name}`}
              value={nameDraft}
              autoFocus
              maxLength={80}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => setNameDraft(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={commitRename}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  commitRename();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelRenameRef.current = true;
                  setIsRenaming(false);
                }
              }}
              className="h-6 w-full min-w-0 rounded-[2px] border border-[var(--mc-orange)] bg-[#1c1c20] px-1.5 text-[11px] font-semibold text-[#f4f4f5] outline-none"
            />
          ) : (
            <div className="flex min-w-0 items-center gap-1">
              <b
                onDoubleClick={(event) => {
                  if (!onRename || isBusy) {
                    return;
                  }
                  event.stopPropagation();
                  startRename();
                }}
                title={onRename ? "Double-click to rename" : undefined}
                className="min-w-0 flex-1 truncate text-[11px] font-semibold leading-tight text-[#ececec]"
              >
                {track.name}
              </b>
              {onRename && (
                <button
                  type="button"
                  disabled={isBusy}
                  aria-label={`Rename track ${track.name}`}
                  title={`Rename ${track.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    startRename();
                  }}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-transparent text-[#8a8a8a] opacity-0 transition hover:border-[#3f3f46] hover:bg-[#3a3a3a] hover:text-[var(--mc-orange)] group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {instruments && instruments.length > 0 && onChangeInstrument ? (
            <select
              aria-label={`Instrument for ${track.name}`}
              value={track.instrument_id}
              disabled={isBusy}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => onChangeInstrument(track.id, event.target.value)}
              className="h-6 w-full min-w-0 cursor-pointer rounded-[2px] border border-[#242424] bg-[#1e1e22] px-1.5 text-[10.5px] text-[#c8c8cc] outline-none transition hover:border-[#4b4b54] hover:text-[#f0f0f0] focus-visible:border-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <InstrumentOptions
                instruments={instruments}
                optgroupClassName="bg-[#18181c] text-[#a1a1aa]"
                optionClassName="bg-[#18181c] text-[#e4e4e7]"
              />
            </select>
          ) : (
            <span className="block truncate text-[10.5px] leading-tight text-[#9a9a9a]">
              {instrumentLabel}
            </span>
          )}
        </div>
      </div>

      <div
        onDoubleClick={(event) => {
          event.stopPropagation();
          if (!isBusy) {
            onEditNotes?.(track.id);
          }
        }}
        className={`group/strip relative min-w-0 flex-1 ${isSilenced ? "opacity-50" : ""}`}
      >
        <NoteStrip
          trackName={track.name}
          trackBars={track.bars}
          displayBars={displayBars}
          notes={track.notes}
          lockedBars={lockedBars}
          isBusy={isBusy}
          currentBeat={currentBeat}
          playheadStore={playheadStore}
          isPlaying={isPlaying}
          muted={isSilenced}
          accentColor={accentColor}
          onToggleBarLock={onToggleBarLock ? handleToggleBarLock : undefined}
        />
        {onEditNotes && !isBusy && (
          <button
            type="button"
            aria-label={`Open Piano Roll for ${track.name}`}
            title={`Open Piano Roll for ${track.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onEditNotes(track.id);
            }}
            className="pointer-events-none absolute right-2 top-1/2 z-10 inline-flex min-h-6 -translate-y-1/2 items-center rounded-full border border-[#4a4e5a] bg-[#1a1c22]/95 px-2.5 py-1 text-[10px] font-medium leading-none text-[#f0f0f0] opacity-0 shadow-md transition hover:border-[var(--mc-orange)]/70 hover:text-[var(--mc-orange)] group-hover/strip:pointer-events-auto group-hover/strip:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)]"
          >
            Edit Notes
          </button>
        )}
        {isBusy && (
          <span
            role="status"
            aria-label={getTrackBusyLabel(busyMode, track.name)}
            className="absolute inset-0 flex items-center justify-center rounded-[2px] bg-black/45"
          >
            <Loader2 className="h-4 w-4 animate-spin text-[var(--mc-green)]" aria-hidden="true" />
          </span>
        )}
      </div>

      <div className="flex w-[172px] shrink-0 flex-col justify-center gap-1">
        <div className="flex items-center gap-1">
          <div
            onClick={(event) => event.stopPropagation()}
            className="flex w-[28px] shrink-0 items-center justify-center"
          >
            {track.bars === 4 ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onExtend(track)}
                title="Extend to 8 bars with AI variation"
                aria-label={`Extend ${track.name} to 8 bars`}
                className="mc-mono inline-flex h-6 w-full items-center justify-center rounded-[2px] border border-[#3a3a3a] bg-[#222222] text-[10px] font-semibold leading-none text-[#e8c47a] transition hover:border-[var(--mc-orange)] hover:bg-[#353535] hover:text-[#ffd894] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                +4
              </button>
            ) : (
              <span
                aria-label="8-bar track"
                title="8-bar track"
                className="mc-mono inline-flex h-6 w-full items-center justify-center rounded-[2px] border border-[#2a2a2a] bg-[#202020] text-[9.5px] font-semibold leading-none text-[#8a8a8a]"
              >
                8B
              </span>
            )}
          </div>

          <div
            onClick={(event) => event.stopPropagation()}
            className="flex min-w-0 flex-1 items-center justify-between rounded-[2px] border border-[#242424] bg-[#222222]"
          >
            <button
              type="button"
              disabled={isBusy || !canShiftDown}
              onClick={() => onShiftOctave(track.id, -1)}
              title="Shift down 1 octave"
              aria-label={`Octave down for ${track.name}`}
              className={OCTAVE_BUTTON_CLASS}
            >
              −
            </button>
            <span
              title={`Pitch range: ${pitchRange}`}
              className="mc-mono min-w-0 flex-1 truncate px-1 text-center text-[10px] leading-none text-[#b4b4b4]"
            >
              {pitchRange}
            </span>
            <button
              type="button"
              disabled={isBusy || !canShiftUp}
              onClick={() => onShiftOctave(track.id, 1)}
              title="Shift up 1 octave"
              aria-label={`Octave up for ${track.name}`}
              className={OCTAVE_BUTTON_CLASS}
            >
              +
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            disabled={isBusy}
            aria-pressed={isEditingNotes}
            onClick={(event) => {
              event.stopPropagation();
              onEditNotes?.(track.id);
            }}
            title="Open Piano Roll"
            aria-label={`Edit notes for ${track.name}`}
            className={`${ACTION_BUTTON_CLASS} ${
              isEditingNotes
                ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]"
                : ""
            }`}
          >
            <Piano className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={isBusy || allBarsLocked}
            onClick={(event) => {
              event.stopPropagation();
              onRegenerate(track);
            }}
            title={
              allBarsLocked
                ? "All bars are locked — unlock a bar to regenerate"
                : hasLockedBars
                  ? "Regenerate unlocked bars"
                  : "Regenerate part from original prompt"
            }
            aria-label={`Regenerate ${track.name}`}
            className={ACTION_BUTTON_CLASS}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canUndo || isBusy}
            onClick={(event) => {
              event.stopPropagation();
              onUndo(track.id);
            }}
            title="Undo last edit"
            aria-label={`Undo ${track.name}`}
            className={ACTION_BUTTON_CLASS}
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onDownloadMidi(track);
            }}
            title="Download single-track .mid"
            aria-label={`Download MIDI for ${track.name}`}
            className={ACTION_BUTTON_CLASS}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          {onDuplicate && (
            <button
              type="button"
              disabled={isBusy}
              onClick={(event) => {
                event.stopPropagation();
                onDuplicate(track.id);
              }}
              title="Duplicate track"
              aria-label={`Duplicate ${track.name}`}
              className={ACTION_BUTTON_CLASS}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={(event) => {
              event.stopPropagation();
              onDelete(track.id);
            }}
            title="Remove track"
            aria-label={`Delete ${track.name}`}
            className={`${ACTION_BUTTON_CLASS} hover:text-[#ff9e9e]`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
});
