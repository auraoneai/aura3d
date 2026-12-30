/**
 * Broken water where something fell into the sea: a wide ragged patch of foam that spreads, opens into lace and fades. Up to
 * `capacity` patches share one draw. Drawn shapes only, not a water solver.
 */
import { geometry, type AuraCustomGeometrySpec, type material } from "@aura3d/engine";
import { WGSL_CLIP, WGSL_NOISE, wgslStage } from "../../../examples/shared/wgsl-twins";

/** Linear colour of the foam: well below white, so a patch on dark water stays a small brightness step. */
export const FOAM_TINT = [0.5, 0.56, 0.6] as const;
/**
 * Metres in front of the camera where a patch is at its thinnest and where it is full. Close by, the floating pieces race over
 * it as the plane passes, dark on pale several times a second (WCAG 2.3.1), so there it lets the sea through.
 */
export const FOAM_NEAR = { thin: 26, full: 55, least: 0.3 };
/** Seconds a patch of 1 m radius lasts, and how much longer each further metre keeps it. */
const LIFE = 5, LIFE_PER_METRE = 0.55, LONGEST = 15, FADE = 4;

export class WhiteWater {
  /** Four corners a patch; normal = strength, seed, age (0 to 1). */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Per patch: x, z, full radius, seconds since the hit, life (0: free). */
  readonly patches: Float32Array;
  live = 0;
  private stale = false;

  constructor(readonly capacity: number, private readonly level: number) {
    this.positions = new Float32Array(capacity * 12);
    this.normals = new Float32Array(capacity * 12);
    this.patches = new Float32Array(capacity * 5);
  }

  get active(): boolean { return this.live > 0; }

  /** A full pool gives up the patch that is nearest its end. */
  add(x: number, z: number, radius: number): void {
    if (this.capacity === 0) return;
    const p = this.patches;
    let slot = 0, least = Infinity;
    for (let i = 0; i < this.capacity; i++) { const left = p[i * 5 + 4]! - p[i * 5 + 3]!; if (left < least) { least = left; slot = i; } }
    if (p[slot * 5 + 4] === 0) this.live++;
    p.set([x, z, radius, 0, Math.min(LONGEST, LIFE + radius * LIFE_PER_METRE)], slot * 5);
  }

  /** Returns whether the node needs an upload. */
  step(dt: number): boolean {
    if (this.live === 0) { const last = this.stale; this.stale = false; return last; }
    this.stale = true;
    const { patches: p, positions, normals } = this;
    for (let i = 0; i < this.capacity; i++) {
      const o = i * 5, life = p[o + 4]!;
      if (life === 0) continue;
      const age = p[o + 3] = p[o + 3]! + dt, done = age >= life;
      if (done) { p[o + 4] = 0; this.live--; }
      const strength = done ? 0 : Math.min(1, age * 2.5) * Math.min(1, (life - age) / FADE), half = p[o + 2]! * (0.3 + 0.7 * (1 - Math.exp(-1.5 * age)));
      for (let k = 0; k < 4; k++) {
        const q = i * 12 + k * 3;
        positions[q] = p[o]! + (k === 1 || k === 2 ? half : -half);
        positions[q + 1] = this.level;
        positions[q + 2] = p[o + 1]! + (k >= 2 ? half : -half);
        normals[q] = strength; normals[q + 1] = i; normals[q + 2] = Math.min(1, age / life);
      }
    }
    return true;
  }

  clear(): void {
    this.stale ||= this.live > 0;
    this.live = 0;
    this.patches.fill(0);
    this.normals.fill(0);
  }
}

export function whiteWaterGeometry(pool: WhiteWater): AuraCustomGeometrySpec {
  const uvs = new Float32Array(pool.capacity * 8), indices = new Uint16Array(pool.capacity * 6);
  for (let i = 0; i < pool.capacity; i++) {
    const v = i * 4;
    uvs.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
    indices.set([v, v + 2, v + 1, v, v + 3, v + 2], i * 6);
  }
  return geometry.dynamic({ positions: pool.positions, normals: pool.normals, uvs, indices });
}

const VERTEX = /* glsl */ `
out vec2 vAt;
out vec3 vState;
out float vAhead;
void main() {
  vAt = uv;
  vState = normal;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  vAhead = gl_Position.w;
}`;

/** Both shader languages write this alike. */
const NEAR = `mix(${FOAM_NEAR.least.toFixed(2)}, 1.0, smoothstep(${FOAM_NEAR.thin.toFixed(1)}, ${FOAM_NEAR.full.toFixed(1)}, vAhead))`;

/** The lace is coarse (a few metres), so its holes do not flicker as the plane passes over. */
const FRAGMENT = /* glsl */ `
#include <a3d_noise>
in vec2 vAt;
in vec3 vState;
in float vAhead;
out vec4 outColor;
void main() {
  vec2 seed = vec2(vState.y * 7.3, vState.y * 3.1);
  float ragged = a3dFbm(vAt * 2.1 + seed, 3);
  float body = 1.0 - smoothstep(0.5, 0.86, length(vAt) + (ragged - 0.45) * 0.75);
  float lace = a3dFbm(vAt * 3.2 + seed * 1.7 + 9.0, 2);
  float open = mix(0.12, 0.75, vState.z);
  float cover = body * (1.0 - open * (1.0 - smoothstep(0.2, 0.55, lace))) * vState.x * 0.86 * ${NEAR};
  if (cover < 0.01) discard;
  outColor = vec4(foamTint * (0.86 + 0.28 * lace), cover);
}`;

const VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct FoamVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) at: vec2<f32>,
  @location(1) state: vec3<f32>,
  @location(2) ahead: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> FoamVarying {
  var out: FoamVarying;
  out.at = a_uv;
  out.state = a_normal;
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.ahead = clip.w;
  out.position = a3dRasterPosition(clip);
  return out;
}`);

const FRAGMENT_WGSL = wgslStage([WGSL_NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) vAt: vec2<f32>, @location(1) vState: vec3<f32>, @location(2) vAhead: f32) -> @location(0) vec4<f32> {
  let seed = vec2<f32>(vState.y * 7.3, vState.y * 3.1);
  let ragged = a3dFbm2(vAt * 2.1 + seed, 3);
  let body = 1.0 - smoothstep(0.5, 0.86, length(vAt) + (ragged - 0.45) * 0.75);
  let lace = a3dFbm2(vAt * 3.2 + seed * 1.7 + vec2<f32>(9.0), 2);
  let open = mix(0.12, 0.75, vState.z);
  let cover = body * (1.0 - open * (1.0 - smoothstep(0.2, 0.55, lace))) * vState.x * 0.86 * ${NEAR};
  if (cover < 0.01) { discard; }
  return vec4<f32>(aura.u_foamTint * (0.86 + 0.28 * lace), cover);
}`);

export const whiteWaterSpec = (): Parameters<typeof material.custom>[0] => ({
  glsl: { vertex: VERTEX, fragment: FRAGMENT },
  wgsl: { vertex: VERTEX_WGSL, fragment: FRAGMENT_WGSL },
  uniforms: { foamTint: { type: "color3", value: [...FOAM_TINT] } },
  side: "double",
  transparent: true,
  depthWrite: false
});
