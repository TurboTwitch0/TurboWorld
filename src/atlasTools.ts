// These components share a single lazy boundary. They must be mounted before
// the first Atlas selection so its focus offset includes the rendered sheet.
export { default as DetailCard } from "./DetailCard";
export { default as HistoryCard } from "./HistoryCard";
export { default as SourceDetailCard } from "./SourceDetailCard";
export { default as ExplorerControls } from "./ExplorerControls";
export { default as CameraNavigator } from "./CameraNavigator";
export { default as AnalystDesk } from "./AnalystDesk";
export { default as AlertPanel } from "./AlertPanel";
export { countryObservations } from "./countries";
export { default as AtlasMapControls } from "./AtlasMapControls";
export { UtcClock, MotionReadout, NearestFlight } from "./LiveIndicators";
export { default as LiveFlightPanel, freshMovingFlights } from "./LiveFlightPanel";
export { cameraDirectory, featuredStreams } from "./featuredCameras";
export { layerGroups, staticObservations } from "./catalog";
import { layers } from "./catalog";
export const colorByKind: Record<string, string> = Object.fromEntries(
  layers.map(layer => [layer.id, layer.color]),
);

// Apply layout rules after each tool's own default styles.
import "./readability.css";
import "./live-atlas.css";
import "./atlas-layout.css";
