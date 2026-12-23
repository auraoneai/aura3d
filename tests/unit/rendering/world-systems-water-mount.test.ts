// world.waterfallVolumetric and world.underwater mount through scene().add as ordinary scene nodes (custom-geometry and
// instanced draws with paired GLSL/WGSL materials, plus a world.water body for underwater). Every new material is baked
// through the custom-material adapter, compiled with glslangValidator, validated with naga, and built on the WebGPU
// device's program path with a recording native device.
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
import type { AuraGroupNode, AuraMaterialSpec, AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { world } from "../../../packages/engine/src/agent-api/world/index";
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

/** What `scene().add` mounts for a world builder; `toJSON()` is its descriptor. */
const drawnGroup = (builder: unknown) => toSceneNode(builder as never) as AuraGroupNode;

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
    return { items, degradations: [...degradations, ...compiled.degradations] };
  } finally {
    compiled.dispose();
    release();
  }
}

function customLeaves(node: AuraSceneNode): { name: string; material: AuraMaterialSpec }[] {
  if (node.kind === "group") return node.children.flatMap(customLeaves);
  const material = (node as { material?: AuraMaterialSpec }).material;
  return material?.kind === "custom" ? [{ name: (node as { name?: string }).name ?? "?", material }] : [];
}

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"]).status === 0;

const modules: string[] = [];
function createMockWebGPUDevice(): Promise<WebGPUDevice> {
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
    createCommandEncoder: () => ({
      beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, end() {} }),
      finish: () => ({})
    }),
    destroy() {}
  };
  return WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike }, device: native as unknown as WebGPUDeviceLike });
}

async function validateMaterials(group: AuraGroupNode, expected: readonly string[]): Promise<void> {
  const leaves = customLeaves(group);
  for (const suffix of expected) expect(leaves.some((leaf) => leaf.name.endsWith(suffix)), suffix).toBe(true);
  const device = await createMockWebGPUDevice();
  const dir = mkdtempSync(join(tmpdir(), "a3d-world-water-"));
  try {
    for (const { name, material: spec } of leaves) {
      const material = createCustomShaderMaterial(spec.custom!, `test-${name}`);
      try {
        expect(material.customDiagnostics, name).toEqual([]);
        const { vertex, fragment } = material.sources.glsl;
        expect(vertex.startsWith("#version 300 es")).toBe(true);
        if (glslang) {
          writeFileSync(join(dir, "p.vert"), vertex);
          writeFileSync(join(dir, "p.frag"), fragment);
          const r = spawnSync("glslangValidator", [join(dir, "p.vert"), join(dir, "p.frag")], { encoding: "utf8" });
          expect(r.status, `${name}: ${r.stdout}${r.stderr}`).toBe(0);
        }
        const pair = globalShaderSource(material.shaderKey)!;
        expect(pair.webgpu?.vertex, name).toContain("vs_main");
        modules.length = 0;
        expect(() => device.createShaderProgram({ label: material.shaderKey, marker: pair.marker, vertex: pair.vertex, fragment: pair.fragment, webgpu: pair.webgpu, portableBindings: pair.portableBindings }), name).not.toThrow();
        expect(modules.length, name).toBeGreaterThan(0);
        if (naga) {
          for (const [index, code] of modules.entries()) {
            expect(code, name).not.toContain("@aura3d-bindings");
            const file = join(dir, `m${index}.wgsl`);
            writeFileSync(file, code);
            const r = spawnSync("naga", [file], { encoding: "utf8" });
            expect(r.status, `${name} module ${index}: ${r.stdout}${r.stderr}\n${code}`).toBe(0);
          }
        }
      } finally {
        material.dispose();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    device.dispose();
  }
}

describe("world.waterfallVolumetric mounts through scene().add", () => {
  it("lowers to a raymarched volume, plunge-pool foam and spray particles that compile in strict mode", async () => {
    const fall = world.waterfallVolumetric({ id: "verify-fall", width: 6, height: 12, depth: 2.5 }).position(0, 0, -8);
    const node = drawnGroup(fall);
    expect(node).toMatchObject({ kind: "group", name: "verify-fall", position: [0, 0, -8] });
    expect(node.children.map((child) => (child as { name?: string }).name)).toEqual(["verify-fall-volume", "verify-fall-foam", "verify-fall-spray"]);
    const spray = node.children[2] as { instances?: readonly unknown[] };
    expect(spray.instances!.length).toBeGreaterThan(100);
    const volume = customLeaves(node)[0]!.material.custom!;
    expect(volume.transparent).toBe(true);
    expect(volume.depthWrite).toBe(false);
    // Crossed sine products gave the curtain a fixed lattice (6.5.0): the falling strands are noise on both backends.
    for (const source of [volume.glsl!.fragment!, volume.wgsl!.fragment!]) {
      const density = source.slice(source.indexOf("a3dWfStrands"), source.indexOf("scatterParams.x"));
      expect(density).toContain("a3dWfNoise(");
      expect(density).not.toMatch(/\bsin\(/);
    }

    const { items, degradations } = await compiledRenderItems([fall]);
    expect(degradations.filter((d) => /unknown to the compiler/.test(d.message))).toEqual([]);
    expect(items.length).toBeGreaterThanOrEqual(3);
    await validateMaterials(node, ["-volume", "-foam", "-spray"]);
  });

  it("drops the spray layer when volumetricMist and backlitSpray are both off", () => {
    const node = drawnGroup(world.waterfallVolumetric({ volumetricMist: false, backlitSpray: false }));
    expect(node.children).toHaveLength(2);
  });
});

describe("world.underwater mounts through scene().add", () => {
  it("lowers to a world.water ocean body, seabed, kelp, bubbles, plankton, fish and mantas", async () => {
    const biome = world.underwater({ id: "verify-reef", waterHeight: 0, kelp: 24, bubbles: 40, plankton: 60, marineLife: { fishBoids: 20, manta: 2 }, seed: 7 });
    const node = drawnGroup(biome);
    expect(node.kind).toBe("group");
    const water = node.children.find((child) => child.kind === ("water" as never)) as unknown as { options: { underwater?: boolean; height?: number; kind: string } };
    expect(water).toBeDefined();
    expect(water.options).toMatchObject({ kind: "ocean", underwater: true, height: 0 });
    const names = node.children.map((child) => (child as { name?: string }).name);
    expect(names).toEqual(["verify-reef-water", "verify-reef-seabed", "verify-reef-kelp", "verify-reef-bubbles", "verify-reef-plankton", "verify-reef-fish", "verify-reef-mantas"]);
    const kelp = node.children[2] as { instances?: readonly unknown[] };
    expect(kelp.instances).toHaveLength(24);

    const { items, degradations } = await compiledRenderItems([biome]);
    expect(degradations.filter((d) => /unknown to the compiler/.test(d.message))).toEqual([]);
    // Seabed + five instanced layers draw as render items; the water body draws through WaterRuntime's passes.
    expect(items.length).toBeGreaterThanOrEqual(6);
    await validateMaterials(node, ["-seabed", "-kelp", "-bubbles", "-plankton", "-fish", "-mantas"]);
  });
});
