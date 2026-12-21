import { useEffect, useRef, useState } from "react";
import { ExternalLink, Play, RefreshCw } from "lucide-react";
import type { Camera } from "./types";
import type { CameraPlaybackStatus } from "./CameraPlayer";
import "./youtube-player.css";

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const TRUSTED_ORIGINS = new Set([
  "https://www.youtube-nocookie.com",
  "https://www.youtube.com",
]);

/** Only known YouTube URL shapes or a complete video identifier are accepted. */
export function youtubeVideoId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (VIDEO_ID.test(value)) return value;
  try {
    const u = new URL(value);
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
      return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.split("/").filter(Boolean);
    const id =
      host === "youtu.be"
        ? path[0]
        : ["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(
              host,
            )
          ? path[0] === "watch"
            ? u.searchParams.get("v")
            : ["embed", "live", "shorts"].includes(path[0])
              ? path[1]
              : null
          : null;
    return id && VIDEO_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function youtubeChannelId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (CHANNEL_ID.test(value)) return value;
  try {
    const u = new URL(value);
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
      return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (
      !["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)
    )
      return null;
    const path = u.pathname.split("/").filter(Boolean);
    const channel =
      path[0] === "channel"
        ? path[1]
        : path[0] === "embed" && path[1] === "live_stream"
          ? u.searchParams.get("channel")
          : null;
    return channel && CHANNEL_ID.test(channel) ? channel : null;
  } catch {
    return null;
  }
}

type PlayerInfo = {
  playerState?: number;
  currentTime?: number;
  videoData?: { isLive?: boolean; video_id?: string };
};

/** The official privacy-enhanced iframe keeps YouTube playback/ads/controls intact.
 * Status comes from that iframe's API events, never its HTML load event.
 */
export default function YouTubePlayer({
  camera,
  compact = false,
  onStatus,
  onRecordingChange,
}: {
  camera: Camera;
  compact?: boolean;
  onStatus?: (status: CameraPlaybackStatus) => void;
  onRecordingChange?: (recording: boolean) => void;
}) {
  const id =
    youtubeVideoId(camera.details?.youtubeVideoId) ||
    youtubeVideoId(camera.details?.streamUrl);
  const channel =
    youtubeChannelId(camera.details?.youtubeChannelId) ||
    youtubeChannelId(camera.details?.streamUrl);
  const target = id || channel;
  const iframe = useRef<HTMLIFrameElement>(null);
  const statusCallback = useRef(onStatus);
  statusCallback.current = onStatus;
  const recordingCallback = useRef(onRecordingChange);
  recordingCallback.current = onRecordingChange;
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState<CameraPlaybackStatus>("connecting");
  const [message, setMessage] = useState("Waiting for the YouTube player…");
  const [state, setState] = useState<number | null>(null);
  const [playerTime, setPlayerTime] = useState<number | null>(null);
  const [observed, setObserved] = useState(false);
  const [liveConfirmed, setLiveConfirmed] = useState(false);
  const info = useRef<PlayerInfo>({});
  const attemptAt = useRef(Date.now());
  const providerError = useRef(false);
  const stalled = useRef(false);
  const advancedWhilePlaying = useRef(false);
  const source = id
    ? `https://www.youtube.com/watch?v=${id}`
    : channel
      ? `https://www.youtube.com/channel/${channel}/live`
      : "";
  const embed = target
    ? `https://www.youtube-nocookie.com/embed/${id || "live_stream"}?${new URLSearchParams(
        {
          autoplay: "1",
          mute: "1",
          playsinline: "1",
          rel: "0",
          enablejsapi: "1",
          origin: window.location.origin,
          widgetid: "1",
          ...(!id && channel ? { channel } : {}),
        },
      )}`
    : "";

  function command(func: string, args: unknown[] = []) {
    iframe.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func, args, id: camera.id }),
      "https://www.youtube-nocookie.com",
    );
  }
  function listen() {
    iframe.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "listening", id: camera.id, channel: "widget" }),
      "https://www.youtube-nocookie.com",
    );
  }

  useEffect(() => {
    recordingCallback.current?.(false);
    return () => recordingCallback.current?.(false);
  }, []);
  useEffect(() => {
    statusCallback.current?.(status);
  }, [status]);
  useEffect(() => {
    setStatus(target ? "connecting" : "unavailable");
    setMessage(
      target
        ? "Waiting for the YouTube player…"
        : "Invalid YouTube video or channel identifier.",
    );
    setState(null);
    setPlayerTime(null);
    setObserved(false);
    setLiveConfirmed(false);
    info.current = {};
    attemptAt.current = Date.now();
    providerError.current = false;
    stalled.current = false;
    if (!target) return;
    let ready = false;
    let stopped = false;
    let lastProgressAt = Date.now();
    let lastPlayerTime: number | null = null;
    let resumePlayback = false;
    advancedWhilePlaying.current = false;
    let videoIdentity: string | undefined;
    let lastPublished = -1;
    // The official iframe accepts a listening handshake before onReady.
    // Calling its commands while the player API is booting throws inside
    // the provider, and re-sending listening from onReady can form a loop.
    function subscribe() {
      for (const name of [
        "onStateChange",
        "onError",
        "onAutoplayBlocked",
      ])
        command("addEventListener", [name]);
    }
    function playback(next: number) {
      if (!Number.isFinite(next)) return;
      setObserved(true);
      setState(next);
      info.current.playerState = next;
      // A pause, buffering event, stall or denial ends this period of
      // playback. A new PLAYING event alone cannot reuse its old progress.
      if (next !== 1) advancedWhilePlaying.current = false;
      if (providerError.current || stalled.current) return;
      if (next === 1) {
        const isLive = info.current.videoData?.isLive;
        // A once-live ID may later become a recording. Current player metadata,
        // rather than the catalogue's original description, decides this label.
        const actualLive = isLive === true;
        if (!advancedWhilePlaying.current) {
          setStatus("connecting");
          setMessage("Waiting for playback to advance…");
          return;
        }
        setLiveConfirmed(actualLive);
        setStatus(actualLive ? "live" : "video");
        setMessage(
          actualLive
            ? "Live webcam playing through YouTube. Provider latency varies."
            : "YouTube video is playing. Live status is not confirmed.",
        );
      } else if (next === 2) {
        setStatus("paused");
        setMessage("Paused. Use the player controls to resume.");
      } else if (next === 3) {
        setStatus("connecting");
        setMessage("Buffering the YouTube stream…");
      } else if (next === 0) {
        setStatus("unavailable");
        setLiveConfirmed(false);
        setMessage(
          "This broadcast has ended. Open YouTube to check the operator’s current stream.",
        );
      } else {
        setStatus("connecting");
        setMessage("Press play if the browser has blocked autoplay.");
      }
    }
    function receive(event: MessageEvent) {
      if (
        stopped ||
        !TRUSTED_ORIGINS.has(event.origin) ||
        event.source !== iframe.current?.contentWindow
      )
        return;
      let data: Record<string, unknown>;
      try {
        data =
          typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (!data || typeof data !== "object") return;
      if (data.event === "onReady") {
        if (ready) return;
        ready = true;
        setObserved(true);
        subscribe();
        command("mute");
        if (!document.hidden) command("playVideo");
        else resumePlayback = true;
        if (!providerError.current && !stalled.current)
          setMessage("Starting the embedded YouTube stream…");
      } else if (data.event === "onStateChange") {
        if (info.current.playerState === 2 && data.info === 1)
          lastProgressAt = Date.now();
        playback(Number(data.info));
      } else if (
        ["infoDelivery", "initialDelivery"].includes(String(data.event))
      ) {
        const next = data.info as PlayerInfo | undefined;
        if (!next || typeof next !== "object") return;
        const identity = next.videoData?.video_id;
        if (identity && videoIdentity && identity !== videoIdentity) {
          // A channel URL may start a different broadcast in the same iframe.
          lastPlayerTime = null;
          lastPublished = -1;
          setPlayerTime(null);
          advancedWhilePlaying.current = false;
        }
        if (identity) videoIdentity = identity;
        if (info.current.playerState === 2 && next.playerState === 1)
          lastProgressAt = Date.now();
        info.current = { ...info.current, ...next };
        let advanced = false;
        if (
          typeof next.currentTime === "number" &&
          Number.isFinite(next.currentTime)
        ) {
          if (Math.floor(next.currentTime) !== lastPublished) {
            lastPublished = Math.floor(next.currentTime);
            setPlayerTime(next.currentTime);
          }
          advanced = info.current.playerState === 1 &&
            lastPlayerTime !== null && next.currentTime > lastPlayerTime;
          if (lastPlayerTime === null || advanced) lastProgressAt = Date.now();
          if (advanced) {
            providerError.current = false;
            stalled.current = false;
            advancedWhilePlaying.current = true;
          }
          lastPlayerTime = next.currentTime;
        }
        if (typeof next.playerState === "number") playback(next.playerState);
        else if ((next.videoData || advanced) && info.current.playerState === 1)
          playback(1);
      } else if (data.event === "onAutoplayBlocked") {
        setObserved(true);
        advancedWhilePlaying.current = false;
        info.current.playerState = 2;
        if (!providerError.current && !stalled.current) {
          setStatus("paused");
          setMessage("Autoplay was blocked. Press play in the YouTube player.");
        }
      } else if (data.event === "onError") {
        const code = Number(data.info);
        providerError.current = true;
        advancedWhilePlaying.current = false;
        info.current.playerState = undefined;
        setObserved(true);
        setStatus("unavailable");
        setLiveConfirmed(false);
        setMessage(
          [101, 150].includes(code)
            ? "YouTube did not allow this stream to play here, or it is no longer available. Watch it on YouTube."
            : code === 100
              ? "This stream is no longer available or is private. Check the operator on YouTube."
              : code === 153
                ? "YouTube could not verify this embed. Open the stream on YouTube."
                : "YouTube could not play this stream. Try its official source or another live camera.",
        );
      }
    }
    function visibilityChanged() {
      if (document.hidden) {
        if (info.current.playerState === 1) {
          resumePlayback = true;
          advancedWhilePlaying.current = false;
          command("pauseVideo");
        }
      } else {
        lastProgressAt = Date.now();
        if (resumePlayback && !providerError.current) command("playVideo");
        resumePlayback = false;
      }
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("message", receive);
    listen();
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      if (!ready && !stalled.current && !providerError.current) listen();
      if (
        !providerError.current &&
        info.current.playerState !== 2 &&
        info.current.playerState !== 0 && !stalled.current &&
        Date.now() - Math.max(lastProgressAt, attemptAt.current) > 20000
      ) {
        stalled.current = true;
        const wasPlaying = advancedWhilePlaying.current;
        advancedWhilePlaying.current = false;
        setStatus("unavailable");
        setLiveConfirmed(false);
        setMessage(
          wasPlaying
            ? "YouTube playback stopped advancing. Open the official stream or reconnect."
            : "The YouTube video has not started on this connection. Your network or the provider may block playback. Open the official stream or reconnect.",
        );
      }
    }, 1000);
    return () => {
      stopped = true;
      if (ready) command("pauseVideo");
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("message", receive);
      window.clearInterval(timer);
    };
  }, [id, channel, retry, camera.id]);

  const label =
    status === "live"
      ? "Live YouTube"
      : status === "video"
        ? "Playing YouTube"
        : status === "paused"
          ? "Paused"
          : status === "unavailable"
            ? "Stream unavailable"
            : "Connecting to YouTube";
  return (
    <div
      className={`tw-camera-player tw-youtube-player ${compact ? "compact" : ""}`}
      data-camera-id={camera.id}
      data-youtube-state={state ?? "unknown"}
      data-youtube-time={playerTime ?? "unknown"}
      data-youtube-observed={String(observed)}
      data-live-confirmed={String(liveConfirmed && status === "live")}
    >
      <div className="tw-camera-playback-heading">
        <span className={`tw-camera-playback-status ${status}`} role="status">
          <i />
          {label}
        </span>
        <span>YOUTUBE PLAYER</span>
      </div>
      <div className="tw-camera-picture">
        {embed ? (
          <iframe
            key={`${target}-${retry}`}
            ref={iframe}
            src={embed}
            title={`${camera.title} YouTube player`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={listen}
            onError={() => {
              providerError.current = true;
              advancedWhilePlaying.current = false;
              info.current.playerState = undefined;
              setStatus("unavailable");
              setMessage(
                "The embedded YouTube player could not load. Open the official stream or try another camera.",
              );
            }}
          />
        ) : (
          <div className="tw-camera-source">
            No valid YouTube video was supplied.
          </div>
        )}
      </div>
      <div className="tw-camera-freshness">
        <span aria-live="polite">{message}</span>
        <small>
          YouTube controls playback and ads. Live status requires an advancing
          video and confirmation from the player.
        </small>
        {source && (
          <a
            className="tw-camera-provenance"
            href={source}
            target="_blank"
            rel="noreferrer"
          >
            {camera.source} · Open YouTube <ExternalLink size={10} />
          </a>
        )}
      </div>
      <div className="tw-camera-controls tw-youtube-controls">
        <div className="tw-camera-record-actions">
          <button
            disabled={!target}
            onClick={() => {
              attemptAt.current = Date.now();
              providerError.current = false;
              stalled.current = false;
              advancedWhilePlaying.current = false;
              info.current.playerState = undefined;
              setStatus("connecting");
              setMessage("Starting the embedded YouTube stream…");
              command("mute");
              command("playVideo");
            }}
          >
            <Play size={12} /> Play stream
          </button>
          <button
            disabled={!target}
            onClick={() => setRetry((value) => value + 1)}
          >
            <RefreshCw size={12} /> Reconnect
          </button>
        </div>
        {!compact && (
          <p>
            YouTube streams play in the official embedded player. Local clip
            recording is unavailable for these sources.
          </p>
        )}
      </div>
    </div>
  );
}
