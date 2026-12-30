// Optional, same-origin metadata only. No operator requests happen while a
// visitor browses the map or searches. See scripts/build_camera_directory.py.
import bc from "./camera-data/drivebc.json" with { type: "json" };
import hk from "./camera-data/hong-kong.json" with { type: "json" };
import seattle from "./camera-data/seattle.json" with { type: "json" };
import qld from "./camera-data/queensland.json" with { type: "json" };
import finland from "./camera-data/finland.json" with { type: "json" };
import iceland from "./camera-data/iceland.json" with { type: "json" };
import norway from "./camera-data/norway.json" with { type: "json" };
import iowa from "./camera-data/iowa.json" with { type: "json" };
import { registerPublishedStream } from "./publishedStreams.js";
import { nationalParks } from "./nationalParkCameras.js";

/** @typedef {import("./types").Camera} Camera */

// Bind proof to the operator ID AND media path. A reassigned intersection
// must not inherit playback evidence for its previous stream.
const decodedSeattle = new Map([
  ["0230", "Harbor_SW_Spokane_EW"], ["0261", "Alaskan_Wall"],
  ["0302", "2_Pike_NS"], ["0303", "2_Pike_EW"],
  ["0389", "Alaskan_Union"], ["0432", "Bridge_N_38"],
]);
const decodedIowa = new Map([
  ["dqtv37", "cedarrapids"], ["bntv01", "ames"], ["dmtv028", "ankeny"],
  ["cbtv67", "councilbluffs"], ["wltv02", "waterloo"], ["crtv33", "cedarrapids"],
]);
const decodedNorway = new Set([
  "1029002_1", "0329007_1", "3001093_1", "1829016_2", "3000078_2", "3000806_1",
]);

function videoDetails(verified, liveVerifiedAt) {
  return {
    playbackOnly: true,
    ...(verified && {
      continuousLive: true, livePlaybackVerified: true, liveVerifiedAt,
      verificationMethod: "Advancing video clocks and decoded frames in Chromium and WebKit",
    }),
  };
}

const networks = {
  nps: {
    source: "National Park Service", region: "us-parks",
    country: "United States", continent: "North America", retrieved: "2026-12-30",
  },
  vegvesen: {
    source: "Statens vegvesen · Norwegian Public Roads Administration", region: "norway",
    country: "Norway", continent: "Europe", retrieved: norway.retrieved,
    page: "https://dataut.vegvesen.no/en/dataset/webkamera",
  },
  iowa: {
    source: "Iowa DOT", region: "iowa",
    country: "United States", continent: "North America", retrieved: iowa.retrieved,
    page: "https://data.iowadot.gov/datasets/c4063f200a7b4da5826e2ac86c677cf5_0/explore",
  },
  sdot: {
    source: "Seattle Department of Transportation", region: "seattle",
    country: "United States", continent: "North America", retrieved: seattle.retrieved,
    page: "https://web.seattle.gov/travelers/",
  },
  drivebc: {
    source: "DriveBC · Province of British Columbia", region: "british-columbia",
    country: "Canada", continent: "North America", retrieved: bc.retrieved,
    page: "https://www.drivebc.ca/",
  },
  hktd: {
    source: "© Government of the Hong Kong SAR · Transport Department", region: "hong-kong",
    country: "Hong Kong", continent: "Asia", retrieved: hk.retrieved,
    page: "https://data.gov.hk/en-data/dataset/hk-td-tis_2-traffic-snapshot-images",
  },
  qld: {
    source: "© State of Queensland · Transport and Main Roads", region: "queensland",
    country: "Australia", continent: "Oceania", retrieved: qld.retrieved,
    page: "https://qldtraffic.qld.gov.au/",
  },
  fintraffic: {
    source: "Fintraffic / Digitraffic", region: "finland",
    country: "Finland", continent: "Europe", retrieved: finland.retrieved,
    page: "https://www.digitraffic.fi/en/road-traffic/#weather-cameras",
  },
  irca: {
    source: "Icelandic Road and Coastal Administration (IRCA)", region: "iceland",
    country: "Iceland", continent: "Europe", retrieved: iceland.retrieved,
    page: "https://umferdin.is/en",
  },
};

/** @type {Camera[]} */
export const publicCameras = [];

function add(network, code, lat, lon, title, description, streamUrl, refreshSeconds, extra = {}) {
  const { source, region, country, continent, retrieved } = networks[network];
  const page = extra.providerUrl || networks[network].page;
  /** @type {Camera} */
  const camera = {
    id: network + "-" + code, kind: "cameras", lat, lon, title, description, source, url: page,
    details: {
      region, country, continent, operator: source, providerUrl: page, streamUrl, code,
      directoryDate: retrieved, network, site: network + ":" + lat + "," + lon,
      ...(refreshSeconds
        ? { mode: "image", mediaType: "snapshot", autoRefresh: true, refreshSeconds }
        : { mode: "video", mediaType: "hls", autoRefresh: false }),
      ...extra,
    },
  };
  registerPublishedStream(camera);
  publicCameras.push(camera);
}

for (const [code, lat, lon, name, media] of seattle.rows) {
  add("sdot", code, lat, lon, "Seattle · " + name, "SDOT traffic camera in Seattle, Washington.",
    `https://61e0c5d388c2e.streamlock.net/live/${media}.stream/playlist.m3u8`, 0,
    videoDetails(decodedSeattle.get(code) === media, "2026-12-30T02:41:23Z"));
}
// The Norwegian selection comes from Live Environment Streams (William
// Ricchiuti). See the in-player NLOD and CC BY credits and docs/camera-sources.md.
for (const [code, lat, lon, name] of norway.rows) {
  add("vegvesen", code, lat, lon, name, "Norway · Road and weather conditions.",
    `https://kamera.vegvesen.no/public/${code}/manifest.m3u8`, 0,
    videoDetails(decodedNorway.has(code), "2026-12-30T03:13:25Z"));
}
for (const [code, lat, lon, name, server, image] of iowa.rows) {
  add("iowa", code, lat, lon, name, "Iowa DOT · Traffic camera with a same-station snapshot.",
    `https://video.iowadot.gov/hls/${server}/${code}lb/playlist.m3u8`, 0, {
      ...videoDetails(decodedIowa.get(code) === server, "2026-12-30T03:14:01Z"),
      snapshotUrl: `https://atmsqf.iowadot.gov/SNAPSHOTS/PUBLIC/Metro/${code}${image}.jpeg`,
      autoRefresh: true, refreshSeconds: 90, supportsMediaTime: false,
    });
}
for (const [code, lat, lon, name, highway, period] of bc.rows) {
  add("drivebc", code, lat, lon, name,
    highway ? `British Columbia · Highway ${highway} road conditions.` : "British Columbia road conditions.",
    `https://www.drivebc.ca/images/${code}.jpg`, period, { route: highway });
}
for (const [code, lat, lon, name, district] of hk.rows) {
  add("hktd", code, lat, lon, name, `${district} district, Hong Kong · Traffic snapshot.`,
    `https://tdcctv.data.one.gov.hk/${code}.JPG`, 120);
}
for (const [code, lat, lon, name, media] of qld.rows) {
  add("qld", code, lat, lon, name, "QLDTraffic · Queensland road conditions.",
    `https://cameras.qldtraffic.qld.gov.au/${media}.jpg`, 120, { supportsMediaTime: false });
}
for (const [station, lat, lon, name, presets] of finland.rows) {
  for (const preset of presets) {
    const code = station + preset;
    add("fintraffic", code, lat, lon, `${name} · View ${preset}`, "Finnish road weather station " + station,
      `https://weathercam.digitraffic.fi/${code}.jpg`, 600);
  }
}
for (const [code, lat, lon, name, road] of iceland.rows) {
  add("irca", code, lat, lon, name, road ? `Vegagerðin · Iceland road ${road}.` : "Vegagerðin · Iceland.",
    `https://www.vegagerdin.is/vgdata/vefmyndavelar/${code}.jpg`, 600,
    { route: road, supportsMediaTime: false });
}

for (const [park, name, locations] of nationalParks) {
  const providerUrl = `https://www.nps.gov/${park}/learn/photosmultimedia/webcams.htm`;
  for (const [lat, lon, views] of locations) {
    for (const [key, view] of Object.entries(views)) {
      // NPS Air Resources Division cameras run on a separate 15-minute cycle.
      const air = key === "air";
      const image = air ? `featurecontent/ard/webcams/images/${park}large` : `webcams-${park}/${key}`;
      add("nps", park + "-" + key, lat, lon, name + " · " + view,
        name + " National Park · Approximate viewpoint.", `https://www.nps.gov/${image}.jpg`,
        air ? 900 : 120, { supportsMediaTime: false, providerUrl });
    }
  }
}

// Some operators use the same caption for separate viewpoints. Include the
// operator's ID in those titles so the choices also have unique spoken names.
const seen = new Set();
const ambiguous = new Set();
for (const { title } of publicCameras) {
  if (seen.has(title)) ambiguous.add(title);
  seen.add(title);
}
for (const camera of publicCameras) {
  if (ambiguous.has(camera.title)) camera.title += " · " + camera.details.code;
}
