import { Copy, Download, Loader2, Piano, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { canShiftOctave, formatPitchRange } from "../music/pitch";
import { TRACK_ACCENT_PALETTE } from "../music/pianoRollOps";
import type {
  InstrumentCategory,
  InstrumentOption,
  LoopBars,
  TrackData,
} from "../types/music";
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
  busyMode?: "refine" | "regenerate" | "extend";
  isSelected: boolean;
  isEditingNotes?: boolean;
  isPlaying: boolean;
  currentBeat: number;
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

const CATEGORIES: readonly InstrumentCategory[] = [
  "Keys",
  "Bass",
  "Guitar",
  "Orchestral",
  "Synth",
];

const ACTION_BUTTON_CLASS =
  "inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] border border-transparent text-[#8a8a8a] transition hover:border-[#2a2a2a] hover:bg-[#3a3a3a] hover:text-[#e2e2e2] disabled:cursor-not-allowed disabled:opacity-35";

const OCTAVE_BUTTON_CLASS =
  "mc-mono inline-flex h-[18px] w-[18px] items-center justify-center text-[11px] leading-none text-[#bdbdbd] transition hover:bg-[#353535] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-30";

export function ChannelRow({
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

  const accentColor = TRACK_ACCENT_PALETTE[index % TRACK_ACCENT_PALETTE.length] ?? "#4fc76a";
  const instrumentLabel = instrument?.label ?? track.instrument_id;
  const pitchRange = formatPitchRange(track.notes);
  const canShiftDown = canShiftOctave(track.notes, -1);
  const canShiftUp = canShiftOctave(track.notes, 1);
  const isSilenced = !(isAudible ?? !track.muted);
  const isSoloDimmed = !track.muted && isSilenced;
  const lockedBars = track.locked_bars ?? [];
  const hasLockedBars = lockedBars.length > 0;
  const allBarsLocked = lockedBars.length >= track.bars;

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
      className={`group relative flex cursor-pointer items-center gap-1.5 border-b border-[#242424] px-1.5 py-1 outline-none transition-colors last:border-b-0 focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-[#9a9a9a] ${
        isSelected
          ? "bg-[#333333] shadow-[inset_2px_0_0_var(--mc-orange)]"
          : "bg-[#2a2a2a] hover:bg-[#2e2e2e]"
      }`}
    >
      <div className="flex w-[212px] shrink-0 items-center gap-1.5">
      <div
        role="button"
        tabIndex={0}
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
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            onToggleMute(track.id);
          }
        }}
        className={`h-[9px] w-[9px] shrink-0 cursor-pointer rounded-[2px] border outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[#9a9a9a] ${
          track.muted
            ? "border-[#5c2f36]"
            : isSoloDimmed
              ? "border-[#3a4236]"
              : "border-[#3f6d24]"
        }`}
        style={
          track.muted
            ? { backgroundColor: "#46252a" }
            : isSoloDimmed
              ? { backgroundColor: "#30362d" }
              : { backgroundColor: "#57b447", boxShadow: "0 0 4px rgba(87, 180, 71, 0.6)" }
        }
      />

      <button
        type="button"
        aria-pressed={track.solo}
        aria-label={`Solo ${track.name}`}
        title={track.solo ? `Unsolo ${track.name}` : `Solo ${track.name}`}
        onClick={(event) => {
          event.stopPropagation();
          onToggleSolo(track.id);
        }}
        className={`h-[14px] w-[14px] shrink-0 rounded-[2px] border text-[8.5px] font-bold leading-none transition ${
          track.solo
            ? "border-[#3f6d24] bg-[#57b447] text-[#16240d]"
            : "border-[#2a2a2a] bg-[#3a3a3a] text-[#8a8a8a] hover:text-[#d6d6d6]"
        }`}
      >
        S
      </button>

      <span className="shrink-0" onClick={(event) => event.stopPropagation()}>
        <VolumeKnob
          volume={track.volume}
          label={`Volume for ${track.name}`}
          onVolumeChange={(volume) => onVolumeChange(track.id, volume)}
        />
      </span>

      <div
        className="min-w-0 flex-1 flex items-center gap-1 text-[10px] leading-tight text-[#e2e2e2]"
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
            className="h-[18px] min-w-0 flex-1 rounded-[2px] border border-[var(--mc-orange)] bg-[#1c1c20] px-1 text-[10px] font-semibold text-[#f4f4f5] outline-none"
          />
        ) : (
          <div className="min-w-0 flex-1 truncate">
            <b
              onDoubleClick={(event) => {
                if (!onRename || isBusy) {
                  return;
                }
                event.stopPropagation();
                cancelRenameRef.current = false;
                setNameDraft(track.name);
                setIsRenaming(true);
              }}
              title={onRename ? "Double-click to rename" : undefined}
              className="font-semibold"
            >
              {track.name}
            </b>
            {instruments && instruments.length > 0 && onChangeInstrument ? (
              <span className="text-[#8a8a8a]">
                {" · "}
                <select
                  aria-label={`Instrument for ${track.name}`}
                  value={track.instrument_id}
                  disabled={isBusy}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => onChangeInstrument(track.id, event.target.value)}
                  className="max-w-[78px] cursor-pointer truncate bg-transparent text-[9.5px] text-[#9a9a9a] outline-none transition hover:text-[#e2e2e2] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {CATEGORIES.map((category) => {
                    const items = instruments.filter((item) => item.category === category);
                    if (items.length === 0) {
                      return null;
                    }
                    return (
                      <optgroup key={category} label={category} className="bg-[#18181c] text-[#a1a1aa]">
                        {items.map((item) => (
                          <option
                            key={item.id}
                            value={item.id}
                            className="bg-[#18181c] text-[#e4e4e7]"
                          >
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </span>
            ) : (
              <span className="text-[#8a8a8a]"> · {instrumentLabel}</span>
            )}
          </div>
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
        className={`relative min-w-0 flex-1 ${isSilenced ? "opacity-50" : ""}`}
      >
        <NoteStrip
          trackName={track.name}
          trackBars={track.bars}
          displayBars={displayBars}
          notes={track.notes}
          lockedBars={lockedBars}
          isBusy={isBusy}
          currentBeat={currentBeat}
          isPlaying={isPlaying}
          muted={isSilenced}
          accentColor={accentColor}
          onToggleBarLock={
            onToggleBarLock ? (barIndex) => onToggleBarLock(track.id, barIndex) : undefined
          }
        />
        {isBusy && (
          <span
            role="status"
            aria-label={
              busyMode === "extend"
                ? `Extending ${track.name}`
                : busyMode === "regenerate"
                  ? `Regenerating ${track.name}`
                  : `Refining ${track.name}`
            }
            className="absolute inset-0 flex items-center justify-center rounded-[2px] bg-black/45"
          >
            <Loader2 className="h-4 w-4 animate-spin text-[var(--mc-green)]" aria-hidden="true" />
          </span>
        )}
      </div>

      <div className="flex w-[242px] shrink-0 items-center justify-end gap-1.5">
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
            className="mc-mono inline-flex h-[18px] w-full items-center justify-center rounded-[2px] border border-[#3a3a3a] bg-[#222222] text-[9px] font-semibold leading-none text-[#e8c47a] transition hover:border-[var(--mc-orange)] hover:bg-[#353535] hover:text-[#ffd894] disabled:cursor-not-allowed disabled:opacity-35"
          >
            +4
          </button>
        ) : (
          <span
            aria-label="8-bar track"
            title="8-bar track"
            className="mc-mono inline-flex h-[18px] w-full items-center justify-center rounded-[2px] border border-[#2a2a2a] bg-[#202020] text-[8.5px] font-semibold leading-none text-[#8a8a8a]"
          >
            8B
          </span>
        )}
      </div>

      <div
        onClick={(event) => event.stopPropagation()}
        className="flex w-[84px] shrink-0 items-center justify-between rounded-[2px] border border-[#242424] bg-[#222222]"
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
          className="mc-mono min-w-0 flex-1 truncate px-1 text-center text-[9px] leading-none text-[#a8a8a8]"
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

      <div className="flex shrink-0 items-center gap-0.5">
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
            isEditingNotes ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]" : ""
          }`}
        >
          <Piano className="h-3 w-3" aria-hidden="true" />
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
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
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
          <Undo2 className="h-3 w-3" aria-hidden="true" />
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
          <Download className="h-3 w-3" aria-hidden="true" />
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
            <Copy className="h-3 w-3" aria-hidden="true" />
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
          <Trash2 className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
      </div>
    </div>
  );
}
