import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Globe2, RefreshCw } from "lucide-react";
import { isOnline, useOnline } from "./useOnline";

type Board = typeof import("./atlasTools");

// WebKit can keep a failed modulepreload response across location.reload().
// Remember only our own compiled assets, never a provider or user URL.
const interruptedAssets = new Set<string>();
const retryKey = "turboworld.interruptedModules";
const optionalAsset = /^\/assets\/(?:publicCameraDirectory|featuredCameras|catalog|WallPlayers|CameraPlayer|webmRecording|YouTubePlayer|[Ee]xtensions)-[\w-]{8,32}\.(?:js|css)$/;
type Feature = "tools" | "players" | "directory" | "publicCameras";

function interruptedModules(): string[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(retryKey) || "[]");
    return Array.isArray(value)
      ? value.filter(path => typeof path === "string" && optionalAsset.test(path)).slice(-8)
      : [];
  } catch { return []; }
}

window.addEventListener("error", event => {
  const target = event.target;
  if (!(target instanceof HTMLLinkElement) ||
      !["modulepreload", "preload", "stylesheet"].includes(target.rel)) return;
  const file = new URL(target.href, document.baseURI);
  if (file.origin === location.origin && /^\/assets\/[\w.-]+\.(js|css)$/.test(file.pathname)) {
    interruptedAssets.add(file.href);
    if (optionalAsset.test(file.pathname)) {
      try {
        const paths = new Set([...interruptedModules(), file.pathname]);
        sessionStorage.setItem(retryKey, JSON.stringify([...paths].slice(-8)));
      } catch { /* A blocked session store must never block playback. */ }
    }
  }
}, true);

async function revalidate(url: string, signal: AbortSignal) {
  const response = await fetch(url, { cache: "reload", signal, mode: "same-origin" });
  if (!response.ok) return false;
  await response.arrayBuffer();
  return true;
}

// Retry a failed asset on demand, even after saving work and reloading.
// Opening the notebook must not fetch interrupted media downloads.
async function revalidateFeature(feature: Feature, request: AbortController) {
  const paths = interruptedModules().filter(path => {
    const publicIndex = path.startsWith("/assets/publicCameraDirectory-");
    if (publicIndex || feature === "publicCameras") return publicIndex && feature === "publicCameras";
    if (/^\/assets\/(featuredCameras|catalog)-/.test(path)) return true;
    if (feature === "directory") return false;
    if (path.startsWith("/assets/extensions-")) return true; // Shared styles and helpers.
    return path.startsWith("/assets/Extensions-") === (feature === "tools");
  });
  if (!paths.length || !isOnline()) return;
  const timer = window.setTimeout(() => request.abort(), 4000);
  try {
    await Promise.allSettled(paths.map(async path => {
      if (!await revalidate(path, request.signal)) return;
      const remaining = interruptedModules().filter(item => item !== path);
      if (remaining.length) sessionStorage.setItem(retryKey, JSON.stringify(remaining));
      else sessionStorage.removeItem(retryKey);
    }));
  } finally {
    window.clearTimeout(timer);
  }
}

// An interrupted optional import must not unmount a map or an active recorder.
// Keep load at module scope so a feed update cannot restart the download.
export function useOptionalModule<T>(load: () => Promise<T>, needed: boolean, feature: Feature) {
  const online = useOnline();
  const [module, setModule] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needed || module) return;
    let active = true;
    const request = new AbortController();
    setFailed(false);
    const timeout = window.setTimeout(() => setFailed(true), 20_000);
    async function open() {
      try {
        await revalidateFeature(feature, request);
        if (!active) return;
        const result = await load();
        if (active) setModule(() => result);
      } catch {
        if (active) setFailed(true);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void open();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      request.abort();
    };
  }, [feature, load, needed, module, online, attempt]);
  return { module, failed, online, retry: () => setAttempt(value => value + 1), retried: attempt > 0 };
}

type Opening = Omit<ReturnType<typeof useOptionalModule>, "module"> & { onDismiss: () => void };

export function OpeningTools({ failed, online, retried, retry, onDismiss }: Opening) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-label="Opening workspace tools" className="lazy-dialog-loader" onCancel={onDismiss}>
      {failed ? <div className="tool-load-error" role="alert">
        <strong>Workspace tools could not load</strong>
        <p>{!online ? "Waiting for a connection." : retried
          ? "Save your work and reload the page if the problem continues."
          : "Check your connection or return to the map."}</p>
      </div> : <div role="status"><span className="spinner" /> Opening workspace tools…</div>}
      <div>
        <button type="button" onClick={onDismiss}>Return to map</button>
        {failed && <button type="button" disabled={!online} onClick={retry}>Retry tools</button>}
      </div>
    </dialog>
  );
}

export function useAtlasTools(active: boolean) {
  const [board, setBoard] = useState<Board>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active || board) return;
    let disposed = false;
    setFailed(false);
    const timer = window.setTimeout(() => setFailed(true), 30_000);
    // Start the renderer and controls together. React.lazy consumes the
    // same module when the map is mounted, including a real load failure.
    void import("./WorldMap").catch(() => {});
    void import("./atlasTools").then(modules => {
      if (!disposed) setBoard(modules);
    }).catch(error => {
      if (disposed) return;
      console.error("Atlas tools failed to load", error);
      setFailed(true);
    }).finally(() => clearTimeout(timer));
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [active, board]);
  return { board, failed };
}

type Recovery = {
  view: "3D globe" | "Atlas";
  switchView: () => void;
};

export function WorkspaceRecovery({ view, switchView }: Recovery) {
  const reload = useRef<AbortController | null>(null);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => () => {
    reload.current?.abort();
    reload.current = null;
  }, []);
  async function reloadPage() {
    if (reload.current) return;
    const request = new AbortController();
    reload.current = request;
    if (interruptedAssets.size) {
      setWaiting(true);
      // Revalidate the failed entry before navigating. A newer deployment
      // may have removed it, so always give the new index a chance to load.
      const timer = window.setTimeout(() => request.abort(), 4000);
      await Promise.allSettled([...interruptedAssets].map(url => revalidate(url, request.signal)));
      window.clearTimeout(timer);
    }
    if (reload.current === request) window.location.reload();
  }
  return (
    <div className="workspace-recovery" role="alert">
      <Globe2 size={34} aria-hidden="true" />
      <strong>{view} could not open</strong>
      <p>Check your connection and reload, or switch maps.</p>
      <div>
        <button type="button" onClick={reloadPage} disabled={waiting}>
          <RefreshCw size={16} aria-hidden="true" /> {waiting ? "Reloading…" : "Reload"}
        </button>
        <button type="button" onClick={switchView}>
          Open {view === "Atlas" ? "3D globe" : "Atlas"}
        </button>
      </div>
    </div>
  );
}

// A missing chunk after a deployment should never leave an empty root.
// Do not reload automatically, which could interrupt playback or edits.
export class WorkspaceBoundary extends Component<Recovery & { children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) {
    console.error(this.props.view + " failed", error);
  }
  render() {
    return this.state.failed ? <WorkspaceRecovery {...this.props} /> : this.props.children;
  }
}
