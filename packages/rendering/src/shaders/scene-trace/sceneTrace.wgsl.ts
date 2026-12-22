/**
 * WGSL compute kernels of the WebGPU scene tracer (`GpuSceneTracer`). Every function mirrors the CPU reference in
 * `SceneRayTracer.ts` / `SceneTraceGeometry.ts` / `DdgiProbeField.ts` / `SceneRadianceCache.ts` (same traversal,
 * Möller-Trumbore test, alpha cut-outs, albedo atlas fetch, light falloffs, shadow rays, sample sequences), so the
 * two backends converge to the same lighting.
 *
 * Scene group (group 0 in the traced kernels):
 * - `sceneNodes`: 2 vec4 per BVH node, `(min.xyz, bitcast<f32>(leftOrFirst))`, `(max.xyz, bitcast<f32>(count))`.
 * - `sceneTris`: 3 vec4 per BVH triangle slot, `(v0, bitcast(source triangle))`, `(e1, bitcast(material))`, `(e2, 0)`.
 * - `sceneUvs`: 2 vec4 per slot, `(uv0, uv1)`, `(uv2, 0, 0)`.
 * - `sceneMaterials`: 4 vec4 per material (`SCENE_TRACE_MATERIAL_FLOATS` layout).
 * - `sceneLights`: 6 vec4 per light (`packSceneTraceLights`).
 * - `sceneAlbedo`: the rgba8unorm albedo texture array (sRGB-encoded bytes, decoded in the shader).
 */

export const SCENE_TRACE_WGSL = /* wgsl */ `
struct SceneParams { lightCount: u32, layerSize: u32, tileSize: u32, pad: u32 };
@group(0) @binding(0) var<storage, read> sceneNodes: array<vec4f>;
@group(0) @binding(1) var<storage, read> sceneTris: array<vec4f>;
@group(0) @binding(2) var<storage, read> sceneUvs: array<vec4f>;
@group(0) @binding(3) var<storage, read> sceneMaterials: array<vec4f>;
@group(0) @binding(4) var<storage, read> sceneLights: array<vec4f>;
@group(0) @binding(5) var sceneAlbedo: texture_2d_array<f32>;
@group(0) @binding(6) var<uniform> sceneParams: SceneParams;

const SCENE_PI = 3.14159265358979;
const SCENE_MISS = 3.0e38;
const SCENE_RAY_EPSILON = 1e-3;

struct SceneHit { t: f32, slot: u32, u: f32, v: f32, found: bool };
struct SceneSurface { albedo: vec3f, emission: vec3f, normal: vec3f, backface: bool };

fn sceneSrgbToLinear(c: f32) -> f32 {
  if (c <= 0.04045) { return c / 12.92; }
  return pow((c + 0.055) / 1.055, 2.4);
}

fn sceneWrap(value: i32, size: i32, mode: u32) -> i32 {
  if (mode == 1u) { return clamp(value, 0, size - 1); }
  if (mode == 2u) {
    let period = size * 2;
    let m = ((value % period) + period) % period;
    return select(period - 1 - m, m, m < size);
  }
  return ((value % size) + size) % size;
}

// Material texture fetch: UV transform, manual bilinear inside the tile with the material's wrap mode.
fn sceneAlbedoSample(material: u32, uv: vec2f) -> vec4f {
  let base = material * 4u;
  let m0 = sceneMaterials[base];
  let m2 = sceneMaterials[base + 2u];
  let m3 = sceneMaterials[base + 3u];
  if (m0.w < 0.0) { return vec4f(1.0); }
  let p = uv * m2.zw;
  let c = cos(m3.x);
  let s = sin(m3.x);
  let t = vec2f(c * p.x - s * p.y, s * p.x + c * p.y) + m2.xy;
  let size = i32(sceneParams.tileSize);
  let x = t * f32(size) - vec2f(0.5);
  let fl = floor(x);
  let x0 = vec2i(fl);
  let f = x - fl;
  let mode = u32(m3.w);
  let origin = vec2i(i32(m3.y), i32(m3.z));
  let layer = i32(m0.w);
  var out = vec4f(0.0);
  for (var k = 0; k < 4; k += 1) {
    let dx = k & 1;
    let dy = k >> 1u;
    let w = select(1.0 - f.x, f.x, dx == 1) * select(1.0 - f.y, f.y, dy == 1);
    let tx = sceneWrap(x0.x + dx, size, mode) + origin.x;
    let ty = sceneWrap(x0.y + dy, size, mode) + origin.y;
    let texel = textureLoad(sceneAlbedo, vec2i(tx, ty), layer, 0);
    out += vec4f(sceneSrgbToLinear(texel.r), sceneSrgbToLinear(texel.g), sceneSrgbToLinear(texel.b), texel.a) * w;
  }
  return out;
}

fn sceneSlotUv(slot: u32, u: f32, v: f32) -> vec2f {
  let a = sceneUvs[slot * 2u];
  let b = sceneUvs[slot * 2u + 1u];
  return (1.0 - u - v) * a.xy + u * a.zw + v * b.xy;
}

fn sceneSlotMaterial(slot: u32) -> u32 { return bitcast<u32>(sceneTris[slot * 3u + 1u].w); }

// True when an alpha-tested material's texel is cut out at the hit, so the ray continues.
fn sceneCutout(slot: u32, u: f32, v: f32) -> bool {
  let m = sceneSlotMaterial(slot);
  let cutoff = sceneMaterials[m * 4u + 1u].w;
  if (!(cutoff > 0.0) || sceneMaterials[m * 4u].w < 0.0) { return false; }
  return sceneAlbedoSample(m, sceneSlotUv(slot, u, v)).a < cutoff;
}

fn sceneSlab(node: u32, origin: vec3f, inv: vec3f, tMax: f32) -> f32 {
  let lo = sceneNodes[node * 2u].xyz;
  let hi = sceneNodes[node * 2u + 1u].xyz;
  let t1 = (lo - origin) * inv;
  let t2 = (hi - origin) * inv;
  let tmin = max(max(min(t1.x, t2.x), min(t1.y, t2.y)), min(t1.z, t2.z));
  let tmax = min(min(max(t1.x, t2.x), max(t1.y, t2.y)), max(t1.z, t2.z));
  if (tmax >= max(1e-5, tmin) && tmin < tMax) { return tmin; }
  return SCENE_MISS;
}

// Closest (anyHit = false) or first (anyHit = true) non-cut-out hit within maxT.
fn sceneTrace(origin: vec3f, dirIn: vec3f, maxT: f32, anyHit: bool) -> SceneHit {
  var hit = SceneHit(maxT, 0u, 0.0, 0.0, false);
  let len = length(dirIn);
  if (!(len > 1e-9)) { return hit; }
  let d = dirIn / len;
  let inv = vec3f(select(1e9, 1.0 / d.x, abs(d.x) > 1e-9), select(1e9, 1.0 / d.y, abs(d.y) > 1e-9), select(1e9, 1.0 / d.z, abs(d.z) > 1e-9));
  var stack: array<u32, 64>;
  var sp = 1u;
  stack[0] = 0u;
  loop {
    if (sp == 0u) { break; }
    sp -= 1u;
    let node = stack[sp];
    if (sceneSlab(node, origin, inv, hit.t) >= SCENE_MISS) { continue; }
    let first = bitcast<u32>(sceneNodes[node * 2u].w);
    let count = bitcast<u32>(sceneNodes[node * 2u + 1u].w);
    if (count > 0u) {
      for (var slot = first; slot < first + count; slot += 1u) {
        let v0 = sceneTris[slot * 3u].xyz;
        let e1 = sceneTris[slot * 3u + 1u].xyz;
        let e2 = sceneTris[slot * 3u + 2u].xyz;
        let p = cross(d, e2);
        let det = dot(e1, p);
        if (abs(det) < 1e-8) { continue; }
        let invDet = 1.0 / det;
        let tv = origin - v0;
        let u = dot(tv, p) * invDet;
        if (u < 0.0 || u > 1.0) { continue; }
        let q = cross(tv, e1);
        let v = dot(d, q) * invDet;
        if (v < 0.0 || u + v > 1.0) { continue; }
        let t = dot(e2, q) * invDet;
        if (t > 1e-5 && t < hit.t && !sceneCutout(slot, u, v)) {
          hit = SceneHit(t, slot, u, v, true);
          if (anyHit) { return hit; }
        }
      }
    } else {
      let left = first;
      let right = first + 1u;
      let dl = sceneSlab(left, origin, inv, hit.t);
      let dr = sceneSlab(right, origin, inv, hit.t);
      if (dl < dr) {
        if (dr < SCENE_MISS && sp < 64u) { stack[sp] = right; sp += 1u; }
        if (dl < SCENE_MISS && sp < 64u) { stack[sp] = left; sp += 1u; }
      } else {
        if (dl < SCENE_MISS && sp < 64u) { stack[sp] = left; sp += 1u; }
        if (dr < SCENE_MISS && sp < 64u) { stack[sp] = right; sp += 1u; }
      }
    }
  }
  return hit;
}

fn sceneVisible(origin: vec3f, dir: vec3f, distance: f32) -> bool {
  return !sceneTrace(origin, dir, max(SCENE_RAY_EPSILON, distance - SCENE_RAY_EPSILON), true).found;
}

fn sceneSurfaceAt(hit: SceneHit, dirIn: vec3f) -> SceneSurface {
  let e1 = sceneTris[hit.slot * 3u + 1u].xyz;
  let e2 = sceneTris[hit.slot * 3u + 2u].xyz;
  let geometric = normalize(cross(e1, e2));
  let d = normalize(dirIn);
  let backface = dot(geometric, d) > 0.0;
  let m = sceneSlotMaterial(hit.slot);
  var albedo = sceneMaterials[m * 4u].xyz;
  if (sceneMaterials[m * 4u].w >= 0.0) { albedo = albedo * sceneAlbedoSample(m, sceneSlotUv(hit.slot, hit.u, hit.v)).rgb; }
  return SceneSurface(albedo, sceneMaterials[m * 4u + 1u].xyz, select(geometric, -geometric, backface), backface);
}

const SCENE_RECT_SAMPLES = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(-0.5, 0.5), vec2f(0.5, 0.5));

fn sceneLightIrradiance(index: u32, point: vec3f, n: vec3f, origin: vec3f) -> f32 {
  let b = index * 6u;
  let l0 = sceneLights[b];
  let l1 = sceneLights[b + 1u];
  let l2 = sceneLights[b + 2u];
  let l3 = sceneLights[b + 3u];
  let l4 = sceneLights[b + 4u];
  let l5 = sceneLights[b + 5u];
  let kind = u32(l0.w);
  let castsShadow = l5.y > 0.5;
  if (kind == 0u) {
    let toLight = -l1.xyz;
    let ndl = dot(n, toLight);
    if (ndl <= 0.0) { return 0.0; }
    if (castsShadow && !sceneVisible(origin, toLight, 1e6)) { return 0.0; }
    return l2.w * ndl;
  }
  let samples = select(1u, 4u, kind == 3u);
  var sum = 0.0;
  for (var s = 0u; s < samples; s += 1u) {
    var offset = vec2f(0.0);
    if (kind == 3u) { offset = SCENE_RECT_SAMPLES[s]; }
    let lp = l0.xyz + l3.xyz * offset.x + l4.xyz * offset.y;
    let delta = lp - point;
    let distance = length(delta);
    if (distance < 1e-5) { continue; }
    let toLight = delta / distance;
    var falloff = 1.0 / max(pow(distance, l5.x), 1e-4);
    if (l1.w > 0.0) {
      let ratio = distance / l1.w;
      if (ratio >= 1.0) { continue; }
      let window = 1.0 - ratio * ratio * ratio * ratio;
      falloff = falloff * window * window;
    }
    if (kind == 2u) {
      let cosAngle = -dot(toLight, l1.xyz);
      let outer = cos(l3.w);
      let inner = cos(l3.w * (1.0 - clamp(l4.w, 0.0, 1.0)));
      if (cosAngle <= outer) { continue; }
      let t = min(1.0, (cosAngle - outer) / max(inner - outer, 1e-4));
      falloff = falloff * t * t * (3.0 - 2.0 * t);
    } else if (kind == 3u) {
      let cosEmit = -dot(toLight, l1.xyz);
      let facing = select(max(0.0, cosEmit), abs(cosEmit), l5.z > 0.5);
      if (facing <= 0.0) { continue; }
      falloff = falloff * facing / f32(samples);
    }
    let ndl = dot(n, toLight);
    if (ndl <= 0.0) { continue; }
    if (castsShadow && !sceneVisible(origin, toLight, distance)) { continue; }
    sum += l2.w * falloff * ndl;
  }
  return sum;
}

// Shadowed direct irradiance at a surface point (linear RGB).
fn sceneDirect(point: vec3f, n: vec3f) -> vec3f {
  let origin = point + n * SCENE_RAY_EPSILON;
  var sum = vec3f(0.0);
  for (var i = 0u; i < sceneParams.lightCount; i += 1u) {
    sum += sceneLights[i * 6u + 2u].xyz * sceneLightIrradiance(i, point, n, origin);
  }
  return sum;
}

fn sceneTangentFrame(n: vec3f) -> mat3x3f {
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.y) < 0.9);
  let t = normalize(cross(up, n));
  let b = cross(n, t);
  return mat3x3f(t, b, n);
}

fn sceneCosineHemisphere(frame: mat3x3f, u1: f32, u2: f32) -> vec3f {
  let radius = sqrt(u1);
  let phi = 2.0 * SCENE_PI * u2;
  return frame * vec3f(radius * cos(phi), radius * sin(phi), sqrt(max(0.0, 1.0 - u1)));
}

fn sceneRadicalInverse(i: u32) -> f32 { return f32(reverseBits(i)) * 2.3283064365386963e-10; }
`;

/** Octahedral decode shared by the DDGI blend kernel (mirrors `octahedralDecode`). */
const OCT_DECODE_WGSL = /* wgsl */ `
fn ddgiSignNotZero(v: f32) -> f32 { return select(-1.0, 1.0, v >= 0.0); }
fn ddgiOctDecode(oct: vec2f) -> vec3f {
  let o = clamp(oct, vec2f(-1.0), vec2f(1.0));
  let z = 1.0 - abs(o.x) - abs(o.y);
  var x = o.x;
  var y = o.y;
  if (z < 0.0) {
    x = (1.0 - abs(o.y)) * ddgiSignNotZero(o.x);
    y = (1.0 - abs(o.x)) * ddgiSignNotZero(o.y);
  }
  let v = vec3f(x, y, z);
  let len = length(v);
  return select(vec3f(0.0, 0.0, 1.0), v / len, len > 1e-12);
}
`;

const DDGI_PARAMS_WGSL = /* wgsl */ `
struct DdgiParams {
  origin: vec4f,   // probe origin xyz, normal bias
  spacing: vec4f,  // probe spacing xyz
  counts: vec4f,   // probe counts xyz, irradiance oct size
  config: vec4f,   // visibility oct size, irradiance atlas height, Chebyshev bias, row stride (texels)
  frame: vec4u,    // rays per probe, first probe (cursor), probes this update, total probes
  sky: vec4f,      // sky radiance rgb, hysteresis
  limits: vec4f,   // visibility max distance, 0, 0, 0
};
`;

/** Packed-atlas sampler over the state buffer, generated from the forward shader's `DDGI_SAMPLE_WGSL`. */
export function ddgiStateSamplerWgsl(sampleWgsl: string): string {
  const body = sampleWgsl
    .replaceAll("a3dDdgi", "a3dDdgiS")
    .replaceAll("atlas: texture_2d<f32>, ", "")
    .replaceAll("a3dDdgiSFetchBilinear(atlas, ", "a3dDdgiSFetchBilinear(")
    .replaceAll("textureLoad(atlas, ", "a3dDdgiStateLoad(");
  return `
fn a3dDdgiStateLoad(p: vec2i, level: i32) -> vec4f {
  let height = i32(ddgi.config.y) + i32(ddgi.counts.y) * (i32(ddgi.config.x) + 2);
  let width = i32(ddgi.config.w);
  let q = clamp(p, vec2i(0), vec2i(width - 1, height - 1));
  return ddgiState[u32(q.y) * u32(ddgi.config.w) + u32(q.x)];
}
${body}`;
}

/** DDGI ray tracing: one invocation per (probe, ray); writes radiance and hit distance (negative = backface). */
export function ddgiTraceWgsl(sampleWgsl: string): string {
  return `${SCENE_TRACE_WGSL}
${DDGI_PARAMS_WGSL}
@group(1) @binding(0) var<uniform> ddgi: DdgiParams;
@group(1) @binding(1) var<storage, read> ddgiState: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> ddgiRays: array<vec4f>;
@group(1) @binding(3) var<storage, read> ddgiDirections: array<vec4f>;
${ddgiStateSamplerWgsl(sampleWgsl)}

fn ddgiProbePosition(probe: u32) -> vec3f {
  let nx = u32(ddgi.counts.x);
  let nz = u32(ddgi.counts.z);
  let plane = nx * nz;
  let iy = probe / plane;
  let rem = probe - iy * plane;
  let iz = rem / nx;
  let ix = rem - iz * nx;
  return ddgi.origin.xyz + vec3f(f32(ix), f32(iy), f32(iz)) * ddgi.spacing.xyz;
}

@compute @workgroup_size(64)
fn ddgiTrace(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let index = id.x + id.y * groups.x * 64u;
  let rays = ddgi.frame.x;
  if (index >= rays * ddgi.frame.z) { return; }
  let slot = index / rays;
  let ray = index - slot * rays;
  let probe = (ddgi.frame.y + slot) % ddgi.frame.w;
  let position = ddgiProbePosition(probe);
  let dir = ddgiDirections[ray].xyz;
  let hit = sceneTrace(position, dir, 1e6, false);
  if (!hit.found) {
    ddgiRays[index] = vec4f(ddgi.sky.rgb, 1e6);
    return;
  }
  let surface = sceneSurfaceAt(hit, dir);
  if (surface.backface) {
    ddgiRays[index] = vec4f(0.0, 0.0, 0.0, -hit.t * 0.2);
    return;
  }
  let point = position + normalize(dir) * hit.t;
  let direct = sceneDirect(point, surface.normal);
  let indirect = a3dDdgiSIrradiance(point, surface.normal, ddgi.origin, ddgi.spacing, ddgi.counts, ddgi.config);
  ddgiRays[index] = vec4f(surface.emission + surface.albedo / SCENE_PI * (direct + indirect.rgb * indirect.a), hit.t);
}
`;
}

/**
 * DDGI probe blend: one workgroup per probe. Blends the cosine-weighted irradiance (stored as sqrt(E)) and the
 * cos^16 distance moments into the state atlas with hysteresis (first update replaces), marks probes inside
 * geometry inactive (more than 25 % backface rays), and accumulates the frame's irradiance change for the
 * convergence metric (fixed point, x64). `ddgiUpdates` holds the update count (low 31 bits) and the inactive flag (bit 31).
 */
export const DDGI_BLEND_WGSL = /* wgsl */ `
${DDGI_PARAMS_WGSL}
${OCT_DECODE_WGSL}
const DDGI_PI = 3.14159265358979;
@group(0) @binding(0) var<uniform> ddgi: DdgiParams;
@group(0) @binding(1) var<storage, read> ddgiRays: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> ddgiState: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> ddgiUpdates: array<u32>;
@group(0) @binding(4) var<storage, read_write> ddgiDelta: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read> ddgiDirections: array<vec4f>;

var<workgroup> backfaces: atomic<u32>;
var<workgroup> firstUpdate: u32;

fn ddgiTile(probe: u32, tile: u32) -> vec2u {
  let nx = u32(ddgi.counts.x);
  let nz = u32(ddgi.counts.z);
  let plane = nx * nz;
  let iy = probe / plane;
  let rem = probe - iy * plane;
  let iz = rem / nx;
  let ix = rem - iz * nx;
  return vec2u((ix + iz * nx) * tile, iy * tile);
}

@compute @workgroup_size(64)
fn ddgiBlend(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) lid: u32) {
  let slot = wg.x;
  let rays = ddgi.frame.x;
  let probe = (ddgi.frame.y + slot) % ddgi.frame.w;
  if (lid == 0u) {
    atomicStore(&backfaces, 0u);
    firstUpdate = select(0u, 1u, (ddgiUpdates[probe] & 0x7fffffffu) == 0u);
  }
  workgroupBarrier();
  for (var r = lid; r < rays; r += 64u) {
    if (ddgiRays[slot * rays + r].w < 0.0) { atomicAdd(&backfaces, 1u); }
  }
  workgroupBarrier();
  let probeActive = select(1.0, 0.0, f32(atomicLoad(&backfaces)) / f32(rays) > 0.25);
  let blend = select(1.0 - ddgi.sky.w, 1.0, firstUpdate == 1u);
  let stride = u32(ddgi.config.w);
  let irrOct = u32(ddgi.counts.w);
  let irrOrigin = ddgiTile(probe, irrOct + 2u);
  var changed = 0.0;
  var magnitude = 0.0;
  for (var t = lid; t < irrOct * irrOct; t += 64u) {
    let x = t % irrOct;
    let y = t / irrOct;
    let d = ddgiOctDecode(((vec2f(f32(x), f32(y)) + vec2f(0.5)) / f32(irrOct)) * 2.0 - vec2f(1.0));
    var w = 0.0;
    var acc = vec3f(0.0);
    for (var r = 0u; r < rays; r += 1u) {
      let c = dot(d, ddgiDirections[r].xyz);
      if (c <= 0.0) { continue; }
      w += c;
      acc += c * ddgiRays[slot * rays + r].rgb;
    }
    let index = (irrOrigin.y + y + 1u) * stride + irrOrigin.x + x + 1u;
    let old = ddgiState[index];
    if (w <= 1e-8) { ddgiState[index] = vec4f(old.xyz, probeActive); continue; }
    let next = sqrt(DDGI_PI * acc / w);
    let value = old.xyz * (1.0 - blend) + next * blend;
    ddgiState[index] = vec4f(value, probeActive);
    let diff = abs(value - old.xyz);
    changed += min(diff.x + diff.y + diff.z, 1024.0);
    magnitude += min(abs(value.x) + abs(value.y) + abs(value.z), 1024.0);
  }
  atomicAdd(&ddgiDelta[0], u32(changed * 64.0));
  atomicAdd(&ddgiDelta[1], u32(magnitude * 64.0));
  let visOct = u32(ddgi.config.x);
  let visOrigin = ddgiTile(probe, visOct + 2u) + vec2u(0u, u32(ddgi.config.y));
  for (var t = lid; t < visOct * visOct; t += 64u) {
    let x = t % visOct;
    let y = t / visOct;
    let d = ddgiOctDecode(((vec2f(f32(x), f32(y)) + vec2f(0.5)) / f32(visOct)) * 2.0 - vec2f(1.0));
    var w = 0.0;
    var a = 0.0;
    var b = 0.0;
    for (var r = 0u; r < rays; r += 1u) {
      let c = dot(d, ddgiDirections[r].xyz);
      if (c <= 0.0) { continue; }
      let c2 = c * c;
      let c4 = c2 * c2;
      let c8 = c4 * c4;
      let weight = c8 * c8;
      let dist = min(abs(ddgiRays[slot * rays + r].w), ddgi.limits.x);
      w += weight;
      a += weight * dist;
      b += weight * dist * dist;
    }
    let index = (visOrigin.y + y + 1u) * stride + visOrigin.x + x + 1u;
    let old = ddgiState[index];
    if (w <= 1e-8) { ddgiState[index] = vec4f(old.xyz, 1.0); continue; }
    let next = vec3f(a / w, b / w, 0.0);
    ddgiState[index] = vec4f(old.xyz * (1.0 - blend) + next * blend, 1.0);
  }
  workgroupBarrier();
  // Low 31 bits: updates so far; bit 31: the probe is inside geometry (inactive).
  if (lid == 0u) { ddgiUpdates[probe] = (((ddgiUpdates[probe] & 0x7fffffffu) + 1u) & 0x7fffffffu) | select(0u, 0x80000000u, probeActive < 0.5); }
}
`;

/** DDGI octahedral gutters: copies each updated tile's border texels (both atlases), as `copyGutter`. */
export const DDGI_GUTTER_WGSL = /* wgsl */ `
${DDGI_PARAMS_WGSL}
@group(0) @binding(0) var<uniform> ddgi: DdgiParams;
@group(0) @binding(1) var<storage, read_write> ddgiState: array<vec4f>;

fn ddgiTileOrigin(probe: u32, tile: u32) -> vec2u {
  let nx = u32(ddgi.counts.x);
  let nz = u32(ddgi.counts.z);
  let plane = nx * nz;
  let iy = probe / plane;
  let rem = probe - iy * plane;
  let iz = rem / nx;
  let ix = rem - iz * nx;
  return vec2u((ix + iz * nx) * tile, iy * tile);
}

fn ddgiCopy(origin: vec2u, s: vec2u, d: vec2u) {
  let stride = u32(ddgi.config.w);
  ddgiState[(origin.y + d.y) * stride + origin.x + d.x] = ddgiState[(origin.y + s.y) * stride + origin.x + s.x];
}

fn ddgiGutter(origin: vec2u, n: u32, lid: u32) {
  let last = n + 1u;
  for (var i = lid + 1u; i <= n; i += 64u) {
    let m = n + 1u - i;
    ddgiCopy(origin, vec2u(m, 1u), vec2u(i, 0u));
    ddgiCopy(origin, vec2u(m, n), vec2u(i, last));
    ddgiCopy(origin, vec2u(1u, m), vec2u(0u, i));
    ddgiCopy(origin, vec2u(n, m), vec2u(last, i));
  }
  if (lid == 0u) {
    ddgiCopy(origin, vec2u(n, n), vec2u(0u, 0u));
    ddgiCopy(origin, vec2u(1u, n), vec2u(last, 0u));
    ddgiCopy(origin, vec2u(n, 1u), vec2u(0u, last));
    ddgiCopy(origin, vec2u(1u, 1u), vec2u(last, last));
  }
}

@compute @workgroup_size(64)
fn ddgiGutters(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) lid: u32) {
  let probe = (ddgi.frame.y + wg.x) % ddgi.frame.w;
  let irrOct = u32(ddgi.counts.w);
  let visOct = u32(ddgi.config.x);
  ddgiGutter(ddgiTileOrigin(probe, irrOct + 2u), irrOct, lid);
  ddgiGutter(ddgiTileOrigin(probe, visOct + 2u) + vec2u(0u, u32(ddgi.config.y)), visOct, lid);
}
`;

const CACHE_PARAMS_WGSL = /* wgsl */ `
struct CacheParams {
  boundsMin: vec4f,  // xyz, resolution
  boundsMax: vec4f,  // xyz, surface cells
  sky: vec4f,        // rgb, gather rays
  relight: vec4f,       // mode (0 direct only, 1 gather, 2 reuse indirect), blend, energy, frame
  sections: vec4u,   // read section, write section, indirect section, cellOf offset (vec4 units in cells)
  receivers: vec4u,  // enabled, pass, most passes averaged so far, texel offset of the irradiance block in the pyramid
};
`;

/**
 * Radiance-cache relight: one invocation per surface cell. Outgoing radiance
 * `L = emission + albedo / π · (E_direct + energy · E_indirect)` where the gather reads the previous pass's cache
 * (ping-pong sections), blended with hysteresis; mirrors `SceneRadianceCache.update`.
 */
export const RADIANCE_CACHE_RELIGHT_WGSL = /* wgsl */ `${SCENE_TRACE_WGSL}
${CACHE_PARAMS_WGSL}
@group(1) @binding(0) var<uniform> cache: CacheParams;
@group(1) @binding(1) var<storage, read> cacheCells: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> cacheRadiance: array<vec4f>;

fn cacheCellOf(voxel: u32) -> i32 {
  let v = cacheCells[cache.sections.w + voxel / 4u];
  let k = voxel % 4u;
  return bitcast<i32>(select(select(select(v.w, v.z, k == 2u), v.y, k == 1u), v.x, k == 0u));
}

fn cacheVoxelAt(point: vec3f) -> i32 {
  let n = i32(cache.boundsMin.w);
  let c = vec3i(floor((point - cache.boundsMin.xyz) / (cache.boundsMax.xyz - cache.boundsMin.xyz) * f32(n)));
  if (any(c < vec3i(0)) || any(c >= vec3i(n))) { return -1; }
  let index = (c.z * n + c.y) * n + c.x;
  if (cacheCellOf(u32(index)) < 0) { return -1; }
  return index;
}

@compute @workgroup_size(64)
fn cacheRelight(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let c = id.x + id.y * groups.x * 64u;
  if (c >= u32(cache.boundsMax.w)) { return; }
  let a = cacheCells[c * 4u];
  let normal = cacheCells[c * 4u + 1u].xyz;
  let albedo = cacheCells[c * 4u + 2u].xyz;
  let emission = cacheCells[c * 4u + 3u].xyz;
  let index = bitcast<u32>(a.w);
  let n3 = u32(cache.boundsMin.w) * u32(cache.boundsMin.w) * u32(cache.boundsMin.w);
  let p = a.xyz + normal * 1e-3;
  let direct = sceneDirect(p, normal);
  let mode = u32(cache.relight.x);
  var indirect = vec3f(0.0);
  let receivers = cache.receivers.x == 1u;
  if (mode == 1u || (receivers && mode == 2u)) {
    let frame = sceneTangentFrame(normal);
    let rot = fract(f32(index) * 0.754877666 + cache.relight.w * 0.569840291);
    let rays = u32(cache.sky.w);
    // Receiver averages run over many passes: one R2 low-discrepancy sequence per cell, continued from pass to pass.
    // (The increments are 32-bit fractions, so the sequence keeps its precision however long it runs.)
    let seed = index * 2654435769u;
    let base = cache.receivers.y * rays;
    var sum = vec3f(0.0);
    for (var i = 0u; i < rays; i += 1u) {
      var u1 = fract((f32(i) + 0.5) / f32(rays) + rot);
      var u2 = fract(f32(i) * 0.618033989 + rot * 1.3);
      if (receivers) {
        u1 = f32((seed + (base + i) * 3242174889u) >> 8u) / 16777216.0;
        u2 = f32((seed * 3u + (base + i) * 2447445414u) >> 8u) / 16777216.0;
      }
      let dir = sceneCosineHemisphere(frame, u1, u2);
      let hit = sceneTrace(p, dir, 1e6, false);
      if (!hit.found) { sum += cache.sky.rgb; continue; }
      let surface = sceneSurfaceAt(hit, dir);
      if (surface.backface) { continue; }
      let point = p + normalize(dir) * hit.t;
      let voxel = cacheVoxelAt(point - normalize(dir) * 1e-3);
      if (voxel >= 0) { sum += cacheRadiance[cache.sections.x * n3 + u32(voxel)].rgb; }
      else { sum += surface.emission + surface.albedo / SCENE_PI * sceneDirect(point, surface.normal); }
    }
    indirect = sum * (SCENE_PI / f32(rays));
    if (receivers) {
      // rgb: running mean of the gathered irradiance; w: passes in it (0 for a new surface cell).
      let received = cacheRadiance[3u * n3 + index];
      let seen = min(received.w, f32(cache.receivers.z));
      cacheRadiance[3u * n3 + index] = vec4f(mix(received.rgb, indirect, 1.0 / (seen + 1.0)), seen + 1.0);
    }
    if (mode == 1u) { cacheRadiance[cache.sections.z * n3 + index] = vec4f(indirect, 1.0); }
  }
  if (mode == 2u) {
    indirect = cacheRadiance[cache.sections.z * n3 + index].rgb;
  }
  let next = emission + albedo / SCENE_PI * (direct + indirect * cache.relight.z);
  let old = cacheRadiance[cache.sections.x * n3 + index].rgb;
  let blend = cache.relight.y;
  cacheRadiance[cache.sections.y * n3 + index] = vec4f(old * (1.0 - blend) + next * blend, 1.0);
}
`;

/** Clear every non-surface voxel in every radiance section (after a rebuild). */
export const RADIANCE_CACHE_CLEAR_WGSL = /* wgsl */ `
${CACHE_PARAMS_WGSL}
@group(0) @binding(0) var<uniform> cache: CacheParams;
@group(0) @binding(1) var<storage, read> cacheCells: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> cacheRadiance: array<vec4f>;

fn cacheCellOf(voxel: u32) -> i32 {
  let v = cacheCells[cache.sections.w + voxel / 4u];
  let k = voxel % 4u;
  return bitcast<i32>(select(select(select(v.w, v.z, k == 2u), v.y, k == 1u), v.x, k == 0u));
}

@compute @workgroup_size(64)
fn cacheClear(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let v = id.x + id.y * groups.x * 64u;
  let n = u32(cache.boundsMin.w);
  let n3 = n * n * n;
  if (v >= n3) { return; }
  if (cacheCellOf(v) >= 0) { return; }
  cacheRadiance[v] = vec4f(0.0);
  cacheRadiance[n3 + v] = vec4f(0.0);
  cacheRadiance[2u * n3 + v] = vec4f(0.0);
  if (cache.receivers.x == 1u) { cacheRadiance[3u * n3 + v] = vec4f(0.0); }
}
`;

/** Base level of the voxel pyramid: surface cells carry (radiance, 1), others 0 (premultiplied, as `setVoxels`). */
export const RADIANCE_CACHE_PUBLISH_WGSL = /* wgsl */ `
${CACHE_PARAMS_WGSL}
@group(0) @binding(0) var<uniform> cache: CacheParams;
@group(0) @binding(1) var<storage, read> cacheCells: array<vec4f>;
@group(0) @binding(2) var<storage, read> cacheRadiance: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> pyramid: array<vec4f>;

fn cacheCellOf(voxel: u32) -> i32 {
  let v = cacheCells[cache.sections.w + voxel / 4u];
  let k = voxel % 4u;
  return bitcast<i32>(select(select(select(v.w, v.z, k == 2u), v.y, k == 1u), v.x, k == 0u));
}

@compute @workgroup_size(64)
fn cachePublish(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let v = id.x + id.y * groups.x * 64u;
  let n = u32(cache.boundsMin.w);
  let n3 = n * n * n;
  if (v >= n3) { return; }
  let cell = cacheCellOf(v);
  if (cache.receivers.x == 1u) {
    let received = cacheRadiance[3u * n3 + v];
    var code = 0.0;
    if (cell >= 0 && received.w > 0.0) {
      // As packCellNormal: an octahedral normal in one exact float.
      let normal = cacheCells[u32(cell) * 4u + 1u].xyz;
      var e = normal.xy / max(abs(normal.x) + abs(normal.y) + abs(normal.z), 1e-6);
      if (normal.z < 0.0) { e = (vec2f(1.0) - abs(e.yx)) * select(vec2f(-1.0), vec2f(1.0), e >= vec2f(0.0)); }
      let q = round((e * 0.5 + vec2f(0.5)) * 255.0);
      code = 1.0 + q.x * 256.0 + q.y;
    }
    pyramid[cache.receivers.w + v] = vec4f(received.rgb, code);
  }
  if (cell < 0) { pyramid[v] = vec4f(0.0); return; }
  pyramid[v] = vec4f(cacheRadiance[cache.sections.y * n3 + v].rgb, 1.0);
}
`;

/** One voxel pyramid level: the average of the 8 children (power-of-two volumes), as `filterRegion`. */
export const VOXEL_MIP_WGSL = /* wgsl */ `
struct MipParams { src: vec4u, dst: vec4u };  // dims xyz + texel offset
@group(0) @binding(0) var<uniform> mip: MipParams;
@group(0) @binding(1) var<storage, read_write> pyramid: array<vec4f>;

@compute @workgroup_size(64)
fn voxelMip(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 64u;
  let d = mip.dst.xyz;
  if (i >= d.x * d.y * d.z) { return; }
  let x = i % d.x;
  let y = (i / d.x) % d.y;
  let z = i / (d.x * d.y);
  let s = mip.src.xyz;
  var sum = vec4f(0.0);
  var cells = 0.0;
  for (var k = 0u; k < 8u; k += 1u) {
    let c = vec3u(x * 2u + (k & 1u), y * 2u + ((k >> 1u) & 1u), z * 2u + ((k >> 2u) & 1u));
    if (any(c >= s)) { continue; }
    sum += pyramid[mip.src.w + (c.z * s.y + c.y) * s.x + c.x];
    cells += 1.0;
  }
  pyramid[mip.dst.w + i] = sum / max(cells, 1.0);
}
`;

/**
 * Progressive lightmap gather: one invocation per surface texel; each pass traces the texel's interleaved subset
 * `i = pass + passes · k` of an N-sample stratified cosine set (so every pass is unbiased and all passes together
 * equal the CPU bake's N-sample estimate), adding radiance sums and sample counts.
 */
export const LIGHTMAP_GATHER_WGSL = /* wgsl */ `${SCENE_TRACE_WGSL}
struct BakeParams {
  sky: vec4f,   // sky rgb, max distance
  info: vec4u,  // first texel, texel count, samples per pass, pass index
  totals: vec4u // total samples N, passes, 0, 0
};
@group(1) @binding(0) var<uniform> bake: BakeParams;
@group(1) @binding(1) var<storage, read> bakeTexels: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> bakeAccum: array<vec4f>;

@compute @workgroup_size(64)
fn lightmapGather(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let local = id.x + id.y * groups.x * 64u;
  if (local >= bake.info.y) { return; }
  let k = bake.info.x + local;
  let position = bakeTexels[k * 2u].xyz;
  let n = normalize(bakeTexels[k * 2u + 1u].xyz);
  let frame = sceneTangentFrame(n);
  let origin = position + n * 2e-3;
  let rotation = fract(f32(k + 1u) * 0.6180339887);
  let total = bake.totals.x;
  var sum = vec3f(0.0);
  var traced = 0u;
  for (var s = 0u; s < bake.info.z; s += 1u) {
    let i = bake.info.w + bake.totals.y * s;
    if (i >= total) { break; }
    traced += 1u;
    let u1 = fract((f32(i) + 0.5) / f32(total) + rotation);
    let u2 = fract(sceneRadicalInverse(i) + rotation * 0.7548776662);
    let dir = sceneCosineHemisphere(frame, u1, u2);
    let hit = sceneTrace(origin, dir, bake.sky.w, false);
    if (!hit.found) { sum += bake.sky.rgb; continue; }
    let surface = sceneSurfaceAt(hit, dir);
    if (surface.backface) { continue; }
    let point = origin + normalize(dir) * hit.t;
    sum += surface.emission + surface.albedo / SCENE_PI * sceneDirect(point, surface.normal);
  }
  let previous = bakeAccum[k];
  bakeAccum[k] = vec4f(previous.rgb + sum, previous.w + f32(traced));
}
`;
