import type { Camera } from "./types";
import { approvedCameraEmbed } from "./providerCameras";
import { cameraFilters, cameraSubject, playbackCheckDate } from "./cameraFilters.js";

// Local player metadata and the two traffic directories load independently.
export type CameraLayer = "off" | "local" | "cameraLondon" | "cameraCalifornia" | "both";

export function cameraTrafficSource(id?: string) {
  if (id?.startsWith("tfl-")) return "cameraLondon";
  if (id?.startsWith("caltrans-")) return "cameraCalifornia";
}

export type CameraFilter = typeof cameraFilters[number]["id"];

export function cameraRegionName(value: unknown) {
  const region = String(value || "");
  if (region === "us-parks") return "US national parks";
  return region === "usa" ? "USA" : region.replace(/[-_]/g, " ")
    .replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

/** Source classification; actual playing status is reported by the player. */
export function isContinuousWebcam(camera: Camera) {
  const d = camera.details || {};
  return (
    camera.kind === "cameras" &&
    (d.continuousLive === true ||
      (d.verifiedLive === true && d.isLive === true)) &&
    (["hls", "youtube"].includes(String(d.mediaType)) ||
      Boolean(approvedCameraEmbed(camera)))
  );
}

export function hasCameraPlayer(camera: Camera) {
  if (camera.details?.mediaType === "embed")
    return Boolean(approvedCameraEmbed(camera));
  return Boolean(
    camera.details?.streamUrl ||
      (camera.details?.mediaType === "youtube" &&
        (/^[a-zA-Z0-9_-]{11}$/.test(
          String(camera.details?.youtubeVideoId || ""),
        ) ||
          /^UC[a-zA-Z0-9_-]{22}$/.test(
            String(camera.details?.youtubeChannelId || ""),
          ))),
  );
}

export function isVerifiedLiveCamera(camera: Camera) {
  return (
    isContinuousWebcam(camera) && camera.details?.livePlaybackVerified === true
  );
}

export function matchesCameraFilter(camera: Camera, filter: CameraFilter) {
  if (!hasCameraPlayer(camera)) return filter === "all" && camera.details?.mediaType === "external" && !!camera.url;
  if (filter === "live") return isVerifiedLiveCamera(camera);
  if (filter === "nature" || filter === "roads") return cameraSubject(camera.id) === filter;
  if (filter === "streams") return camera.details?.mediaType === "hls";
  if (filter === "youtube")
    return (
      isContinuousWebcam(camera) && camera.details?.mediaType === "youtube"
    );
  if (filter === "clips") return camera.details?.mediaType === "clip";
  if (filter === "snapshots")
    return (
      camera.details?.mediaType === "snapshot" ||
      camera.details?.mode === "image"
    );
  return true;
}

export function cameraSourceLabel(camera: Camera) {
  if (camera.details?.mediaType === "youtube") return "YOUTUBE WEBCAM";
  if (isVerifiedLiveCamera(camera)) {
    const checked = playbackCheckDate(camera);
    return checked ? "HLS TESTED " + checked.toUpperCase() : "PLAYBACK TESTED";
  }
  if (isContinuousWebcam(camera)) return "CONTINUOUS LIVE SOURCE";
  if (camera.details?.mediaType === "clip") return "RECENT CLIP";
  if (
    camera.details?.mediaType === "snapshot" ||
    camera.details?.mode === "image"
  )
    return "UPDATING SNAPSHOT";
  if (camera.details?.mediaType === "hls") return "HLS SOURCE";
  return hasCameraPlayer(camera) ? "CAMERA SOURCE" : "OPERATOR PAGE";
}
