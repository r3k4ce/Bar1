import { Play, Shuffle, Square, Trash2 } from "lucide-react";
import type { InstrumentOption, LoopBars, TrackData } from "../types/music";
import { ChannelRow } from "./ChannelRow";

export interface ChannelRackProps {
  displayBars: LoopBars;
  chords: string[];
  isSuggesting: boolean;
  isPreviewingChords?: boolean;
  previewChordBarIndex?: number | null;
  tracks: TrackData[];
  selectedTrackId: string | null;
  editingTrackId?: string | null;
  undoByTrackId: Record<string, TrackData>;
  refiningTrackIds: ReadonlySet<string>;
  regeneratingTrackIds?: ReadonlySet<string>;
  extendingTrackIds?: ReadonlySet<string>;
  isPlaying: boolean;
  currentBeat: number;
  instrumentById(id: string): InstrumentOption | undefined;
  onUpdateChordBar(barIndex: number, symbol: string): void;
  onSuggestChords(): void;
  onClearChords(): void;
  onToggleChordPreview?: () => void;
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
}

const CAPTION_BUTTON_CLASS =
  "inline-flex items-center gap-1 rounded-[2px] border border-[#2a2a2a] px-1.5 py-0.5 text-[8.5px] text-[#bdbdbd] transition hover:border-[#5a5a5a] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40";

const CHORD_CELL_CLASS =
  "mc-mono h-[24px] w-full min-w-0 rounded-[2px] border bg-[var(--mc-lane)] px-1 pb-0.5 pt-[9px] text-center text-[9px] leading-none text-[#e8c47a] placeholder:text-[#6a6a6a] outline-none transition focus-visible:border-[#9a9a9a]";

export function ChannelRack({
  displayBars,
  chords,
  isSuggesting,
  isPreviewingChords = false,
  previewChordBarIndex = null,
  tracks,
  selectedTrackId,
  editingTrackId = null,
  undoByTrackId,
  refiningTrackIds,
  regeneratingTrackIds,
  extendingTrackIds,
  isPlaying,
  currentBeat,
  instrumentById,
  onUpdateChordBar,
  onSuggestChords,
  onClearChords,
  onToggleChordPreview,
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
}: ChannelRackProps) {
  const visibleChords = chords.slice(0, displayBars);
  const hasChords = visibleChords.some((chord) => chord.trim().length > 0);

  return (
    <section
      aria-labelledby="channel-rack-heading"
      className="overflow-hidden rounded-[4px] border border-[#242424] bg-[var(--mc-panel)]"
    >
      <div
        className="flex flex-wrap items-center gap-2 border-b border-[#2c2c2c] px-2 py-1"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--mc-caption-1), var(--mc-caption-2))",
        }}
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--mc-green)]" aria-hidden="true" />
        <h2
          id="channel-rack-heading"
          className="mc-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#dcdcdc]"
        >
          CHANNEL RACK — {displayBars} BARS
        </h2>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            disabled={isSuggesting}
            onClick={onSuggestChords}
            className={CAPTION_BUTTON_CLASS}
          >
            <Shuffle className="h-2.5 w-2.5" aria-hidden="true" />
            {hasChords ? "Shuffle Chords" : "Suggest Chords"}
          </button>
          {hasChords && (
            <button
              type="button"
              aria-label="Clear chord chart"
              onClick={onClearChords}
              className={CAPTION_BUTTON_CLASS}
            >
              <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="flex items-stretch gap-1 border-b border-[#2e2e2e] bg-[#2f2f2f] px-1.5 py-1">
        <div className="flex w-[150px] shrink-0 items-center justify-between rounded-[2px] border border-[#2a2a2a] bg-[#4e4e4e] px-2 text-[9px] font-semibold uppercase tracking-[0.08em] text-[#e2e2e2]">
          <span>CHORDS</span>
          <button
            type="button"
            aria-label={isPreviewingChords ? "Stop chord preview" : "Preview chord progression"}
            title={isPreviewingChords ? "Stop chord preview" : "Preview chord progression"}
            disabled={!isPreviewingChords && !hasChords}
            onClick={onToggleChordPreview}
            className={`inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] border transition disabled:cursor-not-allowed disabled:opacity-40 ${
              isPreviewingChords
                ? "border-[var(--mc-orange)] bg-[var(--mc-orange)]/20 text-[var(--mc-orange)] hover:bg-[var(--mc-orange)]/30"
                : "border-[#2a2a2a] bg-[#3b3b3b] text-[#d4d4d4] hover:border-[#6a6a6a] hover:text-white"
            }`}
          >
            {isPreviewingChords ? (
              <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
            ) : (
              <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
            )}
          </button>
        </div>
        <div
          className={
            displayBars === 4
              ? "grid min-w-0 flex-1 grid-cols-4 gap-1"
              : "grid min-w-0 flex-1 grid-cols-4 gap-1 sm:grid-cols-8"
          }
        >
          {Array.from({ length: displayBars }, (_, idx) => {
            const value = chords[idx] ?? "";
            const isActivePreviewBar = previewChordBarIndex === idx;
            const mirroredPlaceholder =
              displayBars === 8 && idx >= 4 && !value.trim() && chords[idx - 4]?.trim()
                ? chords[idx - 4]!.trim()
                : "—";
            return (
              <div key={idx} className="relative min-w-0">
                <label
                  htmlFor={`chord-bar-${idx + 1}`}
                  className="mc-mono pointer-events-none absolute left-1 top-[1px] z-10 text-[7px] uppercase leading-none tracking-[0.06em] text-[#8b8b8b]"
                >
                  Bar {idx + 1}
                </label>
                <input
                  id={`chord-bar-${idx + 1}`}
                  type="text"
                  value={value}
                  onChange={(event) => onUpdateChordBar(idx, event.target.value)}
                  placeholder={mirroredPlaceholder}
                  className={`${CHORD_CELL_CLASS} ${
                    isActivePreviewBar
                      ? "border-[var(--mc-orange)] ring-1 ring-[var(--mc-orange)]/40"
                      : "border-[var(--mc-seam-2)]"
                  }`}
                />
              </div>
            );
          })}
        </div>
      </div>

      {tracks.length === 0 ? (
        <div
          data-testid="ghost-row"
          className="m-1 rounded-[2px] border border-dashed border-[#4a4a4a] px-3 py-2 text-center text-[10px] text-[#8b8b8b]"
        >
          Rack is empty — describe your first part in the composer below
        </div>
      ) : (
        tracks.map((track, index) => {
          const isExtending = extendingTrackIds?.has(track.id) ?? false;
          const isRegenerating = regeneratingTrackIds?.has(track.id) ?? false;
          const isBusy = refiningTrackIds.has(track.id) || isRegenerating || isExtending;
          const busyMode = isExtending ? "extend" : isRegenerating ? "regenerate" : "refine";
          return (
            <ChannelRow
              key={track.id}
              track={track}
              displayBars={displayBars}
              index={index}
              instrument={instrumentById(track.instrument_id)}
              canUndo={Boolean(undoByTrackId[track.id])}
              isBusy={isBusy}
              busyMode={busyMode}
              isSelected={selectedTrackId === track.id}
              isEditingNotes={editingTrackId === track.id}
              isPlaying={isPlaying}
              currentBeat={currentBeat}
              onToggleMute={onToggleMute}
              onToggleSolo={onToggleSolo}
              onVolumeChange={onVolumeChange}
              onShiftOctave={onShiftOctave}
              onExtend={onExtend}
              onRegenerate={onRegenerate}
              onUndo={onUndo}
              onDelete={onDelete}
              onDownloadMidi={onDownloadMidi}
              onSelect={onSelect}
              onEditNotes={onEditNotes}
            />
          );
        })
      )}
    </section>
  );
}
