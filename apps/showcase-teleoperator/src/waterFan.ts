/**
 * The water fan a tyre throws up, drawn as streaks of spray. The splash system moves a sheet (examples/shared/liquid-splash.ts)
 * and draws it as a lit, nearly solid surface: its unlit side came out dark, and its folds and waved rim had hard outlines, like
 * broken glass. This puts one soft streak on every point of the same moving sheet, turned to the camera and drawn along the
 * water's path, unlit in the mist's colour. So the fan keeps its size and motion but has no faces, folds or edges; towards the
 * top the streaks thin out and leave drops. One draw per fan, as before.
 */
import { geometry, material, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import { WGSL_CLIP, WGSL_NOISE, wgslStage } from "../../showcase-port-shared/wgsl-twins";

type Rgb = readonly [number, number, number];
/** The mist's colour, a little cooler and no brighter. */
export const fanTint = ([r, g, b]: Rgb): [number, number, number] => [r * 0.86, g * 0.95, b];
/** Half width and half length of a streak in metres; cover of its film at the foot and at the rim, and of its drops. */
export const FAN = { width: 0.29, length: 0.44, foot: 0.48, rim: 0.15, drops: 0.55 } as const;
const n = (value: number): string => value.toFixed(3);

// position: the streak's centre. normal: its half axis in metres. uv: the corner (0..0.5) plus whole numbers, x a seed and y the
// row from the rim.
const VERTEX = /* glsl */ `
out vec2 vStreak;
out vec2 vStreakKind;
out float vStreakHeight;
out float vStreakNear;
void main() {
  vStreak = fract(uv) * 4.0 - 1.0;
  vStreakKind = floor(uv);
  vec3 centre = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 toEye = normalize(cameraPosition - centre);
  vec3 across = cross(normal, toEye);
  across = length(across) > 0.001 ? normalize(across) : vec3(1.0, 0.0, 0.0);
  vec3 along = cross(toEye, across);
  vec3 corner = across * vStreak.x * ${n(FAN.width)} + along * vStreak.y * max(abs(dot(normal, along)), ${n(FAN.width)});
  vStreakHeight = position.y + corner.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(centre + corner, 1.0);
  // a streak right at the lens would cover the frame
  vStreakNear = smoothstep(1.2, 3.0, gl_Position.w);
}`;

const FRAGMENT = /* glsl */ `
#include <a3d_noise>
in vec2 vStreak;
in vec2 vStreakKind;
in float vStreakHeight;
in float vStreakNear;
out vec4 outColor;
void main() {
  // whole numbers again: interpolation leaves a tiny error, and the hashes below magnify it
  vec2 kind = floor(vStreakKind + 0.5);
  float high = 1.0 - kind.y / fanRows;
  float torn = a3dValueNoise(vec2(vStreak.x * 2.6 + kind.x * 7.3, vStreak.y * 1.1 + kind.y * 3.7));
  float film = (1.0 - smoothstep(0.1, 1.0, length(vStreak))) * smoothstep(0.1, 0.8, torn) * mix(${n(FAN.foot)}, ${n(FAN.rim)}, high);
  float drops = 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 key = kind + vec2(float(i) * 17.3, float(i) * 5.1);
    vec2 at = vec2(a3dHash21(key), a3dHash21(key + 31.7)) * 1.4 - 0.7;
    float size = mix(0.07, 0.2, a3dHash21(key + 11.9));
    drops = max(drops, 1.0 - smoothstep(size * 0.4, size, length((vStreak - at) * vec2(1.0, 1.4))));
  }
  float a = max(film, drops * ${n(FAN.drops)} * smoothstep(0.1, 0.7, high)) * smoothstep(0.0, 0.2, vStreakHeight) * vStreakNear * fanFade;
  if (a < 0.004) discard;
  outColor = vec4(fanColor * (0.86 + 0.14 * torn), a);
}`;

const VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct StreakVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) streak: vec2<f32>,
  @location(1) kind: vec2<f32>,
  @location(2) height: f32,
  @location(3) near: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> StreakVarying {
  var out: StreakVarying;
  out.streak = fract(a_uv) * 4.0 - vec2<f32>(1.0);
  out.kind = floor(a_uv);
  let centre = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  let toEye = normalize(aura.u_cameraPosition - centre);
  let flat = cross(a_normal, toEye);
  var across = vec3<f32>(1.0, 0.0, 0.0);
  if (length(flat) > 0.001) { across = normalize(flat); }
  let along = cross(toEye, across);
  let corner = across * out.streak.x * ${n(FAN.width)} + along * out.streak.y * max(abs(dot(a_normal, along)), ${n(FAN.width)});
  out.height = a_position.y + corner.y;
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(centre + corner, 1.0);
  out.near = smoothstep(1.2, 3.0, clip.w);
  out.position = a3dRasterPosition(clip);
  return out;
}`);

const FRAGMENT_WGSL = wgslStage([WGSL_NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) streak: vec2<f32>, @location(1) kindIn: vec2<f32>, @location(2) height: f32, @location(3) near: f32) -> @location(0) vec4<f32> {
  let kind = floor(kindIn + 0.5);
  let high = 1.0 - kind.y / aura.u_fanRows;
  let torn = a3dValueNoise2(vec2<f32>(streak.x * 2.6 + kind.x * 7.3, streak.y * 1.1 + kind.y * 3.7));
  let film = (1.0 - smoothstep(0.1, 1.0, length(streak))) * smoothstep(0.1, 0.8, torn) * mix(${n(FAN.foot)}, ${n(FAN.rim)}, high);
  var drops = 0.0;
  for (var i = 0; i < 3; i = i + 1) {
    let key = kind + vec2<f32>(f32(i) * 17.3, f32(i) * 5.1);
    let at = vec2<f32>(a3dHash21(key), a3dHash21(key + 31.7)) * 1.4 - 0.7;
    let size = mix(0.07, 0.2, a3dHash21(key + 11.9));
    drops = max(drops, 1.0 - smoothstep(size * 0.4, size, length((streak - at) * vec2<f32>(1.0, 1.4))));
  }
  let a = max(film, drops * ${n(FAN.drops)} * smoothstep(0.1, 0.7, high)) * smoothstep(0.0, 0.2, height) * near * aura.u_fanFade;
  if (a < 0.004) { discard; }
  return vec4<f32>(aura.u_fanColor * (0.86 + 0.14 * torn), a);
}`);

export const waterFanMaterial = (mist: Rgb, rows = 6) => material.custom({
  glsl: { vertex: VERTEX, fragment: FRAGMENT },
  wgsl: { vertex: VERTEX_WGSL, fragment: FRAGMENT_WGSL },
  uniforms: { fanColor: { type: "color3", value: fanTint(mist) }, fanFade: { type: "f32", value: 0 }, fanRows: { type: "f32", value: Math.max(1, rows - 1) } },
  side: "double", transparent: true, depthWrite: false
});

export interface WaterFan {
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  /** Four corners a streak: its centre and its half axis. */
  readonly centres: Float32Array;
  readonly axes: Float32Array;
  /** Puts the streaks on the sheet's points (columns first, rows from the rim down). */
  follow(sheet: Float32Array): void;
}

/** A fan under the node id the splash system writes to. `index` varies its pattern. */
export function createWaterFan(id: string, index: number, columns: number, rows: number, mist: Rgb): WaterFan {
  const points = (columns + 1) * rows, centres = new Float32Array(points * 12), axes = new Float32Array(points * 12), uvs = new Float32Array(points * 8), indices = new Uint16Array(points * 6);
  for (let i = 0; i < points; i++) {
    const seed = Math.floor(i / rows) + index * 40, row = i % rows;
    uvs.set([seed, row, seed + 0.5, row, seed + 0.5, row + 0.5, seed, row + 0.5], i * 8);
    indices.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const node = geometry.custom(geometry.dynamic({ positions: centres, normals: axes, uvs, indices }), {
    name: id, material: waterFanMaterial(mist, rows), castShadow: false, receiveShadow: false, frustumCulled: false
  }).position(0, -999, 0).runtime({ id, mutable: true });
  return {
    node, centres, axes,
    follow(sheet) {
      for (let i = 0; i < points; i++) {
        const row = i % rows, up = (row === 0 ? i : i - 1) * 3, down = (row === rows - 1 ? i : i + 1) * 3;
        let ax = sheet[up]! - sheet[down]!, ay = sheet[up + 1]! - sheet[down + 1]!, az = sheet[up + 2]! - sheet[down + 2]!;
        const length = Math.hypot(ax, ay, az), k = length > 1e-4 ? FAN.length / length : 0;
        ax *= k; ay = length > 1e-4 ? ay * k : FAN.length; az *= k;
        for (let corner = 0; corner < 4; corner++) {
          const o = i * 12 + corner * 3;
          centres[o] = sheet[i * 3]!; centres[o + 1] = sheet[i * 3 + 1]!; centres[o + 2] = sheet[i * 3 + 2]!;
          axes[o] = ax; axes[o + 1] = ay; axes[o + 2] = az;
        }
      }
    }
  };
}
