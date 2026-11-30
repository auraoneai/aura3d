import { afterEach, describe, expect, it, vi } from "vitest";
import { WebGPUDevice } from "../../../packages/rendering/src/WebGPUDevice";
import { registerPostPass, type PostPassDescriptor } from "../../../packages/rendering/src/contracts/post";
import { collectCustomPassTextures, MAX_CUSTOM_PASS_TEXTURES, setCustomPassGlUniform } from "../../../packages/rendering/src/post/CustomPassTextures";
import { postSkippedReasons, resetPostSkipped } from "../../../packages/rendering/src/renderer/postSkipped";
import { resolveTranslatedCustomPass } from "../../../packages/rendering/src/webgpu/WebGPUCustomPassTranslation";
import { Texture } from "../../../packages/rendering/src/Texture";
import type { RenderTarget } from "../../../packages/rendering/src/RenderDevice";
import type { PostDiagnosticToken } from "../../../packages/rendering/src/renderer/PostDiagnosticsScope";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite.js";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { Prd03PostSurface } from "../../../packages/engine/src/agent-api/postBridge";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { mergedCustomPasses } from "../../../packages/rendering/src/post/v2Stages";

/*
 * three.js r187 parity (s10): app textures as inputs of a custom post pass, and GLSL-only passes on the WebGPU
 * chain. Pixel results on both back ends are checked in tests/browser/parity-post*.spec.ts; these tests cover the
 * binding plan, the skip diagnostics and the engine API without a GPU.
 */

const releases: Array<() => void> = [];
afterEach(() => {
  while (releases.length) releases.pop()!();
  setRendererQrFlags({ on: () => false, any: () => false } as never);
  resetPostSkipped();
});

const rgba = (label: string, dimension: "2d" | "3d" = "2d"): Texture =>
  new Texture({ width: 1, height: 1, ...(dimension === "3d" ? { dimension, depth: 1 } : {}), data: new Uint8Array([255, 0, 0, 255]), label });
const frame = { width: 8, height: 8, timeSeconds: 0, frameIndex: 0 } as never;

function register(id: string, overrides: Partial<PostPassDescriptor>): PostPassDescriptor {
  const descriptor = {
    id: `test.s10.${id}`, owner: "prd03", flag: "A3D_QR_POST", space: "linear-hdr", insertAt: "before-tonemap",
    inputs: ["color"], fragment: { glsl: "void main() { outColor = texture(u_color, v_uv); }" }, gpuOnly: true, ...overrides
  } as PostPassDescriptor;
  releases.push(registerPostPass(descriptor));
  return descriptor;
}

describe("collectCustomPassTextures", () => {
  it("returns the live textures in the order the pass supplies them", () => {
    const a = rgba("a"), b = rgba("b", "3d");
    const pass = { id: "p", textures: () => ({ u_a: a, u_b: b }) };
    expect(collectCustomPassTextures(pass, frame)).toEqual([{ name: "u_a", texture: a }, { name: "u_b", texture: b }]);
    expect(postSkippedReasons()).toEqual([]);
  });

  it("returns an empty list for a pass without textures", () => {
    expect(collectCustomPassTextures({ id: "p" }, frame)).toEqual([]);
  });

  it.each([
    ["disposed", () => { const t = rgba("dead"); t.dispose(); return t; }],
    ["missing", () => null],
    ["a cube map", () => ({ disposed: false, dimension: "cube", label: "cube" }) as unknown as Texture]
  ])("skips the pass and records the sampler name when a texture is %s", (_label, make) => {
    const pass = { id: "p", textures: () => ({ u_ok: rgba("ok"), u_bad: make() }) };
    expect(collectCustomPassTextures(pass, frame)).toBeNull();
    expect(postSkippedReasons()).toEqual(["POSTPROCESS_INPUT_UNAVAILABLE:p:texture:u_bad"]);
  });

  it("clears the recorded reason once the texture is live again", () => {
    let current: Texture | null = null;
    const pass = { id: "p", textures: () => ({ u_t: current }) };
    expect(collectCustomPassTextures(pass, frame)).toBeNull();
    current = rgba("back");
    expect(collectCustomPassTextures(pass, frame)).toHaveLength(1);
    expect(postSkippedReasons()).toEqual([]);
  });

  it(`rejects more than ${MAX_CUSTOM_PASS_TEXTURES} textures on one pass`, () => {
    const many = Object.fromEntries(Array.from({ length: MAX_CUSTOM_PASS_TEXTURES + 1 }, (_unused, index) => [`u_t${index}`, rgba(`t${index}`)]));
    expect(collectCustomPassTextures({ id: "p", textures: () => many }, frame)).toBeNull();
    expect(postSkippedReasons()).toEqual([`POSTPROCESS_INPUT_UNAVAILABLE:p:texture:u_t${MAX_CUSTOM_PASS_TEXTURES}`]);
  });
});

describe("setCustomPassGlUniform", () => {
  const INT = 1, BOOL = 2, INT_VEC2 = 3, FLOAT = 4, UNSIGNED_INT = 5;
  function fakeGl(types: Record<string, number>) {
    const names = Object.keys(types);
    const calls: Array<readonly [string, ...number[]]> = [];
    const gl = {
      ACTIVE_UNIFORMS: 0, INT, BOOL, INT_VEC2, UNSIGNED_INT, INT_VEC3: 10, INT_VEC4: 11, BOOL_VEC2: 12, BOOL_VEC3: 13, BOOL_VEC4: 14,
      getProgramParameter: () => names.length,
      getActiveUniform: (_program: unknown, index: number) => ({ name: names[index]!, type: types[names[index]!]! }),
      getUniformLocation: (_program: unknown, name: string) => (name in types ? { name } : null),
      uniform1i: (_l: unknown, x: number) => calls.push(["1i", x]), uniform2i: (_l: unknown, x: number, y: number) => calls.push(["2i", x, y]),
      uniform1ui: (_l: unknown, x: number) => calls.push(["1ui", x]), uniform1f: (_l: unknown, x: number) => calls.push(["1f", x]),
      uniform2f: (_l: unknown, x: number, y: number) => calls.push(["2f", x, y]),
      uniform3f: (_l: unknown, x: number, y: number, z: number) => calls.push(["3f", x, y, z]),
      uniform4f: (_l: unknown, x: number, y: number, z: number, w: number) => calls.push(["4f", x, y, z, w])
    } as unknown as WebGL2RenderingContext;
    return { gl, calls };
  }

  it("uses the integer entry points for int, bool, uint and ivec uniforms and the float ones otherwise", () => {
    const { gl, calls } = fakeGl({ u_mode: INT, u_on: BOOL, u_cell: INT_VEC2, u_count: UNSIGNED_INT, u_gain: FLOAT, u_tint: FLOAT });
    const program = {} as WebGLProgram;
    setCustomPassGlUniform(gl, program, "u_mode", 2);
    setCustomPassGlUniform(gl, program, "u_on", 1);
    setCustomPassGlUniform(gl, program, "u_cell", [3, 4]);
    setCustomPassGlUniform(gl, program, "u_count", 7);
    setCustomPassGlUniform(gl, program, "u_gain", 0.5);
    setCustomPassGlUniform(gl, program, "u_tint", [1, 2, 3]);
    setCustomPassGlUniform(gl, program, "u_absent", 9);
    expect(calls).toEqual([["1i", 2], ["1i", 1], ["2i", 3, 4], ["1ui", 7], ["1f", 0.5], ["3f", 1, 2, 3]]);
  });
});

describe("resolveTranslatedCustomPass", () => {
  const GLSL = "uniform float u_k; void main() { outColor = texture(u_color, v_uv) * u_k; }";

  it("is ready at once on a device that cannot report compilation messages", () => {
    const owner = {};
    const result = resolveTranslatedCustomPass(owner, { createShaderModule: () => ({}) }, GLSL, "p");
    expect(result.status).toBe("ready");
    expect(result.status === "ready" && result.translation.uniforms).toEqual([{ name: "u_k", type: "float", slot: 2 }]);
  });

  it("stays pending until the module's compilation check settles, then becomes ready", async () => {
    const owner = {};
    let settle!: (info: { messages: readonly { type: string; message: string }[] }) => void;
    const device = { createShaderModule: vi.fn(() => ({ getCompilationInfo: () => new Promise<{ messages: readonly { type: string; message: string }[] }>((resolve) => { settle = resolve; }) })) };
    expect(resolveTranslatedCustomPass(owner, device, GLSL, "p").status).toBe("pending");
    expect(resolveTranslatedCustomPass(owner, device, GLSL, "p").status).toBe("pending");
    settle({ messages: [{ type: "warning", message: "unused" }] });
    await Promise.resolve();
    expect(resolveTranslatedCustomPass(owner, device, GLSL, "p").status).toBe("ready");
    expect(device.createShaderModule).toHaveBeenCalledTimes(1);
  });

  it("fails with the compiler's message when the generated module has an error", async () => {
    const owner = {};
    const device = { createShaderModule: () => ({ getCompilationInfo: () => Promise.resolve({ messages: [{ type: "error", message: "bad token", lineNum: 12 }] }) }) };
    expect(resolveTranslatedCustomPass(owner, device, GLSL, "p").status).toBe("pending");
    await Promise.resolve();
    expect(resolveTranslatedCustomPass(owner, device, GLSL, "p")).toEqual({ status: "failed", detail: "line 12: bad token" });
  });

  it("fails without touching the device for GLSL the generator rejects", () => {
    const device = { createShaderModule: vi.fn() };
    const result = resolveTranslatedCustomPass({}, device, "struct S { float a; }; void main() {}", "p");
    expect(result).toEqual({ status: "failed", detail: "GLSL to WGSL: structs are not supported" });
    expect(device.createShaderModule).not.toHaveBeenCalled();
  });
});

/* The WebGPU custom-pass seam, driven on the prototype with a stand-in `this` (as tests/unit/parity/webgpu-custom-pass.test.ts does). */
interface Seams {
  executeWebGPUCustomPass(this: unknown, pass: PostPassDescriptor, source: RenderTarget, token: PostDiagnosticToken | undefined,
    frame: { readonly timeSeconds: number; readonly frameIndex: number; readonly blackboard: Map<string, unknown>; readonly canProvideLinearDepth?: boolean; readonly resolveLinearDepthView?: () => unknown }): RenderTarget | null;
}
const seams = WebGPUDevice.prototype as unknown as Seams;

function standInDevice() {
  const draws: Array<Record<string, unknown>> = [];
  const self = {
    device: { createShaderModule: () => ({}) },
    requireRenderTarget: (target: RenderTarget) => target,
    flushNativeRenderTargetClear: () => undefined,
    createRenderTarget: (options: { label: string }) => ({ id: options.label, width: 64, height: 32, nativeView: { view: options.label }, dispose: () => undefined }) as unknown as RenderTarget,
    getNativeEffectTexture: (source: Texture) => ({ createView: (descriptor?: { dimension?: string }) => ({ viewOf: source.label, dimension: descriptor?.dimension ?? "2d" }) }),
    runWebGPUFullscreenPass: (args: Record<string, unknown>) => { draws.push(args); }
  };
  return { self, draws };
}
const source = () => ({ id: "src", label: "src", width: 64, height: 32, nativeView: { view: "src" }, dispose: () => undefined }) as unknown as RenderTarget;
const run = (self: unknown, pass: PostPassDescriptor, frameExtra: object = {}) =>
  seams.executeWebGPUCustomPass.call(self, pass, source(), undefined, { timeSeconds: 3, frameIndex: 0, blackboard: new Map(), ...frameExtra });

describe("WebGPU custom pass: generated WGSL and app textures", () => {
  it("draws a GLSL-only pass through generated WGSL, with uniforms packed by declared name", () => {
    const pass = register("auto", {
      fragment: { glsl: "uniform vec3 u_tint; uniform float u_gain; void main() { outColor = vec4(texture(u_color, v_uv).rgb * u_tint * u_gain, 1.0); }" },
      // Supplied in a different order than declared: the generated module reads each by its own slot.
      uniforms: () => ({ u_gain: 0.5, u_tint: [1, 2, 3] })
    });
    const { self, draws } = standInDevice();
    expect(run(self, pass)).not.toBeNull();
    expect(draws).toHaveLength(1);
    expect(draws[0]).toMatchObject({ label: "webgpu-custom:test.s10.auto", entryPoint: "fs_main" });
    expect(String(draws[0]!.fragment)).toContain("fn fs_main(");
    expect(Array.from(draws[0]!.uniforms as Float32Array)).toEqual([1 / 64, 1 / 32, 3, 0, 64, 32, 0, 0, 1, 2, 3, 0, 0.5, 0, 0, 0]);
    expect(draws[0]!.views).toEqual([{ view: "src" }]);
    expect(postSkippedReasons()).toEqual([]);
  });

  it("binds app textures after the colour input in the order the generated module declares them", () => {
    const noise = rgba("noise"), lut = rgba("lut", "3d");
    const pass = register("textured", {
      fragment: { glsl: "uniform sampler3D u_lut; uniform sampler2D u_noise; void main() { outColor = texture(u_lut, texture(u_noise, v_uv).rgb) + texture(u_color, v_uv); }" },
      textures: () => ({ u_noise: noise, u_lut: lut })
    });
    const { self, draws } = standInDevice();
    expect(run(self, pass)).not.toBeNull();
    expect(draws[0]!.views).toEqual([{ view: "src" }, { viewOf: "lut", dimension: "3d" }, { viewOf: "noise", dimension: "2d" }]);
  });

  it("binds linear depth for a generated pass that declares the depth input", () => {
    const pass = register("depth", { inputs: ["color", "depth"], fragment: { glsl: "void main() { outColor = vec4(texture(u_depthLinear, v_uv).r); }" } });
    const { self, draws } = standInDevice();
    expect(run(self, pass, { canProvideLinearDepth: true, resolveLinearDepthView: () => ({ view: "linear-depth" }) })).not.toBeNull();
    expect(draws[0]!.views).toEqual([{ view: "src" }, { view: "linear-depth" }]);
  });

  it("skips a generated pass whose sampler has no texture, and one whose texture has the wrong dimension", () => {
    const { self, draws } = standInDevice();
    const missing = register("missing", { fragment: { glsl: "uniform sampler2D u_t; void main() { outColor = texture(u_t, v_uv); }" } });
    expect(run(self, missing)).toBeNull();
    const wrong = register("wrong", { fragment: { glsl: "uniform sampler3D u_t; void main() { outColor = texture(u_t, vec3(v_uv, 0.0)); }" }, textures: () => ({ u_t: rgba("flat") }) });
    expect(run(self, wrong)).toBeNull();
    expect(draws).toHaveLength(0);
    expect(postSkippedReasons()).toEqual([
      "POSTPROCESS_INPUT_UNAVAILABLE:test.s10.missing:texture:u_t", "POSTPROCESS_INPUT_UNAVAILABLE:test.s10.wrong:texture:u_t"
    ]);
  });

  it("appends app textures after the colour view for a pass with authored WGSL", () => {
    const dirt = rgba("dirt");
    const pass = register("authored", {
      fragment: { glsl: "void main() {}", wgsl: "@fragment fn fs_custom() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }" },
      textures: () => ({ u_dirt: dirt })
    });
    const { self, draws } = standInDevice();
    expect(run(self, pass)).not.toBeNull();
    expect(draws[0]).toMatchObject({ entryPoint: "fs_custom" });
    expect(draws[0]!.views).toEqual([{ view: "src" }, { viewOf: "dirt", dimension: "2d" }]);
  });

  it("reports a pending compilation check as WGSL_TRANSLATION_PENDING and draws nothing", () => {
    const pass = register("pending", { fragment: { glsl: "void main() { outColor = texture(u_color, v_uv) * 0.25; }" } });
    const { self, draws } = standInDevice();
    self.device = { createShaderModule: () => ({ getCompilationInfo: () => new Promise(() => undefined) }) } as never;
    expect(run(self, pass)).toBeNull();
    expect(draws).toHaveLength(0);
    expect(postSkippedReasons()).toEqual(["WGSL_TRANSLATION_PENDING:test.s10.pending"]);
  });
});

describe("effects.shaderPass textures and app.post.setPassTexture", () => {
  const GLSL = "uniform sampler2D u_noise; void main() { outColor = texture(u_color, v_uv) * texture(u_noise, v_uv); }";
  const handle = () => texture.data({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) });

  it("keeps the texture record on the pass and rejects values that are not live texture handles", () => {
    const noise = handle();
    expect(effects.shaderPass({ name: "t", glsl: GLSL, textures: { u_noise: noise } }).textures).toEqual({ u_noise: noise });
    expect(effects.shaderPass({ name: "t", glsl: GLSL }).textures).toBeUndefined();
    expect(() => effects.shaderPass({ name: "t", glsl: GLSL, textures: { u_noise: "noise.png" as never } })).toThrowError(/texture "u_noise"/);
    expect(() => effects.shaderPass({ name: "t", glsl: GLSL, textures: { "bad name": noise } })).toThrowError(/texture "bad name"/);
    expect(() => effects.shaderPass({ name: "t", glsl: GLSL, textures: 3 as never })).toThrowError(/textures must be a record/);
  });

  it("resolves handles to the live textures on the registered descriptor, and setPassTexture replaces or removes one", () => {
    setRendererQrFlags({ on: (name: string) => name === "A3D_QR_POST", any: () => false } as never);
    const surface = new Prd03PostSurface(resolveQrFlags({ options: ["post"] }));
    const first = handle(), second = handle();
    releases.push(surface.addPostPass(effects.shaderPass({ name: "s10-engine", glsl: GLSL, textures: { u_noise: first } })));
    const descriptor = mergedCustomPasses({ antiAliasing: "off", depthRange: { near: 0.1, far: 100, projection: "perspective" }, exposure: 1, toneMapping: "aces", dither: false })
      .find((pass) => pass.id === "prd03.custom.s10-engine")!;
    const resolved = () => descriptor.textures!(frame);
    expect(resolved().u_noise).toBeInstanceOf(Texture);
    const before = resolved().u_noise;
    surface.setPassTexture("s10-engine", "u_noise", second);
    expect(resolved().u_noise).toBeInstanceOf(Texture);
    expect(resolved().u_noise).not.toBe(before);
    surface.setPassTexture("s10-engine", "u_noise", null);
    expect(resolved()).toEqual({});
    expect(() => surface.setPassTexture("s10-engine", "u_noise", {} as never)).toThrowError(/live texture handle/);
    expect(() => surface.setPassTexture("s10-engine", "not a name", second)).toThrowError(/sampler uniform name/);
  });

  it("a disposed handle resolves to no texture, which skips the pass", () => {
    setRendererQrFlags({ on: (name: string) => name === "A3D_QR_POST", any: () => false } as never);
    const surface = new Prd03PostSurface(resolveQrFlags({ options: ["post"] }));
    const dead = handle();
    releases.push(surface.addPostPass(effects.shaderPass({ name: "s10-dead", glsl: GLSL, textures: { u_noise: dead } })));
    dead.dispose();
    const descriptor = mergedCustomPasses({ antiAliasing: "off", depthRange: { near: 0.1, far: 100, projection: "perspective" }, exposure: 1, toneMapping: "aces", dither: false })
      .find((pass) => pass.id === "prd03.custom.s10-dead")!;
    expect(collectCustomPassTextures(descriptor, frame)).toBeNull();
    expect(postSkippedReasons()).toEqual(["POSTPROCESS_INPUT_UNAVAILABLE:prd03.custom.s10-dead:texture:u_noise"]);
  });
});
