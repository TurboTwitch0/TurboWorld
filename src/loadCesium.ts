/// <reference types="vite/client" />

type CesiumWindow = Window & {
  Cesium?: typeof import("cesium");
  CESIUM_BASE_URL?: string;
};

let loading: Promise<void> | undefined;

export function loadCesium(): Promise<void> {
  // Vite serves the normal Cesium module in development. Production uses the
  // prebuilt global engine copied alongside its workers and widget assets.
  if (import.meta.env.DEV) return Promise.resolve();

  const host = window as CesiumWindow;
  if (host.Cesium) return Promise.resolve();

  loading ??= new Promise<void>((resolve, reject) => {
    const baseUrl = `${import.meta.env.BASE_URL}cesium/`;
    host.CESIUM_BASE_URL = baseUrl;
    const script = document.createElement("script");
    script.src = `${baseUrl}Cesium.js`;

    const timeout = window.setTimeout(failed, 35_000);

    function failed() {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error("The 3D engine could not load. Try again or open Atlas."));
    }

    script.addEventListener("error", failed, { once: true });
    script.addEventListener("load", () => {
      window.clearTimeout(timeout);
      if (host.Cesium) resolve();
      else failed();
    }, { once: true });
    document.head.append(script);
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });

  return loading;
}
