import { Loader2, PlusCircle, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type {
  InstrumentCategory,
  InstrumentOption,
  LoopBars,
  ReferenceClip,
} from "../types/music";

interface AddTrackComposerProps {
  loopBars: LoopBars;
  instruments: InstrumentOption[];
  references: ReferenceClip[];
  selectedReferenceId: string;
  hasExistingTracks: boolean;
  isGenerating: boolean;
  isUploadingRef: boolean;
  jevEnabled: boolean;
  onSelectReferenceId: (refId: string) => void;
  onUploadReference: (file: File) => Promise<void>;
  onGenerate: (instrumentId: string | null, prompt: string) => Promise<void>;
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

export function AddTrackComposer({
  loopBars,
  instruments,
  references,
  selectedReferenceId,
  hasExistingTracks,
  isGenerating,
  isUploadingRef,
  jevEnabled,
  onSelectReferenceId,
  onUploadReference,
  onGenerate,
}: AddTrackComposerProps) {
  const [instrumentId, setInstrumentId] = useState<string>("auto");
  const [prompt, setPrompt] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = prompt.trim();
    if (!clean || isGenerating) {
      return;
    }
    const chosenInstrument = instrumentId === "auto" ? null : instrumentId;
    await onGenerate(chosenInstrument, clean);
    setPrompt("");
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) {
      void onUploadReference(file);
    }
  };

  return (
    <section
      aria-labelledby="composer-heading"
      className="rounded-xl border border-zinc-800 bg-zinc-900/90 p-4 shadow-md"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="composer-heading" className="text-sm font-semibold text-zinc-100">
            {hasExistingTracks ? "Add Next Layer" : "Compose First Layer"}
          </h2>
          <p className="text-xs text-zinc-400">
            {hasExistingTracks
              ? "Key, genre, chords, and existing parts are sent automatically so this track locks in."
              : `Pick an instrument (or leave Auto) and describe the ${loopBars}-bar part you want.`}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_IDEAS.map((idea) => (
            <button
              key={idea.label}
              type="button"
              onClick={() => {
                setInstrumentId(idea.instrumentId);
                setPrompt(idea.prompt);
              }}
              className="rounded-full border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-sky-500/50 hover:text-sky-200"
            >
              {idea.label}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-3 md:grid-cols-[210px_210px_1fr_auto]">
        <div>
          <label htmlFor="instrument-select" className="mb-1 block text-xs font-medium text-zinc-300">
            Instrument
          </label>
          <select
            id="instrument-select"
            value={instrumentId}
            disabled={isGenerating}
            onChange={(event) => setInstrumentId(event.target.value)}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-sky-400 focus:outline-none"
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
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-1">
            <label htmlFor="reference-select" className="text-xs font-medium text-zinc-300">
              Reference .mid
            </label>
            <button
              type="button"
              disabled={isUploadingRef}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200 disabled:opacity-50"
            >
              <Upload className="h-3 w-3" aria-hidden="true" />
              {isUploadingRef ? "Uploading..." : "Upload .mid"}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mid,.midi"
              aria-label="Upload reference MIDI file"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>
          <select
            id="reference-select"
            value={selectedReferenceId}
            disabled={isGenerating}
            onChange={(event) => onSelectReferenceId(event.target.value)}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="auto">Auto (genre match)</option>
            <option value="none">None (prompt only)</option>
            {references.map((clip) => (
              <option key={clip.id} value={clip.id}>
                {clip.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="track-prompt" className="mb-1 block text-xs font-medium text-zinc-300">
            Part Prompt
          </label>
          <input
            id="track-prompt"
            type="text"
            value={prompt}
            disabled={isGenerating}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Describe the chords, bassline, arpeggio, or melody..."
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={isGenerating || !prompt.trim()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45 md:w-auto"
          >
            {isGenerating ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <PlusCircle className="h-4 w-4" aria-hidden="true" />
            )}
            {isGenerating ? "Composing..." : "Generate Part"}
          </button>
        </div>
      </form>
    </section>
  );
}
