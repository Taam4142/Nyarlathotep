/**
 * The controls inside `root` that can take the focus.
 *
 * Must skip HIDDEN ones: focusing a display:none element silently does nothing,
 * and the focus then stays outside the dialog. Computed display/visibility rather
 * than offsetParent: offsetParent is also null for position:fixed elements (a
 * false negative), and it is null for EVERYTHING under jsdom, which does no
 * layout — so the check would have been untestable as well as subtly wrong.
 */
export function focusables(root: HTMLElement | null): HTMLElement[] {
  const all =
    root?.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ) ?? [];
  return [...all].filter((el) => {
    if ((el as HTMLButtonElement).disabled) return false;
    const cs = window.getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden";
  });
}
