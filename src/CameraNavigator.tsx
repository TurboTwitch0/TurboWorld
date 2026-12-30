import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo } from "react";
import type { Camera } from "./types";
import { viewsAtSite } from "./cameraSites.js";
import CameraSitePicker from "./CameraSitePicker";
import "./product-polish.css";

export default function CameraNavigator({
  current,
  directory,
  cameras,
  onSelect,
  disabled = false,
}: {
  current: Camera;
  directory: Camera[];
  cameras: Camera[];
  onSelect: (camera: Camera) => void;
  disabled?: boolean;
}) {
  const index = cameras.findIndex((camera) => camera.id === current.id);
  const views = useMemo(() => viewsAtSite(directory, current), [directory, current]);
  const picker = <CameraSitePicker cameras={views} current={current} disabled={disabled} onSelect={onSelect} />;
  if (index < 0 || cameras.length < 2) return picker;
  return (
    <nav className="camera-navigator" aria-label="Camera navigation">
      <button
        aria-label="Previous camera"
        title="Previous camera"
        disabled={disabled}
        onClick={() =>
          onSelect(cameras[(index - 1 + cameras.length) % cameras.length])
        }
      >
        <ChevronLeft size={17} />
        <span>Previous</span>
      </button>
      {views.length ? picker : <span>
        {index + 1} / {cameras.length}
        <small>
          {disabled ? "Finish recording to switch" : "Camera sources"}
        </small>
      </span>}
      <button
        aria-label="Next camera"
        title="Next camera"
        disabled={disabled}
        onClick={() => onSelect(cameras[(index + 1) % cameras.length])}
      >
        <span>Next</span>
        <ChevronRight size={17} />
      </button>
    </nav>
  );
}
