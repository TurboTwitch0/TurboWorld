import type { Camera } from "./types";
import { starterCameras } from "./catalog";
import { verifiedOutdoorCameras } from "./verifiedOutdoorCameras";
import { studioCamera } from "./studioCamera";
import { iowaCameras, iowaSnapshots } from "./iowaCameras.js";
import { geonetCameras } from "./geonetCameras";
import { hallasanCameras, polarCameras, hawaiiCameras, roadWeatherCameras } from "./observationCameras";
import { providerCameras } from "./providerCameras";
import { natureSources } from "./natureSources.js";

export function cameraDirectory(regional: Camera[]): Camera[] {
  return [...featuredCameras, ...natureCameras, ...regional, ...starterCameras];
}

type YouTubeLiveCamera = {
  id: string;
  title: string;
  description: string;
  lat: number;
  lon: number;
  country: string;
  continent: string;
  region: string;
  operator: string;
  sourcePage: string;
  verifiedVideoId: string;
  metadataCheckedAt?: string;
  iframeCheckedAt?: string;
  youtubeVideoId?: string;
  youtubeChannelId?: string;
};

const youtubeLiveSources: YouTubeLiveCamera[] = [
  {
    id: "live-sydney-harbour",
    title: "Sydney · Harbour panorama",
    description: "Sydney Harbour and the Harbour Bridge from the north shore.",
    lat: -33.848588,
    lon: 151.21259,
    country: "Australia",
    continent: "Oceania",
    region: "australia",
    operator: "WebcamSydney",
    sourcePage:
      "https://www.webcamtaxi.com/en/australia/new-south-wales/sydney-harbour-cam.html",
    verifiedVideoId: "5uZa3-RMFos",
    youtubeVideoId: "5uZa3-RMFos",
  },
  {
    id: "live-airlie-beach",
    title: "Airlie Beach · Whitsunday coast",
    description:
      "A coastal panorama across Airlie Beach and Pioneer Bay from Whitsunday Reflections.",
    lat: -20.27325,
    lon: 148.716031,
    country: "Australia",
    continent: "Oceania",
    region: "australia",
    operator: "Whitsunday Reflections",
    sourcePage:
      "https://www.webcamtaxi.com/en/australia/queensland/airlie-beach-cam.html",
    verifiedVideoId: "7EqdsR1KAq0",
    youtubeVideoId: "7EqdsR1KAq0",
  },
  {
    id: "live-auckland-viaduct",
    title: "Auckland · Viaduct Harbour",
    description:
      "A panoramic live camera over Viaduct Harbour and the Auckland Harbour Bridge.",
    lat: -36.841886,
    lon: 174.757157,
    country: "New Zealand",
    continent: "Oceania",
    region: "new-zealand",
    operator: "Auckland Viaduct View",
    sourcePage:
      "https://www.webcamtaxi.com/en/new-zealand/auckland-region/viaduct-harbour-cam.html",
    verifiedVideoId: "wVtzYZkjQS8",
    youtubeChannelId: "UCfNoVlW5-BHsoCKTGs_F0WQ",
  },
  {
    id: "live-knysna-yacht-club",
    title: "Knysna · Yacht Club",
    description: "The waterfront at Knysna Yacht Club on the Western Cape.",
    lat: -34.042389,
    lon: 23.041336,
    country: "South Africa",
    continent: "Africa",
    region: "south-africa",
    operator: "TCS Live",
    sourcePage:
      "https://www.webcamtaxi.com/en/south-africa/western-cape/knysna-livecam.html",
    verifiedVideoId: "SPj9QbsACo4",
    youtubeVideoId: "SPj9QbsACo4",
  },
  {
    id: "live-royal-cam",
    title: "Otago Peninsula · Royal Cam",
    description: "Northern royal albatrosses during the breeding season at Pukekura / Taiaroa Head.",
    lat: -45.78,
    lon: 170.73,
    country: "New Zealand",
    continent: "Oceania",
    region: "new-zealand",
    operator: "New Zealand Department of Conservation & Cornell Lab Bird Cams",
    sourcePage: "https://www.doc.govt.nz/royalcam/",
    youtubeVideoId: "Mm_zVDDUeNA",
    iframeCheckedAt: "2026-12-30T05:13:09Z",
    verifiedVideoId: "Mm_zVDDUeNA",
  },
  {
    id: "live-natal-panorama",
    title: "Natal · Atlantic coast",
    description:
      "A panoramic camera over the Natal coastline and nearby city landmarks.",
    lat: -5.781792,
    lon: -35.196572,
    country: "Brazil",
    continent: "South America",
    region: "brazil",
    operator: "FVF DRONE LIVES 24H",
    sourcePage:
      "https://seetheview.com/cam/1054/praia-dos-artistas-forte-dos-reis-magos-ponte-newton-navarro-natal-live",
    verifiedVideoId: "Sg-USo5UUew",
    youtubeVideoId: "Sg-USo5UUew",
  },
  {
    id: "live-buenos-aires-obelisco",
    title: "Buenos Aires · Obelisk",
    description:
      "A city camera overlooking the Obelisk and Avenida 9 de Julio.",
    lat: -34.603355,
    lon: -58.384742,
    country: "Argentina",
    continent: "South America",
    region: "argentina",
    operator: "ARGENTINA NEWS",
    sourcePage:
      "https://overlookcams.com/es/cam/obelisco-de-buenos-aires/",
    verifiedVideoId: "1aEodCn83mI",
    youtubeVideoId: "1aEodCn83mI",
  },
  {
    id: "live-koh-samui-bang-po",
    title: "Koh Samui · Bang Po beach",
    description:
      "A coastal camera at Karma Two Palms Beach Club on Bang Po Beach.",
    lat: 9.578237,
    lon: 99.937893,
    country: "Thailand",
    continent: "Asia",
    region: "thailand",
    operator: "STREETS OF THAILAND",
    sourcePage:
      "https://www.webcamtaxi.com/en/thailand/surat-thani/karma-two-palms-beach-cam.html",
    verifiedVideoId: "lB7qoou_-hc",
    youtubeVideoId: "lB7qoou_-hc",
  },
  {
    id: "live-vancouver-english-bay",
    title: "Vancouver · English Bay",
    description:
      "Rotating waterfront views of English Bay and the Vancouver coastline.",
    lat: 49.271436,
    lon: -123.138222,
    country: "Canada",
    continent: "North America",
    region: "canada",
    operator: "Bluemist",
    // The previous broadcast can still advertise isLive while the player
    // reports LIVE_STREAM_OFFLINE. Use the operator's active English Bay feed.
    sourcePage: "https://www.youtube.com/@BluemistDesign/live",
    verifiedVideoId: "cxXPrNQBy2o",
    youtubeVideoId: "cxXPrNQBy2o",
    metadataCheckedAt: "2026-12-27T21:23:47Z",
  },
  {
    id: "live-toronto-skyline",
    title: "Toronto · Skyline and lake",
    description:
      "A panoramic city camera with Toronto skyline and Lake Ontario views.",
    lat: 43.640421,
    lon: -79.463812,
    country: "Canada",
    continent: "North America",
    region: "canada",
    operator: "TorontoLive4k",
    sourcePage:
      "https://www.webcamtaxi.com/en/canada/ontario/toronto-city-skyline-cam.html",
    verifiedVideoId: "bbjwotvAvDM",
    youtubeVideoId: "bbjwotvAvDM",
  },
  {
    id: "live-nazare-coast",
    title: "Nazaré · Atlantic surf",
    description: "Explore.org's surf and coastline camera at Nazaré.",
    lat: 39.601901,
    lon: -9.077234,
    country: "Portugal",
    continent: "Europe",
    region: "portugal",
    operator: "Explore Big Surf, Beaches and Sunsets",
    sourcePage:
      "https://www.webcamtaxi.com/en/portugal/leiria/nazare-beach.html",
    verifiedVideoId: "_Gi8UC_HPKM",
    youtubeVideoId: "_Gi8UC_HPKM",
  },
  {
    id: "live-alma-sky",
    title: "Atacama · ALMA observatory",
    description: "Sky and radio telescopes on the Chajnantor Plateau in northern Chile.",
    lat: -23.02,
    lon: -67.75,
    country: "Chile",
    continent: "South America",
    region: "chile",
    operator: "NAOJ & Asahi Shimbun",
    sourcePage: "https://www.almaobservatory.org/en/live-from-chajnantor/",
    youtubeVideoId: "BVKRAzTSnB0",
    iframeCheckedAt: "2026-12-30T05:15:09Z",
    verifiedVideoId: "BVKRAzTSnB0",
  },
  {
    id: "live-kalahari-desert",
    title: "Namibia · Kalahari wildlife",
    description:
      "NamibiaCam's continuous wildlife camera in the Kalahari Desert.",
    lat: -24.480708,
    lon: 18.099962,
    country: "Namibia",
    continent: "Africa",
    region: "namibia",
    operator: "NamibiaCam",
    sourcePage:
      "https://www.webcamtaxi.com/en/namibia/hardap/kalahari-desert-cam.html",
    verifiedVideoId: "ME0dPuBtzug",
    youtubeVideoId: "ME0dPuBtzug",
    iframeCheckedAt: "2026-12-30T05:21:35Z",
  },
  {
    id: "live-shibuya-crossing",
    title: "Tokyo · Shibuya crossing",
    description:
      "FNN's fixed camera overlooking Shibuya Scramble Crossing in Tokyo.",
    lat: 35.659738,
    lon: 139.698226,
    country: "Japan",
    continent: "Asia",
    region: "japan",
    operator: "FNNプライムオンライン",
    sourcePage:
      "https://www.webcamtaxi.com/en/japan/tokyo/shibuya-crossing.html",
    verifiedVideoId: "dfVK7ld38Ys",
    youtubeVideoId: "dfVK7ld38Ys",
  },
  {
    id: "live-funchal-marina",
    title: "Madeira · Funchal Marina",
    description:
      "Madeira-Web's camera overlooking Funchal Marina and its waterfront.",
    lat: 32.646148,
    lon: -16.913577,
    country: "Portugal",
    continent: "Europe",
    region: "portugal",
    operator: "Madeira-Web",
    sourcePage:
      "https://www.webcamtaxi.com/en/portugal/madeira/funchalmarina-cam2.html",
    verifiedVideoId: "sf8BtlhCHo4",
    youtubeVideoId: "sf8BtlhCHo4",
  },
  {
    id: "live-fort-myers-beach",
    title: "Florida · Fort Myers Beach",
    description:
      "Visit Fort Myers' public camera overlooking Fort Myers Beach and the pier.",
    lat: 26.452866,
    lon: -81.958411,
    country: "United States",
    continent: "North America",
    region: "usa",
    operator: "Visit Fort Myers",
    sourcePage:
      "https://www.webcamtaxi.com/en/usa/florida/fortmyersbeachpier.html",
    verifiedVideoId: "nj9jdOXXhEo",
    youtubeVideoId: "nj9jdOXXhEo",
  },
];

function publicYouTubeCamera(camera: YouTubeLiveCamera): Camera {
  const providerUrl = camera.youtubeVideoId
    ? `https://www.youtube.com/watch?v=${camera.youtubeVideoId}`
    : `https://www.youtube.com/channel/${camera.youtubeChannelId}/live`;
  return {
    id: camera.id,
    kind: "cameras",
    title: camera.title,
    lat: camera.lat,
    lon: camera.lon,
    description: `${camera.description} Map location is approximate. Playback status is checked when opened; provider availability and network access can change.`,
    source: `${camera.operator} · public webcam`,
    url: providerUrl,
    details: {
      mode: "video",
      mediaType: "youtube",
      streamUrl: providerUrl,
      providerUrl,
      operator: camera.operator,
      sourcePage: camera.sourcePage,
      youtubeVideoId: camera.youtubeVideoId,
      youtubeChannelId: camera.youtubeChannelId,
      verifiedVideoId: camera.verifiedVideoId,
      continuousLive: true,
      sourceLiveVerified: true,
      livePlaybackVerified: false,
      liveVerifiedAt: camera.iframeCheckedAt ?? camera.metadataCheckedAt ?? "2026-12-22T07:28:26Z",
      verificationMethod: camera.metadataCheckedAt
        ? "Official YouTube channel live page and player availability. Playback is checked when opened."
        : "The official YouTube player reported a playable broadcast. Playback is checked when opened.",
      locationType: "Public webcam · approximate locality",
      country: camera.country,
      continent: camera.continent,
      region: camera.region,
      autoRefresh: false,
    },
  };
}

export const natureCameras: Camera[] = natureSources.map(camera =>
  publicYouTubeCamera({ ...camera, verifiedVideoId: camera.youtubeVideoId }));

// Preserve existing favorites, links and wall IDs. This operator requires
// separate permission for embedding or linking directly to the footage.
function operatorListing(id: string, title: string, lat: number, lon: number, country: string, region: string): Camera {
  const url = "https://africam.com/our-locations/";
  return {
    id, title, lat, lon, kind: "cameras", source: "Africam", url,
    description: "Choose the wildlife camera from Africam’s location directory. The map marker is approximate.",
    details: {
      mode: "external", mediaType: "external", operator: "Africam", country, region, continent: "Africa",
      providerUrl: url, sourcePage: url, autoRefresh: false,
    },
  };
}

/** Public broadcaster's own unsigned HLS source, published by its official live-TV page.
 * This is a TV broadcast. Its map position is an approximate headquarters reference,
 * not the location of a camera or the subject of the current programme.
 */
export const featuredStreams: Camera[] = [
  {
    id: "broadcast-dw-english",
    kind: "broadcasts",
    title: "DW English · Live TV",
    lat: 50.72,
    lon: 7.15,
    description:
      "Live DW English TV broadcast; map marker is the broadcaster headquarters in Bonn, Germany, not a camera viewpoint. Programmes include news, documentaries and current affairs.",
    source: "Deutsche Welle",
    url: "https://www.dw.com/en/live-tv/channel-english",
    details: {
      mode: "video",
      mediaType: "hls",
      streamUrl:
        "https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/master.m3u8",
      providerUrl: "https://www.dw.com/en/live-tv/channel-english",
      operator: "Deutsche Welle",
      locationType: "Broadcaster headquarters (reference)",
      region: "global",
      autoRefresh: false,
    },
  },
];

/** Continuous public webcams, kept separate from clips, snapshots and TV.
 * Verification records distinguish source-live metadata from decoded playback.
 * Playback can still fail when an operator or viewer's network is unavailable.
 */
export const featuredCameras: Camera[] = [
  ...verifiedOutdoorCameras,
  studioCamera,
  ...providerCameras,
  ...youtubeLiveSources.map(publicYouTubeCamera),
  operatorListing("live-naledi-dam", "Greater Kruger · Naledi Dam", -24.21, 30.89, "South Africa", "south-africa"),
  operatorListing("live-ol-donyo-waterhole", "Kenya · Ol Donyo wildlife", -2.50, 37.75, "Kenya", "kenya"),
  ...hallasanCameras,
  ...iowaCameras,
  ...iowaSnapshots,
  ...polarCameras,
  ...geonetCameras,
  ...hawaiiCameras,
  ...roadWeatherCameras,
];
