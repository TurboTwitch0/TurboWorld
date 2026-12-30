/**
 * Renderer strings are hints, never proof that the device is physical.
 * Browsers can return the same generic value for very different backends.
 * @param {unknown} value
 * @returns {"software" | "hardware" | "unidentified"}
 */
export function rendererKind(value) {
  if (typeof value !== "string") return "unidentified";
  if (/swiftshader|llvmpipe|softpipe|lavapipe|software|microsoft basic render|\bwarp\b|swrast/i.test(value))
    return "software";
  if (/\b(nvidia|geforce|quadro|radeon|adreno|mali|powervr|apple [am]\d+|intel.*(?:graphics|iris|arc|uhd|hd\b))/i.test(value))
    return "hardware";
  return "unidentified";
}

/** @param {WebGLRenderingContext | WebGL2RenderingContext | null} gl */
export function rendererInfo(gl) {
  let name = "";
  try {
    if (gl) {
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      const value = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      if (typeof value === "string") name = value.trim();
    }
  } catch {
    // A privacy setting can block the query. Keep the map usable.
  }
  return { name, kind: rendererKind(name) };
}

/** Only distinct, rendered map positions count. Static or instant jumps
 * cannot establish a motion rate. @param {number[]} times */
export function frameTiming(times) {
  const intervals = times.slice(1).map((t, i) => t - times[i]);
  const elapsed = times.at(-1) - times[0];
  if (times.length < 3 || elapsed < 1000 ||
      intervals.some(ms => !Number.isFinite(ms) || ms <= 0)) return null;
  intervals.sort((a, b) => a - b);
  return {
    samples: times.length,
    elapsedMs: Math.round(elapsed),
    fps: Math.round(intervals.length * 10000 / elapsed) / 10,
    p95Ms: Math.round(intervals[Math.ceil(intervals.length * 0.95) - 1]),
    maxGapMs: Math.round(intervals[intervals.length - 1]),
  };
}
