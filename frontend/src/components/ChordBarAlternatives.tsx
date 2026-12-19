import { Loader2, Play, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useFocusTrapAndReturn } from "../state/useFocusTrapAndReturn";
import { useAnnounceOnChange } from "../state/useLiveAnnouncer";
import type { ChordAlternative, ChordAlternativeCategory } from "../types/music";

export interface ChordBarAlternativesProps {
  barIndex: number;
  currentSymbol: string;
  nextSymbol?: string | null;
  alternatives: ChordAlternative[];
  isLoading: boolean;
  getReturnFocusElement?: () => HTMLElement | null;
  onPreviewChord(symbol: string): void;
  onSelectAlternative(symbol: string): void;
  onClose(): void;
}

const CATEGORY_META: Record<
  ChordAlternativeCategory,
  { label: string; badgeClass: string }
> = {
  color: {
    label: "Color",
    badgeClass: "border-sky-500/40 bg-sky-500/15 text-sky-300",
  },
  substitute: {
    label: "Substitute",
    badgeClass: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  },
  borrowed: {
    label: "Borrowed",
    badgeClass: "border-violet-500/40 bg-violet-500/15 text-violet-300",
  },
  leading: {
    label: "Leading",
    badgeClass: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
};

export function ChordBarAlternatives({
  barIndex,
  currentSymbol,
  nextSymbol,
  alternatives,
  isLoading,
  getReturnFocusElement,
  onPreviewChord,
  onSelectAlternative,
  onClose,
}: ChordBarAlternativesProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const barNumber = barIndex + 1;

  useFocusTrapAndReturn(dialogRef, { getReturnFocusElement });
  useAnnounceOnChange(isLoading, `Finding alternatives for Bar ${barNumber}…`);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const handleMouseDown = (event: MouseEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [onClose]);

  const trimmedCurrent = currentSymbol.trim();
  const trimmedNext = nextSymbol?.trim() ?? "";

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-label={`Chord alternatives for Bar ${barNumber}`}
      className="z-30 w-[320px] max-w-[calc(100vw-16px)] overflow-hidden rounded-[4px] border border-[#3e3e44] bg-[var(--mc-panel)] text-[#e8e8e8] shadow-2xl"
    >
      <div
        className="flex items-center justify-between gap-2 border-b border-[#2c2c2c] px-2 py-1"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--mc-caption-1), var(--mc-caption-2))",
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="mc-mono text-[9.5px] font-bold uppercase tracking-[0.06em] text-[#dcdcdc]">
            Bar {barNumber}
          </span>
          {trimmedCurrent && (
            <span className="mc-mono rounded-[2px] border border-[var(--mc-seam-2)] bg-[var(--mc-lane)] px-1 py-0.5 text-[9.5px] font-semibold text-[#e8c47a]">
              {trimmedCurrent}
            </span>
          )}
          {trimmedNext && (
            <span className="mc-mono truncate text-[9px] text-[#a1a1aa]">
              → {trimmedNext}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label="Close alternatives"
          onClick={onClose}
          className="rounded-[2px] p-0.5 text-[#bdbdbd] transition hover:bg-[#3a3a40] hover:text-white"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>

      <div className="bg-[var(--mc-lane)] p-1.5">
        {isLoading ? (
          <div
            role="status"
            className="flex items-center justify-center gap-1.5 py-4 text-[10.5px] text-[#a1a1aa]"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--mc-orange)]" aria-hidden="true" />
            <span>Finding alternatives…</span>
          </div>
        ) : alternatives.length === 0 ? (
          <p className="py-3 text-center text-[10.5px] text-[#8b8b8b]">
            No alternatives available for this bar.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {alternatives.map((alt) => {
              const meta = CATEGORY_META[alt.category];
              return (
                <li
                  key={`${alt.category}-${alt.symbol}`}
                  className="flex items-center gap-1 rounded-[2px] border border-[var(--mc-seam-2)] bg-[#1f1f22] transition hover:border-[#52525b]"
                >
                  <button
                    type="button"
                    aria-label={`Preview ${alt.symbol}`}
                    title={`Audition ${alt.symbol}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onPreviewChord(alt.symbol);
                    }}
                    className="ml-1 inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[2px] border border-[#2f2f35] bg-[#2a2a2f] text-[#d4d4d8] transition hover:border-[var(--mc-orange)] hover:text-[var(--mc-orange)]"
                  >
                    <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectAlternative(alt.symbol)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 py-1 text-left"
                  >
                    <span className="mc-mono shrink-0 text-[10.5px] font-bold text-[#e8c47a]">
                      {alt.symbol}
                    </span>
                    <span
                      className={`shrink-0 rounded-[2px] border px-1 py-0.5 text-[7.5px] font-semibold uppercase tracking-[0.04em] leading-none ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[10px] text-[#bdbdbd]">
                      {alt.label}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
