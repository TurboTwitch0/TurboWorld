import { useSyncExternalStore } from "react";

// A positive signal permits a request. Only the response can make it live.
export function isOnline() {
  return navigator.onLine !== false;
}

const subscribers = new Set<() => void>();
function notify() {
  subscribers.forEach(subscription => subscription());
}

function subscribe(update: () => void) {
  subscribers.add(update);
  if (subscribers.size === 1) {
    window.addEventListener("online", notify);
    window.addEventListener("offline", notify);
    window.addEventListener("pageshow", notify);
  }
  return () => {
    subscribers.delete(update);
    if (!subscribers.size) {
      window.removeEventListener("online", notify);
      window.removeEventListener("offline", notify);
      window.removeEventListener("pageshow", notify);
    }
  };
}

export function useOnline() {
  return useSyncExternalStore(subscribe, isOnline);
}
