import type { Camera } from "./types";

/** Public outdoor HLS sources with decoded-frame verification for active entries.
 * No YouTube metadata-only records are included in this primary-playback list.
 * Source availability can change; the player still verifies runtime playback.
 */
export const verifiedOutdoorCameras: Camera[] = [
  {
    id: "live-jeju-witseoreum",
    kind: "cameras",
    title: "Jeju · Witseoreum alpine view",
    lat: 33.3607275,
    lon: 126.5210271,
    description:
      "Live view of the Witseoreum area in Hallasan National Park on Jeju Island. The map marks the approximate area.",
    source: "Jeju government · Hallasan National Park",
    url: "https://www.jeju.go.kr/tool/hallacctv/#witseoreum",
    details: {
      mode: "video",
      mediaType: "hls",
      streamUrl:
        "https://hallacctv.kr/media/api/v1/hls/vurix/194434/100003/0/0",
      operator: "Jeju government",
      continuousLive: true,
      livePlaybackVerified: true,
      liveVerifiedAt: "2026-12-06T18:18:32Z",
      verificationMethod:
        "Advancing 720p HLS video in TurboWorld in desktop Chromium and phone-sized WebKit",
      locationType: "Outdoor alpine webcam · approximate locality",
      country: "South Korea",
      continent: "Asia",
      region: "south-korea",
      autoRefresh: false,
    },
  },
  {
    id: "live-douarnenez-beach",
    kind: "cameras",
    title: "Douarnenez · Sables Blancs beach",
    lat: 48.102376,
    lon: -4.353041,
    description:
      "Continuous outdoor camera over Sables Blancs beach and Douarnenez Bay in Brittany, France. Approximate mapped viewpoint.",
    source: "Vision-Environnement · Les Sables Blancs",
    url: "https://www.vision-environnement.com/webcam/france/bretagne/85-douarnenez/",
    details: {
      mode: "video",
      mediaType: "hls",
      streamUrl:
        "https://visionenvironnement.quanteec.com/contents/encodings/live/1f1a5b37-b247-4e15-746c-7561-6665-64-aa5e-d27be2eaf3d7d/master.m3u8",
      providerUrl:
        "https://www.vision-environnement.com/webcam/france/bretagne/85-douarnenez/",
      sourcePage:
        "https://www.vision-environnement.com/live/player/player.php?id=douarnenez",
      operator: "Vision-Environnement · Les Sables Blancs",
      continuousLive: true,
      verifiedLive: true,
      isLive: true,
      sourceLiveVerified: true,
      livePlaybackVerified: true,
      liveVerifiedAt: "2026-11-16T14:26:51Z",
      verificationMethod:
        "Actual decoded frames and advancing media time in existing CameraPlayer; official public unsigned live HLS with current advancing playlist, no ENDLIST and CORS*",
      locationType: "Outdoor coastal webcam · approximate published viewpoint",
      country: "France",
      continent: "Europe",
      region: "france",
      autoRefresh: false,
    },
  },
  {
    id: "live-penestin-beach",
    kind: "cameras",
    title: "Pénestin · Brittany coast",
    lat: 47.4671613,
    lon: -2.491509,
    description:
      "Continuous outdoor coastal camera in Pénestin, Brittany, France. Approximate mapped viewpoint.",
    source: "Vision-Environnement · Pénestin",
    url: "https://www.vision-environnement.com/webcam/france/bretagne/3002-penestin/",
    details: {
      mode: "video",
      mediaType: "hls",
      streamUrl:
        "https://visionenvironnement.quanteec.com/contents/encodings/live/6c8db124-f44e-4da1-746c-7561-6665-64-a7db-77db9ffc8c43d/master.m3u8",
      providerUrl:
        "https://www.vision-environnement.com/webcam/france/bretagne/3002-penestin/",
      sourcePage:
        "https://www.vision-environnement.com/live/player/webcams-paris/penestin0.php",
      operator: "Vision-Environnement · Pénestin",
      continuousLive: true,
      verifiedLive: true,
      isLive: true,
      sourceLiveVerified: true,
      livePlaybackVerified: true,
      liveVerifiedAt: "2026-11-16T14:26:51Z",
      verificationMethod:
        "Actual decoded frames and advancing media time in existing CameraPlayer; official public unsigned live HLS with current advancing playlist, no ENDLIST and CORS*",
      locationType: "Outdoor coastal webcam · approximate published viewpoint",
      country: "France",
      continent: "Europe",
      region: "france",
      autoRefresh: false,
    },
  },
  {
    id: "live-tybee-beach",
    kind: "cameras",
    title: "Tybee Island · Beach and pier",
    lat: 32.0044029,
    lon: -80.8800784,
    description:
      "Continuous outdoor beach and pier camera at Tybee Island, Georgia, United States. Approximate published locality.",
    source: "Vision-Environnement · Tybee Island public webcam",
    url: "https://www.vision-environnement.com/webcam/usa/georgie/993-tybee-island/",
    details: {
      mode: "video",
      mediaType: "hls",
      streamUrl:
        "https://5b5d5bdb0d55e.streamlock.net/live/camera_hotel-tybee.stream/playlist.m3u8",
      providerUrl:
        "https://www.vision-environnement.com/webcam/usa/georgie/993-tybee-island/",
      sourcePage:
        "https://www.vision-environnement.com/webcam/usa/georgie/993-tybee-island/",
      operator: "Tybee Island public beach webcam",
      continuousLive: true,
      verifiedLive: true,
      isLive: true,
      sourceLiveVerified: true,
      livePlaybackVerified: true,
      liveVerifiedAt: "2026-11-16T14:29:03Z",
      verificationMethod:
        "Actual advancing decoded HLS video frames in Chromium; published unsigned source URL; advancing live media sequence without ENDLIST and CORS*",
      locationType: "Outdoor webcam · approximate published locality",
      country: "United States",
      continent: "North America",
      region: "usa",
      autoRefresh: false,
    },
  },
  {
    id: "live-dokkum-canal",
    kind: "cameras",
    title: "Dokkum · Canal waterfront",
    lat: 53.32224,
    lon: 5.99697,
    description:
      "Public canal and waterfront camera in Dokkum, Friesland. The published video endpoint was unavailable at the last check. Map location is approximate.",
    source: "Vision-Environnement · Dokkum public webcam",
    url: "https://www.vision-environnement.com/webcam/pays-bas/frise/17648-dokkum-dokkum/",
    details: {
      mode: "video",
      mediaType: "hls",
      streamUrl:
        "https://6162417352ffd.streamlock.net/live/dokkum.stream/playlist.m3u8",
      providerUrl:
        "https://www.vision-environnement.com/webcam/pays-bas/frise/17648-dokkum-dokkum/",
      sourcePage:
        "https://www.vision-environnement.com/webcam/pays-bas/frise/17648-dokkum-dokkum/",
      operator: "Dokkum public webcam",
      continuousLive: false,
      livePlaybackVerified: false,
      locationType: "Outdoor webcam · approximate published locality",
      country: "Netherlands",
      continent: "Europe",
      region: "netherlands",
      autoRefresh: false,
    },
  },
  {
    id: "live-holwerd-waterfront",
    kind: "cameras",
    title: "Holwerd · Wadden Sea waterfront",
    lat: 53.36815,
    lon: 5.90073,
    description:
      "Public live view of Holwerd’s waterfront in Friesland, Netherlands. Map location is approximate.",
    source: "Vision-Environnement · Holwerd public webcam",
    url: "https://www.vision-environnement.com/webcam/pays-bas/frise/17647-holwerd-holwerd-720p/",
    details: {
      mode: "video",
      mediaType: "hls",
      streamUrl:
        "https://5b8d2cbe62ad6.streamlock.net/crop/holwerd.stream_720p/playlist.m3u8",
      operator: "Holwerd public webcam",
      continuousLive: true,
      livePlaybackVerified: true,
      liveVerifiedAt: "2026-12-01T00:59:00Z",
      verificationMethod: "Advancing HLS video time and decoded frames in Chromium",
      locationType: "Outdoor waterfront webcam · approximate locality",
      country: "Netherlands",
      continent: "Europe",
      region: "netherlands",
      autoRefresh: false,
    },
  },
  {
    id: "live-earnewald-waterfront",
    kind: "cameras",
    title: "Earnewâld · Friesland waterway",
    lat: 53.13109,
    lon: 5.94609,
    description:
      "Continuous outdoor waterway and waterfront camera in Earnewâld, Friesland, Netherlands. Approximate published locality.",
    source: "Vision-Environnement · Earnewâld public webcam",
    url: "https://www.vision-environnement.com/webcam/pays-bas/frise/17645-earnewald-eernewoude/",
    details: {
      mode: "video",
      mediaType: "hls",
      streamUrl:
        "https://5b8d2cbe62ad6.streamlock.net/live/eernewoude.stream/playlist.m3u8",
      providerUrl:
        "https://www.vision-environnement.com/webcam/pays-bas/frise/17645-earnewald-eernewoude/",
      sourcePage:
        "https://www.vision-environnement.com/webcam/pays-bas/frise/17645-earnewald-eernewoude/",
      operator: "Earnewâld public webcam",
      continuousLive: true,
      verifiedLive: true,
      isLive: true,
      sourceLiveVerified: true,
      livePlaybackVerified: true,
      liveVerifiedAt: "2026-11-16T14:29:03Z",
      verificationMethod:
        "Actual advancing decoded HLS video frames in Chromium; published unsigned source URL; advancing live media sequence without ENDLIST and CORS*",
      locationType: "Outdoor webcam · approximate published locality",
      country: "Netherlands",
      continent: "Europe",
      region: "netherlands",
      autoRefresh: false,
    },
  },
];
