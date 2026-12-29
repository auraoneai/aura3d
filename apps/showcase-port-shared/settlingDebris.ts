/**
 * Impact debris that lands: ballistic pieces that bounce, topple onto a flat side, lie there for a few seconds and
 * shrink away. A fixed pool in one instanced draw. It is a visual only: pieces follow simple arcs and never collide
 * with each other or with the game's physics.
 */
import { geometry, instances, type AuraMaterialSpec, type AuraVec3 } from "@aura3d/engine";

export interface DebrisHandle {
  setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array): unknown;
  setVisible(visible: boolean): unknown;
}

export interface SettlingDebrisOptions {
  /** Instances in the node (see `settlingDebrisNode`): the most pieces that can ever be alive. */
  readonly capacity: number;
  /** Most live pieces right now, read at every burst, so a game can follow its quality tier. 0 turns debris off. */
  readonly limit?: () => number;
  /** The mounted node, looked up at every upload so that a rebuilt scene is picked up. */
  readonly resolve: () => DebrisHandle | null | undefined;
  /** Height of the ground, or null where there is none and pieces fall away. */
  readonly groundAt: (x: number, z: number) => number | null;
  /** Solid cells: a piece about to enter one bounces back. */
  readonly blocked?: (x: number, z: number) => boolean;
  /** Pieces below this height are gone. Default -3. */
  readonly lostBelow?: number;
  readonly seed?: number;
  readonly reducedMotion?: () => boolean;
}

export interface DebrisBurst {
  readonly at: AuraVec3;
  readonly count: number;
  /** Main direction; it need not be a unit vector. Default straight up. */
  readonly direction?: AuraVec3;
  readonly speed: readonly [number, number];
  /** 0 throws everything along `direction`, 1 is a wide fan. Default 0.6. */
  readonly spread?: number;
  /** Longest side in metres, smallest and largest. */
  readonly size: readonly [number, number];
  /** Sides relative to the longest: chunky [1, 0.6, 0.8] by default, splinters [1, 0.2, 0.25]. */
  readonly shape?: AuraVec3;
  /** Linear RGB. Pieces vary a little around it. */
  readonly color: AuraVec3;
  /** Seconds a piece stays, counted from the throw. Default 5. */
  readonly seconds?: number;
}

const FREE = 0, FLYING = 1, RESTING = 2;
const FADE_SECONDS = 0.6, MAX_STEP = 1 / 20;
const HIDDEN = 1e-4;

/** Linear RGB of a "#rrggbb" colour, for `DebrisBurst.color`. */
export function linearRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number): number => {
    const v = ((value >> shift) & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [channel(16), channel(8), channel(0)];
}

/** The pool's node: a 12-triangle lump per piece, all in one draw. Give it a white material; bursts bring the colour. */
export function settlingDebrisNode(name: string, capacity: number, material: AuraMaterialSpec, castShadow: boolean) {
  const lump = geometry.convex([[-0.5, -0.4, -0.35], [0.45, -0.5, -0.45], [0.5, -0.4, 0.4], [-0.4, -0.5, 0.5], [-0.35, 0.45, -0.4], [0.35, 0.4, -0.3], [0.4, 0.5, 0.35], [-0.45, 0.35, 0.3]]);
  return instances.custom(lump, {
    name, material, castShadow, receiveShadow: true, frustumCulled: false,
    transforms: Array.from({ length: capacity }, () => ({ scale: HIDDEN })), colors: Array.from({ length: capacity }, () => "#ffffff")
  });
}

export class SettlingDebris {
  /** Downward acceleration in m/s². A game with its own gravity sets it. */
  gravity = 9.81;
  private readonly state: Uint8Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly position: Float32Array;
  private readonly velocity: Float32Array;
  private readonly sides: Float32Array;
  /** Per piece: heading, tumble angle, tumble speed. */
  private readonly turn: Float32Array;
  private readonly matrices: Float32Array;
  private readonly rgba: Float32Array;
  private random: number;
  private cursor = 0;
  private alive = 0;
  /** Set at first, so the first step hides the node: until then it is drawn, and a loading screen can compile its shader. */
  private dirty = true;
  private shown = true;
  private disposed = false;

  constructor(private readonly options: SettlingDebrisOptions) {
    const n = options.capacity;
    this.state = new Uint8Array(n);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n);
    this.position = new Float32Array(n * 3);
    this.velocity = new Float32Array(n * 3);
    this.sides = new Float32Array(n * 3);
    this.turn = new Float32Array(n * 3);
    this.matrices = new Float32Array(n * 16);
    this.rgba = new Float32Array(n * 4).fill(1);
    this.random = (options.seed ?? 1) >>> 0;
    for (let i = 0; i < n; i++) this.hide(i);
  }

  get live(): number { return this.alive; }

  /** Pieces still in the air. */
  get flying(): number {
    let count = 0;
    for (const state of this.state) if (state === FLYING) count++;
    return count;
  }

  /** Lowest point of a piece above the ground it is over; a resting piece reads 0. For tests. */
  clearance(index: number): number {
    const p = index * 3;
    return this.position[p + 1]! - this.halfHeight(index) - (this.options.groundAt(this.position[p]!, this.position[p + 2]!) ?? 0);
  }

  /** Throws pieces and returns how many. At the limit the oldest are thrown again. */
  burst(burst: DebrisBurst): number {
    const limit = this.disposed ? 0 : Math.min(this.options.capacity, Math.floor(this.options.limit?.() ?? this.options.capacity));
    if (limit <= 0 || !this.options.resolve()) return 0;
    const calm = this.options.reducedMotion?.() === true;
    const count = Math.min(limit, calm ? Math.ceil(burst.count / 2) : burst.count);
    const [dx, dy, dz] = burst.direction ?? [0, 1, 0], length = Math.hypot(dx, dy, dz) || 1;
    const spread = burst.spread ?? 0.6, shape = burst.shape ?? [1, 0.6, 0.8];
    for (let k = 0; k < count; k++) {
      const i = this.cursor++ % limit, p = i * 3;
      if (this.state[i] === FREE) this.alive++;
      this.state[i] = FLYING;
      this.age[i] = 0;
      this.life[i] = (burst.seconds ?? 5) * this.between(0.8, 1.2);
      const speed = this.between(burst.speed[0], burst.speed[1]) * (calm ? 0.6 : 1), size = this.between(burst.size[0], burst.size[1]);
      const shade = this.between(0.75, 1.2);
      this.position[p] = burst.at[0];
      this.position[p + 1] = burst.at[1];
      this.position[p + 2] = burst.at[2];
      this.velocity[p] = (dx / length + this.between(-1, 1) * spread) * speed;
      this.velocity[p + 1] = (dy / length + this.between(-0.4, 1) * spread) * speed;
      this.velocity[p + 2] = (dz / length + this.between(-1, 1) * spread) * speed;
      for (let a = 0; a < 3; a++) {
        this.sides[p + a] = size * shape[a]! * this.between(0.8, 1.2);
        this.rgba[i * 4 + a] = burst.color[a]! * shade;
      }
      this.turn[p] = this.between(0, Math.PI * 2);
      this.turn[p + 1] = this.between(0, Math.PI * 2);
      this.turn[p + 2] = this.between(-14, 14) * (calm ? 0.4 : 1);
      this.write(i, 1);
    }
    this.dirty = true;
    return count;
  }

  /** Advances the pieces and uploads them if any moved. Free while the pool is empty. */
  step(dt: number): void {
    if (this.alive === 0 && !this.dirty) return;
    const h = Math.min(MAX_STEP, Math.max(0, dt));
    if (h > 0) for (let i = 0; i < this.state.length; i++) if (this.state[i] !== FREE) this.advance(i, h);
    if (!this.dirty) return;
    const node = this.options.resolve();
    if (!node) return;
    this.dirty = false;
    node.setInstanceMatrices(this.matrices, this.options.capacity, this.rgba);
    const show = this.alive > 0;
    if (show !== this.shown) node.setVisible(this.shown = show);
  }

  /** Removes every piece at once: a restart, a new level or another floor. */
  clear(): void {
    if (this.alive === 0) return;
    for (let i = 0; i < this.state.length; i++) if (this.state[i] !== FREE) this.release(i);
    this.step(0);
  }

  /** Empties the pool for good. The node is left alone, because its app may already be gone. */
  dispose(): void {
    this.state.fill(FREE);
    this.alive = 0;
    this.dirty = false;
    this.disposed = true;
  }

  private advance(i: number, h: number): void {
    const p = i * 3, age = this.age[i] = this.age[i]! + h, left = this.life[i]! - age;
    if (left <= 0) { this.release(i); return; }
    const fade = Math.min(1, left / FADE_SECONDS);
    if (this.state[i] === RESTING) {
      if (fade < 1) this.write(i, fade);
      return;
    }
    const { position, velocity, turn } = this;
    velocity[p + 1] = velocity[p + 1]! - this.gravity * h;
    const x = position[p]! + velocity[p]! * h, z = position[p + 2]! + velocity[p + 2]! * h;
    if (this.options.blocked?.(x, z)) {
      velocity[p] = velocity[p]! * -0.3;
      velocity[p + 2] = velocity[p + 2]! * -0.3;
    } else {
      position[p] = x;
      position[p + 2] = z;
    }
    position[p + 1] = position[p + 1]! + velocity[p + 1]! * h;
    turn[p + 1] = turn[p + 1]! + turn[p + 2]! * h;
    if (position[p + 1]! < (this.options.lostBelow ?? -3)) { this.release(i); return; }
    const ground = this.options.groundAt(position[p]!, position[p + 2]!);
    if (ground !== null && position[p + 1]! <= ground + this.halfHeight(i) && velocity[p + 1]! <= 0) this.land(i, h, ground);
    this.write(i, fade);
  }

  /** A bounce loses most of its speed; once slow, the piece rolls onto the nearest flat side and stops. */
  private land(i: number, h: number, ground: number): void {
    const p = i * 3, { velocity, turn } = this, impact = -velocity[p + 1]!;
    const grip = impact > 0.9 ? 0.55 : Math.max(0, 1 - 9 * h);
    velocity[p + 1] = impact > 0.9 ? impact * 0.28 : 0;
    velocity[p] = velocity[p]! * grip;
    velocity[p + 2] = velocity[p + 2]! * grip;
    turn[p + 2] = turn[p + 2]! * grip;
    if (impact <= 0.9) {
      const flat = Math.round(turn[p + 1]! / Math.PI) * Math.PI;
      turn[p + 1] = turn[p + 1]! + (flat - turn[p + 1]!) * Math.min(1, 14 * h);
      if (Math.hypot(velocity[p]!, velocity[p + 2]!) < 0.05 && Math.abs(flat - turn[p + 1]!) < 0.02) this.state[i] = RESTING;
    }
    this.position[p + 1] = ground + this.halfHeight(i);
  }

  private halfHeight(i: number): number {
    const p = i * 3, tumble = this.turn[p + 1]!;
    return (Math.abs(Math.cos(tumble)) * this.sides[p + 1]! + Math.abs(Math.sin(tumble)) * this.sides[p + 2]!) / 2;
  }

  /** Column-major heading (Y) x tumble (X) x size. A fading piece shrinks into the ground. */
  private write(i: number, scale: number): void {
    const p = i * 3, o = i * 16, m = this.matrices, { sides, turn, position } = this;
    const cy = Math.cos(turn[p]!), sy = Math.sin(turn[p]!), cx = Math.cos(turn[p + 1]!), sx = Math.sin(turn[p + 1]!);
    const a = sides[p]! * scale, b = sides[p + 1]! * scale, c = sides[p + 2]! * scale;
    m[o] = cy * a; m[o + 1] = 0; m[o + 2] = -sy * a; m[o + 3] = 0;
    m[o + 4] = sy * sx * b; m[o + 5] = cx * b; m[o + 6] = cy * sx * b; m[o + 7] = 0;
    m[o + 8] = sy * cx * c; m[o + 9] = -sx * c; m[o + 10] = cy * cx * c; m[o + 11] = 0;
    m[o + 12] = position[p]!; m[o + 13] = position[p + 1]! - this.halfHeight(i) * (1 - scale); m[o + 14] = position[p + 2]!; m[o + 15] = 1;
    this.dirty = true;
  }

  private hide(i: number): void {
    const o = i * 16, m = this.matrices;
    m.fill(0, o, o + 12);
    m[o] = m[o + 5] = m[o + 10] = HIDDEN;
    m[o + 15] = 1;
  }

  private release(i: number): void {
    this.state[i] = FREE;
    this.alive--;
    this.hide(i);
    this.dirty = true;
  }

  private between(min: number, max: number): number {
    this.random = (Math.imul(this.random, 1664525) + 1013904223) >>> 0;
    return min + (max - min) * (this.random / 4294967296);
  }
}
