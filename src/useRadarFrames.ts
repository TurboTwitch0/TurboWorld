import { useEffect, useState } from "react";
import {
  fetchRadarFrames,
  radarRefreshMs,
  type RadarFrame,
} from "./radarFrames.js";

export function useRadarFrames(enabled: boolean, attempt = 0) {
  const [frames, setFrames] = useState<RadarFrame[]>([]);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let controller: AbortController | undefined;
    let lastStartedAt = -Infinity;
    let active = true;

    async function load() {
      if (!active || controller || document.hidden) return;
      lastStartedAt = Date.now();
      const request = new AbortController();
      controller = request;
      setLoading(true);
      const timeout = setTimeout(() => request.abort(), 12000);
      try {
        const results = await fetchRadarFrames(request.signal);
        if (!active) return;
        setFrames((previous) =>
          previous.length === results.length &&
          previous.every(
            (item, index) =>
              item.url === results[index].url &&
              item.time === results[index].time,
          )
            ? previous
            : results,
        );
        setUnavailable(false);
      } catch {
        if (active) setUnavailable(true);
      } finally {
        clearTimeout(timeout);
        controller = undefined;
        if (active) setLoading(false);
      }
    }

    function onVisible() {
      if (Date.now() - lastStartedAt >= radarRefreshMs) void load();
    }

    void load();
    const poll = setInterval(load, radarRefreshMs);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", load);
    return () => {
      active = false;
      controller?.abort();
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", load);
    };
  }, [enabled, attempt]);

  return {
    frames,
    loading: enabled && loading,
    unavailable: enabled && unavailable,
  };
}
