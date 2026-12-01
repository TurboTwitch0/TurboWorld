import type { FeatureCollection, Geometry } from "geojson";

export type StormMode = "active" | "archive";
export type Storm = {
  id: string;
  name: string;
  basin: string;
  classification: string;
  advisoryAt: string;
  observedAt: string;
  advisoryNumber: string;
  center: [number, number];
  bounds: [number, number, number, number] | null;
  windKnots: number | null;
  archived: boolean;
  geometryAvailable: boolean;
};
export type StormProperties = {
  stormId: string;
  name: string;
  role: "center" | "track" | "forecast" | "cone";
  time: string | null;
  advisoryAt: string;
  archived: boolean;
  advisoryNumber?: string;
  windKnots?: number | null;
};
export type StormSnapshot = {
  status: "live" | "available" | "unavailable";
  archived: boolean;
  source: string;
  sourceUrl: string;
  updatedAt: string;
  observedAt: string | null;
  coverage: string;
  note: string;
  storms: Storm[];
  geojson: FeatureCollection<Geometry, StormProperties>;
  error?: string;
};

/** Request actual advisory geometry, with browser-compatible cancellation. */
export async function fetchStorms(
  mode: StormMode,
  signal?: AbortSignal,
): Promise<StormSnapshot> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = window.setTimeout(abort, 16000);
  try {
    const response = await fetch(`/api/storms?mode=${mode}`, {
      signal: controller.signal,
    });
    const result = await response.json();
    if (
      !response.ok ||
      !Array.isArray(result?.storms) ||
      result?.geojson?.type !== "FeatureCollection"
    ) {
      throw new Error(
        result?.error || "Storm advisories could not be read. Try again.",
      );
    }
    return result as StormSnapshot;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
