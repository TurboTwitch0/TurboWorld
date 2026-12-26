import { useSyncExternalStore } from "react";

const preference = window.matchMedia("(prefers-reduced-motion: reduce)");

function subscribe(change: () => void) {
  if (preference.addEventListener) {
    preference.addEventListener("change", change);
    return () => preference.removeEventListener("change", change);
  }
  preference.addListener(change);
  return () => preference.removeListener(change);
}

export function useReducedMotion() {
  return useSyncExternalStore(subscribe, () => preference.matches);
}
