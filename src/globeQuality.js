/** Choose an aspect-preserving render density within a 4K frame and GPU limits. */
export function globePixelRatio(
  width,
  height,
  devicePixelRatio,
  quality = "4k",
  maximumDimension = Infinity,
) {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return 1;
  const nativeRatio =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
      ? devicePixelRatio
      : 1;
  const limit = maximumDimension > 0 ? maximumDimension : Infinity;
  const cap = Math.min(
    3840 / Math.max(width, height),
    2160 / Math.min(width, height),
    limit / width,
    limit / height,
  );
  if (quality === "4k") return cap;
  return Math.min(quality === "speed" ? 1 : nativeRatio, cap);
}

/**
 * A wide, stationary satellite view rarely needs to redraw the whole globe
 * between reports. Budget about a fifth of a drawing-buffer pixel of travel
 * per sample. Allow altitude clearance and at least 360 m/s even if the feed
 * has no ground speed. Keep close views and unusual camera values unrestricted.
 */
export function orbitSampleInterval(height, longEdge, fastestKnots) {
  if (!Number.isFinite(height) || height < 80_000 ||
      !Number.isFinite(longEdge) || longEdge <= 0 ||
      !Number.isFinite(fastestKnots) || fastestKnots < 0) return 0;
  const metresPerPixel = (height - 30_000) / longEdge;
  const speed = Math.max(360, fastestKnots * 1852 / 3600);
  return Math.min(250, 200 * metresPerPixel / speed);
}

/**
 * Auto preserves native detail in a settled free view. Tracking views keep the
 * lighter framebuffer because the camera advances with each aircraft report.
 * @param {"4k" | "native" | "speed" | "auto"} preference
 * @param {"orbit" | "follow" | "cockpit"} mode
 * @param {boolean} moving
 */
export function effectiveGlobeQuality(preference, mode, moving) {
  if (preference !== "auto") return preference;
  return mode === "orbit" && !moving ? "native" : "speed";
}

/**
 * WebKit can expose the same renderer name on very different devices.
 * Use Cesium's existing clock during motion or a busy tile load. Count
 * sustained intervals over 120 ms, discounting hitches and long pauses.
 */
export function motionUnderLoad() {
  let previous;
  let slow = 0;
  return (now, active) => {
    const interval = now - previous;
    previous = active ? now : undefined;
    if (!active || !(interval > 0) || interval > 3000) {
      slow = 0;
    } else {
      slow = interval > 120 ? Math.min(5, slow + 1) : Math.max(0, slow - 2);
    }
    return slow === 5;
  };
}

/**
 * A stationary globe can spend most of its startup drawing dense elevation
 * tiles. Count consecutive rendered ticks while tiles are pending. A slow
 * network alone, idle request-render mode and offscreen tabs are not load.
 */
export function adaptiveTerrainMonitor() {
  const measure = motionUnderLoad();
  let previousFrame;
  return (now, adaptive, moving, pending, frame) => {
    const drawing = pending && frame > previousFrame;
    previousFrame = adaptive ? frame : undefined;
    return measure(now, adaptive && (moving || drawing));
  };
}
