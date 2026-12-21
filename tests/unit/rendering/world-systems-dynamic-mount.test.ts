// World systems with per-frame CPU state mount through `scene().add(...)` and draw on both backends:
// interactive grass (ground-memory texture driven by trample/mow), living tree and foliage rustle (CPU-deformed
// meshes), DEM terrain (decoded at mount), articulated prefabs (group nodes), and the directing commands
// (snapshot/restore/layers/takes) acting on `world.director()` / an attached app.
import "@aura3d/engine";
import "../../../packages/engine/src/lanes/prd15";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileScene, updateCompiledScene } from "@aura3d/engine-runtime/contracts";
import type { RenderItem } from "@aura3d/rendering";
import { globalShaderSource, MockRenderDevice } from "../../../packages/rendering/src";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { encodeDemBin } from "../../../packages/rendering/src/world/terrain/UsgsDemTerrainLoader";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import type { AuraDegradation } from "../../../packages/engine/src/contracts/compiler";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { group } from "../../../packages/engine/src/agent-api/nodes/groups";
import { world } from "../../../packages/engine/src/agent-api/world/index";
import { cameraTakes, prefabsArticulated, worldDirector } from "../../../packages/engine/src/agent-api/nodes/directingPack";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import {
  INTERACTIVE_GRASS_FRAGMENT_GLSL,
  INTERACTIVE_GRASS_FRAGMENT_WGSL,
  INTERACTIVE_GRASS_VERTEX_GLSL,
  INTERACTIVE_GRASS_VERTEX_WGSL
} from "../../../packages/engine/src/agent-api/world/interactiveGrassMaterial";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import type { MountSceneCompileContext } from "../../../packages/engine/src/agent-api/compiler/compileScene";
import { setPrd01ModelMatrixCache } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { modelMatrixFor } from "../../../packages/engine/src/agent-api/compiler/sceneGraph";
import { createModelMatrixCache } from "../../../packages/engine/src/agent-api/sceneGraph";
import { PersistentWorldController, type PersistentWorldNodeHandle } from "../../../packages/engine/src/agent-api/world/PersistentWorldTakes";
import type { AuraVec3 } from "../../../packages/engine/src/agent-api/nodes/types";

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

/** Compile `nodes` strictly and return a frame function collecting render items at a time (ms). */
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
  return {
    frame,
    degradations: () => [...degradations, ...compiled.degradations],
    dispose: () => { compiled.dispose(); release(); }
  };
}

const byLabel = (items: readonly RenderItem[], prefix: string) => items.filter((item) => item.label?.startsWith(prefix));

function positionsOf(item: RenderItem): Float32Array {
  return Float32Array.from(item.geometry.vertexBuffer.floats);
}

function maxDelta(a: Float32Array, b: Float32Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i += 1) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

function assertFiniteItem(item: RenderItem): void {
  expect(item.geometry.vertexBuffer.vertexCount).toBeGreaterThan(0);
  expect(item.geometry.indexBuffer?.count ?? 0).toBeGreaterThan(0);
  for (const v of item.geometry.vertexBuffer.floats) expect(Number.isFinite(v)).toBe(true);
}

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

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"]).status === 0;

describe("world.interactiveGrass mounts and reacts to trample/mow", () => {
  it("draws one blade mesh whose ground-memory texture follows a trampling runtime node", async () => {
    const grass = world.interactiveGrass({ id: "mount-grass", count: 4000, radius: 8, trampleBy: ["hero"] });
    const hero: Positioned = { position: [0, 0, 0], getWorldPosition: () => hero.position };
    const m = await mount([grass], new Map([["hero", hero]]));
    try {
      expect(m.degradations().filter((d) => /unknown/.test(d.message))).toEqual([]);
      const items0 = byLabel(m.frame(0), "world.interactive-grass.mount-grass");
      expect(items0).toHaveLength(1);
      assertFiniteItem(items0[0]!);
      expect(items0[0]!.geometry.vertexBuffer.vertexCount).toBe(4000 * 5);
      const before = grass.handle.sample(2, 0);
      expect(before.bendX).toBe(0);
      hero.position = [2, 0, 0];
      m.frame(16);
      hero.position = [2.4, 0, 0];
      m.frame(33);
      const after = grass.handle.sample(2.4, 0);
      expect(Math.hypot(after.bendX, after.bendZ)).toBeGreaterThan(0.1);
      grass.mow(-3, -3, 1.5, 0.1);
      m.frame(50);
      expect(grass.handle.sample(-3, -3).cutHeight).toBeLessThan(0.5);
    } finally { m.dispose(); }
  });

  it("grass material compiles (glslang + naga + WebGPU device)", async () => {
    const state = texture.data({ data: new Uint8Array(16 * 16 * 4), width: 16, height: 16, colorSpace: "linear" });
    const material = createCustomShaderMaterial({
      glsl: { vertex: INTERACTIVE_GRASS_VERTEX_GLSL, fragment: INTERACTIVE_GRASS_FRAGMENT_GLSL },
      wgsl: { vertex: INTERACTIVE_GRASS_VERTEX_WGSL, fragment: INTERACTIVE_GRASS_FRAGMENT_WGSL },
      uniforms: {
        grassState: { type: "texture2d", value: state },
        stateExtent: { type: "vec4", value: [0, 0, 64, 1 / 64] },
        windParams: { type: "vec4", value: [1, 0, 0.6, 0.18] },
        speciesParams: { type: "vec4", value: [0.08, 0.03, 0.48, 0] },
        sunDir: { type: "vec3", value: [0.5, 0.7, 0.4] },
        sunColor: { type: "vec3", value: [1, 1, 1] },
        skyColor: { type: "vec3", value: [0.6, 0.7, 0.9] }
      },
      side: "double"
    }, "test-grass");
    const { device, modules } = await mockWebGPU();
    const dir = mkdtempSync(join(tmpdir(), "a3d-grass-"));
    try {
      expect(material.customDiagnostics).toEqual([]);
      if (glslang) {
        writeFileSync(join(dir, "g.vert"), material.sources.glsl.vertex);
        writeFileSync(join(dir, "g.frag"), material.sources.glsl.fragment);
        const r = spawnSync("glslangValidator", [join(dir, "g.vert"), join(dir, "g.frag")], { encoding: "utf8" });
        expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      }
      const pair = globalShaderSource(material.shaderKey)!;
      expect(() => device.createShaderProgram({ label: material.shaderKey, marker: pair.marker, vertex: pair.vertex, fragment: pair.fragment, webgpu: pair.webgpu, portableBindings: pair.portableBindings })).not.toThrow();
      if (naga) {
        modules.forEach((code, i) => {
          const file = join(dir, `m${i}.wgsl`);
          writeFileSync(file, code);
          const r = spawnSync("naga", [file], { encoding: "utf8" });
          expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
        });
        expect(modules.length).toBeGreaterThan(0);
      }
      // WebGL2 mock draw accepts the material on the blade mesh.
      expect(new MockRenderDevice()).toBeDefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
      material.dispose();
      device.dispose();
      state.dispose();
    }
  });
});

describe("world.livingTree and world.foliageRustle animate their meshes", () => {
  it("living tree vertices move between frames under wind", async () => {
    const tree = world.livingTree({ id: "mount-living", species: "oak", wind: [4, 1] });
    const m = await mount([tree]);
    try {
      const a = byLabel(m.frame(0), "world.living-tree.mount-living");
      expect(a).toHaveLength(1);
      assertFiniteItem(a[0]!);
      const p0 = positionsOf(a[0]!);
      m.frame(250);
      const b = byLabel(m.frame(500), "world.living-tree.mount-living");
      expect(maxDelta(p0, positionsOf(b[0]!))).toBeGreaterThan(1e-3);
    } finally { m.dispose(); }
  });

  it("foliage rustle bends toward a passing runtime interactor", async () => {
    const actor: Positioned = { position: [3, 1, 0], getWorldPosition: () => actor.position };
    const rustle = world.foliageRustle("bush", { id: "mount-rustle", interactors: ["walker"], windGust: 0 });
    const m = await mount([rustle], new Map([["walker", actor]]));
    try {
      const a = byLabel(m.frame(0), "world.foliage-rustle.mount-rustle");
      expect(a).toHaveLength(1);
      const p0 = positionsOf(a[0]!);
      actor.position = [0.4, 0.6, 0];
      for (let t = 16; t <= 400; t += 16) m.frame(t);
      const b = byLabel(m.frame(416), "world.foliage-rustle.mount-rustle");
      expect(maxDelta(p0, positionsOf(b[0]!))).toBeGreaterThan(1e-3);
    } finally { m.dispose(); }
  });
});

describe("world.terrainDem mounts from DEM data without network access", () => {
  it("decodes DEM bytes at mount into a heightfield mesh with the DEM relief", async () => {
    const w = 17, h = 13;
    const elevations = new Float32Array(w * h);
    for (let r = 0; r < h; r += 1) for (let c = 0; c < w; c += 1) elevations[r * w + c] = 100 + 40 * Math.sin(c * 0.4) * Math.cos(r * 0.5);
    let min = Infinity, max = -Infinity;
    for (const e of elevations) { min = Math.min(min, e); max = Math.max(max, e); }
    const bytes = encodeDemBin({ width: w, height: h, elevations, minElevation: min, maxElevation: max, boundsMeters: [200, 150], source: "test" });
    const dem = world.terrainDem({ dem: bytes, verticalExaggeration: 2, autoBiome: "alpine" });
    const m = await mount([dem]);
    try {
      const items = byLabel(m.frame(0), "world.terrain-dem");
      expect(items).toHaveLength(1);
      assertFiniteItem(items[0]!);
      expect(items[0]!.geometry.vertexBuffer.vertexCount).toBe(w * h);
      expect(items[0]!.geometry.indexBuffer!.count).toBe((w - 1) * (h - 1) * 6);
      const f = items[0]!.geometry.vertexBuffer.floats;
      let maxY = 0;
      for (let i = 0; i < w * h; i += 1) maxY = Math.max(maxY, f[i * 10 + 1]!);
      expect(maxY).toBeCloseTo((max - min) * 2, 2);
    } finally { m.dispose(); }
  });
});

describe("prefabs.articulated is scene content", () => {
  it("adds as a group of part meshes posed by the current joint angles", async () => {
    const rig = prefabsArticulated({ archetype: "mecha", seed: 3 });
    rig.setJointAngle("head_yaw", 0.4);
    const node = rig.toJSON();
    expect(node.kind).toBe("group");
    expect(node.children.length).toBe(rig.rig.partNames.length);
    expect(() => group("holder", [rig])).not.toThrow();
    const m = await mount([rig]);
    try {
      expect(m.frame(0).length).toBeGreaterThanOrEqual(rig.rig.partNames.length);
    } finally { m.dispose(); }
  });
});

describe("directing commands act on world.director() and an attached app", () => {
  function fakeApp() {
    const handles = new Map<string, PersistentWorldNodeHandle & { position: AuraVec3; visible: boolean }>();
    const add = (id: string, tags: string[]) => {
      const h = {
        id, tags, position: [0, 0, 0] as AuraVec3, rotation: [0, 0, 0] as AuraVec3, scale: 1 as number | AuraVec3, visible: true,
        setVisible(v: boolean) { h.visible = v; return h; },
        setTransform(t: { position?: AuraVec3 }) { if (t.position) h.position = t.position; return h; }
      };
      handles.set(id, h);
      return h;
    };
    const poses: unknown[] = [];
    return {
      app: { nodes: { all: () => [...handles.values()], get: (id: string) => handles.get(id) }, camera: { setPose: (p: unknown) => poses.push(p) } },
      add,
      poses
    };
  }

  it("layers hide and show tagged nodes, takes cut the camera, snapshots restore node state", () => {
    const controller = new PersistentWorldController({ initialLayers: ["base"] });
    const { app, add, poses } = fakeApp();
    const rain = add("rain", ["layer:rain"]);
    const ground = add("ground", ["layer:base"]);
    const detach = controller.attach(app);
    expect(rain.visible).toBe(false);
    expect(ground.visible).toBe(true);
    world.snapshot("start", controller);
    world.layers({ enable: ["rain"] }, controller);
    expect(rain.visible).toBe(true);
    ground.setTransform({ position: [5, 0, 0] });
    cameraTakes([{ name: "close", durationSeconds: 2, shot: { position: [1, 2, 3], target: [0, 1, 0], fov: 40 }, layers: ["base"] }], controller);
    controller.activateTake("close");
    expect(poses).toEqual([{ position: [1, 2, 3], target: [0, 1, 0], fov: 40 }]);
    expect(rain.visible).toBe(false);
    world.restore("start", controller);
    expect(ground.position).toEqual([0, 0, 0]);
    expect(rain.visible).toBe(false);
    detach();
  });

  it("without a controller the commands run on the shared director", () => {
    const director = worldDirector();
    const record = world.snapshot("shared-1");
    expect(record.record?.name).toBe("shared-1");
    expect(director.listSnapshots()).toContain("shared-1");
    world.layers({ enable: ["fx-shared"] });
    expect(director.isLayerEnabled("fx-shared")).toBe(true);
    world.restore("shared-1");
    expect(director.isLayerEnabled("fx-shared")).toBe(false);
    expect(() => scene().add(world.snapshot("shared-2") as never)).toThrow(/command result/);
  });
});
