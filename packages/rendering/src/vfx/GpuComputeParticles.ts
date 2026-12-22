/**
 * Aura3D 6.4.0 — WebGPU Storage-Buffer Compute Particle Engine + Deterministic
 * WebGL2 / CPU Instanced Fallback with Scene Depth-Buffer Bounce Collision,
 * Soft Depth Fade, Curl-Noise Turbulence, Sub-Emitters & 3D Mesh Debris.
 *
 * Zero top-level side effects; zero per-step heap allocations in hot loops.
 */

import { GPU_PARTICLES_RENDER_STANDALONE_VERTEX_GLSL_TEMPLATE, GPU_PARTICLES_RENDER_STANDALONE_FRAGMENT_GLSL_TEMPLATE } from "./shaders/GpuComputeParticles.glsl";

export type GpuParticlePreset = "explosion-debris" | "sparks" | "smoke" | "magic";

export type GpuParticleRenderMode = "billboard" | "mesh-debris";

export const GPU_PARTICLE_PRESET_NAMES: readonly GpuParticlePreset[] = Object.freeze([
  "explosion-debris",
  "sparks",
  "smoke",
  "magic"
]);

/** Float stride per particle in the packed GPU storage buffer (`64` bytes / `4 × vec4<f32>`). */
export const GPU_PARTICLE_STRIDE_FLOATS = 16;

/** Float stride per instance in the WebGL2 instanced VBO fallback (`posSize: vec4`, `color: vec4`, `rotAge: vec4`). */
export const GPU_PARTICLE_INSTANCE_STRIDE_FLOATS = 12;

export interface GpuParticleDepthCollisionOptions {
  /** Restitution coefficient in [0, 1.5] (default 0.55). */
  readonly bounce?: number;
  /** Tangential surface friction in [0, 1] (default 0.25). */
  readonly friction?: number;
  /** Depth slab thickness in metres for depth-buffer intersection (default 0.65). */
  readonly thickness?: number;
  /**
   * Horizontal floor height used when the step has no scene depth: the CPU simulation (no WebGPU compute, no WebGL2
   * transform feedback) and headless `step()` calls. Inside the renderer both GPU paths always collide against this
   * frame's depth (the scene depth copy, or the particle depth prepass on a target without sampleable depth); only a
   * prepass that fails on the device falls back to this plane for that frame (`GPU_PARTICLES_DEPTH_PREPASS_FAILED`).
   */
  readonly groundY?: number;
}

export interface GpuParticleSubEmitterOptions {
  readonly enabled?: boolean;
  /** Emit child particles upon a depth-buffer bounce (default true when enabled). */
  readonly onBounce?: boolean;
  /** Emit child particles upon parent particle death (default false). */
  readonly onDeath?: boolean;
  /** Number of child particles spawned per trigger in [1, 8] (default 2). */
  readonly spawnCount?: number;
  /** Child speed multiplier relative to parent speed in [0.05, 3] (default 0.55). */
  readonly speedScale?: number;
  /** Child lifetime multiplier in [0.05, 2] (default 0.45). */
  readonly lifeScale?: number;
  /** Child size multiplier in [0.1, 2] (default 0.55). */
  readonly sizeScale?: number;
  /** Optional override RGBA colour for child sub-emitter particles. */
  readonly color?: readonly [number, number, number, number];
}

export interface GpuComputeParticlesOptions {
  /** Maximum active particle count in [1, 1_000_000] (default preset-specific). */
  readonly count?: number;
  /** Built-in behavioural & visual preset (default `"sparks"`). */
  readonly preset?: GpuParticlePreset;
  /** Enable or configure scene depth-buffer bounce collision. */
  readonly depthCollision?: boolean | GpuParticleDepthCollisionOptions;
  /** Soft depth-fade transition width in metres in [0, 32] (default 0.45). */
  readonly softDepthFade?: number;
  /** 3D divergence-free curl-noise turbulence strength in [0, 50] (default preset-specific). */
  readonly curlNoise?: number;
  /** Spatial frequency of curl noise in [0.05, 16] (default preset-specific). */
  readonly curlFrequency?: number;
  /** World-space gravity acceleration vector `[x, y, z]`. */
  readonly gravity?: readonly [number, number, number];
  /** Exponential velocity drag coefficient in [0, 20]. */
  readonly drag?: number;
  /** Emitter world origin `[x, y, z]`. */
  readonly origin?: readonly [number, number, number];
  /** Initial cone/sphere directional spread in [0, Math.PI]. */
  readonly spread?: number;
  /** Primary emission direction `[x, y, z]`. */
  readonly direction?: readonly [number, number, number];
  /** `[min, max]` initial speed in m/s. */
  readonly speedRange?: readonly [number, number];
  /** `[min, max]` particle lifetime in seconds. */
  readonly lifetimeRange?: readonly [number, number];
  /** `[min, max]` particle world size in metres. */
  readonly sizeRange?: readonly [number, number];
  /** Birth RGBA colour `[r, g, b, a]`. */
  readonly colorStart?: readonly [number, number, number, number];
  /** Death RGBA colour `[r, g, b, a]`. */
  readonly colorEnd?: readonly [number, number, number, number];
  /** Deterministic PRNG seed (uint32). */
  readonly seed?: number;
  /** Billboard quads or 3D tumbling debris meshes. */
  readonly renderMode?: GpuParticleRenderMode;
  /** Optional bounce/death sub-emitter spawning into spare ring slots. */
  readonly subEmitters?: GpuParticleSubEmitterOptions;
  /** Loop/respawn dead particles automatically (default true). */
  readonly looping?: boolean;
}

export interface GpuParticlePresetConfig {
  readonly preset: GpuParticlePreset;
  readonly count: number;
  readonly renderMode: GpuParticleRenderMode;
  readonly gravity: readonly [number, number, number];
  readonly drag: number;
  readonly curlNoise: number;
  readonly curlFrequency: number;
  readonly direction: readonly [number, number, number];
  readonly spread: number;
  readonly speedRange: readonly [number, number];
  readonly lifetimeRange: readonly [number, number];
  readonly sizeRange: readonly [number, number];
  readonly softDepthFade: number;
  readonly bounce: number;
  readonly friction: number;
  readonly colorStart: readonly [number, number, number, number];
  readonly colorEnd: readonly [number, number, number, number];
}

export const GPU_PARTICLE_PRESETS: Readonly<Record<GpuParticlePreset, GpuParticlePresetConfig>> = Object.freeze({
  "explosion-debris": Object.freeze({
    preset: "explosion-debris",
    count: 2048,
    renderMode: "mesh-debris",
    gravity: Object.freeze([0, -14.5, 0] as const),
    drag: 0.35,
    curlNoise: 1.8,
    curlFrequency: 0.75,
    direction: Object.freeze([0, 1, 0] as const),
    spread: Math.PI * 0.85,
    speedRange: Object.freeze([4.5, 16.0] as const),
    lifetimeRange: Object.freeze([1.1, 2.8] as const),
    sizeRange: Object.freeze([0.06, 0.24] as const),
    softDepthFade: 0.25,
    bounce: 0.42,
    friction: 0.38,
    colorStart: Object.freeze([1.8, 0.82, 0.28, 1.0] as const),
    colorEnd: Object.freeze([0.16, 0.14, 0.13, 0.0] as const)
  }),
  sparks: Object.freeze({
    preset: "sparks",
    count: 4096,
    renderMode: "billboard",
    gravity: Object.freeze([0, -9.81, 0] as const),
    drag: 0.48,
    curlNoise: 2.6,
    curlFrequency: 1.6,
    direction: Object.freeze([0, 1, 0] as const),
    spread: Math.PI * 0.55,
    speedRange: Object.freeze([3.0, 12.5] as const),
    lifetimeRange: Object.freeze([0.35, 1.35] as const),
    sizeRange: Object.freeze([0.02, 0.07] as const),
    softDepthFade: 0.18,
    bounce: 0.68,
    friction: 0.18,
    colorStart: Object.freeze([2.4, 1.65, 0.55, 1.0] as const),
    colorEnd: Object.freeze([1.4, 0.22, 0.04, 0.0] as const)
  }),
  smoke: Object.freeze({
    preset: "smoke",
    count: 1024,
    renderMode: "billboard",
    gravity: Object.freeze([0, 1.35, 0] as const),
    drag: 1.65,
    curlNoise: 3.2,
    curlFrequency: 0.45,
    direction: Object.freeze([0, 1, 0] as const),
    spread: Math.PI * 0.35,
    speedRange: Object.freeze([0.6, 2.4] as const),
    lifetimeRange: Object.freeze([2.2, 5.0] as const),
    sizeRange: Object.freeze([0.35, 1.25] as const),
    softDepthFade: 0.85,
    bounce: 0.08,
    friction: 0.65,
    colorStart: Object.freeze([0.48, 0.49, 0.52, 0.62] as const),
    colorEnd: Object.freeze([0.22, 0.23, 0.25, 0.0] as const)
  }),
  magic: Object.freeze({
    preset: "magic",
    count: 3072,
    renderMode: "billboard",
    gravity: Object.freeze([0, 0.65, 0] as const),
    drag: 0.95,
    curlNoise: 5.4,
    curlFrequency: 1.15,
    direction: Object.freeze([0, 1, 0] as const),
    spread: Math.PI,
    speedRange: Object.freeze([0.9, 4.2] as const),
    lifetimeRange: Object.freeze([0.9, 2.6] as const),
    sizeRange: Object.freeze([0.04, 0.16] as const),
    softDepthFade: 0.55,
    bounce: 0.78,
    friction: 0.1,
    colorStart: Object.freeze([0.45, 1.55, 2.4, 1.0] as const),
    colorEnd: Object.freeze([1.45, 0.35, 2.1, 0.0] as const)
  })
});

export interface ParticleSceneDepthBuffer {
  readonly kind: "depth-texture";
  readonly width: number;
  readonly height: number;
  /** Row-major positive linear camera-space depth in metres (`0` or `>= 1e20` = sky/no hit). */
  readonly linearDepth: Float32Array;
  /** Column-major 4×4 view-projection matrix. */
  readonly viewProj: ArrayLike<number>;
  /** Column-major 4×4 inverse view-projection matrix for depth normal reconstruction. */
  readonly invViewProj: ArrayLike<number>;
  /** Camera world-space position. */
  readonly cameraPos: readonly [number, number, number];
  /** Camera world-space forward unit vector (used for linear depth projection). */
  readonly cameraForward: readonly [number, number, number];
}

export interface ParticleSurfaceCollisionHit {
  readonly surfacePoint: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
}

export interface ParticleSurfaceOracle {
  readonly kind: "surface-oracle";
  sampleCollision(
    x: number,
    y: number,
    z: number,
    prevX: number,
    prevY: number,
    prevZ: number
  ): ParticleSurfaceCollisionHit | null;
}

export type ParticleDepthCollisionInput = ParticleSceneDepthBuffer | ParticleSurfaceOracle;

export interface DepthCollisionResolution {
  readonly collided: boolean;
  readonly px: number;
  readonly py: number;
  readonly pz: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
}

export interface GpuParticleStepStats {
  readonly aliveCount: number;
  readonly bounceCount: number;
  readonly subEmittedCount: number;
  readonly stepCount: number;
  readonly elapsed: number;
}

export interface GpuParticleShaderBundle {
  readonly computeWgsl: string;
  readonly renderWgsl: string;
  readonly renderGlsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneRenderGlsl: { readonly vertex: string; readonly fragment: string };
}

export interface NormalizedGpuComputeParticlesConfig {
  readonly count: number;
  readonly preset: GpuParticlePreset;
  readonly renderMode: GpuParticleRenderMode;
  readonly depthCollisionEnabled: boolean;
  readonly bounce: number;
  readonly friction: number;
  readonly collisionThickness: number;
  readonly groundY: number | undefined;
  readonly softDepthFade: number;
  readonly curlNoise: number;
  readonly curlFrequency: number;
  readonly gravity: readonly [number, number, number];
  readonly drag: number;
  readonly origin: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly spread: number;
  readonly speedRange: readonly [number, number];
  readonly lifetimeRange: readonly [number, number];
  readonly sizeRange: readonly [number, number];
  readonly colorStart: readonly [number, number, number, number];
  readonly colorEnd: readonly [number, number, number, number];
  readonly seed: number;
  readonly looping: boolean;
  readonly subEmitters: {
    readonly enabled: boolean;
    readonly onBounce: boolean;
    readonly onDeath: boolean;
    readonly spawnCount: number;
    readonly speedScale: number;
    readonly lifeScale: number;
    readonly sizeScale: number;
    readonly color: readonly [number, number, number, number];
  };
}

function assertFiniteNumber(value: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`GpuComputeParticles: ${name} must be a finite number.`);
  }
  return value;
}

function assertRange(value: number, min: number, max: number, name: string): number {
  assertFiniteNumber(value, name);
  if (value < min || value > max) {
    throw new RangeError(`GpuComputeParticles: ${name} must be within [${min}, ${max}], got ${value}.`);
  }
  return value;
}

function assertVec3(v: readonly [number, number, number], name: string): readonly [number, number, number] {
  if (!Array.isArray(v) || v.length !== 3) {
    throw new RangeError(`GpuComputeParticles: ${name} must be a 3-element tuple.`);
  }
  return Object.freeze([
    assertFiniteNumber(v[0], `${name}[0]`),
    assertFiniteNumber(v[1], `${name}[1]`),
    assertFiniteNumber(v[2], `${name}[2]`)
  ] as const);
}

function assertVec4(v: readonly [number, number, number, number], name: string): readonly [number, number, number, number] {
  if (!Array.isArray(v) || v.length !== 4) {
    throw new RangeError(`GpuComputeParticles: ${name} must be a 4-element tuple.`);
  }
  return Object.freeze([
    assertFiniteNumber(v[0], `${name}[0]`),
    assertFiniteNumber(v[1], `${name}[1]`),
    assertFiniteNumber(v[2], `${name}[2]`),
    assertFiniteNumber(v[3], `${name}[3]`)
  ] as const);
}

function assertMinMax(v: readonly [number, number], minAllowed: number, name: string): readonly [number, number] {
  if (!Array.isArray(v) || v.length !== 2) {
    throw new RangeError(`GpuComputeParticles: ${name} must be a [min, max] tuple.`);
  }
  const lo = assertFiniteNumber(v[0], `${name}[0]`);
  const hi = assertFiniteNumber(v[1], `${name}[1]`);
  if (lo < minAllowed || hi < lo) {
    throw new RangeError(`GpuComputeParticles: ${name} must satisfy ${minAllowed} <= min <= max.`);
  }
  return Object.freeze([lo, hi] as const);
}

export function normalizeGpuComputeParticlesOptions(
  options: GpuComputeParticlesOptions = {}
): NormalizedGpuComputeParticlesConfig {
  const preset: GpuParticlePreset = options.preset ?? "sparks";
  const base = GPU_PARTICLE_PRESETS[preset];
  if (!base) {
    throw new RangeError(
      `GpuComputeParticles: unknown preset "${String(preset)}". Expected ${GPU_PARTICLE_PRESET_NAMES.join(" | ")}.`
    );
  }

  const countRaw = options.count ?? base.count;
  const count = Math.floor(assertRange(countRaw, 1, 1_000_000, "count"));
  if (count !== countRaw) {
    throw new RangeError(`GpuComputeParticles: count must be an integer in [1, 1000000], got ${countRaw}.`);
  }

  const renderMode: GpuParticleRenderMode = options.renderMode ?? base.renderMode;
  if (renderMode !== "billboard" && renderMode !== "mesh-debris") {
    throw new RangeError(`GpuComputeParticles: invalid renderMode "${String(renderMode)}".`);
  }

  let depthCollisionEnabled = false;
  let bounce = base.bounce;
  let friction = base.friction;
  let collisionThickness = 0.65;
  let groundY: number | undefined;
  if (options.depthCollision === true) {
    depthCollisionEnabled = true;
  } else if (options.depthCollision && typeof options.depthCollision === "object") {
    depthCollisionEnabled = true;
    bounce = assertRange(options.depthCollision.bounce ?? base.bounce, 0, 1.5, "depthCollision.bounce");
    friction = assertRange(options.depthCollision.friction ?? base.friction, 0, 1, "depthCollision.friction");
    collisionThickness = assertRange(options.depthCollision.thickness ?? 0.65, 0.01, 20, "depthCollision.thickness");
    if (options.depthCollision.groundY !== undefined) {
      groundY = assertFiniteNumber(options.depthCollision.groundY, "depthCollision.groundY");
    }
  }

  const softDepthFade = assertRange(options.softDepthFade ?? base.softDepthFade, 0, 32, "softDepthFade");
  const curlNoise = assertRange(options.curlNoise ?? base.curlNoise, 0, 50, "curlNoise");
  const curlFrequency = assertRange(options.curlFrequency ?? base.curlFrequency, 0.05, 16, "curlFrequency");
  const drag = assertRange(options.drag ?? base.drag, 0, 20, "drag");
  const spread = assertRange(options.spread ?? base.spread, 0, Math.PI, "spread");
  const gravity = options.gravity ? assertVec3(options.gravity, "gravity") : base.gravity;
  const origin = options.origin ? assertVec3(options.origin, "origin") : Object.freeze([0, 0, 0] as const);
  const rawDir = options.direction ? assertVec3(options.direction, "direction") : base.direction;
  const dirLen = Math.hypot(rawDir[0], rawDir[1], rawDir[2]);
  if (dirLen <= 1e-6) {
    throw new RangeError("GpuComputeParticles: direction vector must be non-zero.");
  }
  const direction = Object.freeze([rawDir[0] / dirLen, rawDir[1] / dirLen, rawDir[2] / dirLen] as const);
  const speedRange = options.speedRange ? assertMinMax(options.speedRange, 0, "speedRange") : base.speedRange;
  const lifetimeRange = options.lifetimeRange ? assertMinMax(options.lifetimeRange, 0.01, "lifetimeRange") : base.lifetimeRange;
  const sizeRange = options.sizeRange ? assertMinMax(options.sizeRange, 0.001, "sizeRange") : base.sizeRange;
  const colorStart = options.colorStart ? assertVec4(options.colorStart, "colorStart") : base.colorStart;
  const colorEnd = options.colorEnd ? assertVec4(options.colorEnd, "colorEnd") : base.colorEnd;
  const seed = options.seed === undefined ? 0x64a01337 : (assertFiniteNumber(options.seed, "seed") >>> 0);

  const subOpt = options.subEmitters;
  const subEnabled = Boolean(subOpt?.enabled);
  const subEmitters = Object.freeze({
    enabled: subEnabled,
    onBounce: subOpt?.onBounce ?? true,
    onDeath: subOpt?.onDeath ?? false,
    spawnCount: Math.floor(assertRange(subOpt?.spawnCount ?? 2, 1, 8, "subEmitters.spawnCount")),
    speedScale: assertRange(subOpt?.speedScale ?? 0.55, 0.05, 3, "subEmitters.speedScale"),
    lifeScale: assertRange(subOpt?.lifeScale ?? 0.45, 0.05, 2, "subEmitters.lifeScale"),
    sizeScale: assertRange(subOpt?.sizeScale ?? 0.55, 0.1, 2, "subEmitters.sizeScale"),
    color: subOpt?.color ? assertVec4(subOpt.color, "subEmitters.color") : colorStart
  });

  return Object.freeze({
    count,
    preset,
    renderMode,
    depthCollisionEnabled,
    bounce,
    friction,
    collisionThickness,
    groundY,
    softDepthFade,
    curlNoise,
    curlFrequency,
    gravity,
    drag,
    origin,
    direction,
    spread,
    speedRange,
    lifetimeRange,
    sizeRange,
    colorStart,
    colorEnd,
    seed,
    looping: options.looping ?? true,
    subEmitters
  });
}

/* ========================================================================= */
/* Deterministic Hash & 3D Curl Noise (exact CPU mirror of WGSL compute)     */
/* ========================================================================= */

function pcgHashU32(input: number): number {
  let state = (Math.imul(input >>> 0, 747796405) + 2891336453) >>> 0;
  const shifted = ((state >>> ((state >>> 28) + 4)) ^ state) >>> 0;
  state = Math.imul(shifted, 277803737) >>> 0;
  return ((state >>> 22) ^ state) >>> 0;
}

function hash01(seed: number): number {
  return pcgHashU32(seed) * (1 / 4294967296);
}

function lattice3(ix: number, iy: number, iz: number): number {
  const h = (Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(iz | 0, 2147483647)) >>> 0;
  return hash01(h) * 2 - 1;
}

function valueNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const n000 = lattice3(ix, iy, iz);
  const n100 = lattice3(ix + 1, iy, iz);
  const n010 = lattice3(ix, iy + 1, iz);
  const n110 = lattice3(ix + 1, iy + 1, iz);
  const n001 = lattice3(ix, iy, iz + 1);
  const n101 = lattice3(ix + 1, iy, iz + 1);
  const n011 = lattice3(ix, iy + 1, iz + 1);
  const n111 = lattice3(ix + 1, iy + 1, iz + 1);
  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

/** 3D divergence-free curl turbulence matching `GPU_PARTICLES_COMPUTE_WGSL`. */
export function sampleParticleCurlNoise(
  x: number,
  y: number,
  z: number,
  out: [number, number, number] = [0, 0, 0]
): [number, number, number] {
  const e = 0.08;
  const inv2e = 1 / (2 * e);
  const dFxDy = (valueNoise3(x, y + e, z) - valueNoise3(x, y - e, z)) * inv2e;
  const dFxDz = (valueNoise3(x, y, z + e) - valueNoise3(x, y, z - e)) * inv2e;
  const dFyDx = (valueNoise3(x + e + 31.4, y - 47.8, z + 12.7) - valueNoise3(x - e + 31.4, y - 47.8, z + 12.7)) * inv2e;
  const dFyDz = (valueNoise3(x + 31.4, y - 47.8, z + e + 12.7) - valueNoise3(x + 31.4, y - 47.8, z - e + 12.7)) * inv2e;
  const dFzDx = (valueNoise3(x + e - 23.1, y + 19.3, z + 83.2) - valueNoise3(x - e - 23.1, y + 19.3, z + 83.2)) * inv2e;
  const dFzDy = (valueNoise3(x - 23.1, y + e + 19.3, z + 83.2) - valueNoise3(x - 23.1, y - e + 19.3, z + 83.2)) * inv2e;
  out[0] = dFzDy - dFyDz;
  out[1] = dFxDz - dFzDx;
  out[2] = dFyDx - dFxDy;
  return out;
}

/* ========================================================================= */
/* Scene Depth-Buffer Projection, Normal Reconstruction & Bounce Collision   */
/* ========================================================================= */

function mulMat4Vec4(
  m: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
  w: number,
  out: Float64Array
): void {
  out[0] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]! * w;
  out[1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]! * w;
  out[2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]! * w;
  out[3] = m[3]! * x + m[7]! * y + m[11]! * z + m[15]! * w;
}

function unprojectWorldPoint(
  buf: ParticleSceneDepthBuffer,
  u: number,
  v: number,
  linearDepth: number,
  scratch: Float64Array,
  out: Float64Array
): void {
  const ndcX = u * 2 - 1;
  const ndcY = 1 - v * 2;
  mulMat4Vec4(buf.invViewProj, ndcX, ndcY, 0.5, 1, scratch);
  const invW = Math.abs(scratch[3]!) > 1e-7 ? 1 / scratch[3]! : 1;
  let rx = scratch[0]! * invW - buf.cameraPos[0];
  let ry = scratch[1]! * invW - buf.cameraPos[1];
  let rz = scratch[2]! * invW - buf.cameraPos[2];
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;
  // Convert view-forward linear depth to ray distance along the pixel ray
  const cosTheta = Math.max(
    0.15,
    rx * buf.cameraForward[0] + ry * buf.cameraForward[1] + rz * buf.cameraForward[2]
  );
  const rayDist = linearDepth / cosTheta;
  out[0] = buf.cameraPos[0] + rx * rayDist;
  out[1] = buf.cameraPos[1] + ry * rayDist;
  out[2] = buf.cameraPos[2] + rz * rayDist;
}

const _clipScratch = new Float64Array(4);
const _unprojScratch = new Float64Array(4);
const _pCenter = new Float64Array(3);
const _pRight = new Float64Array(3);
const _pDown = new Float64Array(3);

function sampleDepthTexel(buf: ParticleSceneDepthBuffer, ix: number, iy: number): number {
  const cx = Math.min(buf.width - 1, Math.max(0, ix));
  const cy = Math.min(buf.height - 1, Math.max(0, iy));
  return buf.linearDepth[cy * buf.width + cx] ?? 0;
}

/**
 * Resolves particle collision against either a screen-space linear scene depth buffer
 * (with finite-difference surface normal reconstruction), a custom surface oracle,
 * or a horizontal ground plane, reflecting velocity with `bounce` & tangential `friction`.
 */
export function resolveDepthBufferCollision(
  px: number,
  py: number,
  pz: number,
  prevX: number,
  prevY: number,
  prevZ: number,
  vx: number,
  vy: number,
  vz: number,
  bounce: number,
  friction: number,
  thickness: number,
  depthInput?: ParticleDepthCollisionInput,
  fallbackGroundY?: number
): DepthCollisionResolution {
  let hit = false;
  let nx = 0;
  let ny = 1;
  let nz = 0;
  let outPx = px;
  let outPy = py;
  let outPz = pz;

  if (depthInput && depthInput.kind === "surface-oracle") {
    const sample = depthInput.sampleCollision(px, py, pz, prevX, prevY, prevZ);
    if (sample) {
      hit = true;
      const nLen = Math.hypot(sample.normal[0], sample.normal[1], sample.normal[2]) || 1;
      nx = sample.normal[0] / nLen;
      ny = sample.normal[1] / nLen;
      nz = sample.normal[2] / nLen;
      outPx = sample.surfacePoint[0] + nx * 0.002;
      outPy = sample.surfacePoint[1] + ny * 0.002;
      outPz = sample.surfacePoint[2] + nz * 0.002;
    }
  } else if (depthInput && depthInput.kind === "depth-texture") {
    mulMat4Vec4(depthInput.viewProj, px, py, pz, 1, _clipScratch);
    const w = _clipScratch[3]!;
    if (w > 1e-4) {
      const ndcX = _clipScratch[0]! / w;
      const ndcY = _clipScratch[1]! / w;
      const u = ndcX * 0.5 + 0.5;
      const v = 0.5 - ndcY * 0.5;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        const ix = Math.min(depthInput.width - 1, Math.max(0, Math.floor(u * depthInput.width)));
        const iy = Math.min(depthInput.height - 1, Math.max(0, Math.floor(v * depthInput.height)));
        const sceneDepth = sampleDepthTexel(depthInput, ix, iy);
        if (sceneDepth > 1e-4 && sceneDepth < 1e15) {
          const particleDepth =
            (px - depthInput.cameraPos[0]) * depthInput.cameraForward[0] +
            (py - depthInput.cameraPos[1]) * depthInput.cameraForward[1] +
            (pz - depthInput.cameraPos[2]) * depthInput.cameraForward[2];
          if (particleDepth >= sceneDepth && particleDepth <= sceneDepth + thickness) {
            const du = 1 / Math.max(depthInput.width, 1);
            const dv = 1 / Math.max(depthInput.height, 1);
            const rightDepth = sampleDepthTexel(depthInput, ix + 1, iy);
            const downDepth = sampleDepthTexel(depthInput, ix, iy + 1);
            unprojectWorldPoint(depthInput, u, v, sceneDepth, _unprojScratch, _pCenter);
            unprojectWorldPoint(
              depthInput,
              Math.min(1, u + du),
              v,
              rightDepth > 1e-4 && rightDepth < 1e15 ? rightDepth : sceneDepth,
              _unprojScratch,
              _pRight
            );
            unprojectWorldPoint(
              depthInput,
              u,
              Math.min(1, v + dv),
              downDepth > 1e-4 && downDepth < 1e15 ? downDepth : sceneDepth,
              _unprojScratch,
              _pDown
            );
            const dxX = _pRight[0]! - _pCenter[0]!;
            const dxY = _pRight[1]! - _pCenter[1]!;
            const dxZ = _pRight[2]! - _pCenter[2]!;
            const dyX = _pDown[0]! - _pCenter[0]!;
            const dyY = _pDown[1]! - _pCenter[1]!;
            const dyZ = _pDown[2]! - _pCenter[2]!;
            // Cross(dy, dx) yields camera-facing normal for top-down image v-axis
            let cx = dyY * dxZ - dyZ * dxY;
            let cy = dyZ * dxX - dyX * dxZ;
            let cz = dyX * dxY - dyY * dxX;
            const cLen = Math.hypot(cx, cy, cz);
            if (cLen > 1e-6) {
              cx /= cLen;
              cy /= cLen;
              cz /= cLen;
              // Orient normal toward incoming camera ray
              const toCamDot =
                cx * (depthInput.cameraPos[0] - _pCenter[0]!) +
                cy * (depthInput.cameraPos[1] - _pCenter[1]!) +
                cz * (depthInput.cameraPos[2] - _pCenter[2]!);
              if (toCamDot < 0) {
                cx = -cx;
                cy = -cy;
                cz = -cz;
              }
              nx = cx;
              ny = cy;
              nz = cz;
            }
            const vn = vx * nx + vy * ny + vz * nz;
            if (vn < 0) {
              hit = true;
              outPx = _pCenter[0]! + nx * 0.002;
              outPy = _pCenter[1]! + ny * 0.002;
              outPz = _pCenter[2]! + nz * 0.002;
            }
          }
        }
      }
    }
  } else if (fallbackGroundY !== undefined && py <= fallbackGroundY && vy < 0) {
    hit = true;
    nx = 0;
    ny = 1;
    nz = 0;
    outPx = px;
    outPy = fallbackGroundY + 0.001;
    outPz = pz;
  }

  if (!hit) {
    return { collided: false, px, py, pz, vx, vy, vz, nx: 0, ny: 1, nz: 0 };
  }

  const vn = vx * nx + vy * ny + vz * nz;
  const vnx = nx * vn;
  const vny = ny * vn;
  const vnz = nz * vn;
  const vtx = vx - vnx;
  const vty = vy - vny;
  const vtz = vz - vnz;
  const tangScale = Math.max(0, 1 - friction);
  return {
    collided: true,
    px: outPx,
    py: outPy,
    pz: outPz,
    vx: vtx * tangScale - vnx * bounce,
    vy: vty * tangScale - vny * bounce,
    vz: vtz * tangScale - vnz * bounce,
    nx,
    ny,
    nz
  };
}

/* ========================================================================= */
/* WebGPU Compute Shader (WGSL) + Dual Render Shaders (WGSL & GLSL ES 3.00)  */
/* ========================================================================= */

export const GPU_PARTICLES_COMPUTE_WGSL = /* wgsl */ `
struct GpuParticle {
  posAge: vec4<f32>,       // xyz: world position, w: age (sec)
  velLife: vec4<f32>,      // xyz: world velocity, w: max lifetime (sec)
  color: vec4<f32>,        // rgba current colour
  sizeRotFlags: vec4<f32>, // x: size, y: rotation, z: spin, w: flags (bit 0 = alive, bit 1 = bounced)
};

struct GpuParticleSimParams {
  dtTimeCountSeed: vec4<f32>,   // x: dt, y: elapsed, z: count, w: seed
  gravityDrag: vec4<f32>,       // xyz: gravity, w: drag
  curlParams: vec4<f32>,        // x: curlStrength, y: curlFreq, z: bounce, w: friction
  collisionCfg: vec4<f32>,      // x: enabled (>0.5), y: thickness, z: groundY, w: hasDepthTex (>0.5)
  emitterOrigin: vec4<f32>,     // xyz: origin, w: spread
  emitterDirSpeed: vec4<f32>,   // xyz: dir, w: speedMin
  ranges: vec4<f32>,            // x: speedMax, y: lifeMin, z: lifeMax, w: sizeMin
  colorStart: vec4<f32>,
  colorEnd: vec4<f32>,
  cameraPosSizeMax: vec4<f32>,  // xyz: cameraPos, w: sizeMax
  cameraForwardLoop: vec4<f32>, // xyz: cameraForward, w: looping (>0.5)
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> params: GpuParticleSimParams;
@group(0) @binding(1) var<storage, read_write> particles: array<GpuParticle>;
@group(0) @binding(2) var u_depthLinear: texture_2d<f32>;

fn pcgHash(input: u32) -> u32 {
  let state = input * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn rand01(seed: u32) -> f32 {
  return f32(pcgHash(seed)) * (1.0 / 4294967296.0);
}

fn latticeNoise(c: vec3<i32>) -> f32 {
  let h = u32(c.x * 374761393) ^ u32(c.y * 668265263) ^ u32(c.z * 2147483647);
  return rand01(h) * 2.0 - 1.0;
}

fn valueNoise3D(p: vec3<f32>) -> f32 {
  let i = vec3<i32>(floor(p));
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = latticeNoise(i + vec3<i32>(0, 0, 0));
  let n100 = latticeNoise(i + vec3<i32>(1, 0, 0));
  let n010 = latticeNoise(i + vec3<i32>(0, 1, 0));
  let n110 = latticeNoise(i + vec3<i32>(1, 1, 0));
  let n001 = latticeNoise(i + vec3<i32>(0, 0, 1));
  let n101 = latticeNoise(i + vec3<i32>(1, 0, 1));
  let n011 = latticeNoise(i + vec3<i32>(0, 1, 1));
  let n111 = latticeNoise(i + vec3<i32>(1, 1, 1));
  let nx00 = mix(n000, n100, u.x);
  let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x);
  let nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

fn curlTurbulence(p: vec3<f32>) -> vec3<f32> {
  let e = 0.08;
  let inv2e = 1.0 / (2.0 * e);
  let dFxDy = (valueNoise3D(p + vec3<f32>(0.0, e, 0.0)) - valueNoise3D(p - vec3<f32>(0.0, e, 0.0))) * inv2e;
  let dFxDz = (valueNoise3D(p + vec3<f32>(0.0, 0.0, e)) - valueNoise3D(p - vec3<f32>(0.0, 0.0, e))) * inv2e;
  let o1 = vec3<f32>(31.4, -47.8, 12.7);
  let dFyDx = (valueNoise3D(p + o1 + vec3<f32>(e, 0.0, 0.0)) - valueNoise3D(p + o1 - vec3<f32>(e, 0.0, 0.0))) * inv2e;
  let dFyDz = (valueNoise3D(p + o1 + vec3<f32>(0.0, 0.0, e)) - valueNoise3D(p + o1 - vec3<f32>(0.0, 0.0, e))) * inv2e;
  let o2 = vec3<f32>(-23.1, 19.3, 83.2);
  let dFzDx = (valueNoise3D(p + o2 + vec3<f32>(e, 0.0, 0.0)) - valueNoise3D(p + o2 - vec3<f32>(e, 0.0, 0.0))) * inv2e;
  let dFzDy = (valueNoise3D(p + o2 + vec3<f32>(0.0, e, 0.0)) - valueNoise3D(p + o2 - vec3<f32>(0.0, e, 0.0))) * inv2e;
  return vec3<f32>(dFzDy - dFyDz, dFxDz - dFzDx, dFyDx - dFxDy);
}

fn unprojectDepth(uv: vec2<f32>, linearDepth: f32) -> vec3<f32> {
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let clip = params.invViewProj * vec4<f32>(ndc, 0.5, 1.0);
  let worldRayPt = clip.xyz / max(abs(clip.w), 1e-5);
  let camPos = params.cameraPosSizeMax.xyz;
  let rayDir = normalize(worldRayPt - camPos);
  let cosTheta = max(0.15, dot(rayDir, params.cameraForwardLoop.xyz));
  return camPos + rayDir * (linearDepth / cosTheta);
}

fn respawnParticle(idx: u32) -> GpuParticle {
  let baseSeed = (idx * 1664525u) ^ u32(params.dtTimeCountSeed.w) ^ u32(params.dtTimeCountSeed.y * 1000.0);
  let r0 = rand01(baseSeed + 1u);
  let r1 = rand01(baseSeed + 2u);
  let r2 = rand01(baseSeed + 3u);
  let r3 = rand01(baseSeed + 4u);
  let r4 = rand01(baseSeed + 5u);

  let dir = normalize(params.emitterDirSpeed.xyz);
  let up = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(dir.y) > 0.92);
  let tangent = normalize(cross(up, dir));
  let bitangent = cross(dir, tangent);

  let phi = r0 * 6.2831853;
  let cosTheta = mix(1.0, cos(params.emitterOrigin.w), r1);
  let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
  let emitDir = normalize(tangent * (cos(phi) * sinTheta) + bitangent * (sin(phi) * sinTheta) + dir * cosTheta);

  let speed = mix(params.emitterDirSpeed.w, params.ranges.x, r2);
  let life = mix(params.ranges.y, params.ranges.z, r3);
  let size = mix(params.ranges.w, params.cameraPosSizeMax.w, r4);

  var p: GpuParticle;
  p.posAge = vec4<f32>(params.emitterOrigin.xyz, 0.0);
  p.velLife = vec4<f32>(emitDir * speed, life);
  p.color = params.colorStart;
  p.sizeRotFlags = vec4<f32>(size, phi, (r0 - 0.5) * 6.0, 1.0);
  return p;
}

@compute @workgroup_size(64)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let count = u32(params.dtTimeCountSeed.z);
  if (idx >= count) { return; }

  let dt = clamp(params.dtTimeCountSeed.x, 0.0, 0.1);
  var p = particles[idx];
  var age = p.posAge.w + dt;
  let life = max(p.velLife.w, 0.01);

  if (age >= life || p.sizeRotFlags.w < 0.5) {
    if (params.cameraForwardLoop.w > 0.5) {
      particles[idx] = respawnParticle(idx);
    } else {
      p.sizeRotFlags.w = 0.0;
      particles[idx] = p;
    }
    return;
  }

  var pos = p.posAge.xyz;
  var vel = p.velLife.xyz;

  // Gravity + 3D divergence-free curl turbulence + exponential drag
  let curl = curlTurbulence(pos * params.curlParams.y + vec3<f32>(0.0, params.dtTimeCountSeed.y * 0.35, 0.0));
  vel = vel + (params.gravityDrag.xyz + curl * params.curlParams.x) * dt;
  vel = vel * exp(-params.gravityDrag.w * dt);
  pos = pos + vel * dt;

  // Scene depth-buffer bounce collision
  if (params.collisionCfg.x > 0.5) {
    let bounce = params.curlParams.z;
    let friction = params.curlParams.w;
    if (params.collisionCfg.w > 0.5) {
      let clip = params.viewProj * vec4<f32>(pos, 1.0);
      if (clip.w > 1e-4) {
        let ndc = clip.xy / clip.w;
        let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
        if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
          let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
          let coord = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
          let sceneZ = textureLoad(u_depthLinear, coord, 0).r;
          let particleZ = dot(pos - params.cameraPosSizeMax.xyz, params.cameraForwardLoop.xyz);
          if (sceneZ > 1e-4 && sceneZ < 1e15 && particleZ >= sceneZ && particleZ <= sceneZ + params.collisionCfg.y) {
            let coordR = min(coord + vec2<i32>(1, 0), max(dim - vec2<i32>(1), vec2<i32>(0)));
            let coordD = min(coord + vec2<i32>(0, 1), max(dim - vec2<i32>(1), vec2<i32>(0)));
            let zR = textureLoad(u_depthLinear, coordR, 0).r;
            let zD = textureLoad(u_depthLinear, coordD, 0).r;
            let invDim = vec2<f32>(1.0) / max(vec2<f32>(dim), vec2<f32>(1.0));
            let pC = unprojectDepth(uv, sceneZ);
            let pR = unprojectDepth(uv + vec2<f32>(invDim.x, 0.0), select(sceneZ, zR, zR > 1e-4 && zR < 1e15));
            let pD = unprojectDepth(uv + vec2<f32>(0.0, invDim.y), select(sceneZ, zD, zD > 1e-4 && zD < 1e15));
            var n = normalize(cross(pD - pC, pR - pC) + vec3<f32>(0.0, 1e-5, 0.0));
            if (dot(n, params.cameraPosSizeMax.xyz - pC) < 0.0) { n = -n; }
            let vn = dot(vel, n);
            if (vn < 0.0) {
              let vNorm = n * vn;
              let vTan = vel - vNorm;
              vel = vTan * max(0.0, 1.0 - friction) - vNorm * bounce;
              pos = pC + n * 0.002;
              p.sizeRotFlags.w = 3.0;
            }
          }
        }
      }
    } else if (pos.y <= params.collisionCfg.z && vel.y < 0.0) {
      pos.y = params.collisionCfg.z + 0.001;
      vel.y = -vel.y * bounce;
      vel.x = vel.x * max(0.0, 1.0 - friction);
      vel.z = vel.z * max(0.0, 1.0 - friction);
      p.sizeRotFlags.w = 3.0;
    }
  }

  let t = clamp(age / life, 0.0, 1.0);
  p.posAge = vec4<f32>(pos, age);
  p.velLife = vec4<f32>(vel, life);
  p.color = mix(params.colorStart, params.colorEnd, t);
  p.sizeRotFlags.y = p.sizeRotFlags.y + p.sizeRotFlags.z * dt;
  particles[idx] = p;
}
`;

export const GPU_PARTICLES_RENDER_WGSL = /* wgsl */ `
struct GpuParticle {
  posAge: vec4<f32>,
  velLife: vec4<f32>,
  color: vec4<f32>,
  sizeRotFlags: vec4<f32>,
};

struct GpuParticleRenderUniforms {
  viewProj: mat4x4<f32>,
  cameraRightSoftFade: vec4<f32>, // xyz: cameraRight, w: softDepthFade
  cameraUpScreen: vec4<f32>,      // xyz: cameraUp, w: invWidth
  cameraPosInvHeight: vec4<f32>,  // xyz: cameraPos, w: invHeight
  cameraForwardMode: vec4<f32>,   // xyz: cameraForward, w: renderMode (0=billboard, 1=debris)
};

@group(0) @binding(0) var<uniform> u_render: GpuParticleRenderUniforms;
@group(0) @binding(1) var<storage, read> particles: array<GpuParticle>;
@group(0) @binding(2) var u_depthLinear: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vColor: vec4<f32>,
  @location(2) vViewDepth: f32,
};

@vertex fn vs_main(
  @location(0) a_quadPos: vec2<f32>,
  @location(1) a_uv: vec2<f32>,
  @builtin(instance_index) instanceIdx: u32
) -> VertexOut {
  let p = particles[instanceIdx];
  var out: VertexOut;
  let alive = select(0.0, 1.0, p.sizeRotFlags.w > 0.5);
  let sz = p.sizeRotFlags.x * alive;
  let ca = cos(p.sizeRotFlags.y);
  let sa = sin(p.sizeRotFlags.y);
  let rotQuad = vec2<f32>(a_quadPos.x * ca - a_quadPos.y * sa, a_quadPos.x * sa + a_quadPos.y * ca) * sz;
  let worldPos = p.posAge.xyz + u_render.cameraRightSoftFade.xyz * rotQuad.x + u_render.cameraUpScreen.xyz * rotQuad.y;
  out.position = u_render.viewProj * vec4<f32>(worldPos, 1.0);
  out.vUv = a_uv;
  out.vColor = p.color;
  out.vViewDepth = dot(worldPos - u_render.cameraPosInvHeight.xyz, u_render.cameraForwardMode.xyz);
  return out;
}

@fragment fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let radial = length(in.vUv * 2.0 - vec2<f32>(1.0));
  let disc = smoothstep(1.0, 0.15, radial);
  if (disc <= 0.002) { discard; }

  let softFadeWidth = max(u_render.cameraRightSoftFade.w, 1e-4);
  let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let coord = clamp(vec2<i32>(in.position.xy), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
  let sceneZ = textureLoad(u_depthLinear, coord, 0).r;
  let hasDepth = sceneZ > 1e-4 && sceneZ < 1e15;
  let depthFade = select(1.0, clamp((sceneZ - in.vViewDepth) / softFadeWidth, 0.0, 1.0), hasDepth);

  let alpha = in.vColor.a * disc * depthFade;
  return vec4<f32>(in.vColor.rgb * alpha, alpha);
}
`;

export const GPU_PARTICLES_RENDER_VERTEX_GLSL = /* glsl */ `
in vec2 a_quadPos;
in vec2 a_uv;
in vec4 a_instPosSize;
in vec4 a_instColor;
in vec4 a_instRotAge;

uniform mat4 u_viewProj;
uniform vec3 u_cameraRight;
uniform vec3 u_cameraUp;
uniform vec3 u_cameraPos;
uniform vec3 u_cameraForward;

out vec2 vUv;
out vec4 vColor;
out float vViewDepth;

void main() {
  float ca = cos(a_instRotAge.x);
  float sa = sin(a_instRotAge.x);
  vec2 rotQuad = vec2(
    a_quadPos.x * ca - a_quadPos.y * sa,
    a_quadPos.x * sa + a_quadPos.y * ca
  ) * a_instPosSize.w;
  vec3 worldPos = a_instPosSize.xyz + u_cameraRight * rotQuad.x + u_cameraUp * rotQuad.y;
  vUv = a_uv;
  vColor = a_instColor;
  vViewDepth = dot(worldPos - u_cameraPos, u_cameraForward);
  gl_Position = u_viewProj * vec4(worldPos, 1.0);
}
`;

export const GPU_PARTICLES_RENDER_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in vec4 vColor;
in float vViewDepth;

uniform sampler2D u_depthLinear;
uniform float u_softDepthFade;

out vec4 outColor;

void main() {
  float radial = length(vUv * 2.0 - vec2(1.0));
  float disc = smoothstep(1.0, 0.15, radial);
  if (disc <= 0.002) discard;

  ivec2 dim = textureSize(u_depthLinear, 0);
  ivec2 coord = clamp(ivec2(gl_FragCoord.xy), ivec2(0), max(dim - ivec2(1), ivec2(0)));
  float sceneZ = texelFetch(u_depthLinear, coord, 0).r;
  float depthFade = (sceneZ > 1e-4 && sceneZ < 1e15 && u_softDepthFade > 1e-4)
    ? clamp((sceneZ - vViewDepth) / u_softDepthFade, 0.0, 1.0)
    : 1.0;

  float alpha = vColor.a * disc * depthFade;
  outColor = vec4(vColor.rgb * alpha, alpha);
}
`;

export const GPU_PARTICLES_RENDER_STANDALONE_VERTEX_GLSL = GPU_PARTICLES_RENDER_STANDALONE_VERTEX_GLSL_TEMPLATE(GPU_PARTICLES_RENDER_VERTEX_GLSL);

export const GPU_PARTICLES_RENDER_STANDALONE_FRAGMENT_GLSL = GPU_PARTICLES_RENDER_STANDALONE_FRAGMENT_GLSL_TEMPLATE(GPU_PARTICLES_RENDER_FRAGMENT_GLSL);

/* ========================================================================= */
/* Runtime System Class — WebGPU Storage Mirror + Deterministic WebGL2 CPU   */
/* ========================================================================= */

export class GpuComputeParticleSystem {
  readonly config: NormalizedGpuComputeParticlesConfig;
  /** Packed GPU storage buffer (`count * 16` floats = `count * 64` bytes). */
  readonly storageBuffer: Float32Array;
  private readonly instanceScratch: Float32Array;
  private readonly uniformScratch: Float32Array;
  private readonly curlScratch: [number, number, number] = [0, 0, 0];
  private rngCursor: number;
  private subEmitCursor = 0;
  private stepCount = 0;
  private elapsed = 0;
  private lastBounceCount = 0;
  private lastSubEmittedCount = 0;
  private aliveCount = 0;
  private stateRevision = 0;
  private emitterOrigin: readonly [number, number, number];

  /** Current emitter origin (initialised from `config.origin`, the authored default; moved by `setOrigin`). */
  get origin(): readonly [number, number, number] {
    return this.emitterOrigin;
  }

  /**
   * Move the emitter: every later spawn and respawn (CPU `step`, `reset`, `emitBurst` default, the GPU kernels via
   * `getUniformData` / the scene runner) starts at `origin`. Live particles keep flying. Bumps `revision`.
   */
  setOrigin(origin: readonly [number, number, number]): void {
    const next = assertVec3(origin, "origin");
    if (next[0] === this.emitterOrigin[0] && next[1] === this.emitterOrigin[1] && next[2] === this.emitterOrigin[2]) return;
    this.emitterOrigin = next;
    this.stateRevision += 1;
  }
  private dirtyStart = Number.POSITIVE_INFINITY;
  private dirtyEnd = -1;

  private markDirty(start: number, end: number): void {
    this.stateRevision += 1;
    if (start < this.dirtyStart) this.dirtyStart = start;
    if (end > this.dirtyEnd) this.dirtyEnd = end;
  }

  /**
   * Slot range `[start, end)` written on the CPU since the last `clearDirtySlots()`, or null. A GPU runner uploads only
   * these slots, so an `emitBurst` on a GPU-simulated system re-seeds just the burst slots instead of rewinding the
   * whole GPU state to the CPU copy.
   */
  dirtySlots(): { readonly start: number; readonly end: number } | null {
    return this.dirtyEnd < 0 ? null : { start: this.dirtyStart, end: this.dirtyEnd };
  }

  /** Forget the pending dirty range (called by the runner after it uploaded it). */
  clearDirtySlots(): void {
    this.dirtyStart = Number.POSITIVE_INFINITY;
    this.dirtyEnd = -1;
  }

  /**
   * Bumped whenever the CPU-side `storageBuffer` changes (`reset`, `emitBurst`, `setParticleState`, `step`). A GPU
   * runner re-uploads the storage buffer when this differs from the revision it last uploaded.
   */
  get revision(): number {
    return this.stateRevision;
  }

  constructor(options: GpuComputeParticlesOptions = {}) {
    this.config = normalizeGpuComputeParticlesOptions(options);
    this.emitterOrigin = this.config.origin;
    this.storageBuffer = new Float32Array(this.config.count * GPU_PARTICLE_STRIDE_FLOATS);
    this.instanceScratch = new Float32Array(this.config.count * GPU_PARTICLE_INSTANCE_STRIDE_FLOATS);
    this.uniformScratch = new Float32Array(11 * 4 + 32); // 11 vec4 + 2 mat4 = 76 floats
    this.rngCursor = this.config.seed;
    this.reset(this.config.seed);
  }

  private nextRand(): number {
    this.rngCursor = (this.rngCursor + 0x9e3779b9) >>> 0;
    return hash01(this.rngCursor);
  }

  private writeParticle(
    index: number,
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    rot: number,
    spin: number,
    color: readonly [number, number, number, number],
    age = 0
  ): void {
    const o = index * GPU_PARTICLE_STRIDE_FLOATS;
    this.storageBuffer[o] = px;
    this.storageBuffer[o + 1] = py;
    this.storageBuffer[o + 2] = pz;
    this.storageBuffer[o + 3] = age;
    this.storageBuffer[o + 4] = vx;
    this.storageBuffer[o + 5] = vy;
    this.storageBuffer[o + 6] = vz;
    this.storageBuffer[o + 7] = life;
    this.storageBuffer[o + 8] = color[0];
    this.storageBuffer[o + 9] = color[1];
    this.storageBuffer[o + 10] = color[2];
    this.storageBuffer[o + 11] = color[3];
    this.storageBuffer[o + 12] = size;
    this.storageBuffer[o + 13] = rot;
    this.storageBuffer[o + 14] = spin;
    this.storageBuffer[o + 15] = 1; // flags: alive
  }

  private spawnSlot(
    index: number,
    origin: readonly [number, number, number],
    velocityBias?: readonly [number, number, number],
    staggerAge = false
  ): void {
    const cfg = this.config;
    const dx = cfg.direction[0];
    const dy = cfg.direction[1];
    const dz = cfg.direction[2];

    const upX = Math.abs(dy) > 0.92 ? 1 : 0;
    const upY = Math.abs(dy) > 0.92 ? 0 : 1;
    const upZ = 0;

    // tangent = normalize(cross(up, dir))
    let tx = upY * dz - upZ * dy;
    let ty = upZ * dx - upX * dz;
    let tz = upX * dy - upY * dx;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    const bx = dy * tz - dz * ty;
    const by = dz * tx - dx * tz;
    const bz = dx * ty - dy * tx;

    const r0 = this.nextRand();
    const r1 = this.nextRand();
    const r2 = this.nextRand();
    const r3 = this.nextRand();
    const r4 = this.nextRand();

    const phi = r0 * Math.PI * 2;
    const cosTheta = 1 + (Math.cos(cfg.spread) - 1) * r1;
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    const ex = tx * Math.cos(phi) * sinTheta + bx * Math.sin(phi) * sinTheta + dx * cosTheta;
    const ey = ty * Math.cos(phi) * sinTheta + by * Math.sin(phi) * sinTheta + dy * cosTheta;
    const ez = tz * Math.cos(phi) * sinTheta + bz * Math.sin(phi) * sinTheta + dz * cosTheta;

    const speed = cfg.speedRange[0] + (cfg.speedRange[1] - cfg.speedRange[0]) * r2;
    const life = cfg.lifetimeRange[0] + (cfg.lifetimeRange[1] - cfg.lifetimeRange[0]) * r3;
    const size = cfg.sizeRange[0] + (cfg.sizeRange[1] - cfg.sizeRange[0]) * r4;
    const age = staggerAge ? this.nextRand() * life * 0.5 : 0;

    this.writeParticle(
      index,
      origin[0],
      origin[1],
      origin[2],
      ex * speed + (velocityBias?.[0] ?? 0),
      ey * speed + (velocityBias?.[1] ?? 0),
      ez * speed + (velocityBias?.[2] ?? 0),
      life,
      size,
      phi,
      (r0 - 0.5) * 6,
      cfg.colorStart,
      age
    );
  }

  /** Resets all particle slots deterministically to the supplied or configured seed. */
  reset(seed = this.config.seed): void {
    this.markDirty(0, this.config.count);
    this.rngCursor = assertFiniteNumber(seed, "seed") >>> 0;
    this.stepCount = 0;
    this.elapsed = 0;
    this.lastBounceCount = 0;
    this.lastSubEmittedCount = 0;
    this.subEmitCursor = 0;
    for (let i = 0; i < this.config.count; i++) {
      this.spawnSlot(i, this.emitterOrigin, undefined, false);
    }
    this.aliveCount = this.config.count;
  }

  /** Emits an immediate burst of `burstCount` particles at `origin` with optional velocity bias. */
  emitBurst(
    burstCount: number,
    origin: readonly [number, number, number] = this.emitterOrigin,
    velocityBias?: readonly [number, number, number]
  ): number {
    const n = Math.min(
      this.config.count,
      Math.floor(assertRange(burstCount, 1, this.config.count, "burstCount"))
    );
    const o = assertVec3(origin, "origin");
    const bias = velocityBias ? assertVec3(velocityBias, "velocityBias") : undefined;
    for (let i = 0; i < n; i++) {
      const slot = this.subEmitCursor % this.config.count;
      this.markDirty(slot, slot + 1);
      this.subEmitCursor = (this.subEmitCursor + 1) % this.config.count;
      this.spawnSlot(slot, o, bias, false);
    }
    return n;
  }

  /** Explicitly sets a particle's state (useful for deterministic physics verification and authoring). */
  setParticleState(
    index: number,
    position: readonly [number, number, number],
    velocity: readonly [number, number, number],
    lifetime = 2,
    size = 0.1
  ): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.config.count) {
      throw new RangeError(`GpuComputeParticles: particle index ${index} out of range [0, ${this.config.count - 1}].`);
    }
    this.markDirty(index, index + 1);
    this.writeParticle(
      index,
      assertFiniteNumber(position[0], "position[0]"),
      assertFiniteNumber(position[1], "position[1]"),
      assertFiniteNumber(position[2], "position[2]"),
      assertFiniteNumber(velocity[0], "velocity[0]"),
      assertFiniteNumber(velocity[1], "velocity[1]"),
      assertFiniteNumber(velocity[2], "velocity[2]"),
      assertRange(lifetime, 0.01, 1000, "lifetime"),
      assertRange(size, 0.001, 100, "size"),
      0,
      0,
      this.config.colorStart,
      0
    );
  }

  /** Reads back a single particle slot from the packed GPU storage buffer. */
  getParticleState(index: number): {
    readonly position: readonly [number, number, number];
    readonly velocity: readonly [number, number, number];
    readonly age: number;
    readonly lifetime: number;
    readonly size: number;
    readonly alive: boolean;
    readonly bounced: boolean;
  } {
    if (!Number.isInteger(index) || index < 0 || index >= this.config.count) {
      throw new RangeError(`GpuComputeParticles: particle index ${index} out of range [0, ${this.config.count - 1}].`);
    }
    const o = index * GPU_PARTICLE_STRIDE_FLOATS;
    const flags = this.storageBuffer[o + 15]!;
    return {
      position: [this.storageBuffer[o]!, this.storageBuffer[o + 1]!, this.storageBuffer[o + 2]!],
      velocity: [this.storageBuffer[o + 4]!, this.storageBuffer[o + 5]!, this.storageBuffer[o + 6]!],
      age: this.storageBuffer[o + 3]!,
      lifetime: this.storageBuffer[o + 7]!,
      size: this.storageBuffer[o + 12]!,
      alive: flags >= 0.5,
      bounced: flags >= 2.5
    };
  }

  private spawnSubParticles(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number
  ): number {
    const sub = this.config.subEmitters;
    if (!sub.enabled) return 0;
    let spawned = 0;
    for (let k = 0; k < sub.spawnCount; k++) {
      const slot = this.subEmitCursor % this.config.count;
      this.subEmitCursor = (this.subEmitCursor + 1) % this.config.count;
      const angle = this.nextRand() * Math.PI * 2;
      const spreadSpeed = (0.35 + this.nextRand() * 0.65) * Math.hypot(vx, vy, vz) * sub.speedScale;
      this.writeParticle(
        slot,
        px,
        py,
        pz,
        vx * sub.speedScale + Math.cos(angle) * spreadSpeed * 0.5,
        Math.abs(vy) * sub.speedScale + 0.5 * spreadSpeed,
        vz * sub.speedScale + Math.sin(angle) * spreadSpeed * 0.5,
        Math.max(0.05, life * sub.lifeScale),
        Math.max(0.005, size * sub.sizeScale),
        angle,
        (this.nextRand() - 0.5) * 8,
        sub.color,
        0
      );
      spawned += 1;
    }
    return spawned;
  }

  /**
   * Advances the deterministic WebGL2 / CPU fallback particle simulation in-place.
   * Mirrors `GPU_PARTICLES_COMPUTE_WGSL` (gravity, curl noise, drag, scene depth bounce, sub-emitters).
   * `slotLimit` (default: every slot) simulates only the first `slotLimit` slots; the rest are left untouched, so a
   * CPU fallback can cap its cost and draw just those slots (`packInstanceBuffer(target, slotLimit)`).
   */
  step(dt: number, depthInput?: ParticleDepthCollisionInput, slotLimit?: number): GpuParticleStepStats {
    assertRange(dt, 0, 1, "dt");
    const stepDt = Math.min(dt, 0.1);
    const cfg = this.config;
    const buf = this.storageBuffer;
    const slots = slotLimit === undefined ? cfg.count : Math.max(0, Math.min(cfg.count, Math.floor(slotLimit)));
    // Sub-emitters may write any slot, so a CPU step dirties the whole buffer.
    this.markDirty(0, cfg.count);
    const dragFactor = Math.exp(-cfg.drag * stepDt);
    let alive = 0;
    let bounces = 0;
    let subEmitted = 0;

    for (let i = 0; i < slots; i++) {
      const o = i * GPU_PARTICLE_STRIDE_FLOATS;
      const flags = buf[o + 15]!;
      if (flags < 0.5) {
        if (cfg.looping) {
          this.spawnSlot(i, this.emitterOrigin, undefined, false);
          alive += 1;
        }
        continue;
      }

      let px = buf[o]!;
      let py = buf[o + 1]!;
      let pz = buf[o + 2]!;
      const age = buf[o + 3]! + stepDt;
      let vx = buf[o + 4]!;
      let vy = buf[o + 5]!;
      let vz = buf[o + 6]!;
      const life = Math.max(buf[o + 7]!, 0.01);

      if (age >= life) {
        if (cfg.subEmitters.enabled && cfg.subEmitters.onDeath) {
          subEmitted += this.spawnSubParticles(px, py, pz, vx, vy, vz, life, buf[o + 12]!);
        }
        if (cfg.looping) {
          this.spawnSlot(i, this.emitterOrigin, undefined, false);
          alive += 1;
        } else {
          buf[o + 15] = 0;
        }
        continue;
      }

      const prevX = px;
      const prevY = py;
      const prevZ = pz;

      let cx = 0;
      let cy = 0;
      let cz = 0;
      if (cfg.curlNoise > 0) {
        sampleParticleCurlNoise(
          px * cfg.curlFrequency,
          py * cfg.curlFrequency + this.elapsed * 0.35,
          pz * cfg.curlFrequency,
          this.curlScratch
        );
        cx = this.curlScratch[0] * cfg.curlNoise;
        cy = this.curlScratch[1] * cfg.curlNoise;
        cz = this.curlScratch[2] * cfg.curlNoise;
      }

      vx = (vx + (cfg.gravity[0] + cx) * stepDt) * dragFactor;
      vy = (vy + (cfg.gravity[1] + cy) * stepDt) * dragFactor;
      vz = (vz + (cfg.gravity[2] + cz) * stepDt) * dragFactor;

      px += vx * stepDt;
      py += vy * stepDt;
      pz += vz * stepDt;

      let nextFlags = flags;
      if (cfg.depthCollisionEnabled) {
        const res = resolveDepthBufferCollision(
          px,
          py,
          pz,
          prevX,
          prevY,
          prevZ,
          vx,
          vy,
          vz,
          cfg.bounce,
          cfg.friction,
          cfg.collisionThickness,
          depthInput,
          cfg.groundY
        );
        if (res.collided) {
          px = res.px;
          py = res.py;
          pz = res.pz;
          vx = res.vx;
          vy = res.vy;
          vz = res.vz;
          nextFlags = 3;
          bounces += 1;
          if (cfg.subEmitters.enabled && cfg.subEmitters.onBounce) {
            subEmitted += this.spawnSubParticles(px, py, pz, vx, vy, vz, life, buf[o + 12]!);
          }
        }
      }

      const t = Math.min(1, Math.max(0, age / life));
      buf[o] = px;
      buf[o + 1] = py;
      buf[o + 2] = pz;
      buf[o + 3] = age;
      buf[o + 4] = vx;
      buf[o + 5] = vy;
      buf[o + 6] = vz;
      buf[o + 8] = cfg.colorStart[0] + (cfg.colorEnd[0] - cfg.colorStart[0]) * t;
      buf[o + 9] = cfg.colorStart[1] + (cfg.colorEnd[1] - cfg.colorStart[1]) * t;
      buf[o + 10] = cfg.colorStart[2] + (cfg.colorEnd[2] - cfg.colorStart[2]) * t;
      buf[o + 11] = cfg.colorStart[3] + (cfg.colorEnd[3] - cfg.colorStart[3]) * t;
      buf[o + 13] = buf[o + 13]! + buf[o + 14]! * stepDt;
      buf[o + 15] = nextFlags;
      alive += 1;
    }

    this.stepCount += 1;
    this.elapsed += stepDt;
    this.aliveCount = alive;
    this.lastBounceCount = bounces;
    this.lastSubEmittedCount = subEmitted;

    return {
      aliveCount: alive,
      bounceCount: bounces,
      subEmittedCount: subEmitted,
      stepCount: this.stepCount,
      elapsed: this.elapsed
    };
  }

  /**
   * Packs live particles into a compact instanced attribute buffer (`12` floats/instance)
   * suitable for WebGL2 `vertexAttribDivisor` instanced draw calls. `slotLimit` packs only the first `slotLimit` slots.
   */
  packInstanceBuffer(target: Float32Array = this.instanceScratch, slotLimit?: number): { readonly buffer: Float32Array; readonly instanceCount: number } {
    const cfg = this.config;
    const buf = this.storageBuffer;
    let instanceCount = 0;
    const maxSlots = Math.floor(target.length / GPU_PARTICLE_INSTANCE_STRIDE_FLOATS);
    const slots = slotLimit === undefined ? cfg.count : Math.max(0, Math.min(cfg.count, Math.floor(slotLimit)));
    for (let i = 0; i < slots && instanceCount < maxSlots; i++) {
      const o = i * GPU_PARTICLE_STRIDE_FLOATS;
      if (buf[o + 15]! < 0.5) continue;
      const dst = instanceCount * GPU_PARTICLE_INSTANCE_STRIDE_FLOATS;
      target[dst] = buf[o]!;
      target[dst + 1] = buf[o + 1]!;
      target[dst + 2] = buf[o + 2]!;
      target[dst + 3] = buf[o + 12]!;
      target[dst + 4] = buf[o + 8]!;
      target[dst + 5] = buf[o + 9]!;
      target[dst + 6] = buf[o + 10]!;
      target[dst + 7] = buf[o + 11]!;
      target[dst + 8] = buf[o + 13]!;
      target[dst + 9] = buf[o + 3]! / Math.max(buf[o + 7]!, 0.01);
      target[dst + 10] = buf[o + 14]!;
      target[dst + 11] = buf[o + 15]!;
      instanceCount += 1;
    }
    return { buffer: target, instanceCount };
  }

  /** Packs the WGSL `GpuParticleSimParams` uniform buffer for direct `queue.writeBuffer`. */
  getUniformData(
    dt: number,
    viewProj?: ArrayLike<number>,
    invViewProj?: ArrayLike<number>,
    cameraPos: readonly [number, number, number] = [0, 2, 6],
    cameraForward: readonly [number, number, number] = [0, 0, -1],
    hasDepthTex = false
  ): Float32Array {
    const u = this.uniformScratch;
    const c = this.config;
    u[0] = dt;
    u[1] = this.elapsed;
    u[2] = c.count;
    u[3] = c.seed;
    u[4] = c.gravity[0];
    u[5] = c.gravity[1];
    u[6] = c.gravity[2];
    u[7] = c.drag;
    u[8] = c.curlNoise;
    u[9] = c.curlFrequency;
    u[10] = c.bounce;
    u[11] = c.friction;
    u[12] = c.depthCollisionEnabled ? 1 : 0;
    u[13] = c.collisionThickness;
    u[14] = c.groundY ?? -1e6;
    u[15] = hasDepthTex ? 1 : 0;
    u[16] = this.emitterOrigin[0];
    u[17] = this.emitterOrigin[1];
    u[18] = this.emitterOrigin[2];
    u[19] = c.spread;
    u[20] = c.direction[0];
    u[21] = c.direction[1];
    u[22] = c.direction[2];
    u[23] = c.speedRange[0];
    u[24] = c.speedRange[1];
    u[25] = c.lifetimeRange[0];
    u[26] = c.lifetimeRange[1];
    u[27] = c.sizeRange[0];
    u[28] = c.colorStart[0];
    u[29] = c.colorStart[1];
    u[30] = c.colorStart[2];
    u[31] = c.colorStart[3];
    u[32] = c.colorEnd[0];
    u[33] = c.colorEnd[1];
    u[34] = c.colorEnd[2];
    u[35] = c.colorEnd[3];
    u[36] = cameraPos[0];
    u[37] = cameraPos[1];
    u[38] = cameraPos[2];
    u[39] = c.sizeRange[1];
    u[40] = cameraForward[0];
    u[41] = cameraForward[1];
    u[42] = cameraForward[2];
    u[43] = c.looping ? 1 : 0;
    for (let i = 0; i < 16; i++) {
      u[44 + i] = viewProj ? (viewProj[i] ?? 0) : (i % 5 === 0 ? 1 : 0);
      u[60 + i] = invViewProj ? (invViewProj[i] ?? 0) : (i % 5 === 0 ? 1 : 0);
    }
    return u;
  }

  getStats(): GpuParticleStepStats {
    return {
      aliveCount: this.aliveCount,
      bounceCount: this.lastBounceCount,
      subEmittedCount: this.lastSubEmittedCount,
      stepCount: this.stepCount,
      elapsed: this.elapsed
    };
  }

  getShaderBundle(): GpuParticleShaderBundle {
    return GPU_PARTICLES_SHADER_BUNDLE;
  }
}

export const GPU_PARTICLES_SHADER_BUNDLE: GpuParticleShaderBundle = Object.freeze({
  computeWgsl: GPU_PARTICLES_COMPUTE_WGSL,
  renderWgsl: GPU_PARTICLES_RENDER_WGSL,
  renderGlsl: Object.freeze({
    vertex: GPU_PARTICLES_RENDER_VERTEX_GLSL,
    fragment: GPU_PARTICLES_RENDER_FRAGMENT_GLSL
  }),
  standaloneRenderGlsl: Object.freeze({
    vertex: GPU_PARTICLES_RENDER_STANDALONE_VERTEX_GLSL,
    fragment: GPU_PARTICLES_RENDER_STANDALONE_FRAGMENT_GLSL
  })
});
