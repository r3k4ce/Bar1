import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Circle,
  Download,
  Drum,
  FolderOpen,
  HelpCircle,
  Keyboard,
  Loader2,
  Lock,
  MoreVertical,
  Play,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  SkipBack,
  Square,
  Undo2,
  Unlock,
  Upload,
  Usb,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  MAX_TYPING_OCTAVE,
  MIN_TYPING_OCTAVE,
  type MidiAccessStatus,
  type MidiInputDeviceInfo,
} from "../audio/liveInput";
import type { PlayheadStore } from "../audio/playheadStore";
import { barsToBeats, formatBarBeat, wrapBeat } from "../audio/scheduler";
import { createTapTempoTracker, type TapTempoTracker } from "../music/tapTempo";
import {
  formatShortcutBinding,
  getEffectiveBinding,
  isCharacterShortcutActive,
  useShortcutPreferences,
} from "../state/shortcutPreferences";
import type {
  DrumVariation,
  GenreOption,
  KeyMode,
  LoopBars,
  LoopSettings,
  SwingGrid,
} from "../types/music";
import { ActionMenu, type ActionMenuItem } from "./ActionMenu";
import { Bar1LogoMark } from "./Bar1LogoMark";
import { ButtonLabel } from "./ButtonLabel";
import { DragNumber } from "./DragNumber";
import { IconButton } from "./IconButton";
import { MasterMeter } from "./MasterMeter";
import { ModalDialog } from "./ModalDialog";
import { StudioSelect } from "./StudioSelect";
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
  masterVolume?: number;
  getMasterPeakLevel?: () => number;
  autoGrooveEnabled?: boolean;
  keyLocked?: boolean;
  isGeneratingStarter?: boolean;
  hasTracks: boolean;
  activeArrangementName?: string | null;
  isDirty?: boolean;
  savedCount?: number;
  isSaving?: boolean;
  isImportingMidi?: boolean;
  libraryLoadFailed?: boolean;
  isExportingFullMidi?: boolean;
  isRecordArmed?: boolean;
  isRecording?: boolean;
  musicalTypingEnabled?: boolean;
  keyboardDrawerOpen?: boolean;
  typingOctave?: number;
  midiStatus?: MidiAccessStatus;
  midiDevices?: readonly MidiInputDeviceInfo[];
  selectedMidiDeviceId?: string;
  canUndo?: boolean;
  canRedo?: boolean;
  onTogglePlay(): void;
  onReturnToStart?(): void;
  onToggleRecordArm?(): void;
  onToggleMusicalTyping?(): void;
  onToggleKeyboardDrawer?(): void;
  onShiftTypingOctave?(delta: -1 | 1): void;
  onEnableMidi?(): void;
  onSelectMidiDevice?(deviceId: string): void;
  onUpdateSettings(patch: Partial<LoopSettings>): void;
  onTapTempo?(): void;
  onSelectGenre(genreId: string): void;
  onToggleDrums(): void;
  onChangeDrumVariation(variation: DrumVariation): void;
  onChangeDrumVolume(volume: number): void;
  onChangeMasterVolume?(volume: number): void;
  onToggleAutoGroove?(): void;
  onToggleKeyLock?(): void;
  onRegenerateStarter?(): void;
  onUndo?(): void;
  onRedo?(): void;
  onSave?(): void;
  onOpenLibrary?(): void;
  onImportMidi?(file: File): void;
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
    <StudioSelect
      id={id}
      name={name}
      aria-label={label}
      value={value}
      title={title}
      size="standard"
      variant="bare"
      selectClassName={selectClassName}
      onChange={(event) => onChange(event.target.value)}
    >
      {children}
    </StudioSelect>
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
    <div className="inline-flex w-full min-w-0 max-w-full items-center gap-1.5 sm:w-auto">
      <label
        htmlFor={id}
        className="shrink-0 text-[0.625rem] font-semibold tracking-[0.03em] text-[var(--mc-text-secondary)]"
      >
        {label}
      </label>
      <div className="inline-flex min-h-[var(--mc-control-h-standard)] min-w-0 flex-1 items-center rounded-[var(--mc-radius-standard)] border border-[var(--mc-control-border-header)] bg-[var(--mc-header-control)] transition focus-within:border-[var(--mc-control-border-focus)] hover:border-[var(--mc-text-secondary)] sm:flex-initial">
        <SelectTrigger
          id={id}
          name={name}
          label={label}
          value={value}
          title={title}
          selectClassName={`w-full rounded-[var(--mc-radius-standard)] ${selectClassName}`}
          onChange={onChange}
        >
          {children}
        </SelectTrigger>
      </div>
    </div>
  );
}

const SECTION_LABEL_CLASS =
  "text-[0.625rem] font-semibold tracking-[0.03em] text-[var(--mc-text-secondary)]";
const ROW_DIVIDER_CLASS = "hidden h-4 w-px bg-[var(--mc-border-subtle)] sm:block";
const SEGMENT_GROUP_CLASS =
  "inline-flex min-h-[var(--mc-control-h-standard)] flex-wrap items-center gap-0.5 rounded-[var(--mc-radius-standard)] border border-[var(--mc-control-border-header)] bg-[var(--mc-surface-well)] p-[2px]";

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
    <output
      className="mc-mono inline-flex min-h-[var(--mc-control-h-compact)] w-[144px] shrink-0 items-center justify-center whitespace-nowrap rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-bg-canvas)] px-2 py-0.5 text-xs font-semibold leading-none tabular-nums text-[var(--mc-green)]"
      aria-label="Loop playback position"
      aria-live="off"
      aria-busy={isLoadingAudio || undefined}
      title={isLoadingAudio ? "Loading audio samples" : undefined}
    >
      {isLoadingAudio ? "Loading audio..." : formatBarBeat(beatIndex, displayBeats)}
    </output>
  );
}

const EMPTY_MIDI_DEVICES: readonly MidiInputDeviceInfo[] = [];

export const Toolbar = memo(function Toolbar({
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
  masterVolume = 1.0,
  getMasterPeakLevel,
  autoGrooveEnabled = true,
  keyLocked = false,
  isGeneratingStarter = false,
  hasTracks,
  activeArrangementName = null,
  isDirty = false,
  savedCount = 0,
  isSaving = false,
  isImportingMidi = false,
  libraryLoadFailed = false,
  isExportingFullMidi = false,
  isRecordArmed = false,
  isRecording = false,
  musicalTypingEnabled = false,
  keyboardDrawerOpen = false,
  typingOctave = 4,
  midiStatus,
  midiDevices = EMPTY_MIDI_DEVICES,
  selectedMidiDeviceId = "all",
  canUndo = false,
  canRedo = false,
  onTogglePlay,
  onReturnToStart,
  onToggleRecordArm,
  onToggleMusicalTyping,
  onToggleKeyboardDrawer,
  onShiftTypingOctave,
  onEnableMidi,
  onSelectMidiDevice,
  onUpdateSettings,
  onTapTempo,
  onSelectGenre,
  onToggleDrums,
  onChangeDrumVariation,
  onChangeDrumVolume,
  onChangeMasterVolume,
  onToggleAutoGroove,
  onToggleKeyLock,
  onRegenerateStarter,
  onUndo,
  onRedo,
  onSave,
  onOpenLibrary,
  onImportMidi,
  onExportFullMidi,
  onConfirmResetLoop,
  onOpenShortcuts,
}: ToolbarProps) {
  const [isResetOpen, setIsResetOpen] = useState(false);
  const [resetReturnValue, setResetReturnValue] = useState<"cancel" | "confirm">("cancel");
  const midiImportInputRef = useRef<HTMLInputElement | null>(null);
  const tapTempoTrackerRef = useRef<TapTempoTracker | null>(null);
  const tapPulseTimeoutRef = useRef<number | null>(null);
  const [isTapPulsing, setIsTapPulsing] = useState(false);
  const [isParamsOpen, setIsParamsOpen] = useState(false);
  const { preferences: shortcutPreferences } = useShortcutPreferences();

  useEffect(() => {
    return () => {
      if (tapPulseTimeoutRef.current !== null) {
        window.clearTimeout(tapPulseTimeoutRef.current);
      }
    };
  }, []);

  const handleTapTempoClick = useCallback(() => {
    setIsTapPulsing(true);
    if (tapPulseTimeoutRef.current !== null) {
      window.clearTimeout(tapPulseTimeoutRef.current);
    }
    tapPulseTimeoutRef.current = window.setTimeout(() => {
      setIsTapPulsing(false);
      tapPulseTimeoutRef.current = null;
    }, 160);

    if (onTapTempo) {
      onTapTempo();
      return;
    }

    tapTempoTrackerRef.current ??= createTapTempoTracker();
    const nextBpm = tapTempoTrackerRef.current.tap();
    if (nextBpm !== null) {
      onUpdateSettings({ bpm: nextBpm });
    }
  }, [onTapTempo, onUpdateSettings]);

  const tapTempoTitle = isCharacterShortcutActive("tapTempo", shortcutPreferences)
    ? `Tap tempo (${formatShortcutBinding(getEffectiveBinding("tapTempo", shortcutPreferences))})`
    : "Tap tempo";

  const activeModeLabel = modeLabels[settings.key_mode] ?? settings.key_mode;
  const activeGenreLabel =
    settings.genre === "auto"
      ? "Auto"
      : (genres.find((genre) => genre.id === settings.genre)?.label ?? settings.genre);
  const swingPercent = Math.round(settings.swing * 100);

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

  const moreMenuItems: ActionMenuItem[] = [
    {
      id: "export-full-midi",
      label: "Export Full MIDI",
      icon: isExportingFullMidi ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#a1a1aa]" aria-hidden="true" />
      ) : (
        <Download className="h-3.5 w-3.5 shrink-0 text-[#a1a1aa]" aria-hidden="true" />
      ),
      disabled: !hasTracks || isExportingFullMidi,
      className:
        "flex w-full items-center gap-2 whitespace-nowrap rounded-[4px] px-2.5 py-1.5 text-left text-[11px] font-semibold text-[#ececef] transition hover:bg-[#2a2a32] focus-visible:bg-[#2a2a32] disabled:cursor-not-allowed disabled:opacity-40",
      onSelect: onExportFullMidi,
    },
    {
      id: "new-loop",
      label: "New Loop",
      icon: <RotateCcw className="h-3.5 w-3.5 shrink-0 text-[#a1a1aa]" aria-hidden="true" />,
      opensDialog: hasTracks,
      onSelect: openResetDialog,
    },
    ...(onOpenShortcuts
      ? [
          {
            id: "keyboard-shortcuts",
            label: "Keyboard shortcuts",
            icon: <HelpCircle className="h-3.5 w-3.5 shrink-0 text-[#a1a1aa]" aria-hidden="true" />,
            title: "Keyboard shortcuts (?)",
            opensDialog: true,
            onSelect: onOpenShortcuts,
          },
        ]
      : []),
  ];

  return (
    <header className="border-b border-[var(--mc-header-border)] bg-[var(--mc-header-top)] text-[var(--mc-text-body)]">
      {/* Tier 1: Brand, Transport Deck, and Primary File Actions */}
      <div className="flex min-h-[2.75rem] flex-wrap items-center justify-between gap-2 border-b border-[var(--mc-header-border)] bg-[var(--mc-header-top)] px-3 py-1.5">
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <Bar1LogoMark data-testid="bar1-logo-mark" className="h-5 w-5 shrink-0" />
          <h1 className="shrink-0 text-xs font-bold tracking-[0.14em] text-[var(--mc-text-primary)]">
            BAR<span className="text-[var(--mc-orange)]">1</span>
          </h1>
          {activeArrangementName && (
            <span
              title={activeArrangementName}
              className="inline-flex max-w-[7.5rem] items-center gap-1 rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-subtle)] bg-[var(--mc-header-control)] px-2 py-0.5 text-[0.6875rem] font-medium text-[var(--mc-text-body)] xl:max-w-[11.25rem]"
            >
              <span className="truncate">{activeArrangementName}</span>
              {isDirty && (
                <span
                  title="Unsaved changes"
                  className="shrink-0 font-bold text-[var(--mc-orange)]"
                >
                  <span aria-hidden="true">*</span>
                  <span className="sr-only">Unsaved changes</span>
                </span>
              )}
            </span>
          )}
        </div>

        <div className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-subtle)] bg-[var(--mc-header-well)] px-2 py-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)]">
          {onReturnToStart && (
            <IconButton
              variant="surface"
              disabled={!isPlaying && !hasTracks && !drumsEnabled}
              onClick={onReturnToStart}
              aria-label="Return to start"
              title="Return to start (Home)"
              className="min-h-[var(--mc-control-h-compact)] min-w-[var(--mc-control-h-compact)] rounded-[var(--mc-radius-compact)] text-[var(--mc-text-secondary)] hover:text-[var(--mc-text-primary)]"
            >
              <SkipBack className="h-3 w-3" aria-hidden="true" />
            </IconButton>
          )}

          <button
            type="button"
            disabled={!isPlaying && !hasTracks && !drumsEnabled}
            onClick={onTogglePlay}
            className={`inline-flex min-h-[var(--mc-control-h-compact)] min-w-[4rem] items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--mc-radius-compact)] border px-2.5 py-0.5 text-[0.6875rem] transition disabled:cursor-not-allowed disabled:opacity-40 ${
              isPlaying
                ? "border-[var(--mc-header-border-strong)] bg-[var(--mc-control-bg-elevated)] font-semibold text-[var(--mc-text-primary)] hover:border-[var(--mc-border-strong)] hover:bg-[var(--mc-control-bg-hover)]"
                : "border-[var(--mc-orange-border)] bg-[var(--mc-orange)] font-bold text-[var(--mc-shell)] hover:bg-[var(--mc-orange-hover)]"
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
              title={
                !hasTracks
                  ? "Add a track to record live notes"
                  : isRecordArmed
                    ? "Record armed — play loop and use QWERTY or MIDI to capture notes"
                    : "Arm recording for active track"
              }
              onClick={onToggleRecordArm}
              className={`inline-flex min-h-[var(--mc-control-h-compact)] items-center justify-center gap-1.5 rounded-[var(--mc-radius-compact)] border px-2 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                isRecording
                  ? "border-[var(--mc-danger-border)] bg-[var(--mc-danger-bg)] text-[var(--mc-danger-text)] hover:bg-[var(--mc-danger-bg-hover)]"
                  : isRecordArmed
                    ? "border-rose-500/70 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                    : "border-[var(--mc-control-border-header)] bg-[var(--mc-control-bg)] text-[var(--mc-text-secondary)] hover:border-rose-500/50 hover:text-rose-200"
              }`}
            >
              <Circle
                className={`h-2.5 w-2.5 fill-current ${
                  isRecording
                    ? "animate-pulse text-[var(--mc-danger-text)]"
                    : isRecordArmed
                      ? "text-rose-400"
                      : "text-rose-500/70"
                }`}
                aria-hidden="true"
              />
              <ButtonLabel
                visible="Rec"
                srSuffix={
                  isRecording
                    ? "recording armed (active)"
                    : isRecordArmed
                      ? "disarm record"
                      : "arm record"
                }
              />
            </button>
          )}

          <PlaybackBeatDisplay
            playheadStore={playheadStore}
            fallbackBeat={currentBeat}
            displayBeats={barsToBeats(displayBars ?? settings.bars)}
            isLoadingAudio={isLoadingAudio}
          />

          <span className="hidden h-4 w-px bg-[#27272c] sm:inline-block" aria-hidden="true" />

          <div className="inline-flex max-w-full items-center gap-1 rounded-[5px] border border-[#25252a] bg-[var(--mc-header-control)] px-1 py-0.5">
            <DragNumber
              id="bpm-control"
              label="BPM"
              value={settings.bpm}
              min={60}
              max={200}
              decimals={1}
              showSteppers
              className="min-h-6 w-[3.25rem] border-0 bg-transparent px-1 py-0.5 text-[0.8125rem] font-bold text-[var(--mc-orange)]"
              onValueChange={(value) => onUpdateSettings({ bpm: Math.round(value) })}
            />
            <span className="pr-0.5 text-[0.59375rem] font-semibold uppercase tracking-[0.06em] text-[#8c8c94]">
              BPM
            </span>
            <span className="h-3.5 w-px bg-[#27272c]" aria-hidden="true" />
            <button
              type="button"
              data-pulsing={isTapPulsing ? "true" : undefined}
              title={tapTempoTitle}
              onClick={handleTapTempoClick}
              className={`mc-hit-target inline-flex min-h-6 items-center justify-center rounded-[4px] border px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-[0.04em] transition ${
                isTapPulsing
                  ? "border-[var(--mc-orange)] bg-[var(--mc-orange)]/20 text-[var(--mc-orange)]"
                  : "border-[#2c2c34] bg-[#141418] text-[var(--mc-text-secondary)] hover:border-[var(--mc-orange)]/60 hover:text-[var(--mc-text-primary)]"
              }`}
            >
              <ButtonLabel visible="Tap" srSuffix="tempo" />
            </button>
          </div>

          <span className="mc-mono px-1 text-[0.6875rem] font-semibold text-[#8a8a93]">4/4</span>

          <div className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-[5px] border border-[#2a2a30] bg-[#16161a] px-1.5 py-0.5">
            <button
              type="button"
              aria-pressed={drumsEnabled}
              onClick={onToggleDrums}
              className={`mc-hit-target mc-control-header inline-flex min-h-6 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2 py-0.5 text-[0.6875rem] font-medium transition ${
                drumsEnabled
                  ? "bg-[#24242b] text-[#f4f4f5]"
                  : "bg-transparent text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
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
              className="inline-flex min-h-[1.75rem] items-center gap-0.5 rounded-[4px] border border-[#26262c] bg-[#101014] p-0.5"
            >
              {(["A", "B"] as const).map((variation) => {
                const active = drumVariation === variation;
                return (
                  <button
                    key={variation}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeDrumVariation(variation)}
                    className={`mc-hit-target inline-flex min-h-6 min-w-6 items-center justify-center rounded-[3px] px-1.5 py-0.5 text-[0.625rem] font-semibold transition ${
                      active
                        ? "mc-segment-active-accent"
                        : "text-[var(--mc-text-muted)] hover:text-[#d4d4d8]"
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

          <div className="inline-flex max-w-full items-center gap-1.5 rounded-[5px] border border-[#2a2a30] bg-[#16161a] px-2 py-0.5">
            <span className="text-[0.59375rem] font-semibold uppercase tracking-[0.06em] text-[#8c8c94]">
              Master
            </span>
            <MasterMeter isPlaying={isPlaying} getMasterPeakLevel={getMasterPeakLevel} />
            <VolumeKnob
              volume={masterVolume}
              defaultVolume={1.0}
              label="Master volume"
              onVolumeChange={(volume) => onChangeMasterVolume?.(volume)}
            />
          </div>
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-1.5">
          {(onUndo || onRedo) && (
            <div
              role="group"
              aria-label="Edit history"
              className="inline-flex min-h-[var(--mc-control-h-standard)] items-center gap-0.5 rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-subtle)] bg-[var(--mc-header-control)] p-[2px]"
            >
              <button
                type="button"
                disabled={!canUndo || !onUndo}
                aria-label="Undo last edit"
                title="Undo (Ctrl/Cmd+Z)"
                onClick={onUndo}
                className="mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] min-w-[var(--mc-control-h-compact)] items-center justify-center rounded-[var(--mc-radius-compact)] text-[var(--mc-text-secondary)] transition hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={!canRedo || !onRedo}
                aria-label="Redo last edit"
                title="Redo (Ctrl/Cmd+Shift+Z / Ctrl+Y)"
                onClick={onRedo}
                className="mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] min-w-[var(--mc-control-h-compact)] items-center justify-center rounded-[var(--mc-radius-compact)] text-[var(--mc-text-secondary)] transition hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
          {onSave && (
            <button
              type="button"
              disabled={!hasTracks || isSaving}
              onClick={onSave}
              title={hasTracks ? "Save current arrangement" : "Add at least one track to save"}
              className="mc-control-header inline-flex min-h-[var(--mc-control-h-standard)] items-center gap-1.5 whitespace-nowrap rounded-[var(--mc-radius-standard)] bg-[var(--mc-control-bg-elevated)] px-2.5 py-1 text-[0.6875rem] font-semibold text-[var(--mc-text-primary)] transition hover:border-[var(--mc-orange)] hover:bg-[var(--mc-control-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Save className="h-3 w-3 shrink-0" aria-hidden="true" />
              Save
            </button>
          )}
          {onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              data-library-degraded={libraryLoadFailed ? "true" : undefined}
              title={
                libraryLoadFailed
                  ? "Saved library unavailable — click to retry"
                  : "Open saved arrangements library"
              }
              className={`inline-flex min-h-[var(--mc-control-h-standard)] items-center gap-1.5 whitespace-nowrap rounded-[var(--mc-radius-standard)] px-2.5 py-1 text-[0.6875rem] font-medium transition ${
                libraryLoadFailed
                  ? "border border-amber-500/55 bg-amber-500/10 text-amber-200 hover:border-amber-400 hover:bg-amber-500/20"
                  : "mc-control-header bg-[var(--mc-control-bg)] text-[var(--mc-text-body)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
              }`}
            >
              {libraryLoadFailed ? (
                <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" aria-hidden="true" />
              ) : (
                <FolderOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              {savedCount > 0 ? `Library (${savedCount})` : "Library"}
            </button>
          )}
          {onImportMidi && (
            <>
              <input
                ref={midiImportInputRef}
                type="file"
                accept=".mid,.midi,audio/midi,audio/x-midi"
                aria-label="Import MIDI file"
                aria-hidden="true"
                hidden
                tabIndex={-1}
                disabled={isImportingMidi}
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) {
                    onImportMidi(file);
                  }
                  event.currentTarget.value = "";
                }}
              />
              <button
                type="button"
                disabled={isImportingMidi}
                onClick={() => midiImportInputRef.current?.click()}
                title="Import a Standard MIDI File (.mid/.midi) into editable tracks"
                className="mc-control-header inline-flex min-h-[var(--mc-control-h-standard)] items-center gap-1.5 whitespace-nowrap rounded-[var(--mc-radius-standard)] bg-[var(--mc-control-bg-elevated)] px-2.5 py-1 text-[0.6875rem] font-semibold text-[var(--mc-text-primary)] transition hover:border-[var(--mc-orange)] hover:bg-[var(--mc-control-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isImportingMidi ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-3 w-3" aria-hidden="true" />
                )}
                Import MIDI
              </button>
            </>
          )}
          <button
            type="button"
            disabled={!hasTracks || isExportingFullMidi}
            aria-busy={isExportingFullMidi || undefined}
            onClick={onExportFullMidi}
            className="mc-control-header hidden min-h-[var(--mc-control-h-standard)] items-center gap-1.5 whitespace-nowrap rounded-[var(--mc-radius-standard)] bg-[var(--mc-control-bg-elevated)] px-2.5 py-1 text-[0.6875rem] font-semibold text-[var(--mc-text-primary)] transition hover:bg-[var(--mc-control-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40 xl:inline-flex"
          >
            {isExportingFullMidi ? (
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3 w-3 shrink-0" aria-hidden="true" />
            )}
            Export Full MIDI
          </button>
          <button
            type="button"
            onClick={openResetDialog}
            className="mc-control-header hidden min-h-[var(--mc-control-h-standard)] items-center gap-1.5 whitespace-nowrap rounded-[var(--mc-radius-standard)] bg-transparent px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--mc-text-muted)] transition hover:bg-[var(--mc-control-bg-elevated)] hover:text-[var(--mc-text-primary)] xl:inline-flex"
          >
            <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
            New Loop
          </button>
          {onOpenShortcuts && (
            <button
              type="button"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              onClick={onOpenShortcuts}
              className="mc-control-header hidden min-h-[var(--mc-control-h-standard)] min-w-[var(--mc-control-h-standard)] items-center justify-center whitespace-nowrap rounded-[var(--mc-radius-standard)] bg-transparent text-[var(--mc-text-muted)] transition hover:bg-[var(--mc-control-bg-elevated)] hover:text-[var(--mc-text-primary)] xl:inline-flex"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <ActionMenu
            wrapperClassName="xl:hidden"
            triggerLabel="More actions"
            menuLabel="More toolbar actions"
            triggerTitle="More"
            triggerContent={<MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />}
            triggerClassName={(isOpen) =>
              `inline-flex min-h-[var(--mc-control-h-standard)] min-w-[var(--mc-control-h-standard)] items-center justify-center whitespace-nowrap rounded-[var(--mc-radius-standard)] transition ${
                isOpen
                  ? "border border-[var(--mc-orange)]/70 bg-[var(--mc-control-bg-elevated)] text-[var(--mc-text-primary)]"
                  : "mc-control-header bg-[var(--mc-control-bg)] text-[var(--mc-text-body)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
              }`
            }
            items={moreMenuItems}
          />
        </div>
      </div>

      {/* Tier 2: Session Musical Parameters */}
      <button
        type="button"
        aria-expanded={isParamsOpen}
        aria-controls="toolbar-session-params"
        onClick={() => setIsParamsOpen((open) => !open)}
        className="flex w-full items-center justify-between gap-2 bg-[var(--mc-header-sub)] px-3 py-1.5 text-left transition hover:bg-[#1a1a1f] sm:hidden"
      >
        <span className="sr-only">Session parameters: </span>
        <span className="mc-mono min-w-0 truncate text-[0.6875rem] text-[#d4d4d8]">
          {settings.bars} Bars <span className="text-[#62626c]">·</span> {settings.key_root}{" "}
          {activeModeLabel} <span className="text-[#62626c]">·</span> {activeGenreLabel}{" "}
          <span className="text-[#62626c]">·</span>{" "}
          <span className="text-[var(--mc-orange)]">{swingPercent}%</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#8e8e96] transition-transform ${
            isParamsOpen ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      <div
        id="toolbar-session-params"
        className={`${
          isParamsOpen ? "flex border-t border-[#26262c]" : "hidden"
        } min-h-[2.5rem] flex-wrap items-center justify-start gap-x-3 gap-y-1.5 bg-[var(--mc-header-sub)] px-3 py-1.5 sm:flex sm:justify-center sm:border-t-0`}
      >
        <div className="inline-flex max-w-full flex-wrap items-center gap-1.5">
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
                  className={`mc-hit-target min-h-6 whitespace-nowrap rounded-[4px] px-2 py-0.5 text-[0.6875rem] font-semibold transition ${
                    active
                      ? "mc-segment-active-neutral"
                      : "text-[var(--mc-text-muted)] hover:text-[#d4d4d8]"
                  }`}
                >
                  {barCount} Bars
                </button>
              );
            })}
          </div>
        </div>

        <span className={ROW_DIVIDER_CLASS} aria-hidden="true" />

        <div className="inline-flex max-w-full flex-wrap items-center gap-1.5">
          <label htmlFor="key-root" className={SECTION_LABEL_CLASS}>
            Key
          </label>
          <div className="inline-flex min-h-[var(--mc-control-h-standard)] max-w-full flex-wrap items-center rounded-[var(--mc-radius-standard)] border border-[var(--mc-control-border-header)] bg-[var(--mc-header-control)] transition focus-within:border-[var(--mc-control-border-focus)] hover:border-[var(--mc-text-secondary)]">
            <SelectTrigger
              id="key-root"
              name="key_root"
              label="Key"
              value={settings.key_root}
              selectClassName="min-w-[2.875rem] rounded-l-[var(--mc-radius-standard)] rounded-r-none"
              onChange={(value) => onUpdateSettings({ key_root: value })}
            >
              {keyRoots.map((root) => (
                <option key={root} value={root}>
                  {root}
                </option>
              ))}
            </SelectTrigger>
            <span className="h-4 w-px bg-[var(--mc-border-subtle)]" aria-hidden="true" />
            <label htmlFor="key-mode" className="sr-only">
              Scale mode
            </label>
            <SelectTrigger
              id="key-mode"
              name="key_mode"
              label="Scale mode"
              value={settings.key_mode}
              selectClassName={`min-w-[5.25rem] ${onToggleKeyLock ? "rounded-none" : "rounded-l-none rounded-r-[var(--mc-radius-standard)]"}`}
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
                  className={`inline-flex min-h-[1.625rem] min-w-[1.625rem] items-center justify-center rounded-r-[5px] transition ${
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
          selectClassName="min-w-0 max-w-full truncate sm:min-w-[8.625rem] sm:max-w-[12.1875rem]"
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
          <div className="inline-flex min-h-[1.875rem] max-w-full flex-wrap items-center gap-1 rounded-[6px] border border-[#2a2a30] bg-[#16161a] px-1 py-0.5">
            {onToggleAutoGroove && (
              <button
                type="button"
                aria-pressed={autoGrooveEnabled}
                title="Automatically populate a starter groove when selecting a genre"
                onClick={onToggleAutoGroove}
                className={`mc-hit-target mc-control-header inline-flex min-h-6 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2 py-0.5 text-[0.6875rem] font-medium transition ${
                  autoGrooveEnabled
                    ? "bg-[#24242b] text-[#f4f4f5]"
                    : "bg-transparent text-[var(--mc-text-secondary)] hover:text-[#e4e4e7]"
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
                className="mc-hit-target mc-control-header inline-flex min-h-6 min-w-6 items-center justify-center rounded-[4px] bg-[#101014] text-[#c4c4cc] transition hover:border-[var(--mc-orange)] hover:text-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40"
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

        <div className="inline-flex max-w-full flex-wrap items-center gap-1.5">
          <span className={SECTION_LABEL_CLASS}>Swing</span>
          <DragNumber
            id="swing-control"
            label="Swing"
            value={Math.round(settings.swing * 100)}
            min={0}
            max={100}
            suffix="%"
            className="min-w-[3.375rem]"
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
                  className={`mc-hit-target min-h-6 rounded-[4px] px-2 py-0.5 text-[0.6875rem] font-semibold transition ${
                    active
                      ? "mc-segment-active-neutral"
                      : "text-[var(--mc-text-muted)] hover:text-[#d4d4d8]"
                  }`}
                >
                  {grid}
                </button>
              );
            })}
          </div>
          <span className={SECTION_LABEL_CLASS}>Humanize</span>
          <DragNumber
            id="humanize-control"
            label="Humanize"
            value={Math.max(0, Math.min(100, Math.round((settings.humanize / 0.04) * 100)))}
            min={0}
            max={100}
            suffix="%"
            className="min-w-[3.375rem]"
            onValueChange={(value) =>
              onUpdateSettings({
                humanize: Math.round((value / 100) * 0.04 * 10000) / 10000,
              })
            }
          />
        </div>

        {(onToggleMusicalTyping || midiStatus !== undefined) && (
          <>
            <span className={ROW_DIVIDER_CLASS} aria-hidden="true" />
            <div className="inline-flex flex-wrap items-center gap-1.5">
              {onToggleMusicalTyping && (
                <div className="inline-flex min-h-[var(--mc-control-h-standard)] items-center gap-1 rounded-[var(--mc-radius-standard)] border border-[var(--mc-control-border-header)] bg-[var(--mc-header-control)] px-1 py-0.5">
                  <button
                    type="button"
                    aria-pressed={musicalTypingEnabled}
                    title={
                      isCharacterShortcutActive("toggleMusicalTyping", shortcutPreferences)
                        ? `Toggle QWERTY musical typing (${formatShortcutBinding(getEffectiveBinding("toggleMusicalTyping", shortcutPreferences))}) — Z/X shifts octave`
                        : "Toggle QWERTY musical typing — Z/X shifts octave"
                    }
                    onClick={onToggleMusicalTyping}
                    className={`mc-hit-target inline-flex min-h-6 items-center gap-1.5 rounded-[var(--mc-radius-compact)] border px-2 text-[11px] font-medium transition ${
                      musicalTypingEnabled
                        ? "border-[var(--mc-orange)]/70 bg-[#2c251d] text-[var(--mc-orange)]"
                        : "border-transparent bg-transparent text-[var(--mc-text-muted)] hover:text-[var(--mc-text-body)]"
                    }`}
                  >
                    <Keyboard className="h-3 w-3" aria-hidden="true" />
                    <ButtonLabel visible="Keys" srSuffix="musical typing" />
                  </button>
                  {musicalTypingEnabled && onShiftTypingOctave && (
                    <div
                      role="group"
                      aria-label="Typing octave"
                      className="inline-flex min-h-6 items-center rounded-[4px] border border-[#26262c] bg-[#101014] px-0.5 text-[10px]"
                    >
                      <IconButton
                        aria-label="Octave down"
                        title="Shift typing octave down (Z)"
                        disabled={typingOctave <= MIN_TYPING_OCTAVE}
                        onClick={() => onShiftTypingOctave(-1)}
                        className="text-[#a1a1aa] hover:bg-[#232329] hover:text-white"
                      >
                        -
                      </IconButton>
                      <span
                        data-testid="typing-octave-badge"
                        className="mc-mono px-1 text-[10px] font-semibold text-[#e8c47a]"
                      >
                        C{typingOctave}
                      </span>
                      <IconButton
                        aria-label="Octave up"
                        title="Shift typing octave up (X)"
                        disabled={typingOctave >= MAX_TYPING_OCTAVE}
                        onClick={() => onShiftTypingOctave(1)}
                        className="text-[#a1a1aa] hover:bg-[#232329] hover:text-white"
                      >
                        +
                      </IconButton>
                    </div>
                  )}
                  {musicalTypingEnabled && onToggleKeyboardDrawer && (
                    <IconButton
                      aria-label={
                        keyboardDrawerOpen
                          ? "Collapse virtual keyboard drawer"
                          : "Show virtual keyboard drawer"
                      }
                      aria-expanded={keyboardDrawerOpen}
                      title={
                        keyboardDrawerOpen
                          ? "Hide virtual keyboard drawer"
                          : "Show virtual keyboard drawer"
                      }
                      onClick={onToggleKeyboardDrawer}
                      className="text-[var(--mc-text-muted)] hover:bg-[#232329] hover:text-[var(--mc-text-primary)]"
                    >
                      {keyboardDrawerOpen ? (
                        <ChevronDown className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ChevronUp className="h-3 w-3" aria-hidden="true" />
                      )}
                    </IconButton>
                  )}
                </div>
              )}

              {midiStatus === "unsupported" && (
                <span
                  data-testid="midi-unavailable"
                  title="Web MIDI is unavailable in this browser; QWERTY musical typing remains available"
                  className="inline-flex min-h-[var(--mc-control-h-standard)] items-center gap-1.5 rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-subtle)] bg-[var(--mc-header-control)] px-2 text-[10.5px] font-medium text-[var(--mc-text-muted)]"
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
                    className={`inline-flex min-h-[var(--mc-control-h-standard)] items-center gap-1.5 rounded-[var(--mc-radius-standard)] border px-2 text-[11px] font-medium transition disabled:cursor-wait disabled:opacity-60 ${
                      midiStatus === "denied"
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:border-amber-400/60"
                        : "border-[var(--mc-control-border-header)] bg-[var(--mc-header-control)] text-[var(--mc-text-secondary)] hover:border-[var(--mc-text-secondary)] hover:text-[var(--mc-text-primary)]"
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
                <div className="inline-flex min-h-[var(--mc-control-h-standard)] items-center rounded-[var(--mc-radius-standard)] border border-[var(--mc-control-border-header)] bg-[var(--mc-header-control)] pl-2 transition focus-within:border-[var(--mc-orange)] hover:border-[var(--mc-text-secondary)]">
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
        className="m-auto w-full max-w-sm rounded-[var(--mc-radius-dialog)] border border-[var(--mc-border-default)] bg-[var(--mc-dialog-bg)] p-5 text-[var(--mc-text-body)] shadow-2xl backdrop:bg-black/75"
      >
        <h2
          id="reset-dialog-title"
          className="text-sm font-bold tracking-[0.02em] text-[var(--mc-text-primary)]"
        >
          Start a new <span className="mc-mono">{settings.bars}</span>-bar loop?
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-[var(--mc-text-muted)]">
          This clears all current tracks from the workspace. Export your MIDI first if you want to
          keep them.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => closeResetDialog("cancel")}
            className="mc-control-dialog min-h-[var(--mc-control-h-dialog)] rounded-[var(--mc-radius-standard)] bg-[var(--mc-control-bg-elevated)] px-3.5 py-1 text-[0.6875rem] font-semibold text-[var(--mc-text-body)] transition hover:bg-[var(--mc-control-bg-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => closeResetDialog("confirm")}
            className="min-h-[var(--mc-control-h-dialog)] rounded-[var(--mc-radius-standard)] border border-[var(--mc-danger-border)] bg-[var(--mc-danger-bg)] px-3.5 py-1 text-[0.6875rem] font-semibold text-[var(--mc-danger-text)] transition hover:bg-[var(--mc-danger-bg-hover)]"
          >
            Clear Loop
          </button>
        </div>
      </ModalDialog>
    </header>
  );
});
