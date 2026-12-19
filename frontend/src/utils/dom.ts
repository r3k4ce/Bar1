const INTERACTIVE_TARGET_SELECTOR = [
  "button",
  "a[href]",
  "summary",
  '[role="button"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="combobox"]',
  '[role="slider"]',
].join(", ");

function getTargetElement(target: EventTarget | null): Element | null {
  if (!target) {
    return null;
  }
  if (typeof (target as Element).closest === "function") {
    return target as Element;
  }
  const parent = (target as Node).parentElement;
  if (parent && typeof parent.closest === "function") {
    return parent;
  }
  return null;
}

/** Return true when keyboard events originate inside form fields, editable nodes, or dialogs. */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  const element = getTargetElement(target) as HTMLElement | null;
  if (!element) {
    return false;
  }
  const tag = element.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || element.isContentEditable) {
    return true;
  }
  return (
    typeof element.closest === "function" && Boolean(element.closest('dialog, [role="dialog"]'))
  );
}

/** Return true when keyboard events originate inside native or ARIA interactive controls. */
export function isInteractiveEventTarget(target: EventTarget | null): boolean {
  const element = getTargetElement(target);
  if (!element) {
    return false;
  }
  return Boolean(element.closest(INTERACTIVE_TARGET_SELECTOR));
}

