import { readCameraListing } from "../lib/cameraListing.js";
import { iowaCameras } from "./iowaCameras.js";
import { publishedNetwork } from "./publishedStreams.js";
import { garrTrack } from "./nativeHls.js";

// Native WebKit can expose a growing HLS window as a finite video. Only
// these known public playlists can supply independent evidence.
// Never follow redirects, other origins, arbitrary variants, or media URLs.
const master = /^https:\/\/wzmedia\.dot\.ca\.gov\/D[347]\/[\w.%-]+\.stream\/playlist\.m3u8$/;
const studio = "https://play.video.serverroom.net/o/wowza4/wlngstudiowebcam/livestream/playlist.m3u8";

async function playlist(url, signal) {
  const response = await fetch(url, { credentials: "omit", redirect: "error", cache: "no-store", signal });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    return;
  }
  const text = await readCameraListing(response, 65536, null);
  if (/^#EXTM3U\s/.test(text) && !/#EXT-X-(ENDLIST|PLAYLIST-TYPE:VOD)/.test(text))
    return text;
}

/** @param {string} url @param {import("./types").Camera} [camera] @param {string} [nativeVideo] */
export function roadPlaylistWindow(url, camera, nativeVideo) {
  const network = camera?.details?.streamUrl === url ? publishedNetwork(camera) : undefined;
  if (nativeVideo) {
    // Measure the track the decoder is actually using, never an audio
    // track or another resolution whose sequence could advance separately.
    if ((network !== "ingv" && network !== "ismar") ||
        (nativeVideo !== garrTrack(url, network, true) && nativeVideo !== garrTrack(url, network, false))) return;
    return playlistWindow(nativeVideo);
  }
  if (network === "iowa" || iowaCameras.some(camera => camera.details.streamUrl === url))
    return playlistWindow(url, /^#EXT-X-STREAM-INF:[^\r\n]+\r?\n(stream\.m3u8)\r?$/m);
  // The two video-only ISMAR tracks start at 0. Require the master to
  // declare the video resolution, and never follow an unknown track.
  if (network === "ismar")
    return playlistWindow(url, /^#EXT-X-STREAM-INF:[^\r\n]*\bRESOLUTION=(?:640x360|1280x720)(?:,[^\r\n]*)?\r?\n([01]\.m3u8)\r?$/m);
  // INGV on GARR TV has a separate audio rendition (0.m3u8). Check a video
  // variant for a moving playlist window only after frames advance.
  if (network === "ingv")
    return playlistWindow(url, /^#EXT-X-STREAM-INF:[^\r\n]+\r?\n([1-9]\d?\.m3u8)\r?$/m);
  if (network === "vegvesen")
    return playlistWindow(url, /^#EXT-X-STREAM-INF:[^\r\n]+\r?\n(hls_\d+_stream_\d+_orig\.m3u8)\r?$/m);
  if (network !== "sdot" && network !== "mdsha" && !master.test(url)) return;
  return playlistWindow(url, /^#EXT-X-STREAM-INF:[^\r\n]+\r?\n(chunklist_[\w-]+\.m3u8)\r?$/m);
}

/** @param {string} url */
export function studioPlaylistWindow(url) {
  if (url !== studio) return;
  // The operator supplies a session-specific relative child. Use the same
  // child for both measurements. No tokens are persisted or logged.
  return playlistWindow(url, /^#EXT-X-STREAM-INF:[^\r\n]+\r?\n(main_stream\.m3u8(?:\?s=[\da-f]{16,64})?)\r?$/m);
}

/**
 * Call only on advancing displayed frames. One master and two media
 * playlists usually suffice. A stale response gets one more interval.
 * @param {string} url
 * @param {RegExp} [variantPattern]
 */
function playlistWindow(url, variantPattern) {
  let media = variantPattern ? "" : url;
  let sequence;
  let targetSeconds = 0;
  let next = 0;
  let attempts = 0;
  let busy = false;
  let live = false;
  const abort = new AbortController();
  async function check() {
    const timeout = setTimeout(() => abort.abort(), 8000);
    try {
      if (!media && variantPattern) {
        const index = await playlist(url, abort.signal);
        const variant = index?.match(variantPattern)?.[1];
        if (!variant) return;
        media = new URL(variant, url).href;
      }
      const text = await playlist(media, abort.signal);
      const value = Number(text?.match(/^#EXT-X-MEDIA-SEQUENCE:(\d+)\r?$/m)?.[1]);
      const duration = Number(text?.match(/^#EXT-X-TARGETDURATION:(\d+)\r?$/m)?.[1]);
      if (!Number.isSafeInteger(value) || !(duration > 0 && duration <= 30) ||
          !/^#EXTINF:[\d.]+,/m.test(text || "")) return;
      if (sequence !== undefined && value > sequence) live = true;
      sequence = value;
      targetSeconds = duration;
      next = performance.now() + duration * 1000;
    } catch {
      // A network, CORS or parsing failure cannot establish a live window.
    } finally {
      clearTimeout(timeout);
      busy = false;
    }
  }
  return {
    // Only trust a segment duration once the live sequence has advanced.
    get targetSeconds() { return live ? targetSeconds : 0; },
    advancing() {
      if (abort.signal.aborted) return false;
      if (!live && !busy && attempts < 3 && performance.now() >= next) {
        busy = true;
        attempts++;
        next = performance.now() + 12000;
        void check();
      }
      return live;
    },
    dispose: () => abort.abort(),
  };
}
