/// <reference types="vite/client" />
import engineUrl from "cesium/Build/Cesium/index?url";

type CesiumWindow = Window & {
  Cesium?: typeof import("cesium");
  CESIUM_BASE_URL?: string;
};

let loading: Promise<void> | undefined;
let attempt = 0;

export function loadCesium(): Promise<void> {
  // Vite serves the normal Cesium module in development. Production uses
  // Cesium's smaller prebuilt ES module, including its original licence.
  if (import.meta.env.DEV) return Promise.resolve();

  const host = window as CesiumWindow;
  if (host.Cesium) return Promise.resolve();

  loading ??= new Promise<void>((resolve, reject) => {
    host.CESIUM_BASE_URL = `${import.meta.env.BASE_URL}cesium/`;
    // WebKit caches failed module imports within a document. Only a manual
    // retry needs a new URL. A slow, expired import must never replace the
    // namespace used by an already running viewer.
    attempt++;
    const url = attempt === 1 ? engineUrl : `${engineUrl}?attempt=${attempt}`;
    let active = true;
    const timeout = window.setTimeout(failed, 35_000);

    function failed() {
      window.clearTimeout(timeout);
      active = false;
      reject(new Error("The 3D engine could not load. Try again or open Atlas."));
    }

    import(/* @vite-ignore */ url).then(engine => {
      if (!active) return;
      if (typeof engine.Viewer !== "function") return failed();
      window.clearTimeout(timeout);
      host.Cesium = engine;
      resolve();
    }).catch(failed);
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });

  return loading;
}
