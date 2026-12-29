/**
 * Loose ground material thrown by a game's action (snow, dirt, sand, sea spray): two fixed-size pools and the soft puff
 * material they draw with. Nothing here is a physics solver: every grain and puff follows a ballistic arc with drag, and
 * grains stop on the floor height the game gives them. Seeded, so the same calls always give the same frame.
 *
 * Both pools allocate once. A pool with nothing alive reports `active === false`, so its owner can hide the node and skip
 * the upload.
 */
import { geometry, type AuraCustomGeometrySpec, type material } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { WGSL_CLIP, WGSL_NOISE, wgslStage } from "./wgsl-twins";

export type GroundFxTier = "full" | "mobile" | "minimal" | "off";

/**
 * `?groundfx=full|mobile|minimal|off` pins the tier. Otherwise WebGPU on a desktop gets `full`, WebGL2 and touch devices
 * `mobile`, and a machine with two cores or 2 GB `minimal` (shaped ground only, nothing thrown).
 */
export function chooseGroundFxTier(options: { readonly webgpu: boolean; readonly coarse?: boolean; readonly weak?: boolean; readonly search?: string }): GroundFxTier {
  const pinned = new URLSearchParams(options.search ?? "").get("groundfx");
  if (pinned === "full" || pinned === "mobile" || pinned === "minimal" || pinned === "off") return pinned;
  if (options.weak) return "minimal";
  return options.webgpu && !options.coarse ? "full" : "mobile";
}

/** Reads the tier inputs from the page (all defaults outside a browser). */
export function pageGroundFxTier(backend: string | undefined): GroundFxTier {
  const nav = typeof navigator === "undefined" ? undefined : navigator as Navigator & { readonly deviceMemory?: number };
  return chooseGroundFxTier({
    webgpu: backend === "webgpu",
    coarse: typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches,
    weak: nav !== undefined && ((nav.deviceMemory ?? 8) <= 2 || (nav.hardwareConcurrency ?? 8) <= 2),
    search: typeof location === "undefined" ? "" : location.search
  });
}

export type FloorAt = (x: number, z: number) => number;

/** Solid lumps: instance matrices for one `instances.custom` node of `capacity` instances. */
export class GrainPool {
  readonly matrices: Float32Array;
  private readonly p: Float32Array;
  private readonly v: Float32Array;
  private readonly size: Float32Array;
  private readonly life: Float32Array;
  private readonly turn: Float32Array;
  private readonly down: Uint8Array;
  private next = 0;
  private alive = 0;
  private stale = false;

  constructor(readonly capacity: number, private readonly gravity = 9.8, private readonly drag = 0.35) {
    this.matrices = new Float32Array(capacity * 16);
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.turn = new Float32Array(capacity * 2);
    this.down = new Uint8Array(capacity);
    for (let i = 0; i < capacity; i++) this.matrices[i * 16 + 15] = 1;
  }

  get active(): boolean { return this.alive > 0; }
  get count(): number { return this.alive; }

  /** Adds one lump; a full pool reuses its oldest slot. `rest` is how long (s) it lies on the floor before it is gone. */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, rest: number): void {
    if (this.capacity === 0) return;
    const i = this.next, o = i * 3;
    this.next = (i + 1) % this.capacity;
    if (this.life[i]! <= 0) this.alive++;
    this.p[o] = x; this.p[o + 1] = y; this.p[o + 2] = z;
    this.v[o] = vx; this.v[o + 1] = vy; this.v[o + 2] = vz;
    this.size[i] = size;
    this.life[i] = Math.max(0.05, rest);
    this.turn[i * 2] = x * 3.1 + z * 1.7; this.turn[i * 2 + 1] = vx + vz * 1.3 + 2;
    this.down[i] = 0;
  }

  /** Moves everything on and rewrites the matrices. Returns whether the node needs an upload. */
  step(dt: number, floor: FloorAt): boolean {
    if (this.alive === 0) { const last = this.stale; this.stale = false; return last; }
    this.stale = true;
    const keep = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i]! <= 0) continue;
      const o = i * 3;
      if (this.down[i] === 0) {
        this.v[o + 1] = this.v[o + 1]! - this.gravity * dt;
        for (let c = 0; c < 3; c++) { this.v[o + c] = this.v[o + c]! * keep; this.p[o + c] = this.p[o + c]! + this.v[o + c]! * dt; }
        this.turn[i * 2] = this.turn[i * 2]! + this.turn[i * 2 + 1]! * dt;
        const y = floor(this.p[o]!, this.p[o + 2]!) + this.size[i]! * 0.3;
        if (this.v[o + 1]! < 0 && this.p[o + 1]! <= y) { this.p[o + 1] = y; this.down[i] = 1; }
        else if (this.p[o + 1]! < y - 40) this.life[i] = 0;
      } else this.life[i] = this.life[i]! - dt;
      if (this.life[i]! <= 0) { this.life[i] = 0; this.alive--; }
      this.write(i, this.life[i]! <= 0 ? 0 : this.size[i]! * Math.min(1, this.life[i]! * 4));
    }
    return true;
  }

  /** Removes everything; the next `step` asks for one upload so the node shows it. */
  clear(): void {
    this.life.fill(0);
    this.stale ||= this.alive > 0;
    this.alive = 0;
    this.next = 0;
    for (let i = 0; i < this.capacity; i++) this.write(i, 0);
  }

  private write(i: number, s: number): void {
    const a = this.turn[i * 2]!, c = Math.cos(a), n = Math.sin(a), d = Math.cos(a * 0.7), e = Math.sin(a * 0.7), m = i * 16, o = i * 3, M = this.matrices;
    // Rz(0.7a) * Ry(a), uniform scale
    M[m] = d * c * s; M[m + 1] = e * c * s; M[m + 2] = -n * s;
    M[m + 4] = -e * s; M[m + 5] = d * s; M[m + 6] = 0;
    M[m + 8] = d * n * s; M[m + 9] = e * n * s; M[m + 10] = c * s;
    M[m + 12] = this.p[o]!; M[m + 13] = this.p[o + 1]!; M[m + 14] = this.p[o + 2]!;
  }
}

/** Soft camera-facing puffs: `position` and `normal` arrays of one `puffGeometry` node (normal = half width, half height, alpha). */
export class PuffPool {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  private readonly p: Float32Array;
  private readonly v: Float32Array;
  private readonly born: Float32Array;
  private readonly left: Float32Array;
  private readonly shape: Float32Array;
  private next = 0;
  private alive = 0;
  private stale = false;

  constructor(readonly capacity: number, private readonly gravity = 0.6, private readonly drag = 1.9) {
    this.positions = new Float32Array(capacity * 12);
    this.normals = new Float32Array(capacity * 12);
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.born = new Float32Array(capacity).fill(1);
    this.left = new Float32Array(capacity);
    this.shape = new Float32Array(capacity * 3);
  }

  get active(): boolean { return this.alive > 0; }
  get count(): number { return this.alive; }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, from: number, to: number, seconds: number, alpha: number): void {
    if (this.capacity === 0) return;
    const i = this.next, o = i * 3;
    this.next = (i + 1) % this.capacity;
    if (this.left[i]! <= 0) this.alive++;
    this.p[o] = x; this.p[o + 1] = y; this.p[o + 2] = z;
    this.v[o] = vx; this.v[o + 1] = vy; this.v[o + 2] = vz;
    this.shape[o] = from; this.shape[o + 1] = to; this.shape[o + 2] = alpha;
    this.born[i] = this.left[i] = Math.max(0.05, seconds);
  }

  step(dt: number): boolean {
    if (this.alive === 0) { const last = this.stale; this.stale = false; return last; }
    this.stale = true;
    const keep = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.capacity; i++) {
      if (this.left[i]! <= 0) continue;
      const o = i * 3;
      this.left[i] = this.left[i]! - dt;
      if (this.left[i]! <= 0) { this.left[i] = 0; this.alive--; }
      this.v[o + 1] = this.v[o + 1]! - this.gravity * dt;
      for (let c = 0; c < 3; c++) { this.v[o + c] = this.v[o + c]! * keep; this.p[o + c] = this.p[o + c]! + this.v[o + c]! * dt; }
      const age = 1 - this.left[i]! / this.born[i]!;
      const half = (this.shape[o]! + (this.shape[o + 1]! - this.shape[o]!) * Math.sqrt(age)) / 2;
      const alpha = this.left[i] === 0 ? 0 : this.shape[o + 2]! * Math.min(1, age * 10) * (1 - age) ** 1.4;
      for (let k = 0; k < 4; k++) {
        const q = i * 12 + k * 3;
        this.positions[q] = this.p[o]!; this.positions[q + 1] = this.p[o + 1]!; this.positions[q + 2] = this.p[o + 2]!;
        this.normals[q] = k === 1 || k === 2 ? half : -half;
        this.normals[q + 1] = k >= 2 ? half : -half;
        this.normals[q + 2] = alpha;
      }
    }
    return true;
  }

  clear(): void {
    this.left.fill(0);
    this.normals.fill(0);
    this.stale ||= this.alive > 0;
    this.alive = 0;
    this.next = 0;
  }
}

/** Quads for a `PuffPool`. Each uv carries its corner (0..0.5) and a whole number that varies the puff's shape. */
export function puffGeometry(pool: PuffPool): AuraCustomGeometrySpec {
  const n = pool.capacity, uvs = new Float32Array(n * 8), indices = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const k = i % 13, v = i * 4;
    uvs.set([k, k, k + 0.5, k, k + 0.5, k + 0.5, k, k + 0.5], i * 8);
    indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
  }
  return geometry.dynamic({ positions: pool.positions, normals: pool.normals, uvs, indices });
}

const PUFF_VERTEX = /* glsl */ `
out vec2 vPuffUv;
out float vPuffAlpha;
out float vPuffUp;
void main() {
  vPuffUv = uv;
  vPuffAlpha = normal.z;
  vPuffUp = normal.y > 0.0 ? 1.0 : 0.0;
  vec3 center = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  gl_Position = projectionMatrix * viewMatrix * vec4(center + camRight * normal.x + camUp * normal.y, 1.0);
  // A puff right at the lens would cover the frame.
  vPuffAlpha *= smoothstep(1.5, 5.0, gl_Position.w);
}`;

const PUFF_FRAGMENT = /* glsl */ `
#include <a3d_noise>
in vec2 vPuffUv;
in float vPuffAlpha;
in float vPuffUp;
out vec4 outColor;
void main() {
  vec2 seed = floor(vPuffUv);
  vec2 p = fract(vPuffUv) * 4.0 - 1.0;
  float lumps = a3dFbm(p * 1.9 + seed * 7.3, 3);
  float a = (1.0 - smoothstep(0.25, 1.0, length(p) + (lumps - 0.45) * 0.9)) * vPuffAlpha;
  if (a < 0.004) discard;
  outColor = vec4(puffTint * (0.72 + 0.28 * vPuffUp + 0.3 * (lumps - 0.45)), a);
}`;

const PUFF_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct PuffVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) alpha: f32,
  @location(2) up: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> PuffVarying {
  var out: PuffVarying;
  out.uv = a_uv;
  out.alpha = a_normal.z;
  out.up = select(0.0, 1.0, a_normal.y > 0.0);
  let center = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  let camRight = vec3<f32>(aura.u_viewMatrix[0][0], aura.u_viewMatrix[1][0], aura.u_viewMatrix[2][0]);
  let camUp = vec3<f32>(aura.u_viewMatrix[0][1], aura.u_viewMatrix[1][1], aura.u_viewMatrix[2][1]);
  let wp = center + camRight * a_normal.x + camUp * a_normal.y;
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(wp, 1.0);
  out.alpha = out.alpha * smoothstep(1.5, 5.0, clip.w);
  out.position = a3dRasterPosition(clip);
  return out;
}`);

const PUFF_FRAGMENT_WGSL = wgslStage([WGSL_NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) vPuffUv: vec2<f32>, @location(1) vPuffAlpha: f32, @location(2) vPuffUp: f32) -> @location(0) vec4<f32> {
  let seed = floor(vPuffUv);
  let p = fract(vPuffUv) * 4.0 - vec2<f32>(1.0);
  let lumps = a3dFbm2(p * 1.9 + seed * 7.3, 3);
  let a = (1.0 - smoothstep(0.25, 1.0, length(p) + (lumps - 0.45) * 0.9)) * vPuffAlpha;
  if (a < 0.004) { discard; }
  return vec4<f32>(aura.u_puffTint * (0.72 + 0.28 * vPuffUp + 0.3 * (lumps - 0.45)), a);
}`);

/** Unlit soft puff in a linear RGB tint: give it the colour the material has in the scene's light. */
export const puffSpec = (tint: readonly [number, number, number]): Parameters<typeof material.custom>[0] => ({
  glsl: { vertex: PUFF_VERTEX, fragment: PUFF_FRAGMENT },
  wgsl: { vertex: PUFF_VERTEX_WGSL, fragment: PUFF_FRAGMENT_WGSL },
  uniforms: { puffTint: { type: "color3", value: [...tint] } },
  side: "double",
  transparent: true,
  depthWrite: false
});

/** A rough lump about 1 m across: an icosahedron with uneven corners and flat faces (20 triangles). */
export function lumpGeometry(seed: number, flatten = 0.8): AuraCustomGeometrySpec {
  const random = seededRandom(seed), g = (1 + Math.sqrt(5)) / 2;
  const corners = ([[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]] as const)
    .map(([x, y, z]) => { const k = (0.38 + 0.2 * random()) / Math.hypot(x, y, z); return [x * k, y * k * flatten, z * k] as const; });
  const faces = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  const positions: number[] = [], normals: number[] = [];
  for (let f = 0; f < faces.length; f += 3) {
    const [a, b, c] = [corners[faces[f]!]!, corners[faces[f + 1]!]!, corners[faces[f + 2]!]!];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]] as const, l = Math.hypot(...n) || 1;
    positions.push(...a, ...b, ...c);
    for (let k = 0; k < 3; k++) normals.push(n[0] / l, n[1] / l, n[2] / l);
  }
  return geometry.define({
    positions: Float32Array.from(positions), normals: Float32Array.from(normals),
    uvs: new Float32Array((positions.length / 3) * 2), indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i)
  });
}
