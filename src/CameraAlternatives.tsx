import { useContext, useMemo } from "react";
import type { Camera } from "./types";
import { nearbyDirect } from "./directCameras";
import { RegionalMedia } from "./RegionalStreams";
import { nearbyPhotos } from "./nearbyPhotos.js";
import { geonetCameras } from "./geonetCameras";
import { polarCameras, hawaiiCameras, roadWeatherCameras } from "./observationCameras";
import { iowaSnapshots } from "./iowaCameras.js";
import "./camera-alternatives.css";

export default function CameraAlternatives({ camera, occupied, onChoose, compact, youtube }: {
  camera: Camera;
  occupied?: ReadonlySet<string>;
  onChoose: (next: Camera) => void;
  compact?: boolean;
  youtube?: boolean;
}) {
  const { streams, photos } = useContext(RegionalMedia);
  const still = camera.details?.mediaType === "snapshot";
  const alternatives = useMemo(() => still
    ? nearbyPhotos(camera, [...polarCameras, ...hawaiiCameras, ...geonetCameras,
        ...roadWeatherCameras, ...iowaSnapshots, ...photos], occupied)
    : nearbyDirect(camera, occupied, streams), [camera, occupied, photos, still, streams]);
  if (!alternatives.length) return null;
  return (
    <details className={youtube ? "tw-camera-other tw-youtube-other" : "tw-camera-other"}>
      <summary>{still ? "Try other snapshots" : "Try cameras at other locations"}</summary>
      {compact && <p>Change just this tile. Your saved wall stays the same.</p>}
      {alternatives.map(({ camera: other, distance }) =>
        <button type="button" key={other.id} onClick={() => onChoose(other)}>
          <span>{other.title}</span>
          <small>{still && distance === 0 ? "Same site" :
            `${distance < 1 ? "Under 1" : Math.round(distance).toLocaleString()} km away`} · {still ? "Snapshot" : "Direct stream"}</small>
        </button>,
      )}
    </details>
  );
}
