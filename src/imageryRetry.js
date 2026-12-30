// Cesium derives a Resource per tile. Limit retries across the whole layer,
// including the case where panning asks for the same missing tile again.
export function imageryRetryBudget() {
  const recent = new Map();
  return (url, error, now = performance.now()) => {
    if (typeof url !== "string" || !/\/MapServer\/tile\/\d+\/\d+\/\d+(?:\?|$)/.test(url)) return 0;
    const status = error?.statusCode;
    if (status != null && ![0, 408, 500, 502, 503, 504].includes(status)) return 0;
    const headers = error?.responseHeaders;
    if (headers && (typeof headers === "string" ? /^retry-after\s*:/im.test(headers) :
      Object.keys(headers).some(name => name.toLowerCase() === "retry-after"))) return 0;
    for (const [key, at] of recent) if (now - at >= 30_000) recent.delete(key);
    if (recent.size >= 3 || recent.has(url)) return 0;
    recent.set(url, now);
    return 400 + (recent.size - 1) * 150;
  };
}
