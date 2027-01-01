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

/** Call only on advancing frames of a directory-issued Maryland stream.
 * Compare two samples when the picture changes. No image is retained.
 * @param {HTMLVideoElement} player
 */
export function chartSignal(player) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let next = 0, previous;
  let state = "checking";
  return (now = performance.now()) => {
    if (!ctx) return "unchecked";
    if (now < next) return state;
    try {
      ctx.drawImage(player, 0, 0, width, height);
      const notice = chartNotice(ctx.getImageData(0, 0, width, height).data);
      state = previous !== notice ? "checking" : notice ? "notice" : "clear";
      previous = notice;
      next = now + (state === "clear" ? 4000 : 500);
    } catch (error) {
      // Native playback may succeed without permission to inspect pixels.
      // Leave video usable and avoid claiming a verified live picture.
      state = "unchecked";
      previous = undefined;
      next = error?.name === "SecurityError" ? Infinity : now + 4000;
    } finally {
      ctx.clearRect(0, 0, width, height);
    }
    return state;
  };
}
