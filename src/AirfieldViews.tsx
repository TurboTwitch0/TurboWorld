import { Camera, ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Camera as CameraItem } from "./types";
import { useOptionalModule } from "./WorkspaceLoader";
import weatherSites from "./camera-data/avwx-airfields.json";
import { airfieldViews } from "./airfieldPages.js";
import "./airfield-views.css";

type OpenPhoto = (camera: CameraItem) => void;
const airports: Record<string, string[]> = weatherSites;
const loadDirectory = () => import("./publicCameraDirectory.js");

function AirportPhotos({ airportId, onPhoto }: { airportId: string; onPhoto: OpenPhoto }) {
  const [open, setOpen] = useState(false);
  const { module, failed, retry } = useOptionalModule(loadDirectory, open, "publicCameras");
  const photos = useMemo(() => module?.publicCameras.filter(item =>
    item.details?.network === "avwx" && item.details.airfieldId === airportId), [module, airportId]);
  const container = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    // Keep the final button above the dock when the list arrives after
    // the disclosure opened. A taller list keeps its own scroll position.
    const node = container.current;
    if (open && node?.open && (photos || failed))
      node.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [open, photos, failed]);
  return (
    <details className="airfield-views" ref={container} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>
        <Camera size={16} /> Airport photos · AviationWX
        <ChevronDown size={16} />
      </summary>
      <div>
        {photos ? (photos.length ? photos.map(camera => (
          <button key={camera.id} type="button" title={camera.title} onClick={() => onPhoto(camera)}>
            {String(camera.details?.view)}
          </button>
        )) : <span>No photo listed for this airport.</span>) : failed ? (
          <button type="button" onClick={retry}>Retry camera list</button>
        ) : <span role="status">Loading camera list…</span>}
      </div>
    </details>
  );
}

export default function AirfieldViews({ code, airportId, onPhoto }: {
  code: unknown;
  airportId: string;
  onPhoto: OpenPhoto;
}) {
  if (Object.hasOwn(airports, airportId))
    return <AirportPhotos key={airportId} airportId={airportId} onPhoto={onPhoto} />;
  const links = airfieldViews(code);
  if (!links.length) return null;
  return (
    <details className="airfield-views" key={links[0].id}>
      <summary>
        <Camera size={16} /> Airfield photos · DGAC
        <ChevronDown size={16} />
      </summary>
      <div>
        {links.map(({ id, direction, url }) => (
          <a key={id} href={url} target="_blank" rel="noreferrer"
            aria-label={direction + " camera at " + code + " on DGAC Chile"}>
            {direction} <ExternalLink size={14} />
          </a>
        ))}
      </div>
    </details>
  );
}
