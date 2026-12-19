import { useCallback, useEffect, useRef, useState } from "react";
import type { ToastMessage } from "../components/ToastBar";

export interface ToastOptions {
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

const DEFAULT_PASSIVE_TOAST_MS = 3000;

export function useToast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timerRef = useRef<number | null>(null);
  const nextIdRef = useRef(0);
  const activeIdRef = useRef<number | null>(null);
  const remainingMsRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const pausedRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleDismiss = useCallback(
    (id: number, delayMs: number) => {
      clearTimer();
      startedAtRef.current = Date.now();
      remainingMsRef.current = delayMs;
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        remainingMsRef.current = null;
        setToast((current) => (current?.id === id ? null : current));
      }, delayMs);
    },
    [clearTimer],
  );

  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  const dismissToast = useCallback(() => {
    clearTimer();
    activeIdRef.current = null;
    remainingMsRef.current = null;
    pausedRef.current = false;
    setToast(null);
  }, [clearTimer]);

  const pauseToast = useCallback(() => {
    if (pausedRef.current) {
      return;
    }
    pausedRef.current = true;
    if (timerRef.current !== null && remainingMsRef.current !== null) {
      const elapsed = Date.now() - startedAtRef.current;
      remainingMsRef.current = Math.max(0, remainingMsRef.current - elapsed);
      clearTimer();
    }
  }, [clearTimer]);

  const resumeToast = useCallback(() => {
    if (!pausedRef.current) {
      return;
    }
    pausedRef.current = false;
    const id = activeIdRef.current;
    const remaining = remainingMsRef.current;
    if (id === null || remaining === null) {
      return;
    }
    if (remaining <= 0) {
      remainingMsRef.current = null;
      setToast((current) => (current?.id === id ? null : current));
      return;
    }
    scheduleDismiss(id, remaining);
  }, [scheduleDismiss]);

  const showToast = useCallback(
    (text: string, options?: ToastOptions) => {
      clearTimer();
      pausedRef.current = false;
      const id = ++nextIdRef.current;
      activeIdRef.current = id;
      setToast({
        id,
        text,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      });

      const isActionToast = Boolean(options?.onAction);
      if (isActionToast && options?.durationMs === undefined) {
        remainingMsRef.current = null;
        return;
      }

      const duration = options?.durationMs ?? DEFAULT_PASSIVE_TOAST_MS;
      scheduleDismiss(id, duration);
    },
    [clearTimer, scheduleDismiss],
  );

  return {
    toast,
    showToast,
    dismissToast,
    pauseToast,
    resumeToast,
  };
}
