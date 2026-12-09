/** Icon spacing in CSS pixels, independent of render resolution. */
export function aircraftSpacing(zoom, compact = false) {
  const level = Number.isFinite(zoom) ? zoom : 0;
  const spacing = Math.max(25, Math.min(102, 115 - 9 * level));
  return Math.round(spacing * (compact ? 1.12 : 1));
}

/** Prefer current airborne reports before older or parked aircraft. */
export function aircraftPriority(observation, now = Date.now()) {
  const time =
    typeof observation?.time === "number"
      ? observation.time
      : Date.parse(observation?.time ?? "");
  const age = now - time;
  const current = Number.isFinite(age) && age >= -5000 && age <= 15000;
  const airborne =
    Number.isFinite(observation?.details?.altitude) &&
    observation.details.altitude > 0;
  return (current ? 2 : 0) + (airborne ? 1 : 0);
}

/** @typedef {{id: string, x: number, y: number, priority?: number}} ScreenAircraft */

/** Prioritize important aircraft, then thin nearby icons using a screen-space grid.
 * @param {ScreenAircraft[]} candidates
 * @param {{width:number, height:number, spacing:number, maxVisible?:number, selectedId?:string, followedId?:string}} view
 */
export function selectMapAircraft(
  candidates,
  { width, height, spacing, maxVisible = Infinity, selectedId, followedId },
) {
  /** @type {Set<string>} */
  const visible = new Set();
  if (selectedId) visible.add(selectedId);
  if (followedId) visible.add(followedId);
  if (
    !(width > 0) ||
    !(height > 0) ||
    !(spacing > 0) ||
    visible.size >= maxVisible
  )
    return visible;

  const grid = new Map();
  const distanceSquared = spacing * spacing;
  const inView = ({ x, y }) =>
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= 0 &&
    y >= 0 &&
    x <= width &&
    y <= height;
  const key = (column, row) => `${column},${row}`;
  function occupy(point) {
    const cell = key(
      Math.floor(point.x / spacing),
      Math.floor(point.y / spacing),
    );
    const points = grid.get(cell);
    if (points) points.push(point);
    else grid.set(cell, [point]);
  }
  function collides(point) {
    const column = Math.floor(point.x / spacing);
    const row = Math.floor(point.y / spacing);
    for (let x = column - 1; x <= column + 1; x++) {
      for (let y = row - 1; y <= row + 1; y++) {
        if (
          grid
            .get(key(x, y))
            ?.some(
              (other) =>
                (point.x - other.x) ** 2 + (point.y - other.y) ** 2 <
                distanceSquared,
            )
        )
          return true;
      }
    }
    return false;
  }

  const projected = candidates.filter(inView);
  for (const point of projected) if (visible.has(point.id)) occupy(point);
  // Equal-priority aircraft keep a consistent order across incoming batches.
  projected.sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.id.localeCompare(b.id),
  );
  for (const point of projected) {
    if (visible.size >= maxVisible) break;
    if (visible.has(point.id) || collides(point)) continue;
    visible.add(point.id);
    occupy(point);
  }
  return visible;
}
