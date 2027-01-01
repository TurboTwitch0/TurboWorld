import { cameraHalo } from "./cameraMarker";
import { rendererInfo } from "./renderCapability.js";
import { softwareFramePacer } from "./softwareFramePacer.js";
import { clearTerrainBuffers } from "./terrainCleanup.js";
import { needsPolarSurface } from "./polarCoverage.js";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as Cesium from "cesium";
import type { FeatureCollection } from "geojson";
import type { Observation } from "./types";
import { createMotionTracks, sampleAircraft } from "./motion.js";
import { attachGlobeArchive, type ArchiveStatus } from "./globeArchive";
import { adaptiveTerrainMonitor, effectiveGlobeQuality, globePixelRatio, orbitSampleInterval } from "./globeQuality.js";
import { recoverGlobeLayer } from "./globeLayerRecovery";
import { aircraftScreenRotation, clearAircraftTarget, trafficOrder, clusterCameras, cockpitPitch, densityLimits, inFrontOfCamera, portraitTrackingFrame, projectMarker, validGlobeView } from "./globeVisibility.js";
import { aircraftPositionSprite, aircraftRasterSize, aircraftSheet } from "./aircraftSprite";
import { flightDirection, flightReadings, isRotorcraft, reportedRoll } from "./flightReadings.js";
import { airframeFor, airframes, followRange, hasPropeller, type Airframe } from "./airframes.js";
import type { FlightRoute } from "./flightRoutes.js";
import { frameFreeView, globeNavigation, pickMapCenter } from "./globeNavigation";
import { showGlobeRoute, usesWholeEarth } from "./globeRoute";
import { aircraftPriority, aircraftSpacing, selectMapAircraft } from "./aircraftDensity.js";
import { isContinuousWebcam } from "./cameras";
import { observedFlightSegments } from "./observedFlightTrail.js";
import { attachGlobeBasemap, type BasemapStatus, type PolarReference } from "./globeBasemap";
import { orbitEntityId, type OrbitPoint } from "./satellitePosition.js";
import { radarTileMaxZoom } from "./radarFrames.js";
import {
  circleCoordinates,
  flightCoverageOutline,
  flightRadiusKm,
} from "./map-geometry";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./immersive-globe.css";

type OrbitOverlay = typeof import("./GlobeOrbitOverlay").default;

export type GlobeView = {
  lon: number;
  lat: number;
  height: number;
  heading: number;
  pitch: number;
};
export type GlobeTraffic = { shown: number; reports: Observation[] };
export type ImmersiveGlobeHandle = {
  flyTo: (view: GlobeView & { duration?: number }) => void;
  getView: () => GlobeView | undefined;
  getMapCenter: () => { lat: number; lon: number } | undefined;
  getTraffic: () => GlobeTraffic | undefined;
  zoomBy: (factor: number) => void;
  retryImagery: () => void;
  subscribeFrames: (draw: (canvas: HTMLCanvasElement) => void) => (() => void) | undefined;
};
export type GlobeQuality = "4k" | "native" | "speed" | "auto";
export type ImmersiveGlobeProps = {
  items: Observation[];
  paused?: boolean;
  heldAircraftId?: string;
  freeTarget?: { id: string; lat: number; lon: number };
  creditContainer?: { current: HTMLElement | null };
  selectedId?: string;
  onSelect: (observation: Observation) => void;
  mode: "orbit" | "follow" | "cockpit";
  quality?: GlobeQuality;
  track?: Observation[];
  referenceRoute?: FlightRoute;
  coverageCenter?: { lat: number; lon: number };
  imageryDate?: string;
  imageryCompareDate?: string;
  imagerySplit?: number;
  radarUrl?: string;
  radarOpacity?: number;
  radarAttempt?: number;
  onRadarTileError?: (error: boolean) => void;
  satellitePosition?: Observation;
  satelliteHeld?: boolean;
  orbitPath?: OrbitPoint[];
  stormData?: FeatureCollection;
  onReady?: () => void;
  onUnavailable?: (message: string, view?: GlobeView) => void;
  onViewChange?: (view: GlobeView) => void;
  onMoveStart?: () => void;
  onMoveEnd?: (view: GlobeView, aircraftInView: boolean) => void;
  onError?: (message: string) => void;
  onBasemapStatus?: (status: BasemapStatus) => void;
  onPolarChange?: (source: PolarReference) => void;
  onArchiveStatus?: (status: ArchiveStatus) => void;
};

type FlightTrack =
  ReturnType<typeof createMotionTracks> extends Map<string, infer T>
    ? T
    : never;
type PositionSample = ReturnType<typeof pointPosition>;
type PointMarker = {
  kind: "point";
  observation: Observation;
  primitive: Cesium.PointPrimitive;
  sample: PositionSample;
  halo?: Cesium.Billboard;
  cluster?: number;
};
type AircraftMarker = {
  kind: "aircraft";
  observation: Observation;
  primitive: Cesium.Billboard;
  sprite?: Airframe;
  sampledObservation?: Observation;
  sampledTrack?: FlightTrack;
  policy?: MotionPolicy;
  sample?: PositionSample;
};
type Marker = PointMarker | AircraftMarker;
type AircraftModel = {
  entity: Cesium.Entity;
  airframe?: Airframe;
  bank?: number;
  position: Cesium.ConstantPositionProperty;
  orientation: Cesium.ConstantProperty;
  sample?: PositionSample;
};
const elevationService =
  "https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer";
const modelUrl = "/models/turboworld-aircraft.glb";
// Follow gets a detailed representative model. Retain the small mesh for
// the up to 16 other aircraft rendered at short range.
const trafficModelUrl = "/models/turboworld-traffic.glb";
function setAircraftImage(marker: AircraftMarker, selected: boolean, oriented: boolean, size: number) {
  const billboard = marker.primitive;
  const airframe = airframeFor(marker.observation);
  const key = !oriented ? "aircraft-position" : `${selected ? "selected-" : ""}aircraft-plane-${size}`;
  if (billboard.image === key && marker.sprite === airframe) return false;
  // Named textures are shared across the entire scan and subsequent regions.
  marker.sprite = airframe;
  billboard.setImage(key, !oriented ? aircraftPositionSprite : () => aircraftSheet(size, selected));
  if (oriented)
    billboard.setImageSubRegion(key, new Cesium.BoundingRectangle(airframes.indexOf(airframe) * size, 0, size, size));
  return true;
}
const kindColors: Record<string, string> = {
  flights: "#ffe9a4",
  cameras: "#65e6c1",
  earthquakes: "#ff956e",
  events: "#ffb777",
  iss: "#baacff",
  airports: "#9ebdf5",
  countries: "#76b6ca",
};
function markerColors(hex: string, heldOpacity = 0.58) {
  const color = Cesium.Color.fromCssColorString(hex);
  return { fresh: color.withAlpha(0.98), stale: color.withAlpha(heldOpacity) };
}
const colors = new Map(
  Object.entries(kindColors).map(([kind, hex]) => [kind, markerColors(hex)]),
);
const defaultColors = markerColors("#91cfe7");
// The selected sprite includes its gold focus ring. Keep that ring readable
// over dark water and unloaded tiles even when the last report is held.
// Other stale traffic stays dim, and held reports stay fixed at source.
const selectedColors = markerColors("#ffffff", 0.84);
const liveCameraColors = markerColors("#69ffbc");
const otherCameraColors = markerColors("#91dcff");

function updateMarkerAppearance(
  marker: Marker,
  active: boolean,
  mode: ImmersiveGlobeProps["mode"],
  eligible = true,
) {
  const camera = marker.kind === "point" && marker.halo ? marker : undefined;
  const count = camera?.cluster ?? 1;
  const show = eligible && (!active || mode !== "cockpit") && count === 1;
  const palette = active
    ? selectedColors
    : marker.observation.kind === "cameras"
      ? isContinuousWebcam(marker.observation) ? liveCameraColors : otherCameraColors
      : (colors.get(marker.observation.kind) ?? defaultColors);
  const color = marker.sample?.mode === "stale" ? palette.stale : palette.fresh;
  const { primitive } = marker;
  if (!camera && primitive.show === show && Cesium.Color.equals(primitive.color, color))
    return false;
  primitive.show = show;
  primitive.color = color;
  if (marker.kind === "point" && marker.halo) {
    marker.halo.show = count > 0 && eligible;
    marker.halo.color = count > 1 ? Cesium.Color.fromCssColorString("#a3f4ed") : color;
    marker.halo.width = marker.halo.height = active ? 48 : count > 1 ? 43 : 37;
    const key = count > 1 ? "camera-cluster-" + Math.min(count, 100) : "camera-glow-ring";
    if (count && marker.halo.image !== key)
      marker.halo.setImage(key, () => cameraHalo(count));
  }
  return true;
}

type CameraSite = {
  observation: Observation;
  sample: PositionSample;
  position: Cesium.Cartesian3;
};

function addPoint(points: Cesium.PointPrimitiveCollection, item: Observation, position: Cesium.Cartesian3) {
  return points.add({
    id: item.id,
    position,
    pixelSize: item.kind === "cameras" ? 7 : 6,
    color: (colors.get(item.kind) ?? defaultColors).fresh,
    outlineColor: Cesium.Color.fromCssColorString("#08141d"),
    outlineWidth: 1.5,
    // Camera pins are screen symbols. Their centre has already passed the
    // horizon test, and the terrain can stand above the nominal pin height.
    disableDepthTestDistance: item.kind === "cameras" ? Infinity : 250000,
    scaleByDistance: new Cesium.NearFarScalar(1000, 1.5, 18000000, 0.8),
  });
}

function reportHeight(item: Observation) {
  const altitude = item.details?.altitude;
  return typeof altitude === "number" && Number.isFinite(altitude)
    ? Math.max(0, altitude * 0.3048)
    : 0;
}
function viewOf(viewer: Cesium.Viewer): GlobeView {
  const location = viewer.camera.positionCartographic;
  return {
    lon: Cesium.Math.toDegrees(location.longitude),
    lat: Cesium.Math.toDegrees(location.latitude),
    height: location.height,
    heading: Cesium.Math.toDegrees(viewer.camera.heading),
    pitch: Cesium.Math.toDegrees(viewer.camera.pitch),
  };
}
type MotionPolicy = "held" | "reported" | "moving";
function pointPosition(item: Observation, now: number, track?: FlightTrack, policy?: MotionPolicy) {
  if (track) {
    const sampled = sampleAircraft(track, now, { policy });
    return { ...sampled, height: reportHeight(item) };
  }
  return {
    lon: item.lon,
    lat: item.lat,
    heading: item.kind === "flights" ? flightDirection(item).bearing : 0,
    height:
      item.kind === "iss"
        ? 420000
        : item.kind === "flights"
          ? reportHeight(item)
          : 150,
    mode: "observed" as const,
  };
}
function samePose(
  previous: PositionSample | undefined,
  next: PositionSample,
) {
  return (
    previous &&
    previous.lon === next.lon &&
    previous.lat === next.lat &&
    previous.height === next.height &&
    previous.heading === next.heading
  );
}
// Cesium's entity visualizer loads the aircraft asynchronously. Check the
// public primitive collection for the actual mesh, so the icon stays visible
// through loading or a missing model. Other primitive types need no traversal.
function aircraftMesh(collection: Cesium.PrimitiveCollection, entity: Cesium.Entity): Cesium.Model | undefined {
  for (let i = 0; i < collection.length; i++) {
    const item = collection.get(i);
    if (item instanceof Cesium.Model && item.id === entity) return item;
    if (item instanceof Cesium.PrimitiveCollection) {
      const model = aircraftMesh(item, entity);
      if (model) return model;
    }
  }
}

function addAircraftModel(
  viewer: Cesium.Viewer,
  options: Cesium.Entity.ConstructorOptions,
): AircraftModel {
  const position = new Cesium.ConstantPositionProperty();
  const orientation = new Cesium.ConstantProperty();
  return {
    entity: viewer.entities.add({ ...options, position, orientation }),
    position,
    orientation,
  };
}

/** Cesium's CreditDisplay appends its credit CSS to <head> for every viewer
 * without removing it on destroy. Keep one identical copy per document. */
function keepOneCreditStyle() {
  // Vite also injects our workspace overrides into a style element. They
  // reference the same selector but do not supply Cesium's base layout.
  const seen = new Set<string>();
  for (const style of document.head.querySelectorAll("style")) {
    const css = style.textContent;
    if (!css?.trimStart().startsWith(".cesium-credit-lightbox-overlay")) continue;
    if (seen.has(css)) style.remove();
    else seen.add(css);
  }
}

const ImmersiveGlobe = forwardRef<ImmersiveGlobeHandle, ImmersiveGlobeProps>(
  function ImmersiveGlobe(props, ref) {
    const host = useRef<HTMLDivElement>(null);
    const hoverLabel = useRef<HTMLDivElement>(null);
    const viewerRef = useRef<Cesium.Viewer | null>(null);
    const latest = useRef(props);
    latest.current = props;
    const markers = useRef(new Map<string, Marker>());
    const cameraSites = useRef(new Map<string, CameraSite>());
    const aircraftMarkers = useRef(new Map<string, AircraftMarker>());
    const tracks = useRef(new Map<string, FlightTrack>());
    const pointCollection = useRef<Cesium.PointPrimitiveCollection | null>(
      null,
    );
    const spriteSize = useRef(48);
    const aircraftCollection = useRef<Cesium.BillboardCollection | null>(null);
    const cameraHalos = useRef<Cesium.BillboardCollection | null>(null);
    const revealAircraft = useRef<() => void>(() => {});
    const trafficSnapshot = useRef<(() => GlobeTraffic) | undefined>(undefined);
    const nearbyAircraft = useRef(new Map<string, AircraftModel>());
    const applyQuality = useRef<(() => void) | null>(null);
    const selectedModel = useRef<AircraftModel | null>(null);
    const flightTrail = useRef<Cesium.PolylineCollection | null>(null);
    const navigation = useRef<ReturnType<typeof globeNavigation> | null>(null);
    const stormSource = useRef<Cesium.GeoJsonDataSource | null>(null);
    const lastMode = useRef(props.mode);
    const [ready, setReady] = useState(false);
    const [surfaceVisible, setSurfaceVisible] = useState(false);
    const [failure, setFailure] = useState("");
    const [terrainState, setTerrainState] = useState("Loading terrain");
    const [overPole, setOverPole] = useState(false);
    const [tilesLoading, setTilesLoading] = useState(true);
    const archive = useRef<ReturnType<typeof attachGlobeArchive> | undefined>(undefined);
    const basemap = useRef<ReturnType<typeof attachGlobeBasemap> | undefined>(
      undefined,
    );
    const [adaptiveMarkers, setAdaptiveMarkers] = useState(false);
    const [OrbitOverlay, setOrbitOverlay] = useState<OrbitOverlay>();
    const [orbitOverlayUnavailable, setOrbitOverlayUnavailable] =
      useState(false);
    const showOrbitOverlay =
      ready && Boolean(props.satellitePosition || props.orbitPath);

    useEffect(() => {
      if (!showOrbitOverlay || OrbitOverlay) return;
      let active = true;
      setOrbitOverlayUnavailable(false);
      void import("./GlobeOrbitOverlay")
        .then(({ default: Overlay }) => {
          if (active) setOrbitOverlay(() => Overlay);
        })
        .catch(() => {
          if (active) setOrbitOverlayUnavailable(true);
        });
      return () => {
        active = false;
      };
    }, [OrbitOverlay, showOrbitOverlay]);

    useImperativeHandle(
      ref,
      () => ({
        subscribeFrames(draw) {
          const viewer = viewerRef.current;
          if (!viewer || viewer.isDestroyed()) return;
          const { scene } = viewer;
          const remove = scene.postRender.addEventListener(() => draw(scene.canvas));
          // A static view needs an occasional frame for MediaRecorder timing.
          const interval = window.setInterval(() => {
            if (!viewer.isDestroyed() && !document.hidden) scene.requestRender();
          }, 500);
          scene.requestRender();
          return () => {
            window.clearInterval(interval);
            remove();
          };
        },
        retryImagery() {
          if (latest.current.imageryDate) archive.current?.retry();
          else void basemap.current?.retry();
        },
        flyTo(view) {
          const viewer = viewerRef.current;
          if (!viewer || viewer.isDestroyed() || !validGlobeView(view)) return;
          navigation.current?.cancel();
          viewer.camera.cancelFlight();
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(
              view.lon,
              view.lat,
              Math.max(30, view.height),
            ),
            orientation: {
              heading: Cesium.Math.toRadians(view.heading),
              pitch: Cesium.Math.toRadians(view.pitch),
              roll: 0,
            },
            duration: view.duration ?? 1.6,
          });
          viewer.scene.requestRender();
        },
        getView() {
          const viewer = viewerRef.current;
          return viewer && !viewer.isDestroyed() ? viewOf(viewer) : undefined;
        },
        getMapCenter() {
          const viewer = viewerRef.current;
          if (!viewer || viewer.isDestroyed()) return;
          const point = pickMapCenter(viewer);
          if (!point) return;
          const location =
            viewer.scene.globe.ellipsoid.cartesianToCartographic(point);
          if (!location) return;
          return {
            lat: Cesium.Math.toDegrees(location.latitude),
            lon: Cesium.Math.toDegrees(location.longitude),
          };
        },
        getTraffic() {
          return trafficSnapshot.current?.();
        },
        zoomBy(factor) {
          navigation.current?.zoomBy(factor);
        },
      }),
      [],
    );

    useEffect(() => {
      if (!host.current) return;
      let viewer: Cesium.Viewer;
      let aircraftLighting: Cesium.CustomShader | undefined;
      let disposed = false;
      let updateMotion: (() => void) | undefined;
      const clock = new Cesium.Clock();
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
      // Register before the viewer, which also listens to this clock to
      // update its model and label visualizers before drawing a frame.
      const stopMotion = clock.onTick.addEventListener(() => updateMotion?.());
      const clockViewModel = new Cesium.ClockViewModel(clock);
      let resize: ResizeObserver | undefined;
      let stopTileListener: (() => void) | undefined;
      let stopHover: (() => void) | undefined;
      let stopTerrainError: (() => void) | undefined;
      let stopTerrainRecovery: (() => void) | undefined;
      let setTerrainQuality: ((quality: GlobeQuality) => void) | undefined;
      let polar = false;
      let northern = false;
      let reduceTerrain: (() => void) | undefined;
      let stopMoveStart: (() => void) | undefined;
      let stopMoveEnd: (() => void) | undefined;
      let rendererStopped = false;
      let framePacer: ReturnType<typeof softwareFramePacer> | undefined;
      let stopContextListener: (() => void) | undefined;
      function stopRenderer(message: string, error?: unknown) {
        if (disposed || rendererStopped) return;
        rendererStopped = true;
        framePacer?.cancel();
        updateMotion = undefined;
        let view: GlobeView | undefined;
        if (viewer && !viewer.isDestroyed()) {
          viewer.useDefaultRenderLoop = false;
          const current = viewOf(viewer);
          if (validGlobeView(current)) view = current;
        }
        if (error) console.error("3D rendering failed", error);
        if (latest.current.onUnavailable) latest.current.onUnavailable(message, view);
        else setFailure(message);
      }
      let cameraMoving = false;
      const monitorTerrain = adaptiveTerrainMonitor();
      let cameraMarkersDirty = true;
      let sizeChanged = false;
      function visibilityChanged() {
        if (disposed || rendererStopped || !viewer || viewer.isDestroyed()) return;
        if (document.hidden) {
          framePacer?.cancel();
          monitorTerrain(0, false, false, false, 0);
          navigation.current?.cancel();
          clock.shouldAnimate = false;
        }
        viewer.useDefaultRenderLoop = !document.hidden;
        if (!document.hidden) {
          cameraMarkersDirty = true;
          viewer.scene.requestRender();
        }
      }
      let qualitySettleTimer: ReturnType<typeof setTimeout> | undefined;
      const resizeQuality = () => {
        // An orientation change clears the drawing buffer. Don't hold the
        // first frame at its new size behind a previous, slow frame fence.
        framePacer?.interact();
        applyQuality.current?.();
      };
      Cesium.Ion.defaultAccessToken = "";
      try {
        viewer = new Cesium.Viewer(host.current, {
          clockViewModel,
          creditContainer: latest.current.creditContainer?.current ?? undefined,
          creditViewport: host.current,
          animation: false,
          timeline: false,
          baseLayerPicker: false,
          geocoder: false,
          homeButton: false,
          sceneModePicker: false,
          navigationHelpButton: false,
          fullscreenButton: false,
          selectionIndicator: false,
          infoBox: false,
          baseLayer: false,
          requestRenderMode: true,
          // The workspace handles a failed render and can replace its canvas.
          // Cesium's blocking error dialog would cover the recovery controls.
          showRenderLoopErrors: false,
          maximumRenderTimeChange: Infinity,
          terrainProvider: new Cesium.EllipsoidTerrainProvider(),
          contextOptions: {
            webgl: {
              alpha: false,
              antialias: false,
              preserveDrawingBuffer: false,
            },
          },
        });
        viewerRef.current = viewer;
        navigation.current = globeNavigation(viewer,
          () => latest.current.mode === "orbit" && !latest.current.referenceRoute && !viewer.isDestroyed(),
          reducedMotion, visibleFlightPoint, () => framePacer?.interact());
        keepOneCreditStyle();
        document.addEventListener("visibilitychange", visibilityChanged);
        if (document.hidden) visibilityChanged();
        const gl =
          viewer.scene.canvas.getContext("webgl2") ||
          viewer.scene.canvas.getContext("webgl");
        const lostContext = (event: Event) => {
          event.preventDefault();
          stopRenderer("The 3D graphics connection was lost. Retry to restore your view.");
        };
        viewer.canvas.addEventListener("webglcontextlost", lostContext);
        stopContextListener = () => viewer.canvas.removeEventListener("webglcontextlost", lostContext);
        const { name: renderer, kind } = rendererInfo(gl);
        const softwareRenderer = kind === "software";
        const adaptiveModel = /swiftshader/i.test(renderer);
        setAdaptiveMarkers(adaptiveModel);
        if (host.current)
          host.current.dataset.renderingMode = softwareRenderer
            ? "adaptive-software"
            : kind;
        if (host.current)
          host.current.dataset.aircraftModel = adaptiveModel
            ? "plane-icons"
            : "3d-model";
        viewer.useBrowserRecommendedResolution = false;
        const maximumDimension = gl
          ? Math.min(
              gl.getParameter(gl.MAX_TEXTURE_SIZE),
              gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
              ...Array.from(
                gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array,
              ),
            )
          : 4096;
        let qualityPending = false;
        const syncQuality = () => {
          if (rendererStopped || !host.current || viewer.isDestroyed()) return;
          qualityPending = false;
          const { quality = "auto", mode } = latest.current;
          const effective = effectiveGlobeQuality(quality, mode, cameraMoving);
          setTerrainQuality?.(quality);
          const { clientWidth, clientHeight } = viewer.scene.canvas;
          let ratio = globePixelRatio(
            clientWidth,
            clientHeight,
            window.devicePixelRatio || 1,
            effective,
            maximumDimension,
          );
          if (quality === "auto" && softwareRenderer && clientWidth && clientHeight) {
            const budget = effective === "speed" ? 560_000 : 1_150_000;
            ratio = Math.min(ratio, Math.sqrt(budget / (clientWidth * clientHeight)));
          }
          // Reuse the settled texture during an Adaptive camera move.
          if (effective !== "speed" || quality !== "auto")
            spriteSize.current = aircraftRasterSize(ratio);
          viewer.resolutionScale = ratio / (window.devicePixelRatio || 1);
          viewer.scene.globe.maximumScreenSpaceError =
            quality === "auto" && mode !== "orbit" ? 2.4 :
            effective === "speed" ? 3 : softwareRenderer && quality === "auto" ? 2.5 : 1.5;
          viewer.resize();
          // A fractional device scale can round each framebuffer axis by a
          // different amount. Keep the camera aspect tied to the CSS viewport
          // in Auto so quality restoration cannot register as another move.
          const frustum = viewer.camera.frustum;
          if (
            quality === "auto" &&
            clientWidth &&
            clientHeight &&
            frustum instanceof Cesium.PerspectiveFrustum
          )
            frustum.aspectRatio = clientWidth / clientHeight;
          host.current.dataset.effectiveQuality = effective;
          viewer.scene.requestRender();
        };
        // Assigning a canvas dimension clears its WebGL drawing buffer.
        // A timer, React effect or ResizeObserver can run between frames.
        // Coalesce those updates and apply them on Cesium's next clock
        // tick so a draw follows the resize before the browser paints.
        applyQuality.current = () => {
          if (rendererStopped || disposed || viewer.isDestroyed()) return;
          qualityPending = true;
          viewer.scene.requestRender();
        };
        syncQuality();
        viewer.targetFrameRate = softwareRenderer ? 15 : 30;
        if (softwareRenderer && gl && "fenceSync" in gl) {
          framePacer = softwareFramePacer(viewer, gl);
        }
        viewer.scene.globe.baseColor =
          Cesium.Color.fromCssColorString("#10212c");
        if (softwareRenderer) {
          viewer.scene.globe.showGroundAtmosphere = false;
          viewer.scene.globe.showWaterEffect = false;
        }
        viewer.scene.globe.depthTestAgainstTerrain = true;
        viewer.scene.globe.tileCacheSize = 256;
        // Skip more intermediate zoom levels during long camera jumps.
        // The final screen-space error and imagery resolution are unchanged.
        viewer.scene.globe.loadingDescendantLimit = 12;
        viewer.scene.globe.preloadAncestors = false;
        stopTileListener =
          viewer.scene.globe.tileLoadProgressEvent.addEventListener(
            (pending: number) => {
              if (!disposed) setTilesLoading(pending > 0);
            },
          );
        viewer.scene.postProcessStages.fxaa.enabled = false;
        // Keep distant tiles culled by Cesium's normal density function.
        // Atmospheric scattering softens the edge of oblique horizon tiles.
        viewer.scene.fog.renderable = true;
        viewer.scene.fog.density = 0.00105;
        viewer.scene.fog.visualDensityScalar = 0.45;
        viewer.scene.highDynamicRange = false;
        viewer.scene.msaaSamples = 1;
        viewer.scene.screenSpaceCameraController.minimumZoomDistance = 30;
        viewer.scene.screenSpaceCameraController.maximumZoomDistance = 30000000;
        viewer.scene.screenSpaceCameraController.enableCollisionDetection = true;
        viewer.cesiumWidget.creditDisplay.addStaticCredit(
          new Cesium.Credit(
            "Aircraft data · adsb.fi / adsb.lol · display estimates stop after 15 seconds",
          ),
        );
        viewer.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(-28, 25, 21000000),
          orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
        });
        pointCollection.current = viewer.scene.primitives.add(
          new Cesium.PointPrimitiveCollection(),
        );
        // Marker tint alpha never exceeds 0.98. Skip Cesium's opaque
        // pass, which otherwise submits and then discards every sprite.
        aircraftCollection.current = viewer.scene.primitives.add(
          new Cesium.BillboardCollection({ blendOption: Cesium.BlendOption.TRANSLUCENT }),
        );
        cameraHalos.current = viewer.scene.primitives.add(
          new Cesium.BillboardCollection({ blendOption: Cesium.BlendOption.TRANSLUCENT }),
        );
        flightTrail.current = viewer.scene.primitives.add(
          new Cesium.PolylineCollection(),
        );
        // A night-side aircraft can disappear against ocean or terrain.
        // Fill from its own vertex paint so the windows and livery retain
        // contrast. Only the tracked model needs the extra lighting.
        if (!adaptiveModel && Cesium.CustomShader) {
          aircraftLighting = new Cesium.CustomShader({
            fragmentShaderText: `
              void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
                material.emissive += vec3(0.42, 0.47, 0.50) * material.diffuse;
              }`,
          });
        }
        selectedModel.current = addAircraftModel(viewer, {
          id: "turboworld-selected-aircraft",
          show: false,
          model: {
            show: !adaptiveModel,
            uri: modelUrl,
            minimumPixelSize: 124,
            maximumScale: 12,
            color: Cesium.Color.fromCssColorString("#effaff"),
            colorBlendMode: Cesium.ColorBlendMode.MIX,
            colorBlendAmount: aircraftLighting ? 0.03 : 0.28,
            customShader: aircraftLighting,
            silhouetteColor: Cesium.Color.fromCssColorString("#0b192a"),
            silhouetteSize: 1.5,
            scale: 1,
            shadows: Cesium.ShadowMode.DISABLED,
          },
          label: {
            text: "",
            font: "13px Inter, sans-serif",
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString("#091b2b").withAlpha(0.85),
            backgroundPadding: new Cesium.Cartesian2(7, 4),
            pixelOffset: new Cesium.Cartesian2(0, -54),
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
              0,
              250000,
            ),
            disableDepthTestDistance: Infinity,
          },
        });
        let renderCount = 0;
        let firstSurface = false;
        let lastTilesLoaded: boolean | undefined;
        const firstViewPoint = new Cesium.Cartesian2();
        viewer.scene.postRender.addEventListener(() => {
          renderCount++;
          const { globe, canvas } = viewer.scene;
          // The render loop can stop before the next throttled diagnostic
          // tick. Report the tile state that was actually drawn.
          if (host.current && lastTilesLoaded !== globe.tilesLoaded) {
            lastTilesLoaded = globe.tilesLoaded;
            host.current.dataset.tilesLoaded = String(lastTilesLoaded);
          }
          if (!firstSurface && !disposed && canvas.clientWidth && canvas.clientHeight) {
            // The terrain mesh can be picked before it has any colour.
            // Wait for a rendered texture, including the local overview.
            // A settled view with no imagery (e.g. looking at the sky)
            // must still be usable.
            firstViewPoint.x = canvas.clientWidth / 2;
            firstViewPoint.y = canvas.clientHeight * 0.6;
            const ray = viewer.camera.getPickRay(firstViewPoint);
            if ((ray && viewer.imageryLayers.pickImageryLayers(ray, viewer.scene)?.length) ||
                (renderCount > 1 && globe.tilesLoaded)) {
              firstSurface = true;
              setSurfaceVisible(true);
            }
          }
          framePacer?.submitted();
        });
        basemap.current = attachGlobeBasemap(viewer, (status) => {
          if (disposed) return;
          if (host.current) host.current.dataset.basemap = status;
          latest.current.onBasemapStatus?.(status);
        }, softwareRenderer, source => latest.current.onPolarChange?.(source));
        archive.current = attachGlobeArchive(viewer, status => {
          if (!disposed) latest.current.onArchiveStatus?.(status);
        }, visible => basemap.current?.setVisible(visible));
        const wholeEarth = viewer.terrainProvider;
        let terrainGeneration = 0;
        const recovery = recoverGlobeLayer(loadTerrain);
        stopTerrainRecovery = recovery.dispose;
        function loadTerrain() {
          if (disposed || rendererStopped || viewer.isDestroyed()) return;
          const attempt = ++terrainGeneration;
          recovery.reset();
          Promise.all([
            Cesium.ArcGISTiledElevationTerrainProvider.fromUrl(elevationService),
            softwareRenderer ? import("./softwareTerrain").catch(() => undefined) : undefined,
          ]).then(([source, reduced]) => {
            if (disposed || rendererStopped || viewer.isDestroyed() || attempt !== terrainGeneration) return;
            stopTerrainError?.();
            let light = reduced?.softwareTerrain(source);
            // A renderer can be anonymous. After sustained slow frames, try
            // the smaller ArcGIS grid once. Keep it across gestures to avoid
            // reloading the terrain each time the camera starts or stops.
            if (!softwareRenderer) {
              reduceTerrain = function reduceForMotion() {
                reduceTerrain = undefined;
                import("./softwareTerrain").then(({ softwareTerrain }) => {
                  if (disposed || rendererStopped || viewer.isDestroyed() || attempt !== terrainGeneration) return;
                  // A route may have opened during this import. Its overview
                  // has no terrain, so wait for a new run of slow local frames.
                  if (polar || usesWholeEarth(latest.current.referenceRoute)) {
                    reduceTerrain = reduceForMotion;
                    return;
                  }
                  light = softwareTerrain(source);
                  setTerrainQuality?.(latest.current.quality ?? "auto");
                  viewer.scene.requestRender();
                }, () => {
                  // Keep using the original provider if the optional module fails to load.
                });
              };
            }
            setTerrainQuality = quality => {
              // ArcGIS elevation ends at ±85°. Intercontinental overviews
              // can see beyond that boundary. Use Cesium's continuous WGS84
              // surface there and restore the selected terrain on return.
              const distant = polar || usesWholeEarth(latest.current.referenceRoute);
              if (distant || quality !== "auto") monitorTerrain(0, false, false, false, 0);
              const provider = distant ? wholeEarth
                : light && (quality === "auto" || (softwareRenderer && quality === "speed")) ? light : source;
              if (viewer.terrainProvider !== provider) viewer.terrainProvider = provider;
              if (host.current) host.current.dataset.terrainGrid =
                provider === wholeEarth ? "ellipsoid" : provider === source ? "full" : "reduced";
            };
            setTerrainQuality(latest.current.quality ?? "auto");
            stopTerrainError = source.errorEvent.addEventListener(() => {
              if (disposed || rendererStopped || attempt !== terrainGeneration) return;
              setTerrainState("Partial elevation coverage");
              recovery.interrupted();
            });
            viewer.scene.requestRender();
            setTerrainState("3D terrain");
          }).catch(() => {
            if (disposed || rendererStopped || attempt !== terrainGeneration) return;
            setTerrainState(setTerrainQuality ? "Partial elevation coverage" : "Globe surface · elevation unavailable");
            recovery.interrupted();
          });
        }
        loadTerrain();
        const canvas = viewer.canvas;
        const occluder = new Cesium.EllipsoidalOccluder(viewer.scene.globe.ellipsoid);
        const screenPoint = new Cesium.Cartesian2();
        let pointerType = "mouse";
        function project(position: Cesium.Cartesian3) {
          const { camera, scene } = viewer;
          if (!canvas.clientWidth || !canvas.clientHeight ||
              !inFrontOfCamera(position, camera.positionWC, camera.directionWC)) return;
          const point = scene.cartesianToCanvasCoordinates(position, screenPoint);
          if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) return point;
        }
        // Cesium's general projection reads several DOM dimensions on every
        // call. Thousands of road cameras share one viewport and transform.
        const viewProjection = new Cesium.Matrix4();
        function batchProjection(width: number, height: number) {
          const { camera, scene } = viewer;
          if (!width || !height || scene.mode !== Cesium.SceneMode.SCENE3D ||
              !(camera.frustum instanceof Cesium.PerspectiveFrustum)) return project;
          Cesium.Matrix4.multiply(camera.frustum.projectionMatrix, camera.viewMatrix, viewProjection);
          return (position: Cesium.Cartesian3) =>
            projectMarker(viewProjection, position, width, height, screenPoint);
        }
        function visibleFlightPoint() {
          const id = latest.current.selectedId;
          const marker = id && aircraftMarkers.current.get(id);
          if (!marker) return;
          const target = marker.primitive.position;
          const point = project(target);
          if (!point || point.x < 0 || point.y < 0 ||
              point.x >= canvas.clientWidth || point.y >= canvas.clientHeight) return;
          occluder.cameraPosition = viewer.camera.positionWC;
          if (occluder.isPointVisible(target)) return target;
        }
        function pickObservation(position: Cesium.Cartesian2) {
          if (disposed || !(position.x >= 0 && position.y >= 0 &&
              position.x < canvas.clientWidth && position.y < canvas.clientHeight)) return;
          // Cesium measures the pick rectangle in drawing buffer pixels.
          const pixelRatio =
            viewer.scene.drawingBufferWidth / Math.max(1, canvas.clientWidth);
          const pickSize = Math.max(7, Math.round(13 * pixelRatio));
          const id = viewer.scene.pick(position, pickSize, pickSize)?.id;
          if (typeof id === "string")
            return markers.current.get(id)?.observation;
          if (id?.id === orbitEntityId) return latest.current.satellitePosition;
          if (typeof id?.id === "string" && id.id.startsWith("aircraft-model:"))
            return markers.current.get(id.id.slice("aircraft-model:".length))
              ?.observation;
          if (id && id === selectedModel.current?.entity)
            return markers.current.get(latest.current.selectedId || "")
              ?.observation;
        }
        viewer.screenSpaceEventHandler.setInputAction(
          (event: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
            const observation = pickObservation(event.position) ||
              (pointerType === "touch" && nearestTouchTarget(event.position));
            if (!observation) return;
            const marker = markers.current.get(observation.id);
            const height = viewer.camera.positionCartographic.height;
            if (marker?.kind === "point" && (marker.cluster ?? 0) > 1 && height > 1800) {
              viewer.camera.cancelFlight();
              viewer.camera.flyTo({
                destination: Cesium.Cartesian3.fromDegrees(
                  observation.lon, observation.lat, Math.max(1500, height * 0.18)),
                duration: 0.85,
              });
            } else latest.current.onSelect(observation);
          },
          Cesium.ScreenSpaceEventType.LEFT_CLICK,
        );
        let selectedIcon: AircraftMarker | undefined;
        function nearestTouchTarget(position: Cesium.Cartesian2) {
          let closest: Observation | undefined;
          let bestDistance = 22 * 22;
          occluder.cameraPosition = viewer.camera.positionWC;
          for (const marker of markers.current.values()) {
            const { observation } = marker;
            const primitive = selectedIcon?.primitive.show && selectedIcon.observation.id === observation.id
              ? selectedIcon.primitive : marker.primitive;
            if (!primitive.show && !(marker.kind === "point" && marker.halo?.show)) continue;
            if (!occluder.isPointVisible(primitive.position)) continue;
            const point = project(primitive.position);
            if (!point) continue;
            const distance = Cesium.Cartesian2.distanceSquared(position, point);
            if (distance < bestDistance) {
              bestDistance = distance;
              closest = observation;
            }
          }
          return closest;
        }
        let hoverTimer = 0;
        function dismissHover() {
          window.clearTimeout(hoverTimer);
          canvas.style.cursor = "";
          if (hoverLabel.current) hoverLabel.current.hidden = true;
        }
        function showHover(item: Observation, x: number, y: number) {
          const label = hoverLabel.current;
          if (!label || disposed) return;
          const marker = markers.current.get(item.id);
          const count = marker?.kind === "point" ? marker.cluster : 0;
          let text = count && count > 1 ? count + " cameras · Zoom in" : item.title;
          if (item.kind === "flights") {
            const data = flightReadings(item);
            text = [item.title, data.identity, [data.altitude, data.speed].filter(Boolean).join(" · "),
              data.angle && data.bearingLabel + " " + data.angle,
              marker?.kind === "aircraft" && marker.sample?.mode === "stale" && "Position held"].filter(Boolean).join("\n");
            // Refresh the original hit without a second GPU pick. A new
            // report can move a plane away from a stationary pointer.
            hoverTimer = window.setTimeout(() => {
              if (disposed) return;
              const current = markers.current.get(item.id);
              if (document.hidden || current?.kind !== "aircraft" ||
                  (!current.primitive.show && latest.current.selectedId !== item.id)) return dismissHover();
              const screen = project(current.primitive.position);
              if (!screen || Math.hypot(x - screen.x, y - screen.y) > 30) return dismissHover();
              showHover(current.observation, x, y);
            }, 1000);
          }
          if (!label.hidden && label.textContent === text) return;
          label.textContent = text;
          label.hidden = false;
          label.style.left = `${Math.min(x + 14, Math.max(6, canvas.clientWidth - label.offsetWidth - 6))}px`;
          label.style.top = `${Math.max(6, y - label.offsetHeight - 10)}px`;
          canvas.style.cursor = "pointer";
        }
        function inspectHover(event: PointerEvent) {
          dismissHover();
          if (
            event.pointerType !== "mouse" ||
            event.buttons ||
            (!markers.current.size && !latest.current.satellitePosition)
          )
            return;
          const bounds = canvas.getBoundingClientRect();
          const x = event.clientX - bounds.left;
          const y = event.clientY - bounds.top;
          // Pick after the pointer settles so panning never drives a picking pass per frame.
          hoverTimer = window.setTimeout(() => {
            if (disposed || !hoverLabel.current) return;
            const item = pickObservation(new Cesium.Cartesian2(x, y));
            if (item) showHover(item, x, y);
          }, 110);
        }
        canvas.addEventListener("pointermove", inspectHover);
        canvas.addEventListener("pointerleave", dismissHover);
        function startPointer(event: PointerEvent) {
          pointerType = event.pointerType;
          dismissHover();
        }
        canvas.addEventListener("pointerdown", startPointer);
        stopHover = () => {
          dismissHover();
          canvas.removeEventListener("pointermove", inspectHover);
          canvas.removeEventListener("pointerleave", dismissHover);
          canvas.removeEventListener("pointerdown", startPointer);
        };
        let lastCameraEmit = -Infinity;
        viewer.camera.changed.addEventListener(() => {
          cameraMarkersDirty = true;
          if (!hoverLabel.current?.hidden) dismissHover();
          const elapsed = performance.now();
          if (elapsed - lastCameraEmit < 500) return;
          lastCameraEmit = elapsed;
          latest.current.onViewChange?.(viewOf(viewer));
        });
        stopMoveStart = viewer.camera.moveStart.addEventListener(() => {
          if (qualitySettleTimer !== undefined)
            clearTimeout(qualitySettleTimer);
          qualitySettleTimer = undefined;
          if (!cameraMoving) {
            cameraMoving = true;
            if (
              latest.current.quality === "auto" &&
              latest.current.mode === "orbit"
            )
              applyQuality.current?.();
          }
          latest.current.onMoveStart?.();
        });
        stopMoveEnd = viewer.camera.moveEnd.addEventListener(() => {
          cameraMarkersDirty = true;
          if (
            latest.current.quality === "auto" &&
            latest.current.mode === "orbit"
          ) {
            qualitySettleTimer = setTimeout(() => {
              qualitySettleTimer = undefined;
              cameraMoving = false;
              if (!disposed && latest.current.quality === "auto")
                applyQuality.current?.();
            }, 300);
          } else cameraMoving = false;
          // A programmatic move or zoom can be hundreds of kilometres
          // from the scan centre while still showing its chosen aircraft.
          latest.current.onMoveEnd?.(viewOf(viewer), !!visibleFlightPoint());
        });
        viewer.scene.renderError.addEventListener(
          (_scene: Cesium.Scene, error: Error) => {
            // Loss can occur mid-frame before the DOM event is dispatched.
            if (gl?.isContextLost())
              stopRenderer("The 3D graphics connection was lost. Retry to restore your view.");
            else stopRenderer("3D rendering stopped. Retry the globe or open Atlas.", error);
          },
        );
        resize = new ResizeObserver(() => {
          if (!disposed) {
            sizeChanged = true;
            cameraMarkersDirty = true;
            applyQuality.current?.();
          }
        });
        resize.observe(host.current);
        window.addEventListener("resize", resizeQuality);
        const cartesianScratch = new Cesium.Cartesian3();
        const orientationScratch = new Cesium.Quaternion();
        const modelAngles = new Cesium.HeadingPitchRoll();
        // A rear-quarter viewpoint keeps the fuselage and wing sweep
        // legible even when the wing tips rise above the roots. This changes
        // only the observer. Model attitude and Cockpit use the reported bearing.
        const followOffset = new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-26), 380);
        const quarterView = Cesium.Math.toRadians(24);
        const cockpitAngles = {
          heading: 0,
          pitch: Cesium.Math.toRadians(-2),
          roll: 0,
        };
        const selectedLabel = new Cesium.ConstantProperty("");
        if (selectedModel.current.entity.label)
          selectedModel.current.entity.label.text = selectedLabel;
        let lastTickDiagnostic = -Infinity;
        let lastModelSelection = -Infinity;
        let mesh: Cesium.Model | undefined;
        let nextMeshCheck = 0;
        let observedHud: Element | null = null;
        const defaultFrame = { lift: 0, horizon: 0, showLabel: true };
        let frame = defaultFrame;
        let lastSelectedId: string | undefined;
        let lastDensityUpdate = -Infinity;
        let lastMotionSample = -Infinity;
        let fastestVisibleKnots = 0;
        let visibleAircraft = new Set<string>();
        let cameraTargets: DOMRect[] = [];
        revealAircraft.current = () => {
          lastDensityUpdate = -Infinity;
          cameraMarkersDirty = true;
        };
        function updateDensity(now: number, selectedId?: string) {
          const { canvas, camera } = viewer;
          const width = canvas.clientWidth;
          const height = canvas.clientHeight;
          const projectPoint = batchProjection(width, height);
          const tracking = latest.current.mode !== "orbit";
          const { compact, zoom, maxVisible, minSpacing, oblique } = densityLimits(
            width, height, camera.positionCartographic.height, tracking, camera.pitch,
          );
          occluder.cameraPosition = camera.positionWC;
          const candidates = [];
          const reports: { id: string; x: number; y: number }[] = [];
          // Read layout once per density pass. Never query a control for
          // each individual aircraft or during interpolation-only frames.
          const occupied = cameraTargets.slice();
          const workspace = host.current?.parentElement;
          workspace?.querySelectorAll(
            ".cinema-header, .cinema-nav, .cinema-panel:not([hidden]), .cinema-map-zoom, .cinema-map-key, .cinema-footer, .cinema-view-controls, .cinema-flight-hud, .cinema-camera-player, .cinema-compare-dates"
          ).forEach(control => {
            const rect = control.getBoundingClientRect();
            if (rect.width && rect.height && getComputedStyle(control).visibility !== "hidden")
              occupied.push(rect);
          });
          for (const [id, marker] of aircraftMarkers.current) {
            const position = marker.primitive.position;
            if (!occluder.isPointVisible(position)) continue;
            const point = projectPoint(position);
            if (!point || point.x < 0 || point.y < 0 || point.x > width || point.y > height) continue;
            const report = { id, x: point.x, y: point.y };
            reports.push(report);
            if (latest.current.referenceRoute && id !== selectedId) continue;
            if (id !== selectedId && !clearAircraftTarget(point,width,height,occupied,compact ? 17 : 19))
              continue;
            // Tracking is an oblique view. Keep distant regional traffic off
            // the skyline and give nearby reports priority at equal freshness.
            let proximity = 0;
            if (oblique && id !== selectedId) {
              const range = Cesium.Cartesian3.distance(camera.positionWC, position);
              if (tracking && range > 60_000) continue;
              proximity = 0.8 * oblique / (1 + range / 60_000);
            }
            candidates.push({ ...report,
              priority: aircraftPriority(marker.observation, now) + proximity });
          }
          const selectedFlightId = selectedId && aircraftMarkers.current.has(selectedId) ? selectedId : undefined;
          visibleAircraft = selectMapAircraft(candidates, {
            width,
            height,
            spacing: Math.max(minSpacing, aircraftSpacing(zoom, compact)),
            maxVisible,
            selectedId: selectedFlightId,
          });
          const shown = candidates.reduce((n, {id}) => n + Number(visibleAircraft.has(id)), 0);
          fastestVisibleKnots = 0;
          for (const id of visibleAircraft) {
            const speed = tracks.current.get(id)?.current.speedKnots;
            if (speed != null && speed > fastestVisibleKnots) fastestVisibleKnots = speed;
          }
          trafficSnapshot.current = () => ({
            shown,
            reports: trafficOrder(reports,visibleAircraft,width,height).flatMap(({id}) => {
              const item = aircraftMarkers.current.get(id)?.observation;
              return item ? [item] : [];
            }),
          });
          if (host.current) {
            host.current.dataset.shownAircraft = String(shown);
            host.current.dataset.inViewAircraft = String(reports.length);
          }
        }
        // Cesium uploads new number textures after rendering. A slow first
        // frame can leave most of the map apparently empty. Show a small
        // mint target in the meantime, retaining the correct cluster pick.
        const pendingClusters = new Set<PointMarker>();
        viewer.scene.preRender.addEventListener(() => {
          for (const marker of pendingClusters) {
            if (markers.current.get(marker.observation.id) === marker) {
              if (!marker.halo?.ready) continue;
              marker.primitive.show = false;
            }
            pendingClusters.delete(marker);
          }
        });
        function updateCameraClusters(selectedId?: string) {
          const { clientWidth: width, clientHeight: height } = canvas;
          const projectPoint = batchProjection(width, height);
          const candidates = [];
          const sites = cameraSites.current;
          occluder.cameraPosition = viewer.camera.positionWC;
          for (const [id, { position }] of sites) {
            if (!occluder.isPointVisible(position)) continue;
            const point = projectPoint(position);
            if (point && point.x >= -20 && point.x < width + 20 &&
                point.y >= -20 && point.y < height + 20)
              candidates.push({ id, x: point.x, y: point.y });
          }
          const clusters = clusterCameras(candidates, width <= 700 ? 48 : 40, selectedId);
          cameraTargets = candidates.flatMap(({id, x, y}) => {
            const count = clusters.get(id);
            if (!count) return [];
            const r = count > 1 ? 18 : 13;
            return [new DOMRect(x-r, y-r, 2*r, 2*r)];
          });
          // Only cluster representatives need graphics. Reuse a departing
          // pair in the same pass, including its pick IDs, then release any
          // surplus. A world tour must not accumulate hidden billboards.
          const points = pointCollection.current!;
          const halos = cameraHalos.current!;
          const spare: { primitive: Cesium.PointPrimitive; halo: Cesium.Billboard }[] = [];
          let dirty = false;
          for (const [id, marker] of markers.current) {
            if (marker.kind !== "point" || !marker.halo || clusters.has(id)) continue;
            markers.current.delete(id);
            spare.push({ primitive: marker.primitive, halo: marker.halo });
            dirty = true;
          }
          for (const [id, count] of clusters) {
            const site = sites.get(id)!;
            const existing = markers.current.get(id);
            if (existing?.kind === "point" && existing.halo && existing.cluster === count &&
                existing.observation === site.observation) continue;
            const pair = existing?.kind === "point" && existing.halo ? existing : spare.pop();
            const primitive = pair?.primitive ?? addPoint(points, site.observation, site.position);
            const halo = pair?.halo ?? halos.add({
              id, position: site.position,
              disableDepthTestDistance: Infinity,
              scaleByDistance: new Cesium.NearFarScalar(1000, 1.1, 18000000, 0.95),
            });
            if (pair) {
              // Cesium also updates each existing pick target on id assignment.
              primitive.id = halo.id = id;
              primitive.position = halo.position = site.position;
            }
            const marker: PointMarker = {
              kind: "point", observation: site.observation, sample: site.sample, primitive, halo, cluster: count,
            };
            updateMarkerAppearance(marker, id === selectedId, latest.current.mode);
            primitive.pixelSize = count > 1 ? 11 : 7;
            if (count > 1 && !halo.ready) {
              primitive.color = halo.color;
              primitive.show = true;
              pendingClusters.add(marker);
            }
            markers.current.set(id, marker);
            dirty = true;
          }
          for (const { primitive, halo } of spare) {
            points.remove(primitive);
            halos.remove(halo);
          }
          if (host.current) {
            host.current.dataset.cameraMarkers = String(clusters.size);
            host.current.dataset.cameraClusters = String([...clusters.values()].filter(count => count > 1).length);
          }
          return dirty;
        }
        let renderModelChanges = false;
        function updateModel(model: AircraftModel, marker?: Marker) {
          const sample = marker?.sample;
          const shouldShow = Boolean(marker && sample);
          if (model.entity.show !== shouldShow) {
            model.entity.show = shouldShow;
            renderModelChanges = true;
          }
          if (!marker || !sample) return;
          const selected = model === selectedModel.current;
          const airframe = selected ? airframeFor(marker.observation)
            : isRotorcraft(marker.observation) ? "rotorcraft" : "plane";
          if ((model.airframe ?? "plane") !== airframe && model.entity.model) {
            model.airframe = airframe;
            // No remote or arbitrary file name can come from a provider.
            const url = airframe === "plane" ? (selected ? modelUrl : trafficModelUrl)
              : `/models/turboworld-${airframe}.glb`;
            model.entity.model.uri = new Cesium.ConstantProperty(url);
            if (selected) {
              mesh = undefined;
              nextMeshCheck = 0;
            }
            renderModelChanges = true;
          }
          const bank = reportedRoll(marker.observation);
          if (samePose(model.sample, sample) && bank === model.bank) return;
          model.sample = sample;
          model.bank = bank;
          const position = marker.primitive.position;
          model.position.setValue(position);
          modelAngles.heading = Cesium.Math.toRadians(
            (sample.heading ?? 0) - 90,
          );
          // Roll about the forward (+X) axis, leaving the cockpit horizon
          // and map projection alone. A new report may omit the old bank.
          modelAngles.roll = Cesium.Math.toRadians(bank ?? 0);
          model.orientation.setValue(
            Cesium.Transforms.headingPitchRollQuaternion(
              position,
              modelAngles,
              undefined,
              undefined,
              orientationScratch,
            ),
          );
          renderModelChanges = true;
        }
        // Sample on Cesium's frames so every rendered aircraft and the tracking
        // camera use the same clock, without a second render loop or timers.
        updateMotion = () => {
          if (document.hidden || viewer.isDestroyed()) return;
          if (qualityPending) syncQuality();
          const navigationComplete = navigation.current?.tick();
          const location = viewer.camera.positionCartographic;
          const polarView = needsPolarSurface(location.latitude, location.height, polar);
          if (polarView !== polar || (polar && northern !== (location.latitude > 0))) {
            polar = polarView;
            northern = location.latitude > 0;
            basemap.current?.setPolar(polar ? northern ? "north" : "south" : undefined);
            setTerrainQuality?.(latest.current.quality ?? "auto");
            setOverPole(polar);
          }
          // Reports use UTC. Renderer intervals must keep advancing across
          // device clock corrections and while reviewing a fixed timestamp.
          const now = Date.now();
          const elapsed = performance.now();
          // In a near-vertical regional view the entire atmosphere shell is
          // occluded. Skip its 256 × 256 mesh until the horizon can appear.
          const sky = viewer.scene.skyAtmosphere;
          if (softwareRenderer && sky) {
            sky.show = viewer.camera.positionCartographic.height > 1_600_000 ||
              viewer.camera.pitch > -1.4;
          }
          const { selectedId, mode } = latest.current;
          if (reduceTerrain && monitorTerrain(
            elapsed,
            (latest.current.quality ?? "auto") === "auto" &&
              !polar && !usesWholeEarth(latest.current.referenceRoute),
            cameraMoving || mode !== "orbit",
            !viewer.scene.globe.tilesLoaded,
            renderCount,
          )) reduceTerrain();
          const selectionChanged = selectedId !== lastSelectedId;
          const modeChanged = mode !== lastMode.current;
          // This runs after navigation and terrain monitoring. A new feed,
          // visibility change or camera movement invalidates the layout, so
          // those updates always go through on the next tick. Leave selected
          // aircraft, near views and tracking cameras at full cadence.
          if (mode === "orbit" && !selectedId && !selectionChanged && !modeChanged &&
              !cameraMoving && !cameraMarkersDirty && !sizeChanged &&
              !latest.current.paused && !reducedMotion.matches &&
              elapsed - lastDensityUpdate < 250 && elapsed - lastMotionSample < orbitSampleInterval(
                viewer.camera.positionCartographic.height,
                Math.max(viewer.scene.drawingBufferWidth, viewer.scene.drawingBufferHeight),
                fastestVisibleKnots,
              )) return;
          lastMotionSample = elapsed;
          renderModelChanges = false;
          let changed = false;
          let selectedMoved = false;
          const selected = selectedId
            ? markers.current.get(selectedId)
            : undefined;
          if (modeChanged || selectionChanged || sizeChanged) {
            const parent = host.current?.parentElement;
            const hud = mode !== "orbit" && selectedId
              ? parent?.querySelector(".cinema-flight-hud:not(.cinema-quake-hud)") ?? null : null;
            if (observedHud !== hud) {
              if (observedHud) resize?.unobserve(observedHud);
              if (hud) resize?.observe(hud);
              observedHud = hud;
            }
            const frustum = viewer.camera.frustum;
            frame = defaultFrame;
            if (hud && canvas.clientWidth <= 700 && canvas.clientHeight > canvas.clientWidth &&
                frustum instanceof Cesium.PerspectiveFrustum) {
              const box = canvas.getBoundingClientRect();
              const header = parent?.querySelector(".cinema-header")?.getBoundingClientRect();
              // Expanding the sheet is a DOM change. Slow WebGL frames can
              // trail it by seconds. Keep the Follow target clear in both
              // layouts without waiting for ResizeObserver to move the plane.
              const sheet = hud.getBoundingClientRect();
              const maxHeight = mode === "follow" && !hud.hasAttribute("data-folded")
                ? parseFloat(getComputedStyle(hud).getPropertyValue("--cinema-flight-open-height"))
                : 0;
              const bottom = Number.isFinite(maxHeight)
                ? Math.min(sheet.top, sheet.bottom - maxHeight) : sheet.top;
              frame = portraitTrackingFrame(box.height, Math.max(0, (header?.bottom ?? box.top) - box.top),
                Math.min(box.height, bottom - box.top), frustum.fovy ?? Math.PI / 3);
            }
          }
          const updateLayout = selectionChanged || modeChanged ||
            elapsed - lastDensityUpdate >= (cameraMoving ? 150 : 250);
          for (const [id, marker] of aircraftMarkers.current) {
            if (!updateLayout && id !== selectedId && !visibleAircraft.has(id)) continue;
            const track = tracks.current.get(id);
            const prior = marker.sample;
            const policy = latest.current.paused || latest.current.heldAircraftId === id ? "held"
              : reducedMotion.matches ? "reported" : "moving";
            if (
              !prior ||
              marker.sampledObservation !== marker.observation ||
              marker.sampledTrack !== track ||
              marker.policy !== policy ||
              (track?.current.sourceTimeMs != null && prior.mode !== "stale")
            ) {
              const sample = pointPosition(marker.observation, now, track, policy);
              // A ground report is a map symbol at its reported location.
              // The ellipsoid hides the far hemisphere, but local relief
              // must not bury a symbol with no measured geometric height.
              const depth = sample.height > 0 ? 550_000 : Number.POSITIVE_INFINITY;
              if (marker.primitive.disableDepthTestDistance !== depth)
                marker.primitive.disableDepthTestDistance = depth;
              marker.sample = sample;
              marker.sampledObservation = marker.observation;
              marker.sampledTrack = track;
              marker.policy = policy;
              if (!samePose(prior, sample)) {
                marker.primitive.position = Cesium.Cartesian3.fromDegrees(
                  sample.lon,
                  sample.lat,
                  sample.height,
                  undefined,
                  cartesianScratch,
                );
                if (marker === selected) selectedMoved = true;
                if (marker.primitive.show || marker === selected) changed = true;
              }
            }
          }
          if (updateLayout) {
            lastDensityUpdate = elapsed;
            if (cameraMarkersDirty || cameraMoving || selectionChanged || modeChanged) {
              cameraMarkersDirty = false;
              if (updateCameraClusters(selectedId)) changed = true;
            }
            updateDensity(now, selectedId);
          }
          if (selectionChanged && lastSelectedId) {
            const previous = markers.current.get(lastSelectedId);
            if (previous?.kind === "point" && updateMarkerAppearance(previous, false, mode)) {
              changed = true;
            }
          }
          if (
            selected?.kind === "point" &&
            // Regrouping above may have reassigned the pair to another site.
            markers.current.get(selected.observation.id) === selected &&
            (selectionChanged || modeChanged) &&
            updateMarkerAppearance(selected, true, mode)
          ) {
            changed = true;
          }
          if (
            !adaptiveModel &&
            (selectionChanged || elapsed - lastModelSelection >= 1000)
          ) {
            lastModelSelection = elapsed;
            const candidates: { id: string; distance: number }[] = [];
            // lookAt runs below, after this pass. On a jump the camera can
            // still be over the previous plane. Never load its traffic for
            // a frame at the new location.
            const nearbyCenter = mode !== "orbit" && selected?.kind === "aircraft"
              ? selected.primitive.position : viewer.camera.positionWC;
            for (const [id, marker] of aircraftMarkers.current) {
              if (id === selectedId || !visibleAircraft.has(id) || !marker.sample?.height ||
                  !Number.isFinite(marker.sample.heading)) continue;
              const distance = Cesium.Cartesian3.distanceSquared(
                nearbyCenter,
                marker.primitive.position,
              );
              if (distance < 25000 * 25000) candidates.push({ id, distance });
            }
            candidates.sort((a, b) => a.distance - b.distance);
            const visible = candidates.slice(0, 16);
            const visibleIds = new Set(visible.map(({ id }) => id));
            for (const [id, model] of nearbyAircraft.current) {
              if (!visibleIds.has(id)) {
                viewer.entities.remove(model.entity);
                nearbyAircraft.current.delete(id);
                renderModelChanges = true;
              }
            }
            for (const { id } of visible) {
              if (!nearbyAircraft.current.has(id)) {
                nearbyAircraft.current.set(
                  id,
                  addAircraftModel(viewer, {
                    id: `aircraft-model:${id}`,
                    model: {
                      uri: trafficModelUrl,
                      minimumPixelSize: 20,
                      maximumScale: 8,
                      shadows: Cesium.ShadowMode.DISABLED,
                    },
                  }),
                );
              }
            }
          }
          // Cesium reuses the selected entity. On an airframe change,
          // its old mesh can still be ready until the new URI is rendered.
          // Keep the new aircraft's icon visible through that transition.
          const family = airframeFor(selected?.observation);
          const changingType = (selectedModel.current?.airframe ?? "plane") !== family;
          if (mesh?.isDestroyed() || changingType) mesh = undefined;
          if (!adaptiveModel && mode === "follow" && !changingType && !mesh &&
              selectedModel.current && elapsed >= nextMeshCheck) {
            mesh = aircraftMesh(viewer.scene.primitives, selectedModel.current.entity);
            nextMeshCheck = elapsed + 200;
          }
          const showSelectedIcon = mode === "orbit" ||
            (mode === "follow" && (!mesh?.ready || !mesh.show ||
              !Number.isFinite(selected?.sample?.heading)));
          // Changing a billboard's texture hides it until the atlas upload
          // finishes. Keep the ready silhouette in place until the ring can
          // take over. Reuse one selection billboard across the entire scan.
          if (showSelectedIcon && selected?.kind === "aircraft" &&
              Number.isFinite(selected.sample?.heading) && aircraftCollection.current) {
            selectedIcon ??= {
              kind: "aircraft",
              observation: selected.observation,
              primitive: aircraftCollection.current.add({
                show: false, width: 48, height: 48,
                position: selected.primitive.position,
                disableDepthTestDistance: selected.primitive.disableDepthTestDistance,
                scaleByDistance: selected.primitive.scaleByDistance,
              }),
            };
            selectedIcon.observation = selected.observation;
            selectedIcon.sample = selected.sample;
            const ring = selectedIcon.primitive;
            ring.id = selectedId;
            ring.position = selected.primitive.position;
            if (setAircraftImage(selectedIcon, true, true, spriteSize.current)) changed = true;
            if (updateMarkerAppearance(selectedIcon, true, mode, ring.ready)) changed = true;
          } else if (selectedIcon?.primitive.show) {
            selectedIcon.primitive.show = false;
            changed = true;
          }
          for (const [id, marker] of aircraftMarkers.current) {
            const active = id === selectedId;
            const visible = active || visibleAircraft.has(id);
            const nearbyModel = nearbyAircraft.current.get(id);
            if (!visible && !marker.primitive.show && !nearbyModel) continue;
            const sprite = visible && (!active || showSelectedIcon);
            const ring = active && selectedIcon?.primitive.show ? selectedIcon.primitive : undefined;
            if (updateMarkerAppearance(marker, active, mode, sprite && !ring)) changed = true;
            if (sprite && marker.sample) {
              if (setAircraftImage(marker, false, Number.isFinite(marker.sample.heading), spriteSize.current)) changed = true;
              const rotation = aircraftScreenRotation(marker.sample, marker.primitive.position, viewer.camera);
              if (Math.abs(marker.primitive.rotation - rotation) > 0.002) {
                marker.primitive.rotation = rotation;
                changed = true;
              }
              if (ring) ring.rotation = marker.primitive.rotation;
            }
            if (nearbyModel) updateModel(nearbyModel, visible ? marker : undefined);
            const size =
              id === selectedId
                ? showSelectedIcon
                  ? Number.isFinite(marker.sample?.heading) ? 32 : 48
                  : 14
                : nearbyModel
                  ? 12
                  : mode === "orbit" ? 31 : 22;
            if (marker.primitive.width !== size) {
              marker.primitive.width = size;
              marker.primitive.height = size;
              changed = true;
            }
          }
          const selectedPosition = selected?.sample;
          const trackable =
            selected?.kind === "aircraft" &&
            selectedPosition &&
            selectedPosition.height > 0;
          const model = selectedModel.current;
          if (model) {
            const visibleModel =
              trackable && Number.isFinite(selectedPosition.heading) && mode === "follow" ? selected : undefined;
            updateModel(model, visibleModel);
            const label = frame.showLabel ? visibleModel?.observation.title ?? "" : "";
            if (selectedLabel.getValue() !== label) {
              selectedLabel.setValue(label);
              renderModelChanges = true;
            }
          }
          // Only run a rotor or propeller clip on existing Follow frames.
          // Report positions and timestamps use their own source clock.
          const spin = mode === "follow" && !showSelectedIcon && hasPropeller(family) &&
            !latest.current.paused && !reducedMotion.matches &&
            (selectedPosition?.mode === "estimated" || selectedPosition?.mode === "interpolated");
          if (clock.shouldAnimate !== spin) clock.shouldAnimate = spin;
          if (modeChanged && mode === "orbit")
            viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
          lastMode.current = mode;
          lastSelectedId = selectedId;
          if (
            trackable &&
            mode !== "orbit" &&
            (selectedMoved || modeChanged || selectionChanged || sizeChanged ||
              (mode === "follow" && changingType && Number.isFinite(selectedPosition.heading)))
          ) {
            if (modeChanged || selectionChanged) viewer.camera.cancelFlight();
            const target = Cesium.Cartesian3.fromDegrees(
              selectedPosition.lon,
              selectedPosition.lat,
              Math.max(40, selectedPosition.height),
              undefined,
              cartesianScratch,
            );
            const heading = Cesium.Math.toRadians(
              selectedPosition.heading ?? 0,
            );
            if (mode === "cockpit") {
              if (modeChanged)
                viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
              cockpitAngles.heading = heading;
              cockpitAngles.pitch = cockpitPitch(selectedPosition.height, frame.horizon);
              viewer.camera.setView({
                destination: target,
                orientation: cockpitAngles,
              });
            } else {
              followOffset.heading = heading + (Number.isFinite(selectedPosition.heading) ? quarterView : 0);
              const frustum = viewer.camera.frustum;
              followOffset.range = !adaptiveModel && Number.isFinite(selectedPosition.heading)
                && frustum instanceof Cesium.PerspectiveFrustum
                ? followRange(family, canvas.clientWidth, canvas.clientHeight, frustum.fovy) : 380;
              viewer.camera.lookAt(target, followOffset);
              if (frame.lift) viewer.camera.lookDown(frame.lift);
            }
            changed = true;
          }
          sizeChanged = false;
          if (changed || renderModelChanges) viewer.scene.requestRender();
          // Keep a completed camera step visible even if the renderer pauses
          // on this frame and there is no following 500 ms sample.
          if (host.current && (navigationComplete || selectionChanged || modeChanged || elapsed - lastTickDiagnostic >= 500)) {
            lastTickDiagnostic = elapsed;
            const { dataset } = host.current;
            dataset.renderCount = String(renderCount);
            dataset.view = JSON.stringify(viewOf(viewer));
            dataset.bufferWidth = String(viewer.scene.drawingBufferWidth);
            dataset.bufferHeight = String(viewer.scene.drawingBufferHeight);
            dataset.quality = latest.current.quality || "auto";
            dataset.nearbyModels = String(nearbyAircraft.current.size);
            dataset.aircraftIcons = String(aircraftMarkers.current.size);
            dataset.aircraft = String(tracks.current.size);
            dataset.cameraMode = mode;
            dataset.selectedAirframe = selected?.kind === "aircraft" ? family : "";
            dataset.selectedVisual = !selected || selected.kind !== "aircraft" || mode === "cockpit"
              ? "none" : showSelectedIcon ? "symbol" : "model";
            const selectedTrack = selectedId && tracks.current.get(selectedId);
            if (selectedTrack && selectedPosition && selected) {
              const cartesian = selected.primitive.position;
              const screen = mode !== "cockpit" ? project(cartesian) : undefined;
              dataset.motionSample = JSON.stringify({
                id: selectedId,
                lon: selectedPosition.lon,
                lat: selectedPosition.lat,
                sourceLon: selectedTrack.current.lon,
                sourceLat: selectedTrack.current.lat,
                sourceTime: selectedTrack.current.sourceTimeMs,
                mode: selectedPosition.mode,
                screenX: screen?.x,
                screenY: screen?.y,
              });
            } else delete dataset.motionSample;
          }
        };
        setReady(true);
        latest.current.onReady?.();
      } catch (error) {
        stopRenderer("The globe needs WebGL 2. Check your browser graphics settings and retry.", error);
      }
      return () => {
        disposed = true;
        framePacer?.cancel();
        stopContextListener?.();
        archive.current?.dispose();
        archive.current = undefined;
        basemap.current?.dispose();
        basemap.current = undefined;
        stopMotion();
        resize?.disconnect();
        stopTileListener?.();
        stopTerrainError?.();
        stopTerrainRecovery?.();
        stopHover?.();
        stopMoveStart?.();
        stopMoveEnd?.();
        if (qualitySettleTimer !== undefined) clearTimeout(qualitySettleTimer);
        window.removeEventListener("resize", resizeQuality);
        document.removeEventListener("visibilitychange", visibilityChanged);
        pointCollection.current = null;
        aircraftCollection.current = null;
        cameraHalos.current = null;
        trafficSnapshot.current = undefined;
        revealAircraft.current = () => {};
        aircraftMarkers.current.clear();
        nearbyAircraft.current.clear();
        applyQuality.current = null;
        selectedModel.current = null;
        flightTrail.current = null;
        navigation.current?.dispose();
        navigation.current = null;
        markers.current.clear();
        cameraSites.current.clear();
        tracks.current.clear();
        const closing = viewerRef.current;
        if (closing && !closing.isDestroyed()) {
          const canvas = closing.canvas;
          const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
          const events = closing.screenSpaceEventHandler;
          closing.destroy();
          if (events && !events.isDestroyed()) events.destroy();
          if (gl) {
            clearTerrainBuffers(Cesium.TerrainProvider as typeof Cesium.TerrainProvider & {
              getRegularGridAndSkirtIndicesAndEdgeIndices?: Function;
            }, gl);
            // Explicitly release the drawing buffer on phones with a small
            // context limit, including the last canvas kept by renderer scratch objects.
            if (!gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
          }
        }
        if (aircraftLighting && !aircraftLighting.isDestroyed()) aircraftLighting.destroy();
        viewerRef.current = null;
        clockViewModel.destroy();
      };
    }, []);

    useEffect(() => {
      const viewer = viewerRef.current;
      const points = pointCollection.current;
      const aircraft = aircraftCollection.current;
      const halos = cameraHalos.current;
      if (!ready || !viewer || !points || !aircraft || !halos) return;
      const now = Date.now();
      const { selectedId, mode } = latest.current;
      const cartesianScratch = new Cesium.Cartesian3();
      // Static markers are updated here when observations arrive. Only aircraft
      // position estimates and selection changes need to run on scene ticks.
      const located = props.items.filter(
        (item) =>
          Number.isFinite(item.lon) &&
          Number.isFinite(item.lat) &&
          Math.abs(item.lat) <= 90 &&
          Math.abs(item.lon) <= 180,
      );
      const flights = located.filter((item) => item.kind === "flights");
      tracks.current = createMotionTracks(tracks.current, flights, now);
      const ids = new Set(located.map((item) => item.id));
      for (const [id, marker] of markers.current) {
        if (!ids.has(id)) {
          if (marker.kind === "aircraft") {
            aircraft.remove(marker.primitive);
            aircraftMarkers.current.delete(id);
          } else {
            points.remove(marker.primitive);
            if (marker.halo) halos.remove(marker.halo);
          }
          markers.current.delete(id);
        }
      }
      const sites = new Map<string, CameraSite>();
      for (const item of located) {
        if (item.kind === "cameras") {
          const prior = cameraSites.current.get(item.id);
          if (prior?.observation === item) sites.set(item.id, prior);
          else {
            const sample = pointPosition(item, now);
            sites.set(item.id, {
              observation: item, sample,
              position: Cesium.Cartesian3.fromDegrees(sample.lon, sample.lat, sample.height),
            });
          }
          continue;
        }
        const existing = markers.current.get(item.id);
        if (existing) {
          if (existing.observation === item) continue;
          existing.observation = item;
          if (existing.kind === "point") {
            const sample = pointPosition(item, now);
            if (!samePose(existing.sample, sample)) {
              existing.primitive.position = Cesium.Cartesian3.fromDegrees(
                sample.lon,
                sample.lat,
                sample.height,
                undefined,
                cartesianScratch,
              );
              existing.sample = sample;
            }
            updateMarkerAppearance(existing, item.id === selectedId, mode);
          }
          continue;
        }
        if (item.kind === "flights") {
          const direction = flightDirection(item);
          const primitive = aircraft.add({
            id: item.id,
            position: Cesium.Cartesian3.fromDegrees(
              item.lon,
              item.lat,
              reportHeight(item),
            ),
            width: 26,
            height: 26,
            show: item.id === selectedId,
            color: colors.get("flights")?.fresh,
            rotation: -Cesium.Math.toRadians(direction.bearing ?? 0),
            // The ellipsoid occluder already rejects hidden centres. Keep a
            // horizon or terrain fragment from cutting a visible icon in half.
            disableDepthTestDistance: 550_000,
            scaleByDistance: new Cesium.NearFarScalar(
              500000,
              1.15,
              6000000,
              0.85,
            ),
          });
          const marker: AircraftMarker = {
            kind: "aircraft",
            observation: item,
            primitive,
          };
          setAircraftImage(marker, false, direction.bearing !== null, spriteSize.current);
          markers.current.set(item.id, marker);
          aircraftMarkers.current.set(item.id, marker);
          continue;
        }
        const sample = pointPosition(item, now);
        const position = Cesium.Cartesian3.fromDegrees(sample.lon, sample.lat, sample.height);
        const marker: PointMarker = {
          kind: "point", observation: item, sample, primitive: addPoint(points, item, position),
        };
        updateMarkerAppearance(marker, item.id === selectedId, mode);
        markers.current.set(item.id, marker);
      }
      cameraSites.current = sites;
      revealAircraft.current();
      viewer.scene.requestRender();
    }, [props.items, ready]);

    useEffect(() => {
      applyQuality.current?.();
    }, [props.quality, props.mode, props.referenceRoute, ready]);

    useEffect(() => {
      const viewer = viewerRef.current;
      if (!ready || !viewer || viewer.isDestroyed()) return;
      revealAircraft.current();
      if (props.referenceRoute) return showGlobeRoute(viewer, props.referenceRoute);
    }, [ready, props.referenceRoute]);

    const coverageLat = props.coverageCenter?.lat;
    const coverageLon = props.coverageCenter?.lon;
    useEffect(() => {
      const viewer = viewerRef.current;
      if (
        !ready ||
        !viewer ||
        coverageLat === undefined ||
        coverageLon === undefined
      )
        return;
      const outline = flightCoverageOutline({
        lat: coverageLat,
        lon: coverageLon,
      });
      const segments = outline.features[0]?.geometry.coordinates;
      if (!segments?.length) return;
      const { scene } = viewer;
      if (!Cesium.GroundPolylinePrimitive.isSupported(scene)) return;
      const ring = scene.groundPrimitives.add(
        new Cesium.GroundPolylinePrimitive({
          geometryInstances: segments.map(
            (segment) =>
              new Cesium.GeometryInstance({
                geometry: new Cesium.GroundPolylineGeometry({
                  positions: segment.map(([lon, lat]) =>
                    Cesium.Cartesian3.fromDegrees(lon, lat),
                  ),
                  width: 3,
                }),
              }),
          ),
          appearance: new Cesium.PolylineMaterialAppearance({
            material: Cesium.Material.fromType(
              Cesium.Material.PolylineOutlineType,
              {
                color:
                  Cesium.Color.fromCssColorString("#98eef6").withAlpha(0.78),
                outlineColor:
                  Cesium.Color.fromCssColorString("#102835").withAlpha(0.75),
                outlineWidth: 1,
              },
            ),
          }),
          allowPicking: false,
          classificationType: Cesium.ClassificationType.TERRAIN,
        }),
      );
      const boundary = circleCoordinates(
        coverageLat,
        coverageLon,
        flightRadiusKm,
      );
      const [labelLon, labelLat] = boundary[Math.floor(boundary.length / 4)];
      const label = viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(labelLon, labelLat),
        label: {
          text: "250 nm scan",
          font: "500 12px Inter, sans-serif",
          fillColor: Cesium.Color.fromCssColorString("#b2f3ff"),
          outlineColor: Cesium.Color.fromCssColorString("#071823"),
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          horizontalOrigin: Cesium.HorizontalOrigin.RIGHT,
          pixelOffset: new Cesium.Cartesian2(-10, 0),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
            250000,
            7000000,
          ),
        },
      });
      const element = host.current;
      if (element)
        element.dataset.coverageCenter = `${coverageLat},${coverageLon}`;
      scene.requestRender();
      return () => {
        if (element) delete element.dataset.coverageCenter;
        if (viewer.isDestroyed()) return;
        scene.groundPrimitives.remove(ring);
        viewer.entities.remove(label);
        scene.requestRender();
      };
    }, [coverageLat, coverageLon, ready]);

    useEffect(() => {
      const viewer = viewerRef.current;
      const trail = flightTrail.current;
      if (!ready || !viewer || !trail) return;
      trail.removeAll();
      const segments =
        props.track && props.selectedId
          ? observedFlightSegments(props.track, props.selectedId)
          : [];
      for (const segment of segments) {
        trail.add({
          positions: segment.map((sample) =>
            Cesium.Cartesian3.fromDegrees(
              sample.lon,
              sample.lat,
              reportHeight(sample),
            ),
          ),
          width: 3,
          material: Cesium.Material.fromType("Color", {
            color: Cesium.Color.fromCssColorString("#65e6c1"),
          }),
        });
      }
      if (host.current)
        host.current.dataset.trailSegments = String(segments.length);
      viewer.scene.requestRender();
    }, [props.selectedId, props.track, ready]);

    useEffect(() => {
      const viewer = viewerRef.current;
      const target = props.freeTarget;
      if (!ready || !viewer || !target) return;
      navigation.current?.cancel();
      const marker = aircraftMarkers.current.get(target.id);
      return frameFreeView(viewer, target.lon, target.lat, marker ? reportHeight(marker.observation) : 0);
    }, [props.freeTarget, ready]);

    useEffect(() => {
      if (ready) archive.current?.setDates(props.imageryDate, props.imageryCompareDate);
    }, [props.imageryDate, props.imageryCompareDate, ready]);

    const radarLayer = useRef<Cesium.ImageryLayer | undefined>(undefined);
    useEffect(() => {
      const viewer = viewerRef.current;
      if (!ready || !viewer || !props.radarUrl) return;
      const provider = new Cesium.UrlTemplateImageryProvider({
        url: props.radarUrl,
        tilingScheme: new Cesium.WebMercatorTilingScheme(),
        tileWidth: 256,
        tileHeight: 256,
        maximumLevel: radarTileMaxZoom,
        enablePickFeatures: false,
        credit: new Cesium.Credit(
          '<a href="https://www.rainviewer.com/" target="_blank" rel="noreferrer">RainViewer</a>',
        ),
      });
      latest.current.onRadarTileError?.(false);
      const removeError = provider.errorEvent.addEventListener(() => {
        latest.current.onRadarTileError?.(true);
      });
      const layer = viewer.imageryLayers.addImageryProvider(provider);
      layer.alpha = latest.current.radarOpacity ?? 0.62;
      radarLayer.current = layer;
      viewer.scene.requestRender();
      return () => {
        removeError();
        radarLayer.current = undefined;
        if (!viewer.isDestroyed()) {
          viewer.imageryLayers.remove(layer);
          viewer.scene.requestRender();
        }
      };
    }, [props.radarUrl, props.radarAttempt, ready]);

    useEffect(() => {
      const viewer = viewerRef.current;
      const layer = radarLayer.current;
      if (!viewer || !layer) return;
      layer.alpha = props.radarOpacity ?? 0.62;
      viewer.scene.requestRender();
    }, [props.radarOpacity]);

    useEffect(() => {
      if (ready) archive.current?.setSplit(props.imagerySplit ?? 0.5);
    }, [props.imagerySplit, ready]);

    useEffect(() => {
      const viewer = viewerRef.current;
      if (!ready || !viewer) return;
      let stopped = false;
      if (stormSource.current) {
        viewer.dataSources.remove(stormSource.current, true);
        stormSource.current = null;
      }
      if (props.stormData?.features.length) {
        Cesium.GeoJsonDataSource.load(props.stormData, {
          stroke: Cesium.Color.fromCssColorString("#ffbb77"),
          strokeWidth: 3,
          fill: Cesium.Color.fromCssColorString("#ffac62").withAlpha(0.18),
          markerColor: Cesium.Color.fromCssColorString("#ffd6ab"),
          markerSize: 18,
          clampToGround: true,
        })
          .then((source) => {
            if (stopped || viewer.isDestroyed()) return;
            stormSource.current = source;
            viewer.dataSources.add(source);
            viewer.scene.requestRender();
          })
          .catch(() => {
            if (!stopped)
              latest.current.onError?.("Storm geometry could not be drawn.");
          });
      }
      return () => {
        stopped = true;
      };
    }, [props.stormData, ready]);

    return (
      <div
        className="immersive-globe"
        ref={host}
        role="region"
        aria-label="TurboWorld 3D satellite globe"
      >
        <div
          className="immersive-marker-label"
          ref={hoverLabel}
          aria-hidden="true"
          hidden
        />
        {!surfaceVisible && !failure && (
          <div className="immersive-globe-loading" role="status">
            <i aria-hidden="true" />
            Loading map imagery…
          </div>
        )}
        {showOrbitOverlay && OrbitOverlay && viewerRef.current && (
          <OrbitOverlay
            viewer={viewerRef.current}
            position={props.satellitePosition}
            held={props.satelliteHeld ?? false}
            orbitPath={props.orbitPath}
          />
        )}
        {failure && (
          <div className="immersive-globe-failure" role="alert">
            <strong>3D scene unavailable</strong>
            <p>{failure}</p>
          </div>
        )}
        {ready && (
          <span className="immersive-terrain-status">
            {showOrbitOverlay && orbitOverlayUnavailable
              ? "Space overlay unavailable"
              : tilesLoading
                ? "Loading detailed imagery…"
                : overPole ? "Polar overview · WGS84"
                : usesWholeEarth(props.referenceRoute) ? "Route overview · WGS84" : terrainState}
            {adaptiveMarkers && " · adaptive aircraft markers"}
          </span>
        )}
      </div>
    );
  },
);
export default ImmersiveGlobe;
