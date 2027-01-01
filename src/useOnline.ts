import { useSyncExternalStore } from "react";

// A positive signal permits a request. Only the response can make it live.
export function isOnline() {
  return navigator.onLine !== false;
}

// During navigation and back/forward cache transitions, pagehide can
// precede a final "visible" event. Remember it across view changes and
// network reconnects. Only pageshow reactivates the departing document.
let away = false;
export function pollingSuspended() {
  return away || document.hidden;
}

const subscribers = new Set<(event: Event) => void>();
let resumeVersion = 0;
function notify(event: Event) {
  if (event.type === "pagehide") away = true;
  if (event.type === "pageshow") away = false;
  if (!pollingSuspended() && (event.type === "visibilitychange" || event.type === "pageshow"))
    resumeVersion++;
  subscribers.forEach(subscription => subscription(event));
}

export function watchFeedVisibility(update: () => void) {
  return subscribe(event => {
    if (event.type === "visibilitychange" || event.type === "pagehide" || event.type === "pageshow")
      update();
  });
}

function subscribe(update: (event: Event) => void) {
  subscribers.add(update);
  if (subscribers.size === 1) {
    window.addEventListener("online", notify);
    window.addEventListener("offline", notify);
    window.addEventListener("pageshow", notify);
    window.addEventListener("pagehide", notify);
    document.addEventListener("visibilitychange", notify);
  }
  return () => {
    subscribers.delete(update);
    if (!subscribers.size) {
      window.removeEventListener("online", notify);
      window.removeEventListener("offline", notify);
      window.removeEventListener("pageshow", notify);
      window.removeEventListener("pagehide", notify);
      away = false;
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
