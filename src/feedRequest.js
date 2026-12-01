const HOSTED_API_ORIGIN = "https://turboworld.vercel.app";
function hostedAddress(address, pageOrigin) {
  // A static preview can serve the frontend without Vercel's API functions.
  // Only these fixed, read-only application routes have a hosted fallback.
  if (
    typeof address !== "string" ||
    !/^\/api\/(?:feed|markets)(?:\?|$)/.test(address)
  )
    return null;
  if (!pageOrigin || pageOrigin === HOSTED_API_ORIGIN) return null;
  try {
    if (!["http:", "https:"].includes(new URL(pageOrigin).protocol))
      return null;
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
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const hosted = hostedAddress(address, pageOrigin);
    const candidates = hosted ? [address, hosted] : [address];
    for (let index = 0; index < candidates.length; index++) {
      const canFallback = index + 1 < candidates.length;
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
        if (controller.signal.aborted || !canFallback) throw error;
        continue;
      }
      let result;
      try {
        result = await response.json();
      } catch (error) {
        if (controller.signal.aborted) throw error;
        if (canFallback) continue;
        throw new Error(
          `The feed service returned an unreadable response (HTTP ${response.status}). It will retry automatically.`,
        );
      }
      if (!Array.isArray(result?.items)) {
        if (canFallback && [404, 405].includes(response.status)) continue;
        throw new Error(
          "The source returned no readable observations. It will retry automatically.",
        );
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
  }
}
