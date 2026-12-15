import type { WebXRDepthSample } from "@aura3d/input";

export function readXRDepthMeters(depth: WebXRDepthSample, x: number, y: number): number | null {
  const { data, dataFormat, transform: m, width, height, rawValueToMeters } = depth;
  if (!data || !validDepth(depth) || !m ||
      !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
  const w = m[3]! * x + m[7]! * y + m[15]!;
  const u = (m[0]! * x + m[4]! * y + m[12]!) / w;
  const v = (m[1]! * x + m[5]! * y + m[13]!) / w;
  if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) return null;
  const bytes = ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength) : new DataView(data);
  const stride = dataFormat === "float32" ? 4 : 2;
  const offset = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * stride;
  if (offset + stride > bytes.byteLength) return null;
  const raw = dataFormat === "float32" ? bytes.getFloat32(offset, true) : bytes.getUint16(offset, true);
  const meters = raw * rawValueToMeters;
  return raw > 0 && Number.isFinite(meters) && meters > 0 ? meters : null;
}

function validDepth(sample: WebXRDepthSample): boolean {
  const { width, height, data, dataFormat, transform, rawValueToMeters, texture, textureType, imageIndex } = sample;
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 ||
      !Number.isFinite(rawValueToMeters) || rawValueToMeters <= 0 || !transform || transform.length !== 16 ||
      !transform.every(Number.isFinite) || !dataFormat || !["float32", "unsigned-short", "luminance-alpha"].includes(dataFormat)) return false;
  if (data) return data.byteLength >= width * height * (dataFormat === "float32" ? 4 : 2);
  return !!texture && (textureType === "texture-array" ? Number.isInteger(imageIndex) && imageIndex! >= 0 :
    textureType === null || textureType === "texture");
}

type Format = NonNullable<WebXRDepthSample["dataFormat"]>;
type Eye = { readonly eye: WebXRDepthSample["eye"]; readonly projectionMatrix: readonly number[] };
type Draw = (gl: WebGL2RenderingContext, reversed: boolean) => void;

export interface XRDepthOcclusion {
  /** Borrow only for the synchronous eye draw. Discard the callback before leaving the native frame. */
  forEye(samples: readonly WebXRDepthSample[], view: Eye): Draw | undefined;
  dispose(): void;
}

const vertex = `#version 300 es
out vec2 viewUV;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  viewUV = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

function fragment(format: Format, array: boolean): string {
  const sampler = (format === "unsigned-short" ? "usampler2D" : "sampler2D") + (array ? "Array" : "");
  const fetch = `texelFetch(depthMap, ${array ? "ivec3(pixel, layer)" : "pixel"}, 0)`;
  const decoded = format === "luminance-alpha" ? `dot(round(${fetch}.ra * 255.0), vec2(1.0, 256.0))` : `float(${fetch}.r)`;
  return `#version 300 es
precision highp float;
precision highp int;
in vec2 viewUV;
uniform highp ${sampler} depthMap;
uniform int layer;
uniform mat4 calibration;
uniform vec4 projectionZW;
uniform float scaleMeters;
uniform bool reversed;
void main() {
  vec4 t = calibration * vec4(viewUV, 0.0, 1.0);
  if (t.w == 0.0) discard;
  vec2 uv = t.xy / t.w;
  if (!all(greaterThanEqual(uv, vec2(0.0))) || !all(lessThanEqual(uv, vec2(1.0)))) discard;
  ivec2 size = textureSize(depthMap, 0).xy;
  ${array ? "if (layer >= textureSize(depthMap, 0).z) discard;" : ""}
  ivec2 pixel = min(ivec2(uv * vec2(size)), size - 1);
  float meters = ${decoded} * scaleMeters;
  if (!(meters > 0.0) || isinf(meters)) discard;
  // WebXR depth is measured along the camera's -Z axis, not along the ray.
  vec2 clip = projectionZW.zw - meters * projectionZW.xy;
  if (!(clip.y > 0.0)) discard;
  float depth = clip.x / clip.y * 0.5 + 0.5;
  if (isnan(depth) || depth >= 1.0) discard;
  gl_FragDepth = reversed ? 1.0 - max(depth, 0.0) : max(depth, 0.0);
}`;
}

function compile(gl: WebGL2RenderingContext, format: Format, array: boolean): WebGLProgram | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment(format, array)]] as const) {
    const shader = gl.createShader(type);
    if (!shader) { gl.deleteProgram(program); return null; }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

/** Per-session CPU upload and program pool. Native depth textures are never owned or cached. */
export function createXRDepthOcclusion(): XRDepthOcclusion {
  let context: WebGL2RenderingContext | undefined;
  let upload: WebGLTexture | null = null;
  let pixels = new Float32Array(0);
  let width = 0, height = 0;
  let sampler: WebGLSampler | null = null;
  const programs = new Map<string, WebGLProgram | null>();
  function dispose(): void {
    if (!context) return;
    for (const program of programs.values()) if (program) context.deleteProgram(program);
    if (sampler) context.deleteSampler(sampler);
    if (upload) context.deleteTexture(upload);
    programs.clear();
    context = undefined;
    upload = sampler = null;
    pixels = new Float32Array(0);
    width = height = 0;
  }

  function uploadCPU(gl: WebGL2RenderingContext, sample: WebXRDepthSample): boolean {
    const data = sample.data!;
    const bytes = ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength) : new DataView(data);
    const resized = width !== sample.width || height !== sample.height;
    if (resized) pixels = new Float32Array(sample.width * sample.height);
    const float = sample.dataFormat === "float32";
    for (let i = 0; i < pixels.length; ++i) pixels[i] = float ? bytes.getFloat32(i * 4, true) : bytes.getUint16(i * 2, true);
    upload ??= gl.createTexture();
    if (!upload) return false;
    gl.bindTexture(gl.TEXTURE_2D, upload);
    const stores = [gl.UNPACK_ALIGNMENT, gl.UNPACK_ROW_LENGTH, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS,
      gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL];
    const previous = stores.map(slot => gl.getParameter(slot));
    const buffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING);
    try {
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      stores.forEach(slot => gl.pixelStorei(slot, slot === gl.UNPACK_ALIGNMENT ? 4 : 0));
      if (resized) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, sample.width, sample.height, 0, gl.RED, gl.FLOAT, pixels);
        width = sample.width;
        height = sample.height;
      } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED, gl.FLOAT, pixels);
    } finally {
      stores.forEach((slot, i) => gl.pixelStorei(slot, Number(previous[i])));
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer);
    }
    return true;
  }

  function draw(gl: WebGL2RenderingContext, sample: WebXRDepthSample, p: readonly number[], reversed: boolean): void {
    if (gl.isContextLost()) { dispose(); return; }
    // A restored WebGL context can reuse the JS object with invalidated resources.
    if (context !== gl || (sampler && !gl.isSampler(sampler))) { dispose(); context = gl; }
    const array = !sample.data && sample.textureType === "texture-array";
    const format = sample.data ? "float32" : sample.dataFormat!;
    const key = format + (array ? "-array" : "");
    if (!programs.has(key)) programs.set(key, compile(gl, format, array));
    const program = programs.get(key);
    if (!program) return;
    if (!sampler) {
      sampler = gl.createSampler();
      if (!sampler) return;
      gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    const unit = gl.getParameter(gl.ACTIVE_TEXTURE);
    const oldSampler = gl.getParameter(gl.SAMPLER_BINDING);
    const target = array ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
    const texture = gl.getParameter(array ? gl.TEXTURE_BINDING_2D_ARRAY : gl.TEXTURE_BINDING_2D);
    const oldProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    const mask = gl.getParameter(gl.COLOR_WRITEMASK);
    const write = gl.getParameter(gl.DEPTH_WRITEMASK);
    const func = gl.getParameter(gl.DEPTH_FUNC);
    const capabilities = [gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST, gl.POLYGON_OFFSET_FILL, gl.RASTERIZER_DISCARD, gl.SAMPLE_COVERAGE, gl.SAMPLE_ALPHA_TO_COVERAGE];
    const enabled = capabilities.map(cap => gl.isEnabled(cap));
    try {
      if (sample.data) {
        if (!uploadCPU(gl, sample)) return;
      } else gl.bindTexture(target, sample.texture as WebGLTexture);
      gl.bindSampler(unit - gl.TEXTURE0, sampler);
      gl.useProgram(program);
      const location = (name: string) => gl.getUniformLocation(program, name);
      gl.uniform1i(location("depthMap"), unit - gl.TEXTURE0);
      if (array) gl.uniform1i(location("layer"), sample.imageIndex!);
      gl.uniform1i(location("reversed"), Number(reversed));
      gl.uniform1f(location("scaleMeters"), sample.rawValueToMeters);
      gl.uniformMatrix4fv(location("calibration"), false, new Float32Array(sample.transform!));
      gl.uniform4f(location("projectionZW"), p[10]!, p[11]!, p[14]!, p[15]!);
      capabilities.forEach(cap => cap === gl.DEPTH_TEST ? gl.enable(cap) : gl.disable(cap));
      gl.colorMask(false, false, false, false);
      gl.depthMask(true);
      gl.depthFunc(gl.ALWAYS);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } finally {
      gl.depthFunc(func);
      gl.depthMask(write);
      gl.colorMask(mask[0], mask[1], mask[2], mask[3]);
      capabilities.forEach((cap, i) => enabled[i] ? gl.enable(cap) : gl.disable(cap));
      gl.useProgram(oldProgram);
      gl.bindSampler(unit - gl.TEXTURE0, oldSampler);
      gl.bindTexture(target, texture);
    }
  }

  return {
    dispose,
    forEye(samples, view) {
      const usable = samples.filter(validDepth);
      if (!usable.length) { dispose(); return; }
      if (context && upload && !usable.some(sample => sample.data)) {
        context.deleteTexture(upload);
        upload = null;
        pixels = new Float32Array(0);
        width = height = 0;
      }
      const sample = usable.find(s => s.eye === view.eye);
      if (!sample || view.projectionMatrix.length !== 16 || !view.projectionMatrix.every(Number.isFinite)) return;
      return (gl, reversed) => draw(gl, sample, view.projectionMatrix, reversed);
    }
  };
}
