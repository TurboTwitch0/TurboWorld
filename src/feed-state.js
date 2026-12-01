/** Preserve last-good data only when it belongs to the same requested region. */
export function mergeFeedResult(previous, incoming) {
  if (incoming.status !== 'unavailable' || !previous?.items?.length) return incoming;
  const a = previous.center, b = incoming.center;
  const regional = Boolean(a || b);
  const sameRegion = !regional || (a && b && Number.isFinite(a.lat) && Number.isFinite(a.lon) && Number.isFinite(b.lat) && Number.isFinite(b.lon) && Math.abs(a.lat - b.lat) <= .001 && Math.abs(a.lon - b.lon) <= .001);
  if (!sameRegion) return incoming;
  const priorTime = Date.parse(previous.updatedAt);
  const cachedTime = Date.parse(incoming.updatedAt);
  const current = incoming.stale === true && incoming.items?.length &&
    Number.isFinite(cachedTime) && (!Number.isFinite(priorTime) || cachedTime > priorTime)
    ? incoming : previous;
  return {
    ...current,
    status: 'unavailable',
    stale: true,
    error: incoming.error,
    lastAttemptAt: incoming.lastAttemptAt || incoming.updatedAt,
  };
}
