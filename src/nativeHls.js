import { publishedNetwork } from "./publishedStreams.js";

/**
 * Linux WebKit can stop presenting decoded frames at the 720p to 360p
 * transition in a busy ISMAR wall. Cap this specific two-level master at
 * its 360p video track. Keep adaptive quality on the full-size player, on
 * Apple devices and on any changed or unrecognised manifest.
 * @param {import("./types").Camera} camera
 * @param {{platform:string,userAgent:string}} client
 * @param {boolean} compact
 * @param {ReadonlyArray<{width:number, height:number}>} levels
 */
export function limitIsmarTile(camera, {platform, userAgent}, compact, levels) {
  return compact && /^Linux\b/.test(platform) && /Safari\//.test(userAgent) &&
    !/iPad|iPhone|iPod|Android|CrOS|Chrome|Chromium/.test(userAgent) &&
    publishedNetwork(camera) === "ismar" && levels.length === 2 &&
    levels[0].width === 640 && levels[0].height === 360 &&
    levels[1].width === 1280 && levels[1].height === 720;
}

/**
 * On Linux without MediaSource, GStreamer can stop presenting frames when
 * the GARR master switches resolution. INGV uses 1 and 2 for video
 * (0 is audio). The video-only CNR-ISMAR playlists use 0 and 1.
 * The full master remains the fallback. Never derive a URL for custom or
 * restored data, or change default playback on Apple devices.
 * @param {import("./types").Camera} camera
 * @param {{mse:boolean, managed:boolean, platform:string, userAgent:string}} options
 * @param {boolean} compact
 */
export function nativeGarrVideo(camera, {mse, managed, platform, userAgent}, compact) {
  if (mse || managed || !/^Linux\b/.test(platform) ||
      /iPad|iPhone|iPod|Android|CrOS|Chrome|Chromium/.test(userAgent)) return;
  const network = publishedNetwork(camera);
  if (network !== "ingv" && network !== "ismar") return;
  const master = camera.details?.streamUrl;
  if (typeof master === "string" &&
      /^https:\/\/garr\.tv\/static\/streaming-playlists\/hls\/[0-9a-f-]{36}\/master\.m3u8$/.test(master))
    return garrTrack(master, network, compact);
}

/** @param {string} master @param {"ingv"|"ismar"} network @param {boolean} compact */
export function garrTrack(master, network, compact) {
  const first = network === "ingv" ? 1 : 0;
  return new URL((first + (compact ? 0 : 1)) + ".m3u8", master).href;
}

/**
 * Apple devices keep native HLS first. The Linux WebKit GStreamer player
 * can block the main thread resuming a stream after an outage or scrolling
 * a wall tile back into view. Prefer MediaSource there when available.
 * @param {{mse:boolean, managed:boolean, platform:string, userAgent:string, touchPoints:number}} options
 */
export function nativeHlsFirst({mse, managed, platform, userAgent, touchPoints}) {
  if (!mse && !managed) return true;
  if (/iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1 && /^Mac/.test(platform)))
    return true;
  if (/^Linux\b/.test(platform) && !/Android|CrOS/.test(userAgent)) return false;
  return managed || (/Safari\//.test(userAgent) && !/Chrome|Chromium|Edg|OPR/.test(userAgent));
}

/** Some native live windows expose a finite duration at the playhead. A
 * play() at that precise end implicitly seeks to zero, which can block the
 * GStreamer demuxer. Reopen a confirmed stream only when resuming it.
 * @param {Pick<HTMLVideoElement,"paused"|"duration"|"currentTime">} video
 */
export function atNativeLiveEnd(video) {
  const { paused, duration, currentTime } = video;
  return paused && Number.isFinite(duration) && duration > 0 &&
    currentTime > 0 && Math.abs(duration - currentTime) < 0.75;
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
