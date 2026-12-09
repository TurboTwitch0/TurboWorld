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
import { imageryForDate } from "./satelliteImagery";
import { effectiveGlobeQuality, globePixelRatio } from "./globeQuality.js";
import { aircraftSprite } from "./aircraftSprite";
import { aircraftPriority, aircraftSpacing, selectMapAircraft } from "./aircraftDensity.js";
import { isContinuousWebcam } from "./cameras";
import { observedFlightSegments } from "./observedFlightTrail.js";
import { attachGlobeBasemap, type BasemapStatus } from "./globeBasemap";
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
export type GlobeTraffic = { shown: number; inView: number; nearest: Observation[] };
export type ImmersiveGlobeHandle = {
  flyTo: (view: GlobeView & { duration?: number }) => void;
  getView: () => GlobeView | undefined;
  getMapCenter: () => { lat: number; lon: number } | undefined;
  getTraffic: () => GlobeTraffic | undefined;
  zoomBy: (factor: number) => void;
  retryImagery: () => void;
};
export type GlobeQuality = "4k" | "native" | "speed" | "auto";
export type ImmersiveGlobeProps = {
  items: Observation[];
  selectedId?: string;
  onSelect: (observation: Observation) => void;
  mode: "orbit" | "follow" | "cockpit";
  quality?: GlobeQuality;
  track?: Observation[];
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
  onViewChange?: (view: GlobeView) => void;
  onMoveStart?: () => void;
  onMoveEnd?: (view: GlobeView) => void;
  onError?: (message: string) => void;
  onBasemapStatus?: (status: BasemapStatus) => void;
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
};
type AircraftMarker = {
  kind: "aircraft";
  observation: Observation;
  primitive: Cesium.Billboard;
  sampledObservation?: Observation;
  sampledTrack?: FlightTrack;
  sample?: PositionSample;
};
type Marker = PointMarker | AircraftMarker;
type AircraftModel = {
  entity: Cesium.Entity;
  position: Cesium.ConstantPositionProperty;
  orientation: Cesium.ConstantProperty;
  sample?: PositionSample;
};
const elevationService =
  "https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer";
const modelUrl = "/models/turboworld-aircraft.glb";
const ordinaryAircraftImage = () => aircraftSprite();
const selectedAircraftImage = () => aircraftSprite(true);
function cameraHalo() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const glow = ctx.createRadialGradient(48, 48, 6, 48, 48, 46);
  glow.addColorStop(0, "rgba(255,255,255,0.65)");
  glow.addColorStop(0.42, "rgba(255,255,255,0.38)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 96, 96);
  ctx.beginPath();
  ctx.arc(48, 48, 19, 0, Math.PI * 2);
  ctx.strokeStyle = "white";
  ctx.lineWidth = 3.5;
  ctx.stroke();
  return canvas;
}
function setAircraftImage(billboard: Cesium.Billboard, selected: boolean) {
  const key = selected ? "selected-aircraft-plane" : "aircraft-plane";
  if (billboard.image === key) return false;
  // Canvas images need an explicit shared key to reuse the atlas texture.
  billboard.setImage(
    key,
    selected ? selectedAircraftImage : ordinaryAircraftImage,
  );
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
function markerColors(hex: string) {
  const color = Cesium.Color.fromCssColorString(hex);
  return { fresh: color.withAlpha(0.98), stale: color.withAlpha(0.58) };
}
const colors = new Map(
  Object.entries(kindColors).map(([kind, hex]) => [kind, markerColors(hex)]),
);
const defaultColors = markerColors("#91cfe7");
const selectedColors = markerColors("#ffffff");
const liveCameraColors = markerColors("#69ffbc");
const otherCameraColors = markerColors("#91dcff");

function updateMarkerAppearance(
  marker: Marker,
  active: boolean,
  mode: ImmersiveGlobeProps["mode"],
  eligible = true,
) {
  const show = eligible && (!active || mode !== "cockpit");
  const palette = active
    ? selectedColors
    : marker.observation.kind === "cameras"
      ? isContinuousWebcam(marker.observation) ? liveCameraColors : otherCameraColors
      : (colors.get(marker.observation.kind) ?? defaultColors);
  const color = marker.sample?.mode === "stale" ? palette.stale : palette.fresh;
  const { primitive } = marker;
  if (primitive.show === show && Cesium.Color.equals(primitive.color, color))
    return false;
  primitive.show = show;
  primitive.color = color;
  if (marker.kind === "point" && marker.halo) {
    marker.halo.show = show;
    marker.halo.color = color;
    marker.halo.width = marker.halo.height = active ? 46 : 35;
  }
  return true;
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
function pickMapCenter(viewer: Cesium.Viewer) {
  const { camera, scene } = viewer;
  const center = new Cesium.Cartesian2(
    scene.canvas.clientWidth / 2,
    scene.canvas.clientHeight / 2,
  );
  const ray = camera.getPickRay(center);
  return (
    ray &&
    (scene.globe.pick(ray, scene) ??
      camera.pickEllipsoid(center, scene.globe.ellipsoid))
  );
}
function pointPosition(item: Observation, now: number, track?: FlightTrack) {
  if (track) {
    const sampled = sampleAircraft(track, now);
    return { ...sampled, height: reportHeight(item) };
  }
  return {
    lon: item.lon,
    lat: item.lat,
    heading: 0,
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
function historicalImagery(date: string) {
  const imagery = imageryForDate(date);
  if (!imagery) return undefined;
  return new Cesium.UrlTemplateImageryProvider({
    url: imagery.url,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    maximumLevel: 9,
    tileWidth: 256,
    tileHeight: 256,
    credit: imagery.attribution,
  });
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

const ImmersiveGlobe = forwardRef<ImmersiveGlobeHandle, ImmersiveGlobeProps>(
  function ImmersiveGlobe(props, ref) {
    const host = useRef<HTMLDivElement>(null);
    const hoverLabel = useRef<HTMLDivElement>(null);
    const viewerRef = useRef<Cesium.Viewer | null>(null);
    const latest = useRef(props);
    latest.current = props;
    const markers = useRef(new Map<string, Marker>());
    const aircraftMarkers = useRef(new Map<string, AircraftMarker>());
    const tracks = useRef(new Map<string, FlightTrack>());
    const pointCollection = useRef<Cesium.PointPrimitiveCollection | null>(
      null,
    );
    const aircraftCollection = useRef<Cesium.BillboardCollection | null>(null);
    const cameraHalos = useRef<Cesium.BillboardCollection | null>(null);
    const revealAircraft = useRef<() => void>(() => {});
    const trafficSnapshot = useRef<GlobeTraffic | undefined>(undefined);
    const nearbyAircraft = useRef(new Map<string, AircraftModel>());
    const applyQuality = useRef<(() => void) | null>(null);
    const selectedModel = useRef<AircraftModel | null>(null);
    const flightTrail = useRef<Cesium.PolylineCollection | null>(null);
    const stormSource = useRef<Cesium.GeoJsonDataSource | null>(null);
    const lastMode = useRef(props.mode);
    const [ready, setReady] = useState(false);
    const [failure, setFailure] = useState("");
    const [terrainState, setTerrainState] = useState("Loading terrain");
    const [tilesLoading, setTilesLoading] = useState(true);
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
        retryImagery() {
          void basemap.current?.retry();
        },
        flyTo(view) {
          const viewer = viewerRef.current;
          if (!viewer || viewer.isDestroyed()) return;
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
          return trafficSnapshot.current;
        },
        zoomBy(factor) {
          const viewer = viewerRef.current;
          if (
            !viewer ||
            viewer.isDestroyed() ||
            !Number.isFinite(factor) ||
            factor <= 0 ||
            factor === 1
          )
            return;
          const { camera, scene } = viewer;
          const target = pickMapCenter(viewer);
          const range = target
            ? Cesium.Cartesian3.distance(camera.positionWC, target)
            : Math.max(0, camera.positionCartographic.height);
          const { minimumZoomDistance, maximumZoomDistance } =
            scene.screenSpaceCameraController;
          const nextRange = Cesium.Math.clamp(
            range / factor,
            Math.min(range, minimumZoomDistance),
            Math.max(range, maximumZoomDistance),
          );
          camera.cancelFlight();
          camera.moveForward(range - nextRange);
          scene.requestRender();
        },
      }),
      [],
    );

    useEffect(() => {
      if (!host.current) return;
      let viewer: Cesium.Viewer;
      let disposed = false;
      let updateMotion: (() => void) | undefined;
      const clock = new Cesium.Clock();
      // Register before the viewer, which also listens to this clock to
      // update its model and label visualizers before drawing a frame.
      const stopMotion = clock.onTick.addEventListener(() => updateMotion?.());
      const clockViewModel = new Cesium.ClockViewModel(clock);
      let resize: ResizeObserver | undefined;
      let stopTileListener: (() => void) | undefined;
      let stopHover: (() => void) | undefined;
      let stopMoveStart: (() => void) | undefined;
      let stopMoveEnd: (() => void) | undefined;
      let cameraMoving = false;
      let qualitySettleTimer: ReturnType<typeof setTimeout> | undefined;
      const resizeQuality = () => applyQuality.current?.();
      Cesium.Ion.defaultAccessToken = "";
      try {
        viewer = new Cesium.Viewer(host.current, {
          clockViewModel,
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
        const gl =
          viewer.scene.canvas.getContext("webgl2") ||
          viewer.scene.canvas.getContext("webgl");
        const rendererInfo = gl?.getExtension("WEBGL_debug_renderer_info");
        const renderer =
          rendererInfo && gl
            ? String(gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL))
            : "";
        const softwareRenderer = /swiftshader|llvmpipe|software/i.test(
          renderer,
        );
        const adaptiveModel = /swiftshader/i.test(renderer);
        setAdaptiveMarkers(adaptiveModel);
        if (host.current)
          host.current.dataset.renderingMode = softwareRenderer
            ? "adaptive-software"
            : "hardware";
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
        applyQuality.current = () => {
          if (!host.current || viewer.isDestroyed()) return;
          const { quality = "4k", mode } = latest.current;
          const effective = effectiveGlobeQuality(quality, mode, cameraMoving);
          const { clientWidth, clientHeight } = viewer.scene.canvas;
          const ratio = globePixelRatio(
            clientWidth,
            clientHeight,
            window.devicePixelRatio || 1,
            effective,
            maximumDimension,
          );
          viewer.resolutionScale = ratio / (window.devicePixelRatio || 1);
          viewer.scene.globe.maximumScreenSpaceError =
            effective === "speed" ? 3 : 1.5;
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
        applyQuality.current();
        viewer.targetFrameRate = softwareRenderer ? 15 : 30;
        viewer.scene.globe.baseColor =
          Cesium.Color.fromCssColorString("#10212c");
        viewer.scene.globe.depthTestAgainstTerrain = true;
        viewer.scene.globe.tileCacheSize = 256;
        viewer.scene.globe.loadingDescendantLimit = 4;
        viewer.scene.globe.preloadAncestors = false;
        stopTileListener =
          viewer.scene.globe.tileLoadProgressEvent.addEventListener(
            (pending: number) => {
              if (!disposed) setTilesLoading(pending > 0);
            },
          );
        viewer.scene.postProcessStages.fxaa.enabled = false;
        viewer.scene.fog.renderable = false;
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
        aircraftCollection.current = viewer.scene.primitives.add(
          new Cesium.BillboardCollection(),
        );
        cameraHalos.current = viewer.scene.primitives.add(
          new Cesium.BillboardCollection(),
        );
        flightTrail.current = viewer.scene.primitives.add(
          new Cesium.PolylineCollection(),
        );
        selectedModel.current = addAircraftModel(viewer, {
          id: "turboworld-selected-aircraft",
          show: false,
          model: {
            show: !adaptiveModel,
            uri: modelUrl,
            minimumPixelSize: 72,
            maximumScale: 12,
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
            pixelOffset: new Cesium.Cartesian2(0, -38),
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
              0,
              250000,
            ),
            disableDepthTestDistance: Infinity,
          },
        });
        let renderCount = 0;
        viewer.scene.postRender.addEventListener(() => {
          renderCount++;
        });
        basemap.current = attachGlobeBasemap(viewer, (status) => {
          if (!disposed) latest.current.onBasemapStatus?.(status);
        });
        Cesium.ArcGISTiledElevationTerrainProvider.fromUrl(elevationService)
          .then((provider) => {
            if (disposed) return;
            viewer.terrainProvider = provider;
            viewer.scene.requestRender();
            setTerrainState("3D terrain");
          })
          .catch(() => {
            if (!disposed)
              setTerrainState("Globe surface · elevation unavailable");
          });
        const canvas = viewer.canvas;
        const occluder = new Cesium.EllipsoidalOccluder(viewer.scene.globe.ellipsoid);
        const screenPoint = new Cesium.Cartesian2();
        let pointerType = "mouse";
        function pickObservation(position: Cesium.Cartesian2) {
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
          if (id === selectedModel.current?.entity)
            return markers.current.get(latest.current.selectedId || "")
              ?.observation;
        }
        viewer.screenSpaceEventHandler.setInputAction(
          (event: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
            const observation = pickObservation(event.position) ||
              (pointerType === "touch" && nearestTouchTarget(event.position));
            if (observation) latest.current.onSelect(observation);
          },
          Cesium.ScreenSpaceEventType.LEFT_CLICK,
        );
        function nearestTouchTarget(position: Cesium.Cartesian2) {
          let closest: Observation | undefined;
          let bestDistance = 22 * 22;
          occluder.cameraPosition = viewer.camera.positionWC;
          for (const { primitive, observation } of markers.current.values()) {
            if (!primitive.show || !occluder.isPointVisible(primitive.position)) continue;
            const point = viewer.scene.cartesianToCanvasCoordinates(primitive.position, screenPoint);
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
            if (!item) return;
            const label = hoverLabel.current;
            label.textContent = item.title;
            label.hidden = false;
            label.style.left = `${Math.min(x + 14, Math.max(6, canvas.clientWidth - label.offsetWidth - 6))}px`;
            label.style.top = `${Math.max(6, y - label.offsetHeight - 10)}px`;
            canvas.style.cursor = "pointer";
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
        let lastCameraEmit = 0;
        viewer.camera.changed.addEventListener(() => {
          if (!hoverLabel.current?.hidden) dismissHover();
          if (Date.now() - lastCameraEmit < 500) return;
          lastCameraEmit = Date.now();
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
          latest.current.onMoveEnd?.(viewOf(viewer));
        });
        viewer.scene.renderError.addEventListener(
          (_scene: Cesium.Scene, error: Error) => {
            if (disposed) return;
            latest.current.onError?.(
              error?.message || "The 3D scene could not render on this device.",
            );
          },
        );
        resize = new ResizeObserver(() => {
          if (!disposed) {
            applyQuality.current?.();
          }
        });
        resize.observe(host.current);
        window.addEventListener("resize", resizeQuality);
        const cartesianScratch = new Cesium.Cartesian3();
        const orientationScratch = new Cesium.Quaternion();
        const modelAngles = new Cesium.HeadingPitchRoll();
        const followOffset = new Cesium.HeadingPitchRange(0, -0.3, 380);
        const cockpitAngles = {
          heading: 0,
          pitch: Cesium.Math.toRadians(-2),
          roll: 0,
        };
        const selectedLabel = new Cesium.ConstantProperty("");
        if (selectedModel.current.entity.label)
          selectedModel.current.entity.label.text = selectedLabel;
        let lastTickDiagnostic = 0;
        let lastModelSelection = -Infinity;
        let lastSelectedId: string | undefined;
        let lastDensityUpdate = -Infinity;
        let visibleAircraft = new Set<string>();
        revealAircraft.current = () => { lastDensityUpdate = -Infinity; };
        function updateDensity(now: number, selectedId?: string) {
          const { canvas, camera, scene } = viewer;
          const width = canvas.clientWidth;
          const height = canvas.clientHeight;
          const compact = width <= 700;
          const zoom = Math.log2(28_000_000 / Math.max(30, camera.positionCartographic.height));
          occluder.cameraPosition = camera.positionWC;
          const candidates = [];
          for (const [id, marker] of aircraftMarkers.current) {
            const position = marker.primitive.position;
            if (!occluder.isPointVisible(position)) continue;
            const point = scene.cartesianToCanvasCoordinates(position, screenPoint);
            if (!point || point.x < 0 || point.y < 0 || point.x > width || point.y > height) continue;
            candidates.push({ id, x: point.x, y: point.y, priority: aircraftPriority(marker.observation, now) });
          }
          const overview = zoom < 5.5;
          visibleAircraft = selectMapAircraft(candidates, {
            width,
            height,
            spacing: aircraftSpacing(zoom, compact),
            maxVisible: overview ? (compact ? 18 : 42) : (compact ? 55 : 145),
            selectedId,
          });
          const shown = candidates.filter(({ id }) => visibleAircraft.has(id));
          const centerX = width / 2;
          const centerY = height / 2;
          const distance = ({ x, y }: { x: number; y: number }) =>
            (x - centerX) ** 2 + (y - centerY) ** 2;
          trafficSnapshot.current = {
            shown: shown.length,
            inView: candidates.length,
            nearest: shown.sort((a, b) => distance(a) - distance(b)).slice(0, 8)
              .flatMap(({ id }) => {
                const item = aircraftMarkers.current.get(id)?.observation;
                return item ? [item] : [];
              }),
          };
          if (host.current) {
            host.current.dataset.shownAircraft = String(visibleAircraft.size);
            host.current.dataset.inViewAircraft = String(candidates.length);
          }
        }
        let renderModelChanges = false;
        function updateModel(model: AircraftModel, marker?: Marker) {
          const sample = marker?.sample;
          const shouldShow = Boolean(marker && sample);
          if (model.entity.show !== shouldShow) {
            model.entity.show = shouldShow;
            renderModelChanges = true;
          }
          if (!marker || !sample || samePose(model.sample, sample)) return;
          model.sample = sample;
          const position = marker.primitive.position;
          model.position.setValue(position);
          modelAngles.heading = Cesium.Math.toRadians(
            (sample.heading ?? 0) - 90,
          );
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
          const now = Date.now();
          const { selectedId, mode } = latest.current;
          const selectionChanged = selectedId !== lastSelectedId;
          const modeChanged = mode !== lastMode.current;
          renderModelChanges = false;
          let changed = false;
          let selectedMoved = false;
          const selected = selectedId
            ? markers.current.get(selectedId)
            : undefined;
          const showSelectedIcon =
            mode === "orbit" || (mode === "follow" && adaptiveModel);
          for (const [id, marker] of aircraftMarkers.current) {
            const track = tracks.current.get(id);
            const prior = marker.sample;
            if (
              !prior ||
              marker.sampledObservation !== marker.observation ||
              marker.sampledTrack !== track ||
              (track?.current.sourceTimeMs != null && prior.mode !== "stale")
            ) {
              const sample = pointPosition(marker.observation, now, track);
              marker.sample = sample;
              marker.sampledObservation = marker.observation;
              marker.sampledTrack = track;
              if (!samePose(prior, sample)) {
                marker.primitive.position = Cesium.Cartesian3.fromDegrees(
                  sample.lon,
                  sample.lat,
                  sample.height,
                  undefined,
                  cartesianScratch,
                );
                marker.primitive.rotation = -Cesium.Math.toRadians(
                  sample.heading ?? 0,
                );
                if (marker === selected) selectedMoved = true;
                changed = true;
              }
            }
          }
          if (selectionChanged || modeChanged || now - lastDensityUpdate >= 250) {
            lastDensityUpdate = now;
            updateDensity(now, selectedId);
          }
          if (selectionChanged && lastSelectedId) {
            const previous = markers.current.get(lastSelectedId);
            if (previous?.kind === "aircraft") {
              if (setAircraftImage(previous.primitive, false)) changed = true;
            } else if (
              previous && updateMarkerAppearance(previous, false, mode)
            ) {
              changed = true;
            }
          }
          if (selected?.kind === "aircraft") {
            if (setAircraftImage(selected.primitive, showSelectedIcon))
              changed = true;
          } else if (
            selected &&
            (selectionChanged || modeChanged) &&
            updateMarkerAppearance(selected, true, mode)
          ) {
            changed = true;
          }
          if (
            !adaptiveModel &&
            (selectionChanged || now - lastModelSelection >= 1000)
          ) {
            lastModelSelection = now;
            const candidates: { id: string; distance: number }[] = [];
            for (const [id, marker] of aircraftMarkers.current) {
              if (id === selectedId || !visibleAircraft.has(id) || !marker.sample?.height) continue;
              const distance = Cesium.Cartesian3.distanceSquared(
                viewer.camera.positionWC,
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
                      uri: modelUrl,
                      minimumPixelSize: 20,
                      maximumScale: 8,
                      shadows: Cesium.ShadowMode.DISABLED,
                    },
                  }),
                );
              }
            }
          }
          for (const [id, marker] of aircraftMarkers.current) {
            const active = id === selectedId;
            const visible = active || visibleAircraft.has(id);
            if (updateMarkerAppearance(marker, active, mode, visible)) changed = true;
            const nearbyModel = nearbyAircraft.current.get(id);
            if (nearbyModel) updateModel(nearbyModel, visible ? marker : undefined);
            const size =
              id === selectedId
                ? showSelectedIcon
                  ? 48
                  : 14
                : nearbyModel
                  ? 12
                  : 26;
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
              trackable && mode !== "cockpit" ? selected : undefined;
            updateModel(model, visibleModel);
            const label = visibleModel?.observation.title ?? "";
            if (selectedLabel.getValue() !== label) {
              selectedLabel.setValue(label);
              renderModelChanges = true;
            }
          }
          if (modeChanged && mode === "orbit")
            viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
          lastMode.current = mode;
          lastSelectedId = selectedId;
          if (
            trackable &&
            mode !== "orbit" &&
            (selectedMoved || modeChanged || selectionChanged)
          ) {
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
              viewer.camera.setView({
                destination: target,
                orientation: cockpitAngles,
              });
            } else {
              followOffset.heading = heading;
              viewer.camera.lookAt(target, followOffset);
            }
            changed = true;
          }
          if (changed || renderModelChanges) viewer.scene.requestRender();
          if (host.current && now - lastTickDiagnostic >= 500) {
            lastTickDiagnostic = now;
            const { dataset } = host.current;
            dataset.renderCount = String(renderCount);
            dataset.view = JSON.stringify(viewOf(viewer));
            dataset.bufferWidth = String(viewer.scene.drawingBufferWidth);
            dataset.bufferHeight = String(viewer.scene.drawingBufferHeight);
            dataset.quality = latest.current.quality || "4k";
            dataset.nearbyModels = String(nearbyAircraft.current.size);
            dataset.aircraftIcons = String(
              aircraftCollection.current?.length || 0,
            );
            dataset.tilesLoaded = String(viewer.scene.globe.tilesLoaded);
            dataset.aircraft = String(tracks.current.size);
            dataset.cameraMode = mode;
            const selectedTrack = selectedId && tracks.current.get(selectedId);
            if (selectedTrack && selectedPosition && selected) {
              const cartesian = selected.primitive.position;
              let screen: Cesium.Cartesian2 | undefined;
              if (
                mode !== "cockpit" &&
                Cesium.Cartesian3.distanceSquared(
                  cartesian,
                  viewer.camera.positionWC,
                ) > 1
              ) {
                try {
                  screen = Cesium.SceneTransforms.worldToWindowCoordinates(
                    viewer.scene,
                    cartesian,
                  );
                } catch {
                  // Diagnostic projection can be undefined during camera transitions.
                }
              }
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
        setFailure(
          error instanceof Error
            ? error.message
            : "3D rendering is unavailable on this device.",
        );
        latest.current.onError?.("3D rendering is unavailable on this device.");
      }
      return () => {
        disposed = true;
        basemap.current?.dispose();
        basemap.current = undefined;
        stopMotion();
        resize?.disconnect();
        stopTileListener?.();
        stopHover?.();
        stopMoveStart?.();
        stopMoveEnd?.();
        if (qualitySettleTimer !== undefined) clearTimeout(qualitySettleTimer);
        window.removeEventListener("resize", resizeQuality);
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
        markers.current.clear();
        tracks.current.clear();
        if (viewerRef.current && !viewerRef.current.isDestroyed())
          viewerRef.current.destroy();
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
      for (const item of located) {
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
              if (existing.halo) existing.halo.position = existing.primitive.position;
            }
            updateMarkerAppearance(existing, item.id === selectedId, mode);
          }
          continue;
        }
        if (item.kind === "flights") {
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
            alignedAxis: Cesium.Cartesian3.UNIT_Z,
            rotation: -Cesium.Math.toRadians(
              Number(item.details?.heading) || 0,
            ),
            disableDepthTestDistance: 0,
            scaleByDistance: new Cesium.NearFarScalar(
              500000,
              1.15,
              6000000,
              0.75,
            ),
          });
          setAircraftImage(primitive, false);
          const marker: AircraftMarker = {
            kind: "aircraft",
            observation: item,
            primitive,
          };
          markers.current.set(item.id, marker);
          aircraftMarkers.current.set(item.id, marker);
          continue;
        }
        const sample = pointPosition(item, now);
        const primitive = points.add({
          id: item.id,
          position: Cesium.Cartesian3.fromDegrees(
            sample.lon,
            sample.lat,
            sample.height,
          ),
          pixelSize: item.kind === "cameras" ? 7 : 6,
          color: (colors.get(item.kind) ?? defaultColors).fresh,
          outlineColor: Cesium.Color.fromCssColorString("#08141d"),
          outlineWidth: 1.5,
          disableDepthTestDistance: 250000,
          scaleByDistance: new Cesium.NearFarScalar(1000, 1.5, 18000000, 0.8),
        });
        const marker: PointMarker = {
          kind: "point",
          observation: item,
          primitive,
          sample,
        };
        if (item.kind === "cameras") {
          const halo = halos.add({
            id: item.id,
            position: primitive.position,
            width: 35,
            height: 35,
            color: (isContinuousWebcam(item) ? liveCameraColors : otherCameraColors).fresh,
            scaleByDistance: new Cesium.NearFarScalar(1000, 1.1, 18000000, 0.7),
          });
          halo.setImage("camera-glow-ring", cameraHalo);
          marker.halo = halo;
        }
        updateMarkerAppearance(marker, item.id === selectedId, mode);
        markers.current.set(item.id, marker);
      }
      revealAircraft.current();
      viewer.scene.requestRender();
    }, [props.items, ready]);

    useEffect(() => {
      applyQuality.current?.();
    }, [props.quality, props.mode, ready]);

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
      if (!ready || !viewer || !props.selectedId || props.mode !== "orbit")
        return;
      const marker = markers.current.get(props.selectedId);
      if (!marker || marker.kind !== "aircraft") return;
      const item = marker.observation;
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(
          item.lon,
          item.lat,
          Math.max(3000, reportHeight(item) + 6500),
        ),
        orientation: {
          heading: Cesium.Math.toRadians(Number(item.details?.heading) || 0),
          pitch: Cesium.Math.toRadians(-40),
          roll: 0,
        },
        duration: 1.4,
      });
    }, [props.selectedId, ready]);

    useEffect(() => {
      const viewer = viewerRef.current;
      if (!ready || !viewer) return;
      const added: Cesium.ImageryLayer[] = [];
      const historical =
        props.imageryDate && historicalImagery(props.imageryDate);
      if (historical) {
        const primary = viewer.imageryLayers.addImageryProvider(historical);
        primary.splitDirection = props.imageryCompareDate
          ? Cesium.SplitDirection.LEFT
          : Cesium.SplitDirection.NONE;
        added.push(primary);
        const comparison =
          props.imageryCompareDate &&
          historicalImagery(props.imageryCompareDate);
        if (comparison) {
          const secondary = viewer.imageryLayers.addImageryProvider(comparison);
          secondary.splitDirection = Cesium.SplitDirection.RIGHT;
          added.push(secondary);
        }
      }
      viewer.scene.requestRender();
      return () => {
        if (!viewer.isDestroyed())
          for (const layer of added) viewer.imageryLayers.remove(layer);
      };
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
      const viewer = viewerRef.current;
      if (viewer && ready) {
        viewer.scene.splitPosition = Math.min(
          1,
          Math.max(0, props.imagerySplit ?? 0.5),
        );
        viewer.scene.requestRender();
      }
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
        aria-label="TurboWorld 3D satellite globe"
      >
        <div
          className="immersive-marker-label"
          ref={hoverLabel}
          aria-hidden="true"
          hidden
        />
        {!ready && !failure && (
          <div className="immersive-globe-loading">
            <i />
            Loading satellite globe…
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
                : terrainState}
            {adaptiveMarkers && " · adaptive aircraft markers"}
          </span>
        )}
      </div>
    );
  },
);
export default ImmersiveGlobe;
