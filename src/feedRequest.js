const HOSTED_API_ORIGIN = "https://turboworld.vercel.app";
function hostedAddress(address, pageOrigin) {
  // A static preview can serve the frontend without Vercel's API functions.
  // Only these fixed, read-only application routes have a hosted fallback.
  if (
    typeof address !== "string" ||
    !/^\/api\/(?:feed|markets|country|storms)(?:\?|$)/.test(address)
  )
    return null;
  if (!pageOrigin || pageOrigin === HOSTED_API_ORIGIN || address.includes("#")) return null;
  try {
    if (!["http:", "https:"].includes(new URL(pageOrigin).protocol))
      return null;
    if (new URL(pageOrigin).origin === HOSTED_API_ORIGIN) return null;
    return HOSTED_API_ORIGIN + address;
  } catch {
    return null;
  }
}

/**
 * Browser-compatible cancellation and a fixed hosted route for static previews.
 * Source-unavailable JSON is preserved; alternate routing never fabricates data.
 * @param {string} address
 * @param {{signal?:AbortSignal, timeoutMs?:number, cache?:RequestCache, fetchRequest?:typeof fetch, pageOrigin?:string}} [options]
 */
export async function requestFeed(
  address,
  {
    signal,
    timeoutMs = 20000,
    cache = "default",
    fetchRequest = globalThis.fetch,
    pageOrigin = globalThis.location?.origin,
  } = {},
) {
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const hosted = hostedAddress(address, pageOrigin);
  // During navigation WebKit rejects pending reads with "Load failed"
  // before pagehide. Only keep this listener for a preview request in flight.
  if (hosted) globalThis.addEventListener?.("beforeunload", cancel, { once: true });
  globalThis.addEventListener?.("pagehide", cancel, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const candidates = hosted ? [address, hosted] : [address];
    for (let index = 0; index < candidates.length; index++) {
      if (controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
      const canFallback = () => index + 1 < candidates.length &&
        !globalThis.document?.hidden && globalThis.navigator?.onLine !== false;
      let response;
      try {
        // Preserve Window/WorkerGlobalScope as the receiver. Some Safari and
        // embedded-browser fetch implementations reject extracted calls.
        response = await fetchRequest.call(globalThis, candidates[index], {
          signal: controller.signal,
          cache,
          ...(index ? { credentials: "omit" } : {}),
        });
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError" || !canFallback()) throw error;
        continue;
      }
      let result;
      try {
        result = await response.json();
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError") throw error;
        // A static host may serve its index instead of an API function.
        // Never route around an HTTP access denial or a rate limit.
        if (canFallback() && (response.ok || [404, 405].includes(response.status))) continue;
        if (response.status === 429 || (response.status === 503 && response.headers.has("Retry-After"))) {
          return { response, result: {
            source: "Feed service", status: "unavailable", items: [],
            updatedAt: new Date().toISOString(),
            error: `The feed service is busy (HTTP ${response.status}). It will retry automatically.`,
          } };
        }
        throw new Error(
          `The feed service returned an unreadable response (HTTP ${response.status}). It will retry automatically.`,
        );
      }
      if (controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
      const path = address.split("?")[0];
      const readable =
        path === "/api/country"
          ? Array.isArray(result?.indicators) && (result.status === "unavailable" || result.country?.code === new URLSearchParams(address.split("?")[1]).get("code"))
          : path === "/api/storms"
            ? Array.isArray(result?.storms) && result.geojson?.type === "FeatureCollection"
            : Array.isArray(result?.items);
      if (!readable || !["live", "available", "unavailable"].includes(result?.status)) {
        if (canFallback() && [404, 405].includes(response.status)) continue;
        throw new Error(
          "The source returned no readable observations. It will retry automatically.",
        );
      }
      if (path === "/api/feed") {
        const params = new URLSearchParams(address.split("?")[1]);
        const kind = params.get("kind");
        if (["weather", "airQuality", "flights"].includes(kind) &&
            (result.status !== "unavailable" || result.items.length)) {
          const matches = (location) => ["lat", "lon"].every(axis => {
            if (!params.has(axis)) return true;
            const value = Math.round(Number(params.get(axis)) * 1000) / 1000;
            return Number.isFinite(location?.[axis]) && Math.abs(location[axis] - value) < 0.00001;
          });
          // Legacy flight responses sometimes omit the scan center. A
          // supplied center always has to match, including stale snapshots.
          if ((result.center && !matches(result.center)) ||
              (kind !== "flights" && result.items.some(item => !matches(item)))) {
            throw new Error("The source returned a report for a different location.");
          }
        }
      }
      // An actual provider outage must remain visible, with its retry headers.
      // A second host is not a way to turn unavailable source data into LIVE.
      if (!response.ok && result.status !== "unavailable")
        throw new Error(
          result.error || "Source request failed. It will retry automatically.",
        );
      return { response, result };
    }
    throw new Error(
      "The feed service could not be reached. It will retry automatically.",
    );
  } catch (error) {
    if (timedOut)
      throw new Error(
        "The source took too long to respond. Retrying automatically.",
      );
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    globalThis.removeEventListener?.("pagehide", cancel);
    if (hosted) globalThis.removeEventListener?.("beforeunload", cancel);
  }
}
