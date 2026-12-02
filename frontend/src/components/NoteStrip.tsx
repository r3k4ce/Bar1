import { barsToBeats } from "../audio/scheduler";
import type { LoopBars, NoteEvent } from "../types/music";

interface NoteStripProps {
  loopBars: LoopBars;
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
  loopBars,
  notes,
  currentBeat,
  isPlaying,
  muted,
  accentColor,
}: NoteStripProps) {
  const loopBeats = barsToBeats(loopBars);
  const visibleNotes = notes.filter((n) => n.start_beat < loopBeats);
  const minMidi = visibleNotes.length > 0 ? Math.min(...visibleNotes.map((n) => n.midi)) : 48;
  const maxMidi = visibleNotes.length > 0 ? Math.max(...visibleNotes.map((n) => n.midi)) : 72;
  const span = Math.max(12, maxMidi - minMidi + 2);
  const lowMidi = minMidi - 1;

  const playheadX = (currentBeat / loopBeats) * VIEW_WIDTH;

  return (
    <div className="relative overflow-hidden rounded-[2px] border border-[#202020] bg-[#262626]">
      <svg
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        className="block h-10 w-full"
        aria-label={`${loopBars}-bar piano roll preview with ${visibleNotes.length} notes`}
      >
        {/* Beat & Bar Grid */}
        {Array.from({ length: loopBeats }, (_, beat) => {
          const x = (beat / loopBeats) * VIEW_WIDTH;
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
        {Array.from({ length: loopBars }, (_, idx) => {
          const x = (idx / loopBars) * VIEW_WIDTH + 6;
          return (
            <text
              key={idx}
              x={x}
              y={11}
              fill="#8b8b8b"
              fontSize="8"
              fontFamily="ui-monospace, monospace"
            >
              {idx + 1}
            </text>
          );
        })}

        {/* Note Blocks */}
        {visibleNotes.map((note, idx) => {
          const x = (note.start_beat / loopBeats) * VIEW_WIDTH;
          const clippedDuration = Math.min(note.duration_beats, loopBeats - note.start_beat);
          const width = Math.max(4, (clippedDuration / loopBeats) * VIEW_WIDTH);
          const normalizedY = (note.midi - lowMidi) / span;
          const usableHeight = VIEW_HEIGHT - PAD_Y * 2;
          const y = PAD_Y + (1 - normalizedY) * usableHeight - 2;
          const opacity = muted ? 0.28 : 0.45 + (note.velocity / 127) * 0.55;

          return (
            <rect
              key={`${note.start_beat}-${note.midi}-${idx}`}
              x={x}
              y={Math.max(1, Math.min(VIEW_HEIGHT - 5, y))}
              width={width}
              height={4}
              rx={1}
              fill={accentColor}
              fillOpacity={opacity}
            />
          );
        })}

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
