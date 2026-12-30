// Iowa DOT's CC0 Traffic Cameras dataset includes each camera's coordinates,
// image and HLS URLs. Use only entries checked in both browser engines.
// https://iowadot.gov/travel-tools/iowa-511/511-data-feeds
const catalogue = "https://data.iowadot.gov/datasets/c4063f200a7b4da5826e2ac86c677cf5_0/explore";
const stations = [
  {
    code: "cbtv20", server: "councilbluffs", lat: 41.259584, lon: -95.91985,
    title: "Council Bluffs · Missouri River", road: "I-480 at the Missouri River bridge",
  },
  {
    code: "qctv33", server: "quadcities", lat: 41.519321, lon: -90.512012,
    title: "Quad Cities · Mississippi River", road: "I-74 at the Mississippi River bridge",
  },
  {
    code: "dmtv014", server: "ankeny", lat: 41.591749, lon: -93.681601,
    title: "Des Moines · Polk Boulevard", road: "I-235 at Polk Boulevard",
  },
  {
    code: "d2tv02", server: "ames", lat: 43.148179, lon: -93.356222, reserve: true,
    title: "Clear Lake · I-35", road: "I-35 at US 18 near Clear Lake",
  },
  {
    code: "cbtv01", server: "councilbluffs", lat: 41.231067, lon: -95.908499, reserve: true,
    title: "I-80 · Missouri River", road: "I-80 at the Missouri River bridge in Council Bluffs",
    verifiedAt: "2026-12-30T05:42:07Z",
  },
  {
    code: "ictv17", server: "cedarrapids", lat: 41.818836, lon: -91.654408, reserve: true,
    title: "I-380 · Iowa River", road: "I-380 at the Iowa River crossing north of North Liberty",
  },
  // Preserve saved Blair links and wall tiles at the same crossing. The
  // operator still updates its still image while video is unavailable.
  {
    code: "d4tv03", lat: 41.550951, lon: -96.099711,
    title: "US 30 · Missouri River", road: "US 30 at the Missouri River crossing near Blair",
  },
];

// Keep a few options in a separate operator network for a road feed outage.
export const iowaReserves = new Set(stations.filter(s => s.reserve).map(s => "iowa-" + s.code));

const entries = stations.map(({ code, server, lat, lon, title, road, reserve, verifiedAt }) => {
  const url = `https://511ia.org/@${lon},${lat},14?show=normalCameras`;
  const snapshotUrl = `https://atmsqf.iowadot.gov/SNAPSHOTS/PUBLIC/Metro/${code}hd.jpeg`;
  return {
    id: "iowa-" + code, kind: "cameras", source: "Iowa DOT", title, lat, lon, url,
    description: `Traffic on ${road}. The operator can change the viewing direction.`,
    details: {
      ...(server ? {
        mode: "video", mediaType: "hls", continuousLive: true, snapshotUrl,
        streamUrl: `https://video.iowadot.gov/hls/${server}/${code}lb/playlist.m3u8`,
        livePlaybackVerified: true,
        liveVerifiedAt: verifiedAt ?? (reserve ? "2026-12-29T20:12:07Z" : "2026-12-29T19:17:02Z"),
        verificationMethod: "Advancing displayed frames and media clocks in Chromium and WebKit",
      } : {
        mode: "image", mediaType: "snapshot", streamUrl: snapshotUrl,
      }),
      operator: "Iowa Department of Transportation", providerUrl: url, metadataUrl: catalogue,
      country: "United States", continent: "North America", region: "iowa",
      // The official still host does not expose response headers to the app.
      autoRefresh: true, refreshSeconds: 90, supportsMediaTime: false,
    },
  };
});

export const iowaCameras = entries.filter(c => c.details.mediaType === "hls");
export const iowaSnapshots = entries.filter(c => c.details.mediaType === "snapshot");

/** @param {import("./types").Camera} camera */
export function isIowaRoad(camera) {
  return camera.source === "Iowa DOT" && camera.kind === "cameras" &&
    iowaCameras.some(item => item.id === camera.id &&
      item.details.streamUrl === camera.details?.streamUrl &&
      item.details.snapshotUrl === camera.details?.snapshotUrl);
}
