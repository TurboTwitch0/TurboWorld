import { PathLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import type { Map as LibreMap } from "maplibre-gl";
import type { AtlasFlightPath } from "./atlasFlightPaths.js";

export function attachDeckFlightTrails(
  map: LibreMap,
  onDraw: () => void,
  onFailure: () => void,
) {
  let drawing = false;
  let disposed = false;
  let failed = false;
  function fail() {
    if (failed || disposed) return;
    failed = true;
    // Let the map finish its active render before changing the layer stack.
    queueMicrotask(() => {
      if (disposed) return;
      destroy();
      onFailure();
    });
  }
  const overlay = new MapboxOverlay({
    interleaved: true,
    layers: [],
    onAfterRender() {
      if (drawing && !failed && !disposed) {
        drawing = false;
        onDraw();
      }
    },
    onError: fail,
  });

  function destroy() {
    if (disposed) return;
    disposed = true;
    if (map.hasControl(overlay)) map.removeControl(overlay);
  }

  try {
    map.addControl(overlay);
  } catch (error) {
    // A control can fail before MapLibre registers it for ordinary cleanup.
    if (map.hasControl(overlay)) destroy();
    else overlay.onRemove();
    throw error;
  }
  return {
    setPaths(paths: AtlasFlightPath[]) {
      if (failed || disposed) return;
      drawing = paths.length > 0;
      try {
        overlay.setProps({
          layers: drawing
            ? [
                new PathLayer<AtlasFlightPath, { beforeId: string }>({
                  id: "atlas-adsb-trails",
                  beforeId: "observed-track",
                  data: paths,
                  getPath: ({ path }) => path,
                  getColor: ({ selected }) =>
                    selected ? [115, 255, 230, 235] : [101, 199, 212, 105],
                  getWidth: ({ selected }) => (selected ? 2.5 : 1.15),
                  widthUnits: "pixels",
                  capRounded: true,
                  jointRounded: true,
                  pickable: false,
                  parameters: {
                    depthCompare: "always",
                    depthWriteEnabled: false,
                  },
                }),
              ]
            : [],
        });
      } catch {
        fail();
      }
    },
    destroy,
  };
}
