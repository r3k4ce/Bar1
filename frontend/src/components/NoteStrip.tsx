import { barsToBeats } from "../audio/scheduler";
import type { LoopBars, NoteEvent } from "../types/music";

interface NoteStripProps {
  trackBars: LoopBars;
  displayBars: LoopBars;
  notes: NoteEvent[];
  currentBeat: number;
  isPlaying: boolean;
  muted: boolean;
  accentColor: string;
}

const VIEW_WIDTH = 960;
const VIEW_HEIGHT = 40;
const PAD_Y = 4;

export function NoteStrip({
  trackBars,
  displayBars,
  notes,
  currentBeat,
  isPlaying,
  muted,
  accentColor,
}: NoteStripProps) {
  const trackBeats = barsToBeats(trackBars);
  const displayBeats = barsToBeats(displayBars);
  const isLoopedPreview = trackBars === 4 && displayBars === 8;
  const visibleNotes = notes.filter((n) => n.start_beat < trackBeats);
  const minMidi = visibleNotes.length > 0 ? Math.min(...visibleNotes.map((n) => n.midi)) : 48;
  const maxMidi = visibleNotes.length > 0 ? Math.max(...visibleNotes.map((n) => n.midi)) : 72;
  const span = Math.max(12, maxMidi - minMidi + 2);
  const lowMidi = minMidi - 1;

  const playheadX = (currentBeat / displayBeats) * VIEW_WIDTH;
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
    <div className="relative overflow-hidden rounded-[2px] border border-[#202020] bg-[#262626]">
      <svg
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        className="block h-10 w-full"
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
              stroke={isBarStart ? "#383838" : "#2e2e2e"}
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
              fill={isRepeatBar ? "#606060" : "#8b8b8b"}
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

        {/* Moving Playhead */}
        {isPlaying && (
          <line
            x1={playheadX}
            y1={0}
            x2={playheadX}
            y2={VIEW_HEIGHT}
            style={{ stroke: "var(--mc-playhead)" }}
            strokeWidth={1.5}
          />
        )}
      </svg>
    </div>
  );
}
