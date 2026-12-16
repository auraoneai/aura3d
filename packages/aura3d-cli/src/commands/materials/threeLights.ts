// Three Lights Check ("afternoon-sun" / "backlight" / "dusk") engine for `aura3d materials preview`.
// Self-contained within @aura3d/cli (zero dependency on @aura3d/mcp to preserve strict package-tier isolation).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome } from "../../verify/cdp.js";
import { decodePng, type RgbImage } from "../../verify/frame.js";

export type ThreeLightsRigName = "afternoon-sun" | "backlight" | "dusk";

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
  "pbr"
] as const;

export interface MaterialPngMetrics {
  readonly width: number;
  readonly height: number;
  readonly meanLuminance: number;
  readonly p5Luminance: number;
  readonly p50Luminance: number;
  readonly p95Luminance: number;
  readonly p99Luminance: number;
  readonly clippedWhitePct: number;
  readonly crushedBlackPct: number;
  readonly dynamicRange: number;
  readonly meanSaturation: number;
}

export type MaterialCriticCode =
  | "BLOWOUT_WHITE_GLARE"
  | "BACKLIGHT_CLEARCOAT_CLIP"
  | "CRUSHED_DARK_SCENE"
  | "DUSK_BLACKOUT"
  | "FLAT_LOW_CONTRAST";

export interface MaterialCriticIssue {
  readonly severity: "error" | "warning" | "info";
  readonly code: MaterialCriticCode;
  readonly rig: ThreeLightsRigName;
  readonly message: string;
  readonly fix: string;
}

export interface RigPreviewResult {
  readonly rig: ThreeLightsRigName;
  readonly path: string;
  readonly metrics: MaterialPngMetrics;
  readonly issues: readonly MaterialCriticIssue[];
}

export interface MaterialsPreviewOptions {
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

export interface MaterialsPreviewReport {
  readonly schema: "aura3d.materials-preview/1";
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

const here = dirname(fileURLToPath(import.meta.url));
const bundleCache = new Map<string, string>();
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const round = (value: number, digits = 4): number => Math.round(value * 10 ** digits) / 10 ** digits;

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".hdr": "application/octet-stream",
  ".ktx2": "image/ktx2"
};

/** Parse a CLI material argument: preset name, JSON object string, or raw object. */
export function parseMaterialTarget(input: string | Record<string, unknown> | undefined): {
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

/** Analyze a decoded PNG or PNG buffer for luminance percentiles, clipping, dynamic range, and saturation. */
export function analyzeMaterialPng(input: Buffer | RgbImage): MaterialPngMetrics {
  const { width, height, rgb } = Buffer.isBuffer(input) ? decodePng(input) : input;
  const pixelCount = width * height;
  if (pixelCount === 0) {
    return {
      width,
      height,
      meanLuminance: 0,
      p5Luminance: 0,
      p50Luminance: 0,
      p95Luminance: 0,
      p99Luminance: 0,
      clippedWhitePct: 0,
      crushedBlackPct: 0,
      dynamicRange: 0,
      meanSaturation: 0
    };
  }

  const BINS = 1024;
  const hist = new Uint32Array(BINS);
  let lumSum = 0;
  let clipped = 0;
  let crushed = 0;
  let satSum = 0;
  let satEligible = 0;

  for (let i = 0; i < pixelCount; i++) {
    const r = rgb[i * 3]! / 255;
    const g = rgb[i * 3 + 1]! / 255;
    const b = rgb[i * 3 + 2]! / 255;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumSum += luma;
    if (luma > 0.96) clipped++;
    if (luma < 0.04) crushed++;
    hist[Math.min(BINS - 1, Math.max(0, Math.floor(luma * (BINS - 1))))]!++;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC > 0.05) {
      satSum += (maxC - minC) / maxC;
      satEligible++;
    }
  }

  const pct = (p: number): number => {
    const target = pixelCount * p;
    let acc = 0;
    for (let i = 0; i < BINS; i++) {
      acc += hist[i]!;
      if (acc >= target) return i / (BINS - 1);
    }
    return 1;
  };

  const p5 = pct(0.05);
  const p50 = pct(0.5);
  const p95 = pct(0.95);
  const p99 = pct(0.99);

  return {
    width,
    height,
    meanLuminance: round(lumSum / pixelCount, 4),
    p5Luminance: round(p5, 4),
    p50Luminance: round(p50, 4),
    p95Luminance: round(p95, 4),
    p99Luminance: round(p99, 4),
    clippedWhitePct: round((clipped / pixelCount) * 100, 2),
    crushedBlackPct: round((crushed / pixelCount) * 100, 2),
    dynamicRange: round(Math.max(0, p95 - p5), 4),
    meanSaturation: round(satEligible > 0 ? satSum / satEligible : 0, 4)
  };
}

/** Evaluate Three Lights critic issues for a rig's metrics. */
export function evaluateMaterialCritic(rig: ThreeLightsRigName, metrics: MaterialPngMetrics): MaterialCriticIssue[] {
  const issues: MaterialCriticIssue[] = [];

  if (metrics.clippedWhitePct > 8 || (metrics.p99Luminance > 0.985 && metrics.p95Luminance > 0.9)) {
    issues.push({
      severity: metrics.clippedWhitePct > 18 ? "error" : "warning",
      code: "BLOWOUT_WHITE_GLARE",
      rig,
      message: `${rig} shows ${metrics.clippedWhitePct}% clipped white pixels (p95=${metrics.p95Luminance}, p99=${metrics.p99Luminance}).`,
      fix: "Lower output.exposure to 0.95-1.10, cap material.envMapIntensity <= 1.25, and keep bloom threshold >= 1.15 with antiBlowout: true."
    });
  }

  if (rig === "backlight" && (metrics.clippedWhitePct > 5 || (metrics.p99Luminance > 0.97 && metrics.p95Luminance > 0.78))) {
    issues.push({
      severity: metrics.clippedWhitePct > 12 ? "error" : "warning",
      code: "BACKLIGHT_CLEARCOAT_CLIP",
      rig,
      message: `Backlight rim clipping detected (${metrics.clippedWhitePct}% clipped, p99=${metrics.p99Luminance}).`,
      fix: "Raise clearcoatRoughness (e.g. 0.02 -> 0.08-0.14), lower clearcoat or envMapIntensity (<= 1.15), or reduce rear rim intensity."
    });
  }

  if (rig === "dusk" && (metrics.meanLuminance < 0.045 || metrics.p95Luminance < 0.12 || metrics.crushedBlackPct > 72)) {
    issues.push({
      severity: metrics.meanLuminance < 0.025 ? "error" : "warning",
      code: "DUSK_BLACKOUT",
      rig,
      message: `Dusk rig is near-blackout (mean=${metrics.meanLuminance}, p95=${metrics.p95Luminance}, crushedBlack=${metrics.crushedBlackPct}%).`,
      fix: "Raise dusk hemisphere sky fill intensity (>= 0.45), keep envMapIntensity >= 0.75, or add subtle emissive/albedo lift."
    });
  } else if (metrics.crushedBlackPct > 65 || (metrics.p95Luminance < 0.15 && metrics.meanLuminance < 0.07)) {
    issues.push({
      severity: metrics.meanLuminance < 0.03 ? "error" : "warning",
      code: "CRUSHED_DARK_SCENE",
      rig,
      message: `${rig} has crushed shadows (${metrics.crushedBlackPct}% crushed blacks, mean=${metrics.meanLuminance}).`,
      fix: "Increase output.exposure (>= 0.95), add hemisphere bounce fill (0.35-0.55), or raise base albedo / envMapIntensity."
    });
  }

  if (metrics.dynamicRange < 0.16 && metrics.meanLuminance >= 0.05) {
    issues.push({
      severity: "warning",
      code: "FLAT_LOW_CONTRAST",
      rig,
      message: `${rig} reads flat with compressed dynamic range (p95-p5=${metrics.dynamicRange}).`,
      fix: "Increase key-to-fill contrast ratio, widen specular/roughness separation, or add directional rim lighting."
    });
  }

  return issues;
}

function findEngineEntry(projectDir: string): { readonly entry: string; readonly resolveDir: string } | undefined {
  let dir = resolve(projectDir);
  for (let depth = 0; depth < 8; depth++) {
    const nm = join(dir, "node_modules", "@aura3d", "engine");
    for (const c of [join(nm, "dist", "engine", "index.js"), join(nm, "dist", "index.js")]) {
      if (existsSync(c)) return { entry: c, resolveDir: nm };
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const start of [resolve(projectDir), resolve(here, "..", "..", "..", "..", "..")]) {
    let cur = start;
    for (let depth = 0; depth < 6; depth++) {
      const distEngine = join(cur, "dist", "engine", "index.js");
      if (existsSync(distEngine)) return { entry: distEngine, resolveDir: cur };
      const pkgEngine = join(cur, "packages", "engine", "dist", "index.js");
      if (existsSync(pkgEngine)) return { entry: pkgEngine, resolveDir: cur };
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return undefined;
}

function previewEntryCode(engineImport: string): string {
  return `
import { createAuraApp, scene, camera, lights, environments, primitives, material, effects } from ${JSON.stringify(engineImport)};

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
      try { return material[preset](props); } catch { return material[preset](); }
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
    s.add(lights.directional({ name: l.name, position: l.position, target: [0, 1.05, 0], color: l.color, intensity: l.intensity, shadow: l.shadow }));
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

const targetMat = resolveTargetMaterial(window.__PREVIEW_SPEC__ || { preset: "carPaint" });
let currentApp = null;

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
    await new Promise((r) => requestAnimationFrame(r));
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function mountRig(rigName) {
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
  document.body.dataset.aura3dBackend = backend;
  return { rig: rigName, backend };
}

window.__AURA3D_THREE_LIGHTS__ = { mountRig };
mountRig("afternoon-sun").catch((err) => {
  document.body.dataset.aura3dError = String(err && err.message || err);
  console.error("[three-lights] mount failed:", err);
});
`;
}

async function bundleStudio(projectDir: string): Promise<string> {
  const engine = findEngineEntry(projectDir);
  if (!engine) throw new Error(`Could not locate built @aura3d/engine from ${projectDir}.`);
  const cached = bundleCache.get(engine.entry);
  if (cached) return cached;

  type Esbuild = { build(opts: Record<string, unknown>): Promise<{ outputFiles: Array<{ text: string }> }> };
  let esbuild: Esbuild | undefined;
  for (const base of [resolve(projectDir), resolve(here, "..", "..", "..", "..", "..")]) {
    try {
      const req = createRequire(join(base, "package.json"));
      const mod = (await import(req.resolve("esbuild"))) as Partial<Esbuild> & { default?: Esbuild };
      if (typeof mod.build === "function") { esbuild = mod as Esbuild; break; }
      if (mod.default && typeof mod.default.build === "function") { esbuild = mod.default; break; }
    } catch { /* next */ }
  }
  if (!esbuild) {
    throw new Error("esbuild is required for standalone material preview bundling (or pass --url / --dist).");
  }
  const built = await esbuild.build({
    stdin: { contents: previewEntryCode(engine.entry), resolveDir: engine.resolveDir, loader: "js" },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "silent"
  });
  const text = built.outputFiles[0]?.text;
  if (!text) throw new Error("esbuild produced empty studio preview bundle");
  bundleCache.set(engine.entry, text);
  return text;
}

function startServer(options: { rootDir?: string; routes?: Readonly<Record<string, { contentType: string; body: string | Buffer }>> }): Promise<{ url: string; close(): Promise<void> }> {
  const rootDir = options.rootDir ? resolve(options.rootDir) : undefined;
  const routes = options.routes ?? {};
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
    const virtual = routes[pathname];
    if (virtual) {
      res.writeHead(200, { "Content-Type": virtual.contentType, "Cache-Control": "no-store" });
      res.end(virtual.body);
      return;
    }
    if (!rootDir) { res.writeHead(404); res.end("Not Found"); return; }
    const safeRel = normalize(pathname).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
    let target = resolve(rootDir, safeRel);
    if (!target.startsWith(rootDir)) { res.writeHead(403); res.end("Forbidden"); return; }
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "index.html");
    if (!existsSync(target) || !statSync(target).isFile()) { res.writeHead(404); res.end("Not Found"); return; }
    res.writeHead(200, { "Content-Type": MIME_TYPES[extname(target).toLowerCase()] ?? "application/octet-stream", "Cache-Control": "no-store" });
    res.end(readFileSync(target));
  };
  return new Promise((resolvePromise, rejectPromise) => {
    const server: Server = createHttpServer(handler);
    server.on("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") { rejectPromise(new Error("Failed to bind ephemeral port")); return; }
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections?.(); })
      });
    });
  });
}

async function captureViaChromeCdp(
  targetUrl: string,
  width: number,
  height: number,
  settleMs: number,
  isLiveScene: boolean
): Promise<{
  readonly driver: "chrome-cdp";
  readonly backend?: string;
  readonly shots: Record<ThreeLightsRigName, Buffer>;
  readonly consoleErrors: string[];
}> {
  const chromeBin = findChrome();
  if (!chromeBin) {
    throw new Error("No local Chrome found. Install Google Chrome or set AURA3D_CHROME.");
  }
  const profileDir = mkdtempSync(join(tmpdir(), "aura3d-cli-materials-"));
  const args = [
    "--headless=new",
    "--enable-unsafe-webgpu",
    ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
    "--ignore-gpu-blocklist",
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    "about:blank"
  ];
  const proc: ChildProcess = spawn(chromeBin, args, { stdio: "ignore" });
  const portFile = join(profileDir, "DevToolsActivePort");
  let ws: WebSocket | undefined;

  try {
    const deadline = Date.now() + 20_000;
    while (!existsSync(portFile)) {
      if (proc.exitCode !== null) throw new Error(`Chrome exited prematurely (${proc.exitCode})`);
      if (Date.now() > deadline) throw new Error("Timed out waiting for Chrome DevToolsActivePort");
      await sleep(80);
    }
    await sleep(100);
    const [port, wsPath] = readFileSync(portFile, "utf8").trim().split("\n");
    ws = await new Promise<WebSocket>((res, rej) => {
      const sock = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
      sock.addEventListener("open", () => res(sock), { once: true });
      sock.addEventListener("error", () => rej(new Error("Failed to open Chrome DevTools WebSocket")), { once: true });
    });

    let nextId = 1;
    const pending = new Map<number, { resolve(v: Record<string, unknown>): void; reject(e: Error): void }>();
    const consoleErrors: string[] = [];
    let loaded = false;
    let activeSessionId = "";

    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data)) as {
        id?: number;
        result?: Record<string, unknown>;
        error?: { message: string };
        method?: string;
        params?: Record<string, unknown>;
        sessionId?: string;
      };
      if (msg.id !== undefined) {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result ?? {});
      } else if (msg.sessionId === activeSessionId) {
        if (msg.method === "Page.loadEventFired") loaded = true;
        if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
          const callArgs = (msg.params.args as Array<{ value?: unknown; description?: string }> | undefined) ?? [];
          consoleErrors.push(callArgs.map((a) => String(a.value ?? a.description ?? "")).join(" ").slice(0, 500));
        }
        if (msg.method === "Runtime.exceptionThrown") {
          const d = (msg.params?.exceptionDetails ?? {}) as { text?: string; exception?: { description?: string } };
          consoleErrors.push(String(d.exception?.description ?? d.text ?? "exception").slice(0, 500));
        }
      }
    });

    const cdpSend = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> =>
      new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { resolve: res, reject: rej });
        ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });

    const { targetId } = (await cdpSend("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    const { sessionId } = (await cdpSend("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    activeSessionId = sessionId;
    const send = (method: string, params: Record<string, unknown> = {}) => cdpSend(method, params, sessionId);
    const evaluate = async <T,>(expression: string): Promise<T> => {
      const r = (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })) as { result?: { value?: T } };
      return r.result?.value as T;
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: targetUrl });
    const navDeadline = Date.now() + 25_000;
    while (!loaded && Date.now() < navDeadline) await sleep(50);

    let backend: string | undefined;
    const shots = {} as Record<ThreeLightsRigName, Buffer>;

    if (!isLiveScene) {
      const readyDeadline = Date.now() + 20_000;
      while (Date.now() < readyDeadline) {
        const state = await evaluate<{ ready?: string; error?: string; backend?: string }>(
          "({ ready: document.body.dataset.aura3dReady, error: document.body.dataset.aura3dError, backend: document.body.dataset.aura3dBackend })"
        );
        if (state?.error) throw new Error(`Preview mount error: ${state.error}`);
        if (state?.ready === "true") { backend = state.backend; break; }
        await sleep(100);
      }
      for (const rig of THREE_LIGHTS_RIGS) {
        if (rig !== "afternoon-sun") {
          const info = await evaluate<{ backend?: string }>(`window.__AURA3D_THREE_LIGHTS__.mountRig(${JSON.stringify(rig)})`);
          if (info?.backend) backend = info.backend;
        }
        await sleep(settleMs);
        const cap = (await send("Page.captureScreenshot", { format: "png" })) as { data: string };
        shots[rig] = Buffer.from(cap.data, "base64");
      }
    } else {
      await sleep(Math.max(850, settleMs));
      backend = await evaluate<string | undefined>(
        `(() => { try { return globalThis.__AURA3D_LIVE_APPS__?.all?.()[0]?.diagnostics?.()?.backend || globalThis.__auraShowcase?.renderer; } catch { return undefined; } })()`
      );
      for (let i = 0; i < THREE_LIGHTS_RIGS.length; i++) {
        const rig = THREE_LIGHTS_RIGS[i]!;
        if (i > 0) {
          await evaluate(
            `(() => {
              try {
                const app = globalThis.__AURA3D_LIVE_APPS__?.all?.()[0];
                const p = app?.camera?.presented?.();
                if (p && p.position && p.target && typeof app.camera.setPose === "function") {
                  const dx = p.position[0] - p.target[0], dy = p.position[1] - p.target[1], dz = p.position[2] - p.target[2];
                  const a = ${i === 1 ? "Math.PI * 0.72" : "-Math.PI * 0.55"}, c = Math.cos(a), s = Math.sin(a);
                  app.camera.setPose({ position: [p.target[0] + dx * c - dz * s, p.target[1] + dy, p.target[2] + dx * s + dz * c], target: p.target, fov: p.fov || 40 });
                }
              } catch {}
            })()`
          );
          await sleep(settleMs);
        }
        const cap = (await send("Page.captureScreenshot", { format: "png" })) as { data: string };
        shots[rig] = Buffer.from(cap.data, "base64");
      }
    }

    await cdpSend("Target.closeTarget", { targetId }).catch(() => undefined);
    return { driver: "chrome-cdp", backend, shots, consoleErrors };
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    if (proc.exitCode === null) proc.kill("SIGTERM");
    await sleep(150);
    if (proc.exitCode === null) proc.kill("SIGKILL");
    rmSync(profileDir, { recursive: true, force: true });
  }
}

/** Run the Three Lights Check for `aura3d materials preview`. */
export async function runMaterialsPreview(options: MaterialsPreviewOptions): Promise<MaterialsPreviewReport> {
  const parsed = parseMaterialTarget(options.material);
  const width = options.width ?? 960;
  const height = options.height ?? 600;
  const settleMs = options.settleMs ?? 550;
  const outDir = options.outDir
    ? resolve(options.projectDir, options.outDir)
    : resolve(options.projectDir, ".aura3d", "material-preview", parsed.slug);
  mkdirSync(outDir, { recursive: true });

  const isLiveScene = Boolean(options.url || options.dist);
  let server: { url: string; close(): Promise<void> } | undefined;

  try {
    let targetUrl: string;
    if (isLiveScene) {
      if (options.url) {
        targetUrl = options.route ? `${options.url.replace(/\/$/, "")}/${options.route.replace(/^\//, "")}` : options.url;
      } else {
        const distDir = resolve(options.projectDir, options.dist!);
        if (!existsSync(distDir)) throw new Error(`Dist directory does not exist: ${distDir}`);
        server = await startServer({ rootDir: distDir });
        const route = options.route ? (options.route.startsWith("/") ? options.route : `/${options.route}`) : "/";
        targetUrl = `${server.url}${route}`;
      }
    } else {
      const bundleJs = await bundleStudio(options.projectDir);
      const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#10141c}#viewport{display:block;width:100vw;height:100vh}</style></head><body><canvas id="viewport"></canvas><script>window.__PREVIEW_SPEC__=${JSON.stringify({ preset: parsed.preset, props: parsed.props })};</script><script type="module" src="/preview-bundle.js"></script></body></html>`;
      server = await startServer({
        routes: {
          "/": { contentType: "text/html; charset=utf-8", body: html },
          "/preview-bundle.js": { contentType: "application/javascript; charset=utf-8", body: bundleJs }
        }
      });
      targetUrl = `${server.url}/`;
    }

    const captured = await captureViaChromeCdp(targetUrl, width, height, settleMs, isLiveScene);
    const rigs: Partial<Record<ThreeLightsRigName, RigPreviewResult>> = {};
    const issues: MaterialCriticIssue[] = [];

    for (const rig of THREE_LIGHTS_RIGS) {
      const png = captured.shots[rig];
      const filePath = join(outDir, `${rig}.png`);
      writeFileSync(filePath, png);
      const metrics = analyzeMaterialPng(png);
      const rigIssues = evaluateMaterialCritic(rig, metrics);
      rigs[rig] = { rig, path: filePath, metrics, issues: rigIssues };
      issues.push(...rigIssues);
    }

    const hasError = issues.some((i) => i.severity === "error") || captured.consoleErrors.length > 0;
    const ok = !hasError;
    const summary = ok
      ? `PASS (${parsed.label}, backend=${captured.backend ?? "unknown"}): rendered 3 rigs to ${outDir} (${issues.length} advisory note(s)).`
      : `FAIL (${parsed.label}, backend=${captured.backend ?? "unknown"}): ${issues.length} issue(s), ${captured.consoleErrors.length} console error(s).`;

    return {
      schema: "aura3d.materials-preview/1",
      ok,
      mode: isLiveScene ? "live-scene" : "standalone-material",
      material: options.material ?? parsed.label,
      backend: captured.backend,
      driver: captured.driver,
      outDir,
      rigs,
      issues,
      consoleErrors: captured.consoleErrors,
      summary
    };
  } catch (error) {
    return {
      schema: "aura3d.materials-preview/1",
      ok: false,
      mode: isLiveScene ? "live-scene" : "standalone-material",
      material: options.material ?? parsed.label,
      outDir,
      rigs: {},
      issues: [],
      consoleErrors: [],
      summary: `materials preview failed: ${(error as Error).message}`,
      error: (error as Error).message
    };
  } finally {
    await server?.close().catch(() => undefined);
  }
}
