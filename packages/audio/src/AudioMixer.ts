import { AudioBus } from "./AudioBus";
import type { AudioContextLike } from "./AudioContextManager";

export class AudioMixer {
  readonly master: AudioBus;
  private readonly buses = new Map<string, AudioBus>();
  private readonly routes = new Map<AudioBus, AudioNode>();

  constructor(private readonly context: AudioContextLike) {
    this.master = new AudioBus("master", context);
    this.buses.set(this.master.name, this.master);
  }

  createBus(name: string, destination: AudioNode = this.master.input): AudioBus {
    if (this.buses.has(name)) {
      throw new Error(`Audio bus already exists: ${name}`);
    }
    const bus = new AudioBus(name, this.context, destination);
    this.buses.set(name, bus);
    this.routes.set(bus, destination);
    return bus;
  }

  getBus(name: string): AudioBus {
    const bus = this.buses.get(name);
    if (!bus) {
      throw new Error(`Unknown audio bus: ${name}`);
    }
    return bus;
  }

  hasBus(name: string): boolean {
    return this.buses.has(name);
  }

  listBuses(): readonly AudioBus[] {
    return [...this.buses.values()];
  }

  evidence(options: { readonly unlocked?: boolean; readonly errors?: readonly string[] } = {}): AudioMixerEvidence {
    return createAudioMixerEvidence(this, options);
  }

  /** @internal Rebuild a mixer's managed bus routes in another context. */
  copyToContext(context: AudioContextLike, ports = new Map<AudioNode, AudioNode>()): AudioMixer {
    const managedPorts = new Set([this.context.destination, ...this.listBuses().flatMap((bus) => [bus.input, bus.output])]);
    for (const [bus, destination] of this.routes) {
      const destinationContext: object = destination.context;
      if (!managedPorts.has(destination) && destinationContext !== context) {
        throw new Error(`Cannot replace audio context while bus "${bus.name}" routes to a node from another context`);
      }
    }
    const replacement = new AudioMixer(context);
    ports.set(this.context.destination, context.destination);
    ports.set(this.master.input, replacement.master.input);
    ports.set(this.master.output, replacement.master.output);
    try {
      replacement.master.setVolume(this.master.volume);
      replacement.master.mute(this.master.isMuted);
      for (const [bus, destination] of this.routes) {
        const nextBus = replacement.createBus(bus.name, ports.get(destination) ?? destination);
        nextBus.setVolume(bus.volume);
        nextBus.mute(bus.isMuted);
        ports.set(bus.input, nextBus.input);
        ports.set(bus.output, nextBus.output);
      }
      return replacement;
    } catch (error) {
      replacement.dispose();
      throw error;
    }
  }

  dispose(): void {
    for (const bus of [...this.buses.values()].reverse()) {
      bus.dispose();
    }
    this.buses.clear();
    this.routes.clear();
  }
}

export interface AudioMixerBusEvidence {
  readonly name: string;
  readonly volume: number;
  readonly muted: boolean;
}

export interface AudioMixerEvidence {
  readonly kind: "audio-mixer-evidence";
  readonly unlocked: boolean;
  readonly busCount: number;
  readonly buses: readonly AudioMixerBusEvidence[];
  readonly errors: readonly string[];
}

export interface AnimationAudioMixer {
  readonly mixer: AudioMixer;
  readonly buses: {
    readonly voice: AudioBus;
    readonly music: AudioBus;
    readonly sfx: AudioBus;
    readonly ambient: AudioBus;
  };
  evidence(options?: { readonly unlocked?: boolean; readonly errors?: readonly string[] }): AudioMixerEvidence;
}

export interface AnimationAudioMixerOptions {
  readonly voiceVolume?: number;
  readonly musicVolume?: number;
  readonly sfxVolume?: number;
  readonly ambientVolume?: number;
  readonly muted?: boolean;
}

export function createAnimationAudioMixer(
  context: AudioContextLike,
  options: AnimationAudioMixerOptions = {}
): AnimationAudioMixer {
  const mixer = new AudioMixer(context);
  const voice = mixer.createBus("voice");
  const music = mixer.createBus("music");
  const sfx = mixer.createBus("sfx");
  const ambient = mixer.createBus("ambient");
  voice.setVolume(options.voiceVolume ?? 1);
  music.setVolume(options.musicVolume ?? 0.55);
  sfx.setVolume(options.sfxVolume ?? 0.9);
  ambient.setVolume(options.ambientVolume ?? 0.45);
  if (options.muted) {
    for (const bus of [mixer.master, voice, music, sfx, ambient]) {
      bus.mute(true);
    }
  }
  return {
    mixer,
    buses: { voice, music, sfx, ambient },
    evidence: (evidenceOptions = {}) => mixer.evidence(evidenceOptions)
  };
}

export function createAudioMixerEvidence(
  mixer: AudioMixer,
  options: { readonly unlocked?: boolean; readonly errors?: readonly string[] } = {}
): AudioMixerEvidence {
  return {
    kind: "audio-mixer-evidence",
    unlocked: options.unlocked ?? false,
    busCount: mixer.listBuses().length,
    buses: mixer.listBuses().map((bus) => ({
      name: bus.name,
      volume: bus.volume,
      muted: bus.isMuted
    })),
    errors: [...(options.errors ?? [])]
  };
}
