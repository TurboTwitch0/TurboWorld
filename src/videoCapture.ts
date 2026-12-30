import { captureRateLimit, displayedFrames } from "./videoFrames.js";

type CaptureVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};
export const directVideoCapture = typeof HTMLVideoElement !== "undefined" &&
  (typeof (HTMLVideoElement.prototype as CaptureVideo).captureStream === "function" ||
   typeof (HTMLVideoElement.prototype as CaptureVideo).mozCaptureStream === "function");
export const cameraRecordingAvailable = typeof MediaRecorder !== "undefined" &&
  (directVideoCapture || typeof HTMLCanvasElement.prototype.captureStream === "function");

/** Finish accepting content at Stop, then drain queued WebM frames. */
export function finishVideoCapture(recorder: MediaRecorder, canvasStopped: boolean) {
  if (recorder.state !== "recording") return;
  if (document.hidden || !recorder.mimeType.startsWith("video/webm")) {
    recorder.stop();
    return;
  }
  // Direct tracks may keep supplying video and sound. Canvas capture has
  // no audio and stops drawing synchronously. Its last real frames can
  // reach the track hundreds of ms later. Pausing discards those frames.
  if (!canvasStopped) {
    try {
      recorder.pause();
    } catch {
      recorder.stop();
      return;
    }
  }
  // An overloaded encoder can still be delivering video after Stop.
  // Let it finish queued frames while bytes are arriving. Empty chunks
  // cannot prolong the wait. A stuck recorder still has a hard deadline.
  const endedAt = performance.now();
  let lastBytes = endedAt;
  const timer = window.setInterval(drain, 300);
  const timeout = window.setTimeout(finish, 3300);
  function progress(event: BlobEvent) {
    if (event.data.size) lastBytes = performance.now();
  }
  function drain() {
    if (recorder.state === "inactive") return cleanup();
    const now = performance.now();
    if (now - endedAt >= 1200 && now - lastBytes >= 800) return finish();
    try {
      recorder.requestData();
    } catch {
      // Some implementations reject requestData while paused. Allow the
      // in-flight frames the same initial grace period in those browsers.
      if (now - endedAt >= 1200) finish();
    }
  }
  function cleanup() {
    window.clearInterval(timer);
    window.clearTimeout(timeout);
    recorder.removeEventListener("dataavailable", progress);
    document.removeEventListener("visibilitychange", finish);
    recorder.removeEventListener("stop", cleanup);
  }
  function finish() {
    cleanup();
    if (recorder.state !== "inactive") recorder.stop();
  }
  recorder.addEventListener("stop", cleanup, { once:true });
  recorder.addEventListener("dataavailable", progress);
  document.addEventListener("visibilitychange", finish);
  drain();
}

/** Prefer the original media tracks. On WebKit builds with canvas capture but
 * no video capture, copy decoded frames only from an origin-clean source. */
export function captureVideo(video: CaptureVideo) {
  const capture = video.captureStream || video.mozCaptureStream;
  if (capture) {
    const stream = capture.call(video);
    const track = stream.getVideoTracks()[0];
    if (track?.applyConstraints) {
      try {
        const limit = captureRateLimit(track.getSettings(), navigator.hardwareConcurrency,
          video.getVideoPlaybackQuality?.());
        if (limit) void track.applyConstraints({ frameRate: { max: limit } }).catch(() => {});
      } catch {
        // Optional capture constraints must never prevent recording.
      }
    }
    return { stream, dispose: () => stream.getTracks().forEach(track => track.stop()) };
  }
  if (!video.videoWidth || !video.videoHeight)
    throw new Error("Wait for the first picture before recording.");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", {alpha:false});
  if (!context) throw new Error("Video capture is unavailable in this browser.");
  const scale = Math.min(1,1920 / video.videoWidth,1080 / video.videoHeight);
  canvas.width = Math.max(2,2 * Math.floor(video.videoWidth * scale / 2));
  canvas.height = Math.max(2,2 * Math.floor(video.videoHeight * scale / 2));
  const paint = () => context.drawImage(video, 0, 0, canvas.width, canvas.height);
  paint();
  // captureStream throws for cross-origin media that disallows canvas access.
  const stream = canvas.captureStream(24);
  let stopped = false, handle = 0, last = -Infinity;
  const nativeFrames = typeof video.requestVideoFrameCallback === "function";
  let check: number | undefined;
  let copied: number | undefined;
  function playable() {
    return video.readyState >= 2 && !video.paused && !video.ended && !video.seeking;
  }
  function draw(now: number) {
    if (stopped) return;
    if (playable() && now - last >= 1000 / 24) {
      paint();
      copied = nativeFrames ? displayedFrames(video) : undefined;
      last = now;
    }
    handle = nativeFrames ? video.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
  }
  // A busy compositor may defer callbacks for seconds while the underlying
  // video keeps advancing. Copy only when the player has actually displayed
  // a newer frame. Neither elapsed time nor a moving audio clock suffices.
  function catchUp() {
    const now = performance.now();
    if (stopped || now - last < 160 || !playable()) return;
    const count = displayedFrames(video);
    if (count === undefined || copied === undefined || count <= copied) return;
    paint();
    copied = count;
    last = now;
  }
  // Stop copying immediately, but keep the track alive until MediaRecorder
  // has finished writing the actual frames queued before the user hit Stop.
  function stopDrawing() {
    if (stopped) return;
    stopped = true;
    window.clearInterval(check);
    if (nativeFrames) video.cancelVideoFrameCallback(handle);
    else cancelAnimationFrame(handle);
  }
  return {
    stream,
    startDrawing() {
      if (nativeFrames && typeof video.getVideoPlaybackQuality === "function")
        check = window.setInterval(catchUp, 160);
      draw(performance.now());
    },
    stopDrawing,
    dispose() {
      stopDrawing();
      stream.getTracks().forEach(track => track.stop());
      canvas.width = canvas.height = 0;
    }
  };
}
