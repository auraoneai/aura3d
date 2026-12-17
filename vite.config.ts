import {
  CONTEXTUAL_FIXTURE_ALIASES,
  CONTEXTUAL_ROUTE_ALIASES,
  rewriteLegacyPath
} from "./tools/naming-taxonomy/contextualAliases";
import { createReadStream, existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ViteDevServer } from "vite";
import { installedAuraPackageAliases } from "./tests/browser/installed-package-resolve";
import { aliasEntries } from "./vite.aliases.generated";

const repoRoot = fileURLToPath(new URL(".", import.meta.url));



const installedAliases = installedAuraPackageAliases();
const gamePackageEntry = fileURLToPath(new URL("./packages/game/src/index.ts", import.meta.url));
const gamePackageDir = fileURLToPath(new URL("./packages/game/src/", import.meta.url));
const gameAliases = [
  { find: /^@aura3d\/engine\/game\/art$/, replacement: `${gamePackageDir}art/index.ts` },
  { find: /^@aura3d\/engine\/game\/capture$/, replacement: `${gamePackageDir}capture/index.ts` },
  { find: /^@aura3d\/engine\/game\/util$/, replacement: `${gamePackageDir}util/index.ts` },
  { find: /^@aura3d\/engine\/game\/styles\.css$/, replacement: `${gamePackageDir}styles.css` },
  { find: /^@aura3d\/engine\/game$/, replacement: gamePackageEntry },
  { find: /^@aura3d\/game$/, replacement: gamePackageEntry },
];
const alias = [
  ...gameAliases,
  ...(installedAliases.length > 0
    ? [...installedAliases]
    // Longest specifier first: Vite takes the first match and a string alias also matches its subpaths,
    // so "@aura3d/physics-rapier" would otherwise swallow "@aura3d/physics-rapier/runtime".
    : [...aliasEntries].sort(([a], [b]) => b.length - a.length).map(([find, replacement]) => ({
        find,
        replacement: new URL(replacement, import.meta.url).pathname,
      }))),
];

/**
 * Package sources name their module workers by the emitted `.js` file
 * (`new Worker(new URL("../workers/zstd.worker.js", import.meta.url))`) so the packed dist and its
 * finalize-dist worker checks keep working. Inside the monorepo the aliases point at the package `src` trees,
 * where only the `.ts` source exists; map such a worker entry to its source sibling.
 */
export function createSourceWorkerEntryPlugin() {
  return {
    name: "a3d-source-worker-entries",
    enforce: "pre" as const,
    resolveId(id: string) {
      const path = id.split("?", 1)[0] ?? "";
      if (!/\/packages\/[^/]+\/src\/.+\.worker\.js$/.test(path) || existsSync(path)) return null;
      const source = path.replace(/\.js$/, ".ts");
      return existsSync(source) ? source + id.slice(path.length) : null;
    }
  };
}

export default {
  resolve: {
    alias,
  },
  worker: {
    format: "es" as const,
    plugins: () => [createSourceWorkerEntryPlugin()],
  },
  plugins: [
    createSourceWorkerEntryPlugin(),
    {
      name: "a3d-contextual-taxonomy-aliases",
      configureServer(server: ViteDevServer) {
        server.middlewares.use((request: IncomingMessage, _response: ServerResponse, next: () => void) => {
          const originalUrl = request.url ?? "";
          request.url = rewriteUrl(originalUrl);
          next();
        });
      },
    },
    {
      name: "a3d-serve-aura-decoders",
      configureServer(server: ViteDevServer) {
        server.middlewares.use("/aura-decoders", (request: IncomingMessage, response: ServerResponse, next: () => void) => {
          const rel = decodeURIComponent((request.url ?? "").split("?")[0] ?? "").replace(/^\/+/, "");
          if (!rel || rel.includes("..")) {
            next();
            return;
          }
          const candidates = [
            resolve(repoRoot, "public/aura-decoders", rel),
            ...(rel === "basis/ktx2.worker.js" ? [resolve(repoRoot, "packages/assets/dist/workers/ktx2.worker.js")] : [])
          ];
          const found = candidates.find((candidate) => existsSync(candidate));
          if (!found) {
            next();
            return;
          }
          const extension = extname(found);
          response.setHeader(
            "Content-Type",
            extension === ".wasm"
              ? "application/wasm"
              : extension === ".mjs" || extension === ".js"
                ? "application/javascript; charset=utf-8"
                : "application/octet-stream"
          );
          createReadStream(found).pipe(response);
        });
        server.middlewares.use("/models", (request: IncomingMessage, response: ServerResponse, next: () => void) => {
          const rel = decodeURIComponent((request.url ?? "").split("?")[0] ?? "").replace(/^\/+/, "");
          if (!rel || rel.includes("..")) { next(); return; }
          const found = resolve(repoRoot, "marketing/public/models", rel);
          if (!existsSync(found)) { next(); return; }
          const ext = extname(found);
          response.setHeader("Content-Type", ext === ".glb" ? "model/gltf-binary" : ext === ".hdr" ? "application/octet-stream" : "application/octet-stream");
          createReadStream(found).pipe(response);
        });
        server.middlewares.use("/hdri", (request: IncomingMessage, response: ServerResponse, next: () => void) => {
          const rel = decodeURIComponent((request.url ?? "").split("?")[0] ?? "").replace(/^\/+/, "");
          if (!rel || rel.includes("..")) { next(); return; }
          const found = [
            resolve(repoRoot, "public/hdri", rel),
            resolve(repoRoot, "marketing/public/hdri", rel),
            resolve(repoRoot, "packages/create-aura3d/hdri", rel)
          ].find((c) => existsSync(c));
          if (!found) { next(); return; }
          response.setHeader("Content-Type", "application/octet-stream");
          createReadStream(found).pipe(response);
        });
        server.middlewares.use((request: IncomingMessage, response: ServerResponse, next: () => void) => {
          const urlPath = decodeURIComponent((request.url ?? "").split("?")[0] ?? "");
          if (!urlPath.startsWith("/") || urlPath.startsWith("/apps/") || urlPath.startsWith("/packages/") || urlPath.startsWith("/examples/") || urlPath.startsWith("/@") || urlPath.includes("..")) {
            next();
            return;
          }
          const referer = String(request.headers.referer ?? "");
          const appMatch = /\/apps\/([^/?#]+)\//.exec(referer);
          if (!appMatch) { next(); return; }
          const rel = urlPath.replace(/^\/+/, "");
          const candidate = resolve(repoRoot, "apps", appMatch[1]!, "public", rel);
          if (!existsSync(candidate)) { next(); return; }
          const ext = extname(candidate).toLowerCase();
          const mimeMap: Record<string, string> = {
            ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".wasm": "application/wasm",
            ".js": "application/javascript; charset=utf-8", ".mjs": "application/javascript; charset=utf-8",
            ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
            ".svg": "image/svg+xml", ".json": "application/json", ".ktx2": "image/ktx2",
            ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".hdr": "application/octet-stream"
          };
          response.setHeader("Content-Type", mimeMap[ext] ?? "application/octet-stream");
          createReadStream(candidate).pipe(response);
        });
      }
    },
    {
      name: "a3d-serve-draco-decoder",
      configureServer(server: ViteDevServer) {
        server.middlewares.use((request: IncomingMessage, response: ServerResponse, next: () => void) => {
          const path = (request.url ?? "").split("?")[0] ?? "";
          if (!path.startsWith("/assets/draco/") && !path.startsWith("/node_modules/draco3d/")) {
            next();
            return;
          }
          const file = path.replace(/^\/assets\/draco\//, "").replace(/^\/node_modules\/draco3d\//, "");
          const found = [
            resolve(repoRoot, "marketing/public/assets/draco", file),
            resolve(repoRoot, "node_modules/draco3d", file)
          ].find((candidate) => existsSync(candidate));
          if (!found) {
            next();
            return;
          }
          const extension = extname(found);
          response.setHeader("Content-Type", extension === ".wasm" ? "application/wasm" : extension === ".txt" ? "text/plain; charset=utf-8" : "application/javascript");
          createReadStream(found).pipe(response);
        });
      }
    },
  ],
  server: {
    ...(process.env.A3D_VITE_TEST_SERVER === "advanced-gallery" || process.env.VITE_FORCE_HMR_DISABLED === "1"
      ? {
          hmr: false,
          watch: {
            ignored: [
              "**/tests/reports/**",
              "**/test-results/**",
              "**/playwright-report/**"
            ],
          },
        }
      : {}),
    fs: {
      allow: [new URL(".", import.meta.url).pathname],
    },
  },
  optimizeDeps: {
    entries: ["apps/**/*.html"],
  },
};

function rewriteUrl(url: string): string {
  const [pathWithQuery, hash = ""] = url.split("#", 2);
  const [path = "", query = ""] = pathWithQuery.split("?", 2);
  const rewrittenPath = rewriteByAliases(path);
  const rewrittenQuery = query ? `?${query}` : "";
  const rewrittenHash = hash ? `#${hash}` : "";
  return `${rewrittenPath}${rewrittenQuery}${rewrittenHash}`;
}

function rewriteByAliases(path: string): string {
  return rewriteLegacyPath(path, [...CONTEXTUAL_ROUTE_ALIASES, ...CONTEXTUAL_FIXTURE_ALIASES]);
}
