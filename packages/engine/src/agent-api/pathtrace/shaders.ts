/**
 * `renderer.pathTrace` scene integration: the trace kernels.
 *
 * - `PT_TRACE_FRAGMENT_GLSL`: WebGL2 fragment-shader path tracer. Scene buffers are RGBA32F data textures read with
 *   `texelFetch`, material textures come from one RGBA8 2D-array atlas, the environment from an equirect 2D or a cube
 *   texture. Writes three attachments: running-mean radiance (alpha = primary-hit coverage), guide (depth, normal) and
 *   primary albedo.
 * - `PT_TRACE_COMPUTE_WGSL`: the same kernel as a WebGPU compute shader over storage buffers, accumulating in a
 *   storage buffer and writing four storage textures (radiance, albedo, normal+depth, depth).
 *
 * Both run the same algorithm: two-level BVH (instances over per-mesh trees), alpha-tested and stochastic alpha-blend
 * hits, metallic-roughness GGX + Lambert BRDF (the raster `a3dPbrDirectLight` model), normal maps, emissive and unlit
 * surfaces, custom shader materials (camera rays keep their raster shading), dielectric transmission, next-event estimation of directional / point / spot / rect lights with shadow
 * rays, environment radiance (map, hemisphere, gradient or ambient) on escaped paths, Russian roulette and an
 * indirect radiance clamp. Primary rays jitter inside the pixel, so accumulation anti-aliases. Random numbers come from
 * a hash sequence or, with `sampler: "sobol"`, from Owen-scrambled Sobol pairs with one fixed pair per decision.
 */

import { PT_TEXTURE_WIDTH, MATERIAL_VEC4, LIGHT_VEC4, INSTANCE_VEC4 } from "./layout.js";
import { PT_FULLSCREEN_VERTEX_GLSL_TEMPLATE, PT_SOBOL_WGSL, PT_TRACE_FRAGMENT_GLSL_TEMPLATE } from "@aura3d/rendering/engine-shaders";

export const PT_MARKER = "a3d-pathtrace";

export const PT_FULLSCREEN_VERTEX_GLSL = PT_FULLSCREEN_VERTEX_GLSL_TEMPLATE(PT_MARKER);

const W = PT_TEXTURE_WIDTH;
const M = MATERIAL_VEC4;
const L = LIGHT_VEC4;
const I = INSTANCE_VEC4;

export const PT_TRACE_FRAGMENT_GLSL = PT_TRACE_FRAGMENT_GLSL_TEMPLATE(PT_MARKER, W, M, I, L);

/** Display pass (custom post pass body): path-traced radiance over the raster frame where primary rays escaped. */
export const PT_DISPLAY_PASS_GLSL = /* glsl */ `uniform sampler2D u_pathTraced;
uniform sampler2D u_pathTraceCoverage;
void main() {
  vec4 raster = texture(u_color, v_uv);
  vec3 traced = texture(u_pathTraced, v_uv).rgb;
  float coverage = clamp(texture(u_pathTraceCoverage, v_uv).a, 0.0, 1.0);
  outColor = vec4(max(traced, vec3(0.0)) + raster.rgb * (1.0 - coverage), raster.a);
}
`;

/** WebGPU compute twin of `PT_TRACE_FRAGMENT_GLSL`. `@workgroup_size(8, 8, 1)`, one invocation per pixel. */
export function ptTraceComputeWgsl(options: { readonly envFilterable: boolean }): string {
  const envSample = options.envFilterable
    ? `textureSampleLevel(u_envMap, u_envSampler, uv, 0.0)`
    : `textureLoad(u_envMap, vec2<i32>(clamp(uv * vec2<f32>(textureDimensions(u_envMap, 0)), vec2<f32>(0.0), vec2<f32>(textureDimensions(u_envMap, 0)) - 1.0)), 0)`;
  return /* wgsl */ `
struct PtParams {
  invViewProj: mat4x4<f32>,
  camera: vec4<f32>,
  ray: vec4<f32>,
  frame: vec4<f32>,
  config: vec4<f32>,
  env: vec4<f32>,
  ambient: vec4<f32>,
  hemiSky: vec4<f32>,
  hemiGround: vec4<f32>,
  hemiUp: vec4<f32>,
  gradSky: vec4<f32>,
  gradHorizon: vec4<f32>,
  gradGround: vec4<f32>,
  counts: vec4<f32>, // x instances, y seed, z sampler (0 random, 1 sobol)
};

@group(0) @binding(0) var<uniform> u_pt: PtParams;
@group(0) @binding(1) var<storage, read> u_tlas: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> u_instances: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> u_blasNodes: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> u_blasTris: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> u_blasAttrs: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read> u_materials: array<vec4<f32>>;
@group(0) @binding(7) var<storage, read_write> u_accum: array<vec4<f32>>;
@group(0) @binding(8) var<storage, read> u_lights: array<vec4<f32>>;
@group(0) @binding(9) var u_atlas: texture_2d_array<f32>;
@group(0) @binding(10) var u_atlasSampler: sampler;
@group(0) @binding(11) var u_envMap: texture_2d<f32>;
@group(0) @binding(12) var u_envCube: texture_cube<f32>;
@group(0) @binding(13) var u_envSampler: sampler;
@group(0) @binding(14) var u_outColor: texture_storage_2d<rgba16float, write>;
@group(0) @binding(15) var u_outAlbedo: texture_storage_2d<rgba16float, write>;
@group(0) @binding(16) var u_outNormalDepth: texture_storage_2d<rgba16float, write>;
@group(0) @binding(17) var u_outDepth: texture_storage_2d<rgba16float, write>;

const PT_PI: f32 = 3.14159265359;
const PT_INF: f32 = 1e30;

fn ptHash(v: u32) -> u32 {
  var x = v;
  x = x ^ (x >> 16u); x = x * 0x7feb352du; x = x ^ (x >> 15u); x = x * 0x846ca68bu; x = x ^ (x >> 16u);
  return x;
}
fn ptRand(s: ptr<function, u32>) -> f32 { *s = ptHash(*s + 0x9e3779b9u); return f32(*s >> 8u) * (1.0 / 16777216.0); }

${PT_SOBOL_WGSL}

// Sobol dimensions: pair 0 is the pixel jitter and bounce b owns the 12 pairs from 1 + 12 b:
//   +0 lobe, roulette   +1 BSDF or rough-glass direction   +2 transmission, Fresnel   +3 light choice, unused
//   +4..11 position on light 0..7
// The random sampler takes the same numbers from ptRand in call order. Stochastic alpha always uses ptRand, because
// its draw count depends on the traversal.
fn ptDraw(sobol: bool, u: f32, seed: ptr<function, u32>) -> f32 {
  if (sobol) { return u; }
  return ptRand(seed);
}
fn ptDraw2(sobol: bool, sampleIndex: u32, pair: u32, pixelSeed: u32, seed: ptr<function, u32>) -> vec2<f32> {
  if (sobol) { return ptSobolPair(sampleIndex, pair, pixelSeed); }
  let u1 = ptRand(seed);
  let u2 = ptRand(seed);
  return vec2<f32>(u1, u2);
}

fn ptBox(ro: vec3<f32>, inv: vec3<f32>, bmin: vec3<f32>, bmax: vec3<f32>, tMax: f32) -> f32 {
  let t0 = (bmin - ro) * inv;
  let t1 = (bmax - ro) * inv;
  let lo = min(t0, t1);
  let hi = max(t0, t1);
  let tn = max(max(lo.x, lo.y), lo.z);
  let tf = min(min(hi.x, hi.y), hi.z);
  return select(PT_INF, tn, tf >= max(tn, 0.0) && tn < tMax);
}

fn ptSafeInv(d: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(select(1.0 / d.x, 1e12, abs(d.x) < 1e-12), select(1.0 / d.y, 1e12, abs(d.y) < 1e-12), select(1.0 / d.z, 1e12, abs(d.z) < 1e-12));
}

fn ptWrap(x: f32, mode: f32) -> f32 {
  if (mode < 0.5) { return clamp(x, 0.0, 1.0); }
  if (mode < 1.5) { return fract(x); }
  let f = x - 2.0 * floor(x / 2.0);
  return select(f, 2.0 - f, f > 1.0);
}

fn ptSrgbToLinear(c: vec3<f32>) -> vec3<f32> {
  return select(pow((c + 0.055) / 1.055, vec3<f32>(2.4)), c / 12.92, c < vec3<f32>(0.04045));
}

fn ptSampleSlot(mat: i32, slot: i32, uv: vec2<f32>) -> vec4<f32> {
  let layers = u_materials[mat * ${M} + 3];
  let layer = layers[slot];
  if (layer < 0.0) { return vec4<f32>(1.0); }
  let tr0 = u_materials[mat * ${M} + 5 + slot * 2];
  let tr1 = u_materials[mat * ${M} + 6 + slot * 2];
  let s = uv * tr0.zw;
  let c = cos(tr1.x);
  let n = sin(tr1.x);
  var t = vec2<f32>(s.x * c - s.y * n, s.x * n + s.y * c) + tr0.xy;
  t = vec2<f32>(ptWrap(t.x, tr1.y), ptWrap(t.y, tr1.z));
  var texel = textureSampleLevel(u_atlas, u_atlasSampler, t, i32(layer), 0.0);
  if (tr1.w > 0.5) { texel = vec4<f32>(ptSrgbToLinear(texel.rgb), texel.a); }
  return texel;
}

fn ptTriUv(tri: i32, bary: vec2<f32>) -> vec2<f32> {
  let a0 = u_blasAttrs[tri * 4];
  let a1 = u_blasAttrs[tri * 4 + 1];
  let a2 = u_blasAttrs[tri * 4 + 2];
  let a3 = u_blasAttrs[tri * 4 + 3];
  let w = 1.0 - bary.x - bary.y;
  return w * vec2<f32>(a0.w, a3.x) + bary.x * vec2<f32>(a1.w, a3.y) + bary.y * vec2<f32>(a2.w, a3.z);
}

fn ptAlphaVisible(inst: i32, tri: i32, bary: vec2<f32>, seed: ptr<function, u32>) -> bool {
  let imeta = u_instances[inst * ${I} + 6];
  let mat = i32(imeta.y);
  let tint = u_instances[inst * ${I} + 7];
  let base = u_materials[mat * ${M}];
  let m2 = u_materials[mat * ${M} + 2];
  let m4 = u_materials[mat * ${M} + 4];
  let alpha = base.a * tint.a * u_blasAttrs[tri * 4 + 3].w * ptSampleSlot(mat, 0, ptTriUv(tri, bary)).a;
  if (m2.w >= 0.0) { return alpha >= m2.w; }
  if (m4.y > 0.5) { return alpha > ptRand(seed); }
  return true;
}

struct PtHit { t: f32, inst: i32, tri: i32, bary: vec2<f32> };

fn ptTrace(ro: vec3<f32>, rd: vec3<f32>, tMax: f32, anyHit: bool, seed: ptr<function, u32>) -> PtHit {
  var hit = PtHit(PT_INF, -1, -1, vec2<f32>(0.0));
  var best = tMax;
  if (u_pt.counts.x < 0.5) { return hit; }
  let inv = ptSafeInv(rd);
  var stack: array<i32, 32>;
  var sp = 0;
  stack[0] = 0;
  sp = 1;
  var done = false;
  var guard = 0;
  loop {
    if (sp <= 0 || done || guard >= 8192) { break; }
    guard = guard + 1;
    sp = sp - 1;
    let node = stack[sp];
    let na = u_tlas[node * 2];
    let nb = u_tlas[node * 2 + 1];
    if (ptBox(ro, inv, na.xyz, nb.xyz, best) >= PT_INF) { continue; }
    let count = i32(nb.w);
    let first = i32(na.w);
    if (count == 0) {
      if (sp < 30) {
        let dl = ptBox(ro, inv, u_tlas[first * 2].xyz, u_tlas[first * 2 + 1].xyz, best);
        let dr = ptBox(ro, inv, u_tlas[first * 2 + 2].xyz, u_tlas[first * 2 + 3].xyz, best);
        if (dl < dr) {
          if (dr < PT_INF) { stack[sp] = first + 1; sp = sp + 1; }
          if (dl < PT_INF) { stack[sp] = first; sp = sp + 1; }
        } else {
          if (dl < PT_INF) { stack[sp] = first; sp = sp + 1; }
          if (dr < PT_INF) { stack[sp] = first + 1; sp = sp + 1; }
        }
      }
      continue;
    }
    for (var k = 0; k < count && !done; k = k + 1) {
      let inst = first + k;
      let r0 = u_instances[inst * ${I}];
      let r1 = u_instances[inst * ${I} + 1];
      let r2 = u_instances[inst * ${I} + 2];
      let imeta = u_instances[inst * ${I} + 6];
      let oro = vec3<f32>(dot(r0.xyz, ro) + r0.w, dot(r1.xyz, ro) + r1.w, dot(r2.xyz, ro) + r2.w);
      let ord = vec3<f32>(dot(r0.xyz, rd), dot(r1.xyz, rd), dot(r2.xyz, rd));
      let oinv = ptSafeInv(ord);
      let alphaTested = imeta.z > 0.5;
      var bstack: array<i32, 32>;
      var bsp = 1;
      bstack[0] = i32(imeta.x);
      var g2 = 0;
      loop {
        if (bsp <= 0 || done || g2 >= 16384) { break; }
        g2 = g2 + 1;
        bsp = bsp - 1;
        let bn = bstack[bsp];
        let ba = u_blasNodes[bn * 2];
        let bb = u_blasNodes[bn * 2 + 1];
        if (ptBox(oro, oinv, ba.xyz, bb.xyz, best) >= PT_INF) { continue; }
        let bcount = i32(bb.w);
        let bfirst = i32(ba.w);
        if (bcount == 0) {
          if (bsp < 30) {
            let dl = ptBox(oro, oinv, u_blasNodes[bfirst * 2].xyz, u_blasNodes[bfirst * 2 + 1].xyz, best);
            let dr = ptBox(oro, oinv, u_blasNodes[bfirst * 2 + 2].xyz, u_blasNodes[bfirst * 2 + 3].xyz, best);
            if (dl < dr) {
              if (dr < PT_INF) { bstack[bsp] = bfirst + 1; bsp = bsp + 1; }
              if (dl < PT_INF) { bstack[bsp] = bfirst; bsp = bsp + 1; }
            } else {
              if (dl < PT_INF) { bstack[bsp] = bfirst; bsp = bsp + 1; }
              if (dr < PT_INF) { bstack[bsp] = bfirst + 1; bsp = bsp + 1; }
            }
          }
          continue;
        }
        for (var t = 0; t < bcount; t = t + 1) {
          let tri = bfirst + t;
          let v0 = u_blasTris[tri * 4].xyz;
          let e1 = u_blasTris[tri * 4 + 1].xyz;
          let e2 = u_blasTris[tri * 4 + 2].xyz;
          let p = cross(ord, e2);
          let det = dot(e1, p);
          if (abs(det) < 1e-14) { continue; }
          let id = 1.0 / det;
          let s = oro - v0;
          let u = dot(s, p) * id;
          if (u < 0.0 || u > 1.0) { continue; }
          let q = cross(s, e1);
          let v = dot(ord, q) * id;
          if (v < 0.0 || u + v > 1.0) { continue; }
          let th = dot(e2, q) * id;
          if (th <= 1e-5 || th >= best) { continue; }
          if (alphaTested && !ptAlphaVisible(inst, tri, vec2<f32>(u, v), seed)) { continue; }
          best = th;
          hit = PtHit(th, inst, tri, vec2<f32>(u, v));
          if (anyHit) { done = true; break; }
        }
      }
    }
  }
  return hit;
}

fn ptEnvRadiance(d: vec3<f32>) -> vec3<f32> {
  var radiance = u_pt.ambient.rgb;
  if (u_pt.hemiSky.w > 0.5) {
    radiance = radiance + mix(u_pt.hemiGround.rgb, u_pt.hemiSky.rgb, clamp(dot(d, normalize(u_pt.hemiUp.xyz)) * 0.5 + 0.5, 0.0, 1.0));
  }
  if (u_pt.ambient.w > 0.5) {
    let y = d.y;
    if (y >= 0.0) { radiance = radiance + mix(u_pt.gradHorizon.rgb, u_pt.gradSky.rgb, pow(y, 0.6)); }
    else { radiance = radiance + mix(u_pt.gradHorizon.rgb, u_pt.gradGround.rgb, pow(-y, 0.6)); }
  }
  if (u_pt.env.x > 0.5) {
    var encoded: vec4<f32>;
    let angle = u_pt.env.z * 6.28318530718;
    if (u_pt.env.x > 1.5) {
      let c = cos(angle);
      let s = sin(angle);
      encoded = textureSampleLevel(u_envCube, u_envSampler, normalize(vec3<f32>(c * d.x - s * d.z, d.y, s * d.x + c * d.z)), 0.0);
    } else {
      let uv = vec2<f32>(fract(atan2(d.z, d.x) / 6.28318530718 + 0.5 + u_pt.env.z), clamp(acos(clamp(d.y, -1.0, 1.0)) / PT_PI, 0.0, 1.0));
      encoded = ${envSample};
    }
    var decoded = max(encoded.rgb, vec3<f32>(0.0));
    if (u_pt.env.w > 0.5) {
      let e = encoded.a * 255.0;
      decoded = encoded.rgb * select(exp2(e - 128.0) * (255.0 / 256.0), 0.0, e <= 0.0);
    }
    radiance = radiance + decoded * u_pt.env.y;
  }
  return radiance;
}

fn ptD(nh: f32, a: f32) -> f32 { let a2 = a * a; let d = nh * nh * (a2 - 1.0) + 1.0; return a2 / max(PT_PI * d * d, 1e-7); }
fn ptG1(x: f32, a: f32) -> f32 { let a2 = a * a; return 2.0 * x / max(x + sqrt(a2 + (1.0 - a2) * x * x), 1e-7); }
fn ptF(f0: vec3<f32>, c: f32) -> vec3<f32> { return f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }
fn ptLum(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn ptTangent(n: vec3<f32>) -> vec3<f32> {
  let up = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(n.y) < 0.999);
  return normalize(cross(up, n));
}
fn ptCosine(n: vec3<f32>, u1: f32, u2: f32) -> vec3<f32> {
  let t = ptTangent(n);
  let b = cross(n, t);
  let r = sqrt(u1);
  let phi = 6.28318530718 * u2;
  return normalize(t * (r * cos(phi)) + b * (r * sin(phi)) + n * sqrt(max(1.0 - u1, 0.0)));
}
fn ptGgxHalf(n: vec3<f32>, a: f32, u1: f32, u2: f32) -> vec3<f32> {
  let t = ptTangent(n);
  let b = cross(n, t);
  let phi = 6.28318530718 * u1;
  let cosT = sqrt((1.0 - u2) / max(1.0 + (a * a - 1.0) * u2, 1e-7));
  let sinT = sqrt(max(1.0 - cosT * cosT, 0.0));
  return normalize(t * (sinT * cos(phi)) + b * (sinT * sin(phi)) + n * cosT);
}

fn ptBrdf(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, base: vec3<f32>, metal: f32, rough: f32) -> vec3<f32> {
  let nl = dot(n, l);
  let nv = max(dot(n, v), 1e-4);
  if (nl <= 0.0) { return vec3<f32>(0.0); }
  let h = normalize(v + l);
  let a = rough * rough;
  let f0 = mix(vec3<f32>(0.04), base, metal);
  let F = ptF(f0, dot(v, h));
  let spec = ptD(max(dot(n, h), 0.0), a) * ptG1(nv, a) * ptG1(nl, a) * F / max(4.0 * nv * nl, 1e-6);
  let diff = (vec3<f32>(1.0) - F) * (1.0 - metal) * base / PT_PI;
  return diff + spec;
}

struct PtLightSample { radiance: vec3<f32>, l: vec3<f32>, dist: f32, shadowed: bool };

// u picks the point on an area light; the other kinds ignore it.
fn ptLight(j: i32, p: vec3<f32>, u: vec2<f32>) -> PtLightSample {
  let a = u_lights[j * ${L}];
  let b = u_lights[j * ${L} + 1];
  let c = u_lights[j * ${L} + 2];
  let d = u_lights[j * ${L} + 3];
  let e = u_lights[j * ${L} + 4];
  let f = u_lights[j * ${L} + 5];
  var res: PtLightSample;
  res.shadowed = f.w > 0.5;
  let kind = a.w;
  if (kind < 0.5) {
    res.l = -normalize(b.xyz);
    res.dist = PT_INF;
    res.radiance = c.rgb;
    return res;
  }
  if (kind > 2.5) {
    let s = a.xyz + e.xyz * (u.x - 0.5) * d.z + f.xyz * (u.y - 0.5) * d.w;
    let toS = s - p;
    let ds = length(toS);
    res.l = toS / max(ds, 1e-6);
    res.dist = ds;
    var cosE = dot(normalize(b.xyz), -res.l);
    if (e.w > 0.5) { cosE = abs(cosE); }
    if (cosE <= 0.0) { res.radiance = vec3<f32>(0.0); return res; }
    var rf = 1.0;
    if (b.w > 0.0) { rf = clamp(1.0 - pow(ds / max(b.w, 1e-4), 4.0), 0.0, 1.0); }
    res.radiance = c.rgb * (d.z * d.w * cosE * rf * rf / max(ds * ds, 0.01));
    return res;
  }
  let toL = a.xyz - p;
  let dl = length(toL);
  res.l = toL / max(dl, 1e-6);
  res.dist = dl;
  var rf = 1.0;
  if (b.w > 0.0) { rf = clamp(1.0 - pow(dl / max(b.w, 1e-4), 4.0), 0.0, 1.0); }
  var powerD = pow(max(dl, 1e-4), c.w);
  if (c.w == 2.0) { powerD = dl * dl; }
  var att = rf * rf / max(powerD, 1.0);
  if (kind > 1.5) { att = att * smoothstep(d.x, d.y, dot(normalize(b.xyz), -res.l)); }
  res.radiance = c.rgb * att;
  return res;
}

@compute @workgroup_size(8, 8, 1)
fn cs_trace(@builtin(global_invocation_id) gid: vec3<u32>) {
  let width = u32(u_pt.config.x);
  let height = u32(u_pt.config.y);
  if (gid.x >= width || gid.y >= height) { return; }
  var seed = ptHash(gid.x * 1973u + gid.y * 9277u + u32(u_pt.frame.x) * 26699u + u32(u_pt.counts.y));
  let sobol = u_pt.counts.z > 0.5;
  let pixelSeed = ptHash(gid.x * 1973u + gid.y * 9277u + u32(u_pt.counts.y));
  let spp = i32(max(u_pt.frame.y, 1.0));
  let maxBounces = i32(max(u_pt.frame.z, 1.0));
  let rrBounce = i32(max(u_pt.frame.w, 1.0));
  let lightCount = i32(u_pt.config.w);
  var sumColor = vec4<f32>(0.0);
  var sumGuide = vec4<f32>(0.0);
  var sumAlbedo = vec3<f32>(0.0);
  for (var sIndex = 0; sIndex < spp; sIndex = sIndex + 1) {
    let sampleIndex = u32(u_pt.frame.x) * u32(spp) + u32(sIndex);
    let jitter = ptDraw2(sobol, sampleIndex, 0u, pixelSeed, &seed);
    let ndc = (vec2<f32>(f32(gid.x), f32(gid.y)) + jitter) / u_pt.config.xy * 2.0 - 1.0;
    let nearH = u_pt.invViewProj * vec4<f32>(ndc, u_pt.ray.w, 1.0);
    var ro = nearH.xyz / nearH.w;
    var rd = normalize(ro - u_pt.camera.xyz);
    if (u_pt.camera.w > 0.5) { rd = normalize(u_pt.ray.xyz); }
    var throughput = vec3<f32>(1.0);
    var radiance = vec3<f32>(0.0);
    var coverage = 0.0;
    for (var bounce = 0; bounce < maxBounces; bounce = bounce + 1) {
      let hit = ptTrace(ro, rd, PT_INF, false, &seed);
      if (hit.inst < 0) {
        if (bounce > 0) {
          let env = throughput * ptEnvRadiance(rd);
          let lum = ptLum(env);
          radiance = radiance + select(env, env * (u_pt.config.z / lum), lum > u_pt.config.z);
        } else {
          sumGuide = sumGuide + vec4<f32>(1e4, 0.0, 0.0, 0.0);
        }
        break;
      }
      let t = hit.t;
      let tri = hit.tri;
      let inst = hit.inst;
      let bary = hit.bary;
      let hitP = ro + rd * t;
      let T0 = u_blasTris[tri * 4];
      let T1 = u_blasTris[tri * 4 + 1];
      let T2 = u_blasTris[tri * 4 + 2];
      let T3 = u_blasTris[tri * 4 + 3];
      let A0 = u_blasAttrs[tri * 4];
      let A1 = u_blasAttrs[tri * 4 + 1];
      let A2 = u_blasAttrs[tri * 4 + 2];
      let A3 = u_blasAttrs[tri * 4 + 3];
      let r0 = u_instances[inst * ${I}];
      let r1 = u_instances[inst * ${I} + 1];
      let r2 = u_instances[inst * ${I} + 2];
      let o0 = u_instances[inst * ${I} + 3];
      let o1 = u_instances[inst * ${I} + 4];
      let o2 = u_instances[inst * ${I} + 5];
      let imeta = u_instances[inst * ${I} + 6];
      let tint = u_instances[inst * ${I} + 7];
      let mat = i32(imeta.y);
      let w = 1.0 - bary.x - bary.y;
      let uv = w * vec2<f32>(A0.w, A3.x) + bary.x * vec2<f32>(A1.w, A3.y) + bary.y * vec2<f32>(A2.w, A3.z);
      let ngObj = T3.xyz;
      var nsObj = ngObj;
      if (T3.w > 0.5) { nsObj = w * A0.xyz + bary.x * A1.xyz + bary.y * A2.xyz; }
      var ng = normalize(ngObj.x * r0.xyz + ngObj.y * r1.xyz + ngObj.z * r2.xyz);
      var ns = normalize(nsObj.x * r0.xyz + nsObj.y * r1.xyz + nsObj.z * r2.xyz);
      let entering = dot(ng, rd) < 0.0;
      if (!entering) { ng = -ng; ns = -ns; }
      if (dot(ns, ng) < 0.0) { ns = normalize(ns - ng * dot(ns, ng) * 1.01); }
      let m0 = u_materials[mat * ${M}];
      let m1 = u_materials[mat * ${M} + 1];
      let m2 = u_materials[mat * ${M} + 2];
      let m4 = u_materials[mat * ${M} + 4];
      let baseTex = ptSampleSlot(mat, 0, uv);
      let mrTex = ptSampleSlot(mat, 1, uv);
      let normalTex = ptSampleSlot(mat, 2, uv);
      let emissiveTex = ptSampleSlot(mat, 3, uv);
      let base = m0.rgb * baseTex.rgb * vec3<f32>(T0.w, T1.w, T2.w) * tint.rgb;
      let rough = clamp(m1.w * mrTex.g, 0.02, 1.0);
      let metal = clamp(m2.x * mrTex.b, 0.0, 1.0);
      if (u_materials[mat * ${M} + 3].z >= 0.0) {
        let d1 = vec2<f32>(A1.w - A0.w, A3.y - A3.x);
        let d2 = vec2<f32>(A2.w - A0.w, A3.z - A3.x);
        let r = d1.x * d2.y - d2.x * d1.y;
        if (abs(r) > 1e-12) {
          let tObj = (T1.xyz * d2.y - T2.xyz * d1.y) / r;
          let tw = vec3<f32>(dot(o0.xyz, tObj), dot(o1.xyz, tObj), dot(o2.xyz, tObj));
          let tg = normalize(tw - ns * dot(ns, tw));
          let bt = cross(ns, tg) * sign(r);
          var tn = normalTex.xyz * 2.0 - 1.0;
          tn = vec3<f32>(tn.xy * m4.z, tn.z);
          ns = normalize(tg * tn.x + bt * tn.y + ns * tn.z);
        }
      }
      let emissive = m1.rgb * emissiveTex.rgb;
      if (bounce == 0) {
        sumGuide = sumGuide + vec4<f32>(t, ns);
        sumAlbedo = sumAlbedo + select(base + emissive, base, m4.x > 0.5);
        if (m4.w > 0.5) { break; }
        coverage = 1.0;
      }
      if (m4.x > 0.5) { radiance = radiance + throughput * base; break; }
      let em = throughput * emissive;
      let emLum = ptLum(em);
      radiance = radiance + select(em, em * (u_pt.config.z / emLum), bounce > 0 && emLum > u_pt.config.z);
      let v = -rd;
      let pair = 1u + 12u * u32(bounce);
      var choice = vec2<f32>(0.0);
      if (sobol) { choice = ptSobolPair(sampleIndex, pair, pixelSeed); }
      var glass = vec2<f32>(0.0);
      if (sobol && m2.y > 0.0) { glass = ptSobolPair(sampleIndex, pair + 2u, pixelSeed); }
      if (m2.y > 0.0 && ptDraw(sobol, glass.x, &seed) < m2.y * (1.0 - metal)) {
        let eta = select(m2.z, 1.0 / m2.z, entering);
        var mn = ns;
        if (rough > 0.05) {
          let u = ptDraw2(sobol, sampleIndex, pair + 1u, pixelSeed, &seed);
          mn = ptGgxHalf(ns, rough * rough, u.x, u.y);
        }
        let ci = clamp(dot(v, mn), 0.0, 1.0);
        let sin2 = eta * eta * (1.0 - ci * ci);
        var fr = 1.0;
        if (sin2 < 1.0) {
          let ct = sqrt(1.0 - sin2);
          let rs = (eta * ci - ct) / (eta * ci + ct);
          let rp = (ci - eta * ct) / (ci + eta * ct);
          fr = 0.5 * (rs * rs + rp * rp);
        }
        if (ptDraw(sobol, glass.y, &seed) < fr) {
          rd = reflect(-v, mn);
          ro = hitP + ng * 1e-3 * max(1.0, t * 0.001);
        } else {
          rd = refract(-v, mn, eta);
          throughput = throughput * base;
          ro = hitP - ng * 1e-3 * max(1.0, t * 0.001);
        }
      } else {
        let offsetP = hitP + ng * 1e-3 * max(1.0, t * 0.001);
        var lightSamples = 1;
        var lightWeight = f32(lightCount);
        if (lightCount <= 8) { lightSamples = lightCount; lightWeight = 1.0; }
        for (var li = 0; li < lightSamples; li = li + 1) {
          var j = li;
          if (lightCount > 8) {
            var pick = 0.0;
            if (sobol) { pick = ptSobolPair(sampleIndex, pair + 3u, pixelSeed).x; }
            pick = ptDraw(sobol, pick, &seed);
            j = min(i32(pick * f32(lightCount)), lightCount - 1);
          }
          // Only area lights take a position, so the other kinds draw nothing.
          var lightU = vec2<f32>(0.5);
          if (u_lights[j * ${L}].w > 2.5) { lightU = ptDraw2(sobol, sampleIndex, pair + 4u + u32(li), pixelSeed, &seed); }
          let ls = ptLight(j, offsetP, lightU);
          if (dot(ls.radiance, ls.radiance) <= 0.0 || dot(ns, ls.l) <= 0.0 || dot(ng, ls.l) <= 0.0) { continue; }
          if (ls.shadowed) {
            var tMaxS = PT_INF;
            if (ls.dist < PT_INF) { tMaxS = ls.dist * 0.999; }
            let occ = ptTrace(offsetP, ls.l, tMaxS, true, &seed);
            if (occ.inst >= 0) { continue; }
          }
          let direct = throughput * ptBrdf(ns, v, ls.l, base, metal, rough) * ls.radiance * dot(ns, ls.l) * lightWeight;
          let dLum = ptLum(direct);
          radiance = radiance + select(direct, direct * (u_pt.config.z / dLum), bounce > 0 && dLum > u_pt.config.z);
        }
        let nv = max(dot(ns, v), 1e-4);
        let f0 = mix(vec3<f32>(0.04), base, metal);
        let Fv = ptF(f0, nv);
        let specW = ptLum(Fv);
        let diffW = ptLum(base) * (1.0 - metal) * (1.0 - specW);
        let pSpec = clamp(specW / max(specW + diffW, 1e-4), 0.1, 0.9);
        let a = rough * rough;
        let specular = ptDraw(sobol, choice.x, &seed) < pSpec;
        let u = ptDraw2(sobol, sampleIndex, pair + 1u, pixelSeed, &seed);
        if (specular) {
          let h = ptGgxHalf(ns, a, u.x, u.y);
          let l = reflect(-v, h);
          let nl = dot(ns, l);
          if (nl <= 0.0 || dot(ng, l) <= 0.0) { break; }
          let vh = max(dot(v, h), 1e-4);
          let nh = max(dot(ns, h), 1e-4);
          throughput = throughput * ptF(f0, vh) * ptG1(nv, a) * ptG1(nl, a) * vh / (nv * nh) / pSpec;
          rd = l;
        } else {
          let l = ptCosine(ns, u.x, u.y);
          if (dot(ng, l) <= 0.0) { break; }
          throughput = throughput * (vec3<f32>(1.0) - Fv) * (1.0 - metal) * base / (1.0 - pSpec);
          rd = l;
        }
        ro = offsetP;
      }
      if (bounce + 1 >= rrBounce) {
        let survive = clamp(max(throughput.r, max(throughput.g, throughput.b)), 0.05, 0.95);
        if (ptDraw(sobol, choice.y, &seed) > survive) { break; }
        throughput = throughput / survive;
      }
    }
    sumColor = sumColor + vec4<f32>(radiance, coverage);
  }
  let inv = 1.0 / f32(spp);
  let sampleColor = sumColor * inv;
  let sampleGuide = sumGuide * inv;
  let sampleAlbedo = vec4<f32>(sumAlbedo * inv, 1.0);
  let pixelIndex = i32(gid.y * width + gid.x) * 3;
  let n = u_pt.frame.x;
  var color = sampleColor;
  var guide = sampleGuide;
  var albedo = sampleAlbedo;
  if (n >= 0.5) {
    let k = 1.0 / (n + 1.0);
    color = mix(u_accum[pixelIndex], sampleColor, k);
    guide = mix(u_accum[pixelIndex + 1], sampleGuide, k);
    albedo = mix(u_accum[pixelIndex + 2], sampleAlbedo, k);
  }
  u_accum[pixelIndex] = color;
  u_accum[pixelIndex + 1] = guide;
  u_accum[pixelIndex + 2] = albedo;
  let coord = vec2<i32>(i32(gid.x), i32(gid.y));
  textureStore(u_outColor, coord, color);
  textureStore(u_outAlbedo, coord, albedo);
  let nn = select(vec3<f32>(0.0, 0.0, 1.0), normalize(guide.yzw), dot(guide.yzw, guide.yzw) > 1e-8);
  textureStore(u_outNormalDepth, coord, vec4<f32>(nn, guide.x));
  textureStore(u_outDepth, coord, vec4<f32>(guide.x, 0.0, 0.0, 1.0));
}
`;
}
