/** The API rounds requests to three decimal places. Never share a cached
 * flight result across two distinct query cells, even when they are nearby. */
export function sameFeedCenter(a, b) {
  return Boolean(a && b && ['lat','lon'].every(axis =>
    Number.isFinite(a[axis]) && Number.isFinite(b[axis]) &&
    Math.round(a[axis] * 1000) === Math.round(b[axis] * 1000)));
}

/** Start-to-start scheduling with a minimum rest for slow providers. */
export function nextFeedAttempt({ started, finished, interval, failures, retryAfter = 0 }) {
  const retry = 10_000 * 2 ** Math.min(5, Math.max(0, failures - 1));
  const cadence = failures ? Math.min(Math.max(interval, 120_000), retry) : interval;
  return Math.max(finished + 1_000, started + cadence, retryAfter);
}

/** A suspended tab can hold a successful response for hours. Show its age
 * on the first frame after resuming, even while the next fetch is running.
 * Allow a cached response to reach the next poll, plus slow network time.
 * @param {unknown} feed Local reports can be missing or have different schemas.
 * @param {number} period
 * @param {number} now
 */
export function missedRefresh(feed, period, now) {
  if (!feed || typeof feed !== 'object' || !('updatedAt' in feed) ||
      ('stale' in feed && feed.stale) || ('status' in feed && feed.status === 'unavailable')) return false;
  const stamp = typeof feed.updatedAt === 'number' ? feed.updatedAt :
    typeof feed.updatedAt === 'string' ? Date.parse(feed.updatedAt) : NaN;
  return Number.isFinite(stamp) && now - stamp > 2 * period + 10_000;
}

/** Do not let an older cached snapshot replace a newer result for the same address.
 * The source clock can lag the fetch clock, so compare only matching clocks. */
export function olderSnapshot(previous, incoming) {
  if (!previous || !incoming) return false;
  const stamp = value => typeof value === 'number' ? value : Date.parse(value);
  if (stamp(incoming.updatedAt) < stamp(previous.updatedAt)) return true;
  return previous.provider === incoming.provider && previous.source === incoming.source &&
    stamp(incoming.providerUpdatedAt) < stamp(previous.providerUpdatedAt);
}

/** Preserve last-good data only when it belongs to the same requested region. */
export function mergeFeedResult(previous, incoming) {
  if (!previous?.items?.length) return incoming;
  const a = previous.center, b = incoming.center;
  if ((a || b) && !sameFeedCenter(a, b)) return incoming;
  const priorTime = Date.parse(previous.updatedAt);
  const cachedTime = Date.parse(incoming.updatedAt);
  if (incoming.status !== 'unavailable') {
    if (!olderSnapshot(previous, incoming)) return incoming;
    return {
      ...previous, status: 'unavailable', stale: true,
      error: 'The provider returned an older snapshot. Waiting for a newer update.',
      lastAttemptAt: incoming.lastAttemptAt || new Date().toISOString(),
    };
  }
  const current = incoming.stale === true && incoming.items?.length &&
    !olderSnapshot(previous, incoming) &&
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

/** Interpret Retry-After consistently for timed and manual refreshes.
 * Ignore malformed or elapsed dates and cap waits so a provider typo cannot
 * permanently disable a local source.
 * @param {string|null} value
 * @param {number} [now]
 */
export function retryDelayMs(value, now = Date.now()) {
  const header = value?.trim();
  if (!header) return 0;
  const duration = /^\d+$/.test(header) ? Number(header) * 1000
    : /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun),/i.test(header) ? Date.parse(header) - now : 0;
  return Number.isFinite(duration) && duration > 0 ? Math.min(3_600_000, duration) : 0;
}

/** A lookup, a saved item and a regional scan can contain different versions
 * of the same aircraft. Never move a selection back to an older report. */
export function newestSelection(selected, report) {
  if (!report || selected?.id !== report.id || selected?.kind !== report.kind) return selected;
  if (!['flights', 'iss', 'ships', 'quotes'].includes(selected.kind)) return report;
  const before = new Date(selected.time ?? NaN).getTime();
  const after = new Date(report.time ?? NaN).getTime();
  return Number.isFinite(before) && (!Number.isFinite(after) || after < before) ? selected : report;
}

/** Partial sources are still usable. Keep them distinct from a failed
 * refresh that left only a previously downloaded snapshot. */
export function partialFeedNote(feed) {
  if (!feed?.partial || feed.stale || feed.status === 'unavailable') return '';
  const missing = feed.unavailableSymbols || [];
  const incomplete = feed.incompleteSymbols || [];
  if (missing.length || incomplete.length) {
    return [
      missing.length && `No quote for ${missing.join(', ')}.`,
      incomplete.length && `Some fields missing for ${incomplete.join(', ')}.`,
    ].filter(Boolean).join(' ');
  }
  if (feed.items?.[0]?.kind === 'ships') return 'Vessel names unavailable. Showing MMSI identifiers.';
  if (feed.sourceStatuses?.length) {
    const received = feed.sourceStatuses.filter(row => row.status === 'ok').length;
    return `${received} of ${feed.sourceStatuses.length} camera lists loaded.`;
  }
  return 'Some records are missing.';
}
