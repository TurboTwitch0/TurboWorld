import type { Camera } from "./types";

// Public streams listed by Hallasan National Park on the provincial CCTV page.
// The coordinates describe viewing areas rather than exact camera mounts.
export const hallasanCameras: Camera[] = [
  {code:"100002", anchor:"wanggwalleung", title:"Wanggwanneung ridge", lat:33.372, lon:126.539},
  {code:"100004", anchor:"eoseungsaengak", title:"Eoseungsaengak overlook", lat:33.394, lon:126.494},
  {code:"100005", anchor:"road1100", title:"1100 Road highlands", lat:33.358, lon:126.462},
].map(({code,anchor,title,lat,lon}) => {
  const url = `https://www.jeju.go.kr/tool/hallacctv/#${anchor}`;
  return {
    id: "live-jeju-"+anchor, kind:"cameras", title:"Jeju · "+title, lat, lon, url,
    source:"Jeju government · Hallasan National Park",
    description:"Public mountain camera on Jeju Island. The marker shows the approximate viewing area.",
    details:{
      mode:"video",mediaType:"hls",continuousLive:true,
      livePlaybackVerified:true,liveVerifiedAt:"2026-12-20T23:17:07Z",
      verificationMethod:"Advancing decoded HLS frames in TurboWorld in Chromium",
      streamUrl:`https://hallacctv.kr/media/api/v1/hls/vurix/194434/${code}/0/1`,
      providerUrl:url,operator:"Jeju government",region:"south-korea",
      country:"South Korea",continent:"Asia",
    }
  };
});

// NOAA publishes the latest JPEG independently of the browser's refresh.
// Respect the station's publication interval, including satellite delays.
export const polarCameras: Camera[] = [
  {station:"brw", file:"town", title:"Utqiaġvik · Arctic observatory", lat:71.323, lon:-156.611,
    country:"United States", continent:"North America",region:"alaska",
    description:"View towards town from NOAA’s Barrow Atmospheric Baseline Observatory.",seconds:600},
  {station:"spo", file:"cmdlfullsize", title:"South Pole · Amundsen–Scott Station", lat:-89.98, lon:-24.8,
    country:"Antarctica", continent:"Antarctica",region:"antarctica",
    description:"View from NOAA’s South Pole Observatory. Updates depend on a satellite relay.",seconds:900},
].map(({station,file,title,lat,lon,country,continent,region,description,seconds}) => {
  const url = `https://gml.noaa.gov/obop/${station}/livecamera.html`;
  return {
    id:"noaa-"+station,kind:"cameras",title,lat,lon,url,
    description:description+" Approximate site location.",
    source:"NOAA Global Monitoring Laboratory",
    details:{
      mode:"image",mediaType:"snapshot",autoRefresh:true,refreshSeconds:seconds,
      streamUrl:`https://gml.noaa.gov/webdata/${station}/webcam/${file}.jpg`,
      providerUrl:url,operator:"NOAA GML",country,continent,region,
    }
  };
});

// Only the two recent, non-empty feeds on the GML Mauna Loa page.
// The south-facing camera is on the opposite mountain.
export const hawaiiCameras: Camera[] = [
  {
    file: "northcam", title: "Mauna Loa · Observatory grounds",
    lat: 19.536, lon: -155.576, source: "NOAA Global Monitoring Laboratory",
    view: "Looking north towards Mauna Kea from the atmospheric observatory on Mauna Loa.",
  },
  {
    file: "mkcam", title: "Mauna Kea · View of Mauna Loa",
    lat: 19.824, lon: -155.478, source: "Smithsonian Astrophysical Observatory via NOAA GML",
    view: "South-facing sky camera at the Submillimeter Array on Mauna Kea.",
  },
].map(({file, title, lat, lon, source, view}) => {
  const url = "https://gml.noaa.gov/obop/mlo/livecam/livecam.html";
  return {
    id: "noaa-mlo-" + file, kind: "cameras", title, lat, lon, source, url,
    description: view + " Approximate site location in Hawaii.",
    details: {
      mode: "image", mediaType: "snapshot", autoRefresh: true, refreshSeconds: 900,
      streamUrl: `https://gml.noaa.gov/webdata/mlo/webcam/${file}.jpg`,
      providerUrl: url, operator: source, country: "United States",
      continent: "North America", region: "hawaii",
    },
  };
});

// Selected road weather views. Coordinates and public preset IDs are from
// Digitraffic /api/weathercam/v1/stations. Leave the source image intact.
export const roadWeatherCameras: Camera[] = [
  { preset: "C1453301", title: "Nuorgam · Tana Valley", lat: 70.088512, lon: 27.941064, road: "970" },
  { preset: "C1453501", title: "Kilpisjärvi · Arctic highway", lat: 69.016677, lon: 20.874249, road: "21" },
  { preset: "C1452601", title: "Rovaniemi · Arctic Circle", lat: 66.545343, lon: 25.853586, road: "4" },
  { preset: "C1250901", title: "Kuusamo · Ruka", lat: 66.165673, lon: 29.11913, road: "5" },
  { preset: "C0355801", title: "Lappeenranta · Saimaa Canal", lat: 61.071041, lon: 28.307574, road: "6" },
  { preset: "C0151301", title: "Helsinki · Pakila", lat: 60.244449, lon: 24.948435, road: "101" },
  { preset: "C0252900", title: "Turku · Jaani", lat: 60.437544, lon: 22.318686, road: "1" },
].map(({preset, title, lat, lon, road}) => {
  const url = "https://www.digitraffic.fi/en/road-traffic/#weather-cameras";
  return {
    id: "fintraffic-" + preset, kind: "cameras", title, lat, lon, url,
    source: "Fintraffic / Digitraffic",
    description: `Weather and road conditions on route ${road} in Finland. Unmodified station image, usually updated every ten minutes.`,
    details: {
      mode: "image", mediaType: "snapshot", autoRefresh: true, refreshSeconds: 600,
      code: preset, site: `fintraffic:${lat},${lon}`,
      streamUrl: `https://weathercam.digitraffic.fi/${preset}.jpg`,
      providerUrl: url, operator: "Fintraffic / Digitraffic", country: "Finland",
      continent: "Europe", region: "finland", route: road,
    },
  };
});
