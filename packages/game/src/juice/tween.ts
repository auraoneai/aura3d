/**
 * §7.6 tween engine — a bounded pool (≤ 64 active) advanced each frame on two
 * time channels: `tick(rawDt, scaledDt)` where scaled dt already carries
 * hit-stop/slow-mo/pause (session.scaledDt). `unscaled` tweens advance on raw
 * dt so UI keeps moving while the session is paused/frozen.
 */
import { Easing } from "@aura3d/math";
import { ease as EASE_MAP, type EaseName } from "../util/ease.js";

/** Timing of one tween. `duration` is required; everything else has a default. */
export interface TweenOptions {
  /**
   * Length in seconds. Must be finite and 0 or more; anything else throws a `RangeError`. 0 applies the end values on the next tick that advances time.
   */
  readonly duration: number; // seconds
  /** An easing name from `ease`, your own function of progress 0..1, or a spring. Default `"quadOut"`. */
  readonly ease?: EaseName | ((t: number) => number) | { readonly spring: { readonly stiffness: number; readonly damping: number } };
  /** Seconds to wait before the tween starts. Default 0. */
  readonly delay?: number;
  /**
   * Advance on real frame time, so the tween keeps running while the game is paused, in hit-stop or in slow motion. Default false.
   */
  readonly unscaled?: boolean;
  /** Called once when the tween reaches its end or `finish()` is called. Not called when it is cancelled. */
  readonly onComplete?: () => void;
}

/**
 * The transform surface of a scene node that tweens can drive: readable `position`, `rotation` and `scale` plus
 * their setters. A runtime node handle from `app.nodes.get(name)` satisfies it.
 */
export interface TweenableNode {
  setPosition(x: number, y: number, z: number): unknown;
  setRotation(x: number, y: number, z: number): unknown;
  setScale(scale: number | readonly [number, number, number]): unknown;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number];
  readonly scale: number | readonly [number, number, number];
}

/** A running tween, returned by `TweenEngine.tween` and `juice.tween`. */
export interface TweenHandle {
  /** Resolves when the tween completes, finishes or is cancelled. It never rejects. */
  readonly done: Promise<void>;
  /** True if the built-in engine cancelled this tween before completion. */
  readonly cancelled?: boolean;
  /** Stop now, leaving the values where they are. `onComplete` is not called. */
  cancel(): void;
  /** Jump to the end values now and call `onComplete`. */
  finish(): void;
}

/** The most tweens one engine runs at once (64). A tween requested beyond that is dropped with a console warning. */
export const TWEEN_POOL_CAPACITY = 64;

/** The accepted `ease` values of a tween: an easing name, a function of progress, or a `{ spring }` description. */
export type TweenEase = NonNullable<TweenOptions["ease"]>;
type EaseInput = TweenEase;

interface Channel {
  readonly target: object;
  apply(v: readonly number[]): void;
}

interface Slot {
  active: boolean;
  unscaled: boolean;
  delayRemaining: number;
  elapsed: number;
  duration: number;
  easeFn: (t: number) => number;
  channels: { channel: Channel; from: number[]; to: number[]; scratch: number[] }[];
  resolve: () => void;
  token: object;
  markCancelled: () => void;
  onComplete?: () => void;
}

/** A fixed pool of running tweens that you advance once per frame. Made by {@link createTweenEngine}. */
export interface TweenEngine {
  /** Tweens currently running or waiting out their delay. */
  readonly activeCount: number;
  /** Changes whenever the engine cancels all active work. */
  readonly cancelGeneration?: number;
  /**
   * Start animating `target` toward the values in `to`, reading the start values now. On a node, the keys `position`,
   * `rotation` and `scale` drive its setters; on any other object a key names a numeric field, a numeric array, or
   * one element of an array (`"color.0"` or `"color[0]"`). Throws a `RangeError` for a field that is not numeric.
   * When the pool is full it warns and returns a handle that is already done and cancelled.
   */
  tween<T extends object>(target: T | TweenableNode, to: Partial<Record<string, number | readonly number[]>>, options: TweenOptions): TweenHandle;
  /** Advance the pool. `scaledDt` defaults to `rawDt` (no session). */
  tick(rawDt: number, scaledDt?: number): void;
  /** Cancel every running tween, leaving values where they are. `onComplete` callbacks do not run. */
  cancelAll(): void;
}

/**
 * A tween pool with room for 64 tweens. It has no clock of its own: call `tick` every frame with the frame time
 * and, when the game can pause or slow down, the scaled time as the second argument. `createGame` ticks its own
 * engine, which backs `game.juice.tween`.
 * @example
 * ```ts
 * import { createTweenEngine } from "@aura3d/engine/game";
 *
 * const tweens = createTweenEngine();
 * const door = { open: 0, color: [0, 0, 0] };
 * const handle = tweens.tween(door, { open: 1, "color.0": 0.5 }, { duration: 0.5, ease: "linear" });
 * tweens.tick(0.25); // door.open is 0.5 and door.color[0] is 0.25
 * tweens.tick(0.25); // door.open is 1; the tween has completed
 * void handle.done.then(() => console.log("door is open", door.open));
 * ```
 */
export function createTweenEngine(): TweenEngine {
  const slots: Slot[] = Array.from({ length: TWEEN_POOL_CAPACITY }, () => ({ active: false } as Slot));
  let cancelGeneration = 0;

  function complete(slot: Slot, canceled: boolean): void {
    slot.active = false;
    const { resolve, onComplete, markCancelled } = slot;
    slot.channels = [];
    if (canceled) markCancelled();
    if (!canceled) onComplete?.();
    resolve();
  }

  function applyProgress(slot: Slot, t: number): void {
    const e = slot.easeFn(t);
    for (let c = 0; c < slot.channels.length; c += 1) {
      const { channel, from, to, scratch } = slot.channels[c]!;
      for (let i = 0; i < from.length; i += 1) {
        scratch[i] = from[i]! + (to[i]! - from[i]!) * e;
      }
      channel.apply(scratch);
    }
  }

  return {
    get cancelGeneration() { return cancelGeneration; },
    get activeCount() {
      return slots.reduce((n, s) => n + (s.active ? 1 : 0), 0);
    },

    tween(target, to, options) {
      if (!(options.duration >= 0) || !Number.isFinite(options.duration)) {
        throw new RangeError("TweenOptions.duration must be a finite number >= 0.");
      }
      const slot = slots.find((s) => !s.active);
      if (!slot) {
        console.warn("[game/tween] pool exhausted (64); tween dropped");
        return { done: Promise.resolve(), cancelled: true, cancel() {}, finish() {} };
      }
      const channels = buildChannels(target, to);
      const token = {};
      let cancelled = false;
      let resolve!: () => void;
      const done = new Promise<void>((r) => (resolve = r));
      Object.assign(slot, {
        active: true,
        unscaled: options.unscaled === true,
        delayRemaining: options.delay ?? 0,
        elapsed: 0,
        duration: options.duration,
        easeFn: resolveEase(options.ease),
        channels,
        token,
        markCancelled: () => { cancelled = true; },
        resolve,
        onComplete: options.onComplete
      });
      return {
        done,
        get cancelled() { return cancelled; },
        cancel() {
          if (slot.active && slot.token === token) complete(slot, true);
        },
        finish() {
          if (!slot.active || slot.token !== token) return;
          applyProgress(slot, 1);
          complete(slot, false);
        }
      };
    },

    tick(rawDt, scaledDt = rawDt) {
      for (const slot of slots) {
        if (!slot.active) continue;
        const dt = slot.unscaled ? rawDt : scaledDt;
        if (dt <= 0) continue;
        if (slot.delayRemaining > 0) {
          slot.delayRemaining -= dt;
          if (slot.delayRemaining > 0) continue;
          // Delay crossed this frame: only the overshoot counts as elapsed.
          slot.elapsed = -slot.delayRemaining;
          slot.delayRemaining = 0;
        } else {
          slot.elapsed += dt;
        }
        const t = slot.duration === 0 ? 1 : Math.min(slot.elapsed / slot.duration, 1);
        applyProgress(slot, t);
        if (t >= 1 - 1e-9) complete(slot, false);
      }
    },

    cancelAll() {
      cancelGeneration += 1;
      for (const slot of slots) if (slot.active) complete(slot, true);
    }
  };
}

function resolveEase(e: EaseInput | undefined): (t: number) => number {
  if (e === undefined) return EASE_MAP.quadOut;
  if (typeof e === "function") return e;
  if (typeof e === "object" && "spring" in e) return Easing.spring(e.spring.stiffness, e.spring.damping);
  return EASE_MAP[e];
}

function isTweenableNode(t: object): t is TweenableNode {
  return typeof (t as TweenableNode).setPosition === "function" && Array.isArray((t as TweenableNode).position);
}

const NODE_PATHS: Record<string, { get(n: TweenableNode): readonly number[]; set(n: TweenableNode, v: readonly number[]): void }> = {
  position: {
    get: (n) => n.position,
    set: (n, v) => n.setPosition(v[0], v[1], v[2])
  },
  rotation: {
    get: (n) => n.rotation,
    set: (n, v) => n.setRotation(v[0], v[1], v[2])
  },
  scale: {
    get: (n) => {
      const s = n.scale;
      return typeof s === "number" ? [s, s, s] : [s[0], s[1], s[2]];
    },
    set: (n, v) => n.setScale(v as unknown as readonly [number, number, number])
  }
};

function buildChannels(
  target: object | TweenableNode,
  to: Partial<Record<string, number | readonly number[]>>
): { channel: Channel; from: number[]; to: number[]; scratch: number[] }[] {
  const channels: { channel: Channel; from: number[]; to: number[]; scratch: number[] }[] = [];
  const node = isTweenableNode(target) ? target : undefined;
  for (const [path, rawTo] of Object.entries(to)) {
    if (rawTo === undefined) continue;
    const toArr = typeof rawTo === "number" ? [rawTo] : [...rawTo];
    const nodePath = node ? NODE_PATHS[path] : undefined;
    if (node && nodePath) {
      const path_ = nodePath;
      const from = [...path_.get(node)];
      // Normalize scalar scale target (e.g. `scale: 1.5`) to 3-tuple so scratch has length 3.
      const normalizedTo = from.length === 3 && toArr.length === 1 ? [toArr[0]!, toArr[0]!, toArr[0]!] : toArr;
      channels.push({
        channel: { target, apply: (v) => path_.set(node, v) },
        from,
        to: normalizedTo,
        scratch: from.slice()
      });
      continue;
    }
    const { field, index } = splitPath(path);
    const obj = target as Record<string, unknown>;
    const cur = obj[field];
    if (typeof cur === "number") {
      if (toArr.length !== 1) throw new RangeError(`tween field "${path}" expects a scalar target`);
      const rec = obj as Record<string, number>;
      channels.push({
        channel: { target, apply: (v) => (rec[field] = v[0]!) },
        from: [cur],
        to: toArr,
        scratch: [cur]
      });
    } else if (Array.isArray(cur) && cur.every((x) => typeof x === "number")) {
      const arr = cur as number[];
      if (index !== undefined && (index < 0 || index >= arr.length)) {
        throw new RangeError(`tween path "${path}" index out of range`);
      }
      const idx = index;
      const from = idx === undefined ? [...arr] : [arr[idx]!];
      channels.push({
        channel: {
          target,
          apply: (v) => {
            if (idx === undefined) for (let i = 0; i < v.length && i < arr.length; i++) arr[i] = v[i]!;
            else arr[idx] = v[0]!;
          }
        },
        from,
        to: toArr,
        scratch: from.slice()
      });
    } else {
      throw new RangeError(`tween target field "${path}" is not numeric`);
    }
  }
  return channels;
}

function splitPath(path: string): { field: string; index?: number } {
  const m = /^([A-Za-z_$][\w$]*)(?:\.(\d+)|\[(\d+)\])?$/.exec(path);
  if (!m) throw new RangeError(`tween path "${path}" is not a numeric field path`);
  const idx = m[2] ?? m[3];
  return { field: m[1], index: idx === undefined ? undefined : Number(idx) };
}
