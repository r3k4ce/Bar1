import { Download, Play, RotateCcw, Square, Volume2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { barsToBeats, formatBarBeat } from "../audio/scheduler";
import type {
  GenreOption,
  KeyMode,
  LoopBars,
  LoopSettings,
  ModelOption,
  SwingGrid,
  UsageStats,
} from "../types/music";

interface TopBarProps {
  settings: LoopSettings;
  keyRoots: string[];
  keyModes: KeyMode[];
  modeLabels: Record<KeyMode, string>;
  genres: GenreOption[];
  models: ModelOption[];
  selectedModel: string;
  customModel: string;
  metronomeEnabled: boolean;
  isPlaying: boolean;
  isLoadingAudio: boolean;
  currentBeat: number;
  hasTracks: boolean;
  apiKeyConfigured: boolean;
  jevEnabled: boolean;
  lastUsage: UsageStats | null;
  onUpdateSettings: (patch: Partial<LoopSettings>) => void;
  onSelectGenre: (genreId: string) => void;
  onTogglePlay: () => void;
  onToggleMetronome: () => void;
  onSelectModel: (model: string) => void;
  onCustomModelChange: (model: string) => void;
  onExportFullMidi: () => void;
  onConfirmResetLoop: () => void;
}

export const CUSTOM_MODEL_OPTION = "__custom__";

export function TopBar({
  settings,
  keyRoots,
  keyModes,
  modeLabels,
  genres,
  models,
  selectedModel,
  customModel,
  metronomeEnabled,
  isPlaying,
  isLoadingAudio,
  currentBeat,
  hasTracks,
  apiKeyConfigured,
  jevEnabled,
  lastUsage,
  onUpdateSettings,
  onSelectGenre,
  onTogglePlay,
  onToggleMetronome,
  onSelectModel,
  onCustomModelChange,
  onExportFullMidi,
  onConfirmResetLoop,
}: TopBarProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const handleClose = () => {
      if (dialog.returnValue === "confirm") {
        onConfirmResetLoop();
      }
      dialog.returnValue = "";
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, [onConfirmResetLoop]);

  const openResetDialog = () => {
    if (!hasTracks) {
      onConfirmResetLoop();
      return;
    }
    const dialog = dialogRef.current;
    if (dialog && typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      onConfirmResetLoop();
    }
  };

  const closeDialogWithValue = (value: "cancel" | "confirm") => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (typeof dialog.close === "function") {
      dialog.close(value);
    }
  };

  return (
    <header className="border-b border-zinc-800 bg-zinc-900/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3.5">
        {!apiKeyConfigured && (
          <div
            role="status"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
          >
            <strong>OPENROUTER_API_KEY</strong> is not set on the backend yet. Copy{" "}
            <code className="rounded bg-zinc-900 px-1 py-0.5">.env.example</code> to{" "}
            <code className="rounded bg-zinc-900 px-1 py-0.5">.env</code>, add your key, and restart
            uvicorn.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-bold tracking-tight text-zinc-50">MIDI_Comp</h1>
            <div
              role="group"
              aria-label="Loop length"
              className="inline-flex rounded-md border border-zinc-700 bg-zinc-900 p-0.5"
            >
              {([4, 8] as const).map((barCount: LoopBars) => {
                const active = settings.bars === barCount;
                return (
                  <button
                    key={barCount}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdateSettings({ bars: barCount })}
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold transition ${
                      active
                        ? "bg-emerald-500/25 text-emerald-200"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {barCount} Bars
                  </button>
                );
              })}
            </div>
            <span className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-300">
              4/4
            </span>
            {jevEnabled && (
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                Jev Hybrid
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {lastUsage && (
              <div
                aria-live="polite"
                className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-300"
              >
                {lastUsage.routed_via === "jev_deterministic" ? (
                  <span className="font-semibold text-emerald-300">
                    Jev Instant ({lastUsage.jev_action})
                  </span>
                ) : (
                  <span>
                    {lastUsage.routed_via === "jev_assisted_llm" ? "Jev + " : ""}
                    {lastUsage.model}
                    {lastUsage.jev_action ? ` (${lastUsage.jev_action})` : ""}
                  </span>
                )}
                {" · "}
                {lastUsage.total_tokens} tok
                {lastUsage.cost_usd !== null && ` · $${lastUsage.cost_usd.toFixed(5)}`}
              </div>
            )}

            <button
              type="button"
              disabled={!hasTracks}
              onClick={onExportFullMidi}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export Full MIDI
            </button>

            <button
              type="button"
              onClick={openResetDialog}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              New Loop
            </button>
          </div>
        </div>

        {/* Transport & Musical Controls */}
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2.5">
          <button
            type="button"
            disabled={!hasTracks && !isPlaying}
            onClick={onTogglePlay}
            className={`inline-flex min-w-24 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
              isPlaying
                ? "bg-rose-500 text-white hover:bg-rose-400"
                : "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
            }`}
          >
            {isPlaying ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Stop
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Play
              </>
            )}
          </button>

          <div
            className="min-w-28 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-center font-mono text-xs text-emerald-300"
            aria-label="Loop playback position"
          >
            {isLoadingAudio
              ? "Loading audio..."
              : formatBarBeat(currentBeat, barsToBeats(settings.bars))}
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="key-root" className="text-xs font-medium text-zinc-400">
              Key
            </label>
            <select
              id="key-root"
              value={settings.key_root}
              onChange={(event) => onUpdateSettings({ key_root: event.target.value })}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100 focus:border-sky-400 focus:outline-none"
            >
              {keyRoots.map((root) => (
                <option key={root} value={root}>
                  {root}
                </option>
              ))}
            </select>
            <label htmlFor="key-mode" className="sr-only">
              Scale mode
            </label>
            <select
              id="key-mode"
              value={settings.key_mode}
              onChange={(event) => onUpdateSettings({ key_mode: event.target.value as KeyMode })}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100 focus:border-sky-400 focus:outline-none"
            >
              {keyModes.map((mode) => (
                <option key={mode} value={mode}>
                  {modeLabels[mode] ?? mode}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="genre-select" className="text-xs font-medium text-zinc-400">
              Genre
            </label>
            <select
              id="genre-select"
              value={settings.genre}
              onChange={(event) => onSelectGenre(event.target.value)}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100 focus:border-sky-400 focus:outline-none"
            >
              <option value="auto">
                {jevEnabled ? "Auto (Jev detects)" : "Auto (from prompt)"}
              </option>
              {genres.map((genre) => (
                <option key={genre.id} value={genre.id}>
                  {genre.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="bpm-number" className="text-xs font-medium text-zinc-400">
              BPM
            </label>
            <input
              id="bpm-range"
              aria-label="Tempo slider"
              type="range"
              min={60}
              max={200}
              value={settings.bpm}
              onChange={(event) => onUpdateSettings({ bpm: Number(event.target.value) })}
              className="h-1.5 w-20 accent-emerald-400"
            />
            <input
              id="bpm-number"
              type="number"
              min={60}
              max={200}
              value={settings.bpm}
              onChange={(event) => {
                const val = Number(event.target.value);
                if (!Number.isNaN(val)) {
                  onUpdateSettings({ bpm: Math.max(60, Math.min(200, val)) });
                }
              }}
              className="w-14 rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-center font-mono text-xs text-zinc-100 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="swing-range" className="text-xs font-medium text-zinc-400">
              Swing
            </label>
            <input
              id="swing-range"
              aria-label="Swing amount"
              type="range"
              min={0}
              max={100}
              value={Math.round(settings.swing * 100)}
              onChange={(event) => onUpdateSettings({ swing: Number(event.target.value) / 100 })}
              className="h-1.5 w-16 accent-amber-400"
            />
            <span className="w-8 font-mono text-[11px] text-zinc-300">
              {Math.round(settings.swing * 100)}%
            </span>
            <label htmlFor="swing-grid" className="sr-only">
              Swing grid
            </label>
            <select
              id="swing-grid"
              value={settings.swing_grid}
              onChange={(event) =>
                onUpdateSettings({ swing_grid: event.target.value as SwingGrid })
              }
              className="rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-[11px] text-zinc-200 focus:border-sky-400 focus:outline-none"
            >
              <option value="16th">16th</option>
              <option value="8th">8th</option>
            </select>
          </div>

          <button
            type="button"
            aria-pressed={metronomeEnabled}
            onClick={onToggleMetronome}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
              metronomeEnabled
                ? "border-amber-400/60 bg-amber-400/20 text-amber-200"
                : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
            }`}
          >
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            Metronome
          </button>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label htmlFor="model-select" className="text-xs font-medium text-zinc-400">
              Model
            </label>
            <select
              id="model-select"
              value={selectedModel}
              onChange={(event) => onSelectModel(event.target.value)}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-sky-400 focus:outline-none"
            >
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.label} ({model.pricing_hint})
                </option>
              ))}
              <option value={CUSTOM_MODEL_OPTION}>Custom OpenRouter Model...</option>
            </select>

            {selectedModel === CUSTOM_MODEL_OPTION && (
              <>
                <label htmlFor="custom-model-input" className="sr-only">
                  Custom OpenRouter model ID
                </label>
                <input
                  id="custom-model-input"
                  type="text"
                  value={customModel}
                  onChange={(event) => onCustomModelChange(event.target.value)}
                  placeholder="provider/model-id"
                  className="w-48 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
                />
              </>
            )}
          </div>
        </div>
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby="reset-dialog-title"
        className="m-auto w-full max-w-sm rounded-xl border border-zinc-700 bg-zinc-900 p-5 text-zinc-100 shadow-2xl backdrop:bg-black/70"
      >
        <h2 id="reset-dialog-title" className="text-base font-semibold text-zinc-50">
          Start a new {settings.bars}-bar loop?
        </h2>
        <p className="mt-2 text-sm text-zinc-300">
          This clears all current tracks from the workspace. Export your MIDI first if you want to
          keep them.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => closeDialogWithValue("cancel")}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => closeDialogWithValue("confirm")}
            className="rounded-lg bg-rose-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
          >
            Clear Loop
          </button>
        </div>
      </dialog>
    </header>
  );
}
