// PRD-07 P1-T14 — per-app effect runtime (PRD-07 §6.3).
// Lowers every effect node in the scene to a CpuEmitter (or a pass-through
// record for non-particle kinds), steps sim on app.onFrame, feeds the C-20
// hook during the collect phase, and reports observed draws into
// EffectDiagnostics after the transparent phase.

import { Texture } from "@aura3d/rendering";
import type { ParticleBatchDescriptor, ParticleBatchHandle, ParticleRenderHook } from "@aura3d/rendering/contracts";
import { QUALITY_TIERS, type AuraQualityTier } from "@aura3d/rendering/contracts";
import type { ParticlePassDiagnostics } from "@aura3d/rendering";
import { gpuParticleRunner, loadGpuParticleRunner } from "./gpuParticleRunner.js";
import { MeshParticleBatch, RibbonBatch, RibbonTrail, DecalBatch, DECAL_TIER_CAP, decalQuadGeometry, ribbonStripToDecalGeometry, PARTICLE_GPU_BUDGET_MS, ProceduralVolumeEmitter, type GpuComputeParticleRunner, type BeamDrawSpec, type MeshParticleFeed, type DecalVertexData, type GpuSimSpec, type GpuComputeParticleSystem, type GpuDecalPool, type GpuDecalDescriptor } from "@aura3d/rendering";
import { resolveEffectHandle } from "./EffectHandleRegistry";
import type { AuraCustomPostPass } from "../../contracts/post";
import type { AuraPostDriver, AuraPostDriverCamera } from "../../agent-api/post/postDriver";
import type { AuraAudioReactiveDriverState } from "../../agent-api/packs/vfxNprTextPack";
import { createEmitter, stepEmitter, writeEmitterInstances, type EmitterDescriptor, type EmitterState } from "./CpuEmitter";
import { proceduralFireballSheet, VfxSpriteTextures, vfxSpriteFrame, vfxSpritePageSize, type VfxSpriteLoader, type VfxSpriteTextureState } from "./FlipbookAtlas";
import { lowerEffectNode, srgbChannelToLinear, type LoweredComputeEffect, type LoweredEffect, type LoweredSprite, type LoweredVolumeEffect, type EffectNodeLike } from "./EffectNodeLowering";
import { EffectDiagnostics } from "./EffectDiagnostics";
import { LiveAtmosphere, type AtmosphereRenderSnapshot } from "./LiveAtmosphere";
import { isOwnedVfxBridge, ownedVfxBridgeOverlay, onOwnedVfxBridgeDetach, type Prd07MountAuthority, type VfxBridge } from "../../agent-api/vfx/bridge";
import { TransientLightPool, type TransientLightFlash } from "./TransientLightPool";
import type { CollectedLight } from "@aura3d/rendering";
import { identityMat4Into, localMatrixOf, multiplyMat4Into } from "../../agent-api/sceneGraph.js";
import { assertWeatherTransformFields, isIdentityWeatherMatrix, rigidWeatherMatrix, weatherInstancesToWorld, weatherLocalCamera } from "./WeatherTransform.js";
import { parseAuraColorSrgb } from "../../agent-api/color.js";

const readAtmosphereSnapshot = LiveAtmosphere.prototype.renderSnapshot;
const subscribeAtmosphereRenderChange = LiveAtmosphere.prototype.onRenderChange;
const noteAtmosphereCamera = LiveAtmosphere.prototype.noteCamera;
const readAtmosphereMutationVersion = LiveAtmosphere.prototype.authoredMutationVersion;

let sharedSoftDot: Texture | null = null;

/** 1×1 white fallback atlas; the particle program detects it and draws the analytic soft-dot. */
export function softDotTexture(): Texture {
  if (!sharedSoftDot) {
    sharedSoftDot = new Texture({ width: 1, height: 1, label: "a3d-soft-dot", data: new Uint8Array([255, 255, 255, 255]) });
  }
  return sharedSoftDot;
}

const flipbookTextures = new Map<string, Texture>();

/** Built-in `fireball` sheet texture for a flipbook emitter (sRGB, straight alpha; cached per grid + seed). */
function flipbookTexture(fb: NonNullable<EmitterDescriptor["flipbook"]>): Texture {
  const sheet = proceduralFireballSheet(fb.columns ?? 1, fb.rows ?? 1, fb.seed ?? 0);
  const key = `${sheet.columns}x${sheet.rows}:${(fb.seed ?? 0) >>> 0}`;
  let texture = flipbookTextures.get(key);
  if (!texture) {
    texture = new Texture({ width: sheet.width, height: sheet.height, colorSpace: "srgb", label: `a3d-flipbook-fireball-${key}`, data: sheet.data });
    flipbookTextures.set(key, texture);
  }
  return texture;
}

interface EmitterBinding {
  readonly lowered: Extract<LoweredEffect, { type: "emitter" }>;
  readonly state: EmitterState;
  scratch: Float32Array;
}

/**
 * GU47 E-F: overwrite the instance `frame` slot (float 13 of the §6.2.1 layout) of every live particle with
 * its sprite frame. `writeEmitterInstances` packs particle i at `i * 16`, so `state.age[i]` / `state.life[i]`
 * line up; rotation and the life fade stay as the emitter wrote them.
 */
export function writeSpriteFrames(state: EmitterState, out: Float32Array, live: number, sprite: LoweredSprite): void {
  const fixed = sprite.kind === "texture" ? { frames: sprite.frames, frame: sprite.frame } : sprite;
  for (let i = 0; i < live; i++) out[i * 16 + 13] = vfxSpriteFrame(fixed, state.age[i], state.life[i]);
}

/**
 * 5.7.0: the device texture behind a live handle (`TextureHandle.texture`, e.g. `createFlipbookAtlas().texture`),
 * or null when the ref carries none or it was disposed (the batch then draws the soft-dot).
 */
function liveRefTexture(ref: unknown): Texture | null {
  const backing = (ref as { texture?: unknown }).texture;
  return backing instanceof Texture && !backing.disposed ? backing : null;
}

/** §8.2 weather volume binding — stateless positions, packed fresh in feed. */
interface VolumeBinding {
  readonly lowered: LoweredVolumeEffect;
  readonly emitter: ProceduralVolumeEmitter;
  /** Original authored path; a live registry matrix takes precedence when present. */
  readonly path: readonly EffectNodeLike[];
  scratch: Float32Array;
}

interface TrailBinding {
  readonly trail: RibbonTrail;
  readonly node: EffectNodeLike;
  /** GU47 E-F: live-follow state (runtime `effects.trail` and scene trails with a `target`). */
  follow?: TrailFollow;
  /** GU47 E-F: started by `app.effects.trail` (dropped by `runtime = "off"` and `clear()`). */
  runtime?: boolean;
}

/** GU47 E-F: a ribbon that samples its target every frame and drops points older than `life`. */
/** Linear blend of two RGBA colours (`t` 0: `a`, 1: `b`). */
function mixColor4(a: readonly [number, number, number, number], b: readonly [number, number, number, number], t: number): readonly [number, number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
}

interface TrailFollow {
  readonly target: unknown;
  /** Seconds a point lives (Infinity: ring only, no fade). */
  readonly life: number;
  readonly width: number;
  readonly color: readonly [number, number, number, number];
  /** GU47 pass 4: tail colour (linear RGBA); points blend from `color` to it over their life. */
  readonly colorTail?: readonly [number, number, number, number];
  /** Width ramp by target speed (m/s): zero at or below [0], full width at or above [1]. */
  readonly widthOverSpeed?: readonly [number, number];
  readonly maxPoints: number;
  readonly minVertexDistance: number;
  readonly points: { position: readonly [number, number, number]; readonly time: number; readonly speed: number }[];
  /** False after a non-immediate stop: points expire, then the trail is removed. */
  following: boolean;
  last: { readonly position: readonly [number, number, number]; readonly time: number } | null;
  missingNoted: boolean;
}

/** GU47 E-F: follow state of a scene `effects.trail({ target })` node (ring of maxPoints, optional life fade). */
function sceneTrailFollow(node: EffectNodeLike, color: readonly [number, number, number, number]): TrailFollow {
  const ramp = node.widthOverSpeed;
  return {
    target: node.target,
    life: typeof node.life === "number" && node.life > 0 ? node.life : Number.POSITIVE_INFINITY,
    width: typeof node.width === "number" && node.width > 0 ? node.width : 0.3,
    color,
    ...(ramp && ramp.length >= 2 && Number.isFinite(ramp[0]) && Number.isFinite(ramp[1]) ? { widthOverSpeed: [ramp[0], ramp[1]] as const } : {}),
    maxPoints: Math.max(2, Math.round(node.maxPoints ?? 48)),
    minVertexDistance: typeof node.minVertexDistance === "number" && node.minVertexDistance >= 0 ? node.minVertexDistance : 0.05,
    points: [],
    following: true,
    last: null,
    missingNoted: false
  };
}

/** Width multiplier for a point sampled at `speed` m/s under `widthOverSpeed` [min, max]. */
export function trailWidthScale(speed: number, ramp: readonly [number, number] | undefined): number {
  if (!ramp) return 1;
  const [lo, hi] = ramp;
  if (!(hi > lo)) return speed >= lo ? 1 : 0;
  return Math.min(1, Math.max(0, (speed - lo) / (hi - lo)));
}

/** GU47 E-F: what an attach target resolves through (runtime node handle, or a bone socket on its actor). */
interface AttachHandleLike {
  getWorldPosition?(): readonly number[];
  readonly position?: readonly number[];
  readonly animation?: { socket?(bone: string): { readonly valid: boolean; worldMatrix(out?: Float32Array): Float32Array } };
}

/** GU47 E-F: an emitter that follows a runtime node; `offset` is the node's authored `position`. */
interface AttachBinding {
  readonly target: unknown;
  readonly offset: readonly [number, number, number];
  missingNoted: boolean;
}

function hexToRgb(c: string): readonly [number, number, number] {
  if (c.startsWith("#") && c.length === 7) {
    return [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255];
  }
  if (typeof c === "string") { const [r, g, b] = parseAuraColorSrgb(c); return [r, g, b]; }
  return [1, 1, 1];
}

function effectColor4(node: EffectNodeLike): readonly [number, number, number, number] {
  const c = node.color;
  if (Array.isArray(c) && c.length >= 3) return [Number(c[0]), Number(c[1]), Number(c[2]), Number(c[3] ?? 1)];
  // Hex is sRGB-encoded (three.js Color parity); beams, ribbons and mesh
  // particles shade in linear HDR, so decode here like particles and decals.
  if (typeof c === "string") { const [r, g, b] = hexToLinearRgb(c); return [r, g, b, 1]; }
  return [1, 1, 1, 1];
}

/**
 * Local copy of the agent-api `eulerToQuat` (XYZ half-angle formula — the
 * default node-rotation path; importing agent-api here would cycle).
 */
function prd07EulerToQuat(rotation: readonly [number, number, number]): readonly [number, number, number, number] {
  const [x, y, z] = rotation;
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3
  ];
}

/** Minimal rotation quaternion taking unit vector `a` to unit vector `b`. */
/**
 * Lit decal quad over an OBB face: centre `p`, half-extents along `right`/`up`, lifted `lift` metres along `normal`.
 * UV u runs along `right`, v along `up` (image top at v = 1).
 */
function obbDecalQuad(
  p: readonly number[],
  right: readonly number[],
  up: readonly number[],
  normal: readonly number[],
  width: number,
  height: number,
  lift: number
): DecalVertexData {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const corners: readonly (readonly [number, number, number, number])[] = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
  const vertices = new Float32Array(32);
  corners.forEach(([sx, sy, u, v], i) => {
    const o = i * 8;
    for (let k = 0; k < 3; k += 1) vertices[o + k] = p[k]! + right[k]! * sx * hw + up[k]! * sy * hh + normal[k]! * lift;
    vertices[o + 3] = normal[0]!;
    vertices[o + 4] = normal[1]!;
    vertices[o + 5] = normal[2]!;
    vertices[o + 6] = u;
    vertices[o + 7] = v;
  });
  return { vertices, indices: new Uint32Array([0, 1, 2, 0, 2, 3]) };
}

function quatFromUnitVectors(
  a: readonly [number, number, number],
  b: readonly [number, number, number]
): readonly [number, number, number, number] {
  const an = Math.hypot(a[0], a[1], a[2]) || 1;
  const bn = Math.hypot(b[0], b[1], b[2]) || 1;
  const ax = a[0] / an, ay = a[1] / an, az = a[2] / an;
  const bx = b[0] / bn, by = b[1] / bn, bz = b[2] / bn;
  const dot = ax * bx + ay * by + az * bz;
  if (dot > 0.999999) return [0, 0, 0, 1];
  if (dot < -0.999999) {
    // 180°: pick any orthogonal axis.
    const px = Math.abs(ax) < 0.9 ? 1 : 0;
    const py = px === 1 ? 0 : 1;
    const vx = ay * 0 - az * py, vy = az * px - ax * 0, vz = ax * py - ay * px;
    const vn = Math.hypot(vx, vy, vz) || 1;
    return [vx / vn, vy / vn, vz / vn, 0];
  }
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  const w = 1 + dot;
  const n = Math.hypot(cx, cy, cz, w) || 1;
  return [cx / n, cy / n, cz / n, w / n];
}

/** Decal albedo hex → linear (three.js Color parity; the decal BRDF is linear). */
function hexToLinearRgb(c: string): readonly [number, number, number] {
  const [r, g, b] = hexToRgb(c);
  return [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)];
}

function decalColor4(color: string | readonly number[] | undefined): readonly [number, number, number, number] {
  if (typeof color === "string") { const [r, g, b] = hexToLinearRgb(color); return [r, g, b, 1]; }
  if (Array.isArray(color) && color.length >= 3) return [Number(color[0]), Number(color[1]), Number(color[2]), Number(color[3] ?? 1)];
  return [1, 1, 1, 1];
}

/**
 * §6.9 decal → DecalBatch vertex data. `primitive: "plane"` decals become a
 * transformed quad (`decalQuadGeometry`); `primitive: "custom"` decals keep
 * their baked projected vertices (positions + normals + uvs + indices).
 */
function decalNodeGeometry(
  node: Record<string, unknown>,
  decal: { size?: readonly [number, number]; normalOffset?: number }
): DecalVertexData | null {
  if (node.primitive === "plane") {
    const size = decal.size ?? [1, 1];
    const quaternion = (node.quaternion as readonly [number, number, number, number] | undefined)
      ?? prd07EulerToQuat((node.rotation as readonly [number, number, number] | undefined) ?? [0, 0, 0]);
    const position = (node.position as readonly [number, number, number] | undefined) ?? [0, 0, 0];
    return decalQuadGeometry(quaternion, position, [size[0], size[1]], decal.normalOffset ?? 0.012);
  }
  const geometry = node.geometry as {
    positions?: readonly (readonly number[])[];
    normals?: readonly (readonly number[])[];
    uvs?: readonly (readonly number[])[];
    indices?: readonly number[];
  } | undefined;
  if (!geometry?.positions || !geometry.indices || geometry.positions.length === 0 || geometry.indices.length === 0) return null;
  const vertices = new Float32Array(geometry.positions.length * 8);
  for (let i = 0; i < geometry.positions.length; i += 1) {
    const p = geometry.positions[i];
    const n = geometry.normals?.[i] ?? [0, 1, 0];
    const uv = geometry.uvs?.[i] ?? [0, 0];
    const o = i * 8;
    vertices[o + 0] = p[0] ?? 0;
    vertices[o + 1] = p[1] ?? 0;
    vertices[o + 2] = p[2] ?? 0;
    vertices[o + 3] = n[0] ?? 0;
    vertices[o + 4] = n[1] ?? 1;
    vertices[o + 5] = n[2] ?? 0;
    vertices[o + 6] = uv[0] ?? 0;
    vertices[o + 7] = uv[1] ?? 0;
  }
  return { vertices, indices: new Uint32Array(geometry.indices) };
}

/** Convert a lowered beam-family node into the pass's draw spec. */
function beamSpec(node: EffectNodeLike, nodeId: string): BeamDrawSpec {
  const color = effectColor4(node);
  const top = node.colorTop !== undefined
    ? (typeof node.colorTop === "string"
        ? ([...hexToLinearRgb(node.colorTop), 1] as readonly [number, number, number, number])
        : ([Number(node.colorTop[0]), Number(node.colorTop[1]), Number(node.colorTop[2]), Number(node.colorTop[3] ?? 1)] as readonly [number, number, number, number]))
    : undefined;
  return {
    nodeId,
    kind: node.effect ?? "light-beam",
    color,
    intensity: node.intensity ?? 1,
    ...(node.position !== undefined ? { position: node.position } : {}),
    ...(node.from !== undefined ? { from: node.from } : {}),
    ...(node.to !== undefined ? { to: node.to } : {}),
    ...(node.widthWorld !== undefined ? { widthWorld: node.widthWorld } : {}),
    ...(node.segmentCount !== undefined ? { segmentCount: node.segmentCount } : {}),
    ...(node.direction !== undefined ? { direction: node.direction } : {}),
    ...(node.length !== undefined ? { length: node.length } : {}),
    ...(node.coneAngle !== undefined ? { coneAngle: node.coneAngle } : {}),
    ...(node.softness !== undefined ? { softness: node.softness } : {}),
    ...(node.width !== undefined ? { width: node.width } : {}),
    ...(node.height !== undefined ? { height: node.height } : {}),
    ...(node.segments !== undefined ? { segments: node.segments } : {}),
    ...(node.sway !== undefined ? { sway: node.sway } : {}),
    ...(node.shimmer !== undefined ? { shimmer: node.shimmer } : {}),
    ...(top !== undefined ? { colorTop: top as readonly [number, number, number, number] } : {})
  };
}

/** Deterministic spawn for a meshParticles node at attach time. */
function seedMeshBatch(node: EffectNodeLike): MeshParticleBatch {
  const batch = new MeshParticleBatch({
    capacity: Math.max(1, Math.round(node.particleCount ?? 32)),
    ...(node.gravity !== undefined && typeof node.gravity === "number" ? { gravity: node.gravity } : {}),
    ...(node.drag !== undefined ? { drag: node.drag } : {}),
    ...(node.spin !== undefined ? { spinRate: node.spin } : {}),
    groundY: 0,
    restitution: node.groundBounce ?? 0.35,
    seed: typeof node.seed === "number" ? node.seed : 0x9e3779b9
  });
  const origin = node.position ?? [0, 0, 0];
  const color = effectColor4(node);
  const count = batch.capacity;
  const rng = mulberry32(typeof node.seed === "number" ? node.seed : 7);
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const speed = 1.5 + rng() * 3;
    batch.spawn({
      position: [origin[0] + (rng() - 0.5) * 0.4, origin[1], origin[2] + (rng() - 0.5) * 0.4],
      velocity: [Math.cos(a) * speed, 2.5 + rng() * 3, Math.sin(a) * speed],
      scale: 0.08 + rng() * 0.15,
      color,
      spinAxis: [rng() - 0.5, rng() - 0.5, rng() - 0.5],
      spin: (node.spin ?? 1) * (0.5 + rng()),
      life: 3 + rng() * 2
    });
  }
  return batch;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface AppLike {
  readonly scene: { readonly nodes: readonly EffectNodeLike[] };
  onFrame(callback: (frame: { dt: number }) => void): () => void;
  /** Runtime-node registry — the legacy-sky hiding pass (§6.5) uses it. */
  readonly nodes?: {
    /** Changes when the runtime node topology is added to, removed, or reset. */
    readonly version?: number;
    get(id: string): { setVisible?(visible: boolean): void; visible?: boolean; setUniform?(name: string, value: unknown): unknown } | undefined;
    onSceneChange?(listener: () => void): () => void;
    atmosphereNodeState?(node: EffectNodeLike): {
      readonly visible: boolean;
      readonly worldPosition: readonly [number, number, number];
      readonly worldMatrix?: ArrayLike<number>;
    } | undefined;
    /** Validate the actual runtime ancestor chain, including reparented nodes. */
    assertWeatherNodeTransform?(node: EffectNodeLike): void;
    sceneWithRuntimeAdditions?(): { readonly nodes: readonly EffectNodeLike[] } | undefined;
  };
  /** C-27 quality controller (app.quality) — supplies the resolved tier. */
  readonly quality?: { readonly tier: AuraQualityTier };
  /** Post surface: builder post passes (`userData.auraPostPasses`) mount here; drivers write `setPassUniform`. */
  readonly post?: {
    addPostPass?(pass: AuraCustomPostPass): () => void;
    setPassUniform?(passName: string, key: string, value: number | readonly number[]): void;
  };
  /** Presented camera pose (post drivers read it). */
  readonly camera?: { presented?(): { readonly position: readonly number[]; readonly target: readonly number[]; readonly up: readonly number[]; readonly fov: number; readonly near: number; readonly far: number } };
  readonly canvas?: { readonly width: number; readonly height: number };
}

/** `effects.gpuParticles` node mounted on the particle pass as a compute batch. */
interface ComputeBinding {
  readonly lowered: LoweredComputeEffect;
  readonly system: GpuComputeParticleSystem;
  readonly runner: GpuComputeParticleRunner;
  /** Authored emitter origin (options.origin); the node position is added to it. */
  readonly baseOrigin: readonly [number, number, number];
  offset: readonly [number, number, number];
}

/** `decals.gpuPool().toNode()` binding: the live pool, its texture refs and whether the node steps its TTL clock. */
interface GpuDecalPoolState {
  readonly pool: GpuDecalPool;
  readonly textures?: ReadonlyMap<string, unknown>;
}

interface GpuDecalPoolBinding {
  readonly state: GpuDecalPoolState;
  readonly autoStep: boolean;
  capWarned: boolean;
}

/** Node-mounted post passes + their optional uniform driver. */
interface PostMount {
  readonly pass: AuraCustomPostPass;
  release: (() => void) | null;
  /** Mount failed (reported); not retried until the node leaves and returns. */
  failed: boolean;
}

const UNSTOPPED_EMITTER_SECONDS = 5;
const LINGER_SECONDS = 3;
const LINGER_PARTICLE_LIMIT = 24;

/** The current volume packet supports translation, but not scale, rotation, reflection or shear. */
function isTranslationOnly(matrix: ArrayLike<number> | undefined): boolean {
  if (!matrix || matrix.length !== 16) return false;
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 15]) {
    const expected = index === 0 || index === 5 || index === 10 || index === 15 ? 1 : 0;
    if (matrix[index] !== expected) return false;
  }
  return Number.isFinite(matrix[12]) && Number.isFinite(matrix[13]) && Number.isFinite(matrix[14]);
}

export class ProductionEffectSystem {
  readonly diagnostics = new EffectDiagnostics();
  readonly #atmosphere = new LiveAtmosphere();
  get atmosphere(): LiveAtmosphere { return this.#atmosphere; }
  readonly #app: AppLike;
  readonly #disposeListeners = new Set<() => void>();
  #effectsOwner: object | null = null;
  #ownedBridge: VfxBridge | null = null;
  #ownedCanvas: HTMLCanvasElement | null = null;
  #runtimeOwner: object | null = null;
  #managedSnapshot: AtmosphereRenderSnapshot | null = null;
  #managedEpoch = 0;
  #sceneSkyWrites = 0;
  #authorityEpoch = 0;
  readonly #authorityRevocations = new Set<() => void>();
  #managedStaging = false;
  #offManagedAtmosphere: (() => void) | null = null;
  #offManagedScene: (() => void) | null = null;
  readonly #managedListeners = new Set<() => void>();
  /** C-27 tier the system budgets against (resolved by the C-38 factory). */
  readonly tier: AuraQualityTier;
  private readonly budgetCap: number;
  private culledTotal = 0;
  private readonly emitters = new Map<string, EmitterBinding>();
  /** Runtime-spawned emitters (addInstance): watched so a forgotten loop or a never-ending burst cannot hang over the scene. */
  private readonly transients = new Map<string, { readonly born: number; warned: boolean }>();
  private lastTransientAt = 0;
  private lingerWarned = false;
  /** `?vfx=on|off` in the URL wins over the app's own setting. */
  private readonly runtimeEffectsUrl: "on" | "off" | null;
  private runtimeEffectsApp: "on" | "off" = "on";
  private readonly volumes = new Map<string, VolumeBinding>();
  /** C-27 budget share applied to stateless weather volumes in feed (1 = full). */
  private volumeScale = 1;
  private readonly batchHandles = new Map<string, ParticleBatchHandle>();
  private readonly groupScratch = new Map<string, Float32Array>();
  private readonly frameBatchMembers = new Map<string, string[]>();
  private readonly frameLive = new Map<string, number>();
  private offFrame: (() => void) | null = null;
  private frameRegistrationInProgress = false;
  private frameInvalidated = false;
  private readonly frameCallback = (frame: { dt: number }): void => this.frame(frame.dt);
  /** IDs installed by the last completed authored-scene rebuild. */
  private sceneEffectIds = new Set<string>();
  /** Hidden weather also needs a rebuild when a live parent becomes visible. */
  private sceneHasWeather = false;
  private sceneEmitterNodes = new Map<string, EffectNodeLike>();
  private sceneMeshNodes = new Map<string, EffectNodeLike>();
  /** P2-T7 transient light pool — tier-capped flashes for the burst presets. */
  readonly transientLights: TransientLightPool;
  /** §6.2.9 ribbon state — trails own the ring; the RibbonPass draws it. */
  readonly ribbons = new RibbonBatch();
  private readonly trails = new Map<string, TrailBinding>();
  private readonly beams = new Map<string, EffectNodeLike>();
  /** P6 runtime decals spawned via effects.decal (drawn by DecalBatch). */
  private readonly decalNodes = new Map<string, EffectNodeLike>();
  private readonly decalExpirations = new Map<string, number>();
  private readonly meshBatches = new Map<string, MeshParticleBatch>();
  /** `effects.gpuParticles` compute batches by node id. */
  private readonly computes = new Map<string, ComputeBinding>();
  /** `effects.gpuParticles` nodes waiting for their runner to load, by node id. */
  private readonly pendingComputes = new Map<string, LoweredComputeEffect>();
  /** `effects.decal(spec)` nodes by node id (+ the sim time they were mounted, for TTL fade). */
  private readonly gpuDecals = new Map<string, { node: EffectNodeLike; readonly born: number }>();
  /** `decals.gpuPool().toNode()` pools by node id. */
  private readonly gpuDecalPools = new Map<string, GpuDecalPoolBinding>();
  /** `effects.audioReactive` drivers by node id. */
  private readonly audioDrivers = new Map<string, AuraAudioReactiveDriverState>();
  /** Builder post passes mounted on `app.post` while their node is in the scene (pass object → mount). */
  private readonly postMounts = new Map<AuraCustomPostPass, PostMount>();
  /** Post drivers of the mounted nodes (handle id → driver). */
  private readonly postDrivers = new Map<string, AuraPostDriver>();
  /** One-shot diagnostics already raised (code + node). */
  private readonly notedOnce = new Set<string>();
  private drawFeedQueue: ParticlePassDiagnostics | null = null;
  #disposed = false;
  #vfxDebugHook: (() => unknown) | null = null;
  private time = 0;
  private skyFlagOn = false;
  private weatherFlagOn = false;
  private decalFlagOn = false;
  /** §6.9 merged decal ring — C-27 tier cap replaces AURA_DECAL_MAX_DECALS. */
  private readonly decals: DecalBatch;
  /** Last hook passed to feed — lets the host push P6-T4 GPU-ms samples in. */
  private lastHook: ParticleRenderHook | null = null;
  /** True once a canvas render bridge publishes this system to a renderer. */
  private renderBridged = false;
  /** A renderer frame pulled the render source since the last endFrame. */
  private renderSincePrevFrame = false;
  /** GU47 E-F: atlas-sprite and texture-sheet textures, loaded on first use (1k page on low/medium tiers). */
  private readonly sprites: VfxSpriteTextures;
  /** GU47 E-F: emitters that follow a runtime node (`attachTo`), keyed by emitter id. */
  private readonly attachments = new Map<string, AttachBinding>();
  private readonly socketScratch = new Float32Array(16);

  constructor(
    app: AppLike,
    options: {
      readonly tier?: AuraQualityTier;
      /** GU47 E-F: sprite image loader (default: fetch + createImageBitmap); tests inject a synchronous-data loader. */
      readonly spriteLoader?: VfxSpriteLoader;
      /** GU47 E-F: URL of the baked VFX page per size (default: resolved against the engine module). */
      readonly spritePageUrl?: (pageSize: 1024 | 2048) => string;
    } = {}
  ) {
    this.#app = app;
    // Resolved C-27 tier wins over the explicit option's fallback: callers pass
    // app.quality.tier; "high" remains only as the unresolved default.
    this.tier = options.tier ?? app.quality?.tier ?? "high";
    this.sprites = new VfxSpriteTextures(
      options.spriteLoader,
      vfxSpritePageSize(this.tier),
      (key, message) => this.diagnostics.note("VFX_SPRITE_UNAVAILABLE", key, `sprite texture ${key} failed to load (${message}); the batch keeps the soft-dot`),
      options.spritePageUrl
    );
    this.decals = new DecalBatch(DECAL_TIER_CAP[this.tier]);
    this.budgetCap = QUALITY_TIERS[this.tier].particleBudget;
    this.transientLights = new TransientLightPool(this.tier);
    const search = typeof location !== "undefined" ? location.search : "";
    // `?vfx=off` drops every runtime-spawned effect (to prove whether bubbles come from impact effects or from the scene);
    // `?vfxdebug=1` publishes `window.__AURA_VFX_DEBUG__()` with every live runtime emitter, its age and particle count.
    this.runtimeEffectsUrl = /[?&]vfx=off\b/.test(search) ? "off" : /[?&]vfx=on\b/.test(search) ? "on" : null;
    if (/[?&]vfxdebug=1\b/.test(search) && typeof window !== "undefined") {
      (window as unknown as Record<string, unknown>)["__AURA_VFX_DEBUG__"] = this.#vfxDebugHook = () => ({
        time: this.time,
        live: this.liveCount(),
        transients: [...this.transients].map(([id, record]) => {
          const binding = this.emitters.get(id);
          return { id, age: Number((this.time - record.born).toFixed(2)), live: binding?.state.live ?? 0, emissionRate: binding?.state.desc.emissionRate ?? 0 };
        }),
        scene: [...this.emitters.keys()].filter((id) => !this.transients.has(id)),
        // GU47 E-F: sprite texture load state and live trails (receipts vfx-atlas-sprites, vfx-trail).
        sprites: this.spriteStatus(),
        trails: [...this.trails.keys()].map((id) => ({ id, ...(this.trailInfo(id) ?? { length: 0, pointCount: 0 }) })),
        notes: this.diagnostics.report().errors
      });
    }
    this.rebuildFromScene();
    // An unmanaged host has no reliable topology-change signal, so retain the
    // historical eager subscription until a managed scene observer is bound.
    this.syncFrameSubscription();
  }

  /** Keep the app loop subscribed only while this system has work to advance. */
  private hasFrameWork(): boolean {
    // Standalone AppLike integrations may mutate `scene` without notifying us.
    if (!this.#offManagedScene || this.frameInvalidated) return true;
    for (const binding of this.emitters.values()) {
      if (binding.state.live > 0 || binding.state.desc.emissionRate > 0) return true;
    }
    for (const binding of this.volumes.values()) if (binding.lowered.count > 0) return true;
    for (const batch of this.meshBatches.values()) if (batch.liveCount > 0) return true;
    // Aurora's shader scrolls its curtain bands even when sway is zero.
    for (const beam of this.beams.values()) if (beam.effect === "auroraRibbon") return true;
    if (this.decalExpirations.size > 0) return true;
    // 6.4 effect nodes that change every frame: compute particles, TTL'd GPU decals, auto-stepped decal pools,
    // audio drivers and post drivers.
    if (this.computes.size > 0 || this.pendingComputes.size > 0 || this.audioDrivers.size > 0 || this.postDrivers.size > 0) return true;
    for (const mount of this.postMounts.values()) if (!mount.release && !mount.failed) return true;
    for (const [id, entry] of this.gpuDecals) if (Number.isFinite(this.gpuDecalTtl(entry.node)) && this.decals.has(`gpu-decal.${id}`)) return true;
    for (const binding of this.gpuDecalPools.values()) if (binding.autoStep && binding.state.pool.size > 0) return true;
    for (const binding of this.trails.values()) {
      const follow = binding.follow;
      if (follow && ((follow.following && follow.target !== undefined) || follow.points.length > 0)) return true;
    }
    if (this.transientLights.liveCount > 0) return true;
    // Managed ingestion already copied and validated these fields. Do not
    // re-read caller-owned sky objects from the frame-demand check.
    const clouds = this.#managedSnapshot?.skyForFog?.clouds;
    // Cloud coverage defaults to zero and drift defaults to one in the sky
    // renderer. Still clouds do not need a continuously running app loop.
    if (clouds && (clouds.coverage ?? 0) > 0 && (clouds.speed ?? 1) > 0) return true;
    // resolveFog returns the authored target by identity once a transition is
    // complete, and an interpolated object while one is still in progress.
    try { return this.#atmosphere.resolveFog() !== this.#atmosphere.state().fog; }
    catch { return true; } // Keep a retry path for a temporarily invalid input.
  }

  private syncFrameSubscription(): void {
    if (this.#disposed) return;
    if (!this.hasFrameWork()) {
      const off = this.offFrame;
      this.offFrame = null;
      off?.();
      return;
    }
    if (this.offFrame || this.frameRegistrationInProgress) return;
    this.frameRegistrationInProgress = true;
    try {
      const off = this.#app.onFrame(this.frameCallback);
      if (this.#disposed || !this.hasFrameWork()) off();
      else this.offFrame = off;
    } finally {
      this.frameRegistrationInProgress = false;
    }
  }

  /** Publish one changed frame even if no continuous simulation remains. */
  private requestFrame(): void {
    if (this.#disposed) return;
    this.frameInvalidated = true;
    this.syncFrameSubscription();
  }

  /** P6-T4 — measured particle GPU ms; auto-engages the half-res path past the
   *  tier budget (PARTICLE_GPU_BUDGET_MS). Off until a runtime measures. */
  noteParticleGpuMs(ms: number): void {
    this.lastHook?.noteGpuMs?.(ms, PARTICLE_GPU_BUDGET_MS[this.tier] ?? PARTICLE_GPU_BUDGET_MS.default);
  }

  /**
   * Zero-pixel accounting is per *rendered* frame. Once a canvas bridge binds
   * this system to a renderer, sim ticks with no renderer frame in between
   * (async WebGL mount, fixed-step substeps) are not counted; headless apps
   * with no bridge keep counting every tick.
   */
  noteRenderBridgeAttached(): void {
    this.renderBridged = true;
  }

  /** Called by the canvas bridge each time a renderer frame reads the source. */
  noteRenderFrame(): void {
    this.renderSincePrevFrame = true;
  }

  /** Read the current app scene even when no simulation tick has run since setScene. */
  captureAtmosphereSnapshot(): AtmosphereRenderSnapshot | null {
    if (this.#disposed) return null;
    const sig = this.sceneSignature();
    if (sig.nodes !== this.lastSceneNodes || sig.version !== this.lastSceneVersion || sig.registryVersion !== this.lastRegistryVersion) this.rebuildFromScene();
    this.#atmosphere.updateFogVisibility(this.#app);
    return this.#atmosphere.renderSnapshot(this.#app);
  }

  /** True once `dispose()` ran (directly or through the app); a disposed system issues no mount authority. */
  get disposed(): boolean { return this.#disposed; }

  /** Let the canvas overlay detach even when the system is disposed directly. */
  onDispose(listener: () => void): () => void {
    if (this.#disposed) { listener(); return () => {}; }
    this.#disposeListeners.add(listener);
    return () => { this.#disposeListeners.delete(listener); };
  }

  /** The system, rather than another global registry, owns its current extension and canvas overlay. */
  setEffectsOwner(owner: object): void { this.#effectsOwner = owner; }
  ownsEffectsOwner(owner: object): boolean { return !this.#disposed && this.#effectsOwner === owner; }
  currentBridge(): VfxBridge | null { return this.#ownedBridge; }
  setOwnedBridge(bridge: VfxBridge, canvas: HTMLCanvasElement): void {
    if (!isOwnedVfxBridge(bridge, this, canvas)) throw new Error("PRD07_BRIDGE_OWNER_MISMATCH");
    if (this.#disposed) bridge.detach();
    else { this.#ownedBridge = bridge; this.#ownedCanvas = canvas; }
  }

  /** Seal the app-private owner once, before an asynchronous renderer mount can bind. */
  bindRuntimeOwner(app: object, owner: object): void {
    if (this.#disposed || this.#app !== app || (typeof owner !== "object" && typeof owner !== "function") || owner === null ||
        (this.#runtimeOwner !== null && this.#runtimeOwner !== owner)) {
      throw new Error("PRD07_APP_OWNER_MISMATCH");
    }
    if (this.#runtimeOwner === owner) return;
    this.#runtimeOwner = owner;
    this.#offManagedAtmosphere = subscribeAtmosphereRenderChange.call(this.#atmosphere, () => {
      this.#ingestManagedAtmosphere();
      this.requestFrame();
    });
    this.#offManagedScene = this.#app.nodes?.onSceneChange?.(() => {
      // A weather subtree can become visible without a topology change;
      // rebuild it while retaining other emitters on registry-only updates.
      if (this.#app.nodes?.version === undefined) this.lastSceneNodes = null;
      else if (this.sceneHasWeather) this.lastRegistryVersion = -1;
      else if (this.#isManagedSceneAtmosphereUnchanged()) return;
      this.#ingestManagedAtmosphere(true);
      this.requestFrame();
    }) ?? null;
    this.#ingestManagedAtmosphere(true);
    this.syncFrameSubscription();
  }

  #subtreeHasAtmosphereCache = new WeakMap<readonly EffectNodeLike[], boolean>();
  #atmoCandidatesCache = new WeakMap<readonly EffectNodeLike[], readonly {
    readonly node: EffectNodeLike;
    readonly ancestors: readonly EffectNodeLike[];
    readonly isFogVolume: boolean;
  }[]>();
  #lastAtmoRefreshState: {
    readonly nodes: readonly EffectNodeLike[];
    readonly registryVersion: number;
    readonly sky: object | null;
    readonly visibleFlags: readonly boolean[];
    readonly hasFogVolumes: boolean;
    readonly mutationVersion: number;
  } | null = null;

  #getAtmoCandidates(nodes: readonly EffectNodeLike[]): readonly {
    readonly node: EffectNodeLike;
    readonly ancestors: readonly EffectNodeLike[];
    readonly isFogVolume: boolean;
  }[] {
    let cached = this.#atmoCandidatesCache.get(nodes);
    if (cached !== undefined) return cached;
    if (!this.#childrenContainAtmosphere(nodes)) {
      cached = [];
      this.#atmoCandidatesCache.set(nodes, cached);
      return cached;
    }
    const found: {
      readonly node: EffectNodeLike;
      readonly ancestors: readonly EffectNodeLike[];
      readonly isFogVolume: boolean;
    }[] = [];
    const collect = (entries: readonly EffectNodeLike[], ancestors: readonly EffectNodeLike[]): void => {
      for (let i = 0; i < entries.length; i += 1) {
        const node = entries[i]!;
        const hasAtmoChildren = Boolean(node.children && this.#childrenContainAtmosphere(node.children));
        if (node.kind !== "effect" && node.kind !== "sky" && !hasAtmoChildren) continue;
        if (node.kind === "sky") {
          found.push({ node, ancestors, isFogVolume: false });
        } else if (node.kind === "effect") {
          if (node.effect === "fogVolume") found.push({ node, ancestors, isFogVolume: true });
          else if (node.effect === "fog" || node.effect === "volumetric-fog" || node.effect === "height-fog") {
            found.push({ node, ancestors, isFogVolume: false });
          }
        }
        if (hasAtmoChildren && node.children) {
          collect(node.children, [...ancestors, node]);
        }
      }
    };
    collect(nodes, []);
    cached = found;
    this.#atmoCandidatesCache.set(nodes, cached);
    return cached;
  }

  #runtimeNodes: readonly EffectNodeLike[] = [];
  /**
   * The app's nodes with those added at run time. The registry composes a new array on every read once there are any, so
   * an equal one is answered with the array of the read before: everything here that is remembered per array stays valid,
   * and moving one node does not walk the whole scene again.
   */
  #runtimeSceneNodes(): readonly EffectNodeLike[] {
    const nodes = (this.#app.nodes?.sceneWithRuntimeAdditions?.() ?? this.#app.scene).nodes, known = this.#runtimeNodes;
    if (nodes === known) return known;
    if (nodes !== this.#app.scene.nodes && nodes.length === known.length && nodes.every((node, index) => node === known[index])) return known;
    return this.#runtimeNodes = nodes;
  }

  #isManagedSceneAtmosphereUnchanged(): boolean {
    if (this.#disposed || this.#managedStaging || !this.#managedSnapshot) return false;
    const prev = this.#lastAtmoRefreshState;
    if (!prev || prev.hasFogVolumes) return false;
    const appScene = this.#app.scene as { nodes: readonly EffectNodeLike[]; version?: number };
    const registry = this.#app.nodes;
    const registryVersion = registry?.version ?? -1;
    if (
      appScene.nodes !== this.lastSceneNodes ||
      (appScene.version ?? -1) !== this.lastSceneVersion ||
      registryVersion !== this.lastRegistryVersion ||
      registryVersion !== prev.registryVersion
    ) {
      return false;
    }
    if (readAtmosphereMutationVersion.call(this.#atmosphere) !== prev.mutationVersion) return false;
    // Fast path: when topology and registry version are unchanged and the last refresh
    // saw the authored scene directly (no runtime additions) with zero atmosphere candidates,
    // handle transform/visibility mutations cannot alter managed atmosphere state.
    if (prev.nodes === appScene.nodes && prev.visibleFlags.length === 0 && prev.sky === null) {
      return true;
    }
    const nodes = prev.nodes === appScene.nodes
      ? prev.nodes
      : this.#runtimeSceneNodes();
    if (nodes !== prev.nodes) return false;
    const candidates = this.#getAtmoCandidates(nodes);
    if (candidates.length !== prev.visibleFlags.length) return false;
    let sky: object | null = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const c = candidates[i]!;
      let visible = true;
      for (let a = 0; a < c.ancestors.length; a += 1) {
        const anc = c.ancestors[a]!;
        const ancRt = registry?.atmosphereNodeState?.(anc);
        if (!(ancRt ? ancRt.visible : anc.visible !== false)) { visible = false; break; }
      }
      if (visible) {
        const rt = registry?.atmosphereNodeState?.(c.node);
        visible = rt ? rt.visible : c.node.visible !== false;
      }
      if (visible !== prev.visibleFlags[i]) return false;
      if (visible && c.node.kind === "sky") {
        const spec = (c.node as { spec?: unknown }).spec;
        if (spec && typeof spec === "object") sky = spec;
      }
    }
    return sky === prev.sky;
  }

  #childrenContainAtmosphere(nodes: readonly EffectNodeLike[]): boolean {
    const cached = this.#subtreeHasAtmosphereCache.get(nodes);
    if (cached !== undefined) return cached;
    let found = false;
    for (const node of nodes) {
      if (node.kind === "sky") {
        found = true;
        break;
      }
      if (
        node.kind === "effect" &&
        (node.effect === "fogVolume" || node.effect === "fog" || node.effect === "volumetric-fog" || node.effect === "height-fog")
      ) {
        found = true;
        break;
      }
      if (node.children && this.#childrenContainAtmosphere(node.children)) {
        found = true;
        break;
      }
    }
    this.#subtreeHasAtmosphereCache.set(nodes, found);
    return found;
  }

  /** Read the registry's committed topology and effective handle state at ingestion time. */
  #refreshManagedAtmosphereScene(): void {
    const registry = this.#app.nodes;
    const scene = { nodes: this.#runtimeSceneNodes() };
    const fogNodes: EffectNodeLike[] = [], volumes: EffectNodeLike[] = [];
    let sky: object | null = null;
    let skyCaptureEnvironment = true;
    if (this.#childrenContainAtmosphere(scene.nodes)) {
      const visit = (nodes: readonly EffectNodeLike[], parentVisible: boolean, transformedAncestor: boolean): void => {
        for (const node of nodes) {
          const hasAtmoChildren = Boolean(node.children && this.#childrenContainAtmosphere(node.children));
          if (node.kind !== "effect" && node.kind !== "sky" && !hasAtmoChildren) continue;
          const runtime = registry?.atmosphereNodeState?.(node);
          const visible = parentVisible && (runtime ? runtime.visible : node.visible !== false);
          if (visible && node.kind === "effect") {
            if (node.effect === "fogVolume") {
              // The renderer packet only describes axis-aligned, unscaled
              // volumes. Position alone cannot certify the shape under parents.
              const fields = node as unknown as Record<string, unknown>;
              if (runtime ? !isTranslationOnly(runtime.worldMatrix) : transformedAncestor ||
                  ["rotation", "quaternion", "scale", "pivot", "lookAt"].some((key) => fields[key] !== undefined)) {
                throw new Error("PRD07_FOG_VOLUME_TRANSFORM_UNSUPPORTED");
              }
              volumes.push(node);
            }
            else if (node.effect === "fog" || node.effect === "volumetric-fog" || node.effect === "height-fog") fogNodes.push(node);
          }
          if (visible && node.kind === "sky") {
            const spec = (node as { spec?: unknown }).spec;
            if (spec && typeof spec === "object") {
              sky = spec;
              skyCaptureEnvironment = (node as { captureEnvironment?: boolean }).captureEnvironment !== false;
            }
          }
          if (hasAtmoChildren && node.children) {
            const n = node as unknown as Record<string, unknown>;
            const hasTransform = ["position", "rotation", "quaternion", "scale", "pivot", "lookAt"].some((key) => n[key] !== undefined);
            visit(node.children, visible, transformedAncestor || hasTransform);
          }
        }
      };
      visit(scene.nodes, true, false);
    }
    this.#atmosphere.batchRenderUpdates(() => {
      if (sky !== this.sceneSky) {
        if (sky) this.#setSceneSky(sky, skyCaptureEnvironment);
        else if (this.sceneSky && this.#atmosphere.state().sky === this.sceneSky) this.#clearSceneSky();
        this.sceneSky = sky;
      }
      this.#atmosphere.trackFogNodes(fogNodes);
      this.#atmosphere.trackFogVolumes(volumes);
    });
    const candidates = this.#getAtmoCandidates(scene.nodes);
    const hasFogVolumes = candidates.some((c) => c.isFogVolume);
    const visibleFlags: boolean[] = new Array(candidates.length);
    for (let i = 0; i < candidates.length; i += 1) {
      const c = candidates[i]!;
      let visible = true;
      for (let a = 0; a < c.ancestors.length; a += 1) {
        const anc = c.ancestors[a]!;
        const ancRt = registry?.atmosphereNodeState?.(anc);
        if (!(ancRt ? ancRt.visible : anc.visible !== false)) { visible = false; break; }
      }
      if (visible) {
        const rt = registry?.atmosphereNodeState?.(c.node);
        visible = rt ? rt.visible : c.node.visible !== false;
      }
      visibleFlags[i] = visible;
    }
    this.#lastAtmoRefreshState = {
      nodes: scene.nodes,
      registryVersion: registry?.version ?? -1,
      sky,
      visibleFlags,
      hasFogVolumes,
      mutationVersion: readAtmosphereMutationVersion.call(this.#atmosphere)
    };
  }

  /**
   * Ingest on app/scene mutation, not during renderer warmup or draw. A failed
   * or reentrant ingestion invalidates the previous value until a later change.
   */
  #ingestManagedAtmosphere(refreshScene = false): void {
    this.#managedSnapshot = null;
    this.#managedEpoch++;
    if (this.#disposed || this.#managedStaging) return;
    this.#managedStaging = true;
    let committed = false;
    try {
      const mutationVersion = readAtmosphereMutationVersion.call(this.#atmosphere);
      const sceneSkyWrites = this.#sceneSkyWrites;
      const sig = this.sceneSignature();
      if (sig.nodes !== this.lastSceneNodes || sig.version !== this.lastSceneVersion || sig.registryVersion !== this.lastRegistryVersion) this.rebuildFromScene();
      if (refreshScene) this.#refreshManagedAtmosphereScene();
      this.#atmosphere.updateFogVisibility(this.#app);
      const epoch = this.#managedEpoch;
      const snapshot = readAtmosphereSnapshot.call(this.#atmosphere, this.#app);
      // Reentrant setters invalidate the staged value; do not loop or publish a mix of revisions.
      if (!snapshot || epoch !== this.#managedEpoch ||
          readAtmosphereMutationVersion.call(this.#atmosphere) - mutationVersion !== this.#sceneSkyWrites - sceneSkyWrites) return;
      const model = snapshot.skyForFog?.model;
      // Borrowed sky textures lack a renderer-owned lease, just like puddle noise;
      // unknown sky evaluators also cannot enter the managed path.
      if (model !== undefined && model !== "preetham" && model !== "gradient" && model !== "hillaire" && model !== "color" && model !== "none") return;
      this.#managedSnapshot = Object.freeze({ ...snapshot, revision: this.#managedEpoch });
      committed = true;
    } catch {
      // Legacy APIs keep their behavior; managed rendering fails closed on this app.
      this.#managedSnapshot = null;
    } finally {
      this.#managedStaging = false;
      if (!committed) this.#revokeManagedAuthorities();
      for (const listener of [...this.#managedListeners]) {
        try { listener(); } catch { /* Other owners still need invalidation. */ }
      }
    }
  }

  #revokeManagedAuthorities(): void {
    this.#authorityEpoch++;
    for (const revoke of [...this.#authorityRevocations]) {
      this.#authorityRevocations.delete(revoke);
      try { revoke(); } catch { /* Every issued authority must still be revoked. */ }
    }
  }

  /** Issue only through the app's private mount closure; identity is not obtained from a RenderSource. */
  mountAuthority(app: object, canvas: HTMLCanvasElement, owner: object): Prd07MountAuthority | null {
    const bridge = this.#ownedBridge;
    if (this.#disposed || !this.#managedSnapshot || this.#app !== app || this.#runtimeOwner !== owner || this.#ownedCanvas !== canvas) return null;
    const overlay = ownedVfxBridgeOverlay(bridge, this, canvas);
    if (!overlay) return null;
    const epoch = this.#authorityEpoch;
    const isLive = (): boolean => !this.#disposed && this.#app === app && this.#runtimeOwner === owner &&
      this.#ownedCanvas === canvas && this.#ownedBridge === bridge && this.#authorityEpoch === epoch &&
      ownedVfxBridgeOverlay(bridge, this, canvas) === overlay;
    const onRevoke = (listener: () => void): (() => void) => {
      if (!isLive()) { listener(); return () => {}; }
      let active = true;
      let offBridge: () => void = () => {};
      const revoke = (): void => {
        if (!active) return;
        active = false;
        this.#authorityRevocations.delete(revoke);
        offBridge();
        listener();
      };
      this.#authorityRevocations.add(revoke);
      offBridge = onOwnedVfxBridgeDetach(bridge, this, canvas, revoke);
      return () => { if (active) { active = false; this.#authorityRevocations.delete(revoke); offBridge(); } };
    };
    return Object.freeze({
      owner, canvas, overlay, isLive,
      capture: () => isLive() ? this.#managedSnapshot : null,
      isCurrent: (snapshot: AtmosphereRenderSnapshot) => isLive() && snapshot === this.#managedSnapshot,
      onChange: (listener: () => void) => {
        if (!isLive()) return () => {};
        this.#managedListeners.add(listener);
        const offRevoke = onRevoke(() => { this.#managedListeners.delete(listener); });
        return () => { this.#managedListeners.delete(listener); offRevoke(); };
      },
      onRevoke,
      noteCamera: (x: number, y: number, z: number, fx: number, fy: number, fz: number) => {
        if (!isLive()) throw new Error("PRD07_APP_AUTHORITY_REVOKED");
        if (![x, y, z, fx, fy, fz].every(Number.isFinite)) throw new Error("PRD07_CAMERA_INVALID");
        noteAtmosphereCamera.call(this.#atmosphere, [x, y, z], [fx, fy, fz]);
      }
    });
  }

  /** P6-T4 — force the half-res particle path on/off regardless of budget. */
  setParticleLowRes(on: boolean): void {
    this.lastHook?.setLowResEnabled?.(on);
  }

  /** The sky spec the current scene's sky node put on LiveAtmosphere (null: the scene has none). */
  private sceneSky: object | null = null;

  #setSceneSky(spec: object, captureEnvironment: boolean): void {
    this.#sceneSkyWrites++;
    this.#atmosphere.setSky(spec as Parameters<LiveAtmosphere["setSky"]>[0], { captureEnvironment });
  }

  #clearSceneSky(): void {
    this.#sceneSkyWrites++;
    this.#atmosphere.clearSky();
  }

  /** P3-T4 — sky nodes land on LiveAtmosphere (consumed by prd07.sky flag-on). */
  private rebuildSkyFromScene(): void {
    let found: object | null = null;
    // Grouped-effects walk: sky nodes inside visible groups count too.
    this.walkNodes((node, visible) => {
      if (!visible || (node as { kind?: string }).kind !== "sky") return;
      const spec = (node as { spec?: unknown }).spec;
      if (spec && typeof spec === "object") {
        found = spec;
        this.#setSceneSky(spec, (node as { captureEnvironment?: boolean }).captureEnvironment !== false);
      }
    });
    // A sky that came from the previous scene's sky node leaves with it (setScene to a scene without one); a sky set
    // at runtime through app.atmosphere.setSky stays. Before this the old sky kept drawing over the next scene.
    if (found === null && this.sceneSky !== null && this.#atmosphere.state().sky === this.sceneSky) this.#clearSceneSky();
    this.sceneSky = found;
    this.applyLegacySkyVisibility();
  }

  /**
   * §6.5 — `sky.dayNight` legacy primitives are runtime-tagged
   * `prd07.legacySky.<n>`. With `A3D_QR_VFX_SKY` on they hide through their
   * runtime handles; flag-off the setter is never called and the frame is
   * unchanged.
   */
  private applyLegacySkyVisibility(): void {
    if (!this.skyFlagOn || !this.#app.nodes) return;
    this.hideTaggedLegacyNodes("prd07.legacySky.");
  }

  /** Bound by the C-38 extension factory with the app's resolved flag state. */
  setSkyFlagOn(on: boolean): void {
    this.skyFlagOn = on;
    this.applyLegacySkyVisibility();
  }

  /**
   * §8.6/P5-T4 — `weather.precipitation`/`weather.wetGround` legacy primitives
   * are runtime-tagged `prd07.legacyWeather.<n>`; under A3D_QR_VFX they hide
   * through their runtime handles. Flag-off the setter is never called and
   * the frame is bit-identical.
   */
  private applyLegacyWeatherVisibility(): void {
    if (!this.weatherFlagOn || !this.#app.nodes) return;
    this.hideTaggedLegacyNodes("prd07.legacyWeather.");
  }

  /** Bound by the C-38 extension factory with the app's resolved flag state. */
  setWeatherFlagOn(on: boolean): void {
    this.weatherFlagOn = on;
    this.applyLegacyWeatherVisibility();
  }

  /**
   * §6.9/P6-T1 — decal primitives are runtime-tagged `prd07.legacyDecal.<n>`.
   * Under A3D_QR_VFX_DECALS the tag hides them through their runtime handles
   * and DecalBatch draws them instead; flag-off the setter is never called
   * and the forward decal path is byte-identical to today.
   */
  private applyLegacyDecalVisibility(): void {
    if (!this.decalFlagOn || !this.#app.nodes) return;
    this.hideTaggedLegacyNodes("prd07.legacyDecal.");
  }

  /** Bound by the C-38 extension factory with the app's resolved flag state. */
  setDecalFlagOn(on: boolean): void {
    this.decalFlagOn = on;
    this.applyLegacyDecalVisibility();
    // P6-T3 — surface trails move to the decal pass under the flag; the ribbon
    // pass keeps only the camera-oriented group (no double draw).
    this.ribbons.enabledOrientations = on ? ["camera"] : ["camera", "surface"];
  }

  /** Scene and registry topology the last rebuild was computed from. */
  private lastSceneNodes: readonly EffectNodeLike[] | null = null;
  private lastSceneVersion = -1;
  private lastRegistryVersion = -1;
  private sceneWalkNodes: readonly EffectNodeLike[] | null = null;

  private sceneSignature(): { nodes: readonly EffectNodeLike[]; version: number; registryVersion: number } {
    const s = this.#app.scene as { nodes: readonly EffectNodeLike[]; version?: number };
    return { nodes: s.nodes, version: s.version ?? -1, registryVersion: this.#app.nodes?.version ?? -1 };
  }

  /**
   * Hide every runtime-tagged legacy primitive with `prefix`, including ones
   * nested in groups (grouped-effects walk). Hidden ancestors already hide
   * their subtree, so only visible branches are visited.
   */
  private hideTaggedLegacyNodes(prefix: string): void {
    const nodes = this.#app.nodes;
    if (!nodes) return;
    this.walkNodes((node, visible) => {
      if (!visible) return;
      const runtimeId = (node as { runtime?: { id?: string } }).runtime?.id;
      if (typeof runtimeId === "string" && runtimeId.startsWith(prefix)) nodes.get(runtimeId)?.setVisible?.(false);
    });
  }

  /** Recursive scene walk — group children descend only under a visible ancestor. */
  private walkNodes(
    visit: (node: EffectNodeLike, visible: boolean) => void,
    nodes: readonly EffectNodeLike[] = this.sceneWalkNodes ?? this.#app.scene.nodes,
    parentVisible = true
  ): void {
    for (const node of nodes) {
      const visible = parentVisible && node.visible !== false;
      visit(node, visible);
      if (node.children) this.walkNodes(visit, node.children, visible);
    }
  }

  /** The registry tracks live reparenting; otherwise compose the authored path. */
  private weatherWorld(path: readonly EffectNodeLike[]): { readonly matrix: Float32Array; readonly visible: boolean } {
    const node = path[path.length - 1];
    const registry = this.#app.nodes;
    registry?.assertWeatherNodeTransform?.(node);
    const live = registry?.atmosphereNodeState?.(node);
    if (!live || !registry?.assertWeatherNodeTransform) {
      for (const part of path) assertWeatherTransformFields(part);
    }
    if (live) {
      if (!live.worldMatrix) throw new RangeError("WEATHER_TRANSFORM_UNSUPPORTED: runtime weather requires its world matrix.");
      return { matrix: rigidWeatherMatrix(live.worldMatrix), visible: live.visible };
    }
    const matrix = identityMat4Into(new Float32Array(16));
    for (const part of path) {
      const local = localMatrixOf(part, new Float32Array(16));
      multiplyMat4Into(matrix, matrix, local);
    }
    return { matrix: rigidWeatherMatrix(matrix), visible: path.every((part) => part.visible !== false) };
  }

  /** Validate every active weather path before a scene rebuild changes any effect state. */
  private weatherPaths(nodes: readonly EffectNodeLike[]): { readonly paths: Map<EffectNodeLike, readonly EffectNodeLike[]>; readonly hasWeather: boolean } {
    const paths = new Map<EffectNodeLike, readonly EffectNodeLike[]>();
    let hasWeather = false;
    const visit = (children: readonly EffectNodeLike[], parents: readonly EffectNodeLike[], parentVisible: boolean): void => {
      for (const node of children) {
        const visible = parentVisible && node.visible !== false;
        const path = [...parents, node];
        if (node.kind === "effect" && (node.effect === "rain" || node.effect === "snow")) {
          hasWeather = true;
          // A live node may have moved to a different parent since the scene
          // snapshot was authored, so visibility must follow the live chain.
          const live = this.#app.nodes?.atmosphereNodeState?.(node);
          if (live?.visible ?? visible) {
            this.weatherWorld(path);
            paths.set(node, path);
          }
        }
        if (node.children) visit(node.children, path, visible);
      }
    };
    visit(nodes, [], true);
    return { paths, hasWeather };
  }

  private rebuildFromScene(): void {
    try {
      const nextSceneEffectIds = new Set<string>();
      const nextSceneEmitterNodes = new Map<string, EffectNodeLike>();
      const nextSceneMeshNodes = new Map<string, EffectNodeLike>();
      const sig = this.sceneSignature();
      const walkNodes = this.#app.nodes?.sceneWithRuntimeAdditions?.()?.nodes ?? sig.nodes;
      const { paths: weatherPaths, hasWeather } = this.weatherPaths(walkNodes);
      this.#atmosphere.batchRenderUpdates(() => {
        const registryOnly = sig.nodes === this.lastSceneNodes && sig.version === this.lastSceneVersion &&
          sig.registryVersion !== this.lastRegistryVersion;
        this.lastSceneNodes = sig.nodes;
        this.lastSceneVersion = sig.version;
        this.lastRegistryVersion = sig.registryVersion;
        // Compiled subtree additions/removals live in the registry rather
        // than app.scene. Cache its effective topology until its version
        // changes, since it constructs a fresh node array on each read.
        this.sceneWalkNodes = walkNodes;
        this.rebuildSkyFromScene();
        this.applyLegacyDecalVisibility();
        const fogNodes: EffectNodeLike[] = [];
        const fogVolumes: EffectNodeLike[] = [];
        const postPasses = new Set<AuraCustomPostPass>();
        const postDrivers = new Map<string, AuraPostDriver>();
        this.walkNodes((node, visible) => {
          if (visible) this.collectNodePostPasses(node, postPasses, postDrivers);
          if (node.kind !== "effect") return;
          const isWeather = node.effect === "rain" || node.effect === "snow";
          if (isWeather ? !weatherPaths.has(node) : !visible) return;
          const placed = this.placeAttached(node);
          const runtimeId = (node as { runtime?: { id?: string } }).runtime?.id;
          // Builders commonly share a default display name. Registry ids are
          // the stable identity for distinct runtime-added nodes.
          const lowered = lowerEffectNode(placed.id !== undefined || typeof runtimeId !== "string" ? placed : { ...placed, id: runtimeId });
          nextSceneEffectIds.add(lowered.nodeId);
          this.diagnostics.track({
            nodeId: lowered.nodeId,
            effect: lowered.effect,
            consumer: lowered.consumer,
            live: lowered.type === "volume" ? lowered.count : 0,
            sim: lowered.sim,
            softDepth: lowered.type === "emitter" || lowered.type === "volume" ? lowered.batch.softDepth : false
          });
          if (lowered.type === "other" && lowered.diagnostic) {
            this.noteOnce(lowered.diagnostic.code, lowered.nodeId, lowered.diagnostic.message);
          }
          if (lowered.effect === "pixel-vfx" && lowered.type === "emitter" && !lowered.sprite) {
            this.noteOnce("EFFECT_PIXEL_VFX_SHEET_MISSING", lowered.nodeId, `pixel-vfx node "${lowered.nodeId}" carries no baked sheet (a cloned or serialised node); it draws the procedural fireball flipbook instead`);
          }
          if (lowered.type === "compute") {
            this.attachCompute(node, placed, lowered);
          } else if (lowered.type === "emitter") {
            if (!registryOnly || this.sceneEmitterNodes.get(lowered.nodeId) !== node ||
                !this.emitters.has(lowered.nodeId) || this.transients.has(lowered.nodeId)) this.attachEmitter(lowered);
            nextSceneEmitterNodes.set(lowered.nodeId, node);
            this.trackAttachment(lowered.nodeId, node);
          } else if (lowered.type === "volume") {
            this.attachVolume(lowered, weatherPaths.get(node) ?? [node]);
          } else if (lowered.consumer === "mesh-pass") {
            if (!registryOnly || this.sceneMeshNodes.get(lowered.nodeId) !== node || !this.meshBatches.has(lowered.nodeId)) {
              this.attachNonEmitter(node, lowered);
            }
            nextSceneMeshNodes.set(lowered.nodeId, node);
          } else {
            this.attachNonEmitter(node, lowered);
          }
          if (lowered.consumer === "scene-fog") {
            (lowered.effect === "fogVolume" ? fogVolumes : fogNodes).push(node);
          }
        });
        this.#atmosphere.trackFogNodes(fogNodes);
        this.#atmosphere.trackFogVolumes(fogVolumes);
        this.syncPostMounts(postPasses, postDrivers);
      });
      for (const id of this.sceneEffectIds) {
        if (nextSceneEffectIds.has(id) || this.transients.has(id) || this.trails.get(id)?.runtime) continue;
        this.removeInstance(id);
      }
      this.sceneEffectIds = nextSceneEffectIds;
      this.sceneHasWeather = hasWeather;
      this.sceneEmitterNodes = nextSceneEmitterNodes;
      this.sceneMeshNodes = nextSceneMeshNodes;
    } catch (error) {
      // A failed rebuild must be retried; its partial scene is never a frame snapshot.
      this.lastSceneNodes = null;
      this.lastSceneVersion = -1;
      this.lastRegistryVersion = -1;
      this.sceneWalkNodes = null;
      throw error;
    }
  }

  /**
   * Attach a lowered non-emitter node to its consumer's lane state:
   * beam-pass kinds become draw specs, ribbon-pass trails join the
   * RibbonBatch ring (preseeded from `path`, live points via trailPush),
   * mesh-pass kinds own a MeshParticleBatch.
   */
  private attachNonEmitter(node: EffectNodeLike, lowered: LoweredEffect): void {
    if (lowered.consumer === "beam-pass") {
      this.beams.set(lowered.nodeId, node);
    } else if (lowered.consumer === "ribbon-pass") {
      const color = effectColor4(node);
      const trail = this.ribbons.upsertTrail({
        id: lowered.nodeId,
        maxPoints: node.maxPoints,
        minVertexDistance: node.minVertexDistance,
        width: node.width,
        color,
        orientation: node.orientation === "surface" ? "surface" : "camera",
        ...(node.surfaceNormal !== undefined ? { surfaceNormal: node.surfaceNormal } : {})
      });
      if (Array.isArray(node.path)) {
        const points = node.path.filter((p): p is readonly number[] => Array.isArray(p) && p.length >= 3);
        const step = points.length > 1 ? 0.02 : 0;
        points.forEach((p, i) => trail.push([p[0] ?? 0, p[1] ?? 0, p[2] ?? 0], i * step));
      }
      // GU47 E-F: a scene trail with a `target` (and no static `path`) follows that runtime node every frame;
      // `life` fades and drops old points (absent: a ring of maxPoints). Follow state survives scene rebuilds.
      const follow = node.target !== undefined && !Array.isArray(node.path)
        ? this.trails.get(lowered.nodeId)?.follow ?? sceneTrailFollow(node, color)
        : undefined;
      this.trails.set(lowered.nodeId, { trail, node, ...(follow ? { follow } : {}) });
    } else if (lowered.consumer === "mesh-pass") {
      this.meshBatches.set(lowered.nodeId, seedMeshBatch(node));
    } else if (lowered.consumer === "decal-pass" && lowered.effect === "gpu-decal") {
      const previous = this.gpuDecals.get(lowered.nodeId);
      this.gpuDecals.set(lowered.nodeId, { node, born: previous && previous.node.userData?.auraGpuDecal === node.userData?.auraGpuDecal ? previous.born : this.time });
    } else if (lowered.consumer === "decal-pass" && lowered.effect === "gpu-decal-pool") {
      const data = node.userData?.auraGpuDecalPool as { readonly handleId?: unknown; readonly autoStep?: unknown } | undefined;
      const state = resolveEffectHandle<GpuDecalPoolState>(data?.handleId);
      if (!state || !state.pool) {
        this.noteOnce("EFFECT_HANDLE_MISSING", lowered.nodeId, `gpu-decal-pool node "${lowered.nodeId}" lost its live decal pool (a cloned or serialised node); it draws nothing`);
      } else {
        const previous = this.gpuDecalPools.get(lowered.nodeId);
        this.gpuDecalPools.set(lowered.nodeId, { state, autoStep: data?.autoStep !== false, capWarned: previous?.capWarned ?? false });
      }
    } else if (lowered.consumer === "uniform-driver") {
      const data = node.userData?.auraAudioReactive as { readonly handleId?: unknown } | undefined;
      const state = resolveEffectHandle<AuraAudioReactiveDriverState>(data?.handleId);
      if (!state) {
        this.noteOnce("EFFECT_HANDLE_MISSING", lowered.nodeId, `audio-reactive node "${lowered.nodeId}" lost its live analyser (a cloned or serialised node); it drives nothing`);
      } else this.audioDrivers.set(lowered.nodeId, state);
    } else if (lowered.consumer === "decal-pass") {
      const previous = this.decalNodes.get(lowered.nodeId);
      this.decalNodes.set(lowered.nodeId, node);
      if (!previous || previous.decal?.lifetime !== node.decal?.lifetime) {
        const lifetime = node.decal?.lifetime;
        if (lifetime !== undefined && Number.isFinite(lifetime)) {
          this.decalExpirations.set(lowered.nodeId, this.time + Math.max(0, lifetime));
        } else this.decalExpirations.delete(lowered.nodeId);
      }
      // Load the image now and draw one more frame when it is there: a permanent decal requests none by itself.
      const url = node.decal?.textureUrl;
      if (url && !this.sprites.texture(url)) void this.sprites.settled().then(() => this.requestFrame());
    }
    // "post"/"scene-fog"/"none" consumers have no lane state (P3/P4).
  }

  /** Raise a diagnostic once per (code, node) pair. */
  private noteOnce(code: string, nodeId: string, message: string, warn = true): void {
    const key = `${code}\u0000${nodeId}`;
    if (this.notedOnce.has(key)) return;
    this.notedOnce.add(key);
    this.diagnostics.note(code, nodeId, message);
    if (warn && typeof console !== "undefined") console.warn(`${code}: ${message}`);
  }

  /** Drop the state of the 6.4 scene-only effect kinds for a node that left the scene. */
  private detachSceneOnlyEffect(nodeId: string): void {
    this.pendingComputes.delete(nodeId);
    const compute = this.computes.get(nodeId);
    if (compute) {
      this.computes.delete(nodeId);
      try { compute.runner.dispose(); } catch { /* the pass drops the batch on the next feed either way */ }
      this.diagnostics.untrack(nodeId);
    }
    if (this.gpuDecals.delete(nodeId)) this.decals.remove(`gpu-decal.${nodeId}`);
    if (this.gpuDecalPools.delete(nodeId)) {
      const prefix = `gpu-decal-pool.${nodeId}.`;
      for (const id of this.decals.ids()) if (id.startsWith(prefix)) this.decals.remove(id);
    }
    this.audioDrivers.delete(nodeId);
  }

  /**
   * `effects.gpuParticles`: create (or keep) the node's compute runner. The emitter origin is the authored
   * `options.origin` plus the node's (attached) position.
   */
  private attachCompute(node: EffectNodeLike, placed: EffectNodeLike, lowered: LoweredComputeEffect): void {
    const offset: readonly [number, number, number] = [placed.position?.[0] ?? 0, placed.position?.[1] ?? 0, placed.position?.[2] ?? 0];
    const existing = this.computes.get(lowered.nodeId);
    const system = resolveEffectHandle<GpuComputeParticleSystem>(lowered.handleId);
    if (!system) {
      this.noteOnce("EFFECT_HANDLE_MISSING", lowered.nodeId, `gpu-compute-particles node "${lowered.nodeId}" lost its live particle system (a cloned or serialised node); it draws nothing`);
      return;
    }
    if (existing && existing.system === system) {
      existing.offset = offset;
      this.applyComputeOrigin(existing);
      return;
    }
    const Runner = gpuParticleRunner();
    if (!Runner) {
      this.pendingComputes.set(lowered.nodeId, lowered);
      loadGpuParticleRunner().then(() => {
        if (this.#disposed || this.pendingComputes.get(lowered.nodeId) !== lowered) return;
        this.attachCompute(node, placed, lowered);
      }, (error: unknown) => this.noteOnce("EFFECT_RUNNER_LOAD_FAILED", lowered.nodeId, `effects.gpuParticles "${lowered.nodeId}" draws nothing: ${error instanceof Error ? error.message : String(error)}`));
      return;
    }
    this.pendingComputes.delete(lowered.nodeId);
    if (existing) existing.runner.dispose();
    const runner = new Runner(system, {
      cpuSlotCap: this.tier === "low" ? 4096 : 8192,
      onNote: (code, message) => this.noteOnce(code, lowered.nodeId, message)
    });
    const binding: ComputeBinding = { lowered, system, runner, baseOrigin: system.config.origin, offset };
    this.computes.set(lowered.nodeId, binding);
    this.trackAttachment(lowered.nodeId, node);
    this.applyComputeOrigin(binding);
  }

  private applyComputeOrigin(binding: ComputeBinding): void {
    const o = binding.baseOrigin;
    binding.system.setOrigin([o[0] + binding.offset[0], o[1] + binding.offset[1], o[2] + binding.offset[2]]);
  }

  /** Lifetime of an `effects.decal(spec)` node in seconds (Infinity: permanent). */
  private gpuDecalTtl(node: EffectNodeLike): number {
    const ttl = (node.userData?.auraGpuDecal as { readonly ttlSeconds?: unknown } | undefined)?.ttlSeconds;
    return typeof ttl === "number" && ttl > 0 ? ttl : Number.POSITIVE_INFINITY;
  }

  /** Device texture for a GPU decal texture key: a live texture handle, else an image URL (null while loading). */
  private gpuDecalTexture(key: string, ref: unknown): Texture | null {
    const live = ref !== undefined ? liveRefTexture(ref) : null;
    if (live) return live;
    if (ref !== undefined && typeof (ref as { kind?: unknown }).kind === "string") return null;
    return key.length > 0 ? this.sprites.texture(key) : null;
  }

  /**
   * `effects.decal(spec)` / `decals.gpuPool().toNode()`: every OBB decal becomes a lit quad on the merged decal
   * pass — `size[0]` × `size[1]` metres across the OBB's right/up axes, 1.2 cm off the surface along its normal,
   * UV u along right and v along up (image top at v = 1, the engine's image upload convention).
   */
  private syncGpuDecals(seen: Set<string>): void {
    const upsertDescriptor = (id: string, d: Pick<GpuDecalDescriptor, "position" | "size" | "basis" | "texture">, opacity: number, ref: unknown): void => {
      const texture = this.gpuDecalTexture(d.texture, ref);
      seen.add(id);
      this.decals.upsert({
        id,
        pageKey: `gpu-decal:${d.texture}`,
        blend: "alpha",
        geometry: obbDecalQuad(d.position, d.basis.right, d.basis.up, d.basis.normal, d.size[0], d.size[1], 0.012),
        color: [1, 1, 1, Math.max(0, Math.min(1, opacity))],
        roughness: 0.6,
        life: Number.POSITIVE_INFINITY,
        ...(texture ? { texture } : {})
      }, this.time);
    };
    for (const [nodeId, entry] of this.gpuDecals) {
      const d = entry.node.userData?.auraGpuDecal as (Pick<GpuDecalDescriptor, "position" | "size" | "basis" | "texture" | "opacity" | "fadeOutSeconds">) | undefined;
      if (!d?.basis || !d.position || !d.size) continue;
      const ttl = this.gpuDecalTtl(entry.node);
      const age = this.time - entry.born;
      if (age >= ttl) continue;
      const fadeOut = typeof d.fadeOutSeconds === "number" ? d.fadeOutSeconds : 0;
      const fade = Number.isFinite(ttl) && fadeOut > 0 ? Math.min(1, Math.max(0, (ttl - age) / fadeOut)) : 1;
      upsertDescriptor(`gpu-decal.${nodeId}`, d, (typeof d.opacity === "number" ? d.opacity : 1) * fade, (entry.node as { texture?: unknown }).texture);
    }
    for (const [nodeId, binding] of this.gpuDecalPools) {
      const entries = binding.state.pool.entries();
      if (entries.length > this.decals.capacity && !binding.capWarned) {
        binding.capWarned = true;
        this.noteOnce("DECAL_POOL_OVER_TIER_CAP", nodeId, `decal pool "${nodeId}" holds ${entries.length} decals; the ${this.tier} tier draws ${this.decals.capacity} (oldest evicted first)`);
      }
      const start = Math.max(0, entries.length - this.decals.capacity);
      for (let i = start; i < entries.length; i += 1) {
        const entry = entries[i]!;
        upsertDescriptor(`gpu-decal-pool.${nodeId}.${entry.id}`, entry.descriptor, entry.effectiveOpacity, binding.state.textures?.get(entry.descriptor.texture));
      }
    }
  }

  /** Collect the builder post passes / post driver a visible node carries (`userData.auraPostPasses` / `auraPostDriver`). */
  private collectNodePostPasses(node: EffectNodeLike, passes: Set<AuraCustomPostPass>, drivers: Map<string, AuraPostDriver>): void {
    const data = node.userData;
    if (!data) return;
    const list = data.auraPostPasses;
    if (Array.isArray(list)) {
      for (const pass of list) {
        if (pass && typeof pass === "object" && typeof (pass as AuraCustomPostPass).name === "string") passes.add(pass as AuraCustomPostPass);
      }
    }
    const driverId = data.auraPostDriver;
    if (typeof driverId === "string") {
      const driver = resolveEffectHandle<AuraPostDriver>(driverId);
      if (driver && typeof driver.update === "function") drivers.set(driverId, driver);
      else this.noteOnce("EFFECT_HANDLE_MISSING", driverId, `post driver "${driverId}" is no longer available (a cloned or serialised node); its pass keeps its last uniforms`);
    }
  }

  /** Mount the passes of nodes now in the scene, release the passes of nodes that left. */
  private syncPostMounts(passes: ReadonlySet<AuraCustomPostPass>, drivers: ReadonlyMap<string, AuraPostDriver>): void {
    for (const [pass, mount] of this.postMounts) {
      if (passes.has(pass)) continue;
      this.postMounts.delete(pass);
      try { mount.release?.(); } catch (error) {
        this.diagnostics.note("EFFECT_POST_PASS_RELEASE_FAILED", pass.name, error instanceof Error ? error.message : String(error));
      }
    }
    for (const pass of passes) if (!this.postMounts.has(pass)) this.postMounts.set(pass, { pass, release: null, failed: false });
    this.postDrivers.clear();
    for (const [id, driver] of drivers) this.postDrivers.set(id, driver);
    this.mountPendingPostPasses();
  }

  /** `app.post` may install after this system; pending passes mount on the first frame it exists. */
  private mountPendingPostPasses(): void {
    if (this.postMounts.size === 0) return;
    const post = this.#app.post;
    for (const mount of this.postMounts.values()) {
      if (mount.release || mount.failed) continue;
      if (!post?.addPostPass) {
        // Normal during app creation (the post extension installs after the effect system); retried every frame.
        this.noteOnce("EFFECT_POST_UNAVAILABLE", mount.pass.name, `post pass "${mount.pass.name}" waits for app.post (not installed yet)`, false);
        continue;
      }
      try {
        mount.release = post.addPostPass(mount.pass);
      } catch (error) {
        mount.failed = true;
        const message = error instanceof Error ? error.message : String(error);
        const duplicate = message.includes("REGISTRY_DUPLICATE");
        this.noteOnce(duplicate ? "EFFECT_POST_PASS_ALREADY_MOUNTED" : "EFFECT_POST_PASS_MOUNT_FAILED", mount.pass.name, duplicate
          ? `post pass "${mount.pass.name}" is already mounted (app.post.addPostPass was called for it too); the node's copy is skipped`
          : `post pass "${mount.pass.name}" failed to mount: ${message}`);
      }
    }
  }

  /** Camera pose for post drivers: the presented camera, else the pose the fog contributor noted. */
  private driverCamera(): AuraPostDriverCamera | null {
    try {
      const pose = this.#app.camera?.presented?.();
      if (pose && pose.position.length >= 3 && pose.target.length >= 3) {
        const p: [number, number, number] = [pose.position[0]!, pose.position[1]!, pose.position[2]!];
        const f = [pose.target[0]! - p[0], pose.target[1]! - p[1], pose.target[2]! - p[2]];
        const len = Math.hypot(f[0]!, f[1]!, f[2]!) || 1;
        return {
          position: p,
          forward: [f[0]! / len, f[1]! / len, f[2]! / len],
          up: [pose.up[0] ?? 0, pose.up[1] ?? 1, pose.up[2] ?? 0],
          fovDeg: pose.fov,
          near: pose.near,
          far: pose.far
        };
      }
    } catch {
      // Fall through to the noted pose.
    }
    const noted = this.#atmosphere.cameraPose();
    return { position: [...noted.position] as [number, number, number], forward: [...noted.forward] as [number, number, number], up: [0, 1, 0], fovDeg: 50, near: 0.1, far: 1000 };
  }

  /**
   * Per-frame drivers of the 6.4 effect nodes: decal pool TTL clocks, compute emitter origins, audio-reactive uniform
   * writes and post-pass uniform drivers.
   */
  private stepNodeDrivers(dt: number): void {
    for (const binding of this.gpuDecalPools.values()) if (binding.autoStep && dt > 0) binding.state.pool.step(dt);
    for (const [id, entry] of this.gpuDecals) {
      if (this.time - entry.born >= this.gpuDecalTtl(entry.node) && this.decals.has(`gpu-decal.${id}`)) this.decals.remove(`gpu-decal.${id}`);
    }
    for (const [id, binding] of this.computes) {
      const attached = this.attachments.get(id);
      if (attached) {
        const at = this.resolveTarget(attached.target);
        if (at) {
          binding.offset = [at[0] + attached.offset[0], at[1] + attached.offset[1], at[2] + attached.offset[2]];
          this.applyComputeOrigin(binding);
        }
      }
      this.diagnostics.track({ nodeId: id, effect: binding.lowered.effect, consumer: "particle-pass", live: binding.runner.liveCount, sim: binding.runner.backend, softDepth: binding.lowered.batch.softDepth });
    }
    for (const [id, state] of this.audioDrivers) this.driveAudio(id, state);
    if (this.postMounts.size > 0) this.mountPendingPostPasses();
    if (this.postDrivers.size > 0) {
      const camera = this.driverCamera();
      const canvas = this.#app.canvas;
      const aspect = canvas && canvas.width > 0 && canvas.height > 0 ? canvas.width / canvas.height : undefined;
      const post = this.#app.post;
      for (const [id, driver] of this.postDrivers) {
        let out: ReturnType<AuraPostDriver["update"]>;
        try {
          out = driver.update({ dt, time: this.time, camera, ...(aspect !== undefined ? { aspect } : {}) });
        } catch (error) {
          this.noteOnce("EFFECT_POST_DRIVER_FAILED", id, `post driver "${id}" threw: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        if (!out || !post?.setPassUniform) continue;
        for (const [passName, uniforms] of Object.entries(out)) {
          for (const [key, value] of Object.entries(uniforms)) {
            try { post.setPassUniform(passName, key, value); } catch (error) {
              this.noteOnce("EFFECT_POST_DRIVER_FAILED", id, `post driver "${id}" wrote an invalid ${passName}.${key}: ${error instanceof Error ? error.message : String(error)}`);
            }
          }
        }
      }
    }
  }

  /** `effects.audioReactive`: analyse this frame and write the audio uniforms into every bound target. */
  private driveAudio(nodeId: string, state: AuraAudioReactiveDriverState): void {
    if (state.source === "analyser") {
      try {
        state.lastFrame = state.analyzer.updateFromAnalyser(this.time);
        state.syncSpectrum();
      } catch (error) {
        this.noteOnce("AUDIO_REACTIVE_ANALYSER_FAILED", nodeId, `audio-reactive node "${nodeId}" could not read its analyser: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const u = state.analyzer.uniformData;
    const bands = [u[0]!, u[1]!, u[2]!, u[3]!] as const;
    const level = [u[4]!, u[5]!, u[6]!, u[7]!] as const;
    if (state.bindings.nodes.length === 0 && state.bindings.passes.length === 0) {
      this.noteOnce("AUDIO_REACTIVE_UNBOUND", nodeId, `audio-reactive node "${nodeId}" has no bound nodes or passes; pass { bind: { nodes, passes } } or call .bind(...) so it drives visuals`);
      return;
    }
    for (const targetId of state.bindings.nodes) {
      const handle = this.#app.nodes?.get(targetId);
      if (!handle || typeof handle.setUniform !== "function") {
        this.noteOnce("AUDIO_REACTIVE_TARGET_INERT", `${nodeId}->${targetId}`, `audio-reactive node "${nodeId}" is bound to "${targetId}", which is not a runtime node with a material.custom`);
        continue;
      }
      let written = 0;
      for (const [name, value] of [["audioBands", bands], ["audioLevel", level], ["audioSpectrum", state.spectrum]] as const) {
        try { handle.setUniform(name, value); written += 1; } catch { /* the material does not declare this uniform */ }
      }
      if (written === 0) {
        this.noteOnce("AUDIO_REACTIVE_TARGET_INERT", `${nodeId}->${targetId}`, `runtime node "${targetId}" declares none of audioBands / audioLevel / audioSpectrum in its material.custom; audio drives nothing there`);
      }
    }
    const post = this.#app.post;
    for (const passName of state.bindings.passes) {
      if (!post?.setPassUniform) {
        this.noteOnce("AUDIO_REACTIVE_TARGET_INERT", `${nodeId}->${passName}`, `audio-reactive node "${nodeId}" is bound to post pass "${passName}" but the app has no post surface`);
        continue;
      }
      try {
        post.setPassUniform(passName, "audioBands", bands);
        post.setPassUniform(passName, "audioLevel", level);
      } catch (error) {
        this.noteOnce("AUDIO_REACTIVE_TARGET_INERT", `${nodeId}->${passName}`, `post pass "${passName}": ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** Per-frame feed: the RibbonBatch the prd07.ribbons contributor draws. */
  ribbonFeed(): RibbonBatch {
    return this.ribbons;
  }

  /** Per-frame feed: beam-family draw specs for the prd07.beams contributor. */
  beamFeed(): BeamDrawSpec[] {
    return [...this.beams.entries()].map(([nodeId, node]) => beamSpec(node, nodeId));
  }

  /** Per-frame feed: mesh batches for the prd07.mesh contributor. */
  meshFeed(): MeshParticleFeed[] {
    return [...this.meshBatches.entries()].map(([nodeId, batch]) => ({ nodeId, batch }));
  }

  /**
   * Per-frame feed: the merged DecalBatch the prd07.decals contributor draws
   * (§6.9). Syncs authored decal nodes (plane quads + projected customs) into
   * the ring each call so live edits propagate; stale ids are removed.
   */
  decalFeed(): DecalBatch {
    this.syncDecals();
    return this.decals;
  }

  private syncDecals(): void {
    const seen = new Set<string>();
    const nodes = (this.sceneWalkNodes ?? this.#app.scene.nodes) as unknown as readonly Record<string, unknown>[];
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (node.kind !== "primitive") continue;
      const decal = node.decal as {
        size?: readonly [number, number];
        baseOpacity?: number;
        fade?: { angleStart?: number; angleEnd?: number; near?: number; far?: number };
        polygonOffset?: { factor: number; units: number };
        normalOffset?: number;
        textureUrl?: string;
      } | undefined;
      if (!decal) continue;
      const runtimeId = (node.runtime as { id?: string } | undefined)?.id;
      const id = runtimeId ?? `decal.${i}`;
      seen.add(id);
      const material = (node.material ?? {}) as { color?: unknown; roughness?: number; blend?: unknown; texture?: { url?: string } };
      const [r, g, b] = typeof material.color === "string" ? hexToLinearRgb(material.color) : [1, 1, 1] as const;
      const geometry = decalNodeGeometry(node, decal);
      if (!geometry) continue;
      this.decals.upsert({
        id,
        pageKey: decal.textureUrl ?? material.texture?.url ?? `flat:${String(material.color ?? "#ffffff")}`,
        blend: material.blend === "multiply" ? "multiply" : "alpha",
        geometry,
        color: [r, g, b, decal.baseOpacity ?? 1],
        roughness: material.roughness ?? 0.5,
        fade: decal.fade,
        polygonOffset: decal.polygonOffset,
        life: Number.POSITIVE_INFINITY
      }, this.time);
    }
    // §6.9/P6-T3 — surface-oriented trails ride the decal pass with polygon
    // offset; per-vertex color/fade baked into stride-16 vertices.
    for (const [nodeId, binding] of this.trails) {
      const trailId = `surface-trail.${nodeId}`;
      if (binding.trail.options.orientation !== "surface") continue;
      const strip = this.ribbons.buildGeometry(binding.trail, [0, 0, 0]); // camera unused for surface
      if (!strip) continue;
      seen.add(trailId);
      this.decals.upsert({
        id: trailId,
        pageKey: "surface-trails",
        blend: "alpha",
        geometry: ribbonStripToDecalGeometry(strip),
        polygonOffset: { factor: -2, units: -2 },
        life: Number.POSITIVE_INFINITY
      }, this.time);
    }
    // Runtime decals spawned via effects.decal — quads at their origin,
    // facing `decal.normal` (default +Z, matching Decals.ts).
    for (const [nodeId, node] of this.decalNodes) {
      const d = node.decal;
      const runtimeId = `runtime-decal.${nodeId}`;
      if (!d) continue;
      const texture = d.textureUrl ? this.sprites.texture(d.textureUrl) : null;
      if (d.textureUrl && !texture) continue; // still loading, or failed (noted): a flat square would show instead
      seen.add(runtimeId);
      const expiresAt = this.decalExpirations.get(nodeId);
      const fadeOut = d.fadeOut ?? 0;
      const fade = expiresAt !== undefined && fadeOut > 0 ? Math.min(1, Math.max(0, (expiresAt - this.time) / fadeOut)) : 1;
      const [r, g, b, a] = decalColor4(d.color);
      const position = node.position ?? [0, 0, 0];
      const size = d.size ?? [1, 1];
      const normal = d.normal ?? [0, 0, 1];
      // The quad lies in local XZ and faces +Y (`decalQuadGeometry`): turn +Y to `normal`.
      const quat = quatFromUnitVectors([0, 1, 0], normal);
      this.decals.upsert({
        id: runtimeId,
        pageKey: d.textureUrl ?? `flat:${typeof d.color === "string" ? d.color : "#ffffff"}`,
        blend: "alpha",
        geometry: decalQuadGeometry(quat, [position[0] ?? 0, position[1] ?? 0, position[2] ?? 0], [size[0], size[1]], d.normalOffset ?? 0.012),
        color: [r, g, b, a * fade * (texture ? d.baseOpacity ?? 1 : 1)],
        ...(texture ? { texture } : {}),
        roughness: 0.5,
        fade: d.fade,
        polygonOffset: d.polygonOffset,
        // The renderer's clock is wall-clock based; this system's lifetime is
        // simulation time. Expire it in frame() instead of mixing the clocks.
        life: Number.POSITIVE_INFINITY
      }, this.time);
    }
    this.syncGpuDecals(seen);
    // Remove slots whose nodes left the scene.
    for (const existing of this.decals.ids()) {
      if (!seen.has(existing)) this.decals.remove(existing);
    }
  }

  /** Append a live trail point (target-follow / scripted motion callers). */
  trailPush(nodeId: string, position: readonly [number, number, number], width?: number, color?: readonly [number, number, number, number]): boolean {
    const binding = this.trails.get(nodeId);
    if (!binding) return false;
    if (binding.follow) {
      this.sampleTrail(binding.follow, position);
      this.requestFrame();
      return true;
    }
    const pushed = binding.trail.push(position, this.time, width, color);
    if (pushed) this.requestFrame();
    return pushed;
  }

  /**
   * GU47 E-F `app.effects.trail`: a camera-facing ribbon on the RibbonBatch that follows `target` (runtime node
   * id, `{ node, socket }` or a node handle; undefined: points come from `trailPush`). Points older than `life`
   * seconds drop off, so the ribbon is as long as the distance the target covered in `life`. The head is
   * opaque and the tail fades; `widthOverSpeed` ramps the width by the target's speed.
   */
  addTrail(
    id: string,
    target: unknown,
    options: { readonly width: number; readonly life: number; readonly color?: unknown; readonly widthOverSpeed?: readonly [number, number]; readonly minVertexDistance?: number; readonly colorTail?: unknown }
  ): string {
    if (this.#disposed) return id;
    const life = Number.isFinite(options.life) && options.life > 0 ? options.life : 0.5;
    const width = Number.isFinite(options.width) && options.width > 0 ? options.width : 0.3;
    // One point per frame at up to 120 Hz over the life, capped per tier.
    const cap = this.tier === "low" ? 120 : 360;
    const maxPoints = Math.max(8, Math.min(cap, Math.ceil(life * 120) + 2));
    const minVertexDistance = options.minVertexDistance !== undefined && options.minVertexDistance >= 0 ? options.minVertexDistance : 0.05;
    const color = effectColor4({ kind: "effect", color: options.color as EffectNodeLike["color"] });
    const trail = this.ribbons.upsertTrail({ id, maxPoints, minVertexDistance, width, color, orientation: "camera" });
    const ramp = options.widthOverSpeed;
    const follow: TrailFollow = {
      target,
      life,
      width,
      color,
      ...(options.colorTail !== undefined ? { colorTail: effectColor4({ kind: "effect", color: options.colorTail as EffectNodeLike["color"] }) } : {}),
      ...(ramp && ramp.length >= 2 && Number.isFinite(ramp[0]) && Number.isFinite(ramp[1]) ? { widthOverSpeed: [ramp[0], ramp[1]] as const } : {}),
      maxPoints,
      minVertexDistance,
      points: [],
      following: true,
      last: null,
      missingNoted: false
    };
    this.trails.set(id, { trail, node: { kind: "effect", effect: "trail", id }, follow, runtime: true });
    if (target !== undefined) {
      const at = this.resolveTarget(target);
      if (at) this.sampleTrail(follow, at);
    }
    this.requestFrame();
    return id;
  }

  /** GU47 E-F: live length (metres along the points) and point count of a trail, or null once it is gone. */
  trailInfo(id: string): { readonly length: number; readonly pointCount: number } | null {
    const binding = this.trails.get(id);
    if (!binding) return null;
    const points = binding.follow ? binding.follow.points.map((p) => p.position) : binding.trail.getPoints().map((p) => p.position);
    let length = 0;
    for (let i = 1; i < points.length; i++) {
      length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]);
    }
    return { length, pointCount: points.length };
  }

  /** GU47 pass 4: shift every live point (and the speed reference) of a trail by `offset` metres. */
  translateTrail(id: string, offset: readonly [number, number, number]): void {
    const follow = this.trails.get(id)?.follow;
    const [dx, dy, dz] = offset;
    if (!follow || !Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz) || (dx === 0 && dy === 0 && dz === 0)) return;
    const shift = (p: readonly [number, number, number]): readonly [number, number, number] => [p[0] + dx, p[1] + dy, p[2] + dz];
    for (const point of follow.points) point.position = shift(point.position);
    if (follow.last) follow.last = { position: shift(follow.last.position), time: follow.last.time };
    this.requestFrame();
  }

  /** GU47 E-F: drop every point of a trail (it restarts from the target's next position). */
  clearTrail(id: string): void {
    const binding = this.trails.get(id);
    if (!binding) return;
    if (binding.follow) {
      binding.follow.points.length = 0;
      binding.follow.last = null;
    }
    binding.trail.clear();
    this.requestFrame();
  }

  /** GU47 E-F: stop following; `immediate` removes the ribbon now, otherwise it fades out over `life`. */
  stopTrail(id: string, immediate = false): void {
    const binding = this.trails.get(id);
    if (!binding) return;
    if (immediate || !binding.follow || !Number.isFinite(binding.follow.life)) {
      binding.trail.clear();
      this.ribbons.removeTrail(id);
      this.trails.delete(id);
      this.requestFrame();
      return;
    }
    binding.follow.following = false;
    this.requestFrame();
  }

  /** Append the target's position when it moved at least `minVertexDistance` since the last point. */
  private sampleTrail(follow: TrailFollow, position: readonly [number, number, number]): void {
    const p: readonly [number, number, number] = [position[0], position[1], position[2]];
    const last = follow.last;
    const elapsed = last ? this.time - last.time : 0;
    const speed = last && elapsed > 1e-6 ? Math.hypot(p[0] - last.position[0], p[1] - last.position[1], p[2] - last.position[2]) / elapsed : 0;
    if (!last || elapsed > 1e-6 || follow.points.length === 0) follow.last = { position: p, time: this.time };
    const head = follow.points[follow.points.length - 1];
    if (!head || Math.hypot(p[0] - head.position[0], p[1] - head.position[1], p[2] - head.position[2]) >= follow.minVertexDistance) {
      follow.points.push({ position: p, time: this.time, speed });
      while (follow.points.length > follow.maxPoints) follow.points.shift();
    }
  }

  /** GU47 E-F: sample every following trail, expire old points and rebuild the ribbon rings (head first). */
  private stepTrails(): void {
    for (const [id, binding] of this.trails) {
      const follow = binding.follow;
      if (!follow) continue;
      if (follow.following && follow.target !== undefined) {
        const at = this.resolveTarget(follow.target);
        if (at) this.sampleTrail(follow, at);
        else if (!follow.missingNoted) {
          follow.missingNoted = true;
          this.diagnostics.note("VFX_ATTACH_TARGET_MISSING", id, "trail target does not resolve to a runtime node; the ribbon stops growing");
        }
      }
      if (Number.isFinite(follow.life)) {
        const cutoff = this.time - follow.life;
        let drop = 0;
        while (drop < follow.points.length && follow.points[drop].time < cutoff) drop++;
        if (drop > 0) follow.points.splice(0, drop);
      }
      if (!follow.following && follow.points.length === 0) {
        binding.trail.clear();
        this.ribbons.removeTrail(id);
        this.trails.delete(id);
        continue;
      }
      binding.trail.clear();
      // Newest first: the batch alpha curve 0.45·(1 − i/maxPoints) then peaks at the target and fades to the tail.
      for (let i = follow.points.length - 1; i >= 0; i--) {
        const point = follow.points[i];
        const fade = Number.isFinite(follow.life) ? Math.max(0, 1 - (this.time - point.time) / follow.life) : 1;
        const c = follow.colorTail ? mixColor4(follow.color, follow.colorTail, 1 - fade) : follow.color;
        binding.trail.push(point.position, point.time, follow.width * trailWidthScale(point.speed, follow.widthOverSpeed), [c[0], c[1], c[2], c[3] * fade]);
      }
    }
  }

  private attachEmitter(lowered: Extract<LoweredEffect, { type: "emitter" }>): EmitterBinding {
    const state = createEmitter(lowered.emitter);
    const binding: EmitterBinding = {
      lowered,
      state,
      scratch: new Float32Array(Math.max(64, lowered.emitter.capacity) * 16)
    };
    this.emitters.set(lowered.nodeId, binding);
    return binding;
  }

  /** §8.2 weather volume: ProceduralVolumeEmitter around the spec + a scratch. */
  private attachVolume(lowered: LoweredVolumeEffect, path: readonly EffectNodeLike[]): VolumeBinding {
    const binding: VolumeBinding = {
      lowered,
      emitter: new ProceduralVolumeEmitter(lowered.volume, lowered.count),
      path,
      scratch: new Float32Array(Math.max(64, lowered.count) * 16)
    };
    this.volumes.set(lowered.nodeId, binding);
    return binding;
  }

  /** App-level switch for runtime-spawned effects (effects.burst/spawn, game effects, impact presets). The URL's `?vfx=on|off` overrides it. */
  setRuntimeEffects(mode: "on" | "off"): void {
    this.runtimeEffectsApp = mode === "off" ? "off" : "on";
    // GU47 E-F (floating dots): "off" drops the runtime particles that are already running too. Before, only new
    // spawns were refused, so a continuous emitter started before the switch kept emitting at its spot for good.
    if (this.runtimeEffects === "off") this.clearRuntimeParticles();
  }

  /** GU47 E-F: remove every runtime-spawned emitter and runtime trail now (scene effects and decals stay). */
  clearRuntimeParticles(): void {
    for (const id of [...this.transients.keys()]) this.removeInstance(id);
    for (const [id, binding] of [...this.trails]) {
      if (binding.runtime) this.stopTrail(id, true);
    }
  }

  /** GU47 E-F: true while a runtime instance still has an emitter (spent one-shots are retired at once). */
  instanceAlive(id: string): boolean {
    return this.emitters.has(id) || this.trails.has(id) || this.decalNodes.has(id);
  }

  /** Drop a spent runtime emitter: its batch leaves the particle pass on the next feed. */
  private retireEmitter(id: string): void {
    this.emitters.delete(id);
    this.transients.delete(id);
    this.attachments.delete(id);
    this.diagnostics.untrack(id);
  }

  get runtimeEffects(): "on" | "off" {
    return this.runtimeEffectsUrl ?? this.runtimeEffectsApp;
  }

  /**
   * GU47 E-F: world position of an attach target: a runtime node id, `{ node, socket }` (the actor's bone
   * socket when it resolves, else the node), or a node handle. Null when nothing resolves.
   */
  resolveTarget(target: unknown): [number, number, number] | null {
    let handle: AttachHandleLike | undefined;
    let socket: string | undefined;
    if (typeof target === "string") {
      handle = this.#app.nodes?.get(target) as AttachHandleLike | undefined;
    } else if (typeof target === "object" && target !== null) {
      const ref = target as { readonly node?: unknown; readonly socket?: unknown };
      if (typeof ref.node === "string") {
        handle = this.#app.nodes?.get(ref.node) as AttachHandleLike | undefined;
        socket = typeof ref.socket === "string" ? ref.socket : undefined;
      } else {
        handle = target as AttachHandleLike;
      }
    }
    if (!handle) return null;
    if (socket !== undefined) {
      const bone = handle.animation?.socket?.(socket);
      if (bone?.valid) {
        const m = bone.worldMatrix(this.socketScratch);
        if (Number.isFinite(m[12]) && Number.isFinite(m[13]) && Number.isFinite(m[14])) return [m[12], m[13], m[14]];
      }
    }
    const p = typeof handle.getWorldPosition === "function" ? handle.getWorldPosition() : handle.position;
    if (!p || p.length < 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) return null;
    return [p[0], p[1], p[2]];
  }

  /** GU47 E-F: an `attachTo` node starts at its target (plus its `position` offset); others pass unchanged. */
  private placeAttached(node: EffectNodeLike): EffectNodeLike {
    if (node.attachTo === undefined) return node;
    const at = this.resolveTarget(node.attachTo);
    if (!at) return node;
    const offset = node.position ?? [0, 0, 0];
    return { ...node, position: [at[0] + offset[0], at[1] + offset[1], at[2] + offset[2]] };
  }

  private trackAttachment(emitterId: string, node: EffectNodeLike): void {
    if (node.attachTo === undefined) {
      this.attachments.delete(emitterId);
      return;
    }
    const offset = node.position ?? [0, 0, 0];
    this.attachments.set(emitterId, { target: node.attachTo, offset: [offset[0], offset[1], offset[2]], missingNoted: false });
  }

  /** GU47 E-F: move every attached emitter's origin to its target before the sim step spawns. */
  private updateAttachments(): void {
    for (const [emitterId, attachment] of this.attachments) {
      const binding = this.emitters.get(emitterId);
      if (!binding) {
        // Compute particle nodes follow their attachment in stepNodeDrivers.
        if (!this.computes.has(emitterId)) this.attachments.delete(emitterId);
        continue;
      }
      const at = this.resolveTarget(attachment.target);
      if (!at) {
        if (!attachment.missingNoted) {
          attachment.missingNoted = true;
          this.diagnostics.note("VFX_ATTACH_TARGET_MISSING", emitterId, "attachTo target does not resolve to a runtime node; the emitter keeps its last position");
        }
        continue;
      }
      const x = at[0] + attachment.offset[0];
      const y = at[1] + attachment.offset[1];
      const z = at[2] + attachment.offset[2];
      const origin = binding.state.desc.origin;
      if (origin[0] !== x || origin[1] !== y || origin[2] !== z) binding.state.desc = { ...binding.state.desc, origin: [x, y, z] };
    }
  }

  /** Add a transient effect-instance emitter (effects.burst/spawn). */
  addInstance(nodeId: string, node: EffectNodeLike): string {
    if (this.#disposed || this.runtimeEffects === "off") return nodeId;
    if (node.effect === "rain" || node.effect === "snow") this.weatherWorld([node]);
    const lowered = lowerEffectNode(this.placeAttached(node));
    this.diagnostics.track({
      nodeId,
      effect: lowered.effect,
      consumer: lowered.consumer,
      live: lowered.type === "volume" ? lowered.count : 0,
      sim: lowered.sim,
      softDepth: lowered.type === "emitter" || lowered.type === "volume" ? lowered.batch.softDepth : false
    });
    if (lowered.type === "compute") {
      this.attachCompute(node, this.placeAttached(node), { ...lowered, nodeId });
    } else if (lowered.type === "emitter") {
      this.attachEmitter({ ...lowered, nodeId });
      this.trackAttachment(nodeId, node);
      this.transients.set(nodeId, { born: this.time, warned: false });
      this.lastTransientAt = this.time;
    } else if (lowered.type === "volume") {
      this.attachVolume({ ...lowered, nodeId }, [node]);
    } else {
      this.attachNonEmitter(node, lowered);
    }
    this.requestFrame();
    return nodeId;
  }

  setInstanceOrigin(nodeId: string, origin: readonly number[]): void {
    const binding = this.emitters.get(nodeId);
    if (binding) {
      // An explicit position wins over `attachTo`: the emitter stops following its node.
      this.attachments.delete(nodeId);
      binding.state.desc = { ...binding.state.desc, origin: [origin[0] ?? 0, origin[1] ?? 0, origin[2] ?? 0] as never };
      this.requestFrame();
      return;
    }
    const decalNode = this.decalNodes.get(nodeId);
    if (decalNode) {
      this.decalNodes.set(nodeId, { ...decalNode, position: [origin[0] ?? 0, origin[1] ?? 0, origin[2] ?? 0] as typeof decalNode.position });
      this.requestFrame();
    }
  }

  removeInstance(nodeId: string): void {
    if (this.#disposed) return;
    this.transients.delete(nodeId);
    this.attachments.delete(nodeId);
    const binding = this.emitters.get(nodeId);
    if (!binding) {
      this.volumes.delete(nodeId);
      this.beams.delete(nodeId);
      this.decalNodes.delete(nodeId);
      this.decalExpirations.delete(nodeId);
      const trail = this.trails.get(nodeId);
      if (trail) { trail.trail.clear(); this.ribbons.removeTrail(nodeId); this.trails.delete(nodeId); }
      this.meshBatches.delete(nodeId);
      this.detachSceneOnlyEffect(nodeId);
      this.requestFrame();
      return;
    }
    binding.state.live = 0;
    this.emitters.delete(nodeId);
    this.diagnostics.untrack(nodeId);
    this.requestFrame();
  }

  /** Sim advance — runs inside app.onFrame, before the renderer submits. */
  private frame(dt: number): void {
    if (this.#disposed) return;
    this.frameInvalidated = false;
    this.time += dt;
    // Grouped/nested scene changes re-attach on the scene's own version/nodes
    // turnover — not on every set/onLoad call.
    const sig = this.sceneSignature();
    if (sig.nodes !== this.lastSceneNodes || sig.version !== this.lastSceneVersion || sig.registryVersion !== this.lastRegistryVersion) {
      this.rebuildFromScene();
    }
    // §6.6 live fog state — advance transitions + refresh runtime-handle
    // visibility before the compiler/packers read the resolved spec.
    this.#atmosphere.tick(dt);
    this.#atmosphere.updateFogVisibility(this.#app);
    // Close the previous rendered frame's draw accounting first. The visible
    // set is the scene's effect nodes that aren't hidden — headless apps have
    // no frustum, so scene-visible == in-frustum here; the contributor's
    // frustum cull narrows it further inside the renderer.
    const visible = new Set<string>();
    this.walkNodes((n, v) => {
      if (v) visible.add(n.id ?? (n as { runtime?: { id?: string } }).runtime?.id ?? n.name ?? "");
    });
    this.diagnostics.endFrame(visible, !this.renderBridged || this.renderSincePrevFrame);
    this.renderSincePrevFrame = false;
    // Fixed-step sim (CpuEmitter §6.3): app.step(t) hands one large dt to
    // onFrame. Integrating it in a single Euler step launched or dropped every
    // particle by v·dt metres — the promote fountains landed below the floor or
    // far above the frame (runs 38196483050 / 38198732843). Substep at ≤1/60 s,
    // capped at 30 s of simulation per frame like createEmitter's prewarm.
    const substeps = dt > 0 ? Math.min(Math.ceil(dt * 60 - 1e-6), 1800) : 0;
    const h = substeps > 0 ? dt / substeps : 0;
    if (this.attachments.size > 0) this.updateAttachments();
    if (this.trails.size > 0) this.stepTrails();
    for (const binding of this.emitters.values()) {
      for (let s = 0; s < substeps; s++) stepEmitter(binding.state, h);
      this.diagnostics.track({
        nodeId: binding.lowered.nodeId,
        effect: binding.lowered.effect,
        consumer: binding.lowered.consumer,
        live: binding.state.live,
        sim: binding.lowered.sim,
        softDepth: binding.lowered.batch.softDepth
      });
    }
    // §8.2 weather volumes are stateless (positions are pure functions of
    // time + camera) — nothing to step; keep the per-frame accounting live.
    for (const binding of this.volumes.values()) {
      this.diagnostics.track({
        nodeId: binding.lowered.nodeId,
        effect: binding.lowered.effect,
        consumer: binding.lowered.consumer,
        live: binding.lowered.count,
        sim: binding.lowered.sim,
        softDepth: binding.lowered.batch.softDepth
      });
    }
    // C-27 budget cap: when total live exceeds the tier's particleBudget,
    // shrink every emitter proportionally and report the refused count as
    // `budget.culled` (PRD-07 §7.4 "pooled per spec"). Stateless weather
    // volumes can't drop live particles — the feed truncates their
    // submitted count by the same scale instead.
    const live = this.liveCount();
    this.volumeScale = 1;
    if (live > this.budgetCap) {
      const scale = this.budgetCap / live;
      this.volumeScale = scale;
      let kept = 0;
      for (const binding of this.emitters.values()) {
        binding.state.live = Math.floor(binding.state.live * scale);
        kept += binding.state.live;
      }
      for (const binding of this.volumes.values()) kept += Math.floor(binding.lowered.count * scale);
      this.culledTotal += live - kept;
    }
    for (const batch of this.meshBatches.values()) batch.step(dt);
    this.stepNodeDrivers(dt);
    this.transientLights.step(dt);
    for (const [id, expiresAt] of this.decalExpirations) {
      if (this.time < expiresAt) continue;
      this.decalExpirations.delete(id);
      this.decalNodes.delete(id);
      this.decals.remove(`runtime-decal.${id}`);
      this.diagnostics.untrack(id);
    }
    this.watchTransients();
    this.diagnostics.setFrameStats(this.emitters.size + this.volumes.size, this.liveCount());
    this.diagnostics.setBudget({ tier: this.tier, cap: this.budgetCap, culled: this.culledTotal });
    this.syncFrameSubscription();
  }

  /**
   * Dev diagnostics for runtime-spawned effects: an emitter that is still emitting 5 s after it was spawned
   * (a continuous emitter nobody stopped) and more than {@link LINGER_PARTICLE_LIMIT} transient particles alive
   * {@link LINGER_SECONDS} s after the last spawn (a burst that outlives its design) are reported once each.
   */
  private watchTransients(): void {
    let live = 0;
    for (const [id, record] of this.transients) {
      const binding = this.emitters.get(id);
      if (!binding) {
        this.transients.delete(id);
        continue;
      }
      // GU47 E-F: a one-shot whose particles are all gone is retired now instead of idling in the system (and in
      // the frame's batch list) until the 96-slot instance pool recycles it.
      if (binding.state.live === 0 && binding.state.desc.emissionRate <= 0) {
        this.retireEmitter(id);
        continue;
      }
      live += binding.state.live;
      const age = this.time - record.born;
      if (!record.warned && age > UNSTOPPED_EMITTER_SECONDS && binding.state.desc.emissionRate > 0 && binding.state.live > 0) {
        record.warned = true;
        this.diagnostics.note("VFX_UNSTOPPED_EMITTER", id, `runtime emitter still emitting ${age.toFixed(1)} s after it was spawned: stop() its handle or fire a one-shot burst`);
      }
    }
    if (live === 0) this.lingerWarned = false;
    else if (!this.lingerWarned && live > LINGER_PARTICLE_LIMIT && this.time - this.lastTransientAt > LINGER_SECONDS) {
      this.lingerWarned = true;
      this.diagnostics.note("VFX_LINGERING_PARTICLES", "", `${live} runtime particles still alive ${LINGER_SECONDS} s after the last effect was spawned`);
    }
  }

  /**
   * §8.3 GPU sim requests — read by the prd07.gpuSims contributor, which owns
   * the RenderDevice and instantiates one ParticleGpuSim per emitter whose
   * `sim` lowered to "gpu". The CPU emitter keeps running as the draw source
   * until the batch pass gains the texture-fetch variant (PARTICLE_SOURCE).
   */
  gpuSimFeed(): readonly { nodeId: string; batchKey: string; emitCount: number; spec: GpuSimSpec }[] {
    const out: { nodeId: string; batchKey: string; emitCount: number; spec: GpuSimSpec }[] = [];
    for (const binding of this.emitters.values()) {
      if (binding.lowered.sim !== "gpu") continue;
      const d = binding.lowered.emitter;
      out.push({
        nodeId: d.nodeId,
        batchKey: d.key,
        emitCount: d.emissionRate / 60,
        spec: {
          capacity: d.capacity,
          lifetimeMax: d.life[1],
          gravity: [0, d.gravity, 0],
          drag: d.drag,
          seed: d.seed,
          emitter: { origin: d.origin, direction: d.direction, spread: d.spread, speed: d.speed }
        }
      });
    }
    return out;
  }

  /**
   * RenderSource feed — invoked by the prd07.particles contributor (collect).
   * Emitters are coalesced into one batch per §6.2.2 material key (blend,
   * atlas, stretch, frameBlend, softDepth): two additive emitters on the same
   * atlas submit a single instanced draw.
   */
  feed(hook: ParticleRenderHook): void {
    // Preflight and stage every weather packet before touching the render hook or
    // any other emitter. This makes a bad live transform fail atomically.
    const volumeCam = this.#atmosphere.cameraPose().position;
    const volumeTransforms = [...this.volumes.values()].map((binding) => ({ binding, ...this.weatherWorld(binding.path) }));
    const volumePackets = new Map<VolumeBinding, { readonly data: Float32Array; readonly live: number }>();
    for (const { binding, matrix, visible } of volumeTransforms) {
      const identity = isIdentityWeatherMatrix(matrix);
      const localCamera = identity ? volumeCam : weatherLocalCamera(matrix, volumeCam);
      const { data } = binding.emitter.instanceData(this.time, localCamera, binding.scratch);
      if (!identity) weatherInstancesToWorld(data, binding.lowered.count, matrix);
      volumePackets.set(binding, { data, live: visible ? Math.max(0, Math.floor(binding.lowered.count * this.volumeScale)) : 0 });
    }
    this.frameBatchMembers.clear();
    const groups = new Map<string, { first: EmitterBinding; parts: { binding: EmitterBinding; live: number }[] }>();
    for (const binding of this.emitters.values()) {
      const live = writeEmitterInstances(binding.state, binding.scratch);
      // Flipbooks keep the frame the emitter wrote (age · frameRate); other sprite emitters get theirs here.
      if (binding.lowered.sprite && !binding.lowered.emitter.flipbook) writeSpriteFrames(binding.state, binding.scratch, live, binding.lowered.sprite);
      this.frameLive.set(binding.lowered.nodeId, live);
      const key = binding.lowered.emitter.key;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { first: binding, parts: [] }));
      group.parts.push({ binding, live });
    }
    const seenKeys = new Set<string>();
    for (const [key, group] of groups) {
      seenKeys.add(key);
      const totalLive = group.parts.reduce((s, p) => s + p.live, 0);
      const flipbook = group.first.lowered.emitter.flipbook;
      const sprite = group.first.lowered.sprite;
      // GU47 E-F: atlas sprites sample their sequence once it has loaded; until then (or after a failed load)
      // the batch draws the analytic soft-dot exactly as before.
      // A flipbook with a `texture` or built-in `sprite` samples that sheet instead of the procedural fireball.
      const spriteTexture = sprite ? this.spriteTexture(sprite) : null;
      const desc: ParticleBatchDescriptor = {
        key,
        capacity: group.parts.reduce((s, p) => s + p.binding.lowered.emitter.capacity, 0),
        source: "cpu",
        atlas: flipbook && !sprite ? flipbookTexture(flipbook) : spriteTexture ?? softDotTexture(),
        ...(flipbook && !sprite ? { atlasGrid: [flipbook.columns ?? 1, flipbook.rows ?? 1] as const, atlasStraightAlpha: true } : {}),
        ...(sprite && spriteTexture
          ? {
            atlasGrid: [sprite.columns, sprite.rows] as const,
            ...(sprite.kind === "texture" && sprite.premultiplied !== true ? { atlasStraightAlpha: true } : {}),
            // `effects.flipbook({ atlas })`: a manifest sequence's rect, or one rect per frame.
            ...(sprite.kind === "texture" && sprite.rect ? { atlasRect: sprite.rect } : {}),
            ...(sprite.kind === "texture" && sprite.frameRects ? { frameRects: sprite.frameRects } : {})
          }
          : {}),
        blend: group.first.lowered.batch.blend,
        shading: group.first.lowered.batch.shading,
        softDepth: group.first.lowered.batch.softDepth,
        ...(group.first.lowered.batch.softDistance !== undefined ? { softDistance: group.first.lowered.batch.softDistance } : {}),
        ...(group.first.lowered.batch.nearFade !== undefined ? { nearFade: group.first.lowered.batch.nearFade } : {}),
        ...(group.first.lowered.batch.maxScreen !== undefined ? { maxScreen: group.first.lowered.batch.maxScreen } : {}),
        stretch: group.first.lowered.batch.stretch,
        frameBlend: group.first.lowered.batch.frameBlend,
        ...(group.first.lowered.batch.lowRes === true ? { lowRes: true } : {}),
        ...(group.first.lowered.batch.atlasFilter ? { atlasFilter: group.first.lowered.batch.atlasFilter } : {})
      };
      this.lastHook = hook;
      let handle = this.batchHandles.get(key) ?? null;
      handle = hook.upsertBatch(desc);
      this.batchHandles.set(key, handle);
      if (totalLive === 0) {
        // Keep the batch alive but empty so a revive doesn't thrash capacity.
        hook.writeInstances(handle, group.first.scratch, 0);
        continue;
      }
      let data: Float32Array;
      if (group.parts.length === 1) {
        const part = group.parts[0];
        data = part.binding.scratch.subarray(0, part.live * 16);
      } else {
        data = this.concatScratch(key, totalLive * 16, group.parts);
      }
      hook.writeInstances(handle, data, totalLive);
      this.frameBatchMembers.set(key, group.parts.filter((p) => p.live > 0).map((p) => p.binding.lowered.nodeId));
    }
    // §8.2 weather volumes — one batch per node (specs are per-node); the
    // camera pose arrives via the prd07.fog contributor's noteCamera hookup.
    for (const binding of this.volumes.values()) {
      const b = binding.lowered.batch;
      const key = `eff.vol.${binding.lowered.nodeId}`;
      seenKeys.add(key);
      const { data, live } = volumePackets.get(binding)!;
      const desc: ParticleBatchDescriptor = {
        key,
        capacity: binding.lowered.count,
        source: "cpu",
        atlas: softDotTexture(),
        blend: b.blend,
        shading: b.shading,
        softDepth: b.softDepth,
        ...(b.softDistance !== undefined ? { softDistance: b.softDistance } : {}),
        ...(b.nearFade !== undefined ? { nearFade: b.nearFade } : {}),
        ...(b.maxScreen !== undefined ? { maxScreen: b.maxScreen } : {}),
        stretch: b.stretch,
        frameBlend: b.frameBlend,
        ...(b.lowRes === true ? { lowRes: true } : {})
      };
      this.lastHook = hook;
      const handle = hook.upsertBatch(desc);
      this.batchHandles.set(key, handle);
      hook.writeInstances(handle, data, live);
      this.frameLive.set(binding.lowered.nodeId, live);
      this.frameBatchMembers.set(key, live > 0 ? [binding.lowered.nodeId] : []);
    }
    // `effects.gpuParticles`: one compute batch per node; the runner simulates (WebGPU compute or WebGL2 transform feedback; CPU only without either)
    // when the particle pass prepares the frame.
    for (const [nodeId, binding] of this.computes) {
      const key = `eff.compute.${nodeId}`;
      seenKeys.add(key);
      const b = binding.lowered.batch;
      const desc: ParticleBatchDescriptor = {
        key,
        capacity: binding.runner.capacity,
        source: "compute",
        compute: binding.runner,
        atlas: softDotTexture(),
        blend: b.blend,
        shading: b.shading,
        softDepth: b.softDepth,
        ...(b.softDistance !== undefined ? { softDistance: b.softDistance } : {}),
        stretch: b.stretch,
        frameBlend: b.frameBlend
      };
      this.lastHook = hook;
      const handle = hook.upsertBatch(desc);
      this.batchHandles.set(key, handle);
      const live = binding.runner.liveCount;
      this.frameLive.set(nodeId, live);
      this.frameBatchMembers.set(key, [nodeId]);
    }
    // Retire batches whose key no emitter fed this frame.
    for (const [key, handle] of this.batchHandles) {
      if (!seenKeys.has(key)) {
        hook.removeBatch(handle);
        this.batchHandles.delete(key);
      }
    }
  }

  /** GU47 E-F: texture for a lowered sprite, or null while it loads (or after it failed). */
  private spriteTexture(sprite: LoweredSprite): Texture | null {
    if (sprite.kind === "builtin") return this.sprites.builtin(sprite.name);
    // 5.7.0: a live handle (texture.data, createFlipbookAtlas().texture) is sampled directly; a disposed one draws the soft-dot.
    if (sprite.ref) return liveRefTexture(sprite.ref);
    return this.sprites.texture(sprite.url);
  }

  /** GU47 E-F: load state of every sprite texture requested so far (`vfx:<name>` / `tex:<url>`). */
  spriteStatus(): Readonly<Record<string, VfxSpriteTextureState>> {
    return this.sprites.status();
  }

  /** GU47 E-F: resolves once every sprite texture requested so far has loaded or failed. */
  spritesSettled(): Promise<void> {
    return this.sprites.settled();
  }

  private concatScratch(key: string, floats: number, parts: { binding: EmitterBinding; live: number }[]): Float32Array {
    let buf = this.groupScratch.get(key);
    if (!buf || buf.length < floats) {
      buf = new Float32Array(Math.max(64, floats));
      this.groupScratch.set(key, buf);
    }
    let off = 0;
    for (const part of parts) {
      if (part.live === 0) continue;
      buf.set(part.binding.scratch.subarray(0, part.live * 16), off);
      off += part.live * 16;
    }
    return buf.subarray(0, floats);
  }

  /** Observed draws — invoked by the contributor after queue collection. */
  afterDraw(diag: ParticlePassDiagnostics): void {
    this.drawFeedQueue = diag;
    // Attribute the frame's draws per emitter: a merged batch's draw counts
    // once for every member node (each node's pixels went through that call),
    // so zero-pixel accounting stays per-node honest.
    for (const nodeIds of this.frameBatchMembers.values()) {
      for (const nodeId of nodeIds) {
        this.diagnostics.trackDraw(nodeId, 1, this.frameLive.get(nodeId) ?? 0);
      }
    }
    for (const error of diag.errors) {
      this.diagnostics.note(error.code, error.nodeId, error.message);
    }
    if (diag.deviceCounters !== undefined) {
      this.diagnostics.noteDeviceReadbacks(diag.deviceCounters.readbacks);
    }
  }

  culled(): number {
    return this.culledTotal;
  }

  /** P2-T7 — transient flash for burst presets (impact/explosion/super-flash). */
  flashLight(flash: TransientLightFlash): boolean {
    if (this.#disposed) return false;
    const accepted = this.transientLights.flash(flash);
    if (accepted) this.requestFrame();
    return accepted;
  }

  /** CollectedLights published to the RenderSource each frame (C-01 collect). */
  collectedLights(): readonly CollectedLight[] {
    return this.transientLights.collect();
  }

  liveCount(): number {
    let total = 0;
    for (const binding of this.emitters.values()) total += binding.state.live;
    for (const binding of this.volumes.values()) total += Math.floor(binding.lowered.count * this.volumeScale);
    return total;
  }

  emitterIds(): readonly string[] {
    return [...this.emitters.keys(), ...this.volumes.keys()];
  }

  /**
   * True when a mounted emitter or weather volume draws soft particles (`batch.softDepth`), i.e. this frame's particle
   * pass samples the opaque-depth copy (`aura.scene.depth.copy`). The renderer reads it before the frame picks its
   * route, so a `-core` frame with no post chain still renders into a target whose depth the copy pass can snapshot
   * instead of degrading the particles to hard ones (`SOFT_DEPTH_PENDING`).
   */
  softDepthRequested(): boolean {
    if (this.#disposed) return false;
    for (const binding of this.emitters.values()) if (binding.lowered.batch.softDepth) return true;
    for (const binding of this.volumes.values()) if (binding.lowered.batch.softDepth && binding.lowered.count > 0) return true;
    return false;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const errors: unknown[] = [];
    const attempt = (cleanup: () => void): void => { try { cleanup(); } catch (error) { errors.push(error); } };
    this.#managedSnapshot = null;
    this.#managedEpoch++;
    // R-02: the `?vfxdebug=1` page hook is removed with the system that published it.
    if (this.#vfxDebugHook && typeof window !== "undefined") {
      const page = window as unknown as Record<string, unknown>;
      if (page["__AURA_VFX_DEBUG__"] === this.#vfxDebugHook) delete page["__AURA_VFX_DEBUG__"];
    }
    this.#vfxDebugHook = null;
    this.#revokeManagedAuthorities();
    for (const listener of [...this.#managedListeners]) attempt(listener);
    this.#managedListeners.clear();
    if (this.#offManagedAtmosphere) attempt(this.#offManagedAtmosphere);
    if (this.#offManagedScene) attempt(this.#offManagedScene);
    this.#offManagedAtmosphere = null;
    this.#offManagedScene = null;
    const offFrame = this.offFrame;
    this.offFrame = null;
    if (offFrame) attempt(offFrame);
    attempt(() => this.#atmosphere.dispose());
    for (const listener of [...this.#disposeListeners]) attempt(listener);
    this.#disposeListeners.clear();
    this.#effectsOwner = null;
    this.#ownedBridge = null;
    this.#ownedCanvas = null;
    this.#runtimeOwner = null;
    // GU47 E-F: the particle pass is shared per device; leaving this system's batches in it kept the last frame's
    // particles drawing (frozen dots) for as long as the device rendered.
    if (this.lastHook) for (const handle of this.batchHandles.values()) attempt(() => this.lastHook!.removeBatch(handle));
    this.batchHandles.clear();
    this.emitters.clear();
    this.volumes.clear();
    this.transients.clear();
    this.sceneEffectIds.clear();
    this.sceneEmitterNodes.clear();
    this.sceneMeshNodes.clear();
    this.decalExpirations.clear();
    this.decalNodes.clear();
    this.sceneWalkNodes = null;
    this.attachments.clear();
    this.trails.clear();
    attempt(() => this.ribbons.clear());
    this.beams.clear();
    this.meshBatches.clear();
    this.decals.clear();
    for (const binding of this.computes.values()) attempt(() => binding.runner.dispose());
    this.computes.clear();
    this.pendingComputes.clear();
    this.gpuDecals.clear();
    this.gpuDecalPools.clear();
    this.audioDrivers.clear();
    for (const mount of this.postMounts.values()) if (mount.release) attempt(mount.release);
    this.postMounts.clear();
    this.postDrivers.clear();
    if (errors.length) throw new AggregateError(errors, "Failed to dispose the app's effect system cleanly.");
  }
}

/**
 * Built-in prototype snapshot for the vfx bridge's provenance check, captured
 * when this module evaluates. It lives here, not in `vfx/bridge.ts`, because the
 * two modules import each other: whichever loads first, the bridge reads this
 * live binding only at call time, after both have evaluated.
 */
export const STOCK_PRODUCTION_EFFECT_SYSTEM_METHODS: PropertyDescriptorMap =
  Object.getOwnPropertyDescriptors(ProductionEffectSystem.prototype);
