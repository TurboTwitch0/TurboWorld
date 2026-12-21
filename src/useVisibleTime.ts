import { useEffect, useState } from "react";

type Listener = (now: number) => void;
const listeners = new Set<Listener>();
let timer: number | undefined;

// All freshness labels tick together. Background pages need no clock renders.
function tick() {
  const now = Date.now();
  for (const listener of listeners) listener(now);
}
function schedule() {
  window.clearInterval(timer);
  timer = undefined;
  if (document.hidden || !listeners.size) return;
  tick();
  timer = window.setInterval(tick, 1000);
}

export function subscribeVisibleTime(listener: Listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", schedule);
    schedule();
  } else if (!document.hidden) listener(Date.now());
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      document.removeEventListener("visibilitychange", schedule);
      window.clearInterval(timer);
      timer = undefined;
    }
  };
}

export function useVisibleTime(active = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (active) return subscribeVisibleTime(setNow);
  }, [active]);
  return now;
}
