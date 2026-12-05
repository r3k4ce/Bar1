import { ChevronDown, Loader2, PlusCircle, RefreshCw, Sparkles, Upload, Zap } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type {
  GenreOption,
  InstrumentCategory,
  InstrumentOption,
  LoopBars,
  ModelOption,
  QuickIdea,
  ReferenceClip,
  SymbolicRole,
  TrackData,
  UsageStats,
} from "../types/music";

export const CUSTOM_MODEL_OPTION = "__custom__";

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
  models: ModelOption[];
  selectedModel: string;
  customModel: string;
  lastUsage: UsageStats | null;
  selectedReferenceId: string;
  jevEnabled: boolean;
  selectedTrack: TrackData | null;
  selectedInstrument?: InstrumentOption;
  isGenerating: boolean;
  isComposingInstant?: boolean;
  isUploadingRef: boolean;
  isRefiningSelected: boolean;
  ideas?: QuickIdea[];
  isSuggestingIdeas?: boolean;
  onRefreshIdeas?: () => void;
  onSelectModel(model: string): void;
  onCustomModelChange(model: string): void;
  onSelectReferenceId(refId: string): void;
  onUploadReference(file: File): Promise<void>;
  onGenerate(instrumentId: string | null, prompt: string): Promise<void>;
  onComposeInstant?: (role: SymbolicRole, instrumentId: string | null) => Promise<void>;
  onRefine(track: TrackData, prompt: string): Promise<boolean>;
  onClearSelection(): void;
}

const CATEGORIES: InstrumentCategory[] = ["Keys", "Bass", "Guitar", "Orchestral", "Synth"];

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
  "text-[9px] font-medium uppercase tracking-[0.08em] text-[#8b8b8b]";

const SELECT_CLASS =
  "h-[24px] w-full appearance-none rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] pl-1.5 pr-5 text-[10px] leading-none text-[#d6d6d6] outline-none focus-visible:border-[#9a9a9a] disabled:cursor-not-allowed disabled:opacity-45";

const PROMPT_CLASS =
  "h-[26px] w-full rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-2 text-[12px] text-[#e8e8e8] placeholder:text-[#6a6a6a] outline-none focus-visible:border-[#9a9a9a] disabled:cursor-not-allowed disabled:opacity-45";

const PRIMARY_BUTTON_CLASS =
  "inline-flex h-[26px] shrink-0 items-center justify-center gap-1 rounded-[2px] border border-[#c97a1d] bg-[var(--mc-orange)] px-3 text-[10px] font-bold uppercase tracking-[0.04em] text-[#1c1c1c] transition hover:bg-[#ffb057] disabled:cursor-not-allowed disabled:opacity-40";

const CHIP_CLASS =
  "rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 py-0.5 text-[9px] font-medium text-[#bdbdbd] transition hover:border-[#5a5a5a] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40";

export function ComposerDock({
  loopBars,
  instruments,
  references,
  genres = [],
  models,
  selectedModel,
  customModel,
  lastUsage,
  selectedReferenceId,
  jevEnabled,
  selectedTrack,
  selectedInstrument,
  isGenerating,
  isComposingInstant = false,
  isUploadingRef,
  isRefiningSelected,
  ideas,
  isSuggestingIdeas = false,
  onRefreshIdeas,
  onSelectModel,
  onCustomModelChange,
  onSelectReferenceId,
  onUploadReference,
  onGenerate,
  onComposeInstant,
  onRefine,
  onClearSelection,
}: ComposerDockProps) {
  const [instrumentId, setInstrumentId] = useState("auto");
  const [addPrompt, setAddPrompt] = useState("");
  const [refineDrafts, setRefineDrafts] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedTrackIdRef = useRef<string | null>(selectedTrack?.id ?? null);
  const isAddBusy = isGenerating || isComposingInstant;

  useEffect(() => {
    selectedTrackIdRef.current = selectedTrack?.id ?? null;
  }, [selectedTrack?.id]);

  const refinePrompt = selectedTrack ? (refineDrafts[selectedTrack.id] ?? "") : "";

  const setRefinePrompt = (trackId: string, value: string) => {
    setRefineDrafts((current) => ({ ...current, [trackId]: value }));
  };

  const handleGenerateSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = addPrompt.trim();
    if (!clean || isAddBusy) {
      return;
    }
    await onGenerate(instrumentId === "auto" ? null : instrumentId, clean);
    setAddPrompt("");
  };

  const handleRefineSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedTrack) {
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

  const activeModelOption = models.find((model) => model.id === selectedModel);
  const selectedModelTitle =
    selectedModel === CUSTOM_MODEL_OPTION
      ? customModel || "Custom OpenRouter Model"
      : activeModelOption
        ? `${activeModelOption.label} (${activeModelOption.pricing_hint})`
        : selectedModel;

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
        <div className="flex items-center gap-1.5">
          <span
            className="h-1.5 w-1.5 rounded-full bg-[var(--mc-green)]"
            aria-hidden="true"
          />
          <h2 className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#e6e6e6]">
            {selectedTrack ? `AI — REFINE: ${selectedTrack.name}` : "AI — ADD LAYER"}
          </h2>
          {selectedTrack && (
            <button
              type="button"
              aria-label="Back to add layer"
              onClick={onClearSelection}
              className="ml-1.5 rounded-[3px] border border-[#6a6a6a]/60 bg-[#2a2a2a]/80 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.04em] text-[#d4d4d4] transition hover:border-[#9a9a9a] hover:text-[#ffffff]"
            >
              ＋ back to ADD LAYER
            </button>
          )}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5">
            <label
              htmlFor="model-select"
              className="text-[10px] font-semibold tracking-[0.03em] text-[#d4d4d8]"
            >
              Model
            </label>
            <div className="inline-flex h-[24px] items-center rounded-[5px] border border-[#2e2e34] bg-[var(--mc-header-control)] transition focus-within:border-[var(--mc-orange)] hover:border-[#3c3c45]">
              <span className="relative inline-flex h-full items-center">
                <span
                  className="pointer-events-none absolute left-2 z-10 flex items-center"
                  aria-hidden="true"
                >
                  <Sparkles className="h-3 w-3 text-[var(--mc-orange)]" />
                </span>
                <select
                  id="model-select"
                  name="model"
                  aria-label="Model"
                  value={selectedModel}
                  title={selectedModelTitle}
                  onChange={(event) => onSelectModel(event.target.value)}
                  className="mc-select h-full min-w-[165px] max-w-[225px] cursor-pointer appearance-none truncate bg-transparent py-0 pl-6 pr-6 text-[11px] font-medium leading-none text-[#e4e4e7] outline-none"
                >
                  {models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label} ({model.pricing_hint})
                    </option>
                  ))}
                  <option value={CUSTOM_MODEL_OPTION}>Custom OpenRouter Model...</option>
                </select>
                <ChevronDown
                  className="mc-select-chevron pointer-events-none absolute right-2 h-3 w-3 text-[#71717a]"
                  aria-hidden="true"
                />
              </span>
            </div>
          </div>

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
                className="h-[24px] w-44 rounded-[5px] border border-[#2e2e34] bg-[var(--mc-header-control)] px-2 text-[11px] text-[#e4e4e7] placeholder:text-[#6a6a72] outline-none transition focus-visible:border-[var(--mc-orange)]"
              />
            </>
          )}

          {lastUsage && (
            <div
              aria-live="polite"
              className="mc-mono inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full border border-[#28282d] bg-[var(--mc-header-control)] px-2.5 text-[10px] leading-none text-[#b4b4bc]"
            >
              {lastUsage.routed_via === "jev_deterministic" ||
              lastUsage.routed_via === "symbolic_engine" ? (
                <>
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[var(--mc-green)]"
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-[var(--mc-green)]">
                    {lastUsage.routed_via === "symbolic_engine"
                      ? `Symbolic Instant (${lastUsage.symbolic_engine ?? lastUsage.jev_action})`
                      : `Jev Instant (${lastUsage.jev_action})`}
                  </span>
                </>
              ) : (
                <span>
                  {lastUsage.routed_via === "jev_assisted_llm" ? "Jev + " : ""}
                  {lastUsage.model}
                  {lastUsage.jev_action ? ` (${lastUsage.jev_action})` : ""}
                  {lastUsage.symbolic_engine ? ` [symbolic: ${lastUsage.symbolic_engine}]` : ""}
                </span>
              )}
              {" · "}
              {lastUsage.total_tokens} tok
              {lastUsage.cost_usd !== null && ` · $${lastUsage.cost_usd.toFixed(5)}`}
              {lastUsage.routed_via !== "jev_deterministic" &&
                lastUsage.routed_via !== "symbolic_engine" &&
                lastUsage.best_of_n !== undefined &&
                lastUsage.best_of_n > 1 &&
                ` · best of ${lastUsage.best_of_n}`}
            </div>
          )}
        </div>
      </div>

      {selectedTrack && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-[var(--mc-seam)] bg-[var(--mc-panel)] px-2.5 py-1 text-[10px] text-[#9a9a9a]">
          {selectedInstrument && (
            <span className="rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 py-px text-[9px] uppercase tracking-[0.06em] text-[#c8c8c8]">
              {selectedInstrument.category}
            </span>
          )}
          <span className="mc-mono rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 py-px text-[9px] text-[#c8c8c8]">
            {selectedTrack.bars} bars
          </span>
          <span className="mc-mono text-[#b8b8b8]">{selectedTrack.notes.length} notes</span>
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
          className="flex flex-wrap items-end gap-2 px-2.5 py-2"
        >
          <div className="min-w-[240px] flex-1">
            <input
              type="text"
              value={refinePrompt}
              disabled={isRefiningSelected}
              aria-label={`Refine ${selectedTrack.name}`}
              placeholder={refinePlaceholder}
              onChange={(event) => setRefinePrompt(selectedTrack.id, event.target.value)}
              className={PROMPT_CLASS}
            />
          </div>
          <button
            type="submit"
            disabled={isRefiningSelected || !refinePrompt.trim()}
            className={PRIMARY_BUTTON_CLASS}
          >
            {isRefiningSelected ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3 w-3" aria-hidden="true" />
            )}
            {isRefiningSelected ? "Refining…" : "Refine"}
          </button>
        </form>
      ) : (
        <>
          <form
            onSubmit={(event) => void handleGenerateSubmit(event)}
            className="flex flex-wrap items-end gap-2 px-2.5 pt-2"
          >
            <div className="w-[180px] min-w-0">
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
                  <option value="auto">
                    {jevEnabled ? "Auto (Jev picks from prompt)" : "Auto (from prompt)"}
                  </option>
                  {CATEGORIES.map((category) => {
                    const items = instruments.filter((item) => item.category === category);
                    if (items.length === 0) {
                      return null;
                    }
                    return (
                      <optgroup key={category} label={category}>
                        {items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-[#7f7f7f]"
                  aria-hidden="true"
                />
              </span>
            </div>

            <div className="w-[210px] min-w-0">
              <div className="mb-0.5 flex items-center justify-between gap-1">
                <label htmlFor="dock-reference" className={LABEL_CLASS}>
                  Reference .mid
                </label>
                <button
                  type="button"
                  disabled={isAddBusy || isUploadingRef}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase tracking-[0.04em] text-[#bdbdbd] transition hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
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
                  className="pointer-events-none absolute right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-[#7f7f7f]"
                  aria-hidden="true"
                />
              </span>
            </div>

            <div className="min-w-[240px] flex-1">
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
                className="inline-flex h-[19px] items-center justify-center rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 text-[9px] text-[#bdbdbd] transition hover:border-[#5a5a5a] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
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
                Instant ($0)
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
