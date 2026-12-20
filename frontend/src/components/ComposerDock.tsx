import {
  ChevronDown,
  Loader2,
  PlusCircle,
  RefreshCw,
  Sparkles,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ChangeEvent, type SubmitEvent } from "react";
import { normalizeLockedBars } from "../music/barLocks";
import type {
  GenreOption,
  InstrumentOption,
  LoopBars,
  QuickIdea,
  ReferenceClip,
  SymbolicRole,
  TrackData,
} from "../types/music";
import { InstrumentOptions } from "./InstrumentOptions";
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
  isRefiningSelected: boolean;
  apiKeyConfigured?: boolean;
  ideas?: QuickIdea[];
  isSuggestingIdeas?: boolean;
  onRefreshIdeas?: () => void;
  onSelectReferenceId(refId: string): void;
  onUploadReference(file: File): Promise<void>;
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

const SELECT_CLASS =
  "mc-focus-ring min-h-6 w-full appearance-none rounded-[2px] border border-[var(--mc-control-border)] bg-[var(--mc-lane)] py-0.5 pl-1.5 pr-5 text-[0.625rem] leading-snug text-[#d6d6d6] focus-visible:border-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-45";

const PROMPT_CLASS =
  "min-h-[1.625rem] w-full rounded-[2px] border border-[var(--mc-control-border)] bg-[var(--mc-lane)] px-2 py-0.5 text-xs text-[#e8e8e8] placeholder:text-[var(--mc-text-placeholder)] outline-none focus-visible:border-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-45";

const PRIMARY_BUTTON_CLASS =
  "inline-flex min-h-[1.625rem] shrink-0 items-center justify-center gap-1 rounded-[2px] border border-[#c97a1d] bg-[var(--mc-orange)] px-3 py-0.5 text-[0.625rem] font-bold uppercase tracking-[0.04em] text-[#1c1c1c] transition hover:bg-[#ffb057] disabled:cursor-not-allowed disabled:opacity-40";

const CHIP_CLASS =
  "mc-hit-target inline-flex min-h-6 items-center rounded-[2px] border border-[var(--mc-control-border)] bg-[var(--mc-lane)] px-2 py-0.5 text-[0.5625rem] font-medium text-[#bdbdbd] transition hover:border-[var(--mc-text-secondary)] hover:text-[#f0f0f0] focus-visible:border-[var(--mc-control-border-focus)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--mc-orange)] disabled:cursor-not-allowed disabled:opacity-40";

const INSTANT_PRIMARY_BUTTON_CLASS =
  "inline-flex h-[26px] shrink-0 items-center justify-center rounded-[3px] border border-[#2f543a] bg-[#1d3324] px-3 text-[11px] font-semibold text-[var(--mc-green)] transition hover:bg-[#25422e] disabled:cursor-not-allowed disabled:opacity-45";

const AI_COMPOSER_DISABLED_TOOLTIP =
  "AI is not configured — add OPENROUTER_API_KEY to enable AI prompt generation";

const AI_REFINE_DISABLED_TOOLTIP =
  "AI is not configured — add OPENROUTER_API_KEY to enable AI refine";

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
  isRefiningSelected,
  apiKeyConfigured = true,
  ideas,
  isSuggestingIdeas = false,
  onRefreshIdeas,
  onSelectReferenceId,
  onUploadReference,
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedTrackIdRef = useRef<string | null>(selectedTrack?.id ?? null);
  const isAddBusy = isGenerating || isComposingInstant;
  const aiDisabled = !apiKeyConfigured;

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

  const refineBars = selectedTrack?.bars ?? loopBars;
  const refinePlaceholder =
    refineBars === 4
      ? 'Refine this part (e.g. "drop an octave", "syncopate bars 3-4", "softer")'
      : 'Refine this part (e.g. "drop an octave", "syncopate bars 5-8", "softer")';

  const uploadedReferences = references.filter((clip) => clip.source === "upload");
  const builtinReferenceGroups = groupBuiltinReferences(
    references.filter((clip) => clip.source !== "upload"),
    genres,
  );
  const displayReferenceId = resolveDisplayReferenceId(selectedReferenceId, references);

  return (
    <section
      aria-label="AI composer"
      className="border-t border-[var(--mc-seam-2)] bg-[var(--mc-panel)] text-[#e8e8e8]"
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
          <h2 className="min-w-0 text-[0.625rem] font-bold uppercase tracking-[0.1em] text-[#e6e6e6]">
            {selectedTrack
              ? `AI — REFINE: ${selectedTrack.name}`
              : aiDisabled
                ? "INSTANT COMPOSER — ADD LAYER"
                : "AI — ADD LAYER"}
          </h2>
          {selectedTrack && (
            <>
              <button
                type="button"
                aria-label="Back to add layer"
                onClick={onClearSelection}
                className="mc-hit-target ml-1.5 inline-flex min-h-6 items-center rounded-[3px] border border-[var(--mc-control-border-caption)] bg-[#2a2a2a]/80 px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-[var(--mc-text-on-caption)] transition hover:border-white hover:text-[#ffffff] focus-visible:border-[var(--mc-control-border-focus)]"
              >
                ＋ back to ADD LAYER
              </button>
              <button
                type="button"
                aria-label="Deselect track"
                title="Deselect track (Esc)"
                onClick={onClearSelection}
                className="mc-hit-target ml-auto inline-flex min-h-6 items-center gap-1 rounded-[3px] border border-[var(--mc-control-border-caption)] bg-[#26262b] px-2 py-0.5 text-[0.5625rem] font-semibold text-[var(--mc-text-on-caption)] transition hover:border-[var(--mc-orange)] hover:text-white focus-visible:border-[var(--mc-control-border-focus)]"
              >
                <span className="mc-mono text-[0.53125rem] text-[var(--mc-text-muted)]">Esc</span>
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
              className={`${selectedTrack ? "" : "ml-auto "}inline-flex items-center gap-1 rounded-[3px] border border-[#4a4a54] bg-[#1b1b20] px-2 py-0.5 text-[9.5px] font-medium text-[#b4b4c0] transition hover:border-[#6a6a76] hover:text-zinc-100`}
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
            <code className="rounded-[2px] bg-[var(--mc-lane)] px-1 py-0.5">.env.example</code> to{" "}
            <code className="rounded-[2px] bg-[var(--mc-lane)] px-1 py-0.5">.env</code>, add your
            key, and restart <code className="rounded-[2px] bg-[var(--mc-lane)] px-1 py-0.5">uvicorn</code>.
          </span>
          <button
            type="button"
            aria-label="Close AI setup instructions"
            onClick={() => {
              requestAiSetupFocusReturn();
              setAiSetupOpen(false);
            }}
            className="rounded-[2px] p-0.5 text-amber-200/80 hover:bg-amber-500/20 hover:text-amber-100"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {selectedTrack && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-[var(--mc-seam)] bg-[var(--mc-panel)] px-2.5 py-1 text-[0.625rem] text-[var(--mc-text-secondary)]">
          {selectedInstrument && (
            <span className="rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 py-px text-[0.5625rem] uppercase tracking-[0.06em] text-[#c8c8c8]">
              {selectedInstrument.category}
            </span>
          )}
          <span className="mc-mono rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 py-px text-[0.5625rem] text-[#c8c8c8]">
            {selectedTrack.bars} bars
          </span>
          <span className="mc-mono text-[#b8b8b8]">{selectedTrack.notes.length} notes</span>
          {selectedLockedBars.length > 0 && (
            <span className="mc-mono rounded-[2px] border border-amber-500/45 bg-[#3a2d18] px-1.5 py-px text-[0.5625rem] text-[#f5c163]">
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
            <span className="min-w-0 flex-1 truncate text-[#b8b8b8]">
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
              disabled={aiDisabled || isRefiningSelected || allSelectedBarsLocked}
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
              aiDisabled || isRefiningSelected || allSelectedBarsLocked || !refinePrompt.trim()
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
              className="inline-flex h-[26px] shrink-0 items-center justify-center gap-1 rounded-[2px] border border-[#52525b] bg-[#26262c] px-2.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[#e4e4e7] transition hover:border-rose-400/70 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              Cancel
            </button>
          )}
          {aiDisabled && (
            <span className="text-[10px] text-[#8b8b96]">
              AI refine requires an OpenRouter API key.
            </span>
          )}
        </form>
      ) : aiDisabled ? (
        <div className="flex flex-col gap-2 px-2.5 py-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <label htmlFor="dock-instrument" className={LABEL_CLASS}>
                Instrument
              </label>
              <span className="relative block w-[180px] min-w-0">
                <select
                  id="dock-instrument"
                  value={instrumentId}
                  disabled={isAddBusy}
                  onChange={(event) => setInstrumentId(event.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="auto">Auto (from genre)</option>
                  <InstrumentOptions instruments={instruments} />
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-[#7f7f7f]"
                  aria-hidden="true"
                />
              </span>
            </div>

            {onComposeInstant && (
              <>
                <div className="hidden h-5 w-px bg-[#34343c] sm:block" aria-hidden="true" />
                <div className="flex flex-wrap items-center gap-1.5">
                  {INSTANT_ROLES.map(({ role, label }) => (
                    <button
                      key={role}
                      type="button"
                      disabled={isAddBusy}
                      onClick={() =>
                        void onComposeInstant(role, instrumentId === "auto" ? null : instrumentId)
                      }
                      className={INSTANT_PRIMARY_BUTTON_CLASS}
                    >
                      + {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <form
            onSubmit={(event) => void handleGenerateSubmit(event)}
            className="flex flex-wrap items-center gap-2 opacity-55"
          >
            <div className="w-[190px] min-w-0">
              <span className="relative block">
                <select
                  id="dock-reference"
                  aria-label="Reference .mid"
                  value={displayReferenceId}
                  disabled
                  title={AI_COMPOSER_DISABLED_TOOLTIP}
                  onChange={(event) => onSelectReferenceId(event.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="auto">Reference .mid (Auto)</option>
                  <option value="none">None (prompt only)</option>
                  {uploadedReferences.length > 0 && (
                    <optgroup label="Uploaded">
                      {uploadedReferences.map((clip) => (
                        <option key={clip.id} value={clip.id}>
                          {clip.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {builtinReferenceGroups.map((group) => (
                    <optgroup key={group.key} label={group.label}>
                      {group.clips.map((clip) => (
                        <option key={clip.id} value={clip.id}>
                          {clip.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-[#7f7f7f]"
                  aria-hidden="true"
                />
              </span>
            </div>

            <div className="min-w-[220px] flex-1">
              <input
                id="dock-part-prompt"
                type="text"
                aria-label="Part Prompt"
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
              Generate Part
            </button>

            <span className="text-[10.5px] text-[#9a9aa6]">
              AI prompt generation requires an OpenRouter API key.
            </span>
          </form>

          <div className="flex flex-wrap items-center gap-1 opacity-55">
            {(ideas ?? QUICK_IDEAS).map((idea, index) => (
              <button
                key={`${idea.label}-${index}`}
                type="button"
                disabled
                title={AI_COMPOSER_DISABLED_TOOLTIP}
                onClick={() => {
                  setInstrumentId(idea.instrument_id);
                  setAddPrompt(idea.prompt);
                }}
                className={CHIP_CLASS}
              >
                {idea.label}
              </button>
            ))}
            {onRefreshIdeas && (
              <button
                type="button"
                aria-label="Refresh prompt ideas"
                title={AI_COMPOSER_DISABLED_TOOLTIP}
                disabled
                onClick={onRefreshIdeas}
                className="inline-flex h-[19px] items-center justify-center rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 text-[9px] text-[#bdbdbd] transition disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <form
            onSubmit={(event) => void handleGenerateSubmit(event)}
            className="flex flex-wrap items-end gap-2 px-2.5 pt-2"
          >
            <div className="w-full min-w-0 sm:w-[11.25rem]">
              <label htmlFor="dock-instrument" className={`mb-0.5 block ${LABEL_CLASS}`}>
                Instrument
              </label>
              <span className="relative block">
                <select
                  id="dock-instrument"
                  value={instrumentId}
                  disabled={isAddBusy}
                  onChange={(event) => setInstrumentId(event.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="auto">Auto (from prompt)</option>
                  <InstrumentOptions instruments={instruments} />
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-[var(--mc-text-placeholder)]"
                  aria-hidden="true"
                />
              </span>
            </div>

            <div className="w-full min-w-0 sm:w-[13.125rem]">
              <div className="mb-0.5 flex items-center justify-between gap-1">
                <label htmlFor="dock-reference" className={LABEL_CLASS}>
                  Reference .mid
                </label>
                <button
                  type="button"
                  disabled={isAddBusy || isUploadingRef}
                  onClick={() => fileInputRef.current?.click()}
                  className="mc-hit-target inline-flex min-h-6 items-center gap-0.5 rounded-[2px] px-1 text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-[#bdbdbd] transition hover:bg-white/[0.06] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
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
              <span className="relative block">
                <select
                  id="dock-reference"
                  value={displayReferenceId}
                  disabled={isAddBusy}
                  onChange={(event) => onSelectReferenceId(event.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="auto">Auto (genre + role match)</option>
                  <option value="none">None (prompt only)</option>
                  {uploadedReferences.length > 0 && (
                    <optgroup label="Uploaded">
                      {uploadedReferences.map((clip) => (
                        <option key={clip.id} value={clip.id}>
                          {clip.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {builtinReferenceGroups.map((group) => (
                    <optgroup key={group.key} label={group.label}>
                      {group.clips.map((clip) => (
                        <option key={clip.id} value={clip.id}>
                          {clip.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-[var(--mc-text-placeholder)]"
                  aria-hidden="true"
                />
              </span>
            </div>

            <div className="w-full min-w-0 sm:min-w-[15rem] sm:flex-1">
              <label htmlFor="dock-part-prompt" className={`mb-0.5 block ${LABEL_CLASS}`}>
                Part Prompt
              </label>
              <input
                id="dock-part-prompt"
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
              disabled={isAddBusy || !addPrompt.trim()}
              className={PRIMARY_BUTTON_CLASS}
            >
              {isGenerating ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <PlusCircle className="h-3 w-3" aria-hidden="true" />
              )}
              {isGenerating ? "Composing…" : "Generate Part"}
            </button>
            {isGenerating && onCancelGenerate && (
              <button
                type="button"
                onClick={onCancelGenerate}
                className="inline-flex h-[26px] shrink-0 items-center justify-center gap-1 rounded-[2px] border border-[#52525b] bg-[#26262c] px-2.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[#e4e4e7] transition hover:border-rose-400/70 hover:bg-rose-500/20 hover:text-rose-200"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Cancel
              </button>
            )}
          </form>

          <div className="flex flex-wrap items-center gap-1 px-2.5 pb-2 pt-1.5">
            {(ideas ?? QUICK_IDEAS).map((idea, index) => (
              <button
                key={`${idea.label}-${index}`}
                type="button"
                disabled={isAddBusy}
                onClick={() => {
                  setInstrumentId(idea.instrument_id);
                  setAddPrompt(idea.prompt);
                }}
                className={CHIP_CLASS}
              >
                {idea.label}
              </button>
            ))}
            {onRefreshIdeas && (
              <button
                type="button"
                aria-label="Refresh prompt ideas"
                title="Refresh prompt ideas"
                disabled={isAddBusy || isSuggestingIdeas}
                onClick={onRefreshIdeas}
                className="mc-hit-target inline-flex min-h-6 min-w-6 items-center justify-center rounded-[2px] border border-[var(--mc-control-border)] bg-[var(--mc-lane)] text-[0.5625rem] text-[#bdbdbd] transition hover:border-[var(--mc-text-secondary)] hover:text-[#f0f0f0] focus-visible:border-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-2.5 w-2.5 ${isSuggestingIdeas ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>

          {onComposeInstant && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--mc-seam)] px-2.5 py-1.5">
              <span className={`inline-flex items-center gap-1 ${LABEL_CLASS}`}>
                <Zap className="h-2.5 w-2.5 text-[var(--mc-green)]" aria-hidden="true" />
                Instant
              </span>
              {INSTANT_ROLES.map(({ role, label }) => (
                <button
                  key={role}
                  type="button"
                  disabled={isAddBusy}
                  onClick={() =>
                    void onComposeInstant(role, instrumentId === "auto" ? null : instrumentId)
                  }
                  className={CHIP_CLASS}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
