import { isOnline } from "./useOnline";

// One retry per interrupted layer per network return. A tile request can
// report its failure shortly after the browser dispatches "online".
export function recoverGlobeLayer(reload: () => void) {
  let failed = false;
  let queued = false;
  let visible = true;
  let until = -Infinity;
  let timer: number | undefined;

  function canRetry() {
    return queued && visible && !document.hidden && isOnline();
  }
  function schedule() {
    if (timer !== undefined || !canRetry()) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      if (canRetry()) reload();
    }, 350);
  }
  function online() {
    until = performance.now() + 5000;
    queued = failed;
    schedule();
  }
  function reset() {
    window.clearTimeout(timer);
    timer = undefined;
    queued = failed = false;
    until = -Infinity;
  }
  window.addEventListener("online", online);
  document.addEventListener("visibilitychange", schedule);
  return {
    reset,
    interrupted() {
      failed = true;
      if (performance.now() < until) queued = true;
      schedule();
    },
    setVisible(value: boolean) {
      visible = value;
      schedule();
    },
    dispose() {
      reset();
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", schedule);
    },
  };
}
