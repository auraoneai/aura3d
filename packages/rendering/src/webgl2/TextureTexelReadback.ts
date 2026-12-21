/**
 * WebGL2 readback of a sampled texture's colour at a fixed size, for consumers that need CPU texels of textures
 * that only exist on the GPU (compressed KTX2 uploads, render-target textures): the scene tracers' albedo atlas.
 *
 * Draws a full-viewport triangle into a `size`² RGBA8 framebuffer; each output texel averages a 4×4 grid of samples
 * across its footprint at the mip matching the size (a sampler object, so the texture's own parameters stay
 * untouched) and stores sRGB-encoded colour with linear alpha. The pixels are read into a pixel-pack buffer and
 * fetched once a fence signals, so the read never stalls the frame. Rows are returned top (v = 0) first.
 */

export const TEXEL_READBACK_VERTEX_GLSL = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  v_uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const TEXEL_READBACK_FRAGMENT_GLSL = `#version 300 es
precision highp float;
uniform sampler2D u_source;
uniform vec2 u_params; // lod, output size
in vec2 v_uv;
out vec4 outColor;
float encodeSrgb(float c) {
  float v = clamp(c, 0.0, 1.0);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055;
}
void main() {
  vec2 texel = vec2(1.0 / u_params.y);
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 4; y += 1) {
    for (int x = 0; x < 4; x += 1) {
      sum += textureLod(u_source, v_uv + (vec2(float(x), float(y)) - 1.5) * 0.25 * texel, u_params.x);
    }
  }
  vec4 c = sum / 16.0;
  outColor = vec4(encodeSrgb(c.r), encodeSrgb(c.g), encodeSrgb(c.b), clamp(c.a, 0.0, 1.0));
}
`;

interface ReadbackProgram { readonly program: WebGLProgram; readonly source: WebGLUniformLocation | null; readonly params: WebGLUniformLocation | null }
const programs = new WeakMap<WebGL2RenderingContext, ReadbackProgram>();

function compile(gl: WebGL2RenderingContext): ReadbackProgram {
  const cached = programs.get(gl);
  if (cached) return cached;
  const shader = (type: number, source: string): WebGLShader => {
    const handle = gl.createShader(type);
    if (!handle) throw new Error("texel readback shader allocation failed");
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) throw new Error(`texel readback shader failed: ${gl.getShaderInfoLog(handle) ?? ""}`);
    return handle;
  };
  const program = gl.createProgram();
  if (!program) throw new Error("texel readback program allocation failed");
  gl.attachShader(program, shader(gl.VERTEX_SHADER, TEXEL_READBACK_VERTEX_GLSL));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, TEXEL_READBACK_FRAGMENT_GLSL));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`texel readback program failed: ${gl.getProgramInfoLog(program) ?? ""}`);
  const entry = { program, source: gl.getUniformLocation(program, "u_source"), params: gl.getUniformLocation(program, "u_params") };
  programs.set(gl, entry);
  return entry;
}

export interface TexelReadbackSource {
  readonly handle: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly mipLevelCount: number;
  /** Float formats without OES_texture_float_linear must be point-sampled. */
  readonly filterable: boolean;
}

/**
 * Record the draw and the asynchronous pixel read; returns a promise of `size² · 4` bytes. The caller restores (or
 * invalidates its cache of) GL state afterwards. `poll` schedules fence checks (default `setTimeout`).
 */
export function readTextureTexelsWebGL2(gl: WebGL2RenderingContext, source: TexelReadbackSource, size: number,
  poll: (callback: () => void) => void = (callback) => { setTimeout(callback, 4); }): Promise<Uint8Array> {
  const { program, source: sourceLocation, params } = compile(gl);
  const target = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  const sampler = gl.createSampler();
  const pack = gl.createBuffer();
  if (!target || !framebuffer || !sampler || !pack) throw new Error("texel readback allocation failed");
  gl.bindTexture(gl.TEXTURE_2D, target);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("texel readback framebuffer incomplete");
  const mipmapped = source.mipLevelCount > 1 && source.filterable;
  gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, !source.filterable ? gl.NEAREST : mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, source.filterable ? gl.LINEAR : gl.NEAREST);
  gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const lod = mipmapped ? Math.max(0, Math.min(source.mipLevelCount - 1, Math.log2(Math.max(source.width, source.height) / (size * 4)))) : 0;
  gl.viewport(0, 0, size, size);
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.STENCIL_TEST);
  gl.colorMask(true, true, true, true);
  gl.useProgram(program);
  gl.bindVertexArray(null);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, source.handle);
  gl.bindSampler(0, sampler);
  gl.uniform1i(sourceLocation, 0);
  gl.uniform2f(params, lod, size);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, size * size * 4, gl.STREAM_READ);
  gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.bindSampler(0, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  const release = () => { gl.deleteFramebuffer(framebuffer); gl.deleteTexture(target); gl.deleteSampler(sampler); gl.deleteBuffer(pack); if (fence) gl.deleteSync(fence); };
  return new Promise((resolve, reject) => {
    const check = () => {
      if (gl.isContextLost()) { reject(new Error("WebGL context lost during texel readback")); return; }
      const status = fence ? gl.clientWaitSync(fence, 0, 0) : gl.ALREADY_SIGNALED;
      if (status === gl.TIMEOUT_EXPIRED) { poll(check); return; }
      if (status === gl.WAIT_FAILED) { release(); reject(new Error("texel readback fence failed")); return; }
      const bottomUp = new Uint8Array(size * size * 4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bottomUp);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      release();
      // readPixels rows start at the bottom of the framebuffer (v = 1); return them top (v = 0) first.
      const rows = new Uint8Array(size * size * 4);
      for (let row = 0; row < size; row += 1) rows.set(bottomUp.subarray((size - 1 - row) * size * 4, (size - row) * size * 4), row * size * 4);
      resolve(rows);
    };
    poll(check);
  });
}
