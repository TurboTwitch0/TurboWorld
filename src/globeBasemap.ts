import {
  ArcGisMapServerImageryProvider,
  buildModuleUrl,
  Credit,
  GeographicTilingScheme,
  UrlTemplateImageryProvider,
  type ImageryLayer,
  type Viewer,
} from "cesium";

const worldImagery =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer";

export type BasemapStatus = "loading" | "ready" | "partial" | "unavailable";

/** Keep the bundled Natural Earth overview under the detailed satellite layer. */
export function attachGlobeBasemap(
  viewer: Viewer,
  onStatus: (status: BasemapStatus) => void,
) {
  const { imageryLayers, scene } = viewer;
  const preview = imageryLayers.addImageryProvider(
    new UrlTemplateImageryProvider({
      url: `${buildModuleUrl("Assets/Textures/NaturalEarthII/")}{z}/{x}/{reverseY}.jpg`,
      tilingScheme: new GeographicTilingScheme(),
      maximumLevel: 2,
      credit: new Credit(
        '<a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a>',
      ),
    }),
    0,
  );
  let detail: ImageryLayer | undefined;
  let removeDetailError: (() => void) | undefined;
  let removePaintListener: (() => void) | undefined;
  let active = true;
  let generation = 0;
  function showPreview() {
    if (!imageryLayers.contains(preview)) imageryLayers.add(preview, 0);
  }
  function stopWaitingForPaint() {
    removePaintListener?.();
    removePaintListener = undefined;
  }

  async function retry() {
    const attempt = ++generation;
    stopWaitingForPaint();
    onStatus("loading");
    try {
      const provider = await ArcGisMapServerImageryProvider.fromUrl(
        worldImagery,
        { enablePickFeatures: false },
      );
      if (!active || attempt !== generation || viewer.isDestroyed()) return;
      removeDetailError?.();
      showPreview();
      if (detail) imageryLayers.remove(detail);
      detail = imageryLayers.addImageryProvider(provider, 1);
      removeDetailError = provider.errorEvent.addEventListener(() => {
        if (!active || attempt !== generation) return;
        stopWaitingForPaint();
        showPreview();
        onStatus("partial");
        scene.requestRender();
      });
      removePaintListener = scene.postRender.addEventListener(() => {
        // The provider metadata may arrive before its first images. Keep the
        // overview underneath until a frame draws with its visible tiles ready.
        if (!scene.globe.tilesLoaded) return;
        stopWaitingForPaint();
        imageryLayers.remove(preview, false);
        onStatus("ready");
        scene.requestRender();
      });
      scene.requestRender();
    } catch {
      if (active && attempt === generation && !viewer.isDestroyed()) {
        showPreview();
        onStatus(detail ? "partial" : "unavailable");
        scene.requestRender();
      }
    }
  }

  void retry();
  return {
    retry,
    dispose() {
      active = false;
      stopWaitingForPaint();
      removeDetailError?.();
      if (viewer.isDestroyed()) return;
      if (detail) imageryLayers.remove(detail);
      if (!imageryLayers.remove(preview)) preview.destroy();
    },
  };
}
