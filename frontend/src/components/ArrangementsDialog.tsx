import { Check, FolderOpen, Loader2, Pencil, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type RefObject, type SubmitEvent } from "react";
import type { KeyMode, SavedArrangementSummary } from "../types/music";
import { IconButton } from "./IconButton";
import { ModalDialog } from "./ModalDialog";
import { useFocusReturn } from "./useFocusReturn";

export type ArrangementsDialogMode = "closed" | "library" | "save-new";

export interface ArrangementsDialogProps {
  openMode: ArrangementsDialogMode;
  arrangements: SavedArrangementSummary[];
  activeArrangementId: string | null;
  hasTracks: boolean;
  isDirty: boolean;
  defaultSaveName: string;
  modeLabels: Record<KeyMode, string>;
  isBusy: boolean;
  errorMessage: string | null;
  onClose(): void;
  onSaveNew(name: string): Promise<boolean>;
  onLoad(id: string): Promise<boolean>;
  onRename(id: string, name: string): Promise<boolean>;
  onDelete(id: string): Promise<boolean>;
  onRetryLoad?: () => void;
}

function formatSavedDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

type ConfirmKind = "load" | "delete";
type PendingConfirm = { kind: ConfirmKind; id: string };
type ConfirmTone = "warning" | "danger";

const CONFIRM_TONE_STYLES: Record<ConfirmTone, { banner: string; confirmButton: string }> = {
  warning: {
    banner: "border-amber-500/40 bg-amber-500/10 text-amber-200",
    confirmButton: "border-[#e0861c] bg-[var(--mc-orange)] text-[#161618]",
  },
  danger: {
    banner: "border-rose-500/40 bg-rose-500/10 text-rose-200",
    confirmButton:
      "border-[var(--mc-danger-border)] bg-[var(--mc-danger-bg)] text-[var(--mc-danger-text)] hover:bg-[var(--mc-danger-bg-hover)]",
  },
};

function confirmTriggerKey(kind: ConfirmKind, id: string): string {
  return `${kind}:${id}`;
}

interface InlineConfirmBannerProps {
  prompt: string;
  tone: ConfirmTone;
  confirmLabel: string;
  confirmAriaLabel: string;
  cancelRef: RefObject<HTMLButtonElement | null>;
  isBusy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function InlineConfirmBanner({
  prompt,
  tone,
  confirmLabel,
  confirmAriaLabel,
  cancelRef,
  isBusy,
  onCancel,
  onConfirm,
}: InlineConfirmBannerProps) {
  const styles = CONFIRM_TONE_STYLES[tone];
  return (
    <div
      className={`mt-2 flex items-center justify-between gap-2 rounded-[4px] border px-2.5 py-1.5 text-[10.5px] ${styles.banner}`}
    >
      <span role="alert">{prompt}</span>
      <div className="flex items-center gap-1.5">
        <button
          ref={cancelRef}
          type="button"
          disabled={isBusy}
          onClick={onCancel}
          className="mc-hit-target h-6 rounded-[4px] border border-[var(--mc-control-border)] bg-[#24242a] px-2 text-[10px] text-[#d4d4d8]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={isBusy}
          aria-label={confirmAriaLabel}
          onClick={onConfirm}
          className={`mc-hit-target h-6 rounded-[4px] border px-2 text-[10px] font-bold transition ${styles.confirmButton}`}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

type DialogBodyProps = Omit<ArrangementsDialogProps, "openMode"> & {
  openMode: Exclude<ArrangementsDialogMode, "closed">;
};

function ArrangementsDialogBody({
  openMode,
  arrangements,
  activeArrangementId,
  hasTracks,
  isDirty,
  defaultSaveName,
  modeLabels,
  isBusy,
  errorMessage,
  onClose,
  onSaveNew,
  onLoad,
  onRename,
  onDelete,
  onRetryLoad,
}: DialogBodyProps) {
  const [newName, setNewName] = useState(defaultSaveName);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState(defaultSaveName);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const triggerButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const renameButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const lastRenamedIdRef = useRef<string | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement | null>(null);

  const {
    requestFocusReturn: requestRenameFocusReturn,
    suppressFocusReturn: suppressRenameFocusReturn,
  } = useFocusReturn({
    active: renamingId !== null,
    target: () =>
      lastRenamedIdRef.current ? renameButtonRefs.current.get(lastRenamedIdRef.current) : null,
  });

  useEffect(() => {
    if (pendingConfirm) {
      confirmCancelRef.current?.focus();
    }
  }, [pendingConfirm]);

  const setTriggerButtonRef = (kind: ConfirmKind, id: string, el: HTMLButtonElement | null) => {
    const key = confirmTriggerKey(kind, id);
    if (el) {
      triggerButtonRefs.current.set(key, el);
    } else {
      triggerButtonRefs.current.delete(key);
    }
  };

  const handleCancelConfirm = (kind: ConfirmKind, id: string) => {
    setPendingConfirm(null);
    triggerButtonRefs.current.get(confirmTriggerKey(kind, id))?.focus();
  };

  const handleSaveNewSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = newName.trim();
    if (!clean || isBusy) {
      return;
    }
    await onSaveNew(clean);
  };

  const handleSaveAsSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = saveAsName.trim();
    if (!clean || isBusy) {
      return;
    }
    const ok = await onSaveNew(clean);
    if (ok) {
      setSaveAsOpen(false);
    }
  };

  const handleLoadClick = (item: SavedArrangementSummary) => {
    if (isBusy) {
      return;
    }
    suppressRenameFocusReturn();
    setRenamingId(null);
    if (isDirty) {
      setPendingConfirm({ kind: "load", id: item.id });
      return;
    }
    setPendingConfirm(null);
    void onLoad(item.id);
  };

  const handleRenameSubmit = async (event: SubmitEvent<HTMLFormElement>, id: string) => {
    event.preventDefault();
    const clean = renameDraft.trim();
    if (!clean || isBusy) {
      return;
    }
    const ok = await onRename(id, clean);
    if (ok) {
      requestRenameFocusReturn();
      setRenamingId(null);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    if (isBusy) {
      return;
    }
    const ok = await onDelete(id);
    if (ok) {
      setPendingConfirm((current) =>
        current?.kind === "delete" && current.id === id ? null : current,
      );
    }
  };

  if (openMode === "save-new") {
    return (
      <div className="p-5">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="arrangements-dialog-title"
            className="text-[14px] font-bold tracking-[0.02em] text-[var(--mc-text-primary)]"
          >
            Save Arrangement
          </h2>
          <IconButton
            aria-label="Close dialog"
            onClick={onClose}
            className="rounded-[var(--mc-radius-compact)] text-[var(--mc-text-muted)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        </div>
        <p className="mt-1.5 text-[11.5px] text-[var(--mc-text-secondary)]">
          Give this loop arrangement a name so you can load it from the Library anytime.
        </p>

        {errorMessage && (
          <div
            role="alert"
            className="mt-3 rounded-[var(--mc-radius-standard)] border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200"
          >
            {errorMessage}
          </div>
        )}

        <form onSubmit={(event) => void handleSaveNewSubmit(event)} className="mt-4">
          <label
            htmlFor="save-arrangement-name"
            className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-text-muted)]"
          >
            Arrangement name
          </label>
          <input
            id="save-arrangement-name"
            type="text"
            autoFocus
            maxLength={120}
            value={newName}
            disabled={isBusy}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="e.g. Late Night Rhodes"
            className="mc-focus-ring mt-1.5 h-[var(--mc-control-h-dialog)] w-full rounded-[var(--mc-radius-standard)] border border-[var(--mc-control-border)] bg-[var(--mc-surface-well)] px-2.5 text-[12px] text-[var(--mc-text-primary)] placeholder:text-[var(--mc-text-placeholder)] focus-visible:border-[var(--mc-control-border-focus)]"
          />
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="h-[var(--mc-control-h-dialog)] rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-default)] bg-[var(--mc-control-bg-elevated)] px-3.5 text-[11px] font-semibold text-[var(--mc-text-body)] transition hover:bg-[var(--mc-control-bg-hover)] disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBusy || !newName.trim()}
              className="inline-flex h-[var(--mc-control-h-dialog)] items-center gap-1.5 rounded-[var(--mc-radius-standard)] border border-[var(--mc-orange-border)] bg-[var(--mc-orange)] px-3.5 text-[11px] font-bold text-[#161618] transition hover:bg-[var(--mc-orange-hover)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3 w-3" aria-hidden="true" />
              )}
              Save Arrangement
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="flex max-h-[80vh] flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--mc-border-subtle)] px-4 py-3">
        <div className="flex items-center gap-2">
          <FolderOpen className="h-4 w-4 text-[var(--mc-orange)]" aria-hidden="true" />
          <h2
            id="arrangements-dialog-title"
            className="text-[13px] font-bold tracking-[0.02em] text-[var(--mc-text-primary)]"
          >
            Saved Arrangements
          </h2>
          <span className="mc-mono rounded-full border border-[var(--mc-border-default)] bg-[var(--mc-control-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--mc-text-secondary)]">
            {arrangements.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!hasTracks || isBusy}
            onClick={() => {
              setSaveAsName(defaultSaveName);
              setSaveAsOpen((open) => !open);
            }}
            className="inline-flex h-[var(--mc-control-h-standard)] items-center gap-1 rounded-[var(--mc-radius-standard)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] px-2.5 text-[11px] font-semibold text-[var(--mc-text-primary)] transition hover:border-[var(--mc-orange)] hover:bg-[var(--mc-control-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            Save Current As…
          </button>
          <IconButton
            aria-label="Close dialog"
            onClick={onClose}
            className="rounded-[var(--mc-radius-compact)] text-[var(--mc-text-muted)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-[var(--mc-radius-standard)] border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200"
        >
          <span>{errorMessage}</span>
          {onRetryLoad && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onRetryLoad}
              className="inline-flex h-[var(--mc-control-h-compact)] shrink-0 items-center gap-1 rounded-[var(--mc-radius-compact)] border border-rose-400/50 bg-rose-500/20 px-2 text-[10px] font-semibold text-rose-100 transition hover:bg-rose-500/30 disabled:opacity-40"
            >
              <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      )}

      {saveAsOpen && (
        <form
          onSubmit={(event) => void handleSaveAsSubmit(event)}
          className="mx-4 mt-3 flex items-center gap-2 rounded-[var(--mc-radius-standard)] border border-[var(--mc-border-default)] bg-[var(--mc-surface-well)] p-2"
        >
          <input
            type="text"
            autoFocus
            maxLength={120}
            aria-label="Save as name"
            value={saveAsName}
            disabled={isBusy}
            onChange={(event) => setSaveAsName(event.target.value)}
            placeholder="Name for new copy…"
            className="mc-focus-ring h-[var(--mc-control-h-standard)] min-w-0 flex-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg)] px-2 text-[11.5px] text-[var(--mc-text-primary)] placeholder:text-[var(--mc-text-placeholder)] focus-visible:border-[var(--mc-control-border-focus)]"
          />
          <button
            type="submit"
            disabled={isBusy || !saveAsName.trim()}
            className="inline-flex h-[var(--mc-control-h-standard)] items-center gap-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-orange-border)] bg-[var(--mc-orange)] px-2.5 text-[10.5px] font-bold text-[#161618] transition hover:bg-[var(--mc-orange-hover)] disabled:opacity-40"
          >
            Save Copy
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setSaveAsOpen(false)}
            className="h-[var(--mc-control-h-standard)] rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] px-2 text-[10.5px] text-[var(--mc-text-secondary)] hover:text-[var(--mc-text-primary)]"
          >
            Cancel
          </button>
        </form>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {arrangements.length === 0 ? (
          <div className="rounded-[var(--mc-radius-standard)] border border-dashed border-[var(--mc-border-default)] px-4 py-8 text-center text-[11.5px] text-[var(--mc-text-muted)]">
            No saved arrangements yet — compose a loop and click Save to keep it here.
          </div>
        ) : (
          <ul className="space-y-2">
            {arrangements.map((item) => {
              const isActive = item.id === activeArrangementId;
              const isRenaming = renamingId === item.id;
              const rowConfirm = pendingConfirm?.id === item.id ? pendingConfirm : null;
              const modeLabel = modeLabels[item.key_mode] ?? item.key_mode;
              const dateLabel = formatSavedDate(item.updated_at);

              return (
                <li
                  key={item.id}
                  className={`rounded-[var(--mc-radius-standard)] border px-3 py-2.5 transition ${
                    isActive
                      ? "border-[var(--mc-orange)]/55 bg-[var(--mc-row-selected)]"
                      : "border-[var(--mc-border-subtle)] bg-[var(--mc-row)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <form
                          onSubmit={(event) => void handleRenameSubmit(event, item.id)}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            maxLength={120}
                            aria-label={`New name for ${item.name}`}
                            value={renameDraft}
                            disabled={isBusy}
                            onChange={(event) => setRenameDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                event.preventDefault();
                                event.stopPropagation();
                                requestRenameFocusReturn();
                                setRenamingId(null);
                              }
                            }}
                            className="mc-focus-ring h-[var(--mc-control-h-compact)] min-w-0 flex-1 rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-surface-well)] px-2 text-[11.5px] text-[var(--mc-text-primary)] focus-visible:border-[var(--mc-control-border-focus)]"
                          />
                          <button
                            type="submit"
                            aria-label="Save rename"
                            disabled={isBusy || !renameDraft.trim()}
                            className="inline-flex h-[var(--mc-control-h-compact)] items-center gap-1 rounded-[var(--mc-radius-compact)] border border-[#3f6d24] bg-[#57b447] px-2 text-[10px] font-bold text-[#111e0a] disabled:opacity-40"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            Save
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              requestRenameFocusReturn();
                              setRenamingId(null);
                            }}
                            className="h-[var(--mc-control-h-compact)] rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] px-2 text-[10px] text-[var(--mc-text-secondary)] hover:text-[var(--mc-text-primary)]"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[12px] font-semibold text-[var(--mc-text-primary)]">
                            {item.name}
                          </span>
                          {isActive && (
                            <span className="rounded-full border border-[var(--mc-orange)]/60 bg-[var(--mc-orange)]/15 px-1.5 py-px text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--mc-orange)]">
                              Active
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mc-mono mt-0.5 text-[10px] text-[var(--mc-text-muted)]">
                        {item.key_root} {modeLabel} · {item.bpm} BPM · {item.track_count}{" "}
                        {item.track_count === 1 ? "track" : "tracks"} · {item.bars}B
                        {dateLabel ? ` · ${dateLabel}` : ""}
                      </div>
                    </div>

                    {!isRenaming && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          ref={(el) => setTriggerButtonRef("load", item.id, el)}
                          type="button"
                          disabled={isBusy}
                          aria-label={`Load ${item.name}`}
                          onClick={() => handleLoadClick(item)}
                          className="h-[var(--mc-control-h-compact)] rounded-[var(--mc-radius-compact)] border border-[var(--mc-control-border)] bg-[var(--mc-control-bg-elevated)] px-2.5 text-[10.5px] font-semibold text-[var(--mc-text-primary)] transition hover:border-[var(--mc-orange)] hover:bg-[var(--mc-control-bg-hover)] disabled:opacity-40"
                        >
                          Load
                        </button>
                        <button
                          ref={(el) => {
                            if (el) {
                              renameButtonRefs.current.set(item.id, el);
                            } else {
                              renameButtonRefs.current.delete(item.id);
                            }
                          }}
                          type="button"
                          disabled={isBusy}
                          title={`Rename ${item.name}`}
                          aria-label={`Rename ${item.name}`}
                          onClick={() => {
                            lastRenamedIdRef.current = item.id;
                            setPendingConfirm(null);
                            setRenamingId(item.id);
                            setRenameDraft(item.name);
                          }}
                          className="inline-flex h-[var(--mc-control-h-compact)] w-[var(--mc-control-h-compact)] items-center justify-center rounded-[var(--mc-radius-compact)] border border-transparent text-[var(--mc-text-muted)] transition hover:border-[var(--mc-border-default)] hover:bg-[var(--mc-control-bg-hover)] hover:text-[var(--mc-text-primary)] disabled:opacity-40"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          ref={(el) => setTriggerButtonRef("delete", item.id, el)}
                          type="button"
                          disabled={isBusy}
                          title={`Delete ${item.name}`}
                          aria-label={`Delete ${item.name}`}
                          onClick={() => {
                            suppressRenameFocusReturn();
                            setRenamingId(null);
                            setPendingConfirm({ kind: "delete", id: item.id });
                          }}
                          className="inline-flex h-[var(--mc-control-h-compact)] w-[var(--mc-control-h-compact)] items-center justify-center rounded-[var(--mc-radius-compact)] border border-transparent text-[var(--mc-text-muted)] transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  {rowConfirm && (
                    <InlineConfirmBanner
                      key={rowConfirm.kind}
                      tone={rowConfirm.kind === "load" ? "warning" : "danger"}
                      prompt={
                        rowConfirm.kind === "load"
                          ? `Replace unsaved changes with \u201C${item.name}\u201D?`
                          : `Delete \u201C${item.name}\u201D permanently?`
                      }
                      confirmLabel={rowConfirm.kind === "load" ? "Load Anyway" : "Delete"}
                      confirmAriaLabel={
                        rowConfirm.kind === "load"
                          ? `Load Anyway: ${item.name}`
                          : `Confirm delete ${item.name}`
                      }
                      cancelRef={confirmCancelRef}
                      isBusy={isBusy}
                      onCancel={() => handleCancelConfirm(rowConfirm.kind, item.id)}
                      onConfirm={() => {
                        if (rowConfirm.kind === "load") {
                          void onLoad(item.id);
                        } else {
                          void handleConfirmDelete(item.id);
                        }
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ArrangementsDialog(props: ArrangementsDialogProps) {
  const { openMode, onClose } = props;

  return (
    <ModalDialog
      open={openMode !== "closed"}
      openKey={openMode}
      onClose={onClose}
      ariaLabelledBy="arrangements-dialog-title"
      onOpen={(dialog) => {
        if (openMode === "save-new") {
          const input = dialog.querySelector<HTMLInputElement>("#save-arrangement-name");
          input?.focus();
          input?.select();
        }
      }}
      className="m-auto w-full max-w-lg rounded-[var(--mc-radius-dialog)] border border-[var(--mc-border-default)] bg-[var(--mc-dialog-bg)] p-0 text-[var(--mc-text-body)] shadow-2xl backdrop:bg-black/75"
    >
      {openMode !== "closed" && (
        <ArrangementsDialogBody
          key={`${openMode}-${props.defaultSaveName}`}
          openMode={openMode}
          arrangements={props.arrangements}
          activeArrangementId={props.activeArrangementId}
          hasTracks={props.hasTracks}
          isDirty={props.isDirty}
          defaultSaveName={props.defaultSaveName}
          modeLabels={props.modeLabels}
          isBusy={props.isBusy}
          errorMessage={props.errorMessage}
          onClose={props.onClose}
          onSaveNew={props.onSaveNew}
          onLoad={props.onLoad}
          onRename={props.onRename}
          onDelete={props.onDelete}
          onRetryLoad={props.onRetryLoad}
        />
      )}
    </ModalDialog>
  );
}
