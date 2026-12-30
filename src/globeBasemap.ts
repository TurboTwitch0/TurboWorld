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
import { mercatorLimit } from "./polarCoverage.js";

const worldImagery =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer";

export type BasemapStatus = "loading" | "ready" | "partial" | "unavailable";

/** Keep the bundled Natural Earth overview under the detailed satellite layer. */
export function attachGlobeBasemap(
  viewer: Viewer,
  onStatus: (status: BasemapStatus) => void,
  softwareRenderer = false,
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
  let polar = false;
  let painted = false;
  const entireGlobe = preview.cutoutRectangle;
  const archiveBounds = new Rectangle(-Math.PI, -mercatorLimit, Math.PI, mercatorLimit);
  let generation = 0;
  const recovery = recoverGlobeLayer(() => void retry());
  function showPreview() {
    // At high latitudes the reference map fills only the two caps beyond
    // Web Mercator. Never let the undated map fill a gap in a dated tile.
    preview.cutoutRectangle = visible ? entireGlobe : archiveBounds;
    preview.show = visible || polar;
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
      const provider = await ArcGisMapServerImageryProvider.fromUrl(
        worldImagery,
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

  void retry();
  return {
    retry,
    setPolar(next: boolean) {
      if (!active || next === polar || viewer.isDestroyed()) return;
      polar = next;
      if (polar || !painted) showPreview();
      else imageryLayers.remove(preview, false);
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
      if (detail) imageryLayers.remove(detail);
      if (!imageryLayers.remove(preview)) preview.destroy();
    },
  };
}
