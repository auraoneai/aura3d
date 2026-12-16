/**
 * proceduralStudies.ts — True 3D solid TSL surface nodes adapted from
 * MIT-licensed procedural graphics studies (`gokayfem/glsl-studies`; see
 * THIRD_PARTY_NOTICES.md). Every node builds a compact, GPU-fast Aura3D TSL
 * graph that lowers identically to both WebGPU WGSL and WebGL2 GLSL 300 es,
 * composes freely inside `material.node(...)`, and integrates with Aura3D's
 * real lights, PCSS shadows, IBL, clearcoat, iridescence, and SSR.
 */

import { tsl, type TslNode } from "./tsl/index.js";

function assertFiniteNonNeg(name: string, values: readonly number[]): void {
  if (!values.every((v) => Number.isFinite(v) && v >= 0)) {
    throw new RangeError(`${name} expects finite non-negative numeric parameters`);
  }
}

function assertPositive(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} expects a positive scale`);
  }
}

/** Compact deterministic seed phase in [0, 2π). */
function seedPhase(seed: number): number {
  return (((Math.imul(seed | 0, 0x9e3779b1) >>> 0) / 4294967296) * Math.PI * 2);
}

/** Compact smooth 3D fBm-like interference field (tiny GLSL/WGSL output, no DAG blowup). */
function field3(p: TslNode, phase: number): TslNode {
  const a = p.x.mul(1.73).add(p.y.mul(0.81)).sub(p.z.mul(1.19)).add(phase).sin();
  const b = p.y.mul(2.11).sub(p.z.mul(1.63)).add(p.x.mul(0.77)).add(phase * 1.37).cos();
  const c = p.z.mul(2.47).add(p.x.mul(1.41)).sub(p.y.mul(1.29)).add(phase * 0.71).sin();
  const d = p.x.mul(4.13).add(p.y.mul(3.67)).add(p.z.mul(4.51)).add(phase * 2.13).cos();
  return a.mul(0.34).add(b.mul(0.28)).add(c.mul(0.24)).add(d.mul(0.14));
}

export interface AuraDamascusOptions {
  /** Number of folded steel lamination cycles per unit length (default 9). */
  readonly bands?: number;
  /** Domain-warp distortion simulating hot-forged folds (default 0.65). */
  readonly warp?: number;
  /** Spatial frequency multiplier in local object space (default 1). */
  readonly scale?: number;
  /** Deterministic pattern phase seed (default 0). */
  readonly seed?: number;
  /** Bright nickel-steel (15N20) band color (default "#d4dbe3"). */
  readonly bright?: string;
  /** Acid-etched high-carbon (1095) band color (default "#2e3540"). */
  readonly etched?: string;
}

/**
 * True 3D volumetric forged Damascus steel lamination color node in local
 * object space (`tsl.positionLocal`) — zero UV seams on arbitrary 3D meshes.
 * Adapted from `metals/14_forged_layered_damascus_billet.glsl` (MIT).
 */
export function damascusNode({
  bands = 9,
  warp = 0.65,
  scale = 1,
  seed = 0,
  bright = "#d4dbe3",
  etched = "#2e3540"
}: AuraDamascusOptions = {}): TslNode {
  assertPositive("material.damascusNode", scale);
  assertFiniteNonNeg("material.damascusNode", [bands, warp]);
  const ph = seedPhase(seed);
  const p = tsl.positionLocal.mul(scale);
  const swirl = field3(p.mul(1.8), ph).mul(warp)
    .add(field3(p.mul(3.7), ph + 2.1).mul(warp * 0.42));
  const layerCoord = p.y.mul(0.85).add(p.x.mul(0.45)).add(p.z.mul(0.28)).add(swirl);
  const fold = layerCoord.mul(bands * Math.PI * 2).add(ph).sin().mul(0.5).add(0.5);
  const mask = tsl.smoothstep(0.28, 0.72, fold);
  return tsl.mix(tsl.color(etched), tsl.color(bright), mask);
}

export interface AuraOpalOptions {
  /** Diffraction patch frequency in local space (default 5.5). */
  readonly scale?: number;
  /** Spectral flash brightness multiplier (default 0.9). */
  readonly flash?: number;
  /** Deterministic crystal patch seed (default 0). */
  readonly seed?: number;
  /** Translucent milky opal body color (default "#d8e9f5"). */
  readonly body?: string;
}

/**
 * View-angle-reactive precious opal play-of-color node: crystalline silica
 * diffraction patches flash cyan, emerald, violet, and fire-amber as the view
 * angle changes across the surface. Adapted from `materials/10_opal.glsl` (MIT).
 */
export function opalNode({
  scale = 5.5,
  flash = 0.9,
  seed = 0,
  body = "#d8e9f5"
}: AuraOpalOptions = {}): TslNode {
  assertPositive("material.opalNode", scale);
  assertFiniteNonNeg("material.opalNode", [flash]);
  const ph = seedPhase(seed);
  const p = tsl.positionLocal.mul(scale);
  // Two tilted crystalline cell lattices give irregular polygonal opal flashes without 9-tap Voronoi expansion
  const qA = tsl.vec2(p.x.add(p.z.mul(0.73)).add(ph), p.y.add(p.z.mul(0.41)).sub(ph * 0.5));
  const cellA = qA.floor();
  const fA = qA.fract().sub(0.5);
  const grainA = tsl.float(1).sub(tsl.smoothstep(0.14, 0.52, fA.length()));
  const idA = cellA.x.mul(12.9898).add(cellA.y.mul(78.233)).add(ph).sin().mul(43758.5453).fract();

  const qB = tsl.vec2(p.y.mul(1.31).sub(p.x.mul(0.62)).add(ph * 0.7), p.z.mul(1.19).add(p.x.mul(0.43)));
  const cellB = qB.floor();
  const fB = qB.fract().sub(0.5);
  const grainB = tsl.float(1).sub(tsl.smoothstep(0.16, 0.54, fB.length()));
  const idB = cellB.x.mul(39.346).add(cellB.y.mul(11.135)).add(ph * 1.7).sin().mul(24634.6345).fract();

  const viewDir = tsl.cameraPosition.sub(tsl.positionWorld).normalize();
  const ndotv = tsl.normalWorld.dot(viewDir).abs().clamp(0, 1);
  const phase = idA.mul(0.7).add(idB.mul(0.5)).add(ndotv.mul(1.55)).mul(Math.PI * 2);
  const spectral = tsl.vec3(
    phase.cos().mul(0.5).add(0.5),
    phase.add(2.0943951).cos().mul(0.5).add(0.5),
    phase.add(4.1887902).cos().mul(0.5).add(0.5)
  );
  const fresnel = tsl.float(1).sub(ndotv).pow(2.1);
  const gleam = grainA.mul(0.65).add(grainB.mul(0.5)).mul(fresnel.mul(0.75).add(0.35)).mul(flash).clamp(0, 1);
  return tsl.mix(tsl.color(body), spectral, gleam);
}

export interface AuraPatinaOptions {
  /** Spatial frequency of oxidation & vertical runoff streaks (default 2.4). */
  readonly scale?: number;
  /** Overall verdigris/rust coverage amount in [0, 1] (default 0.55). */
  readonly coverage?: number;
  /** Deterministic oxidation seed (default 0). */
  readonly seed?: number;
  /** Base metal color (default "#9c6239" burnished bronze/copper). */
  readonly metal?: string;
  /** Oxidized verdigris/patina mineral color (default "#4e9d84"). */
  readonly patina?: string;
}

/**
 * 3D slope & runoff-driven copper/bronze verdigris oxidation node: pools chalky
 * mineral patina on upward-facing crevices and vertical rainwater runoff streaks.
 * Adapted from `wear/05_copper_verdigris_runoff.glsl` (MIT).
 */
export function patinaNode({
  scale = 2.4,
  coverage = 0.55,
  seed = 0,
  metal = "#9c6239",
  patina = "#4e9d84"
}: AuraPatinaOptions = {}): TslNode {
  assertPositive("material.patinaNode", scale);
  assertFiniteNonNeg("material.patinaNode", [coverage]);
  const ph = seedPhase(seed);
  const p = tsl.positionLocal.mul(scale);
  const cloud = field3(p, ph).mul(0.5).add(0.5);
  // Vertically stretched streak coordinates for gravity-driven mineral runoff
  const streakCoord = tsl.vec3(p.x.mul(3.1), p.y.mul(0.45), p.z.mul(3.1));
  const streak = field3(streakCoord, ph + 1.9).mul(0.5).add(0.5);
  const upBias = tsl.normalWorld.y.mul(0.34).add(0.18).clamp(0, 0.52);
  const dose = cloud.mul(0.48).add(streak.mul(0.38)).add(upBias);
  const threshold = Math.max(0.08, Math.min(0.95, 1.05 - Math.min(1, coverage) * 0.85));
  const mask = tsl.smoothstep(threshold - 0.14, threshold + 0.14, dose);
  return tsl.mix(tsl.color(metal), tsl.color(patina), mask);
}

export interface AuraRainRipplesOptions {
  /** Drop cell density per world unit (default 2.5). */
  readonly scale?: number;
  /** Ripple expansion speed multiplier (default 1.2). */
  readonly speed?: number;
  /** Wave ring contrast/strength (default 0.85). */
  readonly strength?: number;
  /** Deterministic drop pattern seed (default 0). */
  readonly seed?: number;
}

/**
 * Animated expanding concentric raindrop wave rings in world XZ space (`tsl.time`),
 * returning a scalar ring intensity in [0, 1] suitable for driving roughness,
 * normal perturbation, or water highlight accents on wet ponds and streets.
 * Adapted from `liquids/14_rain_rings_on_a_pond.glsl` (MIT).
 */
export function rainRipplesNode({
  scale = 2.5,
  speed = 1.2,
  strength = 0.85,
  seed = 0
}: AuraRainRipplesOptions = {}): TslNode {
  assertPositive("material.rainRipplesNode", scale);
  assertFiniteNonNeg("material.rainRipplesNode", [speed, strength]);
  const ph = seedPhase(seed);
  const xz = tsl.positionWorld.xz.mul(scale);
  const t = tsl.time.mul(speed);
  const layer = (coord: TslNode, layerOffset: number): TslNode => {
    const cell = coord.floor();
    const id = cell.x.mul(12.9898).add(cell.y.mul(78.233)).add(ph + layerOffset).sin().mul(43758.5453).fract();
    const jitter = tsl.vec2(
      id.mul(6.2831).sin().mul(0.18),
      id.mul(11.73).cos().mul(0.18)
    );
    const local = coord.fract().sub(0.5).sub(jitter);
    const dist = local.length();
    const age = t.add(id).add(layerOffset).fract();
    const radius = age.mul(0.46);
    const band = dist.sub(radius).abs();
    const wave = dist.sub(radius).mul(42).cos().mul(0.5).add(0.5);
    return tsl.float(1).sub(tsl.smoothstep(0.0, 0.12, band))
      .mul(tsl.float(1).sub(age))
      .mul(tsl.smoothstep(0.0, 0.08, age))
      .mul(wave);
  };
  const primary = layer(xz, 0.0);
  const secondary = layer(xz.mul(1.37).add(tsl.vec2(3.7, 6.1)), 0.53).mul(0.75);
  return primary.add(secondary).mul(strength).clamp(0, 1);
}
