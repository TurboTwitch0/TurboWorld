/**
 * Sample the browser's displayed-frame counter. On browsers without usable
 * quality statistics, request one compositor reading per poll. No animation
 * loop, canvas copies or access to the contents of an external player.
 * @param {HTMLVideoElement} video
 */
export function videoFrames(video) {
  let pending;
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
        try {
          const q = video.getVideoPlaybackQuality?.();
          if (Number.isInteger(q?.totalVideoFrames) && q.totalVideoFrames >= 0 &&
              Number.isInteger(q.droppedVideoFrames) && q.droppedVideoFrames >= 0 &&
              q.droppedVideoFrames <= q.totalVideoFrames)
            return q.totalVideoFrames - q.droppedVideoFrames;
        } catch {
          // Some media backends expose the method but do not implement it.
        }
        if (typeof video.requestVideoFrameCallback !== "function") return;
        callbacks = true;
      }
      if (pending === undefined) {
        pending = video.requestVideoFrameCallback((_now, metadata) => {
          pending = undefined;
          if (!disposed && Number.isInteger(metadata.presentedFrames))
            presented = metadata.presentedFrames;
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
