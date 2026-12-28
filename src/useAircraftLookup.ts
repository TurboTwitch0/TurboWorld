import { useLayoutEffect, useRef, useState } from "react";
import { currentLookupReport } from "./aircraftLookup.js";
import { retryDelayMs } from "./feed-state.js";
import { requestFeed } from "./feedRequest.js";
import type { FeedResult, Observation } from "./types";
import { isOnline, useOnline } from "./useOnline";
import { subscribeVisibleTime } from "./useVisibleTime";

// The regional feed and callsign endpoint have different cadences. Share
// provider waits across the list, held selections and both maps in this tab.
let retryAt = 0;
type Lookup = { code: string; items: Observation[]; error?: string; busy?: boolean };

/** Manual lookup only. Results never join the regional feed or its archive. */
export function useAircraftLookup(callsign?: string) {
  const online = useOnline();
  const code = online && callsign && /^[A-Z0-9]{2,8}$/.test(callsign) ? callsign : "";
  const [lookup, setLookup] = useState<Lookup>();
  const [waiting, setWaiting] = useState(() => Date.now() < retryAt);
  const active = useRef<AbortController | null>(null);
  const result = code && lookup?.code === code ? lookup : undefined;
  useLayoutEffect(() => {
    setLookup(undefined);
    setWaiting(Date.now() < retryAt);
    const cancel = () => {
      if (!active.current) return;
      active.current.abort();
      active.current = null;
      setLookup(undefined);
    };
    const visibility = () => { if (document.hidden) cancel(); };
    if (code) document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      active.current?.abort();
      active.current = null;
    };
  }, [code]);

  useLayoutEffect(() => {
    if (!code || (!waiting && !result?.items.length)) return;
    return subscribeVisibleTime(now => {
      if (waiting && now >= retryAt) setWaiting(false);
      if (!result?.items.length) return;
      const items = result.items.filter(row => currentLookupReport(row, code, now));
      if (items.length !== result.items.length)
        setLookup(items.length ? { code, items } : { code, items, error:"Report expired. Check again." });
    });
  }, [code, waiting, result]);

  async function search() {
    if (!code || document.hidden || active.current || !isOnline()) return;
    if (Date.now() < retryAt) { setWaiting(true); return; }
    const controller = new AbortController();
    active.current = controller;
    setLookup({ code, items:[], busy:true });
    try {
      const reply = await requestFeed(`/api/feed?kind=flightLookup&q=${encodeURIComponent(code)}`,
        { signal:controller.signal, cache:"no-store" });
      if (controller.signal.aborted || !isOnline()) return;
      const { response } = reply;
      const feed: FeedResult & { callsign?: string } = reply.result;
      if ([429,503].includes(response.status)) {
        const delay = retryDelayMs(response.headers.get("Retry-After"));
        if (delay) {
          retryAt = Math.max(retryAt, Date.now() + delay);
          setWaiting(true);
        }
      }
      if (!response.ok || feed.stale || feed.status !== "live" || (feed.callsign && feed.callsign !== code)) {
        setLookup({ code, items:[], error:feed.error || "Current reports are unavailable." });
        return;
      }
      const items = feed.items.filter(item => currentLookupReport(item, code));
      setLookup({ code, items, error:feed.items.length && !items.length ? "No fresh matching report." : undefined });
    } catch {
      if (!controller.signal.aborted) setLookup({ code, items:[], error:"Could not reach the aircraft source." });
    } finally {
      if (active.current === controller) active.current = null;
    }
  }
  const message = !online ? "Offline. Reconnect to look up aircraft."
    : waiting ? "Try again at " + new Date(retryAt).toISOString().slice(11, 19) + " UTC."
    : result?.error;
  return { result, message, online, busy:!!result?.busy, disabled:!code || waiting || !!result?.busy, search };
}
