import { useEffect, useRef, useState } from "react";
import { fetchRadarFrames, radarRefreshMs, type RadarFrame } from "./radarFrames.js";

export function useRadarFrames(enabled: boolean, attempt = 0, paused = false) {
  const [frames, setFrames] = useState<RadarFrame[]>([]);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const stopped = useRef(paused);
  const wake = useRef<() => void>(() => {});
  useEffect(() => {
    stopped.current = paused;
    wake.current();
  }, [paused]);
  useEffect(() => {
    if (!enabled) return;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    let due = 0;
    let active = true;
    let failures = 0;
    // Enable and explicit refresh are user actions, allowed while automatic
    // updates are paused. A hidden page waits until visible for either.
    function schedule() {
      window.clearTimeout(timer);
      if (!active || controller || document.hidden || (stopped.current && due)) return;
      const delay = due - Date.now();
      if (delay > 0) timer = window.setTimeout(schedule, delay);
      else void load();
    }
    async function load() {
      const request = new AbortController();
      controller = request;
      setLoading(true);
      const timeout = window.setTimeout(() => request.abort(), 12_000);
      try {
        const results = await fetchRadarFrames(request.signal);
        if (!active) return;
        setFrames((previous) =>
          previous.length === results.length &&
          previous.every((item, index) => item.url === results[index].url && item.time === results[index].time)
            ? previous : results,
        );
        failures = 0;
        setUnavailable(false);
      } catch {
        failures++;
        if (active) setUnavailable(true);
      } finally {
        window.clearTimeout(timeout);
        controller = undefined;
        if (active) {
          setLoading(false);
          due = Date.now() + (failures
            ? Math.min(radarRefreshMs, 30_000 * 2 ** Math.min(failures - 1, 4)) : radarRefreshMs);
          schedule();
        }
      }
    }
    function online() {
      if (failures && !stopped.current) due = Date.now();
      schedule();
    }
    wake.current = schedule;
    schedule();
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("online", online);
    return () => {
      active = false;
      wake.current = () => {};
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("online", online);
    };
  }, [enabled, attempt]);

  return {
    frames,
    loading: enabled && loading,
    unavailable: enabled && unavailable,
  };
}
