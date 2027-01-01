import { useEffect, useRef, useState } from "react";
import { stationFileSeconds } from "../lib/cameraListing.js";
import { isOnline, useOnline } from "./useOnline";
import { useStreamRetry } from "./useStreamRetry";
import {
  bufferedLiveTarget, bufferedRecoveryTarget, datedPlaylistRestart, exhaustedStreamDelay, liveBufferExhausted,
  operatorDeadline, recentSegments, shortLiveWindow, streamDeadline,
} from "./streamRetry.js";
import type HlsEngine from "hls.js";
import {
  ArrowLeftRight,
  Camera as CameraIcon,
  ExternalLink,
  RefreshCw,
  FastForward,
  Circle,
  Square,
} from "lucide-react";
import type { Camera } from "./types";
import CameraLicences, { stationCredit } from "./CameraLicences";
import CameraAlternatives from "./CameraAlternatives";
import { captureVideo, directVideoCapture, cameraRecordingAvailable, finishVideoCapture } from "./videoCapture";
import { atNativeLiveEnd, limitIsmarTile, nativeHlsFirst, nativeGarrVideo, nativeLiveWindow } from "./nativeHls.js";
import { videoFrames } from "./videoFrames.js";
import { isPreviewRoad } from "./previewRoads.js";
import { isIowaRoad } from "./iowaCameras.js";
import { compactPhoto, fotoWebcamPage, publishedNetwork } from "./publishedStreams.js";
import { chartReader } from "./chartReader.js";
import { chartSignal } from "./chartSignal.js";
import { roadPlaylistWindow, studioPlaylistWindow } from "./roadPlaylist.js";
import { prepareRecordingBlob } from "./webmRecording.js";
import { download } from "./download";
import { approvedCameraEmbed } from "./providerCameras";
import YouTubePlayer, {
  youtubeChannelId,
  youtubeVideoId,
} from "./YouTubePlayer";
import "./extensions.css";
// Wall tiles can re-render together as video advances. Reuse the device's
// short time formats and keep the time zone visible on small screens.
const mediaOptions: Intl.DateTimeFormatOptions = {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  second: "2-digit", hourCycle: "h23", timeZoneName: "short",
};
const thisYear = new Intl.DateTimeFormat(undefined, mediaOptions);
const otherYear = new Intl.DateTimeFormat(undefined, { ...mediaOptions, year: "numeric" });
function mediaTimeLabel(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return (date.getFullYear() === new Date().getFullYear() ? thisYear : otherYear).format(date);
}

function safeLink(value?: string) {
  try {
    if (!value) return "";
    const u = new URL(value);
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : "";
  } catch {
    return "";
  }
}
function whenReady(start: () => void, picture?: HTMLElement | null) {
  let cancelled = false;
  // A compact player can be open in a foreground tab but below the wall's
  // scroll area. Wait for its own intersection as well as connectivity.
  let visible = !picture || typeof IntersectionObserver === "undefined";
  const observer = visible ? undefined : new IntersectionObserver(entries => {
    visible = entries[entries.length - 1].isIntersecting;
    check();
  });
  function cancel() {
    cancelled = true;
    observer?.disconnect();
    window.removeEventListener("online", check);
    document.removeEventListener("visibilitychange", check);
  }
  function check() {
    if (cancelled || !visible || document.hidden || !isOnline()) return;
    cancel();
    start();
  }
  window.addEventListener("online", check);
  document.addEventListener("visibilitychange", check);
  if (picture) observer?.observe(picture);
  check();
  return cancel;
}

export type CameraPlaybackStatus =
  | "offline"
  | "idle"
  | "connecting"
  | "live"
  | "clip"
  | "snapshot"
  | "staleSnapshot"
  | "paused"
  | "unavailable"
  | "external"
  | "video";
type CameraPlayerProps = {
  camera: Camera;
  compact?: boolean;
  expandedTile?: boolean;
  preferSnapshot?: boolean;
  playbackOnly?: boolean;
  onSelectAlternative?: (camera: Camera) => void;
  occupied?: ReadonlySet<string>;
  startButtonRef?: (button: HTMLButtonElement | null) => void;
  onStatus?: (status: CameraPlaybackStatus) => void;
  onRecordingChange?: (recording: boolean) => void;
};

export default function CameraPlayer(props: CameraPlayerProps) {
  const details = props.camera.details;
  if (details?.mediaType === "embed")
    return <ProviderCameraPlayer {...props} />;
  if (
    details?.mediaType === "youtube" ||
    youtubeVideoId(details?.youtubeVideoId) ||
    youtubeVideoId(details?.streamUrl) ||
    youtubeChannelId(details?.youtubeChannelId) ||
    youtubeChannelId(details?.streamUrl)
  )
    return <YouTubePlayer key={props.camera.id} {...props} />;
  return <DirectCameraPlayer key={props.camera.id} {...props} />;
}

function ProviderCameraPlayer({
  camera,
  compact,
  onStatus,
}: CameraPlayerProps) {
  const source = approvedCameraEmbed(camera);
  const [retry, setRetry] = useState(0);
  const statusCallback = useRef(onStatus);
  statusCallback.current = onStatus;
  useEffect(() => {
    statusCallback.current?.(source ? "external" : "unavailable");
  }, [source]);

  return (
    <div
      className={`tw-camera-player tw-provider-player ${compact ? "compact" : ""}`}
      data-camera-id={camera.id}
    >
      <div className="tw-camera-playback-heading">
        <span className="tw-camera-playback-status" role="status">
          {source ? `${source.provider} player` : "Camera source unavailable"}
        </span>
      </div>
      {source && (
        <>
          <div className="tw-camera-picture">
            <iframe
              key={`${source.id}-${retry}`}
              src={source.embed}
              title={`${source.title} live camera`}
              allow="autoplay; fullscreen; picture-in-picture"
              allowFullScreen
              sandbox="allow-scripts allow-same-origin"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
          <div className="tw-camera-freshness">
            <a
              className="tw-camera-provenance"
              href={source.page}
              target="_blank"
              rel="noreferrer"
            >
              {source.operator} · Open source <ExternalLink size={12} />
            </a>
          </div>
          <div className="tw-camera-controls">
            <div className="tw-camera-record-actions">
              <button onClick={() => setRetry((value) => value + 1)}>
                <RefreshCw size={13} /> Reconnect camera
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function DirectCameraPlayer({
  camera,
  compact = false,
  expandedTile = false,
  occupied,
  onSelectAlternative,
  onStatus,
  onRecordingChange,
  preferSnapshot = false,
  playbackOnly = false,
}: CameraPlayerProps) {
  const [failed, setFailed] = useState(false);
  const online = useOnline();
  const imageOnly = useRef("");
  const retryFirstImage = useRef(false);
  const [imageFailures, setImageFailures] = useState(0);
  // A saved road camera can start on a still without an attempted stream.
  // Keep that choice separate from a failed transport, even after refresh.
  const [snapshotChoice, setSnapshotChoice] = useState<"default" | "selected" | { error:string } | null>(
    preferSnapshot && camera.details?.snapshotUrl ? "default" : null,
  );
  const fallbackSnapshot = !!snapshotChoice;
  const [playbackStatus, setPlaybackStatus] =
    useState<CameraPlaybackStatus>("connecting");
  const [providerMediaTime, setProviderMediaTime] = useState<string | null>(
    null,
  );
  const statusCallback = useRef(onStatus);
  statusCallback.current = onStatus;
  const recordingCallback = useRef(onRecordingChange);
  recordingCallback.current = onRecordingChange;
  const mediaTimeRequested = useRef("");
  const headAbort = useRef<AbortController | null>(null);
  const [playbackMessage, setPlaybackMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const resumedLiveAttempt = useRef(false);
  const segments = useRef<ReturnType<typeof recentSegments> | null>(null);
  const decodeRetries = useRef(0);
  const failedStarts = useRef(new Set<number>());
  const [snapshot, setSnapshot] = useState({ base: "", url: "", dimensions: "", wide: false });
  const [videoDimensions, setVideoDimensions] = useState("");
  const [clipTick, setClipTick] = useState(0);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [refreshEnabled, setRefreshEnabled] = useState(false);
  const [snapshotTick, setSnapshotTick] = useState(0);
  const [fitPanorama, setFitPanorama] = useState(false);
  const [ready, setReady] = useState(false);
  const [hasLiveWindow, setHasLiveWindow] = useState(false);
  const [useCors, setUseCors] = useState(true);
  const [recording, setRecording] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [recordingMessage, setRecordingMessage] = useState<string | { warning: string }>("");
  const [elapsed, setElapsed] = useState(0);
  const playerRef = useRef<HTMLVideoElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const recovery = useStreamRetry(String(camera.details?.streamUrl || ""), pictureRef, () => {
    setSnapshotChoice(null);
    setFailed(false);
    setPlaybackStatus("connecting");
    setPlaybackMessage("Reconnecting to the camera…");
    setRetry(value => value + 1);
  });
  const stopRef = useRef<HTMLButtonElement>(null);
  const goLive = useRef<(() => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingClock = useRef({ start: 0, end: 0 });
  const capturedRef = useRef<ReturnType<typeof captureVideo> | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const saveRequested = useRef(false);
  const mounted = useRef(true);
  const sourceKeyRef = useRef(
    `${camera.id}|${String(camera.details?.streamUrl || "")}`,
  );
  const snapshotFallback = camera.details?.mode === "image" ? "" : safeLink(
    String(
      camera.details?.snapshotUrl || camera.details?.fallbackImageUrl || "",
    ),
  );
  const declaredType = fallbackSnapshot
    ? "snapshot"
    : String(camera.details?.mediaType || "");
  const photoPage = fotoWebcamPage(camera);
  const thumbnail = compact && compactPhoto(camera);
  const mediaBase = safeLink(
    String(fallbackSnapshot ? snapshotFallback : thumbnail || camera.details?.streamUrl || ""),
  );
  let media = mediaBase;
  if (declaredType === "clip" && mediaBase && clipTick) {
    const url = new URL(mediaBase);
    url.searchParams.set("_tw_clip", String(clipTick));
    media = url.href;
  }
  const link = safeLink(camera.details?.providerUrl || camera.url);
  const airfieldPage = !media && !!link && camera.details?.network === "dgac";
  const trafficPage = !media && !!link && camera.details?.mediaType === "external" &&
    (camera.details.network === "iowa" || camera.details.network === "sdot");
  const isHls =
    !fallbackSnapshot &&
    (declaredType === "hls" || /\.m3u8(?:$|[?#])/i.test(media));
  const verifiedContinuous = declaredType === "hls" &&
    camera.details?.continuousLive === true && camera.details?.livePlaybackVerified === true;
  const roadStream = !fallbackSnapshot && (isIowaRoad(camera) || isPreviewRoad(camera) ||
    !!publishedNetwork(camera));
  const video =
    !fallbackSnapshot && (camera.details?.mode === "video" || isHls);
  const mediaType = isHls
    ? "hls"
    : declaredType === "clip"
      ? "clip"
      : !video
        ? "snapshot"
        : "video";
  const sourceTime =
    providerMediaTime ||
    (typeof camera.details?.providerFrameTime === "string"
      ? camera.details.providerFrameTime
      : null);
  const catalogTime =
    typeof camera.details?.catalogUpdatedAt === "string"
      ? camera.details.catalogUpdatedAt
      : null;
  const refreshSeconds = typeof camera.details?.refreshSeconds === "number"
    ? Math.max(30, Math.min(3600, Math.round(camera.details.refreshSeconds))) : 30;
  const refreshLabel = refreshSeconds % 60 === 0 ? `${refreshSeconds / 60} min` : `${refreshSeconds}s`;
  const slopeArchive = camera.details?.network === "geoslope";
  // A successful GET can keep returning an old file. Only compare file
  // timestamps from this image, never a catalogue or device load time.
  const network = camera.details?.network;
  const expectedAge = network === "usap" || network === "ingv" ? stationFileSeconds[network] :
    network === "avwx" ? 30 * 60 : network === "lta" ? 25 * 60 : slopeArchive ? 90 * 60 : Math.max(1800, refreshSeconds * 3);
  const expiresAt = playbackStatus === "snapshot" && camera.details?.directoryDate && providerMediaTime
    ? Date.parse(providerMediaTime) + expectedAge * 1000 : Infinity;
  const [agedAt, setAgedAt] = useState<number>();
  const oldFile = expiresAt === agedAt || Date.now() >= expiresAt;
  // A paused wall tile may never render again. Wake once at the file's
  // deadline, without polling the operator or switching auto-refresh on.
  useEffect(() => {
    if (!Number.isFinite(expiresAt) || oldFile) return;
    const expire = () => setAgedAt(expiresAt);
    const resume = () => {
      if (!document.hidden && Date.now() >= expiresAt) expire();
    };
    const delay = expiresAt - Date.now();
    // Reject implausible future timestamps before they can overflow a timer.
    if (delay > (expectedAge + 120) * 1000) return;
    const timer = window.setTimeout(expire, Math.max(0, delay));
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [expectedAge, expiresAt, oldFile]);
  const shownStatus = !online ? "offline"
    : playbackStatus === "snapshot" && (imageFailures || oldFile) ? "staleSnapshot" : playbackStatus;
  const defaultSnapshotRefresh =
    !video &&
    (camera.details?.autoRefresh === true ||
      camera.details?.verifiedSnapshot === true);
  const statusLabels: Record<CameraPlaybackStatus, string> = {
    offline: "Offline",
    idle: "Ready to start",
    connecting: "Connecting",
    live: "Live HLS",
    clip: "Recent clip",
    snapshot: "Snapshot",
    staleSnapshot: "Snapshot",
    paused: "Paused",
    unavailable: "Feed unavailable",
    external: "Official source",
    video: "Video playback",
  };
  function updateMediaTime(url = media) {
    if (!isOnline() || !url || mediaType === "hls" || camera.details?.supportsMediaTime === false || mediaTimeRequested.current === url)
      return;
    mediaTimeRequested.current = url;
    setProviderMediaTime(null);
    headAbort.current?.abort();
    const controller = new AbortController();
    headAbort.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    void fetch(url, {
      method: mediaType === "clip" ? "GET" : "HEAD",
      headers: mediaType === "clip" ? { Range: "bytes=0-0" } : undefined,
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => {
        const modified = response.headers.get("last-modified");
        void response.body?.cancel();
        if (!controller.signal.aborted && mounted.current && mediaTimeRequested.current === url)
          setProviderMediaTime(response.ok && modified ? modified : null);
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(timeout));
  }
  const viewOnly = camera.details?.playbackOnly === true;
  const recordingSupported = !viewOnly && cameraRecordingAvailable;
  const sequence = camera.details?.network === "sct" ? camera.id : "";
  const galicia = network === "galicia" ? camera.id : "";
  const station = camera.details?.network === "klcg" ? String(camera.details.code) : sequence || galicia;
  const japanStation = camera.details?.network === "jma" || camera.details?.network === "moej";
  const swissPanorama = network === "meteoswiss";
  const airportPhoto = network === "avwx";
  const credit = stationCredit(camera);
  const parkAir = network === "nps" && /^nps-[a-z]{4}-air$/.test(camera.id);
  const operatorStamped = japanStation || network === "arso" || parkAir;
  const datedStation = operatorStamped || camera.details?.network === "lta" || slopeArchive || camera.details?.network === "usap" ||
    (!video && camera.details?.network === "ingv") ? camera.id : "";
  const waitForImage = station || datedStation
    ? "Station temporarily unavailable. Please wait before retrying."
    : "The camera operator asked us to wait before retrying.";
  let snapshotUrl = media;
  if (media && !video && snapshotTick && !swissPanorama && !airportPhoto && (!station || galicia) && (!datedStation || parkAir)) {
    const url = new URL(media);
    url.searchParams.set("_tw_refresh", String(snapshotTick));
    snapshotUrl = url.href;
  }

  useEffect(() => {
    if (!media) setPlaybackStatus(link ? "external" : "unavailable");
  }, [media, link]);

  function stopCapturedTracks() {
    capturedRef.current?.dispose();
    capturedRef.current = null;
  }

  function showSnapshotFallback(reason?: string, keepRetry = false) {
    if (!snapshotFallback) return false;
    if (!keepRetry) recovery.cancel();
    setSnapshotChoice(reason ? { error:reason } : "selected");
    setFailed(false);
    setReady(false);
    setPlaybackStatus("connecting");
    setLoadedAt(null);
    setProviderMediaTime(null);
    mediaTimeRequested.current = "";
    setPlaybackMessage(reason || "");
    return true;
  }
  useEffect(() => {
    const nextKey = `${camera.id}|${String(camera.details?.streamUrl || "")}`;
    if (sourceKeyRef.current === nextKey) return;
    sourceKeyRef.current = nextKey;
    failedStarts.current.clear();
    segments.current = null;
    retryFirstImage.current = false;
    setImageFailures(0);
    setFailed(false);
    setSnapshotChoice(preferSnapshot && snapshotFallback ? "default" : null);
    setPlaybackStatus("connecting");
    setReady(false);
    setUseCors(true);
    setAttempt(0);
    resumedLiveAttempt.current = false;
    decodeRetries.current = 0;
    setPlaybackMessage("");
    setProviderMediaTime(null);
    setLoadedAt(null);
    setClipTick(0);
    mediaTimeRequested.current = "";
    saveRequested.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
    stopCapturedTracks();
    setRecording(false);
    setFinishing(false);
    setRecordingMessage("");
  }, [camera.id, camera.details?.streamUrl]);
  useEffect(() => {
    if (mediaType !== "clip" || recording || starting || failed) return;
    const timer = window.setInterval(() => {
      if (isOnline() && !document.hidden && !playerRef.current?.paused) setClipTick(Date.now());
    }, 60000);
    return () => window.clearInterval(timer);
  }, [mediaType, recording, starting, failed]);
  useEffect(() => {
    statusCallback.current?.(shownStatus);
  }, [shownStatus]);
  useEffect(() => {
    recordingCallback.current?.(starting || recording || finishing);
  }, [starting, recording, finishing]);
  useEffect(() => {
    setFitPanorama(airportPhoto);
    setRefreshEnabled(defaultSnapshotRefresh);
    setSnapshotTick(0);
  }, [camera.id, defaultSnapshotRefresh, airportPhoto]);
  // Retire the old object URL only after React has switched the displayed
  // image. An interrupted refresh must leave its last good picture usable.
  useEffect(() => () => {
    if (snapshot.url.startsWith("blob:")) URL.revokeObjectURL(snapshot.url);
  }, [snapshot.url]);
  // Keep the last complete frame visible until its replacement has loaded.
  // A failed refresh must not erase the image or advance the load timestamp.
  useEffect(() => {
    if (!snapshotUrl || video || failed) return;
    if (document.hidden || !isOnline()) return whenReady(() => setRetry(n => n + 1));
    if (streamDeadline(mediaBase) > performance.now()) {
      setFailed(snapshot.base !== mediaBase);
      setPlaybackStatus(snapshot.base === mediaBase ? "snapshot" : "unavailable");
      setPlaybackMessage(waitForImage);
      return;
    }
    const next = new Image();
    const controller = new AbortController();
    // These operators allow cross-origin GETs. Read the file time from
    // that exact image. A second HEAD may fail or refer to a newer file.
    const readHeaders = !!station || !!datedStation || swissPanorama || airportPhoto || ["weathercam.digitraffic.fi", "gml.noaa.gov", "cwwp2.dot.ca.gov",
      "tdcctv.data.one.gov.hk", "usgs-nims-images.s3.amazonaws.com", "www.drivebc.ca", "www.cita.lu", "www.eso.org"]
      .includes(new URL(mediaBase).hostname);
    let directImage = !station && !datedStation && imageOnly.current === mediaBase;
    let imageUrl = snapshotUrl;
    let temporaryUrl = "";
    let modified: string | null = null;
    const abort = () => {
      controller.abort();
      if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
      temporaryUrl = "";
      next.onload = next.onerror = null;
      next.removeAttribute("src");
    };
    const timeout = window.setTimeout(() => unavailable(), 15000);
    function unavailable(transient = true, notice = "") {
      if (controller.signal.aborted) return;
      window.clearTimeout(timeout);
      abort();
      retryFirstImage.current = transient && snapshot.base !== mediaBase && streamDeadline(mediaBase) <= performance.now();
      setImageFailures(count => count + 1);
      if (snapshot.base === mediaBase) {
        setPlaybackMessage((notice || "Refresh failed.") + " Showing the last loaded snapshot.");
        return;
      }
      setFailed(true);
      setPlaybackStatus("unavailable");
      setPlaybackMessage(notice || "The operator’s image could not load. Try again or check its source.");
    }
    next.onerror = () => unavailable();
    next.onload = () => {
      if (next.naturalWidth <= 1 || next.naturalHeight <= 1) return unavailable(false);
      // DGT returns HTTP 200 with a fixed "Imagen no disponible" card
      // instead of a traffic photo. The file is opaque to cross-origin JS.
      if (camera.details?.network === "dgt" && next.naturalWidth === 639 && next.naturalHeight === 359)
        return unavailable(false, "DGT reports that this view is unavailable.");
      // A CITA outage card has a valid JPEG signature and a fresh file date.
      if (camera.details?.network === "cita" && next.naturalWidth === 159 && next.naturalHeight === 119)
        return unavailable(false, "CITA reports that this view is unavailable.");
      if (camera.details?.network === "lyon" && next.naturalWidth === 300 && next.naturalHeight === 200)
        return unavailable(false, "CRITER reports that this view is unavailable.");
      window.clearTimeout(timeout);
      setImageFailures(0);
      if (directImage) imageOnly.current = mediaBase;
      retryFirstImage.current = false;
      setSnapshot({ base: mediaBase, url: temporaryUrl || imageUrl,
        wide: next.naturalWidth > next.naturalHeight * 2.2,
        dimensions: next.naturalWidth + " × " + next.naturalHeight });
      temporaryUrl = "";
      setPlaybackStatus("snapshot");
      setLoadedAt(new Date().toISOString());
      setPlaybackMessage(snapshotChoice && typeof snapshotChoice === "object" ? snapshotChoice.error : "");
      // A custom image link can be signed or allow display only. Its GET
      // is sufficient. A separate HEAD can fail CORS, consume the URL a
      // second time or describe a newer file than the one on screen.
      if (readHeaders || camera.id.startsWith("camera-custom-")) setProviderMediaTime(modified);
      else updateMediaTime(snapshotUrl);
    };
    async function requestPhoto() {
      if (datedStation) {
        const { requestStationFrame } = await import("./stationPhotos.js");
        return requestStationFrame(datedStation, mediaBase, controller.signal);
      }
      if (galicia) {
        const { requestGaliciaPhoto } = await import("../lib/galiciaPhotos.js");
        return requestGaliciaPhoto(galicia, mediaBase, controller.signal);
      }
      if (sequence) {
        const { sctStation } = await import("../lib/sctStations.js");
        if (!mediaBase || sctStation(sequence)?.url !== mediaBase) throw new Error("Unknown SCT camera");
        const response = await fetch("/api/sct?station=" + sequence, {
          credentials: "omit", redirect: "error", signal: controller.signal,
        });
        return { response, frame: undefined };
      }
      const response = station
        ? await import("./keelungImages.js").then(({ fetchStationImage }) =>
            fetchStationImage(station, mediaBase, controller.signal))
        : await fetch(snapshotUrl, { signal: controller.signal, credentials: "omit" });
      return { response, frame: undefined };
    }
    // A mount cancelled in the same turn (for example, React Strict Mode)
    // should not consume the operator's image request budget.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      if (readHeaders && !directImage) {
        void requestPhoto()
          .then(async ({ response, frame }) => {
            if (controller.signal.aborted) return;
            if (operatorDeadline(mediaBase, response.status, response.headers.get("Retry-After"))) {
              void response.body?.cancel().catch(() => {});
              if (datedStation.startsWith("usap-") && response.status === 503 &&
                  response.headers.get("X-Camera-Wait") === "satellite") {
                return unavailable(false, "Waiting for a satellite link to the station.");
              }
              const old = (datedStation || galicia) && response.status === 503
                ? mediaTimeLabel(response.headers.get("X-Camera-Stale-At")) : null;
              return unavailable(false, old ? `Station file is too old. Last updated ${old}.` : waitForImage);
            }
            if (frame) {
              // A delayed operator page must never roll a visible frame back.
              if (snapshot.base === mediaBase && providerMediaTime &&
                  (!frame.time || Date.parse(frame.time) < Date.parse(providerMediaTime))) return unavailable();
              modified = frame.time;
              imageUrl = galicia || parkAir ? snapshotUrl : frame.url;
              next.src = imageUrl;
              return;
            }
            if (!response.ok || datedStation || !response.headers.get("content-type")?.toLowerCase().startsWith("image/")) {
              void response.body?.cancel().catch(() => {});
              // Only report a status the browser actually exposed. An
              // opaque image load or a failed fetch cannot distinguish an
              // access rule from an outage. Never show a response body.
              const code = response.status;
              if (code === 401 || code === 403 || code === 410) {
                // Do not resume polling on a timer or reconnect. Someone
                // can still check the source and explicitly try it again.
                setRefreshEnabled(false);
                const reason = code === 410 ? "Image removed" : "Image access denied";
                return unavailable(false, reason + " (HTTP " + code + "). Refresh paused.");
              }
              const retry = code >= 500 || code === 408;
              const reason = code === 404 ? "Image not found" : "Image unavailable";
              return unavailable(retry, !response.ok && snapshot.base !== mediaBase
                ? reason + " (HTTP " + code + ")." : "");
            }
            // A CDN may answer 200 with a previous version of the photo.
            // Compare only dates read on the same camera's actual GET. A
            // future or unreadable date must not lock out later good frames.
            const file = station && !galicia ? null : response.headers.get("last-modified");
            const at = file ? Date.parse(file) : NaN;
            if (Number.isFinite(at) && at <= Date.now() + 120_000) {
              if (snapshot.base === mediaBase && providerMediaTime && at < Date.parse(providerMediaTime)) {
                void response.body?.cancel().catch(() => {});
                return unavailable(false, "The operator returned an older file.");
              }
              modified = file;
            }
            const blob = await response.blob();
            if (controller.signal.aborted) return;
            if (camera.details?.network === "hktd") {
              // TD serves its 320 × 240 "No Service" GIF from the .JPG
              // address with HTTP 200, image/jpeg and a fresh Last-Modified.
              // Check the file signature before replacing a real photo.
              const header = new Uint8Array(await blob.slice(0, 10).arrayBuffer());
              if (controller.signal.aborted) return;
              const size = new DataView(header.buffer);
              if (header.length === 10 && /^GIF8[79]a$/.test(String.fromCharCode(...header.slice(0, 6))) &&
                  size.getUint16(6, true) === 320 && size.getUint16(8, true) === 240)
                return unavailable(false, "The Transport Department reports No Service for this camera.");
            }
            temporaryUrl = URL.createObjectURL(blob);
            next.src = temporaryUrl;
          })
          .catch(error => {
            if (controller.signal.aborted) return;
            if (error?.name === "MissingStationPhoto")
              return unavailable(false, "No photo from this camera in the past 25 minutes.");
            // A viewer's browser may allow displaying a cross-origin image
            // without exposing it to fetch. Never substitute an unrelated date.
            if (!station && !datedStation && !airportPhoto && error instanceof TypeError && snapshot.base !== mediaBase) {
              // Remember an image-only origin only after the browser
              // successfully decodes it. Future refreshes can then use img.
              directImage = true;
              next.src = snapshotUrl;
            }
            else unavailable();
          });
      } else next.src = snapshotUrl;
    });
    return () => {
      window.clearTimeout(timeout);
      abort();
    };
  }, [snapshotUrl, snapshotTick, station, sequence, galicia, datedStation, mediaBase, video, failed, retry]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      headAbort.current?.abort();
      recordingCallback.current?.(false);
      saveRequested.current = false;
      const recorder = recorderRef.current;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== "inactive") recorder.stop();
      }
      recorderRef.current = null;
      stopCapturedTracks();
      chunksRef.current = [];
    };
  }, []);

  // Retry an interrupted initial image once, even on a manually refreshed
  // camera. Leave signed URLs unchanged and never override an operator delay.
  useEffect(() => {
    if (!failed || video || !media || imageFailures !== 1 || !retryFirstImage.current ||
        (defaultSnapshotRefresh && !refreshEnabled)) return;
    let cancel: (() => void) | undefined;
    const retryLoad = () => {
      if (!retryFirstImage.current || streamDeadline(mediaBase) > performance.now()) return;
      retryFirstImage.current = false;
      setFailed(false);
      setPlaybackStatus("connecting");
      setPlaybackMessage("");
      setRetry(value => value + 1);
    };
    const timer = window.setTimeout(() => {
      cancel = whenReady(retryLoad, compact ? pictureRef.current : null);
    }, 4000);
    return () => {
      window.clearTimeout(timer);
      cancel?.();
    };
  }, [imageFailures, failed, media, video, defaultSnapshotRefresh, refreshEnabled, compact]);

  useEffect(() => {
    if (!refreshEnabled || video || !media) return;
    const period = refreshSeconds * 1000;
    const backoff = Math.min(900_000, 30_000 * 2 ** Math.min(Math.max(imageFailures - 1, 0), 5));
    // The station service caches failed listings. On the first load,
    // retry once when that hold expires, even if the normal photo
    // interval is several minutes. Existing pictures keep their cadence.
    const now = performance.now();
    const firstRetry = (station || datedStation) && snapshot.base !== mediaBase && imageFailures <= 1
      ? streamDeadline(mediaBase, now) : 0;
    let due = firstRetry > now ? firstRetry : now + Math.max(period, backoff);
    // Some devices suspend the elapsed clock in sleep. A successful
    // image can expire during sleep, but an operator delay must run out.
    let wakeAt = imageFailures ? Infinity : Date.now() + period;
    let interrupted = !isOnline();
    let timer: number;
    const picture = pictureRef.current;
    let visible = !compact || !picture || typeof IntersectionObserver === "undefined";
    const schedule = () => {
      clearTimeout(timer);
      if (!isOnline()) {
        interrupted = true;
        return;
      }
      if (document.hidden || !visible) return;
      const now = performance.now();
      if (interrupted || Date.now() >= wakeAt) due = now;
      interrupted = false;
      due = Math.max(due, streamDeadline(mediaBase));
      if (now >= due) {
        setFailed(false);
        setSnapshotTick(last => Math.max(Date.now(), last + 1));
        due = now + period;
        wakeAt = imageFailures ? Infinity : Date.now() + period;
      }
      timer = window.setTimeout(schedule, Math.max(1, due - now));
    };
    // Keep the loaded image. An entire interval (or many of them) can
    // pass while editing another part of a wall. Catch up just once.
    const observer = visible ? undefined : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    if (picture) observer?.observe(picture);
    schedule();
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("offline", schedule);
    window.addEventListener("online", schedule);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("offline", schedule);
      window.removeEventListener("online", schedule);
    };
  }, [refreshEnabled, video, media, imageFailures, refreshSeconds, compact, station, datedStation, mediaBase, snapshot.base]);

  useEffect(() => {
    if (!recording || compact) return;
    // Starting capture replaces the focused button. Keep Stop in keyboard
    // reach and bring the picture back into view in a short scrolling sheet.
    const frame = requestAnimationFrame(() => {
      const stop = stopRef.current;
      const video = playerRef.current;
      const panel = stop?.closest<HTMLElement>(".camera-detail, .cinema-camera-player");
      if (!stop || !panel || !video) return;
      stop.focus({preventScroll:true});
      const bounds = panel.getBoundingClientRect();
      const heading = panel.querySelector<HTMLElement>(":scope > header");
      const inset = heading && getComputedStyle(heading).position === "sticky" ? heading.offsetHeight : 0;
      const picture = video.getBoundingClientRect();
      const bottom = stop.getBoundingClientRect().bottom;
      if (picture.top < bounds.top+inset || bottom > bounds.bottom) {
        panel.scrollTop += Math.max(picture.top-bounds.top-inset-4, bottom-bounds.bottom+5);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [recording,compact]);

  useEffect(() => {
    if (!recording) return;
    const started = recordingClock.current.start;
    const timer = finishing ? undefined : window.setInterval(
      () => setElapsed(Math.floor((performance.now() - started) / 1000)), 1000,
    );
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("beforeunload", warn);
    };
  }, [recording, finishing]);

  useEffect(() => {
    const element = playerRef.current;
    if (!video || !media || !element || failed) return;
    if (!isOnline() || document.hidden) return whenReady(() => setRetry(n => n + 1));
    if (isHls && recovery.blocked()) {
      if (roadStream && showSnapshotFallback("Video paused by the operator.", true)) return;
      setFailed(true);
      setPlaybackStatus("unavailable");
      setPlaybackMessage("The camera could not load.");
      return;
    }
    const player = element;
    setVideoDimensions("");

    const canPlayNative = Boolean(
      player.canPlayType("application/vnd.apple.mpegurl") ||
        player.canPlayType("application/x-mpegURL"),
    );
    // Do not download the MSE engine for snapshots, direct files or a
    // working native Safari session. Check the actual codec on import.
    const canUseHls = isHls && ("MediaSource" in window || "ManagedMediaSource" in window);
    const capabilities = {
      mse: "MediaSource" in window, managed: "ManagedMediaSource" in window,
      platform: navigator.platform, userAgent: navigator.userAgent, touchPoints: navigator.maxTouchPoints,
    };
    const preferNative = canPlayNative && nativeHlsFirst(capabilities);
    type Transport = "native" | "hls" | "uncaptured";
    const transports: Transport[] = [];
    if (!isHls || preferNative) transports.push("native");
    if (canUseHls) transports.push("hls");
    if (!isHls || canPlayNative) transports.push("uncaptured");
    const transport = transports[attempt];
    const maryland = publishedNetwork(camera) === "mdsha";
    const reader = maryland && compact && transport ? chartReader() : undefined;
    const checkTraffic = maryland ? chartSignal(player, reader) : null;
    const nativeVideo = isHls && transport === "native"
      ? nativeGarrVideo(camera, capabilities, compact) : undefined;

    let hls: HlsEngine | null = null;
    const current = transport === "hls" ? (segments.current ??= recentSegments()).begin() : undefined;
    let liveManifest: boolean | null = null;
    let closingTail: import("hls.js").Fragment[] = [];
    let missingEnd = false;
    let confirmedLive = false;
    // Some encoders close a moving playlist with EXT-X-ENDLIST during
    // a restart. An initially finite HLS file is still an ordinary clip.
    const endedBroadcast = () => confirmedLive && liveManifest === false && !replayByChoice;
    let targetSeconds = 0;
    let restartUntil = 0;
    let windowStart = 0;
    let checkingWindow = false;
    let rejoinWindow = false;
    let previouslyBehind = false;
    let replayByChoice = false;
    let nextCatchUp = 0;
    let mediaRecoveryUsed = false;
    let finished = false;
    let hasPlayed = false;
    // The first playable frame lets the viewer press Pause. It does not
    // prove that the pictures are advancing, which is tracked separately.
    let startedPlaying = false;
    let firstSegment: number | undefined;
    let adjustedStart = false;
    let stableSince = 0;
    let suspended = false;
    let resumePlayback = false;
    let interrupted = false;
    let loadOnPlay = false;
    let suspendTimer: number | undefined;
    let pauseTimer: number | undefined;
    let waitingTimer: number | undefined;
    let resumeTimer: number | undefined;
    let autoplayBlocked = false;
    let userPaused = false;
    let lastProgressAt = performance.now();
    let lastMotionAt = lastProgressAt;
    let lastTime: number | undefined;
    let lastFrame: number | undefined;
    const silenceMs = 2200;
    let inView = true;
    const counter = videoFrames(player, () => {
      // A compositor callback can resume before the next timeupdate or
      // one-second watchdog tick. Recheck an interrupted live picture now,
      // using the same clock, frame and playlist evidence as a normal poll.
      if (hasPlayed && liveManifest && inView && !document.hidden && !player.ended &&
          !userPaused && lastTime !== undefined && player.currentTime > lastTime &&
          performance.now() - lastProgressAt > silenceMs) showPlaying();
    });
    let pausedOffscreen = false;
    let nativeWindowClosed = false;
    const hasNativeLiveWindow = nativeLiveWindow(verifiedContinuous);
    const evidence = !transport || transport === "hls" ? undefined
      : roadStream ? roadPlaylistWindow(media, camera, nativeVideo)
      : verifiedContinuous ? studioPlaylistWindow(media) : undefined;

    function fail(message: string, decodeFailure = false, refused = false) {
      if (finished) return;
      if ((!isOnline() || suspended) && recorderRef.current?.state !== "recording") {
        interrupted = true;
        suspend();
        return;
      }
      finished = true;
      setReady(false);
      // A late network error must not undo a pause or autoplay decision.
      const canRetry = !userPaused && !autoplayBlocked && !refused;
      if (recorderRef.current?.state === "recording") {
        stopRecording();
      } else if (canRetry && isHls && hasPlayed && !resumedLiveAttempt.current) {
        resumedLiveAttempt.current = true;
        setPlaybackStatus("connecting");
        setPlaybackMessage("Reconnecting to the live camera…");
        setRetry((value) => value + 1);
        return;
      } else if (
        canRetry && transport === "hls" && !hasPlayed && decodeFailure &&
        decodeRetries.current < 3
      ) {
        // Some operators publish segments without a decodable initial keyframe.
        // A fresh MediaSource at a different live offset can start cleanly.
        if (firstSegment !== undefined) failedStarts.current.add(firstSegment);
        decodeRetries.current++;
        setPlaybackStatus("connecting");
        setPlaybackMessage("Waiting for a decodable video segment…");
        resumeTimer = window.setTimeout(() => setRetry(value => value + 1), 900);
        return;
      } else if (canRetry && transport && attempt + 1 < transports.length) {
        setPlaybackStatus("connecting");
        setPlaybackMessage("Trying another playback method…");
        setAttempt(attempt + 1);
        return;
      } else if (canRetry && roadStream && (snapshotFallback || verifiedContinuous) &&
          transport && transport !== "hls" &&
          !recorderRef.current &&
          (!player.error || player.error.code === MediaError.MEDIA_ERR_NETWORK) &&
          recovery.playbackInterrupted()) {
        // Native HLS has no HLS.js network event. A timed-out or disconnected
        // camera that proved live can use the same bounded, cancellable retry.
        // Restore the preferred decoder. A video-only station shows the
        // retry and cancel controls instead of substituting another view.
        setAttempt(0);
        if (showSnapshotFallback("The video stream was interrupted.", true)) return;
      } else if (showSnapshotFallback(message + " Showing the operator’s snapshot."))
        return;
      setPlaybackStatus("unavailable");
      setPlaybackMessage(message);
      setFailed(true);
    }

    function waitForStream() {
      finished = true;
      if (recorderRef.current?.state === "recording") stopRecording();
      hls?.stopLoad();
      setReady(false);
      // The official road camera stills use a separate image host.
      // Keep the view useful while the stream respects its deadline.
      // Never poll an arbitrary alternate or start an invisible video.
      if (roadStream && showSnapshotFallback("The video stream was interrupted.", true)) return;
      setPlaybackStatus("unavailable");
      setPlaybackMessage("The camera stream was interrupted.");
      setFailed(true);
    }

    function restartLoading() {
      if (!hls) return;
      // stopLoad leaves a playable buffer behind. Don't label those frames
      // live until the new playlist confirms their position in the window.
      if (liveManifest) {
        checkingWindow = rejoinWindow = true;
        lastTime = lastFrame = undefined;
        setPlaybackStatus("connecting");
      }
      hls.startLoad(-1);
    }
    function resumeExpiredWindow() {
      if (finished || suspended || !hls || !rejoinWindow || checkingWindow ||
          player.paused || player.seeking || recorderRef.current || replayByChoice ||
          player.playbackRate !== 1 || !inView || document.hidden) return;
      if (player.currentTime + 0.25 >= windowStart) {
        rejoinWindow = false;
        return;
      }
      const target = bufferedLiveTarget(player.buffered, windowStart, hls.liveSyncPosition);
      if (target === undefined) return;
      // Rejoin a resumed or persistently late stream using real buffered
      // video. Leave deliberate replay and native playback alone.
      seekBuffered(target);
    }
    function seekBuffered(target: number) {
      rejoinWindow = false;
      previouslyBehind = false;
      nextCatchUp = performance.now() + 15000;
      lastTime = lastFrame = undefined;
      setPlaybackStatus("connecting");
      player.currentTime = target;
    }
    function onSeeking() {
      if (hls && liveManifest && hasPlayed && lastTime !== undefined && player.currentTime < lastTime - 0.5) {
        // Keep HLS.js from undoing the viewer's rewind on its next update
        // of a short playlist, even if it arrives during this seek.
        replayByChoice = true;
        hls.config.liveMaxLatencyDurationCount = Infinity;
        previouslyBehind = rejoinWindow = false;
        if (!player.paused) setPlaybackStatus("video");
      }
      lastTime = lastFrame = undefined;
    }
    function showPlaying() {
      if (finished || suspended || player.paused || player.seeking || player.readyState < 2 || !player.videoWidth) return;
      // A playing event can arrive with just one frame. Wait for progress
      // before calling the picture live, including after a stall.
      const method = counter.method;
      const frames = counter.read();
      if (counter.method !== method) lastFrame = undefined;
      const advanced = lastTime !== undefined && player.currentTime > lastTime &&
        (frames === undefined || (lastFrame !== undefined && frames > lastFrame));
      if (lastTime !== player.currentTime) lastMotionAt = performance.now();
      lastTime = player.currentTime;
      lastFrame = frames;
      if (!advanced) return;
      cancelWaiting();
      if (performance.now() - lastProgressAt > 5000) stableSince = 0;
      lastProgressAt = performance.now();
      hasPlayed = true;
      autoplayBlocked = false;
      if (checkTraffic) {
        const picture = checkTraffic();
        if (picture === "notice") {
          fail("Maryland CHART reports no video for this camera. Retry later or choose another camera.", false, true);
          return;
        }
        if (picture !== "clear") {
          setReady(true);
          setPlaybackStatus("video");
          setPlaybackMessage(picture === "checking" ? "Checking the traffic picture."
            : "Video is playing. This browser can’t verify the traffic picture.");
          return;
        }
      }
      if (replayByChoice && hls?.liveSyncPosition != null && !checkingWindow &&
          player.currentTime + 0.25 >= Math.max(windowStart, hls.liveSyncPosition)) {
        replayByChoice = false;
      }
      if (liveManifest && hls && (checkingWindow || replayByChoice || player.currentTime + 0.25 < windowStart)) {
        stableSince = 0;
        setReady(true);
        setPlaybackStatus("video");
        setPlaybackMessage(replayByChoice ? "Playing earlier footage. Choose Go live to catch up."
          : checkingWindow ? "Checking the latest stream window."
          : "Playing earlier footage while waiting for the current stream.");
        resumeExpiredWindow();
        return;
      }
      if (liveManifest && current && !current.progressed()) {
        stableSince = 0;
        setReady(true);
        setPlaybackStatus("video");
        setPlaybackMessage("Replaying recent video while waiting for a new live segment.");
        return;
      }
      if (!stableSince) {
        stableSince = performance.now();
        decodeRetries.current = 0;
      }
      if (performance.now() - stableSince > 30000) {
        resumedLiveAttempt.current = false;
        decodeRetries.current = 0;
      }
      if (frames !== undefined && isHls && transport !== "hls" && !liveManifest) {
        if (hasNativeLiveWindow(player) || (!document.hidden && inView && evidence?.advancing())) {
          liveManifest = true;
          targetSeconds = evidence?.targetSeconds ?? 0;
          evidence?.dispose();
        }
      }
      setReady(true);
      if (liveManifest && frames !== undefined) {
        confirmedLive = verifiedContinuous && roadStream;
        recovery.live(performance.now() - stableSince > 30000);
      }
      setHasLiveWindow(liveManifest === true && player.seekable.length > 0);
      setPlaybackMessage(nativeVideo ? "Video only. Using a fixed quality for this browser." : "");
      setPlaybackStatus(
        liveManifest === true && frames !== undefined
          ? "live"
          : liveManifest === false || mediaType === "clip"
            ? "clip"
            : "video",
      );
    }

    function play() {
      if (suspended || finished || !isOnline() || document.hidden) return;
      void player.play().catch((error) => {
        if (finished || error?.name !== "NotAllowedError") return;
        autoplayBlocked = true;
        setPlaybackStatus("paused");
        setPlaybackMessage("Press play to start the camera.");
      });
    }

    function onVideoResize() {
      if (!finished && player.videoWidth && player.videoHeight)
        setVideoDimensions(player.videoWidth + " × " + player.videoHeight);
    }
    function onLoaded() {
      if (finished) return;
      onVideoResize();
      setReady(true);
      setLoadedAt(new Date().toISOString());
      updateMediaTime();
    }
    function onPlaying() {
      startedPlaying = true;
    }
    function onPause() {
      cancelWaiting();
      stableSince = 0;
      restartUntil = 0;
      if (suspended || !player.paused) return;
      if (!inView && !document.hidden && (!player.ended || liveManifest === true)) pausedOffscreen = true;
      if (!finished && (startedPlaying || hasPlayed)) {
        if (!pausedOffscreen && !player.ended && !player.error) userPaused = true;
        setPlaybackStatus("paused");
        setPlaybackMessage("");
        // An intentional pause otherwise keeps refreshing a live playlist
        // indefinitely. Keep short pauses instant and resume only on play.
        if (hls && liveManifest && !pausedOffscreen) {
          window.clearTimeout(pauseTimer);
          pauseTimer = window.setTimeout(() => {
            if (finished || suspended || !player.paused || recorderRef.current) return;
            loadOnPlay = true;
            hls?.stopLoad();
          }, 8000);
        }
        // A native player may seek to zero as soon as it becomes visible,
        // before the observer fires. Release that exhausted window while
        // the muted tile is still paused. Keep recordings and PiP intact.
        if (pausedOffscreen && shouldRest()) closeNativeWindow();
      }
    }
    function cancelWaiting() {
      if (waitingTimer === undefined) return;
      window.clearTimeout(waitingTimer);
      waitingTimer = undefined;
    }
    function onWaiting() {
      if (finished || suspended || player.paused) return;
      // Chromium can briefly emit waiting between decoded frames with
      // seconds of live video in the buffer. Allow one timeupdate for
      // proven picture progress. An empty buffer has no grace period.
      if (liveManifest && hasPlayed && !player.seeking && player.readyState >= 2 &&
          !liveBufferExhausted(player.buffered, player.currentTime)) {
        waitingTimer ??= window.setTimeout(() => {
          if (!finished && !suspended && !player.paused && !player.ended) {
            // A busy compositor may deliver timeupdate after the timer.
            // The normal evidence check cancels this wait only on real
            // progress. A stopped clock or frozen picture still warns.
            if (player.readyState >= 3 && !liveBufferExhausted(player.buffered, player.currentTime))
              showPlaying();
            if (waitingTimer !== undefined) setPlaybackStatus("connecting");
          }
          waitingTimer = undefined;
        }, 300);
      } else {
        cancelWaiting();
        setPlaybackStatus("connecting");
      }
    }
    function broadcastStopped() {
      // Two genuine ENDLISTs before the player stabilises are an encoder
      // outage. Changing decoder cannot produce a new live segment. Reuse
      // the bounded, cancellable backoff for interrupted live playlists.
      const repeated = !!hls && endedBroadcast() && resumedLiveAttempt.current &&
        !recorderRef.current && !userPaused && !autoplayBlocked;
      if (repeated && recovery.playbackInterrupted()) {
        waitForStream();
        return;
      }
      fail("The live camera stopped. Reconnect or open its source.", false, repeated);
    }
    function onEnded() {
      if (finished) return;
      if (liveManifest || endedBroadcast()) {
        broadcastStopped();
      } else {
        setPlaybackStatus("paused");
        setPlaybackMessage("Video ended.");
      }
    }
    function onError() {
      fail("The camera stopped responding. Reconnect or open its source.", !!hls && liveManifest === true);
    }

    setReady(false);
    setHasLiveWindow(false);
    setLoadedAt(null);
    setPlaybackStatus("connecting");
    if (!transport) {
      fail("This browser cannot play the camera stream.");
      return;
    }
    const captureAllowed = transport !== "uncaptured";
    player.crossOrigin = captureAllowed ? "anonymous" : null;
    setUseCors(captureAllowed);
    player.addEventListener("error", onError);
    player.addEventListener("loadeddata", onLoaded);
    player.addEventListener("resize", onVideoResize);
    player.addEventListener("timeupdate", showPlaying);
    player.addEventListener("seeking", onSeeking);
    player.addEventListener("playing", onPlaying);
    player.addEventListener("pause", onPause);
    player.addEventListener("play", onPlay);
    player.addEventListener("waiting", onWaiting);
    player.addEventListener("ended", onEnded);

    if (transport === "hls") {
      void import("hls.js").then(({ default: Hls }) => {
        if (finished) return;
        if (suspended || !isOnline()) { interrupted = true; suspend(); return; }
        if (!Hls.isSupported()) {
          fail("This browser cannot decode this stream.");
          return;
        }
        if ("ManagedMediaSource" in window) player.disableRemotePlayback = true;
        const syncCount = [3, 4, 2, 5][decodeRetries.current] ?? 3;
        let ismarTile = false;
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          liveSyncDurationCount: syncCount,
          capLevelToPlayerSize: true,
          // Bandwidth alone cannot tell if a phone can decode every wall
          // tile. Allow HLS.js to cap the rendition after sustained drops.
          capLevelOnFPSDrop: true,
          // Avoid retaining a long live session in every camera-wall tile.
          backBufferLength: compact ? 12 : 30,
          maxBufferLength: compact ? 15 : 30,
          maxMaxBufferLength: compact ? 30 : 60,
          maxBufferSize: compact ? 12_000_000 : 32_000_000,
          manifestLoadPolicy: {
            default: {
              maxTimeToFirstByteMs: 8000,
              maxLoadTimeMs: 10000,
              timeoutRetry: {
                maxNumRetry: 1,
                retryDelayMs: 1000,
                maxRetryDelayMs: 2000,
              },
              errorRetry: {
                maxNumRetry: 1,
                retryDelayMs: 1000,
                maxRetryDelayMs: 2000,
                // Let the application inspect an operator's delay before
                // the manifest loader can schedule another request.
                shouldRetry: (_config, _count, _timeout, response, retry) =>
                  response?.code !== 429 && response?.code !== 503 && retry,
              },
            },
          },
        });
        hls.on(Hls.Events.FRAG_LOADING, (_event, { frag }) => {
          if (frag.type === "main" && typeof frag.sn === "number") firstSegment ??= frag.sn;
        });
        hls.on(Hls.Events.LEVEL_UPDATED, (_event, { details }) => {
          if (!hls || finished) return;
          const short = shortLiveWindow(details);
          // A cold four-second ISMAR playlist can initially deliver the
          // next segment just as GStreamer runs dry. Leave two extra
          // segments behind the edge on this known, long-running feed.
          const reserve = ismarTile && details.live && details.targetduration === 4 &&
            details.fragments.length >= 9 && !details.partTarget && !details.holdBack &&
            details.startTimeOffset == null && !failedStarts.current.size;
          hls.config.liveSyncDurationCount = short ? 2 : reserve ? 5 : syncCount;
          hls.config.liveMaxLatencyDurationCount = short && !recorderRef.current && !replayByChoice &&
            !player.paused && !player.seeking && player.playbackRate === 1 ? 3 : Infinity;
          const start = details.live ? details.fragmentStart : 0;
          if (start !== windowStart) {
            // A busy decoder may keep advancing in buffered footage that
            // has expired at the source. Allow a transient delay, then
            // rejoin after two distinct playlist advances. Never reload
            // the player or jump through a recording or a manual rewind.
            const behind = start > windowStart && hasPlayed && !replayByChoice &&
              !player.paused && !player.seeking && player.playbackRate === 1 &&
              !recorderRef.current && inView && !document.hidden && !suspended &&
              player.currentTime + 0.25 < start;
            if (behind && previouslyBehind && performance.now() >= nextCatchUp) rejoinWindow = true;
            previouslyBehind = behind;
          }
          windowStart = start;
          checkingWindow = false;
          resumeExpiredWindow();
          if (adjustedStart || !details.live || firstSegment !== undefined) return;
          adjustedStart = true;
          // Retrying at a fixed offset can hit the *same* broken segment as
          // the manifest advances. Use actual sequence numbers in this window.
          const failed = failedStarts.current;
          const clips = details.fragments;
          for (const number of failed) {
            if (number < details.startSN || number > details.endSN) failed.delete(number);
          }
          if (!clips.length) return;
          // HLS.js already computed its initial load position before this
          // event. Set that position once, using the actual segment times.
          const target = short ? 1 : Math.max(0, clips.length - (reserve ? 5 : 3));
          const newer = current?.afterReplay(details, target, failed);
          if (!newer && !short && !reserve && !failed.size) return;
          const next = newer ?? clips.filter(frag => typeof frag.sn === "number" && !frag.gap && !failed.has(frag.sn))
            .sort((a,b) => Math.abs(a.start - clips[target].start) - Math.abs(b.start - clips[target].start))[0];
          if (next) hls.startLoad(next.start + Math.min(0.1, next.duration / 2));
        });
        const restarted = datedPlaylistRestart();
        hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
          if (finished) return;
          if (restarted(data.level, data.details) && confirmedLive && !player.paused &&
              !userPaused && !player.seeking && !replayByChoice && !suspended && inView &&
              !document.hidden && !recorderRef.current) {
            // Some decoders accept the reset in place. Let the old buffer
            // play out and give the new sequence time to start by itself.
            restartUntil = performance.now() + 15_000;
          }
          liveManifest = data.details.live;
          closingTail = endedBroadcast() ? data.details.fragments.slice(-3) : [];
          targetSeconds = data.details.targetduration;
          if (confirmedLive && !liveManifest) {
            setHasLiveWindow(false);
            if (!player.paused) setPlaybackStatus("clip");
          }
        });
        hls.on(Hls.Events.FRAG_CHANGED, (_event, { frag }) => {
          if (frag.type === "main") current?.select(frag);
        });
        hls.on(Hls.Events.FRAG_BUFFERED, resumeExpiredWindow);
        hls.on(Hls.Events.MANIFEST_PARSED, (_event, { levels }) => {
          if (!hls || finished) return;
          if (limitIsmarTile(camera, capabilities, compact, levels)) {
            // Do not let a resize reset the cap mid-playback.
            hls.capLevelToPlayerSize = false;
            hls.autoLevelCapping = 0;
            ismarTile = true;
            hls.config.maxBufferLength = 21;
          }
          play();
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (finished) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR &&
              recovery.interrupt(data, !userPaused && !autoplayBlocked && !recorderRef.current &&
                (!hasPlayed || !player.paused || pausedOffscreen || (suspended && resumePlayback)))) {
            waitForStream();
            return;
          }
          // During a GARR encoder reset the last three advertised files
          // can disappear together. Stop retrying a missing file in that
          // exact ENDLIST and drain buffered video before rejoining.
          // Leave ordinary live, VOD and user-initiated replay alone.
          if (data.frag && closingTail.includes(data.frag) && endedBroadcast() &&
              data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR && !data.fatal &&
              !suspended && isOnline() && !recorderRef.current && !player.seeking &&
              [0, 404, 410].includes(data.response?.code ?? 0)) {
            missingEnd = true;
            hls?.stopLoad();
            return;
          }
          if (!data.fatal) return;
          if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR &&
              [400, 401, 403, 404, 410, 451].includes(data.response?.code ?? 0)) {
            // A denied or removed master playlist will not be restored by
            // changing decoder. Keep the same-location snapshot available.
            fail("The camera operator is not serving this stream.", false, true);
            return;
          }
          if ((suspended || !isOnline()) && recorderRef.current?.state !== "recording") {
            interrupted = true;
            suspend();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveryUsed &&
              (hasPlayed || data.details !== Hls.ErrorDetails.BUFFER_APPEND_ERROR)) {
            mediaRecoveryUsed = true;
            lastProgressAt = performance.now();
            hls?.recoverMediaError();
            return;
          }
          fail("The camera stopped supplying playable video. Reconnect or open its source.", data.type === Hls.ErrorTypes.MEDIA_ERROR);
        });
        // A cached manifest can finish before MediaSource is attached. In
        // that order the engine starts twice and replaces our choice of a
        // playable segment with the oldest one in a short live window.
        hls.once(Hls.Events.MEDIA_ATTACHED, () => {
          if (!hls || finished) return;
          if (suspended || !isOnline()) {
            interrupted = true;
            suspend();
            return;
          }
          try {
            hls.loadSource(media);
          } catch {
            fail("The streaming player could not open this camera.");
          }
        });
        hls.attachMedia(player);
      }).catch(() => {
        fail("The streaming player could not start. Check your connection and retry.");
      });
    } else {
      player.disableRemotePlayback = false;
      player.src = nativeVideo || media;
      player.load();
      play();
    }

    goLive.current = () => {
      if (finished || suspended || player.seeking || liveManifest !== true || !player.seekable.length) return;
      replayByChoice = previouslyBehind = false;
      const lastRange = player.seekable.length - 1;
      const start = player.seekable.start(lastRange);
      const end = player.seekable.end(lastRange);
      const target = Math.max(
        start,
        Math.min(end, hls?.liveSyncPosition ?? end - 2),
      );
      if (target > player.currentTime + 0.5) player.currentTime = target;
      play();
    };

    function closeNativeWindow() {
      if (nativeWindowClosed || transport === "hls" || !isHls || !liveManifest ||
          !hasPlayed || recorderRef.current || !atNativeLiveEnd(player)) return;
      nativeWindowClosed = true;
      player.removeAttribute("src");
      player.load();
      setReady(false);
    }
    function suspend() {
      if (suspended || finished || recorderRef.current?.state === "recording") return;
      // A browser pause and an intentional pause have different resume rules.
      resumePlayback = !player.paused ||
        ((pausedOffscreen || !(startedPlaying || hasPlayed)) && !autoplayBlocked && !userPaused);
      pausedOffscreen = false;
      suspended = true;
      if (!player.paused) player.pause();
      if (resumePlayback) closeNativeWindow();
      hls?.stopLoad();
      setPlaybackStatus("paused");
    }
    function onPlay() {
      userPaused = false;
      window.clearTimeout(pauseTimer);
      if (finished || suspended || !loadOnPlay) return;
      loadOnPlay = false;
      lastProgressAt = performance.now();
      restartLoading();
    }
    function resumeVisible() {
      if (nativeWindowClosed) {
        finished = true;
        setPlaybackStatus("connecting");
        setRetry(value => value + 1);
        return;
      }
      // Native HLS can briefly report currentTime 0 while resuming an
      // offscreen tile. A seek into the old range at that point can freeze
      // the decoder. Let the native player resume at its own live edge.
      // HLS.js handles stream latency and resynchronisation on startLoad.
      lastTime = lastFrame = undefined;
      lastProgressAt = performance.now();
      setPlaybackStatus("connecting");
      play();
    }
    function shouldRest() {
      const safari = player as HTMLVideoElement & {
        webkitPresentationMode?: string; webkitCurrentPlaybackTargetIsWireless?: boolean;
      };
      if (document.pictureInPictureElement === player || player.remote?.state === "connected" ||
          safari.webkitPresentationMode === "picture-in-picture" || safari.webkitCurrentPlaybackTargetIsWireless)
        return false;
      return document.hidden || (compact && !inView && player.muted && !recorderRef.current);
    }
    function visibilityChanged() {
      window.clearTimeout(suspendTimer);
      suspendTimer = undefined;
      if (finished) return;
      if (!isOnline()) {
        interrupted = true;
        suspend();
      } else if (shouldRest()) {
        if (!suspended) suspendTimer = window.setTimeout(() => {
          suspendTimer = undefined;
          if (shouldRest()) suspend();
        }, 8000);
      } else if (suspended) {
        suspended = false;
        lastProgressAt = performance.now();
        lastTime = lastFrame = undefined;
        if (!resumePlayback) {
          loadOnPlay = true;
          interrupted = false;
          return;
        }
        setPlaybackStatus("connecting");
        if (interrupted) {
          // A disconnected MediaSource may have lost its playlist. Restart
          // only an active stream, then require frame progression again.
          finished = true;
          setRetry(value => value + 1);
          return;
        }
        restartLoading();
        resumeVisible();
      }
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("offline", visibilityChanged);
    window.addEventListener("online", visibilityChanged);
    const outputEvents = ["volumechange", "enterpictureinpicture", "leavepictureinpicture",
      "webkitpresentationmodechanged", "webkitcurrentplaybacktargetiswirelesschanged"];
    for (const event of outputEvents) player.addEventListener(event, visibilityChanged);
    if (document.hidden) visibilityChanged();
    // WebKit can suspend an offscreen video inside a scrollable wall. Allow
    // decoding to resume when that tile is revealed instead of timing out.
    const visibility = compact && typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(([entry]) => {
          if (finished || inView === entry.isIntersecting) return;
          const resting = suspended;
          inView = entry.isIntersecting;
          visibilityChanged();
          if (inView && !resting && !suspended) {
            lastProgressAt = performance.now();
            if (!document.hidden && !userPaused && !autoplayBlocked && (pausedOffscreen || !hasPlayed)) {
              pausedOffscreen = false;
              resumeVisible();
            }
          }
        }) : undefined;
    visibility?.observe(player);
    // Some streams stop supplying data without firing a media error.
    const watchdog = window.setInterval(() => {
          if (finished || suspended) return;
          // A recording can finish with its tile still outside the wall.
          if (!inView && suspendTimer === undefined && shouldRest()) visibilityChanged();
          const now = performance.now();
          if (
            document.hidden ||
            (player.paused && (hasPlayed || userPaused || autoplayBlocked))
          ) {
            lastProgressAt = now;
            return;
          }
          showPlaying();
          const stalledFor = now - lastProgressAt;
          if (compact && !inView && !recorderRef.current && stalledFor > 5000) {
            setPlaybackStatus("paused");
            setPlaybackMessage("Playback suspended outside the visible wall.");
            pausedOffscreen = true;
            return;
          }
          // MSE sometimes stops at the last frame without dispatching
          // ended. Drain the final video first, then use the same bounded
          // reconnect as onEnded. Respect an intentional pause or rewind.
          // An encoder can close a playlist with many seconds still playable.
          // Missing picture callbacks alone must not cut off the tail while
          // the media clock is moving. A real ended event still acts at once.
          const stopped = now - lastMotionAt > 800;
          const drained = missingEnd && stalledFor > 800 &&
            liveBufferExhausted(player.buffered, player.currentTime);
          if (endedBroadcast() && stopped && (drained || stalledFor > 3000) && inView && !player.seeking && !userPaused &&
              !autoplayBlocked && !recorderRef.current) {
            broadcastStopped();
            return;
          }
          if (now < restartUntil && stalledFor > 1200 && now - lastMotionAt > 1000 &&
              liveManifest && confirmedLive && !resumedLiveAttempt.current &&
              !player.paused && !player.seeking && !userPaused && !autoplayBlocked && !replayByChoice &&
              !recorderRef.current && inView && !document.hidden && isOnline() &&
              liveBufferExhausted(player.buffered, player.currentTime)) {
            fail("The live camera restarted.");
            return;
          }
          if (stalledFor <= 5000) {
            // A compositor can stop reporting pictures while the clock keeps
            // moving. Allow two missed one-second checks, then withdraw only
            // the Live label. Keep the decoder, buffer and recovery deadlines
            // intact. showPlaying needs fresh evidence before restoring Live.
            if (stalledFor > silenceMs && liveManifest && hasPlayed && inView)
              setPlaybackStatus(status => status === "live" ? "connecting" : status);
            return;
          }
          stableSince = 0;
          // A decoder can stop advancing after a rendition change even
          // though new segments keep arriving. Try a single forward seek
          // within the same live buffer before discarding it. A missing
          // frame counter alone does not indicate a stopped media clock.
          if (hls && confirmedLive && liveManifest && !checkingWindow &&
              !player.paused && !userPaused && !autoplayBlocked && inView &&
              !player.seeking && !recorderRef.current && !replayByChoice &&
              player.playbackRate === 1 && now >= nextCatchUp &&
              now - lastMotionAt >= 5000 && stalledFor < 15000) {
            const target = bufferedRecoveryTarget(player.buffered, player.currentTime, windowStart, hls.liveSyncPosition);
            if (target !== undefined) {
              seekBuffered(target);
              return;
            }
          }
          const waitingForLive = liveManifest && hasPlayed && inView && !player.seeking &&
            !recorderRef.current && !autoplayBlocked && !userPaused && !player.paused && !replayByChoice;
          // A stalled encoder can return a valid, unchanged playlist with
          // HTTP 200 even after the immediate reconnect. A different decoder
          // cannot produce new segments. Use the same bounded backoff as a
          // network failure, only after a published stream has proved live.
          const stalledAgain = waitingForLive && hls && roadStream && resumedLiveAttempt.current &&
            !checkingWindow && player.playbackRate === 1 && isOnline() &&
            liveBufferExhausted(player.buffered, player.currentTime);
          const deadline = waitingForLive && (!resumedLiveAttempt.current || stalledAgain)
            ? exhaustedStreamDelay(player.buffered, player.currentTime, targetSeconds)
            : mediaRecoveryUsed && !hasPlayed ? 6500 : 20000;
          if (stalledFor > deadline) {
            if (stalledAgain && recovery.playbackInterrupted()) {
              waitForStream();
              return;
            }
            fail("Playback stalled. Reconnect the camera or open its source.", mediaRecoveryUsed);
          } else if (hasPlayed) {
            setPlaybackStatus("connecting");
            setPlaybackMessage("Waiting for new video from the camera…");
          }
        }, 1000);

    return () => {
      finished = true;
      goLive.current = null;
      reader?.dispose();
      counter.dispose();
      evidence?.dispose();
      visibility?.disconnect();
      window.clearInterval(watchdog);
      cancelWaiting();
      window.clearTimeout(suspendTimer);
      window.clearTimeout(pauseTimer);
      window.clearTimeout(resumeTimer);
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("offline", visibilityChanged);
      window.removeEventListener("online", visibilityChanged);
      for (const event of outputEvents) player.removeEventListener(event, visibilityChanged);
      player.removeEventListener("error", onError);
      player.removeEventListener("loadeddata", onLoaded);
      player.removeEventListener("resize", onVideoResize);
      player.removeEventListener("timeupdate", showPlaying);
      player.removeEventListener("seeking", onSeeking);
      player.removeEventListener("playing", onPlaying);
      player.removeEventListener("pause", onPause);
      player.removeEventListener("play", onPlay);
      player.removeEventListener("waiting", onWaiting);
      player.removeEventListener("ended", onEnded);
      hls?.destroy();
      player.pause();
      player.removeAttribute("src");
      player.load();
    };
  }, [media, video, isHls, verifiedContinuous, roadStream, retry, attempt, failed, compact]);

  function reconnect() {
    if (isHls) recovery.reset();
    if (!video && streamDeadline(mediaBase) > performance.now()) {
      if (!playbackMessage) setPlaybackMessage(waitForImage);
      return;
    }
    setFailed(false);
    setPlaybackStatus("connecting");
    setPlaybackMessage("");
    setRecordingMessage("");
    setProviderMediaTime(null);
    setLoadedAt(null);
    mediaTimeRequested.current = "";
    setSnapshotTick(refreshEnabled ? Date.now() : 0);
    setAttempt(0);
    resumedLiveAttempt.current = false;
    decodeRetries.current = 0;
    setRetry((value) => value + 1);
  }

  async function startRecording() {
    const player = playerRef.current;
    if (!player || !recordingSupported || !ready || !useCors) {
      setRecordingMessage(
        "Recording is unavailable for this browser or source. The camera must be playing and allow cross-origin capture.",
      );
      return;
    }
    setStarting(true);
    try {
      // WebKit may report ended at the moving edge of native live HLS.
      const replay = player.ended && playbackStatus !== "live";
      if (replay) player.currentTime = 0;
      if (player.paused || replay) await player.play();
      if (!mounted.current || playerRef.current !== player) return;
      const capture = captureVideo(player);
      capturedRef.current = capture;
      const { stream } = capture;
      if (!stream.getVideoTracks().length)
        throw new Error(
          "No playable video track is available yet. Start playback, then try again.",
        );
      const audio = stream.getAudioTracks().length ? ",opus" : "";
      const mimeType = [`video/webm;codecs=vp8${audio}`, "video/mp4", "video/webm"]
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );
      chunksRef.current = [];
      saveRequested.current = true;
      recorderRef.current = recorder;
      let bytes = 0;
      recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        chunksRef.current.push(event.data);
        bytes += event.data.size;
        if (bytes >= 200 * 1024 * 1024 && recorder.state === "recording") stopRecording();
      };
      recorder.onstop = async () => {
        if (recorderRef.current !== recorder) return;
        const chunks = chunksRef.current;
        chunksRef.current = [];
        stopCapturedTracks();
        if (!mounted.current) return;
        setFinishing(true);
        try {
          if (!saveRequested.current) return;
          const type = recorder.mimeType || "video/webm";
          const raw = new Blob(chunks, { type });
          if (!raw.size) {
            setRecordingMessage(
              "No video frames were captured. The provider may prevent recording; no empty clip was downloaded.",
            );
            return;
          }
          const name = camera.title.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 70) || "camera";
          const extension = raw.type.includes("mp4") ? "mp4" : "webm";
          const { start, end } = recordingClock.current;
          const requested = (end || performance.now()) - start;
          let measured = 0;
          const blob = await prepareRecordingBlob(raw, {
            opaqueSource: true,
            onDuration: ms => { measured = ms; },
          });
          download(`turboworld-${name}-${Date.now()}.${extension}`, blob, blob.type);
          if (mounted.current && saveRequested.current) {
            const short = measured > 0 && requested - measured > Math.max(750, Math.min(2000, requested * 0.1));
            setRecordingMessage(short
              ? { warning: `Partial clip downloaded. The video covers ${(measured / 1000).toFixed(1)} of ${(requested / 1000).toFixed(1)} seconds.` }
              : "Clip downloaded. Nothing was uploaded or stored in the cloud.");
          }
        } catch {
          if (mounted.current && saveRequested.current)
            setRecordingMessage({ warning: "Could not save this clip. Check available storage and try again." });
        } finally {
          if (mounted.current && recorderRef.current === recorder) {
            recorderRef.current = null;
            setRecording(false);
            setFinishing(false);
          }
        }
      };
      recorder.onerror = () => {
        saveRequested.current = false;
        setRecordingMessage(
          "The browser could not capture this stream. Cross-origin restrictions or an unsupported codec may prevent recording.",
        );
        if (recorder.state !== "inactive") recorder.stop();
        else {
          stopCapturedTracks();
          setRecording(false);
          setFinishing(false);
        }
      };
      recordingClock.current = { start: performance.now(), end: 0 };
      recorder.start(1000);
      capture.startDrawing?.();
      setElapsed(0);
      setRecording(true);
      setFinishing(false);
      setRecordingMessage(
        "Recording locally. Stop and download to save. Clips save automatically at 200 MB.",
      );
    } catch (error) {
      stopCapturedTracks();
      recorderRef.current = null;
      chunksRef.current = [];
      setRecordingMessage(
        error instanceof DOMException && error.name === "SecurityError"
          ? "This provider prevents cross-origin recording. Playback may work, but capture is unavailable."
          : error instanceof Error
            ? error.message
            : "This browser could not record the source.",
      );
    } finally {
      if (mounted.current) setStarting(false);
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    // A final size-limit event or source failure can arrive while draining.
    if (!recorder || recorder.state !== "recording" || recordingClock.current.end) return;
    recordingClock.current.end = performance.now();
    const stopDrawing = capturedRef.current?.stopDrawing;
    stopDrawing?.();
    saveRequested.current = true;
    setFinishing(true);
    finishVideoCapture(recorder, !!stopDrawing);
  }

  const sourceLabel = mediaTimeLabel(sourceTime);
  const catalogLabel = mediaTimeLabel(catalogTime);
  const wait = recovery.wait;
  const retryAt = wait ? new Date(Date.now() + Math.max(0, wait.until - performance.now())).toISOString().slice(11, 19) + " UTC" : "";
  const waitMessage = wait && (
    wait.auto
      ? `${wait.operator ? "The operator asked us to wait." : "Stream interrupted."} Retrying after ${retryAt} while visible.`
      : `The operator asked us to wait until ${retryAt}. Retry manually after that.`
  );
  // Use the picture that actually decoded, including rendition changes.
  // A retry clears failed before the next photo arrives. Keep the
  // alternatives mounted so the open list and keyboard focus survive.
  // Wide airport images may include weather data at the edges. Start with
  // the complete frame and offer the same pan control as weather panoramas.
  const widePhoto = (swissPanorama || (airportPhoto && snapshot.wide)) &&
    (!compact || expandedTile) && !failed && !!media && snapshot.base === mediaBase;
  const panPhoto = widePhoto && !fitPanorama;
  const retryingPhoto = !video && imageFailures > 0 && snapshot.base !== mediaBase;
  // Never infer a stream's resolution from the operator listing or CSS size.
  const dimensions = compact || failed || mediaType === "clip" ? ""
    : shownStatus === "snapshot" && snapshot.base === mediaBase ? snapshot.dimensions
    : video && ready && ["live", "video", "paused"].includes(shownStatus) ? videoDimensions : "";
  return (
    <div
      className={`tw-camera-player ${compact ? "compact" : ""}`}
      data-camera-id={camera.id}
    >
      <div className="tw-camera-playback-heading">
        <span
          className={`tw-camera-playback-status ${shownStatus}`}
          role="status"
        >
          <i />
          {statusLabels[shownStatus]}
        </span>
        {panPhoto && <span className="tw-panorama-hint" aria-hidden="true">
          <ArrowLeftRight size={15} /> Scroll
        </span>}
        <span title={dimensions ? "Picture size in pixels" : undefined}>
          {!media ? (link ? "LINK" : "") : dimensions || (mediaType === "clip"
            ? "PERIODIC CLIP"
            : mediaType === "hls"
              ? "STREAM"
              : shownStatus === "staleSnapshot"
                ? "LAST IMAGE"
                : mediaType === "snapshot" ? "IMAGE" : "VIDEO")}
        </span>
      </div>
      <div
        ref={pictureRef}
        data-panorama={widePhoto ? (panPhoto ? "pan" : "fit") : undefined}
        tabIndex={panPhoto ? 0 : undefined}
        role={panPhoto ? "region" : undefined}
        aria-label={panPhoto ? "Weather panorama · Scroll sideways" : undefined}
        className={`tw-camera-picture ${media && !failed ? "" : "tw-camera-picture-unavailable"}`}
      >
        {media && !failed ? (
          video ? (
            <video
              ref={playerRef}
              autoPlay
              muted
              playsInline
              controls
              loop={mediaType === "clip"}
              aria-label={`${camera.title} video feed`}
            />
          ) : (
            snapshot.base === mediaBase ? (
              photoPage ? (
                <a className="tw-photo-page" href={photoPage} target="_blank" rel="noreferrer"
                  aria-label={`Open ${camera.title} on www.foto-webcam.eu`}>
                  <img src={snapshot.url} alt={camera.title} />
                </a>
              ) : <img src={snapshot.url} alt={camera.title} />
            ) : (
              <span className="tw-camera-source">Loading snapshot…</span>
            )
          )
        ) : (
          <div className="tw-camera-source">
            <CameraIcon size={25} />
            {(!failed || wait?.auto || shownStatus !== "unavailable") && <span>
              {wait?.auto ? "Retry scheduled" : failed || !link ? "Feed unavailable"
                : airfieldPage ? "Airfield photo · DGAC Chile"
                : trafficPage ? camera.source : "Open the official camera"}
            </span>}
            <p>
              {failed
                ? waitMessage || playbackMessage || "The camera could not load."
                : airfieldPage || trafficPage ? camera.description
                : link ? "This provider publishes its camera on an external page." : "No camera link is available."}
            </p>
            {link && (
              <a href={link} target="_blank" rel="noreferrer">
                {trafficPage ? "Open traffic map" : "View source"} <ExternalLink size={12} />
              </a>
            )}
            {failed && snapshotFallback && !fallbackSnapshot && (
              <button
                className="tw-camera-retry"
                onClick={() => {
                  showSnapshotFallback();
                }}
              >
                <CameraIcon size={12} /> Use snapshot instead
              </button>
            )}
            {wait?.auto ? (
              <button className="tw-camera-retry" type="button" onClick={recovery.cancel}>
                Cancel retry
              </button>
            ) : media && failed && (
              <button
                className="tw-camera-retry"
                disabled={!online || wait?.operator}
                onClick={reconnect}
              >
                <RefreshCw size={11} /> Retry feed
              </button>
            )}
          </div>
        )}
        {recording && !finishing && (
          <span
            className="tw-camera-rec-badge"
            role="status"
            aria-label={`Recording ${camera.title}, ${elapsed} seconds`}
          >
            <span /> REC {Math.floor(elapsed / 60)}:
            {String(elapsed % 60).padStart(2, "0")}
          </span>
        )}
      </div>
      {!playbackOnly && media && video && (!failed || recording || finishing) && (
        <div className="tw-camera-controls tw-camera-media-controls">
          {typeof recordingMessage !== "string" && !finishing && (
            <div className="tw-camera-save-warning" role="alert">{recordingMessage.warning}</div>
          )}
          <div className="tw-camera-record-actions">
            {recording ? (
              <button
                ref={stopRef}
                className="tw-camera-record-stop"
                disabled={finishing}
                onClick={stopRecording}
                aria-label={finishing ? `Preparing ${camera.title} for download` : `Stop recording ${camera.title} and download`}
              >
                <Square size={11} fill="currentColor" />
                {finishing ? "Preparing clip…" : "Stop & download"}
              </button>
            ) : !viewOnly && (
              <button
                className="tw-camera-record-start"
                disabled={
                  !online ||
                  !recordingSupported ||
                  !ready ||
                  !useCors ||
                  failed ||
                  starting
                }
                onClick={startRecording}
                aria-label={`Start recording ${camera.title}`}
              >
                <Circle size={11} fill="currentColor" />
                {starting ? "Starting…" : "Record"}
              </button>
            )}
            {isHls && hasLiveWindow && !failed && (
              <button
                className="tw-camera-reconnect"
                type="button"
                disabled={
                  !online ||
                  recording ||
                  starting ||
                  finishing ||
                  playbackStatus === "connecting"
                }
                onClick={() => goLive.current?.()}
              >
                <FastForward size={13} aria-hidden="true" /> Go live
              </button>
            )}
            {isHls && !failed && (
              <button
                className="tw-camera-reconnect"
                disabled={!online || recording || starting || finishing}
                onClick={reconnect}
              >
                <RefreshCw size={13} /> Reconnect
              </button>
            )}
          </div>
          {typeof recordingMessage === "string" && <p aria-live="polite">
            {finishing ? "Capture stopped. Keep this tab open until the download starts." : recordingMessage ||
              (viewOnly ? "This stream is for viewing only."
                : !recordingSupported
                ? "This browser doesn’t support camera recording."
                : !useCors
                  ? "This camera allows playback only."
                  : !ready
                    ? "Recording is available once the camera plays."
                    : directVideoCapture ? "Download clips to your device."
                      : "This browser records video only, without sound.")}
          </p>}
        </div>
      )}
      {snapshotFallback && (
        <div className="tw-camera-source-switch">
          {fallbackSnapshot && wait?.auto ? (
            !failed && <button type="button" onClick={() => {
              recovery.cancel();
              setSnapshotChoice("selected");
              setPlaybackMessage("");
            }}>Cancel retry</button>
          ) : (
            <button
              disabled={recording || starting || finishing || (fallbackSnapshot && recovery.wait?.operator)}
              onClick={() => {
                if (fallbackSnapshot) {
                  recovery.reset();
                  setSnapshotChoice(null);
                  reconnect();
                } else showSnapshotFallback();
              }}
            >
              {fallbackSnapshot ? "Try video stream" : "Use snapshot instead"}
            </button>
          )}
          {snapshotChoice && <span>{snapshotChoice === "default" ? "Opens as a snapshot" :
            snapshotChoice === "selected" ? "Snapshot selected" : "Snapshot fallback"}</span>}
        </div>
      )}
      {online && onSelectAlternative && !recording && !starting && !finishing && !wait?.auto &&
        (failed || retryingPhoto || (snapshotChoice && typeof snapshotChoice === "object")) &&
        (verifiedContinuous || camera.details?.mediaType === "snapshot" ||
          isIowaRoad(camera) || isPreviewRoad(camera) || publishedNetwork(camera)) && (
          <CameraAlternatives camera={camera} compact={compact} occupied={occupied}
            onChoose={onSelectAlternative} />
        )}
      {!airfieldPage && !trafficPage && <div className="tw-camera-freshness">
        <div className="tw-camera-credits">
          {link && !sequence && (
            <a
              className="tw-camera-provenance"
              href={link}
              target="_blank"
              rel="noreferrer"
            >
              {credit || camera.source}
              <ExternalLink size={9} />
            </a>
          )}
          {(camera.details?.network === "ismar" || camera.details?.network === "eso") && <span>{camera.description}</span>}
          {camera.details?.network === "ingv" && !video && <span>{camera.description}</span>}
          {camera.details?.network === "ingv" && video && (
            <>
              <span>{camera.description}</span>
              <details>
                <summary>Source and authors</summary>
                Pecora E., Prestifilippo M., {camera.id === "ingv-eolie" && "Lodato L., "}
                Biale E., Principato P., Calvagna F., Ciancitto F., Sassano M. (2025).
                {" "}Istituto Nazionale di Geofisica e Vulcanologia via GARR TV.{" "}
                <a className="tw-camera-provenance"
                  href={camera.id === "ingv-etna" ? "https://doi.org/10.13127/etna/tvchn" :
                    "https://doi.org/10.13127/aeolian/tvchn"} target="_blank" rel="noreferrer">
                  {camera.id === "ingv-etna" ? "Etna’s TV channel" : "Aeolian’s TV channel"}
                </a>
              </details>
            </>
          )}
          {camera.details?.network === "lta" && (
            <a className="tw-camera-provenance" href="https://data.gov.sg/open-data-licence"
              target="_blank" rel="noreferrer">
              LTA Traffic Images · data.gov.sg · {loadedAt?.slice(0, 10) || String(camera.details.directoryDate)} · Singapore Open Data Licence 1.0
            </a>
          )}
          {camera.details?.network === "metno" && <span>{camera.description}</span>}
          {widePhoto && <button type="button" className="tw-panorama-mode"
            title={panPhoto ? "Show the whole picture" : "Enlarge to scroll sideways"}
            onClick={() => {
              setFitPanorama(!fitPanorama);
              if (fitPanorama) requestAnimationFrame(() => pictureRef.current?.focus({ preventScroll: true }));
            }}>
            {panPhoto ? "Fit image" : "Enlarge"}
          </button>}
          {camera.details?.network === "nps" && (
            <span>Approximate viewpoint. Darkness, snow and fog can obscure the view.</span>
          )}
          {camera.details?.network === "mdsha" && (
            <span>For viewing current traffic conditions only.</span>
          )}
          {camera.details?.network === "dgt" && (
            <span>Camera locations from DGT · Creative Commons Attribution · {String(camera.details.directoryDate)}</span>
          )}
          {camera.details?.network === "lyon" && (
            <a className="tw-camera-provenance" href="https://github.com/etalab/licence-ouverte/blob/master/LO.md"
              target="_blank" rel="noreferrer">
              Métropole de Lyon · CRITER · {loadedAt?.slice(0, 10) || String(camera.details.directoryDate)} · Licence Ouverte 2.0
            </a>
          )}
          {camera.details?.network === "usgs" && (
            <span>U.S. Geological Survey · HiVIS. Conditions can change between photos. Follow local flood warnings.</span>
          )}
          {camera.details?.network === "cita" && (
            <a className="tw-camera-provenance" href="https://data.public.lu/en/datasets/cita-cameras-autoroute/"
              target="_blank" rel="noreferrer">Camera locations · CITA, Luxembourg · CC0</a>
          )}
          {sequence && (
            <>
              <a className="tw-camera-provenance" href={safeLink(mediaBase)} target="_blank" rel="noreferrer">
                View the photo sequence at SCT
              </a>
              <a className="tw-camera-provenance" target="_blank" rel="noreferrer"
                href="https://administraciodigital.gencat.cat/ca/dades/dades-obertes/informacio-practica/llicencies/">
                Reuse terms
              </a>
              <span>First photo in a loop. Check the time on the image. Cached for up to 5 minutes.</span>
              <a className="tw-camera-provenance" target="_blank" rel="noreferrer" href={link}>
                Generalitat de Catalunya. Departament d’Interior i Seguretat Pública. Servei Català de Trànsit.{" "}
                {loadedAt?.slice(0, 10) || String(camera.details?.directoryDate)}
              </a>
            </>
          )}
          {network === "klcg" && (
            <>
              <span>One frame from a motion JPEG camera. May be cached for 2 minutes.</span>
              <a className="tw-camera-provenance" href="https://data.gov.tw/license"
                target="_blank" rel="noreferrer">Open Government Data License 1.0</a>
              <details>
                <summary>Attribution</summary>
                Department of Transportation, Keelung City Government, 2024, CCTV static information.
                The Open Data is made available to the public under the Open Government Data License,
                User can make use of it when complying to the condition and obligation of its terms.
              </details>
            </>
          )}
          {airportPhoto && <span>Advisory photo. Use official weather reports for flight planning.</span>}
          {(!credit || !link) && <CameraLicences cameras={[camera]} />}
          {camera.details?.network === "qld" && (
            <a className="tw-camera-provenance" href="https://qldtraffic.qld.gov.au/more/Copyright/index.html"
              target="_blank" rel="noreferrer">Unaltered image · Non-commercial use</a>
          )}
          {camera.details?.network === "irca" && (
            <span>IRCA road cameras · Locations retrieved {String(camera.details.directoryDate)} · Unmodified images</span>
          )}
          {camera.details?.network === "arso" && (
            <a className="tw-camera-provenance" href="https://vreme.arso.gov.si/pogoji-ponovne-uporabe"
              target="_blank" rel="noreferrer">Slovenian Environment Agency · Terms</a>
          )}
          {(camera.details?.network === "geonet" || slopeArchive) && (
            <a className="tw-camera-provenance" href="https://creativecommons.org/licenses/by/3.0/nz/"
              target="_blank" rel="noreferrer">© Earth Sciences New Zealand · CC BY 3.0 NZ</a>
          )}
          {japanStation && (
            <a className="tw-camera-provenance"
              href={camera.details?.network === "jma" ? "https://www.jma.go.jp/jma/kishou/info/coment.html"
                : "https://www.biodic.go.jp/copyright/terms_of_service.html"}
              target="_blank" rel="noreferrer">Public Data License 1.0 · Original image</a>
          )}
          {camera.details?.network === "jcg" && (
            <a className="tw-camera-provenance" href="https://www6.kaiho.mlit.go.jp/info/mics_terms.html"
              target="_blank" rel="noreferrer">Japan Coast Guard · Image terms</a>
          )}
          {camera.details?.network === "vegvesen" && (
            <>
              <a className="tw-camera-provenance" href="https://data.norge.no/nlod/en/2.0"
                target="_blank" rel="noreferrer">
                Contains data under the Norwegian licence for Open Government data (NLOD) distributed by
                Statens vegvesen (Norwegian Public Roads Administration).
              </a>
              <a className="tw-camera-provenance"
                href="https://github.com/william-ricchiuti/Live-Environment-Streams/blob/v4.1.0/data/NO.json"
                target="_blank" rel="noreferrer">Discovery · Live Environment Streams (William Ricchiuti)</a>
            </>
          )}
          {(camera.id.startsWith("fintraffic-") || camera.details?.network === "irca" ||
              camera.details?.network === "vegvesen" || camera.details?.network === "dwd" ||
              camera.details?.network === "npolar" || camera.details?.network === "ingv" ||
              camera.details?.network === "eso" || camera.details?.network === "ismar") && (
            <a className="tw-camera-provenance" href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank" rel="noreferrer">CC BY 4.0 <ExternalLink size={9} /></a>
          )}
        </div>
        {loadedAt && !failed && (
          <span>
            Loaded here {mediaTimeLabel(loadedAt)}
          </span>
        )}
        {media && !failed && <span>
          {mediaType === "hls"
            ? "Playback can lag the live feed."
            : sourceLabel
              ? camera.details?.network === "lta"
                ? `Operator time ${sourceLabel} · ${oldFile ? "Over 25 minutes old." : "Images can lag by up to 25 minutes."}`
              : slopeArchive
                ? `Captured ${sourceLabel} · Archive may lag by over an hour.`
              : parkAir
                ? `NPS observation time ${sourceLabel}`
              : operatorStamped
                ? `Operator time ${sourceLabel}`
                : `${mediaType === "clip" ? "Clip" : "Snapshot"} file updated ${sourceLabel}`
              : camera.details?.network === "dwd" || camera.details?.network === "npolar" ||
                  camera.details?.network === "geonet" || camera.details?.network === "metno" ||
                  camera.details?.network === "chmi" || swissPanorama
                ? "Observation time appears on the image."
              : "Provider frame time unavailable."}
        </span>}
        {!failed && oldFile && !imageFailures && <span className="tw-camera-playback-message">
          The operator’s file is older than expected. Conditions may have changed.
        </span>}
        {!online && media && <span className="tw-camera-playback-message">
          {video ? "Waiting for a connection." : snapshot.base === mediaBase
            ? "Showing the last loaded snapshot." : "Waiting for a connection."}
        </span>}
        {online && !failed && (waitMessage || playbackMessage) && (
          <span className="tw-camera-playback-message">{waitMessage || playbackMessage}</span>
        )}
        {catalogLabel && (
          <small>
            Catalog refreshed {catalogLabel} · not frame time
          </small>
        )}
        {!failed && mediaType === "clip" && (
          <small>
            Recorded footage loops and reloads every minute during playback.
          </small>
        )}
      </div>}
      {media && !video && (!failed || refreshEnabled) && (
        <div className="tw-camera-controls">
          <label className="tw-camera-refresh">
            <input
              type="checkbox"
              checked={refreshEnabled}
              onChange={(event) => {
                setRefreshEnabled(event.target.checked);
                if (event.target.checked && streamDeadline(mediaBase) <= performance.now()) {
                  setFailed(false);
                  setSnapshotTick(last => Math.max(Date.now(), last + 1));
                }
              }}
            />
            <RefreshCw size={12} />
            <span>Refresh every {refreshLabel}</span>
          </label>
          <p>
            {refreshEnabled
              ? "The operator may publish less often."
              : camera.details?.directoryDate ? "Refresh paused." : "Leave refresh off for signed links."}
          </p>
        </div>
      )}
    </div>
  );
}
