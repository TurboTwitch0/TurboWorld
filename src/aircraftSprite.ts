/** Original north-facing aircraft silhouette, rasterized densely for high-DPI screens. */
export function aircraftSprite(selected = false) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  context.scale(2, 2);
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
  context.fillStyle = "#ffffff";
  context.strokeStyle = "#03111e";
  context.lineWidth = 5;
  context.lineJoin = "round";
  context.stroke();
  context.fill();
  return canvas;
}
