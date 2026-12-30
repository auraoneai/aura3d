/**
 * Petals and torn grass at the keeper's feet: every step in the meadow throws up a handful, the wind carries them a little,
 * and they stay in the grass behind her as a trail that fades. One draw, a fixed pool.
 *
 * Presentation only: it is told where a foot lands and never writes the walk; its random numbers are its own. The arcs are
 * ballistic with drag and a flutter, not a cloth or air solver.
 */
import { geometry, instances, material, type AuraApp, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import type { SplashTier } from "../shared/liquid-splash";
import { SEA_LEVEL, lehmer, streamInfo, terrainHeight } from "./terrain";
import { WIND_DIR, gustAt } from "./wind";

export const KICK_ID = "meadow-kick";
export const KICK_BUDGETS: Readonly<Record<SplashTier, { readonly pieces: number; readonly perStep: number; readonly flying: boolean }>> = {
  full: { pieces: 640, perStep: 26, flying: true },
  small: { pieces: 220, perStep: 10, flying: true },
  // Low quality and reduced motion: nothing flies, a few petals just lie where she walked.
  minimal: { pieces: 48, perStep: 2, flying: false }
};
/** Seconds a piece lies in the grass, and how long it takes to go. */
export const LIE_SECONDS = 9;
const FADE_SECONDS = 1.6;
const GRAVITY = 3.4, DRAG = 1.5;

type Rgb = readonly [number, number, number];
/** Linear colours, none near white: small bright things over grass would flicker (WCAG 2.3.1). Mostly rose, some deep rose and gold: more hues look like confetti. */
export const PETALS: readonly Rgb[] = [[0.74, 0.27, 0.36], [0.74, 0.27, 0.36], [0.6, 0.13, 0.25], [0.78, 0.45, 0.09]];
export const GRASS: Rgb = [0.2, 0.33, 0.06];
/** Every fourth piece is a blade of grass. */
const BLADE_EVERY = 4;

const FREE = 0, FLYING = 1, LYING = 2;
const STRIDE = 13; // x y z vx vy vz heading tumble spin size age rest phase

export class MeadowKick {
  readonly matrices: Float32Array;
  readonly rgba: Float32Array;
  readonly state: Uint8Array;
  live = 0;
  /** Multiplies the colour of petals thrown from now on (phoneView.ts). */
  petalShade = 1;
  private readonly p: Float32Array;
  private readonly blade: Uint8Array;
  private next = 0;
  private time = 0;
  private random = lehmer(9241);
  private dirty = true;
  private mounted: unknown;
  private shown = true;

  constructor(readonly tier: SplashTier) {
    const { pieces } = KICK_BUDGETS[tier];
    this.matrices = new Float32Array(pieces * 16);
    this.rgba = new Float32Array(pieces * 4).fill(1);
    this.state = new Uint8Array(pieces);
    this.p = new Float32Array(pieces * STRIDE);
    this.blade = new Uint8Array(pieces);
    for (let i = 0; i < pieces; i++) this.write(i, 0);
  }

  get capacity(): number { return this.state.length; }

  node(): AuraNodeBuilder<AuraSceneNode> {
    return instances.custom(petalSpec(), {
      name: "kicked petals and grass", castShadow: false, receiveShadow: true, frustumCulled: false,
      material: material.pbr({ name: "meadow petals", color: "#ffffff", roughness: 0.8, metalness: 0, doubleSided: true }),
      transforms: Array.from({ length: this.capacity }, () => ({ position: [0, -60, 0] as [number, number, number], scale: 1e-4 })),
      colors: Array.from({ length: this.capacity }, () => "#ffffff")
    }).runtime({ id: KICK_ID, mutable: true }) as unknown as AuraNodeBuilder<AuraSceneNode>;
  }

  /** A foot comes down at (x, z), walking towards `heading`. `force` 1 is a step, 2 a landing. Nothing grows in water. */
  kick(x: number, z: number, heading: number, force = 1): void {
    const { perStep, flying } = KICK_BUDGETS[this.tier], { random, p } = this;
    if (streamInfo(x, z).dist < 1.8 || terrainHeight(x, z) < SEA_LEVEL + 0.3) return;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    for (let k = 0, count = Math.round(perStep * force); k < count; k++) {
      const i = this.next, o = i * STRIDE, blade = i % BLADE_EVERY === BLADE_EVERY - 1;
      this.next = (i + 1) % this.capacity;
      if (this.state[i] === FREE) this.live++;
      const a = random() * Math.PI * 2, from = 0.12 + 0.4 * random(), out = 0.5 + 1.1 * random();
      p[o] = x + Math.cos(a) * from; p[o + 2] = z + Math.sin(a) * from;
      p[o + 1] = terrainHeight(p[o]!, p[o + 2]!) + 0.12;
      p[o + 3] = Math.cos(a) * out + sin * 0.9; p[o + 4] = (2.1 + 2.3 * random()) * Math.sqrt(force); p[o + 5] = Math.sin(a) * out + cos * 0.9;
      p[o + 6] = random() * Math.PI * 2; p[o + 7] = random() * Math.PI * 2; p[o + 8] = (random() - 0.5) * 9;
      p[o + 9] = blade ? 0.3 + 0.14 * random() : 0.19 + 0.09 * random();
      p[o + 10] = 0; p[o + 11] = 0.07 + 0.13 * random(); p[o + 12] = random() * Math.PI * 2;
      this.blade[i] = blade ? 1 : 0;
      this.state[i] = flying ? FLYING : LYING;
      const [r, g, b] = blade ? GRASS : PETALS[Math.floor(random() * PETALS.length)]!, shade = (0.82 + 0.3 * random()) * (blade ? 1 : this.petalShade);
      this.rgba[i * 4] = r * shade; this.rgba[i * 4 + 1] = g * shade; this.rgba[i * 4 + 2] = b * shade;
      if (!flying) this.settle(i);
      this.write(i, 1);
    }
  }

  step(dt: number): void {
    if (this.live === 0 || dt <= 0) return;
    const h = Math.min(0.05, dt), keep = Math.exp(-DRAG * h), { p } = this;
    this.time += h;
    for (let i = 0; i < this.capacity; i++) {
      const state = this.state[i], o = i * STRIDE;
      if (state === FREE) continue;
      const age = p[o + 10] = p[o + 10]! + h;
      if (state === LYING) {
        const left = LIE_SECONDS - age;
        if (left <= 0) { this.state[i] = FREE; this.live--; this.write(i, 0); }
        else if (left < FADE_SECONDS) this.write(i, left / FADE_SECONDS);
        continue;
      }
      const wind = 0.55 * gustAt(p[o]!, p[o + 2]!, this.time), sway = Math.sin(age * 5 + p[o + 12]!) * 0.5;
      p[o + 3] = WIND_DIR[0] * wind + (p[o + 3]! - WIND_DIR[0] * wind) * keep;
      p[o + 5] = WIND_DIR[1] * wind + (p[o + 5]! - WIND_DIR[1] * wind) * keep;
      p[o + 4] = (p[o + 4]! - GRAVITY * h) * keep;
      p[o] = p[o]! + (p[o + 3]! + sway) * h; p[o + 1] = p[o + 1]! + p[o + 4]! * h; p[o + 2] = p[o + 2]! + (p[o + 5]! - sway * 0.6) * h;
      p[o + 7] = p[o + 7]! + p[o + 8]! * h;
      if (p[o + 4]! < 0 && p[o + 1]! <= terrainHeight(p[o]!, p[o + 2]!) + p[o + 11]!) this.settle(i);
      this.write(i, 1);
    }
  }

  /** Caught in the grass a little above the ground, nearly flat. */
  private settle(i: number): void {
    const { p } = this, o = i * STRIDE;
    this.state[i] = LYING;
    p[o + 1] = terrainHeight(p[o]!, p[o + 2]!) + p[o + 11]!;
    p[o + 7] = Math.round(p[o + 7]! / Math.PI) * Math.PI + Math.sin(p[o + 12]!) * 0.35;
    p[o + 10] = 0;
  }

  /** Column-major heading (Y) x tumble (X) x size; a blade is long and narrow. */
  private write(i: number, scale: number): void {
    const { p, matrices: m } = this, o = i * STRIDE, q = i * 16, size = Math.max(1e-4, p[o + 9]! * scale), wide = this.blade[i] ? size * 0.22 : size;
    const cy = Math.cos(p[o + 6]!), sy = Math.sin(p[o + 6]!), cx = Math.cos(p[o + 7]!), sx = Math.sin(p[o + 7]!);
    m[q] = cy * wide; m[q + 1] = 0; m[q + 2] = -sy * wide; m[q + 3] = 0;
    m[q + 4] = sy * sx * size; m[q + 5] = cx * size; m[q + 6] = cy * sx * size; m[q + 7] = 0;
    m[q + 8] = sy * cx * size; m[q + 9] = -sx * size; m[q + 10] = cy * cx * size; m[q + 11] = 0;
    m[q + 12] = p[o]!; m[q + 13] = scale > 0 ? p[o + 1]! : -60; m[q + 14] = p[o + 2]!; m[q + 15] = 1;
    this.dirty = true;
  }

  /** Once per drawn frame. An idle meadow uploads nothing and draws nothing. */
  frame(nodes: Pick<AuraApp["nodes"], "get">, dt: number): void {
    this.step(dt);
    const node = nodes.get(KICK_ID);
    if (!node) return;
    // A remounted scene brings a new, visible node; its first frame compiles the shader behind the loading screen.
    if (node !== this.mounted) { this.mounted = node; this.shown = true; this.dirty = true; }
    else if (this.shown !== this.live > 0) node.setVisible(this.shown = this.live > 0);
    if (!this.dirty) return;
    this.dirty = false;
    node.setInstanceMatrices(this.matrices, this.capacity, this.rgba);
  }

  reset(): void {
    this.state.fill(FREE);
    this.live = this.next = this.time = 0;
    this.random = lehmer(9241);
    for (let i = 0; i < this.capacity; i++) this.write(i, 0);
  }
}

/** One cupped petal, a unit long along z: six triangles from its spine to the raised rim. */
function petalSpec() {
  const rim = [[0, -0.5], [0.3, -0.18], [0.36, 0.2], [0, 0.46], [-0.36, 0.2], [-0.3, -0.18]] as const;
  const positions = [0, 0, 0], indices: number[] = [];
  for (const [x, z] of rim) positions.push(x, 0.1 + Math.abs(x) * 0.3, z);
  for (let i = 0; i < rim.length; i++) indices.push(0, 1 + ((i + 1) % rim.length), 1 + i);
  const base = geometry.define({ positions, indices });
  return geometry.define({ positions, indices, normals: geometry.computeNormals(base) });
}
