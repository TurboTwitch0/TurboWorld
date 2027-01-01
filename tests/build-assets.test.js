import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "vite";
import config from "../vite.config.js";

test("a failed Cesium asset copy fails the production build", async t => {
  const root = await mkdtemp(join(tmpdir(), "turboworld-map-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<title>Map assets</title>");
  await mkdir(join(root, "dist"));
  // Simulate an output path that cannot contain any workers or widgets.
  await writeFile(join(root, "dist", "cesium"), "blocked");
  const plugin = config.plugins.find(p => p.name === "vite-plugin-cesium");
  assert.ok(plugin);
  await assert.rejects(build({
    root, configFile: false, logLevel: "silent", plugins: [plugin],
    build: { outDir: "dist", emptyOutDir: false },
  }), e => e.plugin === plugin.name && /(?:EEXIST|ENOTDIR).*cesium/i.test(e.message));
});
