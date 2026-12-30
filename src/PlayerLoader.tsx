import type { ComponentProps } from "react";
import { Minimize2, RefreshCw, Scan } from "lucide-react";
import { useOptionalModule } from "./WorkspaceLoader";

const loadCamera = () => import("./CameraPlayer");
const loadWall = () => import("./WallPlayers");
type Props = ComponentProps<typeof import("./CameraPlayer").default>;

// Both wall layouts use this button. Keeping its icon in the shared loader
// lets them reopen independently after an interrupted workspace download.
export function StageIcon({ active }: { active: boolean }) {
  return active ? <Minimize2 size={16} /> : <Scan size={16} />;
}

/** A camera download is optional. A rejected React.lazy import would
 * otherwise reach the map's error boundary and unmount the entire map. */
function usePlayers<T>(load: () => Promise<T>, needed: boolean, feature: "players" | "wall") {
  const { module, failed, online, retry, retried } = useOptionalModule(load, needed, feature);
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

// One retry for the entire wall. Loading independently inside each slot
// would show 16 errors and revalidate the same file once per slot.
export function useWallPlayers(needed: boolean) {
  const wall = usePlayers(loadWall, needed, "wall");
  // These modules are independent. Fetch both on demand and present any
  // download errors one at a time, still with a single retry for the wall.
  const player = usePlayers(loadCamera, needed, "players");
  return {
    module: wall.module && player.module && { ...wall.module, Player: player.module.default },
    notice: wall.module ? player.notice : wall.notice,
  };
}

export default function PlayerLoader(props: Props) {
  const { module, notice } = usePlayers(loadCamera, true, "players");
  return module ? <module.default key={props.camera.id} {...props} /> : notice;
}
