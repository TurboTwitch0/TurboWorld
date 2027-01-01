export function cameraHalo(count = 1, accent = "white") {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  // MapLibre requests each cluster count synchronously during a draw.
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return canvas;
  const glow = ctx.createRadialGradient(48, 48, 6, 48, 48, 46);
  glow.addColorStop(0, "rgba(255,255,255,0.65)");
  glow.addColorStop(0.42, "rgba(255,255,255,0.38)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 96, 96);
  ctx.beginPath();
  ctx.arc(48, 48, count > 1 ? 32 : 20, 0, Math.PI * 2);
  if (count > 1) {
    ctx.fillStyle = "#09212d";
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.font = (count > 99 ? "bold 27px" : "bold 34px") + " system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(count > 99 ? "99+" : String(count),48,48);
  }
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  return canvas;
}
