import { useEffect, useRef } from "react";

/** Details are non-modal. Restore a usable trigger only if focus hasn't
 * already moved to the map, a dialog or another task. Leave Escape to App. */
export function useDetailFocus(id: string) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const button = close.current;
    button?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement !== document.body &&
          !button?.closest("article")?.contains(document.activeElement)) return;
      if (trigger && trigger !== document.body && trigger.isConnected &&
          trigger.getClientRects().length && !trigger.matches("input, textarea, [disabled]")) {
        trigger.focus({ preventScroll: true });
      } else {
        const pulse = document.querySelector<HTMLElement>(".mobile-pulse-toggle");
        const fallback = pulse?.getClientRects().length ? pulse : document.querySelector<HTMLElement>(".maplibregl-canvas");
        fallback?.focus({ preventScroll: true });
      }
    };
  }, [id]);
  return close;
}
