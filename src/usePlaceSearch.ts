import { requestFeed } from "./feedRequest.js";
import { isOnline, useOnline } from "./useOnline";
import { cameraAtAirfield, rankMatches } from "./explorer.js";
import { coordinateSearch } from "./placeSearch.js";
import { useEffect, useState, useMemo } from "react";
import { combineMatches, findReferences, referenceBucket, referenceDirectory, referenceKey } from "./referenceSearch.js";
import type { Observation } from "./types";

type Result = { query: string; attempt: number; items: Observation[]; error?: string };
const empty: Observation[] = [];
let routing: Set<string> | undefined;
const recent = new Map<number, unknown[]>();

// A cold lookup reads two independent files. A slow routing request
// must not spend the next file's timeout before that request even starts.
async function readFile(name: string, controller: AbortController) {
  if (!isOnline() || controller.signal.aborted) throw new Error("Lookup interrupted");
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetch(`/${referenceDirectory}/${name}.json`, { signal: controller.signal });
    if (!response.ok) throw new Error("Reference data unavailable");
    const data: unknown = await response.json();
    if (controller.signal.aborted || !Array.isArray(data)) throw new Error("Invalid reference data");
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

async function lookup(query: string, controller: AbortController) {
  if (!routing) {
    const keys = await readFile("routes", controller);
    if (!keys.every(key => typeof key === "string")) throw new Error("Invalid directory");
    routing = new Set<string>(keys);
  }
  const bucket = referenceBucket(query,routing);
  if (bucket === null) return empty;
  const rows = recent.get(bucket) ?? await readFile(String(bucket), controller);
  if (controller.signal.aborted) return empty;
  recent.delete(bucket);
  recent.set(bucket,rows);
  for (const key of recent.keys()) {
    if (recent.size <= 5) break;
    recent.delete(key);
  }
  return findReferences(rows,query);
}


async function geocode(query: string, signal: AbortSignal): Promise<Observation[]> {
  const { result } = await requestFeed(`/api/feed?kind=search&q=${encodeURIComponent(query)}`, {signal});
  if (result.status === "unavailable")
    throw new Error(result.error || "Online place search unavailable.");
  if (result.query && String(result.query).toLowerCase() !== query.toLowerCase())
    throw new Error("Place search returned a different query.");
  return result.items;
}

// Keep retries independent. Reject a late response twice, on completion and
// while reading state, so even a provider ignoring abort cannot change Enter.
function useResults(query: string, local: boolean, online: boolean) {
  const [result, setResult] = useState<Result>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!query) {
      setResult(undefined);
      return;
    }
    if (!online && !local) return;
    const controller = new AbortController();
    let active = true;
    const delay = setTimeout(async () => {
      try {
        const items = local ? await lookup(query, controller) : await geocode(query, controller.signal);
        if (controller.signal.aborted) throw new Error("Lookup timed out");
        if (active) setResult({query,attempt,items});
      } catch (cause) {
        if (active) setResult({query,attempt,items:empty,error:local
          ? "Reference places and airfields unavailable."
          : cause instanceof Error ? cause.message.replace(/ (?:It will retry|Retrying) automatically[.]$/,"")
          : "Online place search unavailable."});
      }
    },local ? 220 : 450);
    return () => {
      active = false;
      controller.abort();
      clearTimeout(delay);
    };
  },[query,attempt,local,online]);
  const current = query && query === result?.query && attempt === result.attempt ? result : undefined;
  return { items:current?.items ?? empty, error:online ? current?.error : undefined, loading:online && !!query && !current,
    retry:()=>retry(value => value+1) };
}

export function usePlaceSearch(text: string, open: boolean, view: "atlas" | "globe", observations: Observation[] = empty) {
  const query = open && text.trim().length >= 2 ? text.trim() : "";
  const connected = useOnline();
  const point = useMemo(() => coordinateSearch(query, view === "atlas"), [query, view]);
  const name = point ? "" : query;
  const online = useResults(name, false, connected);
  const catalog = useResults(referenceKey(name) ? name : "", true, connected);
  const items = useMemo(() => {
    if (point) return point.item ? [point.item] : empty;
    if (!name) return empty;
    // A nearby camera can arrive before the airport lookup. Don't let
    // Enter on an airport code unexpectedly select a camera in that gap.
    const matches = catalog.loading && /^[a-z0-9-]{3,10}$/i.test(name)
      ? observations.filter(item => !cameraAtAirfield(item, name)) : observations;
    return rankMatches(combineMatches(matches,online.items,catalog.items),name);
  }, [observations,online.items,catalog.items,catalog.loading,name,point]);
  const message = point?.error || (!connected && name
    ? items.length ? "Offline · Previously loaded results" : "Offline. Try coordinates such as 40.7, -74."
    : "");
  return { items, online, catalog, message, loading:online.loading || catalog.loading };
}
