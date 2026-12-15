/**
 * Custom GLSL passes use bottom-left UV and filtering samplers. Motion/depth
 * are native top-left, unfilterable RGBA32F, so convert once per requested
 * guide and view. Never sample an uninitialized history as valid depth.
 */
export const WEBGPU_CUSTOM_GUIDE = /* wgsl */ `
struct GuideParams { invProjection: mat4x4f, kind: f32, valid: f32, ortho: f32, pad: f32 };
@group(0) @binding(0) var<uniform> params: GuideParams;
@group(0) @binding(2) var source: texture_2d<f32>;

fn point(p: vec2i) -> vec3f {
  let dims = vec2i(textureDimensions(source));
  let q = clamp(p, vec2i(0), dims - 1);
  let depth = textureLoad(source, q, 0).r;
  let xy = ((vec2f(q) + 0.5) / vec2f(dims) - 0.5) * vec2f(2.0, -2.0);
  let h = params.invProjection * vec4f(xy, 0.5, 1.0);
  let ray = h.xyz / h.w;
  return vec3f(select(ray.xy * depth / max(-ray.z, 0.000001), ray.xy, params.ortho > 0.5), -depth);
}

@fragment fn fs_custom_guide(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let p = vec2i(position.xy);
  let v = textureLoad(source, p, 0);
  if (params.kind == 0.0) {
    return vec4f(v.x, -v.y, v.z, select(0.0, v.w, params.valid > 0.5 && v.w < 65000.0));
  }
  if (params.kind == 1.0) {
    return vec4f(select(0.0, min(v.x, 65000.0), params.valid > 0.5), 0.0, 0.0, 1.0);
  }
  if (v.x >= 64999.0 || v.x <= 0.0) { return vec4f(0.0); }
  let c = point(p);
  let l = c - point(p - vec2i(1, 0));
  let r = point(p + vec2i(1, 0)) - c;
  let t = point(p - vec2i(0, 1)) - c;
  let b = c - point(p + vec2i(0, 1));
  let n = cross(select(l, r, abs(l.z) >= abs(r.z)), select(t, b, abs(t.z) >= abs(b.z)));
  return vec4f(select(vec3f(0.0, 0.0, 1.0), normalize(n), dot(n,n) > 1e-18), 1.0);
}`;
