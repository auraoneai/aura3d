import type { AnimationMixer } from "./AnimationMixer.js";
import { createClipFromMorphTargetSequence, type MorphTargetSequenceEntry } from "./clipHelpers.js";

export interface MorphFrameRange {
  /** Inclusive frame indices, in source order. */
  readonly start: number;
  readonly end: number;
  readonly fps: number;
}

function validateRange(range: MorphFrameRange, count: number) {
  if (!Number.isInteger(range.start) || !Number.isInteger(range.end) ||
      range.start < 0 || range.end < range.start || range.end >= count ||
      !Number.isFinite(range.fps) || range.fps <= 0) {
    throw new RangeError("Invalid morph frame range or frame rate.");
  }
}

/** The returned mixer action owns playback time, signed time scale and blend weight. */
export function createMorphRangeAction(mixer: AnimationMixer, root: object, name: string,
  targets: readonly MorphTargetSequenceEntry[], range: MorphFrameRange) {
  validateRange(range, targets.length);
  return mixer.clipAction(createClipFromMorphTargetSequence(name, targets.slice(range.start, range.end + 1), range.fps), root);
}

/** Compatible with a scene node holding the MD2 importer's base geometry and N-1 deltas. */
export interface MD2Part {
  visible: boolean;
  readonly renderable?: { readonly morphWeights: number[] } | undefined;
}

export interface MD2CharacterOptions<R extends { readonly morphWeights: number[] }> {
  readonly body: MD2Part & { renderable?: R | undefined };
  /** Prebuilt scene renderables sharing the body's frame layout. */
  readonly skins?: Readonly<Record<string, R>>;
  readonly attachments?: Readonly<Record<string, MD2Part>>;
  readonly ranges: Readonly<Record<string, MorphFrameRange>>;
  readonly initial: string;
}

function requireNamed<T>(entries: Readonly<Record<string, T>> | undefined, name: string): T {
  if (!entries || !Object.hasOwn(entries, name)) throw new Error(`Unknown MD2 selection: ${name}`);
  return entries[name]!;
}

/** Frame zero is implicit in the base mesh. Mutate preallocated weights, including at loop seams. */
export class MD2Character<R extends { readonly morphWeights: number[] }> {
  private name: string;
  private phase = 0;
  private part: MD2Part | undefined;
  private readonly ranges = new Map<string, MorphFrameRange>();
  playbackRate = 1;

  constructor(private readonly options: MD2CharacterOptions<R>) {
    const count = options.body.renderable?.morphWeights.length;
    if (count === undefined) throw new Error("MD2 body requires a renderable.");
    for (const [name, range] of Object.entries(options.ranges)) {
      validateRange(range, count + 1);
      this.ranges.set(name, { ...range });
    }
    if (!this.ranges.has(options.initial)) throw new Error("Missing initial MD2 range.");
    this.name = options.initial;
    const parts = Object.values(options.attachments ?? {});
    if (parts.includes(options.body) || parts.some(part => part.renderable?.morphWeights.length !== count) ||
        Object.values(options.skins ?? {}).some(skin => skin.morphWeights.length !== count)) {
      throw new Error("MD2 parts and skins must share the body frame layout.");
    }
    for (const part of parts) part.visible = false;
    this.sample();
  }

  get animation() { return this.name; }
  get frame() { return this.ranges.get(this.name)!.start + this.phase; }

  selectSkin(name: string) {
    this.options.body.renderable = requireNamed(this.options.skins, name);
    this.sample();
  }

  selectAttachment(name?: string) {
    const next = name === undefined ? undefined : requireNamed(this.options.attachments, name);
    if (this.part) this.part.visible = false;
    this.part = next;
    if (next) next.visible = true;
    this.sample();
  }

  play(name: string, preservePhase = false) {
    const next = this.ranges.get(name);
    if (!next) throw new Error(`Missing MD2 animation: ${name}`);
    const old = this.ranges.get(this.name)!;
    this.phase = preservePhase ? this.phase * (next.end - next.start + 1) / (old.end - old.start + 1) : 0;
    this.name = name;
    this.sample();
  }

  seek(seconds: number) {
    const range = this.ranges.get(this.name)!;
    const frames = seconds * range.fps;
    if (!Number.isFinite(frames)) throw new RangeError("Invalid MD2 frame time.");
    const count = range.end - range.start + 1;
    // Round only accumulated floating-point drift at an exact frame or loop boundary.
    const rounded = Math.round(frames);
    const stable = Math.abs(frames - rounded) <= 1e-10 ? rounded : frames;
    this.phase = ((stable % count) + count) % count;
    this.sample();
  }

  update(dt: number) {
    if (!Number.isFinite(dt) || !Number.isFinite(this.playbackRate)) throw new RangeError("Invalid MD2 update.");
    if (dt !== 0 && this.playbackRate !== 0) this.seek(this.phase / this.ranges.get(this.name)!.fps + dt * this.playbackRate);
  }

  private sample() {
    const range = this.ranges.get(this.name)!;
    const current = Math.floor(this.frame);
    const next = current === range.end ? range.start : current + 1;
    const mix = this.frame - current;
    this.write(this.options.body, current, next, mix);
    if (this.part) this.write(this.part, current, next, mix);
  }

  private write(part: MD2Part, current: number, next: number, mix: number) {
    const weights = part.renderable!.morphWeights;
    weights.fill(0);
    if (current > 0) weights[current - 1] = 1 - mix;
    if (next > 0) weights[next - 1]! += mix;
  }
}

export interface MD2LocomotionOptions {
  readonly idle: string;
  readonly walk: string;
  readonly turn: string;
  readonly crouch: string;
  readonly crouchWalk?: string;
  /** World units per second, and radians per second. */
  readonly speed: number;
  readonly turnRate: number;
  readonly crouchSpeed?: number;
  /** Apply world motion to the parent shared by the body and its attachments. */
  readonly move?: (x: number, z: number, yaw: number) => void;
}

/** Constant-input arc integration keeps simultaneous turning and walking independent of tick rate. */
export class MD2CharacterComplex<R extends { readonly morphWeights: number[] }> {
  x = 0;
  z = 0;
  yaw = 0;
  constructor(readonly character: MD2Character<R>, private readonly options: MD2LocomotionOptions) {
    if (![options.speed, options.turnRate, options.crouchSpeed ?? 0].every(v => Number.isFinite(v) && v >= 0)) {
      throw new RangeError("Invalid MD2 movement rate.");
    }
  }
  update(dt: number, { forward = 0, turn = 0, crouch = false }: { forward?: number; turn?: number; crouch?: boolean } = {}) {
    if (!Number.isFinite(dt) || dt < 0 || !(Math.abs(forward) <= 1 && Math.abs(turn) <= 1)) {
      throw new RangeError("Expected nonnegative seconds and input axes in [-1, 1].");
    }
    const o = this.options;
    const name = crouch ? (forward ? o.crouchWalk ?? o.crouch : o.crouch) : forward ? o.walk : turn ? o.turn : o.idle;
    if (this.character.animation !== name) this.character.play(name, true);
    this.character.update(dt * (forward || turn || 1));
    const halfAngle = dt * turn * o.turnRate / 2;
    const speed = crouch ? o.crouchSpeed ?? o.speed / 2 : o.speed;
    const distance = dt * speed * forward * (halfAngle === 0 ? 1 : Math.sin(halfAngle) / halfAngle);
    this.x += Math.sin(this.yaw + halfAngle) * distance;
    this.z += Math.cos(this.yaw + halfAngle) * distance;
    this.yaw += 2 * halfAngle;
    o.move?.(this.x, this.z, this.yaw);
  }
}
