import { useSyncExternalStore } from "react";

// A positive signal permits a request. Only the response can make it live.
export function isOnline() {
  return navigator.onLine !== false;
}

const subscribers = new Set<() => void>();
let resumeVersion = 0;
function notify(event: Event) {
  if (!document.hidden && (event.type === "visibilitychange" || event.type === "pageshow"))
    resumeVersion++;
  subscribers.forEach(subscription => subscription());
}

function subscribe(update: () => void) {
  subscribers.add(update);
  if (subscribers.size === 1) {
    window.addEventListener("online", notify);
    window.addEventListener("offline", notify);
    window.addEventListener("pageshow", notify);
    document.addEventListener("visibilitychange", notify);
  }
  return () => {
    subscribers.delete(update);
    if (!subscribers.size) {
      window.removeEventListener("online", notify);
      window.removeEventListener("offline", notify);
      window.removeEventListener("pageshow", notify);
      document.removeEventListener("visibilitychange", notify);
    }
  };
}

export function useOnline() {
  return useSyncExternalStore(subscribe, isOnline);
}

// On a busy map React can defer normal state updates past the first paint
// after a long sleep. Recheck report ages synchronously on that boundary,
// independently of when a replacement request starts or finishes.
function readResumeVersion() {
  return resumeVersion;
}

export function useResumeVersion() {
  return useSyncExternalStore(subscribe, readResumeVersion);
}
