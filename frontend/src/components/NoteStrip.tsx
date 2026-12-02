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
const VIEW_HEIGHT = 76;
const PAD_Y = 8;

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
    <div className="relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/80">
      <svg
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        className="block h-20 w-full"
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
              stroke={isBarStart ? "#3f3f46" : "#27272a"}
              strokeWidth={isBarStart ? 1.5 : 0.75}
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
              y={12}
              fill="#71717a"
              fontSize="10"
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
          const y = PAD_Y + (1 - normalizedY) * usableHeight - 3;
          const opacity = muted ? 0.28 : 0.45 + (note.velocity / 127) * 0.55;

          return (
            <rect
              key={`${note.start_beat}-${note.midi}-${idx}`}
              x={x}
              y={Math.max(2, Math.min(VIEW_HEIGHT - 8, y))}
              width={width}
              height={6}
              rx={2}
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
            stroke="#34d399"
            strokeWidth={2}
          />
        )}
      </svg>
    </div>
  );
}
