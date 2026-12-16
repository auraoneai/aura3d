/**
 * WP-6b contract test:
 *  1. Every upgraded opaque custom surface shader across WP-6b showcase games emits per-pixel SSR material guides
 *     via `#include <a3d_ssr>` on BOTH WebGL2 (GLSL 300 es) and WebGPU (WGSL), passes Aura3D's shader preprocessor
 *     and `SsrMaterialGuides` / `customSsrShaderKeyFor` selection, and links under `glslangValidator` (base + `/ssr`).
 *  2. Zero showcase apps under `apps/showcase-*` (and their delegated `examples/*` port backings) carry unconditional
 *     opt-outs of Aura3D 6.0 / 6.1.3 visual & runtime defaults (`effects: false`, `screenSpaceReflections: false`,
 *     `contactHardeningShadows: false`, `ambientOcclusion: false`, `antiAlias: false`, `ssrMaterialGuides: false`,
 *     `runtimeQualityPolicy: "legacy" | "off"`, `governor: false`).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { MockRenderDevice, globalShaderSource, type RenderDevice, type RenderTarget } from "../../../packages/rendering/src";
import { customSsrShaderKeyFor } from "../../../packages/rendering/src/ForwardPass";
import { registerSsrTarget } from "../../../packages/rendering/src/post/SsrMaterialGuides";

import { lavaSpec } from "../../../apps/showcase-aura-links-3d/src/game/water";
import { allProgramSpecs as splatTurfPrograms } from "../../../apps/showcase-splat-turf/src/world";
import { groundSpec } from "../../../apps/showcase-roadster-rush/src/art/ground";
import { TOWER_VARIANTS, towerGlassSpec } from "../../../apps/showcase-roadster-rush/src/render/towers";
import { chevronHeatMaterial, moltenMaterial, skylineFacadeMaterial } from "../../../apps/showcase-heatsink/src/shaders";
import { dualCourtSurfaceSpec } from "../../../apps/showcase-aura-hoops-3d/src/hoopsShaders";
import { hoardingLedShaderSpec, pitchTurfShaderSpec } from "../../../apps/showcase-aura-fc-3d/src/game/shaders";
import { sceneryProgramSpecs as numberSurgeSceneryPrograms } from "../../../apps/showcase-number-surge/src/scenery";
import { cloudSeaSpec, deckSpec as polarityDeckSpec, plasmaOrbSpec, sceneryLitSpec } from "../../../apps/showcase-polarity-orbs/src/scenery";
import { driftSpec, toyToonSpec } from "../../../apps/showcase-shape-shift-sprint/src/scenery";

import { dualCircuitBusSpec } from "../../../apps/showcase-dot-dash-3d/src/game/shaders";
import { crownRuneWardMaterialSpec } from "../../../apps/showcase-iron-crown/src/game/dualShaders";
import { tailTrailMaterial } from "../../../apps/showcase-teleoperator/src/tailTrails";

const REPO_ROOT = resolve(__dirname, "../../..");
const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;
const SSR_INCLUDE_RE = /^\s*#include\s*<a3d_ssr>\s*$/m;

const unwrapMaterial = (mat: unknown): AuraCustomMaterialSpec =>
  (mat as { custom: AuraCustomMaterialSpec }).custom;

function makeSsrTarget(): RenderTarget {
  const texture = { format: "rgba16f" };
  const target = {
    colorTexture: texture,
    colorTextures: [texture, { format: "rgba16f" }, { format: "rgba16f" }],
    disposed: false
  } as unknown as RenderTarget;
  registerSsrTarget(target);
  return target;
}

const deviceOn = (kind: "webgl2" | "webgpu", target: RenderTarget | undefined): RenderDevice =>
  ({ kind, getRenderTarget: () => target }) as unknown as RenderDevice;

function glslangLink(vertex: string, fragment: string): { readonly status: number | null; readonly log: string } {
  const dir = mkdtempSync(join(tmpdir(), "a3d-showcase-ssr-"));
  try {
    writeFileSync(join(dir, "p.vert"), vertex);
    writeFileSync(join(dir, "p.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "p.vert"), join(dir, "p.frag")], { encoding: "utf8" });
    return { status: res.status, log: `${res.stdout}${res.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SPLAT_TURF_OPAQUE_NAMES = new Set(["toon", "toon-tone", "wet-ink-ribbon", "ball", "cloud", "far", "glow"]);
const NUMBER_SURGE_OPAQUE_NAMES = new Set(["grid", "mountain", "tower", "deck", "rock", "glyph", "stanchion", "crystal-wall"]);

function buildUpgradedOpaqueSpecs(): readonly { readonly id: string; readonly spec: AuraCustomMaterialSpec }[] {
  const splatSpecs = splatTurfPrograms()
    .filter(({ name }) => SPLAT_TURF_OPAQUE_NAMES.has(name))
    .map(({ name, spec }) => ({ id: `splat-turf/${name}`, spec: spec as AuraCustomMaterialSpec }));

  const numberSurgeSpecs = numberSurgeSceneryPrograms()
    .filter(({ name }) => NUMBER_SURGE_OPAQUE_NAMES.has(name))
    .map(({ name, spec }) => ({ id: `number-surge/${name}`, spec: spec as AuraCustomMaterialSpec }));

  return [
    { id: "aura-links-3d/lava", spec: lavaSpec(false) as unknown as AuraCustomMaterialSpec },
    ...splatSpecs,
    { id: "roadster-rush/ground", spec: groundSpec() as AuraCustomMaterialSpec },
    ...TOWER_VARIANTS.map((variant) => ({
      id: `roadster-rush/tower-${variant}`,
      spec: towerGlassSpec(variant) as AuraCustomMaterialSpec
    })),
    { id: "heatsink/molten", spec: unwrapMaterial(moltenMaterial({ hot: "#ff8a1f", crust: "#241812", glow: 6 })) },
    { id: "heatsink/chevron", spec: unwrapMaterial(chevronHeatMaterial("#ff8a1f", 1.65)) },
    {
      id: "heatsink/skyline",
      spec: unwrapMaterial(skylineFacadeMaterial({
        body: "#2a2630",
        foot: "#5a2a10",
        window: "#ffb46a",
        window2: "#ffe2b8",
        cell: [3.2, 3.6],
        lit: 0.3,
        glow: 3
      }))
    },
    {
      id: "aura-hoops-3d/court-maple",
      spec: dualCourtSurfaceSpec({ baseHex: "#c9975b", accentHex: "#7b4e24", surfaceKind: 0, roughness: 0.28 }) as AuraCustomMaterialSpec
    },
    {
      id: "aura-hoops-3d/court-acrylic",
      spec: dualCourtSurfaceSpec({ baseHex: "#3a4552", accentHex: "#1c2229", surfaceKind: 1, roughness: 0.56 }) as AuraCustomMaterialSpec
    },
    {
      id: "aura-hoops-3d/court-puddle",
      spec: dualCourtSurfaceSpec({ baseHex: "#2e3540", accentHex: "#62748c", surfaceKind: 2, roughness: 0.44, puddleStrength: 0.8 }) as AuraCustomMaterialSpec
    },
    {
      id: "aura-fc-3d/pitch-turf",
      spec: pitchTurfShaderSpec({ pitchHex: "#1f7a3e", pitchAltHex: "#278d4a", floodHex: "#eef6ff", wetness: 0.45 }) as AuraCustomMaterialSpec
    },
    {
      id: "aura-fc-3d/hoarding-led",
      spec: hoardingLedShaderSpec("#111b2c", "#d8ff3e") as AuraCustomMaterialSpec
    },
    ...numberSurgeSpecs,
    { id: "polarity-orbs/deck", spec: polarityDeckSpec() as AuraCustomMaterialSpec },
    { id: "polarity-orbs/plasma-orb", spec: plasmaOrbSpec({ splitPole: 1 }) as AuraCustomMaterialSpec },
    { id: "polarity-orbs/scenery-lit", spec: sceneryLitSpec(1 / 420, 380) as AuraCustomMaterialSpec },
    { id: "polarity-orbs/cloud-sea", spec: cloudSeaSpec() as AuraCustomMaterialSpec },
    { id: "shape-shift-sprint/toy-toon", spec: toyToonSpec([1, 1, 1]) as AuraCustomMaterialSpec },
    {
      id: "shape-shift-sprint/toy-toon-deck-relief",
      spec: toyToonSpec([1, 0.95, 0.88], { receiveShadow: true, relief: [4, 2], clearcoat: 0.52 }) as AuraCustomMaterialSpec
    },
    {
      id: "shape-shift-sprint/toy-toon-stripes",
      spec: toyToonSpec([1, 1, 1], { stripes: [[1, 0.25, 0.25], [1, 1, 1], 4] }) as AuraCustomMaterialSpec
    },
    { id: "shape-shift-sprint/drift", spec: driftSpec(0.2) as AuraCustomMaterialSpec }
  ];
}

describe("WP-6b opaque custom surface shaders emit valid #include <a3d_ssr> guides (GLSL + WGSL)", () => {
  const upgraded = buildUpgradedOpaqueSpecs();

  it("covers all upgraded opaque custom surface shaders across the 9 custom-surface showcase apps", () => {
    expect(upgraded.length).toBeGreaterThanOrEqual(28);
  });

  for (const { id, spec } of upgraded) {
    it(`${id}: preprocesses, publishes WebGL2 + WebGPU SSR guide variants, and links`, () => {
      expect(spec.transparent).not.toBe(true);
      expect(spec.glsl.fragment, `${id} GLSL must #include <a3d_ssr>`).toMatch(SSR_INCLUDE_RE);
      expect(spec.glsl.fragment, `${id} GLSL must call a3dWriteSsrMaterial`).toMatch(/\ba3dWriteSsrMaterial\s*\(/);
      expect(spec.wgsl?.fragment, `${id} WGSL must #include <a3d_ssr>`).toMatch(SSR_INCLUDE_RE);
      expect(spec.wgsl?.fragment, `${id} WGSL must call a3dWriteSsrMaterial(Pbr)`).toMatch(/\ba3dWriteSsrMaterial(?:Pbr)?\s*\(/);

      const mat = createCustomShaderMaterial(spec, `wp6b-ssr-${id.replace(/\//g, "-")}`);
      const ssrKey = (mat as { customSsrShaderKey?: string }).customSsrShaderKey;
      try {
        expect(mat.compile(new MockRenderDevice()).ok, `${id} MockRenderDevice compile`).toBe(true);
        expect(ssrKey, `${id} must publish customSsrShaderKey`).toBe(`${mat.shaderKey}/ssr`);
        expect((mat as { customSsrWebGpu?: boolean }).customSsrWebGpu, `${id} must publish WebGPU SSR guide program`).toBe(true);

        const pair = globalShaderSource(ssrKey!)!;
        expect(pair).toBeDefined();
        expect(pair.fragment).not.toContain("#include");
        expect(pair.fragment).toContain("layout(location = 0) out");
        expect(pair.fragment).toContain("layout(location = 1) out vec4 a3dSsrNormalDepth;");
        expect(pair.fragment).toContain("layout(location = 2) out vec4 a3dSsrSpecular;");
        expect(pair.fragment).toContain("a3dSsrAuthorMain();");

        expect(pair.webgpu?.ssrGuides).toBe(true);
        expect(pair.webgpu?.fragment).not.toContain("#include");
        expect(pair.webgpu?.fragment).toContain("-> A3dSsrFragmentOutput {");
        expect(pair.webgpu?.fragment).toContain("var<private> a3dSsrNormalDepth: vec4<f32>;");
        expect(pair.portableBindings?.some((b) => b.name === "u_viewMatrix")).toBe(true);

        const target = makeSsrTarget();
        expect(customSsrShaderKeyFor(mat, deviceOn("webgl2", target))).toBe(ssrKey);
        expect(customSsrShaderKeyFor(mat, deviceOn("webgpu", target))).toBe(ssrKey);
        expect(customSsrShaderKeyFor(mat, deviceOn("webgl2", undefined))).toBeUndefined();

        if (glslangAvailable) {
          const baseLink = glslangLink(mat.sources.glsl.vertex, mat.sources.glsl.fragment);
          expect(baseLink.status, `${id} base GLSL link failed:\n${baseLink.log}`).toBe(0);
          const ssrLink = glslangLink(pair.vertex, pair.fragment);
          expect(ssrLink.status, `${id} /ssr GLSL link failed:\n${ssrLink.log}`).toBe(0);
        }
      } finally {
        mat.dispose();
        if (ssrKey) expect(globalShaderSource(ssrKey)).toBeUndefined();
      }
    });
  }

  it("transparent VFX/decal/trail custom shaders stay transparent and do not select SSR guide variants", () => {
    const target = makeSsrTarget();
    const transparentSpecs: readonly [string, AuraCustomMaterialSpec][] = [
      ["dot-dash-3d/circuit-bus", dualCircuitBusSpec() as AuraCustomMaterialSpec],
      ["iron-crown/rune-ward", crownRuneWardMaterialSpec() as AuraCustomMaterialSpec],
      ["teleoperator/tail-trails", tailTrailMaterial() as AuraCustomMaterialSpec]
    ];
    for (const [id, spec] of transparentSpecs) {
      expect(spec.transparent, id).toBe(true);
      const mat = createCustomShaderMaterial(spec, `wp6b-vfx-${id.replace(/\//g, "-")}`);
      try {
        expect(customSsrShaderKeyFor(mat, deviceOn("webgl2", target)), id).toBeUndefined();
        expect(customSsrShaderKeyFor(mat, deviceOn("webgpu", target)), id).toBeUndefined();
      } finally {
        mat.dispose();
      }
    }
  });
});

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, "");
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "public") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (
      /\.(?:ts|tsx|js|mjs)$/.test(entry.name) &&
      !entry.name.endsWith("aura-assets.ts") &&
      !entry.name.endsWith("aura-assets.route.ts") &&
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

const UNCONDITIONAL_OPTOUT_PATTERNS: readonly { readonly label: string; readonly re: RegExp; readonly allowConditionalQa?: boolean }[] = [
  { label: "effects: false", re: /\beffects\s*:\s*false\b/ },
  { label: "screenSpaceReflections: false", re: /\bscreenSpaceReflections\s*:\s*false\b/ },
  { label: "contactHardeningShadows: false", re: /\bcontactHardeningShadows\s*:\s*false\b/ },
  { label: "ambientOcclusion: false", re: /\bambientOcclusion\s*:\s*false\b/, allowConditionalQa: true },
  { label: "antiAlias: false", re: /\bantiAlias\s*:\s*false\b/ },
  { label: "ssrMaterialGuides: false", re: /\bssrMaterialGuides\s*:\s*false\b/ },
  { label: 'runtimeQualityPolicy: "legacy" | "off"', re: /\bruntimeQualityPolicy\s*:\s*["'](?:legacy|off)["']/ },
  { label: "governor: false", re: /\bgovernor\s*:\s*false\b/ }
];

const QA_CONDITIONAL_RE = /(?:\bqa[A-Z]\w*|\boptions\.ambientOcclusion\s*===\s*false)\s*\?/;

describe("Universal 6.0 / 6.1.3 opt-out audit across all showcase apps and delegated ports", () => {
  it("zero showcase apps disable 6.0/6.1.3 visual or runtime defaults unconditionally", () => {
    const appsDir = join(REPO_ROOT, "apps");
    const showcaseDirs = readdirSync(appsDir)
      .filter((name) => name.startsWith("showcase-"))
      .sort();
    expect(showcaseDirs.length).toBeGreaterThanOrEqual(37);

    const filesToAudit = new Set<string>();
    const delegatedExamples = new Set<string>();

    for (const dirName of showcaseDirs) {
      const appRoot = join(appsDir, dirName);
      for (const file of walkTsFiles(join(appRoot, "src"))) filesToAudit.add(file);
      const mainTs = join(appRoot, "src", "main.ts");
      if (existsSync(mainTs)) {
        const text = readFileSync(mainTs, "utf8");
        const m = /import\s+["']\.\.\/\.\.\/\.\.\/examples\/([^/"']+)\/main["']/.exec(text);
        if (m) delegatedExamples.add(join(REPO_ROOT, "examples", m[1]!));
      }
    }

    for (const exampleDir of delegatedExamples) {
      for (const file of walkTsFiles(exampleDir)) {
        // Exclude standalone benchmark/safe-basic probe harnesses if any.
        if (/(?:bench|harness|safe-basic)/i.test(relative(exampleDir, file))) continue;
        filesToAudit.add(file);
      }
    }

    const violations: string[] = [];
    for (const file of [...filesToAudit].sort()) {
      const stripped = stripComments(readFileSync(file, "utf8"));
      const lines = stripped.split("\n");
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        for (const rule of UNCONDITIONAL_OPTOUT_PATTERNS) {
          if (!rule.re.test(line)) continue;
          if (rule.allowConditionalQa && QA_CONDITIONAL_RE.test(line)) continue;
          violations.push(`${relative(REPO_ROOT, file)}:${i + 1} [${rule.label}]: ${line.trim()}`);
        }
      }
    }

    expect(violations, `Unintended 6.0/6.1.3 default opt-outs found:\n${violations.join("\n")}`).toEqual([]);
  });
});
