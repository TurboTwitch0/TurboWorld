import test from "node:test";
import assert from "node:assert/strict";
import streamChecks from "../src/camera-data/stream-checks.json" with { type: "json" };
import iowaChecks from "../src/camera-data/iowa-reviews.json" with { type: "json" };
import seattleChecks from "../src/camera-data/seattle-reviews.json" with { type: "json" };
import seattle from "../src/camera-data/seattle.json" with { type: "json" };
import iowaDirectory from "../src/camera-data/iowa.json" with { type: "json" };
import { publicCameras, operatorPages, videoDetails } from "../src/publicCameraDirectory.js";
import { cameraMarkers, viewsAtSite } from "../src/cameraSites.js";
import { exploreItems } from "../src/explorer.js";
import { needsRegionalDirectory, readSharedCameraId, sharedCameraUrl } from "../src/sharedGlobeView.js";
import { parseWorkspace } from "../src/workspaceBackup.js";
import { iowaCameras } from "../src/iowaCameras.js";
import { compactPhoto, fotoWebcamPage, publishedNetwork } from "../src/publishedStreams.js";
import stations from "../scripts/keelung-stations.json" with { type: "json" };
import reviewedWeather from "../scripts/weather-stations.json" with { type: "json" };
import reviewedRoads from "../scripts/road-stations.json" with { type: "json" };
import japan from "../src/camera-data/japan.json" with { type: "json" };
import slovenia from "../src/camera-data/slovenia.json" with { type: "json" };

const byId = new Map(publicCameras.map(c => [c.id, c]));
const hosts = {
  lta: "api.data.gov.sg",
  fweu: "www.foto-webcam.eu",
  eso: "www.eso.org",
  ismar: "garr.tv", ingv: "garr.tv",
  dgt: "etraffic.dgt.es", cita: "www.cita.lu", lyon: "download.data.grandlyon.com",
  avwx: "api.aviationwx.org", meteoswiss: "backend.roundshot.com",
  metno: "obs-view.met.no",
  chmi: "produkty.chmi.cz", galicia: "www.meteogalicia.gal",
  usgs: "usgs-nims-images.s3.amazonaws.com",
  arso: "vreme.arso.gov.si", sct: "mct.gencat.cat",
  geoslope: "geonet-open-data.s3.ap-southeast-2.amazonaws.com",
  usap: "www.usap.gov",
  jma: "www.data.jma.go.jp", moej: "www.sizenken.biodic.go.jp", jcg: "camera.mics.kaiho.mlit.go.jp",
  calgary: "trafficcam.calgary.ca",
  drivebc: "www.drivebc.ca", hktd: "tdcctv.data.one.gov.hk",
  irca: "www.vegagerdin.is", fintraffic: "weathercam.digitraffic.fi",
  qld: "cameras.qldtraffic.qld.gov.au", sdot: "61e0c5d388c2e.streamlock.net",
  vegvesen: "kamera.vegvesen.no", iowa: "video.iowadot.gov", nps: "www.nps.gov",
  klcg: "cctv.klcg.gov.tw", dwd: "opendata.dwd.de", npolar: "app.npolar.no",
  mdsha: /^https:\/\/strmr(?:3|5|10)\.sha\.maryland\.gov$/,
};

test("Foto-Webcam uses only the publisher's original, linked 16:9 sizes", () => {
  for (const camera of publicCameras.filter(c => c.details.network === "fweu")) {
    const d = camera.details;
    const url = "https://www.foto-webcam.eu/webcam/" + d.code + "/";
    assert.match(d.code, /^[a-z0-9][-a-z0-9]{1,51}$/);
    assert.equal(camera.source, "www.foto-webcam.eu");
    assert.equal(camera.url, url);
    assert.equal(fotoWebcamPage(camera), url);
    assert.equal(fotoWebcamPage(structuredClone(camera)), undefined);
    assert.equal(d.playerOnlyImage, true);
    assert.equal(d.streamUrl, url + "current/720.jpg");
    assert.equal(compactPhoto(camera), url + "current/400.jpg");
    assert.equal(compactPhoto(structuredClone(camera)), undefined);
    assert.ok(d.refreshSeconds >= 600);
    assert.equal(d.region, d.country.toLowerCase());
  }
});

test("regional cameras use unique, unsigned HTTPS sources and stable share IDs", () => {
  const media = new Set();
  const counts = new Map();
  assert.equal(byId.size, publicCameras.length);
  assert.equal(new Set(publicCameras.map(c => c.title)).size, publicCameras.length);
  for (const c of publicCameras) {
    const d = c.details;
    const url = new URL(d.streamUrl);
    const stillOnly = d.network === "vegvesen" && d.mediaType === "snapshot";
    if (d.network === "ingv" && d.mediaType === "snapshot") assert.equal(url.origin, "https://www.ct.ingv.it");
    else if (d.network === "mdsha") assert.match(url.origin, hosts.mdsha);
    else if (d.network === "iowa" && d.mediaType === "snapshot") assert.equal(url.origin, "https://atmsqf.iowadot.gov");
    else assert.equal(url.origin, "https://" + (stillOnly ? "kamera.atlas.vegvesen.no" : hosts[d.network]));
    const selector = d.network === "avwx" ? "?size=720" : d.network === "lta" ? "#" + d.code : d.network === "ingv" && d.mediaType === "snapshot" ?
      "?Vulcano=" + d.code[0].toUpperCase() + d.code.slice(1) :
      d.network === "sct" ? "?sctidcam=" + d.code + ".gif" :
      d.network === "jma" ? "?VC=" + d.code : d.network === "moej" ? "?no=" + d.code :
      d.network === "geoslope" ?
        `?list-type=2&prefix=camera/landslide/images/${new Date().getUTCFullYear()}/${d.code}/${d.code}.01/&delimiter=/` :
      d.network === "usap" ? "?method=outputCurrentCamImage&cameraLocation=" + ({
        torgersen: "Palmer&camera=penguin", palmer: "Palmer&camera=palmer",
        obhill: "McMurdo&camera=boreSite", pier: "McMurdo&camera=mobileCam",
        aro: "South+Pole&camera=aro", darksector: "South+Pole&camera=darksector",
      })[d.code] : "";
    assert.equal(url.href, url.origin + url.pathname + selector);
    if (d.network === "geoslope") assert.equal(url.pathname, "/"); // Public S3 listing endpoint
    else assert.match(url.pathname, /^\/[\w./-]+$/);
    assert.ok(!media.has(url.href), c.id);
    media.add(url.href);
    counts.set(d.network, (counts.get(d.network) || 0) + 1);
    assert.equal(c.kind, "cameras");
    assert.equal(c.id, d.network + "-" + d.code);
    assert.ok(needsRegionalDirectory(c.id), "load this region before resolving a shared link: " + c.id);
    assert.equal(c.id, readSharedCameraId(new URL(sharedCameraUrl("https://example.org", c.id)).search));
    assert.equal(d.site, d.network + ":" + c.lat + "," + c.lon);
    assert.ok(c.title && c.source && d.country && d.providerUrl === c.url);
    assert.doesNotMatch(c.description, /\b(None|undefined|null)\b/);
    assert.ok(Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180);
    assert.match(d.directoryDate, /^\d{4}-\d{2}-\d{2}$/);
  }
  for (const key of Object.keys(hosts)) {
    if (key in reviewedWeather) {
      assert.ok(reviewedWeather[key].length > 0);
      assert.equal(counts.get(key), reviewedWeather[key].length);
      for (const code of reviewedWeather[key]) assert.ok(byId.has(key + "-" + code));
    }
    else if (key in reviewedRoads) assert.equal(counts.get(key), reviewedRoads[key].length);
    else if (key === "usgs") assert.equal(counts.get(key), 192);
    else if (key === "nps") assert.equal(counts.get(key), 31);
    else if (key === "lta") assert.equal(counts.get(key), 8);
    else if (key === "eso") assert.equal(counts.get(key), 8);
    else if (key === "ismar") assert.equal(counts.get(key), 4);
    else if (key === "ingv") assert.equal(counts.get(key), 10);
    else if (key === "dwd") assert.equal(counts.get(key), 9);
    else if (key === "npolar") assert.equal(counts.get(key), 1);
    else if (key === "usap") assert.equal(counts.get(key), 6);
    else if (key === "geoslope") assert.equal(counts.get(key), 2);
    else if (key === "arso") {
      assert.equal(counts.get(key), slovenia.rows.reduce((n, row) => n + row[5].length, 0));
      assert.ok(slovenia.rows.length > 0);
    }
    else if (key === "klcg") assert.equal(counts.get(key), Object.keys(stations).length);
    else if (key === "jma" || key === "moej" || key === "jcg") {
      assert.equal(counts.get(key), japan[key].length);
      assert.ok(japan[key].length > 0);
    }
    else assert.ok(counts.get(key) >= 100, key);
  }
});

test("road snapshots use reviewed operator IDs, exact image hosts and distinct countries", () => {
  for (const [network, codes] of Object.entries(reviewedRoads)) {
    const dgt = network === "dgt";
    assert.ok(codes.length && new Set(codes).size === codes.length);
    for (const id of codes) {
      if (network === "calgary") {
        assert.match(id, /^(0|[1-9]\d{0,3})$/);
        const { title, description, lat, lon, url, details: d } = byId.get("calgary-" + id);
        assert.equal(d.country, "Canada");
        assert.equal(d.region, "alberta");
        assert.ok(lat >= 50.75 && lat <= 51.30 && lon >= -114.5 && lon <= -113.6);
        assert.match(title, /^Calgary · /);
        assert.match(description, /traffic monitoring/);
        assert.equal(url, "https://data.calgary.ca/Transportation-Transit/Traffic-Cameras/k7p9-kppz");
        assert.equal(d.mediaType, "snapshot");
        assert.equal(d.refreshSeconds, 120);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.streamUrl, "https://trafficcam.calgary.ca/loc" + id + ".jpg");
        continue;
      }
      if (network === "sct") {
        assert.match(id, /^[ns]c[0-9]{1,3}$/);
        const { title, description, url, details: d } = byId.get("sct-" + id);
        assert.equal(d.country, "Spain");
        assert.match(title, /^[A-Z]{1,2}-\d+ · .+ · km \d+\.\d\d$/);
        assert.match(description, /First photo/);
        assert.equal(new URL(url).host, "analisi.transparenciacatalunya.cat");
        assert.equal(d.mediaType, "snapshot");
        assert.equal(d.refreshSeconds, 300);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.streamUrl, "https://mct.gencat.cat/mct2bo/RenderService?sctidcam=" + id + ".gif");
        continue;
      }
      if (network === "lyon") {
        assert.match(id, /^CW[A-Z0-9]{5,6}$/);
        const { title, description, url, details: d } = byId.get("lyon-" + id);
        assert.equal(d.country, "France");
        assert.match(title, /^Lyon · ./);
        assert.match(description, /^Direction: ./);
        assert.equal(url, "https://data.grandlyon.com/portail/fr/jeux-de-donnees/cameras-web-criter-metropole-lyon/info");
        assert.equal(d.mediaType, "snapshot");
        assert.equal(d.refreshSeconds, 300);
        assert.equal(d.streamUrl, "https://download.data.grandlyon.com/files/rdata/pvo_patrimoine_voirie.pvocameracriter/" + id + ".JPG");
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        continue;
      }
      assert.match(id, /^[1-9]\d*$/);
      const { title, url, details: d } = byId.get(network + "-" + id);
      assert.equal(d.country, dgt ? "Spain" : "Luxembourg");
      assert.equal(d.continent, "Europe");
      assert.equal(d.mediaType, "snapshot");
      assert.equal(d.refreshSeconds, dgt ? 600 : 120);
      assert.equal(d.playerOnlyImage, true);
      assert.equal(d.streamUrl, dgt ? `https://etraffic.dgt.es/camarasEtraffic/${id}.jpg` :
        `https://www.cita.lu/info_trafic/cameras/images/cccam_${id}.jpg`);
      assert.equal(url, dgt ? "https://nap.dgt.es/es/dataset/camaras-dgt-datex2-v3-7" :
        `https://www.cita.lu/webcam/map/${id}`);
      if (dgt) assert.match(title, / · km [0-9.]+ · /);
      else assert.ok(title.endsWith(" · Camera " + id));
    }
  }
});

test("German weather cameras use a single resolution per view and group views at the same office", () => {
  const weather = publicCameras.filter(c => c.details.network === "dwd");
  assert.equal(cameraMarkers(weather).length, 7);
  assert.equal(viewsAtSite(weather, byId.get("dwd-Hamburg-SO")).length, 2);
  assert.equal(viewsAtSite(weather, byId.get("dwd-Offenbach-O")).length, 2);
  for (const { details, source, url } of weather) {
    assert.equal(source, "Deutscher Wetterdienst (DWD)");
    assert.equal(new URL(url).hostname, "www.dwd.de");
    assert.equal(details.country, "Germany");
    const path = "https://opendata.dwd.de/weather/webcam/" + details.code;
    assert.equal(details.streamUrl, path + "/" + details.code + "_latest_1200.jpg");
    assert.equal(details.refreshSeconds, 600);
    assert.equal(details.supportsMediaTime, false);
    assert.equal(details.mediaType, "snapshot");
  }
});

test("national park images keep case-sensitive names, station groups and publisher intervals", () => {
  const parks = publicCameras.filter(c => c.details.network === "nps");
  const stations = new Set(["acad","bibe","brda","grcd","grsm","grte","maca","noca","olym","pore","seki","shen","thro","wash"]);
  const byPark = parks.filter(c => !stations.has(c.id.slice(4, 8)));
  assert.equal(byPark.length, 17);
  assert.equal(new Set(byPark.map(c => c.url)).size, 6);
  assert.equal(cameraMarkers(byPark).length, 11);
  assert.equal(new Set(parks.map(c => c.url)).size, 20);
  assert.equal(cameraMarkers(parks).length, 25);
  assert.equal(viewsAtSite(parks, byId.get("nps-mora-east")).length, 5);
  assert.ok(byId.get("nps-glac-ApgarLookout-01").details.streamUrl.endsWith("/ApgarLookout-01.jpg"));
  for (const { id, details, url } of parks) {
    const [, park, key] = id.match(/^nps-([a-z]{4})-([\w-]+)$/);
    const air = key === "air";
    if (stations.has(park)) {
      assert.ok(air);
      assert.equal(url, `https://www.nps.gov/subjects/air/webcams.htm?site=${park}`);
    } else assert.equal(url, `https://www.nps.gov/${park}/learn/photosmultimedia/webcams.htm`);
    assert.equal(details.streamUrl, air
      ? `https://www.nps.gov/featurecontent/ard/webcams/images/${park}large.jpg`
      : `https://www.nps.gov/webcams-${park}/${key}.jpg`);
    const preview = air && park !== "mora" ? `https://www.nps.gov/featurecontent/ard/webcams/images/${park}.jpg` : undefined;
    const camera = byId.get(id);
    assert.equal(details.imageUrl, preview);
    assert.equal(compactPhoto(camera), preview);
    assert.equal(compactPhoto(structuredClone(camera)), undefined);
    assert.equal(compactPhoto({ ...camera, details: { ...details, imageUrl: "https://example.org/other.jpg" } }), undefined);
    assert.equal(details.refreshSeconds, air ? 900 : 120);
    assert.equal(details.supportsMediaTime, false);
    assert.equal(details.mediaType, "snapshot");
  }
});

test("Seattle retains every fixed camera or a named city map link for a missing playlist", () => {
  const views = [...publicCameras, ...operatorPages].filter(c => c.details.network === "sdot");
  const byCode = new Map(views.map(c => [c.details.code, c]));
  assert.equal(views.length, seattle.rows.length);
  assert.equal(byCode.size, views.length);
  for (const [code, lat, lon, name, media] of seattle.rows) {
    const camera = byCode.get(code);
    assert.equal(camera.id, "sdot-" + code);
    assert.ok(camera.title.startsWith("Seattle · " + name));
    assert.deepEqual([camera.lat, camera.lon], [lat, lon]);
    assert.ok(needsRegionalDirectory(camera.id));
    assert.equal(camera.details.providerUrl, "https://web.seattle.gov/travelers/");
    const entry = seattleChecks[code];
    if (entry?.media === media) {
      assert.equal(camera.details.mediaType, "external");
      assert.equal(camera.details.streamUrl, undefined);
      assert.equal(camera.details.autoRefresh, false);
      assert.match(entry.checked, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(operatorPages.includes(camera) && !byId.has(camera.id));
    } else {
      assert.equal(camera.details.mediaType, "hls");
      assert.equal(camera.details.streamUrl,
        "https://61e0c5d388c2e.streamlock.net/live/" + media + ".stream/playlist.m3u8");
    }
  }
  for (const code of Object.keys(seattleChecks)) assert.ok(byCode.has(code));
});

test("Iowa keeps every issued ID at its location, and only offers working formats", () => {
  const all = [...publicCameras,...operatorPages].filter(camera => camera.details.network === "iowa");
  const indexed = new Map(all.map(camera => [camera.details.code, camera]));
  assert.equal(indexed.size, iowaDirectory.rows.length);
  assert.equal(all.length, indexed.size);
  for (const [code, lat, lon, name, server, suffix] of iowaDirectory.rows) {
    const camera = indexed.get(code);
    assert.equal(camera.id, "iowa-" + code);
    assert.equal(camera.title, name);
    assert.equal(camera.lat, lat);
    assert.equal(camera.lon, lon);
    assert.equal(camera.url, `https://511ia.org/@${lon},${lat},14?show=normalCameras`);
    assert.equal(camera.details.providerUrl, camera.url);
    assert.equal(camera.details.site, "iowa:" + lat + "," + lon);
    assert.ok(needsRegionalDirectory(camera.id));
    const check = iowaChecks[code];
    const video = check?.server === server ? undefined :
      `https://video.iowadot.gov/hls/${server}/${code}lb/playlist.m3u8`;
    const photo = check?.image === suffix ? undefined :
      `https://atmsqf.iowadot.gov/SNAPSHOTS/PUBLIC/Metro/${code}${suffix}.jpeg`;
    const d = camera.details;
    assert.equal(d.mediaType, video ? "hls" : photo ? "snapshot" : "external");
    assert.equal(d.streamUrl, video ?? photo);
    assert.equal(d.snapshotUrl, video ? photo : undefined);
    if (!video && !photo) {
      assert.equal(d.autoRefresh, false);
      assert.equal(d.livePlaybackVerified, undefined);
      assert.ok(camera.description.includes(check.checked));
      assert.ok(!byId.has(camera.id) && operatorPages.includes(camera));
    } else {
      assert.equal(byId.get(camera.id), camera);
    }
  }
  for (const [code, check] of Object.entries(iowaChecks)) {
    assert.ok(indexed.has(code) && (check.server || check.image));
    assert.match(check.checked, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("a reassigned station or media path cannot inherit an old playback check", () => {
  for (const [id, {url, checked}] of Object.entries(streamChecks)) {
    const camera = byId.get(id);
    assert.equal(camera?.details.mediaType, "hls");
    assert.equal(camera.details.streamUrl, url);
    assert.equal(camera.details.liveVerifiedAt, checked);
    assert.equal(videoDetails(id + "-other", url).livePlaybackVerified, undefined);
    assert.equal(videoDetails(id, url + "?other").livePlaybackVerified, undefined);
  }
});

test("Maryland outage notices keep their source link and lose live verification", () => {
  for (const id of [
    "mdsha-0f019fd7443a0032004606363d235daa",
    "mdsha-0000309302ce009e0052fa36c4235c0a",
  ]) {
    const camera = byId.get(id);
    assert.equal(publishedNetwork(camera), "mdsha");
    assert.match(camera.details.providerUrl, /^https:\/\/chart\.maryland\.gov\/Video\/GetVideo\//);
    assert.equal(camera.details.livePlaybackVerified, undefined);
    assert.equal(camera.details.liveVerifiedAt, undefined);
  }
});

test("a directory entry is never playback proof and a snapshot is never live video", () => {
  const checked = new Set([
    "iowa-80tv038", "iowa-80tv070", "iowa-80tv104", "iowa-80tv206", "iowa-80tv256", "iowa-d1tv10",
    "iowa-d1tv124", "iowa-d2tv74", "iowa-d6tv04", "iowa-nvtv05", "iowa-nwtv09", "iowa-qctv37",
    "iowa-sctv30", "mdsha-08010a4401e30024005cd336c4235c0a",
    "mdsha-1501f440007600b8005dd336c4235c0a",
    "mdsha-1f026f3700570062006ad336c4235c0a", "mdsha-27012035019f007f005dd336c4235c0a",
    "mdsha-4c0087ef00a20074006ad336c4235c0a", "mdsha-890065c10098000e0067d336c4235c0a",
    "mdsha-a5ffabd8008200d30050fa36c4235c0a", "mdsha-be00a3fe007d00d30050fa36c4235c0a",
    "mdsha-ed001490006500cb004a02366d235daa",
    "iowa-cbtv75", "iowa-crtv21", "iowa-dmtv043", "iowa-dmtv093", "iowa-dqtv35", "iowa-ictv23",
    "vegvesen-0529007_1", "vegvesen-0529018_1", "vegvesen-0629022_1", "vegvesen-1229020_1",
    "vegvesen-1429025_1", "vegvesen-1429037_1", "vegvesen-1629002_1", "vegvesen-1729007_1",
    "vegvesen-1900179_1", "vegvesen-3000005_1", "vegvesen-3000064_1", "vegvesen-3000079_1",
    "vegvesen-3000371_2", "vegvesen-3000614_1", "vegvesen-3000937_1", "vegvesen-3000958_1",
    "vegvesen-3000992_1", "vegvesen-3000995_1", "vegvesen-3001027_2", "vegvesen-3001078_1",
    "vegvesen-3001087_1", "vegvesen-3001106_1", "vegvesen-3001113_1", "vegvesen-3001137_1",
    "iowa-80tv012", "iowa-80tv020", "iowa-80tv046", "iowa-80tv055", "iowa-80tv086", "iowa-80tv096",
    "iowa-80tv117", "iowa-80tv220", "iowa-amtv16", "iowa-cbtv39", "iowa-cbtv43", "iowa-crtv52",
    "iowa-crtv60q", "iowa-d1tv09", "iowa-dmtv033", "iowa-dmtv064", "iowa-ictv16", "iowa-ictv27",
    "iowa-nwtv01", "iowa-qctv14", "iowa-qctv61", "iowa-sctv01", "iowa-wltv18",
    "iowa-dmtv077",
    "ingv-etna", "ingv-eolie", "ismar-riva", "ismar-south", "ismar-west", "ismar-underwater",
    "mdsha-0001ba0e00fa006d0054fa36c4235c0a",
    "mdsha-01026f5800f700d700437a45351f0214", "mdsha-050160c100cc005f0063d336c4235c0a",
    "mdsha-08017dc400cc003b006ad336c4235c0a", "mdsha-1201953f005200330063d336c4235c0a",
    "vegvesen-0129003_1", "vegvesen-0229009_1", "vegvesen-0329004_1", "vegvesen-0429001_1",
    "vegvesen-0629006_1", "vegvesen-0729008_1", "vegvesen-1129024_1", "vegvesen-1229002_1",
    "vegvesen-1629012_1", "vegvesen-1900098_1", "vegvesen-2000063_1", "vegvesen-3000066_2",
    "vegvesen-3000649_1", "vegvesen-3000858_1", "vegvesen-3000965_1",
    "sdot-0230", "sdot-0261", "sdot-0302", "sdot-0303", "sdot-0389", "sdot-0432",
    "vegvesen-1029002_1", "vegvesen-0329007_1", "vegvesen-3001093_1",
    "vegvesen-1829016_2", "vegvesen-3000078_2", "vegvesen-3000806_1",
    "iowa-dqtv37", "iowa-bntv01", "iowa-dmtv028", "iowa-cbtv67", "iowa-wltv02", "iowa-crtv33",
    "mdsha-d6015dff0075004f0060d336c4235c0a", "mdsha-000109f6004b00a6004af03676235daa",
    "mdsha-00012848007300bc004c823633235daa", "mdsha-15026b78004600330063d336c4235c0a",
    "mdsha-c1000a2d004700e700498436cf235d0a", "mdsha-30001ac501a600d60057fa36c4235c0a",
  ]);
  for (const { id, description, details: d } of publicCameras) {
    if (["sdot", "mdsha", "ismar"].includes(d.network) || (d.network === "iowa" && d.mediaType === "hls") || id === "ingv-etna" || id === "ingv-eolie" ||
        (d.network === "vegvesen" && d.mediaType === "hls")) {
      assert.equal(d.mediaType, "hls");
      assert.equal(d.playbackOnly, true);
      if (d.network === "ingv") {
        const channel = d.code === "etna" ? "Etna" : "Eolie";
        const uuid = channel === "Etna" ? "c6c70a03-e711-4eed-9835-1d02f5a5ec58" :
          "8790a7a8-211c-4794-bcb2-41e24cd2e322";
        assert.equal(d.providerUrl, "https://www.ct.ingv.it/sezioniesterne/Streaming" + channel + ".php");
        assert.equal(d.streamUrl, "https://garr.tv/static/streaming-playlists/hls/" + uuid + "/master.m3u8");
        assert.equal(d.country, "Italy");
        assert.equal(d.snapshotUrl, undefined);
      } else if (d.network === "ismar") {
        const uuid = {
          south: "4e96b57f-6b1e-4aa9-8d69-23eb791a78b2", west: "018998c7-c166-4f6d-b5a6-77517aea0834",
          underwater: "683360e8-c738-4527-a22b-d1e01c3d522b", riva: "a4c8fcd5-2eeb-483b-bcda-9568331f33c8",
        }[d.code];
        assert.ok(uuid);
        assert.equal(d.providerUrl, "https://garr.tv/videos/watch/" + uuid);
        assert.equal(d.streamUrl, "https://garr.tv/static/streaming-playlists/hls/" + uuid + "/master.m3u8");
        assert.equal(d.site, d.code === "riva" ? "ismar:45.43067,12.35422" : "ismar:45.3142467,12.5082483");
        assert.equal(d.country, "Italy");
        assert.equal(d.snapshotUrl, undefined);
      } else if (d.network === "sdot") {
        assert.match(id, /^sdot-\d{4}$/); // Fixed city cameras only
        assert.match(d.streamUrl, /\.stream\/playlist\.m3u8$/);
      } else if (d.network === "mdsha") {
        assert.match(d.code, /^[a-f0-9]{32}$/);
        assert.equal(d.providerUrl, "https://chart.maryland.gov/Video/GetVideo/" + d.code);
        assert.equal(new URL(d.streamUrl).pathname, "/rtplive/" + d.code + "/playlist.m3u8");
      } else if (d.network === "vegvesen") {
        assert.match(d.code, /^\d+_\d+$/);
        assert.equal(d.streamUrl, "https://kamera.vegvesen.no/public/" + d.code + "/manifest.m3u8");
        assert.equal(d.snapshotUrl, "https://kamera.atlas.vegvesen.no/api/images/" + d.code);
      } else {
        assert.match(d.code, /^[a-z\d]+$/);
        assert.ok(d.streamUrl.endsWith("/" + d.code + "lb/playlist.m3u8"));
        if (!iowaChecks[d.code]?.image) assert.ok(["hd", "lb"].some(suffix => d.snapshotUrl ===
          "https://atmsqf.iowadot.gov/SNAPSHOTS/PUBLIC/Metro/" + d.code + suffix + ".jpeg"));
      }
      assert.equal(!!d.livePlaybackVerified, checked.has(id));
      assert.equal(!!d.continuousLive, checked.has(id));
      if (d.livePlaybackVerified) {
        assert.ok(d.verificationMethod && Number.isFinite(Date.parse(d.liveVerifiedAt)));
        checked.delete(id);
      }
    } else {
      assert.equal(d.mode, "image");
      assert.equal(d.mediaType, "snapshot");
      if (d.network === "iowa") {
        assert.equal(d.refreshSeconds, 300);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.playerOnlyImage, true);
        assert.ok(iowaChecks[d.code]?.server);
      } else if (d.network === "ingv") {
        assert.match(d.code, /^(emov|emot|ent|emct|vlvh|vvt|scv|sct)$/);
        const page = d.code.startsWith("e") ? "Webcam.php" : "WebcamE.php";
        assert.equal(new URL(d.streamUrl).pathname, "/sezioniesterne/webcam/" + page);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.refreshSeconds, 180);
      } else if (d.network === "lta") {
        assert.match(d.code, /^(2701|2702|2704|4703|4712|4713|4798|4799)$/);
        assert.equal(d.country, "Singapore");
        assert.equal(d.streamUrl, "https://api.data.gov.sg/v1/transport/traffic-images#" + d.code);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.refreshSeconds, 300);
      } else if (d.network === "hktd") {
        assert.equal(d.streamUrl, `https://tdcctv.data.one.gov.hk/${d.code}.JPG`);
        assert.equal(d.playerOnlyImage, true);
      } else if (d.network === "sct") {
        assert.equal(d.streamUrl, "https://mct.gencat.cat/mct2bo/RenderService?sctidcam=" + d.code + ".gif");
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
      } else if (d.network === "klcg") {
        assert.match(d.code, /^T\d{6}$/);
        assert.match(stations[d.code], /^[0-9a-f]{8}$/);
        assert.equal(d.streamUrl, "https://cctv.klcg.gov.tw/" + stations[d.code]);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.refreshSeconds, 300);
      } else if (d.network === "vegvesen") {
        assert.match(d.code, /^\d+_\d+$/);
        assert.equal(d.streamUrl, "https://kamera.atlas.vegvesen.no/api/images/" + d.code);
        assert.equal(d.snapshotUrl, undefined);
      } else if (d.network === "jma" || d.network === "moej") {
        const volcano = d.network === "jma";
        assert.match(d.code, volcano ? /^\d{5}$/ : /^\d{1,3}$/);
        assert.equal(d.providerUrl, d.streamUrl);
        assert.equal(d.streamUrl, volcano
          ? "https://www.data.jma.go.jp/vois/data/obs/volcam/volcam.php?VC=" + d.code
          : "https://www.sizenken.biodic.go.jp/view_new.php?no=" + d.code);
        assert.equal(d.refreshSeconds, volcano ? 300 : 1800);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
      } else if (d.network === "eso") {
        const match = /^vlt([1-7]|99)$/.exec(d.code);
        assert.ok(match);
        assert.equal(d.streamUrl, "https://www.eso.org/public/archives/static/pano/latest/POI/460x/preset_" + match[1] + ".jpg");
        assert.equal(d.providerUrl, "https://www.eso.org/public/outreach/webcams/");
        assert.equal(d.site, "eso:-24.6272,-70.4046");
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.refreshSeconds, 1800);
        assert.equal(d.supportsMediaTime, false);
      } else if (d.network === "avwx") {
        const [, airport, view] = /^([a-z0-9]{2,7})-(\d{1,2})$/.exec(d.code);
        assert.equal(d.providerUrl, "https://" + airport + ".aviationwx.org/");
        assert.match(d.airfieldId, /^ourairports-\d+$/);
        assert.equal(d.streamUrl, `https://api.aviationwx.org/v1/airports/${airport}/webcams/${view}/image?size=720`);
        assert.equal(d.playerOnlyImage, true);
        assert.ok(["United States", "Canada"].includes(d.country));
        assert.equal(d.refreshSeconds, 900);
      } else if (d.network === "meteoswiss") {
        assert.match(d.code, /^[A-Z]{3}$/);
        assert.match(d.streamUrl, /^https:\/\/backend\.roundshot\.com\/cams\/[0-9a-f]{32}\/thumbnail$/);
        assert.equal(d.providerUrl, "https://www.meteoswiss.admin.ch/services-and-publications/applications/" +
          "measurement-values.html#param=messnetz-webcams&station=" + d.code);
        assert.equal(d.country, "Switzerland");
        assert.match(description, /Weather panorama at [1-9]\d{2,3} m\./);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.refreshSeconds, 600);
      } else if (d.network === "metno") {
        assert.match(d.code, /^[a-z0-9]{2,30}$/);
        assert.equal(d.streamUrl, "https://obs-view.met.no/obswebcam/last/site1_webcam_" + d.code + ".jpg");
        assert.equal(d.providerUrl, "https://obs-view.met.no/obswebcam/");
        assert.equal(d.country, "Norway");
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.refreshSeconds, 1800);
      } else if (d.network === "chmi" || d.network === "galicia") {
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.refreshSeconds, 600);
        if (d.network === "chmi") {
          assert.match(d.code, /^[a-z0-9_]{2,25}$/);
          assert.equal(d.country, "Czechia");
          assert.equal(d.providerUrl, "https://produkty.chmi.cz/webkamery/");
          assert.equal(d.streamUrl, "https://produkty.chmi.cz/webkamery/input_data/kam/" + d.code + ".jpg");
        } else {
          assert.equal(d.country, "Spain");
          assert.equal(d.region, "galicia");
          assert.equal(d.providerUrl, "https://www.meteogalicia.gal/web/observacion/camaras");
          assert.match(new URL(d.streamUrl).pathname, /^\/datosred\/camaras\/MeteoGalicia\/[a-zA-Z0-9]{2,40}\/ultima\.jpg$/);
          assert.equal(d.imageUrl, d.streamUrl.replace("/ultima.jpg", "/miniUltima.jpg"));
        }
      } else if (d.network === "arso") {
        assert.match(d.code, /^\d{4,5}-(?:[ew]|[ns][ew]?)$/);
        assert.equal(d.streamUrl, "https://vreme.arso.gov.si/uploads/probase/www/observ/webcam/json/sl/" +
          "webcam_METEO-" + d.code.replace("-", "_") + "_data.json");
        assert.equal(new URL(d.providerUrl).host, "vreme.arso.gov.si");
        assert.equal(new URL(d.providerUrl).searchParams.get("direction"), d.code.split("-")[1]);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.refreshSeconds, 600);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.country, "Slovenia");
      } else if (d.network === "geoslope") {
        assert.match(d.code, /^(FOXRB|FOXVF)$/);
        assert.equal(d.providerUrl, "https://www.geonet.org.nz/landslide/fox-glacier-valley");
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.refreshSeconds, 600);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.country, "New Zealand");
      } else if (d.network === "usap") {
        assert.equal(new URL(d.streamUrl).pathname, "/components/webcams.cfc");
        assert.match(d.providerUrl, /^https:\/\/www\.usap\.gov\/videoclipsandmaps\/(pal|mcm|sp)webcam\.cfm$/);
        assert.equal(d.refreshSeconds, 180);
        assert.equal(d.playerOnlyImage, true);
        assert.equal(d.supportsMediaTime, false);
        assert.equal(d.continent, "Antarctica");
      } else if (d.network === "usgs") {
        assert.match(d.code, /^\d{8,15}$/);
        assert.equal(d.providerUrl, "https://waterdata.usgs.gov/monitoring-location/USGS-" + d.code + "/");
        const folder = new URL(d.streamUrl).pathname.split("/")[2];
        assert.match(folder, /^[A-Z]{2}_[A-Za-z0-9_-]{2,90}$/);
        assert.equal(d.streamUrl, "https://usgs-nims-images.s3.amazonaws.com/720/" + folder + "/" + folder + "_newest.jpg");
        const { lat, lon } = byId.get(id);
        assert.ok(lat > 24 && lat < 50 && lon > -125 && lon < -66);
        assert.equal(d.country, "United States");
        assert.equal(d.operator, "U.S. Geological Survey");
        assert.ok([300, 900, 1800, 3600].includes(d.refreshSeconds));
        assert.equal(d.playerOnlyImage, true);
      } else if (d.network === "npolar") {
        assert.equal(d.streamUrl, "https://app.npolar.no/zeppelin-webcam/latest");
        assert.equal(d.providerUrl, "https://data.npolar.no/dataset/9fd6dae0-863b-11e2-8036-005056ad0004");
        assert.equal(d.refreshSeconds, 600);
        assert.equal(d.supportsMediaTime, false);
      } else if (d.network === "jcg") {
        assert.match(d.code, /^[a-z0-9_]+$/);
        assert.equal(d.providerUrl, "https://camera.mics.kaiho.mlit.go.jp/camstream/" + d.code + "/");
        assert.equal(d.streamUrl, "https://camera.mics.kaiho.mlit.go.jp/thumbnail/" + d.code + ".jpg");
        assert.equal(d.refreshSeconds, 300);
      } else assert.match(d.streamUrl, /\.jpg$/i);
      assert.ok(d.autoRefresh && d.refreshSeconds >= 120 && d.refreshSeconds <= 3600);
      assert.ok(!d.continuousLive && !d.isLive && !d.livePlaybackVerified && !d.providerFrameTime);
    }
  }
  assert.equal(checked.size, 0);
  const norway = publicCameras.filter(c => c.details.network === "vegvesen");
  assert.ok(norway.filter(c => c.details.mediaType === "hls").length >= 100);
  assert.ok(norway.filter(c => c.details.mediaType === "snapshot").length >= 700);
  for (const id of ["vegvesen-0629020_2", "vegvesen-0629021_2"])
    assert.equal(byId.get(id).details.mediaType, "snapshot");
  for (const { details } of norway) {
    assert.equal(details.supportsMediaTime, false);
    assert.equal(details.refreshSeconds, 180);
  }
  for (const camera of iowaCameras) {
    assert.ok(!byId.has(camera.id));
    assert.ok(!publicCameras.some(c => c.details.streamUrl === camera.details.streamUrl));
  }
  assert.ok(!byId.has("fintraffic-C1453301"), "preserve the existing Tana Valley entry");
  assert.equal(byId.get("hktd-H429F").details.refreshSeconds, 120);
  assert.ok(!byId.has("mdsha-ef00c25800a7005c0055fa36c4235c0a"));
  assert.ok(!byId.has("mdsha-7a00a1dc01250075004d823633235daa"));
});

test("only unmodified operator entries can enable automatic regional stream recovery", () => {
  for (const camera of publicCameras) {
    const d = camera.details;
    assert.equal(publishedNetwork(camera), d.mediaType === "hls" ? d.network : undefined);
    assert.equal(publishedNetwork(structuredClone(camera)), undefined);
  }
  const item = byId.get("iowa-crtv33");
  const original = item.details.snapshotUrl;
  try {
    item.details.snapshotUrl = "https://example.com/unknown.jpeg";
    assert.equal(publishedNetwork(item), undefined);
  } finally {
    item.details.snapshotUrl = original;
  }
});

test("co-located cameras keep separate directions while sharing one selectable marker", () => {
  const ew = byId.get("sdot-0303");
  const ns = byId.get("sdot-0302");
  const other = byId.get("sdot-0261");
  const lists = [ns, other, ew];
  assert.deepEqual(cameraMarkers(lists), [ns, other]);
  assert.deepEqual(cameraMarkers(lists, ew.id), [ew, other]);
  assert.deepEqual(viewsAtSite(lists, ew), [ns, ew]);
  assert.deepEqual(viewsAtSite([other, ew], ew), []);
  const custom = { ...ew, id: "camera-custom-one", details: { mediaType: "snapshot" } };
  assert.deepEqual(cameraMarkers([...lists, custom, { ...custom, lat: Infinity }]), [ns, other, custom]);
  assert.deepEqual(viewsAtSite(lists, custom), []);
  const markers = cameraMarkers(publicCameras);
  assert.equal(markers.length, new Set(publicCameras.map(c => c.details.site)).size);
  assert.ok(markers.length < publicCameras.length);
});

test("find cameras by source, ID, accented place names and multiple words in any order", () => {
  for (const [query, id] of [["hktd-H429F", "hktd-H429F"], ["0261 Seattle", "sdot-0261"],
    ["sdot-0303", "sdot-0303"], ["IRCA almannaskard", "irca-almannaskard_1"]]) {
    const rows = exploreItems(publicCameras, {query});
    assert.ok(rows.some(c => c.id === id), query);
    if (query === id) assert.equal(rows[0].id, id);
  }
  assert.equal(exploreItems(publicCameras, {query: "H429F", onlySaved: true, watchIds: []}).length, 0);
  const pair = ["iowa-bntv01q", "iowa-bntv01"].map(id => byId.get(id));
  assert.deepEqual(exploreItems(pair, { query: "IOWA-BNTV01" }), [pair[1], pair[0]]);
});

test("wall settings and saved observations survive a regional camera round trip", () => {
  const selected = Object.keys(hosts).map(network => publicCameras.find(c => c.details.network === network));
  const ids = selected.map(c => c.id);
  const file = {format: "TurboWorld workspace", version: 1, createdAt: "2026-12-30T00:00:00Z"};
  const saved = {watchIds: ids, watchRecords: Object.fromEntries(selected.map(c => [c.id, c]))};
  // Every network fits in the saved list, but the wall has 16 slots.
  for (let offset = 0; offset < ids.length; offset += 16) {
    const data = {...saved, wallIds: ids.slice(offset, offset + 16)};
    assert.deepEqual(parseWorkspace(JSON.stringify({...file, data})).data, data);
  }
  assert.ok(ids.length >= 17);
  assert.throws(() => parseWorkspace(JSON.stringify({...file, data: {...saved, wallIds: ids.slice(0, 17)}})), /wallIds/);
});
