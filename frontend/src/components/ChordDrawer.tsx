import { Loader2, Lock, Play, Sparkles, Square, Wand2 } from "lucide-react";
import { useId, useState, type SubmitEvent } from "react";
import { useAnnounceOnChange } from "../state/useLiveAnnouncer";
import type { ChordProgressionItem, ChordSpice } from "../types/music";
import { IconButton } from "./IconButton";

export interface ChordDrawerProps {
  genreLabel: string;
  genreInferred: boolean;
  keyLabel: string;
  spice: ChordSpice;
  hasChords: boolean;
  hasLockedBars: boolean;
  progressions: ChordProgressionItem[];
  activeProgressionId: string | null;
  isLoadingLibrary: boolean;
  isTransforming: boolean;
  isAssisting: boolean;
  apiKeyConfigured: boolean;
  previewingProgressionKey?: string | null;
  onChangeSpice(spice: ChordSpice): void;
  onRespice(): void;
  onPreviewProgression(chords: string[]): void;
  onApplyProgression(item: ChordProgressionItem): void;
  onAssist(prompt: string, forceLlm: boolean): void;
}

// eslint-disable-next-line react-refresh/only-export-components -- Helper shared with App and tests.
export function getProgressionPreviewKey(chords: readonly string[]): string {
  return chords.join("||");
}

const SPICE_OPTIONS: readonly { value: ChordSpice; label: string }[] = [
  { value: "classic", label: "Classic" },
  { value: "lush", label: "Lush" },
  { value: "adventurous", label: "Adventurous" },
];

export function ChordDrawer({
  genreLabel,
  genreInferred,
  keyLabel,
  spice,
  hasChords,
  hasLockedBars,
  progressions,
  activeProgressionId,
  isLoadingLibrary,
  isTransforming,
  isAssisting,
  apiKeyConfigured,
  previewingProgressionKey = null,
  onChangeSpice,
  onRespice,
  onPreviewProgression,
  onApplyProgression,
  onAssist,
}: ChordDrawerProps) {
  const [prompt, setPrompt] = useState("");
  const promptInputId = useId();
  const trimmedPrompt = prompt.trim();

  useAnnounceOnChange(isLoadingLibrary, "Loading progressions…");

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!trimmedPrompt || isAssisting) {
      return;
    }
    onAssist(trimmedPrompt, false);
  };

  const handleAiInvent = () => {
    if (!apiKeyConfigured || !trimmedPrompt || isAssisting) {
      return;
    }
    onAssist(trimmedPrompt, true);
  };

  return (
    <section
      aria-label="Chord progression drawer"
      className="border-t border-[var(--mc-seam-2)] bg-[var(--mc-panel)] px-2 py-2 text-[#e8e8e8]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="h-1.5 w-1.5 rounded-full bg-[var(--mc-green)]"
            aria-hidden="true"
          />
          <span className="text-[10.5px] font-bold tracking-[0.03em] text-[#f4f4f5]">
            {genreLabel}
          </span>
          {genreInferred && (
            <span className="rounded-[2px] border border-[var(--mc-orange)]/40 bg-[var(--mc-orange)]/15 px-1 py-0.5 text-[8.5px] font-semibold leading-none text-[var(--mc-orange)]">
              (Auto)
            </span>
          )}
          <span className="mc-mono rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1.5 py-0.5 text-[9.5px] text-[#e8c47a]">
            {keyLabel}
          </span>
          {hasLockedBars && (
            <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#3c3c45] bg-[var(--mc-lane)] px-1.5 py-0.5 text-[9px] text-[#bdbdbd]">
              <Lock className="h-2.5 w-2.5 text-[var(--mc-orange)]" aria-hidden="true" />
              Locked bars pinned
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="Harmonic spice"
            className="inline-flex overflow-hidden rounded-[2px] border border-[var(--mc-control-border)] bg-[var(--mc-lane)]"
          >
            {SPICE_OPTIONS.map((opt) => {
              const active = spice === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeSpice(opt.value)}
                  className={`mc-hit-target inline-flex h-6 items-center justify-center px-2 text-[9.5px] font-semibold transition ${
                    active
                      ? "bg-[var(--mc-orange)] text-[#1c1c1c]"
                      : "text-[#bdbdbd] hover:bg-[#323236] hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={!hasChords || isTransforming}
            onClick={onRespice}
            title={
              hasChords
                ? "Re-harmonize current unlocked bars at the selected spice level"
                : "Add or apply chords first to re-spice"
            }
            className="mc-hit-target inline-flex h-6 items-center gap-1 rounded-[2px] border border-[var(--mc-control-border)] bg-[var(--mc-lane)] px-2 text-[9.5px] font-semibold text-[#e4e4e7] transition hover:border-[var(--mc-orange)] hover:text-[var(--mc-orange)] focus-visible:border-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isTransforming ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-2.5 w-2.5 text-[var(--mc-orange)]" aria-hidden="true" />
            )}
            Re-spice
          </button>
        </div>
      </div>

      {isLoadingLibrary ? (
        <div
          role="status"
          className="flex items-center justify-center gap-1.5 rounded-[3px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] py-5 text-[10.5px] text-[#a1a1aa]"
        >
          <Loader2
            className="h-3.5 w-3.5 animate-spin text-[var(--mc-orange)]"
            aria-hidden="true"
          />
          <span>Loading progressions…</span>
        </div>
      ) : progressions.length === 0 ? (
        <div className="rounded-[3px] border border-dashed border-[#4a4a4a] bg-[var(--mc-lane)] px-3 py-4 text-center text-[10.5px] text-[var(--mc-text-muted)]">
          No progressions available for this key and spice.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {progressions.map((item) => {
            const isActive = activeProgressionId === item.id;
            const isPreviewingThis = Boolean(
              previewingProgressionKey &&
                previewingProgressionKey === getProgressionPreviewKey(item.chords),
            );
            return (
              <article
                key={item.id}
                data-testid={`progression-card-${item.id}`}
                className={`flex flex-col justify-between gap-1.5 rounded-[3px] border p-2 transition ${
                  isActive
                    ? "border-[var(--mc-orange)] bg-[#2b2620]"
                    : "border-[var(--mc-seam-2)] bg-[var(--mc-lane)] hover:border-[#4b4b52]"
                }`}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <h3 className="truncate text-[10.5px] font-bold text-[#f4f4f5]">
                      {item.title}
                    </h3>
                    <p className="truncate text-[9.5px] text-[#a1a1aa]">
                      {item.feeling}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <IconButton
                      aria-pressed={isPreviewingThis}
                      aria-label={
                        isPreviewingThis
                          ? `Stop previewing ${item.title}`
                          : `Preview ${item.title}`
                      }
                      title={
                        isPreviewingThis
                          ? `Stop previewing ${item.title}`
                          : `Preview ${item.title}`
                      }
                      onClick={() => onPreviewProgression(item.chords)}
                      className={`rounded-[2px] ${
                        isPreviewingThis
                          ? "border-[var(--mc-orange)] bg-[var(--mc-orange)]/20 text-[var(--mc-orange)] hover:bg-[var(--mc-orange)]/30"
                          : "border-[#3a3a40] bg-[#303036] text-[#d4d4d8] hover:border-[var(--mc-orange)] hover:bg-[#303036] hover:text-[var(--mc-orange)]"
                      }`}
                    >
                      {isPreviewingThis ? (
                        <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                      ) : (
                        <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                      )}
                    </IconButton>
                    <button
                      type="button"
                      aria-label={`Apply ${item.title}`}
                      onClick={() => onApplyProgression(item)}
                      className={`mc-hit-target inline-flex h-6 items-center rounded-[2px] border px-2 text-[9px] font-bold uppercase tracking-[0.04em] transition ${
                        isActive
                          ? "border-[#c97a1d] bg-[var(--mc-orange)] text-[#1c1c1c]"
                          : "border-[#3a3a40] bg-[#34343a] text-[#e4e4e7] hover:border-[var(--mc-orange)] hover:text-[var(--mc-orange)]"
                      }`}
                    >
                      Apply
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-0.5">
                  <div className="flex flex-wrap gap-1">
                    {item.chords.map((chord, idx) => (
                      <span
                        key={`${item.id}-ch-${idx}`}
                        className="mc-mono rounded-[2px] border border-[#333338] bg-[#1a1a1d] px-1 py-0.5 text-[9.5px] font-semibold leading-none text-[#e8c47a]"
                      >
                        {chord}
                      </span>
                    ))}
                  </div>
                  {item.roman_numerals.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pl-0.5">
                      {item.roman_numerals.map((roman, idx) => (
                        <span
                          key={`${item.id}-rn-${idx}`}
                          className="mc-mono text-[8.5px] text-[var(--mc-text-muted)]"
                        >
                          {roman}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[#2c2c2c] pt-2"
      >
        <label htmlFor={promptInputId} className="sr-only">
          Harmonic vibe or reharmonize prompt
        </label>
        <input
          id={promptInputId}
          type="text"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          disabled={isAssisting}
          placeholder="Describe a harmonic vibe or reharmonize (e.g. darker neo-soul turnaround)…"
          className="min-h-[1.5rem] w-full min-w-0 rounded-[2px] border border-[var(--mc-control-border)] bg-[var(--mc-lane)] px-2 py-0.5 text-[0.65625rem] text-[#e8e8e8] placeholder:text-[var(--mc-text-placeholder)] outline-none focus-visible:border-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-45 sm:min-w-[12.5rem] sm:flex-1"
        />
        <button
          type="submit"
          disabled={isAssisting || !trimmedPrompt}
          className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[2px] border border-[var(--mc-control-border)] bg-[#303036] px-2.5 text-[9.5px] font-bold uppercase tracking-[0.04em] text-[#e4e4e7] transition hover:border-[var(--mc-orange)] hover:text-[var(--mc-orange)] focus-visible:border-[var(--mc-control-border-focus)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          Apply
        </button>
        <button
          type="button"
          disabled={!apiKeyConfigured || isAssisting || !trimmedPrompt}
          title={
            !apiKeyConfigured
              ? "AI is not configured — AI Invent disabled"
              : "Compose a fresh progression with AI"
          }
          onClick={handleAiInvent}
          className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[2px] border border-[#c97a1d] bg-[var(--mc-orange)] px-2.5 text-[9.5px] font-bold uppercase tracking-[0.04em] text-[#1c1c1c] transition hover:bg-[#ffb057] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isAssisting ? (
            <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
          ) : (
            <Wand2 className="h-2.5 w-2.5" aria-hidden="true" />
          )}
          AI Invent
        </button>
        {!apiKeyConfigured && (
          <span className="text-[9px] text-[var(--mc-text-muted)]">
            AI is not configured — AI Invent disabled
          </span>
        )}
      </form>
    </section>
  );
}
