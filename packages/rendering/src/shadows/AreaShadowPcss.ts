/**
 * Percentage-closer soft shadows for area lights (rect / softbox / `lights.area` disc, sphere and tube) cast through
 * the PRD-02 local shadow atlas, plus the two-tile selection of two-sided panels.
 *
 * A rect light renders a spot-style perspective tile from its centre along its normal
 * (`Prd02ShadowBridge.RECT_SHADOW_HALF_ANGLE`). The receiver then runs real PCSS against that tile:
 * 1. Blocker search: the emitter, seen from the receiver and projected onto the tile's near plane, bounds the texels
 *    that can hold an occluder. A stratified grid (or disc, for round emitters) over that projected emitter collects
 *    the mean blocker depth (linear tile depth, recovered from the tile's own depth mapping), plus the receiver's own
 *    texel. An occluder counts only when it hides part of the emitter at its own depth: the foot of a post next to the
 *    receiver covers search texels without blocking anything there, and averaging it in collapsed the penumbra to a
 *    hard, speckled shadow.
 * 2. Penumbra: an occluder at depth `wb` in front of a receiver at depth `wr` spreads the emitter over
 *    `E * (wr - wb) / wb` at the receiver, so the filter kernel is the emitter's half axes scaled by
 *    `(wr - wb) / (wb * wr)` in tile UV per unit-depth emitter extent.
 * 3. Filter: a stratified, per-pixel jittered grid over that emitter-shaped kernel (a parallelogram for rects, an
 *    ellipse for discs and spheres), each tap compared against the receiver plane's depth at the tap.
 *
 * Per tile the forward pass binds two vec4 (`u_localShadowPcss[2 * tile]`, `[2 * tile + 1]`):
 * - axes: the emitter's half right axis (xy) and half up axis (zw) in atlas UV at unit tile depth; all zero keeps the
 *   tile's regular filter (spot / point tiles, rects with `filter: "pcf" | "hard" | "vsm"`).
 * - limits: x = 1 for a two-sided panel's front tile (the back tile is the next tile), y / z = largest blocker-search
 *   and penumbra radius in atlas texels, w = emitter shape (0 parallelogram, 1 ellipse) + 2 * tap tier
 *   (0 quality 17 + 25 taps, 1 balanced 10 + 16, 2 economy 5 + 9).
 *
 * Programs get this only with `AREA_SHADOW_PCSS_FEATURE` (a draw whose shaded lights include a rect light with an
 * atlas slot), so every other program keeps its text.
 */
import type { CollectedLight } from "../LightCollector";

/** Program feature: the draw shades a rect light with a local shadow slot; its program carries `a3dAreaLightShadow`. */
export const AREA_SHADOW_PCSS_FEATURE = "a3d.areaShadowPcss";

/** Floats of `u_localShadowPcss` (two vec4 per local shadow tile, six tiles). */
export const AREA_SHADOW_PCSS_FLOATS = 48;

/** Largest blocker-search radius, in atlas texels. */
export const AREA_SHADOW_MAX_SEARCH_TEXELS = 32;
/** Largest penumbra radius, in atlas texels. */
export const AREA_SHADOW_MAX_PENUMBRA_TEXELS = 40;

export type AreaShadowTapTier = "quality" | "balanced" | "economy";

/** Blocker-search and filter taps per tier (square grids; the search adds the receiver's own texel). */
export const AREA_SHADOW_TAPS: Readonly<Record<AreaShadowTapTier, { readonly blocker: number; readonly filter: number }>> = {
  quality: { blocker: 16, filter: 25 },
  balanced: { blocker: 9, filter: 16 },
  economy: { blocker: 4, filter: 9 }
};

const TIER_CODE: Readonly<Record<AreaShadowTapTier, number>> = { quality: 0, balanced: 1, economy: 2 };

/** True when the rect light's shadow uses PCSS: default, `"pcss"` and `"pcf"` without explicit softness. */
export function areaShadowUsesPcss(light: CollectedLight): boolean {
  if (light.kind !== "rect-area") return false;
  const shadow = light.localShadow;
  if (shadow?.variance || shadow?.filter === "hard" || shadow?.filter === "vsm" || shadow?.softness === 0) return false;
  if (shadow?.filter === "pcf" && shadow.softness !== undefined) return false;
  return true;
}

/** Half extents of an area light's emitter along its `right` / `up` axes, world units (shape bounding rectangle). */
export function areaEmitterHalfExtents(light: Pick<CollectedLight, "width" | "height" | "areaShape">): readonly [number, number] {
  const width = Math.max(0, light.width ?? 1);
  const height = Math.max(0, light.height ?? 1);
  // A tube packs (segment length, 2 r): its silhouette spans the segment plus a radius at each end.
  if (light.areaShape === "tube") return [width / 2 + height / 2, height / 2];
  return [width / 2, height / 2];
}

/** 0 for a parallelogram kernel (rect, tube), 1 for an ellipse (disc, sphere). */
export function areaEmitterKernelShape(light: Pick<CollectedLight, "areaShape">): 0 | 1 {
  return light.areaShape === "disc" || light.areaShape === "sphere" ? 1 : 0;
}

function transform(m: ArrayLike<number>, o: number, p: readonly [number, number, number]): [number, number, number, number] {
  const x = p[0], y = p[1], z = p[2];
  return [
    m[o]! * x + m[o + 4]! * y + m[o + 8]! * z + m[o + 12]!,
    m[o + 1]! * x + m[o + 5]! * y + m[o + 9]! * z + m[o + 13]!,
    m[o + 2]! * x + m[o + 6]! * y + m[o + 10]! * z + m[o + 14]!,
    m[o + 3]! * x + m[o + 7]! * y + m[o + 11]! * z + m[o + 15]!
  ];
}

function normalize(v: readonly [number, number, number]): [number, number, number] {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 0 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 0];
}

/**
 * The emitter's half axes in atlas UV at unit tile depth, for tile `tile` of `matrices` (column-major world -> tile
 * [0,1]^3) and its atlas rect `rects[4 * tile ..]` (u0, v0, du, dv). The tile looks along `axis` from the light
 * centre; `right` / `up` are the emitter's world axes. Returns zeros when the tile cannot project the emitter.
 */
export function areaEmitterTileAxes(
  matrices: ArrayLike<number>,
  rects: ArrayLike<number>,
  tile: number,
  center: readonly [number, number, number],
  axis: readonly [number, number, number],
  right: readonly [number, number, number],
  up: readonly [number, number, number],
  halfExtents: readonly [number, number]
): readonly [number, number, number, number] {
  const o = tile * 16;
  const n = normalize(axis);
  const at = (offset: readonly [number, number, number]): [number, number] | null => {
    const clip = transform(matrices, o, [center[0] + n[0] + offset[0], center[1] + n[1] + offset[1], center[2] + n[2] + offset[2]]);
    if (!(clip[3] > 1e-6) || !Number.isFinite(clip[3])) return null;
    return [clip[0] / clip[3], clip[1] / clip[3]];
  };
  const origin = at([0, 0, 0]);
  const clip = transform(matrices, o, [center[0] + n[0], center[1] + n[1], center[2] + n[2]]);
  if (!origin) return [0, 0, 0, 0];
  // Points at unit distance along the axis sit at clip w = 1 for a tile whose w is the depth along its axis.
  const depth = clip[3];
  const r = normalize(right), u = normalize(up);
  const rightPoint = at([r[0] * halfExtents[0] * depth, r[1] * halfExtents[0] * depth, r[2] * halfExtents[0] * depth]);
  const upPoint = at([u[0] * halfExtents[1] * depth, u[1] * halfExtents[1] * depth, u[2] * halfExtents[1] * depth]);
  if (!rightPoint || !upPoint) return [0, 0, 0, 0];
  const du = rects[tile * 4 + 2] ?? 0, dv = rects[tile * 4 + 3] ?? 0;
  const out: [number, number, number, number] = [
    (rightPoint[0] - origin[0]) * du, (rightPoint[1] - origin[1]) * dv,
    (upPoint[0] - origin[0]) * du, (upPoint[1] - origin[1]) * dv
  ];
  return out.every(Number.isFinite) ? out : [0, 0, 0, 0];
}

/** Tap tier of an area-light shadow: the authored `filterQuality`, else Low tier economy, Medium balanced, else quality. */
export function areaShadowTapTier(light: CollectedLight, lowTier: boolean, mediumTier: boolean): AreaShadowTapTier {
  const authored = light.localShadow?.filterQuality;
  if (authored) return authored;
  return lowTier ? "economy" : mediumTier ? "balanced" : "quality";
}

/** The `limits` vec4 of a tile (see the module comment). */
export function areaShadowLimits(twoSidedFront: boolean, shape: 0 | 1, tier: AreaShadowTapTier, pcss: boolean): readonly [number, number, number, number] {
  return [twoSidedFront ? 1 : 0, pcss ? AREA_SHADOW_MAX_SEARCH_TEXELS : 0, pcss ? AREA_SHADOW_MAX_PENUMBRA_TEXELS : 0, shape + 2 * TIER_CODE[tier]];
}

/**
 * CPU mirror of the shader's penumbra estimate: for a receiver at tile depth `receiverDepth` and a mean blocker at
 * `blockerDepth`, the factor that scales the unit-depth emitter axes into the filter kernel (atlas UV).
 */
export function areaPenumbraScale(receiverDepth: number, blockerDepth: number): number {
  if (!(blockerDepth > 0) || !(receiverDepth > blockerDepth)) return 0;
  return (receiverDepth - blockerDepth) / (blockerDepth * receiverDepth);
}

/** CPU mirror of the blocker-search scale: the emitter projected from the receiver onto the tile's near plane. */
export function areaSearchScale(receiverDepth: number, near: number): number {
  if (!(near > 0) || !(receiverDepth > near)) return 0;
  return (receiverDepth - near) / (receiverDepth * near);
}

/**
 * GLSL (generated forward program, raw-sampled atlas chunk) for `AREA_SHADOW_PCSS_FEATURE`. Relies on the local chunk's
 * `a3dLocalShadowClip`, `a3dLocalShadowTile`, `a3dLocalFilter`, `a3dShadowVisibility` and uniforms.
 */
export const AREA_SHADOW_PCSS_GLSL = /* glsl */ `
// Area-light PCSS (shadows/AreaShadowPcss.ts): per tile [2t] emitter half axes in atlas UV at unit depth, [2t + 1]
// (two-sided front tile, max search texels, max penumbra texels, shape + 2 * tap tier).
uniform vec4 u_localShadowPcss[12];

vec2 a3dAreaKernelTap(int index, int side, vec2 jitter, float ellipse) {
  vec2 cell = vec2(float(index - (index / side) * side), float(index / side));
  vec2 q = (cell + jitter) / float(side) * 2.0 - 1.0;
  if (ellipse < 0.5) return q;
  // Shirley-Chiu concentric map: the square grid onto the unit disc, keeping the strata.
  if (q.x == 0.0 && q.y == 0.0) return vec2(0.0);
  float r; float phi;
  if (abs(q.x) > abs(q.y)) { r = q.x; phi = 0.78539816 * (q.y / q.x); }
  else { r = q.y; phi = 1.57079633 - 0.78539816 * (q.x / q.y); }
  return r * vec2(cos(phi), sin(phi));
}

vec2 a3dAreaClampAxis(vec2 axis, float limit) {
  float l = length(axis);
  return l > limit ? axis * (limit / l) : axis;
}

float a3dAreaShadowTile(int tile, vec3 lightPosition, vec3 worldPosition, vec3 normal, vec3 toLight) {
  vec4 axes = u_localShadowPcss[tile * 2];
  vec4 limits = u_localShadowPcss[tile * 2 + 1];
  if (dot(axes, axes) <= 0.0 || limits.z <= 0.0) return a3dLocalShadowTile(tile, -1, lightPosition, worldPosition, normal, toLight);
  vec3 n = normalize(normal);
  vec4 axis = a3dLocalShadowClip(tile, -1, lightPosition, worldPosition);
  if (axis.w <= 0.0) return 1.0;
  int scaleRow = tile / 4;
  float texelWorld = axis.w * u_localShadowTexelScale[scaleRow][tile - scaleRow * 4];
  float nDotL = clamp(abs(dot(n, toLight)), 0.0, 1.0);
  float slope = min(sqrt(max(1.0 - nDotL * nDotL, 0.0)) / max(nDotL, 0.05), 8.0);
  vec4 tuning = u_localShadowReceivers[tile];
  vec3 receiver = worldPosition + n * (tuning.z * (mod(tuning.w, 4.0) >= 2.0 ? 1.0 : texelWorld));
  vec3 biased = receiver + toLight * (texelWorld * ((mod(tuning.w, 2.0) > 0.5 ? 0.0 : u_localShadowParams.y) + u_localShadowParams.z * slope));
  vec4 biasedPosition = a3dLocalShadowClip(tile, -1, lightPosition, biased);
  if (biasedPosition.w <= 0.0) return 1.0;
  vec3 projected = biasedPosition.xyz / biasedPosition.w;
  if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z < 0.0 || projected.z > 1.0) return 1.0;
  float reference = clamp(projected.z - tuning.y, 0.0, 1.0);
  vec4 rect = u_localShadowRects[tile];
  vec2 texel = u_localShadowAtlasTexel;
  vec2 lo = rect.xy + 0.5 * texel;
  vec2 hi = rect.xy + rect.zw - 0.5 * texel;
  vec2 uv = clamp(rect.xy + projected.xy * rect.zw, lo, hi);
  // Tile depth model along the receiver's light ray: z = alpha + beta / w (perspective tile, w = depth on the axis).
  float wr = biasedPosition.w;
  vec4 doubled = a3dLocalShadowClip(tile, -1, lightPosition, lightPosition + 2.0 * (biased - lightPosition));
  float z2 = doubled.z / max(doubled.w, 0.0001);
  float beta = 2.0 * wr * (projected.z - z2);
  float alpha = 2.0 * z2 - projected.z;
  float nearW = clamp(-beta / max(alpha, 0.0001), 0.0001, wr * 0.999);
  // Receiver plane depth per atlas UV (two tangent probes), so wide kernels do not self-shadow slanted receivers.
  vec3 t1 = normalize(cross(n, abs(n.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 t2 = cross(n, t1);
  float probe = max(texelWorld * 4.0, 0.0001);
  vec4 c1 = a3dLocalShadowClip(tile, -1, lightPosition, biased + t1 * probe);
  vec4 c2 = a3dLocalShadowClip(tile, -1, lightPosition, biased + t2 * probe);
  vec2 gradient = vec2(0.0);
  if (c1.w > 0.0 && c2.w > 0.0) {
    vec3 p1 = c1.xyz / c1.w - projected;
    vec3 p2 = c2.xyz / c2.w - projected;
    vec2 a = p1.xy * rect.zw;
    vec2 b = p2.xy * rect.zw;
    float det = a.x * b.y - a.y * b.x;
    if (abs(det) > 1e-12) {
      gradient = vec2(p1.z * b.y - p2.z * a.y, p2.z * a.x - p1.z * b.x) / det;
      float cap = 8.0 * abs(p1.z) / max(length(a), 1e-9) + 8.0 * abs(p2.z) / max(length(b), 1e-9);
      float magnitude = length(gradient);
      if (magnitude > cap && magnitude > 0.0) gradient *= cap / magnitude;
    }
  }
  float margin = abs(gradient.x) * texel.x + abs(gradient.y) * texel.y;
  int tier = int(limits.w + 0.5) / 2;
  float ellipse = limits.w - 2.0 * float(tier);
  int blockerSide = tier == 0 ? 4 : (tier == 1 ? 3 : 2);
  int filterSide = tier == 0 ? 5 : (tier == 1 ? 4 : 3);
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 jitter = vec2(noise, fract(52.9829189 * fract(dot(gl_FragCoord.xy + vec2(47.0, 17.0), vec2(0.00583715, 0.06711056)))));
  // 1. Blocker search over the emitter projected onto the near plane.
  float searchScale = (wr - nearW) / (wr * nearW);
  vec2 searchR = a3dAreaClampAxis(axes.xy * searchScale, limits.y * texel.x);
  vec2 searchU = a3dAreaClampAxis(axes.zw * searchScale, limits.y * texel.x);
  float blockerDepth = 0.0;
  float blockers = 0.0;
  vec2 searchSize = vec2(length(searchR), length(searchU));
  vec2 emitterSize = vec2(length(axes.xy), length(axes.zw));
  for (int i = 0; i < 17; ++i) {
    if (i > blockerSide * blockerSide) break;
    vec2 k = i == blockerSide * blockerSide ? vec2(0.0) : a3dAreaKernelTap(i, blockerSide, jitter, ellipse);
    vec2 offset = k.x * searchR + k.y * searchU;
    vec2 tap = (floor(clamp(uv + offset, lo, hi) / texel) + 0.5) * texel;
    float stored = texture(u_localShadowAtlas, tap).r;
    if (stored < reference + dot(gradient, tap - uv) - margin) {
      float w = clamp(beta / min(stored - alpha, -0.000001), nearW, wr);
      vec2 reach = abs(k) * searchSize / (emitterSize * ((wr - w) / (w * wr)) + texel.x);
      if ((ellipse < 0.5 ? max(reach.x, reach.y) : length(reach)) <= 1.0) {
        blockerDepth += w;
        blockers += 1.0;
      }
    }
  }
  if (blockers < 0.5) return 1.0;
  float wb = clamp(blockerDepth / blockers, nearW, wr);
  // 2. Penumbra: the emitter scaled by (wr - wb) / (wb * wr).
  float penumbraScale = (wr - wb) / (wb * wr);
  vec2 kernelR = a3dAreaClampAxis(axes.xy * penumbraScale, limits.z * texel.x);
  vec2 kernelU = a3dAreaClampAxis(axes.zw * penumbraScale, limits.z * texel.x);
  float lit;
  if (max(length(kernelR), length(kernelU)) < texel.x) {
    lit = a3dLocalFilter(uv, reference, rect, 0.0);
  } else {
    // 3. Filter: stratified, jittered taps over the emitter-shaped kernel against the receiver plane.
    float visible = 0.0;
    for (int i = 0; i < 25; ++i) {
      if (i >= filterSide * filterSide) break;
      vec2 k = a3dAreaKernelTap(i, filterSide, jitter, ellipse);
      vec2 tap = (floor(clamp(uv + k.x * kernelR + k.y * kernelU, lo, hi) / texel) + 0.5) * texel;
      visible += a3dShadowVisibility(texture(u_localShadowAtlas, tap), clamp(reference + dot(gradient, tap - uv) - margin, 0.0, 1.0));
    }
    lit = visible / float(filterSide * filterSide);
  }
  return mix(1.0, lit, clamp(u_localShadowParams.x * tuning.x, 0.0, 1.0));
}

// A rect light's shadow: slot = right.w (0 none, k + 1 first tile k). A two-sided panel's front tile is k, its back
// tile k + 1 (receivers behind the emitter plane, opposite the light's direction).
float a3dAreaLightShadow(float slot, vec3 lightPosition, vec3 emitterNormal, vec3 worldPosition, vec3 normal, vec3 toLight) {
  if (slot < 0.5 || u_localShadowParams.x <= 0.0) return 1.0;
  int tile = int(slot + 0.5) - 1;
  if (tile < 0 || tile > 5) return 1.0;
  if (u_localShadowPcss[tile * 2 + 1].x > 0.5 && dot(worldPosition - lightPosition, emitterNormal) < 0.0) tile += 1;
  if (tile > 5) return 1.0;
  return a3dAreaShadowTile(tile, lightPosition, worldPosition, normal, toLight);
}
`;

/**
 * WGSL twin of `AREA_SHADOW_PCSS_GLSL` for the generated WebGPU program (after its `LOCAL_SHADOW_WGSL`: uses
 * `generatedLocalShadowClip`, `generatedAtlasDepth`, `generatedLocalShadow`, `a3dLocalFilter` and the material's
 * `localShadow*` / `localShadowPcss` fields).
 */
export const AREA_SHADOW_PCSS_WGSL = /* wgsl */ `
fn generatedAreaKernelTap(index: i32, side: i32, jitter: vec2f, ellipse: f32) -> vec2f {
  let cell = vec2f(f32(index % side), f32(index / side));
  let q = (cell + jitter) / f32(side) * 2.0 - vec2f(1.0);
  if (ellipse < 0.5) { return q; }
  if (q.x == 0.0 && q.y == 0.0) { return vec2f(0.0); }
  var r: f32; var phi: f32;
  if (abs(q.x) > abs(q.y)) { r = q.x; phi = 0.78539816 * (q.y / q.x); }
  else { r = q.y; phi = 1.57079633 - 0.78539816 * (q.x / q.y); }
  return r * vec2f(cos(phi), sin(phi));
}
fn generatedAreaClampAxis(axis: vec2f, limit: f32) -> vec2f {
  let l = length(axis);
  return select(axis, axis * (limit / l), l > limit);
}
fn generatedAreaShadowTile(tile: i32, lightPosition: vec3f, world: vec3f, normal: vec3f, toLight: vec3f, fragCoord: vec2f) -> f32 {
  let axes = material.localShadowPcss[u32(tile * 2)];
  let limits = material.localShadowPcss[u32(tile * 2 + 1)];
  if (dot(axes, axes) <= 0.0 || limits.z <= 0.0) { return generatedLocalShadow(3.0, f32(tile + 1), lightPosition, world, normal, toLight); }
  let n = normalize(normal);
  let axis = generatedLocalShadowClip(tile, -1, lightPosition, world);
  if (axis.w <= 0.0) { return 1.0; }
  let texelWorld = axis.w * material.localShadowScales[u32(tile / 4)][u32(tile % 4)];
  let nl = clamp(abs(dot(n, toLight)), 0.0, 1.0);
  let slope = min(sqrt(max(1.0 - nl * nl, 0.0)) / max(nl, 0.05), 8.0);
  let tuning = material.localShadowReceivers[u32(tile)];
  let receiver = world + n * (tuning.z * select(texelWorld, 1.0, (u32(tuning.w) & 2u) != 0u));
  let biased = receiver + toLight * (texelWorld * (select(material.localShadowParams.y, 0.0, (u32(tuning.w) & 1u) != 0u) + material.localShadowParams.z * slope));
  let biasedPosition = generatedLocalShadowClip(tile, -1, lightPosition, biased);
  if (biasedPosition.w <= 0.0) { return 1.0; }
  let projected = biasedPosition.xyz / biasedPosition.w;
  if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z < 0.0 || projected.z > 1.0) { return 1.0; }
  let reference = clamp(projected.z - tuning.y, 0.0, 1.0);
  let rect = material.localShadowRects[u32(tile)];
  let texel = material.localShadowTexel.xy;
  let lo = rect.xy + 0.5 * texel;
  let hi = rect.xy + rect.zw - 0.5 * texel;
  let uv = clamp(rect.xy + projected.xy * rect.zw, lo, hi);
  let wr = biasedPosition.w;
  let doubled = generatedLocalShadowClip(tile, -1, lightPosition, lightPosition + 2.0 * (biased - lightPosition));
  let z2 = doubled.z / max(doubled.w, 0.0001);
  let beta = 2.0 * wr * (projected.z - z2);
  let alpha = 2.0 * z2 - projected.z;
  let nearW = clamp(-beta / max(alpha, 0.0001), 0.0001, wr * 0.999);
  let t1 = normalize(cross(n, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.y) < 0.99)));
  let t2 = cross(n, t1);
  let probe = max(texelWorld * 4.0, 0.0001);
  let c1 = generatedLocalShadowClip(tile, -1, lightPosition, biased + t1 * probe);
  let c2 = generatedLocalShadowClip(tile, -1, lightPosition, biased + t2 * probe);
  var gradient = vec2f(0.0);
  if (c1.w > 0.0 && c2.w > 0.0) {
    let p1 = c1.xyz / c1.w - projected;
    let p2 = c2.xyz / c2.w - projected;
    let a = p1.xy * rect.zw;
    let b = p2.xy * rect.zw;
    let det = a.x * b.y - a.y * b.x;
    if (abs(det) > 1e-12) {
      gradient = vec2f(p1.z * b.y - p2.z * a.y, p2.z * a.x - p1.z * b.x) / det;
      let cap = 8.0 * abs(p1.z) / max(length(a), 1e-9) + 8.0 * abs(p2.z) / max(length(b), 1e-9);
      let magnitude = length(gradient);
      if (magnitude > cap && magnitude > 0.0) { gradient *= cap / magnitude; }
    }
  }
  let margin = abs(gradient.x) * texel.x + abs(gradient.y) * texel.y;
  let tier = i32(limits.w + 0.5) / 2;
  let ellipse = limits.w - 2.0 * f32(tier);
  let blockerSide = select(select(2, 3, tier == 1), 4, tier == 0);
  let filterSide = select(select(3, 4, tier == 1), 5, tier == 0);
  let noise = fract(52.9829189 * fract(dot(fragCoord, vec2f(0.06711056, 0.00583715))));
  let jitter = vec2f(noise, fract(52.9829189 * fract(dot(fragCoord + vec2f(47.0, 17.0), vec2f(0.00583715, 0.06711056)))));
  let searchScale = (wr - nearW) / (wr * nearW);
  let searchR = generatedAreaClampAxis(axes.xy * searchScale, limits.y * texel.x);
  let searchU = generatedAreaClampAxis(axes.zw * searchScale, limits.y * texel.x);
  var blockerDepth = 0.0;
  var blockers = 0.0;
  let searchSize = vec2f(length(searchR), length(searchU));
  let emitterSize = vec2f(length(axes.xy), length(axes.zw));
  for (var i = 0; i <= blockerSide * blockerSide; i += 1) {
    var k = vec2f(0.0);
    if (i < blockerSide * blockerSide) { k = generatedAreaKernelTap(i, blockerSide, jitter, ellipse); }
    let tap = (floor(clamp(uv + k.x * searchR + k.y * searchU, lo, hi) / texel) + vec2f(0.5)) * texel;
    let stored = generatedAtlasDepth(tap).r;
    if (stored < reference + dot(gradient, tap - uv) - margin) {
      let w = clamp(beta / min(stored - alpha, -0.000001), nearW, wr);
      let reach = abs(k) * searchSize / (emitterSize * ((wr - w) / (w * wr)) + vec2f(texel.x));
      if (select(length(reach), max(reach.x, reach.y), ellipse < 0.5) <= 1.0) {
        blockerDepth += w;
        blockers += 1.0;
      }
    }
  }
  if (blockers < 0.5) { return 1.0; }
  let wb = clamp(blockerDepth / blockers, nearW, wr);
  let penumbraScale = (wr - wb) / (wb * wr);
  let kernelR = generatedAreaClampAxis(axes.xy * penumbraScale, limits.z * texel.x);
  let kernelU = generatedAreaClampAxis(axes.zw * penumbraScale, limits.z * texel.x);
  var lit: f32;
  if (max(length(kernelR), length(kernelU)) < texel.x) {
    lit = a3dLocalFilter(uv, reference, rect, 0.0);
  } else {
    var visible = 0.0;
    for (var i = 0; i < filterSide * filterSide; i += 1) {
      let k = generatedAreaKernelTap(i, filterSide, jitter, ellipse);
      let tap = (floor(clamp(uv + k.x * kernelR + k.y * kernelU, lo, hi) / texel) + vec2f(0.5)) * texel;
      visible += a3dShadowVisibility(generatedAtlasDepth(tap), clamp(reference + dot(gradient, tap - uv) - margin, 0.0, 1.0));
    }
    lit = visible / f32(filterSide * filterSide);
  }
  return mix(1.0, lit, clamp(material.localShadowParams.x * tuning.x, 0.0, 1.0));
}
fn generatedAreaLightShadow(slot: f32, lightPosition: vec3f, emitterNormal: vec3f, world: vec3f, normal: vec3f, toLight: vec3f, fragCoord: vec2f) -> f32 {
  if (slot < 0.5 || material.localShadowParams.x <= 0.0) { return 1.0; }
  var tile = i32(slot + 0.5) - 1;
  if (tile < 0 || tile > 5) { return 1.0; }
  if (material.localShadowPcss[u32(tile * 2 + 1)].x > 0.5 && dot(world - lightPosition, emitterNormal) < 0.0) { tile += 1; }
  if (tile > 5) { return 1.0; }
  return generatedAreaShadowTile(tile, lightPosition, world, normal, toLight, fragCoord);
}
`;

/**
 * `AREA_SHADOW_PCSS_GLSL` for portable graph receivers (`shaders/portableSurface.ts` `ATLAS_GLSL`): same algorithm over
 * the graph's `auraGraphLocalShadowClip` / `auraGraphAtlasShadow` helpers and raw `sampler2D` atlas. The uniform array is
 * declared by `ATLAS_UNIFORMS`.
 */
export const AREA_SHADOW_PCSS_GRAPH_GLSL = AREA_SHADOW_PCSS_GLSL
  .replace("uniform vec4 u_localShadowPcss[12];\n", "")
  .replaceAll("a3dLocalShadowClip(", "auraGraphLocalShadowClip(")
  .replace("return a3dLocalShadowTile(tile, -1, lightPosition, worldPosition, normal, toLight);", "return auraGraphAtlasShadow(3.0, float(tile + 1), lightPosition, worldPosition, normal, toLight);")
  .replaceAll("a3dAreaKernelTap(", "auraGraphAreaKernelTap(")
  .replaceAll("a3dAreaClampAxis(", "auraGraphAreaClampAxis(")
  .replaceAll("a3dAreaShadowTile(", "auraGraphAreaShadowTile(")
  .replaceAll("a3dAreaLightShadow(", "auraGraphAreaLightShadow(");

/**
 * `AREA_SHADOW_PCSS_WGSL` for portable graph receivers (`ATLAS_WGSL`): uniforms live in the graph's `aura` struct and
 * the atlas is read through `auraGraphAtlasDepth`. The per-pixel jitter comes from the caller's `fragCoord` argument.
 */
export const AREA_SHADOW_PCSS_GRAPH_WGSL = AREA_SHADOW_PCSS_WGSL
  .replaceAll("material.localShadowPcss", "aura.u_localShadowPcss")
  .replaceAll("material.localShadowScales", "aura.u_localShadowTexelScale")
  .replaceAll("material.localShadowReceivers", "aura.u_localShadowReceivers")
  .replaceAll("material.localShadowParams", "aura.u_localShadowParams")
  .replaceAll("material.localShadowRects", "aura.u_localShadowRects")
  .replaceAll("material.localShadowTexel.xy", "aura.u_localShadowAtlasTexel")
  .replaceAll("generatedLocalShadowClip(", "auraGraphLocalShadowClip(")
  .replaceAll("generatedAtlasDepth(", "auraGraphAtlasDepth(")
  .replace("return generatedLocalShadow(3.0, f32(tile + 1), lightPosition, world, normal, toLight);", "return auraGraphAtlasShadow(3.0, f32(tile + 1), lightPosition, world, normal, toLight);")
  .replaceAll("generatedAreaKernelTap(", "auraGraphAreaKernelTap(")
  .replaceAll("generatedAreaClampAxis(", "auraGraphAreaClampAxis(")
  .replaceAll("generatedAreaShadowTile(", "auraGraphAreaShadowTile(")
  .replaceAll("generatedAreaLightShadow(", "auraGraphAreaLightShadow(");
