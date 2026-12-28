/**
 * Apple devices keep native HLS first. The Linux WebKit GStreamer player
 * can stall the whole page when a playing tile repeatedly leaves and enters
 * a scrollport. Prefer MediaSource there when available.
 * @param {{compact:boolean, mse:boolean, managed:boolean, platform:string, userAgent:string, touchPoints:number}} options
 */
export function nativeHlsFirst({compact, mse, managed, platform, userAgent, touchPoints}) {
  if (!mse && !managed) return true;
  if (/iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1 && /^Mac/.test(platform)))
    return true;
  if (compact && /^Linux\b/.test(platform) && !/Android|CrOS/.test(userAgent)) return false;
  return managed || (/Safari\//.test(userAgent) && !/Chrome|Chromium|Edg|OPR/.test(userAgent));
}

/**
 * Call only after both playback time and decoded frames have advanced.
 * Keep one detector per source and playback attempt.
 * @param {boolean} verifiedContinuous
 */
export function nativeLiveWindow(verifiedContinuous) {
  let firstStart;
  let previousEnd;
  let previousDuration;
  let initialEdge;
  let advances = 0;

  /** @param {HTMLVideoElement} video */
  return (video) => {
    const { duration, currentTime, seekable } = video;
    if (duration === Infinity) return true;
    if (seekable.length) {
      const start = seekable.start(0);
      firstStart ??= start;
      if (start > firstStart + 0.5) return true;
    }

    // WPE can report a finite duration that follows playback, with the
    // start pinned to zero. Require repeated growth of BOTH end points
    // at the playing edge of a previously verified continuous source.
    // A fixed clip, a growing download buffer or a single seek won't do.
    const end = seekable.length ? seekable.end(seekable.length - 1) : NaN;
    if (!verifiedContinuous || video.seeking || !(duration > 0) || !Number.isFinite(currentTime) ||
        !Number.isFinite(end) || Math.abs(duration - currentTime) > 0.75 ||
        Math.abs(end - currentTime) > 0.75) {
      initialEdge = undefined;
      return false;
    }
    if (initialEdge === undefined || end < previousEnd || duration < previousDuration) {
      initialEdge = Math.max(end, duration, currentTime);
      advances = 0;
    } else if (duration > previousDuration && end > previousEnd) {
      advances++;
    }
    previousEnd = end;
    previousDuration = duration;
    return advances >= 3 && Math.min(end, duration, currentTime) > initialEdge + 1;
  };
}
