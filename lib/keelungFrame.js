// Keelung publishes a stream of JPEG images. Read just the first complete
// picture. In particular, never call .blob() on the unbounded response.
const headerLimit = 2048;
const frameLimit = 512 * 1024;

/** @param {Response} response */
export async function firstKeelungFrame(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing camera body");
  try {
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !/^multipart\/x-mixed-replace\s*;/i.test(type))
      throw new Error("Expected camera image stream");
    const header = new Uint8Array(headerLimit);
    let used = 0, written = 0;
    let frame;
    for (;;) {
      let { value, done } = await reader.read();
      if (done) throw new Error("Incomplete camera image");
      let start = 0;
      while (!frame && start < value.length) {
        if (used === headerLimit) throw new Error("Camera headers too large");
        header[used++] = value[start++];
        if (used < 4 || header[used-4] !== 13 || header[used-3] !== 10 ||
            header[used-2] !== 13 || header[used-1] !== 10) continue;
        const text = new TextDecoder().decode(header.subarray(0, used));
        const length = Number(/^Content-Length:\s*(\d+)\r?$/im.exec(text)?.[1]);
        if (!/^Content-Type:\s*image\/jpeg\r?$/im.test(text) ||
            !Number.isInteger(length) || length < 5 || length > frameLimit)
          throw new Error("Invalid JPEG headers");
        frame = new Uint8Array(length);
      }
      if (!frame) continue;
      const part = value.subarray(start, start + frame.length - written);
      frame.set(part, written);
      written += part.length;
      if (written < frame.length) continue;
      if (frame[0] !== 255 || frame[1] !== 216 || frame[2] !== 255 ||
          frame[written-2] !== 255 || frame[written-1] !== 217)
        throw new Error("Invalid JPEG data");
      return frame;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/** @param {string} code */
export function stationUrl(code) {
  if (!/^[a-f0-9]{8}$/.test(code)) throw new Error("Unknown camera code");
  return "https://cctv.klcg.gov.tw/" + code;
}
