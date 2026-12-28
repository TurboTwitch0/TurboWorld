import { useEffect, useRef, useState } from "react";
import type HlsEngine from "hls.js";
import {
  Camera as CameraIcon,
  ExternalLink,
  RefreshCw,
  FastForward,
  Circle,
  Square,
} from "lucide-react";
import type { Camera } from "./types";
import { captureVideo, directVideoCapture, cameraRecordingAvailable } from "./videoCapture";
import { nativeLiveWindow } from "./nativeHls.js";
import { videoFrames } from "./videoFrames.js";
import { isPreviewRoad } from "./previewRoads.js";
import { roadPlaylistWindow } from "./roadPlaylist.js";
import { prepareRecordingBlob } from "./webmRecording.js";
import { download } from "./download";
import { approvedCameraEmbed } from "./providerCameras";
import YouTubePlayer, {
  youtubeChannelId,
  youtubeVideoId,
} from "./YouTubePlayer";
import "./extensions.css";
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
export type CameraPlaybackStatus =
  | "idle"
  | "connecting"
  | "live"
  | "clip"
  | "snapshot"
  | "paused"
  | "unavailable"
  | "external"
  | "video";
type CameraPlayerProps = {
  camera: Camera;
  compact?: boolean;
  preferSnapshot?: boolean;
  playbackOnly?: boolean;
  onSelectAlternative?: (camera: Camera) => void;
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
  onStatus,
  onRecordingChange,
  preferSnapshot = false,
  playbackOnly = false,
}: CameraPlayerProps) {
  const [failed, setFailed] = useState(false);
  const [fallbackSnapshot, setFallbackSnapshot] = useState(
    Boolean(preferSnapshot && camera.details?.snapshotUrl),
  );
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
  const decodeRetries = useRef(0);
  const failedStarts = useRef(new Set<number>());
  const [snapshot, setSnapshot] = useState({ base: "", url: "" });
  const [clipTick, setClipTick] = useState(0);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [refreshEnabled, setRefreshEnabled] = useState(false);
  const [snapshotTick, setSnapshotTick] = useState(0);
  const [ready, setReady] = useState(false);
  const [hasLiveWindow, setHasLiveWindow] = useState(false);
  const [useCors, setUseCors] = useState(true);
  const [recording, setRecording] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [recordingMessage, setRecordingMessage] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const playerRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const goLive = useRef<(() => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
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
  const mediaBase = safeLink(
    String(
      fallbackSnapshot ? snapshotFallback : camera.details?.streamUrl || "",
    ),
  );
  let media = mediaBase;
  if (declaredType === "clip" && mediaBase && clipTick) {
    const url = new URL(mediaBase);
    url.searchParams.set("_tw_clip", String(clipTick));
    media = url.href;
  }
  const link = safeLink(camera.details?.providerUrl || camera.url);
  const isHls =
    !fallbackSnapshot &&
    (declaredType === "hls" || /\.m3u8(?:$|[?#])/i.test(media));
  const verifiedContinuous = declaredType === "hls" &&
    camera.details?.continuousLive === true && camera.details?.livePlaybackVerified === true;
  const roadStream = !fallbackSnapshot && camera.source === "Caltrans" && isPreviewRoad(camera);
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
  const defaultSnapshotRefresh =
    !video &&
    (camera.details?.autoRefresh === true ||
      camera.details?.verifiedSnapshot === true);
  const statusLabels: Record<CameraPlaybackStatus, string> = {
    idle: "Ready to start",
    connecting: "Connecting",
    live: "Live HLS",
    clip: "Recent clip",
    snapshot: "Snapshot",
    paused: "Paused",
    unavailable: "Feed unavailable",
    external: "Official source",
    video: "Video playback",
  };
  function mediaTimeLabel(value: string | null) {
    if (!value) return null;
    const d = new Date(value);
    return Number.isFinite(d.getTime())
      ? d.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          year:
            d.getFullYear() !== new Date().getFullYear()
              ? "numeric"
              : undefined,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          timeZoneName: "short",
        })
      : null;
  }
  function updateMediaTime(url = media) {
    if (!url || mediaType === "hls" || camera.details?.supportsMediaTime === false || mediaTimeRequested.current === url)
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
  const recordingSupported = cameraRecordingAvailable;
  let snapshotUrl = media;
  if (media && !video && snapshotTick) {
    const url = new URL(media);
    url.searchParams.set("_tw_refresh", String(snapshotTick));
    snapshotUrl = url.href;
  }

  useEffect(() => {
    if (!media) setPlaybackStatus("external");
  }, [media]);

  function stopCapturedTracks() {
    capturedRef.current?.dispose();
    capturedRef.current = null;
  }

  function showSnapshotFallback(
    reason = "Showing the operator’s snapshot instead of its video stream.",
  ) {
    if (!snapshotFallback) return false;
    setFallbackSnapshot(true);
    setFailed(false);
    setReady(false);
    setPlaybackStatus("connecting");
    setLoadedAt(null);
    setProviderMediaTime(null);
    mediaTimeRequested.current = "";
    setPlaybackMessage(reason);
    return true;
  }
  useEffect(() => {
    const nextKey = `${camera.id}|${String(camera.details?.streamUrl || "")}`;
    if (sourceKeyRef.current === nextKey) return;
    sourceKeyRef.current = nextKey;
    failedStarts.current.clear();
    setFailed(false);
    setFallbackSnapshot(Boolean(preferSnapshot && snapshotFallback));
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
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    stopCapturedTracks();
    setRecording(false);
    setFinishing(false);
    setRecordingMessage("");
  }, [camera.id, camera.details?.streamUrl]);
  useEffect(() => {
    if (mediaType !== "clip" || recording || starting || failed) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !playerRef.current?.paused) setClipTick(Date.now());
    }, 60000);
    return () => window.clearInterval(timer);
  }, [mediaType, recording, starting, failed]);
  useEffect(() => {
    statusCallback.current?.(playbackStatus);
  }, [playbackStatus]);
  useEffect(() => {
    recordingCallback.current?.(starting || recording || finishing);
  }, [starting, recording, finishing]);
  useEffect(() => {
    setRefreshEnabled(defaultSnapshotRefresh);
    setSnapshotTick(0);
  }, [camera.id, defaultSnapshotRefresh]);
  // Retire the old object URL only after React has switched the displayed
  // image. An interrupted refresh must leave its last good picture usable.
  useEffect(() => () => {
    if (snapshot.url.startsWith("blob:")) URL.revokeObjectURL(snapshot.url);
  }, [snapshot.url]);
  // Keep the last complete frame visible until its replacement has loaded.
  // A failed refresh must not erase the image or advance the load timestamp.
  useEffect(() => {
    if (!snapshotUrl || video || failed) return;
    const next = new Image();
    const controller = new AbortController();
    // These operators allow cross-origin GETs. Read the file time from
    // that exact image. A second HEAD may fail or refer to a newer file.
    const readHeaders = ["weathercam.digitraffic.fi", "gml.noaa.gov"].includes(new URL(mediaBase).hostname);
    let temporaryUrl = "";
    let modified: string | null = null;
    const abort = () => {
      controller.abort();
      if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
      temporaryUrl = "";
      next.onload = next.onerror = null;
      next.removeAttribute("src");
    };
    const timeout = window.setTimeout(unavailable, 15000);
    function unavailable() {
      window.clearTimeout(timeout);
      abort();
      if (snapshot.base === mediaBase) {
        setPlaybackMessage("Refresh failed. Showing the last loaded snapshot.");
        return;
      }
      setFailed(true);
      setPlaybackStatus("unavailable");
      setPlaybackMessage("The operator’s image could not load. Try again or check its source.");
    }
    next.onerror = unavailable;
    next.onload = () => {
      window.clearTimeout(timeout);
      setSnapshot({base: mediaBase, url: temporaryUrl || snapshotUrl});
      temporaryUrl = "";
      setPlaybackStatus("snapshot");
      setLoadedAt(new Date().toISOString());
      setPlaybackMessage(fallbackSnapshot ? "Video unavailable. Showing a snapshot." : "");
      if (readHeaders) setProviderMediaTime(modified);
      else updateMediaTime(snapshotUrl);
    };
    if (readHeaders) {
      void fetch(snapshotUrl, { signal: controller.signal, credentials: "omit" })
        .then(async response => {
          if (!response.ok || !response.headers.get("content-type")?.toLowerCase().startsWith("image/")) {
            void response.body?.cancel();
            unavailable();
            return;
          }
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          modified = response.headers.get("last-modified");
          temporaryUrl = URL.createObjectURL(blob);
          next.src = temporaryUrl;
        })
        .catch(error => {
          if (controller.signal.aborted) return;
          // A viewer's browser may allow displaying a cross-origin image
          // without exposing it to fetch. Never substitute an unrelated date.
          if (error instanceof TypeError && snapshot.base !== mediaBase) next.src = snapshotUrl;
          else unavailable();
        });
    } else next.src = snapshotUrl;
    return () => {
      window.clearTimeout(timeout);
      abort();
    };
  }, [snapshotUrl, mediaBase, video, failed, retry]);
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

  useEffect(() => {
    if (!refreshEnabled || video || !media || failed) return;
    const period = refreshSeconds * 1000;
    let due = Date.now() + period;
    let timer: number;
    const schedule = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const now = Date.now();
      if (now >= due) {
        setSnapshotTick(now);
        due = now + period;
      }
      timer = window.setTimeout(schedule, Math.max(1, due - now));
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [refreshEnabled, video, media, failed, refreshSeconds]);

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
    const started = performance.now();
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
    const player = element;

    const canPlayNative = Boolean(
      player.canPlayType("application/vnd.apple.mpegurl") ||
        player.canPlayType("application/x-mpegURL"),
    );
    // Do not download the MSE engine for snapshots, direct files or a
    // working native Safari session. Check the actual codec on import.
    const canUseHls = isHls && ("MediaSource" in window || "ManagedMediaSource" in window);
    const preferNative =
      canPlayNative &&
      (!canUseHls || /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ||
        (/Safari\//.test(navigator.userAgent) &&
          !/Chrome|Chromium|Edg|OPR/.test(navigator.userAgent)) ||
        "ManagedMediaSource" in window);
    type Transport = "native" | "hls" | "uncaptured";
    const transports: Transport[] = [];
    if (!isHls || preferNative) transports.push("native");
    if (canUseHls) transports.push("hls");
    if (!isHls || canPlayNative) transports.push("uncaptured");
    const transport = transports[attempt];

    let hls: HlsEngine | null = null;
    let liveManifest: boolean | null = null;
    let mediaRecoveryUsed = false;
    let finished = false;
    let hasPlayed = false;
    let firstSegment: number | undefined;
    let adjustedStart = false;
    let stableSince = 0;
    let suspended = false;
    let resumePlayback = false;
    let suspendTimer: number | undefined;
    let resumeTimer: number | undefined;
    let autoplayBlocked = false;
    let lastProgressAt = Date.now();
    let lastTime: number | undefined;
    let lastFrame: number | undefined;
    const counter = videoFrames(player);
    let inView = true;
    let pausedOffscreen = false;
    const hasNativeLiveWindow = nativeLiveWindow(verifiedContinuous);
    const road = transport && transport !== "hls" && roadStream ? roadPlaylistWindow(media) : undefined;

    function fail(message: string, decodeFailure = false) {
      if (finished) return;
      finished = true;
      setReady(false);
      if (recorderRef.current?.state === "recording") {
        stopRecording();
      } else if (isHls && hasPlayed && !resumedLiveAttempt.current) {
        resumedLiveAttempt.current = true;
        setPlaybackStatus("connecting");
        setPlaybackMessage("Reconnecting to the live camera…");
        setRetry((value) => value + 1);
        return;
      } else if (
        transport === "hls" && !hasPlayed && decodeFailure &&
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
      } else if (transport && attempt + 1 < transports.length) {
        setPlaybackStatus("connecting");
        setPlaybackMessage("Trying another playback method…");
        setAttempt(attempt + 1);
        return;
      }
      if (showSnapshotFallback(message + " Showing the operator’s snapshot."))
        return;
      setPlaybackStatus("unavailable");
      setPlaybackMessage(message);
      setFailed(true);
    }

    function showPlaying() {
      if (finished || player.paused || player.readyState < 2 || !player.videoWidth) return;
      // A playing event can arrive with just one frame. Wait for progress
      // before calling the picture live, including after a stall.
      const method = counter.method;
      const frames = counter.read();
      if (counter.method !== method) lastFrame = undefined;
      const advanced = lastTime !== undefined && player.currentTime > lastTime &&
        (frames === undefined || (lastFrame !== undefined && frames > lastFrame));
      lastTime = player.currentTime;
      lastFrame = frames;
      if (!advanced) return;
      lastProgressAt = Date.now();
      if (!stableSince) {
        stableSince = Date.now();
        decodeRetries.current = 0;
      }
      if (Date.now() - stableSince > 30000) {
        resumedLiveAttempt.current = false;
        decodeRetries.current = 0;
      }
      hasPlayed = true;
      autoplayBlocked = false;
      if (frames !== undefined && isHls && transport !== "hls" && !liveManifest) {
        if (hasNativeLiveWindow(player) || (!document.hidden && inView && road?.advancing())) {
          liveManifest = true;
          road?.dispose();
        }
      }
      setReady(true);
      setHasLiveWindow(liveManifest === true && player.seekable.length > 0);
      setPlaybackMessage("");
      setPlaybackStatus(
        liveManifest === true && frames !== undefined
          ? "live"
          : liveManifest === false || mediaType === "clip"
            ? "clip"
            : "video",
      );
    }

    function play() {
      void player.play().catch((error) => {
        if (finished || error?.name !== "NotAllowedError") return;
        autoplayBlocked = true;
        setPlaybackStatus("paused");
        setPlaybackMessage("Press play to start the camera.");
      });
    }

    function onLoaded() {
      if (finished) return;
      setReady(true);
      setLoadedAt(new Date().toISOString());
      updateMediaTime();
    }
    function onPause() {
      if (!inView && !document.hidden && (!player.ended || liveManifest === true)) pausedOffscreen = true;
      if (!finished && hasPlayed) {
        setPlaybackStatus("paused");
        setPlaybackMessage("");
      }
    }
    function onWaiting() {
      if (!finished && !player.paused) setPlaybackStatus("connecting");
    }
    function onEnded() {
      if (finished) return;
      if (liveManifest) {
        fail("The live camera stopped. Reconnect or open its source.");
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
    player.addEventListener("timeupdate", showPlaying);
    player.addEventListener("pause", onPause);
    player.addEventListener("waiting", onWaiting);
    player.addEventListener("ended", onEnded);

    if (transport === "hls") {
      void import("hls.js").then(({ default: Hls }) => {
        if (finished) return;
        if (!Hls.isSupported()) {
          fail("This browser cannot decode this stream.");
          return;
        }
        if ("ManagedMediaSource" in window) player.disableRemotePlayback = true;
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          liveSyncDurationCount: [3, 4, 2, 5][decodeRetries.current] ?? 3,
          capLevelToPlayerSize: true,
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
              },
            },
          },
        });
        hls.on(Hls.Events.FRAG_LOADING, (_event, { frag }) => {
          if (frag.type === "main" && typeof frag.sn === "number") firstSegment ??= frag.sn;
        });
        hls.on(Hls.Events.LEVEL_UPDATED, (_event, { details }) => {
          if (!hls || finished || adjustedStart || !details.live || firstSegment !== undefined) return;
          adjustedStart = true;
          // Retrying at a fixed offset can hit the *same* broken segment as
          // the manifest advances. Use actual sequence numbers in this window.
          const failed = failedStarts.current;
          if (!failed.size) return;
          const clips = details.fragments;
          for (const number of failed) {
            if (number < details.startSN || number > details.endSN) failed.delete(number);
          }
          if (!failed.size) return;
          if (!clips.length) return;
          const target = Math.max(0, clips.length - 3);
          const next = clips.filter(frag => typeof frag.sn === "number" && !failed.has(frag.sn))
            .sort((a,b) => Math.abs(a.start - clips[target].start) - Math.abs(b.start - clips[target].start))[0];
          if (next) hls.startLoad(next.start + Math.min(0.1, next.duration / 2));
        });
        hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
          liveManifest = data.details.live;
        });
        hls.on(Hls.Events.MANIFEST_PARSED, play);
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal || finished) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveryUsed &&
              (hasPlayed || data.details !== Hls.ErrorDetails.BUFFER_APPEND_ERROR)) {
            mediaRecoveryUsed = true;
            lastProgressAt = Date.now();
            hls?.recoverMediaError();
            return;
          }
          fail("The camera stopped supplying playable video. Reconnect or open its source.", data.type === Hls.ErrorTypes.MEDIA_ERROR);
        });
        hls.loadSource(media);
        hls.attachMedia(player);
      }).catch(() => {
        fail("The streaming player could not start. Check your connection and retry.");
      });
    } else {
      player.disableRemotePlayback = false;
      player.src = media;
      player.load();
      play();
    }

    goLive.current = () => {
      if (finished || liveManifest !== true || !player.seekable.length) return;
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

    function visibilityChanged() {
      window.clearTimeout(suspendTimer);
      if (document.hidden) {
        suspendTimer = window.setTimeout(() => {
          if (!document.hidden || finished || recorderRef.current?.state === "recording") return;
          if (suspended) return;
          // Pausing <video> alone does not stop live playlist downloads.
          // Remember user intent before suspending the streaming engine.
          resumePlayback = !player.paused;
          suspended = true;
          if (resumePlayback) player.pause();
          hls?.stopLoad();
        }, 8000);
      } else if (suspended && !finished) {
        suspended = false;
        lastProgressAt = Date.now();
        hls?.startLoad(-1);
        if (resumePlayback) {
          play();
          goLive.current?.();
        }
      }
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    if (document.hidden) visibilityChanged();
    // WebKit can suspend an offscreen video inside a scrollable wall. Allow
    // decoding to resume when that tile is revealed instead of timing out.
    const visibility = compact && typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(([entry]) => {
          if (finished) return;
          const wasVisible = inView;
          inView = entry.isIntersecting;
          if (inView && !wasVisible) {
            lastProgressAt = Date.now();
            if (!document.hidden && !autoplayBlocked && (pausedOffscreen || !hasPlayed)) {
              pausedOffscreen = false;
              play();
              goLive.current?.();
            }
          }
        }) : undefined;
    visibility?.observe(player);
    // Some streams stop supplying data without firing a media error.
    const watchdog = window.setInterval(() => {
          if (finished) return;
          const now = Date.now();
          if (
            document.hidden ||
            (player.paused && (hasPlayed || autoplayBlocked))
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
          if (stalledFor > 0) {
            if (stalledFor > (mediaRecoveryUsed && !hasPlayed ? 6500 : 20000)) {
              fail("Playback stalled. Reconnect the camera or open its source.", mediaRecoveryUsed);
            } else if (hasPlayed && stalledFor > 5000) {
              setPlaybackStatus("connecting");
              setPlaybackMessage("Waiting for new video from the camera…");
            }
          }
        }, 1000);

    return () => {
      finished = true;
      goLive.current = null;
      counter.dispose();
      road?.dispose();
      visibility?.disconnect();
      window.clearInterval(watchdog);
      window.clearTimeout(suspendTimer);
      window.clearTimeout(resumeTimer);
      document.removeEventListener("visibilitychange", visibilityChanged);
      player.removeEventListener("error", onError);
      player.removeEventListener("loadeddata", onLoaded);
      player.removeEventListener("timeupdate", showPlaying);
      player.removeEventListener("pause", onPause);
      player.removeEventListener("waiting", onWaiting);
      player.removeEventListener("ended", onEnded);
      hls?.destroy();
      player.pause();
      player.removeAttribute("src");
      player.load();
    };
  }, [media, video, isHls, verifiedContinuous, roadStream, retry, attempt, failed, compact]);

  function reconnect() {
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
          const blob = await prepareRecordingBlob(raw, { opaqueSource: true });
          download(`turboworld-${name}-${Date.now()}.${extension}`, blob, blob.type);
          if (mounted.current && saveRequested.current) setRecordingMessage(
            "Clip downloaded. Nothing was uploaded or stored in the cloud.",
          );
        } catch {
          if (mounted.current && saveRequested.current)
            setRecordingMessage("Could not save this clip. Check available storage and try again.");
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
      recorder.start(1000);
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
    if (!recorder || recorder.state === "inactive") return;
    saveRequested.current = true;
    setFinishing(true);
    recorder.stop();
  }

  return (
    <div
      className={`tw-camera-player ${compact ? "compact" : ""}`}
      data-camera-id={camera.id}
    >
      <div className="tw-camera-playback-heading">
        <span
          className={`tw-camera-playback-status ${playbackStatus}`}
          role="status"
        >
          <i />
          {statusLabels[playbackStatus]}
        </span>
        <span>
          {mediaType === "clip"
            ? "PERIODIC CLIP"
            : mediaType === "hls"
              ? "STREAM"
              : mediaType === "snapshot"
                ? "IMAGE"
                : "VIDEO"}
        </span>
      </div>
      <div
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
              <img src={snapshot.url} alt={camera.title} />
            ) : (
              <span className="tw-camera-source">Loading snapshot…</span>
            )
          )
        ) : (
          <div className="tw-camera-source">
            <CameraIcon size={25} />
            <span>
              {failed ? "Feed unavailable" : "Open the official camera"}
            </span>
            <p>
              {failed
                ? playbackMessage || "The camera could not load."
                : "This provider publishes its camera on an external page."}
            </p>
            {link && (
              <a href={link} target="_blank" rel="noreferrer">
                View source <ExternalLink size={12} />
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
            {media && failed && (
              <button
                className="tw-camera-retry"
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
        <div className="tw-camera-controls">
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
            ) : (
              <button
                className="tw-camera-record-start"
                disabled={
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
                {starting ? "Starting…" : "Start recording"}
              </button>
            )}
            {isHls && hasLiveWindow && !failed && (
              <button
                className="tw-camera-reconnect"
                type="button"
                disabled={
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
                disabled={recording || starting || finishing}
                onClick={reconnect}
              >
                <RefreshCw size={13} /> Reconnect
              </button>
            )}
          </div>
          <p aria-live="polite">
            {finishing ? "Capture stopped. Keep this tab open until the download starts." : recordingMessage ||
              (!recordingSupported
                ? "This browser doesn’t support camera recording."
                : !useCors
                  ? "This camera allows playback only."
                  : !ready
                    ? "Recording is available once the camera plays."
                    : directVideoCapture ? "Download clips to your device."
                      : "This browser records video only, without sound.")}
          </p>
        </div>
      )}
      {snapshotFallback && (
        <div className="tw-camera-source-switch">
          <button
            disabled={recording || starting || finishing}
            onClick={() => {
              if (fallbackSnapshot) {
                setFallbackSnapshot(false);
                reconnect();
              } else showSnapshotFallback();
            }}
          >
            {fallbackSnapshot ? "Try video stream" : "Use snapshot instead"}
          </button>
          {fallbackSnapshot && <span>Snapshot fallback</span>}
        </div>
      )}
      <div className="tw-camera-freshness">
        {link && (
          <a
            className="tw-camera-provenance"
            href={link}
            target="_blank"
            rel="noreferrer"
          >
            {camera.source}
            <ExternalLink size={9} />
          </a>
        )}
        {camera.id.startsWith("fintraffic-") && (
          <a className="tw-camera-provenance" href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank" rel="noreferrer">CC BY 4.0 <ExternalLink size={9} /></a>
        )}
        {loadedAt && (
          <span>
            Loaded {mediaTimeLabel(loadedAt)} · device time
          </span>
        )}
        <span>
          {mediaType === "hls"
            ? "Stream status reflects playback. Provider latency varies."
            : sourceTime && mediaTimeLabel(sourceTime)
              ? `${mediaType === "clip" ? "Clip" : "Snapshot"} file updated ${mediaTimeLabel(sourceTime)}`
              : "Provider frame time unavailable."}
        </span>
        {!failed && playbackMessage && (
          <span className="tw-camera-playback-message">{playbackMessage}</span>
        )}
        {catalogTime && mediaTimeLabel(catalogTime) && (
          <small>
            Catalog refreshed {mediaTimeLabel(catalogTime)} · not frame time
          </small>
        )}
        {mediaType === "clip" && (
          <small>
            Recorded footage loops and reloads every minute during playback.
          </small>
        )}
      </div>
      {media && !video && !failed && (
        <div className="tw-camera-controls">
          <label className="tw-camera-refresh">
            <input
              type="checkbox"
              checked={refreshEnabled}
              onChange={(event) => {
                setRefreshEnabled(event.target.checked);
                if (event.target.checked) setSnapshotTick(Date.now());
              }}
            />
            <RefreshCw size={12} />
            <span>Refresh every {refreshLabel}</span>
          </label>
          <p>
            {refreshEnabled
              ? "The operator may publish less often."
              : "Leave refresh off for signed links."}
          </p>
        </div>
      )}
    </div>
  );
}
