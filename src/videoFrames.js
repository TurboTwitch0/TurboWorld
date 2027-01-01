// Limit the captured copy when a device has little encoding headroom. A
// frame rate ceiling leaves the source, audio track and pixel size intact.
/** @param {MediaTrackSettings} settings
 *  @param {number} cores
 *  @param {Pick<VideoPlaybackQuality,"totalVideoFrames"|"droppedVideoFrames">} [quality] */
export function captureRateLimit(settings, cores, quality) {
  const { width, height, frameRate } = settings;
  if (!width || !height || !frameRate || width * height < 1280 * 720) return;
  const underLoad = quality && quality.totalVideoFrames >= 20 &&
    quality.droppedVideoFrames <= quality.totalVideoFrames &&
    quality.droppedVideoFrames > quality.totalVideoFrames * 0.1;
  const fewCores = Number.isInteger(cores) && cores > 0 && cores <= 4;
  if (!underLoad && !fewCores) return;
  const limit = (fewCores && cores <= 2) || underLoad ? 20 : 24;
  return frameRate > limit ? limit : undefined;
}

/** Return a physical frame count when the browser exposes usable statistics.
 * @param {HTMLVideoElement} video */
export function displayedFrames(video) {
  try {
    const q = video.getVideoPlaybackQuality?.();
    if (Number.isInteger(q?.totalVideoFrames) && q.totalVideoFrames >= 0 &&
        Number.isInteger(q.droppedVideoFrames) && q.droppedVideoFrames >= 0 &&
        q.droppedVideoFrames <= q.totalVideoFrames)
      return q.totalVideoFrames - q.droppedVideoFrames;
  } catch {
    // Some media backends expose the method but do not implement it.
  }
}

/**
 * Sample the browser's displayed-frame counter. On browsers without usable
 * quality statistics, request one compositor reading per poll. No animation
 * loop, canvas copies or access to the contents of an external player.
 * @param {HTMLVideoElement} video
 * @param {() => void} [onPresent] Called only when a compositor sample advances.
 */
export function videoFrames(video, onPresent) {
  let pending;
  let displayed = 0;
  let lastChange;
  let presented = 0;
  let callbacks = false;
  let disposed = false;
  return {
    get method() {
      return callbacks ? "requestVideoFrameCallback" : "getVideoPlaybackQuality";
    },
    read() {
      if (disposed) return;
      if (!callbacks) {
        const count = displayedFrames(video);
        if (count !== undefined) {
          // Some WebKit decoders reset statistics during a rendition
          // change. A rebound from that lower count is not proof that a
          // new picture was presented. Ask the compositor from now on.
          // A backend can also return valid but frozen statistics while
          // it decodes. Media time only tells us when to switch methods.
          // The next frame must still come from the compositor.
          const time = video.currentTime;
          if (count !== displayed || lastChange === undefined || time < lastChange ||
              video.paused || video.seeking) lastChange = time;
          const stuck = time - lastChange >= 1.5 && typeof video.requestVideoFrameCallback === "function";
          if (count >= displayed && !stuck) {
            displayed = count;
            return count;
          }
        }
        if (typeof video.requestVideoFrameCallback !== "function") return;
        callbacks = true;
      }
      if (pending === undefined) {
        pending = video.requestVideoFrameCallback((_now, metadata) => {
          try {
            const count = metadata.presentedFrames;
            if (disposed || !Number.isInteger(count) || count < 0) return;
            const advanced = count > presented;
            presented = count;
            // Keep pending set until the reader returns. A synchronous read
            // inside onPresent must never subscribe to every video frame.
            if (advanced) onPresent?.();
          } finally {
            pending = undefined;
          }
        });
      }
      return presented;
    },
    dispose() {
      disposed = true;
      if (pending !== undefined) video.cancelVideoFrameCallback?.(pending);
      pending = undefined;
    },
  };
}
