import { EnvHttpProxyAgent, fetch } from "undici";
import { cacheHeader } from "./feedTiming.js";
import { retryDelayMs } from "../src/feed-state.js";

const useProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
const dispatcher = useProxy ? new EnvHttpProxyAgent() : undefined;

// Only handle a station resolved by a bundled camera list. Never forward
// caller-supplied URLs, credentials, headers or redirects. All maps are
// bounded by station count or by the fixed number of operator origins.
export function cameraEndpoint(resolve, request = fetch, now = Date.now) {
  const cache = new Map();
  const pending = new Map();
  const backoff = new Map();

  async function read(source, origin) {
    try {
      const response = await request(source.url, {
        redirect: "error", dispatcher, signal: AbortSignal.timeout(10_000),
        headers: { "User-Agent": "TurboWorld/1.0 camera snapshot" },
      });
      if (!response.ok) {
        const wait = retryDelayMs(response.headers.get("retry-after"), now());
        if (response.status === 429 || wait)
          backoff.set(origin, Math.max(backoff.get(origin) || 0, now() + (wait || 60_000)));
        void response.body?.cancel().catch(() => {});
        return { at: now(), status: [403, 404, 410, 429].includes(response.status) ? response.status : 503 };
      }
      const body = await source.decode(response, now);
      return { body, at: now(), status: 200 };
    } catch {
      return { at: now(), status: 503 };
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
    if (!result || now() - result.at >= (result.body ? source.lifetimeMs : 30_000)) {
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
      res.setHeader("Content-Type", source.contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", cacheHeader({
        updatedAt: new Date(result.at).toISOString(), cached: true,
      }, source.lifetimeMs, now()));
    } else {
      const wait = retryAfter();
      if (wait > 0) res.setHeader("Retry-After", wait);
    }
    res.end(result.body);
  };
}
