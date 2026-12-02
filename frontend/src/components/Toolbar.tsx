import { ChevronDown, Download, Play, RotateCcw, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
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
import { DragNumber } from "./DragNumber";

export const CUSTOM_MODEL_OPTION = "__custom__";

export interface ToolbarProps {
  settings: LoopSettings;
  keyRoots: string[];
  keyModes: KeyMode[];
  modeLabels: Record<KeyMode, string>;
  genres: GenreOption[];
  models: ModelOption[];
  selectedModel: string;
  customModel: string;
  jevEnabled: boolean;
  isPlaying: boolean;
  isLoadingAudio: boolean;
  currentBeat: number;
  metronomeEnabled: boolean;
  hasTracks: boolean;
  lastUsage: UsageStats | null;
  onPlay(): void;
  onStop(): void;
  onUpdateSettings(patch: Partial<LoopSettings>): void;
  onSelectGenre(genreId: string): void;
  onToggleMetronome(): void;
  onSelectModel(model: string): void;
  onCustomModelChange(model: string): void;
  onExportFullMidi(): void;
  onConfirmResetLoop(): void;
}

interface ToolbarSelectProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  hideLabel?: boolean;
}

function ToolbarSelect({
  id,
  label,
  value,
  onChange,
  children,
  hideLabel = false,
}: ToolbarSelectProps) {
  return (
    <span className="inline-flex items-center gap-1">
      <label
        htmlFor={id}
        className={
          hideLabel
            ? "sr-only"
            : "text-[9px] uppercase tracking-[0.08em] text-[#8b8b8b]"
        }
      >
        {label}
      </label>
      <span className="relative inline-flex items-center">
        <select
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-[22px] appearance-none rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] py-0 pl-1.5 pr-4 text-[9px] leading-none text-[#d6d6d6] outline-none focus-visible:border-[var(--mc-orange)]"
        >
          {children}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-1 h-2.5 w-2.5 text-[#7f7f7f]"
          aria-hidden="true"
        />
      </span>
    </span>
  );
}

const BUTTON_CLASS =
  "inline-flex h-[22px] items-center gap-1 rounded-[2px] border px-1.5 text-[9px] font-semibold uppercase tracking-[0.04em] transition disabled:cursor-not-allowed disabled:opacity-40";

export function Toolbar({
  settings,
  keyRoots,
  keyModes,
  modeLabels,
  genres,
  models,
  selectedModel,
  customModel,
  jevEnabled,
  isPlaying,
  isLoadingAudio,
  currentBeat,
  metronomeEnabled,
  hasTracks,
  lastUsage,
  onPlay,
  onStop,
  onUpdateSettings,
  onSelectGenre,
  onToggleMetronome,
  onSelectModel,
  onCustomModelChange,
  onExportFullMidi,
  onConfirmResetLoop,
}: ToolbarProps) {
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
    <header className="border-b border-[var(--mc-seam)] bg-[var(--mc-shell)] text-[#e8e8e8]">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2 py-1.5">
        <h1 className="text-[11px] font-bold tracking-[0.14em] text-[#d6d6d6]">
          MIDI<span className="text-[var(--mc-orange)]">_</span>COMP
        </h1>

        <span className="h-4 w-px bg-[var(--mc-seam-2)]" aria-hidden="true" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={isPlaying || !hasTracks}
            onClick={onPlay}
            className={`${BUTTON_CLASS} border-[#c97a1d] bg-[var(--mc-orange)] text-[#1c1c1c] hover:bg-[#ffb057]`}
          >
            <Play className="h-3 w-3 fill-current" aria-hidden="true" />
            Play
          </button>
          <button
            type="button"
            disabled={!isPlaying}
            onClick={onStop}
            className={`${BUTTON_CLASS} border-[var(--mc-seam-2)] bg-[var(--mc-panel)] text-[#e0e0e0] hover:bg-[#4a4a4a]`}
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            Stop
          </button>
        </div>

        <div
          className="mc-mono inline-flex h-[22px] min-w-[78px] items-center justify-center rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-2 text-[10px] leading-none text-[var(--mc-green)]"
          aria-label="Loop playback position"
        >
          {isLoadingAudio
            ? "Loading audio..."
            : formatBarBeat(currentBeat, barsToBeats(settings.bars))}
        </div>

        <div className="flex items-center gap-1">
          <span className="text-[9px] uppercase tracking-[0.08em] text-[#8b8b8b]">BPM</span>
          <span className="[&_[role=slider]]:text-[var(--mc-orange)]">
            <DragNumber
              id="bpm-control"
              label="BPM"
              value={settings.bpm}
              min={60}
              max={200}
              decimals={1}
              onValueChange={(value) => onUpdateSettings({ bpm: Math.round(value) })}
            />
          </span>
        </div>

        <div
          role="group"
          aria-label="Loop length"
          className="inline-flex rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] p-px"
        >
          {([4, 8] as const).map((barCount: LoopBars) => {
            const active = settings.bars === barCount;
            return (
              <button
                key={barCount}
                type="button"
                aria-pressed={active}
                onClick={() => onUpdateSettings({ bars: barCount })}
                className={`h-5 rounded-[1px] px-1.5 text-[9px] font-semibold transition ${
                  active
                    ? "bg-[var(--mc-panel)] text-[#f2f2f2]"
                    : "text-[#8c8c8c] hover:text-[#d0d0d0]"
                }`}
              >
                {barCount} Bars
              </button>
            );
          })}
        </div>

        <span className="inline-flex h-[22px] items-center rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 text-[9px] font-semibold text-[#9a9a9a]">
          4/4
        </span>

        <button
          type="button"
          aria-pressed={metronomeEnabled}
          onClick={onToggleMetronome}
          className={`${BUTTON_CLASS} ${
            metronomeEnabled
              ? "border-[var(--mc-seam-2)] bg-[var(--mc-panel)] text-[#e8e8e8]"
              : "border-[var(--mc-seam-2)] bg-[var(--mc-lane)] text-[#9a9a9a] hover:text-[#d0d0d0]"
          }`}
        >
          <Volume2 className="h-3 w-3" aria-hidden="true" />
          <span
            className={`h-1 w-1 rounded-full ${
              metronomeEnabled ? "bg-[var(--mc-green)]" : "bg-[#4a4a4a]"
            }`}
            aria-hidden="true"
          />
          Metronome
        </button>

        <div className="flex items-center gap-1">
          <ToolbarSelect
            id="key-root"
            label="Key"
            value={settings.key_root}
            onChange={(value) => onUpdateSettings({ key_root: value })}
          >
            {keyRoots.map((root) => (
              <option key={root} value={root}>
                {root}
              </option>
            ))}
          </ToolbarSelect>
          <ToolbarSelect
            id="key-mode"
            label="Scale mode"
            hideLabel
            value={settings.key_mode}
            onChange={(value) => onUpdateSettings({ key_mode: value as KeyMode })}
          >
            {keyModes.map((mode) => (
              <option key={mode} value={mode}>
                {modeLabels[mode] ?? mode}
              </option>
            ))}
          </ToolbarSelect>
        </div>

        <ToolbarSelect
          id="genre-select"
          label="Genre"
          value={settings.genre}
          onChange={onSelectGenre}
        >
          <option value="auto">
            {jevEnabled ? "Auto (Jev detects)" : "Auto (from prompt)"}
          </option>
          {genres.map((genre) => (
            <option key={genre.id} value={genre.id}>
              {genre.label}
            </option>
          ))}
        </ToolbarSelect>

        <div className="flex items-center gap-1">
          <span className="text-[9px] uppercase tracking-[0.08em] text-[#8b8b8b]">Swing</span>
          <DragNumber
            id="swing-control"
            label="Swing"
            value={Math.round(settings.swing * 100)}
            min={0}
            max={100}
            suffix="%"
            onValueChange={(value) => onUpdateSettings({ swing: value / 100 })}
          />
          <ToolbarSelect
            id="swing-grid"
            label="Swing grid"
            hideLabel
            value={settings.swing_grid}
            onChange={(value) => onUpdateSettings({ swing_grid: value as SwingGrid })}
          >
            <option value="16th">16th</option>
            <option value="8th">8th</option>
          </ToolbarSelect>
        </div>

        <div className="flex items-center gap-1">
          <ToolbarSelect
            id="model-select"
            label="Model"
            value={selectedModel}
            onChange={onSelectModel}
          >
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label} ({model.pricing_hint})
              </option>
            ))}
            <option value={CUSTOM_MODEL_OPTION}>Custom OpenRouter Model...</option>
          </ToolbarSelect>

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
                className="h-[22px] w-40 rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 text-[9px] text-[#d6d6d6] placeholder:text-[#6a6a6a] outline-none focus-visible:border-[var(--mc-orange)]"
              />
            </>
          )}
        </div>

        {lastUsage && (
          <div
            aria-live="polite"
            className="mc-mono whitespace-nowrap text-[9px] leading-none text-[#8f8f8f]"
          >
            {lastUsage.routed_via === "jev_deterministic" ? (
              <span className="font-semibold text-[var(--mc-green)]">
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

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            disabled={!hasTracks}
            onClick={onExportFullMidi}
            className={`${BUTTON_CLASS} border-[var(--mc-seam-2)] bg-[var(--mc-panel)] text-[#dcdcdc] hover:bg-[#4a4a4a]`}
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            Export Full MIDI
          </button>
          <button
            type="button"
            onClick={openResetDialog}
            className={`${BUTTON_CLASS} border-[var(--mc-seam-2)] bg-[var(--mc-caption-2)] text-[#e8e8e8] hover:bg-[var(--mc-caption-1)]`}
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            New Loop
          </button>
        </div>
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby="reset-dialog-title"
        className="m-auto w-full max-w-sm rounded-[4px] border border-[var(--mc-seam-2)] bg-[var(--mc-panel)] p-4 text-[#e8e8e8] shadow-2xl backdrop:bg-black/70"
      >
        <h2
          id="reset-dialog-title"
          className="text-[13px] font-bold uppercase tracking-[0.06em] text-[#f0f0f0]"
        >
          Start a new <span className="mc-mono">{settings.bars}</span>-bar loop?
        </h2>
        <p className="mt-2 text-[11px] leading-snug text-[#bdbdbd]">
          This clears all current tracks from the workspace. Export your MIDI first if you want to
          keep them.
        </p>
        <div className="mt-4 flex justify-end gap-1.5">
          <button
            type="button"
            autoFocus
            onClick={() => closeDialogWithValue("cancel")}
            className="h-[24px] rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-caption-2)] px-3 text-[10px] font-semibold uppercase tracking-[0.04em] text-[#dcdcdc] transition hover:bg-[var(--mc-caption-1)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => closeDialogWithValue("confirm")}
            className="h-[24px] rounded-[2px] border border-rose-500/60 bg-rose-500 px-3 text-[10px] font-semibold uppercase tracking-[0.04em] text-white transition hover:bg-rose-400"
          >
            Clear Loop
          </button>
        </div>
      </dialog>
    </header>
  );
}
