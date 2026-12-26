import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { clamp } from "../music/pitch";

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;

export interface AnchoredPopoverProps {
  id: string;
  isOpen: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  width: number;
  fallbackHeight: number;
  initialFocusRef?: RefObject<HTMLElement | null>;
  ariaLabelledBy?: string;
  ariaLabel?: string;
  onClose: (returnFocus: boolean) => void;
  children: ReactNode;
}

export function AnchoredPopover({
  id,
  isOpen,
  anchorRef,
  width,
  fallbackHeight,
  initialFocusRef,
  ariaLabelledBy,
  ariaLabel,
  onClose,
  children,
}: AnchoredPopoverProps) {
  const [popoverPos, setPopoverPos] = useState({ top: 0, left: 0 });
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const updatePopoverPosition = useCallback(() => {
    const el = anchorRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
    const left = clamp(rect.left + rect.width / 2 - width / 2, VIEWPORT_MARGIN, maxLeft);
    const measuredHeight = popoverRef.current?.getBoundingClientRect().height ?? 0;
    const popoverHeight = measuredHeight > 0 ? measuredHeight : fallbackHeight;
    const fitsBelow =
      rect.bottom + ANCHOR_GAP + popoverHeight <= window.innerHeight - VIEWPORT_MARGIN;
    const top = fitsBelow
      ? rect.bottom + ANCHOR_GAP
      : Math.max(VIEWPORT_MARGIN, rect.top - popoverHeight - ANCHOR_GAP);
    setPopoverPos({ top, left });
  }, [anchorRef, width, fallbackHeight]);

  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    updatePopoverPosition();
    initialFocusRef?.current?.focus();

    const handleReposition = () => updatePopoverPosition();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [isOpen, updatePopoverPosition, initialFocusRef]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleOutsidePointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (popoverRef.current?.contains(target) || anchorRef.current?.contains(target))
      ) {
        return;
      }
      onClose(false);
    };
    document.addEventListener("pointerdown", handleOutsidePointerDown);
    return () => document.removeEventListener("pointerdown", handleOutsidePointerDown);
  }, [isOpen, onClose, anchorRef]);

  const handlePopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    if (event.key === "Tab" && popoverRef.current) {
      const focusables = Array.from(
        popoverRef.current.querySelectorAll<HTMLElement>(
          'input:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  if (!isOpen || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={popoverRef}
      id={id}
      role="dialog"
      aria-labelledby={ariaLabelledBy}
      aria-label={ariaLabelledBy ? undefined : ariaLabel}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={handlePopoverKeyDown}
      style={{
        position: "fixed",
        top: `${popoverPos.top}px`,
        left: `${popoverPos.left}px`,
        width: `${width}px`,
      }}
      className="z-50 rounded-[7px] border border-[#3a3a42] bg-[#1c1c21] p-2.5 text-[#e4e4e7] shadow-xl"
    >
      {children}
    </div>,
    document.body,
  );
}
