// lod.octahedralImpostor and world.forest mount through scene().add as distance LODs: the full mesh near the camera,
// octahedral impostor cards (paired GLSL/WGSL card material) far away, and nothing past the forest cull band.
import "@aura3d/engine";
import "../../../packages/engine/src/lanes/prd15";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileScene, updateCompiledScene } from "@aura3d/engine-runtime/contracts";
import type { RenderItem } from "@aura3d/rendering";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import type { AuraDegradation } from "../../../packages/engine/src/contracts/compiler";
import type { AuraGroupNode, AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { lod } from "../../../packages/engine/src/agent-api/nodes/lod";
import { world } from "../../../packages/engine/src/agent-api/world/index";
import type { MountSceneCompileContext } from "../../../packages/engine/src/agent-api/compiler/compileScene";
import { setPrd01ModelMatrixCache } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { modelMatrixFor } from "../../../packages/engine/src/agent-api/compiler/sceneGraph";
import { createModelMatrixCache } from "../../../packages/engine/src/agent-api/sceneGraph";
import { lodLevelVisible, lodMarkerOf } from "../../../packages/engine/src/agent-api/lodMarkers";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { OCTAHEDRAL_IMPOSTOR_CARD_SHADERS } from "../../../packages/engine/src/agent-api/world/octahedralImpostorMaterial";
import { generateBotanicalTreeProxyMesh, generateProceduralTree, octahedralEncode, sampleOctahedralTriplet, simplifyProceduralTreeForLod } from "../../../packages/rendering/src/world";
import { FOREST_LOD_CONTRIBUTOR, forestTreeBand, selectForestLodInstances } from "../../../packages/engine/src/agent-api/world/forestLod";
import { globalShaderSource } from "../../../packages/rendering/src";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";

const mountCtx = (degradations: AuraDegradation[]): MountSceneCompileContext => ({
  renderer: undefined,
  assets: undefined,
  quality: { tier: "high" } as MountSceneCompileContext["quality"],
  strict: true,
  flags: resolveQrFlags({ options: ["compiler"] }),
  degrade: (d) => degradations.push({ ...d, frame: 0 }),
  canvas: { width: 800, height: 600 } as unknown as HTMLCanvasElement,
  environmentLighting: () => ({ color: [0, 0, 0], intensity: 0 }) as never,
  collectedLights: [],
  runtimeWarnings: new Set<string>()
});

async function compiledRenderItems(nodes: readonly Parameters<ReturnType<typeof scene>["add"]>[0][], camera?: { position: [number, number, number]; target: [number, number, number] }): Promise<{ items: RenderItem[]; degradations: AuraDegradation[] }> {
  const builder = scene();
  for (const node of nodes) builder.add(node);
  if (camera) builder.camera({ mode: "perspective", position: camera.position, target: camera.target });
  const snapshot = builder.toJSON();
  const degradations: AuraDegradation[] = [];
  const ctx = mountCtx(degradations);
  const owner = {};
  const release = setPrd01ModelMatrixCache(createModelMatrixCache(modelMatrixFor(ctx.flags)), owner);
  const compiled = await compileScene(snapshot, { ...ctx, runtimeOwner: owner } as MountSceneCompileContext);
  try {
    const source = updateCompiledScene(compiled, snapshot, undefined as never, 0) as { collectRenderItems?: () => Iterable<RenderItem>; renderItems?: RenderItem[] };
    const items = source.collectRenderItems ? [...source.collectRenderItems()] : (source.renderItems ?? []);
    return { items, degradations: [...degradations, ...compiled.degradations] };
  } finally {
    compiled.dispose();
    release();
  }
}

/** What `scene().add` mounts for a world builder; `toJSON()` is its descriptor. */
const drawnGroup = (builder: unknown) => toSceneNode(builder as never) as AuraGroupNode;

function leaves(node: AuraSceneNode): AuraSceneNode[] {
  return node.kind === "group" ? node.children.flatMap(leaves) : [node];
}

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;
const nagaAvailable = spawnSync("naga", ["--version"]).status === 0;

async function mockWebGPUDevice(): Promise<WebGPUDevice> {
  const native = {
    queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
    createBuffer: ({ size }: { readonly size: number }) => ({ size, destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createSampler: () => ({}),
    createShaderModule: (descriptor: { readonly code: string }) => ({ descriptor }),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, end() {} }), finish: () => ({}) }),
    destroy() {}
  };
  return WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike }, device: native as unknown as WebGPUDeviceLike });
}

describe("lod.octahedralImpostor mounts as a mesh -> impostor-card LOD", () => {
  it("lowers to a two-level LOD group that compiles in strict mode", async () => {
    const impostor = lod.octahedralImpostor("oak", { id: "imp-oak", views: 64, tileResolution: 24, position: [3, 0, -2] });
    const node = drawnGroup(impostor);
    expect(node).toMatchObject({ kind: "group", name: "imp-oak", position: [3, 0, -2] });
    const parts = leaves(node);
    expect(parts.map((part) => (part as { name?: string }).name)).toEqual(["imp-oak-mesh", "imp-oak-card"]);
    expect(parts.map((part) => lodMarkerOf(part)?.levelIndex)).toEqual([0, 1]);
    const card = parts[1] as Extract<AuraSceneNode, { kind: "primitive" }>;
    expect(card.material?.kind).toBe("custom");
    expect(card.material?.custom?.wgsl?.fragment).toContain("@fragment");

    const { items, degradations } = await compiledRenderItems([impostor]);
    expect(degradations.filter((d) => /unknown to the compiler/.test(d.message))).toEqual([]);
    expect(items.length).toBeGreaterThanOrEqual(1);
  });

  it("switches level with camera distance at lodDistance", () => {
    const impostor = lod.octahedralImpostor("pine", { id: "imp-pine", views: 64, tileResolution: 16, lodDistance: 30, lodHysteresis: 0 });
    const [mesh, card] = leaves(drawnGroup(impostor));
    const scope = {};
    expect(lodLevelVisible(mesh, [0, 2, 10], { scope })).toBe(true);
    expect(lodLevelVisible(card, [0, 2, 10], { scope })).toBe(false);
    expect(lodLevelVisible(mesh, [0, 2, 80], { scope })).toBe(false);
    expect(lodLevelVisible(card, [0, 2, 80], { scope })).toBe(true);
  });

  it("uses the latest bake and throws an actionable error without one", () => {
    const blank = lod.octahedralImpostor({ id: "no-mesh" }, { views: 64, tileResolution: 8 });
    expect(blank.handle.atlas).toBeNull();
    expect(() => scene().add(blank)).toThrow(/handle\.bake\(mesh\)/);
    const baked = blank.handle.bake(generateBotanicalTreeProxyMesh("birch", 3));
    expect(blank.handle.atlas).toBe(baked);
    const card = leaves(drawnGroup(blank))[1] as Extract<AuraSceneNode, { kind: "primitive" }>;
    expect(card.material?.custom?.uniforms?.u_impBounds).toMatchObject({ value: [...baked.center, baked.boundingRadius] });
  });

  it("the card shader's octahedral encode matches the baker's triplet selection", () => {
    // Mirror of the GLSL/WGSL encode + triplet: the shaders implement this exact arithmetic.
    for (const dir of [[0, 1, 0], [1, 0.2, 0], [-0.3, 0.5, 0.8], [0.6, 0.05, -0.7]] as const) {
      const uv = octahedralEncode(dir);
      const tri = sampleOctahedralTriplet(dir, 8);
      const maxCell = 7;
      const gx = Math.min(Math.max(uv[0] * maxCell, 0), maxCell);
      const gy = Math.min(Math.max(uv[1] * maxCell, 0), maxCell);
      const c0 = [Math.min(Math.floor(gx), maxCell - 1), Math.min(Math.floor(gy), maxCell - 1)];
      const fx = gx - c0[0]!;
      const fy = gy - c0[1]!;
      expect(tri.cell0).toEqual(c0);
      const w = fx >= fy ? [1 - fx, fx - fy, fy] : [1 - fy, fy - fx, fx];
      tri.weights.forEach((value, i) => expect(value).toBeCloseTo(w[i]!, 6));
    }
    expect(OCTAHEDRAL_IMPOSTOR_CARD_SHADERS.glsl.fragment).toContain("f.x >= f.y");
  });

  it("the card material bakes through the engine prelude, passes glslangValidator, naga and the WebGPU device", async () => {
    const impostor = lod.octahedralImpostor("oak", { views: 64, tileResolution: 8 });
    const card = leaves(drawnGroup(impostor))[1] as Extract<AuraSceneNode, { kind: "primitive" }>;
    const mat = createCustomShaderMaterial(card.material!.custom!, "impostor-card-test");
    const device = await mockWebGPUDevice();
    const dir = mkdtempSync(join(tmpdir(), "a3d-impostor-"));
    try {
      expect((mat as unknown as { customDiagnostics: readonly string[] }).customDiagnostics).toEqual([]);
      const pair = globalShaderSource(mat.shaderKey)!;
      expect(pair.vertex.startsWith("#version 300 es")).toBe(true);
      if (glslangAvailable) {
        writeFileSync(join(dir, "c.vert"), pair.vertex);
        writeFileSync(join(dir, "c.frag"), pair.fragment);
        const res = spawnSync("glslangValidator", [join(dir, "c.vert"), join(dir, "c.frag")], { encoding: "utf8" });
        expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
      }
      expect(() => device.createShaderProgram({
        label: mat.shaderKey, marker: pair.marker, vertex: pair.vertex, fragment: pair.fragment, webgpu: pair.webgpu, portableBindings: pair.portableBindings
      })).not.toThrow();
      if (nagaAvailable) {
        const bindings = (pair.portableBindings ?? []).filter((b) => !("texture" in b) || true);
        // Standalone naga validation: replace the bindings marker with an explicit uniform block + texture bindings.
        const numeric = bindings.filter((b) => b.kind !== "texture2d");
        const wgslType = (kind: string): string => ({ float: "f32", vec2: "vec2<f32>", vec3: "vec3<f32>", vec4: "vec4<f32>", mat4: "mat4x4<f32>", mat3: "mat3x3<f32>", i32: "i32", u32: "u32", bool: "u32" } as Record<string, string>)[kind] ?? "f32";
        const block = `struct AuraU {\n${numeric.map((b) => `  ${b.name}: ${wgslType(b.kind)},`).join("\n")}\n};\n@group(0) @binding(0) var<uniform> aura: AuraU;\n` +
          `@group(1) @binding(0) var u_impAlbedoTexture: texture_2d<f32>;\n@group(1) @binding(1) var u_impAlbedoSampler: sampler;\n` +
          `@group(1) @binding(2) var u_impNormalDepthTexture: texture_2d<f32>;\n@group(1) @binding(3) var u_impNormalDepthSampler: sampler;\n`;
        for (const [stage, code] of [["vert", OCTAHEDRAL_IMPOSTOR_CARD_SHADERS.wgsl.vertex], ["frag", OCTAHEDRAL_IMPOSTOR_CARD_SHADERS.wgsl.fragment]] as const) {
          const file = join(dir, `c.${stage}.wgsl`);
          writeFileSync(file, code.replace("/* @aura3d-bindings */", block));
          const res = spawnSync("naga", [file], { encoding: "utf8" });
          expect(res.status, `${stage}: ${res.stdout}${res.stderr}`).toBe(0);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      mat.dispose();
      device.dispose();
    }
  });
});

describe("world.forest switches every tree between hero, simplified and impostor bands", () => {
  type Prim = Extract<AuraSceneNode, { kind: "primitive" }>;

  /** Render items of the lowered forest as the compiler would emit them (cell group offset folded into modelMatrix). */
  function bandItems(node: AuraSceneNode): RenderItem[] {
    const items: RenderItem[] = [];
    const walk = (n: AuraSceneNode, offset: [number, number, number]): void => {
      const p = (n as { position?: [number, number, number] }).position ?? [0, 0, 0];
      const at: [number, number, number] = [offset[0] + p[0], offset[1] + p[1], offset[2] + p[2]];
      if (n.kind === "group") { n.children.forEach((child) => walk(child, at)); return; }
      const prim = n as Prim & { userData?: unknown };
      const transforms = new Float32Array((prim.instances?.length ?? 0) * 16);
      (prim.instances ?? []).forEach((t, i) => {
        const s = typeof t.scale === "number" ? t.scale : 1;
        transforms.set([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, t.position![0], t.position![1], t.position![2], 1], i * 16);
      });
      items.push({ geometry: { vertexBuffer: { vertexCount: 1 } } as never, label: prim.name, userData: prim.userData, instanceTransforms: transforms,
        modelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, at[0], at[1], at[2], 1]) } as RenderItem);
    };
    walk(node, [0, 0, 0]);
    return items;
  }
  const drawn = (items: readonly RenderItem[], re: RegExp) => items.filter((i) => re.test(i.label ?? "")).reduce((sum, i) => sum + i.instanceTransforms!.length / 16, 0);

  it("selects each tree's band from its own distance, exactly matching classifyLod", () => {
    const forest = world.forest({ id: "lod-forest", count: 600, seed: 5, bounds: { min: [-150, -150], max: [150, 150] } });
    const node = drawnGroup(forest);
    const { count } = forest.placement;
    const items = bandItems(node);
    expect(drawn(items, /-bark-lod0-/)).toBe(count);
    expect(drawn(items, /-impostor-/)).toBe(count);
    for (const part of leaves(node)) {
      if (/-lod0-/.test((part as Prim).name ?? "")) expect((part as Prim).castShadow).toBe(true);
      if (/-lod1-|-impostor-/.test((part as Prim).name ?? "")) expect((part as Prim).castShadow).toBe(false);
    }
    const bands = forest.handle.classifyLod([0, 0]);
    const selected = selectForestLodInstances(items, [0, 0, 0], 1, "t1");
    expect(drawn(selected, /-bark-lod0-/)).toBe(bands.counts.lod0);
    expect(drawn(selected, /-bark-lod1-/)).toBe(bands.counts.lod1);
    expect(drawn(selected, /-impostor-/)).toBe(bands.counts.impostor);
    // From far outside only impostor cards (or nothing past cull) draw, again per tree.
    const away = forest.placement.lodDistances.lod1 + 400;
    const far = selectForestLodInstances(items, [away, 0, 0], 1, "t2");
    const farBands = forest.handle.classifyLod([away, 0]);
    expect(drawn(far, /-bark-/)).toBe(0);
    expect(drawn(far, /-impostor-/)).toBe(farBands.counts.impostor);
    const beyond = Math.max(forest.placement.lodDistances.cull, forest.placement.lodDistances.impostor) + 1000;
    expect(selectForestLodInstances(items, [beyond, 0, 0], 1, "t3").filter((i) => /lod-forest/.test(i.label ?? ""))).toHaveLength(0);
  });

  it("applies per-tree hysteresis at band boundaries", () => {
    expect(forestTreeBand(40.5, -1, [40, 120, 600], 1)).toBe(1);
    expect(forestTreeBand(40.5, 0, [40, 120, 600], 1)).toBe(0);
    expect(forestTreeBand(41.5, 0, [40, 120, 600], 1)).toBe(1);
    expect(forestTreeBand(39.5, 1, [40, 120, 600], 1)).toBe(1);
    expect(forestTreeBand(700, 2, [40, 120, 600], 1)).toBe(3);
  });

  it("draws a simplified mesh in the lod1 band (fewer triangles than the hero mesh, same bounds)", () => {
    const tree = generateProceduralTree({ species: "oak", seed: 7 });
    const simple = simplifyProceduralTreeForLod(tree);
    expect(simple.trunk.triangleCount).toBeLessThan(tree.trunk.triangleCount * 0.7);
    expect(simple.leaves.triangleCount).toBeLessThan(tree.leaves.triangleCount * 0.5);
    expect(simple.trunk.triangleCount).toBeGreaterThan(0);
    expect(simple.leaves.triangleCount).toBeGreaterThan(0);
    for (const v of simple.trunk.positions) expect(Number.isFinite(v)).toBe(true);
    const forest = world.forest({ id: "lod1-forest", count: 40, seed: 2, species: "oak", bounds: { min: [-20, -20], max: [20, 20] } });
    const parts = leaves(drawnGroup(forest)) as (Prim & { geometry?: { positions: ArrayLike<number> } })[];
    const vertexCount = (re: RegExp) => {
      const part = parts.find((p) => re.test(p.name ?? ""))!;
      const g = part.geometry as unknown as { positions: ArrayLike<number> | readonly unknown[] };
      return Array.isArray(g.positions) && Array.isArray(g.positions[0]) ? g.positions.length : g.positions.length / 3;
    };
    expect(vertexCount(/-bark-lod1-/)).toBeLessThan(vertexCount(/-bark-lod0-/));
    expect(vertexCount(/-leaves-lod1-/)).toBeLessThan(vertexCount(/-leaves-lod0-/));
  });

  it("measures LOD distance from the forest's world placement", () => {
    const forest = world.forest({ id: "moved-forest", count: 80, seed: 9, species: "oak", bounds: { min: [-20, -20], max: [20, 20] } }).position(500, 0, 0);
    const node = drawnGroup(forest);
    expect(node).toMatchObject({ kind: "group", position: [500, 0, 0] });
    const items = bandItems(node);
    expect(drawn(selectForestLodInstances(items, [500, 2, 0], 1, "m1"), /-bark-lod0-/)).toBeGreaterThan(0);
    expect(drawn(selectForestLodInstances(items, [0, 2, 0], 1, "m2"), /-bark-lod0-/)).toBe(0);
  });

  it("compiles in strict mode and tags every band item for the per-tree selector", async () => {
    const forest = world.forest({ id: "compile-forest", count: 120, seed: 3, species: ["oak", "pine"], bounds: { min: [-40, -40], max: [40, 40] } });
    const { items, degradations } = await compiledRenderItems([forest], { position: [0, 3, 0], target: [10, 2, 10] });
    expect(degradations.filter((d) => /unknown to the compiler/.test(d.message))).toEqual([]);
    const tagged = items.filter((item) => (item.userData as { aura3dForestLod?: unknown } | undefined)?.aura3dForestLod);
    expect(tagged.some((item) => /bark/.test(item.label ?? ""))).toBe(true);
    expect(tagged.some((item) => /impostor/.test(item.label ?? ""))).toBe(true);
    const near = selectForestLodInstances(items, [0, 3, 0], 1, "c1");
    expect(near.some((item) => /bark/.test(item.label ?? ""))).toBe(true);
    const far = selectForestLodInstances(items, [0, 20, 400], 1, "c2");
    expect(far.some((item) => /impostor/.test(item.label ?? ""))).toBe(true);
    expect(far.some((item) => /bark/.test(item.label ?? ""))).toBe(false);
    expect(FOREST_LOD_CONTRIBUTOR.phases).toEqual(["collect"]);
  });
});
