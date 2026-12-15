// Matches the AuraFrame buffer bound by ForwardPass.
export const FRAME_STRUCT = `struct AuraFrame {
  view: mat4x4f, projection: mat4x4f, viewProjection: mat4x4f, previousViewProjection: mat4x4f,
  cameraPositionNear: vec4f, resolutionFarTime: vec4f, exposureFlags: vec4f,
};
@group(1) @binding(0) var<uniform> frame: AuraFrame;`;

/**
 * Logarithmic fragment depth, identical to the WebGL2 generated programs:
 * clamp(ln(max(d, near) / near) / ln(far / near), 0, 1), with d the forward
 * view distance of the interpolated world position (bound per draw from the
 * frame's u_a3dLogDepthView and u_a3dLogDepthRange).
 */
export function logDepthWgsl(prefix: "generated" | "generatedUnlit"): string {
  return `fn ${prefix}LogFragmentDepth(world: vec3f) -> f32 {
  let distance = -(material.logDepthView * vec4f(world, 1.0)).z;
  let range = material.logDepthRange.xy;
  return clamp(log(max(distance, range.x) / range.x) / log(range.y / range.x), 0.0, 1.0);
}`;
}

export function mapUvWgsl(prefix: "generated" | "generatedUnlit"): string {
  return `fn ${prefix}MapUv(uv: vec2f, transform: vec4f, angle: f32) -> vec2f {
  let p = uv * transform.zw; let c = cos(angle); let s = sin(angle);
  return vec2f(c * p.x - s * p.y, s * p.x + c * p.y) + transform.xy;
}`;
}

export function encodeOutputWgsl(prefix: "generated" | "generatedUnlit"): string {
  return `fn ${prefix}EncodeOutput(linear: vec3f) -> vec3f {
  let c = max(linear, vec3f(0.0)) / 0.6;
  let v = vec3f(dot(vec3f(0.59719, 0.35458, 0.04823), c), dot(vec3f(0.076, 0.90834, 0.01566), c), dot(vec3f(0.0284, 0.13383, 0.83777), c));
  let fit = ((v + vec3f(0.0245786)) * v - vec3f(0.000090537)) / ((0.983729 * v + vec3f(0.432951)) * v + vec3f(0.238081));
  let display = clamp(vec3f(dot(vec3f(1.60475, -0.53108, -0.07367), fit), dot(vec3f(-0.10208, 1.10813, -0.00605), fit), dot(vec3f(-0.00327, -0.07276, 1.07602), fit)), vec3f(0.0), vec3f(1.0));
  return select(display * 12.92, 1.055 * pow(display, vec3f(1.0 / 2.4)) - vec3f(0.055), display >= vec3f(0.0031308));
}`;
}
