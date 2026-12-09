import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

interface ModalDialogProps {
  open: boolean;
  /** Optional key to re-run `onOpen` when switching modes while staying open. */
  openKey?: unknown;
  onClose: () => void;
  ariaLabelledBy: string;
  className: string;
  closeOnBackdropClick?: boolean;
  closeReturnValue?: string;
  onOpen?: (dialog: HTMLDialogElement) => void;
  children: ReactNode;
}

export function ModalDialog({
  open,
  openKey = open,
  onClose,
  ariaLabelledBy,
  className,
  closeOnBackdropClick = false,
  closeReturnValue,
  onOpen,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const onOpenRef = useRef(onOpen);
  const closeReturnValueRef = useRef(closeReturnValue);

  useLayoutEffect(() => {
    onOpenRef.current = onOpen;
    closeReturnValueRef.current = closeReturnValue;
  }, [onOpen, closeReturnValue]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.hasAttribute("open") && typeof dialog.showModal === "function") {
        dialog.showModal();
      }
      onOpenRef.current?.(dialog);
    } else if (dialog.hasAttribute("open") && typeof dialog.close === "function") {
      if (closeReturnValueRef.current !== undefined) {
        dialog.close(closeReturnValueRef.current);
      } else {
        dialog.close();
      }
    }
  }, [open, openKey]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={ariaLabelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={
        closeOnBackdropClick
          ? (event) => {
              if (event.target === dialogRef.current) {
                onClose();
              }
            }
          : undefined
      }
      className={className}
    >
      {children}
    </dialog>
  );
}
