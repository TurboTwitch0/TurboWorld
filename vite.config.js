import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import cesium from "vite-plugin-cesium";
import feed from "./api/feed.js";
import country from "./api/country.js";
import markets from "./api/markets.js";
import storms from "./api/storms.js";

const cesiumAssets = cesium();
// The 3D workspace loads the engine on demand. Keep Cesium's asset serving,
// copying and Rollup configuration without injecting script and CSS into HTML.
delete cesiumAssets.transformIndexHtml;

const localApi = {
  name: "turboworld-api",
  configureServer(server) {
    server.middlewares.use("/api/feed", (req, res) => feed(req, res));
    server.middlewares.use("/api/country", (req, res) => country(req, res));
    server.middlewares.use("/api/markets", (req, res) => markets(req, res));
    server.middlewares.use("/api/storms", (req, res) => storms(req, res));
  },
  configurePreviewServer(server) {
    server.middlewares.use("/api/feed", (req, res) => feed(req, res));
    server.middlewares.use("/api/country", (req, res) => country(req, res));
    server.middlewares.use("/api/markets", (req, res) => markets(req, res));
    server.middlewares.use("/api/storms", (req, res) => storms(req, res));
  },
};
export default defineConfig({
  plugins: [react(), cesiumAssets, localApi],
  server: { host: "0.0.0.0", port: 4173, allowedHosts: ["terminal.local"] },
  preview: { host: "0.0.0.0", port: 4173 },
  build: {
    chunkSizeWarningLimit: 1200,
  },
});
