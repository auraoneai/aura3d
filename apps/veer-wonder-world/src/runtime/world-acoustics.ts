// Calm per-world spatial acoustics (`audio.acoustics`) & deterministic offline
// pentatonic room-tone synthesis (`audio.soundscape`) for Wonder World.
// Zero network fetches, zero extra AudioContexts, zero console logs, zero unsafe casts.

import { audio } from "@aura3d/engine";
import type { WorldId } from "../types.js";

export interface WorldAcousticsProfile {
  readonly world: WorldId;
  readonly rt60Seconds: number;
  readonly reverbWet: number;
  readonly reverbDecaySeconds: number;
  readonly directGain: number;
  readonly rootMidi: number;
  readonly seed: number;
}

export interface WorldAmbiencePcm {
  readonly sampleRate: number;
  readonly frameCount: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
}

interface WorldAcousticRoomDef {
  readonly volumeM3: number;
  readonly wallMaterial: "wood" | "carpet" | "brick" | "curtain";
  readonly wallWidthM: number;
  readonly wallHeightM: number;
  readonly wallZ: number;
  readonly rootMidi: number;
  readonly seed: number;
  readonly baseWet: number;
}

const WORLD_ROOM_DEFS: Readonly<Record<WorldId, WorldAcousticRoomDef>> = {
  meadow: {
    volumeM3: 420,
    wallMaterial: "curtain",
    wallWidthM: 12,
    wallHeightM: 3.5,
    wallZ: -6.5,
    rootMidi: 60,
    seed: 101,
    baseWet: 0.14
  },
  "music-garden": {
    volumeM3: 320,
    wallMaterial: "brick",
    wallWidthM: 11,
    wallHeightM: 3.2,
    wallZ: -5.2,
    rootMidi: 62,
    seed: 302,
    baseWet: 0.24
  },
  "peekaboo-barn": {
    volumeM3: 380,
    wallMaterial: "wood",
    wallWidthM: 10,
    wallHeightM: 4.0,
    wallZ: -5.4,
    rootMidi: 55,
    seed: 505,
    baseWet: 0.18
  },
  station: {
    volumeM3: 460,
    wallMaterial: "brick",
    wallWidthM: 14,
    wallHeightM: 4.2,
    wallZ: -5.8,
    rootMidi: 57,
    seed: 404,
    baseWet: 0.2
  },
  "learning-cloud": {
    volumeM3: 520,
    wallMaterial: "carpet",
    wallWidthM: 14,
    wallHeightM: 4.0,
    wallZ: -7.0,
    rootMidi: 64,
    seed: 606,
    baseWet: 0.22
  },
  "home-nook": {
    volumeM3: 165,
    wallMaterial: "wood",
    wallWidthM: 11,
    wallHeightM: 3.9,
    wallZ: -4.3,
    rootMidi: 60,
    seed: 707,
    baseWet: 0.2
  },
  "moonlit-nursery": {
    volumeM3: 150,
    wallMaterial: "carpet",
    wallWidthM: 11,
    wallHeightM: 3.9,
    wallZ: -4.3,
    rootMidi: 53,
    seed: 801,
    baseWet: 0.18
  },
  "starlight-cloud": {
    volumeM3: 560,
    wallMaterial: "carpet",
    wallWidthM: 14,
    wallHeightM: 4.5,
    wallZ: -7.5,
    rootMidi: 55,
    seed: 808,
    baseWet: 0.26
  }
};

const PROFILE_CACHE = new Map<WorldId, WorldAcousticsProfile>();
const PCM_CACHE = new Map<WorldId, WorldAmbiencePcm>();

/** Computes & caches an Aura3D 6.4.1 ray-traced `audio.acoustics` profile for a Wonder World set. */
export function worldAcousticsProfile(world: WorldId): WorldAcousticsProfile {
  const hit = PROFILE_CACHE.get(world);
  if (hit) return hit;

  const def = WORLD_ROOM_DEFS[world];
  const acoustics = audio.acoustics({
    walls: [
      {
        id: `${world}:back-wall`,
        center: [0, def.wallHeightM * 0.5, def.wallZ],
        normal: [0, 0, 1],
        widthMeters: def.wallWidthM,
        heightMeters: def.wallHeightM,
        material: def.wallMaterial
      },
      {
        id: `${world}:floor`,
        center: [0, 0, 0],
        normal: [0, 1, 0],
        widthMeters: def.wallWidthM,
        heightMeters: 10,
        material: world === "home-nook" || world === "moonlit-nursery" ? "carpet" : def.wallMaterial
      }
    ]
  });

  const direct = acoustics.traceDirectPath([0, 0.9, -0.4], [0, 1.5, 5.4]);
  const rt60 = acoustics.computeEyringRt60({
    volumeM3: def.volumeM3,
    surfaces: [
      { areaM2: def.wallWidthM * def.wallHeightM, material: def.wallMaterial },
      { areaM2: def.wallWidthM * 8, material: "carpet" }
    ]
  });

  const midRt60 = rt60.rt60MidSeconds;
  const clampedRt60 = Number.isFinite(midRt60) ? Math.min(2.4, Math.max(0.35, midRt60)) : 0.85;
  const directMid = direct.combinedBands[1];
  const profile: WorldAcousticsProfile = {
    world,
    rt60Seconds: clampedRt60,
    reverbWet: def.baseWet,
    reverbDecaySeconds: Math.min(2.2, Math.max(0.45, clampedRt60)),
    directGain: Math.min(1, Math.max(0.45, Number.isFinite(directMid) ? directMid : 0.85)),
    rootMidi: def.rootMidi,
    seed: def.seed
  };
  PROFILE_CACHE.set(world, profile);
  return profile;
}

/**
 * Deterministically synthesizes a short seamless calm pentatonic room-tone buffer
 * via Aura3D 6.4.1 `audio.soundscape({ offlineClock: true })` (zero second AudioContext).
 */
export function synthesizeWorldAmbiencePcm(world: WorldId, sampleRate = 24000): WorldAmbiencePcm {
  const hit = PCM_CACHE.get(world);
  if (hit && hit.sampleRate === sampleRate) return hit;

  const profile = worldAcousticsProfile(world);
  const soundscape = audio.soundscape({
    offlineClock: true,
    generativeScale: "pentatonic-major",
    masterGain: 0.045,
    limiterDb: -18,
    reverbWet: profile.reverbWet,
    reverbDecaySeconds: profile.reverbDecaySeconds,
    rootMidi: profile.rootMidi,
    seed: profile.seed
  });

  const durationSec = 4.0;
  const events = [
    {
      kind: "ambience" as const,
      timeSeconds: 0,
      durationSeconds: durationSec,
      gain: 0.22
    },
    {
      kind: "chord" as const,
      timeSeconds: 0.35,
      durationSeconds: 3.3,
      chordDegree: 0,
      gain: 0.24
    }
  ];

  const rendered = soundscape.renderOfflinePcm(events, durationSec, sampleRate);
  const left = new Float32Array(rendered.channels[0]);
  const right = new Float32Array(rendered.channels[1]);
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.25), Math.floor(left.length * 0.2));
  for (let i = 0; i < fadeSamples; i += 1) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, fadeSamples));
    const tailIdx = left.length - 1 - i;
    left[i] = (left[i] ?? 0) * w;
    right[i] = (right[i] ?? 0) * w;
    left[tailIdx] = (left[tailIdx] ?? 0) * w;
    right[tailIdx] = (right[tailIdx] ?? 0) * w;
  }

  const pcm: WorldAmbiencePcm = {
    sampleRate: rendered.sampleRate,
    frameCount: rendered.frameCount,
    left,
    right
  };
  PCM_CACHE.set(world, pcm);
  return pcm;
}
