import { ChevronDown } from "lucide-react";
import type { Camera } from "./types";
import "./camera-sites.css";

export default function CameraSitePicker({ cameras, current, disabled, onSelect }: {
  cameras: Camera[];
  current: Camera;
  disabled: boolean;
  onSelect: (camera: Camera) => void;
}) {
  if (cameras.length < 2) return null;
  return (
    <label className="camera-site-picker">
      {cameras.length} views here <ChevronDown size={15} aria-hidden="true" />
      <select aria-label="View at this location" value={current.id} disabled={disabled}
        onChange={event => {
          const camera = cameras.find(c => c.id === event.target.value);
          if (camera) onSelect(camera);
        }}>
        {cameras.map(camera => (
          <option key={camera.id} value={camera.id}>
            {camera.title} · {String(camera.details?.code || camera.id)}
          </option>
        ))}
      </select>
    </label>
  );
}
