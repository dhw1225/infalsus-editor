import { useLayoutEffect, type RefObject } from "react";

// Native modal dialogs and narrow-screen drawers both own keyboard input.
// The pointer guards are supplied by showModal() or the inert workspace.
export function editorShortcutsBlocked(event: KeyboardEvent): boolean {
  return event.defaultPrevented || event.isComposing
    || document.querySelector('[aria-modal="true"], .ui-popover, [data-resizing]') !== null;
}

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    const cycle = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, a[href], summary, [tabindex]',
      )).filter((item) => item.tabIndex >= 0 && !item.matches(":disabled") && item.getClientRects().length);
      if (!items.length) {
        event.preventDefault();
        root.focus({ preventScroll: true });
        return;
      }
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (index === -1 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
        event.preventDefault();
        items[event.shiftKey ? items.length - 1 : 0].focus();
      }
    };
    root.addEventListener("keydown", cycle);
    return () => root.removeEventListener("keydown", cycle);
  }, [active, ref]);
}
