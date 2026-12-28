import { captureRateLimit } from "./videoFrames.js";

type CaptureVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};
export const directVideoCapture = typeof HTMLVideoElement !== "undefined" &&
  (typeof (HTMLVideoElement.prototype as CaptureVideo).captureStream === "function" ||
   typeof (HTMLVideoElement.prototype as CaptureVideo).mozCaptureStream === "function");
export const cameraRecordingAvailable = typeof MediaRecorder !== "undefined" &&
  (directVideoCapture || typeof HTMLCanvasElement.prototype.captureStream === "function");

/** A busy WebM encoder can still have a second of real video queued when
 * Stop is pressed. Pausing ends capture immediately, while allowing those
 * frames to reach the muxer. Do not wait for a timer on a hidden page. */
export function finishVideoCapture(recorder: MediaRecorder) {
  if (recorder.state !== "recording") return;
  if (!directVideoCapture || document.hidden || !recorder.mimeType.startsWith("video/webm")) {
    recorder.stop();
    return;
  }
  try {
    recorder.pause();
  } catch {
    recorder.stop();
    return;
  }
  // An overloaded encoder can still be delivering video well after pause.
  // Let it finish queued frames while bytes are arriving. Empty chunks
  // cannot prolong the wait. A stuck recorder still has a hard deadline.
  const pausedAt = performance.now();
  let lastBytes = pausedAt;
  const timer = window.setInterval(drain, 300);
  const timeout = window.setTimeout(finish, 3300);
  function progress(event: BlobEvent) {
    if (event.data.size) lastBytes = performance.now();
  }
  function drain() {
    if (recorder.state === "inactive") return cleanup();
    const now = performance.now();
    if (now - pausedAt >= 1200 && now - lastBytes >= 800) return finish();
    try {
      recorder.requestData();
    } catch {
      // Some implementations reject requestData while paused. Allow the
      // in-flight frames the same initial grace period in those browsers.
      if (now - pausedAt >= 1200) finish();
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
  let stopped = false, handle = 0, last = 0;
  const nativeFrames = typeof video.requestVideoFrameCallback === "function";
  function draw(now: number) {
    if (stopped) return;
    if (video.readyState >= 2 && !video.paused && now - last >= 1000 / 24) {
      paint();
      last = now;
    }
    handle = nativeFrames ? video.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
  }
  draw(performance.now());
  return {
    stream,
    dispose() {
      stopped = true;
      if (nativeFrames) video.cancelVideoFrameCallback(handle);
      else cancelAnimationFrame(handle);
      stream.getTracks().forEach(track => track.stop());
      canvas.width = canvas.height = 0;
    }
  };
}
