/**
 * shadows.rayTraced: BVH build/traversal, texture packing, rebuild cache, contributor trace mode, and the GLSL / WGSL
 * trace programs (glslangValidator / naga when installed).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { DirectionalLight, PerspectiveCamera } from "@aura3d/scene";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { collectLight } from "../../../packages/rendering/src/LightCollector";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import type { RayTracedSunShadowConfig } from "../../../packages/rendering/src/contracts/shadows";
import {
  RT_MAX_LEAF_TRIANGLES, RT_STACK_SIZE, bruteForceAnyHit, buildSunShadowBvh, collectTraceTriangles, packSunShadowBvh,
  rayTracedSampleCount, rayTracedSunShadowsActive, releaseSunShadowScene, sunShadowSceneFor, traceSunShadowBvh, unpackSunShadowBvhNodes
} from "../../../packages/rendering/src/shadows/RayTracedSunShadows";
import { CONTACT_TRACE_SHADER_SOURCES } from "../../../packages/rendering/src/passes/ContactTraceShader";
import { CONTACT_MASK_SHADER_SOURCES } from "../../../packages/rendering/src/passes/ContactShadowPass";
import { createPrd02ContactShadowsContributor, prd02ContactShadowDiagnostics, rayTracedShadowRequest } from "../../../packages/rendering/src/passes/Prd02ContactShadowsContributor";
import { resolveContactShadowMask } from "../../../packages/rendering/src/forward/contactShadowMaskStore";

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function randomTriangles(count: number, random: () => number): Float32Array {
  const out = new Float32Array(count * 9);
  for (let t = 0; t < count; t += 1) {
    const cx = (random() - 0.5) * 20, cy = random() * 6, cz = (random() - 0.5) * 20;
    for (let v = 0; v < 3; v += 1) {
      out[t * 9 + v * 3] = cx + (random() - 0.5) * 1.5;
      out[t * 9 + v * 3 + 1] = cy + (random() - 0.5) * 1.5;
      out[t * 9 + v * 3 + 2] = cz + (random() - 0.5) * 1.5;
    }
  }
  return out;
}

const RT_CONFIG: RayTracedSunShadowConfig = {
  sunAngularRadius: 0.01, normalBias: 0.02, maxRayDistance: 100, intensity: 0.9, maxTriangles: 100000, replaceShadowMap: true, temporalAlpha: 0.25
};

describe("ray-traced sun shadows: BVH", () => {
  it("BVH traversal equals brute-force any-hit on random rays, with bounded leaves and depth", () => {
    const random = rng(7);
    const tris = randomTriangles(600, random);
    const bvh = buildSunShadowBvh(tris, 600);
    expect(bvh.triangleCount).toBe(600);
    expect(bvh.depth).toBeLessThanOrEqual(RT_STACK_SIZE);
    for (let n = 0; n < bvh.nodeCount; n += 1) expect(bvh.nodes[n * 8 + 7]!).toBeLessThanOrEqual(RT_MAX_LEAF_TRIANGLES);
    let hits = 0;
    for (let i = 0; i < 2000; i += 1) {
      const origin = [(random() - 0.5) * 24, random() * 2 - 1, (random() - 0.5) * 24];
      const d = [random() - 0.5, random() * 0.9 + 0.1, random() - 0.5];
      const l = Math.hypot(d[0]!, d[1]!, d[2]!);
      const dir = d.map((x) => x / l);
      const expected = bruteForceAnyHit(tris, 600, origin, dir, 100);
      if (expected) hits += 1;
      expect(traceSunShadowBvh(bvh, origin, dir, 100)).toBe(expected);
    }
    expect(hits).toBeGreaterThan(50);
  });

  it("coincident triangles still split to the leaf bound", () => {
    const one = randomTriangles(1, rng(1));
    const many = new Float32Array(64 * 9);
    for (let i = 0; i < 64; i += 1) many.set(one, i * 9);
    const bvh = buildSunShadowBvh(many, 64);
    for (let n = 0; n < bvh.nodeCount; n += 1) expect(bvh.nodes[n * 8 + 7]!).toBeLessThanOrEqual(RT_MAX_LEAF_TRIANGLES);
  });

  it("packs nodes and triangles into rgba32f texel rows and round-trips the nodes", () => {
    const tris = randomTriangles(300, rng(3));
    const bvh = buildSunShadowBvh(tris, 300);
    const packed = packSunShadowBvh(bvh);
    expect(packed.nodeData.length % (2048 * 4)).toBe(0);
    expect(Array.from(unpackSunShadowBvhNodes(packed, bvh.nodeCount))).toEqual(Array.from(bvh.nodes));
    for (const t of [0, 17, 299]) {
      const d = t * 12, s = t * 9;
      expect(packed.triangleData[d]).toBe(bvh.triangles[s]);
      expect(packed.triangleData[d + 4]).toBeCloseTo(bvh.triangles[s + 3]! - bvh.triangles[s]!, 5);
      expect(packed.triangleData[d + 10]).toBeCloseTo(bvh.triangles[s + 8]! - bvh.triangles[s + 2]!, 5);
    }
  });

  it("samples follow the tier unless authored", () => {
    expect(rayTracedSampleCount({}, "low")).toBe(1);
    expect(rayTracedSampleCount({}, "medium")).toBe(1);
    expect(rayTracedSampleCount({}, "high")).toBe(2);
    expect(rayTracedSampleCount({}, "ultra")).toBe(4);
    expect(rayTracedSampleCount({ samples: 3 }, "low")).toBe(3);
  });
});

function caster(label: string, x: number, extra: Partial<RenderItem> = {}): RenderItem {
  return { label, geometry: Geometry.litCube(1), material: new UnlitMaterial(), modelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0.5, 0, 1]), ...extra };
}

describe("ray-traced sun shadows: caster collection and cache", () => {
  it("collects world-space triangles, applies instances and reports exclusions", () => {
    const a = caster("a", 2);
    const instanced = caster("inst", 0, { instanceTransforms: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1]) });
    const skinned = caster("skin", 0, { skinning: { jointCount: 1, matrices: new Float32Array(16) } as never });
    const off = caster("off", 0, { castShadow: false });
    const collected = collectTraceTriangles([a, instanced, skinned, off], 1e6);
    expect(collected.triangleCount).toBe(12 * 3);
    expect(collected.excluded).toEqual([{ label: "skin", reason: "not-drawable" }]);
    let minX = Infinity, maxZ = -Infinity;
    for (let i = 0; i < 12 * 9; i += 3) minX = Math.min(minX, collected.positions[i]!);
    for (let i = 12 * 9; i < 36 * 9; i += 3) maxZ = Math.max(maxZ, collected.positions[i + 2]!);
    expect(minX).toBeCloseTo(1.5, 5);
    expect(maxZ).toBeCloseTo(5.5, 5);
    expect(collectTraceTriangles([a, caster("b", 4)], 12).excluded).toEqual([{ label: "b", reason: "triangle-budget" }]);
  });

  it("reuses the BVH textures while nothing moves and rebuilds on a model matrix change", () => {
    const device = {};
    const a = caster("a", 0);
    const first = sunShadowSceneFor(device, [a], 1e6);
    expect(first.rebuilt).toBe(true);
    const second = sunShadowSceneFor(device, [a], 1e6);
    expect(second.rebuilt).toBe(false);
    expect(second.nodes).toBe(first.nodes);
    (a.modelMatrix as Float32Array)[12] = 1;
    // A moved rigid caster rewrites only the TLAS and instance rows; the BLAS layout and textures stay.
    const third = sunShadowSceneFor(device, [a], 1e6);
    expect(third.rebuilt).toBe(true);
    expect(third.blasRebuilt).toBe(false);
    expect(third.nodes).toBe(first.nodes);
    expect(first.nodes.disposed).toBe(false);
    // A new mesh changes the BLAS layout: new textures, the old ones disposed.
    const fourth = sunShadowSceneFor(device, [a, caster("b", 3, { geometry: Geometry.litCube(0.5) })], 1e6);
    expect(fourth.blasRebuilt).toBe(true);
    expect(first.nodes.disposed).toBe(true);
    releaseSunShadowScene(device);
  });
});

const owner = {};
function frame(device: MockRenderDevice, index: number, shadow: Record<string, unknown>, tier = QUALITY_TIERS.high): FrameContributorContext {
  const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 32 / 24, near: 0.1, far: 50 });
  camera.transform.setPosition(0, 3, 8);
  camera.updateCameraMatrices();
  const sun = new DirectionalLight("sun");
  sun.castsShadow = true;
  sun.transform.setPosition(2, 4, 2);
  sun.transform.updateWorld(undefined, true);
  const item = caster("caster", 0);
  return {
    device, postScopeId: owner, viewId: "main", frameIndex: index, timeSeconds: 0, width: 32, height: 24, rasterViewportIsFull: true,
    camera: { ...camera, viewMatrix: camera.viewMatrix, projectionMatrix: camera.projectionMatrix,
      viewProjectionMatrix: camera.viewProjectionMatrix, position: [0, 3, 8], near: 0.1, far: 50, projection: "perspective" },
    source: { renderItems: [item], collectedLights: [collectLight(sun)], shadow },
    items: [item], tier, flags: createTrustedQrFlags({ A3D_QR_LIGHTING: true }),
    sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 50, orthographic: false } },
    blackboard: new Map()
  } as unknown as FrameContributorContext;
}

describe("ray-traced sun shadows: contributor trace mode", () => {
  it("is selected only with source.shadow.prd02RayTraced", () => {
    const device = new MockRenderDevice();
    expect(rayTracedShadowRequest(frame(device, 0, {}))).toBeNull();
    expect(rayTracedShadowRequest(frame(device, 0, { prd02RayTraced: RT_CONFIG }))).toBe(RT_CONFIG);
    const contributor = createPrd02ContactShadowsContributor();
    expect(contributor.passes!("shadows", frame(device, 0, {}, QUALITY_TIERS.high))).toHaveLength(0);
    expect(contributor.passes!("shadows", frame(device, 0, { prd02RayTraced: RT_CONFIG }, QUALITY_TIERS.low))).toHaveLength(1);
    expect(contributor.passes!("after-opaque", frame(device, 0, { prd02RayTraced: RT_CONFIG }, QUALITY_TIERS.ultra))).toHaveLength(0);
    contributor.dispose?.();
  });

  it("traces against the BVH on a WebGL2 mock, publishes the mask, and blends history only for an unchanged camera", () => {
    const device = new MockRenderDevice();
    const contributor = createPrd02ContactShadowsContributor();
    device.beginFrame(32, 24);
    const ctx = frame(device, 1, { prd02RayTraced: RT_CONFIG }, QUALITY_TIERS.low);
    contributor.passes!("shadows", ctx)[0]!.execute({ device, width: 32, height: 24 });
    const draw = device.drawCommands.at(-1)!;
    expect(draw.label).toBe("prd02-contact-shadow-trace");
    expect(draw.uniforms!.get("u_prd02RtSampling")).toEqual([1, 1, 0, expect.any(Number)]);
    expect((draw.uniforms!.get("u_prd02RtTemporal") as number[])[1]).toBe(0);
    const mask = resolveContactShadowMask({ device, width: 32, height: 24, frame: ctx });
    expect(mask?.strength).toBeCloseTo(0.9);
    expect(prd02ContactShadowDiagnostics().contactShadows.rayTraced).toMatchObject({ traced: true, triangles: 12, rebuilt: true, excluded: 0, samples: 1 });
    expect(rayTracedSunShadowsActive(device)).toBe(true);
    // Second frame, same camera: history blended, BVH cached, other ping-pong target written.
    const next = frame(device, 2, { prd02RayTraced: RT_CONFIG }, QUALITY_TIERS.low);
    (next.items[0]!.modelMatrix as Float32Array).set(ctx.items[0]!.modelMatrix as Float32Array);
    (next as unknown as { items: RenderItem[] }).items = ctx.items as RenderItem[];
    contributor.passes!("shadows", next)[0]!.execute({ device, width: 32, height: 24 });
    const again = device.drawCommands.at(-1)!;
    expect((again.uniforms!.get("u_prd02RtTemporal") as number[])[1]).toBe(1);
    expect(prd02ContactShadowDiagnostics().contactShadows.rayTraced).toMatchObject({ traced: true, rebuilt: false, temporal: true });
    expect(resolveContactShadowMask({ device, width: 32, height: 24, frame: next })?.texture).not.toBe(mask!.texture);
    device.endFrame();
    contributor.dispose?.();
    expect(rayTracedSunShadowsActive(device)).toBe(false);
  });

  it("reports a missing sun and leaves the shadow map on", () => {
    const device = new MockRenderDevice();
    const ctx = frame(device, 1, { prd02RayTraced: RT_CONFIG });
    (ctx.source as { collectedLights: unknown[] }).collectedLights = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const contributor = createPrd02ContactShadowsContributor();
    expect(contributor.passes!("shadows", ctx)).toHaveLength(0);
    expect(rayTracedSunShadowsActive(device)).toBe(false);
    expect(prd02ContactShadowDiagnostics().contactShadows.unavailable).toBe("no-shadow-casting-directional-light");
    warn.mockRestore();
    contributor.dispose?.();
  });

  it("keeps the plain contact-shadow path unchanged without prd02RayTraced", () => {
    const device = new MockRenderDevice();
    const contributor = createPrd02ContactShadowsContributor();
    device.beginFrame(32, 24);
    const ctx = frame(device, 1, { prd02Contact: { intensity: 0.7 } });
    contributor.passes!("shadows", ctx)[0]!.execute({ device, width: 32, height: 24 });
    const draw = device.drawCommands.at(-1)!;
    expect(draw.label).toBe("prd02-contact-shadow-mask");
    // The plain march (no trace uniforms); u_prd02ContactLayout / u_prd02ContactLights carry the per-light mask atlas.
    expect([...draw.uniforms!.keys()].sort()).toEqual(["u_prd02ContactDepth", "u_prd02ContactDepthMode", "u_prd02ContactInvViewProj",
      "u_prd02ContactLayout", "u_prd02ContactLights", "u_prd02ContactNearFar", "u_prd02ContactParams", "u_prd02ContactSun", "u_prd02ContactViewProj", "u_prd02ContactVolumes"]);
    expect(prd02ContactShadowDiagnostics().contactShadows.rayTraced).toBeUndefined();
    device.endFrame();
    contributor.dispose?.();
  });
});

const hasCommand = (name: string, args: string[]) => !spawnSync(name, args, { stdio: "ignore" }).error;
const dir = mkdtempSync(join(tmpdir(), "a3d-rt-shadow-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("ray-traced sun shadows: shader programs", () => {
  it.runIf(hasCommand("glslangValidator", ["--version"]) || process.env.A3D_REQUIRE_GLSLANG === "1")("GLSL ES 3.00 trace program compiles and links", () => {
    const vert = join(dir, "trace.vert"), frag = join(dir, "trace.frag");
    writeFileSync(vert, CONTACT_TRACE_SHADER_SOURCES.vertex);
    writeFileSync(frag, CONTACT_TRACE_SHADER_SOURCES.fragment);
    const run = spawnSync("glslangValidator", ["-l", vert, frag], { encoding: "utf8" });
    expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
  });

  it.runIf(hasCommand("naga", ["--version"]) || process.env.A3D_REQUIRE_NAGA === "1")("WGSL trace program validates with naga after binding injection", async () => {
    const { WebGPUDevice } = await import("../../../packages/rendering/src/WebGPUDevice");
    const modules: { label?: string; code: string }[] = [];
    const native = {
      lost: new Promise(() => {}),
      queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
      createBuffer: () => ({ destroy() {} }),
      createTexture: () => ({ destroy() {}, createView: () => ({}) }),
      createShaderModule(descriptor: { label?: string; code: string }) { modules.push(descriptor); return descriptor; },
      createSampler: () => ({}), createBindGroupLayout: (d: object) => d, createPipelineLayout: (d: object) => d,
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }), createBindGroup: (d: object) => d,
      createCommandEncoder: () => ({ beginRenderPass: () => ({}), finish: () => ({}) }), destroy() {}
    };
    const canvasContext = { configure() {}, unconfigure() {}, getCurrentTexture: () => native.createTexture() };
    const canvas = { width: 8, height: 8, getContext: (kind: string) => kind === "webgpu" ? canvasContext : null } as unknown as HTMLCanvasElement;
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as never }, canvas });
    try {
      device.createShaderProgram(CONTACT_TRACE_SHADER_SOURCES);
      const traced = modules.filter((module) => module.code.includes("prd02_contact_trace"));
      expect(traced.length).toBeGreaterThanOrEqual(2);
      for (const [index, module] of traced.entries()) {
        const file = join(dir, `trace-${index}.wgsl`);
        writeFileSync(file, module.code);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
      }
      expect(traced.some((module) => module.code.includes("texture_2d<f32>") && module.code.includes("texture_depth_2d"))).toBe(true);
    } finally { device.dispose(); }
  });

  it("trace and mask programs share the march test and the trace stack bound", () => {
    expect(CONTACT_MASK_SHADER_SOURCES.fragment).toContain("behind > thickness && behind < len * 2.0");
    expect(CONTACT_TRACE_SHADER_SOURCES.fragment).toContain("behind > thickness && behind < len * 2.0");
    expect(CONTACT_TRACE_SHADER_SOURCES.fragment).toContain(`int top[${RT_STACK_SIZE}]`);
    expect(CONTACT_TRACE_SHADER_SOURCES.fragment).toContain(`int bottom[${RT_STACK_SIZE}]`);
    expect(CONTACT_TRACE_SHADER_SOURCES.webgpu!.fragment).toContain(`array<i32, ${RT_STACK_SIZE}>`);
  });
});
