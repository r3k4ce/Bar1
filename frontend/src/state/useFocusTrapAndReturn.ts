import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (el.closest("[hidden], [aria-hidden='true']")) {
      return false;
    }
    return true;
  });
}

export interface UseFocusTrapAndReturnOptions {
  active?: boolean;
  /** Optional callback returning the element that should regain focus on close. */
  getReturnFocusElement?: () => HTMLElement | null;
}

/**
 * Moves focus into `containerRef` when active, traps Tab / Shift+Tab within
 * enabled focusable descendants (re-queried dynamically for loading/disabled
 * states), and restores focus to the triggering element on cleanup.
 */
export function useFocusTrapAndReturn(
  containerRef: RefObject<HTMLElement | null>,
  options: UseFocusTrapAndReturnOptions = {},
): void {
  const { active = true, getReturnFocusElement } = options;
  const getReturnFocusRef = useRef(getReturnFocusElement);

  useEffect(() => {
    getReturnFocusRef.current = getReturnFocusElement;
  }, [getReturnFocusElement]);

  useEffect(() => {
    if (!active) {
      return;
    }

    const container = containerRef.current;
    if (!container) {
      return;
    }

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const initialFocusables = getFocusableElements(container);
    if (initialFocusables.length > 0) {
      initialFocusables[0].focus();
    } else {
      container.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") {
        return;
      }

      const currentContainer = containerRef.current;
      if (!currentContainer) {
        return;
      }

      const focusables = getFocusableElements(currentContainer);
      if (focusables.length === 0) {
        event.preventDefault();
        currentContainer.focus();
        return;
      }

      if (focusables.length === 1) {
        event.preventDefault();
        focusables[0].focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement;

      if (event.shiftKey) {
        if (activeEl === first || !currentContainer.contains(activeEl)) {
          event.preventDefault();
          last.focus();
        }
      } else if (activeEl === last || !currentContainer.contains(activeEl)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      const returnTarget = getReturnFocusRef.current?.() ?? previouslyFocused;
      if (
        returnTarget &&
        returnTarget.isConnected &&
        !("disabled" in returnTarget && Boolean((returnTarget as HTMLButtonElement).disabled))
      ) {
        returnTarget.focus();
      }
    };
  }, [active, containerRef]);
}
