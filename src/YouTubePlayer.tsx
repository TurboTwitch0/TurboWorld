import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isOnline, useOnline } from "./useOnline";
import { ExternalLink, Play, RefreshCw, Square } from "lucide-react";
import type { Camera } from "./types";
import type { CameraPlaybackStatus } from "./CameraPlayer";
import { nearbyDirect } from "./directCameras";
import "./youtube-player.css";

type StopPlayer = () => void;
const YouTubePeers = createContext<{
  join: (stop: StopPlayer) => () => void;
  stopOthers?: (keep: StopPlayer) => void;
} | null>(null);

// Only mounted, requested YouTube frames in the same wall participate.
// Native streams, recordings and the user's saved camera list stay intact.
export function YouTubeWall({children}: {children: ReactNode}) {
  const [members, setMembers] = useState<StopPlayer[]>([]);
  const join = useCallback((stop: StopPlayer) => {
    setMembers(previous => [...previous, stop]);
    return () => setMembers(previous => previous.filter(member => member !== stop));
  }, []);
  const group = useMemo(() => ({
    join,
    stopOthers: members.length > 1 ? (keep: StopPlayer) => {
      for (const stop of members) if (stop !== keep) stop();
    } : undefined,
  }), [join, members]);
  return <YouTubePeers.Provider value={group}>{children}</YouTubePeers.Provider>;
}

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
  videoData?: { isLive?: boolean; isPlayable?: boolean; video_id?: string };
};

// Report only a short failure category or the provider's numeric code.
// Never copy player messages, embed URLs or tokens into device diagnostics.
export type YouTubeIssue = number | "invalid" | "ended" | "embed" | "no response" | "no progress" | "stalled" | "player error";

/** The official privacy-enhanced iframe keeps YouTube playback/ads/controls intact.
 * Status comes from that iframe's API events, never its HTML load event.
 */
export default function YouTubePlayer({
  camera,
  compact = false,
  onStatus,
  onRecordingChange,
  onSelectAlternative,
  occupied,
  startButtonRef,
}: {
  camera: Camera;
  compact?: boolean;
  onStatus?: (status: CameraPlaybackStatus, issue?: YouTubeIssue) => void;
  onRecordingChange?: (recording: boolean) => void;
  onSelectAlternative?: (camera: Camera) => void;
  occupied?: ReadonlySet<string>;
  startButtonRef?: (button: HTMLButtonElement | null) => void;
}) {
  const id =
    youtubeVideoId(camera.details?.youtubeVideoId) ||
    youtubeVideoId(camera.details?.streamUrl);
  const channel =
    youtubeChannelId(camera.details?.youtubeChannelId) ||
    youtubeChannelId(camera.details?.streamUrl);
  const target = id || channel;
  // A saved wall can contain 16 embeds. Only contact YouTube for the tiles
  // the viewer starts. Never mount a player smaller than YouTube permits.
  const host = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  const [requested, setRequested] = useState<string | null>(null);
  const enabled = !!target && fits && (!compact || requested === target);
  const peers = useContext(YouTubePeers);
  const join = peers?.join;
  const stop = useCallback(() => setRequested(null), []);
  useEffect(() => {
    if (compact && enabled && join) return join(stop);
  }, [compact, enabled, join, stop]);
  const iframe = useRef<HTMLIFrameElement>(null);
  const requestPlay = useRef<(() => void) | null>(null);
  const statusCallback = useRef(onStatus);
  statusCallback.current = onStatus;
  const recordingCallback = useRef(onRecordingChange);
  recordingCallback.current = onRecordingChange;
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState<CameraPlaybackStatus>("idle");
  const [issue, setIssue] = useState<YouTubeIssue>();
  const online = useOnline();
  const shownStatus = online || !enabled ? status : "offline";
  const [message, setMessage] = useState("Waiting for the YouTube player…");
  const [state, setState] = useState<number | null>(null);
  const [playerTime, setPlayerTime] = useState<number | null>(null);
  const [observed, setObserved] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [liveConfirmed, setLiveConfirmed] = useState(false);
  const info = useRef<PlayerInfo>({});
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
          autoplay: "0",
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
    const node = host.current!;
    const resize = new ResizeObserver(([entry]) => setFits(entry.contentRect.width >= 200));
    resize.observe(node);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    recordingCallback.current?.(false);
    return () => recordingCallback.current?.(false);
  }, []);
  useEffect(() => {
    statusCallback.current?.(shownStatus, shownStatus === "unavailable" ? issue : undefined);
  }, [shownStatus, issue]);
  useEffect(() => {
    setStatus(!target ? "unavailable" : enabled ? "connecting" : "idle");
    setIssue(target ? undefined : "invalid");
    setMessage(
      target
        ? "Waiting for the YouTube player…"
        : "Invalid YouTube video or channel identifier.",
    );
    setState(null);
    setPlayerTime(null);
    setObserved(false);
    setAttempted(false);
    setLiveConfirmed(false);
    info.current = {};
    providerError.current = false;
    stalled.current = false;
    if (!enabled) return;
    let ready = false;
    let stopped = false;
    let lastProgressAt = Date.now();
    let lastPlayerTime: number | null = null;
    let inView = false;
    let playPending = true;
    advancedWhilePlaying.current = false;
    let videoIdentity: string | undefined;
    let lastPublished = -1;
    // One attempt for the individual camera, or an explicit wall click.
    // A later scroll or visibility change must never restart a paused player.
    function startIfVisible() {
      if (!playPending || !ready || !inView || document.hidden || !isOnline() ||
          providerError.current || stalled.current) return;
      playPending = false;
      lastProgressAt = Date.now();
      setMessage("Starting the embedded YouTube stream…");
      command("mute");
      command("playVideo");
      setAttempted(true);
    }
    const visibility = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio > 0.5;
      if (!stopped) startIfVisible();
    }, { threshold: [0, 0.5, 0.51, 1] });
    visibility.observe(iframe.current!);
    requestPlay.current = () => {
      lastProgressAt = Date.now();
      lastPlayerTime = null;
      providerError.current = false;
      stalled.current = false;
      advancedWhilePlaying.current = false;
      info.current.playerState = undefined;
      playPending = true;
      setStatus("connecting");
      setIssue(undefined);
      setMessage("Waiting for the YouTube player…");
      iframe.current?.scrollIntoView({ block: "nearest" });
      startIfVisible();
    };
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
      // The provider can send in-flight PLAYING data after our pause
      // command. Don't count a hidden stream or restart it on tab return.
      if (document.hidden && (next === 1 || next === 3)) {
        command("pauseVideo");
        lastPlayerTime = null;
        next = 2;
      }
      setObserved(true);
      setState(next);
      info.current.playerState = next;
      if (next === 1 || next === 2 || next === 0) playPending = false;
      // A pause, buffering event, stall or denial ends this period of
      // playback. A new PLAYING event alone cannot reuse its old progress.
      if (next !== 1) advancedWhilePlaying.current = false;
      if (providerError.current || stalled.current) return;
      if (next === 1) {
        const isLive = info.current.videoData?.isLive;
        // A once-live ID may later become a recording. Current player metadata,
        // rather than the catalogue's original description, decides this label.
        const actualLive = isLive === true && info.current.videoData?.isPlayable !== false;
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
        setIssue("ended");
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
        !isOnline() ||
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
        startIfVisible();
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
        let jumped = false;
        if (
          !document.hidden &&
          typeof next.currentTime === "number" &&
          Number.isFinite(next.currentTime) && next.currentTime >= 0
        ) {
          if (Math.floor(next.currentTime) !== lastPublished) {
            lastPublished = Math.floor(next.currentTime);
            setPlayerTime(next.currentTime);
          }
          // Seeking to the live edge and restarting at zero are not
          // evidence of playback. Allow 2x speed and delayed messages,
          // then require a new pair of comparable clock readings.
          const delta = lastPlayerTime === null ? 0 : next.currentTime - lastPlayerTime;
          const elapsed = Math.max(0, Date.now() - lastProgressAt) / 1000;
          jumped = delta < 0 || delta > Math.min(10, 2 + elapsed * 2);
          if (jumped) {
            advancedWhilePlaying.current = false;
            setLiveConfirmed(false);
          }
          advanced = info.current.playerState === 1 && !jumped && delta > 0;
          if (lastPlayerTime === null || advanced) lastProgressAt = Date.now();
          if (advanced) {
            providerError.current = false;
            stalled.current = false;
            advancedWhilePlaying.current = true;
          }
          lastPlayerTime = next.currentTime;
        }
        if (typeof next.playerState === "number") playback(next.playerState);
        else if ((next.videoData || advanced || jumped) && info.current.playerState === 1)
          playback(1);
      } else if (data.event === "onAutoplayBlocked") {
        playPending = false;
        setObserved(true);
        advancedWhilePlaying.current = false;
        info.current.playerState = 2;
        if (!providerError.current && !stalled.current) {
          setStatus("paused");
          setMessage("Autoplay was blocked. Press play in the YouTube player.");
        }
      } else if (data.event === "onError") {
        const code = Number(data.info);
        setIssue(Number.isInteger(code) && code > 0 && code < 1000 ? code : "player error");
        providerError.current = true;
        playPending = false;
        lastPlayerTime = null;
        advancedWhilePlaying.current = false;
        info.current = {};
        setObserved(true);
        setStatus("unavailable");
        setLiveConfirmed(false);
        setMessage(
          [101, 150].includes(code)
            ? "YouTube did not allow this stream to play here, or it is no longer available. Watch it on YouTube."
            : code === 100
              ? "This stream is no longer available or is private. Check the operator on YouTube."
              : code === 5
                ? "The YouTube player could not start video. Try stopping other streams, then reconnect."
              : code === 153
                ? "YouTube could not verify this embed. Open the stream on YouTube."
                : "YouTube could not play this stream. Try its official source or another live camera.",
        );
      }
    }
    function visibilityChanged() {
      if (!isOnline()) {
        advancedWhilePlaying.current = false;
        lastPlayerTime = null;
        setLiveConfirmed(false);
        if (info.current.playerState === 1 || info.current.playerState === 3) playback(3);
      } else if (document.hidden) {
        lastPlayerTime = null;
        if (info.current.playerState === 1 || info.current.playerState === 3) {
          advancedWhilePlaying.current = false;
          if (!providerError.current && !stalled.current) playback(2);
          command("pauseVideo");
        }
      } else {
        lastProgressAt = Date.now();
        startIfVisible();
      }
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("offline", visibilityChanged);
    window.addEventListener("online", visibilityChanged);
    window.addEventListener("message", receive);
    listen();
    const timer = window.setInterval(() => {
      if (document.hidden || !isOnline()) return;
      if (!ready && !stalled.current && !providerError.current) listen();
      if (
        !providerError.current &&
        !(ready && playPending && !inView) &&
        info.current.playerState !== 2 &&
        info.current.playerState !== 0 && !stalled.current &&
        Date.now() - lastProgressAt > 20000
      ) {
        stalled.current = true;
        const wasPlaying = advancedWhilePlaying.current;
        advancedWhilePlaying.current = false;
        setStatus("unavailable");
        setIssue(wasPlaying ? "stalled" : ready ? "no progress" : "no response");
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
      visibility.disconnect();
      requestPlay.current = null;
      if (ready) command("pauseVideo");
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("offline", visibilityChanged);
      window.removeEventListener("online", visibilityChanged);
      window.removeEventListener("message", receive);
      window.clearInterval(timer);
    };
  }, [id, channel, retry, camera.id, enabled]);

  if (target && !enabled)
    return (
      <div ref={host} className="tw-camera-player tw-youtube-player tw-youtube-idle"
        data-camera-id={camera.id} data-live-confirmed="false">
        {fits ? (
          <button ref={startButtonRef} className="tw-youtube-start" onClick={() => setRequested(target)}>
            <Play size={17} /> Play stream
          </button>
        ) : <span>Expand this panel to play here.</span>}
        <a href={source} target="_blank" rel="noreferrer">
          Open YouTube <ExternalLink size={14} />
        </a>
      </div>
    );

  const alternatives = status === "unavailable" && online && onSelectAlternative
    ? nearbyDirect(camera, occupied) : [];
  const label =
    !online ? "Offline" : status === "live"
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
      ref={host}
      className={`tw-camera-player tw-youtube-player ${compact ? "compact" : ""}`}
      data-camera-id={camera.id}
      data-youtube-state={state ?? "unknown"}
      data-youtube-time={playerTime ?? "unknown"}
      data-youtube-observed={String(observed)}
      data-youtube-attempted={String(attempted)}
      data-live-confirmed={String(liveConfirmed && shownStatus === "live")}
    >
      <div className="tw-camera-playback-heading">
        <span className={`tw-camera-playback-status ${shownStatus}`} role="status">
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
              setIssue("embed");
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
        <span aria-live="polite">{online ? message : "Waiting for a connection."}</span>
        {source && (
          <a
            className="tw-camera-provenance"
            href={source}
            target="_blank"
            rel="noreferrer"
          >
            Open YouTube <ExternalLink size={14} />
          </a>
        )}
      </div>
      {alternatives.length > 0 && onSelectAlternative && (
        <details className="tw-youtube-other">
          <summary>Try cameras at other locations</summary>
          {compact && <p>Change just this tile. Your saved wall stays the same.</p>}
          {alternatives.map(({ camera: other, distance }) =>
            <button type="button" key={other.id} onClick={() => onSelectAlternative(other)}>
              <span>{other.title}</span>
              <small>{Math.round(distance).toLocaleString()} km away · Direct stream</small>
            </button>,
          )}
        </details>
      )}
      <div className="tw-camera-controls tw-youtube-controls">
        <div className="tw-camera-record-actions">
          <button
            disabled={!target}
            onClick={() => requestPlay.current?.()}
          >
            <Play size={12} /> Play stream
          </button>
          <button
            disabled={!target}
            onClick={() => setRetry((value) => value + 1)}
          >
            <RefreshCw size={12} /> Reconnect
          </button>
          {compact && <button onClick={stop}>
            <Square size={12} /> Stop
          </button>}
          {compact && online && status === "unavailable" && peers?.stopOthers && (
            <button type="button" className="tw-youtube-alone"
              title="Keep your saved wall and retry this stream with the other YouTube players closed"
              onClick={() => {
                peers.stopOthers?.(stop);
                setRetry(value => value + 1);
                requestAnimationFrame(() => iframe.current?.focus({preventScroll:true}));
              }}>
              Stop other YouTube players and retry
            </button>
          )}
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
