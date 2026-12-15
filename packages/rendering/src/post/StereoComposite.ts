import type { RenderTarget } from "../RenderDevice";

/** Physical pixels, top-left origin. Matrix rows operate on linear RGB. */
export interface StereoComposite {
  readonly mode: "side-by-side" | "over-under" | "anaglyph" | "parallax-barrier";
  readonly leftMatrix: readonly number[];
  readonly rightMatrix: readonly number[];
  readonly encoding: "linear" | "srgb";
  readonly axis: "x" | "y";
  readonly phase: number;
  readonly pitch: number;
  readonly duty: number;
}

export function stereoUniforms(left: RenderTarget, right: RenderTarget, output: RenderTarget, options: StereoComposite): Float32Array {
  const { width, height } = output;
  const splitX = options.mode === "side-by-side", splitY = options.mode === "over-under";
  if (left === output || right === output || [left, right, output].some(t => t.disposed || t.colorTexture.format !== "rgba8" || (t.sampleCount ?? 1) !== 1)
    || left.width !== (splitX ? Math.floor(width / 2) : width) || right.width !== (splitX ? width - left.width : width)
    || left.height !== (splitY ? Math.floor(height / 2) : height) || right.height !== (splitY ? height - left.height : height)) {
    throw new RangeError("Stereo composite requires matching single-sample RGBA8 eyes and a separate output");
  }
  const mode = ["side-by-side", "over-under", "anaglyph", "parallax-barrier"].indexOf(options.mode);
  const values = new Float32Array([mode, height, options.encoding === "srgb" ? 1 : 0, 0,
    options.axis === "x" ? 0 : 1, options.phase, options.pitch, options.pitch * options.duty,
    ...[options.leftMatrix, options.rightMatrix].flatMap(m => [m[0]!, m[1]!, m[2]!, 0, m[3]!, m[4]!, m[5]!, 0, m[6]!, m[7]!, m[8]!, 0])]);
  if (mode < 0 || options.leftMatrix.length !== 9 || options.rightMatrix.length !== 9 || !values.every(Number.isFinite)
      || options.pitch < 1 || options.duty <= 0 || options.duty >= 1) throw new RangeError("Invalid stereo composite parameters");
  return values;
}

// gl_FragCoord and texelFetch both use bottom-left coordinates. Only the
// barrier and the choice of stacked viewport need a top-left row number.
export const STEREO_GLSL = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D leftEye, rightEye;
uniform vec4 u[8];
out vec4 color;
vec3 decode(vec3 c) {
  if (u[0].z == 0.0) return c;
  return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  if (u[0].z == 0.0) return c;
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, lessThanEqual(c, vec3(0.0031308)));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int row = int(u[0].y) - 1 - p.y;
  if (u[0].x == 0.0) {
    int split = textureSize(leftEye, 0).x;
    color = p.x < split ? texelFetch(leftEye,p,0) : texelFetch(rightEye,p-ivec2(split,0),0);
  } else if (u[0].x == 1.0) {
    int split = textureSize(rightEye, 0).y;
    color = p.y >= split ? texelFetch(leftEye,p-ivec2(0,split),0) : texelFetch(rightEye,p,0);
  } else if (u[0].x == 3.0) {
    float coord = float(u[1].x == 0.0 ? p.x : row) + u[1].y;
    color = mod(coord,u[1].z) < u[1].w ? texelFetch(leftEye,p,0) : texelFetch(rightEye,p,0);
  } else {
    vec4 l = texelFetch(leftEye,p,0), r = texelFetch(rightEye,p,0);
    vec3 a = decode(l.rgb), b = decode(r.rgb);
    vec3 rgb = vec3(dot(a,u[2].xyz), dot(a,u[3].xyz), dot(a,u[4].xyz))
             + vec3(dot(b,u[5].xyz), dot(b,u[6].xyz), dot(b,u[7].xyz));
    color = vec4(encode(rgb), max(l.a,r.a));
  }
}`;

export const STEREO_WGSL = `
@group(0) @binding(0) var<uniform> u: array<vec4<f32>, 8>;
@group(0) @binding(2) var leftEye: texture_2d<f32>;
@group(0) @binding(3) var rightEye: texture_2d<f32>;
fn decode(c: vec3<f32>) -> vec3<f32> {
  if (u[0].z == 0.0) { return c; }
  return select(pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)), c / 12.92, c <= vec3<f32>(0.04045));
}
fn encode(rgb: vec3<f32>) -> vec3<f32> {
  let c = clamp(rgb, vec3<f32>(0), vec3<f32>(1));
  if (u[0].z == 0.0) { return c; }
  return select(1.055 * pow(c, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), c * 12.92, c <= vec3<f32>(0.0031308));
}
@fragment fn stereo(@builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(pos.xy);
  if (u[0].x == 0.0) {
    let split = i32(textureDimensions(leftEye).x);
    if (p.x < split) { return textureLoad(leftEye,p,0); }
    return textureLoad(rightEye,p-vec2<i32>(split,0),0);
  }
  if (u[0].x == 1.0) {
    let split = i32(textureDimensions(leftEye).y);
    if (p.y < split) { return textureLoad(leftEye,p,0); }
    return textureLoad(rightEye,p-vec2<i32>(0,split),0);
  }
  if (u[0].x == 3.0) {
    let coord = f32(select(p.x,p.y,u[1].x == 1.0)) + u[1].y;
    if (coord - floor(coord / u[1].z) * u[1].z < u[1].w) { return textureLoad(leftEye,p,0); }
    return textureLoad(rightEye,p,0);
  }
  let l = textureLoad(leftEye,p,0);
  let r = textureLoad(rightEye,p,0);
  let a = decode(l.rgb);
  let b = decode(r.rgb);
  let rgb = vec3<f32>(dot(a,u[2].xyz), dot(a,u[3].xyz), dot(a,u[4].xyz))
          + vec3<f32>(dot(b,u[5].xyz), dot(b,u[6].xyz), dot(b,u[7].xyz));
  return vec4<f32>(encode(rgb), max(l.a,r.a));
}`;

/** Software device only. Mock attachments, like WebGL, are bottom row first. */
export function compositeMockStereo(left: Uint8Array, right: Uint8Array, out: Uint8Array, width: number, height: number, u: Float32Array): void {
  const decode = (v: number) => !u[2] ? v : v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const encode = (v: number) => !u[2] ? v : v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  const split = Math.floor(width / 2);
  const bottom = Math.ceil(height / 2);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dst = (y * width + x) * 4;
    if (u[0] === 2) {
      for (let channel = 0; channel < 3; channel++) {
        const row = 8 + channel * 4;
        let sum = 0;
        for (let j = 0; j < 3; j++) sum += decode(left[dst+j]! / 255) * u[row+j]! + decode(right[dst+j]! / 255) * u[row+12+j]!;
        out[dst+channel] = Math.round(255 * encode(Math.max(0, Math.min(1, sum))));
      }
      out[dst+3] = Math.max(left[dst+3]!, right[dst+3]!);
      continue;
    }
    const coord = (u[4] ? height - 1 - y : x) + u[5]!;
    const useLeft = u[0] === 0 ? x < split : u[0] === 1 ? y >= bottom : coord % u[6]! < u[7]!;
    const pixels = useLeft ? left : right;
    const src = u[0] === 0 ? (useLeft ? y * split + x : y * (width - split) + x - split) * 4
      : u[0] === 1 && useLeft ? dst - bottom * width * 4 : dst;
    out.set(pixels.subarray(src, src + 4), dst);
  }
}
