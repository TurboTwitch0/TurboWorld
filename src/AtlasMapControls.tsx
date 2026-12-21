import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  Compass, Expand, LocateFixed, Minimize2, Minus, MoreHorizontal, Plus, Ruler, Target, X,
} from "lucide-react";
import type { MapHandle } from "./WorldMap";

/** Keep overlays, dialogs and drawers in the same document as the fullscreen
 * map. Browsers without element fullscreen still get the full viewport. */
export function useAtlasFullscreen() {
  const [active, setActive] = useState(false);
  const exit = useCallback(() => {
    setActive(false);
    if (document.fullscreenElement === document.documentElement)
      void document.exitFullscreen().catch(() => setActive(true));
  }, []);
  useEffect(() => {
    function changed() {
      if (!document.fullscreenElement) setActive(false);
    }
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  function toggle() {
    if (active) return exit();
    setActive(true);
    if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
      // A denied browser request leaves an intentional in-page expanded view.
      void document.documentElement.requestFullscreen().catch(() => setActive(true));
    }
  }
  return { active, toggle, exit };
}

type Props = {
  map: RefObject<MapHandle | null>;
  compact: boolean;
  full: boolean;
  measure: boolean;
  onMeasure: () => void;
  onReset: () => void;
  onFullscreen: () => void;
  onWeather: () => void;
  onFence: () => void;
};

export default function AtlasMapControls({
  map, compact, full, measure, onMeasure, onReset, onFullscreen, onWeather, onFence,
}: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || !compact) return;
    root.current?.querySelector<HTMLButtonElement>(".map-actions button")?.focus({ preventScroll: true });
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open, compact]);
  useEffect(() => { setOpen(false); }, [compact]);

  const actions = [
    { label: "Reset world view", icon: Compass, run: onReset },
    { label: "Weather at map centre", icon: LocateFixed, run: onWeather },
    { label: "Measure a distance", icon: Ruler, run: onMeasure, pressed: measure },
    { label: "Create a geofence", icon: Target, run: onFence },
    { label: full ? "Exit fullscreen map" : "Fullscreen map",
      icon: full ? Minimize2 : Expand, run: onFullscreen, pressed: full },
  ];
  return (
    <div ref={root} className="map-tools" aria-label="Map controls" role="group">
      <button aria-label="Zoom in" title="Zoom in" onClick={() => map.current?.zoomIn()}>
        <Plus size={19} />
      </button>
      <button aria-label="Zoom out" title="Zoom out" onClick={() => map.current?.zoomOut()}>
        <Minus size={19} />
      </button>
      {compact ? (
        <button ref={trigger} aria-label="More map tools" aria-expanded={open} aria-controls="map-actions"
          className={open || measure || full ? "selected" : ""} onClick={() => setOpen(!open)}>
          {open ? <X /> : <MoreHorizontal />}
        </button>
      ) : <span />}
      {(!compact || open) && (
        <div id="map-actions" className="map-actions">
          {actions.map(({label, icon: Icon, run, pressed}) => (
            <button key={label} aria-label={label} title={label} aria-pressed={pressed}
              className={pressed ? "selected" : ""}
              onClick={() => {
                if (compact) {
                  setOpen(false);
                  trigger.current?.focus({ preventScroll: true });
                }
                run();
              }}>
              <Icon size={19} />
              {compact && <span>{label}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
