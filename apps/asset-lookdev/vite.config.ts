// apps/asset-lookdev/vite.config.ts — look-dev dev-server config.
//
// Same repair pattern as apps/showcase-turbo-drift-circuit/vite.config.ts:
// the generated root aliases are PREFIX-matched in order, and the generated
// list emits `@aura3d/rendering/world` AFTER bare `@aura3d/rendering`, so the
// deep specifier rewrites to `packages/rendering/src/index.ts/world` and dies
// (Q-05-4 — generator ordering, lane-15 owned). Sorting the merged alias list
// longest-first makes prefix matching select the most specific alias, which
// fixes this and any sibling deep specifier for this app's dev server only;
// other apps/workflows stay on the generated list untouched.
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import rootConfig from "../../vite.config";
import { referenceEntry } from "./reference-entry";

const appDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appDir, "..", "..");

const worldAlias = {
  find: "@aura3d/rendering/world",
  replacement: path.join(repoRoot, "packages/rendering/src/world/index.ts")
};
// The three reference adapter (§6.7) imports bare `three`/`three/addons/*`, but
// the repo deliberately keeps three out of the root lockfile and runtime tree
// (tools/three-bridge/package.json — "so three stays out of the root lockfile").
// Resolve it from the tool-local install when present (`npm install --prefix
// tools/three-bridge`, the same tool-local pattern as tools/asset-optimize's
// sharp); absent, resolution fails exactly as before this repair. Longest-first
// ordering below makes `three/addons/x` win over the bare `three` prefix.
const threeRoot = path.join(repoRoot, "tools/three-bridge/node_modules/three");
const threeAliases = fs.existsSync(path.join(threeRoot, "package.json"))
  ? [
      { find: "three/addons", replacement: path.join(threeRoot, "examples/jsm") },
      { find: "three", replacement: path.join(threeRoot, "build/three.module.js") }
    ]
  : [];
const baseAlias = Array.isArray(rootConfig.resolve?.alias) ? rootConfig.resolve.alias : [];
const alias = [...baseAlias.map((a) => ({ find: a.find ?? a[0], replacement: a.replacement ?? a[1] })), worldAlias, ...threeAliases]
  .sort((a, b) => String(b.find).length - String(a.find).length);

// §6.7: the look-dev stage's HDRIs live in the curated library at
// assets/library/hdri/ (the canonical §6.6 store), not public/. Serve
// /assets/** from the repo root so stage.json paths resolve in dev and in the
// capture driver without duplicating multi-MB .hdr files into public/.
const serveAssets: Plugin = {
  name: "aura3d-serve-assets-root",
  configureServer(server) {
    server.middlewares.use("/assets", (req, res) => {
      const rel = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/^\/+/, "");
      const abs = path.resolve(repoRoot, "assets", rel);
      if (!abs.startsWith(path.join(repoRoot, "assets") + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      res.setHeader("content-type", "application/octet-stream");
      res.setHeader("content-length", String(fs.statSync(abs).size));
      fs.createReadStream(abs).pipe(res);
    });
  }
};

// The engine's AssetDecoderRegistry lazy-imports `${basePath}meshopt/meshopt_decoder.mjs`
// (+ draco/basis siblings) at runtime. Those files live in public/aura-decoders/,
// which production static hosts serve at the root — but vite dev resolves module
// imports against the filesystem root, so the browser-native import 500s in dev
// (production-dist captures never see this). Serve the bytes straight from
// public/ with a JavaScript MIME before vite's transform middleware; the vendored
// decoder files are self-contained ESM/UMD and need no transformation.
const serveDecoders: Plugin = {
  name: "aura3d-serve-aura-decoders",
  configureServer(server) {
    server.middlewares.use("/aura-decoders", (req, res) => {
      const rel = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/^\/+/, "");
      let abs = path.resolve(repoRoot, "public", "aura-decoders", rel);
      // public/aura-decoders/basis has no ktx2.worker.js (auraDecodersPlugin emits
      // it only into build output). Serve the compiled classic worker from
      // packages/assets/dist/workers so KTX2 textures transcode in dev instead of
      // silently falling back to baseColorFactor (untextured look-dev frames).
      if (rel === "basis/ktx2.worker.js" && !fs.existsSync(abs)) {
        abs = path.join(repoRoot, "packages", "assets", "dist", "workers", "ktx2.worker.js");
        if (fs.existsSync(abs)) {
          res.setHeader("content-type", "text/javascript");
          res.setHeader("content-length", String(fs.statSync(abs).size));
          fs.createReadStream(abs).pipe(res);
          return;
        }
      }
      if (!abs.startsWith(path.join(repoRoot, "public", "aura-decoders") + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      const mime = /\.(mjs|js|cjs)$/.test(abs) ? "text/javascript" : abs.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
      res.setHeader("content-type", mime);
      res.setHeader("content-length", String(fs.statSync(abs).size));
      fs.createReadStream(abs).pipe(res);
    });
  }
};

// The three reference adapter points KTX2Loader at
// `/node_modules/three/examples/jsm/libs/basis/` — correct when three was a
// root dependency. With three now tool-local (tools/three-bridge), serve that
// exact URL prefix from the tool-local install so the adapter source and the
// transcoder bytes are precisely the ones three ships.
const serveThreeLibs: Plugin = fs.existsSync(path.join(threeRoot, "package.json"))
  ? {
      name: "aura3d-serve-three-libs",
      configureServer(server) {
        server.middlewares.use("/node_modules/three", (req, res) => {
          const rel = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/^\/+/, "");
          const abs = path.resolve(threeRoot, rel);
          if (!abs.startsWith(threeRoot + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
            res.statusCode = 404;
            res.end("not found");
            return;
          }
          const mime = /\.(mjs|js|cjs)$/.test(abs) ? "text/javascript" : abs.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
          res.setHeader("content-type", mime);
          res.setHeader("content-length", String(fs.statSync(abs).size));
          fs.createReadStream(abs).pipe(res);
        });
      }
    }
  : { name: "aura3d-serve-three-libs-absent" };

export default defineConfig({
  plugins: [...(rootConfig.plugins ?? []), serveAssets, serveDecoders, serveThreeLibs, referenceEntry],
  resolve: { ...rootConfig.resolve, alias },
  optimizeDeps: rootConfig.optimizeDeps,
  publicDir: path.resolve(appDir, "../../public"),
  server: {
    ...(typeof rootConfig.server === "object" ? rootConfig.server : {}),
    host: "127.0.0.1"
  }
});
