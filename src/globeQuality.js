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
