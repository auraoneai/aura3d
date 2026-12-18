/**
 * Gridlock Courier (GU47 WP-28): the VFX preset pack and the skid-mark ring buffer.
 *
 * `registerCourierFx(app.effects)` registers the game's runtime effect kinds with `registerPreset` (E-F): tyre smoke
 * while drifting, the nitro streak, the delivery ring burst with its teal flash and camera punch (the signature
 * delivery beacon's payoff), one pickup sparkle per pickup kind and the traffic-bump puff. `SkidMarks` is a fixed
 * ring of road quads (one draw) laid behind the rear wheels while the car drifts; each quad fades over
 * `SKID_LIFE` seconds in its shader, so nothing is re-uploaded to fade them.
 *
 * Reduced motion (PRD §6.3): `fxScale(reduced)` halves particle counts and drops the camera punch; reduced flash caps
 * the delivery flash at 0.3 peak.
 */
import type { CustomSpec } from "./headlights";
import { WGSL_CLIP, WGSL_MATH, wgslStage } from "../shared/wgsl-twins";

/** Courier teal, reserved for the car, the drop-off beacon and the minimap (WP-28 identity). */
export const COURIER_TEAL = "#22c3c9";
export const SODIUM = "#ffb347";
export const TAIL_RED = "#ff3b3b";

type Layer = { readonly type: "emitter" | "mesh" | "ribbon" | "decal" | "light" | "camera"; readonly at?: number } & Readonly<Record<string, unknown>>;
export interface FxSpec { readonly name: string; readonly layers: readonly Layer[] }
/** The slice of `app.effects` the pack needs (structural, so the unit test can pass a recorder). */
export interface FxRegistry { registerPreset(kind: string, spec: FxSpec): void }

export const FX_KINDS = {
  tyreSmoke: "courier-tyre-smoke",
  nitro: "courier-nitro-streak",
  delivery: "courier-delivery-ring",
  deliveryCalm: "courier-delivery-ring-calm",
  missed: "courier-job-missed",
  coin: "courier-pickup-parcel",
  star: "courier-pickup-express",
  heart: "courier-pickup-care",
  bump: "courier-traffic-bump",
  speedLines: "courier-speed-lines",
  drizzle: "courier-drizzle"
} as const;

export type FxKind = (typeof FX_KINDS)[keyof typeof FX_KINDS];

/** Every preset of the pack, keyed by its registered name. */
export function courierFxPresets(): Record<FxKind, FxSpec> {
  return {
    [FX_KINDS.tyreSmoke]: {
      name: FX_KINDS.tyreSmoke,
      layers: [{ type: "emitter", preset: "spark", count: 2, speed: 2.2, life: 0.28, gravity: 4.2, drag: 1.8, size: 0.12, spread: 0.35, color: "#cfd8e3", blend: "normal", maxScreen: 0.035 }]
    },
    [FX_KINDS.nitro]: {
      name: FX_KINDS.nitro,
      layers: [{ type: "emitter", preset: "streak", count: 4, speed: 9, life: 0.35, size: 0.35, color: "#9ff3f5", additive: true }]
    },
    [FX_KINDS.delivery]: {
      name: FX_KINDS.delivery,
      layers: [
        { type: "emitter", preset: "ring", count: 1, size: 9, life: 0.6, color: COURIER_TEAL, additive: true },
        { type: "emitter", preset: "spark", count: 28, speed: 7, life: 0.9, gravity: 4, size: 0.25, color: "#bff7f8", additive: true },
        { type: "light", intensity: 6, range: 22, duration: 0.3, color: COURIER_TEAL },
        { type: "camera", punch: 0.35 }
      ]
    },
    [FX_KINDS.deliveryCalm]: {
      name: FX_KINDS.deliveryCalm,
      layers: [
        { type: "emitter", preset: "ring", count: 1, size: 9, life: 0.6, color: COURIER_TEAL, additive: true },
        { type: "emitter", preset: "spark", count: 14, speed: 5, life: 0.9, gravity: 4, size: 0.25, color: "#bff7f8", additive: true },
        { type: "light", intensity: 1.6, range: 22, duration: 0.2, color: COURIER_TEAL }
      ]
    },
    [FX_KINDS.missed]: {
      name: FX_KINDS.missed,
      layers: [{ type: "emitter", preset: "dust", count: 10, speed: 2, life: 0.9, size: 0.6, color: "#8a7d78" }]
    },
    [FX_KINDS.coin]: { name: FX_KINDS.coin, layers: [{ type: "emitter", preset: "pickup-gold", count: 10, speed: 3, life: 0.6, color: "#ffc35c", additive: true }] },
    [FX_KINDS.star]: { name: FX_KINDS.star, layers: [{ type: "emitter", preset: "pickup-star", count: 14, speed: 4, life: 0.7, color: "#fff0a8", additive: true }] },
    [FX_KINDS.heart]: { name: FX_KINDS.heart, layers: [{ type: "emitter", preset: "pickup-heart", count: 10, speed: 3, life: 0.6, color: "#ff7aa0", additive: true }] },
    [FX_KINDS.speedLines]: {
      name: FX_KINDS.speedLines,
      layers: [{ type: "emitter", preset: "streak", count: 3, speed: 26, life: 0.22, size: 0.12, spread: 0.15, color: "#e8f6f7", additive: true, maxScreen: 0.12 }]
    },
    [FX_KINDS.drizzle]: {
      name: FX_KINDS.drizzle,
      layers: [{ type: "emitter", preset: "streak", count: 14, speed: 9, life: 0.5, gravity: 9, size: 0.05, spread: 0.05, direction: [0.08, -1, 0.04], color: "#bcd0dc", additive: true, maxScreen: 0.06 }]
    },
    [FX_KINDS.bump]: {
      name: FX_KINDS.bump,
      layers: [
        { type: "emitter", preset: "debris", count: 6, speed: 3, life: 0.5, size: 0.12, color: "#3a3f48" },
        { type: "camera", shake: 0.25 }
      ]
    }
  };
}

/** Registers the pack (idempotent per registry: the engine replaces a preset of the same name). */
export function registerCourierFx(effects: FxRegistry | undefined | null): readonly FxKind[] {
  if (!effects) return [];
  const presets = courierFxPresets();
  for (const [kind, spec] of Object.entries(presets)) effects.registerPreset(kind, spec);
  return Object.keys(presets) as FxKind[];
}

/** Particle-count scale and camera feedback for the player's motion setting (PRD §6.3: emission halves). */
export function fxScale(reducedMotion: boolean): { count: number; camera: boolean } {
  return reducedMotion ? { count: 0.5, camera: false } : { count: 1, camera: true };
}

/** The delivery burst kind: reduced motion or reduced flash take the calm variant (flash 0.3 of peak, no punch). */
export const deliveryKind = (reducedMotion: boolean, reducedFlash: boolean): FxKind => (reducedMotion || reducedFlash ? FX_KINDS.deliveryCalm : FX_KINDS.delivery);

/** Smoke puffs per second while drifting (one puff per rear wheel per emit). */
export const SMOKE_RATE = 10;

/** GC-V1 speed lines: from this speed (m/s, about 100 km/h) or while boosting, emitted this often (s). */
export const SPEED_LINES = { minSpeed: 28, interval: 0.07, ahead: 7, ring: 2.6, y: 1.4 } as const;

/**
 * Where a batch of speed lines spawns: ahead of the car on a ring around its path, streaking back past the camera.
 * Off under reduced motion (PRD §6.3). `seed` picks the ring angle deterministically.
 */
export function speedLineSpawn(car: { x: number; z: number; heading: number; speed: number; boosting: boolean }, seed: number, reducedMotion: boolean): { at: [number, number, number]; normal: [number, number, number] } | null {
  if (reducedMotion || (Math.abs(car.speed) < SPEED_LINES.minSpeed && !car.boosting)) return null;
  const s = Math.sin(car.heading), c = Math.cos(car.heading);
  const a = (seed * 2.399963) % (Math.PI * 2);
  const lat = Math.cos(a) * SPEED_LINES.ring;
  const up = Math.max(0.3, SPEED_LINES.y + Math.sin(a) * SPEED_LINES.ring * 0.5);
  return { at: [car.x + s * SPEED_LINES.ahead + c * lat, up, car.z + c * SPEED_LINES.ahead - s * lat], normal: [-s, 0, -c] };
}

/** GC-V3 intro drizzle: the post-rain shower ends at 0:20 of the shift (real shift clock; off when `?at=` pins). */
export const DRIZZLE = { until: 20, fade: 6, interval: 0.1, box: 18, top: 9 } as const;

/** Drizzle density 0..1 at a shift second (1 until 0:14, fading to 0 at 0:20). */
export const drizzleAt = (elapsed: number): number => Math.max(0, Math.min(1, (DRIZZLE.until - elapsed) / DRIZZLE.fade));

/** One drizzle batch position: above a point in a box around and ahead of the car (seeded). */
export function drizzleSpawn(car: { x: number; z: number; heading: number }, seed: number): [number, number, number] {
  const h = (k: number): number => {
    const v = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const s = Math.sin(car.heading), c = Math.cos(car.heading);
  const ahead = 4 + h(1) * DRIZZLE.box, lat = (h(2) - 0.5) * DRIZZLE.box;
  return [car.x + s * ahead + c * lat, DRIZZLE.top, car.z + c * ahead - s * lat];
}

/* ------------------------------------------------------------------ skid marks */

/** Seconds a skid quad takes to fade out. */
export const SKID_LIFE = 20;
/** Quads in the ring (one draw). */
export const SKID_QUADS = 384;
/** A new quad pair is laid once the car moved this far, metres. */
export const SKID_STEP = 0.7;
const SKID_HALF_W = 0.115;
/** Rear wheel track half-width and the wheels' distance behind the car's centre, metres. */
const REAR = { halfTrack: 0.78, back: 1.35 } as const;

/**
 * Ring buffer of skid quads in world space. Each quad joins the previous and the current rear-wheel position of one
 * wheel; the second uv channel holds its birth time, which the shader fades over `SKID_LIFE`. A never-written quad
 * has birth -1e6 and is fully transparent.
 */
export class SkidMarks {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  private next = 0;
  private laid = 0;
  private last: { l: [number, number]; r: [number, number] } | null = null;
  /** Number of quads written since the last `reset` (capped by the ring size when counting live ones). */
  get written(): number { return this.laid; }

  constructor(readonly capacity = SKID_QUADS) {
    this.positions = new Float32Array(capacity * 4 * 3);
    this.normals = new Float32Array(capacity * 4 * 3);
    this.uvs = new Float32Array(capacity * 4 * 2);
    this.indices = new Uint32Array(capacity * 6);
    for (let q = 0; q < capacity; q++) {
      const v = q * 4;
      this.indices.set([v, v + 1, v + 2, v, v + 2, v + 3], q * 6);
      for (let k = 0; k < 4; k++) {
        this.normals[(v + k) * 3 + 1] = 1;
        this.positions[(v + k) * 3 + 1] = -50;
        this.uvs[(v + k) * 2] = k < 2 ? 0 : 1;
        this.uvs[(v + k) * 2 + 1] = -1e6;
      }
    }
  }

  reset(): void {
    this.last = null;
    this.laid = 0;
    this.next = 0;
    for (let i = 0; i < this.uvs.length; i += 2) this.uvs[i + 1] = -1e6;
  }

  /** Lift the pen (the car stopped drifting): the next `lay` starts a new mark. */
  lift(): void {
    this.last = null;
  }

  /** Lays marks behind both rear wheels; returns the number of quads written (0 or 2). */
  lay(x: number, z: number, heading: number, time: number): number {
    const s = Math.sin(heading);
    const c = Math.cos(heading);
    // car forward is (sin h, cos h); right is (cos h, -sin h)
    const wheel = (side: number): [number, number] => [x - s * REAR.back + c * REAR.halfTrack * side, z - c * REAR.back - s * REAR.halfTrack * side];
    const l = wheel(-1);
    const r = wheel(1);
    if (!this.last) {
      this.last = { l, r };
      return 0;
    }
    if (Math.hypot(l[0] - this.last.l[0], l[1] - this.last.l[1]) < SKID_STEP) return 0;
    this.quad(this.last.l, l, time);
    this.quad(this.last.r, r, time);
    this.last = { l, r };
    return 2;
  }

  /** Quads still visible at `time`. */
  liveCount(time: number): number {
    let n = 0;
    for (let q = 0; q < this.capacity; q++) if (time - this.uvs[q * 8 + 1]! < SKID_LIFE) n++;
    return n;
  }

  private quad(a: [number, number], b: [number, number], time: number): void {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const px = (-dz / len) * SKID_HALF_W;
    const pz = (dx / len) * SKID_HALF_W;
    const v = this.next * 4;
    const y = 0.035;
    const put = (k: number, x: number, z: number) => {
      this.positions[(v + k) * 3] = x;
      this.positions[(v + k) * 3 + 1] = y;
      this.positions[(v + k) * 3 + 2] = z;
      this.uvs[(v + k) * 2 + 1] = time;
    };
    put(0, a[0] - px, a[1] - pz);
    put(1, b[0] - px, b[1] - pz);
    put(2, b[0] + px, b[1] + pz);
    put(3, a[0] + px, a[1] + pz);
    this.next = (this.next + 1) % this.capacity;
    this.laid++;
  }
}

export const SKID_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * (modelMatrix * vec4(position, 1.0));
}`;

export const SKID_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float age = skidNow - vUv.y;
  float lifeFade = clamp(1.0 - age / skidLife, 0.0, 1.0);
  float edge = smoothstep(0.0, 0.22, vUv.x) * (1.0 - smoothstep(0.78, 1.0, vUv.x));
  float tread = 0.72 + 0.28 * smoothstep(0.16, 0.52, abs(sin(vUv.x * 9.424778)));
  float a = 0.74 * lifeFade * edge * tread;
  outColor = vec4(vec3(0.02, 0.022, 0.028), (a == a) ? a : 0.0);
}`;

/** A3/W6: WGSL twin for the WebGPU backend; WebGL2 keeps drawing the GLSL. Line for line. */
export const SKID_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct SkidVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> SkidVarying {
  var out: SkidVarying;
  out.uv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)));
  return out;
}`);

export const SKID_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let age = aura.u_skidNow - vUv.y;
  let lifeFade = clamp(1.0 - age / aura.u_skidLife, 0.0, 1.0);
  let edge = smoothstep(0.0, 0.22, vUv.x) * (1.0 - smoothstep(0.78, 1.0, vUv.x));
  let tread = 0.72 + 0.28 * smoothstep(0.16, 0.52, abs(sin(vUv.x * 9.424778)));
  let a = 0.74 * lifeFade * edge * tread;
  return vec4<f32>(vec3<f32>(0.02, 0.022, 0.028), a3dFinite1(a));
}`);

/** `skidNow` is written each frame with `setUniform` (no recompiles); `time` is avoided (an engine built-in). */
export const skidSpec = (): CustomSpec => ({
  glsl: { vertex: SKID_VERTEX, fragment: SKID_FRAGMENT },
  wgsl: { vertex: SKID_VERTEX_WGSL, fragment: SKID_FRAGMENT_WGSL },
  uniforms: { skidNow: { type: "f32", value: 0 }, skidLife: { type: "f32", value: SKID_LIFE } },
  transparent: true,
  depthWrite: false,
  depthTest: true,
  blending: "normal",
  side: "double"
});

/**
 * 6.4.2 Occluded city rain streaks (paired GLSL ES 3.00 + WebGPU WGSL):
 * Instanced slanted raindrop streaks wrapped smoothly around `rainOrigin` (the courier) and cleanly occluded
 * inside the 60 m city-block building & shopfront-awning footprints so streaks fall over wet streets & open sky.
 */
export const CITY_RAIN_COUNT = 128;

export const CITY_RAIN_VERTEX = /* glsl */ `
out vec2 vRainUv;
out vec3 vRainWorld;
out float vRainSeed;
void main() {
  vRainUv = uv;
  vec3 off = instanceMatrix[3].xyz;
  vRainSeed = fract(sin(dot(off.xz, vec2(12.9898, 78.233))) * 43758.5453);
  float t = mod(u_time, 1200.0);
  float wx = rainOrigin.x + mod(off.x - rainOrigin.x + 32.0, 64.0) - 32.0;
  float wz = rainOrigin.z + mod(off.z - rainOrigin.z + 32.0, 64.0) - 32.0;
  float wy = mod(off.y + vRainSeed * 20.0 - t * (16.5 + 5.5 * vRainSeed), 20.0) + 0.5;
  vec3 toCam = cameraPosition - vec3(wx, wy, wz);
  vec2 side2 = normalize(vec2(-toCam.z, toCam.x) + vec2(1e-4, 0.0));
  vec3 wp = vec3(wx, wy, wz)
    + vec3(side2.x, 0.0, side2.y) * (position.x * 0.048)
    + vec3(0.08, 1.0, 0.04) * (position.z * (1.25 + 0.55 * vRainSeed));
  vRainWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

export const CITY_RAIN_FRAGMENT = /* glsl */ `
in vec2 vRainUv;
in vec3 vRainWorld;
in float vRainSeed;
out vec4 outColor;
void main() {
  // Occlude rain beneath building roofs & shopfront awnings on the 60 m block grid
  vec2 blkRel = abs(mod(vRainWorld.xz + vec2(30.0), 60.0) - vec2(30.0));
  float underRoof = step(blkRel.x, 18.6) * step(blkRel.y, 18.6) * step(vRainWorld.y, 14.0);
  if (underRoof > 0.5) discard;
  float across = 1.0 - smoothstep(0.0, 0.48, abs(vRainUv.x - 0.5));
  float along = smoothstep(0.0, 0.24, vRainUv.y) * (1.0 - smoothstep(0.68, 1.0, vRainUv.y));
  float dist = length(cameraPosition - vRainWorld);
  float fade = smoothstep(2.2, 7.5, dist) * (1.0 - smoothstep(28.0, 56.0, dist)) * smoothstep(0.25, 1.6, vRainWorld.y);
  vec3 tint = mix(vec3(0.62, 0.80, 0.98), vec3(0.95, 0.82, 0.62), smoothstep(0.62, 0.95, vRainSeed) * 0.55);
  float a = across * along * fade * rainAlpha;
  outColor = vec4(tint * a * 1.3, a);
}`;

export const CITY_RAIN_VERTEX_WGSL = wgslStage([WGSL_CLIP, WGSL_MATH], /* wgsl */ `
struct CityRainVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) world: vec3<f32>,
  @location(2) seed: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> CityRainVarying {
  var out: CityRainVarying;
  let _mKeep = a_instanceMatrix0.x + a_instanceMatrix1.y + a_instanceMatrix2.z;
  let off = a_instanceMatrix3.xyz + vec3<f32>(0.0 * _mKeep);
  let seed = fract(sin(dot(off.xz, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  let t = a3dModF(aura.u_time, 1200.0);
  let wx = aura.u_rainOrigin.x + a3dModF(off.x - aura.u_rainOrigin.x + 32.0, 64.0) - 32.0;
  let wz = aura.u_rainOrigin.z + a3dModF(off.z - aura.u_rainOrigin.z + 32.0, 64.0) - 32.0;
  let wy = a3dModF(off.y + seed * 20.0 - t * (16.5 + 5.5 * seed), 20.0) + 0.5;
  let toCam = aura.u_cameraPosition - vec3<f32>(wx, wy, wz);
  let side2 = normalize(vec2<f32>(-toCam.z, toCam.x) + vec2<f32>(1e-4, 0.0));
  let wp = vec3<f32>(wx, wy, wz)
    + vec3<f32>(side2.x, 0.0, side2.y) * (a_position.x * 0.048)
    + vec3<f32>(0.08, 1.0, 0.04) * (a_position.z * (1.25 + 0.55 * seed));
  out.uv = a_uv;
  out.world = wp;
  out.seed = seed;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(wp, 1.0));
  return out;
}`);

export const CITY_RAIN_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(@location(0) vRainUv: vec2<f32>, @location(1) vRainWorld: vec3<f32>, @location(2) vRainSeed: f32) -> @location(0) vec4<f32> {
  let bx = abs(a3dModF(vRainWorld.x + 30.0, 60.0) - 30.0);
  let bz = abs(a3dModF(vRainWorld.z + 30.0, 60.0) - 30.0);
  let underRoof = step(bx, 18.6) * step(bz, 18.6) * step(vRainWorld.y, 14.0);
  if (underRoof > 0.5) { discard; }
  let across = 1.0 - smoothstep(0.0, 0.48, abs(vRainUv.x - 0.5));
  let along = smoothstep(0.0, 0.24, vRainUv.y) * (1.0 - smoothstep(0.68, 1.0, vRainUv.y));
  let dist = length(aura.u_cameraPosition - vRainWorld);
  let fade = smoothstep(2.2, 7.5, dist) * (1.0 - smoothstep(28.0, 56.0, dist)) * smoothstep(0.25, 1.6, vRainWorld.y);
  let tint = mix(vec3<f32>(0.62, 0.80, 0.98), vec3<f32>(0.95, 0.82, 0.62), vec3<f32>(smoothstep(0.62, 0.95, vRainSeed) * 0.55));
  let a = across * along * fade * aura.u_rainAlpha;
  return vec4<f32>(tint * a * 1.3, a);
}`);

export const cityRainSpec = (alpha = 0.26): CustomSpec => ({
  glsl: { vertex: CITY_RAIN_VERTEX, fragment: CITY_RAIN_FRAGMENT },
  wgsl: { vertex: CITY_RAIN_VERTEX_WGSL, fragment: CITY_RAIN_FRAGMENT_WGSL },
  uniforms: {
    rainOrigin: { type: "vec3", value: [0, 0, 0] },
    rainAlpha: { type: "f32", value: alpha }
  },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});
