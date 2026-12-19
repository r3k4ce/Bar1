import { Lock } from "lucide-react";
import { memo, useMemo, useRef } from "react";
import {
  formatPlayheadTransform,
  usePlayheadTransform,
  type PlayheadStore,
} from "../audio/playheadStore";
import { barsToBeats } from "../audio/scheduler";
import { getLockedBarState } from "../music/barLocks";
import type { LoopBars, NoteEvent } from "../types/music";
import { IconButton } from "./IconButton";

interface NoteStripProps {
  trackName?: string;
  trackBars: LoopBars;
  displayBars: LoopBars;
  notes: NoteEvent[];
  lockedBars?: readonly number[];
  isBusy?: boolean;
  currentBeat?: number;
  playheadStore?: PlayheadStore;
  isPlaying: boolean;
  muted: boolean;
  accentColor: string;
  onToggleBarLock?: (barIndex: number) => void;
}

const VIEW_WIDTH = 960;
const VIEW_HEIGHT = 40;
const PAD_Y = 4;

export const NoteStrip = memo(function NoteStrip({
  trackName,
  trackBars,
  displayBars,
  notes,
  lockedBars,
  isBusy = false,
  currentBeat = 0,
  playheadStore,
  isPlaying,
  muted,
  accentColor,
  onToggleBarLock,
}: NoteStripProps) {
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const trackBeats = barsToBeats(trackBars);
  const displayBeats = barsToBeats(displayBars);
  const isLoopedPreview = trackBars === 4 && displayBars === 8;

  const { lockedBarSet, lockedBarIndices } = useMemo(
    () => getLockedBarState(lockedBars, trackBars),
    [lockedBars, trackBars],
  );

  const { visibleNotes, lowMidi, span } = useMemo(() => {
    const visible: NoteEvent[] = [];
    let min = Infinity;
    let max = -Infinity;
    for (const note of notes) {
      if (note.start_beat >= trackBeats) {
        continue;
      }
      visible.push(note);
      if (note.midi < min) {
        min = note.midi;
      }
      if (note.midi > max) {
        max = note.midi;
      }
    }
    const minMidi = visible.length > 0 ? min : 48;
    const maxMidi = visible.length > 0 ? max : 72;
    return {
      visibleNotes: visible,
      lowMidi: minMidi - 1,
      span: Math.max(12, maxMidi - minMidi + 2),
    };
  }, [notes, trackBeats]);

  usePlayheadTransform(playheadRef, isPlaying, playheadStore, displayBeats);

  const initialBeat = playheadStore ? playheadStore.getBeat() : currentBeat;
  const ariaLabel = isLoopedPreview
    ? `${trackBars}-bar loop repeated across ${displayBars} bars with ${visibleNotes.length} notes`
    : `${displayBars}-bar piano roll preview with ${visibleNotes.length} notes`;

  const renderNoteRect = (
    note: NoteEvent,
    idx: number,
    beatOffset: number,
    opacityScale: number,
    keyPrefix: string,
  ) => {
    const startBeat = note.start_beat + beatOffset;
    const x = (startBeat / displayBeats) * VIEW_WIDTH;
    const clippedDuration = Math.min(note.duration_beats, trackBeats - note.start_beat);
    const width = Math.max(4, (clippedDuration / displayBeats) * VIEW_WIDTH);
    const normalizedY = (note.midi - lowMidi) / span;
    const usableHeight = VIEW_HEIGHT - PAD_Y * 2;
    const y = PAD_Y + (1 - normalizedY) * usableHeight - 2;
    const baseOpacity = muted ? 0.28 : 0.45 + (note.velocity / 127) * 0.55;

    return (
      <rect
        key={`${keyPrefix}-${note.start_beat}-${note.midi}-${idx}`}
        x={x}
        y={Math.max(1, Math.min(VIEW_HEIGHT - 5, y))}
        width={width}
        height={4}
        rx={1}
        fill={accentColor}
        fillOpacity={baseOpacity * opacityScale}
      />
    );
  };

  return (
    <div
      className={`relative w-full overflow-hidden rounded-[2px] border border-[#202020] bg-[#262626] ${
        displayBars === 8 ? "min-w-[30rem]" : "min-w-[20rem]"
      }`}
    >
      <svg
        role="img"
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        className="block h-[52px] w-full"
        aria-label={ariaLabel}
      >
        {/* Dimmed repeat zone for unextended 4-bar loops inside an 8-bar rack */}
        {isLoopedPreview && (
          <rect
            data-testid="loop-repeat-overlay"
            x={VIEW_WIDTH / 2}
            y={0}
            width={VIEW_WIDTH / 2}
            height={VIEW_HEIGHT}
            fill="#191919"
            fillOpacity={0.55}
          />
        )}

        {/* Locked Bar Amber Wash */}
        {lockedBarIndices.map((barIdx) => {
          const x = (barIdx / displayBars) * VIEW_WIDTH;
          const barWidth = VIEW_WIDTH / displayBars;
          return (
            <g key={`lock-${barIdx}`}>
              <rect
                data-testid={`locked-bar-tint-${barIdx}`}
                x={x}
                y={0}
                width={barWidth}
                height={VIEW_HEIGHT}
                fill="#e8a938"
                fillOpacity={0.09}
              />
              <rect
                x={x}
                y={0}
                width={barWidth}
                height={2}
                fill="#e8a938"
                fillOpacity={0.75}
              />
            </g>
          );
        })}

        {/* Beat & Bar Grid */}
        {Array.from({ length: displayBeats }, (_, beat) => {
          const x = (beat / displayBeats) * VIEW_WIDTH;
          const isBarStart = beat % 4 === 0;
          return (
            <line
              key={beat}
              x1={x}
              y1={0}
              x2={x}
              y2={VIEW_HEIGHT}
              stroke={isBarStart ? "#383838" : "var(--mc-seam-2)"}
              strokeWidth={isBarStart ? 1 : 0.75}
            />
          );
        })}

        {/* Bar Numbers */}
        {Array.from({ length: displayBars }, (_, idx) => {
          const x = (idx / displayBars) * VIEW_WIDTH + 6;
          const isRepeatBar = isLoopedPreview && idx >= 4;
          return (
            <text
              key={idx}
              x={x}
              y={11}
              fill={isRepeatBar ? "var(--mc-text-placeholder)" : "var(--mc-text-muted)"}
              fontSize="8"
              fontFamily="ui-monospace, monospace"
            >
              {isRepeatBar ? `↻${idx - 3}` : idx + 1}
            </text>
          );
        })}

        {/* Real Note Blocks */}
        {visibleNotes.map((note, idx) => renderNoteRect(note, idx, 0, 1, "main"))}

        {/* Ghosted Loop-Repeat Notes (bars 5-8) */}
        {isLoopedPreview &&
          visibleNotes.map((note, idx) => renderNoteRect(note, idx, trackBeats, 0.35, "ghost"))}

        {/* Dashed Repeat Seam at Bar 5 */}
        {isLoopedPreview && (
          <line
            x1={VIEW_WIDTH / 2}
            y1={0}
            x2={VIEW_WIDTH / 2}
            y2={VIEW_HEIGHT}
            stroke="#5a5a5a"
            strokeWidth={1.25}
            strokeDasharray="3 2"
          />
        )}
      </svg>

      {/* Moving Playhead (GPU-composited overlay) */}
      {isPlaying && (
        <div
          ref={playheadRef}
          data-testid="note-strip-playhead"
          aria-hidden="true"
          style={{ transform: formatPlayheadTransform(initialBeat, displayBeats) }}
          className="pointer-events-none absolute inset-0 will-change-transform"
        >
          <div className="h-full w-[1.5px]" style={{ backgroundColor: "var(--mc-playhead)" }} />
        </div>
      )}

      {onToggleBarLock && (
        <div
          className={`pointer-events-none absolute inset-0 grid ${
            displayBars === 8 ? "grid-cols-8" : "grid-cols-4"
          }`}
        >
          {Array.from({ length: displayBars }, (_, idx) => {
            if (idx >= trackBars) {
              return <div key={idx} />;
            }
            const isLocked = lockedBarSet.has(idx);
            const labelPrefix = isLocked ? "Unlock" : "Lock";
            return (
              <div key={idx} className="relative">
                <IconButton
                  disabled={isBusy}
                  aria-pressed={isLocked}
                  aria-label={`${labelPrefix} Bar ${idx + 1} of ${trackName ?? "track"}`}
                  title={
                    isLocked
                      ? `Unlock Bar ${idx + 1} (locked for AI regeneration)`
                      : `Lock Bar ${idx + 1} for AI regeneration`
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleBarLock(idx);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                  className={`group/lock pointer-events-auto absolute right-0 top-0 disabled:opacity-40 ${
                    isLocked
                      ? ""
                      : "opacity-0 group-hover:opacity-75 focus-visible:opacity-100 hover:!opacity-100"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-[14px] w-[14px] items-center justify-center rounded-[2px] border transition ${
                      isLocked
                        ? "border-amber-500/60 bg-[#3a2d18]/90 text-[#f5c163] group-hover/lock:border-amber-400 group-hover/lock:text-[#ffd98a]"
                        : "border-[var(--mc-control-border)]/80 bg-[#1e1e22]/85 text-[var(--mc-text-muted)] group-hover/lock:border-[var(--mc-control-border)] group-hover/lock:text-[#e2e2e2]"
                    }`}
                  >
                    <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                  </span>
                </IconButton>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
