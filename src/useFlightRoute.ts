import { useEffect, useMemo, useState } from "react";
import { requestFeed } from "./feedRequest.js";
import type { Observation } from "./types";
import { parseFlightRoute, referenceDirection, routeCallsign, routeNearReport, type FlightRoute } from "./flightRoutes.js";

type Result = {
  callsign: string;
  route?: FlightRoute;
  failed?: boolean;
  expires: number;
};

// One small, in-memory cache across Atlas and 3D. Never persist a lookup in
// the workspace or add a reference airport to the observed track.
const cache = new Map<string, Result>();
function cached(callsign: string) {
  const result = cache.get(callsign);
  return result && result.expires > Date.now() ? result : undefined;
}

export function useFlightRoute(report?: Observation | null, paused = false) {
  const callsign = routeCallsign(report);
  const [result, setResult] = useState<Result>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!callsign || paused) return;
    const found = cached(callsign);
    if (found) {
      setResult(found);
      return;
    }
    let active = true;
    let controller: AbortController | undefined;
    let timer: number;
    async function lookup(code: string) {
      const request = new AbortController();
      controller = request;
      try {
        const { result } = await requestFeed("/api/feed?kind=flightRoute&q=" + code, {
          signal: request.signal, timeoutMs: 6500,
        });
        if (result.status !== "available" || result.callsign !== code)
          throw new Error("Route service unavailable");
        const route = parseFlightRoute(code, result.route);
        if (result.route !== null && !route) throw new Error("Invalid route reference");
        if (!active || request !== controller) return;
        const value = { callsign: code, route, expires: Date.now() + 600_000 };
        if (cache.size >= 64) cache.delete(cache.keys().next().value!);
        cache.set(code, value);
        setResult(value);
      } catch {
        if (active && request === controller)
          setResult({ callsign: code, failed: true, expires: 0 });
      }
    }
    function schedule() {
      window.clearTimeout(timer);
      if (document.hidden) {
        controller?.abort();
        controller = undefined;
      } else if (!controller && callsign && !cached(callsign)) {
        // Rapid keyboard changes and React strict mode must not issue lookups
        // for every intermediate selection.
        timer = window.setTimeout(() => void lookup(callsign), 250);
      }
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", schedule);
      window.clearTimeout(timer);
      controller?.abort();
    };
  }, [callsign, paused, attempt]);
  const match = callsign && result?.callsign === callsign ? result : undefined;
  const route = useMemo(() => report && match?.route && routeNearReport(match.route, report)
    ? match.route : undefined, [match, report]);
  const direction = useMemo(() => route && report ? referenceDirection(route, report) : undefined, [route, report]);
  return {
    route, direction,
    status: !callsign ? "ineligible" : match?.failed ? "failed"
      : match ? (route ? "matched" : "unmatched") : paused ? "paused" : "loading",
    retry: () => { setResult(undefined); retry(n => n + 1); },
  };
}
export type RouteLookup = ReturnType<typeof useFlightRoute>;
