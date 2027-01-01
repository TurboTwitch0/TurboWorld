import { EnvHttpProxyAgent, fetch } from "undici";
import { StaleCameraFile } from "./cameraListing.js";
import { cacheHeader } from "./feedTiming.js";
import { retryDelayMs } from "../src/feed-state.js";

const useProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
const dispatcher = useProxy ? new EnvHttpProxyAgent() : undefined;
const failureCacheMs = 30_000;

export { readCameraListing } from "./cameraListing.js";

export class SatelliteWait extends Error {}

// Only handle a station resolved by a bundled camera list. Never forward
// caller-supplied URLs, credentials, headers or redirect targets. All maps are
// bounded by station count or by the fixed number of operator origins.
export function cameraEndpoint(resolve, request = fetch, now = Date.now) {
  const cache = new Map();
  const pending = new Map();
  const backoff = new Map();

  async function read(source, origin) {
    // Some operators rotate a small set of filenames. One optional HEAD
    // checks the file age under the same timeout and cooldown as the listing.
    const signal = AbortSignal.timeout(10_000);
    let status = 503;
    async function fetchPart(url, method, resolveTicket) {
      const target = new URL(url);
      if (target.origin !== origin || target.username || target.password)
        throw new Error("Unexpected camera origin");
      const response = await request(url, {
        method, redirect: resolveTicket ? "manual" : "error", dispatcher, signal,
        headers: { "User-Agent": "TurboWorld/1.0 camera snapshot" },
      });
      if (response.ok) return response;
      const wait = retryDelayMs(response.headers.get("retry-after"), now());
      if (response.status === 429 || wait)
        backoff.set(origin, Math.max(backoff.get(origin) || 0, now() + (wait || 60_000)));
      void response.body?.cancel().catch(() => {});
      // SCT issues a same-station ticket. Never forward Location.
      // The resolver reconstructs the exact second URL and the origin is
      // checked again above. A second redirect always fails.
      if (resolveTicket && response.status === 302 && !response.headers.has("retry-after")) {
        const next = resolveTicket(response.headers.get("location"));
        if (next) return fetchPart(next, method);
      }
      // This service never solicits credentials. Do not turn an access
      // challenge into a transient server error that gets polled.
      if (response.status === 401) status = 403;
      else if ([403, 404, 410, 429].includes(response.status)) status = response.status;
      throw new Error("Unavailable camera");
    }
    try {
      const response = await fetchPart(source.url, "GET", source.resolveTicket);
      const body = await source.decode(response, now, url => fetchPart(url, "HEAD"));
      return { body, at: now(), status: 200, modifiedAt: source.fileDate?.(response, now()) };
    } catch (error) {
      return { at: now(), status, satellite: error instanceof SatelliteWait,
        staleAt: error instanceof StaleCameraFile ? error.time : undefined };
    }
  }

  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET") {
      res.statusCode = 405;
      res.setHeader("Allow", "GET");
      return res.end();
    }
    const id = /^[^?]*\?station=([a-zA-Z0-9-]{1,24})$/.exec(req.url)?.[1];
    const source = id && resolve(id);
    if (!source) {
      res.statusCode = 400;
      return res.end();
    }
    const origin = new URL(source.url).origin;
    const retryAfter = () => Math.ceil(((backoff.get(origin) || 0) - now()) / 1000);
    let result = cache.get(id);
    if (!result || now() - result.at >= (result.body ? source.lifetimeMs : failureCacheMs)) {
      const wait = retryAfter();
      if (wait > 0) {
        res.statusCode = 429;
        res.setHeader("Retry-After", wait);
        return res.end();
      }
      if (!pending.has(id)) pending.set(id, read(source, origin).then(value => {
        cache.set(id, value);
        return value;
      }).finally(() => pending.delete(id)));
      result = await pending.get(id);
    }
    res.statusCode = result.status;
    if (result.body) {
      if (result.modifiedAt) res.setHeader("Last-Modified", result.modifiedAt);
      res.setHeader("Content-Type", source.contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", cacheHeader({
        updatedAt: new Date(result.at).toISOString(), cached: true,
      }, source.lifetimeMs, now()));
    } else {
      // Let static previews distinguish a missing local function from a
      // station that has disappeared from the operator's directory.
      if (result.status === 404) res.setHeader("X-Camera-Station", id);
      if (result.satellite) res.setHeader("X-Camera-Wait", "satellite");
      if (result.staleAt) res.setHeader("X-Camera-Stale-At", result.staleAt);
      // Retrying a cached failure cannot reach the station. Advertise
      // only the remaining time, keeping any longer operator limit.
      const cached = result.status === 503 || result.status === 429
        ? Math.ceil((result.at + failureCacheMs - now()) / 1000) : 0;
      const wait = Math.max(cached, retryAfter());
      if (wait > 0) res.setHeader("Retry-After", wait);
    }
    res.end(result.body);
  };
}
