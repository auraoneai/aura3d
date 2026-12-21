/**
 * shadows.rayTraced, third pass: nothing falls back. Points, sprites and lines trace as sun-facing quads of their
 * on-screen size; vertex-colour alpha, billboard masks and environment-mapped base-colour UVs cut alpha-tested
 * shadows; the alpha atlas grows its cell count to the device limit and is filled on the GPU (no CPU pixels needed).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { ScreenSpaceLineMaterial } from "../../../packages/rendering/src/ScreenSpaceLineMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { releaseSunShadowScene, sunShadowSceneFor, traceSunShadowScene, type TraceView } from "../../../packages/rendering/src/shadows/RayTracedSunShadows";
import { atlasCapacity, atlasLayout, decodeNormal, encodeNormal, environmentUv, packAlphaAtlas, traceSurfaceMaterial } from "../../../packages/rendering/src/shadows/RayTracedAlpha";
import { buildPrimitiveMesh, primitiveKindOf, sunBasis, worldPerPixel } from "../../../packages/rendering/src/shadows/RayTracedPrimitives";
import { RT_ALPHA_ATLAS_SHADER_SOURCES, gpuAlphaAtlas } from "../../../packages/rendering/src/shadows/RayTracedAtlas";
import { CONTACT_TRACE_SHADER_SOURCES } from "../../../packages/rendering/src/passes/ContactTraceShader";

const UP: [number, number, number] = [0, 1, 0];

/** Camera at (0, 10, 0) looking down -y (view z = world y - 10), 90 degree vertical fov, 100 px tall target. */
const VIEW: TraceView = {
  viewMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, -10, 1].map((v, i) => [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, -10, 1][i]!),
  orthographic: false, halfHeight: 1, viewportHeight: 100
};

function translation(x: number, y: number, z: number): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
}

function traceDown(scene: ReturnType<typeof sunShadowSceneFor>, x: number, z: number, frame = 0): boolean {
  return traceSunShadowScene(scene.packed, [x, -1, z], [0, 1, 0], 100, frame);
}

describe("points, sprites and lines are traced", () => {
  it("world size of a device pixel follows the camera depth", () => {
    // Camera at y = 10 looking down: a point at y = 0 is 10 units deep; 100 px over 2 * 10 * tan(45) = 20 units.
    expect(worldPerPixel(VIEW, [0, 0, 0])).toBeCloseTo(0.2, 6);
    expect(worldPerPixel({ ...VIEW, orthographic: true, halfHeight: 5 }, [0, 0, 0])).toBeCloseTo(0.1, 6);
    const { t, b } = sunBasis([0, 1, 0]);
    expect(Math.abs(t[1])).toBeLessThan(1e-9);
    expect(Math.abs(b[1])).toBeLessThan(1e-9);
  });

  it("a point casts a square of its on-screen size; round points cut it to a disc", () => {
    const material = new UnlitMaterial({ pointSize: 10 });
    const item: RenderItem = { label: "pts", geometry: Geometry.points([[0, 2, 0]]), material, castShadow: true };
    expect(primitiveKindOf(item)).toBe("points");
    const device = {};
    // 10 px at 8 units depth: 10 * 2 * 8 / 100 = 1.6 units wide.
    const scene = sunShadowSceneFor(device, [item], 1e6, 0, { sun: UP, view: VIEW });
    expect(scene.excluded).toEqual([]);
    expect(traceDown(scene, 0, 0)).toBe(true);
    expect(traceDown(scene, 0.75, 0.75)).toBe(true);
    expect(traceDown(scene, 0.85, 0)).toBe(false);
    material.setParameter("u_roundPoints", 1);
    const round = sunShadowSceneFor(device, [item], 1e6, 1, { sun: UP, view: VIEW });
    expect(round.alphaInstances).toBe(1);
    expect(traceDown(round, 0.75, 0.75)).toBe(false);
    expect(traceDown(round, 0.7, 0)).toBe(true);
    releaseSunShadowScene(device);
  });

  it("engine-expanded point quads (u_pointQuad) trace as points, not as their degenerate triangles", () => {
    const material = new UnlitMaterial({ pointSize: 10 });
    material.setParameter("u_pointQuad", 1);
    const vertices = new VertexBuffer(VertexFormat.P3, 8);
    for (let i = 0; i < 4; i += 1) { vertices.setAttribute(i, "position", [0, 2, 0]); vertices.setAttribute(4 + i, "position", [5, 2, 0]); }
    const geometry = new Geometry(vertices, new IndexBuffer([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7], 8));
    const item: RenderItem = { label: "quads", geometry, material, castShadow: true };
    expect(primitiveKindOf(item)).toBe("points");
    const device = {};
    const scene = sunShadowSceneFor(device, [item], 1e6, 0, { sun: UP, view: VIEW });
    expect(scene.triangleCount).toBe(4);
    expect(traceDown(scene, 0, 0)).toBe(true);
    expect(traceDown(scene, 5, 0)).toBe(true);
    expect(traceDown(scene, 2.5, 0)).toBe(false);
    releaseSunShadowScene(device);
  });

  it("an attenuated point shrinks with distance; quads are regenerated when the camera moves", () => {
    const material = new UnlitMaterial({ pointSize: 0.5, sizeAttenuation: true });
    const item: RenderItem = { label: "pts", geometry: Geometry.points([[0, 2, 0]]), material, castShadow: true };
    const device = {};
    const near = buildPrimitiveMesh(item, "points", [translation(0, 0, 0)], UP, VIEW, device, 0, false)!;
    const farView = { ...VIEW, viewMatrix: (VIEW.viewMatrix as number[]).map((v, i) => i === 14 ? -20 : v) };
    const far = buildPrimitiveMesh(item, "points", [translation(0, 0, 0)], UP, farView, device, 0, false)!;
    const width = (m: { triangles: Float32Array }) => Math.max(...[0, 3, 6].map((k) => m.triangles[k]!)) - Math.min(...[0, 3, 6].map((k) => m.triangles[k]!));
    // Attenuated: pixels = size * h/2 / depth, world = pixels * 2 depth tan / h = size: the same world size.
    expect(width(near)).toBeCloseTo(width(far), 5);
    expect(width(near)).toBeCloseTo(0.5, 5);
    const first = sunShadowSceneFor(device, [item], 1e6, 0, { sun: UP, view: VIEW });
    const moved = sunShadowSceneFor(device, [item], 1e6, 1, { sun: UP, view: farView });
    expect(first.rebuilt && moved.rebuilt).toBe(true);
    releaseSunShadowScene(device);
  });

  it("a sprite casts its quad with its UVs (alpha-tested sprite map cuts it)", () => {
    const vertices = new VertexBuffer(VertexFormat.P3N3T2, 4);
    [[-0.5, -0.5, 0, 0], [0.5, -0.5, 1, 0], [0.5, 0.5, 1, 1], [-0.5, 0.5, 0, 1]].forEach(([x, y, u, v], i) => {
      vertices.setAttribute(i, "position", [x!, y!, 0]); vertices.setAttribute(i, "normal", [0, 0, 1]); vertices.setAttribute(i, "uv", [u!, v!]);
    });
    const data = new Uint8Array(8 * 8 * 4);
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) data.set([255, 255, 255, x < 4 ? 255 : 0], (y * 8 + x) * 4);
    const map = new Texture({ width: 8, height: 8, format: "rgba8", colorSpace: "linear", mipLevels: [{ width: 8, height: 8, data }] });
    const material = new UnlitMaterial({ spriteMode: true, alphaTest: 0.5 });
    material.setParameter("u_baseColorTexture", new TextureBinding({ name: "u_baseColorTexture", texture: map }));
    const item: RenderItem = { label: "sprite", geometry: new Geometry(vertices, new IndexBuffer([0, 1, 2, 0, 2, 3], 4)), material, modelMatrix: new Float32Array([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 3, 0, 1]) };
    expect(primitiveKindOf(item)).toBe("sprite");
    const device = {};
    const scene = sunShadowSceneFor(device, [item], 1e6, 0, { sun: UP, view: VIEW });
    // Quad 2 x 2 facing up, u along the sun basis tangent.
    const { t } = sunBasis(UP);
    const at = (s: number) => [t[0] * s, t[2] * s] as const;
    expect(traceDown(scene, ...at(-0.5))).toBe(true);
    expect(traceDown(scene, ...at(0.5))).toBe(false);
    releaseSunShadowScene(device);
  });

  it("a world-width screen-space line casts a strip of its width; dashes cut it", () => {
    const geometry = Geometry.screenSpaceLineSegments([{ start: [-3, 1, 0], end: [3, 1, 0] }]);
    const material = new ScreenSpaceLineMaterial({ width: 0.4, worldUnits: true });
    const item: RenderItem = { label: "wire", geometry, material, castShadow: true };
    expect(primitiveKindOf(item)).toBe("screen-line");
    const device = {};
    const scene = sunShadowSceneFor(device, [item], 1e6, 0, { sun: UP, view: VIEW });
    expect(scene.excluded).toEqual([]);
    expect(traceDown(scene, 0, 0.15)).toBe(true);
    expect(traceDown(scene, 0, 0.25)).toBe(false);
    expect(traceDown(scene, 2.9, 0)).toBe(true);
    const dashed = new ScreenSpaceLineMaterial({ width: 0.4, worldUnits: true, dashSize: 1, gapSize: 1 });
    const dashedScene = sunShadowSceneFor(device, [{ ...item, material: dashed }], 1e6, 1, { sun: UP, view: VIEW });
    // lineDistance 0 at x = -3: [0, 1) dash, [1, 2) gap.
    expect(traceDown(dashedScene, -2.5, 0)).toBe(true);
    expect(traceDown(dashedScene, -1.5, 0)).toBe(false);
    expect(traceDown(dashedScene, -0.5, 0)).toBe(true);
    releaseSunShadowScene(device);
  });

  it("a pixel-width line casts its on-screen width at its depth; GL lines are one pixel", () => {
    const geometry = Geometry.screenSpaceLineSegments([{ start: [-3, 0, 0], end: [3, 0, 0] }]);
    const material = new ScreenSpaceLineMaterial({ width: 5 });
    const device = {};
    // 5 px at 10 units depth: 5 * 0.2 = 1 unit wide.
    const scene = sunShadowSceneFor(device, [{ label: "px", geometry, material, castShadow: true }], 1e6, 0, { sun: UP, view: VIEW });
    expect(traceDown(scene, 0, 0.45)).toBe(true);
    expect(traceDown(scene, 0, 0.55)).toBe(false);
    const gl = Geometry.lineSegments([[-3, 0, 0], [3, 0, 0]]);
    const glScene = sunShadowSceneFor(device, [{ label: "gl", geometry: gl, material: new UnlitMaterial(), castShadow: true }], 1e6, 1, { sun: UP, view: VIEW });
    expect(glScene.excluded).toEqual([]);
    expect(traceDown(glScene, 0, 0.05)).toBe(true);
    expect(traceDown(glScene, 0, 0.15)).toBe(false);
    releaseSunShadowScene(device);
  });
});

describe("surface coverage: vertex alpha, masks, environment UVs", () => {
  function quad(withColor: boolean, alphas: readonly number[] = [1, 1, 1, 1]): Geometry {
    const format = withColor
      ? new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "normal", components: 3, offset: 12 }, { semantic: "uv", components: 2, offset: 24 }, { semantic: "color", components: 4, offset: 32 }], 48)
      : VertexFormat.P3N3T2;
    const vertices = new VertexBuffer(format, 4);
    [[-1, 0, -1, 0, 0], [1, 0, -1, 1, 0], [1, 0, 1, 1, 1], [-1, 0, 1, 0, 1]].forEach(([x, y, z, u, v], i) => {
      vertices.setAttribute(i, "position", [x!, y!, z!]); vertices.setAttribute(i, "normal", [0, 1, 0]); vertices.setAttribute(i, "uv", [u!, v!]);
      if (withColor) vertices.setAttribute(i, "color", [1, 1, 1, alphas[i]!]);
    });
    return new Geometry(vertices, new IndexBuffer([0, 1, 2, 0, 2, 3], 4));
  }

  it("multiplies per-vertex colour alpha into the coverage", () => {
    const material = new PBRMaterial({ vertexColors: "on" } as never);
    material.setParameter("u_alphaCutoff", 0.5);
    // Alpha 0 on the left edge (x = -1), 1 on the right: x < 0 is below the 0.5 cutoff.
    const item: RenderItem = { label: "fade", geometry: quad(true, [0, 1, 1, 0]), material, modelMatrix: translation(0, 1, 0) };
    expect(traceSurfaceMaterial(item)!.vertexAlpha).toBe(true);
    const device = {};
    const scene = sunShadowSceneFor(device, [item], 1e6);
    expect(traceDown(scene, -0.5, 0)).toBe(false);
    expect(traceDown(scene, 0.5, 0)).toBe(true);
    releaseSunShadowScene(device);
  });

  it("environment-mapped base-colour UVs use the shadow ray as the view ray", () => {
    // Equirect reflection mapping. The view ray of a shadow ray is the light's travel direction (-y for a sun straight
    // up), like the camera's incident ray (point - eye) in the forward pass; off a +y normal it reflects to +y: v = 1.
    expect(environmentUv([1, 0, 0, 1], [0, -1, 0], [0, 1, 0])![1]).toBeCloseTo(1, 6);
    // Refraction at eta 1 continues the travel direction: -y, v = 0.
    expect(environmentUv([2, 0, 0, 1], [0, -1, 0], [0, 1, 0])![1]).toBeCloseTo(0, 6);
    const data = new Uint8Array(4 * 4 * 4);
    // Alpha 0 at the bottom rows (v < 0.5), 255 above.
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) data.set([255, 255, 255, y < 2 ? 0 : 255], (y * 4 + x) * 4);
    const map = new Texture({ width: 4, height: 4, format: "rgba8", colorSpace: "linear", mipLevels: [{ width: 4, height: 4, data }] });
    const material = new TexturedPBRMaterial({ baseColorTexture: map });
    material.setParameter("u_alphaCutoff", 0.5);
    material.setParameter("u_baseColorMapping", [1, 0, 0, 1]);
    const item: RenderItem = { label: "env", geometry: quad(false), material, modelMatrix: translation(0, 1, 0) };
    expect(traceSurfaceMaterial(item)!.needsNormals).toBe(true);
    const device = {};
    // Reflection: v = 1 reads the opaque top rows: shadow.
    expect(traceDown(sunShadowSceneFor(device, [item], 1e6), 0, 0)).toBe(true);
    const flipped = new TexturedPBRMaterial({ baseColorTexture: map });
    flipped.setParameter("u_alphaCutoff", 0.5);
    flipped.setParameter("u_baseColorMapping", [2, 0, 0, 1]);
    // Refraction: v = 0 reads the transparent bottom rows: no shadow.
    expect(traceDown(sunShadowSceneFor(device, [{ ...item, material: flipped }], 1e6, 1), 0, 0)).toBe(false);
    releaseSunShadowScene(device);
  });

  it("octahedral normal packing round-trips", () => {
    for (const n of [[0, 1, 0], [0, -1, 0], [1, 0, 0], [0.6, 0, -0.8], [-0.48, 0.6, -0.64]]) {
      const back = decodeNormal(encodeNormal(n[0]!, n[1]!, n[2]!));
      back.forEach((value, k) => expect(value).toBeCloseTo(n[k]!, 2));
    }
  });
});

describe("alpha atlas: every map gets a cell, filled on the GPU", () => {
  it("shrinks cells to fit any map count within the device limit, and reports capacity", () => {
    expect(atlasLayout(10, 8192)).toEqual({ cell: 256, perRow: 8, height: 512 });
    expect(atlasLayout(300, 8192)).toEqual({ cell: 128, perRow: 16, height: 128 * 19 });
    expect(atlasLayout(5000, 8192).cell).toBe(32);
    expect(atlasLayout(5000, 16384).cell).toBe(64);
    expect(atlasLayout(60_000, 8192).cell).toBe(16);
    expect(atlasCapacity(8192)).toBe(65_536);
    expect(() => atlasLayout(70_000, 8192)).toThrow("RAY_TRACED_ALPHA_ATLAS_CAPACITY");
  });

  it("300 distinct maps all cut their casters (no base-alpha-only fallback)", () => {
    const items: RenderItem[] = [];
    for (let i = 0; i < 300; i += 1) {
      const data = new Uint8Array(2 * 1 * 4);
      data.set([255, 255, 255, 255, 255, 255, 255, 0]);
      const map = new Texture({ width: 2, height: 1, format: "rgba8", colorSpace: "linear", mipLevels: [{ width: 2, height: 1, data }] });
      const material = new TexturedPBRMaterial({ baseColorTexture: map });
      material.setParameter("u_alphaCutoff", 0.5);
      const vertices = new VertexBuffer(VertexFormat.P3N3T2, 4);
      [[-1, 0, -1, 0, 0], [1, 0, -1, 1, 0], [1, 0, 1, 1, 1], [-1, 0, 1, 0, 1]].forEach(([x, y, z, u, v], k) => {
        vertices.setAttribute(k, "position", [x!, y!, z!]); vertices.setAttribute(k, "normal", [0, 1, 0]); vertices.setAttribute(k, "uv", [u!, v!]);
      });
      items.push({ label: `card${i}`, geometry: new Geometry(vertices, new IndexBuffer([0, 1, 2, 0, 2, 3], 4)), material, modelMatrix: translation(i * 3, 1, 0) });
    }
    const device = {};
    const scene = sunShadowSceneFor(device, items, 1e6);
    expect(scene.excluded).toEqual([]);
    expect(scene.alphaCell).toBe(128);
    for (const i of [0, 150, 299]) {
      expect(traceDown(scene, i * 3 - 0.5, 0)).toBe(true);
      expect(traceDown(scene, i * 3 + 0.5, 0)).toBe(false);
    }
    releaseSunShadowScene(device);
  });

  it("draws one cell per map into a render target on a render device (image-backed maps need no CPU pixels)", () => {
    const device = new MockRenderDevice();
    const image = { width: 16, height: 16 } as unknown as TexImageSource;
    const imageMap = new Texture({ width: 16, height: 16, format: "rgba8", colorSpace: "srgb", source: image } as never);
    const dataMap = new Texture({ width: 1, height: 1, format: "rgba8", colorSpace: "linear", mipLevels: [{ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) }] });
    device.beginFrame(8, 8);
    const atlas = gpuAlphaAtlas(device, [{ texture: imageMap, channel: 3 }, { texture: dataMap, channel: 1 }], 8192);
    const draws = device.drawCommands.filter((command) => command.label === "prd02-rt-alpha-atlas");
    expect(draws).toHaveLength(2);
    expect(draws[0]!.uniforms!.get("u_rtCell")).toEqual([0, 0, 256, 3]);
    expect(draws[1]!.uniforms!.get("u_rtCell")).toEqual([256, 0, 256, 1]);
    expect(atlas.cell).toBe(256);
    expect(atlas.redrawn).toBe(true);
    expect(gpuAlphaAtlas(device, [{ texture: imageMap, channel: 3 }, { texture: dataMap, channel: 1 }], 8192).redrawn).toBe(false);
    imageMap.markNeedsUpdate();
    expect(gpuAlphaAtlas(device, [{ texture: imageMap, channel: 3 }, { texture: dataMap, channel: 1 }], 8192).redrawn).toBe(true);
    device.endFrame();
  });

  it("CPU mirror of the atlas uses the same 4x4 box filter per cell texel", () => {
    const data = new Uint8Array(4 * 4 * 4).fill(255);
    for (let i = 0; i < 16; i += 1) data[i * 4 + 3] = i % 2 === 0 ? 255 : 0;
    const map = new Texture({ width: 4, height: 4, format: "rgba8", colorSpace: "linear", mipLevels: [{ width: 4, height: 4, data }] });
    const atlas = packAlphaAtlas([{ texture: map, channel: 3 }]);
    expect(atlas.cell).toBe(256);
    // 256 / 4 = 64 cell texels per source texel: column 0 of the cell reads source column 0 (alpha 255).
    expect(atlas.data[3]).toBe(255);
    expect(atlas.data[64 * 4 + 3]).toBe(0);
  });
});

const hasCommand = (name: string, args: string[]) => !spawnSync(name, args, { stdio: "ignore" }).error;
const dir = mkdtempSync(join(tmpdir(), "a3d-rt-surface-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("shader programs", () => {
  it.runIf(hasCommand("glslangValidator", ["--version"]))("GLSL atlas fill and trace programs compile and link", () => {
    for (const [name, sources] of [["atlas", RT_ALPHA_ATLAS_SHADER_SOURCES], ["trace", CONTACT_TRACE_SHADER_SOURCES]] as const) {
      const vert = join(dir, `${name}.vert`), frag = join(dir, `${name}.frag`);
      writeFileSync(vert, sources.vertex);
      writeFileSync(frag, sources.fragment);
      const run = spawnSync("glslangValidator", ["-l", vert, frag], { encoding: "utf8" });
      expect(run.status, `${name}: ${run.stdout}${run.stderr}`).toBe(0);
    }
  });

  it.runIf(hasCommand("naga", ["--version"]))("WGSL atlas fill program validates with naga after binding injection", async () => {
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
      device.createShaderProgram(RT_ALPHA_ATLAS_SHADER_SOURCES);
      const atlas = modules.filter((module) => module.code.includes("prd02_rt_alpha_atlas"));
      expect(atlas.length).toBeGreaterThanOrEqual(2);
      for (const [index, module] of atlas.entries()) {
        const file = join(dir, `atlas-${index}.wgsl`);
        writeFileSync(file, module.code);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
      }
    } finally { device.dispose(); }
  }, 30_000);
});
