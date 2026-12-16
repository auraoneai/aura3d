/**
 * App-supplied textures of a custom post pass (`PostPassDescriptor.textures`).
 *
 * A custom pass names each texture by the sampler uniform that reads it (`uniform sampler2D u_noise;`). Both back
 * ends sample these textures with linear filtering and clamp-to-edge addressing, whatever the texture's own
 * sampler settings, so one pass source gives the same result on WebGL2 and WebGPU. A pass that needs exact texels
 * reads them with `texelFetch`; one that needs wrapping applies `fract` to the coordinate.
 */

import { resolveContactShadowMask } from "../forward/contactShadowMaskStore";
import type { FrameContributorContext } from "../contracts/frameGraph";
import type { PostPassDescriptor } from "../contracts/post";
import type { PostDiagnosticToken } from "../renderer/PostDiagnosticsScope";
import { clearPostSkipped, recordPostSkipped } from "../renderer/postSkipped";
import type { Texture } from "../Texture";
import { cachedUniformLocation } from "../webgl2/UniformLocationCache";

/** Most app textures one custom pass may bind (WebGL2 guarantees 16 fragment units; the engine inputs use up to 5). */
export const MAX_CUSTOM_PASS_TEXTURES = 8;

// Revalidate publication at sample time so a replaced target or a new frame cannot leak across views.
const contactFrames = new WeakMap<PostDiagnosticToken, FrameContributorContext>();
export function bindPostContactFrame(token: PostDiagnosticToken, frame: FrameContributorContext): void {
  if (frame.blackboard.has("prd02.contactShadowMask")) contactFrames.set(token, frame);
}

/** One app texture of a custom pass, in the order the pass supplied it. */
export interface CustomPassTexture {
  readonly name: string;
  readonly texture: Texture;
}

/** Diagnostic reason recorded when a custom pass is skipped because one of its textures cannot be sampled. */
export const customPassTextureSkipReason = (passId: string, name: string): string => `POSTPROCESS_INPUT_UNAVAILABLE:${passId}:texture:${name}`;

/**
 * The live textures a custom pass supplies for this frame, or `null` when one of them cannot be sampled (disposed,
 * not a 2D or 3D texture, or more than {@link MAX_CUSTOM_PASS_TEXTURES}); the pass is then skipped for the frame and
 * the reason is recorded on the frame's post diagnostics.
 */
export function collectCustomPassTextures(
  pass: Pick<PostPassDescriptor, "id" | "textures"> & Partial<Pick<PostPassDescriptor, "fragment" | "contactMask">>,
  frame: FrameContributorContext,
  token?: PostDiagnosticToken
): readonly CustomPassTexture[] | null {
  if (!pass.textures && !pass.contactMask) return [];
  const context = token && contactFrames.get(token);
  const supplied = {
    ...pass.textures?.(frame),
    ...(pass.contactMask ? { u_contactShadowMask: context && resolveContactShadowMask({
      frame: context, device: context.device, width: frame.width, height: frame.height
    })?.texture } : {})
  };
  const out: CustomPassTexture[] = [];
  let failed = false;
  for (const [name, texture] of Object.entries(supplied)) {
    const reason = customPassTextureSkipReason(pass.id, name);
    const cube = pass.fragment?.glsl.matchAll(/\buniform\s+(?:(?:highp|lowp|mediump)\s+)?samplerCube\s+(\w+)/g);
    const expectsCube = cube && [...cube].some(match => match[1] === name);
    const usable = Boolean(texture) && !texture!.disposed && (expectsCube ? texture!.dimension === "cube" : texture!.dimension === "2d" || texture!.dimension === "3d")
      && out.length < MAX_CUSTOM_PASS_TEXTURES;
    if (!usable) {
      recordPostSkipped(reason, token);
      failed = true;
      continue;
    }
    clearPostSkipped(reason, token);
    out.push({ name, texture: texture! });
  }
  return failed ? null : out;
}

/** A custom-pass texture resolved to its WebGL2 handle. */
export interface CustomPassGlTexture {
  readonly name: string;
  readonly handle: WebGLTexture;
  readonly target: number;
}

const samplers = new WeakMap<object, WebGLSampler>();

/** The linear clamp sampler custom-pass textures are read through; one per post state (`owner`). */
function customPassSampler(gl: WebGL2RenderingContext, owner: object): WebGLSampler | null {
  let sampler = samplers.get(owner) ?? null;
  if (!sampler) {
    sampler = gl.createSampler();
    if (!sampler) return null;
    gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    samplers.set(owner, sampler);
  }
  return sampler;
}

/**
 * Bind a custom pass's textures to the units from `firstUnit` and point each named sampler uniform at its unit.
 * Call inside the pass's uniform callback (the program is in use); pair with {@link releaseCustomPassGlTextures}.
 */
export function bindCustomPassGlTextures(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  owner: object,
  textures: readonly CustomPassGlTexture[],
  firstUnit: number
): void {
  if (textures.length === 0) return;
  const sampler = customPassSampler(gl, owner);
  for (let i = 0; i < textures.length; i += 1) {
    const entry = textures[i]!;
    gl.activeTexture(gl.TEXTURE0 + firstUnit + i);
    gl.bindTexture(entry.target, entry.handle);
    gl.bindSampler(firstUnit + i, sampler);
    const location = cachedUniformLocation(gl, program, entry.name);
    if (location) gl.uniform1i(location, firstUnit + i);
  }
}

/**
 * Undo {@link bindCustomPassGlTextures}: the units go back to no texture and the texture's own sampler state.
 */
export function releaseCustomPassGlTextures(gl: WebGL2RenderingContext, textures: readonly CustomPassGlTexture[], firstUnit: number): void {
  for (let i = 0; i < textures.length; i += 1) {
    gl.activeTexture(gl.TEXTURE0 + firstUnit + i);
    gl.bindTexture(textures[i]!.target, null);
    gl.bindSampler(firstUnit + i, null);
  }
}

const uniformTypes = new WeakMap<WebGLProgram, Map<string, number>>();

/** GL type of each active uniform of a custom-pass program, read once per program. */
function activeUniformTypes(gl: WebGL2RenderingContext, program: WebGLProgram): Map<string, number> {
  let types = uniformTypes.get(program);
  if (!types) {
    types = new Map();
    const count = Number(gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS)) || 0;
    for (let index = 0; index < count; index += 1) {
      const info = gl.getActiveUniform(program, index);
      if (info) types.set(info.name.replace(/\[0\]$/, ""), info.type);
    }
    uniformTypes.set(program, types);
  }
  return types;
}

/**
 * Set one declared uniform of a custom pass. Float uniforms are set as before; `int`, `uint`, `bool` and integer
 * vector uniforms use the integer entry points (a float call on them is a GL error that leaves the uniform at 0),
 * so a pass with an integer uniform behaves the same on WebGL2 as through its generated WGSL on WebGPU.
 */
export function setCustomPassGlUniform(gl: WebGL2RenderingContext, program: WebGLProgram, name: string, value: number | readonly number[]): void {
  const location = cachedUniformLocation(gl, program, name);
  if (!location) return;
  const values = typeof value === "number" ? [value] : value;
  const type = activeUniformTypes(gl, program).get(name);
  const x = values[0] ?? 0, y = values[1] ?? 0, z = values[2] ?? 0, w = values[3] ?? 0;
  if (type !== undefined) {
    if (type === gl.FLOAT_MAT2) return gl.uniformMatrix2fv(location, false, new Float32Array(values));
    if (type === gl.FLOAT_MAT3) return gl.uniformMatrix3fv(location, false, new Float32Array(values));
    if (type === gl.FLOAT_MAT4) return gl.uniformMatrix4fv(location, false, new Float32Array(values));
    if (type === gl.FLOAT && values.length > 1) return gl.uniform1fv(location, new Float32Array(values));
    if (type === gl.FLOAT_VEC2 && values.length > 2) return gl.uniform2fv(location, new Float32Array(values));
    if (type === gl.FLOAT_VEC3 && values.length > 3) return gl.uniform3fv(location, new Float32Array(values));
    if (type === gl.FLOAT_VEC4 && values.length > 4) return gl.uniform4fv(location, new Float32Array(values));
    if ((type === gl.INT || type === gl.BOOL) && values.length > 1) return gl.uniform1iv(location, new Int32Array(values));
    if (type === gl.INT_VEC2 && values.length > 2) return gl.uniform2iv(location, new Int32Array(values));
    if (type === gl.INT_VEC3 && values.length > 3) return gl.uniform3iv(location, new Int32Array(values));
    if (type === gl.INT_VEC4 && values.length > 4) return gl.uniform4iv(location, new Int32Array(values));
    if (type === gl.UNSIGNED_INT && values.length > 1) return gl.uniform1uiv(location, new Uint32Array(values));
  }
  switch (type) {
    case gl.INT: case gl.BOOL: gl.uniform1i(location, x); return;
    case gl.INT_VEC2: case gl.BOOL_VEC2: gl.uniform2i(location, x, y); return;
    case gl.INT_VEC3: case gl.BOOL_VEC3: gl.uniform3i(location, x, y, z); return;
    case gl.INT_VEC4: case gl.BOOL_VEC4: gl.uniform4i(location, x, y, z, w); return;
    case gl.UNSIGNED_INT: gl.uniform1ui(location, x); return;
    default: break;
  }
  if (values.length === 2) gl.uniform2f(location, x, y);
  else if (values.length === 3) gl.uniform3f(location, x, y, z);
  else if (values.length >= 4) gl.uniform4f(location, x, y, z, w);
  else gl.uniform1f(location, x);
}
