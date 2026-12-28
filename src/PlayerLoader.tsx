import { useEffect, useState, type ComponentProps } from "react";
import { RefreshCw } from "lucide-react";
import { useOnline } from "./useOnline";
import { revalidatePlayers } from "./WorkspaceLoader";

const loadCamera = () => import("./CameraPlayer");
type Props = ComponentProps<typeof import("./CameraPlayer").default>;

/** A camera download is optional. A rejected React.lazy import would
 * otherwise reach the map's error boundary and unmount the entire map. */
export function usePlayers<T>(load: () => Promise<T>, needed: boolean) {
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
        await revalidatePlayers(request);
        if (!active) return;
        const player = await load();
        if (active) setModule(() => player);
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
  }, [load, needed, module, online, attempt]);
  const notice = failed ? (
    <div className="player-failure" role="alert">
      <strong>Camera tools could not load.</strong>
      {!online ? "Waiting for a connection." : attempt > 0
        ? "Save your work and reload the page if the problem continues."
        : "Check your connection and try again."}
      <button type="button" disabled={!online} onClick={() => setAttempt(value => value + 1)}>
        <RefreshCw size={15} aria-hidden="true" /> Retry player
      </button>
    </div>
  ) : <div className="player-loading" role="status"><span className="spinner" /> Opening camera…</div>;
  return { module, notice };
}

export default function PlayerLoader(props: Props) {
  const { module, notice } = usePlayers(loadCamera, true);
  return module ? <module.default key={props.camera.id} {...props} /> : notice;
}
