import {
  ChevronDown,
  Loader2,
  PlusCircle,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type SubmitEvent,
} from "react";
import { normalizeLockedBars } from "../music/barLocks";
import { useAnnounceOnChange } from "../state/useLiveAnnouncer";
import type {
  ConfigStatus,
  GenreOption,
  InstrumentOption,
  LoopBars,
  QuickIdea,
  ReferenceClip,
  SymbolicRole,
  TrackData,
} from "../types/music";
import { ButtonLabel } from "./ButtonLabel";
import { InstrumentOptions } from "./InstrumentOptions";
import { StudioSelect } from "./StudioSelect";
import { useFocusReturn } from "./useFocusReturn";

const LEGACY_REFERENCE_ALIASES: Record<string, string> = {
  "builtin-lofi": "builtin-lofi-chords",
  "builtin-deep-house": "builtin-deep-house-chords",
  "builtin-jazz": "builtin-jazz-chords",
  "builtin-bossa": "builtin-bossa-chords",
  "builtin-funk": "builtin-funk-bass",
  "builtin-synthwave": "builtin-synthwave-bass",
  "builtin-classic-trance": "builtin-classic-trance-arp",
};

function resolveDisplayReferenceId(
  selectedReferenceId: string,
  references: ReferenceClip[],
): string {
  if (references.some((clip) => clip.id === selectedReferenceId)) {
    return selectedReferenceId;
  }
  const aliased = LEGACY_REFERENCE_ALIASES[selectedReferenceId];
  if (aliased && references.some((clip) => clip.id === aliased)) {
    return aliased;
  }
  return selectedReferenceId;
}

interface ReferenceGroup {
  key: string;
  label: string;
  clips: ReferenceClip[];
}

function groupBuiltinReferences(
  builtinRefs: ReferenceClip[],
  genres: GenreOption[],
): ReferenceGroup[] {
  const clipsByGenre = new Map<string, ReferenceClip[]>();
  for (const clip of builtinRefs) {
    const key = clip.genre_id ?? "__other__";
    const bucket = clipsByGenre.get(key);
    if (bucket) {
      bucket.push(clip);
    } else {
      clipsByGenre.set(key, [clip]);
    }
  }

  const groups: ReferenceGroup[] = [];
  for (const genre of genres) {
    const clips = clipsByGenre.get(genre.id);
    if (clips && clips.length > 0) {
      groups.push({ key: genre.id, label: genre.label, clips });
      clipsByGenre.delete(genre.id);
    }
  }
  for (const [key, clips] of clipsByGenre) {
    groups.push({
      key,
      label: key === "__other__" ? "Other" : key,
      clips,
    });
  }
  return groups;
}

export interface ComposerDockProps {
  loopBars: LoopBars;
  instruments: InstrumentOption[];
  references: ReferenceClip[];
  genres?: GenreOption[];
  selectedReferenceId: string;
  selectedTrack: TrackData | null;
  selectedInstrument?: InstrumentOption;
  isGenerating: boolean;
  isComposingInstant?: boolean;
  isUploadingRef: boolean;
  deletingReferenceIds?: ReadonlySet<string>;
  isRefiningSelected: boolean;
  configStatus?: ConfigStatus;
  apiKeyConfigured?: boolean;
  ideas?: QuickIdea[];
  isSuggestingIdeas?: boolean;
  onRefreshIdeas?: () => void;
  onSelectReferenceId(refId: string): void;
  onUploadReference(file: File): Promise<void>;
  onDeleteReference?: (clip: ReferenceClip) => Promise<void> | void;
  onGenerate(instrumentId: string | null, prompt: string): Promise<boolean | void>;
  onComposeInstant?: (role: SymbolicRole, instrumentId: string | null) => Promise<void>;
  onRefine(track: TrackData, prompt: string): Promise<boolean>;
  onCancelGenerate?: () => void;
  onCancelRefine?: (trackId: string) => void;
  onClearSelection(): void;
}

const INSTANT_ROLES: readonly { role: SymbolicRole; label: string }[] = [
  { role: "chords", label: "Chords" },
  { role: "pad", label: "Pad" },
  { role: "bass", label: "Bass" },
  { role: "arp", label: "Arp" },
];

// eslint-disable-next-line react-refresh/only-export-components -- Static fallback presets shared with App and tests.
export const QUICK_IDEAS: QuickIdea[] = [
  {
    label: "Neo-soul chords",
    instrument_id: "electric_piano_1",
    prompt: "Warm lush 9th chords with subtle beat-4.5 syncopated anticipations",
  },
  {
    label: "Pocket bass",
    instrument_id: "electric_bass_finger",
    prompt: "Grooving fingerstyle bassline locking tightly to chord roots and octaves",
  },
  {
    label: "Top-line lead",
    instrument_id: "lead_2_sawtooth",
    prompt: "Catchy melodic hook with call-and-response phrasing and final-bar turnaround",
  },
  {
    label: "Warm pad bed",
    instrument_id: "pad_2_warm",
    prompt: "Sparse sustained atmospheric chord bed leaving space for rhythm",
  },
];

const LABEL_CLASS =
  "text-[0.5625rem] font-medium uppercase tracking-[0.08em] text-[var(--mc-text-secondary)]";

const PROMPT_CLASS =
  "mc-focus-ring min-h-[var(--mc-control-h-compact)] w-full rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg)] px-2 py-0.5 text-xs text-[var(--mc-text-primary)] placeholder:text-[var(--mc-text-placeholder)] focus-visible:border-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-45";

const PRIMARY_BUTTON_CLASS =
  "inline-flex min-h-[var(--mc-control-h-compact)] shrink-0 items-center justify-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-orange-border)] bg-[var(--mc-orange)] px-3 py-0.5 text-[0.625rem] font-bold uppercase tracking-[0.04em] text-[var(--mc-shell)] transition hover:bg-[var(--mc-orange-hover)] disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40";

const CHIP_CLASS =
  "mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg)] px-2 py-0.5 text-[0.5625rem] font-medium text-[var(--mc-text-secondary)] transition hover:border-[var(--mc-text-primary)] hover:text-[var(--mc-text-primary)] focus-visible:border-[var(--mc-control-border-focus)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40";

const INSTANT_PRIMARY_BUTTON_CLASS =
  "inline-flex min-h-[var(--mc-control-h-compact)] shrink-0 items-center justify-center rounded-[var(--mc-radius-compact)] border border-[#2f543a] bg-[#1d3324] px-3 text-[11px] font-semibold text-[var(--mc-green)] transition hover:bg-[#25422e] disabled:cursor-not-allowed disabled:opacity-45";

const CANCEL_BUTTON_CLASS =
  "inline-flex min-h-[var(--mc-control-h-compact)] shrink-0 items-center justify-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-strong)] bg-[var(--mc-control-bg-elevated)] px-2.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--mc-text-body)] transition hover:border-rose-400/70 hover:bg-rose-500/20 hover:text-rose-200";

const AI_COMPOSER_DISABLED_TOOLTIP =
  "AI is not configured — add OPENROUTER_API_KEY to enable AI prompt generation";

const AI_REFINE_DISABLED_TOOLTIP =
  "AI is not configured — add OPENROUTER_API_KEY to enable AI refine";

const REFRESH_IDEAS_BUTTON_CLASS =
  "mc-hit-target inline-flex min-h-6 min-w-6 items-center justify-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg)] text-[0.5625rem] text-[var(--mc-text-secondary)] transition hover:border-[var(--mc-text-primary)] hover:text-[var(--mc-text-primary)] focus-visible:border-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-40";

function InstrumentSelect(props: {
  value: string;
  instruments: InstrumentOption[];
  autoLabel: string;
  disabled: boolean;
  containerClassName: string;
  labelClassName?: string;
  selectWrapperClassName?: string;
  onChange: (instrumentId: string) => void;
}) {
  return (
    <div className={props.containerClassName}>
      <label htmlFor="dock-instrument" className={props.labelClassName ?? LABEL_CLASS}>
        Instrument
      </label>
      <StudioSelect
        id="dock-instrument"
        size="compact"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
        wrapperClassName={props.selectWrapperClassName ?? "w-full"}
        selectClassName="w-full"
      >
        <option value="auto">{props.autoLabel}</option>
        <InstrumentOptions instruments={props.instruments} />
      </StudioSelect>
    </div>
  );
}

function ReferenceSelect(props: {
  value: string;
  autoLabel: string;
  uploadedReferences: ReferenceClip[];
  builtinReferenceGroups: ReferenceGroup[];
  disabled: boolean;
  title?: string;
  ariaLabel?: string;
  onChange: (refId: string) => void;
}) {
  return (
    <StudioSelect
      id="dock-reference"
      size="compact"
      aria-label={props.ariaLabel}
      value={props.value}
      disabled={props.disabled}
      title={props.title}
      onChange={(event) => props.onChange(event.target.value)}
      wrapperClassName="w-full"
      selectClassName="w-full"
    >
      <option value="auto">{props.autoLabel}</option>
      <option value="none">None (prompt only)</option>
      {props.uploadedReferences.length > 0 && (
        <optgroup label="Uploaded">
          {props.uploadedReferences.map((clip) => (
            <option key={clip.id} value={clip.id}>
              {clip.name}
            </option>
          ))}
        </optgroup>
      )}
      {props.builtinReferenceGroups.map((group) => (
        <optgroup key={group.key} label={group.label}>
          {group.clips.map((clip) => (
            <option key={clip.id} value={clip.id}>
              {clip.name}
            </option>
          ))}
        </optgroup>
      ))}
    </StudioSelect>
  );
}

function QuickIdeaStrip(props: {
  ideas?: QuickIdea[];
  disabled: boolean;
  tooltip?: string;
  isSuggestingIdeas: boolean;
  className: string;
  onSelectIdea: (idea: QuickIdea) => void;
  onRefreshIdeas?: () => void;
}) {
  return (
    <div className={props.className}>
      {(props.ideas ?? QUICK_IDEAS).map((idea, index) => (
        <button key={`${idea.label}-${index}`} type="button" disabled={props.disabled} title={props.tooltip} onClick={() => props.onSelectIdea(idea)} className={CHIP_CLASS}>
          {idea.label}
        </button>
      ))}
      {props.onRefreshIdeas && (
        <button type="button" aria-label="Refresh prompt ideas" title={props.tooltip ?? "Refresh prompt ideas"} disabled={props.disabled || props.isSuggestingIdeas} onClick={props.onRefreshIdeas} className={REFRESH_IDEAS_BUTTON_CLASS}>
          <RefreshCw className={`h-2.5 w-2.5 ${props.isSuggestingIdeas ? "animate-spin" : ""}`} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function InstantRoleButtons(props: {
  variant: "primary" | "chip";
  disabled: boolean;
  onSelectRole: (role: SymbolicRole) => void;
}) {
  const buttonClass = props.variant === "primary" ? INSTANT_PRIMARY_BUTTON_CLASS : CHIP_CLASS;
  return (
    <>
      {INSTANT_ROLES.map(({ role, label }) => (
        <button key={role} type="button" disabled={props.disabled} onClick={() => props.onSelectRole(role)} className={buttonClass}>
          {props.variant === "primary" ? `+ ${label}` : label}
        </button>
      ))}
    </>
  );
}

export function ComposerDock({
  loopBars,
  instruments,
  references,
  genres = [],
  selectedReferenceId,
  selectedTrack,
  selectedInstrument,
  isGenerating,
  isComposingInstant = false,
  isUploadingRef,
  deletingReferenceIds,
  isRefiningSelected,
  configStatus = "ready",
  apiKeyConfigured = true,
  ideas,
  isSuggestingIdeas = false,
  onRefreshIdeas,
  onSelectReferenceId,
  onUploadReference,
  onDeleteReference,
  onGenerate,
  onComposeInstant,
  onRefine,
  onCancelGenerate,
  onCancelRefine,
  onClearSelection,
}: ComposerDockProps) {
  const [instrumentId, setInstrumentId] = useState("auto");
  const [addPrompt, setAddPrompt] = useState("");
  const [refineDrafts, setRefineDrafts] = useState<Record<string, string>>({});
  const [aiSetupOpen, setAiSetupOpen] = useState(false);
  const aiSetupRegionId = useId();
  const aiSetupToggleRef = useRef<HTMLButtonElement | null>(null);
  const dockRef = useRef<HTMLElement | null>(null);
  const uploadedRegionRef = useRef<HTMLDivElement | null>(null);
  const uploadButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingDeleteFocusRef = useRef<{
    deletedId: string;
    nextId: string | null;
    prevId: string | null;
    wasDeleting: boolean;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedTrackIdRef = useRef<string | null>(selectedTrack?.id ?? null);
  const isAddBusy = isGenerating || isComposingInstant;
  const isConfigLoading = configStatus === "loading";
  const aiDisabled = !isConfigLoading && !apiKeyConfigured;

  useAnnounceOnChange(isGenerating, "Composing part…");
  useAnnounceOnChange(isComposingInstant, "Composing instant layer…");
  useAnnounceOnChange(isSuggestingIdeas, "Refreshing prompt ideas…");
  useAnnounceOnChange(isUploadingRef, "Uploading reference MIDI…");

  const { requestFocusReturn: requestAiSetupFocusReturn } = useFocusReturn({
    active: aiDisabled && aiSetupOpen,
    target: aiSetupToggleRef,
  });

  useEffect(() => {
    selectedTrackIdRef.current = selectedTrack?.id ?? null;
  }, [selectedTrack?.id]);

  const refinePrompt = selectedTrack ? (refineDrafts[selectedTrack.id] ?? "") : "";

  const setRefinePrompt = (trackId: string, value: string) => {
    setRefineDrafts((current) => ({ ...current, [trackId]: value }));
  };

  const selectedLockedBars = selectedTrack
    ? normalizeLockedBars(selectedTrack.locked_bars, selectedTrack.bars)
    : [];
  const allSelectedBarsLocked =
    selectedTrack !== null && selectedLockedBars.length >= selectedTrack.bars;

  const handleGenerateSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = addPrompt.trim();
    if (aiDisabled || !clean || isAddBusy) {
      return;
    }
    const succeeded = await onGenerate(instrumentId === "auto" ? null : instrumentId, clean);
    if (succeeded !== false) {
      setAddPrompt("");
      setInstrumentId("auto");
    }
  };

  const handleRefineSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (aiDisabled || !selectedTrack || allSelectedBarsLocked) {
      return;
    }
    const target = selectedTrack;
    const clean = (refineDrafts[target.id] ?? "").trim();
    if (!clean || isRefiningSelected) {
      return;
    }
    const succeeded = await onRefine(target, clean);
    if (!succeeded || selectedTrackIdRef.current !== target.id) {
      return;
    }
    setRefineDrafts((current) => {
      if (!(target.id in current)) {
        return current;
      }
      const next = { ...current };
      delete next[target.id];
      return next;
    });
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) {
      void onUploadReference(file);
    }
  };

  const handleSelectIdea = (idea: QuickIdea) => {
    setInstrumentId(idea.instrument_id);
    setAddPrompt(idea.prompt);
  };

  const handleSelectInstantRole = (role: SymbolicRole) => {
    if (onComposeInstant) {
      void onComposeInstant(role, instrumentId === "auto" ? null : instrumentId);
    }
  };

  const refineBars = selectedTrack?.bars ?? loopBars;
  const refinePlaceholder =
    refineBars === 4
      ? 'Refine this track (e.g. "drop an octave", "syncopate bars 3-4", "softer")'
      : 'Refine this track (e.g. "drop an octave", "syncopate bars 5-8", "softer")';

  const uploadedReferences = useMemo(
    () => references.filter((clip) => clip.source === "upload"),
    [references],
  );
  const builtinReferenceGroups = groupBuiltinReferences(
    references.filter((clip) => clip.source !== "upload"),
    genres,
  );
  const displayReferenceId = resolveDisplayReferenceId(selectedReferenceId, references);

  useLayoutEffect(() => {
    const pending = pendingDeleteFocusRef.current;
    if (!pending) {
      return;
    }

    const stillPresent = uploadedReferences.some((clip) => clip.id === pending.deletedId);
    if (stillPresent) {
      const isDeletingNow = deletingReferenceIds?.has(pending.deletedId) ?? false;
      if (isDeletingNow) {
        pending.wasDeleting = true;
        return;
      }
      if (pending.wasDeleting) {
        pendingDeleteFocusRef.current = null;
        const activeElement = document.activeElement;
        if (activeElement === null || activeElement === document.body) {
          const button = deleteButtonRefs.current.get(pending.deletedId);
          if (button && !button.disabled) {
            button.focus();
          }
        }
      }
      return;
    }

    pendingDeleteFocusRef.current = null;

    const activeElement = document.activeElement;
    const shouldRestore =
      activeElement === null ||
      activeElement === document.body ||
      (uploadedRegionRef.current !== null && uploadedRegionRef.current.contains(activeElement));
    if (!shouldRestore) {
      return;
    }

    const focusIfEnabled = (element: HTMLElement | null | undefined): boolean => {
      if (!element) {
        return false;
      }
      if ("disabled" in element && (element as HTMLButtonElement | HTMLSelectElement).disabled) {
        return false;
      }
      element.focus();
      return true;
    };

    const candidateIds = [
      pending.nextId,
      pending.prevId,
      ...uploadedReferences.map((clip) => clip.id),
    ];
    for (const candidateId of candidateIds) {
      if (candidateId && focusIfEnabled(deleteButtonRefs.current.get(candidateId))) {
        return;
      }
    }

    if (focusIfEnabled(uploadButtonRef.current)) {
      return;
    }
    if (focusIfEnabled(dockRef.current?.querySelector<HTMLSelectElement>("#dock-instrument"))) {
      return;
    }
    focusIfEnabled(aiSetupToggleRef.current);
  }, [uploadedReferences, deletingReferenceIds, isAddBusy, isUploadingRef, aiDisabled]);

  const handleDeleteReferenceClick = (clip: ReferenceClip, index: number) => {
    if (!onDeleteReference) {
      return;
    }
    const nextId = uploadedReferences[index + 1]?.id ?? null;
    const prevId = uploadedReferences[index - 1]?.id ?? null;
    pendingDeleteFocusRef.current = {
      deletedId: clip.id,
      nextId,
      prevId,
      wasDeleting: deletingReferenceIds?.has(clip.id) ?? false,
    };

    const handleDeleteFailure = () => {
      const pending = pendingDeleteFocusRef.current;
      if (!pending || pending.deletedId !== clip.id) {
        return;
      }
      const button = deleteButtonRefs.current.get(clip.id);
      if (button?.disabled) {
        pending.wasDeleting = true;
        return;
      }
      pendingDeleteFocusRef.current = null;
      const activeElement = document.activeElement;
      if (activeElement === null || activeElement === document.body) {
        button?.focus();
      }
    };

    try {
      const result = onDeleteReference(clip);
      if (result && typeof result.then === "function") {
        void result.catch(handleDeleteFailure);
      }
    } catch {
      handleDeleteFailure();
    }
  };

  const uploadedReferencesStrip =
    uploadedReferences.length > 0 && onDeleteReference ? (
      <div
        ref={uploadedRegionRef}
        role="region"
        aria-label="Uploaded references"
        className="flex flex-wrap items-center gap-1.5 px-2.5 pt-1.5"
      >
        <span className={LABEL_CLASS}>Uploaded .mid</span>
        {uploadedReferences.map((clip, index) => {
          const isActive = displayReferenceId === clip.id;
          const isDeleting = deletingReferenceIds?.has(clip.id) ?? false;
          return (
            <span
              key={clip.id}
              className={`inline-flex min-h-[var(--mc-control-h-compact)] items-center rounded-[var(--mc-radius-compact)] border text-[0.5625rem] transition ${
                isActive
                  ? "border-[var(--mc-orange)]/75 bg-[var(--mc-orange)]/15 text-[var(--mc-text-primary)]"
                  : "border-[var(--mc-border-default)] bg-[var(--mc-control-bg)] text-[var(--mc-text-secondary)]"
              }`}
            >
              <button
                type="button"
                disabled={isAddBusy || isDeleting}
                aria-pressed={isActive}
                onClick={() => onSelectReferenceId(clip.id)}
                className="inline-flex min-h-[var(--mc-control-h-compact)] items-center rounded-l-[var(--mc-radius-compact)] px-2 font-medium transition hover:text-[var(--mc-text-primary)] focus-visible:relative focus-visible:z-10 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {clip.name}
              </button>
              <button
                ref={(node) => {
                  if (node) {
                    deleteButtonRefs.current.set(clip.id, node);
                  } else {
                    deleteButtonRefs.current.delete(clip.id);
                  }
                }}
                type="button"
                disabled={isAddBusy || isDeleting}
                aria-label={`Delete uploaded reference ${clip.name}`}
                title={`Delete uploaded reference ${clip.name}`}
                onClick={() => handleDeleteReferenceClick(clip, index)}
                className="mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] min-w-[var(--mc-control-h-compact)] items-center justify-center rounded-r-[var(--mc-radius-compact)] border-l border-[var(--mc-border-subtle)] text-[var(--mc-text-muted)] transition hover:bg-rose-500/20 hover:text-rose-200 focus-visible:relative focus-visible:z-10 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isDeleting ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
                )}
              </button>
            </span>
          );
        })}
      </div>
    ) : null;

  return (
    <section
      ref={dockRef}
      aria-label="AI composer"
      className="border-t border-[var(--mc-seam-2)] bg-[var(--mc-panel)] text-[var(--mc-text-body)]"
    >
      <div
        className="flex flex-wrap items-center gap-2 px-2 py-1"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--mc-caption-1), var(--mc-caption-2))",
        }}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--mc-green)]"
            aria-hidden="true"
          />
          <h2 className="min-w-0 text-[0.625rem] font-bold uppercase tracking-[0.1em] text-[var(--mc-text-on-caption)]">
            {selectedTrack
              ? `AI — REFINE: ${selectedTrack.name}`
              : isConfigLoading
                ? "COMPOSER — ADD TRACK"
                : aiDisabled
                  ? "INSTANT COMPOSER — ADD TRACK"
                  : "AI — ADD TRACK"}
          </h2>
          {selectedTrack && (
            <>
              <button
                type="button"
                aria-label="Back to add track"
                onClick={onClearSelection}
                className="mc-hit-target ml-1.5 inline-flex min-h-[var(--mc-control-h-compact)] items-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border-caption)] bg-[var(--mc-control-bg-elevated)] px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-[var(--mc-text-on-caption)] transition hover:border-[var(--mc-text-primary)] hover:text-[var(--mc-text-primary)] focus-visible:border-[var(--mc-control-border-focus)]"
              >
                ＋ back to ADD TRACK
              </button>
              <button
                type="button"
                title="Deselect track (Esc)"
                onClick={onClearSelection}
                className="mc-hit-target ml-auto inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border-caption)] bg-[var(--mc-control-bg-elevated)] px-2 py-0.5 text-[0.5625rem] font-semibold text-[var(--mc-text-on-caption)] transition hover:border-[var(--mc-orange)] hover:text-[var(--mc-text-primary)] focus-visible:border-[var(--mc-control-border-focus)]"
              >
                <ButtonLabel
                  visible="Esc"
                  visibleClassName="mc-mono text-[0.53125rem] text-[var(--mc-text-muted)]"
                  srSuffix="deselect track"
                />
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </>
          )}
          {aiDisabled && (
            <button
              ref={aiSetupToggleRef}
              type="button"
              aria-expanded={aiSetupOpen}
              aria-controls={aiSetupRegionId}
              onClick={() => setAiSetupOpen((prev) => !prev)}
              className={`${selectedTrack ? "" : "ml-auto "}inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-strong)] bg-[var(--mc-control-bg)] px-2 py-0.5 text-[9.5px] font-medium text-[var(--mc-text-secondary)] transition hover:border-[var(--mc-text-secondary)] hover:text-[var(--mc-text-primary)]`}
            >
              <span>Local Mode · AI Setup</span>
              <ChevronDown
                className={`h-2.5 w-2.5 transition-transform ${aiSetupOpen ? "rotate-180" : ""}`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>

      {aiDisabled && aiSetupOpen && (
        <div
          id={aiSetupRegionId}
          role="region"
          aria-label="AI setup instructions"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-[#262119] px-2.5 py-1.5 text-[10px] leading-snug text-amber-100"
        >
          <span>
            <strong>OPENROUTER_API_KEY</strong> is not set on the backend yet. Copy{" "}
            <code className="rounded-[var(--mc-radius-compact)] bg-[var(--mc-lane)] px-1 py-0.5">.env.example</code> to{" "}
            <code className="rounded-[var(--mc-radius-compact)] bg-[var(--mc-lane)] px-1 py-0.5">.env</code>, add your
            key, and restart <code className="rounded-[var(--mc-radius-compact)] bg-[var(--mc-lane)] px-1 py-0.5">uvicorn</code>.
          </span>
          <button
            type="button"
            aria-label="Close AI setup instructions"
            onClick={() => {
              requestAiSetupFocusReturn();
              setAiSetupOpen(false);
            }}
            className="rounded-[var(--mc-radius-compact)] p-0.5 text-amber-200/80 hover:bg-amber-500/20 hover:text-amber-100"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {selectedTrack && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-[var(--mc-seam)] bg-[var(--mc-panel)] px-2.5 py-1 text-[0.625rem] text-[var(--mc-text-secondary)]">
          {selectedInstrument && (
            <span className="rounded-[var(--mc-radius-compact)] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 py-px text-[0.5625rem] uppercase tracking-[0.06em] text-[var(--mc-text-secondary)]">
              {selectedInstrument.category}
            </span>
          )}
          <span className="mc-mono rounded-[var(--mc-radius-compact)] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 py-px text-[0.5625rem] text-[var(--mc-text-secondary)]">
            {selectedTrack.bars} bars
          </span>
          <span className="mc-mono text-[var(--mc-text-muted)]">{selectedTrack.notes.length} notes</span>
          {selectedLockedBars.length > 0 && (
            <span className="mc-mono rounded-[var(--mc-radius-compact)] border border-amber-500/45 bg-[#3a2d18] px-1.5 py-px text-[0.5625rem] text-[#f5c163]">
              {allSelectedBarsLocked
                ? "All bars locked — unlock a bar to refine"
                : `Keeping locked bars ${selectedLockedBars
                    .slice()
                    .sort((a, b) => a - b)
                    .map((b) => b + 1)
                    .join(", ")}`}
            </span>
          )}
          {selectedTrack.musical_summary && (
            <span className="min-w-0 flex-1 truncate text-[var(--mc-text-muted)]">
              {selectedTrack.musical_summary}
            </span>
          )}
        </div>
      )}

      {selectedTrack ? (
        <form
          onSubmit={(event) => void handleRefineSubmit(event)}
          className="flex flex-wrap items-center gap-2 px-2.5 py-2"
        >
          <div className="w-full min-w-0 sm:min-w-[15rem] sm:flex-1">
            <input
              type="text"
              value={refinePrompt}
              disabled={isConfigLoading || aiDisabled || isRefiningSelected || allSelectedBarsLocked}
              title={aiDisabled ? AI_REFINE_DISABLED_TOOLTIP : undefined}
              aria-label={`Refine ${selectedTrack.name}`}
              placeholder={refinePlaceholder}
              onChange={(event) => setRefinePrompt(selectedTrack.id, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  onClearSelection();
                }
              }}
              className={PROMPT_CLASS}
            />
          </div>
          <button
            type="submit"
            disabled={
              isConfigLoading ||
              aiDisabled ||
              isRefiningSelected ||
              allSelectedBarsLocked ||
              !refinePrompt.trim()
            }
            title={aiDisabled ? AI_REFINE_DISABLED_TOOLTIP : undefined}
            className={PRIMARY_BUTTON_CLASS}
          >
            {isRefiningSelected ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3 w-3" aria-hidden="true" />
            )}
            {isRefiningSelected ? "Refining…" : "Refine"}
          </button>
          {isRefiningSelected && onCancelRefine && (
            <button
              type="button"
              onClick={() => onCancelRefine(selectedTrack.id)}
              className={CANCEL_BUTTON_CLASS}
            >
              <X className="h-3 w-3" aria-hidden="true" />
              Cancel
            </button>
          )}
          {aiDisabled && (
            <span className="text-[10px] text-[var(--mc-text-muted)]">
              AI refine requires an OpenRouter API key.
            </span>
          )}
        </form>
      ) : isConfigLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading composer controls"
          data-testid="composer-loading-shell"
        >
          <div className="flex flex-wrap items-end gap-2 px-2.5 pt-2">
            <div className="w-full min-w-0 sm:w-[11.25rem]">
              <span className={`mb-0.5 block ${LABEL_CLASS}`}>Instrument</span>
              <div className="flex min-h-[var(--mc-control-h-compact)] items-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg)] px-2 py-0.5">
                <div className="mc-skeleton-shimmer h-2.5 w-24 rounded bg-[var(--mc-border-strong)]" />
              </div>
            </div>

            <div className="w-full min-w-0 sm:w-[13.125rem]">
              <div className="mb-0.5 flex min-h-[var(--mc-control-h-compact)] items-center justify-between gap-1">
                <span className={LABEL_CLASS}>Reference .mid</span>
              </div>
              <div className="flex min-h-[var(--mc-control-h-compact)] items-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg)] px-2 py-0.5">
                <div className="mc-skeleton-shimmer h-2.5 w-28 rounded bg-[var(--mc-border-strong)]" />
              </div>
            </div>

            <div className="w-full min-w-0 sm:min-w-[15rem] sm:flex-1">
              <span className={`mb-0.5 block ${LABEL_CLASS}`}>Track Prompt</span>
              <div className="flex min-h-[var(--mc-control-h-compact)] items-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg)] px-2 py-0.5">
                <div className="mc-skeleton-shimmer h-2.5 w-48 max-w-full rounded bg-[var(--mc-border-strong)]" />
              </div>
            </div>

            <span
              aria-hidden="true"
              className="inline-flex min-h-[var(--mc-control-h-compact)] shrink-0 cursor-not-allowed items-center justify-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg-elevated)] px-3 py-0.5 text-[0.625rem] font-bold uppercase tracking-[0.04em] text-[var(--mc-text-muted)] opacity-60"
            >
              <PlusCircle className="h-3 w-3" aria-hidden="true" />
              Generate Track
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1 px-2.5 pb-2 pt-1.5" aria-hidden="true">
            <div className="mc-skeleton-shimmer min-h-[var(--mc-control-h-compact)] w-24 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)]" />
            <div className="mc-skeleton-shimmer min-h-[var(--mc-control-h-compact)] w-20 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)]" />
            <div className="mc-skeleton-shimmer min-h-[var(--mc-control-h-compact)] w-24 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)]" />
            <div className="mc-skeleton-shimmer min-h-[var(--mc-control-h-compact)] w-28 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-control-bg)]" />
          </div>

          {onComposeInstant && (
            <div
              className="flex flex-wrap items-center gap-1.5 border-t border-[var(--mc-seam)] px-2.5 py-1.5"
              aria-hidden="true"
            >
              <span className={`inline-flex items-center gap-1 ${LABEL_CLASS}`}>
                <Zap className="h-2.5 w-2.5 text-[var(--mc-text-muted)]" aria-hidden="true" />
                Instant
              </span>
              {INSTANT_ROLES.map(({ role, label }) => (
                <span
                  key={role}
                  className="inline-flex min-h-[var(--mc-control-h-compact)] items-center rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg)] px-2 py-0.5 text-[0.5625rem] font-medium text-[var(--mc-text-muted)] opacity-60"
                >
                  + {label}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : aiDisabled ? (
        <div className="flex flex-col gap-2 px-2.5 py-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <InstrumentSelect
              value={instrumentId}
              instruments={instruments}
              autoLabel="Auto (from genre)"
              disabled={isAddBusy}
              containerClassName="flex items-center gap-2"
              selectWrapperClassName="w-[180px] min-w-0"
              onChange={setInstrumentId}
            />

            {onComposeInstant && (
              <>
                <div className="hidden h-5 w-px bg-[var(--mc-border-default)] sm:block" aria-hidden="true" />
                <div className="flex flex-wrap items-center gap-1.5">
                  <InstantRoleButtons
                    variant="primary"
                    disabled={isAddBusy}
                    onSelectRole={handleSelectInstantRole}
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(event) => void handleGenerateSubmit(event)}
              className="flex min-w-0 flex-1 flex-wrap items-center gap-2 opacity-55"
            >
            <div className="w-[190px] min-w-0">
              <ReferenceSelect
                value={displayReferenceId}
                autoLabel="Reference .mid (Auto)"
                uploadedReferences={uploadedReferences}
                builtinReferenceGroups={builtinReferenceGroups}
                disabled
                title={AI_COMPOSER_DISABLED_TOOLTIP}
                ariaLabel="Reference .mid"
                onChange={onSelectReferenceId}
              />
            </div>

            <div className="min-w-[220px] flex-1">
              <input
                id="dock-track-prompt"
                type="text"
                aria-label="Track Prompt"
                value={addPrompt}
                disabled
                title={AI_COMPOSER_DISABLED_TOOLTIP}
                onChange={(event) => setAddPrompt(event.target.value)}
                placeholder="Describe the chords, bassline, arpeggio, or melody..."
                className={PROMPT_CLASS}
              />
            </div>

            <button
              type="submit"
              disabled
              title={AI_COMPOSER_DISABLED_TOOLTIP}
              className={PRIMARY_BUTTON_CLASS}
            >
              <PlusCircle className="h-3 w-3" aria-hidden="true" />
              Generate Track
            </button>
            </form>

            <span className="text-[10.5px] text-[var(--mc-text-muted)]">
              AI prompt generation requires an OpenRouter API key.
            </span>
          </div>

          {uploadedReferencesStrip}

          <QuickIdeaStrip
            ideas={ideas}
            disabled
            tooltip={AI_COMPOSER_DISABLED_TOOLTIP}
            isSuggestingIdeas={false}
            className="flex flex-wrap items-center gap-1 opacity-55"
            onSelectIdea={handleSelectIdea}
            onRefreshIdeas={onRefreshIdeas}
          />
        </div>
      ) : (
        <>
          <form
            onSubmit={(event) => void handleGenerateSubmit(event)}
            className="flex flex-wrap items-end gap-2 px-2.5 pt-2"
          >
            <InstrumentSelect
              value={instrumentId}
              instruments={instruments}
              autoLabel="Auto (from prompt)"
              disabled={isAddBusy}
              containerClassName="w-full min-w-0 sm:w-[11.25rem]"
              labelClassName={`mb-0.5 block ${LABEL_CLASS}`}
              onChange={setInstrumentId}
            />

            <div className="w-full min-w-0 sm:w-[13.125rem]">
              <div className="mb-0.5 flex items-center justify-between gap-1">
                <label htmlFor="dock-reference" className={LABEL_CLASS}>
                  Reference .mid
                </label>
                <button
                  ref={uploadButtonRef}
                  type="button"
                  disabled={isAddBusy || isUploadingRef}
                  onClick={() => fileInputRef.current?.click()}
                  className="mc-hit-target inline-flex min-h-[var(--mc-control-h-compact)] items-center gap-0.5 rounded-[var(--mc-radius-compact)] px-1 text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-[var(--mc-text-secondary)] transition hover:bg-white/[0.06] hover:text-[var(--mc-text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isUploadingRef ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-2.5 w-2.5" aria-hidden="true" />
                  )}
                  Upload .mid
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".mid,.midi"
                  aria-label="Upload reference MIDI file"
                  disabled={isAddBusy || isUploadingRef}
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
              <ReferenceSelect
                value={displayReferenceId}
                autoLabel="Auto (genre + role match)"
                uploadedReferences={uploadedReferences}
                builtinReferenceGroups={builtinReferenceGroups}
                disabled={isAddBusy}
                onChange={onSelectReferenceId}
              />
            </div>

            <div className="w-full min-w-0 sm:min-w-[15rem] sm:flex-1">
              <label htmlFor="dock-track-prompt" className={`mb-0.5 block ${LABEL_CLASS}`}>
                Track Prompt
              </label>
              <input
                id="dock-track-prompt"
                type="text"
                value={addPrompt}
                disabled={isAddBusy}
                onChange={(event) => setAddPrompt(event.target.value)}
                placeholder="Describe the chords, bassline, arpeggio, or melody..."
                className={PROMPT_CLASS}
              />
            </div>

            <button
              type="submit"
              disabled={!isAddBusy && !addPrompt.trim()}
              aria-disabled={isAddBusy ? "true" : undefined}
              aria-busy={isAddBusy ? "true" : undefined}
              onClick={(event) => {
                if (isAddBusy) {
                  event.preventDefault();
                }
              }}
              className={PRIMARY_BUTTON_CLASS}
            >
              {isGenerating ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <PlusCircle className="h-3 w-3" aria-hidden="true" />
              )}
              {isGenerating ? "Composing…" : "Generate Track"}
            </button>
            {isGenerating && onCancelGenerate && (
              <button
                type="button"
                onClick={onCancelGenerate}
                className={CANCEL_BUTTON_CLASS}
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Cancel
              </button>
            )}
          </form>

          {uploadedReferencesStrip}

          <QuickIdeaStrip
            ideas={ideas}
            disabled={isAddBusy}
            isSuggestingIdeas={isSuggestingIdeas}
            className="flex flex-wrap items-center gap-1 px-2.5 pb-2 pt-1.5"
            onSelectIdea={handleSelectIdea}
            onRefreshIdeas={onRefreshIdeas}
          />

          {onComposeInstant && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--mc-seam)] px-2.5 py-1.5">
              <span className={`inline-flex items-center gap-1 ${LABEL_CLASS}`}>
                <Zap className="h-2.5 w-2.5 text-[var(--mc-green)]" aria-hidden="true" />
                Instant
              </span>
              <InstantRoleButtons
                variant="chip"
                disabled={isAddBusy}
                onSelectRole={handleSelectInstantRole}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
