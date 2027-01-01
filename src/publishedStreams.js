// Registration happens only while constructing the bundled operator index.
// Saved observations and custom cameras cannot opt into background playlist
// requests or automatic fallback by copying an ID or a network name.
const published = new WeakMap();
const previews = new WeakMap();

// A dedicated thumbnail is the same view at a smaller size. Use only the
// exact operator pair registered by the directory, even after an import.
/** @param {import("./types").Camera} camera */
export function compactPhoto(camera) {
  const data = camera.details;
  const entry = data && previews.get(data);
  if (entry && entry.url === data.streamUrl && entry.image === data.imageUrl && data.mediaType === "snapshot")
    return entry.image;
}

/** @param {import("./types").Camera} camera */
export function fotoWebcamPage(camera) {
  const d = camera.details;
  if (d?.network !== "fweu") return;
  const page = "https://www.foto-webcam.eu/webcam/" + d.code + "/";
  if (page === d.providerUrl && compactPhoto(camera) === page + "current/400.jpg" &&
      d.streamUrl === page + "current/720.jpg") return page;
}

/** @param {import("./types").Camera} camera */
export function registerPublishedStream(camera) {
  const data = camera.details;
  if (data?.mediaType === "snapshot" && typeof data.imageUrl === "string")
    previews.set(data, { url: data.streamUrl, image: data.imageUrl });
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
