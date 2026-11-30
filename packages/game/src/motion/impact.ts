export type ImpactVec3 = [number, number, number];

/**
 * A static box obstacle for {@link createImpactWorld}: centre and half-extents in world metres, optionally rotated
 * about Y. `restitution` and `friction` override the world defaults for this collider; `tag` is copied onto each
 * `Impact` so a handler can tell a wall from a gate.
 */
export interface ImpactBoxCollider {
  readonly kind: "box";
  /** Unique within the world. Adding a collider with an id already in use replaces the earlier one. */
  readonly id: string;
  readonly center: readonly [number, number, number];
  readonly half: readonly [number, number, number];
  /** Rotation about Y in radians. */
  readonly yaw?: number;
  readonly tag?: string;
  readonly restitution?: number;
  readonly friction?: number;
}

/**
 * A static sphere obstacle for {@link createImpactWorld}: centre and radius in world metres. `restitution` and
 * `friction` override the world defaults; `tag` is copied onto each `Impact`.
 */
export interface ImpactSphereCollider {
  readonly kind: "sphere";
  readonly id: string;
  readonly center: readonly [number, number, number];
  readonly radius: number;
  readonly tag?: string;
  readonly restitution?: number;
  readonly friction?: number;
}

/** Any static obstacle an {@link ImpactWorld} tests against. Discriminate on `kind`. */
export type ImpactCollider = ImpactBoxCollider | ImpactSphereCollider;

/**
 * The moving sphere stepped through an {@link ImpactWorld}. `step` writes `position` (metres) and `velocity`
 * (metres per second) in place; `radius` is in metres. The body is yours: the world keeps no reference to it.
 */
export interface ImpactBody {
  position: ImpactVec3;
  velocity: ImpactVec3;
  radius: number;
}

/** One new contact between the body and a collider, reported by `ImpactWorld.step` and `onImpact`. */
export interface Impact {
  readonly colliderId: string;
  readonly tag: string | undefined;
  /** World position of the contact, on the surface of the body. */
  readonly point: ImpactVec3;
  /** Unit normal pointing out of the collider, towards the body. */
  readonly normal: ImpactVec3;
  /** Approach speed along the normal before the response, m/s. */
  readonly speed: number;
  /** Change in normal speed caused by the bounce: `speed * (1 + restitution)`, in m/s (the body has no mass). */
  readonly impulse: number;
}

/** Options for {@link createImpactWorld}. */
export interface ImpactWorldOptions {
  /** The static obstacles to start with. More can be added and removed later with `add` and `remove`. */
  readonly colliders: readonly ImpactCollider[];
  /** Bounciness for colliders that do not set their own: 0 stops dead, 1 keeps all normal speed. Default 0.2. */
  readonly restitution?: number;
  /** Fraction of tangential speed removed at each contact for colliders that do not set their own. Default 0.1. */
  readonly friction?: number;
  /** Contacts slower than this resolve but do not emit an event (resting contact). Default 0.5 m/s. */
  readonly eventMinSpeed?: number;
  /** Called synchronously inside `step` for every impact it returns. */
  readonly onImpact?: (impact: Impact) => void;
}

/** A set of static colliders that a moving sphere is swept against. Made by {@link createImpactWorld}. */
export interface ImpactWorld {
  /**
   * Move `body` by its velocity over `dt` seconds, stopping and bouncing at up to four contacts. Mutates the body
   * and returns the new impacts this step (empty when it only slid or touched nothing). Gravity is not applied.
   */
  step(body: ImpactBody, dt: number): Impact[];
  /** Add a collider, or replace the one with the same id. */
  add(collider: ImpactCollider): void;
  /** Remove a collider by id. An unknown id is ignored. */
  remove(id: string): void;
  /** Forget which colliders the body is touching, so the next contact reports an impact again. Colliders stay. */
  reset(): void;
}

interface Hit {
  readonly t: number;
  readonly normal: ImpactVec3;
  readonly collider: ImpactCollider;
}

const EPS = 1e-9;

function rotY(v: readonly [number, number, number], yaw: number): ImpactVec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
}

function sweepBox(p: ImpactVec3, d: ImpactVec3, radius: number, box: ImpactBoxCollider): Hit | undefined {
  const yaw = box.yaw ?? 0;
  const rel: ImpactVec3 = [p[0] - box.center[0], p[1] - box.center[1], p[2] - box.center[2]];
  const lp = rotY(rel, -yaw);
  const ld = rotY(d, -yaw);
  const h: ImpactVec3 = [box.half[0] + radius, box.half[1] + radius, box.half[2] + radius];
  const inside = Math.abs(lp[0]) < h[0] && Math.abs(lp[1]) < h[1] && Math.abs(lp[2]) < h[2];
  if (inside) {
    let axis = 0;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 3; i += 1) {
      const pen = h[i]! - Math.abs(lp[i]!);
      if (pen < best) {
        best = pen;
        axis = i;
      }
    }
    const n: ImpactVec3 = [0, 0, 0];
    n[axis] = lp[axis]! >= 0 ? 1 : -1;
    return { t: 0, normal: rotY(n, yaw), collider: box };
  }
  let tmin = 0;
  let tmax = 1;
  let axisHit = -1;
  let sign = 1;
  for (let i = 0; i < 3; i += 1) {
    const o = lp[i]!;
    const dir = ld[i]!;
    if (Math.abs(dir) < EPS) {
      if (Math.abs(o) >= h[i]!) return undefined;
      continue;
    }
    let t1 = (-h[i]! - o) / dir;
    let t2 = (h[i]! - o) / dir;
    let s = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      s = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      axisHit = i;
      sign = s;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return undefined;
  }
  if (axisHit < 0) return undefined;
  const n: ImpactVec3 = [0, 0, 0];
  n[axisHit] = sign;
  return { t: tmin, normal: rotY(n, yaw), collider: box };
}

function sweepSphere(p: ImpactVec3, d: ImpactVec3, radius: number, s: ImpactSphereCollider): Hit | undefined {
  const R = radius + s.radius;
  const m: ImpactVec3 = [p[0] - s.center[0], p[1] - s.center[1], p[2] - s.center[2]];
  const a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const c = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] - R * R;
  if (c < 0) {
    const len = Math.hypot(m[0], m[1], m[2]) || 1;
    return { t: 0, normal: [m[0] / len, m[1] / len, m[2] / len], collider: s };
  }
  if (a < EPS) return undefined;
  const b = m[0] * d[0] + m[1] * d[1] + m[2] * d[2];
  if (b >= 0) return undefined;
  const disc = b * b - a * c;
  if (disc < 0) return undefined;
  const t = (-b - Math.sqrt(disc)) / a;
  if (t < 0 || t > 1) return undefined;
  const hit: ImpactVec3 = [m[0] + d[0] * t, m[1] + d[1] * t, m[2] + d[2] * t];
  const len = Math.hypot(hit[0], hit[1], hit[2]) || 1;
  return { t, normal: [hit[0] / len, hit[1] / len, hit[2] / len], collider: s };
}

/**
 * Swept-sphere collision against static boxes (optionally yawed) and spheres. A body moving fast cannot tunnel
 * through a wall or gate; each new contact emits one `Impact` (continuous sliding does not repeat). Box corners are
 * treated as sharp expanded boxes (slightly conservative at corners). It tracks one body's contacts, so use one world
 * per moving body, and each step tests every collider (no broad phase).
 * @example
 * ```ts
 * import { createImpactWorld, type ImpactBody } from "@aura3d/engine/game";
 *
 * const world = createImpactWorld({
 *   colliders: [{ kind: "box", id: "wall", center: [0, 1, 5], half: [4, 1, 0.25], tag: "wall" }],
 *   restitution: 0.4
 * });
 * const ball: ImpactBody = { position: [0, 1, 4], velocity: [0, 0, 60], radius: 0.2 };
 * for (const impact of world.step(ball, 1 / 60)) {
 *   console.log(impact.colliderId, impact.speed); // "wall", 60: the ball would have passed through in this step
 * }
 * ```
 */
export function createImpactWorld(options: ImpactWorldOptions): ImpactWorld {
  const colliders = new Map<string, ImpactCollider>();
  for (const c of options.colliders) colliders.set(c.id, c);
  const baseRestitution = options.restitution ?? 0.2;
  const baseFriction = options.friction ?? 0.1;
  const eventMin = options.eventMinSpeed ?? 0.5;
  let touching = new Set<string>();

  return {
    add(c) {
      colliders.set(c.id, c);
    },
    remove(id) {
      colliders.delete(id);
      touching.delete(id);
    },
    reset() {
      touching = new Set();
    },
    step(body, dt) {
      const impacts: Impact[] = [];
      const now = new Set<string>();
      let remaining = dt;
      for (let iter = 0; iter < 4 && remaining > 0; iter += 1) {
        const d: ImpactVec3 = [body.velocity[0] * remaining, body.velocity[1] * remaining, body.velocity[2] * remaining];
        let best: Hit | undefined;
        for (const c of colliders.values()) {
          const hit = c.kind === "box" ? sweepBox(body.position, d, body.radius, c) : sweepSphere(body.position, d, body.radius, c);
          if (hit !== undefined && (best === undefined || hit.t < best.t)) best = hit;
        }
        if (best === undefined) {
          body.position[0] += d[0];
          body.position[1] += d[1];
          body.position[2] += d[2];
          remaining = 0;
          break;
        }
        const skin = 1e-4;
        const tt = Math.max(0, best.t);
        body.position[0] += d[0] * tt + best.normal[0] * skin;
        body.position[1] += d[1] * tt + best.normal[1] * skin;
        body.position[2] += d[2] * tt + best.normal[2] * skin;
        const n = best.normal;
        const vn = body.velocity[0] * n[0] + body.velocity[1] * n[1] + body.velocity[2] * n[2];
        const approach = Math.max(0, -vn);
        const e = best.collider.restitution ?? baseRestitution;
        const mu = best.collider.friction ?? baseFriction;
        if (vn < 0) {
          const tx = body.velocity[0] - vn * n[0];
          const ty = body.velocity[1] - vn * n[1];
          const tz = body.velocity[2] - vn * n[2];
          const keep = Math.max(0, 1 - mu);
          body.velocity[0] = tx * keep - e * vn * n[0];
          body.velocity[1] = ty * keep - e * vn * n[1];
          body.velocity[2] = tz * keep - e * vn * n[2];
        }
        const id = best.collider.id;
        now.add(id);
        if (!touching.has(id) && approach >= eventMin) {
          const point: ImpactVec3 = [body.position[0] - n[0] * body.radius, body.position[1] - n[1] * body.radius, body.position[2] - n[2] * body.radius];
          const impact: Impact = { colliderId: id, tag: best.collider.tag, point, normal: [n[0], n[1], n[2]], speed: approach, impulse: approach * (1 + e) };
          impacts.push(impact);
          options.onImpact?.(impact);
        }
        remaining *= 1 - tt;
        if (tt >= 1) break;
      }
      touching = now;
      return impacts;
    }
  };
}

/** A short freeze of simulation time after a heavy hit. Made by {@link createHitStop}. */
export interface HitStop {
  /** Start a freeze of `ms` milliseconds. A freeze already running is extended to the longer of the two, not added to. */
  trigger(ms: number): void;
  /** Count the freeze down. Pass real (unscaled) frame time in seconds, or the freeze would slow its own timer. */
  update(realDtSeconds: number): void;
  /** Multiply the simulation time step by this; 1 normally, near 0 during a hit-stop. */
  timeScale(): number;
  /** True while a freeze is running. */
  readonly active: boolean;
}

/**
 * A stand-alone hit-stop timer for games that run their own loop: multiply your simulation step by `timeScale()`.
 * `frozenScale` is the scale returned during a freeze (default 0.02, so motion crawls instead of stopping dead).
 * A game made with `createGame` has `game.session.hitStop` and does not need this.
 * @example
 * ```ts
 * import { createHitStop } from "@aura3d/engine/game";
 *
 * const hitStop = createHitStop();
 * function frame(realDt: number): void {
 *   hitStop.update(realDt);
 *   const simDt = realDt * hitStop.timeScale(); // 2% speed while a freeze is running
 *   console.log(simDt);
 * }
 * hitStop.trigger(60); // freeze for 60 ms on a heavy hit
 * frame(1 / 60);
 * ```
 */
export function createHitStop(frozenScale = 0.02): HitStop {
  let remaining = 0;
  return {
    trigger(ms) {
      remaining = Math.max(remaining, Math.max(0, ms) / 1000);
    },
    update(dt) {
      remaining = Math.max(0, remaining - Math.max(0, dt));
    },
    timeScale() {
      return remaining > 0 ? frozenScale : 1;
    },
    get active() {
      return remaining > 0;
    }
  };
}

/** A trauma-driven camera shake. Made by {@link createCameraShake}. */
export interface CameraShake {
  /** Add trauma (0 to 1). The total is capped at 1; negative amounts are ignored. */
  add(trauma: number): void;
  /**
   * Advance by `dt` seconds and return this frame's offset: `x` and `y` in world units to add to the camera
   * position, `roll` in radians.
   */
  update(dt: number): { readonly x: number; readonly y: number; readonly roll: number };
  /** Current trauma, 0 to 1. */
  readonly trauma: number;
}

/**
 * Trauma-based shake: offset scales with trauma squared, decays linearly, deterministic (no Math.random).
 * Defaults: trauma decays by 1.6 per second, `maxOffset` 0.12 world units, `maxRoll` 0.04 rad. It returns offsets
 * only; adding them to the camera is up to the caller.
 * @example
 * ```ts
 * import { createCameraShake } from "@aura3d/engine/game";
 *
 * const shake = createCameraShake({ maxOffset: 0.2 });
 * shake.add(0.6); // a solid hit
 * function frame(dt: number, eye: [number, number, number]): [number, number, number] {
 *   const offset = shake.update(dt);
 *   return [eye[0] + offset.x, eye[1] + offset.y, eye[2]];
 * }
 * console.log(frame(1 / 60, [0, 3, -6]));
 * ```
 */
export function createCameraShake(options: { readonly decayPerSecond?: number; readonly maxOffset?: number; readonly maxRoll?: number } = {}): CameraShake {
  const decay = options.decayPerSecond ?? 1.6;
  const maxOffset = options.maxOffset ?? 0.12;
  const maxRoll = options.maxRoll ?? 0.04;
  let trauma = 0;
  let t = 0;
  return {
    add(amount) {
      trauma = Math.min(1, trauma + Math.max(0, amount));
    },
    update(dt) {
      t += Math.max(0, dt);
      trauma = Math.max(0, trauma - decay * Math.max(0, dt));
      const s = trauma * trauma;
      return {
        x: s * maxOffset * Math.sin(t * 61.3 + 1.7),
        y: s * maxOffset * Math.sin(t * 47.9 + 4.1),
        roll: s * maxRoll * Math.sin(t * 39.1 + 2.9)
      };
    },
    get trauma() {
      return trauma;
    }
  };
}

/**
 * A request for impact particles handed to `ImpactFeedbackOptions.particles`: where to spawn them, the surface
 * normal to spray along, how many, and their speed in m/s.
 */
export interface ParticleBurst {
  readonly point: ImpactVec3;
  readonly normal: ImpactVec3;
  readonly count: number;
  readonly speed: number;
}

/**
 * Where {@link createImpactFeedback} sends each part of the response. Every sink is optional; leave one out
 * and that part is skipped.
 */
export interface ImpactFeedbackOptions {
  /** Triggered for 30 to 80 ms (see `hitStopMs`) scaled by impact strength. */
  readonly hitStop?: HitStop;
  /** Receives 0.2 to 1 trauma scaled by impact strength. */
  readonly shake?: CameraShake;
  /** Play a cue by name at a gain 0..1 (wire to a cue bank). */
  readonly cue?: (name: string, gain: number) => void;
  /** Name passed to `cue`. Default `"impact"`. */
  readonly cueName?: string;
  /** Spawn particles for the hit: 4 to 32 of them at 1 to 6 m/s, scaled by impact strength. */
  readonly particles?: (burst: ParticleBurst) => void;
  /** Called with `damagePerSpeed * impact.speed` when that is above 0. */
  readonly onDamage?: (amount: number, impact: Impact) => void;
  /** Impact speed (m/s) that maps to full strength. Default 12. */
  readonly fullSpeed?: number;
  /** Hit-stop duration range in ms. Defaults 30 to 80. */
  readonly hitStopMs?: readonly [number, number];
  /** Damage per m/s of impact speed. Default 0, which never calls `onDamage`. */
  readonly damagePerSpeed?: number;
  /** Impacts slower than this (m/s) produce no feedback at all. Default 0.5. */
  readonly minSpeed?: number;
}

/** What {@link createImpactFeedback} did for one impact. All zero except `strength` when the impact was below `minSpeed`. */
export interface ImpactFeedbackResult {
  /** Impact speed divided by `fullSpeed`, clamped to 0..1. */
  readonly strength: number;
  readonly hitStopMs: number;
  readonly trauma: number;
  readonly damage: number;
  readonly particleCount: number;
}

/**
 * The standard feedback bundle for a solid hit: hit-stop, camera shake, sound, particles and damage, scaled by speed.
 * Call `handle(impact)` for each impact from an `ImpactWorld`; it calls the sinks synchronously and returns what it sent.
 * @example
 * ```ts
 * import { createCameraShake, createHitStop, createImpactFeedback, type Impact } from "@aura3d/engine/game";
 *
 * const hitStop = createHitStop();
 * const shake = createCameraShake();
 * const feedback = createImpactFeedback({ hitStop, shake, damagePerSpeed: 2, onDamage: (amount) => console.log("damage", amount) });
 * const impact: Impact = { colliderId: "wall", tag: "wall", point: [0, 1, 5], normal: [0, 0, -1], speed: 6, impulse: 8.4 };
 * const result = feedback.handle(impact);
 * console.log(result.strength, result.hitStopMs); // 0.5 and 55 with the default 12 m/s full speed
 * ```
 */
export function createImpactFeedback(options: ImpactFeedbackOptions): { handle(impact: Impact): ImpactFeedbackResult } {
  const full = options.fullSpeed ?? 12;
  const [msLo, msHi] = options.hitStopMs ?? [30, 80];
  const minSpeed = options.minSpeed ?? 0.5;
  return {
    handle(impact) {
      const strength = Math.max(0, Math.min(1, impact.speed / full));
      if (impact.speed < minSpeed) return { strength, hitStopMs: 0, trauma: 0, damage: 0, particleCount: 0 };
      const hitStopMs = msLo + (msHi - msLo) * strength;
      const trauma = 0.2 + 0.8 * strength;
      const damage = (options.damagePerSpeed ?? 0) * impact.speed;
      const particleCount = Math.round(4 + 28 * strength);
      options.hitStop?.trigger(hitStopMs);
      options.shake?.add(trauma);
      if (options.cue !== undefined) options.cue(options.cueName ?? "impact", 0.25 + 0.75 * strength);
      options.particles?.({ point: impact.point, normal: impact.normal, count: particleCount, speed: 1 + 5 * strength });
      if (damage > 0) options.onDamage?.(damage, impact);
      return { strength, hitStopMs, trauma, damage, particleCount };
    }
  };
}
