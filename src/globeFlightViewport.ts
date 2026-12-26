// Keep the view between the navigation and the selected-flight sheet. On
// landscape phones the sheet sits at the side instead of below the map.
export function flightViewport(canvas: HTMLCanvasElement, includePanel = false) {
  const workspace = canvas.closest(".cinema-workspace");
  const width = canvas.clientWidth, height = canvas.clientHeight;
  let left = 0, right = width, top = 0, bottom = height;
  function rect(selector: string) {
    const box = workspace?.querySelector(selector)?.getBoundingClientRect();
    return box?.width && box.height ? box : undefined;
  }
  const header = rect(".cinema-header"), nav = rect(".cinema-nav");
  const hud = rect(".cinema-flight-hud"), controls = rect(".cinema-view-controls");
  if (header) top = header.bottom;
  if (nav && nav.width < nav.height) left = nav.right;
  else if (nav && nav.top < height / 2) top = Math.max(top, nav.bottom);
  else if (nav) bottom = Math.min(bottom, nav.top);
  if (controls) bottom = Math.min(bottom, controls.top);
  if (includePanel) {
    const panel = rect(".cinema-panel:not([hidden])");
    if (panel && panel.right < width * 0.5) left = Math.max(left, panel.right);
  }
  if (hud && hud.left > width * 0.4 && (includePanel || hud.top < height * 0.43)) right = hud.left;
  else if (hud) bottom = Math.min(bottom, hud.top);
  return { width, height, left, top, right, bottom };
}
