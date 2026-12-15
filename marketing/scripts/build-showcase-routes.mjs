import { closeSync, constants, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { removeLocalAuraAssets, rewriteBuiltAuraAssetUrls } from "./showcase-cdn-assets.mjs";
import { assertNoGitLfsPointers, assertNotGitLfsPointer } from "./git-lfs-pointer.mjs";
import { assertSafeAssetSegment, catalogRouteAliases, planAliasRedirects } from "../../tools/site/route-aliases.mjs";
import { gameGuidePath } from "../../tools/site/game-guide.mjs";

/*
 * Engine version is derived from the repository, not restated here.
 *
 * This was hardcoded to "1.4.5" and blocked the 1.5.0 marketing build, because a release now has to remember to
 * edit a constant in a build script. The guard itself is worth keeping -- it stops the marketing site silently
 * drifting from the engine it claims to ship -- but the *expected* value belongs to the root manifest, which is
 * the thing the release actually bumps.
 */
const expectedEngineVersion = JSON.parse(
  readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../package.json"), "utf8")
).version;
const expectedShowcaseAssetPackage = "@aura3d/showcase-assets-web";
/*
 * Pinned to a version that actually exists on npm.
 *
 * This tracked the engine version and read "1.4.5", but `@aura3d/showcase-assets-web` has only ever been published
 * up to **1.4.0** -- so the CDN URL it builds (`.../showcase-assets-web@1.4.5/aura-assets`) returns **HTTP 404**,
 * verified against jsDelivr. The asset package is versioned independently of the engine and is only republished
 * when the shared showcase assets change, so coupling it to the engine version was the bug. Bump this only when a
 * new asset-package version is actually published.
 */
const expectedShowcaseAssetVersion = "1.4.0";
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const marketingDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(marketingDir, "..");
const distDir = path.join(marketingDir, "dist");
const rootViteConfig = path.join(repoRoot, "vite.config.ts");
const engineSourceEntry = path.join(repoRoot, "packages", "engine", "src", "agent-api", "index.ts");
/*
 * The app alias must point at the public entry, not agent-api/index.ts.
 * public/index.ts evaluates `src/lanes/index.ts`, which is what registers the
 * C-38 app extensions (`member: "camera"`, time, feel, lighting, ...). Aliasing
 * the agent-api entry left `appExtensionsAll()` empty in every built route, so
 * `app.camera` was undefined and `app.camera?.setPose()` silently did nothing:
 * shipped games rendered one static camera pose. Verified against the built
 * bundle: `prd08.camera"` was absent from the route chunk.
 */
const enginePublicEntry = path.join(repoRoot, "packages", "engine", "src", "public", "index.ts");
// PRD-15 split the agent API: the game presentation helpers now live in nodes/game
// (5.0 moved the namespace body from index.ts into core.ts).
const engineGameSources = ["index.ts", "core.ts"].map((file) =>
  path.join(repoRoot, "packages", "engine", "src", "agent-api", "nodes", "game", file)
);

const showcaseRoutes = [
  "showcase-index",
  "showcase-top-tennis",
  "showcase-roadster-rush",
  "showcase-heatsink",
  "showcase-teleoperator",
  "showcase-iron-crown",
  "showcase-pips-big-leap",
  "showcase-aura-hoops-3d",
  "showcase-aura-diamond-3d",
  "showcase-aura-fc-3d",
  "showcase-aura-links-3d",
  "showcase-bunker-zero",
  "showcase-slingshot-siege",
  "showcase-dot-dash-3d",
  "showcase-cross-hop",
  "showcase-strange-orbit-port",
  "showcase-splat-rush-port",
  "showcase-serpentine-sky-run-port",
  "showcase-drift-and-deliver-port",
  "showcase-heatsink-port",
  "showcase-ninja-runner-port",
  "showcase-last-train-port",
  "showcase-roadster-hours-port",
  "showcase-where-the-wind-wanders-port",
  "showcase-silt-and-signal-port",
  "showcase-cloud-runner-port",
  "showcase-shape-shift-sprint",
  "showcase-number-surge",
  "showcase-splat-turf",
  "showcase-polarity-orbs",
  "showcase-beat-hopper",
  "showcase-ramayan",
  "showcase-vault-breakers",
  "showcase-bank-shot",
  "showcase-patrol-wing",
  "showcase-blockfall-reactor",
  "showcase-tidebound"
];

const retiredPrototypeRoutes = [
  "aura-clash-showcase",
  "showcase-neon-corridor-strike",
  "showcase-neon-swarm",
  "showcase-aurora-lander",
  "showcase-courier-rush",
  "showcase-pulse-tunnel",
  "showcase-gallery-shift",
  "showcase-deep-recovery",
  "showcase-rooftop-buckets",
  "showcase-turbo-drift-circuit",
  "showcase-gravity-post",
  "showcase-skyline-runner",
  "showcase-mech-hangar",
  "showcase-turbo-ball",
  "showcase-bean-brawl-race",
  "showcase-kart-havoc",
  "showcase-product-configurator",
  "showcase-smart-city-control",
  "showcase-cinematic-architecture",
  "showcase-digital-twin-ops",
  "showcase-data-galaxy",
  "showcase-webgpu-particle-lab",
  "showcase-siege-golf",
  "showcase-orbital-defense",
  "loader-gltf-variants",
  "loader-obj",
  "texture-anisotropy",
  "postprocessing-depth-outline",
  "controls-trackball",
  "geometry-drawrange",
  "interactive-picking",
  "camera-multiple-views",
  "webxr-interactions"
];

const evidenceRoutes = [];

const publicRoutes = [...showcaseRoutes, ...evidenceRoutes];

/**
 * `AURA3D_ONLY_ROUTE=<route>` builds one route. Everything outside that route (the all-assets and LFS pointer scans,
 * the `showcase-index` redirect target, retired-route redirects, catalog aliases of other routes) is out of scope, so a
 * checkout whose unrelated routes still hold LFS pointers builds and exits 0. Unset keeps the full-site contract.
 */
export function resolveOnlyRoute(value = process.env.AURA3D_ONLY_ROUTE) {
  const onlyRoute = value?.trim();
  if (!onlyRoute) return undefined;
  if (!publicRoutes.includes(onlyRoute)) {
    throw new Error(`AURA3D_ONLY_ROUTE=${onlyRoute} is not a public showcase route`);
  }
  return onlyRoute;
}

function routesInScope(onlyRoute) {
  return onlyRoute ? [onlyRoute] : publicRoutes;
}
const supersededPublicRoutes = [
  "aura-prism-observatory",
  "wow-concept-car-cinema",
  "wow-damaged-helmet-pbr-detail",
  "showcase-material-asset-inspector",
  "showcase-public-racing-presentation-proof",
  "showcase-public-platformer-presentation-proof"
];
const reservedAliasRoutes = [...retiredPrototypeRoutes, ...supersededPublicRoutes, "aura-clash"];


function syncCatalogueDrivenPublicRoutes(catalog) {
  // Catalog admission is the point at which a retired prototype becomes public.
  // Include catalogued app folders in the build set, then remove them from the
  // retired redirect/deletion list. Until admission the hard-coded retirement
  // behavior is unchanged.
  for (const game of catalog.games ?? []) {
    const folder = typeof game?.appFolder === "string" ? game.appFolder.trim() : "";
    if (folder && !publicRoutes.includes(folder) && existsSync(path.join(repoRoot, "apps", folder))) {
      publicRoutes.push(folder);
    }
  }
  // A catalogued folder must not also be on the retired list (it would be redirected away after the build).
  const cataloguedFolders = new Set((catalog.games ?? []).map((game) => game?.appFolder).filter(Boolean));
  const stillRetired = retiredPrototypeRoutes.filter((route) => cataloguedFolders.has(route));
  if (stillRetired.length) throw new Error(`catalogued games are still in retiredPrototypeRoutes: ${stillRetired.join(", ")}`);
}

function dropRedirectRulesForCataloguedRoutes(existing, catalog) {
  const cataloguedPaths = new Set((catalog.games ?? [])
    .map((game) => typeof game?.url === "string" ? game.url.trim().replace(/\/+$/, "") : "")
    .filter(Boolean));
  if (cataloguedPaths.size === 0) return existing;
  return existing.split("\n").filter((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return true;
    const from = trimmed.split(/\s+/)[0] ?? "";
    const normalized = from.replace(/\/\*$/, "").replace(/\/+$/, "");
    return !cataloguedPaths.has(normalized);
  }).join("\n");
}

const requiredPublicGameEngineHelpers = [
  "racingRoadMesh",
  "racingStartFinish",
  "publicRacingPresentation",
  "certifyRacingPresentation",
  "platformerGroundMesh",
  "platformerPlatformMesh",
  "platformerHazard",
  "platformerCheckpoint",
  "platformerFinish",
  "publicPlatformerPresentation",
  "certifyPlatformerPresentation"
];

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function assertEngineBuildContract() {
  const marketingPackage = readJson(path.join(marketingDir, "package.json"));
  const packageDependency = marketingPackage.dependencies?.["@aura3d/engine"];
  if (packageDependency !== expectedEngineVersion) {
    throw new Error(`marketing/package.json must depend on @aura3d/engine@${expectedEngineVersion}; found ${packageDependency ?? "missing"}`);
  }

  if (!existsSync(rootViteConfig)) {
    throw new Error(`root Vite config is missing: ${rootViteConfig}`);
  }

  if (!existsSync(engineSourceEntry)) {
    throw new Error(`@aura3d/engine public agent-api source entry is missing: ${engineSourceEntry}`);
  }

  assertRequiredEngineSourceHelpers();
}

export function assertShowcaseAssetsMaterialized(onlyRoute = undefined, root = repoRoot) {
  if (onlyRoute) {
    // Single-route build: only that route's own payload must be materialized. Typed assets it uses are checked one by
    // one when they are copied (`copyAuraAssetFile`), so unrelated pointers never block it.
    assertNoGitLfsPointers(
      path.join(root, "apps", onlyRoute, "public", "aura-assets"),
      `apps/${onlyRoute}/public/aura-assets`
    );
    return;
  }
  assertNoGitLfsPointers(
    path.join(root, "public", "aura-assets"),
    "public/aura-assets"
  );
  for (const collection of ["apps", "examples"]) {
    const collectionDir = path.join(root, collection);
    if (!existsSync(collectionDir)) continue;
    for (const entry of readdirSync(collectionDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      assertNoGitLfsPointers(
        path.join(collectionDir, entry.name, "public", "aura-assets"),
        `${collection}/${entry.name}/public/aura-assets`
      );
    }
  }
}

function assertRequiredEngineSourceHelpers() {
  const engineSource = [engineSourceEntry, ...engineGameSources]
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  const missingHelpers = requiredPublicGameEngineHelpers.filter((helper) => !engineSource.includes(`${helper}:`));
  if (missingHelpers.length > 0) {
    throw new Error(`@aura3d/engine public game presentation helpers are missing from source game API: ${missingHelpers.join(", ")}`);
  }
}

function writeViteConfig(tempDir) {
  const onlyRoute = process.env.AURA3D_ONLY_ROUTE?.trim();
  const routesToBuild = onlyRoute ? publicRoutes.filter((r) => r === onlyRoute) : publicRoutes;
  const routeInputs = Object.fromEntries(
    routesToBuild.map((route) => [route, path.join(repoRoot, "apps", route, "index.html")])
  );
  const retargetWorkerPath = path.join(repoRoot, "packages", "animation", "src", "pose", "retarget.worker.ts");
  const gamePackageEntry = path.join(repoRoot, "packages", "game", "src", "index.ts");

  const configPath = path.join(tempDir, "vite.config.mjs");
  writeFileSync(
    configPath,
    `import rootConfig, { createSourceWorkerEntryPlugin } from ${JSON.stringify(rootViteConfig)};

const rootAliases = Array.isArray(rootConfig.resolve?.alias) ? rootConfig.resolve.alias : [];
const retargetWorkerTarget = ${JSON.stringify(retargetWorkerPath)};

function resolveRetargetWorker() {
  return {
    name: "resolve-retarget-worker",
    resolveId(id) {
      if (
        id.endsWith("packages/animation/src/pose/retarget.worker.js") ||
        id.endsWith("packages/animation/src/pose/retarget.worker.ts")
      ) {
        return retargetWorkerTarget;
      }
      return null;
    }
  };
}

export default {
  root: ${JSON.stringify(repoRoot)},
  publicDir: false,
  base: "/",
  plugins: [resolveRetargetWorker(), createSourceWorkerEntryPlugin()],
  // K4: the render worker (createWorkerRendererWorker, \`?worker=1\`) is a module
  // worker with dynamic imports, so workers are emitted as ES modules. It is
  // only fetched when a page constructs it; default pages never do.
  worker: {
    format: "es",
    plugins: () => [resolveRetargetWorker(), createSourceWorkerEntryPlugin()]
  },
  resolve: {
    alias: [
      { find: /^@aura3d\\/engine\\/game\\/art$/, replacement: ${JSON.stringify(path.join(repoRoot, "packages", "game", "src", "art", "index.ts"))} },
      { find: /^@aura3d\\/engine\\/game\\/capture$/, replacement: ${JSON.stringify(path.join(repoRoot, "packages", "game", "src", "capture", "index.ts"))} },
      { find: /^@aura3d\\/engine\\/game\\/util$/, replacement: ${JSON.stringify(path.join(repoRoot, "packages", "game", "src", "util", "index.ts"))} },
      { find: /^@aura3d\\/engine\\/game\\/styles\\.css$/, replacement: ${JSON.stringify(path.join(repoRoot, "packages", "game", "src", "styles.css"))} },
      { find: /^@aura3d\\/engine\\/game$/, replacement: ${JSON.stringify(gamePackageEntry)} },
      { find: /^@aura3d\\/game$/, replacement: ${JSON.stringify(gamePackageEntry)} },
      { find: /^@aura3d\\/physics-rapier\\/runtime$/, replacement: ${JSON.stringify(path.join(repoRoot, "packages", "physics-rapier", "src", "runtime.ts"))} },
      { find: /^@aura3d\\/engine$/, replacement: ${JSON.stringify(enginePublicEntry)} },
      ...rootAliases.filter((entry) => entry.find !== "@aura3d/engine")
    ],
    dedupe: ["@aura3d/engine"]
  },
  build: {
    target: "es2022",
    outDir: ${JSON.stringify(distDir)},
    emptyOutDir: false,
    sourcemap: true,
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      input: ${JSON.stringify(routeInputs, null, 6)}
    }
  },
  optimizeDeps: {
    entries: ${JSON.stringify(Object.values(routeInputs), null, 4)},
    exclude: ["@aura3d/engine"]
  }
};
`,
    "utf8"
  );
  return configPath;
}

function runViteBuild(configPath) {
  const existingNodeOptions = process.env.NODE_OPTIONS ?? "";
  const nodeOptions = existingNodeOptions.includes("--max-old-space-size")
    ? existingNodeOptions
    : `${existingNodeOptions} --max-old-space-size=8192`.trim();
  const result = spawnSync("pnpm", ["exec", "vite", "build", "--config", configPath], {
    cwd: repoRoot,
    env: { ...process.env, FORCE_COLOR: "1", NODE_OPTIONS: nodeOptions },
    stdio: "inherit"
  });
  if (result.status !== 0) {
    throw new Error(`showcase route build failed with exit code ${result.status ?? "unknown"}`);
  }
}

function copyRouteHealth(onlyRoute) {
  for (const route of routesInScope(onlyRoute)) {
    const routeHealth = path.join(repoRoot, "apps", route, "route-health.json");
    if (!existsSync(routeHealth)) continue;
    const outputDir = path.join(distDir, "apps", route);
    cpSync(routeHealth, path.join(outputDir, "route-health.json"));
  }
  /*
   * Per-route public payloads (audio, textures, css, legacy bundles) are
   * served at both /apps/<route>/<name>/ and /<name>/ because route code
   * references them by absolute path. `aura-assets/` is excluded here: it is
   * mirrored once into dist/aura-assets by copyRouteLocalAuraAssets().
   */
  for (const route of routesInScope(onlyRoute)) {
    const routePublic = path.join(repoRoot, "apps", route, "public");
    if (!existsSync(routePublic)) continue;
    for (const entry of readdirSync(routePublic, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "aura-assets") continue;
      const source = path.join(routePublic, entry.name);
      const targetRouteDir = path.join(distDir, "apps", route, entry.name);
      mkdirSync(targetRouteDir, { recursive: true });
      cpSync(source, targetRouteDir, { recursive: true });
      const targetRootDir = path.join(distDir, entry.name);
      mkdirSync(targetRootDir, { recursive: true });
      cpSync(source, targetRootDir, { recursive: true });
    }
  }
}

function lstatIfPresent(file) {
  try {
    return lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function requireDirectory(dir, label) {
  const stat = lstatIfPresent(dir);
  if (!stat?.isDirectory()) throw new Error(`${label} is missing or is not a real directory: ${dir}`);
}

function assertBuiltRootAssets(html, outputDir) {
  const content = readFileSync(html, "utf8");
  for (const match of content.matchAll(/\b(?:src|href)\s*=\s*(["'])(\/assets\/[^"']*)\1/gi)) {
    const assetUrl = match[2].split(/[?#]/, 1)[0];
    const parts = assetUrl.slice("/assets/".length).split("/");
    let file = path.join(outputDir, "assets");
    requireDirectory(file, "Built root assets directory");
    for (let i = 0; i < parts.length; i++) {
      assertSafeAssetSegment(parts[i]);
      file = path.join(file, parts[i]);
      if (i < parts.length - 1) requireDirectory(file, "Built root asset directory");
      else if (!lstatIfPresent(file)?.isFile()) throw new Error(`Missing or unsafe built root asset: ${file}`);
    }
  }
}

function sameFileBytes(left, right) {
  if (lstatSync(left).size !== lstatSync(right).size) return false;
  const leftFd = openSync(left, "r");
  let rightFd;
  try {
    rightFd = openSync(right, "r");
    const a = Buffer.alloc(64 * 1024);
    const b = Buffer.alloc(64 * 1024);
    let position = 0;
    for (;;) {
      const n = readSync(leftFd, a, 0, a.length, position);
      const m = readSync(rightFd, b, 0, b.length, position);
      if (n !== m || !a.subarray(0, n).equals(b.subarray(0, m))) return false;
      if (n === 0) return true;
      position += n;
    }
  } finally {
    closeSync(leftFd);
    if (rightFd !== undefined) closeSync(rightFd);
  }
}

// The normal build already copies public directories to the original route.
// Check every public descendant before advertising its alias. Shared Aura
// assets are deduplicated at /aura-assets and must be byte-identical there.
function assertBuiltPublicTree(source, target, compareBytes = false) {
  requireDirectory(source, "Route public directory");
  requireDirectory(target, "Built route public directory");
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    assertSafeAssetSegment(entry.name);
    const sourcePath = path.join(source, entry.name);
    const targetPath = path.join(target, entry.name);
    const targetStat = lstatIfPresent(targetPath);
    if (entry.isDirectory()) {
      assertBuiltPublicTree(sourcePath, targetPath, compareBytes);
    } else if (entry.isFile()) {
      if (!targetStat?.isFile()) throw new Error(`Missing or unsafe built public asset: ${targetPath}`);
      if (compareBytes && !sameFileBytes(sourcePath, targetPath)) {
        throw new Error(`Shared Aura asset collision: ${sourcePath} differs from ${targetPath}`);
      }
    } else {
      throw new Error(`Unsafe route public asset (symlinks are not supported): ${sourcePath}`);
    }
  }
}

// Exported for fixture-only unit tests. No source public/_redirects is edited:
// Vite copied it to dist already, and only that output receives generated rules.
export function buildCatalogRouteAliases({ catalog, routes, reservedRoutes = [], rootDir, outDir, onlyRoute }) {
  // Single-route build: validate against the full route list, then refresh only this route's aliases (the other
  // routes' generated rules stay as the full build wrote them).
  const aliases = catalogRouteAliases(catalog, routes, reservedRoutes)
    .filter((alias) => onlyRoute === undefined || alias.appFolder === onlyRoute);
  requireDirectory(rootDir, "Repository root");
  requireDirectory(path.join(rootDir, "apps"), "Repository apps directory");
  requireDirectory(outDir, "Build output");
  const outputApps = path.join(outDir, "apps");
  requireDirectory(outputApps, "Built apps directory");

  const redirectsPath = path.join(outDir, "_redirects");
  const redirectsStat = lstatIfPresent(redirectsPath);
  if (redirectsStat && !redirectsStat.isFile()) throw new Error(`Unsafe build _redirects: ${redirectsPath}`);
  const existingRedirects = redirectsStat ? readFileSync(redirectsPath, "utf8") : "";
  const entriesByApp = new Map();
  const publicFilesToCopy = [];

  for (const alias of aliases) {
    const appDir = path.join(rootDir, "apps", alias.appFolder);
    const builtDir = path.join(outputApps, alias.appFolder);
    requireDirectory(appDir, "Catalog app source");
    requireDirectory(builtDir, "Built catalog app source");
    const html = path.join(builtDir, "index.html");
    const htmlStat = lstatIfPresent(html);
    if (!htmlStat?.isFile() || htmlStat.size === 0) throw new Error(`Missing or unsafe built source HTML: ${html}`);
    assertBuiltRootAssets(html, outDir);

    const entries = new Map();
    for (const entry of readdirSync(builtDir, { withFileTypes: true })) {
      assertSafeAssetSegment(entry.name);
      if (entry.name === "index.html") continue;
      if (!entry.isFile() && !entry.isDirectory()) {
        throw new Error(`Unsafe built route asset (symlinks are not supported): ${path.join(builtDir, entry.name)}`);
      }
      entries.set(entry.name, { name: entry.name, kind: entry.isDirectory() ? "directory" : "file" });
    }

    const publicDir = path.join(appDir, "public");
    const publicStat = lstatIfPresent(publicDir);
    if (publicStat && !publicStat.isDirectory()) throw new Error(`Unsafe route public directory: ${publicDir}`);
    if (publicStat) {
      for (const entry of readdirSync(publicDir, { withFileTypes: true })) {
        assertSafeAssetSegment(entry.name);
        const source = path.join(publicDir, entry.name);
        const built = path.join(builtDir, entry.name);
        if (entry.name === "index.html" || entry.name === "route-health.json") {
          throw new Error(`Route public file collides with built output: ${source}`);
        }
        if (entry.name === "aura-assets") {
          if (!entry.isDirectory() || entries.has(entry.name)) throw new Error(`Unsafe or duplicate Aura assets: ${source}`);
          const sharedAssets = path.join(outDir, "aura-assets");
          if (!lstatIfPresent(sharedAssets)?.isDirectory()) {
            throw new Error(`Shared Aura assets for ${alias.url} are missing; CDN-only builds need an explicit route-local asset mapping: ${sharedAssets}`);
          }
          assertBuiltPublicTree(source, sharedAssets, true);
          entries.set(entry.name, { name: entry.name, kind: "directory", sharedAuraAssets: true });
        } else if (entry.isDirectory()) {
          if (entries.get(entry.name)?.kind !== "directory") throw new Error(`Missing built public directory: ${built}`);
          assertBuiltPublicTree(source, built);
        } else if (entry.isFile()) {
          assertNotGitLfsPointer(source, `Route public asset ${source}`);
          const builtStat = lstatIfPresent(built);
          if (builtStat && (!builtStat.isFile() || !sameFileBytes(source, built))) {
            throw new Error(`Route public file collides with built output: ${built}`);
          }
          if (!builtStat) publicFilesToCopy.push({ source, built });
          entries.set(entry.name, { name: entry.name, kind: "file" });
        } else {
          throw new Error(`Unsafe route public asset (symlinks are not supported): ${source}`);
        }
      }
    }
    entriesByApp.set(alias.appFolder, [...entries.values()]);
  }

  const plan = planAliasRedirects(aliases, entriesByApp, existingRedirects,
    onlyRoute === undefined ? {} : { preserveOtherRoutes: true, rebuiltSourceUrls: [`/apps/${onlyRoute}/`] });
  for (const alias of aliases) {
    const targetDir = path.join(outputApps, alias.slug);
    const targetStat = lstatIfPresent(targetDir);
    if (!targetStat) continue;
    if (!targetStat.isDirectory() || plan.previous.get(alias.url) !== alias.sourceUrl) {
      throw new Error(`Catalog alias collides with existing build output: ${targetDir}`);
    }
    // Single-route refresh: the alias directory is this build's own previous output; it is replaced below.
    if (onlyRoute !== undefined) continue;
    const copiedDirs = new Set((entriesByApp.get(alias.appFolder) ?? []).filter((e) => e.kind === "directory" && !e.sharedAuraAssets).map((e) => e.name));
    for (const entry of readdirSync(targetDir, { withFileTypes: true })) {
      if (entry.isDirectory() && copiedDirs.has(entry.name)) continue;
      if (entry.name !== "index.html" || !entry.isFile()) {
        throw new Error(`Catalog alias contains unexpected build output: ${targetDir}/${entry.name}`);
      }
    }
  }

  // Preflight above covers every alias before any writes. HTML and route-local directories are copied;
  // shared Aura assets keep their one copy behind the alias rewrite.
  for (const file of publicFilesToCopy) copyFileSync(file.source, file.built, constants.COPYFILE_EXCL);
  for (const alias of aliases) {
    const targetDir = path.join(outputApps, alias.slug);
    if (onlyRoute !== undefined) rmSync(targetDir, { recursive: true, force: true });
    mkdirSync(targetDir, { recursive: true });
    copyFileSync(path.join(outputApps, alias.appFolder, "index.html"), path.join(targetDir, "index.html"));
    // Route-local directories (fonts, ...) are copied too: Cloudflare Pages does not reliably apply the
    // alias rewrite rules for them, which left Serpentine Sky Run and Shadowstep Gauntlet without their
    // fonts (2026-11-09). Shared Aura assets stay single-copy behind their rewrite.
    for (const entry of entriesByApp.get(alias.appFolder) ?? []) {
      if (entry.kind !== "directory" || entry.sharedAuraAssets) continue;
      cpSync(path.join(outputApps, alias.appFolder, entry.name), path.join(targetDir, entry.name), { recursive: true, force: true });
    }
  }
  if (aliases.length || redirectsStat) writeFileSync(redirectsPath, plan.text, "utf8");
  return aliases;
}

function ensureBuiltRouteFavicons(onlyRoute) {
  for (const route of routesInScope(onlyRoute)) {
    const builtHtml = path.join(distDir, "apps", route, "index.html");
    if (!existsSync(builtHtml)) continue;
    const html = readFileSync(builtHtml, "utf8");
    // Source games may carry an empty favicon or a Vite-hashed icon from an older build.
    const withoutFavicons = html.replace(/<link\b(?=[^>]*\brel=["'](?:shortcut )?icon["'])[^>]*>\s*/gi, "");
    const withFavicon = withoutFavicons.replace(
      /(<meta\s+charset=[^>]+>)/i,
      `$1\n    <link rel="icon" type="image/svg+xml" href="/favicon.svg">`
    );
    if (withFavicon === withoutFavicons) {
      throw new Error(`Could not inject the shared favicon into built route: ${builtHtml}`);
    }
    writeFileSync(builtHtml, withFavicon, "utf8");
  }
}

function copyAuraAssets(onlyRoute) {
  const manifest = readJson(path.join(repoRoot, "aura.assets.json"));
  const manifestAssets = new Map(manifest.assets.map((asset) => [asset.id, asset]));
  const routeAssetIds = collectRouteAssetIds(manifestAssets, onlyRoute);
  const ignoredTokens = new Set();
  const copiedAssetIds = new Set();

  for (const assetId of routeAssetIds) {
    const asset = manifestAssets.get(assetId);
    if (!asset) {
      ignoredTokens.add(assetId);
      continue;
    }
    // Model GLBs are copied by copyReferencedBuiltAuraAssets() from the URLs the built routes actually reference, so
    // historical sourcePath / documentation mentions never pull unused root GLBs into marketing/dist/aura-assets/.
    if (asset.type === "model") {
      continue;
    }
    copyAuraAssetFile(asset.url);
    if (asset.thumbnailUrl) copyAuraAssetFile(asset.thumbnailUrl);
    copiedAssetIds.add(assetId);
  }

  console.log(`Copied ${copiedAssetIds.size} typed Aura assets for website showcase routes.`);
  if (ignoredTokens.size > 0) {
    console.log(`Ignored non-asset documentation tokens: ${Array.from(ignoredTokens).sort().join(", ")}.`);
  }

  for (const sharedPublicSubdir of ["aura-environments", "aura-decoders", "hdri", "packs", "probes"]) {
    const sourceSubdir = path.join(repoRoot, "public", sharedPublicSubdir);
    if (existsSync(sourceSubdir)) {
      const targetSubdir = path.join(distDir, sharedPublicSubdir);
      mkdirSync(targetSubdir, { recursive: true });
      cpSync(sourceSubdir, targetSubdir, { recursive: true, dereference: true, force: true });
      console.log(`Mirrored public/${sharedPublicSubdir} to ${sharedPublicSubdir}/.`);
    }
  }

  for (const route of onlyRoute ? [onlyRoute] : showcaseRoutes) {
    const routePublicAssets = path.join(repoRoot, "apps", route, "public", "aura-assets");
    if (existsSync(routePublicAssets)) {
      copyRouteLocalAuraAssets(route);
    }
  }
  copyReferencedBuiltAuraAssets();
}

/**
 * Copy every `/aura-assets/<file>` the built showcase output references (Idol GLBs admitted to the root manifest and
 * imported through route asset modules) from repo-root public/aura-assets. Exact by construction: only files a built
 * route can request are shipped, and verify-asset-urls then proves each one resolves.
 */
function copyReferencedBuiltAuraAssets() {
  const urlPattern = /\/aura-assets\/[A-Za-z0-9_.\-/]+\.(?:glb|gltf|bin|png|jpe?g|webp|ktx2|hdr|svg|mp3|ogg|wav|json)/g;
  const referenced = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (full === path.join(distDir, "aura-assets")) continue;
        walk(full);
      } else if (/\.(?:js|mjs|html|json|css)$/.test(entry.name)) {
        for (const match of readFileSync(full, "utf8").matchAll(urlPattern)) referenced.add(match[0]);
      }
    }
  };
  walk(distDir);
  let copied = 0;
  const unresolved = [];
  for (const url of referenced) {
    const target = path.join(distDir, url);
    if (existsSync(target)) continue;
    const source = path.join(repoRoot, "public", url);
    if (!existsSync(source)) { unresolved.push(url); continue; }
    copyAuraAssetFile(url);
    copied += 1;
  }
  console.log(`Copied ${copied} referenced root /aura-assets files into the built site${unresolved.length ? ` (${unresolved.length} referenced URL(s) have no source file; verify-asset-urls reports them)` : ""}.`);
}

function resolveShowcaseAssetBaseUrl() {
  const configuredBase = process.env.AURA3D_SHOWCASE_ASSET_BASE_URL?.trim();
  if (!configuredBase) return "";
  if (configuredBase === "jsdelivr") {
    return `https://cdn.jsdelivr.net/npm/${expectedShowcaseAssetPackage}@${expectedShowcaseAssetVersion}/aura-assets`;
  }
  return configuredBase.replace(/\/+$/, "");
}

function collectRouteAssetIds(manifestAssets, onlyRoute) {
  const routeAssetIds = new Set();
  const assetReferencePattern = /(?:assets|rootAssets)(?:\s+as\s+any\))?\.([A-Za-z0-9_$]+)/g;
  const routeEntries = [
    ...routesInScope(onlyRoute).map((route) => [route, path.join(repoRoot, "apps", route, "src")])
  ];
  for (const [route, routeDir] of routeEntries) {
    if (!existsSync(routeDir)) continue;
    const routeFiles = collectRouteFiles(routeDir);
    const routeSource = routeFiles.map((file) => readFileSync(file, "utf8")).join("\n");

    for (const [assetId, asset] of manifestAssets) {
      const sourcePaths = [asset.source, asset.provenance?.sourcePath].filter(
        (value) => typeof value === "string"
      );
      if (
        sourcePaths.some((value) => value.replaceAll("\\", "/").startsWith(`apps/${route}/`))
        || routeSource.includes(assetId)
      ) {
        routeAssetIds.add(assetId);
      }
    }

    for (const file of routeFiles) {
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(assetReferencePattern)) {
        routeAssetIds.add(match[1]);
      }
    }
  }
  return routeAssetIds;
}

function collectRouteFiles(routeDir) {
  const files = [];
  for (const entry of readdirSync(routeDir, { withFileTypes: true })) {
    const entryPath = path.join(routeDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "dist" || entry.name === "node_modules") continue;
      files.push(...collectRouteFiles(entryPath));
    } else if (entry.isFile() && /\.(?:ts|tsx|js|jsx|json|md)$/.test(entry.name)) {
      files.push(entryPath);
    }
  }
  return files;
}

function copyAuraAssetFile(assetUrl) {
  if (!assetUrl.startsWith("/aura-assets/")) {
    throw new Error(`Website showcase asset URL must be under /aura-assets/: ${assetUrl}`);
  }
  const source = path.join(repoRoot, "public", assetUrl);
  const target = path.join(distDir, assetUrl);
  if (!existsSync(source)) {
    throw new Error(`Website showcase asset file is missing: ${source}`);
  }
  assertNotGitLfsPointer(source, `Website showcase asset ${assetUrl}`);
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(source, target);
}

function copyRouteLocalAuraAssets(route) {
  const source = path.join(repoRoot, "apps", route, "public", "aura-assets");
  const target = path.join(distDir, "aura-assets");
  const rootAuraAssets = path.join(repoRoot, "public", "aura-assets");
  if (!existsSync(source)) throw new Error(`route-local Aura assets are missing: ${source}`);
  assertNoGitLfsPointers(source, `apps/${route}/public/aura-assets`);
  mkdirSync(target, { recursive: true });
  const copyMissingOnly = (srcDir, dstDir, rootCheckDir) => {
    mkdirSync(dstDir, { recursive: true });
    for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
      const srcPath = path.join(srcDir, entry.name);
      const dstPath = path.join(dstDir, entry.name);
      const rootPath = path.join(rootCheckDir, entry.name);
      if (entry.isDirectory()) {
        copyMissingOnly(srcPath, dstPath, rootPath);
      } else if (!existsSync(dstPath)) {
        if (existsSync(rootPath)) {
          copyFileSync(rootPath, dstPath);
        } else {
          copyFileSync(srcPath, dstPath);
        }
      }
    }
  };
  copyMissingOnly(source, target, rootAuraAssets);
}

export function assertBuiltRoutes(onlyRoute = undefined, outDir = distDir, catalog = readJson(path.join(repoRoot, "tools", "site", "games.catalog.json"))) {
  if (onlyRoute) {
    // Single-route build: dist may hold other routes' stale output, so only this route is checked and nothing else
    // (retired redirects, `showcase-index`) is written or required.
    assertNoGitLfsPointers(path.join(outDir, "apps", onlyRoute), `marketing/dist/apps/${onlyRoute}`);
    const builtHtml = path.join(outDir, "apps", onlyRoute, "index.html");
    if (!existsSync(builtHtml)) throw new Error(`showcase route did not build: ${builtHtml}`);
    return;
  }
  const distDir = outDir;
  assertNoGitLfsPointers(distDir, "marketing/dist");

  for (const route of supersededPublicRoutes) {
    const staleRoute = path.join(distDir, "apps", route);
    rmSync(staleRoute, { recursive: true, force: true });
    const stalePoster = path.join(distDir, "previews", "showcase", `${route}.png`);
    rmSync(stalePoster, { force: true });
  }

  for (const route of publicRoutes) {
    const builtHtml = path.join(distDir, "apps", route, "index.html");
    if (!existsSync(builtHtml)) {
      throw new Error(`showcase route did not build: ${builtHtml}`);
    }
  }

  for (const route of supersededPublicRoutes) {
    if (existsSync(path.join(distDir, "apps", route, "index.html"))) {
      throw new Error(`superseded or duplicate route must not be published by marketing build: ${route}`);
    }
    if (existsSync(path.join(distDir, "previews", "showcase", `${route}.png`))) {
      throw new Error(`superseded or duplicate poster must not be published by marketing build: ${route}`);
    }
  }

  const redirectHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/apps/showcase-index/"><meta name="robots" content="noindex, follow"><link rel="canonical" href="https://aura3d.auraone.ai/apps/showcase-index/"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><title>Moved: Aura3D browser games</title><script>window.location.replace("/apps/showcase-index/");</script></head><body style="background:#fbfbf8;color:#1a1e26;font-family:sans-serif;padding:24px">Redirecting to <a href="/apps/showcase-index/" style="color:#0e6b7c">Aura3D Showcase Index</a>...</body></html>\n`;

  for (const route of retiredPrototypeRoutes) {
    const retiredDir = path.join(distDir, "apps", route);
    rmSync(retiredDir, { recursive: true, force: true });
    mkdirSync(retiredDir, { recursive: true });
    writeFileSync(path.join(retiredDir, "index.html"), redirectHtml, "utf8");
  }

  for (const clashPath of [
    ["showcase", "aura-clash"],
    ["showcase", "aura-clash", "playable"],
    ["apps", "aura-clash"]
  ]) {
    const targetDir = path.join(distDir, ...clashPath);
    rmSync(targetDir, { recursive: true, force: true });
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(path.join(targetDir, "index.html"), redirectHtml, "utf8");
  }

  const retiredRedirectPaths = [
    ...retiredPrototypeRoutes.map((route) => `/apps/${route}`),
    "/showcase/aura-clash/playable", "/showcase/aura-clash", "/apps/aura-clash", "/apps/parapet-duel", "/apps/rain-relay-dispatch", "/examples/neon-corridor-strike"
  ];
  const builtRedirects = path.join(distDir, "_redirects");
  const existing = dropRedirectRulesForCataloguedRoutes(existsSync(builtRedirects) ? readFileSync(builtRedirects, "utf8") : "", catalog);
  const rules = retiredRedirectPaths.flatMap((from) => [`${from} /apps/showcase-index/ 301`, `${from}/ /apps/showcase-index/ 301`])
    .filter((rule) => !existing.split("\n").some((line) => line.trim().startsWith(rule.split(" ")[0] + " ")));
  if (rules.length) {
    // Retired routes answer 301 (a real redirect, not a 200 page with a meta refresh). Prepended: Pages honours the first match.
    writeFileSync(builtRedirects, `# Retired showcase routes (generated by build-showcase-routes.mjs)\n${rules.join("\n")}\n\n${existing}`, "utf8");
  }

  const retiredCorridorDir = path.join(distDir, "examples", "neon-corridor-strike");
  rmSync(retiredCorridorDir, { recursive: true, force: true });
  mkdirSync(retiredCorridorDir, { recursive: true });
  writeFileSync(path.join(retiredCorridorDir, "index.html"), redirectHtml, "utf8");
}

export function main() {
  assertEngineBuildContract();
  const catalog = readJson(path.join(repoRoot, "tools", "site", "games.catalog.json"));
  syncCatalogueDrivenPublicRoutes(catalog);
  const onlyRoute = resolveOnlyRoute();
  // Validate catalog paths/collisions before starting the expensive Vite build.
  catalogRouteAliases(catalog, publicRoutes, reservedAliasRoutes);
  const showcaseAssetBaseUrl = resolveShowcaseAssetBaseUrl();
  if (!showcaseAssetBaseUrl) assertShowcaseAssetsMaterialized(onlyRoute);
  const tempDir = mkdtempSync(path.join(tmpdir(), "aura3d-marketing-showcase-"));
  try {
    const configPath = writeViteConfig(tempDir);
    runViteBuild(configPath);
    ensureBuiltRouteFavicons(onlyRoute);
    for (const game of catalog.games) {
      if (onlyRoute && game.appFolder !== onlyRoute) continue;
      const page = path.join(distDir, "apps", game.appFolder, "index.html");
      const guide = gameGuidePath(game);
      const html = readFileSync(page, "utf8");
      // Keep the game's own credit placement, including touch and embedded layouts.
      const linked = html.replace(/<a\b([^>]*)>Built with Aura3D<\/a>/i, (_, attributes) => {
        const attrs = attributes.replace(/ href="[^"]*"/, "").replace(/ target="[^"]*"/, "");
        return `<a${attrs} href="${guide}" target="_top">Built with Aura3D</a>`;
      });
      if (!linked.includes(`href="${guide}"`)) throw new Error(`Game is missing its guide link: ${game.appFolder}`);
      if (linked !== html) writeFileSync(page, linked);
    }
    copyRouteHealth(onlyRoute);
    if (showcaseAssetBaseUrl) {
      removeLocalAuraAssets(distDir);
    } else if (!onlyRoute || !existsSync(path.join(distDir, "aura-assets"))) {
      copyAuraAssets(onlyRoute);
    }
    assertBuiltRoutes(onlyRoute, distDir, catalog);
    let aliases;
    if (!onlyRoute) {
      aliases = buildCatalogRouteAliases({ catalog, routes: publicRoutes, reservedRoutes: reservedAliasRoutes, rootDir: repoRoot, outDir: distDir });
    } else {
      // Refreshes this route's aliases in place (alias HTML, route-local directories and their _redirects rules) and
      // keeps every other route's generated rules, so a single-route build into a full dist exits 0.
      aliases = catalog.games.some((game) => game?.appFolder === onlyRoute)
        ? buildCatalogRouteAliases({ catalog, routes: publicRoutes, reservedRoutes: reservedAliasRoutes, rootDir: repoRoot, outDir: distDir, onlyRoute })
        : [];
    }
    // Copy aliases before the optional CDN pass so both HTML copies and any
    // newly included route-local public files receive identical URL rewriting.
    if (showcaseAssetBaseUrl) rewriteBuiltAuraAssetUrls(distDir, showcaseAssetBaseUrl);
    if (onlyRoute) {
      console.log(`Built single showcase route ${onlyRoute} (AURA3D_ONLY_ROUTE), ${aliases.length} catalog aliases; other routes were not built or checked.`);
      return;
    }
    console.log(`Built ${showcaseRoutes.length} showcase routes, ${aliases.length} catalog aliases, and ${evidenceRoutes.length} evidence routes with the local @aura3d/engine public source (lanes included) for package version ${expectedEngineVersion}.`);
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
