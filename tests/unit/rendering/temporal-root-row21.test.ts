/**
 * Audit row 21: TAA and motion blur on the root path.
 *
 *  - per-object velocity for static, instanced, skinned, morph, line and point geometry on the WebGL2 (mock) and
 *    WebGPU device-code paths, with every generated GLSL / WGSL variant compiled (glslangValidator / naga);
 *  - TAA kernels: YCoCg variance clipping, history reprojection and previous-depth disocclusion on both backends;
 *  - C-27 tier AA: Medium and High use MSAA, Ultra (or a request) TAA with the MSAA / SMAA coverage fallback;
 *  - motion blur and TAA spec -> pipeline uniforms;
 *  - diagnostics report TAA / motion blur from the executed stage trace, on both backends.
 */
import { withoutReactiveMotion } from "../../../packages/rendering/src/renderer/callOptions";
import { motionSceneDepth } from "../../../packages/rendering/src/renderer/motionSceneDepth";
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identityMat4, multiplyMat4, perspectiveMat4 } from "@aura3d/scene";
import "../../../packages/rendering/src/lanes/prd03";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Material } from "../../../packages/rendering/src/Material";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { MockRenderDevice, type RenderTarget } from "../../../packages/rendering/src/RenderDevice";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { blurAloneReadsVelocity, motionBlurShutter, postReadsReactive } from "../../../packages/rendering/src/renderer/PostprocessExecution";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { VelocityHistory, sharedVelocityMotionInputs, withMotionCopies } from "../../../packages/rendering/src/forward/Velocity";
import { ObjectMotionPalettes, OBJECT_MOTION_SHADER, objectMotionPointQuads, objectMotionRigidShader, objectMotionShader, renderObjectMotion, rigidMotionCull, settledForBlur, settledGroupForBlur, type ObjectMotionFeatures } from "../../../packages/rendering/src/renderer/ObjectMotionPass";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { TAA_RESOLVE_GLSL } from "../../../packages/rendering/src/post/shaders/taa.glsl";
import { MB_TILE_MAX_GLSL, MB_NEIGHBOR_GLSL, MB_RECONSTRUCT_GLSL } from "../../../packages/rendering/src/post/shaders/motionBlur.glsl";
import { WEBGPU_TAA_V2_RESOLVE_FRAGMENT, webgpuTaaResolveUniforms } from "../../../packages/rendering/src/webgpu/WebGPUTemporal";
import { WEBGPU_MOTION_TILE_MAX_FRAGMENT, webgpuMotionTileUniforms } from "../../../packages/rendering/src/webgpu/WebGPUDepthEffects";
import { resolveWebGPUMotionBlur } from "../../../packages/rendering/src/webgpu/WebGPUDepthEffectRequests";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { resolvePostAntiAlias } from "../../../packages/rendering/src/post/PostAntiAlias";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { createProductionRuntimePostprocessObservation, executedTemporalStages } from "../../../packages/engine/src/agent-api/compiler/observations";
import { createRendererDiagnosticReport } from "../../../packages/engine/src/agent-api/rendererDiagnostics";
import { resolveVisualDefaults } from "../../../packages/engine/src/agent-api/visualDefaultOptions";
import { effects, primitives, scene } from "@aura3d/engine";
import { Prd03PostSurface, latestSubmittedPostprocess, recordAuthoredPostContext, resetAuthoredPostContext, resetSubmittedPostprocess } from "../../../packages/engine/src/agent-api/postBridge";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { RenderDeviceDiagnostics } from "../../../packages/rendering/src/RenderDevice";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import type { TextureBinding } from "../../../packages/rendering/src/TextureBinding";

const glslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).error === undefined;
const naga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
const id = () => Float32Array.from(identityMat4());
const translate = (x: number, y = 0, z = 0) => { const out = id(); out[12] = x; out[13] = y; out[14] = z; return out; };
const mul = (a: ArrayLike<number>, b: ArrayLike<number>) => Float32Array.from(multiplyMat4(Array.from(a) as never, Array.from(b) as never));
const v2Flags = { values: {}, on: (flag: string) => flag === "A3D_QR_POST" };

function skinnedGeometry(): Geometry {
  const buffer = new VertexBuffer(VertexFormat.P3J4W4, 3);
  [[0, 0, 0], [1, 0, 0], [0, 1, 0]].forEach((p, v) => {
    buffer.setAttribute(v, "position", p); buffer.setAttribute(v, "joints", [0, 1, 0, 0]); buffer.setAttribute(v, "weights", [0.5, 0.5, 0, 0]);
  });
  return new Geometry(buffer, null, "triangles");
}
function topologyGeometry(topology: "lines" | "points"): Geometry {
  const buffer = new VertexBuffer(VertexFormat.P3, 2);
  buffer.floats.set([0, 0, 0, 1, 1, 0]);
  return new Geometry(buffer, null, topology);
}

/** One draw per geometry kind, moving between frame 1 and frame 2. */
function contentKinds(frame: 1 | 2, shared: { skin: Geometry; lines: Geometry; points: Geometry; keys: Record<string, object> }): RenderItem[] {
  const x = frame === 1 ? 0 : 0.5;
  const pointMaterial = new Material({ shaderKey: "unlit", parameters: { u_pointSize: 6 } });
  return [
    { geometry: Geometry.triangle(), label: "static", modelMatrix: translate(0), temporalObjectKey: shared.keys.static! },
    { geometry: Geometry.triangle(), label: "rigid", modelMatrix: translate(x), temporalObjectKey: shared.keys.rigid! },
    { geometry: Geometry.triangle(), label: "instanced", temporalObjectKey: shared.keys.instanced!,
      instanceTransforms: new Float32Array([...translate(x), ...translate(-x)]) },
    { geometry: shared.skin, label: "skinned", temporalObjectKey: shared.keys.skinned!,
      skinning: { jointCount: 2, matrices: new Float32Array([...id(), ...translate(frame === 1 ? 0 : 2)]) } },
    { geometry: Geometry.triangle(), label: "morph", temporalObjectKey: shared.keys.morph!,
      morphTargets: [{ positions: [[0, 0, 1], [0, 0, 1], [0, 0, 1]] }], morphWeights: [frame === 1 ? 0 : 1] },
    { geometry: shared.lines, label: "lines", temporalObjectKey: shared.keys.lines! },
    { geometry: shared.points, label: "points", temporalObjectKey: shared.keys.points!, material: pointMaterial }
  ] as RenderItem[];
}

const FEATURES: readonly [boolean, ObjectMotionFeatures][] = [
  [false, { skin: 4 }], [false, { skin: 8 }], [true, { staticInstances: true }],
  [false, { overlay: true }], [true, { overlay: true, staticInstances: true }], [false, { overlay: true, skin: 8 }]
];

function withKind<T extends object>(device: T, kind: "webgl2" | "webgpu"): T {
  Object.defineProperty(device, "kind", { value: kind, configurable: true });
  return device;
}

function compileGlsl(label: string, vertex: string, fragment: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-row21-glsl-"));
  try {
    writeFileSync(join(dir, `${label}.vert`), vertex);
    writeFileSync(join(dir, `${label}.frag`), fragment);
    const result = spawnSync("glslangValidator", ["-l", `${label}.vert`, `${label}.frag`], { cwd: dir, encoding: "utf8" });
    expect(result.status, `${label}\n${result.stdout}${result.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function compileGlslFragment(label: string, fragment: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-row21-frag-"));
  try {
    writeFileSync(join(dir, `${label}.frag`), fragment);
    const result = spawnSync("glslangValidator", [`${label}.frag`], { cwd: dir, encoding: "utf8" });
    expect(result.status, `${label}\n${result.stdout}${result.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function validateWgsl(label: string, code: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-row21-wgsl-"));
  try {
    const file = join(dir, `${label}.wgsl`);
    writeFileSync(file, code);
    const result = spawnSync("naga", [file], { encoding: "utf8" });
    expect(result.status, `${label}\n${result.stdout}${result.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function captureWebGpuModules(): Promise<{ device: WebGPUDevice; modules: string[] }> {
  const modules: string[] = [];
  const native = {
    queue: { writeBuffer() {}, submit() {} },
    createBuffer() { return { destroy() {} }; },
    createShaderModule({ code }: { code: string }) { modules.push(code); return {}; },
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
  return { device, modules };
}

describe("row 21: per-object velocity for every geometry kind", () => {
  for (const kind of ["webgl2", "webgpu"] as const) {
    it(`${kind}: the renderer-owned motion pass reprojects static, instanced, skinned and morph draws; lines and points are reactive`, () => {
      const device = withKind(new MockRenderDevice(), kind);
      setRendererQrFlags(v2Flags, device);
      device.beginFrame(8, 8);
      const owner = new TemporalHistory();
      const shared = { skin: skinnedGeometry(), lines: topologyGeometry("lines"), points: topologyGeometry("points"),
        keys: { static: {}, rigid: {}, instanced: {}, skinned: {}, morph: {}, lines: {}, points: {} } };
      const projection = Float32Array.from(perspectiveMat4(1, 1, 0.25, 100));
      const vp = mul(projection, translate(0, 0, -5));
      const options = (frameId: number) => ({ viewId: "v", frameId, motion: "renderer" as const, projection, depthNear: 0.25 });
      try {
        owner.prepare(device, 8, 8, contentKinds(1, shared), vp, options(1));
        owner.commit("v", 1);
        const second = owner.prepare(device, 8, 8, contentKinds(2, shared), vp, options(2));
        // Exact object motion: no camera-only source and no unsupported content of any kind.
        expect(second.v2!.motionSource).toBe("object");
        expect(second.v2!.previousDepth).toBe("object-velocity");
        expect(second.v2!.unsupportedMotion).toEqual([]);
        expect(second.velocity.label).toBe("renderer-temporal-object-velocity");
        const materials = (owner as unknown as { views: Map<unknown, { materials: Material[] }> }).views.get("v")!.materials;
        const velocity = materials.filter(material => material.getParameter("u_a3dMotionPass") === 0);
        const reactive = materials.filter(material => material.getParameter("u_a3dMotionPass") === 1);
        // Five triangle draws write velocity. Only lines and points mark reactive: they test the depth the velocity
        // pass stored, so the opaque draws are not repeated into the reactive target.
        // The rigid and instanced ones go straight to the device through the rigid program, without a material each.
        const rigidDraws = device.drawCommands.filter(command => command.uniforms?.has("u_a3dMotionPreviousDepthRow")).slice(-3);
        expect(rigidDraws.map(command => command.label)).toEqual(["object-motion:static", "object-motion:rigid", "object-motion:instanced"]);
        expect(velocity).toHaveLength(2);
        expect(reactive).toHaveLength(2);
        expect(reactive.every(material => material.getParameter("u_a3dMotionReactive") === 1)).toBe(true);
        const depth = reactive[0]!.getParameter("u_a3dMotionDepth") as TextureBinding;
        expect(depth.texture).toBe(second.velocity.depthTexture);
        expect(reactive.some(material => material.getParameter("u_a3dMotionPointSize") === 6)).toBe(true);
        // Skinned and morphed draws reproject their deformed previous pose.
        expect(velocity.filter(material => material.getParameter("u_a3dMotionDeformed") === 1)).toHaveLength(2);
        // The rigid mover pairs its current transform with last frame's.
        const [still, moved] = rigidDraws.map(command => command.uniforms!);
        const at = (uniforms: ReadonlyMap<string, unknown>, name: string) => Array.from(uniforms.get(name) as Float32Array);
        const p = projection[0]!;
        expect(at(moved!, "u_a3dMotionRaster")[12]! - at(moved!, "u_a3dMotionPrevious")[12]!).toBeCloseTo(0.5 * p, 6);
        expect(at(still!, "u_a3dMotionRaster")).toEqual(at(still!, "u_a3dMotionPrevious"));
        // Previous linear depth of the origin is 5: the z and w rows of the previous view transform.
        expect(-at(moved!, "u_a3dMotionPreviousDepthRow")[3]! / at(moved!, "u_a3dMotionPreviousWRow")[3]!).toBeCloseTo(5, 5);
        // Instanced draws reproject through per-instance previous matrices (their own program variant on WebGPU).
        const keys = velocity.map(material => material.shaderKey);
        // The skinned draw keeps its own geometry and skins both poses on the GPU; the morph draw deforms on the CPU.
        expect(keys).toContain("renderer-object-motion-1-0-skin4");
        const skinned = velocity.find(material => material.shaderKey.endsWith("-skin4"))!;
        const palette = (skinned.getParameter("u_a3dMotionPalette") as TextureBinding).texture!;
        expect([palette.width, palette.height]).toEqual([8, 2]);
        // Joint 1, x translation: 2 now, 0 last frame.
        const texels = palette.data as Float32Array;
        expect([texels[32 + 12], texels[32 + 16 + 12]]).toEqual([2, 0]);
        if (kind === "webgpu") {
          expect(keys).toContain("renderer-object-motion-1-0");
          // Points are expanded to screen-sized quads (no point-size raster on WebGPU) and drawn with the point variant.
          expect(reactive.map(material => material.shaderKey)).toContain("renderer-object-motion-0-0-pt-over");
        } else {
          expect(new Set(keys)).toEqual(new Set(["renderer-object-motion", "renderer-object-motion-1-0-skin4"]));
        }
      } finally {
        owner.dispose(); shared.skin.dispose(); shared.lines.dispose(); shared.points.dispose(); device.dispose();
      }
    });
  }

  it("motion blur alone reads no reactive surface: the pass then skips the reactive target and the draws that only mark it", () => {
    const device = withKind(new MockRenderDevice(), "webgpu");
    setRendererQrFlags(v2Flags, device);
    device.beginFrame(8, 8);
    const owner = new TemporalHistory();
    const shared = { skin: skinnedGeometry(), lines: topologyGeometry("lines"), points: topologyGeometry("points"),
      keys: { static: {}, rigid: {}, instanced: {}, skinned: {}, morph: {}, lines: {}, points: {} } };
    const projection = Float32Array.from(perspectiveMat4(1, 1, 0.25, 100));
    const vp = mul(projection, translate(0, 0, -5));
    const options = (frameId: number) => ({ viewId: "v", frameId, motion: "renderer" as const, projection, depthNear: 0.25, deferMotion: true });
    try {
      withoutReactiveMotion(owner, () => owner.renderDeferredMotion(owner.prepare(device, 8, 8, contentKinds(1, shared), vp, options(1)).velocity, undefined));
      owner.commit("v", 1);
      const items = contentKinds(2, shared);
      const second = owner.prepare(device, 8, 8, items, vp, options(2));
      const targets: unknown[] = [];
      const set = device.setRenderTarget.bind(device);
      device.setRenderTarget = (target) => { targets.push(target); return set(target); };
      withoutReactiveMotion(owner, () => owner.renderDeferredMotion(second.velocity, undefined));
      expect(targets).toContain(second.velocity);
      expect(targets).not.toContain(second.v2!.reactive);
      const materials = (owner as unknown as { views: Map<unknown, { materials: Material[] }> }).views.get("v")!.materials;
      expect(materials.filter(material => material.getParameter("u_a3dMotionPass") === 1)).toHaveLength(0);
      // Without jitter the scene draws the caller's own items, not a copy of each.
      expect(second.renderItems.length).toBe(7);
      expect(second.renderItems.every((item, index) => item === items[index])).toBe(true);
      // Velocity itself is complete: the same opaque draws as with a reactive reader.
      expect(materials.filter(material => material.getParameter("u_a3dMotionPass") === 0)).toHaveLength(2);
    } finally {
      owner.dispose(); shared.skin.dispose(); shared.lines.dispose(); shared.points.dispose(); device.dispose();
    }
  });

  it("a rigid object skips its velocity draw for motion blur only when its own motion is under half a pixel or it is out of view", () => {
    const geometry = topologyGeometry("points");
    const view = mul(Float32Array.from(perspectiveMat4(1, 1, 0.25, 100)), translate(0, 0, -5));
    const camera = { unjittered: view, previous: view } as never;
    const settled = (model: Float32Array, previousModel: Float32Array, cam = camera) =>
      settledForBlur({ geometry, modelMatrix: model } as never, { model, previousModel }, cam, 1000, 1000);
    // One pixel at 5 m is 2 * 5 * tan(0.5) / 1000 = 0.0055 m here.
    expect(settled(translate(0.0015, 0, 0), translate(0, 0, 0))).toBe(true);
    expect(settled(translate(0.01, 0, 0), translate(0, 0, 0))).toBe(false);
    // The same step far away is under half a pixel; a camera that moved is not the object's own motion.
    expect(settled(translate(0.01, 0, -40), translate(0, 0, -40))).toBe(true);
    expect(settled(translate(0, 0, 0), translate(0, 0, 0), { unjittered: view, previous: mul(view, translate(0.5, 0, 0)) } as never)).toBe(true);
    // Fast, but entirely outside the view; and behind the camera's near side it is kept while any part can show.
    expect(settled(translate(60, 0, 0), translate(59, 0, 0))).toBe(true);
    expect(settled(translate(0, 0, 5), translate(0.1, 0, 5))).toBe(false);
    // A short shutter shows a part of the motion: 1.8 pixels a frame at 0.12 is 0.2 pixels of blur, at 0.5 it is 0.9.
    const shown = (shutter: number) => settledForBlur({ geometry, modelMatrix: translate(0.01, 0, 0) } as never, { model: translate(0.01, 0, 0), previousModel: translate(0, 0, 0) }, camera, 1000, 1000, shutter);
    expect([0, 0.12, 0.5, 1, 4].map(shown)).toEqual([true, true, false, false, false]);
    // Instances have no single box.
    expect(settledForBlur({ geometry, instanceTransforms: translate(0, 0, 0) } as never, { model: translate(0, 0, 0), previousModel: translate(0, 0, 0) }, camera, 1000, 1000)).toBe(false);
    geometry.dispose();
  });

  it("a group skips its velocity draw for motion blur only when the exact test skips each of its instances", () => {
    let state = 7;
    const random = (from: number, to: number) => { state = (state * 48271) % 2147483647; return from + (to - from) * state / 2147483647; };
    const turn = (angle: number, size: number) => { const c = Math.cos(angle) * size, s = Math.sin(angle) * size; return Float32Array.of(c, 0, -s, 0, 0, size, 0, 0, s, 0, c, 0, 0, 0, 0, 1); };
    const geometry = topologyGeometry("points");
    const projection = Float32Array.from(perspectiveMat4(1, 16 / 9, 0.25, 400));
    let skipped = 0, drawn = 0;
    for (let round = 0; round < 4000; round += 1) {
      const model = mul(translate(random(-3, 3), random(-3, 3), random(-3, 3)), turn(random(0, 6), random(0.5, 2)));
      const geometryMatrix = mul(translate(random(-1, 1), random(-1, 1), 0), turn(random(0, 6), random(0.2, 2)));
      const camera = { unjittered: mul(projection, mul(turn(random(-0.02, 0.02), 1), translate(random(-0.2, 0.2), 0, -random(2, 60)))),
        previous: mul(projection, translate(0, 0, -random(2, 60))) } as never;
      const speed = 10 ** random(-4, 0), count = 1 + Math.floor(random(0, 3)), spread = round % 2 ? 6 : 80;
      const now = new Float32Array(count * 16), before = new Float32Array(count * 16);
      for (let i = 0; i < count; i += 1) {
        const place = translate(random(-spread, spread), random(-spread / 2, spread / 2), random(-20, 20)), angle = random(0, 6), size = random(0.2, 3);
        now.set(mul(place, turn(angle, size)), i * 16);
        before.set(mul(mul(translate(random(-speed, speed), random(-speed, speed), random(-speed, speed)), place), turn(angle + random(-speed, speed), size)), i * 16);
      }
      const shutter = random(0.05, 1);
      if (!settledGroupForBlur({ geometry, geometryMatrix, instanceTransforms: now } as never, { model, previousModel: model, previousInstanceTransforms: before }, camera, 1280, 720, shutter)) { drawn += 1; continue; }
      skipped += 1;
      for (let i = 0; i < count; i += 1) {
        const part = (all: Float32Array) => mul(model, all.subarray(i * 16, i * 16 + 16));
        expect(settledForBlur({ geometry, geometryMatrix } as never, { model: part(now), previousModel: part(before) }, camera, 1280, 720, shutter)).toBe(true);
      }
    }
    expect(skipped).toBeGreaterThan(500);
    expect(drawn).toBeGreaterThan(500);
    const still = translate(0, 0, -5), group = { geometry, instanceTransforms: still } as never, view = { unjittered: projection, previous: projection } as never;
    expect(settledGroupForBlur(group, { model: id(), previousModel: id(), previousInstanceTransforms: still }, view, 1280, 720)).toBe(true);
    // No previous instances, another count or a base that moved: drawn.
    expect(settledGroupForBlur(group, { model: id(), previousModel: id() }, view, 1280, 720)).toBe(false);
    expect(settledGroupForBlur(group, { model: id(), previousModel: id(), previousInstanceTransforms: new Float32Array(32) }, view, 1280, 720)).toBe(false);
    expect(settledGroupForBlur(group, { model: id(), previousModel: translate(0.1), previousInstanceTransforms: still }, view, 1280, 720)).toBe(false);
    geometry.dispose();
  });

  it("draws the faces the scene draws: mirrored models swap them, instances draw both", () => {
    const item = (cullMode: "none" | "front" | "back", scale = 1, extra: object = {}) =>
      rigidMotionCull({ material: new Material({ shaderKey: "x", renderState: { cullMode } }), modelMatrix: [scale, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], ...extra } as never);
    expect([item("back"), item("front"), item("none")]).toEqual(["back", "front", "none"]);
    expect([item("back", -1), item("front", -1), item("none", -1)]).toEqual(["front", "back", "none"]);
    expect(item("back", 1, { instanceTransforms: new Float32Array(16) })).toBe("none");
  });

  it("motion blur's shutter is scaled as its stage scales velocity, and unknown while anything else reads the velocity", () => {
    expect(motionBlurShutter({ pipeline: { motionBlur: { shutter: 0.12 } }, motionBlur: { scale: 9 } } as never, 1 / 120)).toBeCloseTo(0.24, 6);
    expect(motionBlurShutter({ pipeline: { motionBlur: { timeScale: 0.5 } } } as never, 1 / 60)).toBeCloseTo(0.25, 6);
    expect(motionBlurShutter({ motionBlur: { scale: 0.3 } } as never, 1 / 60)).toBeCloseTo(0.3, 6);
    expect(motionBlurShutter({ taa: {}, motionBlur: { scale: 0.3 } } as never, 1 / 60)).toBeUndefined();
  });

  it("only TAA and custom passes with a reactive input read the reactive surface", () => {
    expect(postReadsReactive({ motionBlur: {} } as never)).toBe(false);
    expect(postReadsReactive({ taa: {}, motionBlur: {} } as never)).toBe(true);
    // Half-float velocity is for motion blur as the only reader.
    expect(blurAloneReadsVelocity({ motionBlur: {} } as never)).toBe(true);
    expect(blurAloneReadsVelocity({ taa: {}, motionBlur: {} } as never)).toBe(false);
    for (const input of ["velocity", "previousDepth", "reactive"]) {
      expect(blurAloneReadsVelocity({ motionBlur: {}, pipeline: { customPasses: [{ id: "t.v", inputs: ["color", input] }] } } as never)).toBe(false);
    }
    const pass = { id: "t.reactive", inputs: ["color", "reactive"] };
    expect(postReadsReactive({ motionBlur: {}, pipeline: { customPasses: [pass] } } as never)).toBe(true);
    expect(postReadsReactive({ motionBlur: {}, pipeline: { customPasses: [{ ...pass, postScopeMatches: () => false }] } } as never)).toBe(false);
  });

  it("previous instance matrices feed the instanced draw directly from the view history", () => {
    const device = new MockRenderDevice();
    setRendererQrFlags(v2Flags, device);
    device.beginFrame(8, 8);
    const history = new VelocityHistory();
    const library = new ShaderLibrary();
    library.register(OBJECT_MOTION_SHADER);
    const key = {};
    const instanced = (x: number): RenderItem => ({ geometry: Geometry.triangle(), label: "i", temporalObjectKey: key,
      instanceTransforms: new Float32Array([...translate(x), ...translate(2 * x)]) } as RenderItem);
    const targets = [0, 1].map(() => device.createRenderTarget({ width: 8, height: 8, format: "rgba16f", depth: true }));
    try {
      history.prepare(id(), [0, 0], 1, id());
      history.prepareItem(instanced(0));
      history.commit(1);
      const matrices = history.prepare(id(), [0, 0], 2, id());
      const prepared = history.prepareItem(instanced(1));
      const result = renderObjectMotion(device, library, targets[0]!, targets[1]!, [prepared], { matrices, jitterClip: [0, 0] }, 8, 8);
      expect(result.unsupported).toEqual([]);
      expect(result.velocityDraws).toBe(1);
      expect(result.reactiveDraws).toBe(0);
      for (const material of result.materials) material.dispose();
      const streams = () => device.drawCommands.at(-1)!.instanceAttributes!.filter(attribute => attribute.shaderName.startsWith("a_a3dPrevInstance"));
      // The four previous-matrix columns share one interleaved buffer.
      const previousBuffer = streams()[0]!.buffer;
      const currentBuffer = device.drawCommands.at(-1)!.instanceAttributes!.find(attribute => attribute.shaderName === "a_instanceMatrix0")!.buffer;
      expect(previousBuffer).not.toBe(currentBuffer);
      expect(device.drawCommands.at(-1)!.instanceCount).toBe(2);
      expect(streams()).toHaveLength(4);
      expect(new Set(streams().map(attribute => attribute.buffer)).size).toBe(1);
      expect(streams().map(attribute => attribute.offset)).toEqual([0, 16, 32, 48]);
      // Instances that did not move bind no previous matrices at all.
      history.commit(2);
      const still = history.prepare(id(), [0, 0], 3, id());
      const resting = renderObjectMotion(device, library, targets[0]!, targets[1]!, [history.prepareItem(instanced(1))], { matrices: still, jitterClip: [0, 0] }, 8, 8);
      expect(device.drawCommands.at(-1)!.shader!.label).toBe("renderer-object-motion-rigid-still");
      expect(streams()).toHaveLength(0);
      for (const material of resting.materials) material.dispose();
    } finally { for (const target of targets) target.dispose(); device.dispose(); }
  });

  it("instances that keep moving upload one set of matrices a frame: last frame's current buffer is the previous one", () => {
    const device = new MockRenderDevice();
    const palettes = new ObjectMotionPalettes(), key = {};
    const uploads: { buffer: unknown; x: number }[] = [];
    const update = device.updateBuffer.bind(device);
    device.updateBuffer = (buffer, offset, data) => { uploads.push({ buffer, x: (data as Float32Array)[12]! }); update(buffer, offset, data); };
    const frame = (now: number, before?: number) => {
      uploads.length = 0;
      palettes.beginFrame();
      const pair = palettes.instances(device, key, translate(now), before === undefined ? undefined : translate(before));
      // Primitives of one object share the pair.
      expect(palettes.instances(device, key, translate(now), before === undefined ? undefined : translate(before))).toEqual(pair);
      return pair;
    };
    const first = frame(1);
    const second = frame(2, 1);
    expect(second).toEqual([first[1], first[0]]);
    expect(uploads).toEqual([{ buffer: second[0], x: 2 }]);
    const third = frame(3, 2);
    expect(third).toEqual([second[1], second[0]]);
    expect(uploads).toEqual([{ buffer: third[0], x: 3 }]);
    frame(3);
    expect(uploads).toEqual([]);
    palettes.dispose(); device.dispose();
  });

  it("a multisampled scene is resolved for the motion pass, so what stands still is not drawn again", () => {
    for (const kind of ["webgl2", "webgpu"] as const) {
      const device = withKind(new MockRenderDevice(), kind);
      device.beginFrame(8, 8);
      const scene = device.createRenderTarget({ width: 8, height: 8, format: "rgba16f", depth: "texture", sampleCount: 4 }) as RenderTarget;
      const copy = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" });
      const velocity = device.createRenderTarget({ width: 8, height: 8, format: "rgba32f", depth: "texture" });
      if (kind === "webgpu") {
        Object.defineProperty(scene, "multisampledDepthTexture", { value: scene.depthTexture ?? copy.depthTexture });
        Object.assign(device, { drawChecked: (command: never) => device.draw(command) });
        device.getDepthConvention = () => ({ mode: "standard", clearValue: 1, compare: "less-equal", clipRange: "zero-to-one" }) as never;
      }
      const depth = motionSceneDepth(device, scene, velocity, () => copy);
      const resolves = device.drawCommands.filter(command => command.label === "prd01-scene-depth-resolve");
      expect(depth, kind).toBe(kind === "webgpu" ? copy.depthTexture : scene.depthTexture);
      expect(depth, kind).toBeDefined();
      expect(resolves, kind).toHaveLength(kind === "webgpu" ? 1 : 0);
      if (kind === "webgpu") {
        // A target that counts its depth writes (the WebGPU device's) is resolved again only after one.
        const count = (): number => { motionSceneDepth(device, scene, velocity, () => copy); return device.drawCommands.filter(command => command.label === "prd01-scene-depth-resolve").length; };
        Object.assign(scene, { depthWrites: 3 });
        expect([count(), count()]).toEqual([2, 2]);
        Object.assign(scene, { depthWrites: 4 });
        expect([count(), count()]).toEqual([3, 3]);
      }
      device.endFrame(); device.dispose();
    }
  });

  it("a moving rigid draw folds its geometry matrix, keeps its draw range and jitter, and builds no material", () => {
    const device = new MockRenderDevice();
    device.beginFrame(8, 8);
    const history = new VelocityHistory();
    const library = new ShaderLibrary();
    library.register(OBJECT_MOTION_SHADER);
    const key = {}, geometry = Geometry.triangle();
    const item = (x: number, y: number): RenderItem => ({ geometry, label: "r", temporalObjectKey: key, modelMatrix: translate(x), geometryMatrix: translate(0, y), drawRange: { start: 0, count: 3 } } as RenderItem);
    const targets = [device.createRenderTarget({ width: 8, height: 8, format: "rgba32f", depth: "texture" }), device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: false })];
    try {
      history.prepare(id(), [0, 0], 1, id());
      history.prepareItem(item(0, 2));
      history.commit(1);
      const matrices = history.prepare(id(), [0.25, -0.5], 2, id());
      const result = renderObjectMotion(device, library, targets[0]!, targets[1]!, [history.prepareItem(item(3, 2))], { matrices, jitterClip: [0.25, -0.5] }, 8, 8);
      expect(result.velocityDraws).toBe(1);
      // Neither the background nor a rigid draw builds a material.
      expect(result.materials).toHaveLength(0);
      const command = device.drawCommands.at(-1)!;
      expect(command.label).toBe("object-motion:r");
      expect([command.indexCount ?? command.vertexCount, command.renderState?.cullMode, command.renderState?.depthWrite]).toEqual([3, "none", true]);
      expect(Array.from(command.uniforms!.get("u_a3dMotionRaster") as Float32Array).slice(12, 14)).toEqual([3.25, 1.5]);
      expect(Array.from(command.uniforms!.get("u_a3dMotionPrevious") as Float32Array).slice(12, 14)).toEqual([0, 2]);
      expect(Array.from(command.uniforms!.get("u_a3dMotionJitter") as Float32Array)).toEqual([0.25, -0.5]);
      for (const material of result.materials) material.dispose();
    } finally { for (const target of targets) target.dispose(); device.dispose(); }
  });

  it("motion blur over the drawn scene leaves out instances whose number changed; the reactive mask still needs them", () => {
    const device = new MockRenderDevice();
    device.beginFrame(8, 8);
    const history = new VelocityHistory(), library = new ShaderLibrary(), key = {}, geometry = Geometry.triangle();
    library.register(OBJECT_MOTION_SHADER);
    const item = (count: number, at: number): RenderItem => ({ geometry, label: "pool", temporalObjectKey: key, modelMatrix: id(),
      instanceTransforms: Float32Array.from(Array.from({ length: count }, (_, i) => Array.from(translate((i + at) * 0.2))).flat()) } as RenderItem);
    const targets = [device.createRenderTarget({ width: 8, height: 8, format: "rgba32f", depth: "texture" }), device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" })];
    const scene = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" }), depth = { texture: scene.depthTexture! };
    const pass = (frame: number, count: number, at: number, reactiveRead: boolean, sceneDepth: typeof depth | null = depth) => {
      const matrices = history.prepare(id(), [0, 0], frame, id());
      const result = renderObjectMotion(device, library, targets[0]!, targets[1]!, [history.prepareItem(item(count, at))], { matrices, jitterClip: [0, 0] }, 1000, 1000, undefined, sceneDepth ?? undefined, reactiveRead);
      for (const material of result.materials) material.dispose();
      history.commit(frame);
      return result.velocityDraws;
    };
    try {
      pass(1, 2, 0, false);
      expect(pass(2, 3, 0, false)).toBe(0); // one more: nothing to compare with
      expect(pass(3, 3, 1, false)).toBe(1); // the same number, moved
      expect(pass(4, 2, 0, true)).toBe(1);
      expect(pass(5, 3, 0, false, null)).toBe(1); // without the scene's depth every surface draws
    } finally { for (const target of [...targets, scene]) target.dispose(); geometry.dispose(); device.dispose(); }
  });

  it("a blur-only history reuses its instance copies without letting go of the previous frame", () => {
    const history = new VelocityHistory(), key = {}, geometry = Geometry.triangle();
    const at = (x: number) => Float32Array.from([...translate(x), ...translate(x + 1)]);
    const item = (value: Float32Array): RenderItem => ({ geometry, temporalObjectKey: key, modelMatrix: id(), instanceTransforms: value } as RenderItem);
    const seen = new Set<unknown>();
    let last: number | undefined;
    const step = (frame: number, x: number) => {
      history.prepare(id(), [0, 0], frame, id());
      const inputs = sharedVelocityMotionInputs(withMotionCopies(history, () => history.prepareItem(item(at(x)))))!;
      expect(Array.from(inputs.previousInstanceTransforms!)).toEqual(Array.from(at(last ?? x)));
      expect(inputs.instancesUnchanged).toBe(last === undefined || last === x);
      seen.add(inputs.previousInstanceTransforms);
      // The same key again within the frame is compared with what the first pass stored.
      expect(() => withMotionCopies(history, () => history.prepareItem(item(at(x + 9))))).toThrow(/conflicting deformation or instance/);
      expect(() => withMotionCopies(history, () => history.prepareItem(item(at(x))))).not.toThrow();
      history.commit(frame);
      last = x;
    };
    for (const [frame, x] of [0, 1, 2, 2, 2, 3, 4, 5, 5, 6].entries()) step(frame + 1, x);
    expect(seen.size).toBeLessThanOrEqual(3);
    // A frame drawn again compares with the same frame before it.
    history.prepare(id(), [0, 0], 20, id());
    withMotionCopies(history, () => history.prepareItem(item(at(7))));
    history.commit(20);
    expect(history.rewind()).toBe(true);
    step(21, 7);
    // A cancelled frame leaves the committed one as it was.
    history.prepare(id(), [0, 0], 22, id());
    withMotionCopies(history, () => history.prepareItem(item(at(50))));
    history.cancel(22);
    step(23, 8);
    history.prepare(id(), [0, 0], 24, id());
    expect(() => withMotionCopies(history, () => history.prepareItem(item(Float32Array.from([...translate(1), ...translate(NaN)]))))).toThrow(/finite/);
    geometry.dispose();
  });

  it("expands WebGPU points into six-vertex quads that honour the index buffer and draw range", () => {
    const buffer = new VertexBuffer(VertexFormat.P3, 3);
    buffer.floats.set([0, 0, 0, 1, 2, 3, 4, 5, 6]);
    const source = new Geometry(buffer, new IndexBuffer(new Uint16Array([2, 1, 0]), 3), "points");
    source.drawRange = { start: 0, count: 2 };
    const quads = objectMotionPointQuads(source);
    try {
      expect(quads.topology).toBe("triangles");
      expect(quads.vertexBuffer.vertexCount).toBe(12);
      const data = Array.from(quads.vertexBuffer.floats);
      // First quad is vertex 2 (4,5,6) with corners (0,0) (0,1) (1,0) (1,0) (0,1) (1,1).
      expect(data.slice(0, 6)).toEqual([4, 5, 6, 0, 0, 0]);
      expect(data.slice(30, 36)).toEqual([4, 5, 6, 1, 1, 0]);
      expect(data.slice(36, 39)).toEqual([1, 2, 3]);
    } finally { quads.dispose(); source.dispose(); }
  });

  it.runIf(glslang)("compiles every GLSL object-motion variant (rigid, deformed, instanced, deformed+instanced)", () => {
    for (const deformed of [false, true]) for (const instanced of [false, true]) {
      const shader = objectMotionShader(`motion-${Number(deformed)}${Number(instanced)}`, deformed, instanced);
      expect(shader.vertex).toContain("gl_PointSize = clamp(pointPixels, 1.0, 256.0);");
      compileGlsl(`motion${Number(deformed)}${Number(instanced)}`, shader.vertex, shader.fragment);
    }
    for (const [index, [instanced, features]] of FEATURES.entries()) {
      const shader = objectMotionShader(`motion-f${index}`, Boolean(features.skin), instanced, undefined, false, features);
      compileGlsl(`motionf${index}`, shader.vertex, shader.fragment);
    }
    const still = objectMotionShader("motion-scene-depth", false, false, undefined, false, { sceneDepth: true });
    compileGlsl("motionscene", still.vertex, still.fragment);
    for (const instances of ["none", "still", "moving"] as const) {
      const rigid = objectMotionRigidShader(instances);
      compileGlsl(`motionrigid${instances}`, rigid.vertex, rigid.fragment);
    }
  });

  it.runIf(naga)("validates every WGSL object-motion variant through the WebGPU device's portable binding injection", async () => {
    const { device, modules } = await captureWebGpuModules();
    try {
      for (const deformed of [false, true]) for (const instanced of [false, true]) for (const point of [false, true]) {
        const shader = objectMotionShader(`motion-${Number(deformed)}${Number(instanced)}${Number(point)}`, deformed, instanced, undefined, point);
        device.createShaderProgram({ ...shader, label: shader.name } as never);
      }
      for (const [index, [instanced, features]] of FEATURES.entries()) {
        const shader = objectMotionShader(`motion-f${index}`, Boolean(features.skin), instanced, undefined, false, features);
        device.createShaderProgram({ ...shader, label: shader.name } as never);
        // WebGPU rejects a pipeline whose vertex stage declares a stream the draw does not bind.
        const inputs = [...shader.webgpu!.vertex.matchAll(/@location\(\d+\) (a_\w+)/g)].map(match => match[1]);
        const joints = features.skin ? ["a_joints", "a_weights", ...(features.skin === 8 ? ["a_joints1", "a_weights1"] : [])] : [];
        const matrices = instanced ? [0, 1, 2, 3].flatMap(i => [`a_instanceMatrix${i}`]) : [];
        expect(inputs).toEqual(["a_position", ...joints, ...matrices]);
      }
      const still = objectMotionShader("motion-scene-depth", false, false, undefined, false, { sceneDepth: true });
      device.createShaderProgram({ ...still, label: still.name } as never);
      for (const instances of ["none", "still", "moving"] as const) {
        const rigid = objectMotionRigidShader(instances);
        device.createShaderProgram({ ...rigid, label: rigid.name } as never);
      }
      expect(modules.length).toBe(16 + 2 * FEATURES.length + 2 + 6);
      modules.forEach((code, index) => validateWgsl(`motion-${index}`, code));
    } finally { device.dispose(); }
  });
});

describe("row 21: TAA kernels clip history and reject disocclusion on both backends", () => {
  it("GLSL and WGSL resolves share YCoCg mean +/- gamma*sigma clipping, reprojection and previous-depth rejection", () => {
    for (const source of [TAA_RESOLVE_GLSL, WEBGPU_TAA_V2_RESOLVE_FRAGMENT]) {
      // Variance clip: a 3x3 luma-weighted YCoCg mean and sigma, history clamped to mu +/- gamma * sigma.
      expect(source).toMatch(/m2\s*\/\s*wsum\s*-\s*mu\s*\*\s*mu/);
      expect(source).toMatch(/mu - gamma \* sigma, mu \+ gamma \* sigma/);
      expect(source).toMatch(/rgb_?[tT]o_?[yY][cC]o[cC]g|rgbToYCoCg/);
      // Reprojection: history sampled at uv - velocity (cubic) and rejected off-screen.
      expect(source).toMatch(/uv_?[pP]rev = uv - velocity/);
      // Disocclusion: previous linear depth 3x3 nearest error against the expected depth.
      expect(source).toMatch(/nearest_?[eE]rror > max\(0\.001, 0\.1 \*/);
      expect(source).toMatch(/feedback = 0\.0/);
    }
  });

  it.runIf(glslang)("compiles the GLSL TAA resolve and motion-blur kernels", () => {
    compileGlslFragment("taa", TAA_RESOLVE_GLSL);
    for (const [index, span] of ["ivec2(16,1)", "ivec2(1,16)"].entries()) {
      compileGlslFragment(`mbtilestep${index}`, MB_TILE_MAX_GLSL.replace("#version 300 es", `#version 300 es\n#define MB_TILE_SIZE 16\n#define MB_TILE_SPAN ${span}`));
    }
    for (const tile of [8, 16, 32]) compileGlslFragment(`mbtile${tile}`, MB_TILE_MAX_GLSL.replace("#version 300 es", `#version 300 es\n#define MB_TILE_SIZE ${tile}`));
    compileGlslFragment("mbneighbor", MB_NEIGHBOR_GLSL);
    compileGlslFragment("mbrecon", MB_RECONSTRUCT_GLSL);
  });

  it.runIf(naga)("validates the WGSL TAA resolve and motion tile kernels", () => {
    validateWgsl("taa-v2", WEBGPU_TAA_V2_RESOLVE_FRAGMENT);
    validateWgsl("mb-tile", WEBGPU_MOTION_TILE_MAX_FRAGMENT);
  });

  it("packs the authored TAA feedback and variance gamma into the WebGPU resolve uniforms", () => {
    const device = new MockRenderDevice();
    const target = device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false });
    try {
      const inputs = { velocity: target, history: target, historyOutput: target, historyValid: true, feedbackMin: 0.8, feedbackMax: 0.95, varianceGamma: 1.25, hasExpectedDepth: true,
        v2: { jittered: id(), unjittered: id(), previous: id(), linZ: target, linZOutput: target, jitterClip: [0.002, -0.004] as const, previousJitterClip: [0, 0] as const, frameTime: 1 / 60, depthNear: 0.1,
          motionSource: "object" as const, unsupportedMotion: [], reconstruction: "spatial" as const, coverage: { items: 1, withVelocity: 1, moving: 1, movingWithHistory: 1 } } };
      const bytes = webgpuTaaResolveUniforms(inputs as never, false);
      const floats = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
      const ints = new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
      expect(ints[1]).toBe(1);                     // has_history
      expect(floats[2]).toBeCloseTo(0.8, 6);       // feedback_min
      expect(floats[3]).toBeCloseTo(0.95, 6);      // feedback_max
      expect(floats[4]).toBeCloseTo(1.25, 6);      // variance_gamma
      expect(ints[5]).toBe(1);                     // has_expected_depth
    } finally { target.dispose(); device.dispose(); }
  });
});

describe("row 21: motion blur reads per-object velocity", () => {
  it("WebGPU S7 tiles object velocity (UV/frame) to pixels and keeps the shutter scaled to the frame time", () => {
    const device = new MockRenderDevice();
    const velocity = device.createRenderTarget({ width: 64, height: 32, format: "rgba16f", depth: false });
    try {
      const camera = { viewProjectionMatrix: id(), projectionMatrix: Float32Array.from(perspectiveMat4(1, 2, 0.1, 100)), near: 0.1, far: 100 };
      const request = resolveWebGPUMotionBlur({ shutter: 0.5, samples: 8, velocity }, { unjittered: id(), previous: id(), jitterClip: [0, 0], frameTime: 1 / 30 }, camera as never);
      expect(request.velocitySource).toBe("override");
      expect(request.samples).toBe(8);
      expect(request.shutter).toBeCloseTo(0.25, 6);
      // The tile pass converts UV velocity to pixels with the velocity target size.
      expect(Array.from(webgpuMotionTileUniforms(request))).toEqual([16, 64, 32, 0]);
    } finally { velocity.dispose(); device.dispose(); }
  });
});

describe("row 21: C-27 tier anti-aliasing", () => {
  afterEach(() => { resetAuthoredPostContext(); resetSubmittedPostprocess(); });
  const velocity = { moving: 0, movingWithHistory: 0 };

  it("Low is FXAA, Medium and High are 4x MSAA, Ultra is TAA; a TAA request works on every tier", () => {
    expect(QUALITY_TIERS.low.postAntiAlias).toBe("fxaa");
    for (const tier of ["medium", "high", "ultra"] as const) {
      const input = { settings: QUALITY_TIERS[tier], tier, renderPixels: 1280 * 720, velocity };
      expect(QUALITY_TIERS[tier].msaaSamples).toBe(4);
      expect(resolvePostAntiAlias({ ...input, authored: "auto" })).toEqual(tier === "ultra" ? { mode: "taa", sampleCount: 1 } : { mode: "msaa", sampleCount: 4 });
      expect(resolvePostAntiAlias({ ...input, authored: "taa" })).toEqual({ mode: "taa", sampleCount: 1 });
    }
  });

  it.each(["medium", "high", "ultra"] as const)("%s: a TAA request makes the root compile ask for temporal history, the TAA bag and single-sample frames", (tier) => {
    const context = { flags: createTrustedQrFlags({ A3D_QR_POST: true }), options: {} };
    recordAuthoredPostContext(context);
    const surface = new Prd03PostSurface(context.flags);
    try {
      surface.setQualityTier(tier);
      const options = createProductionRuntimePostprocess(scene().add(primitives.box()).add(effects.antiAlias({ mode: "taa" })).toJSON(), [], 1280, 720);
      expect(options.sampleCount).toBe(1);
      expect(options.temporal).toEqual(expect.objectContaining({ sceneKey: expect.any(String) }));
      expect(options.taa).toEqual({ blend: 0.9 });
      expect(options.pipeline).toMatchObject({ antiAliasing: "taa", taa: { feedbackMin: 0.88, feedbackMax: 0.97, varianceGamma: 1 } });
      expect(latestSubmittedPostprocess()?.authored.resolvedAntiAlias).toEqual({ mode: "taa", sampleCount: 1 });
      // Unsupported temporal content falls back to MSAA 4x and says why.
      const fallback = createProductionRuntimePostprocess(scene().add(primitives.box()).add(effects.antiAlias({ mode: "taa" })).toJSON(), [], 1280, 720, false);
      expect(fallback.sampleCount).toBe(4);
      expect(fallback.taa).toBeUndefined();
      expect(latestSubmittedPostprocess()?.authored.resolvedAntiAlias).toEqual({ mode: "msaa", sampleCount: 4, reason: "TAA_VELOCITY_COVERAGE" });
    } finally { surface.dispose(); }
  });

  it("Medium, High and Ultra stage object-velocity motion blur with the tier sample count; Low reports it disabled", () => {
    const context = { flags: createTrustedQrFlags({ A3D_QR_POST: true }), options: {} };
    recordAuthoredPostContext(context);
    const surface = new Prd03PostSurface(context.flags);
    try {
      for (const [tier, samples] of [["medium", 8], ["high", 8], ["ultra", 12]] as const) {
        surface.setQualityTier(tier);
        const options = createProductionRuntimePostprocess(scene().add(primitives.box()).add(effects.motionBlur({ intensity: 0.8 })).toJSON(), [], 640, 360);
        expect(options.motionBlur).toEqual({ samples: 8, scale: 0.8 });
        expect((options.pipeline as { motionBlur?: { samples?: number } }).motionBlur?.samples).toBe(samples);
        expect(options.temporal).toBeDefined();
      }
    } finally { surface.dispose(); }
  });

  it("visual defaults follow the tier row: TAA only on Ultra (native drawing paths included) or on request", () => {
    for (const quality of ["medium", "high", "ultra"] as const) {
      const own = quality === "ultra" ? "taa" : false; // false: no forced mode, the tier's MSAA target does the work
      expect(resolveVisualDefaults({ quality: undefined, tier: quality, options: { renderer: { quality } } } as never).antiAlias).toBe(own);
      expect(resolveVisualDefaults({ quality: undefined, tier: quality, options: { renderer: { quality, drawingPath: { mode: "deferred" } } } } as never).antiAlias).toBe(own);
      expect(resolveVisualDefaults({ quality: undefined, tier: quality, options: { effects: { antiAlias: "taa" }, renderer: { quality } } } as never).antiAlias).toBe("taa");
      expect(resolveVisualDefaults({ quality: undefined, tier: quality, options: { renderer: { quality, msaa: 4 } } } as never).antiAlias).toBe(quality === "ultra" ? "msaa" : false);
    }
    expect(resolveVisualDefaults({ quality: undefined, tier: "low", options: { renderer: { quality: "low" } } } as never).antiAlias).toBe(false);
  });

  it("scenes without TAA or motion blur compile without temporal inputs (unchanged render items)", () => {
    recordAuthoredPostContext({ flags: createTrustedQrFlags({ A3D_QR_POST: true }), options: {} });
    for (const mode of [undefined, "msaa", "fxaa", "off"] as const) {
      const authored = scene().add(primitives.box());
      if (mode) authored.add(effects.antiAlias({ mode }));
      const options = createProductionRuntimePostprocess(authored.toJSON(), [], 640, 360);
      expect(options.temporal).toBeUndefined();
      expect(options.taa).toBeUndefined();
      expect(options.motionBlur).toBeUndefined();
      expect(options.pipeline).not.toHaveProperty("taa");
    }
  });
});

describe("row 21: diagnostics report what executed", () => {
  const device = (passes: readonly string[]): RenderDeviceDiagnostics => ({ postprocessPassNames: passes, lastError: null } as unknown as RenderDeviceDiagnostics);
  const taaScene = scene().add(primitives.box()).add(effects.antiAlias({ mode: "taa" })).toJSON();
  const blurScene = scene().add(primitives.box()).add(effects.motionBlur({ intensity: 1 })).toJSON();
  const report = (snapshot: typeof taaScene, observation: ReturnType<typeof createProductionRuntimePostprocessObservation>) =>
    createRendererDiagnosticReport(snapshot, { mounted: true, backend: "production-runtime", postprocess: observation } as never);

  it("parses the WebGL2 and WebGPU stage traces", () => {
    expect(executedTemporalStages(["enter:taa=true:mb=true:temporal=true", "S5:history:frames=4", "S7:velocity-object", "S7:motion-blur-8x16"]))
      .toEqual({ taa: true, motionBlur: true, motionBlurVelocity: "object" });
    expect(executedTemporalStages(["S1C:reproj-dev=0.00e+0", "S5:taa", "S5:seed:frames=0", "S7:velocity-object", "S7:motion-blur-12x16"]))
      .toEqual({ taa: true, motionBlur: true, motionBlurVelocity: "object" });
    expect(executedTemporalStages(["enter:taa=true:mb=false:temporal=true", "S5:skip:velocity=false"])).toEqual({ taa: false, motionBlur: false });
  });

  it("WebGPU native route: TAA and motion blur ran as S5/S7 although the plan dropped them; no TEMPORAL_INPUTS_UNAVAILABLE", () => {
    const views = [{ outcome: "legacy-chain:backend", stagesRan: ["S5:taa", "S5:history:frames=3", "S7:velocity-object", "S7:motion-blur-8x16"] }];
    const observation = createProductionRuntimePostprocessObservation(device(["tone-mapping"]), views);
    expect(observation.actualPasses).toEqual(["tone-mapping", "motion-blur", "taa"]);
    expect(observation.temporalStages).toEqual({ taa: true, motionBlur: true, motionBlurVelocity: "object" });
    for (const snapshot of [taaScene, blurScene]) {
      expect(report(snapshot, observation).warnings.join(" ")).not.toContain("TEMPORAL_INPUTS_UNAVAILABLE");
      expect(report(snapshot, observation).warnings.join(" ")).not.toContain("TEMPORAL_OBJECT_MOTION_UNAVAILABLE");
    }
  });

  it("WebGL2 v2: a planned pass whose stage ran is kept; one whose stage skipped is removed and warned", () => {
    const ran = createProductionRuntimePostprocessObservation(device(["tone-mapping", "taa"]), [{ outcome: "v2", stagesRan: ["enter:taa=true:mb=false:temporal=true", "S5:history:frames=2"] }]);
    expect(ran.actualPasses).toContain("taa");
    expect(report(taaScene, ran).warnings.join(" ")).not.toContain("TEMPORAL_INPUTS_UNAVAILABLE");
    const skipped = createProductionRuntimePostprocessObservation(device(["tone-mapping", "taa", "motion-blur"]),
      [{ outcome: "v2", stagesRan: ["enter:taa=true:mb=true:temporal=false", "S5:skip:velocity=false"] }]);
    expect(skipped.actualPasses).toEqual(["tone-mapping"]);
    expect(report(taaScene, skipped).warnings).toContain("TEMPORAL_INPUTS_UNAVAILABLE: taa has no native submission");
    expect(report(blurScene, skipped).warnings).toContain("TEMPORAL_INPUTS_UNAVAILABLE: motion-blur has no native submission");
  });

  it("a WebGPU frame without S5 still reports TAA as withheld; legacy-chain frames keep the planned names", () => {
    const withheld = createProductionRuntimePostprocessObservation(device(["tone-mapping", "taa"]), [{ outcome: "legacy-chain:backend", stagesRan: [] }]);
    expect(withheld.actualPasses).toEqual(["tone-mapping"]);
    expect(report(taaScene, withheld).warnings).toContain("TEMPORAL_INPUTS_UNAVAILABLE: taa has no native submission");
    const legacy = createProductionRuntimePostprocessObservation(device(["tone-mapping", "taa"]), [{ outcome: "legacy-chain:compat-post-3.0", stagesRan: [] }]);
    expect(legacy.actualPasses).toEqual(["tone-mapping", "taa"]);
    expect(legacy.temporalStages).toBeUndefined();
    expect(createProductionRuntimePostprocessObservation(device(["tone-mapping", "taa"])).actualPasses).toEqual(["tone-mapping", "taa"]);
  });

  it("motion blur that ran from camera reprojection only is named", () => {
    const camera = createProductionRuntimePostprocessObservation(device(["tone-mapping"]), [{ outcome: "v2", stagesRan: ["S7:camera-only-fallback", "S7:motion-blur-8x16"] }]);
    expect(report(blurScene, camera).warnings.join(" ")).toContain("TEMPORAL_OBJECT_MOTION_UNAVAILABLE");
  });
});
