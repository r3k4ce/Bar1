/** Return true when keyboard events originate inside form fields, editable nodes, or dialogs. */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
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
