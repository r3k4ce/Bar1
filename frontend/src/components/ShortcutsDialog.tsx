import { AlertTriangle, HelpCircle, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  SHORTCUT_REGISTRY,
  type CharacterShortcutId,
  type ShortcutDefinition,
  type ShortcutPreferences,
  formatShortcutBinding,
  getEffectiveBinding,
  isCharacterShortcutActive,
  isDefaultShortcutPreferences,
  useShortcutPreferences,
  validateRemapKeyDown,
} from "../state/shortcutPreferences";
import { IconButton } from "./IconButton";
import { ModalDialog } from "./ModalDialog";

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutColumnProps {
  title: string;
  items: readonly ShortcutDefinition[];
  preferences: ShortcutPreferences;
  capturingId: CharacterShortcutId | null;
  onStartCapture: (id: CharacterShortcutId) => void;
  onCancelCapture: () => void;
}

function ShortcutColumn({
  title,
  items,
  preferences,
  capturingId,
  onStartCapture,
  onCancelCapture,
}: ShortcutColumnProps) {
  return (
    <div>
      <h3 className="mb-2 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--mc-orange)]">
        {title}
      </h3>
      <ul className="space-y-1.5">
        {items.map((item) => {
          if (item.kind === "fixed") {
            return (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 text-[11px]"
              >
                <span className="text-[var(--mc-text-secondary)]">{item.description}</span>
                <kbd className="mc-mono shrink-0 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-surface-well)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--mc-text-primary)]">
                  {item.keys}
                </kbd>
              </li>
            );
          }

          const isCapturing = capturingId === item.id;
          const activeBinding = getEffectiveBinding(item.id, preferences);
          const isActive = isCharacterShortcutActive(item.id, preferences);
          const keyLabel = isActive ? formatShortcutBinding(activeBinding) : "Off";

          return (
            <li
              key={item.id}
              className="flex items-center justify-between gap-2 text-[11px]"
            >
              <span className="text-[var(--mc-text-secondary)]">{item.description}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                {isCapturing ? (
                  <>
                    <span
                      aria-live="polite"
                      className="mc-mono rounded-[var(--mc-radius-compact)] border border-[var(--mc-orange)] bg-[var(--mc-orange)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--mc-orange)]"
                    >
                      Press modifier + key…
                    </span>
                    <button
                      type="button"
                      onClick={onCancelCapture}
                      className="rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--mc-text-secondary)] transition hover:border-[var(--mc-text-secondary)] hover:text-[var(--mc-text-primary)]"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <kbd
                      title={
                        isActive
                          ? undefined
                          : "Disabled while single-character shortcuts are off"
                      }
                      className={
                        isActive
                          ? "mc-mono shrink-0 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-default)] bg-[var(--mc-surface-well)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--mc-text-primary)]"
                          : "mc-mono shrink-0 rounded-[var(--mc-radius-compact)] border border-[var(--mc-border-subtle)] bg-[var(--mc-surface-well)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--mc-text-muted)]"
                      }
                    >
                      {keyLabel}
                    </kbd>
                    <button
                      type="button"
                      aria-label={`Remap ${item.description}`}
                      onClick={() => onStartCapture(item.id)}
                      className="rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--mc-text-secondary)] transition hover:border-[var(--mc-text-secondary)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
                    >
                      Remap
                    </button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const {
    preferences,
    setSingleKeyShortcutsEnabled,
    remapShortcut,
    resetPreferences,
  } = useShortcutPreferences();
  const [capturingId, setCapturingId] = useState<CharacterShortcutId | null>(null);
  const [remapError, setRemapError] = useState<string | null>(null);
  const [remapWarning, setRemapWarning] = useState<string | null>(null);

  const studioShortcuts = useMemo(
    () => SHORTCUT_REGISTRY.filter((item) => item.scope === "studio"),
    [],
  );
  const pianoRollShortcuts = useMemo(
    () => SHORTCUT_REGISTRY.filter((item) => item.scope === "pianoRoll"),
    [],
  );

  const isAtDefaults = isDefaultShortcutPreferences(preferences);

  const handleClose = () => {
    setCapturingId(null);
    setRemapError(null);
    setRemapWarning(null);
    onClose();
  };

  useEffect(() => {
    if (!open || !capturingId) {
      return;
    }

    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setCapturingId(null);
        setRemapError(null);
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const result = validateRemapKeyDown(event, capturingId, preferences);
      if (result.status === "ignore") {
        return;
      }
      if (result.status === "error") {
        setRemapError(result.message);
        return;
      }

      remapShortcut(capturingId, result.binding);
      setCapturingId(null);
      setRemapError(null);
      setRemapWarning(result.warning);
    };

    window.addEventListener("keydown", handleCaptureKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleCaptureKeyDown, true);
    };
  }, [capturingId, open, preferences, remapShortcut]);

  const handleStartCapture = (id: CharacterShortcutId) => {
    setCapturingId(id);
    setRemapError(null);
    setRemapWarning(null);
  };

  const handleCancelCapture = () => {
    setCapturingId(null);
    setRemapError(null);
  };

  const handleReset = () => {
    resetPreferences();
    setCapturingId(null);
    setRemapError(null);
    setRemapWarning(null);
  };

  return (
    <ModalDialog
      open={open}
      onClose={handleClose}
      ariaLabelledBy="shortcuts-dialog-title"
      closeOnBackdropClick
      className="m-auto w-full max-w-2xl rounded-[var(--mc-radius-dialog)] border border-[var(--mc-border-default)] bg-[var(--mc-dialog-bg)] p-0 text-[var(--mc-text-body)] shadow-2xl backdrop:bg-black/75"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--mc-border-subtle)] px-4 py-3">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-4 w-4 text-[var(--mc-orange)]" aria-hidden="true" />
          <h2
            id="shortcuts-dialog-title"
            className="text-[13px] font-bold tracking-[0.02em] text-[var(--mc-text-primary)]"
          >
            Keyboard Shortcuts
          </h2>
        </div>
        <IconButton
          aria-label="Close shortcuts"
          onClick={handleClose}
          className="rounded-[var(--mc-radius-compact)] text-[var(--mc-text-muted)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </IconButton>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--mc-border-subtle)] bg-[var(--mc-header-top)] px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            role="switch"
            aria-checked={preferences.singleKeyShortcutsEnabled}
            aria-label="Single-character shortcuts"
            onClick={() => setSingleKeyShortcutsEnabled(!preferences.singleKeyShortcutsEnabled)}
            className={
              preferences.singleKeyShortcutsEnabled
                ? "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-[var(--mc-orange)] transition"
                : "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-[var(--mc-border-default)] transition"
            }
          >
            <span
              className={
                preferences.singleKeyShortcutsEnabled
                  ? "inline-block h-3.5 w-3.5 translate-x-4.5 rounded-full bg-[var(--mc-surface-well)] transition"
                  : "inline-block h-3.5 w-3.5 translate-x-1 rounded-full bg-[var(--mc-text-secondary)] transition"
              }
            />
          </button>
          <div>
            <div className="text-[11px] font-semibold text-[var(--mc-text-primary)]">
              Single-character shortcuts
            </div>
            <div className="text-[10px] text-[var(--mc-text-muted)]">
              Turn off character keys (?, D, M, S, Q, Shift+K, [, ]) for speech input, or remap them with Ctrl, Alt, or Cmd.
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleReset}
          disabled={isAtDefaults}
          className="inline-flex h-[var(--mc-control-h-compact)] items-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] px-2 text-[10px] font-medium text-[var(--mc-text-body)] transition hover:border-[var(--mc-text-secondary)] hover:bg-[var(--mc-control-bg-hover)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          Reset defaults
        </button>
      </div>

      {remapError && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-[11px] text-rose-200"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
          <span>{remapError}</span>
        </div>
      )}

      {remapWarning && !remapError && (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-[11px] text-amber-200"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          <span>{remapWarning}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 p-4 sm:grid-cols-2">
        <ShortcutColumn
          title="Studio"
          items={studioShortcuts}
          preferences={preferences}
          capturingId={capturingId}
          onStartCapture={handleStartCapture}
          onCancelCapture={handleCancelCapture}
        />
        <ShortcutColumn
          title="Piano Roll"
          items={pianoRollShortcuts}
          preferences={preferences}
          capturingId={capturingId}
          onStartCapture={handleStartCapture}
          onCancelCapture={handleCancelCapture}
        />
      </div>
    </ModalDialog>
  );
}
