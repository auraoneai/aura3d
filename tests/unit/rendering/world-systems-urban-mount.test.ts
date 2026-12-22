// world.city and world.osmCity mount through scene().add as ordinary custom-geometry / instanced meshes and compile in
// strict mode; the parallax-interior facade material builds on both backends (GLSL via glslangValidator, WGSL via naga
// and the host-side WebGPUDevice program path).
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
import type { AuraGroupNode, AuraPrimitiveNode, AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { world } from "../../../packages/engine/src/agent-api/world/index";
import { encodeOsmCityBinary, triangulateUrbanFootprint, type OsmCityDataset } from "../../../packages/engine/src/agent-api/world/urbanSystems";
import type { MountSceneCompileContext } from "../../../packages/engine/src/agent-api/compiler/compileScene";
import { setPrd01ModelMatrixCache } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { modelMatrixFor } from "../../../packages/engine/src/agent-api/compiler/sceneGraph";
import { createModelMatrixCache } from "../../../packages/engine/src/agent-api/sceneGraph";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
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

async function compiledRenderItems(nodes: readonly Parameters<ReturnType<typeof scene>["add"]>[0][]): Promise<{ items: RenderItem[]; degradations: AuraDegradation[] }> {
  const builder = scene();
  for (const node of nodes) builder.add(node);
  const snapshot = builder.toJSON();
  const degradations: AuraDegradation[] = [];
  const ctx = mountCtx(degradations);
  const owner = {};
  const release = setPrd01ModelMatrixCache(createModelMatrixCache(modelMatrixFor(ctx.flags)), owner);
  const compiled = await compileScene(snapshot, { ...ctx, runtimeOwner: owner } as MountSceneCompileContext);
  try {
    const source = updateCompiledScene(compiled, snapshot, undefined as never, 0) as { collectRenderItems?: () => Iterable<RenderItem>; renderItems?: RenderItem[] };
    const items = source.collectRenderItems ? [...source.collectRenderItems()] : (source.renderItems ?? []);
    assertFiniteItems(items);
    return { items, degradations: [...degradations, ...compiled.degradations] };
  } finally {
    compiled.dispose();
    release();
  }
}

/** What `scene().add` mounts for a world builder; `toJSON()` is its descriptor. */
const drawnGroup = (builder: unknown) => toSceneNode(builder as never) as AuraGroupNode;
const primitivesOf = (node: AuraGroupNode): AuraPrimitiveNode[] =>
  node.children.filter((child): child is AuraPrimitiveNode => child.kind === "primitive");
const byName = (node: AuraGroupNode, suffix: string): AuraPrimitiveNode | undefined =>
  primitivesOf(node).find((part) => part.name?.endsWith(suffix));
const triangles = (part: AuraPrimitiveNode | undefined): number => ((part?.geometry?.indices as ArrayLike<number> | undefined)?.length ?? 0) / 3;

function assertFiniteItems(items: readonly RenderItem[]): void {
  for (const item of items) {
    expect(item.geometry.vertexBuffer.vertexCount).toBeGreaterThan(0);
    for (const v of item.modelMatrix ?? []) expect(Number.isFinite(v)).toBe(true);
  }
}

/** Every triangle's winding agrees with its authored vertex normal (front faces point outward / up). */
function assertWindingMatchesNormals(part: AuraPrimitiveNode): void {
  const p = part.geometry!.positions as Float32Array;
  const n = part.geometry!.normals as Float32Array;
  const idx = part.geometry!.indices as Uint32Array;
  for (const v of p) expect(Number.isFinite(v)).toBe(true);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
    const ux = p[b * 3]! - p[a * 3]!, uy = p[b * 3 + 1]! - p[a * 3 + 1]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[a * 3]!, vy = p[c * 3 + 1]! - p[a * 3 + 1]!, vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const len = Math.hypot(cx, cy, cz);
    if (len < 1e-9) continue;
    expect((cx * n[a * 3]! + cy * n[a * 3 + 1]! + cz * n[a * 3 + 2]!) / len).toBeGreaterThan(0.5);
  }
}

const L_SHAPE: readonly (readonly [number, number])[] = [[0, 0], [12, 0], [12, 4], [4, 4], [4, 10], [0, 10]];

function sampleDataset(): OsmCityDataset {
  return {
    buildings: [
      { id: 1, footprint: L_SHAPE, height: 18, archetype: "office" },
      { id: 2, footprint: [[20, 0], [28, 0], [28, 8], [20, 8]], height: 9, pitchedRoof: true, archetype: "residential", interiors: false },
      { id: 3, footprint: [[0, 20], [6, 20], [6, 26], [0, 26]], height: 30, baseElevation: 2, archetype: "tower", landmark: true }
    ],
    trees: [
      { x: 16, z: 14, height: 7, species: "oak" },
      { x: 18, z: 18, height: 9, species: "pine" },
      { x: 10, z: 16, height: 6 }
    ]
  };
}

describe("world.city mounts through scene().add", () => {
  it("lowers to ground, roads, sidewalks, facades, roofs, bridges and highway meshes that compile in strict mode", async () => {
    const city = world.city({ id: "mount-city", seed: 4, size: 120 });
    const node = drawnGroup(city);
    expect(node).toMatchObject({ kind: "group", name: "mount-city" });
    const names = primitivesOf(node).map((part) => part.name!.replace("mount-city-", ""));
    for (const part of ["ground", "roads", "sidewalks", "facades", "roofs", "bridges", "highway-road"]) expect(names).toContain(part);
    expect(names.length).toBeLessThanOrEqual(10);
    expect(byName(node, "-facades")!.material).toBe(city.handle.interiorMaterial);
    expect(triangles(byName(node, "-facades"))).toBe(city.layout.lots.length * 4 * 2);
    for (const part of primitivesOf(node).filter((p) => !p.name!.includes("highway"))) assertWindingMatchesNormals(part);
    expect(drawnGroup(city).children[0]).toBe(node.children[0]);

    const { items, degradations } = await compiledRenderItems([city]);
    expect(degradations.filter((d) => /unknown to the compiler/.test(d.message))).toEqual([]);
    expect(items.length).toBeGreaterThanOrEqual(names.length);
  });

  it("is deterministic per seed and uses tinted PBR facades when interiors are off", () => {
    const a = drawnGroup(world.city({ seed: 9, size: 100 }));
    const b = drawnGroup(world.city({ seed: 9, size: 100 }));
    expect(Array.from(byName(a, "-facades")!.geometry!.positions as Float32Array)).toEqual(Array.from(byName(b, "-facades")!.geometry!.positions as Float32Array));
    const plain = drawnGroup(world.city({ seed: 9, size: 100, interiors: false }).position(10, 0, 0));
    expect(plain.position).toEqual([10, 0, 0]);
    expect(byName(plain, "-facades")!.material?.kind).not.toBe("custom");
  });
});

describe("world.osmCity mounts through scene().add", () => {
  it("extrudes decoded footprints (concave L included), hipped roofs and instanced street trees", async () => {
    const city = world.osmCity(encodeOsmCityBinary(sampleDataset()), { id: "mount-osm" });
    const node = drawnGroup(city);
    // L footprint: 6 walls (12 tris) + 4 roof tris; tower: 4 walls (8) + 2 roof; residential hip roof: 4 walls (8) + 4 roof.
    expect(triangles(byName(node, "-facades"))).toBe(12 + 8);
    expect(triangles(byName(node, "-walls"))).toBe(8);
    expect(triangles(byName(node, "-roofs"))).toBe(4 + 2 + 4);
    for (const part of primitivesOf(node).filter((p) => p.geometry?.normals)) assertWindingMatchesNormals(part);
    const trunks = node.children.find((child) => (child as { name?: string }).name === "mount-osm-tree-trunks") as AuraPrimitiveNode;
    expect(trunks.instances).toHaveLength(3);

    const { items, degradations } = await compiledRenderItems([city]);
    expect(degradations.filter((d) => /unknown to the compiler/.test(d.message))).toEqual([]);
    expect(items.length).toBeGreaterThanOrEqual(5);
  });

  it("ear-clips the concave L footprint into triangles inside the polygon", () => {
    const tris = triangulateUrbanFootprint(L_SHAPE);
    expect(tris.length / 3).toBe(L_SHAPE.length - 2);
    let area = 0;
    for (let t = 0; t < tris.length; t += 3) {
      const [a, b, c] = [L_SHAPE[tris[t]!]!, L_SHAPE[tris[t + 1]!]!, L_SHAPE[tris[t + 2]!]!];
      area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    }
    expect(area).toBeCloseTo(12 * 4 + 4 * 6, 6);
  });

  it("refuses to mount a URL city before mountBinary and mounts it afterwards (no fetch at render)", () => {
    const city = world.osmCity("https://example.invalid/city.aosm", { trees: false });
    expect(() => scene().add(city)).toThrow(/mountBinary\(bytes\)/);
    city.handle.mountBinary(encodeOsmCityBinary(sampleDataset()));
    const s = scene().add(city);
    const mounted = s.toJSON().nodes[0] as AuraGroupNode;
    expect(mounted.children.some((child: AuraSceneNode) => (child as { name?: string }).name?.includes("tree"))).toBe(false);
    expect(triangles(byName(mounted, "-roofs"))).toBe(10);
  });
});

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;
const nagaAvailable = spawnSync("naga", ["--version"]).status === 0;

describe("parallax interior facade material builds on both backends", () => {
  it("compiles GLSL (glslangValidator), validates WGSL (naga) and builds on the WebGPU device", async () => {
    const spec = world.city({ seed: 4, size: 80 }).handle.interiorMaterial!;
    const mat = createCustomShaderMaterial(spec.custom!, "urban-facade-verify");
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
    const dir = mkdtempSync(join(tmpdir(), "a3d-urban-"));
    try {
      expect(mat.customDiagnostics).toEqual([]);
      const pair = globalShaderSource(mat.shaderKey)!;
      expect(pair.webgpu?.vertex).toBeDefined();
      expect(() => device.createShaderProgram({ label: mat.shaderKey, marker: pair.marker, vertex: pair.vertex, fragment: pair.fragment, webgpu: pair.webgpu, portableBindings: pair.portableBindings })).not.toThrow();
      if (glslangAvailable) {
        writeFileSync(join(dir, "f.vert"), mat.sources.glsl.vertex);
        writeFileSync(join(dir, "f.frag"), mat.sources.glsl.fragment);
        const r = spawnSync("glslangValidator", [join(dir, "f.vert"), join(dir, "f.frag")], { encoding: "utf8" });
        expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      }
      expect(modules.length).toBeGreaterThanOrEqual(1);
      if (nagaAvailable) {
        modules.forEach((code, i) => {
          const file = join(dir, `m${i}.wgsl`);
          writeFileSync(file, code);
          const r = spawnSync("naga", [file], { encoding: "utf8" });
          expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      mat.dispose();
      device.dispose();
    }
  });
});
