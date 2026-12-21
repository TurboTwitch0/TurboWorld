import type { Map as LibreMap, Tile } from "maplibre-gl";

type Layer = "base" | "labels";
type Failure = { source: Layer; phase: "pending" | "automatic" | "failed" | "manual" };
export type TileProblem = "failed" | "retrying" | "offline" | undefined;

/**
 * A transient failure on one raster tile shouldn't flush the other imagery
 * or interrupt live layers. MapLibre handles missing (404) tiles by trying
 * the parent. Only real tile error events enter this queue.
 */
export function atlasTileRecovery(
  map: LibreMap,
  onChange: (state: TileProblem) => void,
  onResume: (base: boolean, radar: boolean) => void,
) {
  const failures = new Map<Tile, Failure>();
  // WebKit cancels active requests before pagehide. Without cancellation of
  // the queue, MapLibre can start more fetches in that departing document.
  const loading = new Map<Tile, string>();
  let restoreBase = false;
  let restoreRadar = false;
  let restoreTimer: ReturnType<typeof setTimeout> | undefined;

  function restore() {
    if ((!restoreBase && !restoreRadar) || document.hidden) return;
    const base = restoreBase, radar = restoreRadar;
    restoreBase = restoreRadar = false;
    onResume(base, radar);
  }
  function leave() {
    if (!loading.size) return;
    map.stop();
    for (const [tile, id] of loading) {
      if (tile.aborted || !tile.uses || !tile.abortController) continue;
      if (id === "weather-radar") restoreRadar = true;
      else restoreBase = true;
      tile.aborted = true;
      tile.abortController.abort();
    }
    loading.clear();
    // A notebook discard prompt can cancel navigation. A page in the
    // back/forward cache instead resumes at pageshow.
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(restore, 350);
  }
  map.on("sourcedataloading", ({sourceId, tile}) => {
    if (tile && (sourceId === "base" || sourceId === "labels" || sourceId === "weather-radar")) {
      loading.set(tile, sourceId);
    }
  });
  window.addEventListener("beforeunload", leave);
  window.addEventListener("pageshow", restore);
  document.addEventListener("visibilitychange", restore);

  let status: TileProblem;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function publish() {
    if (!failures.size && !status) return;
    let next: TileProblem;
    for (const [tile, entry] of failures) {
      if (tile.aborted || !tile.uses || tile.state === "loaded") failures.delete(tile);
      else if (entry.phase === "failed") next = "failed";
      else if (entry.phase === "manual" && !next) next = "retrying";
    }
    if (failures.size && !navigator.onLine) next = "offline";
    if (status !== next) {
      status = next;
      onChange(status);
    }
  }

  function refresh(manual: boolean) {
    publish();
    if (document.hidden || !navigator.onLine) return;
    for (const id of ["base", "labels"] as const) {
      if (!map.getSource(id)) continue;
      const batch: Tile[] = [];
      for (const [tile, entry] of failures) {
        if (entry.source !== id || entry.phase !== (manual ? "failed" : "pending")) continue;
        entry.phase = manual ? "manual" : "automatic";
        batch.push(tile);
      }
      if (!batch.length) continue;
      map.refreshTiles(id, batch.map(tile => tile.tileID.canonical));
      // MapLibre 5 marks even first-load failures as expired during refresh.
      // Expired tiles are drawn immediately. Only a tile with an existing
      // texture can be drawn before this asynchronous request completes.
      for (const tile of batch) {
        if (tile.state === "expired" && !tile.texture) tile.state = "loading";
        if (tile.abortController) loading.set(tile, id);
      }
    }
    publish();
  }

  function schedule() {
    if (timer || document.hidden || !navigator.onLine) return;
    timer = setTimeout(() => {
      timer = undefined;
      refresh(false);
    }, 1050);
  }

  function reset() {
    clearTimeout(timer);
    timer = undefined;
    failures.clear();
    publish();
  }

  function resume() {
    if (failures.size) {
      publish();
      schedule();
    }
  }
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  window.addEventListener("offline", resume);
  return {
    failed(source: Layer, tile: Tile, statusCode?: number) {
      loading.delete(tile);
      if (tile.aborted || !tile.uses) return;
      // Leave refusals and rate limits for an explicit user retry.
      const refused = statusCode != null && statusCode >= 400 && statusCode < 500 && statusCode !== 408;
      const phase = refused || failures.has(tile) ? "failed" : "pending";
      failures.set(tile, {source, phase});
      if (phase === "pending") schedule();
      publish();
    },
    finished(tile: Tile) {
      loading.delete(tile);
      if (failures.delete(tile)) publish();
    },
    prune: publish,
    retry: () => refresh(true),
    reset,
    dispose() {
      clearTimeout(restoreTimer);
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", restore);
      loading.clear();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", resume);
      failures.clear();
    },
  };
}
