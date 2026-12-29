/**
 * The puddles of the wet skies as one see-through layer over the road, so lane paint, repair patches and joints lie under the
 * water. It mirrors a painted street, not the rendered one: the look's own sky, the house fronts and every lamp globe at its
 * true place. One draw, no texture, nothing below the rim is shaded.
 */
import { material, primitives } from "@aura3d/engine";
import { WGSL_CLIP, WGSL_MATH, WGSL_NOISE, wgslStage } from "../../showcase-port-shared/wgsl-twins";
import type { SkyLook } from "./look";
import { PUDDLE_GLSL, PUDDLE_WGSL } from "./puddles";

export const WATER_ID = "sf-standing-water";
/** Height of the water over the road: above lane paint and joints, so nothing flickers through. */
export const WATER_Y = 0.036;
/** The layer's length and the view z of its middle, metres. */
const LENGTH = 130, MIDDLE_Z = -55;
const LAMP = { x: 10.8, y: 6.25, stride: 38 } as const;

/**
 * Flash safety (WCAG 2.3.1): in the oncoming lanes, left of the centre line, one vehicle after another crosses the same puddle in
 * front of the camera. Bright water, dark body, bright water: at dusk a tram and two cars did that six times a second. So there
 * the water keeps only `keep` of its reflection within `near` metres of the eye and all of it from `far` on. The player's own
 * side, where nothing drives through the picture, keeps the full reflection.
 */
export const ONCOMING_WATER = { keep: 0.3, near: 14, far: 26 } as const;
const calm = Object.fromEntries(Object.entries(ONCOMING_WATER).map(([k, v]) => [k, v.toFixed(2)])) as Record<keyof typeof ONCOMING_WATER, string>;

type Rgb = [number, number, number];
const linear = (hex: string): Rgb => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as Rgb;

/** What the water mirrors under a sky, linear colours. */
export function mirroredStreet(look: SkyLook): { readonly horizon: Rgb; readonly middle: Rgb; readonly top: Rgb; readonly front: Rgb; readonly lamp: Rgb } {
  // The look's horizon colour; higher up lighter than the drawn sky, or the water would be the colour of the road.
  if (look.id === "night") return { horizon: [0.13, 0.1, 0.1], middle: [0.075, 0.1, 0.17], top: [0.05, 0.075, 0.14], front: [0.09, 0.07, 0.06], lamp: [1.0, 0.56, 0.2] };
  const { horizon } = look.sky as { readonly horizon?: string };
  return { horizon: linear(horizon ?? "#f2a65e"), middle: [0.52, 0.4, 0.4], top: [0.22, 0.3, 0.44], front: [0.3, 0.21, 0.18], lamp: [0.95, 0.62, 0.32] };
}

const VERTEX = /* glsl */ `
out vec3 vWaterView;
out vec2 vWaterStreet;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWaterView = w.xyz;
  // a box primitive is one unit wide: the model matrix carries its size
  vWaterStreet = vec2(position.x * length(modelMatrix[0].xyz), position.z * length(modelMatrix[2].xyz) + u_streetZ);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAGMENT = /* glsl */ `
#include <a3d_math>
#include <a3d_noise>
in vec3 vWaterView;
in vec2 vWaterStreet;
out vec4 outColor;
${PUDDLE_GLSL}
void main() {
  vec2 p = vWaterStreet;
  vec3 toEye = cameraPosition - vWaterView;
  float away = length(toEye);
  float rim = sfPuddleDistance(p) + (a3dValueNoise(p * 4.3) - 0.5) * 0.1;
  float shown = 1.0 - smoothstep(70.0, 105.0, away);
  float damp = (1.0 - smoothstep(0.98, 1.3, rim)) * shown;
  if (damp < 0.01) discard;
  float water = 1.0 - smoothstep(0.94 - 0.003 * away, 1.0, rim);

  vec3 N = normalize(vec3(sin(p.x * 3.1 + u_waterTime * 0.9 + sin(p.y * 1.7)) * 0.012, 1.0, sin(p.y * 2.6 - u_waterTime * 0.7 + sin(p.x * 2.2)) * 0.012));
  vec3 V = toEye / max(away, 0.001);
  vec3 R = reflect(-V, N);
  float up = max(R.y, 0.0);
  vec3 seen = mix(mix(u_horizon, u_middle, smoothstep(0.06, 0.42, up)), u_top, smoothstep(0.38, 0.9, up));
  // house fronts 19.5 m either side; low ones, so that most of the water shows the sky
  float side = R.x < 0.0 ? -1.0 : 1.0;
  float reach = (19.5 * side - p.x) / (abs(R.x) < 0.001 ? 0.001 * side : R.x);
  float wallY = R.y * reach;
  float wallZ = p.y + R.z * reach;
  float roof = 7.0 + 6.0 * a3dHash21(vec2(floor(wallZ / 17.0), side));
  float panes = smoothstep(0.3, 0.4, abs(fract(wallY / 3.6) - 0.5)) * 0.5 + smoothstep(0.24, 0.32, abs(fract(wallZ / 3.2) - 0.5)) * 0.5;
  vec3 front = u_front * mix(0.8, 0.7 + 0.2 * panes, 1.0 - smoothstep(20.0, 70.0, reach));
  seen = mix(seen, front, (1.0 - smoothstep(roof - 0.6, roof + 0.6, wallY)) * (1.0 - smoothstep(110.0, 170.0, reach)));
  // lamp globes, drawn out into streaks by the ripples
  float glow = 0.0;
  float row = floor(p.y / ${LAMP.stride}.0);
  for (int i = 0; i < 4; i++) {
    for (int s = 0; s < 2; s++) {
      vec3 to = vec3(${LAMP.x} * (s == 0 ? -1.0 : 1.0) - p.x, ${LAMP.y}, (row - float(i)) * ${LAMP.stride}.0 - p.y);
      float along = max(dot(to, R), 0.0);
      vec3 miss = to - R * along;
      float across = length(miss.xz) / (0.3 + 0.022 * along);
      float high = miss.y / (2.0 + 0.14 * along);
      glow += exp(-across * across - high * high) * step(0.1, along);
    }
  }
  float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  vec3 mirror = seen * (0.6 + 0.35 * fresnel) + u_lamp * min(glow, 1.0) * 0.9 + vec3(0.006, 0.008, 0.01);
  mirror *= mix(1.0, mix(${calm.keep}, 1.0, smoothstep(${calm.near}, ${calm.far}, away)), step(p.x, 0.0));
  outColor = vec4(mix(vec3(0.012, 0.014, 0.018), a3dFinite(mirror), water), mix(0.5 * damp, 0.95 * shown, water));
}`;

const VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WaterVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) seen: vec3<f32>,
  @location(1) street: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> WaterVarying {
  var out: WaterVarying;
  let w = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.seen = w.xyz;
  out.street = vec2<f32>(a_position.x * length(aura.u_modelMatrix[0].xyz), a_position.z * length(aura.u_modelMatrix[2].xyz) + aura.u_streetZ);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

const FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_NOISE, PUDDLE_WGSL], /* wgsl */ `
@fragment fn fs_main(@location(0) view: vec3<f32>, @location(1) p: vec2<f32>) -> @location(0) vec4<f32> {
  let toEye = aura.u_cameraPosition - view;
  let away = length(toEye);
  let rim = sfPuddleDistance(p) + (a3dValueNoise2(p * 4.3) - 0.5) * 0.1;
  let shown = 1.0 - smoothstep(70.0, 105.0, away);
  let damp = (1.0 - smoothstep(0.98, 1.3, rim)) * shown;
  if (damp < 0.01) { discard; }
  let water = 1.0 - smoothstep(0.94 - 0.003 * away, 1.0, rim);

  let N = normalize(vec3<f32>(sin(p.x * 3.1 + aura.u_waterTime * 0.9 + sin(p.y * 1.7)) * 0.012, 1.0, sin(p.y * 2.6 - aura.u_waterTime * 0.7 + sin(p.x * 2.2)) * 0.012));
  let V = toEye / max(away, 0.001);
  let R = reflect(-V, N);
  let up = max(R.y, 0.0);
  var seen = mix(mix(aura.u_horizon, aura.u_middle, smoothstep(0.06, 0.42, up)), aura.u_top, smoothstep(0.38, 0.9, up));
  let side = select(1.0, -1.0, R.x < 0.0);
  let reach = (19.5 * side - p.x) / select(R.x, 0.001 * side, abs(R.x) < 0.001);
  let wallY = R.y * reach;
  let wallZ = p.y + R.z * reach;
  let roof = 7.0 + 6.0 * a3dHash21(vec2<f32>(floor(wallZ / 17.0), side));
  let panes = smoothstep(0.3, 0.4, abs(fract(wallY / 3.6) - 0.5)) * 0.5 + smoothstep(0.24, 0.32, abs(fract(wallZ / 3.2) - 0.5)) * 0.5;
  let front = aura.u_front * mix(0.8, 0.7 + 0.2 * panes, 1.0 - smoothstep(20.0, 70.0, reach));
  seen = mix(seen, front, (1.0 - smoothstep(roof - 0.6, roof + 0.6, wallY)) * (1.0 - smoothstep(110.0, 170.0, reach)));
  var glow = 0.0;
  let row = floor(p.y / ${LAMP.stride}.0);
  for (var i = 0; i < 4; i = i + 1) {
    for (var s = 0; s < 2; s = s + 1) {
      let to = vec3<f32>(${LAMP.x} * select(1.0, -1.0, s == 0) - p.x, ${LAMP.y}, (row - f32(i)) * ${LAMP.stride}.0 - p.y);
      let along = max(dot(to, R), 0.0);
      let miss = to - R * along;
      let across = length(miss.xz) / (0.3 + 0.022 * along);
      let high = miss.y / (2.0 + 0.14 * along);
      glow = glow + exp(-across * across - high * high) * step(0.1, along);
    }
  }
  let fresnel = a3dPow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  var mirror = seen * (0.6 + 0.35 * fresnel) + aura.u_lamp * min(glow, 1.0) * 0.9 + vec3<f32>(0.006, 0.008, 0.01);
  mirror = mirror * mix(1.0, mix(${calm.keep}, 1.0, smoothstep(${calm.near}, ${calm.far}, away)), step(p.x, 0.0));
  return vec4<f32>(mix(vec3<f32>(0.012, 0.014, 0.018), a3dFinite3(mirror), vec3<f32>(water)), mix(0.5 * damp, 0.95 * shown, water));
}`);

export function standingWaterMaterial(look: SkyLook) {
  const m = mirroredStreet(look);
  return material.custom({
    glsl: { vertex: VERTEX, fragment: FRAGMENT },
    wgsl: { vertex: VERTEX_WGSL, fragment: FRAGMENT_WGSL },
    uniforms: {
      u_horizon: { type: "vec3", value: m.horizon }, u_middle: { type: "vec3", value: m.middle }, u_top: { type: "vec3", value: m.top },
      u_front: { type: "vec3", value: m.front }, u_lamp: { type: "vec3", value: m.lamp },
      u_streetZ: { type: "f32", value: MIDDLE_Z }, u_waterTime: { type: "f32", value: 0 }
    },
    transparent: true,
    depthWrite: false
  });
}

export const standingWaterNode = (look: SkyLook) =>
  primitives.box({ name: WATER_ID, size: [21.4, 0.002, LENGTH], material: standingWaterMaterial(look), castShadow: false, receiveShadow: false }).position(0, WATER_Y, MIDDLE_Z).runtime({ id: WATER_ID, mutable: true });

/**
 * Everything see-through over the street is drawn after the water. The engine sorts blended nodes by the distance of their
 * origin, and a node that scrolls with the street has its origin far away: the water would have covered the spray.
 *
 * Only see-through nodes take the order. An opaque one (the spray's drops) drawn after the blended water would pull the water
 * into the opaque phase, and the renderer then refuses the frame on WebGPU (RENDER_ORDER_PHASE_CONFLICT). Opaque drops need no
 * order: they write depth and the water never covers them.
 */
export function drawOverWater(nodes: { get(id: string): { renderOrder?: number } | undefined }, ids: readonly string[]): void {
  if (!nodes.get(WATER_ID)) return;
  for (const id of ids) {
    if (isOpaqueSplash(id)) continue;
    const node = nodes.get(id);
    if (node && node.renderOrder !== 2) node.renderOrder = 2;
  }
}

/** The one opaque node of a splash runtime (examples/shared/liquid-splash.ts): its falling drops. */
export const isOpaqueSplash = (id: string): boolean => id.endsWith("-beads");

interface WaterNode { setPosition(x: number, y: number, z: number): unknown; setUniform?(name: string, value: number): unknown }
/** `streetZ`: world z at the view's z = 0. The offsets are those of every road strip. */
export function placeStandingWater(node: WaterNode | undefined, streetZ: number, x: number, y: number, z: number, seconds: number): void {
  if (!node) return;
  node.setPosition(x, y + WATER_Y, MIDDLE_Z + z);
  node.setUniform?.("u_streetZ", streetZ + MIDDLE_Z);
  node.setUniform?.("u_waterTime", seconds);
}
