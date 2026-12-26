import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  GripVertical,
  Loader2,
  Pencil,
  Piano,
  RefreshCw,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { PlayheadStore } from "../audio/playheadStore";
import { getLockedBarState } from "../music/barLocks";
import { getTrackAccentColor } from "../music/pianoRollOps";
import { canShiftOctave, formatPitchRange } from "../music/pitch";
import { getTrackBusyLabel, type TrackBusyMode } from "../music/trackRoles";
import { useAnnounceOnChange } from "../state/useLiveAnnouncer";
import type {
  InstrumentOption,
  LoopBars,
  TrackData,
} from "../types/music";
import { ButtonLabel } from "./ButtonLabel";
import { IconButton } from "./IconButton";
import { InstrumentOptions } from "./InstrumentOptions";
import { NoteStrip } from "./NoteStrip";
import { PanKnob } from "./PanKnob";
import {
  RACK_CENTER_COL,
  RACK_LEFT_COL,
  RACK_RIGHT_COL,
  RACK_THREE_COL_ROW,
} from "./rackLayout";
import { StudioSelect } from "./StudioSelect";
import { TrackFxPopover } from "./TrackFxPopover";
import { VolumeKnob } from "./VolumeKnob";
import { useFocusReturn } from "./useFocusReturn";

export const TRACK_DRAG_MIME = "application/x-bar1-track-id";

export type TrackReorderControl = "handle" | "up" | "down";

export interface ChannelRowProps {
  track: TrackData;
  displayBars: LoopBars;
  index: number;
  totalTracks?: number;
  instrument?: InstrumentOption;
  instruments?: InstrumentOption[];
  isAudible?: boolean;
  canUndo: boolean;
  isBusy: boolean;
  busyMode?: TrackBusyMode;
  isExportingMidi?: boolean;
  isSelected: boolean;
  isEditingNotes?: boolean;
  isPlaying: boolean;
  currentBeat?: number;
  playheadStore?: PlayheadStore;
  canReorder?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  isDragging?: boolean;
  onToggleMute(trackId: string): void;
  onToggleSolo(trackId: string): void;
  onVolumeChange(trackId: string, volume: number): void;
  onPanChange?(trackId: string, pan: number): void;
  onReverbSendChange?(trackId: string, reverbSend: number): void;
  onEqLowChange?(trackId: string, eqLowDb: number): void;
  onEqHighChange?(trackId: string, eqHighDb: number): void;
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
  onCancelBusy?: (trackId: string) => void;
  onMoveTrack?: (trackId: string, direction: -1 | 1, source: TrackReorderControl) => void;
  onTrackDragStart?: (trackId: string, index: number, event: ReactDragEvent<HTMLElement>) => void;
  onTrackDragOver?: (index: number, event: ReactDragEvent<HTMLDivElement>) => void;
  onTrackDrop?: (index: number, event: ReactDragEvent<HTMLDivElement>) => void;
  onTrackDragEnd?: () => void;
}

const ACTION_BUTTON_CLASS =
  "rounded-[var(--mc-radius-compact)] border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] text-[var(--mc-text-secondary)] hover:border-[var(--mc-border-strong)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]";

const OCTAVE_BUTTON_CLASS =
  "mc-mono rounded-none text-[0.6875rem] leading-none text-[var(--mc-text-secondary)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)] disabled:opacity-30";

export const ChannelRow = memo(function ChannelRow({
  track,
  displayBars,
  index,
  totalTracks,
  instrument,
  instruments,
  isAudible,
  canUndo,
  isBusy,
  busyMode = "refine",
  isExportingMidi = false,
  isSelected,
  isEditingNotes = false,
  isPlaying,
  currentBeat,
  playheadStore,
  canReorder = false,
  canMoveUp = false,
  canMoveDown = false,
  isDragging = false,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onPanChange,
  onReverbSendChange,
  onEqLowChange,
  onEqHighChange,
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
  onCancelBusy,
  onMoveTrack,
  onTrackDragStart,
  onTrackDragOver,
  onTrackDrop,
  onTrackDragEnd,
}: ChannelRowProps) {
  const [isRenaming, setIsRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const cancelRenameRef = useRef(false);
  const renameOriginRef = useRef<"select" | "rename">("select");
  const rowRef = useRef<HTMLDivElement | null>(null);
  const selectButtonRef = useRef<HTMLButtonElement | null>(null);
  const renameButtonRef = useRef<HTMLButtonElement | null>(null);

  const {
    requestFocusReturn: requestRenameFocusReturn,
    suppressFocusReturn: suppressRenameFocusReturn,
  } = useFocusReturn({
    active: isRenaming,
    target: () =>
      renameOriginRef.current === "rename"
        ? (renameButtonRef.current ?? selectButtonRef.current)
        : selectButtonRef.current,
  });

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
  const busyLabel = getTrackBusyLabel(busyMode, track.name);
  useAnnounceOnChange(isBusy, busyLabel);

  const startRename = (origin: "select" | "rename") => {
    if (!onRename || isBusy) {
      return;
    }
    cancelRenameRef.current = false;
    renameOriginRef.current = origin;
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

  const showReorderControls = Boolean(onMoveTrack);
  const isReorderDisabled = !canReorder || isBusy || isRenaming;

  const handleDragHandleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (!isReorderDisabled && canMoveUp) {
        onMoveTrack?.(track.id, -1, "handle");
      }
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      if (!isReorderDisabled && canMoveDown) {
        onMoveTrack?.(track.id, 1, "handle");
      }
    }
  };

  return (
    <div
      ref={rowRef}
      data-track-id={track.id}
      onClick={() => onSelect(track.id)}
      onDragOver={onTrackDragOver ? (event) => onTrackDragOver(index, event) : undefined}
      onDrop={onTrackDrop ? (event) => onTrackDrop(index, event) : undefined}
      className={`group relative ${RACK_THREE_COL_ROW} cursor-pointer border-b border-[var(--mc-seam)] px-2 py-2 transition-colors last:border-b-0 lg:px-1.5 lg:py-1.5 ${
        isSelected
          ? "bg-[var(--mc-row-selected)] shadow-[inset_2px_0_0_var(--mc-orange)]"
          : "bg-[var(--mc-row)] hover:bg-[var(--mc-row-hover)]"
      } ${isDragging ? "opacity-50" : ""}`}
    >
      <div className={RACK_LEFT_COL}>
        <div className="flex shrink-0 items-center gap-0.5">
          {showReorderControls && (
            <div className="flex shrink-0 items-center gap-0">
              <IconButton
                disabled={isReorderDisabled}
                draggable={!isReorderDisabled}
                data-track-reorder-control={`${track.id}:handle`}
                aria-label={
                  totalTracks && totalTracks > 1
                    ? `Reorder ${track.name}, position ${index + 1} of ${totalTracks}`
                    : `Reorder ${track.name}`
                }
                title={
                  isBusy || isRenaming
                    ? "Track cannot be reordered right now"
                    : canReorder
                      ? "Drag to reorder, or press Up/Down arrow keys"
                      : "Add another track to reorder"
                }
                onClick={(event) => event.stopPropagation()}
                onKeyDown={handleDragHandleKeyDown}
                onDragStart={(event) => {
                  if (isReorderDisabled) {
                    event.preventDefault();
                    return;
                  }
                  if (rowRef.current && typeof event.dataTransfer.setDragImage === "function") {
                    event.dataTransfer.setDragImage(rowRef.current, 24, 20);
                  }
                  onTrackDragStart?.(track.id, index, event);
                }}
                onDragEnd={() => onTrackDragEnd?.()}
                className={`text-[var(--mc-text-muted)] hover:text-[var(--mc-text-primary)] ${
                  isReorderDisabled ? "" : "cursor-grab active:cursor-grabbing"
                }`}
              >
                <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
              <div className="flex shrink-0 flex-col">
                <IconButton
                  disabled={isReorderDisabled || !canMoveUp}
                  data-track-reorder-control={`${track.id}:up`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onMoveTrack?.(track.id, -1, "up");
                  }}
                  title={canMoveUp ? `Move ${track.name} up` : "Track is already at the top"}
                  aria-label={`Move ${track.name} up`}
                  className="text-[var(--mc-text-muted)] hover:text-[var(--mc-text-primary)]"
                >
                  <ArrowUp className="h-3 w-3" aria-hidden="true" />
                </IconButton>
                <IconButton
                  disabled={isReorderDisabled || !canMoveDown}
                  data-track-reorder-control={`${track.id}:down`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onMoveTrack?.(track.id, 1, "down");
                  }}
                  title={canMoveDown ? `Move ${track.name} down` : "Track is already at the bottom"}
                  aria-label={`Move ${track.name} down`}
                  className="text-[var(--mc-text-muted)] hover:text-[var(--mc-text-primary)]"
                >
                  <ArrowDown className="h-3 w-3" aria-hidden="true" />
                </IconButton>
              </div>
            </div>
          )}
          <IconButton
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
          >
            <span
              aria-hidden="true"
              className={`inline-flex h-[18px] w-[18px] items-center justify-center rounded-[var(--mc-radius-compact)] border text-[0.5625rem] font-bold leading-none transition ${
                track.muted
                  ? "border-[#e06c75] bg-[#4a1f26] text-[#ffd6db]"
                  : isSoloDimmed
                    ? "border-[#9aa893] bg-[#262b24] text-[#d8e2d3]"
                    : "border-[#3f6d24] bg-[#57b447] text-[#16240d] shadow-[0_0_4px_rgba(87,180,71,0.6)]"
              }`}
            >
              {track.muted ? (
                "M"
              ) : isSoloDimmed ? (
                "−"
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-[#16240d]" />
              )}
            </span>
          </IconButton>

          <IconButton
            aria-pressed={track.solo}
            aria-label={`Solo ${track.name}`}
            title={track.solo ? `Unsolo ${track.name}` : `Solo ${track.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSolo(track.id);
            }}
            className="group/solo"
          >
            <span
              aria-hidden="true"
              className={`inline-flex h-[18px] w-[18px] items-center justify-center rounded-[var(--mc-radius-compact)] border text-[0.5625rem] font-bold leading-none transition ${
                track.solo
                  ? "border-[#3f6d24] bg-[#57b447] text-[#16240d]"
                  : "border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] text-[var(--mc-text-secondary)] group-hover/solo:text-[var(--mc-text-primary)]"
              }`}
            >
              S
            </span>
          </IconButton>

          <span className="shrink-0" onClick={(event) => event.stopPropagation()}>
            <VolumeKnob
              volume={track.volume}
              size="sm"
              label={`Volume for ${track.name}`}
              onVolumeChange={(volume) => onVolumeChange(track.id, volume)}
            />
          </span>

          <span className="shrink-0" onClick={(event) => event.stopPropagation()}>
            <PanKnob
              pan={track.pan ?? 0}
              size="sm"
              label={`Pan for ${track.name}`}
              onPanChange={(pan) => onPanChange?.(track.id, pan)}
            />
          </span>

          <span className="shrink-0" onClick={(event) => event.stopPropagation()}>
            <TrackFxPopover
              trackName={track.name}
              reverbSend={track.reverb_send ?? 0}
              eqLowDb={track.eq_low_db ?? 0}
              eqHighDb={track.eq_high_db ?? 0}
              onReverbSendChange={(reverbSend) => onReverbSendChange?.(track.id, reverbSend)}
              onEqLowChange={(eqLowDb) => onEqLowChange?.(track.id, eqLowDb)}
              onEqHighChange={(eqHighDb) => onEqHighChange?.(track.id, eqHighDb)}
            />
          </span>
        </div>

        <div
          className="flex min-w-0 flex-1 flex-col justify-center gap-1 text-[0.6875rem] leading-tight text-[#e2e2e2]"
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
              onBlur={(event) => {
                if (event.relatedTarget) {
                  suppressRenameFocusReturn();
                }
                commitRename();
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  requestRenameFocusReturn();
                  commitRename();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelRenameRef.current = true;
                  requestRenameFocusReturn();
                  setIsRenaming(false);
                }
              }}
              className="mc-focus-ring min-h-[var(--mc-control-h-compact)] w-full min-w-0 rounded-[var(--mc-radius-compact)] border border-[var(--mc-orange)] bg-[var(--mc-control-bg)] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[var(--mc-text-primary)]"
            />
          ) : (
            <div className="group/title relative flex min-h-6 min-w-0 items-center">
              <button
                ref={selectButtonRef}
                type="button"
                aria-pressed={isSelected}
                aria-label={`Select ${track.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(track.id);
                }}
                onDoubleClick={(event) => {
                  if (!onRename || isBusy) {
                    return;
                  }
                  event.stopPropagation();
                  startRename("select");
                }}
                title={onRename ? "Click to select, double-click to rename" : `Select ${track.name}`}
                className="min-w-0 flex-1 truncate rounded-[var(--mc-radius-compact)] text-left font-semibold text-[var(--mc-text-primary)] outline-none transition hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)]"
              >
                {track.name}
              </button>
              {onRename && (
                <IconButton
                  ref={renameButtonRef}
                  disabled={isBusy}
                  aria-label={`Rename ${track.name}`}
                  title={`Rename ${track.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    startRename("rename");
                  }}
                  className={`pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-[var(--mc-text-muted)] opacity-0 transition hover:bg-[var(--mc-control-bg-hover)]! hover:text-[var(--mc-orange)] focus-visible:pointer-events-auto focus-visible:bg-[var(--mc-control-bg-hover)]! focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within/title:pointer-events-auto group-focus-within/title:opacity-100 ${
                    isSelected
                      ? "bg-[var(--mc-row-selected)]"
                      : "bg-[var(--mc-row)] group-hover:bg-[var(--mc-row-hover)]"
                  }`}
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                </IconButton>
              )}
            </div>
          )}

          {instruments && instruments.length > 0 && onChangeInstrument ? (
            <StudioSelect
              size="compact"
              aria-label={`Instrument for ${track.name}`}
              value={track.instrument_id}
              disabled={isBusy}
              wrapperClassName="w-full"
              selectClassName="w-full"
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => onChangeInstrument(track.id, event.target.value)}
            >
              <InstrumentOptions
                instruments={instruments}
                optgroupClassName="bg-[var(--mc-popover-bg)] text-[var(--mc-text-muted)]"
                optionClassName="bg-[var(--mc-popover-bg)] text-[var(--mc-text-body)]"
              />
            </StudioSelect>
          ) : (
            <span className="block truncate text-[0.65625rem] leading-tight text-[var(--mc-text-secondary)]">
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
        className={`group/strip relative ${RACK_CENTER_COL} overflow-x-auto lg:w-auto ${isSilenced ? "opacity-50" : ""}`}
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
            title={`Open Piano Roll for ${track.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onEditNotes(track.id);
            }}
            className="pointer-events-none absolute right-2 top-1/2 z-10 inline-flex min-h-6 -translate-y-1/2 items-center rounded-full border border-[#4a4e5a] bg-[#1a1c22]/95 px-2.5 py-1 text-[10px] font-medium leading-none text-[#f0f0f0] opacity-0 shadow-md transition hover:border-[var(--mc-orange)]/70 hover:text-[var(--mc-orange)] group-hover/strip:pointer-events-auto group-hover/strip:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--mc-orange)]"
          >
            <ButtonLabel visible="Edit Notes" srSuffix={`open Piano Roll for ${track.name}`} />
          </button>
        )}
        {isBusy && (
          <span
            role="status"
            aria-label={busyLabel}
            className="absolute inset-0 flex items-center justify-center gap-2 rounded-[2px] bg-black/50"
          >
            <Loader2 className="h-4 w-4 animate-spin text-[var(--mc-green)]" aria-hidden="true" />
            {onCancelBusy && (
              <button
                type="button"
                aria-label={`Cancel ${track.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onCancelBusy(track.id);
                }}
                className="inline-flex h-[18px] items-center gap-0.5 rounded-[2px] border border-[#52525b] bg-[#1e1e24]/95 px-1.5 text-[9px] font-semibold text-[#e4e4e7] transition hover:border-rose-400/70 hover:bg-rose-500/20 hover:text-rose-200"
              >
                <X className="h-2.5 w-2.5" aria-hidden="true" />
                Cancel
              </button>
            )}
          </span>
        )}
      </div>

      <div className={RACK_RIGHT_COL}>
      <div className="flex shrink-0 items-center gap-1.5">
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex min-w-[1.75rem] shrink-0 items-center justify-center"
      >
        {track.bars === 4 ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onExtend(track)}
            title="Extend to 8 bars with AI variation"
            aria-label={`+4 bars, extend ${track.name} to 8 bars`}
            className="mc-hit-target mc-mono inline-flex min-h-[var(--mc-control-h-compact)] w-full items-center justify-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg)] px-1 py-0.5 text-[0.5625rem] font-semibold leading-none text-[#e8c47a] transition hover:border-[var(--mc-orange)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[#ffd894] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-35"
          >
            +4
          </button>
        ) : (
          <span
            title="8-bar track"
            className="mc-mono inline-flex min-h-[var(--mc-control-h-compact)] w-full items-center justify-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)] px-1 py-0.5 text-[0.53125rem] font-semibold leading-none text-[var(--mc-text-muted)]"
          >
            <span aria-hidden="true">8B</span>
            <span className="sr-only">8-bar track</span>
          </span>
        )}
      </div>

      <div
        onClick={(event) => event.stopPropagation()}
        className="flex min-w-[6rem] shrink-0 items-center justify-between rounded-[var(--mc-radius-compact)] border border-[var(--mc-seam)] bg-[var(--mc-control-bg)]"
      >
        <IconButton
          disabled={isBusy || !canShiftDown}
          onClick={() => onShiftOctave(track.id, -1)}
          title="Shift down 1 octave"
          aria-label={`Octave down for ${track.name}`}
          className={OCTAVE_BUTTON_CLASS}
        >
          −
        </IconButton>
        <span
          title={`Pitch range: ${pitchRange}`}
          className="mc-mono min-w-0 flex-1 truncate px-0.5 text-center text-[0.5625rem] leading-none text-[#a8a8a8]"
        >
          {pitchRange}
        </span>
        <IconButton
          disabled={isBusy || !canShiftUp}
          onClick={() => onShiftOctave(track.id, 1)}
          title="Shift up 1 octave"
          aria-label={`Octave up for ${track.name}`}
          className={OCTAVE_BUTTON_CLASS}
        >
          +
        </IconButton>
      </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <IconButton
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
        </IconButton>
        <IconButton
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
                : "Regenerate track from original prompt"
          }
          aria-label={`Regenerate ${track.name}`}
          className={ACTION_BUTTON_CLASS}
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
        </IconButton>
        <IconButton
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
        </IconButton>
        <IconButton
          disabled={isExportingMidi}
          aria-busy={isExportingMidi || undefined}
          onClick={(event) => {
            event.stopPropagation();
            onDownloadMidi(track);
          }}
          title={isExportingMidi ? "Exporting MIDI…" : "Download single-track .mid"}
          aria-label={`Download MIDI for ${track.name}`}
          className={ACTION_BUTTON_CLASS}
        >
          {isExportingMidi ? (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-3 w-3" aria-hidden="true" />
          )}
        </IconButton>
        {onDuplicate && (
          <IconButton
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
          </IconButton>
        )}
        <IconButton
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
        </IconButton>
      </div>
      </div>
    </div>
  );
});
