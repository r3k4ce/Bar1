import {
  ChevronDown,
  Download,
  FolderOpen,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Volume2,
} from "lucide-react";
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
  displayBars?: LoopBars;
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
  activeArrangementName?: string | null;
  isDirty?: boolean;
  savedCount?: number;
  isSaving?: boolean;
  onPlay(): void;
  onStop(): void;
  onUpdateSettings(patch: Partial<LoopSettings>): void;
  onSelectGenre(genreId: string): void;
  onToggleMetronome(): void;
  onSelectModel(model: string): void;
  onCustomModelChange(model: string): void;
  onSave?(): void;
  onOpenLibrary?(): void;
  onExportFullMidi(): void;
  onConfirmResetLoop(): void;
}

interface SelectTriggerProps {
  id: string;
  name: string;
  label: string;
  value: string;
  title?: string;
  selectClassName?: string;
  leadingIcon?: ReactNode;
  onChange: (value: string) => void;
  children: ReactNode;
}

function SelectTrigger({
  id,
  name,
  label,
  value,
  title,
  selectClassName = "",
  leadingIcon,
  onChange,
  children,
}: SelectTriggerProps) {
  return (
    <span className="relative inline-flex items-center">
      {leadingIcon && (
        <span className="pointer-events-none absolute left-2 z-10 flex items-center" aria-hidden="true">
          {leadingIcon}
        </span>
      )}
      <select
        id={id}
        name={name}
        aria-label={label}
        value={value}
        title={title}
        onChange={(event) => onChange(event.target.value)}
        className={`mc-select appearance-none cursor-pointer bg-transparent py-0 text-[11.5px] font-medium leading-none text-[#e4e4e7] outline-none ${
          leadingIcon ? "pl-6 pr-6" : "pl-2.5 pr-6"
        } ${selectClassName}`}
      >
        {children}
      </select>
      <ChevronDown
        className="mc-select-chevron pointer-events-none absolute right-2 h-3 w-3 text-[#71717a]"
        aria-hidden="true"
      />
    </span>
  );
}

interface ToolbarSelectProps {
  id: string;
  name: string;
  label: string;
  value: string;
  title?: string;
  selectClassName?: string;
  leadingIcon?: ReactNode;
  onChange: (value: string) => void;
  children: ReactNode;
}

function ToolbarSelect({
  id,
  name,
  label,
  value,
  title,
  selectClassName = "",
  leadingIcon,
  onChange,
  children,
}: ToolbarSelectProps) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <label
        htmlFor={id}
        className="text-[10px] font-semibold tracking-[0.03em] text-[#8e8e96]"
      >
        {label}
      </label>
      <div className="inline-flex h-[28px] items-center rounded-[6px] border border-[#2e2e34] bg-[var(--mc-header-control)] transition focus-within:border-[var(--mc-orange)] hover:border-[#3c3c45]">
        <SelectTrigger
          id={id}
          name={name}
          label={label}
          value={value}
          title={title}
          selectClassName={`h-full ${selectClassName}`}
          leadingIcon={leadingIcon}
          onChange={onChange}
        >
          {children}
        </SelectTrigger>
      </div>
    </div>
  );
}

const SECTION_LABEL_CLASS = "text-[10px] font-semibold tracking-[0.03em] text-[#8e8e96]";
const ROW_DIVIDER_CLASS = "hidden h-4 w-px bg-[#2c2c32] sm:block";
const SEGMENT_GROUP_CLASS =
  "inline-flex h-[28px] items-center rounded-[6px] border border-[#2b2b30] bg-[#121214] p-[2px]";

export function Toolbar({
  settings,
  displayBars,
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
  activeArrangementName = null,
  isDirty = false,
  savedCount = 0,
  isSaving = false,
  onPlay,
  onStop,
  onUpdateSettings,
  onSelectGenre,
  onToggleMetronome,
  onSelectModel,
  onCustomModelChange,
  onSave,
  onOpenLibrary,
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

  const activeModelOption = models.find((model) => model.id === selectedModel);
  const selectedModelTitle =
    selectedModel === CUSTOM_MODEL_OPTION
      ? customModel || "Custom OpenRouter Model"
      : activeModelOption
        ? `${activeModelOption.label} (${activeModelOption.pricing_hint})`
        : selectedModel;

  return (
    <header className="border-b border-[var(--mc-header-border)] bg-[var(--mc-header-top)] text-[#e8e8e8]">
      {/* Tier 1: Brand, Transport Deck, and Primary File Actions */}
      <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-[var(--mc-header-border)] bg-[var(--mc-header-top)] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--mc-orange)] shadow-[0_0_8px_rgba(255,158,44,0.75)]"
            aria-hidden="true"
          />
          <h1 className="shrink-0 text-[12px] font-bold tracking-[0.14em] text-[#f0f0f2]">
            MIDI<span className="text-[var(--mc-orange)]">_</span>COMP
          </h1>
          {activeArrangementName && (
            <span
              title={activeArrangementName}
              className="inline-flex max-w-[180px] items-center gap-1 rounded-[5px] border border-[#2c2c34] bg-[#16161a] px-2 py-0.5 text-[11px] font-medium text-[#d4d4d8]"
            >
              <span className="truncate">{activeArrangementName}</span>
              {isDirty && (
                <span
                  aria-label="Unsaved changes"
                  title="Unsaved changes"
                  className="shrink-0 font-bold text-[var(--mc-orange)]"
                >
                  *
                </span>
              )}
            </span>
          )}
        </div>

        <div className="inline-flex flex-wrap items-center gap-2 rounded-[8px] border border-[#26262b] bg-[var(--mc-header-well)] px-2 py-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={isPlaying || !hasTracks}
              onClick={onPlay}
              className="inline-flex h-[26px] items-center gap-1.5 rounded-[5px] border border-[#e0861c] bg-[var(--mc-orange)] px-2.5 text-[11px] font-bold text-[#161618] transition hover:bg-[#ffb057] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              Play
            </button>
            <button
              type="button"
              disabled={!isPlaying}
              onClick={onStop}
              className="inline-flex h-[26px] items-center gap-1.5 rounded-[5px] border border-[var(--mc-header-border-strong)] bg-[#232327] px-2.5 text-[11px] font-semibold text-[#d4d4d8] transition hover:bg-[#2d2d33] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              Stop
            </button>
          </div>

          <div
            className="mc-mono inline-flex h-[26px] min-w-[74px] items-center justify-center rounded-[4px] border border-[#222327] bg-[#08090a] px-2 text-[12px] font-semibold leading-none text-[var(--mc-green)]"
            aria-label="Loop playback position"
          >
            {isLoadingAudio
              ? "Loading audio..."
              : formatBarBeat(currentBeat, barsToBeats(displayBars ?? settings.bars))}
          </div>

          <span className="h-4 w-px bg-[#27272c]" aria-hidden="true" />

          <div className="inline-flex items-center gap-1 rounded-[5px] border border-[#25252a] bg-[var(--mc-header-control)] px-1 py-0.5">
            <DragNumber
              id="bpm-control"
              label="BPM"
              value={settings.bpm}
              min={60}
              max={200}
              decimals={1}
              showSteppers
              className="h-[22px] w-[52px] border-0 bg-transparent px-1 text-[13px] font-bold text-[var(--mc-orange)]"
              onValueChange={(value) => onUpdateSettings({ bpm: Math.round(value) })}
            />
            <span className="pr-1 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[#8c8c94]">
              BPM
            </span>
          </div>

          <span className="mc-mono px-1 text-[11px] font-semibold text-[#8a8a93]">4/4</span>

          <button
            type="button"
            aria-pressed={metronomeEnabled}
            onClick={onToggleMetronome}
            className={`inline-flex h-[26px] items-center gap-1.5 rounded-[5px] border px-2 text-[11px] font-medium transition ${
              metronomeEnabled
                ? "border-[#3c3c46] bg-[#24242b] text-[#f4f4f5]"
                : "border-[#2a2a30] bg-[#16161a] text-[#9a9aa3] hover:border-[#383840] hover:text-[#e4e4e7]"
            }`}
          >
            <Volume2 className="h-3 w-3" aria-hidden="true" />
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                metronomeEnabled ? "bg-[var(--mc-green)]" : "bg-[#4a4a52]"
              }`}
              aria-hidden="true"
            />
            Metronome
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {onSave && (
            <button
              type="button"
              disabled={!hasTracks || isSaving}
              onClick={onSave}
              title={hasTracks ? "Save current arrangement" : "Add at least one track to save"}
              className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-[#38383d] bg-[#26262a] px-2.5 text-[11px] font-semibold text-[#ececef] transition hover:border-[var(--mc-orange)] hover:bg-[#313137] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Save className="h-3 w-3" aria-hidden="true" />
              Save
            </button>
          )}
          {onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-[#323238] bg-[#1d1d22] px-2.5 text-[11px] font-medium text-[#d4d4d8] transition hover:border-[#44444e] hover:bg-[#27272e] hover:text-[#f4f4f5]"
            >
              <FolderOpen className="h-3 w-3" aria-hidden="true" />
              {savedCount > 0 ? `Library (${savedCount})` : "Library"}
            </button>
          )}
          <button
            type="button"
            disabled={!hasTracks}
            onClick={onExportFullMidi}
            className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-[#38383d] bg-[#26262a] px-2.5 text-[11px] font-semibold text-[#ececef] transition hover:bg-[#313137] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            Export Full MIDI
          </button>
          <button
            type="button"
            onClick={openResetDialog}
            className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-[#2d2d32] bg-transparent px-2.5 text-[11px] font-medium text-[#a1a1aa] transition hover:border-[#3e3e46] hover:bg-[#222227] hover:text-[#f0f0f2]"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            New Loop
          </button>
        </div>
      </div>

      {/* Tier 2: Session Musical Parameters and AI Model Selection */}
      <div className="flex min-h-[40px] flex-wrap items-center gap-x-3 gap-y-1.5 bg-[var(--mc-header-sub)] px-3 py-1.5">
        <div className="inline-flex items-center gap-1.5">
          <span className={SECTION_LABEL_CLASS}>Bars</span>
          <div role="group" aria-label="Loop length" className={SEGMENT_GROUP_CLASS}>
            {([4, 8] as const).map((barCount: LoopBars) => {
              const active = settings.bars === barCount;
              return (
                <button
                  key={barCount}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onUpdateSettings({ bars: barCount })}
                  className={`h-[22px] rounded-[4px] px-2 text-[11px] font-semibold transition ${
                    active
                      ? "bg-[#2f2f36] text-[#f4f4f5]"
                      : "text-[#8e8e96] hover:text-[#d4d4d8]"
                  }`}
                >
                  {barCount} Bars
                </button>
              );
            })}
          </div>
        </div>

        <span className={ROW_DIVIDER_CLASS} aria-hidden="true" />

        <div className="inline-flex items-center gap-1.5">
          <label htmlFor="key-root" className={SECTION_LABEL_CLASS}>
            Key
          </label>
          <div className="inline-flex h-[28px] items-center rounded-[6px] border border-[#2e2e34] bg-[var(--mc-header-control)] transition focus-within:border-[var(--mc-orange)] hover:border-[#3c3c45]">
            <SelectTrigger
              id="key-root"
              name="key_root"
              label="Key"
              value={settings.key_root}
              selectClassName="h-full min-w-[46px]"
              onChange={(value) => onUpdateSettings({ key_root: value })}
            >
              {keyRoots.map((root) => (
                <option key={root} value={root}>
                  {root}
                </option>
              ))}
            </SelectTrigger>
            <span className="h-4 w-px bg-[#28282e]" aria-hidden="true" />
            <label htmlFor="key-mode" className="sr-only">
              Scale mode
            </label>
            <SelectTrigger
              id="key-mode"
              name="key_mode"
              label="Scale mode"
              value={settings.key_mode}
              selectClassName="h-full min-w-[84px]"
              onChange={(value) => onUpdateSettings({ key_mode: value as KeyMode })}
            >
              {keyModes.map((mode) => (
                <option key={mode} value={mode}>
                  {modeLabels[mode] ?? mode}
                </option>
              ))}
            </SelectTrigger>
          </div>
        </div>

        <span className={ROW_DIVIDER_CLASS} aria-hidden="true" />

        <ToolbarSelect
          id="genre-select"
          name="genre"
          label="Genre"
          value={settings.genre}
          selectClassName="min-w-[138px] max-w-[195px] truncate"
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

        <span className={ROW_DIVIDER_CLASS} aria-hidden="true" />

        <div className="inline-flex items-center gap-1.5">
          <span className={SECTION_LABEL_CLASS}>Swing</span>
          <DragNumber
            id="swing-control"
            label="Swing"
            value={Math.round(settings.swing * 100)}
            min={0}
            max={100}
            suffix="%"
            className="w-[54px]"
            onValueChange={(value) => onUpdateSettings({ swing: value / 100 })}
          />
          <div role="group" aria-label="Swing grid" className={SEGMENT_GROUP_CLASS}>
            {(["16th", "8th"] as const).map((grid: SwingGrid) => {
              const active = settings.swing_grid === grid;
              return (
                <button
                  key={grid}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onUpdateSettings({ swing_grid: grid })}
                  className={`h-[22px] rounded-[4px] px-2 text-[11px] font-semibold transition ${
                    active
                      ? "bg-[#2f2f36] text-[#f4f4f5]"
                      : "text-[#8e8e96] hover:text-[#d4d4d8]"
                  }`}
                >
                  {grid}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <ToolbarSelect
            id="model-select"
            name="model"
            label="Model"
            value={selectedModel}
            title={selectedModelTitle}
            selectClassName="min-w-[165px] max-w-[215px] truncate"
            leadingIcon={<Sparkles className="h-3 w-3 text-[var(--mc-orange)]" />}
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
                className="h-[28px] w-44 rounded-[6px] border border-[#2e2e34] bg-[var(--mc-header-control)] px-2 text-[11.5px] text-[#e4e4e7] placeholder:text-[#6a6a72] outline-none transition focus-visible:border-[var(--mc-orange)]"
              />
            </>
          )}

          {lastUsage && (
            <div
              aria-live="polite"
              className="mc-mono inline-flex h-[24px] items-center gap-1.5 whitespace-nowrap rounded-full border border-[#28282d] bg-[var(--mc-header-control)] px-2.5 text-[10.5px] leading-none text-[#9ca3af]"
            >
              {lastUsage.routed_via === "jev_deterministic" ? (
                <>
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[var(--mc-green)]"
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-[var(--mc-green)]">
                    Jev Instant ({lastUsage.jev_action})
                  </span>
                </>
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
        </div>
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby="reset-dialog-title"
        className="m-auto w-full max-w-sm rounded-[10px] border border-[#34343a] bg-[#1c1c20] p-5 text-[#e8e8e8] shadow-2xl backdrop:bg-black/75"
      >
        <h2
          id="reset-dialog-title"
          className="text-[14px] font-bold tracking-[0.02em] text-[#f4f4f5]"
        >
          Start a new <span className="mc-mono">{settings.bars}</span>-bar loop?
        </h2>
        <p className="mt-2 text-[12px] leading-relaxed text-[#a1a1aa]">
          This clears all current tracks from the workspace. Export your MIDI first if you want to
          keep them.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => closeDialogWithValue("cancel")}
            className="h-[30px] rounded-[6px] border border-[#34343a] bg-[#26262b] px-3.5 text-[11px] font-semibold text-[#d4d4d8] transition hover:bg-[#303036]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => closeDialogWithValue("confirm")}
            className="h-[30px] rounded-[6px] border border-rose-500/60 bg-rose-500 px-3.5 text-[11px] font-semibold text-white transition hover:bg-rose-400"
          >
            Clear Loop
          </button>
        </div>
      </dialog>
    </header>
  );
}
