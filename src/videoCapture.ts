type CaptureVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};
export const directVideoCapture = typeof HTMLVideoElement !== "undefined" &&
  (typeof (HTMLVideoElement.prototype as CaptureVideo).captureStream === "function" ||
   typeof (HTMLVideoElement.prototype as CaptureVideo).mozCaptureStream === "function");
export const cameraRecordingAvailable = typeof MediaRecorder !== "undefined" &&
  (directVideoCapture || typeof HTMLCanvasElement.prototype.captureStream === "function");

/** Prefer the original media tracks. On WebKit builds with canvas capture but
 * no video capture, copy decoded frames only from an origin-clean source. */
export function captureVideo(video: CaptureVideo) {
  const capture = video.captureStream || video.mozCaptureStream;
  if (capture) {
    const stream = capture.call(video);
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
