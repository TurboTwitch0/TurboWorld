import type { Camera } from "./types";

export const studioCamera: Camera = {
  id: "live-wlng-studio",
  kind: "cameras",
  title: "Sag Harbor · WLNG studio webcam",
  lat: 40.9975,
  lon: -72.2885,
  description:
    "Continuous camera inside WLNG 92.1 FM's radio studio in Sag Harbor, New York. This is an indoor studio viewpoint, not a street or traffic camera. Map location is approximate.",
  source: "WLNG 92.1 FM · official studio webcam",
  url: "https://www.wlng.com/index.cfm?ref=10300",
  details: {
    mode: "video",
    mediaType: "hls",
    streamUrl:
      "https://play.video.serverroom.net/o/wowza4/wlngstudiowebcam/livestream/playlist.m3u8",
    providerUrl: "https://www.wlng.com/index.cfm?ref=10300",
    operator: "WLNG 92.1 FM",
    continuousLive: true,
    verifiedLive: true,
    isLive: true,
    sourceLiveVerified: true,
    livePlaybackVerified: true,
    liveVerifiedAt: "2026-12-01T00:59:00Z",
    verificationMethod:
      "Official public live playlist and advancing decoded HLS video frames",
    locationType: "Indoor studio webcam · approximate locality",
    country: "United States",
    continent: "North America",
    region: "usa",
    autoRefresh: false,
  },
};
