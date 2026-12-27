import { SSR_ENV_WGSL } from "./ssrEnvironment";
/**
 * W3 — WGSL screen-space reflections for the native WebGPU post chain.
 *
 * A port of the v2 S3 stage (`ssr.glsl.ts`): same half-res trace and
 * full-res additive composite, same march, refinement, thickness test and
 * confidence terms (Schlick fresnel F0 0.04, screen-edge fade, refined
 * march-distance fade, camera-facing fade, roughness gate). Differences:
 *
 *   - depth: WebGPU has no S1 linear-depth target here, so the trace reads
 *     the forward target's sampleable depth attachment directly and
 *     linearises it through the frame's inverse projection. `depthZeroToOne`
 *     selects the clip mapping of the raster (native zero-to-one reversed
 *     frames write clip z, minus-one-to-one frames write (z + 1) / 2);
 *     pixels at `clearDepth` are background (sky) and read as `far`;
 *   - curved receivers: the same footprint filter, hit fade and alpha + 2 mark (see `ssr.glsl.ts`);
 *   - texture space: WebGPU texture v grows downward, so uv <-> NDC flips y;
 *   - history reads use the same view’s resolved HDR color and jittered linear depth.
 *
 * `SSR_TRACE_MSAA_WGSL` is the same trace over a 4x depth attachment
 * (`texture_depth_multisampled_2d`, sample 0): WebGPU cannot resolve depth,
 * so an MSAA forward target keeps its attachment and the trace reads it.
 *
 * Binding convention of `runWebGPUFullscreenPass`: 0 uniform block,
 * 1 filtering sampler, 2.. textures. Every binding is referenced (the auto
 * layout strips unreferenced bindings and invalidates the bind group).
 */

/** Byte size of `SsrTraceUniforms` (four mat4, 16 scalars, 48 triples of vec4). */
export const SSR_TRACE_UNIFORM_BYTES = 2624;

function traceShader(guided: boolean, history = false, env = false): string {
  const miss = env ? `let axis = normalize((u_ssr.inverseView * vec4f(reflect(v, n), 0.0)).xyz);
    return vec4f(envMiss(axis, roughness, pixel) * fresnel, roughnessGate);` : "return vec4<f32>(0.0);";
  return /* wgsl */ `
struct SsrTraceUniforms {
  projection: mat4x4<f32>,
  inverseProjection: mat4x4<f32>,
  size: vec2<f32>,
  far: f32,
  maxDistance: f32,
  thickness: f32,
  roughness: f32,
  steps: f32,
  ortho: f32,
  depthZeroToOne: f32,
  clearDepth: f32,
  historyJitter: vec2f,
  falloff: f32,
  fresnelEnabled: f32,
  receiverCount: f32,
  stochastic: f32,
  inverseView: mat4x4f,
  receivers: array<vec4f, 144>,
  viewToPrevClip: mat4x4f,
};

@group(0) @binding(0) var<uniform> u_ssr: SsrTraceUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depth: texture_depth_2d;
${guided ? `@group(0) @binding(4) var u_ssrNormalDepth: texture_2d<f32>;
@group(0) @binding(5) var u_ssrSpecular: texture_2d<f32>;` : ""}

${history ? `@group(0) @binding(${guided ? 6 : 4}) var u_history: texture_2d<f32>;
@group(0) @binding(${guided ? 7 : 5}) var u_historyDepth: texture_2d<f32>;` : ""}

${env ? `@group(0) @binding(${4 + (guided ? 2 : 0) + (history ? 2 : 0)}) var u_ssrEnv: texture_2d<f32>;
${SSR_ENV_WGSL}` : ""}
fn ssrNdc(uv: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
}

fn linearDepthAt(uv: vec2<f32>) -> f32 {
  let size = vec2<i32>(textureDimensions(u_depth));
  let p = clamp(vec2<i32>(uv * vec2<f32>(size)), vec2<i32>(0), size - vec2<i32>(1));
  let d = textureLoad(u_depth, p, 0);
  if (d == u_ssr.clearDepth) { return u_ssr.far; }
  let clipZ = select(d * 2.0 - 1.0, d, u_ssr.depthZeroToOne > 0.5);
  let v = u_ssr.inverseProjection * vec4<f32>(ssrNdc(uv), clipZ, 1.0);
  if (v.w == 0.0) { return u_ssr.far; }
  return -v.z / v.w;
}

fn viewPosition(uv: vec2<f32>, z: f32) -> vec3<f32> {
  let ndc = ssrNdc(uv);
  let m = u_ssr.projection;
  if (u_ssr.ortho > 0.5) {
    return vec3<f32>((ndc.x - m[3][0]) / m[0][0], (ndc.y - m[3][1]) / m[1][1], -z);
  }
  return vec3<f32>((ndc.x + m[2][0]) * z / m[0][0], (ndc.y + m[2][1]) * z / m[1][1], -z);
}

fn projectToUv(viewPos: vec3<f32>) -> vec2<f32> {
  let clip = u_ssr.projection * vec4<f32>(viewPos, 1.0);
  if (clip.w == 0.0) { return vec2<f32>(-1.0); }
  let ndc = clip.xy / clip.w;
  return vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
}

// Pixels between the wide depth samples that measure how a receiver bends. Meshes are flat inside a triangle, so adjacent
// pixels alone cannot tell a curved surface from a plane.
const BEND_REACH = 6.0;

// Depth BEND_REACH pixels to the +x, -x, +y and -y side.
fn wideDepth(uv: vec2f) -> vec4f {
  let offset = BEND_REACH / u_ssr.size;
  return vec4f(linearDepthAt(uv + vec2f(offset.x, 0.0)), linearDepthAt(uv - vec2f(offset.x, 0.0)),
    linearDepthAt(uv + vec2f(0.0, offset.y)), linearDepthAt(uv - vec2f(0.0, offset.y)));
}

// How far the wide depths leave the plane through this pixel, along x and y, from 0 (planar) to 1. Inverse depth is linear
// across a plane in perspective. The threshold is at least 28 steps of a 24-bit depth buffer, because extending the
// adjacent pixel's slope to BEND_REACH magnifies its rounding. The smaller side counts, so an object standing on a flat
// floor does not make the floor around it read as curved.
fn receiverBend(wide: vec4f, z: f32, near: vec2f, side: vec2f) -> vec2f {
  let ortho = u_ssr.ortho > 0.5;
  let here = select(1.0 / z, z, ortho);
  let line = select(1.0 / wide, wide, ortho) - vec4f(here);
  let slope = (select(1.0 / near, near, ortho) - vec2f(here)) * side * BEND_REACH;
  let off = abs(line - vec4f(slope.x, -slope.x, slope.y, -slope.y));
  let depthStep = 0.0000034 / max(abs(select(u_ssr.projection[3][2], u_ssr.projection[2][2], ortho)), 0.000001);
  return smoothstep(vec2f(1.0), vec2f(2.0), vec2f(min(off.x, off.y), min(off.z, off.w)) / depthStep);
}

${guided ? `// Change of the guide normal to the neighbouring pixel. A neighbour turned more than about 25 degrees is another surface.
fn guideTurn(at: vec2i, shaded: vec3f) -> vec3f {
  let beside = textureLoad(u_ssrNormalDepth, clamp(at, vec2i(0), vec2i(textureDimensions(u_ssrNormalDepth)) - vec2i(1)), 0).xyz;
  let size = length(beside);
  if (size < 0.99 || dot(beside, shaded) < 0.9 * size) { return vec3f(0.0); }
  return beside / size - shaded;
}

` : ""}// Pixel under the end of the mirror ray that leaves q (view space) and travels reach metres.
fn mirrorPixel(q: vec3f, v: vec3f, n: vec3f, reach: f32) -> vec2f {
  let end = q + reflect(v, n) * reach;
  return projectToUv(vec3f(end.xy, min(end.z, -0.01))) * u_ssr.size;
}

// Source pixels that this pixel covers after reach metres, along x (.xy) and y (.zw), beyond what a plane covers.
fn mirrorSpread(q: vec3f, v: vec3f, n: vec3f, turnX: vec3f, turnY: vec3f, reach: f32) -> vec4f {
  let landing = mirrorPixel(q, v, n, reach);
  return vec4f(mirrorPixel(q, v, normalize(n + turnX), reach) - landing, mirrorPixel(q, v, normalize(n + turnY), reach) - landing);
}

// 0 while a pixel covers about one source pixel, 1 once it covers several.
fn squeeze(spread: vec4f) -> f32 {
  return smoothstep(0.5, 1.5, max(length(spread.xy), length(spread.zw)));
}

${guided ? `// Whether the surface itself bends here, not just its shading: a normal-mapped floor keeps the sharp composite.
fn bends(uv: vec2f, z: f32, near: vec2f, side: vec2f) -> bool {
  let bent = receiverBend(wideDepth(uv), z, near, side);
  return max(bent.x, bent.y) > 0.0;
}

` : ""}// Not a reflection receiver (sky, depth cliff, matte or unguided pixel): the composite filter skips it. A receiver
// whose ray missed returns vec4(0).
const NOT_RECEIVER = vec4f(-1.0, 0.0, 0.0, 0.0);

@fragment
fn fs_ssr_trace(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
  // The full-res pixel under this half-res texel, and its +x / +y neighbours, at exact pixel centres: the GLSL
  // gl_FragCoord / halfSize lands on a pixel boundary, and the nearest-pixel lookup then picks either side by
  // rounding, which flips the reconstructed normal on whole rows (the trace dropped those rows: horizontal stripes).
  let pixel = select(min(floor(fragCoord.xy * 2.0), u_ssr.size - vec2f(1.0)), floor(fragCoord.xy), ${guided ? "true" : "u_ssr.receiverCount >= 0.0"});
  let uv = (pixel + vec2<f32>(0.5)) / u_ssr.size;
  let z = linearDepthAt(uv);
  if (z <= 0.0 || z >= u_ssr.far * 0.999) { return NOT_RECEIVER; }
  let p = viewPosition(uv, z);
  if (u_ssr.receiverCount >= 0.0) {
    let world = (u_ssr.inverseView * vec4f(p, 1.0)).xyz;
    var selected = false;
    for (var i = 0; i < i32(u_ssr.receiverCount); i++) {
      let receiver = u_ssr.receivers[3 * i];
      let extent = u_ssr.receivers[3 * i + 1];
      let axisV = u_ssr.receivers[3 * i + 2].xyz;
      let delta = world - receiver.xyz;
      let planeN = normalize(cross(extent.yzw, axisV));
      let coord = vec2f(dot(delta, extent.yzw), dot(delta, axisV)) / vec2f(receiver.w, extent.x);
      let triangular = u_ssr.receivers[3 * i + 2].w > 0.5;
      let within = (!triangular && max(abs(coord.x), abs(coord.y)) <= 1.0)
        || (triangular && min(coord.x, coord.y) >= 0.0 && coord.x + coord.y <= 2.0);
      selected = selected || (within && abs(dot(delta, planeN)) <= max(0.001, z * 0.0005));
    }
    if (!selected) { return NOT_RECEIVER; }
  }
  let uvxPos = (pixel + vec2<f32>(1.5, 0.5)) / u_ssr.size;
  let uvxNeg = (pixel + vec2<f32>(-0.5, 0.5)) / u_ssr.size;
  let uvyPos = (pixel + vec2<f32>(0.5, 1.5)) / u_ssr.size;
  let uvyNeg = (pixel + vec2<f32>(0.5, -0.5)) / u_ssr.size;
  let zxPos = linearDepthAt(uvxPos);
  let zxNeg = linearDepthAt(uvxNeg);
  let zyPos = linearDepthAt(uvyPos);
  let zyNeg = linearDepthAt(uvyNeg);
  // The side of each axis (+1 or -1) whose depth is closer, and that depth.
  let side = select(vec2f(-1.0), vec2f(1.0), abs(vec2f(zxPos, zyPos) - z) <= abs(vec2f(zxNeg, zyNeg) - z));
  let near = select(vec2f(zxNeg, zyNeg), vec2f(zxPos, zyPos), side > vec2f(0.0));
  let dx = select(p - viewPosition(uvxNeg, zxNeg), viewPosition(uvxPos, zxPos) - p, side.x > 0.0);
  let dy = select(p - viewPosition(uvyNeg, zyNeg), viewPosition(uvyPos, zyPos) - p, side.y > 0.0);
  // Guard true silhouette depth discontinuities via second-difference planarity scaled by perspective depth
  // (z^2 * pixelAngle), so low chase-camera grazing roads (16-60 m) reflect cleanly to the horizon while
  // pillars, cars and thin trusses still reject cleanly.
  let pixelAngle = 2.0 / max(u_ssr.size.y * abs(u_ssr.projection[1][1]), 1.0);
  let perspectiveScale = select(z * z * pixelAngle, 0.0, u_ssr.ortho > 0.5);
  let ddx = abs((zxPos - z) - (z - zxNeg));
  let ddy = abs((zyPos - z) - (z - zyNeg));
  let stepX = min(abs(zxPos - z), abs(z - zxNeg));
  let stepY = min(abs(zyPos - z), abs(z - zyNeg));
  let planarTol = max(0.055, z * 0.018 + perspectiveScale * 0.85);
  let stepTol = max(0.28, z * 0.075 + perspectiveScale * 1.35);
  if (ddx > planarTol || ddy > planarTol || stepX > stepTol || stepY > stepTol) { return NOT_RECEIVER; }
  ${guided ? `let surface = textureLoad(u_ssrNormalDepth, vec2i(pixel), 0);
  let specular = textureLoad(u_ssrSpecular, vec2i(pixel), 0);
  let normalLength = length(surface.xyz);
  let guideGap = abs(surface.w - z) - max(z * 0.002, 0.001);
  if (normalLength < 0.99 || guideGap > stepX + stepY) { return NOT_RECEIVER; }
  let shaded = surface.xyz / normalLength;
  var turnX = guideTurn(vec2i(pixel) + vec2i(i32(side.x), 0), shaded);
  var turnY = guideTurn(vec2i(pixel) + vec2i(0, i32(side.y)), shaded);
  // The guide holds the pixel centre and a 4x depth attachment its first sample, so on a steep curved surface the two
  // differ by up to a pixel of its slope. A plane keeps the fixed tolerance.
  if (guideGap > 0.0) {
    if (length(turnX) + length(turnY) < 0.001 || !bends(uv, z, near, side)) { return NOT_RECEIVER; }
  }
  var n = shaded;
  let metallic = clamp(normalLength - 1.0, 0.0, 1.0);
  let f0 = specular.rgb;
  if (max(f0.r, max(f0.g, f0.b)) <= 0.0) { return NOT_RECEIVER; }
  let roughness = clamp(specular.a, 0.0, 1.0);` : `var n = normalize(cross(dx, dy));
  // Without guides the normal comes from depth, one per triangle, so its turn is measured across the wide samples.
  let wide = wideDepth(uv);
  let bent = receiverBend(wide, z, near, side);
  let offset = BEND_REACH / u_ssr.size;
  let wxPos = viewPosition(uv + vec2f(offset.x, 0.0), wide.x) - p;
  let wxNeg = p - viewPosition(uv - vec2f(offset.x, 0.0), wide.y);
  let wyPos = viewPosition(uv + vec2f(0.0, offset.y), wide.z) - p;
  let wyNeg = p - viewPosition(uv - vec2f(0.0, offset.y), wide.w);
  let alongX = select(dx, wxPos + wxNeg, bent.x > 0.0);
  let alongY = select(dy, wyPos + wyNeg, bent.y > 0.0);
  // Both sides must belong to this surface: similar in length and not folded by more than about 45 degrees.
  let reachX = vec2f(length(wxPos), length(wxNeg));
  let reachY = vec2f(length(wyPos), length(wyNeg));
  let whole = dot(wxPos, wxNeg) > 0.7 * reachX.x * reachX.y && dot(wyPos, wyNeg) > 0.7 * reachY.x * reachY.y
    && min(reachX.x, reachX.y) > 0.6 * max(reachX.x, reachX.y) && min(reachY.x, reachY.y) > 0.6 * max(reachY.x, reachY.y);
  let curved = select(0.0, 1.0, whole);
  let pixels = curved * select(2.0, 1.0, u_ssr.receiverCount >= 0.0) / BEND_REACH;
  var turnX = (normalize(cross(wxPos, alongY)) - normalize(cross(wxNeg, alongY))) * bent.x * pixels;
  var turnY = (normalize(cross(alongX, wyPos)) - normalize(cross(alongX, wyNeg))) * bent.y * pixels;
  let f0 = vec3f(0.04);
  let roughness = u_ssr.roughness;
  let metallic = 0.0;`}
  let v = select(normalize(p), vec3<f32>(0.0, 0.0, -1.0), u_ssr.ortho > 0.5);
  if (dot(n, v) > 0.0) { n = -n; turnX = -turnX; turnY = -turnY; }
  var r = normalize(reflect(v, n));
  if (u_ssr.stochastic > 0.5 && roughness > 0.0) {
    let xi = fract(sin(vec2f(dot(pixel, vec2f(12.9898, 78.233)), dot(pixel, vec2f(39.346, 11.135)))) * 43758.5453);
    let phi = 6.2831853 * xi.x;
    let slope = roughness * roughness * sqrt(xi.y / max(1.0 - xi.y, 0.00001));
    let tangent = normalize(cross(select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(n.z) < 0.99), n));
    let micro = normalize(n + slope * (cos(phi) * tangent + sin(phi) * cross(n, tangent)));
    r = reflect(v, micro);
  }

  let roughnessGate = (1.0 - smoothstep(0.35, 0.5, roughness)) * mix(1.0, 0.38, clamp(roughness * 2.0, 0.0, 1.0));
  let facing = 1.0 - smoothstep(0.0, 0.6, r.z);
  let cosTheta = clamp(dot(-v, n), 0.0, 1.0);
  let fresnel = select(vec3f(1.0), mix(f0, vec3f(1.0), pow(1.0 - cosTheta, 5.0)), u_ssr.fresnelEnabled > 0.5);
  ${env ? `if (roughnessGate > 0.0 && facing <= 0.0) { ${miss} }` : ""}
  if (roughnessGate <= 0.0 || facing <= 0.0) { return NOT_RECEIVER; }

  let steps = i32(u_ssr.steps);
  let stepLength = u_ssr.maxDistance / f32(steps);
  let jitter = fract(52.9829189 * fract(dot(floor(fragCoord.xy), vec2<f32>(0.06711056, 0.00583715)))) * 0.85;
  var prev = p;
  var hitPos = p;
  var hitUv = vec2<f32>(-1.0);
  var travelled = 0.0;
  var behindHit = 0.0;
  var prevBehind = false;
  for (var i = 1; i <= steps; i = i + 1) {
    let marchDist = stepLength * max(0.12, f32(i) - jitter);
    let q = p + r * marchDist;
    let quv = projectToUv(q);
    if (quv.x < 0.0 || quv.x > 1.0 || quv.y < 0.0 || quv.y > 1.0) { break; }
    let sceneZ = linearDepthAt(quv);
    if (sceneZ >= u_ssr.far * 0.995) {
      prevBehind = false;
      prev = q;
      continue;
    }
    let rayZ = -q.z;
    let behind = rayZ > sceneZ;
    if (behind && !prevBehind) {
      var a = prev;
      var b = q;
      for (var j = 0; j < 6; j = j + 1) {
        let mid = 0.5 * (a + b);
        let muv = projectToUv(mid);
        if (-mid.z > linearDepthAt(muv)) { b = mid; } else { a = mid; }
      }
      let buv = projectToUv(b);
      let hitSceneZ = linearDepthAt(buv);
      if (hitSceneZ < u_ssr.far * 0.995 && -b.z - hitSceneZ < u_ssr.thickness) {
        hitPos = b;
        hitUv = buv;
        behindHit = (-b.z - hitSceneZ) / u_ssr.thickness;
        travelled = clamp(length(b - p) / u_ssr.maxDistance, 0.0, 1.0);
        break;
      }
    }
    prevBehind = behind;
    prev = q;
  }
  ${env ? "" : `// A missed ray on a curved receiver is marked too: its neighbours' hits then fade into it.
  if (hitUv.x < 0.0 && squeeze(mirrorSpread(p, v, n, turnX, turnY, 1.0)) > 0.5${guided ? " && bends(uv, z, near, side)" : ""}) { return vec4f(0.0, 0.0, 0.0, 2.0); }
  `}if (hitUv.x < 0.0) { ${miss} }

  let edge = abs(hitUv * 2.0 - 1.0);
  let edgeFade = 1.0 - smoothstep(0.82, 0.99, max(edge.x, edge.y));
  var distanceFade = 1.0;
  if (u_ssr.falloff > 0.0) { distanceFade = pow((1.0 - travelled) * (1.0 - travelled * 0.65), u_ssr.falloff); }
  let confidence = clamp(edgeFade * distanceFade * facing * roughnessGate, 0.0, 0.85);
  var current = textureSampleLevel(u_color, u_sampler, hitUv, 0.0).rgb;
  ${history ? `let prevClip = u_ssr.viewToPrevClip * vec4f(hitPos, 1.0);
  if (prevClip.w > 0.0) {
    let sourceUv = prevClip.xy / prevClip.w * vec2f(0.5, -0.5) + vec2f(0.5);
    let depthUv = sourceUv + u_ssr.historyJitter;
    if (all(min(sourceUv, depthUv) >= vec2f(0.0)) && all(max(sourceUv, depthUv) < vec2f(1.0))) {
      let prevZ = textureLoad(u_historyDepth, vec2i(depthUv * vec2f(textureDimensions(u_historyDepth))), 0).r;
      if (prevZ > 0.0 && abs(prevZ - prevClip.w) <= max(0.001, 0.01 * prevClip.w)) {
        let prior = textureSampleLevel(u_history, u_sampler, sourceUv, 0.0).rgb;
        if (length(prior - current) <= 0.15 + length(current) * 0.35) { current = prior; }
      }
    }
  }` : ""}
  // Reconstruct the first two box-filtered mip levels at the hit. Scratch
  // HDR attachments have one physical level, so never sample an absent LOD.
  let lod = clamp(log2(1.0 + roughness * roughness * mix(18.0, 14.0, metallic)), 0.0, 2.0);
  let texel = vec2f(1.0) / u_ssr.size;
  let center = (floor(hitUv * u_ssr.size) + vec2f(0.5)) * texel;
  let halfTexel = 0.5 * texel;
  let mip1 = (textureSampleLevel(u_color, u_sampler, center + halfTexel, 0.0).rgb
             + textureSampleLevel(u_color, u_sampler, center - halfTexel, 0.0).rgb
             + textureSampleLevel(u_color, u_sampler, center + vec2f(halfTexel.x, -halfTexel.y), 0.0).rgb
             + textureSampleLevel(u_color, u_sampler, center + vec2f(-halfTexel.x, halfTexel.y), 0.0).rgb) * 0.25;
  let mip2 = (textureSampleLevel(u_color, u_sampler, hitUv + texel, 0.0).rgb
             + textureSampleLevel(u_color, u_sampler, hitUv - texel, 0.0).rgb
             + textureSampleLevel(u_color, u_sampler, hitUv + vec2f(texel.x, -texel.y), 0.0).rgb
             + textureSampleLevel(u_color, u_sampler, hitUv + vec2f(-texel.x, texel.y), 0.0).rgb) * 0.25;
  var rawRadiance = mix(mix(current, mip1, min(lod, 1.0)), mip2, max(lod - 1.0, 0.0));
  var spread = mirrorSpread(p, v, n, turnX, turnY, length(hitPos - p));
  let squeezed = squeeze(spread);
  if (squeezed > 0.0) {
    // Average the footprint, up to 96 pixels wide: beyond that 16 samples are too sparse to stand for it.
    spread *= min(1.0, 96.0 / max(length(spread.xy), length(spread.zw)));
    var sum = vec3f(0.0);
    for (var i = 0; i < 16; i++) {
      let at = (vec2f(f32(i & 3), f32(i >> 2u)) - vec2f(1.5)) * 0.25;
      sum += textureSampleLevel(u_color, u_sampler, hitUv + (spread.xy * at.x + spread.zw * at.y) * texel, 0.0).rgb;
    }
    rawRadiance = mix(rawRadiance, sum / 16.0, squeezed);
  }
  // Neighbouring rays off a curved surface pass on either side of the thickness limit: fade there instead of switching off.
  let hitFade = 1.0 - squeezed * smoothstep(0.5, 1.0, behindHit);
  let peak = max(max(rawRadiance.r, rawRadiance.g), rawRadiance.b);
  let radiance = rawRadiance / (1.0 + max(0.0, peak - 0.85) * 0.55);
  return vec4<f32>(radiance * fresnel, confidence * hitFade + select(0.0, 2.0, squeezed > 0.5${guided ? " && bends(uv, z, near, side)" : ""}));
}
`;
}

export const SSR_TRACE_WGSL = traceShader(false);
export const SSR_GUIDED_TRACE_WGSL = traceShader(true);

export const SSR_COMPOSITE_WGSL = /* wgsl */ `
struct SsrCompositeUniforms {
  intensity: f32,
  masked: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var<uniform> u_composite: SsrCompositeUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_reflection: texture_2d<f32>;

@fragment
fn fs_ssr_composite(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(fragCoord.xy);
  let src = textureLoad(u_color, pixel, 0);
  // Every binding stays referenced (the auto layout strips unreferenced ones and the bind group would not match).
  _ = u_sampler;
  if (u_composite.masked > 0.5) {
    let reflection = textureLoad(u_reflection, pixel, 0);
    // A curved receiver (alpha + 2) takes the 3x3 filter below, so single hits and misses blend. Everything else stays sharp.
    if (reflection.a < 1.5) { return vec4f(src.rgb + max(reflection.rgb, vec3f(0.0)) * reflection.a * u_composite.intensity, src.a); }
  }
  // 6.0: 3x3 tent over the half-res trace around this pixel, receivers only (.r >= 0). The spatial denoise of the
  // per-pixel march offset (it drew diagonal hatching on flat courts unfiltered) and the upsample; a pixel the trace did
  // not treat as a receiver keeps its forward colour, so nothing bleeds off the reflective surface.
  let traceSize = vec2<i32>(textureDimensions(u_reflection));
  let halfPos = (vec2f(pixel) + 0.5) * vec2f(traceSize) / vec2f(textureDimensions(u_color));
  let c = clamp(vec2<i32>(floor(halfPos)), vec2<i32>(0), traceSize - 1);
  if (textureLoad(u_reflection, c, 0).r < 0.0) { return src; }
  var sum = vec3f(0.0);
  var total = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let t = textureLoad(u_reflection, clamp(c + vec2<i32>(x, y), vec2<i32>(0), traceSize - 1), 0);
      let w = select(1.0, 2.0, x == 0) * select(1.0, 2.0, y == 0) * step(0.0, t.r);
      sum += t.rgb * select(t.a, t.a - 2.0, t.a > 1.5) * w;
      total += w;
    }
  }
  return vec4f(src.rgb + sum / max(total, 1e-4) * u_composite.intensity, src.a);
}
`;

/** The trace over a multisampled depth attachment (sample 0; `textureLoad` takes the sample index where the mip was). */
export const SSR_TRACE_MSAA_WGSL = SSR_TRACE_WGSL.replace("var u_depth: texture_depth_2d;", "var u_depth: texture_depth_multisampled_2d;");

export const SSR_GUIDED_TRACE_MSAA_WGSL = SSR_GUIDED_TRACE_WGSL.replace("var u_depth: texture_depth_2d;", "var u_depth: texture_depth_multisampled_2d;");

/** Only valid history variants declare the two extra resources. */
const historyTraces = [false, true].map(guided => {
  const single = traceShader(guided, true);
  return [single, single.replace("var u_depth: texture_depth_2d;", "var u_depth: texture_depth_multisampled_2d;")] as const;
});
export function ssrHistoryTrace(guided: boolean, multisampled: boolean): string {
  return historyTraces[Number(guided)]![multisampled ? 1 : 0];
}

const environmentTraces = new Map<number, string>();
export function ssrEnvironmentTrace(guided: boolean, multisampled: boolean, history: boolean): string {
  const key = Number(guided) + 2 * Number(multisampled) + 4 * Number(history);
  const cached = environmentTraces.get(key);
  if (cached) return cached;
  const source = traceShader(guided, history, true);
  const result = multisampled ? source.replace("var u_depth: texture_depth_2d;", "var u_depth: texture_depth_multisampled_2d;") : source;
  environmentTraces.set(key, result);
  return result;
}
