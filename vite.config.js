import { cp } from "node:fs/promises";
import { join } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import cesium from "vite-plugin-cesium";
import feed from "./api/feed.js";
import country from "./api/country.js";
import markets from "./api/markets.js";
import storms from "./api/storms.js";
import keelung from "./api/keelung.js";
import japan from "./api/japan.js";
import usap from "./api/usap.js";
import arso from "./api/arso.js";
import sct from "./api/sct.js";
import ingv from "./api/ingv.js";
import nps from "./api/nps.js";
import galicia from "./api/galicia.js";

const cesiumAssets = cesium();
// Load the engine on demand. Keep the plugin's dev server and Rollup
// configuration. Its closeBundle logs copy failures without failing Vite,
// which can publish a globe missing workers, textures or widget styles.
delete cesiumAssets.transformIndexHtml;
delete cesiumAssets.closeBundle;
cesiumAssets.writeBundle = async ({ dir }) => {
  const root = "node_modules/cesium/Build/Cesium";
  for (const name of ["Assets", "ThirdParty", "Workers", "Widgets", "Cesium.js"]) {
    await cp(join(root, name), join(dir, "cesium", name), { recursive: true });
  }
};

function attachApi(server) {
  for (const [name, handler] of Object.entries({ feed, country, markets, storms, keelung, japan, usap, arso, sct, ingv, galicia, nps })) {
    server.middlewares.use("/api/" + name, (req, res) => handler(req, res));
  }
}

const localApi = {
  name: "turboworld-api",
  configureServer: attachApi,
  configurePreviewServer: attachApi,
};
export default defineConfig({
  plugins: [react(), cesiumAssets, localApi],
  server: { host: "0.0.0.0", port: 4173, allowedHosts: ["terminal.local"] },
  preview: { host: "0.0.0.0", port: 4173 },
  build: {
    rollupOptions: {
      output: {
        // Give the official ES module a distinct name in the immutable
        // asset cache. Workers and support files keep their /cesium/ URLs.
        assetFileNames(asset) {
          return asset.originalFileNames.some(path => path.endsWith("cesium/Build/Cesium/index.js"))
            ? "assets/cesium-engine-[hash][extname]"
            : "assets/[name]-[hash][extname]";
        },
      },
    },
    chunkSizeWarningLimit: 1200,
  },
});
