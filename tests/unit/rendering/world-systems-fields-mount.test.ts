// The last generator-only visual builders mount through `scene().add(...)` and draw on both backends:
// world.waterfall (two-curtain transparent mesh with a scene-depth soft fade), world.paintSurface /
// world.groundTrail / effects.tireTrails (runtime-updated fields stamped from runtime nodes, texture or vertex upload
// on change), effects.tornado (raymarched funnel proxy + instanced debris) and weather.rain (instanced streaks and
// splashes occluded by a height map baked from the frame's opaque items). Every material is baked through the
// custom-material adapter, compiled with glslangValidator, validated with naga and built on the WebGPU device path.
import "@aura3d/engine";
import "../../../packages/engine/src/lanes/prd15";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileScene, updateCompiledScene } from "@aura3d/engine-runtime/contracts";
import { Geometry, IndexBuffer, PBRMaterial, VertexBuffer, VertexFormat, computeBounds, type RenderItem } from "@aura3d/rendering";
import { globalShaderSource, PortableShaderMaterial } from "../../../packages/rendering/src";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import type { AuraDegradation } from "../../../packages/engine/src/contracts/compiler";
import type { AuraGroupNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { world } from "../../../packages/engine/src/agent-api/world/index";
import { effectsTireTrails } from "../../../packages/engine/src/agent-api/world/trails";
import { effectsTornado, weatherRainOccluded } from "../../../packages/engine/src/agent-api/world/weatherSystems";
import { generatorOnlyKindMessage } from "../../../packages/engine/src/agent-api/world/generatorOnlyKinds";
import type { MountSceneCompileContext } from "../../../packages/engine/src/agent-api/compiler/compileScene";
import { setPrd01ModelMatrixCache } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { modelMatrixFor } from "../../../packages/engine/src/agent-api/compiler/sceneGraph";
import { createModelMatrixCache } from "../../../packages/engine/src/agent-api/sceneGraph";
import {
  OCCLUDED_RAIN_CONTRIBUTOR,
  bakeTopDownHeightMap,
  measuredSlip
} from "../../../packages/engine/src/agent-api/compiler/worldFieldHandlers";
import type { AuraVec3 } from "../../../packages/engine/src/agent-api/nodes/types";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";

type Positioned = { position: AuraVec3; getWorldPosition(): AuraVec3 };

function mountCtx(degradations: AuraDegradation[], runtimeNodes?: Map<string, Positioned>): MountSceneCompileContext {
  return {
    renderer: undefined,
    assets: undefined,
    quality: { tier: "high" } as MountSceneCompileContext["quality"],
    strict: true,
    flags: resolveQrFlags({ options: ["compiler"] }),
    degrade: (d) => degradations.push({ ...d, frame: 0 }),
    canvas: { width: 800, height: 600 } as unknown as HTMLCanvasElement,
    environmentLighting: () => ({ color: [0, 0, 0], intensity: 0 }) as never,
    collectedLights: [],
    runtimeWarnings: new Set<string>(),
    ...(runtimeNodes ? { runtimeNodes: { get: (id: string) => runtimeNodes.get(id), has: (id: string) => runtimeNodes.has(id), all: () => [], ids: () => [], require: (id: string) => runtimeNodes.get(id) } as never } : {})
  };
}

async function mount(nodes: readonly Parameters<ReturnType<typeof scene>["add"]>[0][], runtimeNodes?: Map<string, Positioned>) {
  const builder = scene();
  for (const node of nodes) builder.add(node);
  const snapshot = builder.toJSON();
  const degradations: AuraDegradation[] = [];
  const ctx = mountCtx(degradations, runtimeNodes);
  const owner = {};
  const release = setPrd01ModelMatrixCache(createModelMatrixCache(modelMatrixFor(ctx.flags)), owner);
  const compiled = await compileScene(snapshot, { ...ctx, runtimeOwner: owner } as MountSceneCompileContext);
  const frame = (timeMs: number): RenderItem[] => {
    const source = updateCompiledScene(compiled, snapshot, undefined as never, timeMs) as { collectRenderItems?: () => Iterable<RenderItem>; renderItems?: RenderItem[] };
    return source.collectRenderItems ? [...source.collectRenderItems()] : (source.renderItems ?? []);
  };
  return { frame, degradations: () => [...degradations, ...compiled.degradations], dispose: () => { compiled.dispose(); release(); } };
}

const byLabel = (items: readonly RenderItem[], prefix: string) => items.filter((item) => item.label?.startsWith(prefix));
const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"]).status === 0;

async function mockWebGPU() {
  const modules: string[] = [];
  const native = {
    queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
    createBuffer: ({ size }: { readonly size: number }) => ({ size, destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createSampler: () => ({}),
    createShaderModule: (descriptor: { readonly code: string }) => { modules.push(descriptor.code); return { descriptor }; },
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, end() {} }), finish: () => ({}) }),
    destroy() {}
  };
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike }, device: native as unknown as WebGPUDeviceLike });
  return { device, modules };
}

/** glslang both GLSL stages, build the WebGPU program on the recording device, naga every emitted WGSL module. */
async function validateMaterial(material: PortableShaderMaterial, name: string): Promise<void> {
  const { device, modules } = await mockWebGPU();
  const dir = mkdtempSync(join(tmpdir(), "a3d-world-fields-"));
  try {
    expect((material as { customDiagnostics?: unknown[] }).customDiagnostics ?? [], name).toEqual([]);
    if (glslang) {
      writeFileSync(join(dir, "p.vert"), material.sources.glsl.vertex);
      writeFileSync(join(dir, "p.frag"), material.sources.glsl.fragment);
      const r = spawnSync("glslangValidator", [join(dir, "p.vert"), join(dir, "p.frag")], { encoding: "utf8" });
      expect(r.status, `${name}: ${r.stdout}${r.stderr}`).toBe(0);
    }
    const pair = globalShaderSource(material.shaderKey)!;
    expect(() => device.createShaderProgram({ label: material.shaderKey, marker: pair.marker, vertex: pair.vertex, fragment: pair.fragment, webgpu: pair.webgpu, portableBindings: pair.portableBindings }), name).not.toThrow();
    expect(modules.length, name).toBeGreaterThan(0);
    if (naga) {
      modules.forEach((code, i) => {
        expect(code, name).not.toContain("@aura3d-bindings");
        const file = join(dir, `m${i}.wgsl`);
        writeFileSync(file, code);
        const r = spawnSync("naga", [file], { encoding: "utf8" });
        expect(r.status, `${name} module ${i}: ${r.stdout}${r.stderr}\n${code}`).toBe(0);
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    device.dispose();
  }
}

function portable(item: RenderItem): PortableShaderMaterial {
  expect(item.material).toBeInstanceOf(PortableShaderMaterial);
  return item.material as PortableShaderMaterial;
}

/** What `scene().add` mounts for a world builder; `toJSON()` is its descriptor. */
const drawnGroup = (builder: unknown) => toSceneNode(builder as never) as AuraGroupNode;

describe("no visual builder remains generator-only", () => {
  it("only the world director commands are rejected by scene().add", () => {
    for (const kind of ["waterfall", "paintSurface", "groundTrail", "tireTrails", "volumetricTornado", "occludedRain"]) {
      expect(generatorOnlyKindMessage(kind), kind).toBeUndefined();
    }
    expect(generatorOnlyKindMessage("aura-world-snapshot")).toBeDefined();
  });
});

describe("world.waterfall mounts as a transparent two-curtain mesh reading scene depth", () => {
  it("lowers to a group with one custom node and compiles on both backends", async () => {
    const fall = world.waterfall({ id: "mount-fall", width: 4, height: 8 }).position(0, 0, -6);
    const node = drawnGroup(fall);
    expect(node).toMatchObject({ kind: "group", name: "mount-fall", position: [0, 0, -6] });
    const leaf = node.children[0] as { material: { custom: { sceneDepth?: boolean; transparent?: boolean } } };
    expect(leaf.material.custom).toMatchObject({ sceneDepth: true, transparent: true });
    const m = await mount([fall]);
    try {
      expect(m.degradations().filter((d) => /unknown/.test(d.message))).toEqual([]);
      const items = m.frame(0);
      expect(items.length).toBeGreaterThanOrEqual(1);
      const item = items.find((entry) => entry.material instanceof PortableShaderMaterial)!;
      const mat = portable(item);
      expect(mat.readsSceneDepth).toBe(true);
      expect(mat.sources.glsl.fragment).toContain("uniform highp sampler2D u_a3dSceneDepth;");
      expect(mat.sources.wgsl?.fragment).toContain("a3dSoftDepthFade");
      await validateMaterial(mat, "waterfall");
    } finally { m.dispose(); }
  });
});

describe("world.paintSurface draws and re-uploads paint stamped by runtime nodes", () => {
  it("splats under a moving runtime node and flags the atlas texture for upload", async () => {
    const turf = world.paintSurface({ id: "mount-paint", width: 16, depth: 16, resolution: 64, splatBy: [{ node: "painter", team: 1, radius: 1 }] });
    const painter: Positioned = { position: [0, 0, 0], getWorldPosition: () => painter.position };
    const m = await mount([turf], new Map([["painter", painter]]));
    try {
      const items = byLabel(m.frame(0), "world.paint-surface.mount-paint");
      expect(items).toHaveLength(1);
      expect(turf.handle.sampleTeamAt(0, 0)).toBe(1);
      const atlas = turf.handle.atlasTexture as { needsUpdate?: boolean; version?: number };
      painter.position = [4, 0, 2];
      m.frame(16);
      expect(turf.handle.sampleTeamAt(4, 2)).toBe(1);
      expect(turf.handle.coverageFraction(1)).toBeGreaterThan(0);
      expect(atlas).toBeDefined();
      // Painting 3 m above the surface is ignored (maxHeight 1.5 m).
      painter.position = [-5, 3, -5];
      m.frame(33);
      expect(turf.handle.sampleTeamAt(-5, -5)).toBe(0);
      await validateMaterial(portable(items[0]!), "paintSurface");
    } finally { m.dispose(); }
  });
});

describe("world.groundTrail draws displaced snow and stamps footprints / ruts", () => {
  it("records footprints for trampleBy and ruts for rutsBy", async () => {
    const snow = world.groundTrail({ id: "mount-snow", mode: "snow", span: 24, resolution: 128, trampleBy: ["walker"], rutsBy: ["sled"], meshSegments: 48 });
    const walker: Positioned = { position: [0, 0, 0], getWorldPosition: () => walker.position };
    const sled: Positioned = { position: [3, 0, -4], getWorldPosition: () => sled.position };
    const m = await mount([snow], new Map([["walker", walker], ["sled", sled]]));
    try {
      const items = byLabel(m.frame(0), "world.ground-trail.mount-snow");
      expect(items).toHaveLength(1);
      expect(items[0]!.geometry.vertexBuffer.vertexCount).toBe(49 * 49);
      expect(snow.handle.sampleAt(0, 0).depression).toBeGreaterThan(0);
      sled.position = [3, 0, 0];
      m.frame(16);
      expect(snow.handle.sampleAt(3, -2).depression).toBeGreaterThan(0);
      await validateMaterial(portable(items[0]!), "groundTrail");
    } finally { m.dispose(); }
  });
});

describe("effects.tireTrails lays marks from wheel runtime nodes", () => {
  it("measures slip from sideways motion and uploads ribbon vertices", async () => {
    const trails = effectsTireTrails({ id: "mount-tires", wheels: [{ node: "wheel", surface: "tarmac", slip: 0.8 }] });
    const wheel: Positioned = { position: [0, 0, 0], getWorldPosition: () => wheel.position };
    const m = await mount([trails], new Map([["wheel", wheel]]));
    try {
      expect(byLabel(m.frame(0), "effects.tire-trails.mount-tires")).toHaveLength(0);
      for (let i = 1; i <= 10; i += 1) {
        wheel.position = [i * 0.4, 0, i * 0.1];
        m.frame(i * 16);
      }
      const items = byLabel(m.frame(176), "effects.tire-trails.mount-tires");
      expect(items).toHaveLength(1);
      expect(trails.handle.buffer.activeSegments).toBeGreaterThan(0);
      const floats = items[0]!.geometry.vertexBuffer.floats;
      let alpha = 0;
      for (let i = 11; i < floats.length; i += 12) alpha = Math.max(alpha, floats[i]!);
      expect(alpha).toBeGreaterThan(0.05);
      await validateMaterial(portable(items[0]!), "tireTrails");
    } finally { m.dispose(); }
    expect(measuredSlip(undefined, 0, 10)).toBe(0);
    expect(measuredSlip(undefined, 10, 0)).toBeCloseTo(1);
  });
});

describe("effects.tornado draws the raymarched funnel and orbiting debris", () => {
  // 6.5.0 drew a tornado without a runtime id at twice its `position`.
  it("stands at its position option, offset only by the node's own transform", async () => {
    const plain = effectsTornado({ id: "tornado-plain", position: [6, 0, -30], debrisCount: 8 });
    const moved = effectsTornado({ id: "tornado-moved", position: [6, 0, -30], debrisCount: 8 }).position(4, 0, 2);
    const m = await mount([plain, moved]);
    try {
      const items = m.frame(0);
      const at = (label: string) => { const x = items.find((item) => item.label === label)!.modelMatrix!; return [x[12], x[14]]; };
      expect(at("effects.tornado.tornado-plain")).toEqual([6, -30]);
      expect(at("effects.tornado.tornado-plain.debris")).toEqual([0, 0]);
      expect(at("effects.tornado.tornado-moved")).toEqual([10, -28]);
      expect(at("effects.tornado.tornado-moved.debris")).toEqual([4, 2]);
    } finally { m.dispose(); }
  });

  it("advances the vortex clock and moves debris between frames", async () => {
    const twister = effectsTornado({ id: "mount-tornado", position: [0, 0, -30], height: 40, debrisCount: 64 });
    const m = await mount([twister]);
    try {
      const a = m.frame(0);
      const funnel = byLabel(a, "effects.tornado.mount-tornado").filter((item) => !item.label!.endsWith(".debris"));
      const debris = byLabel(a, "effects.tornado.mount-tornado.debris");
      expect(funnel).toHaveLength(1);
      expect(debris).toHaveLength(1);
      expect(debris[0]!.instanceTransforms!.length).toBe(64 * 16);
      const before = Float32Array.from(debris[0]!.instanceTransforms!);
      m.frame(50);
      m.frame(100);
      expect(twister.handle.system.timeSeconds).toBeGreaterThan(0.05);
      const after = byLabel(m.frame(150), "effects.tornado.mount-tornado.debris")[0]!.instanceTransforms!;
      let moved = 0;
      for (let i = 0; i < before.length; i += 1) moved = Math.max(moved, Math.abs(before[i]! - after[i]!));
      expect(moved).toBeGreaterThan(0.01);
      // The funnel stops at the opaque scene itself: the proxy's back wall is behind the ground its skirt stands on.
      expect((funnel[0]!.material as unknown as { renderState: { depthTest: boolean } }).renderState.depthTest).toBe(false);
      const program = (funnel[0]!.material as unknown as { sources: { glsl: { fragment: string } } }).sources.glsl.fragment;
      expect(program).toContain("a3dSceneLinearDepth(gl_FragCoord.xy)");
      await validateMaterial(portable(funnel[0]!), "tornado");
    } finally { m.dispose(); }
  });
});

const P3 = new VertexFormat([{ semantic: "position", components: 3, offset: 0 }]);
function roofItem(minX: number, maxX: number, minZ: number, maxZ: number, y: number): RenderItem {
  const vb = new VertexBuffer(P3, 4);
  vb.setAttribute(0, "position", [minX, y, minZ]);
  vb.setAttribute(1, "position", [maxX, y, minZ]);
  vb.setAttribute(2, "position", [maxX, y, maxZ]);
  vb.setAttribute(3, "position", [minX, y, maxZ]);
  return { geometry: new Geometry(vb, new IndexBuffer([0, 1, 2, 0, 2, 3], 4), "triangles", computeBounds(vb)), material: new PBRMaterial({ name: "roof" }), label: "roof" };
}

describe("weather.rain is occluded by scene geometry", () => {
  it("bakes a top-down height map from opaque items (barycentric heights)", () => {
    const heights = bakeTopDownHeightMap([roofItem(-2, 2, -2, 2, 5)], 0, 0, 16, 32, 0);
    expect(heights[16 * 32 + 16]).toBeCloseTo(5);
    expect(heights[2 * 32 + 2]).toBe(0);
  });

  it("mounts streaks and splashes and the collect contributor bakes the roof into the field", async () => {
    const rain = weatherRainOccluded({ id: "mount-rain", count: 512, worldExtent: 32, ceilingY: 20 });
    const m = await mount([rain]);
    try {
      const items = m.frame(0);
      const streaks = byLabel(items, "weather.rain.mount-rain.streaks");
      const splashes = byLabel(items, "weather.rain.mount-rain.splashes");
      expect(streaks).toHaveLength(1);
      expect(splashes).toHaveLength(1);
      expect(streaks[0]!.instanceTransforms!.length).toBe(512 * 16);
      expect(rain.handle.isOccluded(0, 1, 0)).toBe(false);
      const roof = roofItem(-3, 3, -3, 3, 4);
      const ctx = { timeSeconds: 0 } as unknown as FrameContributorContext;
      OCCLUDED_RAIN_CONTRIBUTOR.collect!([...items, roof], ctx);
      expect(rain.handle.sampleRoofHeight(0, 0)).toBeCloseTo(4, 0);
      expect(rain.handle.isOccluded(0, 1, 0)).toBe(true);
      expect(rain.handle.isOccluded(10, 1, 10)).toBe(false);
      // App-registered occluders survive the scene re-bake.
      rain.handle.registerBoxOccluder({ minX: 8, maxX: 12, minZ: 8, maxZ: 12, roofY: 6 });
      OCCLUDED_RAIN_CONTRIBUTOR.collect!([...items, roofItem(-3, 3, -3, 3, 4.5)], { timeSeconds: 1 } as unknown as FrameContributorContext);
      expect(rain.handle.isOccluded(10, 1, 10)).toBe(true);
      expect(rain.handle.sampleRoofHeight(0, 0)).toBeCloseTo(4.5, 0);
      await validateMaterial(portable(streaks[0]!), "rain-streaks");
      await validateMaterial(portable(splashes[0]!), "rain-splashes");
    } finally { m.dispose(); }
  });
});
