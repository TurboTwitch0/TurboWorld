// All eligible wall tiles share one worker. Only an origin-clean frame is
// transferred. The result is a verdict or a failure code. It never includes
// a frame, canvas or camera URL.
let pool;
let serial = 0;

function start() {
  const worker = new Worker(new URL("./chartSampler.worker.js", import.meta.url), { type: "module" });
  const pending = new Map();
  const reader = { worker, pending, users: 0 };
  worker.onmessage = ({ data }) => {
    const callback = pending.get(data?.id);
    if (!callback) return;
    pending.delete(data.id);
    callback(data.result);
  };
  worker.onerror = worker.onmessageerror = () => {
    if (pool !== reader) return;
    pool = undefined;
    worker.terminate();
    for (const resolve of pending.values()) resolve("unsupported");
    pending.clear();
  };
  return reader;
}

/** Acquire only for compact Maryland players that can actually display video. */
export function chartReader() {
  if (typeof VideoFrame !== "function" || typeof OffscreenCanvas !== "function" ||
      typeof Worker !== "function") return;
  try { pool ??= start(); } catch { return; }
  const group = pool;
  group.users++;
  let open = true;
  let id;
  return {
    request(video, callback) {
      if (!open || pool !== group || group.pending.has(id)) return false;
      let frame;
      try {
        frame = new VideoFrame(video);
        id = ++serial;
        group.pending.set(id, callback);
        group.worker.postMessage({ id, frame }, [frame]);
        return true;
      } catch (error) {
        group.pending.delete(id);
        frame?.close();
        if (error?.name === "SecurityError") throw error;
        return false;
      }
    },
    dispose() {
      if (!open) return;
      open = false;
      group.pending.delete(id);
      if (--group.users === 0 && pool === group) {
        group.worker.terminate();
        pool = undefined;
      }
    },
  };
}
