import { retryDelayMs } from "./feed-state.js";

// Retain a short, bounded set of operator deadlines across closing and
// reopening tiles. No camera address or permission is written to storage.
const deadlines = new Map();

export function streamDeadline(url, now = Date.now()) {
  for (const [key, until] of deadlines) if (until <= now) deadlines.delete(key);
  return deadlines.get(url) ?? 0;
}

function exposedHeader(details) {
  try {
    // A cross-origin XHR can omit Retry-After. Read only exposed headers.
    const headers = details?.getAllResponseHeaders?.();
    return headers?.match(/^retry-after:[ \t]*([^\r\n]+)/im)?.[1] ??
      details?.headers?.get?.("Retry-After") ?? null;
  } catch { return null; }
}

/** Read HLS.js transport evidence, including nonfatal playlist errors.
 * @param {string} url
 * @param {{response?: {code?:number}, networkDetails?: any, fatal:boolean}} error
 * @param {{live:boolean, attempts:number}} session
 * @param {number} [now]
 */
export function streamRetry(url, error, session, now = Date.now()) {
  const code = error.response?.code || error.networkDetails?.status || 0;
  const delay = (code === 429 || code === 503)
    ? retryDelayMs(exposedHeader(error.networkDetails), now) || (code === 429 ? 60_000 : 0)
    : 0;
  if (delay) {
    const until = Math.max(streamDeadline(url, now), now + delay);
    if (!deadlines.has(url) && deadlines.size >= 128) deadlines.delete(deadlines.keys().next().value);
    deadlines.set(url, until);
    return { until, operator:true, auto:session.attempts < 2 };
  }
  // Allow the decoder to recover ordinary nonfatal errors. Only a stream
  // that previously proved live gets further attempts after a network loss.
  if (!error.fatal || !session.live || session.attempts >= 2 ||
      (code && code !== 408 && (code < 500 || code > 599))) return;
  return { until:now + (session.attempts ? 60_000 : 15_000), operator:false, auto:true };
}
