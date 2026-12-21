import { useEffect, useState } from "react";
import { conflictObservations, corridorObservations } from "./regionalData.js";
import type { FeedResult, Observation } from "./types";

type ReferenceLayer = "cables" | "conflict";
type CableData = GeoJSON.FeatureCollection<GeoJSON.MultiLineString>;
type LayerData = {
  items: Observation[];
  paths?: CableData;
  date: string;
};

const cache = new Map<ReferenceLayer, LayerData>();

/** Optional local resources have no polling or first-load cost. */
export function useReferenceLayer(name: ReferenceLayer, enabled: boolean, countries?: Observation[]) {
  const [attempt, retry] = useState(0);
  const [error, setError] = useState(false);
  const [data, setData] = useState<LayerData | undefined>(() => cache.get(name));
  useEffect(() => {
    if (!enabled || data || (name === "conflict" && !countries)) return;
    const controller = new AbortController();
    let disposed = false;
    const timer = setTimeout(() => controller.abort(), 12_000);
    setError(false);
    void (async () => {
      try {
        const response = await fetch(`/reference/${name}.json`, {
          signal: controller.signal, cache: attempt ? "reload" : "default",
        });
        if (!response.ok) throw new Error("Reference data unavailable");
        const raw = await response.json();
        if (disposed) return;
        const next: LayerData = name === "cables" ? {
          items: corridorObservations(raw), paths: raw, date: raw.release,
        } : {
          items: conflictObservations(raw, countries || []), date: String(raw.year),
        };
        cache.set(name, next);
        setData(next);
      } catch {
        if (!disposed) setError(true);
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [name, enabled, attempt, data, countries]);
  return {
    data: enabled ? data : undefined, error: enabled && error,
    retry: () => retry(count => count + 1),
  };
}

type Resource = ReturnType<typeof useReferenceLayer>;

export function LayerCoverage({
  id, vessels, paused, conflict, cables, refresh, refreshing, onView,
}: {
  id: string;
  vessels?: FeedResult;
  paused: boolean;
  conflict: Resource;
  cables: Resource;
  refresh: () => void;
  refreshing: boolean;
  onView: (lon: number, lat: number, zoom: number) => void;
}) {
  if (id === "ships") return (
    <div className="layer-coverage">
      <p role="status">
        {paused ? "Updates paused. " : !vessels ? "Loading AIS… " : ""}
        {vessels?.stale ? "Last known positions. " : vessels?.status === "unavailable"
          ? "AIS unavailable. " : vessels?.partial ? "Vessel names unavailable. " : ""}
        Baltic waters near Finland. Reports up to 15 minutes old at retrieval.
      </p>
      <button onClick={() => onView(24.6, 59.95, 6)}>View Baltic</button>
      <button disabled={refreshing} onClick={refresh}>Check AIS</button>
    </div>
  );
  if (id !== "cables" && id !== "conflict") return null;
  const resource = id === "cables" ? cables : conflict;
  const { data, error } = resource;
  return (
    <div className="layer-coverage">
      <p role="status">
        {error ? "Reference file unavailable." : !data ? "Loading reference…" : id === "cables"
          ? `EMODnet · ${data.date}. Generalized paths, including historical cables. Regional zoom only.`
          : `UCDP · ${data.date}. Annual battle-related deaths at country label points. No incident locations.`}
      </p>
      {error && <button onClick={resource.retry}>Retry layer</button>}
      {data && (id === "cables"
        ? <button onClick={() => onView(-3.5, 48.7, 4.5)}>View cable corridors</button>
        : <button onClick={() => onView(23, 16, 2.1)}>View country estimates</button>)}
    </div>
  );
}
