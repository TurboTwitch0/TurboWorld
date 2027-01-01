// Limit decoded bytes even when the origin omits Content-Length or sends
// compressed, chunked or endless content. Used by server and browser.
// HLS playlist origins serve several MIME types. For those only, pass null
// and verify the mandatory #EXTM3U marker in the bounded result instead.
/** @param {Response} response @param {number} pageLimit @param {string | null} expectedType */
export async function readCameraListing(response, pageLimit, expectedType = "text/html") {
  return new TextDecoder().decode(await readCameraBytes(response, pageLimit, expectedType));
}

/** @param {Response} response @param {number} pageLimit @param {string | null} expectedType */
export async function readCameraBytes(response, pageLimit, expectedType) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing camera index");
  try {
    const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if ((expectedType !== null && type !== expectedType) ||
        Number(response.headers.get("content-length")) > pageLimit)
      throw new Error("Unexpected camera index response");
    const bytes = new Uint8Array(pageLimit);
    let used = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) return bytes.subarray(0, used);
      if (used + value.length > pageLimit) throw new Error("Camera page too large");
      bytes.set(value, used);
      used += value.length;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
