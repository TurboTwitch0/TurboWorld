import { loadStorms } from "../lib/storms.js";

export function createStormHandler(loader = loadStorms) {
  return async function stormHandler(req, res) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    const head = req.method === "HEAD";
    if (req.method && !["GET", "HEAD"].includes(req.method)) {
      res.statusCode = 405;
      res.setHeader("Allow", "GET, HEAD");
      res.setHeader("Cache-Control", "no-store");
      res.end(
        JSON.stringify({
          status: "unavailable",
          error: "Use GET or HEAD to read storm data.",
        }),
      );
      return;
    }
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const mode = url.searchParams.get("mode") || "active";
      const result = await loader(mode);
      res.statusCode = 200;
      res.setHeader(
        "Cache-Control",
        mode === "archive"
          ? "public, s-maxage=3600, stale-while-revalidate=3600"
          : "public, s-maxage=300, stale-while-revalidate=300",
      );
      res.end(head ? "" : JSON.stringify(result));
    } catch (error) {
      const invalid = error instanceof RangeError;
      res.statusCode = invalid ? 400 : 503;
      res.setHeader("Cache-Control", "no-store");
      res.end(
        head
          ? ""
          : JSON.stringify({
              status: "unavailable",
              source: "NOAA National Hurricane Center",
              error: invalid
                ? error.message
                : "Storm advisories are temporarily unavailable. Try again.",
              updatedAt: new Date().toISOString(),
              observedAt: null,
              storms: [],
              geojson: { type: "FeatureCollection", features: [] },
            }),
      );
    }
  };
}

export default createStormHandler();
