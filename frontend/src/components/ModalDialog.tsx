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
  const previousFocusRef = useRef<HTMLElement | null>(null);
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
      if (!dialog.hasAttribute("open")) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        }
      }
      onOpenRef.current?.(dialog);
    } else if (dialog.hasAttribute("open") && typeof dialog.close === "function") {
      if (closeReturnValueRef.current !== undefined) {
        dialog.close(closeReturnValueRef.current);
      } else {
        dialog.close();
      }
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (
        prev?.isConnected &&
        (document.activeElement === document.body ||
          document.activeElement == null ||
          dialog.contains(document.activeElement))
      ) {
        prev.focus();
      }
    }
  }, [open, openKey]);

  useEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      if (dialog?.hasAttribute("open") && typeof dialog.close === "function") {
        if (closeReturnValueRef.current !== undefined) {
          dialog.close(closeReturnValueRef.current);
        } else {
          dialog.close();
        }
      }
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (
        prev?.isConnected &&
        (document.activeElement === document.body ||
          document.activeElement == null ||
          dialog?.contains(document.activeElement))
      ) {
        prev.focus();
      }
    };
  }, []);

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
