import { japanFrame, japanStations } from "../lib/japanImages.js";

/** @param {string} id @param {string} page @param {AbortSignal} signal */
export async function requestJapanFrame(id, page, signal, request = fetch) {
  const station = japanStations.get(id);
  if (!station || station.page !== page) throw new Error("Unrecognized camera");
  signal.throwIfAborted();
  const response = await request("/api/japan?station=" + id, {
    signal, credentials: "omit", redirect: "error",
  });
  signal.throwIfAborted();
  if (!response.ok) return { response };
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Missing camera index");
  }
  const data = await response.json();
  signal.throwIfAborted();
  if (data?.station !== id) throw new Error("Station changed");
  // Both the folder and the host come from the local operator directory.
  // Even a damaged API response cannot direct the browser to another URL.
  return { response, frame: japanFrame(station, data.stamp) };
}
