import { useContext } from "react";
import type { Camera } from "./types";
import { nearbyDirect } from "./directCameras";
import { RegionalStreams } from "./RegionalStreams";
import "./camera-alternatives.css";

export default function CameraAlternatives({ camera, occupied, onChoose, compact, youtube }: {
  camera: Camera;
  occupied?: ReadonlySet<string>;
  onChoose: (next: Camera) => void;
  compact?: boolean;
  youtube?: boolean;
}) {
  const regional = useContext(RegionalStreams);
  const alternatives = nearbyDirect(camera, occupied, regional);
  if (!alternatives.length) return null;
  return (
    <details className={youtube ? "tw-camera-other tw-youtube-other" : "tw-camera-other"}>
      <summary>Try cameras at other locations</summary>
      {compact && <p>Change just this tile. Your saved wall stays the same.</p>}
      {alternatives.map(({ camera: other, distance }) =>
        <button type="button" key={other.id} onClick={() => onChoose(other)}>
          <span>{other.title}</span>
          <small>{distance < 1 ? "Under 1" : Math.round(distance).toLocaleString()} km away · Direct stream</small>
        </button>,
      )}
    </details>
  );
}
