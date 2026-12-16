// Three Lights Check (`material_preview`) and multi-angle `screenshot_compare` engine for @aura3d/mcp.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { findInstalledPackage } from "./dts.js";
import { launchHeadlessPage, startStaticServer, type EphemeralServer, type HeadlessPage } from "./browser.js";
import {
  analyzePngMetrics,
  comparePngBuffers,
  evaluateRigCritic,
  type MaterialCriticIssue,
  type PngDiffMetrics,
  type PngMetrics,
  type ThreeLightsRigName
} from "./pngMetrics.js";

export const THREE_LIGHTS_RIGS: readonly ThreeLightsRigName[] = ["afternoon-sun", "backlight", "dusk"] as const;

export const SUPPORTED_MATERIAL_PRESETS = [
  "carPaint",
  "damascusSteel",
  "opal",
  "patina",
  "brushedMetal",
  "gold",
  "chrome",
  "glass",
  "tooledLeather",
  "asphalt",
  "powderCoat",
  "castIron",
  "galvanizedZinc",
  "turnedMetal",
  "anodizedTitanium",
  "carbonFiber",
  "diamondPlate",
  "brick",
  "ceramicTile",
  "marble",
  "terrazzo",
  "wovenFabric",
  "bark",
  "sandRipples",
  "rubber",
  "wood",
  "plastic",
  "pbr",
  "clearcoat",
  "clearcoatPaint",
  "blackRubber",
  "clearGlass",
  "frostedGlass",
  "matteClay",
  "ceramic",
  "lacquer",
  "metal",
  "glowingEmissive"
] as const;

export interface MaterialPreviewOptions {
  readonly material?: string | Record<string, unknown>;
  readonly url?: string;
  readonly dist?: string;
  readonly route?: string;
  readonly outDir?: string;
  readonly width?: number;
  readonly height?: number;
  readonly settleMs?: number;
  readonly projectDir: string;
}

export interface RigPreviewResult {
  readonly rig: ThreeLightsRigName;
  readonly path: string;
  readonly metrics: PngMetrics;
  readonly issues: readonly MaterialCriticIssue[];
}

export interface MaterialPreviewReport {
  readonly ok: boolean;
  readonly mode: "standalone-material" | "live-scene";
  readonly material: string | Record<string, unknown>;
  readonly backend?: string;
  readonly driver?: "playwright" | "chrome-cdp";
  readonly outDir: string;
  readonly rigs: Partial<Record<ThreeLightsRigName, RigPreviewResult>>;
  readonly issues: readonly MaterialCriticIssue[];
  readonly consoleErrors: readonly string[];
  readonly summary: string;
  readonly error?: string;
}

export interface ScreenshotCompareOptions {
  readonly url?: string;
  readonly dist?: string;
  readonly route?: string;
  readonly baselineDir?: string;
  readonly baselinePng?: string;
  readonly outDir?: string;
  readonly single?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly settleMs?: number;
  readonly projectDir: string;
}

export interface ShotEntry {
  readonly name: string;
  readonly path: string;
  readonly metrics: PngMetrics;
  readonly baselinePath?: string;
  readonly diff?: PngDiffMetrics;
}

export interface ScreenshotCompareReport {
  readonly ok: boolean;
  readonly target: string;
  readonly driver?: "playwright" | "chrome-cdp";
  readonly outDir: string;
  readonly shots: readonly ShotEntry[];
  readonly hasRegressions: boolean;
  readonly consoleErrors: readonly string[];
  readonly summary: string;
  readonly error?: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const bundleCache = new Map<string, string>();

/** Normalize a material argument (preset name, JSON string, or raw object) into a descriptor. */
export function normalizeMaterialInput(input: string | Record<string, unknown> | undefined): {
  readonly label: string;
  readonly slug: string;
  readonly preset?: string;
  readonly props?: Record<string, unknown>;
} {
  if (input === undefined || input === "") {
    return { label: "carPaint", slug: "carpaint", preset: "carPaint" };
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("{")) {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const preset = typeof parsed.preset === "string" ? parsed.preset : undefined;
      const label = preset ?? (typeof parsed.name === "string" ? parsed.name : "custom-material");
      return {
        label,
        slug: label.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "custom-material",
        preset,
        props: parsed
      };
    }
    return {
      label: trimmed,
      slug: trimmed.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "material",
      preset: trimmed
    };
  }
  const preset = typeof input.preset === "string" ? input.preset : undefined;
  const label = preset ?? (typeof input.name === "string" ? input.name : "custom-material");
  return {
    label,
    slug: label.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "custom-material",
    preset,
    props: input
  };
}

/** Find the built `@aura3d/engine` ESM entry either in the project's node_modules or in the Aura3D monorepo. */
export function findEngineEntry(projectDir: string): { readonly entry: string; readonly resolveDir: string } | undefined {
  const installed = findInstalledPackage(projectDir, "@aura3d/engine");
  if (installed) {
    const candidates = [
      join(installed.dir, "dist", "engine", "index.js"),
      join(installed.dir, "dist", "index.js")
    ];
    for (const c of candidates) {
      if (existsSync(c)) return { entry: c, resolveDir: installed.dir };
    }
  }
  // Walk upward from projectDir and from this package directory to locate the Aura3D monorepo build
  for (const start of [resolve(projectDir), resolve(here, "..", "..", "..")]) {
    let dir = start;
    for (let depth = 0; depth < 6; depth++) {
      const distEngine = join(dir, "dist", "engine", "index.js");
      if (existsSync(distEngine)) return { entry: distEngine, resolveDir: dir };
      const pkgEngine = join(dir, "packages", "engine", "dist", "index.js");
      if (existsSync(pkgEngine)) return { entry: pkgEngine, resolveDir: dir };
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return undefined;
}

interface EsbuildLike {
  build(options: Record<string, unknown>): Promise<{ outputFiles: Array<{ text: string }> }>;
}

async function loadEsbuild(projectDir: string): Promise<EsbuildLike | undefined> {
  const searchBases = [resolve(projectDir), resolve(here, "..", "..", "..")];
  for (const base of searchBases) {
    try {
      const req = createRequire(join(base, "package.json"));
      const resolved = req.resolve("esbuild");
      const mod = (await import(resolved)) as Partial<EsbuildLike> & { default?: EsbuildLike };
      if (typeof mod.build === "function") return mod as EsbuildLike;
      if (mod.default && typeof mod.default.build === "function") return mod.default;
    } catch {
      // try next base
    }
  }
  try {
    const mod = (await import("esbuild")) as Partial<EsbuildLike> & { default?: EsbuildLike };
    if (typeof mod.build === "function") return mod as EsbuildLike;
    if (mod.default && typeof mod.default.build === "function") return mod.default;
    return undefined;
  } catch {
    return undefined;
  }
}

/** Generate the browser ESM source for the Three Lights Check studio shaderball viewer. */
function buildPreviewEntrySource(engineImportSpecifier: string): string {
  return `
import { createAuraApp, scene, camera, lights, environments, primitives, material, effects } from ${JSON.stringify(engineImportSpecifier)};

const PRESET_FALLBACKS = {
  gold: (o = {}) => material.metal({ name: "gold", color: "#e5b84b", roughness: 0.16, metalness: 0.98, envMapIntensity: 1.25, ...o }),
  plastic: (o = {}) => material.pbr({ name: "plastic", color: "#2563eb", roughness: 0.3, metalness: 0.0, clearcoat: 0.38, clearcoatRoughness: 0.14, envMapIntensity: 0.95, ...o }),
  rubber: (o = {}) => typeof material.rubber === "function" ? material.rubber(o) : material.pbr({ name: "rubber", color: "#1a1f29", roughness: 0.88, metalness: 0.0, envMapIntensity: 0.32, ...o }),
  chrome: (o = {}) => typeof material.chrome === "function" ? material.chrome(o) : material.metal({ name: "chrome", color: "#e8eef5", roughness: 0.05, metalness: 1.0, envMapIntensity: 1.35, ...o }),
  carbonFiber: (o = {}) => typeof material.carbonFiber === "function" ? material.carbonFiber(o) : material.pbr({ name: "carbonFiber", color: "#1a1f26", roughness: 0.24, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.35, ...o }),
  diamondPlate: (o = {}) => typeof material.diamondPlate === "function" ? material.diamondPlate(o) : material.metal({ name: "diamondPlate", color: "#8e98a4", roughness: 0.32, metalness: 0.92, envMapIntensity: 1.25, ...o }),
  brick: (o = {}) => typeof material.brick === "function" ? material.brick(o) : material.pbr({ name: "brick", color: "#8c4230", roughness: 0.84, metalness: 0, envMapIntensity: 0.52, ...o }),
  ceramicTile: (o = {}) => typeof material.ceramicTile === "function" ? material.ceramicTile(o) : material.pbr({ name: "ceramicTile", color: "#ece9e1", roughness: 0.18, metalness: 0, clearcoat: 0.72, clearcoatRoughness: 0.08, envMapIntensity: 1.05, ...o }),
  marble: (o = {}) => typeof material.marble === "function" ? material.marble(o) : material.pbr({ name: "marble", color: "#e9e6df", roughness: 0.14, metalness: 0, clearcoat: 0.65, clearcoatRoughness: 0.06, envMapIntensity: 1.15, ...o }),
  terrazzo: (o = {}) => typeof material.terrazzo === "function" ? material.terrazzo(o) : material.pbr({ name: "terrazzo", color: "#d9d3c7", roughness: 0.28, metalness: 0, clearcoat: 0.32, clearcoatRoughness: 0.14, envMapIntensity: 0.88, ...o }),
  wovenFabric: (o = {}) => typeof material.wovenFabric === "function" ? material.wovenFabric(o) : material.pbr({ name: "wovenFabric", color: "#435368", roughness: 0.88, metalness: 0, sheen: 0.55, sheenRoughness: 0.72, envMapIntensity: 0.45, ...o }),
  bark: (o = {}) => typeof material.bark === "function" ? material.bark(o) : material.pbr({ name: "bark", color: "#4b392b", roughness: 0.92, metalness: 0, envMapIntensity: 0.38, ...o }),
  sandRipples: (o = {}) => typeof material.sandRipples === "function" ? material.sandRipples(o) : material.pbr({ name: "sandRipples", color: "#d9c298", roughness: 0.86, metalness: 0, envMapIntensity: 0.52, ...o })
};

function resolveTargetMaterial(spec) {
  const preset = spec && typeof spec.preset === "string" ? spec.preset : undefined;
  const props = spec && spec.props && typeof spec.props === "object" ? { ...spec.props } : {};
  delete props.preset;
  if (preset) {
    if (typeof material[preset] === "function") {
      try {
        return material[preset](props);
      } catch {
        return material[preset]();
      }
    }
    if (PRESET_FALLBACKS[preset]) return PRESET_FALLBACKS[preset](props);
  }
  if (Number(props.transmission) > 0 && typeof material.glass === "function") return material.glass(props);
  if (Number(props.clearcoat) > 0 && typeof material.clearcoat === "function") return material.clearcoat(props);
  if (Number(props.metalness ?? props.metallic) > 0.7 && typeof material.metal === "function") return material.metal(props);
  return material.pbr({ color: "#b91c1c", roughness: 0.3, metalness: 0.2, ...props });
}

const RIGS = {
  "afternoon-sun": {
    background: "#273140",
    exposure: 1.0,
    envIntensity: 0.68,
    envRotation: 0.4,
    envColor: "#f6f8ff",
    hemi: { skyColor: "#bed8ff", groundColor: "#4a3c32", intensity: 0.58 },
    lights: [
      { name: "afternoon-sun-key", position: [4.6, 3.6, 3.8], color: "#fff1d8", intensity: 2.35, shadow: { bias: 0.002 } },
      { name: "afternoon-cool-fill", position: [-4.2, 1.9, 2.4], color: "#b6d2ff", intensity: 0.46, shadow: false }
    ]
  },
  backlight: {
    background: "#111620",
    exposure: 0.98,
    envIntensity: 0.48,
    envRotation: 2.3,
    envColor: "#d4e3ff",
    hemi: { skyColor: "#708db8", groundColor: "#1b202b", intensity: 0.36 },
    lights: [
      { name: "backlight-rim", position: [-1.5, 2.4, -4.8], color: "#eaf3ff", intensity: 3.2, shadow: { bias: 0.002 } },
      { name: "backlight-kicker", position: [3.6, 1.9, -3.5], color: "#ffd6ad", intensity: 1.65, shadow: false },
      { name: "backlight-front-fill", position: [0.5, 1.3, 4.5], color: "#8ba4c7", intensity: 0.55, shadow: false }
    ]
  },
  dusk: {
    background: "#0f172b",
    exposure: 1.04,
    envIntensity: 0.58,
    envRotation: 4.1,
    envColor: "#9db8e8",
    hemi: { skyColor: "#4670ba", groundColor: "#1b2133", intensity: 0.6 },
    lights: [
      { name: "dusk-amber-sun", position: [-5.6, 1.15, 2.3], color: "#ff8c3e", intensity: 2.35, shadow: { bias: 0.002 } },
      { name: "dusk-blue-rim", position: [4.2, 2.4, -2.8], color: "#5d8be0", intensity: 0.95, shadow: false }
    ]
  }
};

function buildRigScene(rigName, targetMat) {
  const cfg = RIGS[rigName] || RIGS["afternoon-sun"];
  const plinthMat = material.pbr({ color: "#262b33", roughness: 0.78, metalness: 0.05, envMapIntensity: 0.42 });
  const floorMat = material.pbr({ color: "#1c222c", roughness: 0.86, metalness: 0.02, envMapIntensity: 0.32 });

  const s = scene()
    .background(cfg.background)
    .camera(camera.perspective({ position: [0.32, 1.72, 4.55], target: [0.16, 1.02, 0], fov: 34, near: 0.05, far: 100 }))
    .add(environments.neutral({ name: "rig-env", intensity: cfg.envIntensity, rotation: cfg.envRotation, color: cfg.envColor, background: false }))
    .add(lights.hemisphere({ name: "rig-hemi", skyColor: cfg.hemi.skyColor, groundColor: cfg.hemi.groundColor, intensity: cfg.hemi.intensity }));

  for (const l of cfg.lights) {
    s.add(lights.directional({
      name: l.name,
      position: l.position,
      target: [0, 1.05, 0],
      color: l.color,
      intensity: l.intensity,
      shadow: l.shadow
    }));
  }

  s.add(primitives.plane({ name: "studio-floor", position: [0, 0, 0], size: [28, 1, 28], material: floorMat, receiveShadow: true, castShadow: false }))
    .add(primitives.cylinder({ name: "studio-plinth", position: [0, 0.11, 0], size: [3.5, 0.22, 3.5], params: { radialSegments: 64 }, material: plinthMat, castShadow: true, receiveShadow: true }))
    .add(primitives.cylinder({ name: "shaderball-collar", position: [-0.14, 0.31, 0], size: [0.92, 0.18, 0.92], params: { radialSegments: 48 }, material: plinthMat, castShadow: true, receiveShadow: true }))
    .add(primitives.sphere({ name: "shaderball-core", position: [-0.14, 1.16, 0], size: 1.38, params: { widthSegments: 64, heightSegments: 48 }, material: targetMat, castShadow: true, receiveShadow: true }))
    .add(primitives.torus({ name: "shaderball-ring", position: [-0.14, 1.16, 0], rotation: [0.56, 0.38, 0.2], size: 1.66, params: { radius: 0.5, tube: 0.1, radialSegments: 40, tubularSegments: 96 }, material: targetMat, castShadow: true, receiveShadow: true }))
    .add(primitives.roundedBox({ name: "shaderball-swatch", position: [1.14, 0.54, 0.44], rotation: [0, -0.42, 0], size: [0.64, 0.64, 0.64], params: { radius: 0.08 }, material: targetMat, castShadow: true, receiveShadow: true }))
    .add(effects.bloom({ threshold: 1.18, intensity: 0.2, knee: 0.35, antiBlowout: true }))
    .add(effects.antiAlias({ mode: "fxaa" }));

  return { builtScene: s, exposure: cfg.exposure };
}

const spec = window.__PREVIEW_SPEC__ || { preset: "carPaint" };
const targetMat = resolveTargetMaterial(spec);

let currentApp = null;
let currentRig = "afternoon-sun";

function freshCanvas() {
  const old = document.getElementById("viewport");
  const next = document.createElement("canvas");
  next.id = "viewport";
  if (old && old.parentNode) old.parentNode.replaceChild(next, old);
  else document.body.appendChild(next);
  return next;
}

async function waitForDrawnFrames(app) {
  if (app && app.ready && typeof app.ready.then === "function") {
    try { await app.ready; } catch {}
  }
  const deadline = performance.now() + 6000;
  while (performance.now() < deadline) {
    let frames = 0;
    try {
      const diag = app && typeof app.diagnostics === "function" ? app.diagnostics() : null;
      frames = Number(diag && (diag.frameCount ?? diag.frames ?? 0));
    } catch {}
    if (frames >= 4) break;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function mountRig(rigName) {
  currentRig = rigName;
  document.body.dataset.aura3dReady = "false";
  if (currentApp && typeof currentApp.dispose === "function") {
    try { currentApp.dispose(); } catch {}
    currentApp = null;
  }
  const canvas = freshCanvas();
  const { builtScene, exposure } = buildRigScene(rigName, targetMat);
  currentApp = createAuraApp(canvas, {
    scene: builtScene,
    renderer: { backend: "auto" },
    pixelRatio: { max: 1.5 },
    output: { toneMapping: "aces", exposure, dither: true },
    diagnostics: false
  });
  await waitForDrawnFrames(currentApp);
  let backend = "unknown";
  try {
    const diag = currentApp.diagnostics ? currentApp.diagnostics() : {};
    backend = diag.backend || (diag.renderer && diag.renderer.backend) || backend;
  } catch {}
  document.body.dataset.aura3dReady = "true";
  document.body.dataset.aura3dRig = rigName;
  document.body.dataset.aura3dBackend = backend;
  return { rig: rigName, backend };
}

window.__AURA3D_THREE_LIGHTS__ = {
  mountRig,
  getInfo: () => ({ rig: currentRig, backend: document.body.dataset.aura3dBackend || "unknown" })
};

mountRig("afternoon-sun").catch((err) => {
  document.body.dataset.aura3dError = String(err && err.message || err);
  console.error("[three-lights] mount failed:", err);
});
`;
}

async function getPreviewBundleJs(projectDir: string): Promise<string> {
  const engine = findEngineEntry(projectDir);
  if (!engine) {
    throw new Error(
      `Could not locate built @aura3d/engine for material preview (searched ${projectDir} and workspace). Install @aura3d/engine or build the workspace first.`
    );
  }
  const cached = bundleCache.get(engine.entry);
  if (cached) return cached;

  const esbuild = await loadEsbuild(projectDir);
  if (!esbuild) {
    throw new Error(
      "esbuild is not installed in the project or host to bundle the standalone material preview studio. Install esbuild (`npm i -D esbuild`) or pass --url / --dist."
    );
  }

  const built = await esbuild.build({
    stdin: {
      contents: buildPreviewEntrySource(engine.entry),
      resolveDir: engine.resolveDir,
      loader: "js"
    },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "silent"
  });

  const code = built.outputFiles[0]?.text;
  if (!code) throw new Error("esbuild produced empty material preview bundle");
  bundleCache.set(engine.entry, code);
  return code;
}

function previewHtml(spec: { preset?: string; props?: Record<string, unknown> }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<link rel="icon" href="data:," />
<title>Aura3D Three Lights Check</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #10141c; }
  #viewport { display: block; width: 100vw; height: 100vh; }
</style>
</head>
<body>
<canvas id="viewport"></canvas>
<script>window.__PREVIEW_SPEC__ = ${JSON.stringify(spec)};</script>
<script type="module" src="/preview-bundle.js"></script>
</body>
</html>`;
}

/** Run the Three Lights Check ("afternoon-sun" / "backlight" / "dusk") on a material preset, custom JSON, or live URL/dist. */
export async function runMaterialPreview(options: MaterialPreviewOptions): Promise<MaterialPreviewReport> {
  const normalized = normalizeMaterialInput(options.material);
  const width = options.width ?? 960;
  const height = options.height ?? 600;
  const settleMs = options.settleMs ?? 550;
  const outDir = options.outDir
    ? resolve(options.projectDir, options.outDir)
    : resolve(options.projectDir, ".aura3d", "material-preview", normalized.slug);

  try {
    mkdirSync(outDir, { recursive: true });
  } catch {
    // fallback handled below if needed
  }
  const safeOutDir = existsSync(outDir) ? outDir : join(tmpdir(), `aura3d-material-preview-${normalized.slug}-${Date.now()}`);
  mkdirSync(safeOutDir, { recursive: true });

  const isLiveScene = Boolean(options.url || options.dist);
  let server: EphemeralServer | undefined;
  let page: HeadlessPage | undefined;

  try {
    let targetUrl: string;
    if (isLiveScene) {
      if (options.url) {
        targetUrl = options.route ? `${options.url.replace(/\/$/, "")}/${options.route.replace(/^\//, "")}` : options.url;
      } else {
        const distDir = resolve(options.projectDir, options.dist!);
        if (!existsSync(distDir)) {
          throw new Error(`Dist directory not found: ${distDir}`);
        }
        server = await startStaticServer({ rootDir: distDir });
        const route = options.route ? (options.route.startsWith("/") ? options.route : `/${options.route}`) : "/";
        targetUrl = `${server.url}${route}`;
      }
    } else {
      const bundleJs = await getPreviewBundleJs(options.projectDir);
      server = await startStaticServer({
        routes: {
          "/": { contentType: "text/html; charset=utf-8", body: previewHtml({ preset: normalized.preset, props: normalized.props }) },
          "/index.html": { contentType: "text/html; charset=utf-8", body: previewHtml({ preset: normalized.preset, props: normalized.props }) },
          "/preview-bundle.js": { contentType: "application/javascript; charset=utf-8", body: bundleJs }
        }
      });
      targetUrl = `${server.url}/`;
    }

    page = await launchHeadlessPage({ width, height, projectDir: options.projectDir });
    await page.goto(targetUrl, 30_000);

    let backend: string | undefined;
    const rigs: Partial<Record<ThreeLightsRigName, RigPreviewResult>> = {};
    const allIssues: MaterialCriticIssue[] = [];

    if (!isLiveScene) {
      // Wait for initial afternoon-sun mount to complete
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const state = await page.evaluate<{ ready?: string; error?: string; backend?: string }>(
          "({ ready: document.body.dataset.aura3dReady, error: document.body.dataset.aura3dError, backend: document.body.dataset.aura3dBackend })"
        );
        if (state?.error) throw new Error(`Preview studio mount error: ${state.error}`);
        if (state?.ready === "true") {
          backend = state.backend;
          break;
        }
        await page.waitForTimeout(100);
      }

      for (const rig of THREE_LIGHTS_RIGS) {
        if (rig !== "afternoon-sun") {
          const info = await page.evaluate<{ rig?: string; backend?: string }>(
            `window.__AURA3D_THREE_LIGHTS__.mountRig(${JSON.stringify(rig)})`
          );
          if (info?.backend) backend = info.backend;
        }
        await page.waitForTimeout(settleMs);
        const png = await page.screenshot();
        const filePath = join(safeOutDir, `${rig}.png`);
        writeFileSync(filePath, png);
        const metrics = analyzePngMetrics(png);
        const issues = evaluateRigCritic(rig, metrics);
        rigs[rig] = { rig, path: filePath, metrics, issues };
        allIssues.push(...issues);
      }
    } else {
      // Live scene mode: wait for initial settle, then capture 3 viewpoints/rigs (front, orbit-backlight, orbit-dusk)
      await page.waitForTimeout(Math.max(900, settleMs));
      backend = await page.evaluate<string | undefined>(
        `(() => { try { const app = globalThis.__AURA3D_LIVE_APPS__?.all?.()[0]; return app?.diagnostics?.()?.backend || globalThis.__auraShowcase?.renderer; } catch { return undefined; } })()`
      );

      for (let i = 0; i < THREE_LIGHTS_RIGS.length; i++) {
        const rig = THREE_LIGHTS_RIGS[i]!;
        if (i > 0) {
          // Orbit camera cleanly if live app exposes camera.presented()/setPose(), else drag canvas horizontally
          const orbited = await page.evaluate<boolean>(
            `(() => {
              try {
                const app = globalThis.__AURA3D_LIVE_APPS__?.all?.()[0];
                const p = app?.camera?.presented?.();
                if (p && p.position && p.target && typeof app.camera.setPose === "function") {
                  const dx = p.position[0] - p.target[0];
                  const dy = p.position[1] - p.target[1];
                  const dz = p.position[2] - p.target[2];
                  const angle = ${i === 1 ? "Math.PI * 0.72" : "-Math.PI * 0.55"};
                  const c = Math.cos(angle), s = Math.sin(angle);
                  app.camera.setPose({ position: [p.target[0] + dx * c - dz * s, p.target[1] + dy, p.target[2] + dx * s + dz * c], target: p.target, fov: p.fov || 40 });
                  return true;
                }
              } catch {}
              return false;
            })()`
          );
          if (!orbited) {
            await page.drag(width * 0.5, height * 0.5, width * (i === 1 ? 0.22 : 0.78), height * 0.48, 8);
          }
          await page.waitForTimeout(settleMs);
        }
        const png = await page.screenshot();
        const filePath = join(safeOutDir, `${rig}.png`);
        writeFileSync(filePath, png);
        const metrics = analyzePngMetrics(png);
        const issues = evaluateRigCritic(rig, metrics);
        rigs[rig] = { rig, path: filePath, metrics, issues };
        allIssues.push(...issues);
      }
    }

    const consoleErrors = [
      ...page.consoleMessages.filter((m) => m.level === "error").map((m) => m.text),
      ...page.pageErrors
    ];
    const hasHardError = allIssues.some((i) => i.severity === "error") || consoleErrors.length > 0;
    const ok = !hasHardError;
    const summary = ok
      ? `PASS (${normalized.label}, backend=${backend ?? "unknown"}): captured 3 rigs (afternoon-sun, backlight, dusk) in ${safeOutDir} with ${allIssues.length} advisory note(s).`
      : `FAIL (${normalized.label}, backend=${backend ?? "unknown"}): ${allIssues.length} critic issue(s), ${consoleErrors.length} console error(s).`;

    return {
      ok,
      mode: isLiveScene ? "live-scene" : "standalone-material",
      material: options.material ?? normalized.label,
      backend,
      driver: page.driver,
      outDir: safeOutDir,
      rigs,
      issues: allIssues,
      consoleErrors,
      summary
    };
  } catch (error) {
    return {
      ok: false,
      mode: isLiveScene ? "live-scene" : "standalone-material",
      material: options.material ?? normalized.label,
      outDir: safeOutDir,
      rigs: {},
      issues: [],
      consoleErrors: [],
      summary: `material_preview failed: ${(error as Error).message}`,
      error: (error as Error).message
    };
  } finally {
    await page?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  }
}

/** Capture 1 or 3 viewpoints of a URL or dist build and optionally diff against baseline PNG(s). */
export async function runScreenshotCompare(options: ScreenshotCompareOptions): Promise<ScreenshotCompareReport> {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const settleMs = options.settleMs ?? 550;
  const outDir = options.outDir
    ? resolve(options.projectDir, options.outDir)
    : join(tmpdir(), `aura3d-screenshots-${Date.now()}`);
  mkdirSync(outDir, { recursive: true });

  let server: EphemeralServer | undefined;
  let targetUrl = options.url;
  if (!targetUrl) {
    const distDir = resolve(options.projectDir, options.dist ?? "dist");
    if (!existsSync(distDir)) {
      return {
        ok: false,
        target: distDir,
        outDir,
        shots: [],
        hasRegressions: false,
        consoleErrors: [],
        summary: `Dist directory not found: ${distDir}`,
        error: `Dist directory not found: ${distDir}`
      };
    }
    server = await startStaticServer({ rootDir: distDir });
    const route = options.route ? (options.route.startsWith("/") ? options.route : `/${options.route}`) : "/";
    targetUrl = `${server.url}${route}`;
  } else if (options.route) {
    targetUrl = `${targetUrl.replace(/\/$/, "")}/${options.route.replace(/^\//, "")}`;
  }

  let page: HeadlessPage | undefined;
  try {
    page = await launchHeadlessPage({ width, height, projectDir: options.projectDir });
    await page.goto(targetUrl, 30_000);
    await page.waitForTimeout(Math.max(850, settleMs));

    const shotNames = options.single ? ["frame"] : ["angle-1-hero", "angle-2-quarter", "angle-3-profile"];
    const shots: ShotEntry[] = [];
    let hasRegressions = false;

    for (let i = 0; i < shotNames.length; i++) {
      const name = shotNames[i]!;
      if (i > 0) {
        const orbited = await page.evaluate<boolean>(
          `(() => {
            try {
              const app = globalThis.__AURA3D_LIVE_APPS__?.all?.()[0];
              const p = app?.camera?.presented?.();
              if (p && p.position && p.target && typeof app.camera.setPose === "function") {
                const dx = p.position[0] - p.target[0];
                const dy = p.position[1] - p.target[1];
                const dz = p.position[2] - p.target[2];
                const angle = ${i === 1 ? "0.78" : "-0.85"};
                const c = Math.cos(angle), s = Math.sin(angle);
                app.camera.setPose({ position: [p.target[0] + dx * c - dz * s, p.target[1] + dy, p.target[2] + dx * s + dz * c], target: p.target, fov: p.fov || 40 });
                return true;
              }
            } catch {}
            return false;
          })()`
        );
        if (!orbited) {
          await page.drag(width * 0.5, height * 0.5, width * (i === 1 ? 0.3 : 0.72), height * 0.5, 8);
        }
        await page.waitForTimeout(settleMs);
      }

      const png = await page.screenshot();
      const filePath = join(outDir, `${name}.png`);
      writeFileSync(filePath, png);
      const metrics = analyzePngMetrics(png);

      let baselinePath: string | undefined;
      if (options.baselinePng && (i === 0 || options.single)) {
        baselinePath = resolve(options.projectDir, options.baselinePng);
      } else if (options.baselineDir) {
        const candidate = join(resolve(options.projectDir, options.baselineDir), `${name}.png`);
        if (existsSync(candidate)) baselinePath = candidate;
      }

      let diff: PngDiffMetrics | undefined;
      if (baselinePath && existsSync(baselinePath)) {
        diff = comparePngBuffers(readFileSync(baselinePath), png);
        if (diff.clippingRegression || diff.rmse > 0.15) hasRegressions = true;
      }

      shots.push({ name, path: filePath, metrics, ...(baselinePath ? { baselinePath } : {}), ...(diff ? { diff } : {}) });
    }

    const consoleErrors = [
      ...page.consoleMessages.filter((m) => m.level === "error").map((m) => m.text),
      ...page.pageErrors
    ];
    const ok = consoleErrors.length === 0 && !hasRegressions;
    const summary = `${ok ? "PASS" : "REGRESSION"}: captured ${shots.length} screenshot(s) to ${outDir}; regressions=${hasRegressions}, consoleErrors=${consoleErrors.length}.`;

    return { ok, target: targetUrl, driver: page.driver, outDir, shots, hasRegressions, consoleErrors, summary };
  } catch (error) {
    return {
      ok: false,
      target: targetUrl,
      outDir,
      shots: [],
      hasRegressions: false,
      consoleErrors: [],
      summary: `screenshot_compare failed: ${(error as Error).message}`,
      error: (error as Error).message
    };
  } finally {
    await page?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  }
}
