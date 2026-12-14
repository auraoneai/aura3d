import type { AudioContextLike } from "./AudioContextManager";
import { resolveAudioContextPort, trackAudioContextRoute } from "./audioContextRoutes";
import { replaceAudioLinks, validateAudioFilter, type AudioLink } from "./audioGraphLinks";
import { syncListener, type ListenerLike } from "./game-sound/listenerSync";

export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface AudioListenerOptions {
  /**
   * Bind a live context so `setTransform` also writes into `context.listener`
   * (the native Web Audio listener) through `syncListener` — the shared frame
   * driver. Without a context the pose is stored only (headless-safe).
   */
  readonly context?: AudioContextLike;
  /**
   * Initial master volume, a linear gain applied to everything routed through `getInput()`.
   *
   * @example
   * import { AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const listener = new AudioListener({ context, masterVolume: 0.8 });
   */
  readonly masterVolume?: number;
}

/**
 * AU-01: the listener pose owner. `setTransform` stores the pose and, when a
 * context is bound, pushes it into `ctx.listener` via `syncListener`
 * (`positionX…upZ` AudioParams where they exist, `setPosition`/`setOrientation`
 * legacy fallback otherwise). `SceneAudioBridge.update()` keeps calling
 * `setTransform` per frame, so the native listener follows the bound node.
 */
export class AudioListener {
  position: Vec3Like = { x: 0, y: 0, z: 0 };
  forward: Vec3Like = { x: 0, y: 0, z: -1 };
  up: Vec3Like = { x: 0, y: 1, z: 0 };

  private context?: AudioContextLike;
  private untrack?: () => void;
  private masterGain?: GainNode;
  private masterVolumeRef = 1;
  private masterFilter?: AudioNode;
  private lastTransformTime?: number;
  private timeDeltaRef = 0;

  constructor(options: AudioListenerOptions = {}) {
    this.context = options.context;
    if (options.masterVolume !== undefined) this.masterVolumeRef = validateMasterVolume(options.masterVolume);
    this.trackContext();
  }

  private trackContext(): void {
    if (!this.context || this.untrack) return;
    const previous = this.context;
    this.untrack = trackAudioContextRoute(previous, (context, ports) => {
      const oldGain = this.masterGain;
      const nextFilter = this.masterFilter && resolveAudioContextPort(context, ports, this.masterFilter);
      const gain = oldGain && context.createGain();
      const nextLinks: AudioLink[] = gain ? (nextFilter
        ? [[gain, nextFilter], [nextFilter, context.destination]]
        : [[gain, context.destination]]) : [];
      if (gain && oldGain) {
        gain.gain.value = this.masterVolumeRef;
        replaceAudioLinks([], nextLinks);
        ports.set(oldGain, gain);
      }
      return {
        rollback: () => replaceAudioLinks(nextLinks, []),
        commit: () => {
          if (oldGain) replaceAudioLinks(this.filterLinks(oldGain, previous.destination), []);
          this.context = context;
          this.masterGain = gain;
          this.masterFilter = nextFilter;
          this.lastTransformTime = undefined;
          this.timeDeltaRef = 0;
          this.untrack?.();
          this.untrack = undefined;
          this.trackContext();
          this.sync();
        }
      };
    }, true);
  }

  /**
   * The master input: connect sounds here (or pass `listener` to `AudioSource`
   * / `PositionalEmitter`) so the master volume and master filter apply to
   * them. The path is input gain, then the optional filter, then the context
   * destination. Created on first use; needs a bound context.
   *
   * @example
   * import { AudioSource, AudioClip, AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * const listener = new AudioListener({ context });
   * const source = new AudioSource({ context, clip, destination: listener.getInput() });
   */
  getInput(): GainNode {
    this.trackContext();
    if (!this.masterGain) {
      if (!this.context) throw new Error("AudioListener needs a context to create its master input");
      const gain = this.context.createGain();
      gain.gain.value = this.masterVolumeRef;
      gain.connect(this.context.destination);
      this.masterGain = gain;
    }
    return this.masterGain;
  }

  /**
   * Master volume as a linear gain; 1 is unchanged, 0 is silent.
   *
   * @example
   * import { AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const listener = new AudioListener({ context });
   * listener.setMasterVolume(0.25);
   * listener.getMasterVolume(); // 0.25
   */
  getMasterVolume(): number {
    return this.masterVolumeRef;
  }

  /**
   * Set the master volume. With `rampSeconds` the gain approaches the value
   * smoothly (time constant `rampSeconds / 3`) to avoid a click; without it
   * the change is immediate. The value is stored even before a context is bound.
   *
   * @example
   * import { AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const listener = new AudioListener({ context });
   * listener.setMasterVolume(0, 0.3); // fade everything out over about 0.3 s
   */
  setMasterVolume(value: number, rampSeconds = 0): void {
    validateMasterVolume(value);
    if (!Number.isFinite(rampSeconds) || rampSeconds < 0) throw new RangeError("Audio listener volume ramp must be a non-negative finite number");
    this.masterVolumeRef = value;
    if (!this.context) return;
    const param = this.getInput().gain;
    const now = this.context.currentTime;
    if (rampSeconds > 0 && typeof param.setTargetAtTime === "function") {
      param.setTargetAtTime(value, now, rampSeconds / 3);
    } else if (typeof param.setValueAtTime === "function") {
      // A plain value write does not replace an earlier scheduled ramp.
      param.cancelScheduledValues?.(now);
      param.setValueAtTime(value, now);
    } else {
      param.value = value;
    }
  }

  /**
   * The master filter, or undefined when the master input feeds the destination directly.
   *
   * @example
   * import { AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const listener = new AudioListener({ context });
   * listener.getFilter(); // undefined until setFilter is called
   */
  getFilter(): AudioNode | undefined {
    return this.masterFilter;
  }

  /**
   * Insert one filter between the master input and the destination, replacing
   * any earlier one. The node is borrowed and is not disposed by the listener.
   *
   * @example
   * import { AudioListener, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const listener = new AudioListener({ context });
   * listener.setFilter(createAudioFilter(context, { type: "lowpass", frequency: 500 })); // underwater
   */
  setFilter(filter: AudioNode): void {
    if (!filter || typeof filter.connect !== "function" || typeof filter.disconnect !== "function") {
      throw new TypeError("Audio listener filter must be an audio node");
    }
    if (!this.context) throw new Error("AudioListener needs a context to route a filter");
    const destination = this.context.destination;
    validateAudioFilter(filter, destination.context ?? this.context);
    const input = this.getInput();
    if (this.masterFilter === filter) return;
    replaceAudioLinks(this.filterLinks(input, destination), [[input, filter], [filter, destination]]);
    this.masterFilter = filter;
  }

  /**
   * Remove the master filter and reconnect the master input to the destination.
   *
   * @example
   * import { AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const listener = new AudioListener({ context });
   * listener.removeFilter();
   */
  removeFilter(): void {
    if (!this.masterFilter || !this.context || !this.masterGain) return;
    const destination = this.context.destination;
    replaceAudioLinks(this.filterLinks(this.masterGain, destination), [[this.masterGain, destination]]);
    this.masterFilter = undefined;
  }

  /**
   * Seconds on the context clock between the two most recent `setTransform`
   * calls; 0 before the second call or without a context. Useful for deriving
   * a listener velocity or matching a smoothing time to the frame interval.
   *
   * @example
   * import { AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const listener = new AudioListener({ context });
   * const camera = { position: { x: 0, y: 1.6, z: 0 } };
   * listener.setTransform(camera.position);
   * const frameSeconds = listener.timeDelta;
   */
  get timeDelta(): number {
    return this.timeDeltaRef;
  }

  /**
   * Disconnect the master input and filter. The context and the filter node are borrowed and left alone.
   *
   * @example
   * import { AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const listener = new AudioListener({ context });
   * listener.dispose();
   */
  dispose(): void {
    this.untrack?.();
    this.untrack = undefined;
    if (this.masterGain && this.context) replaceAudioLinks(this.filterLinks(this.masterGain, this.context.destination), []);
    this.masterGain = undefined;
    this.masterFilter = undefined;
  }

  private filterLinks(input: AudioNode, destination: AudioNode): AudioLink[] {
    const filter = this.masterFilter;
    return filter ? [[input, filter], [filter, destination]] : [[input, destination]];
  }

  /** The native `ctx.listener` this pose writes into, when a context is bound. */
  get nativeListener(): ListenerLike | undefined {
    // Same access pattern as `GameSoundEngine.setListener` — `AudioContextLike`
    // stays minimal, so the real-context `listener` is reached through a cast.
    return (this.context as unknown as { listener?: ListenerLike } | undefined)?.listener;
  }

  setTransform(position: Vec3Like, forward: Vec3Like = this.forward, up: Vec3Like = this.up): void {
    this.trackContext();
    this.position = { ...position };
    this.forward = { ...forward };
    this.up = { ...up };
    const now = this.context?.currentTime;
    if (now !== undefined) {
      this.timeDeltaRef = this.lastTransformTime === undefined ? 0 : Math.max(0, now - this.lastTransformTime);
      this.lastTransformTime = now;
    }
    this.sync();
  }

  /**
   * Push the stored pose into `ctx.listener`. Returns the path taken —
   * "audioparam", "legacy", or "none" when no context/listener is bound.
   * Safe to call every frame; `syncListener` ramps with τ = 20 ms.
   */
  sync(): "audioparam" | "legacy" | "none" {
    const listener = this.nativeListener;
    if (!listener) return "none";
    return syncListener(listener, this.context?.currentTime ?? 0, {
      position: this.position,
      forward: this.forward,
      up: this.up
    });
  }
}

function validateMasterVolume(value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError("Audio listener master volume must be a non-negative finite number");
  return value;
}
