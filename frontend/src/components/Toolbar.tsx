import {
  ChevronDown,
  Circle,
  Download,
  Drum,
  FolderOpen,
  HelpCircle,
  Keyboard,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Square,
  Unlock,
  Usb,
} from "lucide-react";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  MAX_TYPING_OCTAVE,
  MIN_TYPING_OCTAVE,
  type MidiAccessStatus,
  type MidiInputDeviceInfo,
} from "../audio/liveInput";
import type { PlayheadStore } from "../audio/playheadStore";
import { barsToBeats, formatBarBeat, wrapBeat } from "../audio/scheduler";
import type {
  DrumVariation,
  GenreOption,
  KeyMode,
  LoopBars,
  LoopSettings,
  SwingGrid,
} from "../types/music";
import { Bar1LogoMark } from "./Bar1LogoMark";
import { DragNumber } from "./DragNumber";
import { ModalDialog } from "./ModalDialog";
import { VolumeKnob } from "./VolumeKnob";

export interface ToolbarProps {
  settings: LoopSettings;
  displayBars?: LoopBars;
  keyRoots: string[];
  keyModes: KeyMode[];
  modeLabels: Record<KeyMode, string>;
  genres: GenreOption[];
  isPlaying: boolean;
  isLoadingAudio: boolean;
  currentBeat?: number;
  playheadStore?: PlayheadStore;
  drumsEnabled: boolean;
  drumVariation: DrumVariation;
  drumVolume: number;
  autoGrooveEnabled?: boolean;
  keyLocked?: boolean;
  isGeneratingStarter?: boolean;
  hasTracks: boolean;
  activeArrangementName?: string | null;
  isDirty?: boolean;
  savedCount?: number;
  isSaving?: boolean;
  isRecordArmed?: boolean;
  isRecording?: boolean;
  musicalTypingEnabled?: boolean;
  typingOctave?: number;
  midiStatus?: MidiAccessStatus;
  midiDevices?: readonly MidiInputDeviceInfo[];
  selectedMidiDeviceId?: string;
  onTogglePlay(): void;
  onToggleRecordArm?(): void;
  onToggleMusicalTyping?(): void;
  onShiftTypingOctave?(delta: -1 | 1): void;
  onEnableMidi?(): void;
  onSelectMidiDevice?(deviceId: string): void;
  onUpdateSettings(patch: Partial<LoopSettings>): void;
  onSelectGenre(genreId: string): void;
  onToggleDrums(): void;
  onChangeDrumVariation(variation: DrumVariation): void;
  onChangeDrumVolume(volume: number): void;
  onToggleAutoGroove?(): void;
  onToggleKeyLock?(): void;
  onRegenerateStarter?(): void;
  onSave?(): void;
  onOpenLibrary?(): void;
  onExportFullMidi(): void;
  onConfirmResetLoop(): void;
  onOpenShortcuts?(): void;
}

interface SelectTriggerProps {
  id: string;
  name: string;
  label: string;
  value: string;
  title?: string;
  selectClassName?: string;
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
  onChange,
  children,
}: SelectTriggerProps) {
  return (
    <span className="relative inline-flex items-center">
      <select
        id={id}
        name={name}
        aria-label={label}
        value={value}
        title={title}
        onChange={(event) => onChange(event.target.value)}
        className={`mc-select appearance-none cursor-pointer bg-transparent py-0 pl-2.5 pr-6 text-[11.5px] font-medium leading-none text-[#e4e4e7] outline-none ${selectClassName}`}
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

type ToolbarSelectProps = SelectTriggerProps;

function ToolbarSelect({
  id,
  name,
  label,
  value,
  title,
  selectClassName = "",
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

interface PlaybackBeatDisplayProps {
  playheadStore?: PlayheadStore;
  fallbackBeat: number;
  displayBeats: number;
  isLoadingAudio: boolean;
}

function PlaybackBeatDisplay({
  playheadStore,
  fallbackBeat,
  displayBeats,
  isLoadingAudio,
}: PlaybackBeatDisplayProps) {
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      playheadStore ? playheadStore.subscribe(onStoreChange) : () => {},
    [playheadStore],
  );
  const getSnapshot = useCallback(() => {
    const rawBeat = playheadStore ? playheadStore.getBeat() : fallbackBeat;
    return Math.floor(wrapBeat(rawBeat, displayBeats));
  }, [playheadStore, fallbackBeat, displayBeats]);
  const beatIndex = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  return (
    <div
      className="mc-mono inline-flex h-[26px] min-w-[74px] items-center justify-center rounded-[4px] border border-[#222327] bg-[#08090a] px-2 text-[12px] font-semibold leading-none text-[var(--mc-green)]"
      aria-label="Loop playback position"
    >
      {isLoadingAudio ? "Loading audio..." : formatBarBeat(beatIndex, displayBeats)}
    </div>
  );
}

export function Toolbar({
  settings,
  displayBars,
  keyRoots,
  keyModes,
  modeLabels,
  genres,
  isPlaying,
  isLoadingAudio,
  currentBeat = 0,
  playheadStore,
  drumsEnabled,
  drumVariation,
  drumVolume,
  autoGrooveEnabled = true,
  keyLocked = false,
  isGeneratingStarter = false,
  hasTracks,
  activeArrangementName = null,
  isDirty = false,
  savedCount = 0,
  isSaving = false,
  isRecordArmed = false,
  isRecording = false,
  musicalTypingEnabled = false,
  typingOctave = 4,
  midiStatus,
  midiDevices = [],
  selectedMidiDeviceId = "all",
  onTogglePlay,
  onToggleRecordArm,
  onToggleMusicalTyping,
  onShiftTypingOctave,
  onEnableMidi,
  onSelectMidiDevice,
  onUpdateSettings,
  onSelectGenre,
  onToggleDrums,
  onChangeDrumVariation,
  onChangeDrumVolume,
  onToggleAutoGroove,
  onToggleKeyLock,
  onRegenerateStarter,
  onSave,
  onOpenLibrary,
  onExportFullMidi,
  onConfirmResetLoop,
  onOpenShortcuts,
}: ToolbarProps) {
  const [isResetOpen, setIsResetOpen] = useState(false);
  const [resetReturnValue, setResetReturnValue] = useState<"cancel" | "confirm">("cancel");

  const openResetDialog = () => {
    if (!hasTracks) {
      onConfirmResetLoop();
      return;
    }
    setResetReturnValue("cancel");
    setIsResetOpen(true);
  };

  const closeResetDialog = (value: "cancel" | "confirm") => {
    setResetReturnValue(value);
    setIsResetOpen(false);
    if (value === "confirm") {
      onConfirmResetLoop();
    }
  };

  return (
    <header className="border-b border-[var(--mc-header-border)] bg-[var(--mc-header-top)] text-[#e8e8e8]">
      {/* Tier 1: Brand, Transport Deck, and Primary File Actions */}
      <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-[var(--mc-header-border)] bg-[var(--mc-header-top)] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Bar1LogoMark data-testid="bar1-logo-mark" className="h-5 w-5 shrink-0" />
          <h1 className="shrink-0 text-[12px] font-bold tracking-[0.14em] text-[#f0f0f2]">
            BAR<span className="text-[var(--mc-orange)]">1</span>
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
          <button
            type="button"
            disabled={!isPlaying && !hasTracks && !drumsEnabled}
            onClick={onTogglePlay}
            className={`inline-flex h-[26px] min-w-[64px] items-center justify-center gap-1.5 rounded-[5px] border px-2.5 text-[11px] transition disabled:cursor-not-allowed disabled:opacity-40 ${
              isPlaying
                ? "border-[var(--mc-header-border-strong)] bg-[#232327] font-semibold text-[#f4f4f5] hover:border-[#4b4b56] hover:bg-[#2d2d33]"
                : "border-[#e0861c] bg-[var(--mc-orange)] font-bold text-[#161618] hover:bg-[#ffb057]"
            }`}
          >
            {isPlaying ? (
              <>
                <Square className="h-3 w-3 fill-current text-[var(--mc-orange)]" aria-hidden="true" />
                Stop
              </>
            ) : (
              <>
                <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                Play
              </>
            )}
          </button>

          {onToggleRecordArm && (
            <button
              type="button"
              disabled={!hasTracks}
              aria-pressed={isRecordArmed}
              aria-label={isRecording ? "Recording armed (active)" : isRecordArmed ? "Disarm record" : "Arm record"}
              title={
                !hasTracks
                  ? "Add a track to record live notes"
                  : isRecordArmed
                    ? "Record armed — play loop and use QWERTY or MIDI to capture notes"
                    : "Arm recording for active track"
              }
              onClick={onToggleRecordArm}
              className={`inline-flex h-[26px] items-center justify-center gap-1.5 rounded-[5px] border px-2 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                isRecording
                  ? "border-rose-500 bg-rose-600/90 text-white hover:bg-rose-500"
                  : isRecordArmed
                    ? "border-rose-500/70 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                    : "border-[#2c2c34] bg-[#19191e] text-[#b4b4bd] hover:border-rose-500/50 hover:text-rose-200"
              }`}
            >
              <Circle
                className={`h-2.5 w-2.5 fill-current ${
                  isRecording
                    ? "animate-pulse text-white"
                    : isRecordArmed
                      ? "text-rose-400"
                      : "text-rose-500/70"
                }`}
                aria-hidden="true"
              />
              Rec
            </button>
          )}

          <PlaybackBeatDisplay
            playheadStore={playheadStore}
            fallbackBeat={currentBeat}
            displayBeats={barsToBeats(displayBars ?? settings.bars)}
            isLoadingAudio={isLoadingAudio}
          />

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

          <div className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#2a2a30] bg-[#16161a] px-1.5 py-0.5">
            <button
              type="button"
              aria-pressed={drumsEnabled}
              onClick={onToggleDrums}
              className={`inline-flex h-[22px] items-center gap-1.5 rounded-[4px] border px-2 text-[11px] font-medium transition ${
                drumsEnabled
                  ? "border-[#3c3c46] bg-[#24242b] text-[#f4f4f5]"
                  : "border-transparent bg-transparent text-[#9a9aa3] hover:text-[#e4e4e7]"
              }`}
            >
              <Drum className="h-3 w-3" aria-hidden="true" />
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  drumsEnabled ? "bg-[var(--mc-green)]" : "bg-[#4a4a52]"
                }`}
                aria-hidden="true"
              />
              Drums
            </button>

            <div
              role="group"
              aria-label="Drum variation"
              className="inline-flex h-[22px] items-center rounded-[4px] border border-[#26262c] bg-[#101014] p-0.5"
            >
              {(["A", "B"] as const).map((variation) => {
                const active = drumVariation === variation;
                return (
                  <button
                    key={variation}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeDrumVariation(variation)}
                    className={`inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-[3px] px-1.5 text-[10px] font-semibold transition ${
                      active
                        ? "bg-[#2a2a33] text-[var(--mc-orange)]"
                        : "text-[#8a8a94] hover:text-[#d4d4d8]"
                    }`}
                  >
                    {variation}
                  </button>
                );
              })}
            </div>

            <VolumeKnob
              volume={drumVolume}
              defaultVolume={0.75}
              label="Drum volume"
              onVolumeChange={onChangeDrumVolume}
            />
          </div>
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
          {onOpenShortcuts && (
            <button
              type="button"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              onClick={onOpenShortcuts}
              className="inline-flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-[#2d2d32] bg-transparent text-[#a1a1aa] transition hover:border-[#3e3e46] hover:bg-[#222227] hover:text-[#f0f0f2]"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Tier 2: Session Musical Parameters */}
      <div className="flex min-h-[40px] flex-wrap items-center justify-center gap-x-3 gap-y-1.5 bg-[var(--mc-header-sub)] px-3 py-1.5">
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
            {onToggleKeyLock && (
              <>
                <span className="h-4 w-px bg-[#28282e]" aria-hidden="true" />
                <button
                  type="button"
                  aria-pressed={keyLocked}
                  aria-label={keyLocked ? "Unlock key" : "Lock key"}
                  title={
                    keyLocked
                      ? "Key locked — click to allow random keys on song starter"
                      : "Key unlocked — song starter picks a random key; click to lock"
                  }
                  onClick={onToggleKeyLock}
                  className={`inline-flex h-full w-[26px] items-center justify-center rounded-r-[5px] transition ${
                    keyLocked
                      ? "text-[var(--mc-orange)] hover:bg-[#232329]"
                      : "text-[#8a8a94] hover:bg-[#232329] hover:text-[#e4e4e7]"
                  }`}
                >
                  {keyLocked ? (
                    <Lock className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Unlock className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
              </>
            )}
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
          <option value="auto">Auto (from prompt)</option>
          {genres.map((genre) => (
            <option key={genre.id} value={genre.id}>
              {genre.label}
            </option>
          ))}
        </ToolbarSelect>

        {(onToggleAutoGroove || onRegenerateStarter) && (
          <div className="inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-[#2a2a30] bg-[#16161a] px-1">
            {onToggleAutoGroove && (
              <button
                type="button"
                aria-pressed={autoGrooveEnabled}
                title="Automatically populate a starter groove when selecting a genre"
                onClick={onToggleAutoGroove}
                className={`inline-flex h-[22px] items-center gap-1.5 rounded-[4px] border px-2 text-[11px] font-medium transition ${
                  autoGrooveEnabled
                    ? "border-[#3c3c46] bg-[#24242b] text-[#f4f4f5]"
                    : "border-transparent bg-transparent text-[#9a9aa3] hover:text-[#e4e4e7]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    autoGrooveEnabled ? "bg-[var(--mc-green)]" : "bg-[#4a4a52]"
                  }`}
                  aria-hidden="true"
                />
                Auto-Groove
              </button>
            )}
            {onRegenerateStarter && (
              <button
                type="button"
                aria-label="Regenerate starter groove"
                title={
                  settings.genre === "auto"
                    ? "Select a genre to regenerate a starter groove"
                    : "Regenerate genre starter groove"
                }
                disabled={settings.genre === "auto" || isGeneratingStarter}
                onClick={onRegenerateStarter}
                className="inline-flex h-[22px] w-[24px] items-center justify-center rounded-[4px] border border-[#26262c] bg-[#101014] text-[#c4c4cc] transition hover:border-[#44444e] hover:text-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isGeneratingStarter ? "animate-spin text-[var(--mc-orange)]" : ""}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        )}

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

        {(onToggleMusicalTyping || midiStatus !== undefined) && (
          <>
            <span className={ROW_DIVIDER_CLASS} aria-hidden="true" />
            <div className="inline-flex flex-wrap items-center gap-1.5">
              {onToggleMusicalTyping && (
                <div className="inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-[#2a2a30] bg-[#16161a] px-1">
                  <button
                    type="button"
                    aria-pressed={musicalTypingEnabled}
                    aria-label="Musical Typing"
                    title="Toggle QWERTY musical typing (Shift+K) — Z/X shifts octave"
                    onClick={onToggleMusicalTyping}
                    className={`inline-flex h-[22px] items-center gap-1.5 rounded-[4px] border px-2 text-[11px] font-medium transition ${
                      musicalTypingEnabled
                        ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]"
                        : "border-transparent bg-transparent text-[#9a9aa3] hover:text-[#e4e4e7]"
                    }`}
                  >
                    <Keyboard className="h-3 w-3" aria-hidden="true" />
                    Keys
                  </button>
                  {musicalTypingEnabled && onShiftTypingOctave && (
                    <div
                      role="group"
                      aria-label="Typing octave"
                      className="inline-flex h-[22px] items-center rounded-[4px] border border-[#26262c] bg-[#101014] px-0.5 text-[10px]"
                    >
                      <button
                        type="button"
                        aria-label="Octave down"
                        title="Shift typing octave down (Z)"
                        disabled={typingOctave <= MIN_TYPING_OCTAVE}
                        onClick={() => onShiftTypingOctave(-1)}
                        className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-[3px] text-[#a1a1aa] transition hover:bg-[#232329] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        -
                      </button>
                      <span
                        data-testid="typing-octave-badge"
                        className="mc-mono px-1 text-[10px] font-semibold text-[#e8c47a]"
                      >
                        C{typingOctave}
                      </span>
                      <button
                        type="button"
                        aria-label="Octave up"
                        title="Shift typing octave up (X)"
                        disabled={typingOctave >= MAX_TYPING_OCTAVE}
                        onClick={() => onShiftTypingOctave(1)}
                        className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-[3px] text-[#a1a1aa] transition hover:bg-[#232329] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        +
                      </button>
                    </div>
                  )}
                </div>
              )}

              {midiStatus === "unsupported" && (
                <span
                  data-testid="midi-unavailable"
                  title="Web MIDI is unavailable in this browser; QWERTY musical typing remains available"
                  className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-[#28282f] bg-[#151519] px-2 text-[10.5px] font-medium text-[#7c7c86]"
                >
                  <Usb className="h-3 w-3 opacity-60" aria-hidden="true" />
                  MIDI N/A
                </span>
              )}

              {midiStatus &&
                midiStatus !== "unsupported" &&
                midiStatus !== "ready" &&
                onEnableMidi && (
                  <button
                    type="button"
                    disabled={midiStatus === "requesting"}
                    onClick={onEnableMidi}
                    title={
                      midiStatus === "denied"
                        ? "Web MIDI permission denied — click to retry"
                        : "Connect a hardware Web MIDI controller"
                    }
                    className={`inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border px-2 text-[11px] font-medium transition disabled:cursor-wait disabled:opacity-60 ${
                      midiStatus === "denied"
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:border-amber-400/60"
                        : "border-[#2e2e34] bg-[var(--mc-header-control)] text-[#c4c4cc] hover:border-[#44444e] hover:text-white"
                    }`}
                  >
                    <Usb className="h-3 w-3" aria-hidden="true" />
                    {midiStatus === "requesting"
                      ? "MIDI..."
                      : midiStatus === "denied"
                        ? "MIDI Blocked"
                        : "MIDI"}
                  </button>
                )}

              {midiStatus === "ready" && onSelectMidiDevice && (
                <div className="inline-flex h-[28px] items-center rounded-[6px] border border-[#2e2e34] bg-[var(--mc-header-control)] pl-2 transition focus-within:border-[var(--mc-orange)] hover:border-[#3c3c45]">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      midiDevices.length > 0 ? "bg-[var(--mc-green)]" : "bg-[#52525b]"
                    }`}
                    aria-hidden="true"
                  />
                  <SelectTrigger
                    id="midi-input-select"
                    name="midi_input"
                    label="MIDI input device"
                    value={selectedMidiDeviceId}
                    title="Select Web MIDI input device"
                    selectClassName="h-full max-w-[150px] truncate"
                    onChange={onSelectMidiDevice}
                  >
                    <option value="all">
                      {midiDevices.length > 0
                        ? `All MIDI (${midiDevices.length})`
                        : "No MIDI devices"}
                    </option>
                    {midiDevices.map((device) => (
                      <option key={device.id} value={device.id}>
                        {device.name}
                      </option>
                    ))}
                  </SelectTrigger>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <ModalDialog
        open={isResetOpen}
        onClose={() => closeResetDialog("cancel")}
        closeReturnValue={resetReturnValue}
        ariaLabelledBy="reset-dialog-title"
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
            onClick={() => closeResetDialog("cancel")}
            className="h-[30px] rounded-[6px] border border-[#34343a] bg-[#26262b] px-3.5 text-[11px] font-semibold text-[#d4d4d8] transition hover:bg-[#303036]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => closeResetDialog("confirm")}
            className="h-[30px] rounded-[6px] border border-rose-500/60 bg-rose-500 px-3.5 text-[11px] font-semibold text-white transition hover:bg-rose-400"
          >
            Clear Loop
          </button>
        </div>
      </ModalDialog>
    </header>
  );
}
