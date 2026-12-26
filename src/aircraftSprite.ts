// An atlas texture is bilinearly sampled when rotated. A 128–256 px
// source minified to 24 px skips the coverage pixels along the wing edges.
// Keep one shared texture near the displayed density on each screen.
export function aircraftRasterSize(density: number) {
  return density > 2.25 ? 128 : density > 1.25 ? 96 : 48;
}

// Shared north-facing twinjet for the map texture and the flight list.
// Slightly exaggerated nacelles and tailplanes stay legible at icon scale.
export const aircraftPath = [
  "M32 3 C29 3 27 9 27 15 L27 22 L21 25.5 L21 23 Q21 21 19 21",
  "Q17 21 17 23 L17 28 L4 36 L4 42 L27 35 L28.5 49 L19 55 L19 60",
  "L32 56.5 L45 60 L45 55 L35.5 49 L37 35 L60 42 L60 36 L47 28",
  "L47 23 Q47 21 45 21 Q43 21 43 23 L43 25.5 L37 22 L37 15 C37 9 35 3 32 3 Z",
].join(" ");

/** North-facing. Keep the dark outline outside the illuminated fuselage. */
export function aircraftSprite(size: number, selected = false, tint = "#ffffff") {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.dataset.aircraftSprite = selected ? "selected" : "ordinary";
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  context.scale(size / 64, size / 64);
  if (selected) {
    context.beginPath();
    context.arc(32, 32, 27, 0, Math.PI * 2);
    context.strokeStyle = "#061522";
    context.lineWidth = 7;
    context.stroke();
    context.strokeStyle = "#ffe58a";
    context.lineWidth = 3;
    context.stroke();
    context.translate(32, 32);
    context.scale(0.67, 0.67);
    context.translate(-32, -32);
  }
  const shape = new Path2D(aircraftPath);
  context.fillStyle = tint;
  context.strokeStyle = "#03111e";
  context.lineWidth = 5;
  context.lineJoin = "round";
  context.stroke(shape);
  context.fill(shape);
  return canvas;
}

/** A circular position mark carries no invented direction for a parked or
 * untracked aircraft. The centre dot keeps it distinct from camera halos. */
export function aircraftPositionSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  context.beginPath();
  context.arc(32, 32, 16, 0, Math.PI * 2);
  context.fillStyle = "#10202c";
  context.fill();
  context.strokeStyle = "#071521";
  context.lineWidth = 11;
  context.stroke();
  context.strokeStyle = "#fff4bb";
  context.lineWidth = 5;
  context.stroke();
  context.fillStyle = "#fff4bb";
  context.beginPath();
  context.arc(32, 32, 6, 0, Math.PI * 2);
  context.fill();
  return canvas;
}
