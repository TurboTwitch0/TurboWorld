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
  let active = true;
  let generation = 0;
  function showPreview() {
    if (!imageryLayers.contains(preview)) imageryLayers.add(preview, 0);
  }

  async function retry() {
    const attempt = ++generation;
    onStatus("loading");
    try {
      const provider = await ArcGisMapServerImageryProvider.fromUrl(
        worldImagery,
        { enablePickFeatures: false },
      );
      if (!active || attempt !== generation || viewer.isDestroyed()) return;
      removeDetailError?.();
      if (detail) imageryLayers.remove(detail);
      // Let Esri work as the sole base layer in normal operation. Keeping two
      // active tile grids can delay close-up imagery refinement.
      imageryLayers.remove(preview, false);
      detail = imageryLayers.addImageryProvider(provider, 0);
      removeDetailError = provider.errorEvent.addEventListener(() => {
        if (!active || attempt !== generation) return;
        showPreview();
        onStatus("partial");
      });
      onStatus("ready");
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
      removeDetailError?.();
      if (viewer.isDestroyed()) return;
      if (detail) imageryLayers.remove(detail);
      if (!imageryLayers.remove(preview)) preview.destroy();
    },
  };
}
