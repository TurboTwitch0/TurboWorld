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
  context.moveTo(32, 3);
  context.bezierCurveTo(29, 3, 28, 8, 28, 13);
  context.lineTo(28, 25);
  context.lineTo(6, 39);
  context.lineTo(6, 45);
  context.lineTo(28, 38);
  context.lineTo(28, 50);
  context.lineTo(20, 56);
  context.lineTo(20, 60);
  context.lineTo(32, 57);
  context.lineTo(44, 60);
  context.lineTo(44, 56);
  context.lineTo(36, 50);
  context.lineTo(36, 38);
  context.lineTo(58, 45);
  context.lineTo(58, 39);
  context.lineTo(36, 25);
  context.lineTo(36, 13);
  context.bezierCurveTo(36, 8, 35, 3, 32, 3);
  context.closePath();
  context.fillStyle = "#ffffff";
  context.strokeStyle = "#03111e";
  context.lineWidth = 4;
  context.lineJoin = "round";
  context.stroke();
  context.fill();
  return canvas;
}
