import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Globe2, RefreshCw } from "lucide-react";

type Board = typeof import("./atlasTools");

// WebKit can keep a failed modulepreload response across location.reload().
// Remember only our own compiled assets, never a provider or user URL.
const interruptedAssets = new Set<string>();
window.addEventListener("error", event => {
  const target = event.target;
  if (!(target instanceof HTMLLinkElement) ||
      !["modulepreload", "preload", "stylesheet"].includes(target.rel)) return;
  const file = new URL(target.href, document.baseURI);
  if (file.origin === location.origin && /^\/assets\/[\w.-]+\.(js|css)$/.test(file.pathname)) {
    interruptedAssets.add(file.href);
  }
}, true);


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
      await Promise.allSettled([...interruptedAssets].map(async url => {
        const response = await fetch(url, { cache: "reload", signal: request.signal, mode: "same-origin" });
        if (response.ok) await response.arrayBuffer();
      }));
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
