import { retryDelayMs } from "./feed-state.js";

// Retain a short, bounded set of operator deadlines across closing and
// reopening tiles. No camera address or permission is written to storage.
const deadlines = new Map();

/** @param {{sn:number|string, cc:number, programDateTime?:number|null}} fragment */
function segmentKey({ sn, cc, programDateTime }) {
  if (typeof sn === "number")
    return Number.isFinite(programDateTime) ? String(programDateTime) : `${cc}/${sn}`;
}

// An encoder can restart in place and reuse segment numbers. HLS.js may
// then wait for the old numbers instead of requesting the new footage.
// Require two advancing, explicitly dated updates from the same rendition.
// A cached response, variant change or inferred clock cannot prove a reset.
export function datedPlaylistRestart() {
  /** @type {{level:number, sn:number, time:number} | undefined} */
  let latest;
  /** @type {{sn:number, time:number} | undefined} */
  let reset;
  /** @param {number} level @param {import("hls.js").LevelDetails} details */
  return (level, details) => {
    const first = details.fragments[0];
    const last = details.fragments.at(-1);
    const start = Date.parse(first?.rawProgramDateTime ?? "");
    const time = Date.parse(last?.rawProgramDateTime ?? "");
    const sn = last?.sn;
    if (!details.live || details.partTarget || first?.gap || last?.gap ||
        typeof sn !== "number" || !Number.isSafeInteger(sn) || sn < 0 ||
        !Number.isFinite(start) || !Number.isFinite(time) || time < start || time > Date.now() + 120_000) {
      latest = reset = undefined;
      return false;
    }
    if (latest?.level !== level || (sn >= latest.sn && time >= latest.time)) {
      latest = { level, sn, time };
      reset = undefined;
      return false;
    }
    if (sn >= latest.sn || start <= latest.time) {
      reset = undefined;
      return false;
    }
    const advancing = reset !== undefined && sn > reset.sn && time > reset.time;
    if (advancing) {
      latest = { level, sn, time };
      reset = undefined;
      return true;
    }
    reset = { sn, time };
    return false;
  };
}

// Remember only fragment numbers or program times. An HLS reconnect can
// play the same few seconds again while a frozen playlist still says live.
// Keep the comparison per player and avoid holding URLs, keys or buffers.
export function recentSegments() {
  const seen = new Set();
  return {
    begin() {
      const previous = new Set(seen);
      let key;
      return {
        /** @param {{sn:number|string, cc:number, programDateTime?:number|null}} fragment */
        select(fragment) {
          key = segmentKey(fragment) ?? key;
        },
        // On a quick reconnect, the default HLS start can still be a
        // segment we just watched. Advance only within an overlapping
        // window and honour an operator's start position or hold-back.
        /** @param {import("hls.js").LevelDetails} details
         *  @param {number} start @param {Set<number>} failed */
        afterReplay(details, start, failed) {
          if (!previous.size || !details.live || details.partTarget || details.holdBack ||
              details.startTimeOffset != null) return;
          const clips = details.fragments;
          let last = clips.length - 1;
          while (last >= start && !previous.has(segmentKey(clips[last]))) last--;
          if (last < start) return;
          for (let index = last + 1; index < clips.length; index++) {
            const clip = clips[index];
            if (!clip.gap && typeof clip.sn === "number" && !failed.has(clip.sn) &&
                Number.isFinite(clip.start) && clip.duration > 0) return clip;
          }
        },
        // Called only after actual frame and media clock progression.
        progressed() {
          if (key === undefined) return !previous.size;
          if (previous.has(key)) return false;
          if (!seen.has(key)) {
            if (seen.size >= 16) seen.delete(seen.values().next().value);
            seen.add(key);
          }
          return true;
        },
      };
    },
  };
}

// Some cameras expose just three whole segments. Starting three segments
// back puts the first picture at the instant of expiry. Leave one complete
// segment in reserve, respecting any explicit operator timing instead.
/** @param {import("hls.js").LevelDetails} details */
export function shortLiveWindow(details) {
  const clips = details.fragments;
  const target = details.targetduration;
  if (!details.live || clips.length !== 3 || details.partTarget || details.holdBack ||
      details.startTimeOffset != null || !Number.isFinite(target) || target <= 0 ||
      !clips.every(clip => !clip.gap && Number.isFinite(clip.duration) &&
        clip.duration > 0 && Number.isFinite(clip.start))) return false;
  // TARGETDURATION is an upper bound. CHART sometimes advertises 7–9 s
  // for three 4–6 s segments. Keep enough for a full playlist reload
  // and at least 1½ of the longest observed segment in that case.
  const remaining = clips[1].duration + clips[2].duration;
  return remaining >= 1.5 * target ||
    (remaining > target && clips.every(clip => remaining >= 1.5 * clip.duration));
}

// After a long pause MSE can contain both the old footage and a disjoint
// range from a new playlist. Never seek into a gap or to the end of a range.
/** @param {TimeRanges} ranges @param {number} start @param {number | null} sync */
export function bufferedLiveTarget(ranges, start, sync) {
  if (!Number.isFinite(start)) return;
  for (let i = ranges.length - 1; i >= 0; i--) {
    const from = Math.max(start, ranges.start(i));
    const end = ranges.end(i);
    if (end - from < 0.5) continue;
    const target = typeof sync === "number" && Number.isFinite(sync) ? sync : end - 2;
    return Math.max(from + 0.05, Math.min(target, end - 0.25));
  }
}

// A seek can clear a frozen decoder without asking for another playlist.
// Require the operator's normal live position, an uninterrupted section of
// media and a full second in reserve. A stale window is not a live edge.
/** @param {TimeRanges} ranges @param {number} time @param {number} start
 *  @param {number | null} sync */
export function bufferedRecoveryTarget(ranges, time, start, sync) {
  if (typeof sync !== "number" || !Number.isFinite(sync) || !Number.isFinite(start) ||
      !Number.isFinite(time) || time < start || sync < time + 1) return;
  for (let i = ranges.length - 1; i >= 0; i--) {
    if (ranges.start(i) > time) continue;
    const end = ranges.end(i);
    if (end - time >= 3) return Math.min(sync, end - 1);
    return;
  }
}

/** @param {TimeRanges} ranges @param {number} time */
export function liveBufferExhausted(ranges, time) {
  return !ranges.length || ranges.end(ranges.length - 1) <= time + 0.25;
}

// Give the normal HLS gap controller at least one segment to catch up.
// Only use the earlier retry when the player has no more video to show.
/** @param {TimeRanges} ranges @param {number} time @param {number} targetSeconds */
export function exhaustedStreamDelay(ranges, time, targetSeconds) {
  if (!liveBufferExhausted(ranges, time)) return 20000;
  if (!Number.isFinite(targetSeconds) || targetSeconds <= 0) return 20000;
  return Math.min(20000, Math.max(8000, (targetSeconds + 1) * 1000));
}

// Deadlines are local to this page. A device clock correction must not
// clear an operator cooldown, postpone a retry or exhaust the retry budget.
export function streamDeadline(url, now = performance.now()) {
  for (const [key, until] of deadlines) if (until <= now) deadlines.delete(key);
  return deadlines.get(url) ?? 0;
}

// Shared by photo and video requests. Key by the original address, before
// adding any refresh parameters. A second tile must not shorten the wait.
/** @param {string} url @param {number} code @param {string | null} header */
export function operatorDeadline(url, code, header, now = performance.now(), wallTime = Date.now()) {
  if (code !== 429 && code !== 503) return 0;
  const delay = retryDelayMs(header, wallTime) || (code === 429 ? 60_000 : 0);
  if (!delay) return 0;
  const until = Math.max(streamDeadline(url, now), now + delay);
  if (!deadlines.has(url) && deadlines.size >= 128) deadlines.delete(deadlines.keys().next().value);
  deadlines.set(url, until);
  return until;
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
 * @param {number} [now] Elapsed milliseconds in this page.
 * @param {number} [wallTime] Used only to interpret an absolute Retry-After date.
 */
export function streamRetry(url, error, session, now = performance.now(), wallTime = Date.now()) {
  const code = error.response?.code || error.networkDetails?.status || 0;
  if (code === 429 || code === 503) {
    const until = operatorDeadline(url, code, exposedHeader(error.networkDetails), now, wallTime);
    if (until) return { until, operator:true, auto:session.attempts < 2 };
  }
  // Allow the decoder to recover ordinary nonfatal errors. Only a stream
  // that previously proved live gets further attempts after a network loss.
  if (!error.fatal ||
      (code && code !== 408 && (code < 500 || code > 599))) return;
  return interruptedLiveRetry(session, now);
}

/** Shared by native and MediaSource after a verified live stream stops.
 * @param {{live:boolean, attempts:number}} session */
export function interruptedLiveRetry(session, now = performance.now()) {
  if (!session.live || session.attempts >= 2) return;
  return { until:now + (session.attempts ? 60_000 : 15_000), operator:false, auto:true };
}
