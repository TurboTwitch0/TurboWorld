import type { ComponentProps } from "react";
import { RefreshCw } from "lucide-react";
import { useOptionalModule } from "./WorkspaceLoader";

const loadCamera = () => import("./CameraPlayer");
type Props = ComponentProps<typeof import("./CameraPlayer").default>;

/** A camera download is optional. A rejected React.lazy import would
 * otherwise reach the map's error boundary and unmount the entire map. */
export function usePlayers<T>(load: () => Promise<T>, needed: boolean) {
  const { module, failed, online, retry, retried } = useOptionalModule(load, needed, "players");
  const notice = failed ? (
    <div className="player-failure" role="alert">
      <strong>Camera tools could not load.</strong>
      {!online ? "Waiting for a connection." : retried
        ? "Save your work and reload the page if the problem continues."
        : "Check your connection and try again."}
      <button type="button" disabled={!online} onClick={retry}>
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
