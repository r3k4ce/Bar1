import { HelpCircle, X } from "lucide-react";
import { useEffect, useRef } from "react";

export interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutEntry {
  keys: string;
  description: string;
}

const STUDIO_SHORTCUTS: readonly ShortcutEntry[] = [
  { keys: "Space", description: "Play / Stop" },
  { keys: "Ctrl/Cmd + S", description: "Save arrangement" },
  { keys: "Ctrl/Cmd + Z", description: "Undo selected track" },
  { keys: "D", description: "Toggle drums" },
  { keys: "M", description: "Mute selected track" },
  { keys: "S", description: "Solo selected track" },
  { keys: "Esc", description: "Exit Refine / Close drawer" },
  { keys: "?", description: "Show shortcuts" },
];

const PIANO_ROLL_SHORTCUTS: readonly ShortcutEntry[] = [
  { keys: "Double-click", description: "Add note" },
  { keys: "Right-click / Del", description: "Delete note(s)" },
  { keys: "Q", description: "Quantize" },
  { keys: "Ctrl/Cmd + A", description: "Select all" },
  { keys: "Ctrl/Cmd + D", description: "Duplicate selected" },
  { keys: "Ctrl/Cmd + Z", description: "Undo" },
  { keys: "← / →", description: "Nudge (Alt fine)" },
  { keys: "↑ / ↓", description: "Transpose (Shift octave)" },
  { keys: "Alt + Drag", description: "Free move" },
  { keys: "Click ruler", description: "Play from bar" },
  { keys: "Esc", description: "Clear selection / Close" },
];

function ShortcutColumn({ title, items }: { title: string; items: readonly ShortcutEntry[] }) {
  return (
    <div>
      <h3 className="mb-2 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--mc-orange)]">
        {title}
      </h3>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li
            key={`${title}-${item.keys}`}
            className="flex items-center justify-between gap-3 text-[11px]"
          >
            <span className="text-[#c8c8d0]">{item.description}</span>
            <kbd className="mc-mono shrink-0 rounded-[4px] border border-[#34343c] bg-[#121215] px-1.5 py-0.5 text-[10px] font-semibold text-[#f0f0f2]">
              {item.keys}
            </kbd>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.hasAttribute("open") && typeof dialog.showModal === "function") {
        dialog.showModal();
      }
    } else if (dialog.hasAttribute("open") && typeof dialog.close === "function") {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="shortcuts-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onClose();
        }
      }}
      className="m-auto w-full max-w-xl rounded-[10px] border border-[#34343a] bg-[#1c1c20] p-0 text-[#e8e8e8] shadow-2xl backdrop:bg-black/75"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#2c2c32] px-4 py-3">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-4 w-4 text-[var(--mc-orange)]" aria-hidden="true" />
          <h2
            id="shortcuts-dialog-title"
            className="text-[13px] font-bold tracking-[0.02em] text-[#f4f4f5]"
          >
            Keyboard Shortcuts
          </h2>
        </div>
        <button
          type="button"
          aria-label="Close shortcuts"
          onClick={onClose}
          className="rounded-[4px] p-1 text-[#8c8c94] transition hover:bg-[#2a2a30] hover:text-[#e4e4e7]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 p-4 sm:grid-cols-2">
        <ShortcutColumn title="Studio" items={STUDIO_SHORTCUTS} />
        <ShortcutColumn title="Piano Roll" items={PIANO_ROLL_SHORTCUTS} />
      </div>
    </dialog>
  );
}
