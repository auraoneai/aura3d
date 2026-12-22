import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import { HUSH_DENOISER_WGSL } from "../../../packages/rendering/src/pathtracing/WebGpuPathTracer";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { createComputeContext } from "../../../packages/rendering/src/compute/ComputeContext";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { buildAabbBvh, refitBvh } from "../../../packages/engine/src/agent-api/pathtrace/bvh";
import {
  PathTraceSceneBuilder,
  packPathTraceLight,
  readPathTraceEnvironment,
  readPathTraceMaterial,
  customSurfaceOf,
  tracePackedScene,
  LIGHT_VEC4
} from "../../../packages/engine/src/agent-api/pathtrace/sceneData";
import { PT_DISPLAY_PASS_GLSL, PT_FULLSCREEN_VERTEX_GLSL, PT_TRACE_FRAGMENT_GLSL, ptTraceComputeWgsl } from "../../../packages/engine/src/agent-api/pathtrace/shaders";
import { tracedEnvironment } from "../../../packages/engine/src/agent-api/compiler/pathTrace";
import { pathTraceCameraUniforms, pathTraceDenoiseGlsl, pathTraceEncodedTraceGlsl, ScenePathTracer, webgl2ReadBufferAsync } from "../../../packages/engine/src/agent-api/pathtrace/runtime";
import { createProductionPathTracer, pathTraceDisplayPass, resolvePathTraceSettings } from "../../../packages/engine/src/agent-api/compiler/pathTrace";
import { findPathTraceSpecs, readPathTraceStats } from "../../../packages/engine/src/agent-api/pathtrace/state";
import { rendererPathTrace } from "../../../packages/engine/src/agent-api/packs/frontierSystems";
import { nodeDirectPathBlockers } from "../../../packages/engine/src/agent-api/app/renderPath";
import { shouldContinuouslyRender } from "../../../packages/engine/src/agent-api/app/frameLoop";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"]).status === 0;

function compileGlsl(vertex: string, fragment: string, label: string): void {
  expect(fragment.startsWith("#version 300 es"), label).toBe(true);
  if (!glslang) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-pt-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function validateWgsl(source: string, label: string): void {
  if (!naga) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-pt-wgsl-"));
  try {
    const file = join(dir, `${label}.wgsl`);
    writeFileSync(file, source);
    expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), label).not.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const translate = (x: number, y: number, z: number, s = 1): number[] => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];

function perspectiveCamera(eye: [number, number, number], target: [number, number, number]) {
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(...f); const fw = f.map((v) => v / fl);
  const up = [0, 1, 0];
  const s = [fw[1]! * up[2]! - fw[2]! * up[1]!, fw[2]! * up[0]! - fw[0]! * up[2]!, fw[0]! * up[1]! - fw[1]! * up[0]!];
  const sl = Math.hypot(...s); const sx = s.map((v) => v / sl);
  const u = [sx[1]! * fw[2]! - sx[2]! * fw[1]!, sx[2]! * fw[0]! - sx[0]! * fw[2]!, sx[0]! * fw[1]! - sx[1]! * fw[0]!];
  const view = new Float32Array([
    sx[0]!, u[0]!, -fw[0]!, 0, sx[1]!, u[1]!, -fw[1]!, 0, sx[2]!, u[2]!, -fw[2]!, 0,
    -(sx[0]! * eye[0] + sx[1]! * eye[1] + sx[2]! * eye[2]), -(u[0]! * eye[0] + u[1]! * eye[1] + u[2]! * eye[2]), fw[0]! * eye[0] + fw[1]! * eye[1] + fw[2]! * eye[2], 1
  ]);
  const near = 0.1, far = 100, t = 1 / Math.tan(Math.PI / 6);
  const proj = new Float32Array([t, 0, 0, 0, 0, t, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
  const vp = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    let v = 0;
    for (let k = 0; k < 4; k += 1) v += proj[k * 4 + r]! * view[c * 4 + k]!;
    vp[c * 4 + r] = v;
  }
  return { viewMatrix: view, projectionMatrix: proj, viewProjectionMatrix: vp, position: eye, near, far, projection: "perspective" as const };
}

function sun(): CollectedLight {
  return {
    kind: "directional", color: [1, 1, 1], intensity: 3, position: [0, 10, 0], direction: [0, -1, 0], range: 0,
    spotAngle: 0.5, penumbra: 0, castsShadow: true, layerMask: 1, source: {} as never
  } as CollectedLight;
}

describe("path-trace environment and denoise", () => {
  it("is lit by the bound environment probe, not by the fallback beside it", () => {
    const cube = { label: "env-preset-studio" };
    const source = { environmentLighting: { color: [0, 0, 0], intensity: 0 }, environmentProbe: { specularCube: cube },
      environmentProbeDiffuseIntensity: 0.5, environmentProbeAmbient: { color: [1, 0.5, 0], intensity: 0.2 }, environmentProbeRotation: Math.PI };
    const env = readPathTraceEnvironment(tracedEnvironment(source as never) as never);
    expect(env).toMatchObject({ mode: 2, intensity: 0.5, rotation: 0.5, rgbe: false });
    expect(env.ambient[1]).toBeCloseTo(0.1);
    const plain = { environmentLighting: { color: [1, 1, 1], intensity: 0.3 } };
    expect(tracedEnvironment(plain as never)).toBe(plain.environmentLighting);
  });

  it("the WebGL2 Hush filter weighs normals like the WebGPU kernel", () => {
    expect(pathTraceDenoiseGlsl("hush")).toMatch(/w = kSpatial \* wL \* wD \* pow\(max\(dot\(centerN/);
    expect(pathTraceDenoiseGlsl("hush", true)).toContain(".yzw * 2.0 - 1.0");
  });
});

describe("path-trace camera", () => {
  it("takes the eye from the view matrix: a scene camera's own position is local and defaults to the origin", () => {
    const camera = perspectiveCamera([0, 2, 7], [0, 1.9, 0]);
    const expected = pathTraceCameraUniforms(camera);
    expect(expected.camera.slice(0, 3)[2]).toBeCloseTo(7, 4);
    expect(pathTraceCameraUniforms({ ...camera, position: [0, 0, 0] })).toEqual(expected);
  });
});

describe("renderer.pathTrace scene node", () => {
  it("is a scene node carrying its settings and keeps the descriptor, fallback pass and BVH helper", () => {
    const pt = rendererPathTrace({ denoise: "oidn", maxBounces: 4, resolutionScale: 0.5, maxSamples: 256 });
    const node = pt.toJSON();
    expect(node.kind).toBe("group");
    const [spec] = findPathTraceSpecs([node]);
    expect(spec).toMatchObject({ denoise: "oidn", maxBounces: 4, resolutionScale: 0.5, maxSamples: 256, enabled: true, progressive: true });
    expect(pt.descriptor.id).toBe("webgpu-path-tracer");
    expect(pt.fallbackPostPass.name).toContain("path-trace-denoise");
    expect(pt.buildBvh({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0] }).triangleCount).toBe(1);
    expect(pt.stats()).toMatchObject({ status: "starting", samples: 0 });
    expect(() => rendererPathTrace({ resolutionScale: 2 })).toThrow(RangeError);
    expect(() => rendererPathTrace({ maxSamples: 0 })).toThrow(RangeError);
    // Found inside groups too.
    const world = scene().add(primitives.box({ size: [1, 1, 1] })).add(pt).toJSON();
    expect(findPathTraceSpecs(world.nodes)).toHaveLength(1);
  });

  it("keeps the frame off the direct path and the loop running; scenes without it are unchanged", () => {
    const plain = scene().add(primitives.box({ size: [1, 1, 1] })).toJSON();
    const traced = scene().add(primitives.box({ size: [1, 1, 1] })).add(rendererPathTrace()).toJSON();
    expect(nodeDirectPathBlockers(traced.nodes)).toContain("renderer.pathTrace node");
    expect(nodeDirectPathBlockers(plain.nodes)).not.toContain("renderer.pathTrace node");
    expect(shouldContinuouslyRender(traced)).toBe(true);
    expect(shouldContinuouslyRender(plain)).toBe(false);
    const disabled = scene().add(primitives.box({ size: [1, 1, 1] })).add(rendererPathTrace({ enabled: false })).toJSON();
    expect(nodeDirectPathBlockers(disabled.nodes)).not.toContain("renderer.pathTrace node");
  });

  it("resolves settings from the quality tier with explicit options winning", () => {
    const [spec] = findPathTraceSpecs([rendererPathTrace({ maxBounces: 8 }).toJSON()]);
    expect(resolvePathTraceSettings(spec!, "low")).toMatchObject({ resolutionScale: 0.5, maxBounces: 5, atlasTileSize: 256 });
    expect(resolvePathTraceSettings(spec!, "high")).toMatchObject({ resolutionScale: 1, maxBounces: 8, atlasTileSize: 512 });
    const [explicit] = findPathTraceSpecs([rendererPathTrace({ resolutionScale: 0.25, textureSize: 128 }).toJSON()]);
    expect(resolvePathTraceSettings(explicit!, "ultra")).toMatchObject({ resolutionScale: 0.25, atlasTileSize: 128 });
  });
});

describe("path trace BVH and scene packing", () => {
  it("builds SAH trees whose leaves cover every primitive and refits in place", () => {
    const count = 500;
    const boxes = new Float32Array(count * 6);
    for (let i = 0; i < count; i += 1) {
      const x = (i * 37) % 50, y = (i * 11) % 13, z = (i * 7) % 29;
      boxes.set([x, y, z, x + 1, y + 1, z + 1], i * 6);
    }
    const bvh = buildAabbBvh(boxes, count, 4);
    const seen = new Set<number>();
    for (let n = 0; n < bvh.nodeCount; n += 1) {
      const c = bvh.nodes[n * 8 + 7]!;
      const f = bvh.nodes[n * 8 + 3]!;
      if (c > 0) for (let i = f; i < f + c; i += 1) seen.add(bvh.order[i]!);
      else expect(f).toBeGreaterThan(n);
    }
    expect(seen.size).toBe(count);
    for (let i = 0; i < count; i += 1) boxes[i * 6 + 4] += 5;
    refitBvh(bvh, boxes);
    expect(bvh.nodes[5]).toBeGreaterThanOrEqual(Math.max(...Array.from({ length: count }, (_, i) => boxes[i * 6 + 4]!)) - 1e-4);
  });

  it("packs instanced meshes, materials, lights and environment, and the packed traversal matches the geometry", () => {
    const builder = new PathTraceSceneBuilder(null, { atlasTileSize: 8, maxAtlasLayers: 16, maxTriangles: 1e6 });
    const box = Geometry.box();
    const red = new PBRMaterial({ baseColor: [1, 0, 0, 1], roughness: 0.3, metallic: 0.5 });
    const tex = new Texture({ width: 2, height: 2, format: "rgba8", colorSpace: "srgb", data: new Uint8Array(16).fill(200) });
    const textured = new TexturedPBRMaterial({ baseColorTexture: tex });
    const items: RenderItem[] = [
      { geometry: box, material: red, modelMatrix: translate(0, 0, -5) },
      { geometry: box, material: textured, modelMatrix: translate(0, 0, 0), instanceTransforms: [...translate(3, 0, -5), ...translate(-3, 0, -5)] }
    ];
    const { scene: packed, changed } = builder.update(items, [sun()], { color: [1, 1, 1], intensity: 0.5 });
    expect(changed).toBe(true);
    expect(packed.instanceCount).toBe(3);
    expect(packed.triangleCount).toBe(12); // one shared box mesh
    expect(packed.atlas.layers).toBe(1);
    expect(packed.materials[12 + 13 * 4]).toBe(0); // textured material: base colour slot -> layer 0
    expect(packed.materials[12]).toBe(-1); // plain PBR: no layer
    expect(packed.environment.ambient).toEqual([0.5, 0.5, 0.5]);
    const centre = tracePackedScene(packed, [0, 0, 5], [0, 0, -1]);
    expect(centre?.t).toBeCloseTo(9.5, 4);
    const right = tracePackedScene(packed, [3, 0, 5], [0, 0, -1]);
    expect(right?.t).toBeCloseTo(9.5, 4);
    expect(tracePackedScene(packed, [10, 10, 5], [0, 0, -1])).toBeNull();
    // Nothing changed: no rebuild.
    expect(builder.update(items, [sun()], { color: [1, 1, 1], intensity: 0.5 }).changed).toBe(false);
    // Moving an instance is a change and keeps the BLAS (geometry revision unchanged).
    const geometryRevision = packed.revisions.geometry;
    const moved = builder.update([{ ...items[0]!, modelMatrix: translate(0, 2, -5) }, items[1]!], [sun()], { color: [1, 1, 1], intensity: 0.5 });
    expect(moved.changed).toBe(true);
    expect(moved.scene.revisions.geometry).toBe(geometryRevision);
    expect(tracePackedScene(moved.scene, [0, 0, 5], [0, 0, -1])).toBeNull();
  });

  it("refits a morphing mesh into ranges instead of rebuilding", () => {
    const builder = new PathTraceSceneBuilder(null, { atlasTileSize: 8, maxAtlasLayers: 4, maxTriangles: 1e6 });
    const geometry = Geometry.litCube(1);
    const count = geometry.getAttribute("position")!.count;
    const deltas = [{ positions: Array.from({ length: count }, () => [0, 0, 1] as [number, number, number]) }];
    const key = {};
    const item = (w: number): RenderItem => ({ geometry, material: new PBRMaterial(), morphTargets: deltas, morphWeights: [w], temporalObjectKey: key as never });
    builder.update([item(0.1)], [], undefined);
    const second = builder.update([item(0.5)], [], undefined).scene;
    expect(second.refitRanges.length).toBe(1);
    const hit = tracePackedScene(second, [0, 0, 5], [0, 0, -1]);
    expect(hit?.t).toBeCloseTo(5 - 1, 3);
  });

  it("reads materials, lights and environments into their records", () => {
    const unlit = readPathTraceMaterial(new UnlitMaterial({ color: [0, 1, 0, 1] }));
    expect(unlit.values[16]).toBe(1);
    const pbr = readPathTraceMaterial(new PBRMaterial({ baseColor: [0.2, 0.4, 0.6, 1], roughness: 0.7, emissiveColor: [1, 0, 0], emissiveStrength: 3, transmissionFactor: 0.5, ior: 1.33 }));
    expect(Array.from(pbr.values.subarray(4, 8))).toEqual([3, 0, 0, expect.closeTo(0.7, 5)]);
    expect(pbr.values[9]).toBeCloseTo(0.5);
    expect(pbr.values[10]).toBeCloseTo(1.33);
    const out = new Float32Array(LIGHT_VEC4 * 4);
    packPathTraceLight({ ...sun(), kind: "spot", spotAngle: 0.4, penumbra: 0.5, decay: 2 } as CollectedLight, out, 0);
    expect(out[3]).toBe(2);
    expect(out[12]).toBeCloseTo(Math.cos(0.4));
    expect(readPathTraceEnvironment({ color: [1, 1, 1], intensity: 1, hemisphere: { sky: [0, 0, 1], ground: [0.2, 0.1, 0] } as never }).hemisphere?.sky).toEqual([0, 0, 1]);
    expect(readPathTraceEnvironment(false).mode).toBe(0);
  });

  it("derives ray uniforms for GL, [0,1] and orthographic projections", () => {
    const cam = perspectiveCamera([0, 0, 5], [0, 0, 0]);
    const u = pathTraceCameraUniforms(cam);
    expect(u.ray[3]).toBeCloseTo(-1, 2);
    expect(u.camera[3]).toBe(0);
    expect(u.ray.slice(0, 3).map((v) => Math.round(v))).toEqual([0, 0, -1]);
  });
});

describe("path trace shaders", () => {
  it("compiles the WebGL2 trace, encoded trace, denoise and display programs", () => {
    compileGlsl(PT_FULLSCREEN_VERTEX_GLSL, PT_TRACE_FRAGMENT_GLSL, "trace");
    compileGlsl(PT_FULLSCREEN_VERTEX_GLSL, pathTraceEncodedTraceGlsl(), "trace-encoded");
    expect(pathTraceEncodedTraceGlsl()).toContain("ptEnc(");
    for (const mode of ["hush", "oidn", "none"] as const) compileGlsl(PT_FULLSCREEN_VERTEX_GLSL, pathTraceDenoiseGlsl(mode), `denoise-${mode}`);
    const display = pathTraceDisplayPass("t", false, () => null);
    const encoded = pathTraceDisplayPass("t", true, () => null);
    compileGlsl(PT_FULLSCREEN_VERTEX_GLSL, customPassFragmentSource(display.fragment.glsl), "display");
    compileGlsl(PT_FULLSCREEN_VERTEX_GLSL, customPassFragmentSource(encoded.fragment.glsl), "display-encoded");
    expect(PT_DISPLAY_PASS_GLSL).toContain("u_pathTraceCoverage");
  });

  it("validates both WGSL compute variants and the Hush compute denoiser", () => {
    validateWgsl(ptTraceComputeWgsl({ envFilterable: true }), "trace-filterable");
    validateWgsl(ptTraceComputeWgsl({ envFilterable: false }), "trace-unfilterable");
    validateWgsl(HUSH_DENOISER_WGSL, "hush");
    expect(ptTraceComputeWgsl({ envFilterable: false })).toContain("textureLoad(u_envMap");
  });
});

describe("path tracer runtime", () => {
  const fixedItems: RenderItem[] = [
    { geometry: Geometry.box(), material: new PBRMaterial({ baseColor: [0.8, 0.8, 0.8, 1] }), modelMatrix: translate(0, 0, 0) }
  ];
  const items = (): RenderItem[] => fixedItems;

  it("traces on a WebGL2-class device, accumulates while still and resets on camera change", () => {
    const device = new MockRenderDevice();
    const draws: string[] = [];
    const draw = device.draw.bind(device);
    device.draw = (command) => { draws.push(command.label ?? ""); draw(command); };
    const tracer = new ScenePathTracer(device, resolvePathTraceSettings(findPathTraceSpecs([rendererPathTrace({ denoise: "hush" }).toJSON()])[0]!, "high"));
    const cam = perspectiveCamera([0, 1, 5], [0, 0, 0]);
    const frame = (camera = cam) => tracer.frame({ items: items(), lights: [sun()], environment: { color: [1, 1, 1], intensity: 0.3 }, camera, width: 32, height: 16 });
    const first = frame();
    expect(first).not.toBeNull();
    expect(first!.encoded).toBe(true); // the mock reports no float colour targets
    expect(draws).toEqual(["path-trace", "path-trace-denoise", "path-trace-denoise", "path-trace-denoise"]);
    frame();
    frame();
    expect(tracer.stats()).toMatchObject({ backend: "webgl2", frames: 3, samples: 3, resets: 0, width: 32, height: 16, triangles: 12, lights: 1, denoiser: "hush-atrous-webgl2" });
    frame(perspectiveCamera([1, 1, 5], [0, 0, 0]));
    expect(tracer.stats()).toMatchObject({ frames: 1, resets: 1 });
    tracer.dispose();
  });

  it("stops tracing at maxSamples and keeps the converged image", () => {
    const device = new MockRenderDevice();
    const tracer = new ScenePathTracer(device, { ...resolvePathTraceSettings(findPathTraceSpecs([rendererPathTrace({ maxSamples: 2 }).toJSON()])[0]!, "high"), denoise: "none" });
    const cam = perspectiveCamera([0, 1, 5], [0, 0, 0]);
    const run = () => tracer.frame({ items: items(), lights: [], environment: undefined, camera: cam, width: 8, height: 8 });
    run(); const second = run(); const third = run();
    expect(tracer.stats().status).toBe("converged");
    expect(third).toBe(second);
  });

  it("appends the display pass to the frame's post bag through the production glue", () => {
    const device = new MockRenderDevice();
    const warnings: string[] = [];
    const glue = createProductionPathTracer({ device } as never, (m) => warnings.push(m));
    const pt = rendererPathTrace({ name: "glue" });
    const snap = scene().add(primitives.box({ size: [1, 1, 1] })).add(pt).toJSON();
    const plain = scene().add(primitives.box({ size: [1, 1, 1] })).toJSON();
    const source = { renderItems: items(), collectedLights: [sun()], postprocess: { v2: true, pipeline: { customPasses: [] } } } as never;
    // Regression: a scene without the node returns the identical source.
    expect(glue.prepare(source, plain, perspectiveCamera([0, 1, 5], [0, 0, 0]), 16, 16)).toBe(source);
    const out = glue.prepare(source, snap, perspectiveCamera([0, 1, 5], [0, 0, 0]), 16, 16) as { postprocess: { pipeline: { customPasses: readonly { id: string; insertAt: string; textures: () => Record<string, unknown>; enabled: () => boolean }[] } } };
    const pass = out.postprocess.pipeline.customPasses[0]!;
    expect(pass.id).toContain("aura3d.pathTrace.display");
    expect(pass.insertAt).toBe("after-taa");
    expect(pass.enabled()).toBe(true);
    expect(Object.keys(pass.textures())).toEqual(["u_pathTraced", "u_pathTraceCoverage"]);
    expect(pt.stats()).toMatchObject({ backend: "webgl2", frames: 1 });
    expect(readPathTraceStats(pt.pathTraceId).samples).toBe(1);
    glue.dispose();
    expect(pt.stats().status).toBe("starting");
  });

  it("dispatches the compute tracer and denoiser on a WebGPU device", async () => {
    const pipelines: string[] = [];
    const dispatches: string[] = [];
    const native = {
      features: new Set<string>(["shader-f16", "float32-filterable"]),
      lost: new Promise(() => {}),
      queue: { submit(commands: readonly { run(): void }[]) { for (const c of commands) c.run(); }, writeBuffer() {}, writeTexture() {}, onSubmittedWorkDone: async () => {} },
      createBuffer: ({ size, usage }: { size: number; usage: number }) => ({ size, usage, destroy() {}, getMappedRange: () => new ArrayBuffer(size), unmap() {}, mapAsync: async () => {} }),
      createTexture(d: { label?: string; format: string; usage: number }) {
        const texture = { label: d.label ?? "", format: d.format, usage: d.usage, sampleCount: 1, mipLevelCount: 1, createView: () => ({ texture }), destroy() {} };
        return texture;
      },
      createShaderModule: ({ code }: { code: string }) => ({ code }),
      createSampler: () => ({}),
      createComputePipeline: ({ compute }: { compute: { module: { code: string }; entryPoint: string } }) => { pipelines.push(compute.entryPoint); return { entry: compute.entryPoint, getBindGroupLayout: () => ({}) }; },
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
      createBindGroup: ({ entries }: { entries: unknown[] }) => ({ entries }),
      createCommandEncoder() {
        const ops: (() => void)[] = [];
        return {
          beginRenderPass: () => ({ setPipeline() {}, setVertexBuffer() {}, setBindGroup() {}, draw() {}, end() {} }),
          beginComputePass() {
            let entry = "";
            return { setPipeline(p: { entry: string }) { entry = p.entry; }, setBindGroup() {}, dispatchWorkgroups() { ops.push(() => dispatches.push(entry)); }, end() {} };
          },
          copyBufferToBuffer() {}, copyTextureToBuffer() {},
          finish: () => ({ run: () => { for (const o of ops) o(); } })
        };
      },
      destroy() {}
    };
    const gpu = native as unknown as WebGPUDeviceLike;
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => gpu }, device: gpu });
    // The fake must be usable by ComputeContext the same way the tracer binds it.
    expect(() => createComputeContext(native as never, device).dispose()).not.toThrow();
    const settings = resolvePathTraceSettings(findPathTraceSpecs([rendererPathTrace({ denoise: "oidn" }).toJSON()])[0]!, "high");
    const tracer = new ScenePathTracer(device as never, settings);
    const out = tracer.frame({ items: items(), lights: [sun()], environment: { color: [1, 1, 1], intensity: 0.5 }, camera: perspectiveCamera([0, 1, 5], [0, 0, 0]), width: 16, height: 16 });
    expect(tracer.stats().warnings.filter((w) => w.startsWith("PATH_TRACE_FRAME_FAILED") || w.startsWith("PATH_TRACE_BACKEND"))).toEqual([]);
    expect(out).not.toBeNull();
    expect(out!.encoded).toBe(false);
    expect(pipelines).toEqual(expect.arrayContaining(["cs_trace", "cs_oidn_fp16_beauty", "cs_oidn_fp16_beauty", "cs_oidn_fp16_beauty"]));
    expect(dispatches).toEqual(["cs_trace", "cs_oidn_fp16_beauty", "cs_oidn_fp16_beauty", "cs_oidn_fp16_beauty"]);
    expect(tracer.stats()).toMatchObject({ backend: "webgpu", denoiser: "ffx-oidn-fp16-webgpu", frames: 1 });
    // A GPU-authoritative buffer (stale CPU shadow) is read through a staging copy + mapAsync, not synchronously.
    const renderBuffer = device.createBuffer("storage", 16);
    (device as unknown as { readBuffer: () => never }).readBuffer = () => { throw new Error("WEBGPU_BUFFER_SHADOW_STALE"); };
    const read = (tracer as unknown as { readVertexStream(b: unknown): Uint8Array | Promise<Uint8Array> }).readVertexStream({ upload: () => renderBuffer, byteLength: 16 });
    expect(read).toBeInstanceOf(Promise);
    expect((await read).byteLength).toBe(16);
    tracer.dispose();
  });

  it("traces custom shader materials: camera rays keep raster shading, bounces use the declared colours", () => {
    const tex = new Texture({ width: 2, height: 2, format: "rgba8", colorSpace: "srgb", data: new Uint8Array(16).fill(255) });
    const params = new Map<string, unknown>([
      ["u_time", 1],
      ["u_tintColor", [0.1, 0.6, 0.2]],
      ["u_glow", [2, 1, 0]],
      ["u_albedoMap", new TextureBinding({ name: "u_albedoMap", texture: tex })]
    ]);
    const custom = { getParameter: (name: string) => params.get(name), getParameters: () => params, renderState: { blend: false } };
    const surface = customSurfaceOf(custom);
    expect(surface).toMatchObject({ base: [0.1, 0.6, 0.2, 1], emissive: [2, 1, 0], declared: true });
    const read = readPathTraceMaterial(custom);
    expect(read.values[19]).toBe(1); // m4.w: raster-shaded primary
    expect(read.values[16]).toBe(0); // not the unlit path
    expect(Array.from(read.values.subarray(0, 3)).map((v) => Number(v.toFixed(3)))).toEqual([0.1, 0.6, 0.2]);
    expect(read.textures[0]).toBe(tex);
    expect(read.approximated).toBe(false);
    const bare = { getParameter: () => undefined, getParameters: () => new Map() };
    expect(readPathTraceMaterial(bare).approximated).toBe(true);
    expect(PT_TRACE_FRAGMENT_GLSL).toContain("if (m4.w > 0.5) break;");
    expect(ptTraceComputeWgsl({ envFilterable: true })).toContain("if (m4.w > 0.5) { break; }");
  });

  it("reads GPU-only vertex streams back asynchronously and traces them when the data lands", async () => {
    const geometry = Geometry.litCube(1);
    const vb = geometry.vertexBuffer;
    const bytes = new Uint8Array(vb.data.slice(0));
    Object.defineProperty(vb, "ownership", { value: "borrowed" });
    let resolveRead!: (value: Uint8Array) => void;
    const reads: unknown[] = [];
    const builder = new PathTraceSceneBuilder(null, {
      atlasTileSize: 8, maxAtlasLayers: 4, maxTriangles: 1e6,
      readStream: (buffer) => { reads.push(buffer); return new Promise<Uint8Array>((r) => { resolveRead = r; }); }
    });
    const items: RenderItem[] = [{ geometry, material: new PBRMaterial() }];
    const first = builder.update(items, [], undefined).scene;
    expect(first.triangleCount).toBe(0);
    expect(builder.pendingGeometry).toBe(1);
    expect(builder.diagnostics().some((d) => d.startsWith("PATH_TRACE_GEOMETRY_READBACK_PENDING"))).toBe(true);
    expect(reads).toEqual([vb]);
    resolveRead(bytes);
    await Promise.resolve(); await Promise.resolve();
    const landed = builder.update(items, [], undefined);
    expect(landed.changed).toBe(true);
    expect(landed.scene.triangleCount).toBe(12);
    expect(tracePackedScene(landed.scene, [0, 0, 5], [0, 0, -1])?.t).toBeCloseTo(4.5, 4);
    expect(builder.pendingGeometry).toBe(0);
  });

  it("fences WebGL2 buffer readbacks instead of stalling, and falls back to readBuffer elsewhere", async () => {
    const calls: string[] = [];
    const gl = {
      COPY_READ_BUFFER: 1, COPY_WRITE_BUFFER: 2, STREAM_READ: 3, SYNC_GPU_COMMANDS_COMPLETE: 4, WAIT_FAILED: 5, ALREADY_SIGNALED: 6, CONDITION_SATISFIED: 7, TIMEOUT_EXPIRED: 8,
      createBuffer: () => ({}), bindBuffer: () => {}, bufferData: () => calls.push("bufferData"),
      copyBufferSubData: () => calls.push("copy"), fenceSync: () => { calls.push("fence"); return {}; }, flush: () => {},
      clientWaitSync: () => { calls.push("wait"); return calls.filter((c) => c === "wait").length > 1 ? 6 : 8; },
      getBufferSubData: (_t: number, _o: number, out: Uint8Array) => { calls.push("read"); out.fill(7); },
      deleteSync: () => {}, deleteBuffer: () => {}
    };
    const device = { withExternalContext: (action: (g: typeof gl) => unknown) => action(gl), readBuffer: () => { throw new Error("must not stall"); } };
    const out = await webgl2ReadBufferAsync(device as never, { handle: {} } as never, 8);
    expect(Array.from(out as Uint8Array)).toEqual([7, 7, 7, 7, 7, 7, 7, 7]);
    expect(calls).toEqual(["bufferData", "copy", "fence", "wait", "wait", "read"]);
    const plain = { readBuffer: () => new Uint8Array([1, 2]) };
    expect(webgl2ReadBufferAsync(plain as never, {} as never, 2)).toEqual(new Uint8Array([1, 2]));
  });

  it("traces each cameras.array / cameras.stereo view with its own tracer and display pass", () => {
    const device = new MockRenderDevice();
    const glue = createProductionPathTracer({ device } as never, () => {});
    const pt = rendererPathTrace({ name: "views" });
    const snap = scene().add(primitives.box({ size: [1, 1, 1] })).add(pt).toJSON();
    const left = perspectiveCamera([-0.1, 1, 5], [0, 0, 0]);
    const right = perspectiveCamera([0.1, 1, 5], [0, 0, 0]);
    const source = {
      renderItems: items(),
      postprocess: { v2: true, pipeline: { customPasses: [] } },
      views: [
        { id: "left", camera: left, viewport: { x: 0, y: 0, width: 16, height: 16 } },
        { id: "right", camera: right, viewport: { x: 16, y: 0, width: 16, height: 16 } },
        { id: "off", camera: right, viewport: { x: 0, y: 16, width: 8, height: 8 }, postprocess: false }
      ]
    } as never;
    const out = glue.prepare(source, snap, undefined, 32, 32) as { views: readonly { id: string; postprocess: unknown }[] };
    const ids = out.views.map((v) => (v.postprocess as { pipeline?: { customPasses: readonly { id: string }[] } } | false)).map((p) => p ? p.pipeline!.customPasses[0]!.id : "none");
    expect(ids[0]).toContain("@view:left");
    expect(ids[1]).toContain("@view:right");
    expect(ids[2]).toBe("none");
    glue.prepare(source, snap, undefined, 32, 32);
    const stats = pt.stats();
    expect(stats.views).toHaveLength(2);
    expect(stats.views!.map((v) => [v.width, v.frames])).toEqual([[16, 2], [16, 2]]);
    glue.dispose();
  });
});
