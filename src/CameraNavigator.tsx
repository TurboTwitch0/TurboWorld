import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Camera } from "./types";
import "./product-polish.css";

export default function CameraNavigator({
  cameraId,
  cameras,
  onSelect,
  disabled = false,
}: {
  cameraId: string;
  cameras: Camera[];
  onSelect: (camera: Camera) => void;
  disabled?: boolean;
}) {
  const index = cameras.findIndex((camera) => camera.id === cameraId);
  if (index < 0 || cameras.length < 2) return null;
  return (
    <nav className="camera-navigator" aria-label="Camera navigation">
      <button
        aria-label="Previous camera"
        disabled={disabled}
        onClick={() =>
          onSelect(cameras[(index - 1 + cameras.length) % cameras.length])
        }
      >
        <ChevronLeft size={17} />
        Previous
      </button>
      <span>
        {index + 1} / {cameras.length}
        <small>
          {disabled ? "Finish recording to switch" : "Camera sources"}
        </small>
      </span>
      <button
        aria-label="Next camera"
        disabled={disabled}
        onClick={() => onSelect(cameras[(index + 1) % cameras.length])}
      >
        Next
        <ChevronRight size={17} />
      </button>
    </nav>
  );
}
