import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import {
  Camera as CameraIcon,
  ExternalLink,
  RefreshCw,
  FastForward,
  Circle,
  Square,
} from "lucide-react";
import type { Camera } from "./types";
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
type CaptureVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};

export type CameraPlaybackStatus =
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
    return <YouTubePlayer {...props} />;
  return <DirectCameraPlayer {...props} />;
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
  const playerRef = useRef<CaptureVideo>(null);
  const goLive = useRef<(() => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const capturedRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const saveRequested = useRef(false);
  const mounted = useRef(true);
  const sourceKeyRef = useRef(
    `${camera.id}|${String(camera.details?.streamUrl || "")}`,
  );
  const snapshotFallback = safeLink(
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
  const defaultSnapshotRefresh =
    !video &&
    (camera.details?.autoRefresh === true ||
      camera.details?.verifiedSnapshot === true);
  const statusLabels: Record<CameraPlaybackStatus, string> = {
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
    if (!url || mediaType === "hls" || mediaTimeRequested.current === url)
      return;
    mediaTimeRequested.current = url;
    headAbort.current?.abort();
    const controller = new AbortController();
    headAbort.current = controller;
    void fetch(url, {
      method: mediaType === "clip" ? "GET" : "HEAD",
      headers: mediaType === "clip" ? { Range: "bytes=0-0" } : undefined,
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => {
        const modified = response.headers.get("last-modified");
        void response.body?.cancel();
        if (response.ok && modified && mounted.current)
          setProviderMediaTime(modified);
      })
      .catch(() => {});
  }
  const recordingSupported =
    typeof MediaRecorder !== "undefined" &&
    typeof HTMLVideoElement !== "undefined" &&
    ("captureStream" in HTMLVideoElement.prototype ||
      "mozCaptureStream" in HTMLVideoElement.prototype);
  let snapshotUrl = media;
  if (media && !video && refreshEnabled && snapshotTick) {
    const url = new URL(media);
    url.searchParams.set("_tw_refresh", String(snapshotTick));
    snapshotUrl = url.href;
  }

  useEffect(() => {
    if (!media) setPlaybackStatus("external");
  }, [media]);

  function stopCapturedTracks() {
    capturedRef.current?.getTracks().forEach((track) => track.stop());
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
    setFailed(false);
    setFallbackSnapshot(Boolean(preferSnapshot && snapshotFallback));
    setPlaybackStatus("connecting");
    setReady(false);
    setUseCors(true);
    setAttempt(0);
    resumedLiveAttempt.current = false;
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
    const timer = window.setInterval(() => setClipTick(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, [mediaType, recording, starting, failed]);
  useEffect(() => {
    statusCallback.current?.(playbackStatus);
  }, [playbackStatus]);
  useEffect(() => {
    recordingCallback.current?.(recording);
  }, [recording]);
  useEffect(() => {
    setRefreshEnabled(defaultSnapshotRefresh);
  }, [defaultSnapshotRefresh]);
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
    const timer = window.setInterval(() => setSnapshotTick(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [refreshEnabled, video, media, failed]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(
      () => setElapsed((value) => value + 1),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    const element = playerRef.current;
    if (!video || !media || !element || failed) return;
    const player = element;

    const canPlayNative = Boolean(
      player.canPlayType("application/vnd.apple.mpegurl"),
    );
    const canUseHls = isHls && Hls.isSupported();
    const preferNative =
      canPlayNative &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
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

    let hls: Hls | null = null;
    let liveManifest: boolean | null = null;
    let mediaRecoveryUsed = false;
    let finished = false;
    let hasPlayed = false;
    let autoplayBlocked = false;
    let lastProgressAt = Date.now();
    let lastTime = 0;
    let firstSeekableStart: number | null = null;

    function fail(message: string) {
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
      if (finished || player.paused || player.readyState < 2) return;
      hasPlayed = true;
      if (isHls && transport !== "hls") {
        const start = player.seekable.length ? player.seekable.start(0) : null;
        if (firstSeekableStart === null) firstSeekableStart = start;
        if (
          player.duration === Infinity ||
          (start !== null &&
            firstSeekableStart !== null &&
            start > firstSeekableStart + 0.5)
        ) {
          liveManifest = true;
        }
      }
      setReady(true);
      setHasLiveWindow(liveManifest === true && player.seekable.length > 0);
      setPlaybackMessage("");
      setPlaybackStatus(
        liveManifest === true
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
      fail("The camera stopped responding. Reconnect or open its source.");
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
    player.addEventListener("playing", showPlaying);
    player.addEventListener("pause", onPause);
    player.addEventListener("waiting", onWaiting);
    player.addEventListener("ended", onEnded);

    if (transport === "hls") {
      if ("ManagedMediaSource" in window) player.disableRemotePlayback = true;
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        capLevelToPlayerSize: true,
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
      hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
        liveManifest = data.details.live;
      });
      hls.on(Hls.Events.MANIFEST_PARSED, play);
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || finished) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveryUsed) {
          mediaRecoveryUsed = true;
          lastProgressAt = Date.now();
          hls?.recoverMediaError();
          return;
        }
        onError();
      });
      hls.loadSource(media);
      hls.attachMedia(player);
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

    // Some streams stop supplying data without firing a media error.
    const watchdog = isHls
      ? window.setInterval(() => {
          if (finished) return;
          const now = Date.now();
          if (
            document.hidden ||
            (player.paused && (hasPlayed || autoplayBlocked))
          ) {
            lastProgressAt = now;
            return;
          }
          if (Math.abs(player.currentTime - lastTime) > 0.1) {
            lastTime = player.currentTime;
            lastProgressAt = now;
            showPlaying();
          } else {
            const stalledFor = now - lastProgressAt;
            if (stalledFor > 20000) {
              fail("Playback stalled. Reconnect the camera or open its source.");
            } else if (hasPlayed && stalledFor > 5000) {
              setPlaybackStatus("connecting");
              setPlaybackMessage("Waiting for new video from the camera…");
            }
          }
        }, 1000)
      : undefined;

    return () => {
      finished = true;
      goLive.current = null;
      window.clearInterval(watchdog);
      player.removeEventListener("error", onError);
      player.removeEventListener("loadeddata", onLoaded);
      player.removeEventListener("playing", showPlaying);
      player.removeEventListener("pause", onPause);
      player.removeEventListener("waiting", onWaiting);
      player.removeEventListener("ended", onEnded);
      hls?.destroy();
      player.pause();
      player.removeAttribute("src");
      player.load();
    };
  }, [media, video, isHls, retry, attempt, failed]);

  function reconnect() {
    setFailed(false);
    setPlaybackStatus("connecting");
    setPlaybackMessage("");
    setRecordingMessage("");
    setProviderMediaTime(null);
    setLoadedAt(null);
    mediaTimeRequested.current = "";
    setSnapshotTick(0);
    setAttempt(0);
    resumedLiveAttempt.current = false;
    setRetry((value) => value + 1);
  }

  async function startRecording() {
    const player = playerRef.current;
    const capture = player?.captureStream || player?.mozCaptureStream;
    if (!player || !capture || !recordingSupported || !ready || !useCors) {
      setRecordingMessage(
        "Recording is unavailable for this browser or source. The camera must be playing and allow cross-origin capture.",
      );
      return;
    }
    setStarting(true);
    try {
      if (player.ended) player.currentTime = 0;
      if (player.paused || player.ended) await player.play();
      if (!mounted.current) return;
      const stream = capture.call(player);
      capturedRef.current = stream;
      if (!stream.getVideoTracks().length)
        throw new Error(
          "No playable video track is available yet. Start playback, then try again.",
        );
      const mimeType = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );
      chunksRef.current = [];
      saveRequested.current = true;
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const chunks = chunksRef.current;
        chunksRef.current = [];
        recorderRef.current = null;
        stopCapturedTracks();
        if (!mounted.current) return;
        setRecording(false);
        setFinishing(false);
        if (!saveRequested.current) return;
        const blob = new Blob(chunks, {
          type: recorder.mimeType || "video/webm",
        });
        if (!blob.size) {
          setRecordingMessage(
            "No video frames were captured. The provider may prevent recording; no empty clip was downloaded.",
          );
          return;
        }
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        const name =
          camera.title.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 70) || "camera";
        anchor.download = `turboworld-${name}-${new Date().toISOString().replace(/[:.]/g, "-")}.${blob.type.includes("mp4") ? "mp4" : "webm"}`;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setRecordingMessage(
          "Clip downloaded. Nothing was uploaded or stored in the cloud.",
        );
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
        "Recording locally. Stop & download saves the clip. Closing the wall discards an unfinished clip.",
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
            <img
              src={snapshotUrl}
              alt={camera.title}
              loading="lazy"
              onLoad={() => {
                setPlaybackStatus("snapshot");
                setLoadedAt(new Date().toISOString());
                updateMediaTime(snapshotUrl);
              }}
              onError={() => {
                setFailed(true);
                setPlaybackStatus("unavailable");
                setPlaybackMessage("The operator’s image could not load.");
              }}
            />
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
        {recording && (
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
      {snapshotFallback && (
        <div className="tw-camera-source-switch">
          <button
            disabled={recording}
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
        {loadedAt && (
          <span>
            Loaded {mediaTimeLabel(loadedAt)} · device time, not frame time
          </span>
        )}
        <span>
          {mediaType === "hls"
            ? "Stream status reflects playback; provider latency varies."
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
            Recent footage repeats and reloads every 60s; this is not a
            continuous live stream.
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
            <span>Refresh every 30s</span>
          </label>
          <p>
            {refreshEnabled
              ? "Refreshing with a _tw_refresh cache query. Uncheck to stop."
              : "Optional refresh adds a cache query; leave off for signed URLs."}
          </p>
        </div>
      )}
      {media && video && (!failed || recording || finishing) && (
        <div className="tw-camera-controls">
          <div className="tw-camera-record-actions">
            {recording ? (
              <button
                className="tw-camera-record-stop"
                disabled={finishing}
                onClick={stopRecording}
                aria-label={`Stop recording ${camera.title} and download`}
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
            {recordingMessage ||
              (!recordingSupported
                ? "This browser doesn’t support camera recording."
                : !useCors
                  ? "This camera allows playback only."
                  : !ready
                    ? "Recording is available once the camera plays."
                    : "Download clips to your device.")}
          </p>
        </div>
      )}
    </div>
  );
}
