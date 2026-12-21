// An atlas texture is bilinearly sampled when rotated. A 128–256 px
// source minified to 24 px skips the coverage pixels along the wing edges.
// Keep one shared texture near the displayed density on each screen.
export function aircraftRasterSize(density: number) {
  return density > 2.25 ? 128 : density > 1.25 ? 96 : 48;
}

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
  context.beginPath();
  context.moveTo(32, 4);
  context.bezierCurveTo(28, 4, 27, 11, 27, 15);
  context.lineTo(27, 24);
  context.lineTo(5, 36);
  context.lineTo(5, 44);
  context.lineTo(27, 37);
  context.lineTo(28, 48);
  context.lineTo(19, 54);
  context.lineTo(19, 59);
  context.lineTo(32, 55);
  context.lineTo(45, 59);
  context.lineTo(45, 54);
  context.lineTo(36, 48);
  context.lineTo(37, 37);
  context.lineTo(59, 44);
  context.lineTo(59, 36);
  context.lineTo(37, 24);
  context.lineTo(37, 15);
  context.bezierCurveTo(37, 11, 36, 4, 32, 4);
  context.closePath();
  context.fillStyle = tint;
  context.strokeStyle = "#03111e";
  context.lineWidth = 5;
  context.lineJoin = "round";
  context.stroke();
  context.fill();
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
