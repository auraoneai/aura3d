import { describe, expect, it } from "vitest";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import type { UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { ShaderModule } from "../../../packages/rendering/src/ShaderModule";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { generateProgramImpl, GENERATED_PROGRAM_MARKER } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { GENERATED_PBR_OBJECT_BLOCK, generatedPbrBlockBytes, packGeneratedPbrMaterialUniforms, patchGeneratedPbrMaterialUniform } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { NativeRenderStateMemo, resolveNativeRenderState, type NativeRenderStateInput } from "../../../packages/rendering/src/webgpu/NativeRenderState";
import { diffUniformSnapshot, recordUniformReads, updateUniformSnapshotEntry, uniformSnapshotEntry } from "../../../packages/rendering/src/webgpu/UniformMapSnapshot";

const flags: QrFlags = { values: {}, on: () => true };

const matrix = (seed: number) => Array.from({ length: 16 }, (_, index) => seed + index / 8);
function baseUniforms(): Map<string, UniformValue> {
  return new Map<string, UniformValue>([
    ["u_modelMatrix", matrix(1)], ["u_normalMatrix", matrix(2)], ["u_shadowMapMatrix", matrix(3)],
    ["u_baseColor", [0.2, 0.4, 0.6, 1]], ["u_metallic", 0.3], ["u_roughness", 0.6], ["u_shadowMapNormalBias", 0.02],
    ["u_envSH", Float32Array.from({ length: 28 }, (_, index) => index / 10)],
    ["u_lightCount", 2], ["u_lightData", Float32Array.from({ length: 48 }, (_, index) => (index % 24 === 11 ? 0 : index / 7))],
    ["u_fogMode", 1], ["u_cameraPosition", [1, 2, 3]], ["u_unreadByThePacker", [9, 9, 9]]
  ]);
}
const pack = (uniforms: ReadonlyMap<string, UniformValue>) => packGeneratedPbrMaterialUniforms(uniforms);

describe("WebGPU perf round 3: uniform dependency snapshots", () => {
  it("records only what the reader read and sees in-place edits, -0 and NaN", () => {
    const uniforms = baseUniforms();
    const { result, snapshot } = recordUniformReads(uniforms, pack);
    expect(result).toEqual(pack(uniforms));
    expect(snapshot).not.toBeNull();
    expect(snapshot!.names).toContain("u_modelMatrix");
    expect(snapshot!.names).not.toContain("u_unreadByThePacker");
    expect(diffUniformSnapshot(snapshot!, uniforms, 8)).toBeNull();
    uniforms.set("u_unreadByThePacker", [1]);
    expect(diffUniformSnapshot(snapshot!, uniforms, 8)).toBeNull();
    (uniforms.get("u_modelMatrix") as number[])[5] = 42;
    const differing = diffUniformSnapshot(snapshot!, uniforms, 8) as number[];
    expect(differing.map(index => uniformSnapshotEntry(snapshot!, index).name)).toEqual(["u_modelMatrix"]);
    expect(updateUniformSnapshotEntry(snapshot!, differing[0]!, uniforms.get("u_modelMatrix"))).toBe(true);
    expect(diffUniformSnapshot(snapshot!, uniforms, 8)).toBeNull();
    uniforms.set("u_metallic", -0);
    expect(diffUniformSnapshot(snapshot!, uniforms, 8)).not.toBeNull();
    const zero = new Map<string, UniformValue>([["u_metallic", 0]]);
    const zeroSnapshot = recordUniformReads(zero, pack).snapshot!;
    expect(diffUniformSnapshot(zeroSnapshot, new Map<string, UniformValue>([["u_metallic", -0]]), 8)).not.toBeNull();
    const nan = new Map<string, UniformValue>([["u_metallic", Number.NaN]]);
    expect(diffUniformSnapshot(zeroSnapshot, nan, 8)).not.toBeNull();
    // A newly present name the reader tested with has() or read with get() is a difference.
    expect(diffUniformSnapshot(zeroSnapshot, new Map<string, UniformValue>([["u_metallic", 0], ["u_ior", 1.5]]), 8)).not.toBeNull();
    expect(diffUniformSnapshot(zeroSnapshot, new Map<string, UniformValue>([["u_metallic", 0], ["u_a3dNativeProbeTexture", 1]]), 8)).not.toBeNull();
    expect(diffUniformSnapshot(snapshot!, new Map(), 3)).toBe(false);
  });

  it("answers the same once it knows the map's order, for every value change, a new name, a missing name and another order", () => {
    const values = (): [string, UniformValue][] => [["u_unread", 7], ["u_a", 1], ["u_m", new Float32Array(16).fill(2)], ["u_long", new Float32Array(40).fill(3)], ["u_flag", 1], ["u_list", [4, 5]]];
    const read = (map: ReadonlyMap<string, UniformValue>): number => { map.get("u_absent"); map.has("u_gone"); map.has("u_flag"); return [map.get("u_a"), map.get("u_m"), map.get("u_long"), map.get("u_list")].length; };
    const cases: ((entries: [string, UniformValue][]) => [string, UniformValue][])[] = [
      (e) => e, (e) => e.map(([n, v]) => [n, n === "u_a" ? 2 : v]), (e) => e.map(([n, v]) => [n, n === "u_unread" ? 9 : v]),
      (e) => e.map(([n, v]) => [n, n === "u_m" ? new Float32Array(16).fill(-2) : v]), (e) => e.map(([n, v]) => [n, n === "u_long" ? new Float32Array(40).fill(-0) : v]),
      (e) => e.map(([n, v]) => [n, n === "u_list" ? [4, 6] : v]), (e) => e.map(([n, v]) => [n, n === "u_m" ? new Float32Array(15).fill(2) : v]),
      (e) => e.map(([n, v]) => [n, n === "u_a" ? Number.NaN : v]), (e) => [...e, ["u_gone", 1]], (e) => [...e, ["u_absent", 1]],
      (e) => e.filter(([n]) => n !== "u_flag"), (e) => e.filter(([n]) => n !== "u_a"), (e) => [...e].reverse(),
      (e) => e.map(([n, v]) => n === "u_flag" ? ["u_gone", v] : [n, v]), (e) => e.map(([n, v]) => n === "u_a" ? ["u_b", v] : [n, v])
    ];
    for (const first of cases) for (const second of cases) {
      const fresh = recordUniformReads(new Map(values()), read).snapshot!, known = recordUniformReads(new Map(values()), read).snapshot!;
      diffUniformSnapshot(known, new Map(first(values())), 8);
      expect(diffUniformSnapshot(known, new Map(second(values())), 8)).toEqual(diffUniformSnapshot(fresh, new Map(second(values())), 8));
    }
  });

  it("gives no snapshot for a reader that iterates the map", () => {
    const { result, snapshot } = recordUniformReads(baseUniforms(), (map) => [...map.keys()].length);
    expect(result).toBe(13);
    expect(snapshot).toBeNull();
  });

  it("rewrites direct uniforms to exactly the bytes of a full repack, and refuses values the packer refuses", () => {
    const uniforms = baseUniforms();
    const before = pack(uniforms);
    const next = new Map(uniforms);
    next.set("u_modelMatrix", matrix(5)); next.set("u_normalMatrix", Float32Array.from(matrix(6)));
    next.set("u_shadowMapMatrix", matrix(7)); next.set("u_shadowMapNormalBias", 0.5); next.set("u_baseColor", [1, 0, 0, 0.5]);
    next.set("u_lightData", Float32Array.from({ length: 48 }, (_, index) => (index % 24 === 11 ? 0 : index / 3)));
    next.set("u_cameraPosition", [4, 5, 6]);
    const bytes = before.slice();
    for (const [name, length] of [["u_modelMatrix", 16], ["u_normalMatrix", 16], ["u_shadowMapMatrix", 16], ["u_shadowMapNormalBias", -1],
      ["u_baseColor", 4], ["u_lightData", 48], ["u_cameraPosition", 3]] as const) {
      expect(patchGeneratedPbrMaterialUniform(bytes, name, next.get(name), length, false)).toBe(true);
    }
    expect(bytes).toEqual(pack(next));
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_ior", 1.4, -1, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_lightData", next.get("u_lightData"), 48, true)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_modelMatrix", matrix(1).slice(0, 12), 16, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_modelMatrix", [...matrix(1).slice(0, 15), Number.NaN], 16, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_modelMatrix", [...matrix(1).slice(0, 15), 1e40], 16, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_shadowMapNormalBias", [0.5], -1, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_lightData", new Float32Array(52), 48, false)).toBe(false);
  });
});

describe("6.0.0 gate: cascade, fog and environment uniforms patch in place", () => {
  it("rewrites the per-frame CSM, fog and environment uniforms to exactly the bytes of a full repack", () => {
    const vec4 = (seed: number) => [seed, seed + 0.25, seed + 0.5, seed + 0.75];
    const uniforms = baseUniforms();
    const set = (map: Map<string, UniformValue>, seed: number) => {
      for (const [index, name] of ["u_csmFar", "u_csmStart", "u_csmNormal", "u_csmRadius", "u_csmDepth"].entries()) map.set(name, vec4(seed + index));
      map.set("u_csmMatrices", Float32Array.from({ length: 64 }, (_, index) => seed + index / 16));
      map.set("u_fogColor", [seed / 10, 0.5, 0.25]); map.set("u_fogDensity", seed / 100);
      map.set("u_envDiffuseIntensity", seed / 3); map.set("u_envSpecularIntensity", seed / 5); map.set("u_environmentMapIntensity", seed / 7);
      map.set("u_envBlend", seed / 9); map.set("u_envNextMips", seed + 4); map.set("u_envMipCount", seed + 5); map.set("u_envRotation", seed / 11);
      map.set("u_fogA", vec4(seed * 2)); map.set("u_fogB", vec4(seed * 3));
    };
    set(uniforms, 1);
    const { result: before, snapshot } = recordUniformReads(uniforms, pack);
    const next = new Map(uniforms);
    set(next, 2);
    const differing = diffUniformSnapshot(snapshot!, next, 24) as number[];
    expect(differing.length).toBe(17);
    const bytes = before.slice();
    for (const index of differing) {
      const { name, length } = uniformSnapshotEntry(snapshot!, index);
      expect(patchGeneratedPbrMaterialUniform(bytes, name, next.get(name), length, false), name).toBe(true);
    }
    expect(bytes).toEqual(pack(next));
    // Without u_fogMode the prd07 fog fields are not read, so u_fogA never reaches a snapshot.
    const noFog = new Map(uniforms); noFog.delete("u_fogMode");
    expect(recordUniformReads(noFog, pack).snapshot!.names).not.toContain("u_fogA");
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_csmMatrices", new Float32Array(60), 64, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_csmNormal", [0, 0, Number.NaN, 0], 4, false)).toBe(false);
  });
});

describe("6.6.0: fog range, light count and surface uniforms patch in place", () => {
  it("rewrites each one to exactly the bytes of a full repack", () => {
    const uniforms = baseUniforms();
    const values: readonly (readonly [string, UniformValue, UniformValue])[] = [
      ["u_fogRange", [10, 90], [12.5, 140]], ["u_fogHeightFalloff", 0.1, 0.3], ["u_metallic", 0.3, 0.9], ["u_lightCount", 2, 1],
      ["u_spotShadowLightDirection", [0, -1, 0], [0.6, -0.8, 0]], ["u_pointShadowRange", 4, 9], ["u_contactShadowMaskViewport", [1280, 720], [640, 360]]
    ];
    for (const [name, value] of values) uniforms.set(name, value);
    const { result: before, snapshot } = recordUniformReads(uniforms, pack);
    for (const [name, , value] of values) {
      const next = new Map(uniforms).set(name, value);
      const [index, ...rest] = diffUniformSnapshot(snapshot!, next, 24) as number[];
      expect(rest).toEqual([]);
      const { length } = uniformSnapshotEntry(snapshot!, index!);
      const bytes = before.slice();
      expect(patchGeneratedPbrMaterialUniform(bytes, name, value, length, false, 48), name).toBe(true);
      expect(bytes, name).toEqual(pack(next));
    }
    // The packer refuses a count that is not whole, above 16 or above the light rows; a photometric packet depends on it.
    for (const [count, length] of [[1.5, 48], [-1, 48], [17, 960], [3, 48]] as const) {
      expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_lightCount", count, -1, false, length)).toBe(false);
    }
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_lightCount", 1, -1, true, 48)).toBe(false);
  });
});

describe("6.1.0 gate: the contact-hardening receiver patches in place", () => {
  it("rewrites u_shadowPcss to exactly the bytes of a full repack, and repacks a value that turns PCSS off", () => {
    const uniforms = baseUniforms();
    uniforms.set("u_shadowPcfSamples", Float32Array.from({ length: 128 }, (_, index) => index / 128));
    uniforms.set("u_shadowPcss", [3.5, 1, 32, 2]);
    const { result: before, snapshot } = recordUniformReads(uniforms, pack);
    for (const next of [[4.25, 1, 32, 2], [2, 0.5, 24, 1], [6, 1, 0, 0]]) {
      const changed = new Map(uniforms);
      changed.set("u_shadowPcss", next);
      const differing = diffUniformSnapshot(snapshot!, changed, 24) as number[];
      expect(differing.map((index) => uniformSnapshotEntry(snapshot!, index).name)).toEqual(["u_shadowPcss"]);
      const bytes = before.slice();
      expect(patchGeneratedPbrMaterialUniform(bytes, "u_shadowPcss", next, 4, false)).toBe(true);
      expect(bytes).toEqual(pack(changed));
    }
    // x <= 0 takes the w components from u_shadowPcfSamples: repack.
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_shadowPcss", [0, 1, 32, 2], 4, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_shadowPcss", [1, 1, Number.NaN, 2], 4, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_shadowPcss", [1, 1, 32], 4, false)).toBe(false);
    expect(patchGeneratedPbrMaterialUniform(before.slice(), "u_shadowPcss", [1, 1, 32, 2], -2, false)).toBe(false);
  });
});

describe("WebGPU perf round 3: render-state memo", () => {
  const input = (overrides: Partial<NativeRenderStateInput> = {}): NativeRenderStateInput => ({
    state: { depthTest: true, depthWrite: true, cullMode: "back", blend: false, depthCompare: "less-equal" },
    topology: "triangles", colorFormats: ["rgba16float"], depthStencilFormat: "depth24plus", sampleCount: 1, targetWidth: 64, targetHeight: 32,
    deviceGeneration: 1, targetKey: "target", targetGeneration: 0, shaderKey: "7:v0:vs:fs", layoutKey: "portable:auto",
    vertexLayouts: [{ arrayStride: 24, stepMode: "vertex", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" }] }],
    ...overrides
  });

  it("returns the resolved state of an equal input and re-resolves after an in-place change", () => {
    const memo = new NativeRenderStateMemo();
    const first = input();
    const resolved = memo.resolve(first);
    expect(resolved).toEqual(resolveNativeRenderState(first));
    expect(memo.resolve(input())).toBe(resolved);
    const mutable = input();
    const state = mutable.state as { cullMode: string };
    expect(memo.resolve(mutable)).toBe(resolved);
    state.cullMode = "front";
    const changed = memo.resolve(mutable);
    expect(changed.pipelineKey).not.toBe(resolved.pipelineKey);
    expect(changed).toEqual(resolveNativeRenderState(mutable));
    const layouts = input().vertexLayouts as unknown as { attributes: { format: string }[] }[];
    layouts[0]!.attributes[1]!.format = "float32x2";
    const updatedLayouts = layouts as unknown as NonNullable<ReturnType<typeof input>["vertexLayouts"]>;
    expect(memo.resolve(input({ vertexLayouts: updatedLayouts })).pipelineKey).toBe(resolveNativeRenderState(input({ vertexLayouts: updatedLayouts })).pipelineKey);
    expect(memo.resolve(input({ targetWidth: 128 }))).toEqual(resolveNativeRenderState(input({ targetWidth: 128 })));
  });

  it("throws again for an input that failed, and for invalid layouts every time", () => {
    const memo = new NativeRenderStateMemo();
    const bad = input({ sampleCount: 2 });
    expect(() => memo.resolve(bad)).toThrow(/sample count/);
    expect(() => memo.resolve(bad)).toThrow(/sample count/);
    const layouts = [{ arrayStride: 6, stepMode: "vertex" as const, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] }];
    expect(() => memo.validateLayouts(layouts)).toThrow();
    expect(() => memo.validateLayouts(layouts)).toThrow();
    const good = input().vertexLayouts!;
    const limits = Object.freeze(Object.create({ maxVertexBuffers: 8 })) as { maxVertexBuffers: number };
    expect(memo.validateLayouts(good, limits)).toBe(memo.validateLayouts(input().vertexLayouts!, limits));
  });
});

describe("WebGPU perf round 3: generated-PBR material slots on the device", () => {
  const ownBlock = (uniforms: ReadonlyMap<string, UniformValue>) => generatedPbrBlockBytes(pack(uniforms), GENERATED_PBR_OBJECT_BLOCK);
  async function fixture() {
    const contents = new Map<object, Uint8Array>();
    const writes: { label?: string; offset: number; size: number }[] = [];
    const native = {
      queue: {
        submit() {}, onSubmittedWorkDone: async () => {}, writeTexture() {},
        writeBuffer(buffer: { label?: string; size: number }, offset: number, data: ArrayBuffer | ArrayBufferView, dataOffset = 0, size?: number) {
          const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          const bytes = view.subarray(dataOffset, size === undefined ? undefined : dataOffset + size);
          let image = contents.get(buffer);
          if (!image) { image = new Uint8Array(buffer.size); contents.set(buffer, image); }
          image.set(bytes, offset);
          writes.push({ label: buffer.label, offset, size: bytes.byteLength });
        }
      },
      createBuffer: ({ label, size }: { readonly label?: string; readonly size: number }) => ({ label, size, destroy() {} }),
      createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createShaderModule: () => ({}),
      createSampler: () => ({}),
      createRenderPipeline: () => ({ getBindGroupLayout: (index: number) => ({ index }) }),
      createBindGroup: (descriptor: { entries: readonly { resource: unknown }[] }) => ({ descriptor }),
      createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setViewport() {}, setScissorRect() {},
        draw() {}, end() {} }), finish: () => ({}) }),
      destroy() {}
    };
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike }, nativeDrawBatching: true });
    const features = normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none" });
    const generated = generateProgramImpl(features, { flags });
    const shader = device.createShaderProgram({ label: "generated", marker: GENERATED_PROGRAM_MARKER,
      vertex: generated.vertex, fragment: generated.fragment, generatedProgram: generated.descriptor! });
    const vertices = device.createBuffer("vertex", 72);
    const frame = device.createBuffer("uniform", 304, new Float32Array(76));
    const target = device.createRenderTarget({ width: 2, height: 2, format: "rgba16f", depth: false });
    const materialImage = () => [...contents].filter(([buffer]) => (buffer as { label?: string }).label?.endsWith("-generated-pbr-material")).map(([, image]) => image);
    const drawFrame = (uniforms: ReadonlyMap<string, UniformValue>) => {
      device.beginFrame(2, 2); device.setRenderTarget(target); device.bindUniformBuffer(frame, 0);
      try {
        device.draw({ label: "pbr", topology: "triangles", vertexBuffer: vertices, vertexFormat: VertexFormat.P3N3, vertexCount: 3, shader, uniforms: new Map(uniforms) });
      } finally { device.endFrame(); }
    };
    return { device, drawFrame, materialImage, writes };
  }
  const lit = () => new Map<string, UniformValue>([
    ["u_modelMatrix", matrix(1)], ["u_normalMatrix", matrix(2)], ["u_baseColor", [0.2, 0.4, 0.6, 1]], ["u_metallic", 0.25], ["u_roughness", 0.5]
  ]);

  it("uploads the same material bytes as a full pack when a draw's matrices change, with only the changed words written", async () => {
    const f = await fixture();
    const first = lit();
    f.drawFrame(first);
    expect(f.materialImage()).toEqual([ownBlock(first)]);
    const moved = lit(); moved.set("u_modelMatrix", matrix(4));
    const written = f.writes.length;
    f.drawFrame(moved);
    expect(f.materialImage()).toEqual([ownBlock(moved)]);
    const partial = f.writes.slice(written).filter(write => write.label?.endsWith("-generated-pbr-material"));
    expect(partial).toEqual([{ label: "pbr-generated-pbr-material", offset: 0, size: 64 }]);
    const recoloured = lit(); recoloured.set("u_modelMatrix", matrix(4)); recoloured.set("u_metallic", 0.75);
    f.drawFrame(recoloured);
    expect(f.materialImage()).toEqual([ownBlock(recoloured)]);
    const unchanged = f.writes.length;
    f.drawFrame(recoloured);
    expect(f.writes.length).toBe(unchanged);
    f.device.dispose();
  });

  it("still rejects an invalid uniform after the draw slot was cached, then recovers", async () => {
    const f = await fixture();
    f.drawFrame(lit());
    f.drawFrame(lit());
    const broken = lit(); broken.set("u_modelMatrix", [...matrix(1).slice(0, 15), Number.NaN]);
    expect(() => f.drawFrame(broken)).toThrow(/u_modelMatrix/);
    const huge = lit(); huge.set("u_normalMatrix", [...matrix(2).slice(0, 15), 1e40]);
    expect(() => f.drawFrame(huge)).toThrow();
    const again = lit(); again.set("u_baseColor", [1, 1, 1, 1]);
    f.drawFrame(again);
    expect(f.materialImage()).toEqual([ownBlock(again)]);
    f.device.dispose();
  });
});

describe("WebGPU perf round 3: portable uniform slots on the device", () => {
  async function fixture() {
    const contents = new Map<object, Uint8Array>();
    const native = {
      queue: {
        submit() {}, onSubmittedWorkDone: async () => {}, writeTexture() {},
        writeBuffer(buffer: { size: number }, offset: number, data: ArrayBuffer | ArrayBufferView) {
          const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          let image = contents.get(buffer);
          if (!image) { image = new Uint8Array(buffer.size); contents.set(buffer, image); }
          image.set(view, offset);
        }
      },
      createBuffer: ({ label, size }: { readonly label?: string; readonly size: number }) => ({ label, size, destroy() {} }),
      createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createSampler: () => ({}),
      createShaderModule: (descriptor: unknown) => ({ descriptor }),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroup: () => ({}),
      createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setViewport() {}, setScissorRect() {}, draw() {}, end() {} }), finish: () => ({}) }),
      destroy() {}
    };
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike }, nativeDrawBatching: true });
    const library = new ShaderLibrary();
    library.register({ name: "slot-portable", marker: "slot-portable",
      vertex: "// slot-portable\nlayout(location=0) in vec3 a_position; uniform mat4 u_m[4]; uniform vec4 u_color; uniform float u_scale; void main() { gl_Position = u_m[0] * vec4(a_position * u_scale, 1.0); }",
      fragment: "// slot-portable\nout vec4 o; uniform vec4 u_color; void main() { o = u_color; }",
      portableBindings: [{ name: "u_m", kind: "mat4", arrayLength: 4 }, { name: "u_color", kind: "vec4" }, { name: "u_scale", kind: "float" }],
      webgpu: {
        vertex: "// slot-portable\n/* @aura3d-bindings */\n@vertex fn vs_main(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> { return aura.u_m[0] * vec4<f32>(p * aura.u_scale, 1.0); }",
        fragment: "// slot-portable\n/* @aura3d-bindings */\n@fragment fn fs_main() -> @location(0) vec4<f32> { return aura.u_color; }"
      } });
    const shader = ShaderModule.fromLibrary(library, "slot-portable").compile(device);
    const vertices = device.createBuffer("vertex", 36);
    const target = device.createRenderTarget({ width: 2, height: 2, depth: false });
    const drawFrame = (uniforms: Map<string, UniformValue>) => {
      device.beginFrame(2, 2); device.setRenderTarget(target);
      try { device.draw({ label: "slot", topology: "triangles", vertexBuffer: vertices, vertexFormat: VertexFormat.P3, vertexCount: 3, shader, uniforms: new Map(uniforms) }); }
      finally { device.endFrame(); }
    };
    const image = () => [...contents].filter(([buffer]) => (buffer as { label?: string }).label?.endsWith("-portable-uniforms")).map(([, bytes]) => bytes);
    return { device, drawFrame, image };
  }
  const values = (matrices: number, color: number[], scale?: number) => new Map<string, UniformValue>([
    ["u_m", Float32Array.from({ length: matrices * 16 }, (_, index) => index + 1)], ["u_color", color],
    ...(scale === undefined ? [] : [["u_scale", scale] as [string, UniformValue]])
  ]);
  const fresh = async (uniforms: Map<string, UniformValue>) => { const f = await fixture(); f.drawFrame(uniforms); const bytes = f.image(); f.device.dispose(); return bytes; };

  it("rewrites changed members to the bytes a first upload of the same values has, including shorter prefixes and removed values", async () => {
    const f = await fixture();
    const frames = [values(4, [1, 0, 0, 1], 2), values(4, [0, 1, 0, 1], 2), values(1, [0, 1, 0, 1], 2), values(2, [0, 1, 0, 1]), values(2, [0, 1, 0, 1])];
    for (const uniforms of frames) {
      f.drawFrame(uniforms);
      expect(f.image()).toEqual(await fresh(uniforms));
    }
    f.device.dispose();
  });

  it("still rejects a malformed value after the slot was cached, then recovers", async () => {
    const f = await fixture();
    f.drawFrame(values(4, [1, 0, 0, 1], 2));
    f.drawFrame(values(4, [1, 0, 0, 1], 2));
    const broken = values(4, [1, 0, 0, 1], 2); broken.set("u_m", new Float32Array(20));
    expect(() => f.drawFrame(broken)).toThrow(/wrong number or kind of components/);
    const nan = values(4, [1, 0, 0, 1], 2); nan.set("u_scale", Number.NaN);
    expect(() => f.drawFrame(nan)).toThrow();
    const ok = values(3, [1, 1, 0, 1], 3);
    f.drawFrame(ok);
    expect(f.image()).toEqual(await fresh(ok));
    f.device.dispose();
  });
});
