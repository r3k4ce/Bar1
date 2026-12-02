import { Download, Loader2, Sparkles, Trash2, Undo2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { InstrumentOption, LoopBars, TrackData } from "../types/music";
import { NoteStrip } from "./NoteStrip";

interface TrackCardProps {
  loopBars: LoopBars;
  track: TrackData;
  index: number;
  instrument?: InstrumentOption;
  canUndo: boolean;
  isBusy: boolean;
  isPlaying: boolean;
  currentBeat: number;
  onToggleMute: (trackId: string) => void;
  onToggleSolo: (trackId: string) => void;
  onVolumeChange: (trackId: string, volume: number) => void;
  onUndo: (trackId: string) => void;
  onDelete: (trackId: string) => void;
  onDownloadMidi: (track: TrackData) => void;
  onRefine: (track: TrackData, prompt: string) => Promise<void>;
}

const ACCENT_PALETTE = ["#38bdf8", "#34d399", "#fbbf24", "#c084fc", "#fb7185", "#2dd4bf"];

export function TrackCard({
  loopBars,
  track,
  index,
  instrument,
  canUndo,
  isBusy,
  isPlaying,
  currentBeat,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onUndo,
  onDelete,
  onDownloadMidi,
  onRefine,
}: TrackCardProps) {
  const [refinePrompt, setRefinePrompt] = useState("");
  const accentColor = ACCENT_PALETTE[index % ACCENT_PALETTE.length] ?? "#38bdf8";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = refinePrompt.trim();
    if (!clean || isBusy) {
      return;
    }
    await onRefine(track, clean);
    setRefinePrompt("");
  };

  return (
    <article className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: accentColor }}
              aria-hidden="true"
            />
            <h2 className="truncate text-base font-semibold text-zinc-100">{track.name}</h2>
            <span className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-xs font-medium text-zinc-300">
              {instrument?.label ?? track.instrument_id}
            </span>
            {instrument && (
              <span className="text-xs text-zinc-500">{instrument.category}</span>
            )}
            <span className="text-xs text-zinc-500">· {track.notes.length} notes</span>
          </div>
          {track.musical_summary && (
            <p className="mt-1 text-xs text-zinc-400">{track.musical_summary}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={track.muted}
            aria-label={`Mute ${track.name}`}
            onClick={() => onToggleMute(track.id)}
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              track.muted
                ? "border-rose-500/60 bg-rose-500/20 text-rose-200"
                : "border-zinc-700 bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
            }`}
          >
            M
          </button>

          <button
            type="button"
            aria-pressed={track.solo}
            aria-label={`Solo ${track.name}`}
            onClick={() => onToggleSolo(track.id)}
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              track.solo
                ? "border-amber-400/70 bg-amber-400/20 text-amber-200"
                : "border-zinc-700 bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
            }`}
          >
            S
          </button>

          <div className="flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950/60 px-2 py-1">
            <label htmlFor={`vol-${track.id}`} className="text-[11px] text-zinc-400">
              Vol
            </label>
            <input
              id={`vol-${track.id}`}
              type="range"
              min={0}
              max={100}
              value={Math.round(track.volume * 100)}
              onChange={(event) => onVolumeChange(track.id, Number(event.target.value) / 100)}
              className="h-1.5 w-20 accent-sky-400"
            />
          </div>

          <button
            type="button"
            disabled={!canUndo || isBusy}
            onClick={() => onUndo(track.id)}
            title="Undo last edit"
            aria-label={`Undo ${track.name}`}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            Undo
          </button>

          <button
            type="button"
            onClick={() => onDownloadMidi(track)}
            title="Download single-track .mid"
            aria-label={`Download MIDI for ${track.name}`}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            .mid
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onDelete(track.id)}
            title="Remove track"
            aria-label={`Delete ${track.name}`}
            className="inline-flex items-center rounded-md border border-zinc-700 bg-zinc-800 p-1.5 text-zinc-400 transition hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <NoteStrip
        loopBars={loopBars}
        notes={track.notes}
        currentBeat={currentBeat}
        isPlaying={isPlaying}
        muted={track.muted}
        accentColor={accentColor}
      />

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-3 flex flex-wrap gap-2">
        <label htmlFor={`refine-${track.id}`} className="sr-only">
          Refine {track.name}
        </label>
        <input
          id={`refine-${track.id}`}
          type="text"
          value={refinePrompt}
          disabled={isBusy}
          onChange={(event) => setRefinePrompt(event.target.value)}
          placeholder={
            loopBars === 4
              ? 'Refine this part (e.g. "drop an octave", "syncopate bars 3-4", "softer")'
              : 'Refine this part (e.g. "drop an octave", "syncopate bars 5-8", "softer")'
          }
          className="min-w-60 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={isBusy || !refinePrompt.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {isBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isBusy ? "Refining..." : "Refine"}
        </button>
      </form>
    </article>
  );
}
