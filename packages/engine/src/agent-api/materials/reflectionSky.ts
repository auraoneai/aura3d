import type { AuraCustomMaterialSpec, AuraMaterialSpec, AuraTextureRef, AuraVec3 } from "../nodes/types.js";
import { assertAuraCustomMaterialSpec } from "./customSpec.js";

/** A directional sky gradient with a single sun. Colors are linear RGB and may exceed one. */
export interface SkyDomeOptions {
  readonly sunDirection: AuraVec3;
  readonly sunRadiance: AuraVec3;
  /** Larger exponents produce a smaller sun disk. */
  readonly sunPower: number;
  readonly horizon: AuraVec3;
  readonly zenith: AuraVec3;
  /** Positive gradient exponent, default 0.5. */
  readonly falloff?: number;
}

/** World-space ripples on a horizontal mesh. Each wave is [radians/metre, radians/second, amplitude in metres]. */
export interface RippleOptions extends SkyDomeOptions {
  readonly waveX: AuraVec3;
  readonly waveZ: AuraVec3;
  /** Underlying linear RGB when viewed straight down. */
  readonly color: AuraVec3;
  /** Red and green channels provide separate horizontal normal components. */
  readonly noiseMap: AuraTextureRef;
  /** Noise texture repeats per metre and second layer frequency multiplier. */
  readonly scale: number;
  readonly detail: number;
  /** Signed texture offsets per second for the X and Z layers respectively. */
  readonly scroll: readonly [number, number];
  readonly strength: number;
  /** Reflection at normal incidence, between zero and one. Default 0.25. */
  readonly reflectance?: number;
  /** Positive exponent of the grazing angle term. Default 4. */
  readonly fresnelPower?: number;
}

function skyUniforms(options: SkyDomeOptions) {
  const { sunDirection, sunRadiance, sunPower, horizon, zenith, falloff = 0.5 } = options;
  if (!(Math.hypot(...sunDirection) > 0) || !(sunPower > 0) || !(falloff > 0)) {
    throw new RangeError("A sky needs a nonzero sunDirection and positive sunPower and falloff");
  }
  return {
    sunDirection: { type: "vec3", value: [...sunDirection] },
    sunRadiance: { type: "vec3", value: [...sunRadiance] },
    sunPower: { type: "f32", value: sunPower },
    horizon: { type: "vec3", value: [...horizon] },
    zenith: { type: "vec3", value: [...zenith] },
    falloff: { type: "f32", value: falloff }
  } as const;
}

const gradient = `
vec3 skyGradient(vec3 d) {
  return mix(horizon, zenith, pow(max(d.y, 0.0), falloff));
}
vec3 skySun(vec3 d) {
  return sunRadiance * pow(max(dot(d, normalize(sunDirection)), 0.0), sunPower);
}`;

const gradientGPU = `
fn skyGradient(d: vec3f) -> vec3f {
  return mix(aura.u_horizon, aura.u_zenith, pow(max(d.y, 0.0), aura.u_falloff));
}
fn skySun(d: vec3f) -> vec3f {
  return aura.u_sunRadiance * pow(max(dot(d, normalize(aura.u_sunDirection)), 0.0), aura.u_sunPower);
}`;

const vertexGPU = (displacement: string, varying: string) => `
override a3dZeroToOneProjection: bool = false;
struct VertexOutput { @builtin(position) clip: vec4f, @location(0) varyingValue: vec3f }
@vertex fn vs_main(@location(0) position: vec3f) -> VertexOutput {
  var world = aura.u_modelMatrix * vec4f(position, 1.0);
  ${displacement}
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * world;
  let depth = select((clip.z + clip.w) * 0.5, clip.z, a3dZeroToOneProjection);
  return VertexOutput(vec4f(clip.xy, depth, clip.w), ${varying});
}`;

/** Paint the inside of a sky sphere, keeping the depth buffer available for other geometry. */
export function skyDomeMaterial(options: SkyDomeOptions): AuraMaterialSpec {
  const custom: AuraCustomMaterialSpec = {
    side: "back", depthWrite: false, uniforms: skyUniforms(options),
    glsl: {
      vertex: `
out vec3 vDir;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vDir = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
      fragment: `${gradient}
in vec3 vDir;
out vec4 outColor;
void main() {
  vec3 d = normalize(vDir);
  outColor = vec4(skyGradient(d) + skySun(d), 1.0);
}`
    },
    wgsl: {
      vertex: vertexGPU("", "world.xyz - aura.u_cameraPosition"),
      fragment: `${gradientGPU}
@fragment fn fs_main(@location(0) direction: vec3f) -> @location(0) vec4f {
  let d = normalize(direction);
  return vec4f(skyGradient(d) + skySun(d), 1.0);
}`
    }
  };
  assertAuraCustomMaterialSpec(custom, "skyDomeMaterial");
  return { kind: "custom", custom };
}

/** Reflect a procedural sky with two crossing waves. Advance the waterTime uniform in seconds. */
export function rippleMaterial(options: RippleOptions): AuraMaterialSpec {
  const { waveX, waveZ, color, noiseMap, scale, detail, scroll, strength, reflectance = 0.25, fresnelPower = 4 } = options;
  if (!(scale > 0 && detail > 0 && strength >= 0 && reflectance >= 0 && reflectance <= 1 && fresnelPower > 0)) {
    throw new RangeError("Invalid ripple scale, detail, strength, reflectance or fresnelPower");
  }
  if (!noiseMap) throw new TypeError("rippleMaterial requires a noiseMap");
  const custom: AuraCustomMaterialSpec = {
    uniforms: {
      ...skyUniforms(options),
      waveX: { type: "vec3", value: [...waveX] },
      waveZ: { type: "vec3", value: [...waveZ] },
      waterColor: { type: "vec3", value: [...color] },
      noiseMap: { type: "texture2d", value: noiseMap },
      noiseScroll: { type: "vec2", value: [...scroll] },
      noiseScale: { type: "f32", value: scale },
      noiseDetail: { type: "f32", value: detail },
      noiseStrength: { type: "f32", value: strength },
      reflectance: { type: "f32", value: reflectance },
      fresnelPower: { type: "f32", value: fresnelPower },
      waterTime: { type: "f32", value: 0 }
    },
    glsl: {
      vertex: `
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vWorld.y += sin(vWorld.x * waveX.x + waterTime * waveX.y) * waveX.z
            + sin(vWorld.z * waveZ.x + waterTime * waveZ.y) * waveZ.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`,
      fragment: `${gradient}
in vec3 vWorld;
out vec4 outColor;
void main() {
  vec2 uv = vWorld.xz * noiseScale;
  float x = texture(noiseMap, fract(uv + vec2(waterTime * noiseScroll.x, 0.0))).r;
  float z = texture(noiseMap, fract(uv * noiseDetail + vec2(0.0, waterTime * noiseScroll.y))).g;
  vec3 n = normalize(vec3((x - 0.5) * noiseStrength, 1.0, (z - 0.5) * noiseStrength));
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 r = reflect(-v, n);
  float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), fresnelPower);
  vec3 tint = mix(waterColor, skyGradient(r), reflectance + (1.0 - reflectance) * fres);
  outColor = vec4(tint + skySun(r), 1.0);
}`
    },
    wgsl: {
      vertex: vertexGPU(`
  let x = aura.u_waveX;
  let z = aura.u_waveZ;
  world.y += sin(world.x * x.x + aura.u_waterTime * x.y) * x.z
           + sin(world.z * z.x + aura.u_waterTime * z.y) * z.z;`, "world.xyz"),
      fragment: `${gradientGPU}
@fragment fn fs_main(@location(0) world: vec3f) -> @location(0) vec4f {
  let uv = world.xz * aura.u_noiseScale;
  let scroll = aura.u_waterTime * aura.u_noiseScroll;
  let x = textureSample(u_noiseMapTexture, u_noiseMapSampler, fract(uv + vec2f(scroll.x, 0.0))).r;
  let z = textureSample(u_noiseMapTexture, u_noiseMapSampler, fract(uv * aura.u_noiseDetail + vec2f(0.0, scroll.y))).g;
  let n = normalize(vec3f((x - 0.5) * aura.u_noiseStrength, 1.0, (z - 0.5) * aura.u_noiseStrength));
  let v = normalize(aura.u_cameraPosition - world);
  let r = reflect(-v, n);
  let fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), aura.u_fresnelPower);
  let tint = mix(aura.u_waterColor, skyGradient(r), aura.u_reflectance + (1.0 - aura.u_reflectance) * fres);
  return vec4f(tint + skySun(r), 1.0);
}`
    }
  };
  assertAuraCustomMaterialSpec(custom, "rippleMaterial");
  return { kind: "custom", custom };
}
