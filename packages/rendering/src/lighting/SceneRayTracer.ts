/**
 * CPU ray-traced scene lighting shared by the DDGI probe field, the radiance cache and the lightmap baker.
 *
 * `SceneRayTracer` flattens the frame's opaque render items (world-space triangles, per-triangle base colour and
 * emission) into the SAH BVH of `buildPathTraceBvh` and traces rays against it with `intersectPathTraceBvh`. It also
 * evaluates direct light at a hit point (directional, point and spot lights from the frame's `CollectedLight`s, with
 * BVH shadow rays), so every consumer computes outgoing diffuse radiance the same way.
 */
import { buildPathTraceBvh, intersectPathTraceBvh, type PathTraceBvh } from "../pathtracing/WebGpuPathTracer";
import type { CollectedLight } from "../LightCollector";
import type { RenderItem } from "../contracts/renderItem";

export type TraceVec3 = readonly [number, number, number];

/** One opaque world-space triangle list with a single diffuse material. */
export interface SceneTraceMesh {
  /** World-space xyz triples. */
  readonly positions: ArrayLike<number>;
  /** Triangle indices; omit for a non-indexed list. */
  readonly indices?: ArrayLike<number>;
  /** Linear diffuse albedo in [0, 1]. */
  readonly albedo: TraceVec3;
  /** Linear emitted radiance. Default black. */
  readonly emission?: TraceVec3;
}

/** A ray hit with the geometric normal (not flipped toward the ray) and the material it hit. */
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

/** A light reduced to what the tracer evaluates. */
export interface SceneTraceLight {
  readonly kind: "directional" | "point" | "spot";
  readonly color: TraceVec3;
  readonly intensity: number;
  readonly position: TraceVec3;
  /** Direction the light travels (unit). */
  readonly direction: TraceVec3;
  readonly range: number;
  readonly spotAngle: number;
  readonly penumbra: number;
  readonly castsShadow: boolean;
}

/** Most triangles one tracer accepts; larger scenes are truncated with `truncated = true`. */
export const SCENE_TRACER_MAX_TRIANGLES = 262144;
const RAY_EPSILON = 1e-3;

function dot(a: TraceVec3, b: TraceVec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

export class SceneRayTracer {
  readonly triangleCount: number;
  readonly truncated: boolean;
  private readonly bvh: PathTraceBvh | null;
  private readonly normals: Float32Array;
  private readonly albedo: Float32Array;
  private readonly emission: Float32Array;
  readonly bounds: { readonly min: TraceVec3; readonly max: TraceVec3 } | null;

  constructor(meshes: readonly SceneTraceMesh[]) {
    const positions: number[] = [];
    const materialIds: number[] = [];
    const albedo: number[] = [];
    const emission: number[] = [];
    let triangles = 0;
    let truncated = false;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let m = 0; m < meshes.length; m += 1) {
      const mesh = meshes[m]!;
      const count = mesh.indices ? mesh.indices.length : mesh.positions.length / 3;
      albedo.push(...mesh.albedo.map((v) => Math.min(1, Math.max(0, v))));
      emission.push(...(mesh.emission ?? [0, 0, 0]).map((v) => Math.max(0, v)));
      for (let i = 0; i + 2 < count; i += 3) {
        if (triangles >= SCENE_TRACER_MAX_TRIANGLES) { truncated = true; break; }
        for (let k = 0; k < 3; k += 1) {
          const v = mesh.indices ? mesh.indices[i + k]! : i + k;
          for (let c = 0; c < 3; c += 1) {
            const value = mesh.positions[v * 3 + c]!;
            positions.push(value);
            if (value < min[c]!) min[c] = value;
            if (value > max[c]!) max[c] = value;
          }
        }
        materialIds.push(m);
        triangles += 1;
      }
    }
    this.triangleCount = triangles;
    this.truncated = truncated;
    this.albedo = Float32Array.from(albedo);
    this.emission = Float32Array.from(emission);
    this.normals = new Float32Array(triangles * 3);
    for (let t = 0; t < triangles; t += 1) {
      const o = t * 9;
      const e1 = [positions[o + 3]! - positions[o]!, positions[o + 4]! - positions[o + 1]!, positions[o + 5]! - positions[o + 2]!];
      const e2 = [positions[o + 6]! - positions[o]!, positions[o + 7]! - positions[o + 1]!, positions[o + 8]! - positions[o + 2]!];
      const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
      const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
      this.normals[t * 3] = n[0]! / l; this.normals[t * 3 + 1] = n[1]! / l; this.normals[t * 3 + 2] = n[2]! / l;
    }
    this.bvh = triangles > 0 ? buildPathTraceBvh({ positions, materialIds }) : null;
    this.bounds = triangles > 0 ? { min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] } : null;
  }

  /** Closest hit along a normalized direction, or `null`. */
  trace(origin: TraceVec3, direction: TraceVec3, maxDistance = 1e6): SceneTraceHit | null {
    if (!this.bvh) return null;
    const hit = intersectPathTraceBvh(this.bvh, origin, direction, maxDistance);
    if (!hit.hit) return null;
    const t = hit.triangleIndex;
    const geometric: TraceVec3 = [this.normals[t * 3]!, this.normals[t * 3 + 1]!, this.normals[t * 3 + 2]!];
    const backface = dot(geometric, direction) > 0;
    const m = hit.materialId;
    return {
      distance: hit.distance,
      point: hit.point,
      normal: backface ? [-geometric[0], -geometric[1], -geometric[2]] : geometric,
      backface,
      albedo: [this.albedo[m * 3]!, this.albedo[m * 3 + 1]!, this.albedo[m * 3 + 2]!],
      emission: [this.emission[m * 3]!, this.emission[m * 3 + 1]!, this.emission[m * 3 + 2]!]
    };
  }

  /** True when nothing blocks the segment from `origin` along `direction` for `distance`. */
  visible(origin: TraceVec3, direction: TraceVec3, distance: number): boolean {
    if (!this.bvh) return true;
    return !intersectPathTraceBvh(this.bvh, origin, direction, Math.max(RAY_EPSILON, distance - RAY_EPSILON)).hit;
  }

  /**
   * Direct irradiance (W/m², linear RGB) reaching `point` with surface `normal` from `lights`, shadowed by BVH
   * rays for lights that cast shadows. Punctual lights use inverse-square falloff with the renderer's smooth range
   * window `(1 - (d / range)^4)^2`; spot lights fade over their penumbra.
   */
  directIrradiance(point: TraceVec3, normal: TraceVec3, lights: readonly SceneTraceLight[]): [number, number, number] {
    let r = 0, g = 0, b = 0;
    const origin: TraceVec3 = [point[0] + normal[0] * RAY_EPSILON, point[1] + normal[1] * RAY_EPSILON, point[2] + normal[2] * RAY_EPSILON];
    for (const light of lights) {
      let toLight: TraceVec3, distance: number, falloff: number;
      if (light.kind === "directional") {
        toLight = [-light.direction[0], -light.direction[1], -light.direction[2]];
        distance = 1e6;
        falloff = 1;
      } else {
        const dx = light.position[0] - point[0], dy = light.position[1] - point[1], dz = light.position[2] - point[2];
        distance = Math.hypot(dx, dy, dz);
        if (distance < 1e-5) continue;
        toLight = [dx / distance, dy / distance, dz / distance];
        falloff = 1 / Math.max(distance * distance, 1e-4);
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
        }
      }
      const ndl = dot(normal, toLight);
      if (ndl <= 0) continue;
      if (light.castsShadow && !this.visible(origin, toLight, distance)) continue;
      const e = light.intensity * falloff * ndl;
      r += light.color[0] * e; g += light.color[1] * e; b += light.color[2] * e;
    }
    return [r, g, b];
  }
}

/** Reduce collected lights to traced lights (rect lights are traced as spot-free points at their centre). */
export function traceLightsFromCollected(lights: readonly CollectedLight[], maxLights = 16): SceneTraceLight[] {
  const traced = lights
    .filter((light) => light.intensity > 0)
    .map((light): SceneTraceLight => ({
      kind: light.kind === "directional" ? "directional" : light.kind === "spot" ? "spot" : "point",
      color: light.color,
      intensity: light.kind === "rect-area" ? light.intensity * (light.width ?? 1) * (light.height ?? 1) : light.intensity,
      position: light.position,
      direction: light.direction,
      range: light.range,
      spotAngle: light.spotAngle,
      penumbra: light.penumbra,
      castsShadow: true
    }));
  const luminance = (light: SceneTraceLight) => light.intensity * (0.2126 * light.color[0] + 0.7152 * light.color[1] + 0.0722 * light.color[2]);
  return traced.sort((a, b) => luminance(b) - luminance(a)).slice(0, maxLights);
}

function readVec(value: unknown, fallback: TraceVec3): TraceVec3 {
  if ((Array.isArray(value) || ArrayBuffer.isView(value)) && (value as ArrayLike<number>).length >= 3) {
    const v = value as ArrayLike<number>;
    if ([v[0], v[1], v[2]].every((n) => typeof n === "number" && Number.isFinite(n))) return [v[0]!, v[1]!, v[2]!];
  }
  return fallback;
}

function multiply(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    let sum = 0;
    for (let k = 0; k < 4; k += 1) sum += a[k * 4 + r]! * b[c * 4 + k]!;
    out[c * 4 + r] = sum;
  }
  return out;
}

/**
 * Flatten opaque triangle render items into tracer meshes: world positions through `modelMatrix` times
 * `geometryMatrix` (and each instance transform), albedo from `u_baseColor` and emission from
 * `u_emissiveColor * u_emissiveStrength`. Lines, points, blended and unlit-without-normal items are skipped.
 */
export function traceMeshesFromRenderItems(items: readonly RenderItem[], maxInstances = 4096): SceneTraceMesh[] {
  const meshes: SceneTraceMesh[] = [];
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const item of items) {
    const geometry = item.geometry;
    if (!geometry || geometry.topology !== "triangles") continue;
    const format = geometry.vertexBuffer.format;
    if (!format.hasAttribute("position") || !format.hasAttribute("normal")) continue;
    const material = item.material && "baseMaterial" in item.material ? (item.material as { baseMaterial: RenderItem["material"] }).baseMaterial : item.material;
    const parameter = (name: string): unknown => (material as { getParameter?: (n: string) => unknown } | undefined)?.getParameter?.(name);
    const blend = (material as { blendMode?: string; renderState?: { blend?: unknown } } | undefined)?.blendMode;
    if (blend === "additive") continue;
    const base = readVec(parameter("u_baseColor"), [0.8, 0.8, 0.8]);
    const emissiveColor = readVec(parameter("u_emissiveColor"), [0, 0, 0]);
    const strength = typeof parameter("u_emissiveStrength") === "number" ? parameter("u_emissiveStrength") as number : 1;
    const vertexCount = geometry.vertexBuffer.vertexCount;
    const local = new Float64Array(vertexCount * 3);
    for (let v = 0; v < vertexCount; v += 1) {
      const p = geometry.vertexBuffer.getDecodedAttribute(v, "position");
      local[v * 3] = p[0]!; local[v * 3 + 1] = p[1]!; local[v * 3 + 2] = p[2]!;
    }
    const indices = geometry.indexBuffer?.data;
    const model = item.modelMatrix && item.modelMatrix.length >= 16 ? item.modelMatrix : identity;
    const shaped = item.geometryMatrix && item.geometryMatrix.length >= 16 ? multiply(model, item.geometryMatrix) : model;
    const instances: ArrayLike<number>[] = [];
    if (item.instanceTransforms && item.instanceTransforms.length >= 16) {
      const count = Math.min(maxInstances, item.instanceCount ?? Math.floor(item.instanceTransforms.length / 16));
      for (let i = 0; i < count; i += 1) instances.push(multiply(shaped, Array.prototype.slice.call(item.instanceTransforms, i * 16, i * 16 + 16)));
    } else instances.push(shaped);
    for (const m of instances) {
      const world = new Float32Array(vertexCount * 3);
      for (let v = 0; v < vertexCount; v += 1) {
        const x = local[v * 3]!, y = local[v * 3 + 1]!, z = local[v * 3 + 2]!;
        world[v * 3] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
        world[v * 3 + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
        world[v * 3 + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
      }
      meshes.push({
        positions: world,
        ...(indices ? { indices } : {}),
        albedo: base,
        emission: [emissiveColor[0] * strength, emissiveColor[1] * strength, emissiveColor[2] * strength]
      });
    }
  }
  return meshes;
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
  const up: TraceVec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let tx = up[1] * n[2] - up[2] * n[1], ty = up[2] * n[0] - up[0] * n[2], tz = up[0] * n[1] - up[1] * n[0];
  const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
  const bx = n[1] * tz - n[2] * ty, by = n[2] * tx - n[0] * tz, bz = n[0] * ty - n[1] * tx;
  const origin: TraceVec3 = [point[0] + n[0] * 2e-3, point[1] + n[1] * 2e-3, point[2] + n[2] * 2e-3];
  const rotation = fract(seed * 0.6180339887);
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < samples; i += 1) {
    // Stratified Hammersley point, Cranley-Patterson rotated per texel.
    const u1 = fract((i + 0.5) / samples + rotation);
    const u2 = fract(radicalInverse(i) + rotation * 0.7548776662);
    const radius = Math.sqrt(u1), phi = 2 * Math.PI * u2;
    const x = radius * Math.cos(phi), y = radius * Math.sin(phi), z = Math.sqrt(Math.max(0, 1 - u1));
    const dir: TraceVec3 = [tx * x + bx * y + n[0] * z, ty * x + by * y + n[1] * z, tz * x + bz * y + n[2] * z];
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

function fract(value: number): number { return value - Math.floor(value); }
function radicalInverse(index: number): number {
  let bits = index >>> 0;
  bits = ((bits << 16) | (bits >>> 16)) >>> 0;
  bits = (((bits & 0x55555555) << 1) | ((bits & 0xaaaaaaaa) >>> 1)) >>> 0;
  bits = (((bits & 0x33333333) << 2) | ((bits & 0xcccccccc) >>> 2)) >>> 0;
  bits = (((bits & 0x0f0f0f0f) << 4) | ((bits & 0xf0f0f0f0) >>> 4)) >>> 0;
  bits = (((bits & 0x00ff00ff) << 8) | ((bits & 0xff00ff00) >>> 8)) >>> 0;
  return bits / 4294967296;
}
