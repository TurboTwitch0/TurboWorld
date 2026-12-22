import { useEffect, useRef, useState, type RefObject } from "react";
import { download } from "./download";
import { prepareRecordingBlob } from "./webmRecording.js";
import type { ImmersiveGlobeHandle } from "./ImmersiveGlobe";

type Session = { recorder: MediaRecorder; release: () => void };

/** Read the WebGL frame synchronously after Cesium renders. Copy to a fixed
 * size so zoom, adaptive quality changes and rotation don't restart encoders.
 * No WebGL readbacks or timers are installed until the user presses Record. */
export function useGlobeRecording(
  globe: RefObject<ImmersiveGlobeHandle | null>,
  attribution: string,
) {
  const session = useRef<Session | null>(null);
  const [state, setState] = useState<"idle" | "recording" | "finishing">("idle");
  const [notice, setNotice] = useState("");
  const supported = typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function";
  const credits = useRef(attribution);
  credits.current = attribution;

  function stop() {
    const active = session.current;
    if (!active || active.recorder.state === "inactive") return;
    setState("finishing");
    active.recorder.stop();
  }

  useEffect(() => {
    if (state === "idle") return;
    function hidden() {
      if (document.hidden) stop();
    }
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", warn);
    };
  }, [state]);
  useEffect(() => () => {
    const active = session.current;
    session.current = null;
    if (!active) return;
    if (active.recorder.state !== "inactive") active.recorder.stop();
    active.release();
  }, []);

  function start() {
    if (session.current || !globe.current || !supported) return;
    let detach: (() => void) | undefined;
    let stream: MediaStream | undefined;
    const release = () => {
      detach?.();
      detach = undefined;
      stream?.getTracks().forEach(track => track.stop());
      stream = undefined;
    };
    try {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error();
      const scale = Math.min(2, 1920 / Math.max(innerWidth, innerHeight), 1080 / Math.min(innerWidth, innerHeight));
      const width = canvas.width = Math.floor(innerWidth * scale / 2) * 2;
      const height = canvas.height = Math.floor(innerHeight * scale / 2) * 2;
      stream = canvas.captureStream(24);
      if (!stream.getVideoTracks().length) throw new Error();
      const mimeType = ["video/webm;codecs=vp8", "video/mp4", "video/webm"]
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, { ...(mimeType && { mimeType }), videoBitsPerSecond: 5_000_000 });
      const chunks: Blob[] = [];
      let rendered = 0, bytes = 0, last = -Infinity, failed = false;
      const draw = (source: HTMLCanvasElement) => {
        const now = performance.now();
        if (now - last < 1000 / 24 || !source.width || !source.height) return;
        last = now;
        const ratio = Math.min(width / source.width, height / source.height);
        const w = source.width * ratio, h = source.height * ratio;
        context.fillStyle = "#020a13";
        context.fillRect(0, 0, width, height);
        context.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
        const fontSize = Math.max(13, Math.round(Math.min(width, height) / 54));
        context.font = fontSize + "px sans-serif";
        context.fillStyle = "#020a13db";
        context.fillRect(0, height - 2 * fontSize, width, 2 * fontSize);
        context.fillStyle = "#ecf8ff";
        context.fillText("TurboWorld · Cesium · " + credits.current, 12, height - 0.7 * fontSize, width - 24);
        rendered++;
      };
      recorder.ondataavailable = event => {
        if (!event.data.size) return;
        chunks.push(event.data);
        bytes += event.data.size;
        // Finish and save before lengthy recordings can exhaust mobile RAM.
        if (bytes >= 200 * 1024 * 1024) stop();
      };
      recorder.onerror = () => {
        failed = true;
        if (session.current?.recorder === recorder) {
          session.current = null;
          setState("idle");
          setNotice("The browser stopped recording. Try Speed quality or a shorter clip.");
        }
        release();
      };
      recorder.onstop = async () => {
        release();
        if (session.current?.recorder !== recorder || failed) return;
        setState("finishing");
        setNotice("Capture stopped. Keep this tab open until the download starts.");
        try {
          if (rendered < 2 || !bytes) {
            setNotice("Too few globe frames arrived to save a clip. Allow the view to load and retry.");
            return;
          }
          const type = chunks[0].type || recorder.mimeType || "video/webm";
          const suffix = type.includes("mp4") ? "mp4" : "webm";
          const name = "turboworld-globe-" + Date.now() + "." + suffix;
          const raw = new Blob(chunks, { type });
          const blob = await prepareRecordingBlob(raw, { opaqueSource: true });
          download(name, blob, type);
          if (session.current?.recorder === recorder) setNotice("Globe clip saved to downloads.");
        } catch {
          if (session.current?.recorder === recorder) setNotice("Could not save the globe clip. Check available storage and try again.");
        } finally {
          if (session.current?.recorder === recorder) {
            session.current = null;
            setState("idle");
          }
        }
      };
      detach = globe.current.subscribeFrames(draw);
      if (!detach) throw new Error();
      recorder.start(1000);
      session.current = { recorder, release };
      setState("recording");
      setNotice("Recording the globe locally. The clip saves when you stop, leave this tab, or reach 200 MB.");
    } catch {
      release();
      setNotice("This browser could not start globe recording. Try a supported video browser and allow the scene to finish loading.");
    }
  }
  return { supported, state, notice, start, stop };
}
