// `material.custom({ sceneDepth: true })`: the opt-in opaque scene-depth binding (`a3d_scene_depth`) for custom and node
// materials on both backends. Covers the adapter (include injection, reserved names, cache key), shader compilation of
// both chunk halves (glslangValidator + naga through the WebGPU device), the per-draw binding (snapshot after the opaque
// copy, "unavailable" before it / without a copy, a real depth texture on WebGPU in both cases), renderer routing
// (a transparent reader takes the graph that produces `aura.scene.depth.copy`; on the mock renderer the copy is bound
// to the reader's draw), and regression (materials that do not opt in compile exactly as before).
import "@aura3d/engine";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { createCustomShaderMaterial, customMaterialCacheKey } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource, PortableShaderMaterial } from "../../../packages/rendering/src";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { MockRenderDevice, type DrawCommand } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { ensureSceneDepthCopyTarget } from "../../../packages/rendering/src/renderer/SceneDepthCopyPass";
import { applySceneDepthUniforms, drawsAfterSceneDepthCopy } from "../../../packages/rendering/src/forward/sceneDepthBinding";
import { FRAME_RESOURCES, type FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import "../../../packages/rendering/src/lanes/prd01";

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"]).status === 0;

const FADE_SPEC = (extra: Partial<AuraCustomMaterialSpec> = {}): AuraCustomMaterialSpec => ({
  glsl: {
    vertex: "out vec3 vWorld;\nvoid main(){ vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
    fragment: "in vec3 vWorld;\nout vec4 outColor;\nvoid main(){ float f = a3dSoftDepthFade(gl_FragCoord.xy, vWorld, 0.5); outColor = vec4(vec3(1.0), f * (a3dSceneDepthAvailable() ? 1.0 : 0.5)); }"
  },
  wgsl: {
    vertex: "/* @aura3d-bindings */\nstruct O { @builtin(position) p: vec4<f32>, @location(0) w: vec3<f32> };\n@vertex fn vs_main(@location(0) a: vec3<f32>) -> O { let w = aura.u_modelMatrix * vec4<f32>(a, 1.0); var o: O; o.w = w.xyz; o.p = aura.u_projectionMatrix * aura.u_viewMatrix * w; return o; }",
    fragment: "/* @aura3d-bindings */\n@fragment fn fs_main(@builtin(position) p: vec4<f32>, @location(0) w: vec3<f32>) -> @location(0) vec4<f32> { let f = a3dSoftDepthFade(p.xy, w, 0.5); return vec4<f32>(vec3<f32>(1.0), f * select(0.5, 1.0, a3dSceneDepthAvailable())); }"
  },
  transparent: true,
  depthWrite: false,
  sceneDepth: true,
  ...extra
});

async function recordingWebGPU() {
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

const frameContext = (published?: unknown): FrameContributorContext => {
  const blackboard = new Map<string, unknown>();
  if (published) blackboard.set(FRAME_RESOURCES.sceneDepthCopy, published);
  return { blackboard, sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 500, orthographic: false } } } as unknown as FrameContributorContext;
};

describe("material.custom sceneDepth adapter", () => {
  it("injects a3d_scene_depth into both fragment stages and salts the cache key", () => {
    const material = createCustomShaderMaterial(FADE_SPEC(), "scene-depth-reader");
    try {
      expect(material.customDiagnostics).toEqual([]);
      expect(material.readsSceneDepth).toBe(true);
      expect(material.sources.glsl.fragment).toContain("uniform highp sampler2D u_a3dSceneDepth;");
      expect(material.sources.glsl.fragment).toContain("float a3dSoftDepthFade(");
      expect(material.sources.wgsl?.fragment).toContain("fn a3dSoftDepthFade(");
      expect(material.sources.wgsl?.fragment).not.toContain("#include");
      expect(customMaterialCacheKey(FADE_SPEC())).not.toBe(customMaterialCacheKey({ ...FADE_SPEC(), sceneDepth: false }));
    } finally { material.dispose(); }
  });

  it("reserves the scene-depth uniform names and rejects non-boolean values", () => {
    expect(() => createCustomShaderMaterial(FADE_SPEC({ uniforms: { u_a3dSceneDepthSize: { type: "vec4", value: [0, 0, 0, 0] } } }), "reserved")).toThrow();
    expect(() => createCustomShaderMaterial(FADE_SPEC({ sceneDepth: 1 as never }), "bad")).toThrow(/sceneDepth must be boolean/);
  });

  it("compiles the GLSL half with glslang and the WGSL half with naga through the WebGPU device", async () => {
    const material = createCustomShaderMaterial(FADE_SPEC(), "scene-depth-compile");
    const { device, modules } = await recordingWebGPU();
    const dir = mkdtempSync(join(tmpdir(), "a3d-scene-depth-"));
    try {
      if (glslang) {
        writeFileSync(join(dir, "p.vert"), material.sources.glsl.vertex);
        writeFileSync(join(dir, "p.frag"), material.sources.glsl.fragment);
        const r = spawnSync("glslangValidator", [join(dir, "p.vert"), join(dir, "p.frag")], { encoding: "utf8" });
        expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      }
      const pair = globalShaderSource(material.shaderKey)!;
      expect(pair.portableBindings?.some((binding) => binding.name === "u_a3dSceneDepth" && binding.kind === "depth2d")).toBe(true);
      expect(() => device.createShaderProgram({ label: material.shaderKey, marker: pair.marker, vertex: pair.vertex, fragment: pair.fragment, webgpu: pair.webgpu, portableBindings: pair.portableBindings })).not.toThrow();
      const fragment = modules.find((code) => code.includes("fs_main"))!;
      expect(fragment).toContain("u_a3dSceneDepthTexture: texture_depth_2d");
      if (naga) {
        modules.forEach((code, i) => {
          const file = join(dir, `m${i}.wgsl`);
          writeFileSync(file, code);
          const r = spawnSync("naga", [file], { encoding: "utf8" });
          expect(r.status, `${r.stdout}${r.stderr}\n${code}`).toBe(0);
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      material.dispose();
      device.dispose();
    }
  });

  it("leaves materials that do not opt in unchanged (regression)", () => {
    const plain = FADE_SPEC({ sceneDepth: undefined, glsl: { fragment: "out vec4 c; void main(){ c = vec4(1.0); }" }, wgsl: undefined });
    const material = createCustomShaderMaterial(plain, "plain");
    try {
      expect(material.readsSceneDepth).toBe(false);
      expect(material.sources.glsl.fragment).not.toContain("u_a3dSceneDepth");
      expect(customMaterialCacheKey(plain)).toBe(customMaterialCacheKey({ ...plain }));
      expect(JSON.stringify(customMaterialCacheKey(plain))).not.toContain("sceneDepth");
    } finally { material.dispose(); }
  });
});

describe("per-draw scene-depth binding", () => {
  const shaderReflecting = { reflection: { uniforms: new Map([["u_a3dSceneDepth", {}], ["u_a3dSceneDepthInfo", {}], ["u_a3dSceneDepthSize", {}]]) } } as never;

  it("binds the published opaque snapshot to transparent-phase draws (WebGL2 mock path)", () => {
    const device = new MockRenderDevice();
    const copy = ensureSceneDepthCopyTarget(device, null, 64, 32);
    const uniforms = new Map();
    applySceneDepthUniforms(device, shaderReflecting, uniforms, frameContext(copy), true, false);
    const binding = uniforms.get("u_a3dSceneDepth") as TextureBinding;
    expect(binding.texture).toBe(copy.depthTexture);
    expect(Array.from(uniforms.get("u_a3dSceneDepthSize") as Float32Array)).toEqual([64, 32, 1, 0]);
    expect(Array.from(uniforms.get("u_a3dSceneDepthInfo") as Float32Array)).toEqual([expect.closeTo(0.1, 5), 500, 0, 0]);
  });

  it("reports unavailable for opaque draws and frames without a copy, still binding a real depth texture on WebGPU", async () => {
    const mock = new MockRenderDevice();
    const copy = ensureSceneDepthCopyTarget(mock, null, 8, 8);
    const opaque = new Map();
    applySceneDepthUniforms(mock, shaderReflecting, opaque, frameContext(copy), false, false);
    expect((opaque.get("u_a3dSceneDepthSize") as Float32Array)[2]).toBe(0);
    expect((opaque.get("u_a3dSceneDepth") as TextureBinding).texture).not.toBe(copy.depthTexture);
    const { device } = await recordingWebGPU();
    try {
      const none = new Map();
      applySceneDepthUniforms(device, shaderReflecting, none, frameContext(), true, true);
      const fallback = none.get("u_a3dSceneDepth") as TextureBinding;
      expect(fallback.texture?.format).toBe("depth24");
      expect(Array.from(none.get("u_a3dSceneDepthSize") as Float32Array)).toEqual([1, 1, 0, 1]);
    } finally { device.dispose(); }
  });

  it("skips programs that do not reflect the binding and classifies blended draws", () => {
    const uniforms = new Map();
    applySceneDepthUniforms(new MockRenderDevice(), { reflection: { uniforms: new Map() } } as never, uniforms, frameContext(), true, false);
    expect(uniforms.size).toBe(0);
    expect(drawsAfterSceneDepthCopy({ blend: true })).toBe(true);
    expect(drawsAfterSceneDepthCopy({ blend: false })).toBe(false);
  });
});

describe("renderer routing for scene-depth readers", () => {
  it("renders a transparent reader through the graph that snapshots opaque depth and binds the snapshot to its draw", async () => {
    // Default app flags (A3D_QR_CORE on): the scene renders into the HDR target whose depth the copy pass snapshots.
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16, qrFlags: resolveQrFlags({}) });
    const device = renderer.device as MockRenderDevice;
    const reader = createCustomShaderMaterial(FADE_SPEC(), "scene-depth-route");
    const opaque = createCustomShaderMaterial({ glsl: { fragment: "out vec4 c; void main(){ c = vec4(0.2, 0.3, 0.4, 1.0); }" } }, "scene-depth-opaque");
    try {
      const geometry = Geometry.cube(1);
      renderer.render({ source: { cameraPolicy: "identity", renderItems: [
        { geometry, material: opaque, label: "opaque" },
        { geometry, material: reader, label: "reader" }
      ] }, frameId: 1 });
      const labels = device.drawCommands.map((command) => command.label);
      const copyIndex = labels.findIndex((label) => label?.includes("scene-depth-copy"));
      const readerCommand = device.drawCommands.find((command) => command.label === "reader") as DrawCommand | undefined;
      expect(copyIndex).toBeGreaterThanOrEqual(0);
      expect(readerCommand).toBeDefined();
      expect(labels.indexOf("reader")).toBeGreaterThan(copyIndex);
      const size = readerCommand!.uniforms?.get("u_a3dSceneDepthSize") as Float32Array;
      expect(size[2]).toBe(1);
      expect((readerCommand!.uniforms?.get("u_a3dSceneDepth") as TextureBinding).texture?.format).toBe("depth24");
    } finally {
      reader.dispose();
      opaque.dispose();
      renderer.dispose();
    }
    expect(PortableShaderMaterial).toBeDefined();
  });

  // `-core` (no HDR scene target, no postprocess) used to draw straight to the canvas with no sampleable depth, so the
  // reader got "no occluder" and the soft fade fell back. The renderer now gives such frames a forward target with a
  // depth texture, snapshots it, and presents it.
  it("-core frames without a scene-depth reader keep the direct canvas route (regression)", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16, qrFlags: resolveQrFlags({ options: ["-core"] }) });
    const device = renderer.device as MockRenderDevice;
    let presented = 0;
    const present = device.presentRenderTarget.bind(device);
    device.presentRenderTarget = (target) => { presented += 1; present(target); };
    const opaque = createCustomShaderMaterial({ glsl: { fragment: "out vec4 c; void main(){ c = vec4(0.2, 0.3, 0.4, 1.0); }" } }, "scene-depth-none-nocore");
    try {
      renderer.render({ source: { cameraPolicy: "identity", renderItems: [{ geometry: Geometry.cube(1), material: opaque, label: "opaque" }] }, frameId: 1 });
      expect(device.drawCommands.some((command) => command.label?.includes("scene-depth-copy"))).toBe(false);
      expect(presented).toBe(0);
    } finally {
      opaque.dispose();
      renderer.dispose();
    }
  });

  for (const qr of [["-core"], ["-core", "-post"]]) {
    it(`snapshots opaque depth for a transparent reader with ${qr.join(",")}`, async () => {
      const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16, qrFlags: resolveQrFlags({ options: qr }) });
      const device = renderer.device as MockRenderDevice;
      let presented = 0;
      const present = device.presentRenderTarget.bind(device);
      device.presentRenderTarget = (target) => { presented += 1; present(target); };
      const reader = createCustomShaderMaterial(FADE_SPEC(), "scene-depth-route-nocore");
      const opaque = createCustomShaderMaterial({ glsl: { fragment: "out vec4 c; void main(){ c = vec4(0.2, 0.3, 0.4, 1.0); }" } }, "scene-depth-opaque-nocore");
      try {
        const geometry = Geometry.cube(1);
        renderer.render({ source: { cameraPolicy: "identity", renderItems: [
          { geometry, material: opaque, label: "opaque" },
          { geometry, material: reader, label: "reader" }
        ] }, frameId: 1 });
        const labels = device.drawCommands.map((command) => command.label);
        const copyIndex = labels.findIndex((label) => label?.includes("scene-depth-copy"));
        expect(copyIndex, labels.join(" | ")).toBeGreaterThanOrEqual(0);
        expect(labels.indexOf("reader")).toBeGreaterThan(copyIndex);
        const readerCommand = device.drawCommands.find((command) => command.label === "reader") as DrawCommand;
        expect((readerCommand.uniforms?.get("u_a3dSceneDepthSize") as Float32Array)[2]).toBe(1);
        expect((readerCommand.uniforms?.get("u_a3dSceneDepth") as TextureBinding).texture?.format).toBe("depth24");
        // The offscreen frame still reaches the canvas.
        expect(presented).toBeGreaterThan(0);
      } finally {
        reader.dispose();
        opaque.dispose();
        renderer.dispose();
      }
    });
  }
});
