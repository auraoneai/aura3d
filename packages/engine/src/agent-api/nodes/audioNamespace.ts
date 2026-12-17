import { audioSoundscape } from "./directingPack.js";
import { audioAcoustics, audioGraph, audioReverbZones } from "./acousticsAudioPack.js";

/** Aura3D 6.4.1 — `audio.*` namespace: procedural soundscapes, ray-traced acoustics, reverb zones & DSP audio graph. */
export const audio = Object.freeze({
  soundscape: audioSoundscape,
  acoustics: audioAcoustics,
  reverbZones: audioReverbZones,
  graph: audioGraph
});
