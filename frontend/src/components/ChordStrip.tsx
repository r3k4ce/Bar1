import { Shuffle, Trash2 } from "lucide-react";
import type { LoopBars } from "../types/music";

interface ChordStripProps {
  loopBars: LoopBars;
  chords: string[];
  isSuggesting: boolean;
  onUpdateBar: (barIndex: number, symbol: string) => void;
  onSuggestChords: () => void;
  onClearChords: () => void;
}

export function ChordStrip({
  loopBars,
  chords,
  isSuggesting,
  onUpdateBar,
  onSuggestChords,
  onClearChords,
}: ChordStripProps) {
  const visibleChords = chords.slice(0, loopBars);
  const hasChords = visibleChords.some((chord) => chord.trim().length > 0);

  return (
    <section
      aria-labelledby="chord-strip-heading"
      className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-4 py-3"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 id="chord-strip-heading" className="text-xs font-semibold uppercase tracking-wide text-zinc-300">
            {loopBars}-Bar Chord Chart
          </h2>
          <span className="text-xs text-zinc-500">
            Optional shared harmony — every layer locks to these chords
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isSuggesting}
            onClick={onSuggestChords}
            className="inline-flex items-center gap-1.5 rounded-md border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-xs font-medium text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
          >
            <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
            {hasChords ? "Shuffle Chords" : "Suggest Chords"}
          </button>

          {hasChords && (
            <button
              type="button"
              onClick={onClearChords}
              aria-label="Clear chord chart"
              className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs text-zinc-300 transition hover:bg-zinc-700"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      </div>

      <div
        className={
          loopBars === 4 ? "grid grid-cols-2 gap-2 sm:grid-cols-4" : "grid grid-cols-4 gap-2 sm:grid-cols-8"
        }
      >
        {Array.from({ length: loopBars }, (_, idx) => (
          <div key={idx} className="flex flex-col gap-1">
            <label htmlFor={`chord-bar-${idx + 1}`} className="text-[10px] font-mono text-zinc-500">
              Bar {idx + 1}
            </label>
            <input
              id={`chord-bar-${idx + 1}`}
              type="text"
              value={chords[idx] ?? ""}
              onChange={(event) => onUpdateBar(idx, event.target.value)}
              placeholder="—"
              className="w-full rounded-md border border-zinc-700/80 bg-zinc-950 px-2 py-1 text-center font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-violet-400 focus:outline-none"
            />
          </div>
        ))}
      </div>
    </section>
  );
}
