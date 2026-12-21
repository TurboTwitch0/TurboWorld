export function numeric(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function byReading(a, b) {
  if (a === undefined) return b === undefined ? 0 : 1;
  if (b === undefined) return -1;
  return b - a;
}

// Aircraft report ground speed in knots. The ISS feed supplies km/h.
// Convert only for sorting mixed observations. Keep displays in source units.
export function speedKnots(item) {
  const speed = numeric(item.details?.speed);
  if (speed !== undefined) return speed;
  const velocity = numeric(item.details?.velocity);
  return item.kind === 'iss' && velocity !== undefined ? velocity / 1.852 : undefined;
}

export function meanSpeedKnots(rows) {
  let sum = 0, count = 0;
  for (const item of rows) {
    const speed = speedKnots(item);
    if (speed === undefined) continue;
    sum += speed;
    count++;
  }
  return count ? sum / count : undefined;
}

export function strongestQuake(rows) {
  let best;
  for (const item of rows) {
    const magnitude = numeric(item.details?.magnitude);
    if (magnitude !== undefined && (!best || magnitude > best.details.magnitude)) best = item;
  }
  return best;
}
