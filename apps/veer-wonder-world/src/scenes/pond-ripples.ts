// Slow rings that spread over a storybook pond, as if a drop had fallen in. A displaced height field computed in the
// vertex and fragment shaders (paired GLSL + WGSL), not a fluid simulation: one draw per pond, and the CPU only holds
// the node's pose. Every ring grows from nothing and fades to nothing, so the loop has no jump and nothing flashes.

import { geometry, material, type AuraColor, type AuraMaterialSpec, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import type { WorldAnimatedNodeSpec } from "./worlds.js";

export type PondRippleTier = "full" | "mobile" | "off";

/** Rings and segments of the disc mesh. `off` (reduced motion) adds no node at all. */
export const POND_RIPPLE_BUDGETS: Readonly<Record<PondRippleTier, { readonly rings: number; readonly segments: number }>> = {
  full: { rings: 26, segments: 56 },
  mobile: { rings: 14, segments: 32 },
  off: { rings: 0, segments: 0 }
};

export function pondRippleTier(options: { readonly reducedMotion: boolean; readonly mobile?: boolean }): PondRippleTier {
  if (options.reducedMotion) return "off";
  return options.mobile === true ? "mobile" : "full";
}

/** Where drops fall, in pond radii from the middle, and each one's offset in the shared cycle. */
export const POND_DROPS = [
  { x: 0.18, z: 0.2, phase: 0 },
  { x: -0.42, z: -0.12, phase: 0.37 },
  { x: 0.4, z: -0.36, phase: 0.71 }
] as const;
/** Seconds from one drop to the next at the same place. */
export const POND_RIPPLE_PERIOD_SEC = 6.5;
/** Tallest crest, in metres. */
export const POND_RIPPLE_HEIGHT_M = 0.009;
/** How far the rings lie above the water: clear of its own wavelets (0.0088 m), so the two surfaces never cross. */
export const POND_RIPPLE_LIFT_M = 0.019;
/** Highest opacity a crest or trough reaches. */
export const POND_RIPPLE_MAX_ALPHA = 0.5;
const REACH = 1.05;
const WAVES = 26;

const saturate = (v: number): number => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number): number => {
  const t = saturate((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The shaders' height function, -1..1 before scaling, at a point in pond radii. For tests. */
export function pondRippleHeight(x: number, z: number, timeSec: number): number {
  let height = 0;
  for (const drop of POND_DROPS) {
    const cycle = timeSec / POND_RIPPLE_PERIOD_SEC + drop.phase;
    const age = cycle - Math.floor(cycle);
    const away = Math.hypot(x - drop.x, z - drop.z) - age * REACH;
    const width = 0.1 + 0.12 * age;
    height += smooth(0, 0.14, age) * (1 - age) ** 2 * Math.cos(away * WAVES) * Math.exp(-(away * away) / (width * width));
  }
  return height * (1 - smooth(0.8, 0.98, Math.hypot(x, z)));
}

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

const HEIGHT_GLSL = `
float pondDrop(vec2 p, vec2 at, float phase, float t) {
  float age = fract(t / ${f(POND_RIPPLE_PERIOD_SEC)} + phase);
  float away = length(p - at) - age * ${f(REACH)};
  float width = 0.1 + 0.12 * age;
  return smoothstep(0.0, 0.14, age) * (1.0 - age) * (1.0 - age) * cos(away * ${f(WAVES)}) * exp(-(away * away) / (width * width));
}
float pondHeight(vec2 p, float t) {
  float h = ${POND_DROPS.map((d) => `pondDrop(p, vec2(${f(d.x)}, ${f(d.z)}), ${f(d.phase)}, t)`).join(" + ")};
  return h * (1.0 - smoothstep(0.8, 0.98, length(p)));
}`;

const HEIGHT_WGSL = `
fn pondDrop(p: vec2<f32>, at: vec2<f32>, phase: f32, t: f32) -> f32 {
  let age = fract(t / ${f(POND_RIPPLE_PERIOD_SEC)} + phase);
  let away = length(p - at) - age * ${f(REACH)};
  let width = 0.1 + 0.12 * age;
  return smoothstep(0.0, 0.14, age) * (1.0 - age) * (1.0 - age) * cos(away * ${f(WAVES)}) * exp(-(away * away) / (width * width));
}
fn pondHeight(p: vec2<f32>, t: f32) -> f32 {
  let h = ${POND_DROPS.map((d) => `pondDrop(p, vec2<f32>(${f(d.x)}, ${f(d.z)}), ${f(d.phase)}, t)`).join(" + ")};
  return h * (1.0 - smoothstep(0.8, 0.98, length(p)));
}`;

const VERTEX_GLSL = `${HEIGHT_GLSL}
out vec2 vPond;
out vec3 vPondWorld;
void main() {
  vPond = position.xz;
  vec4 world = modelMatrix * vec4(position, 1.0);
  world.y += pondHeight(vPond, uTime) * ${f(POND_RIPPLE_HEIGHT_M)};
  vPondWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const FRAGMENT_GLSL = `${HEIGHT_GLSL}
in vec2 vPond;
in vec3 vPondWorld;
out vec4 outColor;
void main() {
  float h = pondHeight(vPond, uTime);
  float dx = pondHeight(vPond + vec2(0.012, 0.0), uTime) - h;
  float dz = pondHeight(vPond + vec2(0.0, 0.012), uTime) - h;
  vec3 n = normalize(vec3(-dx * 9.0, 1.0, -dz * 9.0));
  vec3 view = normalize(cameraPosition - vPondWorld);
  float sun = pow(max(dot(n, normalize(vec3(0.42, 0.78, 0.46) + view)), 0.0), 40.0);
  float lit = clamp(0.5 + 0.5 * h + 0.35 * sun * abs(h), 0.0, 1.0);
  outColor = vec4(mix(troughColor, crestColor, lit), clamp(abs(h) * 0.85, 0.0, ${f(POND_RIPPLE_MAX_ALPHA)}));
}`;

const VERTEX_WGSL = `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
${HEIGHT_WGSL}
struct PondOut {
  @builtin(position) position: vec4<f32>,
  @location(0) pond: vec2<f32>,
  @location(1) world: vec3<f32>,
};
@vertex
fn vs_main(@location(0) position: vec3<f32>) -> PondOut {
  var out: PondOut;
  out.pond = position.xz;
  var world = aura.u_modelMatrix * vec4<f32>(position, 1.0);
  world.y = world.y + pondHeight(out.pond, aura.u_time) * ${f(POND_RIPPLE_HEIGHT_M)};
  out.world = world.xyz;
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * world;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const FRAGMENT_WGSL = `/* @aura3d-bindings */
${HEIGHT_WGSL}
@fragment
fn fs_main(@location(0) pond: vec2<f32>, @location(1) world: vec3<f32>) -> @location(0) vec4<f32> {
  let h = pondHeight(pond, aura.u_time);
  let dx = pondHeight(pond + vec2<f32>(0.012, 0.0), aura.u_time) - h;
  let dz = pondHeight(pond + vec2<f32>(0.0, 0.012), aura.u_time) - h;
  let n = normalize(vec3<f32>(-dx * 9.0, 1.0, -dz * 9.0));
  let view = normalize(aura.u_cameraPosition - world);
  let sun = pow(max(dot(n, normalize(vec3<f32>(0.42, 0.78, 0.46) + view)), 0.0), 40.0);
  let lit = clamp(0.5 + 0.5 * h + 0.35 * sun * abs(h), 0.0, 1.0);
  return vec4<f32>(mix(aura.u_troughColor, aura.u_crestColor, lit), clamp(abs(h) * 0.85, 0.0, ${f(POND_RIPPLE_MAX_ALPHA)}));
}`;

export function pondRippleMaterial(crest: AuraColor = "#F2FCFF", trough: AuraColor = "#1F7EA6"): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: VERTEX_GLSL, fragment: FRAGMENT_GLSL },
    wgsl: { vertex: VERTEX_WGSL, fragment: FRAGMENT_WGSL },
    uniforms: { crestColor: { type: "color3", value: crest }, troughColor: { type: "color3", value: trough } },
    transparent: true,
    depthWrite: false
  });
}

/** A flat unit disc facing up, fine enough to carry the rings. */
function rippleDisc(rings: number, segments: number) {
  const positions: number[] = [0, 0, 0];
  const indices: number[] = [];
  for (let r = 1; r <= rings; r += 1) {
    for (let s = 0; s < segments; s += 1) {
      const a = (s / segments) * Math.PI * 2;
      positions.push((Math.cos(a) * r) / rings, 0, (Math.sin(a) * r) / rings);
    }
  }
  for (let s = 0; s < segments; s += 1) {
    const next = (s + 1) % segments;
    indices.push(0, 1 + next, 1 + s);
    for (let r = 1; r < rings; r += 1) {
      const a = 1 + (r - 1) * segments;
      const b = a + segments;
      indices.push(a + s, a + next, b + s, a + next, b + next, b + s);
    }
  }
  const normals = positions.map((_, i) => (i % 3 === 1 ? 1 : 0));
  return geometry.define({ positions, normals, indices });
}

export interface PondRippleOptions {
  readonly id: string;
  readonly center: readonly [number, number];
  readonly radius: number;
  /** Height of the water surface the rings lie on. */
  readonly height: number;
  readonly reducedMotion: boolean;
  readonly mobile?: boolean;
}

/** The ripple node and the pose that hides it if reduced motion is switched on while the world is showing. */
export function buildPondRipples(options: PondRippleOptions): { readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[]; readonly animated: readonly WorldAnimatedNodeSpec[] } {
  const { rings, segments } = POND_RIPPLE_BUDGETS[pondRippleTier(options)];
  if (rings === 0) return { nodes: [], animated: [] };
  const at = [options.center[0], options.height + POND_RIPPLE_LIFT_M, options.center[1]] as const;
  const scale = [options.radius, 1, options.radius] as const;
  const pose = { position: at, scale };
  return {
    nodes: [
      geometry
        .custom(rippleDisc(rings, segments), { name: options.id, material: pondRippleMaterial(), castShadow: false, receiveShadow: false })
        .position(at[0], at[1], at[2])
        .scale(scale)
        .runtime({ id: options.id, tags: ["diorama", "pond-ripples"], mutable: true })
    ],
    animated: [{ id: options.id, restPosition: at, restScale: [1e-4, 1e-4, 1e-4], sample: () => pose }]
  };
}
