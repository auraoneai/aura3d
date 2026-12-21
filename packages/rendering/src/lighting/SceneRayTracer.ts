/**
 * CPU ray-traced scene lighting shared by the DDGI probe field, the radiance cache and the lightmap baker, and the
 * reference implementation the WebGPU compute tracer (`GpuSceneTracer`, `SCENE_TRACE_WGSL`) mirrors line for line.
 *
 * `SceneRayTracer` traces the flattened scene (`SceneTraceGeometry`: every triangle and instance of the frame's
 * opaque draws, no truncation) against the SAH BVH of `buildPathTraceBvhBuffers`. A hit returns the material's
 * linear albedo (base colour times the base-colour texture sampled at the hit UV), emission and the geometric
 * normal; alpha-tested materials let rays pass through texels below their cutoff. `directIrradiance` evaluates the
 * frame's directional, point, spot and rect-area lights at a hit with BVH shadow rays, so every consumer computes
 * outgoing diffuse radiance the same way.
 */
import type { CollectedLight } from "../LightCollector";
import { buildSceneBvh, type SceneBvh } from "./SceneBvh";
import {
  buildSceneTraceGeometry, sceneTraceSurface, sceneTraceUv, sampleSceneTraceAlbedo, SCENE_TRACE_MATERIAL_FLOATS,
  type SceneTraceGeometry, type SceneTraceMesh, type TraceVec3
} from "./SceneTraceGeometry";

export { traceMeshesFromRenderItems, buildSceneTraceGeometry, type SceneTraceMesh, type SceneTraceGeometry, type TraceVec3 } from "./SceneTraceGeometry";

/** A ray hit with the geometric normal (flipped toward the ray origin) and the material it hit. */
export interface SceneTraceHit {
  readonly distance: number;
  readonly point: TraceVec3;
  /** Geometric triangle normal facing the ray origin. */
  readonly normal: TraceVec3;
  /** True when the ray hit the back of the triangle (the probe or texel sits inside a closed mesh). */
  readonly backface: boolean;
  readonly albedo: TraceVec3;
  readonly emission: TraceVec3;
}

/** A light reduced to what the tracers evaluate. */
export interface SceneTraceLight {
  readonly kind: "directional" | "point" | "spot" | "rect";
  readonly color: TraceVec3;
  readonly intensity: number;
  readonly position: TraceVec3;
  /** Direction the light travels (unit); the emitting side of a rect light. */
  readonly direction: TraceVec3;
  readonly range: number;
  readonly spotAngle: number;
  readonly penumbra: number;
  readonly castsShadow: boolean;
  /** Inverse-power distance falloff exponent of point, spot and rect lights (default 2). */
  readonly decay?: number;
  /** Rect lights: half-extent axes (world units) and whether both faces emit. */
  readonly right?: TraceVec3;
  readonly up?: TraceVec3;
  readonly twoSided?: boolean;
}

const RAY_EPSILON = 1e-3;
/** Stratified points (in [-1, 1]²) at which a rect light is sampled, per shading point. */
export const RECT_LIGHT_SAMPLES: readonly (readonly [number, number])[] = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];

function dot(a: TraceVec3, b: TraceVec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

interface RawHit { t: number; slot: number; u: number; v: number }

export class SceneRayTracer {
  readonly geometry: SceneTraceGeometry;
  readonly bvh: SceneBvh | null;
  readonly triangleCount: number;
  /** Always false: the tracer keeps every triangle. Kept for diagnostics compatibility. */
  readonly truncated = false;
  readonly bounds: { readonly min: TraceVec3; readonly max: TraceVec3 } | null;
  private readonly stack = new Int32Array(64);

  /** Trace `meshes` (built synchronously), or a prebuilt geometry with its BVH (`buildSceneBvhAsync`). */
  constructor(source: readonly SceneTraceMesh[] | SceneTraceGeometry, bvh?: SceneBvh) {
    this.geometry = Array.isArray(source) ? buildSceneTraceGeometry(source as readonly SceneTraceMesh[]) : source as SceneTraceGeometry;
    this.triangleCount = this.geometry.triangleCount;
    this.bvh = this.triangleCount > 0 ? (bvh ?? buildSceneBvh(this.geometry.positions, this.geometry.materialIds)) : null;
    this.bounds = this.geometry.bounds;
  }

  /** Material alpha at a BVH slot hit (1 for opaque materials). */
  private passes(slot: number, u: number, v: number): boolean {
    const tri = this.bvh!.triIndices[slot]!;
    const m = this.geometry.materialIds[tri]!;
    const cutoff = this.geometry.materials[m * SCENE_TRACE_MATERIAL_FLOATS + 7]!;
    if (!(cutoff > 0) || this.geometry.materials[m * SCENE_TRACE_MATERIAL_FLOATS + 3]! < 0) return false;
    const [tu, tv] = sceneTraceUv(this.geometry, tri, u, v);
    return sampleSceneTraceAlbedo(this.geometry.atlas, this.geometry.materials, m, tu, tv)[3] < cutoff;
  }

  /** Closest (or, with `anyHit`, first) non-cut-out hit; mirrors `sceneTraceClosest` / `sceneTraceAny` in WGSL. */
  private intersect(origin: TraceVec3, direction: TraceVec3, maxDistance: number, anyHit: boolean): RawHit | null {
    const bvh = this.bvh;
    if (!bvh) return null;
    const nb = bvh.nodeBuffer, links = bvh.nodeLinks, tb = bvh.triangleBuffer;
    const len = Math.hypot(direction[0], direction[1], direction[2]);
    if (!(len > 1e-9)) return null;
    const dx = direction[0] / len, dy = direction[1] / len, dz = direction[2] / len;
    const ox = origin[0], oy = origin[1], oz = origin[2];
    const ix = Math.abs(dx) > 1e-9 ? 1 / dx : 1e9, iy = Math.abs(dy) > 1e-9 ? 1 / dy : 1e9, iz = Math.abs(dz) > 1e-9 ? 1 / dz : 1e9;
    const slab = (n: number, tMax: number): number => {
      const o = n * 8;
      const tx1 = (nb[o]! - ox) * ix, tx2 = (nb[o + 4]! - ox) * ix;
      const ty1 = (nb[o + 1]! - oy) * iy, ty2 = (nb[o + 5]! - oy) * iy;
      const tz1 = (nb[o + 2]! - oz) * iz, tz2 = (nb[o + 6]! - oz) * iz;
      const tmin = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2), Math.min(tz1, tz2));
      const tmax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
      return tmax >= Math.max(1e-5, tmin) && tmin < tMax ? tmin : Infinity;
    };
    const stack = this.stack;
    let sp = 0;
    stack[sp++] = 0;
    let best: RawHit | null = null;
    let bestT = maxDistance;
    while (sp > 0) {
      const node = stack[--sp]!;
      if (slab(node, bestT) === Infinity) continue;
      const first = links[node * 2]!, count = links[node * 2 + 1]!;
      if (count > 0) {
        for (let slot = first; slot < first + count; slot += 1) {
          const t0 = slot * 16;
          const e1x = tb[t0 + 4]!, e1y = tb[t0 + 5]!, e1z = tb[t0 + 6]!;
          const e2x = tb[t0 + 8]!, e2y = tb[t0 + 9]!, e2z = tb[t0 + 10]!;
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-8) continue;
          const inv = 1 / det;
          const tx = ox - tb[t0]!, ty = oy - tb[t0 + 1]!, tz = oz - tb[t0 + 2]!;
          const u = (tx * px + ty * py + tz * pz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (t > 1e-5 && t < bestT && !this.passes(slot, u, v)) {
            bestT = t;
            best = { t, slot, u, v };
            if (anyHit) return best;
          }
        }
      } else {
        const left = first, right = first + 1;
        const dl = slab(left, bestT), dr = slab(right, bestT);
        if (dl < dr) {
          if (dr < Infinity && sp < 64) stack[sp++] = right;
          if (dl < Infinity && sp < 64) stack[sp++] = left;
        } else {
          if (dl < Infinity && sp < 64) stack[sp++] = left;
          if (dr < Infinity && sp < 64) stack[sp++] = right;
        }
      }
    }
    return best;
  }

  /** Closest hit along a direction, or `null`. */
  trace(origin: TraceVec3, direction: TraceVec3, maxDistance = 1e6): SceneTraceHit | null {
    const raw = this.intersect(origin, direction, maxDistance, false);
    if (!raw) return null;
    const tb = this.bvh!.triangleBuffer, o = raw.slot * 16;
    const geometric: TraceVec3 = [tb[o + 12]!, tb[o + 13]!, tb[o + 14]!];
    const len = Math.hypot(direction[0], direction[1], direction[2]);
    const d: TraceVec3 = [direction[0] / len, direction[1] / len, direction[2] / len];
    const backface = dot(geometric, d) > 0;
    const surface = sceneTraceSurface(this.geometry, this.bvh!.triIndices[raw.slot]!, raw.u, raw.v);
    return {
      distance: raw.t,
      point: [origin[0] + d[0] * raw.t, origin[1] + d[1] * raw.t, origin[2] + d[2] * raw.t],
      normal: backface ? [-geometric[0], -geometric[1], -geometric[2]] : geometric,
      backface,
      albedo: surface.albedo,
      emission: surface.emission
    };
  }

  /** True when nothing blocks the segment from `origin` along `direction` for `distance`. */
  visible(origin: TraceVec3, direction: TraceVec3, distance: number): boolean {
    return this.intersect(origin, direction, Math.max(RAY_EPSILON, distance - RAY_EPSILON), true) === null;
  }

  /**
   * Direct irradiance (linear RGB) reaching `point` with surface `normal` from `lights`, shadowed by BVH rays for
   * lights that cast shadows. Punctual lights fall off as `1 / d^decay` with the renderer's smooth range window
   * `(1 - (d / range)^4)^2`; spot lights fade over their penumbra; rect lights integrate their area at
   * `RECT_LIGHT_SAMPLES` with the emitter's cosine (one-sided unless `twoSided`).
   */
  directIrradiance(point: TraceVec3, normal: TraceVec3, lights: readonly SceneTraceLight[]): [number, number, number] {
    let r = 0, g = 0, b = 0;
    const origin: TraceVec3 = [point[0] + normal[0] * RAY_EPSILON, point[1] + normal[1] * RAY_EPSILON, point[2] + normal[2] * RAY_EPSILON];
    for (const light of lights) {
      const e = this.lightIrradiance(light, point, normal, origin);
      r += light.color[0] * e; g += light.color[1] * e; b += light.color[2] * e;
    }
    return [r, g, b];
  }

  private lightIrradiance(light: SceneTraceLight, point: TraceVec3, normal: TraceVec3, origin: TraceVec3): number {
    if (light.kind === "directional") {
      const toLight: TraceVec3 = [-light.direction[0], -light.direction[1], -light.direction[2]];
      const ndl = dot(normal, toLight);
      if (ndl <= 0) return 0;
      if (light.castsShadow && !this.visible(origin, toLight, 1e6)) return 0;
      return light.intensity * ndl;
    }
    const samples = light.kind === "rect" ? RECT_LIGHT_SAMPLES : [[0, 0] as const];
    const right = light.right ?? [0, 0, 0], up = light.up ?? [0, 0, 0];
    let sum = 0;
    for (const [sx, sy] of samples) {
      const lx = light.position[0] + right[0] * sx + up[0] * sy;
      const ly = light.position[1] + right[1] * sx + up[1] * sy;
      const lz = light.position[2] + right[2] * sx + up[2] * sy;
      const dx = lx - point[0], dy = ly - point[1], dz = lz - point[2];
      const distance = Math.hypot(dx, dy, dz);
      if (distance < 1e-5) continue;
      const toLight: TraceVec3 = [dx / distance, dy / distance, dz / distance];
      let falloff = 1 / Math.max(distance ** (light.decay ?? 2), 1e-4);
      if (light.range > 0) {
        const ratio = distance / light.range;
        if (ratio >= 1) continue;
        const window = 1 - ratio ** 4;
        falloff *= window * window;
      }
      if (light.kind === "spot") {
        const cos = -dot(toLight, light.direction);
        const outer = Math.cos(light.spotAngle);
        const inner = Math.cos(light.spotAngle * (1 - Math.min(1, Math.max(0, light.penumbra))));
        if (cos <= outer) continue;
        const t = Math.min(1, (cos - outer) / Math.max(inner - outer, 1e-4));
        falloff *= t * t * (3 - 2 * t);
      } else if (light.kind === "rect") {
        const cos = -dot(toLight, light.direction);
        const facing = light.twoSided ? Math.abs(cos) : Math.max(0, cos);
        if (facing <= 0) continue;
        falloff *= facing / samples.length;
      }
      const ndl = dot(normal, toLight);
      if (ndl <= 0) continue;
      if (light.castsShadow && !this.visible(origin, toLight, distance)) continue;
      sum += light.intensity * falloff * ndl;
    }
    return sum;
  }
}

/**
 * Reduce collected lights to traced lights: every light with positive intensity (no count cap). Rect-area lights
 * keep their rectangle (`right`/`up` half axes) and radiate `intensity · width · height` over it.
 */
export function traceLightsFromCollected(lights: readonly CollectedLight[]): SceneTraceLight[] {
  return lights
    .filter((light) => light.intensity > 0)
    .map((light): SceneTraceLight => {
      const rect = light.kind === "rect-area" && light.right && light.up;
      const hw = (light.width ?? 1) * 0.5, hh = (light.height ?? 1) * 0.5;
      return {
        kind: light.kind === "directional" ? "directional" : light.kind === "spot" ? "spot" : rect ? "rect" : "point",
        color: light.color,
        intensity: light.kind === "rect-area" ? light.intensity * (light.width ?? 1) * (light.height ?? 1) : light.intensity,
        position: light.position,
        direction: light.direction,
        range: light.range,
        spotAngle: light.spotAngle,
        penumbra: light.penumbra,
        castsShadow: true,
        decay: light.decay ?? 2,
        ...(rect ? {
          right: [light.right![0] * hw, light.right![1] * hw, light.right![2] * hw] as TraceVec3,
          up: [light.up![0] * hh, light.up![1] * hh, light.up![2] * hh] as TraceVec3,
          twoSided: light.twoSided === true
        } : {})
      };
    });
}

/** `count` unit directions on a spherical Fibonacci lattice rotated by `rotation` (radians about a tilted axis). */
export function sphericalFibonacci(count: number, rotation: number): Float32Array {
  const out = new Float32Array(count * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const c = Math.cos(rotation), s = Math.sin(rotation);
  // Rotate about the normalized axis (1, 1, 1) / sqrt(3) (Rodrigues).
  const k = 1 / Math.sqrt(3);
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (2 * (i + 0.5)) / count;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = i * golden;
    const x = Math.cos(phi) * radius, z = Math.sin(phi) * radius;
    const kd = k * (x + y + z);
    const cx = k * (y - z), cy = k * (z - x), cz = k * (x - y);
    out[i * 3] = x * c + cx * s + k * kd * (1 - c);
    out[i * 3 + 1] = y * c + cy * s + k * kd * (1 - c);
    out[i * 3 + 2] = z * c + cz * s + k * kd * (1 - c);
  }
  return out;
}

/**
 * Diffuse irradiance arriving at `point` (normal `normal`) by cosine-weighted hemisphere sampling against the
 * tracer: each ray returns the hit surface's emission plus its albedo / π times the direct irradiance there
 * (one bounce), or `sky` when it escapes within `maxDistance`. `E = π / N · Σ L`. `seed` decorrelates texels.
 * The estimate excludes the point's own direct light, so it composes additively with dynamic direct lighting.
 */
export function gatherIndirectIrradiance(tracer: SceneRayTracer, lights: readonly SceneTraceLight[], point: TraceVec3, normal: TraceVec3,
  samples: number, sky: TraceVec3, maxDistance: number, seed: number,
  secondary?: (point: TraceVec3, normal: TraceVec3) => TraceVec3): [number, number, number] {
  const len = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const n: TraceVec3 = [normal[0] / len, normal[1] / len, normal[2] / len];
  const [t, bt] = tangentFrame(n);
  const origin: TraceVec3 = [point[0] + n[0] * 2e-3, point[1] + n[1] * 2e-3, point[2] + n[2] * 2e-3];
  const rotation = fract(seed * 0.6180339887);
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < samples; i += 1) {
    const dir = cosineHemisphere(n, t, bt, fract((i + 0.5) / samples + rotation), fract(radicalInverse(i) + rotation * 0.7548776662));
    const hit = tracer.trace(origin, dir, maxDistance);
    if (!hit) { r += sky[0]; g += sky[1]; b += sky[2]; continue; }
    if (hit.backface) continue;
    const direct = tracer.directIrradiance(hit.point, hit.normal, lights);
    const extra = secondary ? secondary(hit.point, hit.normal) : [0, 0, 0] as const;
    r += hit.emission[0] + hit.albedo[0] / Math.PI * (direct[0] + extra[0]);
    g += hit.emission[1] + hit.albedo[1] / Math.PI * (direct[1] + extra[1]);
    b += hit.emission[2] + hit.albedo[2] / Math.PI * (direct[2] + extra[2]);
  }
  const scale = Math.PI / Math.max(1, samples);
  return [r * scale, g * scale, b * scale];
}

/** Orthonormal tangent and bitangent of a unit normal (same construction as the WGSL kernels). */
export function tangentFrame(n: TraceVec3): [TraceVec3, TraceVec3] {
  const up: TraceVec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let tx = up[1] * n[2] - up[2] * n[1], ty = up[2] * n[0] - up[0] * n[2], tz = up[0] * n[1] - up[1] * n[0];
  const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
  return [[tx, ty, tz], [n[1] * tz - n[2] * ty, n[2] * tx - n[0] * tz, n[0] * ty - n[1] * tx]];
}

/** Cosine-weighted hemisphere direction for the unit-square point (u1, u2). */
export function cosineHemisphere(n: TraceVec3, t: TraceVec3, b: TraceVec3, u1: number, u2: number): TraceVec3 {
  const radius = Math.sqrt(u1), phi = 2 * Math.PI * u2;
  const x = radius * Math.cos(phi), y = radius * Math.sin(phi), z = Math.sqrt(Math.max(0, 1 - u1));
  return [t[0] * x + b[0] * y + n[0] * z, t[1] * x + b[1] * y + n[1] * z, t[2] * x + b[2] * y + n[2] * z];
}

export function fract(value: number): number { return value - Math.floor(value); }
export function radicalInverse(index: number): number {
  let bits = index >>> 0;
  bits = ((bits << 16) | (bits >>> 16)) >>> 0;
  bits = (((bits & 0x55555555) << 1) | ((bits & 0xaaaaaaaa) >>> 1)) >>> 0;
  bits = (((bits & 0x33333333) << 2) | ((bits & 0xcccccccc) >>> 2)) >>> 0;
  bits = (((bits & 0x0f0f0f0f) << 4) | ((bits & 0xf0f0f0f0) >>> 4)) >>> 0;
  bits = (((bits & 0x00ff00ff) << 8) | ((bits & 0xff00ff00) >>> 8)) >>> 0;
  return bits / 4294967296;
}
