import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { Check, Sun } from "lucide-react";
import "./screen-awake.css";

const labels = {
  off: "Off",
  starting: "Requesting…",
  active: "On",
  away: "Paused",
  denied: "Blocked",
  released: "Released",
  unsupported: "Unavailable",
};
type Mode = keyof typeof labels;
const Screen = createContext<{ mode: Mode; toggle: () => void } | null>(null);

// The request belongs to this tab, not to a particular open settings panel.
// Never persist it or keep retrying after the user or device releases it.
function screenSession(report: (status: Mode) => void) {
  let mode: Mode = "off";
  let generation = 0;
  let lock: WakeLockSentinel | undefined;
  function change(next: Mode) {
    mode = next;
    report(mode);
  }
  function release() {
    generation++;
    const current = lock;
    lock = undefined;
    if (current && !current.released) void current.release().catch(() => {});
  }
  async function acquire() {
    if (document.hidden) return change("away");
    const request = ++generation;
    change("starting");
    try {
      const granted = await navigator.wakeLock.request("screen");
      if (request !== generation || document.hidden) {
        if (request === generation) change("away");
        if (!granted.released) void granted.release().catch(() => {});
        return;
      }
      if (granted.released) return change("released");
      lock = granted;
      lock.addEventListener("release", () => {
        if (lock !== granted) return;
        lock = undefined;
        change(document.hidden ? "away" : "released");
      }, { once: true });
      change("active");
    } catch {
      if (request === generation) change(document.hidden ? "away" : "denied");
    }
  }
  function suspend() {
    if (mode !== "active" && mode !== "starting") return;
    release();
    change("away");
  }
  function visibility() {
    if (document.hidden) suspend();
    else if (mode === "away") void acquire();
  }
  function toggle() {
    if (mode === "active" || mode === "starting" || mode === "away") {
      release();
      change("off");
    } else void acquire();
  }
  return { toggle, visibility, suspend, release };
}

export function ScreenSession({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>(() =>
    typeof navigator.wakeLock?.request === "function" ? "off" : "unsupported");
  const [session] = useState(() => screenSession(setMode));
  useEffect(() => {
    document.addEventListener("visibilitychange", session.visibility);
    window.addEventListener("pagehide", session.suspend);
    window.addEventListener("pageshow", session.visibility);
    return () => {
      document.removeEventListener("visibilitychange", session.visibility);
      window.removeEventListener("pagehide", session.suspend);
      window.removeEventListener("pageshow", session.visibility);
      session.release();
    };
  }, [session]);
  return <Screen.Provider value={{mode, toggle: session.toggle}}>{children}</Screen.Provider>;
}

export default function ScreenAwake() {
  const description = useId();
  const state = useContext(Screen);
  if (!state) return null;
  const { mode, toggle } = state;
  return <section className="screen-awake">
    <button type="button" aria-describedby={description}
      aria-pressed={mode === "active"} disabled={mode === "unsupported"} onClick={toggle}>
      <Sun size={17} aria-hidden />
      <span>Keep screen awake</span>
      {mode === "active" && <Check className="awake-check" size={17} aria-hidden />}
    </button>
    <p role="status" id={description}>
      <strong>{labels[mode]}{mode === "starting" ? "" : "."}</strong>{" "}
      {mode === "unsupported" ? "This browser can’t keep your screen on here."
        : mode === "denied" ? "Your browser or power settings blocked the request. Tap to try again."
        : mode === "released" ? "Your device let the screen sleep. Tap to request again."
        : mode === "starting" ? "Waiting for your device. Tap to cancel."
        : mode === "away" ? "Paused while this tab is hidden."
        : "Only while this tab is visible. Uses more battery and resets on reload."}
    </p>
  </section>;
}
