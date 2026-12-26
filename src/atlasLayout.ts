/** Center a map target in the space left by the rendered card and search controls.
 * A fixed offset can put the marker above a short viewport or behind a side panel.
 */
export function atlasUsableBounds(area: HTMLElement) {
  const box = area.getBoundingClientRect();
  const rect = (selector: string) => {
    const node = area.querySelector(selector);
    return node?.getClientRects().length ? node.getBoundingClientRect() : null;
  };
  const search = rect(".map-search");
  const following = rect(".following-chip");
  const radar = rect(".radar-timestamp");
  const card = rect(".observation-card");
  const tools = rect(".map-tools");
  const bar = rect(".map-bottom-controls") ?? rect(".mobile-layer-toggle");
  let top = Math.max(box.top, search?.bottom ?? 0, following?.bottom ?? 0);
  let bottom = bar?.top ?? box.bottom;
  let left = box.left;
  let right = box.right;
  if (search && search.width < 60) {
    left = Math.max(left, search.right);
    top = Math.max(box.top, following?.bottom ?? 0);
  }
  if (card) {
    if (card.left - box.left >= box.width * 0.27) right = card.left;
    else bottom = Math.min(bottom, card.top);
  } else if (tools && tools.left > box.left + box.width * 0.6) {
    right = tools.left;
  }
  if (radar && radar.top < bottom && radar.bottom > top) {
    // On a short phone there may only be a few pixels between the radar
    // timestamp and flight sheet. Leave room for the full 54px selection
    // ring and some movement by using the space beside the timestamp.
    const above = radar.top - top;
    const below = bottom - radar.bottom;
    if (Math.max(above, below) < 72 && right - radar.right >= 72)
      left = radar.right;
    else if (below >= above) top = radar.bottom;
    else bottom = radar.top;
  }
  if (top >= bottom) top = box.top;
  return { left, right, top, bottom, box };
}

export function atlasFocusOffset(area: HTMLElement | null): [number, number] {
  if (!area) return [0, 0];
  const { left, right, top, bottom, box } = atlasUsableBounds(area);
  return [
    Math.round((left + right - box.left - box.right) / 2),
    Math.round((top + bottom - box.top - box.bottom) / 2),
  ];
}

/** Read rendered bounds once per change of viewport or report batch. The
 * MapLibre camera projects into canvas-local CSS pixels even at high DPR. */
export function atlasControlBounds(canvas: HTMLCanvasElement) {
  const area = canvas.closest(".map-area");
  if (!area) return [];
  const origin = canvas.getBoundingClientRect();
  const occupied = [];
  const controls = area.querySelectorAll(
    ".map-search, .map-tools, .mobile-layer-toggle, .mobile-pulse-toggle, .map-bottom-controls, " +
    ".maplibregl-ctrl-attrib, .maplibregl-ctrl-scale, .flight-coverage-panel, .following-chip, " +
    ".radar-timestamp, .catalog-summary, .observation-card, .source-detail-card, .measure-guide, " +
    ".restore-flight-list, .route-endpoint",
  );
  for (const control of controls) {
    const r = control.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(control).visibility === "hidden") continue;
    occupied.push({
      left: r.left-origin.left, top: r.top-origin.top,
      right: r.right-origin.left, bottom: r.bottom-origin.top,
    });
  }
  return occupied;
}
