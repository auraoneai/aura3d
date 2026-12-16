/**
 * Volumetric 3D raymarched flame & smoke shader (dual WebGL2 GLSL ES 3.00 + WebGPU WGSL).
 *
 * Adapted from `patch/fire` (https://git.patch.gg/patch/fire.git), MIT License, Copyright (c) 2026 Patch.
 * Zero textures, zero sprites, zero external assets — pure procedural 3D SDF flame tongues,
 * seamless periodic PCG3D gradient noise wrapping in Y over a 16-second loop, blackbody HDR
 * emission ramp, blue gas/wick foot core, and absorbing volumetric smoke in a single forward pass.
 */

/** Loop period in seconds: phase = fract(time * speed / 16 + phaseOffset) closes seamlessly. */
export const VOLUMETRIC_FIRE_LOOP_SECONDS = 16;

const TAU = Math.PI * 2;

export type VolumetricFireKind = "campfire" | "torch" | "bonfire" | "jet" | "candle" | "brazier";

export const VOLUMETRIC_FIRE_KINDS: readonly VolumetricFireKind[] = [
  "campfire",
  "torch",
  "bonfire",
  "jet",
  "candle",
  "brazier"
] as const;

export interface VolumetricFireRowsShape {
  readonly apart: number;
  readonly x: number;
  readonly z: number;
  readonly out: number;
}

export interface VolumetricFireOnShape {
  readonly radius: number;
  readonly tall: number;
  readonly flare?: number;
  readonly body?: number;
  readonly climb?: number;
  readonly halfWidth?: number;
  readonly halfDepth?: number;
  readonly rows?: VolumetricFireRowsShape;
}

export interface VolumetricFirePreset {
  readonly size: number;
  readonly width: number;
  readonly height: number;
  readonly spread: number;
  readonly light: number;
  readonly lightColor: string;
  readonly smoke: number;
  readonly calm?: number;
  readonly heat?: number;
  readonly blue?: number;
  readonly blueFoot?: number;
  readonly soot?: number;
  readonly repeat?: number;
  readonly halfWidth?: number;
  readonly halfDepth?: number;
  readonly on?: VolumetricFireOnShape;
}

/** Tuned volumetric fire presets derived from MIT `patch/fire` (`FIRE_TYPES`). */
export const VOLUMETRIC_FIRE_PRESETS: Readonly<Record<VolumetricFireKind, VolumetricFirePreset>> = Object.freeze({
  campfire: Object.freeze({
    size: 1.0,
    width: 1.0,
    height: 1.0,
    spread: 1.0,
    light: 1.0,
    lightColor: "#ff8f45",
    smoke: 0.85
  }),
  torch: Object.freeze({
    size: 0.34,
    width: 0.66,
    height: 1.02,
    spread: 0.48,
    light: 1.15,
    lightColor: "#ff8f45",
    smoke: 0.65,
    on: Object.freeze({ radius: 0.15, tall: 0.62, flare: 0.3, body: 1.42, climb: 1.0 })
  }),
  bonfire: Object.freeze({
    size: 2.0,
    width: 1.0,
    height: 1.38,
    spread: 0.6,
    light: 1.25,
    lightColor: "#ff8f45",
    smoke: 1.05,
    on: Object.freeze({
      radius: 0.02,
      tall: 0.88,
      flare: 0,
      body: 1.0,
      climb: 0,
      halfWidth: 0.27,
      halfDepth: 0.27,
      rows: Object.freeze({ apart: 0.205, x: 0.05, z: 0.1525, out: 0.13 })
    })
  }),
  jet: Object.freeze({
    size: 0.32,
    width: 1.0,
    height: 1.0,
    spread: 0.24,
    light: 2.6,
    lightColor: "#9dbcff",
    smoke: 0.0,
    calm: 1.0,
    blue: 1.0,
    on: Object.freeze({ radius: 0.082, tall: 1.12 })
  }),
  candle: Object.freeze({
    size: 0.056,
    width: 0.78,
    height: 0.62,
    spread: 0.18,
    light: 13.0,
    lightColor: "#ffb26b",
    smoke: 0.08,
    calm: 0.84,
    heat: 1.1,
    blueFoot: 1.0,
    on: Object.freeze({ radius: 0.1, tall: 0.24, flare: 1.7, body: 1.5 })
  }),
  brazier: Object.freeze({
    size: 0.56,
    width: 1.0,
    height: 0.92,
    spread: 0.92,
    light: 1.5,
    lightColor: "#ff8f45",
    smoke: 0.75,
    on: Object.freeze({ radius: 0.5, tall: 0.42, flare: 0.12, body: 0.5 })
  })
});

export interface VolumetricFireOptions {
  readonly kind?: VolumetricFireKind;
  /** Scalar multiplier on the preset's world size (default 1). */
  readonly scale?: number;
  /** Burn strength from 0.2 (smoldering) to 2.2 (roaring), default 1. */
  readonly intensity?: number;
  /** Wind speed scalar along +X, or `[wx, wz]` / `[wx, wy, wz]` horizontal vector (default 0). */
  readonly wind?: number | readonly [number, number] | readonly [number, number, number];
  /** Smoke multiplier in [0, 2] (default 1). */
  readonly smoke?: number;
  /** Animation speed multiplier (default 1). */
  readonly speed?: number;
  /** Loop phase offset in [0, 1) so multiple fires do not move in unison (default 0). */
  readonly phase?: number;
  /** Optional linear RGB tint when caller overrides fire colour. */
  readonly tintRgb?: readonly [number, number, number];
  /** Blend factor [0, 1] toward `tintRgb` (default 0 = physical fire ramp). */
  readonly tintMix?: number;
}

export interface VolumetricFireUniforms {
  /** `[width, height, spread, heat]` */
  readonly fireA: readonly [number, number, number, number];
  /** `[windX, windZ, smokeAmount, top]` */
  readonly fireB: readonly [number, number, number, number];
  /** `[boundCenterX, boundCenterZ, boundRadius]` in fire-local metres */
  readonly fireBound: readonly [number, number, number];
  /** `[hasOn, onRadius/W, onTall/H, onFlare]` */
  readonly fireC: readonly [number, number, number, number];
  /** `[halfX/W, halfZ/W, repeat/W, calm]` */
  readonly fireD: readonly [number, number, number, number];
  /** `[climb, blue, blueFoot, soot]` */
  readonly fireE: readonly [number, number, number, number];
  /** `[body, phaseOffset, speed, intensityScale]` */
  readonly fireMeta: readonly [number, number, number, number];
  /** `[rowsApart/H, rowsX/H, rowsZ/H, rowsOut/W]` */
  readonly fireH: readonly [number, number, number, number];
  /** `[tintR, tintG, tintB, tintMix]` */
  readonly fireTint: readonly [number, number, number, number];
}

export interface VolumetricFireBounds {
  readonly worldSize: number;
  readonly cylinderOffset: readonly [number, number, number];
  readonly cylinderSize: readonly [number, number, number];
  readonly lightOffset: readonly [number, number, number];
  readonly lightIntensity: number;
  readonly lightDistance: number;
  readonly defaultLightColor: string;
}

export interface VolumetricFireState {
  readonly kind: VolumetricFireKind;
  readonly uniforms: VolumetricFireUniforms;
  readonly bounds: VolumetricFireBounds;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * Periodic integer-harmonic flicker curve from `patch/fire`.
 * Top harmonic is ~3 Hz so it feels organic without strobing, and `phase = 0` matches `phase = 1`.
 */
export function fireFlicker(phase: number): number {
  const s = (k: number, a: number): number => Math.sin(TAU * k * phase + a);
  return 1 + 0.075 * s(5, 0.6) + 0.06 * s(13, 2.1) + 0.04 * s(29, 4.4) + 0.025 * s(47, 1.3);
}

/** Lateral wind deflection at height `y` in flame-space metres per unit wind. */
export function fireWindBend(y: number): number {
  return y * (0.2 + 0.3 * y);
}

function resolveWindVector(wind: VolumetricFireOptions["wind"]): readonly [number, number] {
  if (wind === undefined) return [0, 0];
  if (typeof wind === "number") {
    if (!Number.isFinite(wind)) throw new RangeError("Volumetric fire wind must be finite.");
    return [clamp(wind, -3, 3), 0];
  }
  if (Array.isArray(wind) && (wind.length === 2 || wind.length === 3)) {
    const wx = wind[0];
    const wz = wind.length === 3 ? wind[2] : wind[1];
    if (typeof wx !== "number" || typeof wz !== "number" || !Number.isFinite(wx) || !Number.isFinite(wz)) {
      throw new RangeError("Volumetric fire wind vector must contain finite numbers.");
    }
    return [clamp(wx, -3, 3), clamp(wz, -3, 3)];
  }
  throw new RangeError("Volumetric fire wind must be a finite number, [wx, wz], or [wx, wy, wz].");
}

/** Builds normalized GPU uniforms and proxy bounding cylinder geometry metrics for a volumetric fire. */
export function buildVolumetricFireState(options: VolumetricFireOptions = {}): VolumetricFireState {
  const kind = options.kind ?? "campfire";
  const preset = VOLUMETRIC_FIRE_PRESETS[kind];
  if (!preset) {
    throw new RangeError(`Unsupported volumetric fire kind "${String(kind)}"; expected one of ${VOLUMETRIC_FIRE_KINDS.join(", ")}.`);
  }
  const scale = options.scale ?? 1;
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) {
    throw new RangeError("Volumetric fire scale must be a positive finite number.");
  }
  const intensity = options.intensity ?? 1;
  if (typeof intensity !== "number" || !Number.isFinite(intensity) || intensity <= 0) {
    throw new RangeError("Volumetric fire intensity must be a positive finite number.");
  }
  const smokeScale = options.smoke ?? 1;
  if (typeof smokeScale !== "number" || !Number.isFinite(smokeScale) || smokeScale < 0) {
    throw new RangeError("Volumetric fire smoke must be a non-negative finite number.");
  }
  const speed = options.speed ?? 1;
  if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0) {
    throw new RangeError("Volumetric fire speed must be a non-negative finite number.");
  }
  const phaseRaw = options.phase ?? 0;
  if (typeof phaseRaw !== "number" || !Number.isFinite(phaseRaw)) {
    throw new RangeError("Volumetric fire phase must be finite.");
  }
  const phase = ((phaseRaw % 1) + 1) % 1;
  const [wx, wz] = resolveWindVector(options.wind);
  const windMag = Math.hypot(wx, wz);

  const burn = clamp(intensity, 0.2, 2.2);
  const heat = clamp((burn - 1) * 1.15 + (preset.heat ?? 0), -0.85, 1.2);
  const W = preset.width * Math.pow(burn, 0.25);
  const H = preset.height * Math.pow(burn, 0.62) * (1 - 0.2 * Math.min(windMag, 1));
  const smokeAmount = clamp(smokeScale * preset.smoke, 0, 2.5);
  const top = (smokeAmount > 0.001 ? 4.0 : 2.5) * H;
  const on = preset.on;
  const halfX = on?.halfWidth ?? preset.halfWidth ?? 0;
  const halfZ = on?.halfDepth ?? preset.halfDepth ?? 0;
  const rows = on?.rows;

  // Account for max periodic wind gust (1 + 0.22 + 0.13 = 1.35) so gusts stay inside the cylinder.
  const maxGust = 1.35;
  const lean = fireWindBend(top) * 0.5;
  const boundX = wx * lean;
  const boundZ = wz * lean;
  const boundR = Math.max(W * Math.max(preset.spread, 0.72), 0.62) + windMag * maxGust * lean + Math.hypot(halfX, halfZ);

  const tintRgb = options.tintRgb ?? [1, 1, 1];
  const tintMix = clamp(options.tintMix ?? 0, 0, 1);

  const worldSize = preset.size * scale;
  const cylHeight = top + 0.05;
  const cylCenterY = (top - 0.05) * 0.5;
  const lightIntensity = clamp(worldSize * worldSize * preset.light * 4.5 * Math.pow(Math.min(burn, 1.8), 1.4), 0.35, 36);
  const lightDistance = clamp(Math.max(3.5, worldSize * 11.0 * Math.pow(burn, 0.35)), 3.5, 42);

  return {
    kind,
    uniforms: {
      fireA: [W, H, preset.spread, heat],
      fireB: [wx, wz, smokeAmount, top],
      fireBound: [boundX, boundZ, boundR],
      fireC: [on ? 1 : 0, (on?.radius ?? 0) / W, (on?.tall ?? 0) / H, on?.flare ?? 0],
      fireD: [halfX / W, halfZ / W, (preset.repeat ?? 0) / W, preset.calm ?? 0],
      fireE: [on?.climb ?? 0, preset.blue ?? 0, preset.blueFoot ?? 0, preset.soot ?? 0],
      fireMeta: [on?.body ?? 1, phase, speed, clamp(intensity, 0.15, 3.0)],
      fireH: [
        rows ? rows.apart / H : 0,
        rows ? rows.x / H : 0,
        rows ? rows.z / H : 0,
        rows ? rows.out / W : 0
      ],
      fireTint: [tintRgb[0], tintRgb[1], tintRgb[2], tintMix]
    },
    bounds: {
      worldSize,
      cylinderOffset: [boundX * worldSize, cylCenterY * worldSize, boundZ * worldSize],
      cylinderSize: [2 * boundR * worldSize, cylHeight * worldSize, 2 * boundR * worldSize],
      lightOffset: [0, Math.max(0.16, 0.78 * H) * worldSize, 0],
      lightIntensity,
      lightDistance,
      defaultLightColor: preset.lightColor
    }
  };
}

/** GLSL ES 3.00 vertex stage: maps unit-cylinder vertices and camera into fire-local metres. */
export const VOLUMETRIC_FIRE_VERTEX_GLSL = /* glsl */ `
out vec3 vFireLocal;
out vec3 vFireCamLocal;

void main() {
  float cylH = fireB.w + 0.05;
  float diam = 2.0 * fireBound.z;
  vFireLocal = vec3(
    position.x * diam + fireBound.x,
    (position.y + 0.5) * cylH - 0.05,
    position.z * diam + fireBound.y
  );

  vec3 colX = (modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
  vec3 colY = (modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  vec3 colZ = (modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
  vec3 cylCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 camDiff = cameraPosition - cylCenter;
  vec3 camUnit = vec3(
    dot(camDiff, colX) / max(dot(colX, colX), 1e-8),
    dot(camDiff, colY) / max(dot(colY, colY), 1e-8),
    dot(camDiff, colZ) / max(dot(colZ, colZ), 1e-8)
  );
  vFireCamLocal = vec3(
    camUnit.x * diam + fireBound.x,
    (camUnit.y + 0.5) * cylH - 0.05,
    camUnit.z * diam + fireBound.y
  );

  vec4 world = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/** GLSL ES 3.00 fragment stage: 3D volumetric raymarched flame & smoke SDF (MIT patch/fire). */
export const VOLUMETRIC_FIRE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vFireLocal;
in vec3 vFireCamLocal;
out vec4 outColor;

const float F_TAU = 6.28318531;

struct FireState {
  vec4 a0; vec4 a1; vec4 a2; vec4 a3; vec4 a4;
  vec4 b0; vec4 b1; vec4 b2; vec4 b3; vec4 b4;
  float phase;
  float fl;
  float spread;
  vec2 s1;
  vec2 s2;
  vec2 s3;
};

float fFoot(vec2 xz) {
  return length(max(abs(xz) - fireD.xy, 0.0));
}

uvec3 fPcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

vec3 fGrad(float x, float y, float z) {
  uvec3 h = fPcg3d(uvec3(ivec3(int(x), int(y), int(z))));
  return vec3(h >> 16u) / 32767.5 - 1.0;
}

float fNoise(vec3 p, float P) {
  vec3 i = floor(p), f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float y0 = mod(i.y, P), y1 = mod(i.y + 1.0, P);
  float x1 = i.x + 1.0, z1 = i.z + 1.0;
  float a = dot(fGrad(i.x, y0, i.z), f);
  float b = dot(fGrad(x1, y0, i.z), f - vec3(1.0, 0.0, 0.0));
  float c = dot(fGrad(i.x, y1, i.z), f - vec3(0.0, 1.0, 0.0));
  float d = dot(fGrad(x1, y1, i.z), f - vec3(1.0, 1.0, 0.0));
  float e = dot(fGrad(i.x, y0, z1), f - vec3(0.0, 0.0, 1.0));
  float g = dot(fGrad(x1, y0, z1), f - vec3(1.0, 0.0, 1.0));
  float h = dot(fGrad(i.x, y1, z1), f - vec3(0.0, 1.0, 1.0));
  float k = dot(fGrad(x1, y1, z1), f - vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(h, k, u.x), u.y), u.z);
}

float fSmax(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + h * h * k * 0.25;
}

FireState makeFireState(float phase, float fl) {
  FireState S;
  S.phase = phase;
  S.fl = fl;
  float sp = fireA.z;
  S.spread = sp;
  float wide = mix(1.0, sp, 0.5);
  float w = F_TAU * phase;
  float grow = 1.0 + (fl - 1.0) * 0.55;
  float h0 = 2.0 * grow * (1.0 + 0.10 * sin(w * 19.0 + 0.4) + 0.05 * sin(w * 37.0 + 2.0));
  float side = mix(0.3, 1.0, clamp(sp, 0.0, 1.0));
  float second = mix(0.62, 1.0, clamp(sp, 0.0, 1.0));
  float h1 = 1.6 * side * grow * (1.0 + 0.17 * sin(w * 23.0 + 1.9) + 0.07 * sin(w * 41.0 + 0.7));
  float h2 = 1.45 * side * grow * (1.0 + 0.20 * sin(w * 29.0 + 3.7) + 0.08 * sin(w * 17.0 + 5.1));
  float h3 = 1.75 * second * grow * (1.0 + 0.15 * sin(w * 31.0 + 5.2) + 0.07 * sin(w * 13.0 + 1.1));
  float h4 = 1.3 * side * grow * (1.0 + 0.24 * sin(w * 27.0 + 0.9) + 0.09 * sin(w * 43.0 + 3.3));
  float sx = fireD.z > 0.0 ? sp : sp + fireD.x / 0.27;
  float sz = sp + fireD.y / 0.27;
  S.a0 = vec4( 0.03 * sx,  0.02 * sz, 0.27 * wide, h0);
  S.a1 = vec4( 0.25 * sx,  0.10 * sz, 0.20 * wide, h1);
  S.a2 = vec4(-0.12 * sx,  0.26 * sz, 0.19 * wide, h2);
  S.a3 = vec4(-0.26 * sx, -0.08 * sz, 0.20 * wide, h3);
  S.a4 = vec4( 0.08 * sx, -0.27 * sz, 0.18 * wide, h4);
  S.b0 = vec4(0.05 * cos(w * 3.0 + 0.3), 0.05 * sin(w * 4.0 + 1.0), w * 29.0 + 0.2, 13.0);
  S.b1 = vec4(0.10 + 0.07 * cos(w * 5.0 + 2.2), 0.03 + 0.07 * sin(w * 3.0 + 0.5), w * 23.0 + 1.7, 15.0);
  S.b2 = vec4(-0.05 + 0.08 * cos(w * 4.0 + 4.0), 0.10 + 0.07 * sin(w * 6.0 + 2.9), w * 31.0 + 3.1, 14.0);
  S.b3 = vec4(-0.11 + 0.07 * cos(w * 3.0 + 5.6), -0.03 + 0.08 * sin(w * 5.0 + 4.1), w * 27.0 + 4.6, 16.0);
  S.b4 = vec4(0.03 + 0.08 * cos(w * 7.0 + 1.4), -0.11 + 0.07 * sin(w * 4.0 + 5.5), w * 37.0 + 0.9, 15.0);
  S.s1 = 0.35 * vec2(cos(w * 2.0), sin(w * 2.0));
  S.s2 = 0.45 * vec2(cos(w * 3.0 + 1.0), sin(w * 3.0 + 1.0));
  S.s3 = 0.60 * vec2(cos(w * 5.0 + 2.5), sin(w * 5.0 + 2.5));
  return S;
}

float fJetR(float y, float ph) {
  float tip = max(fireC.z, 0.05);
  float u = clamp(y / tip, 0.0, 1.0);
  float w = F_TAU * ph;
  float hiss = 1.0 + 0.016 * sin(w * 211.0 + y * 31.0) + 0.012 * sin(w * 347.0 - y * 47.0);
  return fireC.y * hiss * (1.0 + 0.14 * sin(3.14159 * min(u / 0.28, 1.0))) * pow(max(1.0 - u, 1e-5), 0.72);
}

vec2 fJetAxis(float y, float ph) {
  float tip = max(fireC.z, 0.05);
  float u = clamp(y / tip, 0.0, 1.0);
  float w = F_TAU * ph;
  return 0.016 * u * u * vec2(sin(w * 53.0 + y * 8.0), cos(w * 67.0 + y * 7.0));
}

vec3 fireJet(vec3 p, float ph) {
  float y = p.y;
  if (y < -0.02) return vec3(0.0, 0.0, -0.1);
  float d = length(p.xz - fJetAxis(y, ph));
  float f = fJetR(y, ph) - d;
  if (f <= 0.0) return vec3(0.0, 0.0, f);
  float tip = max(fireC.z, 0.05);
  float u = clamp(y / tip, 0.0, 1.0);
  float inner = fireC.y * 0.66 * pow(max(1.0 - u / 0.36, 1e-5), 0.85) - d;
  float front = 1.0 - smoothstep(0.0, 0.05, f);
  float dens = smoothstep(0.0, 0.01, f) * mix(0.22 + 0.34 * front, 1.0, smoothstep(-0.008, 0.012, inner)) * (1.0 - 0.75 * smoothstep(0.82, 1.0, u));
  float T = mix(0.3 + 0.24 * front - 0.14 * u, 0.98, smoothstep(-0.008, 0.012, inner));
  return vec3(dens, T, f);
}

float fireTongue(float sIn, vec2 xz, float y, float v, vec4 a, vec4 b, float tall, float late) {
  float w = a.w * tall;
  float u = max(y, 0.0) / max(w, 0.001);
  vec2 c = a.xy * (1.0 - 0.62 * min(y, 1.0)) + b.xy * y * min(y, 1.3);
  float r = u < 1.0
    ? a.z * (1.0 - u) * sqrt(max(1.0 - u, 0.0)) * (1.0 + 1.2 * u) * (1.0 + (0.08 + 0.26 * u) * sin(b.w * v - b.z + late))
    : -(y - w);
  return fSmax(sIn, r - length(xz - c), 0.06);
}

float fireShape(vec3 p, float v, in FireState S) {
  float y = p.y;
  if (fireE.y > 0.5) return fJetR(max(y, 0.0), S.phase) - length(p.xz - fJetAxis(max(y, 0.0), S.phase));
  float bodyR = (0.33 - max(y, 0.0) * 0.40) * (S.spread < 1.0 ? mix(1.0, S.spread, 0.8) : 1.0 + 0.3 * (S.spread - 1.0));
  if (fireC.x > 0.0) {
    float tip = S.a0.w * 0.92;
    float up = clamp((y - fireC.z * 0.75) / max(tip - fireC.z * 0.75, 0.1), 0.0, 1.0);
    bodyR = (fireC.y * fireMeta.x + 0.05) * (1.0 - up) * sqrt(max(1.0 - up, 0.0)) * (1.0 + 0.9 * up);
  }
  float s = bodyR - fFoot(p.xz);
  vec2 xz = p.xz;
  float tall = 1.0, late = 0.0;
  if (fireD.z > 0.0) {
    float n = floor(fireD.x / fireD.z);
    float cell = clamp(floor(p.x / fireD.z + 0.5), -n, n);
    xz.x -= cell * fireD.z;
    float rnd = fract(sin(cell * 12.9898 + 1.7) * 43758.5453);
    tall = (0.68 + 0.6 * rnd) * (1.0 - 0.35 * smoothstep(n - 1.0, n, abs(cell)));
    late = cell * 2.1;
  }
  s = fireTongue(s, xz, y, v, S.a0, S.b0, tall, late);
  s = fireTongue(s, xz, y, v, S.a1, S.b1, tall, late);
  s = fireTongue(s, xz, y, v, S.a2, S.b2, tall, late);
  s = fireTongue(s, xz, y, v, S.a3, S.b3, tall, late);
  s = fireTongue(s, xz, y, v, S.a4, S.b4, tall, late);
  return s;
}

vec3 fireFlame(vec3 p, float v, float h, float footprint, float s0, vec2 windVec, in FireState S) {
  float ph = S.phase;
  float wn = fNoise(vec3(p.x * 1.7 + S.s1.x, v * 1.1 - 22.0 * ph, p.z * 1.7 + S.s1.y), 22.0);
  float ang = wn * F_TAU * 1.3;
  float wild = 1.0 - fireD.w;
  vec2 w = vec2(cos(ang), sin(ang)) * mix(0.012, 0.20, h * h) * (1.0 + 0.9 * length(windVec)) * wild;
  vec3 q = vec3(p.x + w.x, p.y, p.z + w.y);
  float s = fireShape(q, v, S);

  float drawIn = fireD.z > 0.0 ? 1.0 : 1.0 - smoothstep(min(fireC.z * 0.9, 1.5), 1.75, q.y);
  float n2 = fNoise(vec3(q.x * 2.8 + S.s2.x, v * 1.6 - 34.0 * ph, q.z * 2.8 + S.s2.y), 34.0);
  float n3 = fNoise(vec3(q.x * 6.5 + S.s3.x, v * 3.6 - 90.0 * ph, q.z * 6.5 + S.s3.y), 90.0);
  float f = s
    + wild * mix(0.10, 0.24, h) * n2
    + wild * mix(0.11, 0.14, h) * mix(n3 * 1.3, 0.45 - abs(n3) * 2.4, smoothstep(0.12, 0.55, h))
    - 0.03 - 0.10 * h * h
    - 0.25 * max(q.y - 1.5, 0.0)
    - (0.7 + 1.5 * smoothstep(1.2, 1.8, q.y)) * max(length(max(abs(q.xz) - fireD.xy * drawIn, 0.0)) - (0.60 - 0.26 * q.y) * mix(1.0, S.spread, 0.85), 0.0);

  f -= 0.24 * (1.0 - smoothstep(0.0, 0.17, p.y + 0.11 * n2 + 0.05 * n3));
  float along = fireE.x * (1.0 - smoothstep(fireC.z * 0.25, fireC.z * 1.0, q.y));
  if (fireC.x > 0.0) {
    f += along * (0.5 * n3 + 0.26 * n2 - 0.015);
    float hold = fireC.y * (0.98 + fireC.w * smoothstep(0.0, fireC.z, q.y)) + 0.02;
    if (fireH.x > 0.0) {
      vec2 open = max(cos(F_TAU * (q.y - fireH.yz) / fireH.x), vec2(0.0));
      vec2 extent = fireD.xy + fireH.w * open * open * smoothstep(-0.03, 0.12, n2);
      f -= (1.0 - smoothstep(fireC.z * 0.97, fireC.z * 1.22, q.y)) * 6.0 * max(length(max(abs(q.xz) - extent, 0.0)) - hold, 0.0);
    } else {
      f -= (1.0 - smoothstep(fireC.z * 0.7, fireC.z * 1.3, q.y)) * 3.0 * max(fFoot(q.xz) - hold, 0.0);
    }
    f -= 0.16 * fireE.x * (1.0 - smoothstep(0.0, fireC.z * 0.5, q.y));
  }

  float rag = mix(0.034, 0.06, h) * wild;
  if (f < -rag * 1.6) return vec3(0.0, 0.0, f);
  float fineK = smoothstep(2.5, 6.0, 0.0417 / max(footprint, 1e-5));
  float n4 = fineK > 0.0 ? fNoise(vec3(q.x * 24.0, v * 5.0 - 150.0 * ph, q.z * 24.0), 150.0) : 0.0;
  f += rag * n4 * fineK;
  if (f <= 0.0) return vec3(0.0, 0.0, f);

  float st = fNoise(vec3((q.x + n2 * 0.12) * 10.0 - S.s3.y, v * 1.6 - 54.0 * ph, (q.z - n2 * 0.12) * 10.0 + S.s3.x), 54.0);
  float streak = 1.0 - min(abs(st) * 3.4, 1.0);
  streak = min(streak * sqrt(max(streak, 0.0)) + fineK * 0.7 * (1.0 - min(abs(n4) * 4.5, 1.0)) * (0.3 + streak), 1.0);

  float skin = smoothstep(0.0, mix(0.016, 0.024, h), f);
  float gaps = mix(mix(0.34, 1.0, streak), 1.0, fireD.w);
  float dens = skin * mix(1.0, gaps, smoothstep(0.015, 0.07, f)) * (1.0 - 0.8 * smoothstep(1.5, 2.1, p.y));
  dens *= 1.0 - 0.3 * along;
  dens *= 1.0 - smoothstep(0.14, 0.3, -s0);
  dens *= 1.0 - smoothstep(1.0, 1.5, p.y) * smoothstep(0.06, 0.24, fFoot(p.xz) - max(0.60 - 0.26 * p.y, 0.0) * mix(1.0, S.spread, 0.85));
  if (dens <= 0.0) return vec3(0.0, 0.0, f);

  float cool = 1.0 - smoothstep(0.02, 1.75, p.y);
  float T = (fireH.x > 0.0 ? mix(0.1, 0.18, h) : 0.18) + 0.34 * cool * (fireH.x > 0.0 ? 0.78 : 1.0) + mix(0.42 * (streak - 0.3) + 0.10 * n3, 0.34, fireD.w) + 0.09 * fireA.w;
  T *= mix(0.40, 1.0, smoothstep(0.0, mix(0.03, 0.05, h), f));
  T += 0.05 * smoothstep(0.05, 0.22, f) * cool;
  float r2 = dot(p.xz, p.xz);
  float dy = p.y - 0.12;
  T = mix(T, T * 0.82, along);
  T += 0.42 * (1.0 - fireC.x) * (1.0 - fireE.y) * exp(-(r2 / 0.02 + dy * dy / 0.02));
  return vec3(dens, T, f);
}

vec3 fireRamp(float T) {
  vec3 c = mix(vec3(0.05, 0.002, 0.0), vec3(0.42, 0.028, 0.002), smoothstep(0.0, 0.25, T));
  c = mix(c, vec3(1.1, 0.13, 0.008), smoothstep(0.25, 0.45, T));
  c = mix(c, vec3(1.6, 0.34, 0.018), smoothstep(0.45, 0.65, T));
  c = mix(c, vec3(2.25, 0.9, 0.07), smoothstep(0.65, 0.85, T));
  c = mix(c, vec3(5.0, 3.6, 1.6), smoothstep(0.85, 1.1, T));
  return c;
}

vec3 fireSmoke(vec3 p, float ph) {
  float y = p.y;
  float top = 1.0 - smoothstep(3.0, 4.1, y);
  float low = smoothstep(0.95, 1.7, y + (fireD.z > 0.0 ? 0.55 : 0.0));
  if (top * low <= 0.0) return vec3(0.0, 0.0, 1.0);
  float lean = 0.6 + 0.5 * y;
  vec2 c = lean * vec2(0.10 * sin(y * 2.3 + F_TAU * ph * 2.0), 0.10 * cos(y * 1.9 + F_TAU * ph * 3.0));
  float R = (0.13 + 0.16 * smoothstep(1.0, 2.0, y) + 0.24 * smoothstep(1.8, 4.0, y)) * (fireD.z > 0.0 ? 1.3 : 1.0);
  vec2 at = p.xz - c;
  if (fireD.z > 0.0) {
    float every = fireD.z * 2.7;
    float col = floor(p.x / every + 0.5);
    at.x = p.x - col * every - c.x * (1.0 + sin(col * 3.7));
  }
  float sd = R - (fireD.z > 0.0 ? length(at) : length(max(abs(at) - fireD.xy * 0.35, 0.0)));
  if (sd < -0.3) return vec3(0.0, 0.0, -sd - 0.3);
  float n = fNoise(vec3(p.x * 2.4, y * 1.2 - 24.0 * ph, p.z * 2.4), 24.0);
  n += 0.5 * fNoise(vec3(p.x * 5.5 + n, y * 2.6 - 52.0 * ph, p.z * 5.5 - n), 52.0);
  float d = smoothstep(0.0, 0.2, sd + 0.6 * n);
  return vec3(d * top * low, 1.0 - smoothstep(1.1, 2.9, y), 0.0);
}

vec4 marchFire(vec3 ro, vec3 rd, float phase, float flickerVal, float jitter, float firePx) {
  float W = fireA.x, H = fireA.y;
  float wTau = F_TAU * phase;
  float gust = 1.0 + 0.22 * sin(wTau * 5.0 + 0.7) + 0.13 * sin(wTau * 11.0 + 2.2);
  vec2 windVec = fireB.xy * gust;
  float windLen = length(windVec);
  float top = fireB.w;

  vec2 rc = ro.xz - fireBound.xy;
  float A = dot(rd.xz, rd.xz), B = dot(rc, rd.xz), C = dot(rc, rc) - fireBound.z * fireBound.z;
  float t0 = 0.0, t1 = 1e6;
  if (A > 1e-6) {
    float disc = B * B - A * C;
    if (disc <= 0.0) return vec4(0.0);
    disc = sqrt(disc);
    t0 = max(t0, (-B - disc) / A);
    t1 = min(t1, (-B + disc) / A);
  } else if (C > 0.0) {
    return vec4(0.0);
  }
  if (abs(rd.y) > 1e-5) {
    float a = (-0.05 - ro.y) / rd.y, b = (top - ro.y) / rd.y;
    t0 = max(t0, min(a, b));
    t1 = min(t1, max(a, b));
  } else if (ro.y < -0.05 || ro.y > top) {
    return vec4(0.0);
  }
  if (t1 <= t0) return vec4(0.0);

  FireState S = makeFireState(phase, flickerVal);
  vec3 col = vec3(0.0);
  float Tr = 1.0;
  float t = t0;
  bool entered = false;
  float bright = (1.0 + (flickerVal - 1.0) * 0.5) * (1.0 + 0.35 * fireA.w);
  float ds = min(W, H);

  for (int i = 0; i < 64; i++) {
    if (t >= t1 || Tr < 0.01) break;
    vec3 pr = ro + rd * t;
    float yr = max(pr.y, 0.0);
    vec2 bend = windVec * yr * (0.2 + 0.3 * yr);
    vec3 p = vec3((pr.x - bend.x) / W, pr.y / H, (pr.z - bend.y) / W);
    float lip = ds / (1.0 + windLen * (0.2 + 0.6 * yr));
    float y = max(p.y, 0.0);
    float v = pow(y + 0.25, 0.6);
    float h = min(y / 1.6, 1.0);
    float fine = max(0.011 * ds, t * 0.0034) * (1.0 + 1.2 * (1.0 - Tr));
    float nearHead = fireC.x * (1.0 - smoothstep(fireC.z * 0.7, fireC.z * 1.4, y));
    fine *= 1.0 - 0.55 * nearHead;
    float blueFoot = fireE.z * (1.0 - smoothstep(0.0, 0.45, y));
    float dt;

    float s0 = fireShape(p, v, S);
    float gap = -s0 - (0.03 + mix(0.07, 0.42, h));
    if (gap > 0.0) {
      dt = max(fine, gap * 0.85 * lip * (1.0 - 0.5 * nearHead));
      entered = false;
    } else {
      if (!entered) {
        entered = true;
        t += fine * jitter;
        pr = ro + rd * t;
        yr = max(pr.y, 0.0);
        bend = windVec * yr * (0.2 + 0.3 * yr);
        p = vec3((pr.x - bend.x) / W, pr.y / H, (pr.z - bend.y) / W);
      }
      vec3 fl = fireE.y > 0.5 ? fireJet(p, phase) : fireFlame(p, v, h, t * firePx / ds, s0, windVec, S);
      dt = max(fine, -fl.z * 0.32 * lip * (1.0 - 0.75 * nearHead));
      if (fl.x > 0.0) {
        float foot = smoothstep(-0.05, 0.0, p.y);
        float a = 1.0 - exp(-mix(6.0, 58.0, fl.x) * fl.x * foot * (1.0 - 0.72 * blueFoot) * min(dt, t1 - t) / ds);
        vec3 c = fireRamp(fl.y);
        float blue = max(fireE.y, blueFoot);
        if (blue > 0.0) {
          vec3 g = mix(vec3(0.012, 0.035, 0.42), vec3(0.14, 0.42, 2.3), smoothstep(0.12, 0.62, fl.y));
          c = mix(c, mix(g, vec3(1.25, 1.75, 3.4), smoothstep(0.66, 1.0, fl.y)), blue);
        }
        if (fireTint.w > 0.001) {
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float core = pow(clamp(fl.y, 0.0, 1.0), 3.0);
          vec3 tinted = fireTint.rgb * max(lum * 1.65, 0.12) + vec3(0.42) * core;
          c = mix(c, tinted, fireTint.w);
        }
        col += Tr * a * c * bright;
        Tr *= 1.0 - a;
      }
    }

    if (fireB.z > 0.0 && y > 0.9 && y < 4.15) {
      vec3 sm = fireSmoke(p, phase);
      dt = min(dt, max(0.075 * ds, sm.z * 0.85 * lip));
      if (sm.x > 0.0) {
        float a = 1.0 - exp(-2.7 * (1.0 + 1.6 * fireE.w) * fireB.z * sm.x * dt / ds);
        vec3 lit = vec3(0.036, 0.038, 0.044) * (1.0 - 0.8 * fireE.w) + vec3(0.24, 0.078, 0.018) * sm.y * sm.y * bright;
        col += Tr * a * lit;
        Tr *= 1.0 - a;
      }
    }
    if (fireD.z > 0.0) dt = min(dt, max(fine, fireD.z * 0.42 * W));
    float d = fract(jitter + float(i) * 0.61803399) - 0.5;
    t += dt * (1.0 + d * (dt > fine * 1.01 ? 0.4 : 0.0));
  }
  return vec4(col, 1.0 - Tr);
}

void main() {
  float phase = fract((uTime * fireMeta.z) / 16.0 + fireMeta.y);
  float w = F_TAU * phase;
  float flickerVal = 1.0 + 0.075 * sin(w * 5.0 + 0.6) + 0.06 * sin(w * 13.0 + 2.1) + 0.04 * sin(w * 29.0 + 4.4) + 0.025 * sin(w * 47.0 + 1.3);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + mod(floor(phase * 960.0), 8.0) * 0.61803399);
  float firePx = 2.0 / max(uResolution.y * abs(projectionMatrix[1][1]), 1.0);
  vec3 rd = normalize(vFireLocal - vFireCamLocal);
  vec4 result = marchFire(vFireCamLocal, rd, phase, flickerVal, jitter, firePx);
  if (result.a <= 0.001) discard;
  outColor = result;
}
`;

/** WebGPU WGSL vertex stage (100% parity twin of `VOLUMETRIC_FIRE_VERTEX_GLSL`). */
export const VOLUMETRIC_FIRE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct FireVertexOutput {
  @builtin(position) clip: vec4<f32>,
  @location(0) vFireLocal: vec3<f32>,
  @location(1) vFireCamLocal: vec3<f32>,
};

@vertex fn vs_main(@location(0) pos: vec3<f32>) -> FireVertexOutput {
  let cylH = aura.u_fireB.w + 0.05;
  let diam = 2.0 * aura.u_fireBound.z;
  let fireLocal = vec3<f32>(
    pos.x * diam + aura.u_fireBound.x,
    (pos.y + 0.5) * cylH - 0.05,
    pos.z * diam + aura.u_fireBound.y
  );

  let colX = (aura.u_modelMatrix * vec4<f32>(1.0, 0.0, 0.0, 0.0)).xyz;
  let colY = (aura.u_modelMatrix * vec4<f32>(0.0, 1.0, 0.0, 0.0)).xyz;
  let colZ = (aura.u_modelMatrix * vec4<f32>(0.0, 0.0, 1.0, 0.0)).xyz;
  let cylCenter = (aura.u_modelMatrix * vec4<f32>(0.0, 0.0, 0.0, 1.0)).xyz;
  let camDiff = aura.u_cameraPosition - cylCenter;
  let camUnit = vec3<f32>(
    dot(camDiff, colX) / max(dot(colX, colX), 1e-8),
    dot(camDiff, colY) / max(dot(colY, colY), 1e-8),
    dot(camDiff, colZ) / max(dot(colZ, colZ), 1e-8)
  );
  let camLocal = vec3<f32>(
    camUnit.x * diam + aura.u_fireBound.x,
    (camUnit.y + 0.5) * cylH - 0.05,
    camUnit.z * diam + aura.u_fireBound.y
  );

  let world = aura.u_modelMatrix * vec4<f32>(pos, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * world;
  let depth = select((clip.z + clip.w) * 0.5, clip.z, a3dZeroToOneProjection);

  var outData: FireVertexOutput;
  outData.clip = vec4<f32>(clip.xy, depth, clip.w);
  outData.vFireLocal = fireLocal;
  outData.vFireCamLocal = camLocal;
  return outData;
}
`;

/** WebGPU WGSL fragment stage (100% parity twin of `VOLUMETRIC_FIRE_FRAGMENT_GLSL`). */
export const VOLUMETRIC_FIRE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
const F_TAU: f32 = 6.28318531;

struct FireState {
  a0: vec4<f32>, a1: vec4<f32>, a2: vec4<f32>, a3: vec4<f32>, a4: vec4<f32>,
  b0: vec4<f32>, b1: vec4<f32>, b2: vec4<f32>, b3: vec4<f32>, b4: vec4<f32>,
  phase: f32,
  fl: f32,
  spread: f32,
  s1: vec2<f32>,
  s2: vec2<f32>,
  s3: vec2<f32>,
};

fn fMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn fPow(x: f32, y: f32) -> f32 {
  return pow(max(x, 1e-6), y);
}

fn fFoot(xz: vec2<f32>) -> f32 {
  return length(max(abs(xz) - aura.u_fireD.xy, vec2<f32>(0.0)));
}

fn fPcg3d(v0: vec3<u32>) -> vec3<u32> {
  var v = v0 * vec3<u32>(1664525u) + vec3<u32>(1013904223u);
  v.x = v.x + v.y * v.z;
  v.y = v.y + v.z * v.x;
  v.z = v.z + v.x * v.y;
  v = v ^ (v >> vec3<u32>(16u));
  v.x = v.x + v.y * v.z;
  v.y = v.y + v.z * v.x;
  v.z = v.z + v.x * v.y;
  return v;
}

fn fGrad(x: f32, y: f32, z: f32) -> vec3<f32> {
  let iu = vec3<u32>(
    bitcast<u32>(i32(x)),
    bitcast<u32>(i32(y)),
    bitcast<u32>(i32(z))
  );
  let h = fPcg3d(iu);
  return vec3<f32>(h >> vec3<u32>(16u)) / 32767.5 - vec3<f32>(1.0);
}

fn fNoise(p: vec3<f32>, P: f32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - vec3<f32>(15.0)) + vec3<f32>(10.0));
  let y0 = fMod(i.y, P);
  let y1 = fMod(i.y + 1.0, P);
  let x1 = i.x + 1.0;
  let z1 = i.z + 1.0;
  let a = dot(fGrad(i.x, y0, i.z), f);
  let b = dot(fGrad(x1, y0, i.z), f - vec3<f32>(1.0, 0.0, 0.0));
  let c = dot(fGrad(i.x, y1, i.z), f - vec3<f32>(0.0, 1.0, 0.0));
  let d = dot(fGrad(x1, y1, i.z), f - vec3<f32>(1.0, 1.0, 0.0));
  let e = dot(fGrad(i.x, y0, z1), f - vec3<f32>(0.0, 0.0, 1.0));
  let g = dot(fGrad(x1, y0, z1), f - vec3<f32>(1.0, 0.0, 1.0));
  let h = dot(fGrad(i.x, y1, z1), f - vec3<f32>(0.0, 1.0, 1.0));
  let k = dot(fGrad(x1, y1, z1), f - vec3<f32>(1.0, 1.0, 1.0));
  return mix(
    mix(mix(a, b, u.x), mix(c, d, u.x), u.y),
    mix(mix(e, g, u.x), mix(h, k, u.x), u.y),
    u.z
  );
}

fn fSmax(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + h * h * k * 0.25;
}

fn makeFireState(phase: f32, fl: f32) -> FireState {
  var S: FireState;
  S.phase = phase;
  S.fl = fl;
  let sp = aura.u_fireA.z;
  S.spread = sp;
  let wide = mix(1.0, sp, 0.5);
  let w = F_TAU * phase;
  let grow = 1.0 + (fl - 1.0) * 0.55;
  let h0 = 2.0 * grow * (1.0 + 0.10 * sin(w * 19.0 + 0.4) + 0.05 * sin(w * 37.0 + 2.0));
  let side = mix(0.3, 1.0, clamp(sp, 0.0, 1.0));
  let second = mix(0.62, 1.0, clamp(sp, 0.0, 1.0));
  let h1 = 1.6 * side * grow * (1.0 + 0.17 * sin(w * 23.0 + 1.9) + 0.07 * sin(w * 41.0 + 0.7));
  let h2 = 1.45 * side * grow * (1.0 + 0.20 * sin(w * 29.0 + 3.7) + 0.08 * sin(w * 17.0 + 5.1));
  let h3 = 1.75 * second * grow * (1.0 + 0.15 * sin(w * 31.0 + 5.2) + 0.07 * sin(w * 13.0 + 1.1));
  let h4 = 1.3 * side * grow * (1.0 + 0.24 * sin(w * 27.0 + 0.9) + 0.09 * sin(w * 43.0 + 3.3));
  let sx = select(sp + aura.u_fireD.x / 0.27, sp, aura.u_fireD.z > 0.0);
  let sz = sp + aura.u_fireD.y / 0.27;
  S.a0 = vec4<f32>( 0.03 * sx,  0.02 * sz, 0.27 * wide, h0);
  S.a1 = vec4<f32>( 0.25 * sx,  0.10 * sz, 0.20 * wide, h1);
  S.a2 = vec4<f32>(-0.12 * sx,  0.26 * sz, 0.19 * wide, h2);
  S.a3 = vec4<f32>(-0.26 * sx, -0.08 * sz, 0.20 * wide, h3);
  S.a4 = vec4<f32>( 0.08 * sx, -0.27 * sz, 0.18 * wide, h4);
  S.b0 = vec4<f32>(0.05 * cos(w * 3.0 + 0.3), 0.05 * sin(w * 4.0 + 1.0), w * 29.0 + 0.2, 13.0);
  S.b1 = vec4<f32>(0.10 + 0.07 * cos(w * 5.0 + 2.2), 0.03 + 0.07 * sin(w * 3.0 + 0.5), w * 23.0 + 1.7, 15.0);
  S.b2 = vec4<f32>(-0.05 + 0.08 * cos(w * 4.0 + 4.0), 0.10 + 0.07 * sin(w * 6.0 + 2.9), w * 31.0 + 3.1, 14.0);
  S.b3 = vec4<f32>(-0.11 + 0.07 * cos(w * 3.0 + 5.6), -0.03 + 0.08 * sin(w * 5.0 + 4.1), w * 27.0 + 4.6, 16.0);
  S.b4 = vec4<f32>(0.03 + 0.08 * cos(w * 7.0 + 1.4), -0.11 + 0.07 * sin(w * 4.0 + 5.5), w * 37.0 + 0.9, 15.0);
  S.s1 = 0.35 * vec2<f32>(cos(w * 2.0), sin(w * 2.0));
  S.s2 = 0.45 * vec2<f32>(cos(w * 3.0 + 1.0), sin(w * 3.0 + 1.0));
  S.s3 = 0.60 * vec2<f32>(cos(w * 5.0 + 2.5), sin(w * 5.0 + 2.5));
  return S;
}

fn fJetR(y: f32, ph: f32) -> f32 {
  let tip = max(aura.u_fireC.z, 0.05);
  let u = clamp(y / tip, 0.0, 1.0);
  let w = F_TAU * ph;
  let hiss = 1.0 + 0.016 * sin(w * 211.0 + y * 31.0) + 0.012 * sin(w * 347.0 - y * 47.0);
  return aura.u_fireC.y * hiss * (1.0 + 0.14 * sin(3.14159 * min(u / 0.28, 1.0))) * fPow(1.0 - u, 0.72);
}

fn fJetAxis(y: f32, ph: f32) -> vec2<f32> {
  let tip = max(aura.u_fireC.z, 0.05);
  let u = clamp(y / tip, 0.0, 1.0);
  let w = F_TAU * ph;
  return 0.016 * u * u * vec2<f32>(sin(w * 53.0 + y * 8.0), cos(w * 67.0 + y * 7.0));
}

fn fireJet(p: vec3<f32>, ph: f32) -> vec3<f32> {
  let y = p.y;
  if (y < -0.02) { return vec3<f32>(0.0, 0.0, -0.1); }
  let d = length(p.xz - fJetAxis(y, ph));
  let f = fJetR(y, ph) - d;
  if (f <= 0.0) { return vec3<f32>(0.0, 0.0, f); }
  let tip = max(aura.u_fireC.z, 0.05);
  let u = clamp(y / tip, 0.0, 1.0);
  let inner = aura.u_fireC.y * 0.66 * fPow(1.0 - u / 0.36, 0.85) - d;
  let front = 1.0 - smoothstep(0.0, 0.05, f);
  let dens = smoothstep(0.0, 0.01, f) * mix(0.22 + 0.34 * front, 1.0, smoothstep(-0.008, 0.012, inner)) * (1.0 - 0.75 * smoothstep(0.82, 1.0, u));
  let T = mix(0.3 + 0.24 * front - 0.14 * u, 0.98, smoothstep(-0.008, 0.012, inner));
  return vec3<f32>(dens, T, f);
}

fn fireTongue(sVal: f32, xz: vec2<f32>, y: f32, v: f32, a: vec4<f32>, b: vec4<f32>, tall: f32, late: f32) -> f32 {
  let w = a.w * tall;
  let u = max(y, 0.0) / max(w, 0.001);
  let c = a.xy * (1.0 - 0.62 * min(y, 1.0)) + b.xy * y * min(y, 1.3);
  var r = -(y - w);
  if (u < 1.0) {
    r = a.z * (1.0 - u) * sqrt(max(1.0 - u, 0.0)) * (1.0 + 1.2 * u) * (1.0 + (0.08 + 0.26 * u) * sin(b.w * v - b.z + late));
  }
  return fSmax(sVal, r - length(xz - c), 0.06);
}

fn fireShape(p: vec3<f32>, v: f32, S: FireState) -> f32 {
  let y = p.y;
  if (aura.u_fireE.y > 0.5) {
    return fJetR(max(y, 0.0), S.phase) - length(p.xz - fJetAxis(max(y, 0.0), S.phase));
  }
  var bodyR = (0.33 - max(y, 0.0) * 0.40) * select(1.0 + 0.3 * (S.spread - 1.0), mix(1.0, S.spread, 0.8), S.spread < 1.0);
  if (aura.u_fireC.x > 0.0) {
    let tip = S.a0.w * 0.92;
    let up = clamp((y - aura.u_fireC.z * 0.75) / max(tip - aura.u_fireC.z * 0.75, 0.1), 0.0, 1.0);
    bodyR = (aura.u_fireC.y * aura.u_fireMeta.x + 0.05) * (1.0 - up) * sqrt(max(1.0 - up, 0.0)) * (1.0 + 0.9 * up);
  }
  var s = bodyR - fFoot(p.xz);
  var xz = p.xz;
  var tall = 1.0;
  var late = 0.0;
  if (aura.u_fireD.z > 0.0) {
    let n = floor(aura.u_fireD.x / aura.u_fireD.z);
    let cell = clamp(floor(p.x / aura.u_fireD.z + 0.5), -n, n);
    xz.x = xz.x - cell * aura.u_fireD.z;
    let rnd = fract(sin(cell * 12.9898 + 1.7) * 43758.5453);
    tall = (0.68 + 0.6 * rnd) * (1.0 - 0.35 * smoothstep(n - 1.0, n, abs(cell)));
    late = cell * 2.1;
  }
  s = fireTongue(s, xz, y, v, S.a0, S.b0, tall, late);
  s = fireTongue(s, xz, y, v, S.a1, S.b1, tall, late);
  s = fireTongue(s, xz, y, v, S.a2, S.b2, tall, late);
  s = fireTongue(s, xz, y, v, S.a3, S.b3, tall, late);
  s = fireTongue(s, xz, y, v, S.a4, S.b4, tall, late);
  return s;
}

fn fireFlame(p: vec3<f32>, v: f32, h: f32, footprint: f32, s0: f32, windVec: vec2<f32>, S: FireState) -> vec3<f32> {
  let ph = S.phase;
  let wn = fNoise(vec3<f32>(p.x * 1.7 + S.s1.x, v * 1.1 - 22.0 * ph, p.z * 1.7 + S.s1.y), 22.0);
  let ang = wn * F_TAU * 1.3;
  let wild = 1.0 - aura.u_fireD.w;
  let w = vec2<f32>(cos(ang), sin(ang)) * mix(0.012, 0.20, h * h) * (1.0 + 0.9 * length(windVec)) * wild;
  let q = vec3<f32>(p.x + w.x, p.y, p.z + w.y);
  let s = fireShape(q, v, S);

  let drawIn = select(1.0 - smoothstep(min(aura.u_fireC.z * 0.9, 1.5), 1.75, q.y), 1.0, aura.u_fireD.z > 0.0);
  let n2 = fNoise(vec3<f32>(q.x * 2.8 + S.s2.x, v * 1.6 - 34.0 * ph, q.z * 2.8 + S.s2.y), 34.0);
  let n3 = fNoise(vec3<f32>(q.x * 6.5 + S.s3.x, v * 3.6 - 90.0 * ph, q.z * 6.5 + S.s3.y), 90.0);
  var f = s
    + wild * mix(0.10, 0.24, h) * n2
    + wild * mix(0.11, 0.14, h) * mix(n3 * 1.3, 0.45 - abs(n3) * 2.4, smoothstep(0.12, 0.55, h))
    - 0.03 - 0.10 * h * h
    - 0.25 * max(q.y - 1.5, 0.0)
    - (0.7 + 1.5 * smoothstep(1.2, 1.8, q.y)) * max(length(max(abs(q.xz) - aura.u_fireD.xy * drawIn, vec2<f32>(0.0))) - (0.60 - 0.26 * q.y) * mix(1.0, S.spread, 0.85), 0.0);

  f = f - 0.24 * (1.0 - smoothstep(0.0, 0.17, p.y + 0.11 * n2 + 0.05 * n3));
  let along = aura.u_fireE.x * (1.0 - smoothstep(aura.u_fireC.z * 0.25, aura.u_fireC.z * 1.0, q.y));
  if (aura.u_fireC.x > 0.0) {
    f = f + along * (0.5 * n3 + 0.26 * n2 - 0.015);
    let hold = aura.u_fireC.y * (0.98 + aura.u_fireC.w * smoothstep(0.0, aura.u_fireC.z, q.y)) + 0.02;
    if (aura.u_fireH.x > 0.0) {
      let open = max(cos(F_TAU * (vec2<f32>(q.y) - aura.u_fireH.yz) / aura.u_fireH.x), vec2<f32>(0.0));
      let extent = aura.u_fireD.xy + aura.u_fireH.w * open * open * smoothstep(-0.03, 0.12, n2);
      f = f - (1.0 - smoothstep(aura.u_fireC.z * 0.97, aura.u_fireC.z * 1.22, q.y)) * 6.0 * max(length(max(abs(q.xz) - extent, vec2<f32>(0.0))) - hold, 0.0);
    } else {
      f = f - (1.0 - smoothstep(aura.u_fireC.z * 0.7, aura.u_fireC.z * 1.3, q.y)) * 3.0 * max(fFoot(q.xz) - hold, 0.0);
    }
    f = f - 0.16 * aura.u_fireE.x * (1.0 - smoothstep(0.0, aura.u_fireC.z * 0.5, q.y));
  }

  let rag = mix(0.034, 0.06, h) * wild;
  if (f < -rag * 1.6) { return vec3<f32>(0.0, 0.0, f); }
  let fineK = smoothstep(2.5, 6.0, 0.0417 / max(footprint, 1e-5));
  var n4 = 0.0;
  if (fineK > 0.0) {
    n4 = fNoise(vec3<f32>(q.x * 24.0, v * 5.0 - 150.0 * ph, q.z * 24.0), 150.0);
  }
  f = f + rag * n4 * fineK;
  if (f <= 0.0) { return vec3<f32>(0.0, 0.0, f); }

  let st = fNoise(vec3<f32>((q.x + n2 * 0.12) * 10.0 - S.s3.y, v * 1.6 - 54.0 * ph, (q.z - n2 * 0.12) * 10.0 + S.s3.x), 54.0);
  var streak = 1.0 - min(abs(st) * 3.4, 1.0);
  streak = min(streak * sqrt(max(streak, 0.0)) + fineK * 0.7 * (1.0 - min(abs(n4) * 4.5, 1.0)) * (0.3 + streak), 1.0);

  let skin = smoothstep(0.0, mix(0.016, 0.024, h), f);
  let gaps = mix(mix(0.34, 1.0, streak), 1.0, aura.u_fireD.w);
  var dens = skin * mix(1.0, gaps, smoothstep(0.015, 0.07, f)) * (1.0 - 0.8 * smoothstep(1.5, 2.1, p.y));
  dens = dens * (1.0 - 0.3 * along);
  dens = dens * (1.0 - smoothstep(0.14, 0.3, -s0));
  dens = dens * (1.0 - smoothstep(1.0, 1.5, p.y) * smoothstep(0.06, 0.24, fFoot(p.xz) - max(0.60 - 0.26 * p.y, 0.0) * mix(1.0, S.spread, 0.85)));
  if (dens <= 0.0) { return vec3<f32>(0.0, 0.0, f); }

  let cool = 1.0 - smoothstep(0.02, 1.75, p.y);
  let baseT = select(0.18, mix(0.1, 0.18, h), aura.u_fireH.x > 0.0);
  let coolK = select(1.0, 0.78, aura.u_fireH.x > 0.0);
  var T = baseT + 0.34 * cool * coolK + mix(0.42 * (streak - 0.3) + 0.10 * n3, 0.34, aura.u_fireD.w) + 0.09 * aura.u_fireA.w;
  T = T * mix(0.40, 1.0, smoothstep(0.0, mix(0.03, 0.05, h), f));
  T = T + 0.05 * smoothstep(0.05, 0.22, f) * cool;
  let r2 = dot(p.xz, p.xz);
  let dy = p.y - 0.12;
  T = mix(T, T * 0.82, along);
  T = T + 0.42 * (1.0 - aura.u_fireC.x) * (1.0 - aura.u_fireE.y) * exp(-(r2 / 0.02 + dy * dy / 0.02));
  return vec3<f32>(dens, T, f);
}

fn fireRamp(T: f32) -> vec3<f32> {
  var c = mix(vec3<f32>(0.05, 0.002, 0.0), vec3<f32>(0.42, 0.028, 0.002), smoothstep(0.0, 0.25, T));
  c = mix(c, vec3<f32>(1.1, 0.13, 0.008), smoothstep(0.25, 0.45, T));
  c = mix(c, vec3<f32>(1.6, 0.34, 0.018), smoothstep(0.45, 0.65, T));
  c = mix(c, vec3<f32>(2.25, 0.9, 0.07), smoothstep(0.65, 0.85, T));
  c = mix(c, vec3<f32>(5.0, 3.6, 1.6), smoothstep(0.85, 1.1, T));
  return c;
}

fn fireSmoke(p: vec3<f32>, ph: f32) -> vec3<f32> {
  let y = p.y;
  let top = 1.0 - smoothstep(3.0, 4.1, y);
  let low = smoothstep(0.95, 1.7, y + select(0.0, 0.55, aura.u_fireD.z > 0.0));
  if (top * low <= 0.0) { return vec3<f32>(0.0, 0.0, 1.0); }
  let lean = 0.6 + 0.5 * y;
  let c = lean * vec2<f32>(0.10 * sin(y * 2.3 + F_TAU * ph * 2.0), 0.10 * cos(y * 1.9 + F_TAU * ph * 3.0));
  let R = (0.13 + 0.16 * smoothstep(1.0, 2.0, y) + 0.24 * smoothstep(1.8, 4.0, y)) * select(1.0, 1.3, aura.u_fireD.z > 0.0);
  var at = p.xz - c;
  if (aura.u_fireD.z > 0.0) {
    let every = aura.u_fireD.z * 2.7;
    let colIdx = floor(p.x / every + 0.5);
    at.x = p.x - colIdx * every - c.x * (1.0 + sin(colIdx * 3.7));
  }
  let sd = R - select(length(max(abs(at) - aura.u_fireD.xy * 0.35, vec2<f32>(0.0))), length(at), aura.u_fireD.z > 0.0);
  if (sd < -0.3) { return vec3<f32>(0.0, 0.0, -sd - 0.3); }
  var n = fNoise(vec3<f32>(p.x * 2.4, y * 1.2 - 24.0 * ph, p.z * 2.4), 24.0);
  n = n + 0.5 * fNoise(vec3<f32>(p.x * 5.5 + n, y * 2.6 - 52.0 * ph, p.z * 5.5 - n), 52.0);
  let d = smoothstep(0.0, 0.2, sd + 0.6 * n);
  return vec3<f32>(d * top * low, 1.0 - smoothstep(1.1, 2.9, y), 0.0);
}

fn marchFire(ro: vec3<f32>, rd: vec3<f32>, phase: f32, flickerVal: f32, jitter: f32, firePx: f32) -> vec4<f32> {
  let W = aura.u_fireA.x;
  let H = aura.u_fireA.y;
  let wTau = F_TAU * phase;
  let gust = 1.0 + 0.22 * sin(wTau * 5.0 + 0.7) + 0.13 * sin(wTau * 11.0 + 2.2);
  let windVec = aura.u_fireB.xy * gust;
  let windLen = length(windVec);
  let top = aura.u_fireB.w;

  let rc = ro.xz - aura.u_fireBound.xy;
  let A = dot(rd.xz, rd.xz);
  let B = dot(rc, rd.xz);
  let C = dot(rc, rc) - aura.u_fireBound.z * aura.u_fireBound.z;
  var t0 = 0.0;
  var t1 = 1e6;
  if (A > 1e-6) {
    let disc = B * B - A * C;
    if (disc <= 0.0) { return vec4<f32>(0.0); }
    let sd = sqrt(disc);
    t0 = max(t0, (-B - sd) / A);
    t1 = min(t1, (-B + sd) / A);
  } else if (C > 0.0) {
    return vec4<f32>(0.0);
  }
  if (abs(rd.y) > 1e-5) {
    let a = (-0.05 - ro.y) / rd.y;
    let b = (top - ro.y) / rd.y;
    t0 = max(t0, min(a, b));
    t1 = min(t1, max(a, b));
  } else if (ro.y < -0.05 || ro.y > top) {
    return vec4<f32>(0.0);
  }
  if (t1 <= t0) { return vec4<f32>(0.0); }

  let S = makeFireState(phase, flickerVal);
  var col = vec3<f32>(0.0);
  var Tr = 1.0;
  var t = t0;
  var entered = false;
  let bright = (1.0 + (flickerVal - 1.0) * 0.5) * (1.0 + 0.35 * aura.u_fireA.w);
  let ds = min(W, H);

  for (var i = 0; i < 64; i = i + 1) {
    if (t >= t1 || Tr < 0.01) { break; }
    var pr = ro + rd * t;
    var yr = max(pr.y, 0.0);
    var bend = windVec * yr * (0.2 + 0.3 * yr);
    var p = vec3<f32>((pr.x - bend.x) / W, pr.y / H, (pr.z - bend.y) / W);
    let lip = ds / (1.0 + windLen * (0.2 + 0.6 * yr));
    let y = max(p.y, 0.0);
    let v = fPow(y + 0.25, 0.6);
    let h = min(y / 1.6, 1.0);
    var fine = max(0.011 * ds, t * 0.0034) * (1.0 + 1.2 * (1.0 - Tr));
    let nearHead = aura.u_fireC.x * (1.0 - smoothstep(aura.u_fireC.z * 0.7, aura.u_fireC.z * 1.4, y));
    fine = fine * (1.0 - 0.55 * nearHead);
    let blueFoot = aura.u_fireE.z * (1.0 - smoothstep(0.0, 0.45, y));
    var dt = fine;

    let s0 = fireShape(p, v, S);
    let gap = -s0 - (0.03 + mix(0.07, 0.42, h));
    if (gap > 0.0) {
      dt = max(fine, gap * 0.85 * lip * (1.0 - 0.5 * nearHead));
      entered = false;
    } else {
      if (!entered) {
        entered = true;
        t = t + fine * jitter;
        pr = ro + rd * t;
        yr = max(pr.y, 0.0);
        bend = windVec * yr * (0.2 + 0.3 * yr);
        p = vec3<f32>((pr.x - bend.x) / W, pr.y / H, (pr.z - bend.y) / W);
      }
      var fl: vec3<f32>;
      if (aura.u_fireE.y > 0.5) {
        fl = fireJet(p, phase);
      } else {
        fl = fireFlame(p, v, h, t * firePx / ds, s0, windVec, S);
      }
      dt = max(fine, -fl.z * 0.32 * lip * (1.0 - 0.75 * nearHead));
      if (fl.x > 0.0) {
        let foot = smoothstep(-0.05, 0.0, p.y);
        let a = 1.0 - exp(-mix(6.0, 58.0, fl.x) * fl.x * foot * (1.0 - 0.72 * blueFoot) * min(dt, t1 - t) / ds);
        var c = fireRamp(fl.y);
        let blue = max(aura.u_fireE.y, blueFoot);
        if (blue > 0.0) {
          let g = mix(vec3<f32>(0.012, 0.035, 0.42), vec3<f32>(0.14, 0.42, 2.3), smoothstep(0.12, 0.62, fl.y));
          c = mix(c, mix(g, vec3<f32>(1.25, 1.75, 3.4), smoothstep(0.66, 1.0, fl.y)), blue);
        }
        if (aura.u_fireTint.w > 0.001) {
          let lum = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
          let core = fPow(clamp(fl.y, 0.0, 1.0), 3.0);
          let tinted = aura.u_fireTint.rgb * max(lum * 1.65, 0.12) + vec3<f32>(0.42) * core;
          c = mix(c, tinted, aura.u_fireTint.w);
        }
        col = col + Tr * a * c * bright;
        Tr = Tr * (1.0 - a);
      }
    }

    if (aura.u_fireB.z > 0.0 && y > 0.9 && y < 4.15) {
      let sm = fireSmoke(p, phase);
      dt = min(dt, max(0.075 * ds, sm.z * 0.85 * lip));
      if (sm.x > 0.0) {
        let a = 1.0 - exp(-2.7 * (1.0 + 1.6 * aura.u_fireE.w) * aura.u_fireB.z * sm.x * dt / ds);
        let lit = vec3<f32>(0.036, 0.038, 0.044) * (1.0 - 0.8 * aura.u_fireE.w) + vec3<f32>(0.24, 0.078, 0.018) * sm.y * sm.y * bright;
        col = col + Tr * a * lit;
        Tr = Tr * (1.0 - a);
      }
    }
    if (aura.u_fireD.z > 0.0) { dt = min(dt, max(fine, aura.u_fireD.z * 0.42 * W)); }
    let d = fract(jitter + f32(i) * 0.61803399) - 0.5;
    t = t + dt * (1.0 + d * select(0.0, 0.4, dt > fine * 1.01));
  }
  return vec4<f32>(col, 1.0 - Tr);
}

@fragment fn fs_main(
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) vFireLocal: vec3<f32>,
  @location(1) vFireCamLocal: vec3<f32>
) -> @location(0) vec4<f32> {
  let phase = fract((aura.u_time * aura.u_fireMeta.z) / 16.0 + aura.u_fireMeta.y);
  let w = F_TAU * phase;
  let flickerVal = 1.0 + 0.075 * sin(w * 5.0 + 0.6) + 0.06 * sin(w * 13.0 + 2.1) + 0.04 * sin(w * 29.0 + 4.4) + 0.025 * sin(w * 47.0 + 1.3);
  let jitter = fract(52.9829189 * fract(dot(fragCoord.xy, vec2<f32>(0.06711056, 0.00583715))) + fMod(floor(phase * 960.0), 8.0) * 0.61803399);
  let firePx = 2.0 / max(aura.u_resolution.y * abs(aura.u_projectionMatrix[1][1]), 1.0);
  let rd = normalize(vFireLocal - vFireCamLocal);
  let result = marchFire(vFireCamLocal, rd, phase, flickerVal, jitter, firePx);
  if (result.a <= 0.001) { discard; }
  return result;
}
`;

export const VOLUMETRIC_FIRE_SHADER_SOURCES = Object.freeze({
  glsl: Object.freeze({
    vertex: VOLUMETRIC_FIRE_VERTEX_GLSL,
    fragment: VOLUMETRIC_FIRE_FRAGMENT_GLSL
  }),
  wgsl: Object.freeze({
    vertex: VOLUMETRIC_FIRE_VERTEX_WGSL,
    fragment: VOLUMETRIC_FIRE_FRAGMENT_WGSL
  })
});
