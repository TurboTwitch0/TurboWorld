// Registration happens only while constructing the bundled operator index.
// Saved observations and custom cameras cannot opt into background playlist
// requests or automatic fallback by copying an ID or a network name.
const published = new WeakMap();

/** @param {import("./types").Camera} camera */
export function registerPublishedStream(camera) {
  const data = camera.details;
  if (!data || data.mediaType !== "hls") return;
  published.set(data, { network: data.network, url: data.streamUrl, still: data.snapshotUrl });
}

/** @param {import("./types").Camera | undefined} camera */
export function publishedNetwork(camera) {
  const data = camera?.details;
  const entry = data && published.get(data);
  if (entry && entry.url === data.streamUrl && entry.still === data.snapshotUrl)
    return entry.network;
}
