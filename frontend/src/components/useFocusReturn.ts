import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

export type FocusReturnTarget =
  | RefObject<HTMLElement | null>
  | (() => HTMLElement | null | undefined);

export interface UseFocusReturnOptions {
  /** Whether the transient UI (inline editor, banner, menu) is currently active. */
  active: boolean;
  /** Target ref or getter returning the element to focus after dismissal. */
  target: FocusReturnTarget;
  /** Optional toggle to disable focus restoration (defaults to true). */
  enabled?: boolean;
}

export interface UseFocusReturnResult {
  /**
   * Mark the upcoming dismissal as an explicit keyboard or close-button action so
   * focus is restored even if `document.activeElement` has not yet fallen back to
   * `document.body`.
   */
  requestFocusReturn: () => void;
  /**
   * Suppress focus return for the upcoming dismissal (for example, when closing via
   * outside pointer click, Tab navigation, or opening a modal dialog).
   */
  suppressFocusReturn: () => void;
}

function resolveTarget(target: FocusReturnTarget): HTMLElement | null {
  if (typeof target === "function") {
    return target() ?? null;
  }
  return target.current;
}

/**
 * Restores keyboard focus to a target element when a transient control transitions
 * from active to inactive (WCAG 2.2 SC 2.4.3 Focus Order / Technique G59).
 *
 * Focus is restored after React commits the DOM update only when dismissal was
 * explicitly requested (e.g. Enter, Escape, or Close button) or when focus fell
 * back to `document.body`, preserving intentional pointer and Tab focus moves.
 */
export function useFocusReturn({
  active,
  target,
  enabled = true,
}: UseFocusReturnOptions): UseFocusReturnResult {
  const wasActiveRef = useRef(active);
  const explicitRestoreRef = useRef(false);
  const suppressRestoreRef = useRef(false);
  const targetRef = useRef<FocusReturnTarget>(target);

  useLayoutEffect(() => {
    targetRef.current = target;
  }, [target]);

  const requestFocusReturn = useCallback(() => {
    explicitRestoreRef.current = true;
    suppressRestoreRef.current = false;
  }, []);

  const suppressFocusReturn = useCallback(() => {
    suppressRestoreRef.current = true;
    explicitRestoreRef.current = false;
  }, []);

  useLayoutEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;

    if (active) {
      if (!wasActive) {
        explicitRestoreRef.current = false;
        suppressRestoreRef.current = false;
      }
      return;
    }

    const explicit = explicitRestoreRef.current;
    const suppress = suppressRestoreRef.current;
    explicitRestoreRef.current = false;
    suppressRestoreRef.current = false;

    if (!wasActive || !enabled || suppress) {
      return;
    }

    const activeElement = document.activeElement;
    const droppedToBody = activeElement === null || activeElement === document.body;
    if (!explicit && !droppedToBody) {
      return;
    }

    resolveTarget(targetRef.current)?.focus();
  }, [active, enabled]);

  return { requestFocusReturn, suppressFocusReturn };
}
