import { useEffect, useMemo, useState } from "react";
import { requestFeed } from "./feedRequest.js";
import { retryDelayMs } from "./feed-state.js";
import { isOnline, useOnline } from "./useOnline";
import type { Observation } from "./types";
import { parseFlightRoute, referenceDirection, routeCallsign, routeNearReport, type FlightRoute } from "./flightRoutes.js";

type Result = {
  callsign: string;
  aircraft?: string;
  checkedAt?: number;
  route?: FlightRoute;
  failed?: boolean;
  limited?: boolean;
  expires: number;
};

// Positive, negative and rate-limited results share one small session cache
// across Atlas and 3D. A reference airport is never an observed flight fix.
const cache = new Map<string, Result>();
function remember(value: Result) {
  cache.delete(value.callsign);
  if (cache.size >= 64) cache.delete(cache.keys().next().value!);
  cache.set(value.callsign, value);
}

export function useFlightRoute(report?: Observation | null, paused = false) {
  const callsign = routeCallsign(report);
  const aircraft = report?.id;
  const online = useOnline();
  const [result, setResult] = useState<Result>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!callsign || paused || !online) return;
    const code = callsign;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    let disposed = false;
    let failures = 0;
    async function lookup() {
      if (disposed || !isOnline() || document.hidden || controller) return;
      const request = new AbortController();
      controller = request;
      let cooldown = 0;
      try {
        const { result, response } = await requestFeed("/api/feed?kind=flightRoute&q=" + code, {
          signal: request.signal, timeoutMs: 6500,
        });
        if (request.signal.aborted) return;
        if (response.status === 429 || response.status === 503)
          cooldown = retryDelayMs(response.headers.get("Retry-After"));
        if (!response.ok || result.status !== "available" || result.callsign !== code)
          throw new Error("Route service unavailable");
        const parsed = parseFlightRoute(code, result.route);
        if (result.route !== null && !parsed) throw new Error("Invalid route reference");
        const previous = cache.get(code)?.route;
        // A benign refresh must not close the route view or reset its zoom.
        const route = JSON.stringify(previous) === JSON.stringify(parsed) ? previous : parsed;
        failures = 0;
        const checkedAt = Date.now();
        remember({ callsign: code, aircraft, route, checkedAt, expires: checkedAt + 600_000 });
      } catch {
        if (request.signal.aborted) return;
        const delay = cooldown || Math.min(300_000, 30_000 * 2 ** Math.min(failures++, 4));
        // A failed refresh is not an authoritative "no match". Preserve the
        // last reference and its object identity so an open arc stays put.
        // Never carry a failed lookup over to a different transponder.
        const previous = cache.get(code);
        remember({ callsign: code, aircraft: previous?.aircraft, checkedAt: previous?.checkedAt,
          route: previous?.route, failed: true, limited: !!cooldown, expires: Date.now() + delay });
      } finally {
        if (controller === request) {
          controller = undefined;
          schedule();
        }
      }
    }
    function schedule() {
      window.clearTimeout(timer);
      if (document.hidden || !isOnline() || disposed) {
        controller?.abort();
        controller = undefined;
        return;
      }
      if (controller) return;
      const found = cache.get(code);
      const now = Date.now();
      if (found && found.expires > now) {
        setResult(found);
        // A selection can outlive a cache entry by hours.
        timer = window.setTimeout(schedule, found.expires - now);
        return;
      }
      setResult(current => current?.callsign === code && current.route ? current : undefined);
      // Skip intermediate selections during rapid keyboard navigation.
      timer = window.setTimeout(lookup, 250);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("pageshow", schedule);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("pageshow", schedule);
      window.clearTimeout(timer);
      controller?.abort();
    };
  }, [callsign, aircraft, paused, online, attempt]);
  const match = callsign && result?.callsign === callsign ? result : undefined;
  const route = useMemo(() => report && match?.route &&
    (!match.failed || match.aircraft === report.id) && routeNearReport(match.route, report)
    ? match.route : undefined, [match, report]);
  const direction = useMemo(() => route && report ? referenceDirection(route, report) : undefined, [route, report]);
  return {
    route, direction, checkedAt: match?.checkedAt,
    status: !callsign ? "ineligible" : !online ? "offline" : match?.limited ? "limited" : match?.failed ? "failed"
      : match ? (route ? "matched" : "unmatched") : paused ? "paused" : "loading",
    retry: () => {
      if (!callsign || !online || match?.limited) return;
      const cached = cache.get(callsign);
      if (cached?.failed) remember({ ...cached, expires: 0 });
      setResult(current => current?.route ? current : undefined);
      retry(n => n + 1);
    },
  };
}
export type RouteLookup = ReturnType<typeof useFlightRoute>;
