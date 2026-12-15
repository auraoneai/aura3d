import { AudioSource, type AudioSourceState } from "./AudioSource";
import type { AudioClip } from "./AudioClip";
import type { AudioContextLike } from "./AudioContextManager";
import { resolveAudioContextPort, trackAudioContextRoute } from "./audioContextRoutes";
import type { Vec3Like } from "./AudioListener";
import { SpatialAudio } from "./SpatialAudio";
import { disconnectAudioLink } from "./audioGraphLinks";

export type DistanceAttenuationModel = "inverse" | "linear" | "exponential";

export interface DistanceAttenuationOptions {
  readonly refDistance?: number;
  readonly maxDistance?: number;
  readonly rolloffFactor?: number;
  readonly model?: DistanceAttenuationModel;
}

export interface DopplerOptions {
  readonly speedOfSound?: number;
  readonly dopplerFactor?: number;
}

/** A hook that reports how occluded an emitter is from the listener (0 = clear, 1 = fully blocked). */
export type OcclusionHook = (emitter: Vec3Like, listener: Vec3Like) => number;

const SPEED_OF_SOUND_DEFAULT = 343;
const DOPPLER_MIN = 0.25;
const DOPPLER_MAX = 4;

/**
 * Pure distance-attenuation gain in [0, 1], mirroring the PannerNode models so
 * evidence stays meaningful even when no WebAudio context exists (headless runs).
 *
 * Web Audio spec §6.4 (verified against Blink `DistanceEffect::Gain`):
 * - `inverse`: `d` is clamped to `[ref, ∞)`; `maxDistance` is ignored.
 * - `exponential`: `d` is clamped to `[ref, ∞)`; `maxDistance` is ignored.
 * - `linear`: `d` is clamped to `[min(ref,max), max(ref,max)]` and rolloff is
 *   clamped to `[0, 1]` — the only model that uses `maxDistance`.
 * (The previous implementation forced gain 0 for `d ≥ maxDistance` on every
 * model, which no panner does — evidence lied past `maxDistance`.)
 */
export function computeDistanceAttenuation(distance: number, options: DistanceAttenuationOptions = {}): number {
  if (!Number.isFinite(distance) || distance < 0) return 1;
  const refDistance = Math.max(Number.EPSILON, options.refDistance ?? 1);
  const maxDistance = options.maxDistance ?? 10_000;
  const rolloff = Math.max(0, options.rolloffFactor ?? 1);
  const model = options.model ?? "inverse";
  const d = Math.max(distance, refDistance);
  if (model === "linear") {
    const dRef = Math.min(refDistance, maxDistance);
    const dMax = Math.max(refDistance, maxDistance);
    const clamped = Math.min(Math.max(d, dRef), dMax);
    const f = Math.min(1, rolloff);
    if (dRef === dMax) return 1 - f;
    return Math.max(0, 1 - f * ((clamped - dRef) / (dMax - dRef)));
  }
  if (model === "exponential") {
    return Math.pow(d / refDistance, -rolloff);
  }
  return refDistance / (refDistance + rolloff * (d - refDistance));
}

export interface ConeOptions {
  /** Degrees of full gain around `orientation`. Spec default 360 (omni). */
  readonly innerAngle?: number;
  /** Degrees at which gain reaches `outerGain`. Spec default 360. */
  readonly outerAngle?: number;
  /** Linear gain outside the outer cone, [0, 1]. Spec default 0. */
  readonly outerGain?: number;
}

/**
 * Pure cone gain in [0, 1], mirroring PannerNode §6.5 (Blink `ConeEffect::Gain`):
 * the angle between the *source→listener* vector and the source `orientation`.
 * Inside `innerAngle` → 1; outside `outerAngle` → `outerGain`; between → linear
 * interpolation. Zero orientation or a 360°/360° cone → omni (gain 1).
 */
export function computeConeGain(
  emitterPosition: Vec3Like,
  orientation: Vec3Like,
  listenerPosition: Vec3Like,
  cone: ConeOptions = {}
): number {
  const inner = cone.innerAngle ?? 360;
  const outer = cone.outerAngle ?? 360;
  const outerGain = Math.min(1, Math.max(0, cone.outerGain ?? 0));
  const orientationLength = Math.hypot(orientation.x, orientation.y, orientation.z);
  if (orientationLength < Number.EPSILON || (inner === 360 && outer === 360)) return 1;
  const toListener = {
    x: listenerPosition.x - emitterPosition.x,
    y: listenerPosition.y - emitterPosition.y,
    z: listenerPosition.z - emitterPosition.z
  };
  const listenerDistance = Math.hypot(toListener.x, toListener.y, toListener.z);
  if (listenerDistance < Number.EPSILON) return 1;
  const cosAngle = Math.min(
    1,
    Math.max(-1, dot(toListener, orientation) / (listenerDistance * orientationLength))
  );
  const absAngle = (Math.acos(cosAngle) * 180) / Math.PI;
  const absInner = Math.abs(inner) / 2;
  const absOuter = Math.abs(outer) / 2;
  if (absAngle <= absInner) return 1;
  if (absAngle >= absOuter) return outerGain;
  const x = (absAngle - absInner) / (absOuter - absInner);
  return 1 - x + outerGain * x;
}

function dot(a: Vec3Like, b: Vec3Like): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * Pure doppler playback-rate ratio for an emitter/listener pair. Returns 1 when
 * both are stationary relative to each other; clamped to [0.25, 4].
 */
export function computeDopplerShift(
  emitterPosition: Vec3Like,
  emitterVelocity: Vec3Like,
  listenerPosition: Vec3Like,
  listenerVelocity: Vec3Like,
  options: DopplerOptions = {}
): number {
  const speedOfSound = options.speedOfSound ?? SPEED_OF_SOUND_DEFAULT;
  const factor = options.dopplerFactor ?? 1;
  if (!Number.isFinite(speedOfSound) || speedOfSound <= 0 || !Number.isFinite(factor) || factor < 0) return 1;
  const delta = {
    x: emitterPosition.x - listenerPosition.x,
    y: emitterPosition.y - listenerPosition.y,
    z: emitterPosition.z - listenerPosition.z
  };
  const distance = Math.hypot(delta.x, delta.y, delta.z);
  if (distance < Number.EPSILON) return 1;
  // `direction` points from listener to emitter. Closing velocities (movement that
  // shrinks the distance) raise the observed pitch: f' = f(c + vl.r)/(c + ve.r).
  const direction = { x: delta.x / distance, y: delta.y / distance, z: delta.z / distance };
  const emitterRadial = dot(emitterVelocity, direction);
  const listenerRadial = dot(listenerVelocity, direction);
  const shift = (speedOfSound + factor * listenerRadial) / (speedOfSound + factor * emitterRadial);
  if (!Number.isFinite(shift)) return 1;
  return Math.min(DOPPLER_MAX, Math.max(DOPPLER_MIN, shift));
}

/** Resolve an occlusion amount from a hook, a literal, or absence (clear). Always clamped to [0, 1]. */
export function resolveOcclusion(
  occlusion: OcclusionHook | number | undefined,
  emitter: Vec3Like,
  listener: Vec3Like
): number {
  if (occlusion === undefined) return 0;
  const raw = typeof occlusion === "function" ? occlusion(emitter, listener) : occlusion;
  if (!Number.isFinite(raw)) return 0;
  return Math.min(1, Math.max(0, raw));
}

/** Gain multiplier for an occlusion amount: fully blocked still leaks 15% (never fully silent). */
export function applyOcclusionToGain(amount: number): number {
  const clamped = Math.min(1, Math.max(0, amount));
  return 1 - 0.85 * clamped;
}

/** Lowpass cutoff for an occlusion amount: clear = 20kHz, fully blocked ≈ 400Hz. */
export function occlusionLowpassFrequency(amount: number): number {
  const clamped = Math.min(1, Math.max(0, amount));
  return 20_000 * Math.pow(400 / 20_000, clamped);
}

export interface PositionalEmitterOptions {
  readonly context: AudioContextLike;
  readonly destination?: AudioNode;
  readonly clip?: AudioClip;
  readonly volume?: number;
  readonly loop?: boolean;
  readonly position?: Vec3Like;
  /** Direction the emitter's cone axis points (panner `orientationX/Y/Z`). */
  readonly orientation?: Vec3Like;
  readonly velocity?: Vec3Like;
  readonly attenuation?: DistanceAttenuationOptions;
  readonly cone?: ConeOptions;
  /** Panner `panningModel` — "HRTF" (default) or "equalpower". */
  readonly panningModel?: PanningModelType;
  readonly doppler?: DopplerOptions & { readonly enabled?: boolean };
  /**
   * Route the emitter through a listener's master input so the master volume
   * and master filter apply. Ignored when `destination` is given.
   *
   * @example
   * import { AudioClip, AudioListener, PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * const listener = new AudioListener({ context });
   * const emitter = new PositionalEmitter({ context, clip, listener });
   */
  readonly listener?: { getInput(): AudioNode };
  /**
   * Filter chain for the voice, placed before the emitter's own gain and panner.
   *
   * @example
   * import { AudioClip, PositionalEmitter, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * const emitter = new PositionalEmitter({ context, clip, filters: [createAudioFilter(context, { type: "highpass", frequency: 200 })] });
   */
  readonly filters?: readonly AudioNode[];
}

export interface PositionalEmitterEvidence {
  readonly kind: "positional-emitter-evidence";
  readonly position: Vec3Like;
  readonly attenuationGain: number;
  /** Cone gain the panner applies (or software applies when headless). */
  readonly coneGain: number;
  /** Effective panner/software distance model for this emitter. */
  readonly distanceModel: DistanceAttenuationModel;
  readonly dopplerShift: number;
  readonly occlusion: number;
  readonly state: AudioSourceState;
  /** False when the context cannot build the panner/filter graph — math is still reported, never faked. */
  readonly connected: boolean;
  /** Failure to build the native panner or occlusion filter, when software attenuation is active. */
  readonly spatializationError?: string;
}

const ZERO_VELOCITY: Vec3Like = { x: 0, y: 0, z: 0 };

/**
 * A positional voice: `AudioSource` (clip + gain) → occlusion lowpass → `SpatialAudio`
 * panner → bus. Reuses both owners instead of forking them; attenuation/doppler math
 * is pure so evidence works headless.
 */
export class PositionalEmitter {
  readonly source: AudioSource;
  private spatialRef: SpatialAudio | undefined;
  private filter: BiquadFilterNode | undefined;
  private spatializationError?: string;
  private untrack?: () => void;
  private readonly baseVolume: number;
  private positionRef: Vec3Like;
  private velocityRef: Vec3Like;
  private orientationRef: Vec3Like;
  private lastListenerPosition: Vec3Like = { x: 0, y: 0, z: 0 };
  private attenuationOptions: DistanceAttenuationOptions;
  private coneOptions: ConeOptions;
  private readonly dopplerOptions: DopplerOptions;
  private readonly dopplerEnabled: boolean;
  private occlusionRef = 0;
  private lastAttenuation = 1;
  private lastCone = 1;
  private lastDoppler = 1;
  private authoredRate = 1;
  private appliedRate: number | null = null;

  constructor(private readonly options: PositionalEmitterOptions) {
    this.baseVolume = options.volume ?? 1;
    this.positionRef = { ...(options.position ?? { x: 0, y: 0, z: 0 }) };
    this.velocityRef = { ...(options.velocity ?? ZERO_VELOCITY) };
    this.orientationRef = { ...(options.orientation ?? { x: 1, y: 0, z: 0 }) };
    this.attenuationOptions = { ...(options.attenuation ?? {}) };
    this.coneOptions = { ...(options.cone ?? {}) };
    this.dopplerOptions = { ...(options.doppler ?? {}) };
    this.dopplerEnabled = options.doppler?.enabled ?? true;
    const output = options.destination ?? options.listener?.getInput() ?? options.context.destination;
    const route = this.createSpatialRoute(options.context, output);
    this.spatialRef = route.spatial;
    this.filter = route.filter;
    this.spatializationError = route.error;
    try {
      this.source = new AudioSource({
        context: options.context,
        destination: this.filter ?? output,
        clip: options.clip,
        loop: options.loop,
        volume: this.baseVolume,
        filters: options.filters
      }, false);
    } catch (error) {
      this.disposeSpatialRoute(this.spatial, this.filter);
      throw error;
    }
    this.trackContext(options.context, output);
  }

  get spatial(): SpatialAudio | undefined { return this.spatialRef; }

  private createSpatialRoute(context: AudioContextLike, output: AudioNode): {
    spatial?: SpatialAudio; filter?: BiquadFilterNode; error?: string;
  } {
    let spatial: SpatialAudio | undefined;
    let filter: BiquadFilterNode | undefined;
    try {
      spatial = new SpatialAudio({
        context,
        destination: output,
        position: this.positionRef,
        orientation: this.orientationRef,
        panningModel: this.spatial?.panner.panningModel ?? this.options.panningModel,
        distanceModel: this.attenuationOptions.model,
        maxDistance: this.attenuationOptions.maxDistance,
        refDistance: this.attenuationOptions.refDistance,
        rolloffFactor: this.attenuationOptions.rolloffFactor,
        coneInnerAngle: this.coneOptions.innerAngle,
        coneOuterAngle: this.coneOptions.outerAngle,
        coneOuterGain: this.coneOptions.outerGain
      });
      filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = this.filter?.frequency.value ?? 20_000;
      filter.connect(spatial.panner);
      return { spatial, filter };
    } catch (error) {
      this.disposeSpatialRoute(spatial, filter);
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  private trackContext(context: AudioContextLike, output: AudioNode): void {
    this.untrack = trackAudioContextRoute(context, (nextContext, ports) => {
      const nextOutput = resolveAudioContextPort(nextContext, ports, output);
      const { spatial, filter, error } = this.createSpatialRoute(nextContext, nextOutput);
      if (this.spatial && !spatial) throw new Error(`Cannot migrate positional audio: ${error}`);
      const cleanup = () => this.disposeSpatialRoute(spatial, filter);
      try {
        const voice = this.source.prepareContextChange(nextContext, ports, filter ?? nextOutput);
        return {
          rollback: () => { try { voice.rollback(); } finally { cleanup(); } },
          commit: () => {
            voice.commit();
            this.disposeSpatialRoute(this.spatial, this.filter);
            this.spatialRef = spatial;
            this.filter = filter;
            this.spatializationError = error;
            this.untrack?.();
            this.trackContext(nextContext, nextOutput);
          }
        };
      } catch (failure) {
        cleanup();
        throw failure;
      }
    });
  }

  /**
   * Direction of the cone axis.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.setOrientation({ x: 0, y: 0, z: -1 });
   * emitter.orientation; // { x: 0, y: 0, z: -1 }
   */
  get orientation(): Vec3Like {
    return { ...this.orientationRef };
  }

  /**
   * Distance at which attenuation starts (panner `refDistance`).
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.setRefDistance(2);
   * emitter.getRefDistance(); // 2
   */
  getRefDistance(): number {
    return this.attenuationOptions.refDistance ?? 1;
  }

  /**
   * Set the reference distance on the live panner and in the reported attenuation.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.setRefDistance(5); // full volume within 5 units
   */
  setRefDistance(value: number): void {
    assertNonNegative(value, "reference distance");
    this.attenuationOptions = { ...this.attenuationOptions, refDistance: value };
    if (this.spatial) this.spatial.panner.refDistance = value;
    this.refreshAttenuation();
  }

  /**
   * How quickly volume falls with distance (panner `rolloffFactor`).
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.getRolloffFactor(); // 1 by default
   */
  getRolloffFactor(): number {
    return this.attenuationOptions.rolloffFactor ?? 1;
  }

  /**
   * Set the roll-off factor on the live panner and in the reported attenuation.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.setRolloffFactor(2); // falls off twice as fast
   */
  setRolloffFactor(value: number): void {
    assertNonNegative(value, "roll-off factor");
    this.attenuationOptions = { ...this.attenuationOptions, rolloffFactor: value };
    if (this.spatial) this.spatial.panner.rolloffFactor = value;
    this.refreshAttenuation();
  }

  /**
   * Distance past which the linear model stops attenuating (panner `maxDistance`).
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.getMaxDistance(); // 10000 by default
   */
  getMaxDistance(): number {
    return this.attenuationOptions.maxDistance ?? 10_000;
  }

  /**
   * Set the maximum distance on the live panner and in the reported attenuation.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.setDistanceModel("linear");
   * emitter.setMaxDistance(40); // silent at 40 units with roll-off 1
   */
  setMaxDistance(value: number): void {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError("Positional emitter maximum distance must be a positive finite number");
    this.attenuationOptions = { ...this.attenuationOptions, maxDistance: value };
    if (this.spatial) this.spatial.panner.maxDistance = value;
    this.refreshAttenuation();
  }

  /**
   * The distance model: "inverse" (default), "linear" or "exponential".
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.getDistanceModel(); // "inverse"
   */
  getDistanceModel(): DistanceAttenuationModel {
    return this.attenuationOptions.model ?? "inverse";
  }

  /**
   * Switch the distance model on the live panner and in the reported attenuation.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.setDistanceModel("exponential");
   */
  setDistanceModel(model: DistanceAttenuationModel): void {
    if (model !== "inverse" && model !== "linear" && model !== "exponential") {
      throw new TypeError(`Unknown distance model "${String(model)}"`);
    }
    this.attenuationOptions = { ...this.attenuationOptions, model };
    if (this.spatial) this.spatial.panner.distanceModel = model;
    this.refreshAttenuation();
  }

  /**
   * Shape the directional cone in one call: full volume inside `innerAngle`
   * degrees, `outerGain` outside `outerAngle` degrees, a linear blend between.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.setOrientation({ x: 0, y: 0, z: -1 });
   * emitter.setDirectionalCone(60, 120, 0.1); // a speaker facing -Z
   */
  setDirectionalCone(innerAngle: number, outerAngle: number, outerGain: number): void {
    if (![innerAngle, outerAngle, outerGain].every(Number.isFinite)) throw new RangeError("Positional emitter cone values must be finite");
    if (outerGain < 0 || outerGain > 1) throw new RangeError("Positional emitter cone outer gain must lie in [0, 1]");
    this.setCone({ innerAngle, outerAngle, outerGain });
  }

  /**
   * The current cone shape with the Web Audio defaults filled in.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.getDirectionalCone(); // { innerAngle: 360, outerAngle: 360, outerGain: 0 }
   */
  getDirectionalCone(): Required<ConeOptions> {
    return {
      innerAngle: this.coneOptions.innerAngle ?? 360,
      outerAngle: this.coneOptions.outerAngle ?? 360,
      outerGain: this.coneOptions.outerGain ?? 0
    };
  }

  /**
   * Replace the voice's filter chain; see `AudioSource.setFilters`.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.setFilters([createAudioFilter(context, { type: "bandpass", frequency: 900 })]);
   */
  setFilters(filters: readonly AudioNode[]): void {
    this.source.setFilters(filters);
  }

  /**
   * The voice's filter chain in signal order.
   *
   * @example
   * import { PositionalEmitter, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const emitter = new PositionalEmitter({ context });
   * emitter.getFilters().length;
   */
  getFilters(): readonly AudioNode[] {
    return this.source.getFilters();
  }

  get position(): Vec3Like {
    return { ...this.positionRef };
  }

  /** Resolved world-space pose after any scene attachment update. */
  get pose(): { readonly position: Vec3Like; readonly orientation: Vec3Like; readonly velocity: Vec3Like } {
    return { position: this.position, orientation: this.orientation, velocity: { ...this.velocityRef } };
  }

  get occlusion(): number {
    return this.occlusionRef;
  }

  get connected(): boolean {
    return this.spatial !== undefined && this.filter !== undefined;
  }

  setPosition(position: Vec3Like): void {
    this.positionRef = { ...position };
    this.spatial?.setPosition(position);
  }

  setVelocity(velocity: Vec3Like): void {
    this.velocityRef = { ...velocity };
  }

  /** Repoint the cone axis; recomputes the cached cone gain against the last listener pose. */
  setOrientation(orientation: Vec3Like): void {
    this.orientationRef = { ...orientation };
    this.spatial?.setOrientation(orientation);
    this.refreshConeGain();
  }

  /** Change the cone shape; recomputes the cached cone gain. */
  setCone(cone: ConeOptions): void {
    this.coneOptions = { ...cone };
    if (this.spatial) {
      if (cone.innerAngle !== undefined) this.spatial.panner.coneInnerAngle = cone.innerAngle;
      if (cone.outerAngle !== undefined) this.spatial.panner.coneOuterAngle = cone.outerAngle;
      if (cone.outerGain !== undefined) this.spatial.panner.coneOuterGain = cone.outerGain;
    }
    this.refreshConeGain();
  }

  setOcclusion(amount: number): void {
    this.occlusionRef = Math.min(1, Math.max(0, amount));
    if (this.filter) {
      this.filter.frequency.value = occlusionLowpassFrequency(this.occlusionRef);
    }
    this.applyGain();
  }

  /**
   * Recompute attenuation + cone + doppler against the listener and push them
   * into the live graph (gain, playback rate, filter). Pure math runs even when
   * headless.
   */
  update(listenerPosition: Vec3Like, listenerVelocity: Vec3Like = ZERO_VELOCITY): PositionalEmitterEvidence {
    this.lastListenerPosition = { ...listenerPosition };
    const distance = Math.hypot(
      this.positionRef.x - listenerPosition.x,
      this.positionRef.y - listenerPosition.y,
      this.positionRef.z - listenerPosition.z
    );
    this.lastAttenuation = computeDistanceAttenuation(distance, this.attenuationOptions);
    this.lastCone = computeConeGain(this.positionRef, this.orientationRef, listenerPosition, this.coneOptions);
    this.lastDoppler = this.dopplerEnabled
      ? computeDopplerShift(this.positionRef, this.velocityRef, listenerPosition, listenerVelocity, this.dopplerOptions)
      : 1;
    if (this.dopplerEnabled) {
      // A rate set on the voice since the last update is the new authored rate; doppler scales it rather than replacing it.
      const current = this.source.playbackRate;
      if (this.appliedRate === null || Math.abs(current - this.appliedRate) > 1e-9) this.authoredRate = current;
      this.appliedRate = this.authoredRate * this.lastDoppler;
      this.source.setPlaybackRate(this.appliedRate, 50);
    }
    this.applyGain();
    return this.evidence();
  }

  /** The authored playback rate; with doppler enabled the voice runs at this rate times the last doppler shift. */
  get playbackRate(): number {
    return this.dopplerEnabled ? (this.appliedRate === null ? this.source.playbackRate : this.authoredRate) : this.source.playbackRate;
  }

  /**
   * Set the authored playback rate. With doppler enabled the voice gets this
   * rate times the last doppler shift, and later updates keep scaling it.
   *
   * @example
   * import { AudioContextManager, PositionalEmitter } from "@aura3d/engine/audio";
   *
   * const emitter = new PositionalEmitter({ context: AudioContextManager.shared().context, velocity: { x: -10, y: 0, z: 0 } });
   * emitter.setPlaybackRate(1.5);
   * emitter.update({ x: 0, y: 0, z: 0 }); // the voice runs at 1.5 × the doppler shift
   * emitter.playbackRate; // 1.5
   */
  setPlaybackRate(rate: number, rampMs = 0): void {
    if (!this.dopplerEnabled) { this.source.setPlaybackRate(rate, rampMs); return; }
    this.source.setPlaybackRate(rate * this.lastDoppler, rampMs);
    this.authoredRate = rate;
    this.appliedRate = rate * this.lastDoppler;
  }

  play(when = 0): void {
    this.source.play(when);
  }

  stop(when = 0): void {
    this.source.stop(when);
  }

  evidence(): PositionalEmitterEvidence {
    return {
      kind: "positional-emitter-evidence",
      position: { ...this.positionRef },
      attenuationGain: this.lastAttenuation,
      coneGain: this.lastCone,
      distanceModel: this.attenuationOptions.model ?? "inverse",
      dopplerShift: this.lastDoppler,
      occlusion: this.occlusionRef,
      state: this.source.state,
      connected: this.connected,
      ...(this.spatializationError === undefined ? {} : { spatializationError: this.spatializationError })
    };
  }

  dispose(): void {
    this.untrack?.();
    this.untrack = undefined;
    try {
      this.source.dispose();
    } finally {
      const spatial = this.spatialRef;
      const filter = this.filter;
      this.spatialRef = undefined;
      this.filter = undefined;
      this.disposeSpatialRoute(spatial, filter);
    }
  }

  private disposeSpatialRoute(spatial: SpatialAudio | undefined, filter: BiquadFilterNode | undefined): void {
    if (filter && spatial) disconnectAudioLink([filter, spatial.panner]);
    spatial?.dispose();
  }

  private refreshAttenuation(): void {
    const distance = Math.hypot(
      this.positionRef.x - this.lastListenerPosition.x,
      this.positionRef.y - this.lastListenerPosition.y,
      this.positionRef.z - this.lastListenerPosition.z
    );
    this.lastAttenuation = computeDistanceAttenuation(distance, this.attenuationOptions);
    this.applyGain();
  }

  private refreshConeGain(): void {
    this.lastCone = computeConeGain(this.positionRef, this.orientationRef, this.lastListenerPosition, this.coneOptions);
    this.applyGain();
  }

  /**
   * AU-02 / C10 — distance and cone attenuation are applied EXACTLY ONCE.
   *
   * Connected: the `PannerNode` owns them — `SpatialAudio` mirrors
   * `distanceModel`/`refDistance`/`maxDistance`/`rolloffFactor` and the cone
   * params onto the panner, so the software gain carries only
   * `volume × occlusion` (occlusion is ours; the panner cannot do it).
   * Previously the software gain multiplied `attenuationGain` on top of the
   * panner's own inverse-model gain — the C10 double attenuation.
   *
   * Headless (no panner/filter could be built): the software gain applies the
   * same formulas itself, so the emitter still attenuates rather than playing
   * full volume with `connected: false`.
   */
  private applyGain(): void {
    const occlusionGain = applyOcclusionToGain(this.occlusionRef);
    const spatialGain = this.connected ? 1 : this.lastAttenuation * this.lastCone;
    this.source.setVolume(this.baseVolume * spatialGain * occlusionGain);
  }
}

function assertNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`Positional emitter ${name} must be a non-negative finite number`);
}
