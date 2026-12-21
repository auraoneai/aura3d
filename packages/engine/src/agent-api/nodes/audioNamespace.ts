import { audioSoundscape } from "../packs/directingPack.js";
import { audioAcoustics, audioGraph, audioReverbZones } from "../packs/acousticsAudioPack.js";

/** Aura3D 6.4.2 — `audio.*` namespace: procedural soundscapes, ray-traced acoustics, reverb zones & DSP audio graph. */
export const audio = Object.freeze({
  soundscape: audioSoundscape,
  acoustics: audioAcoustics,
  reverbZones: audioReverbZones,
  graph: audioGraph
});
