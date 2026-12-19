import { X } from "lucide-react";
import { IconButton } from "./IconButton";

export interface ToastMessage {
  id: number;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastBarProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function ToastBar({ toast, onDismiss }: ToastBarProps) {
  if (!toast) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-3 bottom-3 z-50 flex items-center gap-2.5 rounded-[6px] border border-[#3a3a42] bg-[#1c1c20]/95 px-3 py-2 text-[11px] text-[#f0f0f2] shadow-2xl"
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--mc-green)]" aria-hidden="true" />
      <span className="font-medium">{toast.text}</span>
      {toast.actionLabel && toast.onAction && (
        <button
          type="button"
          onClick={() => {
            toast.onAction?.();
            onDismiss();
          }}
          className="mc-hit-target inline-flex min-h-6 items-center rounded-[3px] border border-[#c97a1d] bg-[var(--mc-orange)] px-2 py-0.5 text-[10px] font-bold text-[#161618] transition hover:bg-[#ffb057]"
        >
          {toast.actionLabel}
        </button>
      )}
      <IconButton
        aria-label="Dismiss notification"
        onClick={onDismiss}
        className="text-[#8c8c94] hover:bg-[#2a2a30] hover:text-[#e4e4e7]"
      >
        <X className="h-3 w-3" aria-hidden="true" />
      </IconButton>
    </div>
  );
}
