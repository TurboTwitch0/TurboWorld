import type { Camera } from "./types";

const sources = [
  {
    id: "live-camps-bay-beach",
    title: "Cape Town · Camps Bay beach",
    lat: -33.95066,
    lon: 18.37764,
    country: "South Africa",
    continent: "Africa",
    region: "south-africa",
    operator: "Camps Bay beach camera",
    provider: "IPCamLive",
    page: "https://www.vision-environnement.com/webcam/afrique-du-sud/cap-occidental/24825-le-cap-plage-camps-bay/",
    embed: "https://g2.ipcamlive.com/player/player.php?alias=cbbsb&autoplay=1",
  },
  {
    id: "live-durban-blue-waters",
    title: "Durban · Blue Waters beachfront",
    lat: -29.8401,
    lon: 31.03514,
    country: "South Africa",
    continent: "Africa",
    region: "south-africa",
    operator: "Blue Waters Hotel",
    provider: "Angelcam",
    page: "https://www.vision-environnement.com/webcam/afrique-du-sud/kwazulu-natal/8953-blue-waters-hotel/",
    embed: "https://v.angelcam.com/iframe?v=m17yd197ye&autoplay=1&mute=1",
  },
  {
    id: "live-ohope-beach",
    title: "Ōhope · Bay of Plenty beach",
    lat: -37.97422,
    lon: 177.04026,
    country: "New Zealand",
    continent: "Oceania",
    region: "new-zealand",
    operator: "Ohope Live",
    provider: "Angelcam",
    page: "https://www.vision-environnement.com/webcam/nouvelle-zelande/bay-of-plenty/9061-ohope-live/",
    embed: "https://v.angelcam.com/iframe?v=16rb5d40r4&autoplay=1&mute=1",
  },
  {
    id: "live-portillo-laguna-del-inca",
    title: "Portillo · Laguna del Inca",
    lat: -32.8358,
    lon: -70.1327,
    country: "Chile",
    continent: "South America",
    region: "chile",
    operator: "Ski Portillo",
    provider: "IPCamLive",
    page: "https://skiportillo.com/montana/clima-y-condiciones/#webcams2",
    embed:
      "https://g3.ipcamlive.com/player/player.php?alias=laguna&autoplay=1&mute=1",
    description:
      "Live view of Laguna del Inca and the Andes from Ski Portillo. Map location is approximate.",
    locationType: "Outdoor mountain webcam · approximate resort location",
    liveVerifiedAt: "2026-12-01T05:11:10Z",
    verificationMethod:
      "Advancing decoded 720p frames in the official IPCamLive player in Chromium",
  },
];

const sourcesById = new Map(sources.map((source) => [source.id, source]));

/** Only curated player URLs can be framed, including for locally imported cameras. */
export function approvedCameraEmbed(camera: Camera) {
  const source = sourcesById.get(camera.id);
  return source &&
    camera.details?.mediaType === "embed" &&
    camera.details.streamUrl === source.embed
    ? source
    : undefined;
}

export const providerCameras: Camera[] = sources.map((source) => ({
  id: source.id,
  kind: "cameras",
  title: source.title,
  lat: source.lat,
  lon: source.lon,
  description:
    source.description ??
    "Continuous coastal video in the operator’s public player. Map location is approximate.",
  source: `${source.operator} · ${source.provider}`,
  url: source.page,
  details: {
    mode: "video",
    mediaType: "embed",
    streamUrl: source.embed,
    providerUrl: source.page,
    operator: source.operator,
    continuousLive: true,
    livePlaybackVerified: true,
    liveVerifiedAt: source.liveVerifiedAt ?? "2026-11-20T15:36:00Z",
    verificationMethod:
      source.verificationMethod ??
      "Advancing decoded frames in the published provider iframe",
    locationType:
      source.locationType ?? "Outdoor coastal camera · approximate area",
    country: source.country,
    continent: source.continent,
    region: source.region,
  },
}));
