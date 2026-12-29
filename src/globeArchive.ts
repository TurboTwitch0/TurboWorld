import * as Cesium from "cesium";
import { imageryForDate } from "./satelliteImagery";
import type { BasemapStatus } from "./globeBasemap";

export type ArchiveStatus = Record<string, BasemapStatus>;
type Day = {
  layer: Cesium.ImageryLayer;
  removeListener: () => void;
  loaded: boolean;
  failed: boolean;
};

/** The two sides can exchange places without downloading their tiles again. */
export function attachGlobeArchive(
  viewer: Cesium.Viewer,
  onStatus: (status: ArchiveStatus) => void,
  showBasemap: (visible: boolean) => void,
) {
  const days = new Map<string, Day>();
  let dates: string[] = [];
  let cancelPaint: (() => void) | undefined;

  // WebKit can leave the penultimate frame on screen if Cesium becomes
  // idle immediately after a split or layer change. Coalesce one final
  // draw across both controls, without rebuilding or reloading any layers.
  function paint() {
    const scene = viewer.scene;
    cancelPaint ??= scene.postRender.addEventListener(() => {
      cancelPaint?.();
      cancelPaint = undefined;
      scene.requestRender();
    });
    scene.requestRender();
  }

  function publish() {
    const status: ArchiveStatus = {};
    for (const [date, day] of days) {
      status[date] = day.failed
        ? day.loaded ? "partial" : "unavailable"
        : day.loaded ? "ready" : "loading";
    }
    onStatus(status);
  }

  function open(date: string) {
    const imagery = imageryForDate(date);
    if (!imagery) return;
    const provider = new Cesium.UrlTemplateImageryProvider({
      url: imagery.url,
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      maximumLevel: 9,
      tileWidth: 256,
      tileHeight: 256,
      credit: imagery.attribution,
    });
    // Cesium raises errorEvent for a failed tile, excluding requests
    // cancelled while panning. Only an actual image counts as a success.
    const day: Day = {
      layer: new Cesium.ImageryLayer(provider), failed: false, loaded: false,
      removeListener: provider.errorEvent.addEventListener(() => {
        if (day.failed || days.get(date) !== day) return;
        day.failed = true;
        publish();
      }),
    };
    const request = provider.requestImage.bind(provider);
    provider.requestImage = (...args) => {
      const response = request(...args);
      if (!day.loaded) response?.then(image => {
        if (!image || day.loaded || days.get(date) !== day) return;
        day.loaded = true;
        publish();
      }, () => { /* Cesium handles the original rejection. */ });
      return response;
    };
    days.set(date, day);
    viewer.imageryLayers.add(day.layer);
    return day;
  }

  function remove(date: string, day: Day) {
    days.delete(date);
    day.removeListener();
    if (!viewer.isDestroyed()) viewer.imageryLayers.remove(day.layer);
  }

  function apply(retry = false) {
    if (viewer.isDestroyed()) return;
    for (const [date, day] of days) {
      if (!dates.includes(date) || (retry && day.failed)) remove(date, day);
    }
    showBasemap(dates.length === 0);
    dates.forEach((date, index) => {
      const day = days.get(date) ?? open(date);
      if (!day) return;
      day.layer.splitDirection = dates.length === 1 ? Cesium.SplitDirection.NONE
        : index === 0 ? Cesium.SplitDirection.LEFT : Cesium.SplitDirection.RIGHT;
    });
    publish();
    paint();
  }

  function retry() {
    if (Array.from(days.values()).some(day => day.failed)) apply(true);
  }
  window.addEventListener("online", retry);
  return {
    setSplit(position: number) {
      if (viewer.isDestroyed()) return;
      const split = Math.max(0, Math.min(1, position));
      if (viewer.scene.splitPosition === split) return;
      viewer.scene.splitPosition = split;
      if (dates.length === 2) paint();
    },
    setDates(left?: string, right?: string) {
      if (!left && !dates.length) return;
      dates = left ? (right && right !== left ? [left, right] : [left]) : [];
      apply();
    },
    retry,
    dispose() {
      window.removeEventListener("online", retry);
      cancelPaint?.();
      for (const [date, day] of days) remove(date, day);
    },
  };
}
