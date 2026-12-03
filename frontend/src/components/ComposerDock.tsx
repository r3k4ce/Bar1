import { ChevronDown, Loader2, PlusCircle, Sparkles, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type {
  InstrumentCategory,
  InstrumentOption,
  LoopBars,
  ReferenceClip,
  TrackData,
} from "../types/music";

export interface ComposerDockProps {
  loopBars: LoopBars;
  instruments: InstrumentOption[];
  references: ReferenceClip[];
  selectedReferenceId: string;
  jevEnabled: boolean;
  selectedTrack: TrackData | null;
  selectedInstrument?: InstrumentOption;
  isGenerating: boolean;
  isUploadingRef: boolean;
  isRefiningSelected: boolean;
  onSelectReferenceId(refId: string): void;
  onUploadReference(file: File): Promise<void>;
  onGenerate(instrumentId: string | null, prompt: string): Promise<void>;
  onRefine(track: TrackData, prompt: string): Promise<boolean>;
  onClearSelection(): void;
}

const CATEGORIES: InstrumentCategory[] = ["Keys", "Bass", "Guitar", "Orchestral", "Synth"];

const QUICK_IDEAS = [
  {
    label: "Neo-soul chords",
    instrumentId: "electric_piano_1",
    prompt: "Warm lush 9th chords with subtle beat-4.5 syncopated anticipations",
  },
  {
    label: "Pocket bass",
    instrumentId: "electric_bass_finger",
    prompt: "Grooving fingerstyle bassline locking tightly to chord roots and octaves",
  },
  {
    label: "Top-line lead",
    instrumentId: "lead_2_sawtooth",
    prompt: "Catchy melodic hook with call-and-response phrasing and final-bar turnaround",
  },
  {
    label: "Warm pad bed",
    instrumentId: "pad_2_warm",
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
  selectedReferenceId,
  jevEnabled,
  selectedTrack,
  selectedInstrument,
  isGenerating,
  isUploadingRef,
  isRefiningSelected,
  onSelectReferenceId,
  onUploadReference,
  onGenerate,
  onRefine,
  onClearSelection,
}: ComposerDockProps) {
  const [instrumentId, setInstrumentId] = useState("auto");
  const [addPrompt, setAddPrompt] = useState("");
  const [refineDrafts, setRefineDrafts] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedTrackIdRef = useRef<string | null>(selectedTrack?.id ?? null);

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
    if (!clean || isGenerating) {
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

  return (
    <section
      aria-label="AI composer"
      className="border-t border-[var(--mc-seam-2)] bg-[var(--mc-panel)] text-[#e8e8e8]"
    >
      <div
        className="flex flex-wrap items-center gap-1.5 px-2 py-1"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--mc-caption-1), var(--mc-caption-2))",
        }}
      >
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
            className="ml-auto text-[9px] font-semibold uppercase tracking-[0.04em] text-[#bdbdbd] transition hover:text-[#f0f0f0]"
          >
            ＋ back to ADD LAYER
          </button>
        )}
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
                  disabled={isGenerating}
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
                  disabled={isGenerating || isUploadingRef}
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
                  disabled={isGenerating || isUploadingRef}
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
              <span className="relative block">
                <select
                  id="dock-reference"
                  value={selectedReferenceId}
                  disabled={isGenerating}
                  onChange={(event) => onSelectReferenceId(event.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="auto">Auto (genre match)</option>
                  <option value="none">None (prompt only)</option>
                  {references.map((clip) => (
                    <option key={clip.id} value={clip.id}>
                      {clip.name}
                    </option>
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
                disabled={isGenerating}
                onChange={(event) => setAddPrompt(event.target.value)}
                placeholder="Describe the chords, bassline, arpeggio, or melody..."
                className={PROMPT_CLASS}
              />
            </div>

            <button
              type="submit"
              disabled={isGenerating || !addPrompt.trim()}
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
            {QUICK_IDEAS.map((idea) => (
              <button
                key={idea.label}
                type="button"
                disabled={isGenerating}
                onClick={() => {
                  setInstrumentId(idea.instrumentId);
                  setAddPrompt(idea.prompt);
                }}
                className={CHIP_CLASS}
              >
                {idea.label}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
