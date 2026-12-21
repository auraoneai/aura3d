import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { TOOLS, lookupError, type ToolResult } from "../../../packages/aura3d-mcp/src/tools.js";
import { parseErrorTable } from "../../../packages/aura3d-mcp/src/docs.js";
import { buildDocsBundle, isPublicBundlePath } from "../../../packages/aura3d-mcp/src/bundle/build.js";
import { runSceneCheck } from "../../../packages/aura3d-mcp/src/critic.js";
import { analyzePngMetrics, comparePngBuffers, decodePng, encodeRgbPng, evaluateRigCritic, type RgbImage } from "../../../packages/aura3d-mcp/src/pngMetrics.js";
import { rankSceneHotspots } from "../../../packages/aura3d-mcp/src/profiler.js";
import { context, estimateTokens, makeProject, repoRoot } from "./helpers.js";

let project: string;
const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const tool = TOOLS.find((t) => t.name === name)!;
  return tool.call({ projectDir: project, ...args }, context(project));
};

beforeAll(() => {
  project = makeProject();
});

describe("get_symbol", () => {
  it("returns signature, doc, example and the installed version for a function", async () => {
    const r = await call("get_symbol", { name: "createAuraApp" });
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain("9.9.9-fixture");
    expect(r.text).toContain("export declare function createAuraApp(target: string | HTMLElement, options: AuraCreateAppOptions): AuraApp;");
    expect(r.text).toContain("Mounts the scene, owns renderer");
    expect(r.text).toContain('createAuraApp("#app"');
  });

  it("reports @default tags and prose defaults", async () => {
    const options = await call("get_symbol", { name: "AuraCreateAppOptions" });
    expect(options.text).toContain("maxPixelRatio = 2");
    const lights = await call("get_symbol", { name: "lights" });
    expect(lights.text).toMatch(/Defaults: .*intensity 1\.5/);
  });

  it("follows export * and resolves members and subpaths", async () => {
    expect((await call("get_symbol", { name: "DirectionalLightOptions" })).text).toContain("intensity?: number");
    const member = await call("get_symbol", { name: "AuraApp.onFrame" });
    expect(member.isError).toBeFalsy();
    expect(member.text).toContain("onFrame");
    const lerp = await call("get_symbol", { name: "lerp", subpath: "math" });
    expect(lerp.text).toContain("declare function lerp(a: number, b: number, t: number): number");
  });

  it("never exposes modules outside the exports map", async () => {
    const hidden = await call("get_symbol", { name: "ENGINE_INTERNAL_ONLY" });
    expect(hidden.isError).toBe(true);
    expect(hidden.text).not.toContain("declare const ENGINE_INTERNAL_ONLY");
    const sub = await call("get_symbol", { name: "x", subpath: "internal/secret" });
    expect(sub.isError).toBe(true);
    expect(sub.text).toContain("Public subpaths");
    expect((await call("get_symbol", { name: "x", package: "../../etc" })).isError).toBe(true);
  });

  it("suggests close names and explains a missing install", async () => {
    const miss = await call("get_symbol", { name: "createAura" });
    expect(miss.isError).toBe(true);
    expect(miss.text).toContain("createAuraApp");
    const none = await call("get_symbol", { name: "createAuraApp", projectDir: "/tmp/definitely-no-aura3d-project" });
    expect(none.text).toContain("is not installed");
  });
});

describe("search_docs", () => {
  it("finds the translation table row with a file path and version stamp", async () => {
    const r = await call("search_docs", { query: "three.js PerspectiveCamera WebGLRenderer setAnimationLoop" });
    expect(r.text).toContain("[aura3d-mcp docs@");
    expect(r.text).toContain("threejs-to-aura3d.md");
  });

  it("finds instancing guidance", async () => {
    const r = await call("search_docs", { query: "instances scatter per-instance colour" });
    expect(r.text).toMatch(/instances/);
  });

  it("bundles only allow-listed public files", () => {
    const paths = buildDocsBundle(repoRoot).files.map((f) => f.path);
    const outside = paths.filter((p) => !isPublicBundlePath(p));
    expect(outside).toEqual([]);
    for (const internal of ["lessons-learned", "new-game-checklist", "build-a-game", "verification", "rendering-proof-required", "no-hackjob-rules", "codebase-map", "troubleshooting"]) {
      expect(paths.some((p) => p.includes(internal)), internal).toBe(false);
    }
    expect(paths).toContain("docs/agents/error-codes.md");
    expect(paths).toContain("docs/agents/api-signatures.md");
    expect(paths).toContain("llms.txt");
  });

  it("the allow-list check rejects an internal doc", () => {
    expect(isPublicBundlePath("docs/agents/lessons-learned.md")).toBe(false);
    expect(isPublicBundlePath("docs/agents/../../README.md")).toBe(false);
    expect(isPublicBundlePath("docs/agents/recipes.md")).toBe(true);
  });

  it("keeps every chunk at or under 1,200 characters", () => {
    const k = context(makeProject()).knowledge;
    for (const doc of k.index.docs) if (doc.kind !== "recipe") expect(doc.text.length, `${doc.path} :: ${doc.title}`).toBeLessThanOrEqual(1200);
  });

  const facts: Array<[string, string, RegExp]> = [
    ["which lights cast shadows, how many local shadow casters", "single-shadow", /localShadowLights/],
    ["lights.point default intensity", "point", /intensity 8/],
    ["lights.spot default angle penumbra distance", "spot", /penumbra 0\.4/],
    ["lights.ambient default intensity", "ambient", /intensity 0\.28/],
    ["lights.hemisphere default skyColor", "hemisphere", /#bcd7ff/],
    ["how to restart a scene, mutate node handles instead of setScene again", "ready", /mutate node handles on restart/],
    ["valid look preset ids outdoor-day golden-hour", "preset", /polar-/],
    ["three.js DirectionalLight castShadow equivalent", "dirlight", /lights\.directional/],
    ["KTX2_CSP_BLOCKED transcoder unsafe-eval content security policy", "ktx2", /wasm-unsafe-eval/],
    ["createGame root import CREATE_GAME_ROOT_UNAVAILABLE_V1", "creategame", /@aura3d\/engine\/game/]
  ];
  for (const [query, label, expected] of facts) {
    it(`returns the specific fact for: ${label}`, async () => {
      const r = await call("search_docs", { query });
      expect(r.text).toMatch(expected);
      expect(r.text).not.toContain("[clipped to stay");
    });
  }
});

describe("get_recipe", () => {
  it("returns recipe source plus installed signatures", async () => {
    const r = await call("get_recipe", { task: "water with a custom shader and animated uniform" });
    expect(r.text).toContain("water-custom-shader");
    expect(r.text).toContain("```ts");
    expect(r.text).toMatch(/Signatures|Imports used/);
  });

  it("picks an instancing recipe for a forest task", async () => {
    const r = await call("get_recipe", { task: "forest of 10000 instanced trees" });
    expect(r.text).toMatch(/props-kit-instances|instances/);
  });
});

describe("scaffold", () => {
  it("creates a project through the installed create-aura3d", async () => {
    const r = await call("scaffold", { template: "mini-game", dir: "out/game" });
    const body = JSON.parse(r.text) as { ok: boolean; via: string; fileCount: number };
    expect(body.ok).toBe(true);
    expect(body.via).toBe("installed create-aura3d");
    expect(body.fileCount).toBe(2);
    expect(existsSync(join(project, "out", "game", "src", "main.ts"))).toBe(true);
    expect(readFileSync(join(project, "out", "game", "package.json"), "utf8")).toContain("mini-game");
  });

  it("rejects unknown templates and non-empty targets", async () => {
    const unknown = await call("scaffold", { template: "nope", dir: "out/other" });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain("Unknown template");
    const again = await call("scaffold", { template: "mini-game", dir: "out/game" });
    expect(again.isError).toBe(true);
  });
});

describe("CLI wrappers", () => {
  it("assets_resolve returns structured JSON and defaults to a dry run", async () => {
    const r = await call("assets_resolve", { need: "robot", name: "robot" });
    const body = JSON.parse(r.text) as { ok: boolean; result: { dryRun: boolean; assetName: string; candidates: unknown[] } };
    expect(body.ok).toBe(true);
    expect(body.result.dryRun).toBe(true);
    expect(body.result.assetName).toBe("robot");
  });

  it("assets_inspect checks the file exists and returns the CLI JSON", async () => {
    const r = await call("assets_inspect", { file: "model.glb" });
    expect((JSON.parse(r.text) as { result: { triangles: number } }).result.triangles).toBe(1234);
    expect((await call("assets_inspect", { file: "missing.glb" })).isError).toBe(true);
  });

  it("check_deploy reports ok and failures from the exit status", async () => {
    const good = JSON.parse((await call("check_deploy", {})).text) as { ok: boolean };
    expect(good.ok).toBe(true);
    const bad = await call("check_deploy", { release: true });
    const body = JSON.parse(bad.text) as { ok: boolean; result: { failures: string[] } };
    expect(body.ok).toBe(false);
    expect(body.result.failures).toEqual(["release: missing LICENSE"]);
    expect((await call("check_deploy", { dist: "nope" })).isError).toBe(true);
  });

  it("explains a missing CLI install instead of throwing", async () => {
    const r = await call("assets_resolve", { need: "robot", projectDir: "/tmp/definitely-no-aura3d-project" });
    expect(r.text).toContain("not installed");
  });
});

describe("explain_error", () => {
  const required = ["RENDERER_MOUNT_FAILED", "CONTACT_SHADOW_PARTIAL", "KTX2_CSP_BLOCKED", "CAMERA_INFINITE_FAR_UNSUPPORTED", "DEPTH_POSTPROCESS_UNSUPPORTED", "AssetIntegrityError", "TEXTURE_FLIPY_DEGRADED", "TRANSMISSION_DEGRADED", "DEPTH_ALPHA_HASH_DEGRADED", "CONTACT_SHADOW_DEGRADED"];

  it("has cause and fix for every required code", async () => {
    for (const code of required) {
      const r = await call("explain_error", { code });
      expect(r.isError, code).toBeFalsy();
      expect(r.text).toMatch(/Cause: .{20,}/);
      expect(r.text).toMatch(/Fix: .{20,}/);
    }
  });

  it("matches a pasted console line and case-insensitive codes", async () => {
    const line = "[aura3d] RENDERER_MOUNT_FAILED: Contact shadow init threw. Nothing will draw.";
    expect((await call("explain_error", { code: line })).text).toContain("RENDERER_MOUNT_FAILED (");
    expect((await call("explain_error", { code: "assetintegrityerror" })).text).toContain("AssetIntegrityError");
    expect((await call("explain_error", { code: "NO_SUCH_CODE" })).isError).toBe(true);
  });

  it("covers every *_DEGRADED code that the renderer source can emit", () => {
    const rows = parseErrorTable(readFileSync(join(repoRoot, "docs/agents/error-codes.md"), "utf8"));
    const known = new Set(rows.map((r) => r.code));
    const sources = ["packages/rendering/src/DepthPass.ts", "packages/rendering/src/ForwardPass.ts", "packages/rendering/src/Renderer.ts", "packages/rendering/src/webgl2/TextureUpload.ts"];
    for (const file of sources) {
      for (const m of readFileSync(join(repoRoot, file), "utf8").matchAll(/\b([A-Z][A-Z0-9_]*_DEGRADED)\b/g)) expect(known.has(m[1]!), `${m[1]} in ${file}`).toBe(true);
    }
    expect(lookupError(rows, "ktx2_csp_blocked").row?.code).toBe("KTX2_CSP_BLOCKED");
  });
});

describe("token size and version stamp", () => {
  it("keeps every tool answer under 2,500 tokens (chars / 3.6) and stamps it with the version", async () => {
    const answers: Array<[string, Record<string, unknown>]> = [
      ["get_symbol", { name: "createAuraApp" }],
      ["get_symbol", { name: "AuraCreateAppOptions" }],
      ["get_symbol", { name: "NoSuchSymbol" }],
      ["search_docs", { query: "camera orbit autoRotate", limit: 8 }],
      ["search_docs", { query: "material custom shader uniform water", limit: 8 }],
      ["search_docs", { query: "lights shadow directional point spot intensity", limit: 8 }],
      ["search_docs", { query: "zzzz nothing matches this" }],
      ["get_recipe", { task: "procedural humanoid robot with walking" }],
      ["get_recipe", { task: "forest of 10000 instanced trees" }],
      ["get_recipe", { task: "low poly island with water and fog" }],
      ["explain_error", { code: "RENDERER_MOUNT_FAILED" }],
      ["explain_error", { code: "NO_SUCH_CODE_AT_ALL" }],
      ["scaffold", { template: "mini-game", dir: "size/game" }],
      ["scaffold", { template: "nope", dir: "size/other" }],
      ["assets_resolve", { need: "robot" }],
      ["assets_inspect", { file: "model.glb" }],
      ["assets_inspect", { file: "missing.glb" }],
      ["check_deploy", {}],
      ["check_deploy", { dist: "nope" }],
      ["scene_check", {}]
    ];
    for (const [name, args] of answers) {
      const r = await call(name, args);
      expect(estimateTokens(r.text), `${name} ${JSON.stringify(args)}`).toBeLessThan(2500);
      expect(r.text, `${name} ${JSON.stringify(args)} stamp`).toMatch(/aura3d-mcp docs@\d|docs@\d+\.\d+\.\d+/);
    }
  });
});

describe("scene_check static & look-lint critic", () => {
  function tempSrcProject(files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-scene-check-"));
    for (const [rel, content] of Object.entries(files)) {
      const abs = join(dir, rel);
      mkdirSync(join(abs, ".."), { recursive: true });
      writeFileSync(abs, content);
    }
    return dir;
  }

  it("scores 100 on a clean Aura3D scene with proper lighting, camera, typed assets and dispose", () => {
    const dir = tempSrcProject({
      "aura.assets.json": JSON.stringify({ assets: { coupe: { type: "model", url: "/aura-assets/coupe.glb" } } }),
      "src/aura-assets.ts": "export const assets = { coupe: { type: 'model', url: '/aura-assets/coupe.glb' } } as const;",
      "src/main.ts": `
        import { createAuraApp, scene, camera, lights, environments, model, effects } from "@aura3d/engine";
        import { assets } from "./aura-assets";
        const s = scene()
          .camera(camera.perspective({ position: [0, 2, 5], target: [0, 0.8, 0] }))
          .add(environments.preset("studio", { intensity: 0.7 }))
          .add(lights.directional({ position: [4, 6, 3], intensity: 1.8 }))
          .add(model(assets.coupe))
          .add(effects.bloom({ threshold: 1.2, intensity: 0.22 }));
        const app = createAuraApp("#app", { scene: s, output: { exposure: 1.05 } });
        window.addEventListener("beforeunload", () => app.dispose());
      `
    });
    const report = runSceneCheck({ projectDir: dir });
    expect(report.ok).toBe(true);
    expect(report.score).toBe(100);
    expect(report.filesChecked).toBe(2);
    expect(report.issues).toEqual([]);
  });

  it("flags NO_THREE_RUNTIME, INVENTED_ASSET_URL, LIGHTING_BLOWOUT_RISK, NO_DISPOSE, SILENT_NOOP_RISK, and ASSET_MANIFEST_DRIFT", () => {
    const dir = tempSrcProject({
      "aura.assets.json": JSON.stringify({ assets: { hero: { type: "model" }, car: { type: "model" } } }),
      "src/aura-assets.ts": "export const assets = { hero: { type: 'model' } } as const;",
      "src/bad.ts": `
        import * as THREE from "three";
        import { createAuraApp, scene, model, primitives, effects } from "@aura3d/engine";
        const s = scene()
          .add(model("/assets/car.glb"))
          .add(primitives.sphere({ radius: 2, color: "#ff0000" }))
          .add(effects.bloom({ threshold: 0.6, intensity: 0.9 }));
        const app = createAuraApp("#app", { scene: s, output: { exposure: 1.65 } });
        const mat = { envMapIntensity: 2.1 };
      `
    });
    const report = runSceneCheck({ projectDir: dir });
    const codes = new Set(report.issues.map((i) => i.code));
    expect(report.ok).toBe(false);
    expect(report.score).toBeLessThan(60);
    expect(codes.has("NO_THREE_RUNTIME")).toBe(true);
    expect(codes.has("INVENTED_ASSET_URL")).toBe(true);
    expect(codes.has("LIGHTING_BLOWOUT_RISK")).toBe(true);
    expect(codes.has("DARK_SCENE_RISK")).toBe(true);
    expect(codes.has("NO_DISPOSE")).toBe(true);
    expect(codes.has("SILENT_NOOP_RISK")).toBe(true);
    expect(codes.has("ASSET_MANIFEST_DRIFT")).toBe(true);
  });

  it("flags DARK_SCENE_RISK on low exposure and works via the MCP tool", async () => {
    const dir = tempSrcProject({
      "src/dark.ts": `
        import { createAuraApp, scene, camera } from "@aura3d/engine";
        const app = createAuraApp("#app", { scene: scene().camera(camera.perspective({ position: [0, 2, 5] })), output: { exposure: 0.4 } });
        window.addEventListener("beforeunload", () => app.dispose());
      `
    });
    const r = await call("scene_check", { projectDir: dir, file: "src/dark.ts" });
    const parsed = JSON.parse(r.text) as { ok: boolean; issues: Array<{ code: string }> };
    expect(parsed.issues.some((i) => i.code === "DARK_SCENE_RISK")).toBe(true);
  });
});

describe("pngMetrics pure-Node PNG decoder, critic and diff comparator", () => {
  function solidImage(w: number, h: number, r: number, g: number, b: number): RgbImage {
    const rgb = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      rgb[i * 3] = r;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = b;
    }
    return { width: w, height: h, rgb };
  }

  function gradientImage(w: number, h: number): RgbImage {
    const rgb = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3;
        const t = x / Math.max(1, w - 1);
        rgb[i] = Math.round(25 + t * 195);
        rgb[i + 1] = Math.round(20 + t * 150);
        rgb[i + 2] = Math.round(30 + (1 - t) * 120);
      }
    }
    return { width: w, height: h, rgb };
  }

  it("round-trips RGB PNG bytes cleanly with decodePng(encodeRgbPng(...))", () => {
    const img = gradientImage(32, 24);
    const png = encodeRgbPng(img);
    const decoded = decodePng(png);
    expect(decoded.width).toBe(32);
    expect(decoded.height).toBe(24);
    expect(Array.from(decoded.rgb)).toEqual(Array.from(img.rgb));
  });

  it("detects BLOWOUT_WHITE_GLARE, BACKLIGHT_CLEARCOAT_CLIP, DUSK_BLACKOUT, FLAT_LOW_CONTRAST, and passes balanced images", () => {
    const white = analyzePngMetrics(encodeRgbPng(solidImage(16, 16, 255, 255, 255)));
    expect(white.clippedWhitePct).toBe(100);
    const whiteBacklight = evaluateRigCritic("backlight", white).map((i) => i.code);
    expect(whiteBacklight).toContain("BLOWOUT_WHITE_GLARE");
    expect(whiteBacklight).toContain("BACKLIGHT_CLEARCOAT_CLIP");

    const black = analyzePngMetrics(encodeRgbPng(solidImage(16, 16, 4, 4, 5)));
    expect(black.crushedBlackPct).toBe(100);
    expect(evaluateRigCritic("dusk", black).map((i) => i.code)).toContain("DUSK_BLACKOUT");
    expect(evaluateRigCritic("afternoon-sun", black).map((i) => i.code)).toContain("CRUSHED_DARK_SCENE");

    const flat = analyzePngMetrics(encodeRgbPng(solidImage(16, 16, 128, 128, 128)));
    expect(flat.dynamicRange).toBe(0);
    expect(evaluateRigCritic("afternoon-sun", flat).map((i) => i.code)).toContain("FLAT_LOW_CONTRAST");

    const balanced = analyzePngMetrics(encodeRgbPng(gradientImage(64, 32)));
    expect(balanced.clippedWhitePct).toBe(0);
    expect(balanced.crushedBlackPct).toBe(0);
    expect(balanced.dynamicRange).toBeGreaterThan(0.4);
    expect(evaluateRigCritic("afternoon-sun", balanced)).toEqual([]);
  });

  it("computes pixel-level RMSE, MAE, changedPixelsPct and clippingRegression in comparePngBuffers", () => {
    const base = encodeRgbPng(gradientImage(24, 24));
    const same = comparePngBuffers(base, base);
    expect(same.rmse).toBe(0);
    expect(same.mae).toBe(0);
    expect(same.changedPixelsPct).toBe(0);
    expect(same.clippingRegression).toBe(false);

    const blown = encodeRgbPng(solidImage(24, 24, 255, 255, 255));
    const reg = comparePngBuffers(base, blown);
    expect(reg.rmse).toBeGreaterThan(0.3);
    expect(reg.changedPixelsPct).toBeGreaterThan(95);
    expect(reg.luminanceDelta).toBeGreaterThan(0.3);
    expect(reg.clippingRegression).toBe(true);
  });
});

describe("profile_scene hotspot ranker", () => {
  it("sorts hotspots strictly descending by estimatedSavingsMs with sequential ranks", () => {
    const hotspots = rankSceneHotspots(
      {
        sampleCount: 90,
        fps: 34.2,
        meanMs: 29.2,
        p50Ms: 26.0,
        p95Ms: 38.4,
        p99Ms: 49.5,
        maxMs: 54.0,
        jankFrames: 12,
        drawCalls: 480,
        triangles: 1_450_000,
        backend: "webgpu",
        dpr: 2.5,
        canvasPixels: 4_800_000,
        programs: 55,
        textures: 72,
        postPasses: 6
      },
      60
    );
    expect(hotspots.length).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < hotspots.length; i++) {
      expect(hotspots[i]!.rank).toBe(i + 1);
      expect(hotspots[i]!.estimatedSavingsMs).toBeGreaterThan(0);
      if (i > 0) {
        expect(hotspots[i - 1]!.estimatedSavingsMs).toBeGreaterThanOrEqual(hotspots[i]!.estimatedSavingsMs);
      }
    }
  });

  it("returns empty hotspots for a lean 60 FPS scene", () => {
    const hotspots = rankSceneHotspots({
      sampleCount: 120,
      fps: 60,
      meanMs: 16.5,
      p50Ms: 16.4,
      p95Ms: 16.8,
      p99Ms: 17.2,
      maxMs: 18.0,
      jankFrames: 0,
      drawCalls: 28,
      triangles: 45_000,
      backend: "webgpu",
      dpr: 1.5,
      canvasPixels: 921_600,
      programs: 10,
      textures: 14,
      postPasses: 2
    });
    expect(hotspots).toEqual([]);
  });
});

describe("assets_generate MCP tool", () => {
  it("wraps aura3d assets generate --json and defaults to --dry-run unless dryRun: false", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-mcp-gen-"));
    mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
    const stub = join(dir, "node_modules", ".bin", "aura3d");
    writeFileSync(
      stub,
      `#!/usr/bin/env node\nconsole.log(JSON.stringify({ ok: true, argv: process.argv.slice(2), dryRun: process.argv.includes("--dry-run") }));\n`
    );
    chmodSync(stub, 0o755);

    const dry = await call("assets_generate", { projectDir: dir, prompt: "low poly cyber drone", name: "drone", kind: "object" });
    const dryBody = JSON.parse(dry.text) as { ok: boolean; result: { dryRun: boolean; argv: string[] } };
    expect(dryBody.ok).toBe(true);
    expect(dryBody.result.dryRun).toBe(true);
    expect(dryBody.result.argv).toContain("--dry-run");
    expect(dryBody.result.argv).toContain("--json");
    expect(dryBody.result.argv).toContain("--name");

    const live = await call("assets_generate", { projectDir: dir, prompt: "low poly cyber drone", name: "drone", dryRun: false });
    const liveBody = JSON.parse(live.text) as { ok: boolean; result: { dryRun: boolean; argv: string[] } };
    expect(liveBody.ok).toBe(true);
    expect(liveBody.result.dryRun).toBe(false);
    expect(liveBody.result.argv).not.toContain("--dry-run");
  });
});

describe("ExplainerMotion animation tools", () => {
  const byName = (name: string) => TOOLS.find((t) => t.name === name)!;
  const ctx = {} as Parameters<(typeof TOOLS)[number]["call"]>[1];

  it("lists the explainer catalog with overlay kinds, 3D kinds, SFX and beds", async () => {
    const res = (await byName("animation_explainer_catalog").call({}, ctx)) as ToolResult;
    const cat = JSON.parse(res.text) as Record<string, unknown[]>;
    expect(cat.overlayKinds).toContain("map-route");
    expect(cat.explainer3dKinds).toContain("globe-arcs");
    expect(cat.sfx).toContain("whoosh");
    expect(cat.scoreBeds).toContain("cosmic_drift");
    // Counts the docs and skill references promise.
    expect(cat.overlayKinds).toHaveLength(21);
    expect(cat.explainer3dKinds).toHaveLength(9);
    expect(cat.sfx).toHaveLength(22); // 16 editorial + 6 contact Foley
    expect(cat.scoreBeds).toHaveLength(8);
    expect(cat.captionPresets).toHaveLength(8);
    expect(cat.transitions).toHaveLength(10);
  });

  it("lists style packs and rejects unknown ids", async () => {
    const list = (await byName("animation_style_packs_list").call({}, ctx)) as ToolResult;
    const parsed = JSON.parse(list.text) as { count: number; packs: Array<{ id: string }> };
    expect(parsed.count).toBe(parsed.packs.length);
    expect(parsed.count).toBe(24);
    const docs = JSON.parse(((await byName("animation_style_packs_list").call({ category: "Documentary" }, ctx)) as ToolResult).text) as { count: number };
    expect(docs.count).toBeGreaterThan(0);
    for (const bad of [{ category: "nope" }, { category: 5 }, { query: 7 }]) {
      const res = (await byName("animation_style_packs_list").call(bad, ctx)) as ToolResult;
      expect(res.isError, JSON.stringify(bad)).toBe(true);
    }
    const noId = (await byName("animation_style_pack_get").call({}, ctx)) as ToolResult;
    expect(noId.isError).toBe(true);
    expect(noId.text).toMatch(/Available: .*editorial-relief-map/);
    const miss = (await byName("animation_style_pack_get").call({ id: "no-such-pack" }, ctx)) as ToolResult;
    expect(miss.isError).toBe(true);
    if (parsed.packs[0]) {
      const hit = (await byName("animation_style_pack_get").call({ id: parsed.packs[0].id }, ctx)) as ToolResult;
      expect(JSON.parse(hit.text).id).toBe(parsed.packs[0].id);
    }
  });

  it("finds look recipes for a brief and returns the full recipe", async () => {
    const res = (await byName("animation_look_recipes_find").call({ brief: "rain soaked neon reflections" }, ctx)) as ToolResult;
    expect(res.isError).toBeFalsy();
    const found = JSON.parse(res.text) as { total: number; count: number; results: Array<{ id: string; matched: string[]; reason: string }> };
    expect(found.total).toBeGreaterThanOrEqual(64);
    expect(found.count).toBe(3);
    expect(found.results[0]!.id).toBe("rain-slick-pavement");
    expect(found.results[0]!.matched).toContain("neon");
    const science = JSON.parse(((await byName("animation_look_recipes_find").call({ brief: "black hole", family: "science", limit: 1 }, ctx)) as ToolResult).text) as { results: Array<{ id: string; family: string }> };
    expect(science.results).toHaveLength(1);
    expect(science.results[0]!.family).toBe("science");
    for (const bad of [{}, { brief: "x", family: "nope" }, { brief: "x", limit: 99 }]) {
      const out = (await byName("animation_look_recipes_find").call(bad, ctx)) as ToolResult;
      expect(out.isError, JSON.stringify(bad)).toBe(true);
    }
    const got = JSON.parse(((await byName("animation_look_recipe_get").call({ id: found.results[0]!.id }, ctx)) as ToolResult).text) as { source: string; recipe: { id: string; control: { overrides: object } } };
    expect(got.source).toBe("standalone");
    expect(got.recipe.id).toBe("rain-slick-pavement");
    expect(Object.keys(got.recipe.control.overrides)).toHaveLength(1);
    const pack = JSON.parse(((await byName("animation_look_recipe_get").call({ id: "noir-dossier-look" }, ctx)) as ToolResult).text) as { source: string; packId: string };
    expect(pack).toMatchObject({ source: "style-pack", packId: "noir-dossier" });
    const miss = (await byName("animation_look_recipe_get").call({ id: "no-such-look" }, ctx)) as ToolResult;
    expect(miss.isError).toBe(true);
  });
});
