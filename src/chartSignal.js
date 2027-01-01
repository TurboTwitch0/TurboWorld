// CHART can stream a scrolling "No video available" graphic at the normal
// frame rate. The coloured patches move sideways, but stay in the same
// rows between two white bands. Never infer an outage from stillness,
// darkness, white snow or slow traffic.
const width = 64, height = 40;

/** @param {Uint8ClampedArray} pixels */
export function chartNotice(pixels) {
  if (pixels.length !== width * height * 4) return false;
  let top = 0, bottom = 0, white = 0, blue = 0, orange = 0, dark = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const y = Math.floor(i / (4 * width));
    if (r > 220 && g > 220 && b > 220) {
      white++;
      if (y < 7) top++;
      if (y >= 33) bottom++;
    } else if (y >= 7 && y <= 24) {
      if (b > 145 && b - r > 80 && b - g > 50) blue++;
      if (r > 170 && g >= 55 && g <= 190 && b < 85 && r - g > 40 && g - b > 30) orange++;
    } else if (y > 24 && y < 32 && r < 95 && g < 95 && b < 95) dark++;
  }
  return top >= 400 && bottom >= 400 && white >= 1550 && blue >= 115 && orange >= 85 && dark >= 12;
}

/** @param {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D} ctx
 * @param {HTMLVideoElement | VideoFrame} source */
export function readChartPicture(ctx, source) {
  try {
    ctx.drawImage(source, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    // drawImage can return without painting while the decoder is switching
    // frames. CHART video is opaque. Transparent pixels are a failed read,
    // never evidence for or against an outage. Black night scenes are valid.
    if (pixels.length !== width * height * 4) return "missing";
    for (let i = 3; i < pixels.length; i += 4) if (!pixels[i]) return "missing";
    return chartNotice(pixels);
  } finally {
    ctx.clearRect(0, 0, width, height);
  }
}

/** Call only on advancing frames of a directory-issued Maryland stream.
 * Compare two samples when the picture changes. No image is retained.
 * @param {HTMLVideoElement} player
 * @param {ReturnType<typeof import("./chartReader.js").chartReader>} [reader]
 */
export function chartSignal(player, reader) {
  let next = 0, previous, context;
  let state = "checking";
  let pending = false, expires = 0;

  function verdict(now) {
    if (now >= expires && state === "clear") return "checking";
    return state;
  }

  function update(result, now) {
    pending = false;
    if (typeof result === "boolean") {
      // A tile can spend minutes off screen or paused. Always recheck
      // twice before reusing an old decision after a long gap.
      if (now > expires + 4000) previous = undefined;
      expires = now + 5000;
      state = previous !== result ? "checking" : result ? "notice" : "clear";
      previous = result;
      next = now + (state === "clear" ? 4000 : 500);
    } else if (result === "missing") {
      // Keep the worker. Recheck on a later frame, requiring two successful
      // samples again before reporting either live video or an outage.
      previous = undefined;
      state = "unchecked";
      expires = now;
      next = now + 1000;
    } else {
      state = "unchecked";
      previous = undefined;
      // A blocked pixel read cannot prove a live picture. Do not try
      // another path. Unsupported workers can use the original canvas.
      next = result === "blocked" ? Infinity : now + (result === "unsupported" ? 0 : 4000);
      reader?.dispose();
      reader = undefined;
    }
  }

  return (now = performance.now()) => {
    if (now < next) return verdict(now);
    if (pending) {
      // An unresponsive worker must not preserve a stale Live decision
      // or queue more frames. Discard the callback before falling back.
      update("unsupported", now);
      return state;
    }
    try {
      if (reader) {
        const queued = reader.request(player, result => {
          if (!pending) return;
          const end = performance.now();
          update(end > next && result !== "blocked" ? "unsupported" : result, end);
        });
        if (queued) {
          pending = true;
          next = now + 4000;
          return verdict(now);
        }
        reader.dispose();
        reader = undefined;
      }
      if (!context) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        context = canvas.getContext("2d", { willReadFrequently: true });
      }
      update(context ? readChartPicture(context, player) : "blocked", now);
    } catch (error) {
      update(error?.name === "SecurityError" ? "blocked" : "error", now);
    }
    return state;
  };
}
