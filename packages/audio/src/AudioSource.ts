import type { AudioClip } from "./AudioClip";
import type { AudioContextLike } from "./AudioContextManager";
import { resolveAudioContextPort, trackAudioContextRoute, type AudioContextRouteChange } from "./audioContextRoutes";
import { disconnectAudioLink, replaceAudioLinks, validateAudioFilter, type AudioLink } from "./audioGraphLinks";
import {
  createMediaElementAudioSourceAdapter,
  createMediaStreamAudioSourceAdapter,
  createExternalAudioNodeAdapter,
  type AudioSourceAdapter
} from "./AudioSourceAdapters";

/** What feeds an `AudioSource`: a decoded clip, or an input the source does not transport. */
export type AudioSourceInputKind = "empty" | "buffer" | "media-element" | "media-stream" | "node";

export type AudioSourceState = "idle" | "playing" | "paused" | "stopped";

export interface AudioSourceOptions {
  /** The context, destination and clip are borrowed; the source owns its gain and buffer nodes. */
  readonly context: AudioContextLike;
  readonly destination?: AudioNode;
  readonly clip?: AudioClip;
  readonly loop?: boolean;
  /** Seconds into the buffer. An end of zero means the clip's end, as in Web Audio. */
  readonly loopStart?: number;
  readonly loopEnd?: number;
  /** Playback pitch offset in cents. */
  readonly detune?: number;
  readonly volume?: number;
  /**
   * Filter chain inserted between the voice and its gain, in order. The nodes
   * are borrowed: the source connects and disconnects them but never disposes them.
   *
   * @example
   * import { AudioSource, AudioClip, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * const lowpass = createAudioFilter(context, { type: "lowpass", frequency: 800 });
   * const source = new AudioSource({ context, clip, filters: [lowpass] });
   */
  readonly filters?: readonly AudioNode[];
  /**
   * Start playing as soon as a clip is present: at construction when `clip` is
   * given, and on every later `setClip`.
   *
   * @example
   * import { AudioSource, AudioClip, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * const source = new AudioSource({ context, autoplay: true });
   * source.setClip(clip); // starts immediately
   */
  readonly autoplay?: boolean;
  /**
   * Called when a voice reaches its natural end (not on `stop()` or `pause()`).
   *
   * @example
   * import { AudioSource, AudioClip, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * const source = new AudioSource({ context, clip, onEnded: () => console.log("done") });
   */
  readonly onEnded?: () => void;
  /**
   * Route the output through a listener's master input, so the listener's
   * master volume and filter apply. Ignored when `destination` is given.
   *
   * @example
   * import { AudioSource, AudioClip, AudioListener, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * const listener = new AudioListener({ context });
   * const source = new AudioSource({ context, clip, listener });
   * listener.setMasterVolume(0.5);
   */
  readonly listener?: { getInput(): AudioNode };
}

/** A reusable decoded-buffer voice. It does not own or close its context, destination or clip. */
export class AudioSource {
  clip?: AudioClip;
  private gainRef: GainNode;
  private destination: AudioNode;
  private untrack?: () => void;

  private stateRef: AudioSourceState = "idle";
  private node?: AudioBufferSourceNode;
  private activeClip?: AudioClip;
  private disposed = false;
  private loopRef: boolean;
  private loopStartRef: number;
  private loopEndRef: number;
  private playbackRateRef = 1;
  private detuneRef: number;
  private offsetSeconds = 0;
  /** Unconsumed buffer seconds of an active sprite; undefined means unrestricted. */
  private spriteRemaining?: number;
  private startedAt = 0;
  private anchorTime = 0;
  private activeStarted = false;
  private sourceStartOffset = 0;
  private loopEntered = false;
  // Resuming after the loop's end needs a non-looping node: Web Audio clamps
  // a looping node's start offset to loopEnd and would otherwise rewind it.
  private suppressLoopOnResume = false;
  private scheduledStop?: number;
  private rateStart = 1;
  private rateTarget = 1;
  private rateChangedAt = 0;
  private rateTimeConstant = 0;
  /** Whether the current node's rate parameter has a scheduled timeline. */
  private rateAutomated = false;
  private filtersRef: AudioNode[] = [];
  private external?: AudioSourceAdapter;
  private stream?: MediaStream;
  private inputKindRef: AudioSourceInputKind = "empty";
  /**
   * Start playing whenever a clip is assigned with `setClip`.
   *
   * @example
   * import { AudioSource, AudioClip, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * const source = new AudioSource({ context });
   * source.autoplay = true;
   * source.setClip(clip);
   */
  autoplay: boolean;
  /**
   * Called when a voice reaches its natural end (not on `stop()` or `pause()`).
   *
   * @example
   * import { AudioSource, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * const nextTrack = (): void => console.log("play the next track");
   * source.onEnded = () => nextTrack();
   */
  onEnded?: () => void;

  constructor(private options: AudioSourceOptions, trackContext = true) {
    this.clip = options.clip;
    this.loopRef = options.loop ?? false;
    this.loopStartRef = options.loopStart ?? 0;
    this.loopEndRef = options.loopEnd ?? 0;
    validateLoop(this.loopStartRef, this.loopEndRef, this.clip?.duration);
    this.detuneRef = validateDetune(options.detune ?? 0);
    const volume = validateVolume(options.volume ?? 1);
    this.gainRef = options.context.createGain();
    this.gain.gain.value = volume;
    this.destination = options.destination ?? options.listener?.getInput() ?? options.context.destination;
    this.gain.connect(this.destination);
    this.autoplay = options.autoplay ?? false;
    this.onEnded = options.onEnded;
    if (this.clip) this.inputKindRef = "buffer";
    try {
      if (options.filters && options.filters.length > 0) this.setFilters(options.filters);
      if (this.autoplay && this.clip) this.play();
      if (trackContext) this.trackContext();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get gain(): GainNode { return this.gainRef; }

  private trackContext(): void {
    this.untrack = trackAudioContextRoute(this.options.context, (context, ports) => this.prepareContextChange(context, ports));
  }

  /** @internal Prepare a replacement voice without touching the current graph. */
  prepareContextChange(context: AudioContextLike, ports: ReadonlyMap<AudioNode, AudioNode>, output?: AudioNode): AudioContextRouteChange {
    if (this.external && !this.stream) throw new Error("Cannot replace audio context while a source uses a media element or external node");
    const filters = this.filtersRef.map((node) => resolveAudioContextPort(context, ports, node));
    const destination = output ?? resolveAudioContextPort(context, ports, this.destination);
    const volume = this.volume;
    const replacement = new AudioSource({
      context, destination, filters, clip: this.clip, loop: this.loopRef,
      loopStart: this.loopStartRef, loopEnd: this.loopEndRef, detune: this.detuneRef, volume: 0
    }, false);
    try {
      replacement.playbackRateRef = this.playbackRateRef;
      replacement.stateRef = this.stateRef;
      const now = this.options.context.currentTime;
      const position = this.positionAt(now);
      replacement.offsetSeconds = position.position;
      replacement.activeStarted = position.started;
      replacement.loopEntered = position.loopEntered;
      replacement.rateStart = this.stateRef === "paused" ? this.rateStart : this.rateAt(now);
      replacement.rateTarget = this.rateTarget;
      replacement.rateTimeConstant = this.rateTimeConstant;
      replacement.spriteRemaining = this.spriteRemaining === undefined ? undefined : Math.max(0, this.spriteRemaining - position.consumed);
      if (this.stream) {
        replacement.setMediaStreamSource(this.stream);
      } else if (this.stateRef === "playing" && this.activeClip) {
        if (replacement.spriteRemaining === 0 || position.position >= this.activeClip.duration ||
            (this.scheduledStop !== undefined && this.scheduledStop <= now)) {
          replacement.stop();
        } else {
          replacement.stateRef = "paused";
          replacement.clip = this.activeClip;
          replacement.play(context.currentTime + Math.max(0, this.startedAt - now));
          replacement.clip = this.clip;
          if (this.scheduledStop !== undefined) replacement.stop(context.currentTime + this.scheduledStop - now);
        }
      }
    } catch (error) {
      replacement.dispose();
      throw error;
    }
    return {
      rollback: () => replacement.dispose(),
      commit: () => {
        const tracked = this.untrack !== undefined;
        const { autoplay, onEnded } = this;
        this.dispose();
        Object.assign(this, replacement, { autoplay, onEnded });
        if (this.node) this.bindEnded(this.node);
        if (tracked) this.trackContext();
        this.gain.gain.value = volume;
      }
    };
  }

  /**
   * False when the input is a media element, a media stream or an external
   * node: `play()`, `pause()` and `stop()` then leave the input alone, because
   * its transport belongs to the element, the stream or the node's owner.
   *
   * @example
   * import { AudioSource, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * const video = document.querySelector("video")!;
   * source.setMediaElementSource(video);
   * source.hasPlaybackControl; // false: call video.play() yourself
   */
  get hasPlaybackControl(): boolean {
    return this.external === undefined;
  }

  /**
   * What currently feeds this source.
   *
   * @example
   * import { AudioSource, AudioClip, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const clip = new AudioClip({ buffer });
   * new AudioSource({ context, clip }).inputKind; // "buffer"
   */
  get inputKind(): AudioSourceInputKind {
    return this.inputKindRef;
  }

  /**
   * Current value of the output gain.
   *
   * @example
   * import { AudioSource, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * source.setVolume(0.4);
   * source.volume; // 0.4
   */
  get volume(): number {
    return this.gain.gain.value;
  }

  /**
   * The filter chain between the voice and its gain, in signal order.
   *
   * @example
   * import { AudioSource, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * source.getFilters().length; // 0 until setFilters or setFilter is called
   */
  getFilters(): readonly AudioNode[] {
    return [...this.filtersRef];
  }

  /**
   * Replace the filter chain. The signal runs input, then each filter in
   * order, then the gain. Works while playing: the live voice is re-routed.
   * An empty list removes every filter. The nodes are borrowed.
   *
   * @example
   * import { AudioSource, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * const highpass = createAudioFilter(context, { type: "highpass", frequency: 300 });
   * const notch = createAudioFilter(context, { type: "notch", frequency: 1000, Q: 8 });
   * source.setFilters([highpass, notch]);
   */
  setFilters(filters: readonly AudioNode[]): void {
    this.assertAlive();
    for (const filter of filters) {
      if (!filter || typeof filter.connect !== "function" || typeof filter.disconnect !== "function") {
        throw new TypeError("Audio source filters must be audio nodes");
      }
      validateAudioFilter(filter, this.gain.context ?? this.options.context);
    }
    if (new Set(filters).size !== filters.length) throw new TypeError("Audio source filters must not repeat a node");
    const next = [...filters];
    replaceAudioLinks(this.filterLinks(this.filtersRef), this.filterLinks(next));
    this.filtersRef = next;
  }

  /**
   * The first filter of the chain, or undefined when there is none.
   *
   * @example
   * import { AudioSource, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const lowpass = createAudioFilter(context, { type: "lowpass", frequency: 800 });
   * const source = new AudioSource({ context });
   * source.setFilter(lowpass);
   * source.getFilter() === lowpass; // true
   */
  getFilter(): AudioNode | undefined {
    return this.filtersRef[0];
  }

  /**
   * Use one filter (or none) as the whole chain.
   *
   * @example
   * import { AudioSource, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * source.setFilter(createAudioFilter(context, { type: "bandpass", frequency: 1200, Q: 2 }));
   * source.setFilter(undefined); // direct again
   */
  setFilter(filter: AudioNode | undefined): void {
    this.setFilters(filter ? [filter] : []);
  }

  /**
   * Assign the clip to play. Releases a media element, stream or node input,
   * stops the current voice, and starts playing when `autoplay` is set.
   *
   * @example
   * import { AudioSource, AudioClip, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
   * const source = new AudioSource({ context });
   * source.setClip(new AudioClip({ buffer }));
   * source.play();
   */
  setClip(clip: AudioClip | undefined): void {
    this.assertAlive();
    this.releaseExternal();
    this.stop();
    this.clip = clip;
    this.inputKindRef = clip ? "buffer" : "empty";
    if (clip && this.autoplay) this.play();
  }

  /**
   * Feed the source from an `<audio>` or `<video>` element. The element keeps
   * its own transport (`hasPlaybackControl` becomes false); volume, filters
   * and routing still apply. An element can belong to one context only.
   *
   * @example
   * import { AudioSource, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * source.setMediaElementSource(document.querySelector("video")!);
   * source.setFilter(createAudioFilter(context, { type: "lowpass", frequency: 2000 }));
   */
  setMediaElementSource(element: HTMLMediaElement): void {
    this.assertAlive();
    this.adoptExternal("media-element", () => createMediaElementAudioSourceAdapter({
      context: this.options.context,
      element,
      destination: this.chainHead()
    }));
  }

  /**
   * Feed the source from a `MediaStream` such as a microphone. The stream's
   * tracks are borrowed and are not stopped when the source is disposed.
   *
   * @example
   * import { AudioSource, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
   * source.setMediaStreamSource(stream);
   */
  setMediaStreamSource(stream: MediaStream): void {
    this.assertAlive();
    this.adoptExternal("media-stream", () => createMediaStreamAudioSourceAdapter({
      context: this.options.context,
      stream,
      destination: this.chainHead()
    }));
    this.stream = stream;
  }

  /**
   * Feed the source from any audio node, for example an oscillator. The node
   * is borrowed: start and stop it yourself.
   *
   * @example
   * import { AudioSource, AudioContextManager } from "@aura3d/engine/audio";
   *
   * const context = AudioContextManager.shared().context;
   * const source = new AudioSource({ context });
   * const nativeContext = context as unknown as AudioContext; // in a browser the managed context is a real AudioContext
   * const oscillator = nativeContext.createOscillator();
   * source.setNodeSource(oscillator);
   * oscillator.start();
   */
  setNodeSource(node: AudioNode): void {
    this.assertAlive();
    this.adoptExternal("node", () => createExternalAudioNodeAdapter({
      context: this.options.context,
      node,
      destination: this.chainHead()
    }));
  }

  get state(): AudioSourceState {
    return this.stateRef;
  }

  get loop(): boolean { return this.loopRef; }
  set loop(value: boolean) {
    this.assertAlive();
    this.capture(this.options.context.currentTime);
    this.loopRef = value;
    this.suppressLoopOnResume = value && this.suppressLoopOnResume;
    if (!value) this.loopEntered = false;
    if (this.node) this.node.loop = value && !this.suppressLoopOnResume;
  }

  get loopStart(): number { return this.loopStartRef; }
  get loopEnd(): number { return this.loopEndRef; }

  /** Update the loop in buffer seconds; zero end selects the clip duration. */
  setLoopRegion(start: number, end = 0): void {
    this.assertAlive();
    validateLoop(start, end, (this.activeClip ?? this.clip)?.duration);
    this.capture(this.options.context.currentTime);
    this.loopStartRef = start;
    this.loopEndRef = end;
    if (this.node) {
      this.node.loopStart = start;
      this.node.loopEnd = end;
      if (this.suppressLoopOnResume && this.offsetSeconds < (end || this.activeClip?.duration || 0)) {
        this.suppressLoopOnResume = false;
        this.node.loop = this.loopRef;
      }
    }
  }

  /** Configured playback-rate target. Assigning it is equivalent to an immediate rate change. */
  get playbackRate(): number { return this.playbackRateRef; }
  set playbackRate(rate: number) { this.setPlaybackRate(rate); }

  /** Estimated continuous-clock position in buffer seconds, excluding render-quantum rounding. */
  get positionSeconds(): number {
    return this.positionAt(this.options.context.currentTime).position;
  }

  get detune(): number { return this.detuneRef; }
  set detune(cents: number) { this.setDetune(cents); }

  /** Apply detune in cents to the active voice and retain it for subsequent plays. */
  setDetune(cents: number): void {
    this.assertAlive();
    validateDetune(cents);
    if (this.node && !this.node.detune && cents !== 0) throw new Error("Audio context does not support source detune");
    this.capture(this.options.context.currentTime);
    this.detuneRef = cents;
    const param = this.node?.detune;
    if (param) param.value = cents;
  }

  /**
   * Ramps the running source with Web Audio's exponential target curve
   * (τ = rampMs/3). Position integrates that curve rather than assuming the
   * destination rate applied for the whole interval.
   */
  setPlaybackRate(rate: number, rampMs = 0): void {
    this.assertAlive();
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new RangeError("Audio source playback rate must be a positive finite number");
    }
    if (!Number.isFinite(rampMs) || rampMs < 0) throw new RangeError("Audio source rate ramp must be a non-negative finite number");
    const now = this.options.context.currentTime;
    this.capture(now);
    const currentRate = this.rateAt(now);
    const priorRamp = this.rateTimeConstant > 0;
    this.playbackRateRef = rate;
    const param = this.node?.playbackRate;
    if (param && priorRamp) {
      param.cancelScheduledValues?.(now);
    }
    if (param && rampMs > 0 && typeof param.setTargetAtTime === "function") {
      if (priorRamp) param.setValueAtTime?.(currentRate, now);
      this.rateStart = currentRate;
      this.rateTarget = rate;
      this.rateChangedAt = now;
      this.rateTimeConstant = rampMs / 3000;
      param.setTargetAtTime(rate, now, this.rateTimeConstant);
      this.rateAutomated = true;
    } else {
      this.rateStart = rate;
      this.rateTarget = rate;
      this.rateChangedAt = now;
      this.rateTimeConstant = 0;
      if (param) {
        // A past automation event continues to determine AudioParam's value;
        // assigning `.value` cannot reliably replace a running target curve.
        if (this.rateAutomated && typeof param.setValueAtTime === "function") param.setValueAtTime(rate, now);
        else param.value = rate;
      }
    }
  }

  /** `when` is an absolute AudioContext time; zero starts immediately. */
  play(when = 0): void {
    this.assertAlive();
    if (this.external) return;
    if (!this.clip) throw new Error("Cannot play an AudioSource without an AudioClip");
    if (!Number.isFinite(when) || when < 0) throw new RangeError("Audio source start time must be a non-negative finite number");
    validateLoop(this.loopStartRef, this.loopEndRef, this.clip.duration);
    const resumeRamp = this.stateRef === "paused" && this.rateTimeConstant > 0;
    const heldRate = resumeRamp ? this.rateStart : this.playbackRateRef;
    const heldTimeConstant = this.rateTimeConstant;
    const wasStarted = this.activeStarted;
    const wasInLoop = this.loopEntered;
    const source = this.options.context.createBufferSource();
    if (!source.detune && this.detuneRef !== 0) throw new Error("Audio context does not support source detune");
    this.stopNode();
    source.buffer = this.clip.buffer;
    const offset = Math.min(this.offsetSeconds, Math.max(0, this.clip.duration - Number.EPSILON));
    this.suppressLoopOnResume = this.stateRef === "paused" && wasStarted && this.loopRef && !wasInLoop &&
      offset >= (this.loopEndRef || this.clip.duration);
    source.loop = this.loopRef && !this.suppressLoopOnResume;
    source.loopStart = this.loopStartRef;
    source.loopEnd = this.loopEndRef;
    if (source.playbackRate) source.playbackRate.value = heldRate;
    if (source.detune) source.detune.value = this.detuneRef;
    source.connect(this.chainHead());
    const now = this.options.context.currentTime;
    this.startedAt = Math.max(now, when);
    this.anchorTime = now;
    this.offsetSeconds = offset;
    this.activeStarted = false;
    this.sourceStartOffset = offset;
    this.loopEntered = false;
    this.activeClip = this.clip;
    this.rateStart = heldRate;
    this.rateTarget = this.playbackRateRef;
    this.rateChangedAt = now;
    this.rateTimeConstant = resumeRamp && typeof source.playbackRate?.setTargetAtTime === "function" ? heldTimeConstant : 0;
    this.rateAutomated = this.rateTimeConstant > 0;
    if (this.rateTimeConstant > 0) source.playbackRate.setTargetAtTime(this.rateTarget, now, this.rateTimeConstant);
    else if (source.playbackRate) {
      source.playbackRate.value = this.playbackRateRef;
      this.rateStart = this.playbackRateRef;
    }
    this.scheduledStop = undefined;
    this.bindEnded(source);
    this.node = source;
    this.stateRef = "playing";
    try {
      if (this.spriteRemaining === undefined) source.start(when, offset);
      else source.start(when, offset, this.spriteRemaining);
    } catch (error) {
      source.onended = null;
      this.node = undefined;
      this.rateAutomated = false;
      this.activeClip = undefined;
      this.stateRef = "stopped";
      this.offsetSeconds = 0;
      this.spriteRemaining = undefined;
      // A failed start must not leave an owned connection or replace the
      // original start error with a secondary disconnect failure.
      try { source.disconnect(); } catch { /* preserve the start error */ }
      throw error;
    }
  }

  /** An immediate stop clears the position; a future stop remains connected until onended. */
  stop(when = 0): void {
    if (this.disposed) return;
    if (!Number.isFinite(when) || when < 0) throw new RangeError("Audio source stop time must be a non-negative finite number");
    if (this.node && when > this.options.context.currentTime) {
      const source = this.node;
      // Only change the estimated deadline after the native node accepts it.
      // A failed replacement must retain any previously accepted stop time.
      source.stop(when);
      if (this.node === source) this.scheduledStop = when;
      return;
    }
    try {
      this.stopNode();
    } finally {
      this.offsetSeconds = 0;
      this.spriteRemaining = undefined;
      if (this.stateRef !== "idle") this.stateRef = "stopped";
    }
  }

  pause(): void {
    this.assertAlive();
    if (!this.node || this.stateRef !== "playing") return;
    const now = this.options.context.currentTime;
    if (this.scheduledStop !== undefined && now >= this.scheduledStop) {
      this.stop();
      return;
    }
    this.capture(now);
    if (this.spriteRemaining === 0 || (this.activeClip && this.offsetSeconds >= this.activeClip.duration &&
        (!this.loopRef || !this.loopEntered))) {
      this.stop();
      return;
    }
    this.rateStart = this.rateAt(now);
    this.rateChangedAt = now;
    this.stopNode();
    this.stateRef = "paused";
  }

  resume(): void {
    this.assertAlive();
    if (this.stateRef === "paused") this.play();
  }

  playSprite(offsetSeconds: number, durationSeconds: number, when = 0): void {
    this.assertAlive();
    if (!this.clip) throw new Error("Cannot play an audio sprite without an AudioClip");
    if (!Number.isFinite(offsetSeconds) || offsetSeconds < 0 || offsetSeconds >= this.clip.duration) throw new RangeError("Audio sprite offset must fall within the clip duration");
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || offsetSeconds + durationSeconds > this.clip.duration) throw new RangeError("Audio sprite duration must be positive and remain within the clip");
    if (!Number.isFinite(when) || when < 0) throw new RangeError("Audio source start time must be a non-negative finite number");
    validateLoop(this.loopStartRef, this.loopEndRef, this.clip.duration);
    const oldOffset = this.offsetSeconds;
    const oldRemaining = this.spriteRemaining;
    const oldNode = this.node;
    const oldState = this.stateRef;
    this.offsetSeconds = offsetSeconds;
    this.spriteRemaining = durationSeconds;
    try { this.play(when); }
    catch (error) {
      // Validation or node creation can fail before the previous voice stops.
      if (this.node === oldNode && this.stateRef === oldState) {
        this.offsetSeconds = oldOffset;
        this.spriteRemaining = oldRemaining;
      }
      throw error;
    }
  }

  fade(from: number, to: number, durationSeconds: number): void {
    this.assertAlive();
    if (![from, to, durationSeconds].every(Number.isFinite) || from < 0 || to < 0 || durationSeconds < 0) throw new RangeError("Audio fade values must be finite and non-negative");
    const now = this.options.context.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(from, now);
    this.gain.gain.linearRampToValueAtTime(to, now + durationSeconds);
  }

  setVolume(value: number): void {
    this.assertAlive();
    validateVolume(value);
    // A direct AudioParam value write does not cancel scheduled fades. Make
    // this immediate setter authoritative over any earlier automation.
    const now = this.options.context.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(value, now);
  }

  dispose(): void {
    if (this.disposed) return;
    this.untrack?.();
    this.untrack = undefined;
    try {
      this.stop();
    } finally {
      this.disposed = true;
      try { this.releaseExternal(); } catch { /* the input owner already detached it */ }
      replaceAudioLinks(this.filterLinks(this.filtersRef), []);
      this.filtersRef = [];
      disconnectAudioLink([this.gain, this.destination]);
    }
  }

  private bindEnded(source: AudioBufferSourceNode): void {
    source.onended = () => {
      if (this.node !== source) return;
      this.node = undefined;
      this.rateAutomated = false;
      source.onended = null;
      source.disconnect();
      this.activeClip = undefined;
      this.scheduledStop = undefined;
      this.stateRef = "stopped";
      this.offsetSeconds = 0;
      this.spriteRemaining = undefined;
      this.onEnded?.();
    };
  }

  /** First node of the path into the gain: the first filter, or the gain itself. */
  private chainHead(): AudioNode {
    return this.filtersRef[0] ?? this.gain;
  }

  private filterLinks(filters: readonly AudioNode[]): AudioLink[] {
    const links = filters.map((filter, index): AudioLink => [filter, filters[index + 1] ?? this.gain]);
    const input = this.node ?? this.external;
    if (input) links.push([input, filters[0] ?? this.gain]);
    return links;
  }

  private adoptExternal(kind: AudioSourceInputKind, create: () => AudioSourceAdapter): void {
    // Build the new input first so a failure leaves the current one in place.
    const adapter = create();
    this.releaseExternal();
    this.stop();
    this.stateRef = "idle";
    this.clip = undefined;
    this.external = adapter;
    this.inputKindRef = kind;
  }

  private releaseExternal(): void {
    const adapter = this.external;
    if (!adapter) return;
    this.external = undefined;
    this.stream = undefined;
    this.inputKindRef = "empty";
    adapter.dispose();
  }

  private capture(now: number): void {
    if (this.stateRef !== "playing" || !this.node) return;
    const result = this.positionAt(now);
    this.offsetSeconds = result.position;
    if (this.spriteRemaining !== undefined) this.spriteRemaining = Math.max(0, this.spriteRemaining - result.consumed);
    this.activeStarted = result.started;
    this.sourceStartOffset = result.startOffset;
    this.loopEntered = result.loopEntered;
    this.anchorTime = now;
  }

  private positionAt(now: number): { position: number; consumed: number; started: boolean; startOffset: number; loopEntered: boolean } {
    const unchanged = () => ({ position: this.offsetSeconds, consumed: 0, started: this.activeStarted, startOffset: this.sourceStartOffset, loopEntered: this.loopEntered });
    if (this.stateRef !== "playing" || !this.node || !this.activeClip) return unchanged();
    const end = Math.min(now, this.scheduledStop ?? Infinity);
    if (end < this.startedAt || (this.scheduledStop !== undefined && this.scheduledStop <= this.startedAt)) return unchanged();
    const duration = this.activeClip.duration;
    const loopEnd = this.loopEndRef || duration;
    const looping = this.loopRef && !this.suppressLoopOnResume;
    let started = this.activeStarted;
    let startOffset = this.sourceStartOffset;
    let offset = this.offsetSeconds;
    if (!started) {
      // Web Audio clamps an initial offset beyond the loop to loopEnd. Such
      // playback has not entered the loop and continues toward the buffer end.
      if (looping && offset >= loopEnd) offset = loopEnd;
      startOffset = offset;
      started = true;
    }
    const start = Math.max(this.anchorTime, this.startedAt);
    const elapsed = end > start ? this.integratedRate(start, end) * Math.pow(2, this.detuneRef / 1200) : 0;
    const available = Math.min(elapsed, this.spriteRemaining ?? Infinity);
    let loopEntered = looping && this.loopEntered;
    if (looping && !loopEntered) {
      const next = offset + available;
      loopEntered = (startOffset < loopEnd && next >= this.loopStartRef) ||
        (startOffset >= loopEnd && next < loopEnd);
    }
    const remainingClip = loopEntered ? Infinity : Math.max(0, duration - offset);
    const consumed = Math.min(available, remainingClip);
    let position = offset + consumed;
    if (loopEntered && loopEnd > this.loopStartRef && (position >= loopEnd || position < this.loopStartRef)) {
      const length = loopEnd - this.loopStartRef;
      position = this.loopStartRef + (((position - this.loopStartRef) % length + length) % length);
    } else {
      position = Math.min(duration, position);
    }
    return { position, consumed, started, startOffset, loopEntered };
  }

  private rateAt(time: number): number {
    if (this.rateTimeConstant <= 0 || time <= this.rateChangedAt) return this.rateStart;
    return this.rateTarget + (this.rateStart - this.rateTarget) * Math.exp(-(time - this.rateChangedAt) / this.rateTimeConstant);
  }

  private integratedRate(start: number, end: number): number {
    if (this.rateTimeConstant <= 0) return (end - start) * this.rateTarget;
    const tau = this.rateTimeConstant;
    const before = Math.max(0, Math.min(end, this.rateChangedAt) - start) * this.rateStart;
    const from = Math.max(start, this.rateChangedAt);
    if (end <= from) return before;
    return before + this.rateTarget * (end - from) + (this.rateStart - this.rateTarget) * tau *
      (Math.exp(-(from - this.rateChangedAt) / tau) - Math.exp(-(end - this.rateChangedAt) / tau));
  }

  private stopNode(): void {
    if (!this.node) return;
    const source = this.node;
    this.node = undefined;
    this.rateAutomated = false;
    this.activeClip = undefined;
    this.scheduledStop = undefined;
    source.onended = null;
    try { source.stop(); } finally { source.disconnect(); }
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("Cannot use a disposed AudioSource");
  }
}

/** Options of `createAudioFilter`; every field maps onto the `BiquadFilterNode` of the same name. */
export interface AudioFilterOptions {
  /** One of the eight biquad responses. Defaults to "lowpass". */
  readonly type?: BiquadFilterType;
  /** Cutoff or centre frequency in hertz. */
  readonly frequency?: number;
  /** Resonance or bandwidth factor. */
  readonly Q?: number;
  /** Boost or cut in decibels; used by "lowshelf", "highshelf" and "peaking". */
  readonly gain?: number;
  /** Frequency offset in cents. */
  readonly detune?: number;
}

const AUDIO_FILTER_TYPES: readonly BiquadFilterType[] = [
  "lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"
];

/**
 * Create a biquad filter node ready for `AudioSource.setFilters` or
 * `AudioListener.setFilter`. Supports all eight Web Audio responses: low-pass,
 * high-pass, band-pass, low-shelf, high-shelf, peaking, notch and all-pass.
 *
 * @example
 * import { AudioSource, AudioContextManager, createAudioFilter } from "@aura3d/engine/audio";
 *
 * const context = AudioContextManager.shared().context;
 * const source = new AudioSource({ context });
 * const lowpass = createAudioFilter(context, { type: "lowpass", frequency: 800, Q: 0.7 });
 * source.setFilter(lowpass);
 * lowpass.frequency.value = 400; // tune it live
 */
export function createAudioFilter(context: Pick<AudioContextLike, "createBiquadFilter">, options: AudioFilterOptions = {}): BiquadFilterNode {
  const type = options.type ?? "lowpass";
  if (!AUDIO_FILTER_TYPES.includes(type)) throw new TypeError(`Unknown audio filter type "${String(type)}"`);
  const values: Array<["frequency" | "Q" | "gain" | "detune", number | undefined]> = [
    ["frequency", options.frequency], ["Q", options.Q], ["gain", options.gain], ["detune", options.detune]
  ];
  for (const [name, value] of values) {
    if (value !== undefined && !Number.isFinite(value)) throw new RangeError(`Audio filter ${name} must be a finite number`);
  }
  if (options.frequency !== undefined && options.frequency < 0) throw new RangeError("Audio filter frequency must not be negative");
  const filter = context.createBiquadFilter();
  filter.type = type;
  for (const [name, value] of values) {
    const param = filter[name] as AudioParam | undefined;
    if (value !== undefined && param) param.value = value;
  }
  return filter;
}

function validateLoop(start: number, end: number, duration?: number): void {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < 0 || (end !== 0 && end <= start) ||
      (duration !== undefined && (start > duration || end > duration || (start === duration && duration > 0)))) {
    throw new RangeError("Audio loop region must be ordered and lie within the clip");
  }
}

function validateDetune(cents: number): number {
  const factor = Math.pow(2, cents / 1200);
  if (!Number.isFinite(cents) || !Number.isFinite(factor) || factor <= 0) throw new RangeError("Audio detune must yield a finite positive playback ratio");
  return cents;
}

function validateVolume(value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new Error("Audio source volume must be a non-negative finite number");
  return value;
}
