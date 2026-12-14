import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import type { Connect, Plugin } from "vite";
import rootConfig from "../../vite.config";

const appDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appDir, "..", "..");
const sharedAuraAssetsDir = path.join(repoRoot, "public", "aura-assets");

const baseAlias = Array.isArray(rootConfig.resolve?.alias) ? rootConfig.resolve.alias : [];

/**
 * Idol pass: the Idol GLBs are admitted into the repo-root catalog (public/aura-assets/<key>.<hash>.glb). This app keeps
 * its own small public/ tree, so the files listed in src/aura-assets.route.ts are served from the root tree in dev and
 * preview, and emitted into dist/aura-assets/ at build time (no other root asset is copied).
 */
function idolAssetFiles(): string[] {
  const src = fs.readFileSync(path.resolve(appDir, "src/aura-assets.route.ts"), "utf8");
  return [...src.matchAll(/url: "\/aura-assets\/([^"]+)"/g)].map((m) => m[1]!);
}
const serveIdolAsset = (req: Connect.IncomingMessage, res: import("node:http").ServerResponse, next: () => void) => {
  const rel = decodeURIComponent((req.url ?? "").split("?")[0]!).replace(/^\/+/, "");
  if (!idolAssetFiles().includes(rel)) { next(); return; }
  const file = path.join(sharedAuraAssetsDir, rel);
  if (!fs.existsSync(file)) { next(); return; }
  res.setHeader("content-type", "model/gltf-binary");
  res.setHeader("content-length", String(fs.statSync(file).size));
  fs.createReadStream(file).pipe(res);
};
const idolAssets: Plugin = {
  name: "cross-hop-idol-assets",
  configureServer(server) { server.middlewares.use("/aura-assets", serveIdolAsset); },
  configurePreviewServer(server) { server.middlewares.use("/aura-assets", serveIdolAsset); },
  generateBundle() {
    for (const name of idolAssetFiles()) {
      // A copy in this app's own public/aura-assets (the packed example harness stages the named root files there)
      // is already copied into dist by Vite's publicDir; emit only what the root tree alone holds.
      if (fs.existsSync(path.join(appDir, "public", "aura-assets", name))) continue;
      const file = path.join(sharedAuraAssetsDir, name);
      if (!fs.existsSync(file)) this.error(`Idol asset missing from public/aura-assets: ${name} (re-run tools/idol/admit.sh)`);
      this.emitFile({ type: "asset", fileName: `aura-assets/${name}`, source: fs.readFileSync(file) });
    }
  }
};

export default defineConfig({
  plugins: [...(rootConfig.plugins ?? []), idolAssets],
  resolve: { ...rootConfig.resolve, alias: baseAlias },
  worker: rootConfig.worker ?? { format: "es" },
  optimizeDeps: rootConfig.optimizeDeps,
  publicDir: path.resolve(appDir, "public"),
  server: {
    host: "127.0.0.1",
    port: 5182,
    strictPort: true,
    fs: {
      allow: [repoRoot, path.resolve(appDir, "../showcase-port-shared")]
    }
  },
  preview: {
    host: "127.0.0.1",
    port: 4182,
    strictPort: true
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(appDir, "index.html")
    }
  }
});
