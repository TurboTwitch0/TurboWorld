/**
 * Keep raster decodes from starving the first interaction on software WebGL.
 * MapLibre owns a single image queue for the page. Let at least one request
 * finish so the queue can drain, and restore the caller's limit on teardown.
 * This only changes concurrency, never the map's resolution or tile selection.
 * @param {Pick<typeof import("maplibre-gl"), "getMaxParallelImageRequests" | "setMaxParallelImageRequests">} engine
 * @param {boolean} starting
 * @param {boolean} covered
 */
export function atlasImageBudget(engine, starting, covered) {
  const original = engine.getMaxParallelImageRequests();
  let disposed = false;
  function apply() {
    const next = Math.min(original, covered ? 1 : starting ? 6 : original);
    if (!disposed && next !== engine.getMaxParallelImageRequests())
      engine.setMaxParallelImageRequests(next);
  }
  apply();
  return {
    ready() {
      starting = false;
      apply();
    },
    cover(value) {
      covered = value;
      apply();
    },
    dispose() {
      if (disposed) return;
      starting = covered = false;
      apply();
      disposed = true;
    },
  };
}
