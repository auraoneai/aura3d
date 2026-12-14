const audio = (target: string, note: string) => ({
  target,
  engineImport: target,
  engineImportFrom: "@aura3d/engine/audio",
  extraImports: ["AudioContextManager"],
  note
});

export const ports: Record<string, ReturnType<typeof audio>> = {
  AudioListener: audio("AudioListener", "Binds the shared Web Audio context. Use setTransform or SceneAudioBridge to follow the active camera."),
  Audio: audio("AudioSource", "Empty voice routed to a migrated listener on the shared context. Supply decoded audio with setClip and use loop and playbackRate properties."),
  PositionalAudio: audio("PositionalEmitter", "Routes an HRTF emitter to the shared listener without Doppler shift. Use source.setClip for audio and setPosition/setOrientation for world transforms.")
};

// Only accept references. A nested constructor or callback needs its own
// migration, and forwarding a raw expression could keep a legacy dependency.
const listenerRef = /^(?!(?:undefined|null|NaN|Infinity|true|false)$)[$a-zA-Z_][\w$]*(?:\.[$a-zA-Z_][\w$]*)*$/;

export function emitPort(construct: string, args: string): string | null {
  const listener = args.trim();
  const context = "context: AudioContextManager.getContext()";
  if (construct === "AudioListener") return listener ? null : `new AudioListener({ ${context} })`;
  if (!listenerRef.test(listener)) return null;
  if (construct === "Audio") return `new AudioSource({ ${context}, listener: ${listener} })`;
  if (construct === "PositionalAudio") {
    return `new PositionalEmitter({ ${context}, listener: ${listener}, panningModel: "HRTF", doppler: { enabled: false } })`;
  }
  return null;
}
