import {
  ArcGisMapServerImageryProvider,
  buildModuleUrl,
  Credit,
  GeographicTilingScheme,
  Rectangle,
  Resource,
  UrlTemplateImageryProvider,
  ImageryLayer,
  type Viewer,
} from "cesium";
import { recoverGlobeLayer } from "./globeLayerRecovery";
import { mercatorLimit, polarImage } from "./polarCoverage.js";
import { imageryRetryBudget } from "./imageryRetry.js";
import { isOnline } from "./useOnline";

export type PolarReference = "NASA Blue Marble" | "Natural Earth" | "";

const worldImagery =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer";

export type BasemapStatus = "loading" | "ready" | "partial" | "unavailable";

/** Keep the bundled Natural Earth overview under the detailed satellite layer. */
export function attachGlobeBasemap(
  viewer: Viewer,
  onStatus: (status: BasemapStatus) => void,
  softwareRenderer = false,
  onPolarChange?: (source: PolarReference) => void,
) {
  const { imageryLayers, scene } = viewer;
  // Avoid high-tap texture sampling on software renderers. Keep the full
  // imagery pyramid, mipmaps and the GPU default on hardware.
  const options = softwareRenderer ? { maximumAnisotropy: 1 } : undefined;
  const preview = new ImageryLayer(
    new UrlTemplateImageryProvider({
      url: `${buildModuleUrl("Assets/Textures/NaturalEarthII/")}{z}/{x}/{reverseY}.jpg`,
      tilingScheme: new GeographicTilingScheme(),
      maximumLevel: 2,
      credit: new Credit(
        '<a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a>',
      ),
    }),
    options,
  );
  imageryLayers.add(preview, 0);
  let detail: ImageryLayer | undefined;
  let removeDetailError: (() => void) | undefined;
  let removePaintListener: (() => void) | undefined;
  let active = true;
  let visible = true;
  let polar: "north" | "south" | undefined;
  let cap: ImageryLayer | undefined;
  let painted = false;
  const entireGlobe = preview.cutoutRectangle;
  const archiveBounds = new Rectangle(-Math.PI, -mercatorLimit, Math.PI, mercatorLimit);
  let generation = 0;
  const recovery = recoverGlobeLayer(() => void retry());
  const retryDelay = imageryRetryBudget();
  // Avoid any extra request at ordinary latitudes. One tile covers a
  // whole cap. Keep the bundled reference underneath if NASA is offline.
  function addCap(pole: "north" | "south") {
    const rectangle = new Rectangle(-Math.PI, pole === "north" ? mercatorLimit : -Math.PI / 2,
      Math.PI, pole === "north" ? Math.PI / 2 : -mercatorLimit);
    const provider = new UrlTemplateImageryProvider({
      url: polarImage(pole), rectangle, maximumLevel: 0,
      tilingScheme: new GeographicTilingScheme({ rectangle, numberOfLevelZeroTilesX: 1, numberOfLevelZeroTilesY: 1 }),
      tileWidth: 2048, tileHeight: 512, enablePickFeatures: false,
      credit: new Credit('<a href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/" target="_blank" rel="noreferrer">NASA Blue Marble · GIBS</a>'),
    });
    const layer = new ImageryLayer(provider, options);
    const request = provider.requestImage.bind(provider);
    provider.requestImage = (...args) => {
      const result = request(...args);
      result?.then(image => {
        if (image && active && layer === cap) onPolarChange?.("NASA Blue Marble");
      }, () => { /* The Natural Earth reference is already visible. */ });
      return result;
    };
    imageryLayers.add(layer, 1);
    return layer;
  }
  function showPreview() {
    // At high latitudes the reference map fills only the two caps beyond
    // Web Mercator. Never let the undated map fill a gap in a dated tile.
    preview.cutoutRectangle = visible ? entireGlobe : archiveBounds;
    preview.show = visible || !!polar;
    if (!imageryLayers.contains(preview)) imageryLayers.add(preview, 0);
  }
  function stopWaitingForPaint() {
    removePaintListener?.();
    removePaintListener = undefined;
  }

  async function retry() {
    if (!active || viewer.isDestroyed()) return;
    recovery.reset();
    const attempt = ++generation;
    painted = false;
    stopWaitingForPaint();
    onStatus("loading");
    try {
      // Cesium 1.147 starts the ArcGIS missing-tile blob before it awaits its
      // one-pixel bitmap test. A fast HTTP error can reject that blob before
      // Cesium attaches its handler. Finish the cached local test first. The
      // bundled overview keeps rendering while detailed imagery gets ready.
      const resource = Resource as typeof Resource & {
        supportsImageBitmapOptions?: () => Promise<boolean>;
      };
      await resource.supportsImageBitmapOptions?.();
      if (!active || attempt !== generation || viewer.isDestroyed()) return;
      // A single dropped tile should not strand a connected viewer on the
      // overview. Let Cesium retry that resource without discarding the rest.
      const canLoad = () => active && visible && !document.hidden && isOnline() &&
        attempt === generation && !viewer.isDestroyed();
      const source = new Resource({
        url: worldImagery,
        retryAttempts: 1,
        async retryCallback(resource, error) {
          if (!canLoad()) return false;
          const delay = retryDelay(resource?.url, error);
          if (!delay) return false;
          await new Promise(resolve => setTimeout(resolve, delay));
          return canLoad();
        },
      });
      const provider = await ArcGisMapServerImageryProvider.fromUrl(
        source,
        { enablePickFeatures: false },
      );
      if (!active || attempt !== generation || viewer.isDestroyed()) return;
      removeDetailError?.();
      showPreview();
      if (detail) imageryLayers.remove(detail);
      detail = new ImageryLayer(provider, options);
      detail.show = visible;
      imageryLayers.add(detail, 1);
      removeDetailError = provider.errorEvent.addEventListener(() => {
        if (!active || attempt !== generation) return;
        stopWaitingForPaint();
        painted = false;
        showPreview();
        onStatus("partial");
        recovery.interrupted();
        scene.requestRender();
      });
      removePaintListener = scene.postRender.addEventListener(() => {
        // The provider metadata may arrive before its first images. Keep the
        // overview underneath until a frame draws with its visible tiles ready.
        if (!visible || !scene.globe.tilesLoaded) return;
        stopWaitingForPaint();
        painted = true;
        if (!polar) imageryLayers.remove(preview, false);
        onStatus("ready");
        scene.requestRender();
      });
      scene.requestRender();
    } catch {
      if (active && attempt === generation && !viewer.isDestroyed()) {
        showPreview();
        onStatus(detail ? "partial" : "unavailable");
        recovery.interrupted();
        scene.requestRender();
      }
    }
  }

  onPolarChange?.("");
  void retry();
  return {
    retry,
    setPolar(next?: "north" | "south") {
      if (!active || next === polar || viewer.isDestroyed()) return;
      if (cap) imageryLayers.remove(cap);
      polar = next;
      if (polar || !painted) showPreview();
      else imageryLayers.remove(preview, false);
      onPolarChange?.(next ? "Natural Earth" : "");
      cap = next ? addCap(next) : undefined;
      scene.requestRender();
    },
    setVisible(next: boolean) {
      if (!active || next === visible || viewer.isDestroyed()) return;
      visible = next;
      recovery.setVisible(visible);
      if (polar || !painted) showPreview();
      if (detail) detail.show = next;
      scene.requestRender();
    },
    dispose() {
      active = false;
      recovery.dispose();
      stopWaitingForPaint();
      removeDetailError?.();
      if (viewer.isDestroyed()) return;
      if (cap) imageryLayers.remove(cap);
      if (detail) imageryLayers.remove(detail);
      if (!imageryLayers.remove(preview)) preview.destroy();
    },
  };
}
