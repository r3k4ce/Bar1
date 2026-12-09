import { useCallback, useEffect, useRef, useState } from "react";
import type { ToastMessage } from "../components/ToastBar";

export interface ToastOptions {
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

export function useToast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timerRef = useRef<number | null>(null);
  const nextIdRef = useRef(0);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const dismissToast = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((text: string, options?: ToastOptions) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    const id = ++nextIdRef.current;
    setToast({
      id,
      text,
      actionLabel: options?.actionLabel,
      onAction: options?.onAction,
    });
    const duration = options?.durationMs ?? 3000;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setToast((current) => (current?.id === id ? null : current));
    }, duration);
  }, []);

  return {
    toast,
    showToast,
    dismissToast,
  };
}
