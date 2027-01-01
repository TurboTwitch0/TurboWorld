// Optional, same-origin metadata only. No operator requests happen while a
// visitor browses the map or searches. See scripts/build_camera_directory.py.
import streamChecks from "./camera-data/stream-checks.json" with { type: "json" };
import metno from "./camera-data/metno.json" with { type: "json" };
import chmi from "./camera-data/chmi.json" with { type: "json" };
import { galicia, galiciaPhoto } from "../lib/galiciaPhotos.js";
import aviation from "./camera-data/avwx.json" with { type: "json" };
import fields from "./camera-data/avwx-airfields.json" with { type: "json" };
import swiss from "./camera-data/meteoswiss.json" with { type: "json" };
import fotoWebcams from "./camera-data/fweu.json" with { type: "json" };
import bc from "./camera-data/drivebc.json" with { type: "json" };
import hk from "./camera-data/hong-kong.json" with { type: "json" };
import calgary from "./camera-data/calgary.json" with { type: "json" };
import seattle from "./camera-data/seattle.json" with { type: "json" };
import seattleChecks from "./camera-data/seattle-reviews.json" with { type: "json" };
import maryland from "./camera-data/maryland.json" with { type: "json" };
import qld from "./camera-data/queensland.json" with { type: "json" };
import finland from "./camera-data/finland.json" with { type: "json" };
import iceland from "./camera-data/iceland.json" with { type: "json" };
import norway from "./camera-data/norway.json" with { type: "json" };
import iowaChecks from "./camera-data/iowa-reviews.json" with { type: "json" };
import iowa from "./camera-data/iowa.json" with { type: "json" };
import spain from "./camera-data/spain.json" with { type: "json" };
import lyon from "./camera-data/lyon.json" with { type: "json" };
import { catalonia, sctStation } from "../lib/sctStations.js";
import luxembourg from "./camera-data/luxembourg.json" with { type: "json" };
import { keelung, stationMedia } from "../lib/keelungStations.js";
import { antarcticStations } from "../lib/antarcticStations.js";
import { japan, japanStations } from "../lib/japanImages.js";
import { registerPublishedStream } from "./publishedStreams.js";
import { airViews, parkStation } from "../lib/parkAir.js";
import { nationalParks } from "./nationalParkCameras.js";
import rivers from "./camera-data/rivers.json" with { type: "json" };
import { slopeStations } from "./geonetArchive.js";
import { arsoDate, arsoStations } from "../lib/arsoImages.js";
import { ltaCameras } from "./singaporeCameras.js";
import { ingvStations } from "../lib/ingvImages.js";
import { airfieldCameraPages } from "./airfieldPages.js";

/** @typedef {import("./types").Camera} Camera */

// Only a video decoded on both engines earns a verification date. Require
// both the published station ID and its exact operator URL. A new media
// path must not inherit a previous stream's playback evidence.
export function videoDetails(id, url) {
  const record = streamChecks[id];
  return {
    playbackOnly: true,
    ...(record?.url === url && record?.checked && {
      continuousLive: true, livePlaybackVerified: true, liveVerifiedAt: record.checked,
      verificationMethod: "Advancing video clocks and decoded frames in Chromium and WebKit",
    }),
  };
}

const japanInfo = { region: "japan", country: "Japan", continent: "Asia", retrieved: japan.retrieved };
const networks = {
  lta: {
    source: "Land Transport Authority · Singapore", region: "singapore", country: "Singapore", continent: "Asia",
    retrieved: "2026-12-30", page: "https://data.gov.sg/datasets/d_6cdb6b405b25aaaacbaf7689bcc6fae0/view",
  },
  dgt: {
    source: "Dirección General de Tráfico (DGT)", region: "spain", country: "Spain", continent: "Europe",
    retrieved: spain.retrieved, page: "https://nap.dgt.es/es/dataset/camaras-dgt-datex2-v3-7",
  },
  sct: {
    source: "Servei Català de Trànsit", region: "catalonia", country: "Spain", continent: "Europe",
    retrieved: catalonia.retrieved,
    page: "https://analisi.transparenciacatalunya.cat/Transport/C-meres-de-tr-nsit-a-les-carreteres-de-Catalunya/3tzz-6b9y",
  },
  lyon: {
    source: "Métropole de Lyon · CRITER", region: "france", country: "France", continent: "Europe",
    retrieved: lyon.retrieved, page: "https://data.grandlyon.com/portail/fr/jeux-de-donnees/cameras-web-criter-metropole-lyon/info",
  },
  cita: {
    source: "Administration des ponts et chaussées · CITA", region: "luxembourg",
    country: "Luxembourg", continent: "Europe", retrieved: luxembourg.retrieved,
  },
  arso: {
    source: "Vir: ARSO", region: "slovenia", country: "Slovenia", continent: "Europe", retrieved: arsoDate,
  },
  fweu: {
    source: "www.foto-webcam.eu", continent: "Europe", retrieved: fotoWebcams.retrieved,
  },
  eso: {
    source: "ESO · European Southern Observatory", region: "chile", country: "Chile",
    continent: "South America", retrieved: "2026-12-30", page: "https://www.eso.org/public/outreach/webcams/",
  },
  ismar: {
    source: "CNR-ISMAR via GARR TV", region: "italy", country: "Italy", continent: "Europe",
    retrieved: "2026-12-30",
  },
  ingv: {
    source: "INGV · Osservatorio Etneo", region: "italy", country: "Italy", continent: "Europe",
    retrieved: "2026-12-30",
  },
  geoslope: {
    source: "GeoNet · Fox Glacier Valley", region: "new-zealand",
    country: "New Zealand", continent: "Oceania", retrieved: "2026-12-30",
    page: "https://www.geonet.org.nz/landslide/fox-glacier-valley",
  },
  usap: {
    source: "United States Antarctic Program", region: "antarctica",
    country: "Antarctica", continent: "Antarctica", retrieved: "2026-12-30",
  },
  jma: { ...japanInfo, source: "Japan Meteorological Agency" },
  moej: { ...japanInfo, source: "Ministry of the Environment, Japan · Biodiversity Center" },
  jcg: { ...japanInfo, source: "Japan Coast Guard · MICS" },
  klcg: {
    source: "Keelung City Government · Department of Transportation", region: "taiwan",
    country: "Taiwan", continent: "Asia", retrieved: keelung.retrieved,
    page: "https://data.gov.tw/en/datasets/59458",
  },
  usgs: {
    source: "U.S. Geological Survey", region: "us-water",
    country: "United States", continent: "North America", retrieved: rivers.retrieved,
  },
  nps: {
    source: "National Park Service", region: "us-parks",
    country: "United States", continent: "North America", retrieved: "2026-12-30",
  },
  dwd: {
    source: "Deutscher Wetterdienst (DWD)", region: "germany",
    country: "Germany", continent: "Europe", retrieved: "2026-12-30",
    page: "https://www.dwd.de/DE/wetter/wetterundklima_vorort/wetterkameras/wetter_cams.html",
  },
  avwx: {
    source: "AviationWX.org", region: "airfields", continent: "North America",
    retrieved: aviation.retrieved, page: "https://aviationwx.org/",
  },
  meteoswiss: {
    source: "MeteoSwiss", region: "switzerland",
    country: "Switzerland", continent: "Europe", retrieved: swiss.retrieved,
    page: "https://www.meteoswiss.admin.ch/services-and-publications/applications/measurement-values.html",
  },
  metno: {
    source: "MET Norway · Norwegian Meteorological Institute", region: "norway",
    country: "Norway", continent: "Europe", retrieved: metno.retrieved,
    page: "https://obs-view.met.no/obswebcam/",
  },
  chmi: {
    source: "ČHMÚ · Český hydrometeorologický ústav", region: "czechia",
    country: "Czechia", continent: "Europe", retrieved: chmi.retrieved,
    page: "https://produkty.chmi.cz/webkamery/",
  },
  galicia: {
    source: "MeteoGalicia",
    region: "galicia", country: "Spain", continent: "Europe", retrieved: galicia.retrieved,
    page: "https://www.meteogalicia.gal/web/observacion/camaras",
  },
  npolar: {
    source: "C. Pedersen · Norwegian Polar Institute", region: "norway",
    country: "Norway", continent: "Europe", retrieved: "2026-12-30",
    page: "https://data.npolar.no/dataset/9fd6dae0-863b-11e2-8036-005056ad0004",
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
  mdsha: {
    source: "State of Maryland · MDOT SHA / CHART", region: "maryland",
    country: "United States", continent: "North America", retrieved: maryland.retrieved,
  },
  calgary: {
    source: "City of Calgary", region: "alberta",
    country: "Canada", continent: "North America", retrieved: calgary.retrieved,
    page: "https://data.calgary.ca/Transportation-Transit/Traffic-Cameras/k7p9-kppz",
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
export const operatorPages = airfieldCameraPages();

// Preserve old links, watchlists and map positions without opening known
// missing files or substituting an unrelated camera at the same junction.
function addRoadMap(network, code, lat, lon, title, checked, url) {
  const { source, region, country, continent, retrieved } = networks[network];
  operatorPages.push({
    id: network + "-" + code, kind: "cameras", lat, lon, title, source, url,
    description: "Camera unavailable on " + checked + ". Check the operator’s map for nearby traffic.",
    details: {
      mediaType: "external", mode: "external", autoRefresh: false, providerUrl: url,
      region, country, continent, operator: source, network, code, directoryDate: retrieved,
      site: network + ":" + lat + "," + lon,
    },
  });
}

function add(network, code, lat, lon, title, description, streamUrl, refreshSeconds, extra = {}) {
  const { source, region, country, continent, retrieved } = networks[network];
  const page = extra.providerUrl || networks[network].page;
  const id = network + "-" + code;
  /** @type {Camera} */
  const camera = {
    id, kind: "cameras", lat, lon, title, description, source, url: page,
    details: {
      region, country, continent, operator: source, providerUrl: page, streamUrl, code,
      directoryDate: retrieved, network, site: network + ":" + lat + "," + lon,
      ...(refreshSeconds
        ? { mode: "image", mediaType: "snapshot", autoRefresh: true, refreshSeconds }
        : { mode: "video", mediaType: "hls", autoRefresh: false, ...videoDetails(id, streamUrl) }),
      ...extra,
    },
  };
  registerPublishedStream(camera);
  publicCameras.push(camera);
}

// Only the operator's public, pre-sized JPEGs. The reviewed catalogue
// IDs also connect an airport card to its cameras without guessing a code.
const airportIds = new Map(Object.entries(fields).map(([id, [key, ident]]) => [key, { id, ident }]));
for (const [code, lat, lon, view, name, cc, state, icao, faa] of aviation.rows) {
  const [field, index] = code.split("-");
  const match = airportIds.get(field);
  if (!match) throw new Error("Missing reviewed airfield for " + code);
  const country = cc === "CA" ? "Canada" : "United States";
  add("avwx", code, lat, lon, name + " · " + view,
    state + " · " + country + ". Airport weather photo. Use official reports for flight planning.",
    `https://api.aviationwx.org/v1/airports/${field}/webcams/${index}/image?size=720`, 900, {
      country, location: state, playerOnlyImage: true, airfieldId: match.id, view,
      ident: match.ident, ...(icao && { icao }), ...(faa && { faa }),
      providerUrl: "https://" + field + ".aviationwx.org/",
    });
}

for (const [code, lat, lon, name, key, altitude] of swiss.rows) {
  add("meteoswiss", code, lat, lon, name + " · " + code,
    "Switzerland · Weather panorama at " + altitude + " m. Fog and snow can obscure the view.",
    "https://backend.roundshot.com/cams/" + key + "/thumbnail", 600,
    { playerOnlyImage: true,
      providerUrl: networks.meteoswiss.page + "#param=messnetz-webcams&station=" + code });
}

for (const [code, lat, lon, name, testing] of metno.rows) {
  const note = testing ? "Experimental weather camera. Updates may pause." : "Weather camera. Expect seasonal darkness.";
  add("metno", code, lat, lon, name, note,
    "https://obs-view.met.no/obswebcam/last/site1_webcam_" + code + ".jpg", 1800,
    { playerOnlyImage: true, supportsMediaTime: false });
}
for (const [code, lat, lon, name, direction] of chmi.rows) {
  add("chmi", code, lat, lon, name + " · " + direction,
    "Czech Hydrometeorological Institute · Weather camera. Check the time on the image.",
    "https://produkty.chmi.cz/webkamery/input_data/kam/" + code + ".jpg", 600,
    { playerOnlyImage: true, supportsMediaTime: false });
}
for (const [code, lat, lon, name, town] of galicia.rows) {
  const id = "galicia-" + code;
  add("galicia", code, lat, lon, "Galicia · " + name,
    town + ", Spain · Weather station. The operator also supplies a smaller wall image.",
    galiciaPhoto(id), 600, { imageUrl: galiciaPhoto(id + "-wall"), playerOnlyImage: true, supportsMediaTime: false });
}
for (const [code, lat, lon, name, country, height, seconds] of fotoWebcams.rows) {
  const page = "https://www.foto-webcam.eu/webcam/" + code + "/";
  add("fweu", code, lat, lon, name + " · " + country,
    "Weather camera at " + height + " m above sea level. Open the image for the publisher’s full view.",
    page + "current/720.jpg", seconds, {
      imageUrl: page + "current/400.jpg", providerUrl: page, region: country.toLowerCase(),
      country, playerOnlyImage: true, supportsMediaTime: false,
    });
}
for (const [code, lat, lon, name] of catalonia.rows) {
  add("sct", code, lat, lon, name, "Catalonia · First photo from the operator’s road camera sequence.",
    sctStation("sct-" + code).url, 300, { playerOnlyImage: true, supportsMediaTime: false });
}
for (const [code, lat, lon, name, direction] of lyon.rows) {
  add("lyon", code, lat, lon, "Lyon · " + name,
    "Direction: " + direction + ". Road camera in the Lyon metropolitan area.",
    `https://download.data.grandlyon.com/files/rdata/pvo_patrimoine_voirie.pvocameracriter/${code}.JPG`, 300, {
      playerOnlyImage: true, supportsMediaTime: false,
    });
}
for (const [code, lat, lon, name] of spain.rows) {
  add("dgt", code, lat, lon, name, "Spain · DGT road camera. Image times may vary.",
    `https://etraffic.dgt.es/camarasEtraffic/${code}.jpg`, 600, {
      supportsMediaTime: false, playerOnlyImage: true,
    });
}
for (const [code, lat, lon, name] of luxembourg.rows) {
  add("cita", code, lat, lon, name, "Luxembourg · CITA motorway camera.",
    `https://www.cita.lu/info_trafic/cameras/images/cccam_${code}.jpg`, 120, {
      providerUrl: `https://www.cita.lu/webcam/map/${code}`, playerOnlyImage: true,
    });
}
// LTA publishes a rotating subset. The listing identifies a camera, never
// a stable JPEG. Only the selected player resolves a dated operator photo.
for (const { code, lat, lon, name, listing } of ltaCameras.values()) {
  add("lta", code, lat, lon, name + " · " + code,
    "Singapore · LTA traffic camera. Images can lag by up to 25 minutes.",
    listing, 300, { supportsMediaTime: false, playerOnlyImage: true });
}

// Each preset looks out from the VLT platform. Keep the camera site on the
// map even for distant subjects such as the ELT construction site. ESO's
// compact frames are much smaller and can update ahead of the full copies.
for (const [preset, view] of [
  ["1", "Cerro Armazones and ELT"], ["2", "VLT Survey Telescope"],
  ["3", "K0 station"], ["4", "A1 station"], ["5", "G1 station"],
  ["6", "Melipal · UT3"], ["7", "Llullaillaco horizon"], ["99", "Circular fisheye"],
]) {
  add("eso", "vlt" + preset, -24.6272, -70.4046, "Paranal · " + view,
    "Atacama Desert, Chile · View from the VLT platform. The preview can lag by over an hour.",
    "https://www.eso.org/public/archives/static/pano/latest/POI/460x/preset_" + preset + ".jpg",
    1800, { playerOnlyImage: true, supportsMediaTime: false });
}

// Three angles share the Acqua Alta tower in the Adriatic. The fourth
// channel is on the Venice waterfront, at the institute's historic site.
for (const [code, uuid, view] of [
  ["south", "4e96b57f-6b1e-4aa9-8d69-23eb791a78b2", "South"],
  ["west", "018998c7-c166-4f6d-b5a6-77517aea0834", "West"],
  ["underwater", "683360e8-c738-4527-a22b-d1e01c3d522b", "Underwater · 6 m"],
  ["riva", "a4c8fcd5-2eeb-483b-bcda-9568331f33c8", "West"],
]) {
  const shore = code === "riva";
  const title = shore ? "Venice · Riva dei Sette Martiri" : "Acqua Alta · " + view;
  add("ismar", code, shore ? 45.43067 : 45.3142467, shore ? 12.35422 : 12.5082483, title,
    shore ? "West from Palazzina Canonica, Venice. Pin at the institute." :
      "Acqua Alta oceanographic tower off Venice, Italy. " +
      (code === "underwater" ? "Six metres below the surface. Visibility depends on daylight and sea conditions." :
        view + " across the Adriatic Sea."),
    `https://garr.tv/static/streaming-playlists/hls/${uuid}/master.m3u8`, 0, {
      providerUrl: `https://garr.tv/videos/watch/${uuid}`,
    });
}

// Each INGV programme combines several viewpoints. Pin one published
// station per channel and explain the coverage, never a moving camera.
for (const [code, programme, uuid, lat, lon, name, coverage] of [
  ["etna", "Etna", "c6c70a03-e711-4eed-9835-1d02f5a5ec58", 37.719, 15.0036,
    "Mount Etna · Volcano cameras",
    "Visible and thermal views from La Montagnola, Nicolosi and Monte Cagliato. Pin at La Montagnola."],
  ["eolie", "Eolie", "8790a7a8-211c-4794-bcb2-41e24cd2e322", 38.4457, 14.9481,
    "Aeolian Islands · Volcano cameras",
    "Visible and thermal views of Stromboli and Vulcano. Pin at the Lipari observatory."],
]) {
  add("ingv", code, lat, lon, name, coverage,
    `https://garr.tv/static/streaming-playlists/hls/${uuid}/master.m3u8`, 0, {
      providerUrl: `https://www.ct.ingv.it/sezioniesterne/Streaming${programme}.php`,
    });
}
for (const { code, title, lat, lon, listing } of ingvStations.values()) {
  add("ingv", code, lat, lon, title, "Sicily · INGV volcano camera. Observation times on the image are UTC.",
    listing, 180, { playerOnlyImage: true, supportsMediaTime: false, providerUrl: listing });
}
for (const [code, lat, lon, name, media] of seattle.rows) {
  // Keep missing locations searchable and preserve saved IDs. A different
  // media path for this location won't inherit the old outage.
  const review = seattleChecks[code];
  if (review?.media === media) {
    addRoadMap("sdot", code, lat, lon, "Seattle · " + name, review.checked, networks.sdot.page);
    continue;
  }
  add("sdot", code, lat, lon, "Seattle · " + name, "SDOT traffic camera in Seattle, Washington.",
    `https://61e0c5d388c2e.streamlock.net/live/${media}.stream/playlist.m3u8`, 0);
}
for (const [code, lat, lon, name, server] of maryland.rows) {
  add("mdsha", code, lat, lon, name, "Maryland · For viewing current traffic conditions only.",
    "https://strmr" + server + ".sha.maryland.gov/rtplive/" + code + "/playlist.m3u8", 0, {
      providerUrl: "https://chart.maryland.gov/Video/GetVideo/" + code,
    });
}
// Preserve existing station IDs when the publisher switches to stills only.
// A backup is always an image from this exact viewpoint.
for (const [code, lat, lon, name, video] of norway.rows) {
  const still = "https://kamera.atlas.vegvesen.no/api/images/" + code;
  const stream = video ? "https://kamera.vegvesen.no/public/" + code + "/manifest.m3u8" : still;
  add("vegvesen", code, lat, lon, name, "Norway · Road and weather conditions.", stream, video ? 0 : 180, {
    ...(video && { snapshotUrl: still }),
    autoRefresh: true, refreshSeconds: 180, supportsMediaTime: false,
  });
}
// Consult the operator's current paths first. A change to one asset
// restores that asset without silently restoring a broken counterpart.
for (const [code, lat, lon, name, server, image] of iowa.rows) {
  const check = iowaChecks[code];
  const url = `https://511ia.org/@${lon},${lat},14?show=normalCameras`;
  const stream = check?.server === server ? null :
    `https://video.iowadot.gov/hls/${server}/${code}lb/playlist.m3u8`;
  const photo = check?.image === image ? null :
    `https://atmsqf.iowadot.gov/SNAPSHOTS/PUBLIC/Metro/${code}${image}.jpeg`;
  if (!stream && !photo) {
    addRoadMap("iowa", code, lat, lon, name, check.checked, url);
    continue;
  }
  const description = !stream ? "Iowa DOT · Road snapshot. Video was unavailable at the last check." :
    photo ? "Iowa DOT · Traffic camera with a same-station snapshot." : "Iowa DOT · Traffic camera.";
  add("iowa", code, lat, lon, name, description, stream || photo, stream ? 0 : 300, {
    providerUrl: url, supportsMediaTime: false,
    ...(!stream && { playerOnlyImage: true }),
    ...(stream && photo && { snapshotUrl: photo, autoRefresh: true, refreshSeconds: 90 }),
  });
}
for (const [code, lat, lon, name] of calgary.rows) {
  add("calgary", code, lat, lon, "Calgary · " + name, "Alberta · Current road conditions. For traffic monitoring only.",
    "https://trafficcam.calgary.ca/loc" + code + ".jpg", 120, {
      supportsMediaTime: false, playerOnlyImage: true,
    });
}
for (const [code, lat, lon, name, highway, period] of bc.rows) {
  add("drivebc", code, lat, lon, name,
    highway ? `British Columbia · Highway ${highway} road conditions.` : "British Columbia road conditions.",
    `https://www.drivebc.ca/images/${code}.jpg`, period, { route: highway });
}
for (const [code, lat, lon, name, district] of hk.rows) {
  add("hktd", code, lat, lon, name, `${district} district, Hong Kong · Traffic snapshot.`,
    `https://tdcctv.data.one.gov.hk/${code}.JPG`, 120, { playerOnlyImage: true });
}
for (const [code, lat, lon, name] of keelung.rows) {
  add("klcg", code, lat, lon, "Keelung · " + name, "Taiwan · Periodic traffic snapshot.",
    stationMedia(code), 300, { supportsMediaTime: false, playerOnlyImage: true });
}
// The stable link is the publisher's camera page. Only the player
// resolves a dated frame, so browsing the index starts no polling.
for (const { source, code, lat, lon, title, localName, page, refreshSeconds } of japanStations.values()) {
  const category = source === "jma" ? "Volcano camera" : "Nature camera";
  add(source, code, lat, lon, title, `${localName} · ${category} in Japan.`, page, refreshSeconds, {
    providerUrl: page, playerOnlyImage: true, supportsMediaTime: false,
  });
}
for (const { code, title, lat, lon, listing, page } of arsoStations.values()) {
  add("arso", code, lat, lon, title, "Slovenian Environment Agency · Weather camera at the mapped station.",
    listing, 600, { playerOnlyImage: true, supportsMediaTime: false, providerUrl: page });
}
for (const { code, name, lat, lon, listing } of slopeStations.values()) {
  add("geoslope", code, lat, lon, "Fox Glacier · " + name,
    "Landslide monitoring in Fox Glacier Valley, New Zealand. Archive images can be over an hour behind.",
    listing, 600, { playerOnlyImage: true, supportsMediaTime: false });
}
for (const { code, lat, lon, title, page, listing } of antarcticStations.values()) {
  add("usap", code, lat, lon, title,
    "Antarctica · Approximate station area. Weather and seasonal darkness may interrupt updates.",
    listing, 180, { providerUrl: page, playerOnlyImage: true, supportsMediaTime: false });
}
for (const [code, lat, lon, title, localName] of japan.jcg) {
  add("jcg", code, lat, lon, title, `${localName} · Japan · Approximate lighthouse position.`,
    "https://camera.mics.kaiho.mlit.go.jp/thumbnail/" + code + ".jpg", 300, {
      providerUrl: "https://camera.mics.kaiho.mlit.go.jp/camstream/" + code + "/",
      supportsMediaTime: false,
    });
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

add("npolar", "zeppelin", 78.9072, 11.8867, "Ny-Ålesund · Zeppelin Observatory",
  "Zeppelin Webcamera Time Series (2013). View over Ny-Ålesund, Svalbard. Expect darkness during polar night.",
  "https://app.npolar.no/zeppelin-webcam/latest", 600, { supportsMediaTime: false });

// DWD's open directory publishes each angle at several resolutions. One
// 1200 px JPEG per view, with its original credit and capture time intact.
// The Hamburg and Offenbach views use the offices, not the city's airport.
for (const [code, lat, lon, name] of [
  ["Hamburg-SO", 53.54674, 9.96717, "Hamburg · Elbe upstream"],
  ["Hamburg-SW", 53.54674, 9.96717, "Hamburg · Elbe downstream"],
  ["Hohenpeissenberg-S", 47.8009, 11.0108, "Hohenpeißenberg · South"],
  ["Lindenberg-NNE", 52.2085, 14.118, "Lindenberg · North-northeast"],
  ["Offenbach-O", 50.10302, 8.74874, "Offenbach · City view"],
  ["Offenbach-W", 50.10302, 8.74874, "Offenbach · Towards Frankfurt"],
  ["Schmuecke-SW", 50.6545, 10.7696, "Schmücke · Towards Suhl"],
  ["Warnemuende-NW", 54.1803, 12.0808, "Warnemünde · Northwest"],
  ["Wasserkuppe-SW", 50.4973, 9.9427, "Wasserkuppe · Southwest"],
]) {
  add("dwd", code, lat, lon, name, "DWD weather camera in Germany. See the image for the observation time.",
    `https://opendata.dwd.de/weather/webcam/${code}/${code}_latest_1200.jpg`, 600,
    { supportsMediaTime: false });
}
// One published USGS angle per water station. Use the stable, zero-padded
// monitoring number in shared links and the camera name only for the photo.
for (const [code, lat, lon, name, folder, minutes] of rivers.rows) {
  add("usgs", code, lat, lon, name + " · " + folder.slice(0, 2),
    "USGS HiVIS water station " + code + ". Check the time on the image before using it.",
    `https://usgs-nims-images.s3.amazonaws.com/720/${folder}/${folder}_newest.jpg`, minutes * 60,
    { providerUrl: "https://waterdata.usgs.gov/monitoring-location/USGS-" + code + "/", playerOnlyImage: true });
}
function addParkPhoto(code, lat, lon, title, description, providerUrl) {
  const station = parkStation("nps-" + code + "-air");
  add("nps", code + "-air", lat, lon, title, description, station.photo, 900, {
    supportsMediaTime: false, providerUrl,
    // At Paradise the operator's "large" frame is already 512 px.
    ...(code !== "mora" && { imageUrl: station.preview }),
  });
}
for (const [park, name, locations] of nationalParks) {
  const providerUrl = `https://www.nps.gov/${park}/learn/photosmultimedia/webcams.htm`;
  for (const [lat, lon, views] of locations) {
    for (const [key, view] of Object.entries(views)) {
      const title = name + " · " + view;
      const description = name + " National Park · Approximate viewpoint.";
      if (key === "air") addParkPhoto(park, lat, lon, title, description, providerUrl);
      else add("nps", park + "-" + key, lat, lon, title, description,
        `https://www.nps.gov/webcams-${park}/${key}.jpg`, 120, { supportsMediaTime: false, providerUrl });
    }
  }
}
for (const [code, , lat, lon, name, view] of airViews) {
  addParkPhoto(code, lat, lon, name + " · " + view,
    name + " · Air Resources Division visibility camera. Approximate viewpoint.",
    "https://www.nps.gov/subjects/air/webcams.htm?site=" + code);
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
