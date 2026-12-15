/**
 * three.js r187 parity (s11) harness: render into every colour format of the shared format table and read it back,
 * on the back end named in the query string (`?backend=webgl2` or `?backend=webgpu`).
 *
 * It drives the render device directly (no scene, no tone mapping, no post chain), so a value read back is exactly
 * what one fragment shader wrote. `parity-render-target-formats-cases.ts` holds the assertions; the WebGL2 and WebGPU
 * specs run the same cases.
 */
import { createRenderTarget, resizeRenderTarget } from "../../packages/engine/src/public/renderTarget";
import {
  RenderTargetFormatError, Sampler, Texture, TextureBinding, VertexFormat, createRenderDevice, getWebGL2ErrorMessage, getWebGPUErrorMessage, isWebGL2Available,
  isWebGPUAvailable, listColorTextureFormats, packR11G11B10F, requestWebGPUAvailability, packRGB10A2, packRGB9E5, toHalfFloat,
  type RenderDevice, type RenderShaderProgram, type RenderTarget, type RenderTargetDescriptor, type TextureFormatInfo
} from "@aura3d/rendering";

const SIZE = 8;
type Vec4 = readonly [number, number, number, number];

interface ErrorReport { readonly name: string; readonly code: string | null; readonly message: string; readonly format: string | null; readonly backend: string | null; readonly requires: string | null; readonly typed: boolean }
interface FormatCase {
  readonly format: string; readonly kind: string; readonly channels: number;
  readonly support: unknown;
  readonly error?: ErrorReport;
  /** Value the fragment shader wrote, and the clear value. */
  readonly written?: Vec4; readonly cleared?: Vec4;
  /** Centre pixel after a clear only, after a draw (asynchronous readback), and through the blocking readback. */
  readonly clearPixel?: readonly number[]; readonly drawPixel?: readonly number[]; readonly syncPixel?: readonly number[] | null;
  readonly arrayType?: string; readonly length?: number;
  /** Every pixel of the drawn frame equals the centre pixel. */
  readonly uniform?: boolean;
}

declare global {
  interface Window { __PARITY_S11_FORMATS__?: Record<string, unknown> }
}

const requested = new URLSearchParams(location.search).get("backend") === "webgpu" ? "webgpu" : "webgl2";
const STATE = { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" } as const;
const DEPTH_STATE = { depthTest: true, depthWrite: true, cullMode: "none", blend: false, depthCompare: "less-equal" } as const;
const NEAREST = new Sampler({ minFilter: "nearest", magFilter: "nearest" });

function describeError(error: unknown): ErrorReport {
  const value = error as { name?: string; code?: string; message?: string; format?: string; backend?: string; requires?: string };
  return {
    name: value?.name ?? "Error", code: value?.code ?? null, message: value?.message ?? String(error), format: value?.format ?? null,
    backend: value?.backend ?? null, requires: value?.requires ?? null, typed: error instanceof RenderTargetFormatError
  };
}

const VERTEX_GLSL = (marker: string) => `#version 300 es
// ${marker}
in vec3 a_position;
uniform float u_z;
void main() { gl_Position = vec4(a_position.xy, u_z * 2.0 - 1.0, 1.0); }`;
const VERTEX_WGSL = `/* @aura3d-bindings */
@vertex fn vs_main(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> { return vec4<f32>(position.xy, aura.u_z, 1.0); }`;

function shader(device: RenderDevice, name: string, glslBody: string, wgslBody: string, bindings: readonly { name: string; kind: "float" | "vec4" | "texture2d" | "texture2d-array" | "texture3d" | "depth2d" | "depth-cube" | "depth-cube-compare"; required?: boolean; sampleType?: "uint" | "sint" }[]): RenderShaderProgram {
  const marker = `@aura3d-shader:parity-s11-${name}`;
  return device.createShaderProgram({
    label: `parity-s11-${name}`, marker,
    vertex: VERTEX_GLSL(marker),
    fragment: `#version 300 es\n// ${marker}\nprecision highp float;\nprecision highp int;\n${glslBody}`,
    portableBindings: [{ name: "u_z", kind: "float", required: true }, ...bindings],
    webgpu: { vertex: VERTEX_WGSL, fragment: `/* @aura3d-bindings */\n${wgslBody}` }
  });
}

/** Values chosen so each format shows what it can store: fractions, values above 1, negatives, exact integers. */
function writtenValue(info: TextureFormatInfo): Vec4 {
  if (info.format === "rgb10a2ui") return [3, 1000, 77, 2];
  if (info.kind === "uint") return info.bytesPerPixel / info.channels === 1 ? [3, 200, 77, 255] : info.bytesPerPixel / info.channels === 2 ? [3, 60000, 77, 65535] : [3, 16000000, 77, 100000];
  if (info.kind === "sint") return info.bytesPerPixel / info.channels === 1 ? [-3, 100, -128, 127] : info.bytesPerPixel / info.channels === 2 ? [-3, 30000, -32768, 77] : [-3, 16000000, -100000, 77];
  if (info.kind === "float") return info.packed ? [4.5, 0.25, 0.125, 1] : [4.5, -2.25, 0.125, 1];
  // Normalized formats: 4.5 in red must clamp to 1.
  return info.format === "rgba8" || info.format === "rgb10a2" ? [4.5, 0.25, 0.75, 1] : [0.5, 0.25, 0.75, 1];
}

function clearValue(info: TextureFormatInfo): Vec4 {
  if (info.format === "rgb10a2ui") return [5, 6, 7, 1];
  if (info.kind === "uint") return [5, 6, 7, 8];
  if (info.kind === "sint") return [-5, 6, -7, 8];
  if (info.kind === "float") return [2, 0.5, 0.25, 1];
  return [0.2, 0.4, 0.6, 1];
}

async function run(): Promise<Record<string, unknown>> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.body.append(canvas);
  // The WebGPU device renders offscreen only here: nothing is presented to a canvas.
  const device = await createRenderDevice(requested === "webgpu" ? { backend: "webgpu" } : { backend: "webgl2", canvas });
  const vertices = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
  const vertexBuffer = device.createBuffer("vertex", vertices.byteLength, vertices);
  const programs = {
    float: shader(device, "float", "uniform vec4 u_value;\nout vec4 o;\nvoid main() { o = u_value; }",
      "@fragment fn fs_main() -> @location(0) vec4<f32> { return aura.u_value; }", [{ name: "u_value", kind: "vec4", required: true }]),
    uint: shader(device, "uint", "uniform vec4 u_value;\nout uvec4 o;\nvoid main() { o = uvec4(u_value); }",
      "@fragment fn fs_main() -> @location(0) vec4<u32> { return vec4<u32>(aura.u_value); }", [{ name: "u_value", kind: "vec4", required: true }]),
    sint: shader(device, "sint", "uniform vec4 u_value;\nout ivec4 o;\nvoid main() { o = ivec4(u_value); }",
      "@fragment fn fs_main() -> @location(0) vec4<i32> { return vec4<i32>(aura.u_value); }", [{ name: "u_value", kind: "vec4", required: true }])
  };
  const programFor = (info: TextureFormatInfo): RenderShaderProgram => info.kind === "uint" ? programs.uint : info.kind === "sint" ? programs.sint : programs.float;

  const fill = (target: RenderTarget, program: RenderShaderProgram, uniforms: Map<string, unknown>, clear: Vec4 | null, state: unknown = STATE): void => {
    device.setRenderTarget(target);
    device.beginFrame(target.width, target.height);
    try {
      if (clear) device.clear(clear);
      device.draw({ label: "parity-s11-fill", topology: "triangles", vertexBuffer, vertexFormat: VertexFormat.P3, vertexCount: 3, shader: program,
        renderState: state as never, uniforms: uniforms as never });
    } finally {
      device.endFrame();
      device.setRenderTarget(null);
    }
  };
  const clearOnly = (target: RenderTarget, clear: Vec4): void => {
    device.setRenderTarget(target);
    device.beginFrame(target.width, target.height);
    try { device.clear(clear); } finally { device.endFrame(); device.setRenderTarget(null); }
  };
  const read = async (target: RenderTarget, attachment = 0) => await device.readRenderTargetPixels!({ target, attachment });
  const centre = (pixels: ArrayLike<number>, width = SIZE, height = SIZE): number[] => {
    const offset = ((height >> 1) * width + (width >> 1)) * 4;
    return [pixels[offset]!, pixels[offset + 1]!, pixels[offset + 2]!, pixels[offset + 3]!];
  };
  const isUniform = (pixels: ArrayLike<number>): boolean => {
    for (let index = 4; index < pixels.length; index += 1) if (pixels[index] !== pixels[index % 4]) return false;
    return true;
  };
  const attempt = async <T>(body: () => Promise<T> | T): Promise<T | { failure: ErrorReport }> => {
    try { return await body(); } catch (error) { try { device.setRenderTarget(null); } catch { /* keep the first failure */ } return { failure: describeError(error) }; }
  };

  // 1. Every colour format: support query, then clear, draw and read back (or the typed error).
  const formats: FormatCase[] = [];
  for (const info of listColorTextureFormats()) {
    const support = device.getRenderTargetFormatSupport!(info.format);
    const base = { format: info.format, kind: info.kind, channels: info.channels, support };
    let target: RenderTarget | undefined;
    try {
      target = device.createRenderTarget({ width: SIZE, height: SIZE, format: info.format, depth: false, label: `parity-s11-${info.format}` });
      const cleared = clearValue(info), written = writtenValue(info);
      clearOnly(target, cleared);
      const clearPixels = await read(target);
      fill(target, programFor(info), new Map<string, unknown>([["u_value", written], ["u_z", 0.5]]), cleared);
      const drawPixels = await read(target);
      const sync = device.readRenderTargetPixelsSync ? device.readRenderTargetPixelsSync({ target }) : null;
      formats.push({ ...base, written, cleared, clearPixel: centre(clearPixels), drawPixel: centre(drawPixels), syncPixel: sync ? centre(sync) : null,
        arrayType: drawPixels.constructor.name, length: drawPixels.length, uniform: isUniform(drawPixels) });
    } catch (error) {
      try { device.setRenderTarget(null); } catch { /* keep the first failure */ }
      formats.push({ ...base, error: describeError(error) });
    } finally {
      target?.dispose();
    }
  }

  // 2. A name that is not a format at all.
  let unknownFormat: ErrorReport | null = null;
  try { device.createRenderTarget({ width: SIZE, height: SIZE, format: "rgba5" as never }).dispose(); } catch (error) { unknownFormat = describeError(error); }

  // 3. Three colour attachments of different number types in one pass.
  const mrt = await attempt(async () => {
    // Use byte-centred inputs for this exact attachment routing check. 0.5
    // falls between 127 and 128 and can dither either way on native GL.
    const program = shader(device, "mrt",
      "layout(location = 0) out vec4 o0;\nlayout(location = 1) out uvec4 o1;\nlayout(location = 2) out vec4 o2;\nvoid main() { o0 = vec4(64.0 / 255.0, 128.0 / 255.0, 191.0 / 255.0, 1.0); o1 = uvec4(4000000u, 0u, 0u, 1u); o2 = vec4(6.5, -1.5, 0.0, 1.0); }",
      "struct Out { @location(0) a: vec4<f32>, @location(1) b: vec4<u32>, @location(2) c: vec4<f32> };\n@fragment fn fs_main() -> Out { var out: Out; out.a = vec4<f32>(64.0 / 255.0, 128.0 / 255.0, 191.0 / 255.0, 1.0); out.b = vec4<u32>(4000000u, 0u, 0u, 1u); out.c = vec4<f32>(6.5, -1.5, 0.0, 1.0); return out; }", []);
    const target = device.createRenderTarget({ width: SIZE, height: SIZE, depth: false, colorAttachments: [{ format: "rgba8" }, { format: "r32ui" }, { format: "rg16f" }], label: "parity-s11-mrt" });
    try {
      fill(target, program, new Map<string, unknown>([["u_z", 0.5]]), [0, 0, 0, 0]);
      return { attachments: [centre(await read(target, 0)), centre(await read(target, 1)), centre(await read(target, 2))],
        formats: (target.colorTextures ?? []).map((texture) => texture.format) };
    } finally { target.dispose(); program.dispose(); }
  });

  // 4. Multisampled targets in the new formats: the resolved image holds the drawn value.
  const msaa: unknown[] = [];
  for (const format of ["r8", "rg16f", "r11f_g11f_b10f", "rgb10a2", "r32ui"] as const) {
    const support = device.getRenderTargetFormatSupport!(format);
    msaa.push({ format, maxSamples: support.maxSamples, renderable: support.renderable, result: await attempt(async () => {
      const target = device.createRenderTarget({ width: SIZE, height: SIZE, format, depth: false, sampleCount: 4, label: `parity-s11-msaa-${format}` });
      try {
        const info = listColorTextureFormats().find((entry) => entry.format === format)!;
        fill(target, programFor(info), new Map<string, unknown>([["u_value", writtenValue(info)], ["u_z", 0.5]]), clearValue(info));
        return { sampleCount: target.sampleCount ?? 1, pixel: centre(await read(target)) };
      } finally { target.dispose(); }
    }) });
  }

  // 5. Depth formats: the depth test works, and the depth texture can be sampled in a later pass.
  const depthRead = shader(device, "depth-read",
    "uniform sampler2D u_depth;\nout vec4 o;\nvoid main() { o = vec4(texelFetch(u_depth, ivec2(gl_FragCoord.xy), 0).r, 0.0, 0.0, 1.0); }",
    "@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> { return vec4<f32>(textureLoad(u_depthTexture, vec2<i32>(p.xy), 0), 0.0, 0.0, 1.0); }",
    [{ name: "u_depth", kind: "depth2d", required: true }]);
  const depth: unknown[] = [];
  for (const depthFormat of ["depth16", "depth24", "depth32f", "depth24-stencil8", "depth32f-stencil8"] as const) {
    depth.push({ depthFormat, result: await attempt(async () => {
      const previous = createRenderTarget({ device }, { width: 2, height: 2, format: "rgba8", depth: "texture", depthFormat, label: `parity-s11-${depthFormat}` });
      const target = resizeRenderTarget({ device }, previous, SIZE, SIZE);
      const sampled = device.createRenderTarget({ width: SIZE, height: SIZE, format: "r32f", depth: false, label: `parity-s11-${depthFormat}-sampled` });
      try {
        // Near (z = 0.25) red first, then far (z = 0.75) green: the depth test must keep red.
        device.setRenderTarget(target);
        device.beginFrame(SIZE, SIZE);
        try {
          device.clear([0, 0, 0, 1]);
          for (const [value, z] of [[[1, 0, 0, 1], 0.25], [[0, 1, 0, 1], 0.75]] as const) {
            device.draw({ label: "parity-s11-depth", topology: "triangles", vertexBuffer, vertexFormat: VertexFormat.P3, vertexCount: 3, shader: programs.float,
              renderState: DEPTH_STATE as never, uniforms: new Map<string, unknown>([["u_value", value], ["u_z", z]]) as never });
          }
        } finally { device.endFrame(); device.setRenderTarget(null); }
        const color = centre(await read(target));
        fill(sampled, depthRead, new Map<string, unknown>([["u_z", 0.5], ["u_depth", new TextureBinding({ name: "u_depth", texture: target.depthTexture!, sampler: NEAREST, required: true })]]), [0, 0, 0, 0]);
        const stencilColors: number[][] = [];
        if (depthFormat.includes("stencil")) {
          for (const [reference, value] of [[7, [0, 0, 1, 1]], [6, [0, 1, 0, 1]], [7, [1, 0, 0, 1]]] as const) {
            const write = stencilColors.length === 0;
            fill(target, programs.float, new Map<string, unknown>([["u_value", value], ["u_z", 0.5]]), null,
              { ...STATE, stencil: { reference, compare: write ? "always" : "equal", depthPass: write ? "replace" : "keep" } });
            stencilColors.push(centre(await read(target)));
          }
        }
        return { color, stencilColors, retired: previous.depthTexture?.disposed, attachment: target.depthTexture?.depthAttachment, sampledDepth: centre(await read(sampled))[0], depthStorage: target.depthStorage ?? "fixed", hasDepthTexture: target.depthTexture !== undefined };
      } finally { target.dispose(); sampled.dispose(); }
    }) });
  }

  const depthCube = await attempt(async () => {
    const source = device.createRenderTarget({ width: SIZE, height: SIZE, dimension: "cube", depthCompare: true, depthFormat: "depth32f" });
    const output = device.createRenderTarget({ width: SIZE, height: SIZE, format: "rgba32f", depth: false });
    const sample = shader(device, "depth-cube",
      `uniform highp samplerCube u_raw;
       uniform highp samplerCubeShadow u_shadow;
       uniform vec4 u_axis;
       out vec4 o;
       void main() { o = vec4(texture(u_raw, u_axis.xyz).r, texture(u_shadow, u_axis), 0., 1.); }`,
      `@fragment fn fs_main() -> @location(0) vec4<f32> {
        return vec4<f32>(textureSample(u_rawTexture, u_rawSampler, aura.u_axis.xyz),
          textureSampleCompare(u_shadowTexture, u_shadowSampler, aura.u_axis.xyz, aura.u_axis.w), 0.0, 1.0);
      }`, [{ name: "u_raw", kind: "depth-cube" }, { name: "u_shadow", kind: "depth-cube-compare" }, { name: "u_axis", kind: "vec4" }]);
    try {
      const axes = [[1,0,0], [-1,0,0], [0,1,0], [0,-1,0], [0,0,1], [0,0,-1]];
      source.layerTargets!.forEach((target, i) => {
        fill(target, programs.float, new Map<string, unknown>([["u_z", (i + 1) / 8], ["u_value", [1,1,1,1]]]), [0,0,0,0], DEPTH_STATE);
      });
      const raw = new TextureBinding({ name: "u_raw", texture: source.depthTexture!, sampler: NEAREST });
      const values = [];
      for (const compare of ["never", "less", "equal", "less-equal", "greater", "not-equal", "greater-equal", "always"] as const) {
        const shadow = new TextureBinding({ name: "u_shadow", texture: source.depthTexture!, sampler: new Sampler({ compare, minFilter: "nearest", magFilter: "nearest" }) });
        const pixels = [];
        for (const axis of axes) {
          fill(output, sample, new Map<string, unknown>([["u_z", 0.5], ["u_axis", [...axis, 0.5]], ["u_raw", raw], ["u_shadow", shadow]]), null);
          pixels.push(centre(await read(output)));
        }
        values.push({ compare, pixels });
      }
      return values;
    } finally { sample.dispose(); source.dispose(); output.dispose(); }
  });

  // 6. Cube, array and 3D targets in the new formats: each face, layer and slice holds its own value.
  const layered: unknown[] = [];
  const layeredCases: readonly (RenderTargetDescriptor & { readonly id: string })[] = [
    { id: "cube-r16f", width: SIZE, height: SIZE, dimension: "cube", format: "r16f", depth: false },
    { id: "array-rg8", width: SIZE, height: SIZE, dimension: "2d-array", layers: 3, format: "rg8", depth: false },
    { id: "array-r32ui", width: SIZE, height: SIZE, dimension: "2d-array", layers: 2, format: "r32ui", depth: false },
    { id: "volume-r8", width: SIZE, height: SIZE, dimension: "3d", layers: 4, format: "r8", depth: false }
  ];
  for (const { id, ...descriptor } of layeredCases) {
    layered.push({ id, result: await attempt(async () => {
      const target = device.createRenderTarget({ ...descriptor, label: `parity-s11-${id}` });
      try {
        const info = listColorTextureFormats().find((entry) => entry.format === descriptor.format)!;
        const layers = target.layerTargets ?? [];
        const values: number[][] = [];
        // Write every layer first, then read them all: a later write must not disturb an earlier layer.
        layers.forEach((layer, index) => {
          const value: Vec4 = info.kind === "uint" ? [100 + index, 0, 0, 1] : info.kind === "float" ? [index + 1.5, 0, 0, 1] : [(index + 1) / 5, [26, 51, 76, 102][index]! / 255, 0, 1];
          fill(layer, programFor(info), new Map<string, unknown>([["u_value", value], ["u_z", 0.5]]), [0, 0, 0, 0]);
        });
        for (const layer of layers) values.push(centre(await read(layer)));
        return { layers: layers.length, dimension: target.dimension, values };
      } finally { target.dispose(); }
    }) });
  }

  // 7. Data textures in the new formats: upload, fetch every texel in a pass, read the result back.
  // The fragment position counts rows from the bottom in GLSL and from the top in WGSL. The WGSL stages flip the row,
  // so the same texel of the texture lands on the same pixel of the target on both back ends.
  const texel = "vec2<i32>(i32(p.x), i32(textureDimensions(u_texTexture).y) - 1 - i32(p.y))";
  const sampleFloat = shader(device, "sample-float",
    "uniform sampler2D u_tex;\nout vec4 o;\nvoid main() { o = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0); }",
    `@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> { return textureLoad(u_texTexture, ${texel}, 0); }`,
    [{ name: "u_tex", kind: "texture2d", required: true }]);
  const sampleUint = shader(device, "sample-uint",
    "uniform highp usampler2D u_tex;\nout uvec4 o;\nvoid main() { o = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0); }",
    `@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<u32> { return textureLoad(u_texTexture, ${texel}, 0); }`,
    [{ name: "u_tex", kind: "texture2d", required: true, sampleType: "uint" }]);
  const half = (values: readonly number[]) => new Uint16Array(values.map(toHalfFloat));
  // 3 texels wide and 2 rows high (both rows equal): rows of 3, 6 and 9 bytes are not a multiple of the default unpack alignment.
  const twice = <T extends { length: number; set(values: ArrayLike<number>, offset?: number): void }>(row: T & ArrayLike<number>, make: (length: number) => T): T => { const out = make(row.length * 2); out.set(row); out.set(row, row.length); return out; };
  const sampleSint = shader(device, "sample-sint",
    "uniform highp isampler2D u_tex;\nout ivec4 o;\nvoid main() { o = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0); }",
    `@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<i32> { return textureLoad(u_texTexture, ${texel}, 0); }`,
    [{ name: "u_tex", kind: "texture2d", required: true, sampleType: "sint" }]);
  const dataCases: readonly { readonly format: string; readonly data: ArrayBufferView; readonly integer?: boolean; readonly signed?: boolean }[] = [
    { format: "r8", data: twice(new Uint8Array([10, 128, 255]), (length) => new Uint8Array(length)) },
    { format: "rg8", data: twice(new Uint8Array([10, 20, 128, 64, 255, 0]), (length) => new Uint8Array(length)) },
    { format: "r16f", data: twice(half([0.5, 4.25, -3]), (length) => new Uint16Array(length)) },
    { format: "rg16f", data: twice(half([0.5, 1.5, 4.25, -2, -3, 100]), (length) => new Uint16Array(length)) },
    { format: "rg32f", data: twice(new Float32Array([0.5, 1.5, 123456.75, -2, -3, 1e-6]), (length) => new Float32Array(length)) },
    { format: "r8ui", data: twice(new Uint8Array([1, 200, 255]), (length) => new Uint8Array(length)), integer: true },
    { format: "rgba16ui", data: twice(new Uint16Array([1, 2, 3, 4, 60000, 5, 6, 7, 65535, 0, 9, 10]), (length) => new Uint16Array(length)), integer: true },
    { format: "r32ui", data: twice(new Uint32Array([1, 4000000000, 7]), (length) => new Uint32Array(length)), integer: true },
    // Packed formats: one 32-bit word per texel. rgb9e5 is a texture-only format (no back end renders into it).
    { format: "rgb10a2", data: twice(new Uint32Array([packRGB10A2(1, 0, 0.5, 1), packRGB10A2(0, 1, 0, 0), packRGB10A2(0.25, 0.75, 1, 1)]), (length) => new Uint32Array(length)) },
    { format: "r11f_g11f_b10f", data: twice(new Uint32Array([packR11G11B10F(4.5, 0.25, 0.125), packR11G11B10F(0, 1, 8), packR11G11B10F(100, 0.5, 2)]), (length) => new Uint32Array(length)) },
    { format: "rgb9e5", data: twice(new Uint32Array([packRGB9E5(2, 0.5, 0.125), packRGB9E5(0, 0, 0), packRGB9E5(8, 4, 1)]), (length) => new Uint32Array(length)) },
    { format: "rgba8i", data: twice(new Int8Array([-1, 2, -128, 127, 0, -5, 6, -7, 100, -100, 1, -1]), (length) => new Int8Array(length)), signed: true },
    { format: "rg16i", data: twice(new Int16Array([-32768, 32767, -3, 4, 5, -6]), (length) => new Int16Array(length)), signed: true }
  ];
  const data: unknown[] = [];
  for (const entry of dataCases) {
    data.push({ format: entry.format, result: await attempt(async () => {
      const texture = new Texture({ width: 3, height: 2, format: entry.format as never, data: entry.data as never, generateMipmaps: false, label: `parity-s11-data-${entry.format}` });
      const target = device.createRenderTarget({ width: 3, height: 2, format: entry.signed ? "rgba32i" : entry.integer ? "rgba32ui" : "rgba32f", depth: false, label: `parity-s11-data-${entry.format}-out` });
      try {
        fill(target, entry.signed ? sampleSint : entry.integer ? sampleUint : sampleFloat,
          new Map<string, unknown>([["u_z", 0.5], ["u_tex", new TextureBinding({ name: "u_tex", texture, sampler: NEAREST, required: true })]]), [0, 0, 0, 0]);
        return { pixels: Array.from(await read(target)) };
      } finally { target.dispose(); texture.dispose(); }
    }) });
  }

  // 7b. Array and 3D data textures in the new formats: layer 1 and slice 1 are fetched, so layer 0 must not leak into them.
  const sampleArray = shader(device, "sample-array",
    "uniform highp sampler2DArray u_tex;\nout vec4 o;\nvoid main() { o = texelFetch(u_tex, ivec3(ivec2(gl_FragCoord.xy), 1), 0); }",
    "@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> { return textureLoad(u_texTexture, vec2<i32>(p.xy), 1, 0); }",
    [{ name: "u_tex", kind: "texture2d-array", required: true }]);
  const sampleArrayUint = shader(device, "sample-array-uint",
    "uniform highp usampler2DArray u_tex;\nout uvec4 o;\nvoid main() { o = texelFetch(u_tex, ivec3(ivec2(gl_FragCoord.xy), 1), 0); }",
    "@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<u32> { return textureLoad(u_texTexture, vec2<i32>(p.xy), 1, 0); }",
    [{ name: "u_tex", kind: "texture2d-array", required: true, sampleType: "uint" }]);
  const sampleVolume = shader(device, "sample-volume",
    "uniform highp sampler3D u_tex;\nout vec4 o;\nvoid main() { o = texelFetch(u_tex, ivec3(ivec2(gl_FragCoord.xy), 1), 0); }",
    "@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> { return textureLoad(u_texTexture, vec3<i32>(vec2<i32>(p.xy), 1), 0); }",
    [{ name: "u_tex", kind: "texture3d", required: true }]);
  // 3 texels wide, 1 row, 2 layers or slices; the second layer holds the values that must come back.
  const layeredData: readonly { readonly id: string; readonly dimension: "2d-array" | "3d"; readonly format: string; readonly data: ArrayBufferView; readonly program: RenderShaderProgram; readonly integer?: boolean }[] = [
    { id: "array-rg16f", dimension: "2d-array", format: "rg16f", data: half([9, 9, 9, 9, 9, 9, 0.5, 1.5, 4.25, -2, -3, 100]), program: sampleArray },
    { id: "array-r8", dimension: "2d-array", format: "r8", data: new Uint8Array([9, 9, 9, 10, 128, 255]), program: sampleArray },
    { id: "array-r32ui", dimension: "2d-array", format: "r32ui", data: new Uint32Array([9, 9, 9, 1, 4000000000, 7]), program: sampleArrayUint, integer: true },
    { id: "volume-rg8", dimension: "3d", format: "rg8", data: new Uint8Array([9, 9, 9, 9, 9, 9, 10, 20, 128, 64, 255, 0]), program: sampleVolume },
    { id: "volume-r16f", dimension: "3d", format: "r16f", data: half([9, 9, 9, 0.5, 4.25, -3]), program: sampleVolume }
  ];
  const dataLayered: unknown[] = [];
  for (const entry of layeredData) {
    dataLayered.push({ id: entry.id, result: await attempt(async () => {
      const texture = new Texture({ width: 3, height: 1, dimension: entry.dimension, ...(entry.dimension === "3d" ? { depth: 2 } : { layers: 2 }), format: entry.format as never,
        data: entry.data as never, generateMipmaps: false, label: `parity-s11-data-${entry.id}` });
      const target = device.createRenderTarget({ width: 3, height: 1, format: entry.integer ? "rgba32ui" : "rgba32f", depth: false, label: `parity-s11-data-${entry.id}-out` });
      try {
        fill(target, entry.program, new Map<string, unknown>([["u_z", 0.5], ["u_tex", new TextureBinding({ name: "u_tex", texture, sampler: NEAREST, required: true })]]), [0, 0, 0, 0]);
        return { pixels: Array.from(await read(target)) };
      } finally { target.dispose(); texture.dispose(); }
    }) });
  }

  // 7c. An array target and a 3D target are sampled as textures in a later pass (layer 1 and slice 1).
  const targetSampling: unknown[] = [];
  for (const entry of [
    { id: "array-rg8", descriptor: { width: 3, height: 1, dimension: "2d-array" as const, layers: 2, format: "rg8" as const, depth: false as const }, program: sampleArray },
    { id: "volume-r16f", descriptor: { width: 3, height: 1, dimension: "3d" as const, layers: 2, format: "r16f" as const, depth: false as const }, program: sampleVolume }
  ]) {
    targetSampling.push({ id: entry.id, result: await attempt(async () => {
      const source = device.createRenderTarget({ ...entry.descriptor, label: `parity-s11-sampled-${entry.id}` });
      const out = device.createRenderTarget({ width: 3, height: 1, format: "rgba32f", depth: false, label: `parity-s11-sampled-${entry.id}-out` });
      try {
        (source.layerTargets ?? []).forEach((layer, index) => fill(layer, programs.float, new Map<string, unknown>([["u_value", index === 0 ? [0.2, 0.2, 0, 1] : [0.6, 0.4, 0, 1]], ["u_z", 0.5]]), [0, 0, 0, 0]));
        fill(out, entry.program, new Map<string, unknown>([["u_z", 0.5], ["u_tex", new TextureBinding({ name: "u_tex", texture: source.colorTexture, sampler: NEAREST, required: true })]]), [0, 0, 0, 0]);
        return { pixel: Array.from(await read(out)).slice(0, 4), dimension: source.colorTexture.dimension };
      } finally { source.dispose(); out.dispose(); }
    }) });
  }

  // R187-327. Read the volume through a shader, one slice per output pixel.
  // Rotate the colors after resize so an old cached texture binding cannot pass.
  const resizedVolume = await attempt(async () => {
    const sampleSlices = shader(device, "resized-slices",
      "uniform highp sampler3D u_tex;\nout vec4 o;\nvoid main() { o = texelFetch(u_tex, ivec3(1, 1, int(gl_FragCoord.x)), 0); }",
      "@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> { return textureLoad(u_texTexture, vec3<i32>(1, 1, i32(p.x)), 0); }",
      [{ name: "u_tex", kind: "texture3d", required: true }]);
    let volume: RenderTarget | undefined;
    let output: RenderTarget | undefined;
    try {
      volume = createRenderTarget({ device }, { dimension: "3d", layers: 3, width: 2, height: 2, format: "rgba8", depth: false });
      output = device.createRenderTarget({ width: 3, height: 1, format: "rgba8", depth: false });
      const drawSlices = async (source: RenderTarget, destination: RenderTarget, shift: number) => {
        if (source.dimension !== "3d" || source.colorTexture.dimension !== "3d" || source.layerTargets?.length !== 3) {
          throw new Error("Expected a three-slice 3D render target");
        }
        const colors = [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]];
        source.layerTargets.forEach((layer, index) => {
          fill(layer, programs.float, new Map<string, unknown>([["u_value", colors[(index + shift) % 3]], ["u_z", 0.5]]), [0, 0, 0, 0]);
        });
        const binding = new TextureBinding({ name: "u_tex", texture: source.colorTexture, sampler: NEAREST, required: true });
        fill(destination, sampleSlices, new Map<string, unknown>([["u_z", 0.5], ["u_tex", binding]]), [0, 0, 0, 0]);
        return Array.from(await read(destination));
      };
      const before = await drawSlices(volume, output, 0);
      const previous = volume;
      const oldViews = [...previous.layerTargets!];
      device.setRenderTarget(oldViews[1]!);
      volume = resizeRenderTarget({ device }, previous, SIZE, SIZE);
      const rebound = device.getRenderTarget?.() === volume.layerTargets![1];
      const retired = previous.disposed && previous.colorTexture.disposed && oldViews.every(view => view.disposed);
      const after = await drawSlices(volume, output, 1);
      return { before, after, rebound, retired };
    } finally {
      device.setRenderTarget(null);
      volume?.dispose();
      output?.dispose();
      sampleSlices.dispose();
    }
  });

  // 7d. Anti-aliasing: a diagonal edge drawn into a 4x target has partly covered pixels after the resolve; a 1x target has none.
  const half2 = new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0]);
  const edgeBuffer = device.createBuffer("vertex", half2.byteLength, half2);
  const edges: unknown[] = [];
  for (const sampleCount of [1, 4]) {
    edges.push({ sampleCount, result: await attempt(async () => {
      const target = device.createRenderTarget({ width: 16, height: 16, format: "rgba8", depth: false, sampleCount, label: `parity-s11-edge-${sampleCount}x` });
      try {
        device.setRenderTarget(target);
        device.beginFrame(16, 16);
        try {
          device.clear([0, 0, 0, 1]);
          device.draw({ label: "parity-s11-edge", topology: "triangles", vertexBuffer: edgeBuffer, vertexFormat: VertexFormat.P3, vertexCount: 3, shader: programs.float,
            renderState: STATE as never, uniforms: new Map<string, unknown>([["u_value", [1, 1, 1, 1]], ["u_z", 0.5]]) as never });
        } finally { device.endFrame(); device.setRenderTarget(null); }
        const pixels = await read(target);
        const levels = new Set<number>();
        let partial = 0, full = 0, empty = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          const value = pixels[index]!;
          levels.add(value);
          if (value === 0) empty += 1; else if (value === 255) full += 1; else partial += 1;
        }
        return { sampleCount: target.sampleCount ?? 1, partial, full, empty, levels: [...levels].sort((a, b) => a - b) };
      } finally { target.dispose(); }
    }) });
  }

  // 7e. Partial update: one rectangle of a live data texture is replaced; the other texels keep their values.
  const partial: unknown[] = [];
  for (const entry of [
    { format: "r8", make: (values: readonly number[]) => new Uint8Array(values), start: [10, 20, 30, 40, 50, 60], patch: [200, 250], integer: false },
    { format: "rg16f", make: (values: readonly number[]) => half(values), start: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], patch: [100, -100, 200, -200], integer: false },
    { format: "r32ui", make: (values: readonly number[]) => new Uint32Array(values), start: [1, 2, 3, 4, 5, 6], patch: [4000000000, 7], integer: true }
  ]) {
    partial.push({ format: entry.format, result: await attempt(async () => {
      const texture = new Texture({ width: 3, height: 2, format: entry.format as never, data: entry.make(entry.start) as never, dynamic: true, generateMipmaps: false, label: `parity-s11-partial-${entry.format}` });
      const target = device.createRenderTarget({ width: 3, height: 2, format: entry.integer ? "rgba32ui" : "rgba32f", depth: false, label: `parity-s11-partial-${entry.format}-out` });
      const draw = async (): Promise<number[]> => {
        fill(target, entry.integer ? sampleUint : sampleFloat,
          new Map<string, unknown>([["u_z", 0.5], ["u_tex", new TextureBinding({ name: "u_tex", texture, sampler: NEAREST, required: true })]]), [0, 0, 0, 0]);
        return Array.from(await read(target));
      };
      try {
        const before = await draw();
        // Columns 1 and 2 of row 1 (the second row of the data).
        texture.update(entry.make(entry.patch) as never, { x: 1, y: 1, width: 2, height: 1 });
        const after = await draw();
        return { before, after };
      } finally { target.dispose(); texture.dispose(); }
    }) });
  }

  // 8. Mip chain of a single-channel target: generation is accepted, and refused for an integer format.
  const mips = {
    r8: await attempt(async () => {
      const target = device.createRenderTarget({ width: SIZE, height: SIZE, format: "r8", depth: false, mipLevelCount: 4, label: "parity-s11-mips" });
      try {
        fill(target, programs.float, new Map<string, unknown>([["u_value", [0.5, 0, 0, 1]], ["u_z", 0.5]]), [0, 0, 0, 0]);
        device.generateRenderTargetMipmaps!(target);
        const generated = await device.readRenderTargetPixels!({ target, mipLevel: 2 });
        const patch = device.createRenderTarget({ width: 1, height: 1, format: "r8", depth: false });
        try {
          clearOnly(patch, [1, 0, 0, 1]);
          await device.copyRenderTarget!({ source: patch, destination: target, destinationMipLevel: 2,
            region: { sourceX: 0, sourceY: 0, destinationX: 1, destinationY: 0, width: 1, height: 1 } });
          const changed = await device.readRenderTargetPixels!({ target, mipLevel: 2 });
          return { levels: target.colorTexture.mipLevelCount, generated: Array.from(generated).filter((_, i) => i % 4 === 0),
            changed: Array.from(changed).filter((_, i) => i % 4 === 0), base: centre(await read(target))[0] };
        } finally { patch.dispose(); }
      } finally { target.dispose(); }
    }),
    r32ui: await attempt(() => { device.createRenderTarget({ width: SIZE, height: SIZE, format: "r32ui", depth: false, mipLevelCount: 4 }).dispose(); return { created: true }; })
  };

  // 9. Stand-alone availability checks, with no renderer of their own, and the ready-made message elements.
  const webglMessage = getWebGL2ErrorMessage(), webgpuMessage = getWebGPUErrorMessage();
  const availability = {
    webgl2: isWebGL2Available(), webgpu: isWebGPUAvailable(), webgpuAdapter: await requestWebGPUAvailability(),
    // Asking repeatedly must not use up the page's WebGL contexts: the scratch context is released each time.
    webgl2After20: Array.from({ length: 20 }, () => isWebGL2Available()).every(Boolean),
    messages: [webglMessage, webgpuMessage].map((element) => ({ tag: element.tagName, id: element.id, role: element.getAttribute("role"), text: element.textContent, link: element.querySelector("a")?.href ?? null }))
  };

  const diagnostics = device.getDiagnostics();
  device.dispose();
  return { status: "ready", backend: device.kind, requested, renderer: device.info.renderer, vendor: device.info.vendor, formats, unknownFormat, mrt, msaa, depth, depthCube, layered, resizedVolume, data, dataLayered, targetSampling, edges, partial, mips, availability,
    lastError: (diagnostics as { lastError?: unknown }).lastError ?? null };
}

run().then((result) => { window.__PARITY_S11_FORMATS__ = result; }, (error: unknown) => {
  window.__PARITY_S11_FORMATS__ = { status: "error", error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) };
});
