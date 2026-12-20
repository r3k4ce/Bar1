import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { useFocusReturn } from "./useFocusReturn";

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  className?: string;
  /**
   * Set when activating this item opens a modal dialog or moves focus elsewhere,
   * preventing the menu from pulling focus back to the trigger button.
   */
  opensDialog?: boolean;
  onSelect: () => void;
}

export interface ActionMenuProps {
  /** Accessible label for the trigger button. */
  triggerLabel: string;
  /** Accessible label for the popup menu container. */
  menuLabel: string;
  /** Optional tooltip title for the trigger button. */
  triggerTitle?: string;
  /** Content rendered inside the trigger button. */
  triggerContent: ReactNode;
  /** Menu items rendered in order inside the menu. */
  items: readonly ActionMenuItem[];
  /** Optional classes applied to the outer positioning wrapper. */
  wrapperClassName?: string;
  /** Classes applied to the trigger button, or a function receiving `isOpen`. */
  triggerClassName?: string | ((isOpen: boolean) => string);
  /** Optional classes applied to the menu popup container. */
  menuClassName?: string;
}

function findEnabledIndex(
  items: readonly ActionMenuItem[],
  startIndex: number,
  direction: 1 | -1,
): number {
  const count = items.length;
  if (count === 0) {
    return -1;
  }
  for (let offset = 0; offset < count; offset += 1) {
    const candidate = (startIndex + direction * offset + count) % count;
    if (!items[candidate]?.disabled) {
      return candidate;
    }
  }
  return -1;
}

/**
 * Accessible WAI-ARIA Menu Button primitive (WCAG 2.2 SC 4.1.2 / Technique G10).
 * Manages initial item focus, roving `tabIndex` with ArrowUp/ArrowDown/Home/End,
 * disabled-item skipping, Escape/Tab/outside-click dismissal, and trigger focus return.
 */
export function ActionMenu({
  triggerLabel,
  menuLabel,
  triggerTitle,
  triggerContent,
  items,
  wrapperClassName = "",
  triggerClassName = "",
  menuClassName = "absolute right-0 top-full z-40 mt-1 min-w-[172px] rounded-[6px] border border-[#34343a] bg-[#1a1a1f] p-1 shadow-xl",
}: ActionMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const openEdgeRef = useRef<"first" | "last">("first");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const itemsRef = useRef(items);
  const menuId = useId();

  useLayoutEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const { requestFocusReturn, suppressFocusReturn } = useFocusReturn({
    active: isOpen,
    target: triggerRef,
  });

  const openMenu = useCallback((edge: "first" | "last" = "first") => {
    openEdgeRef.current = edge;
    const currentItems = itemsRef.current;
    const initialIndex =
      edge === "last"
        ? findEnabledIndex(currentItems, currentItems.length - 1, -1)
        : findEnabledIndex(currentItems, 0, 1);
    setActiveIndex(initialIndex);
    setIsOpen(true);
  }, []);

  const closeMenu = useCallback(
    (restoreFocus: boolean) => {
      if (restoreFocus) {
        requestFocusReturn();
      } else {
        suppressFocusReturn();
      }
      setIsOpen(false);
    },
    [requestFocusReturn, suppressFocusReturn],
  );

  // Move focus to the initial enabled menu item when the menu opens.
  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    const currentItems = itemsRef.current;
    const targetIndex =
      openEdgeRef.current === "last"
        ? findEnabledIndex(currentItems, currentItems.length - 1, -1)
        : findEnabledIndex(currentItems, 0, 1);
    if (targetIndex >= 0) {
      itemRefs.current[targetIndex]?.focus();
    }
  }, [isOpen]);

  // Dismiss on outside pointer click or document-level Escape.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        closeMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu(true);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, closeMenu]);

  const focusItemAt = useCallback((index: number) => {
    if (index < 0) {
      return;
    }
    setActiveIndex(index);
    itemRefs.current[index]?.focus();
  }, []);

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openMenu("first");
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      openMenu("last");
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const start = activeIndex >= 0 ? (activeIndex + 1) % items.length : 0;
      focusItemAt(findEnabledIndex(items, start, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const start =
        activeIndex >= 0 ? (activeIndex - 1 + items.length) % items.length : items.length - 1;
      focusItemAt(findEnabledIndex(items, start, -1));
    } else if (event.key === "Home") {
      event.preventDefault();
      focusItemAt(findEnabledIndex(items, 0, 1));
    } else if (event.key === "End") {
      event.preventDefault();
      focusItemAt(findEnabledIndex(items, items.length - 1, -1));
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  };

  const resolvedTriggerClassName =
    typeof triggerClassName === "function" ? triggerClassName(isOpen) : triggerClassName;

  const firstEnabledIndex = findEnabledIndex(items, 0, 1);
  const effectiveActiveIndex =
    activeIndex >= 0 && !items[activeIndex]?.disabled ? activeIndex : firstEnabledIndex;

  return (
    <div ref={containerRef} className={`relative ${wrapperClassName}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        title={triggerTitle}
        onClick={() => {
          if (isOpen) {
            closeMenu(true);
          } else {
            openMenu("first");
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={resolvedTriggerClassName}
      >
        {triggerContent}
      </button>
      {isOpen && (
        <div
          id={menuId}
          role="menu"
          aria-label={menuLabel}
          onKeyDown={handleMenuKeyDown}
          className={menuClassName}
        >
          {items.map((item, index) => (
            <button
              key={item.id}
              ref={(element) => {
                itemRefs.current[index] = element;
              }}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              tabIndex={!item.disabled && index === effectiveActiveIndex ? 0 : -1}
              title={item.title}
              onFocus={() => setActiveIndex(index)}
              onClick={() => {
                if (item.disabled) {
                  return;
                }
                if (item.opensDialog) {
                  closeMenu(false);
                } else {
                  setIsOpen(false);
                }
                item.onSelect();
              }}
              className={
                item.className ??
                "flex w-full items-center gap-2 whitespace-nowrap rounded-[4px] px-2.5 py-1.5 text-left text-[11px] font-medium text-[#d4d4d8] transition hover:bg-[#2a2a32] hover:text-[#f4f4f5] focus-visible:bg-[#2a2a32] focus-visible:text-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-40"
              }
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
