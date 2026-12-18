/**
 * pilot-black-hole-short.ts — Runnable v1 Pilot A (50s, 9:16 YouTube Short).
 *
 * Title: "What Really Happens If You Fall Into a Spinning Black Hole?"
 * Stage: cosmic-stage (kerr-black-hole), renderHost: "aura-app", lookPostPass: "kodak-2383".
 * Cadence: 16 rapid shots (~2.5–3.5s) with independent 9:16 cameraPortrait & cameraRail tracks.
 */

import type { DialogueLine, EpisodeDocument, ShotSpec, Vec3, WordTimestamp } from "../episode-document";
import { getSetTemplate } from "../set-templates";

const DURATION = 50;

function makeWordTimestamps(text: string, startTime: number, endTime: number): readonly WordTimestamp[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const span = Math.max(0.1, endTime - startTime);
  const step = span / tokens.length;
  return tokens.map((word, idx) => ({
    word,
    startTime: Number((startTime + idx * step).toFixed(3)),
    endTime: Number((startTime + (idx + 1) * step).toFixed(3))
  }));
}

function line(lineId: string, startTime: number, endTime: number, text: string): DialogueLine {
  return {
    lineId,
    speakerId: "narrator",
    text,
    startTime,
    endTime,
    words: makeWordTimestamps(text, startTime, endTime)
  };
}

function portraitShot(
  shotId: string,
  presetId: ShotSpec["presetId"],
  startTime: number,
  endTime: number,
  subject: Vec3,
  railFrom: Vec3,
  railTo: Vec3,
  portraitFrom: Vec3,
  portraitTo: Vec3,
  fov = 52
): ShotSpec {
  return {
    shotId,
    presetId,
    startTime,
    endTime,
    cameraSubject: subject,
    transitionIn: "cut",
    cameraRail: { from: railFrom, to: railTo, lookAtFrom: subject, lookAtTo: subject, fovFrom: 46, fovTo: 42, ease: "smoothstep" },
    cameraPortrait: {
      presetId,
      cameraSubject: subject,
      fov,
      rail: { from: portraitFrom, to: portraitTo, lookAtFrom: subject, lookAtTo: subject, fovFrom: fov, fovTo: fov - 4, ease: "ease-in-out" }
    }
  };
}

const cosmicTemplate = getSetTemplate("cosmic-stage")!;

export const pilotBlackHoleShortDocument: EpisodeDocument = {
  id: "pilot-black-hole-short-001",
  duration: DURATION,
  assets: { characters: [], props: [] },
  set: {
    ...cosmicTemplate.set,
    enhancement641: {
      templateId: "cosmic-stage",
      renderHost: "aura-app",
      cosmicPreset: "kerr-black-hole",
      vsmShadows: true,
      atmosphericVfx: true,
      lookPostPass: "kodak-2383",
      seed: 64101,
      dynamicInputs: {
        blackHoleParams: {
          spin: 0.94,
          inclinationDeg: 18,
          diskTempK: 6200,
          warpLines: true
        }
      }
    }
  },
  walkableBounds: cosmicTemplate.walkableBounds,
  shots: [
    portraitShot("bh-01-hook", "establishing", 0, 3, [0, 1.4, -3.5], [0, 2.2, 8.8], [0, 1.9, 6.8], [0, 2.4, 9.6], [0, 1.8, 7.6], 54),
    portraitShot("bh-02-spin", "tracking", 3, 6, [0.4, 1.4, -3.5], [-4.2, 2.6, 5.4], [-1.8, 2.1, 4.9], [-3.8, 2.8, 6.6], [-1.4, 2.2, 5.8], 50),
    portraitShot("bh-03-doppler", "dolly-zoom", 6, 9, [-0.5, 1.4, -3.5], [2.6, 1.8, 5.2], [1.2, 1.5, 3.8], [2.2, 2.0, 6.2], [0.9, 1.6, 4.6], 48),
    portraitShot("bh-04-ergosphere", "crane", 9, 12.5, [0, 1.5, -3.5], [0, 5.2, 4.2], [1.4, 3.4, 3.8], [0, 5.8, 5.4], [1.2, 3.8, 4.8], 52),
    portraitShot("bh-05-frame-drag", "pan", 12.5, 15.5, [0.6, 1.4, -3.5], [3.8, 1.5, 2.8], [2.2, 1.4, 1.6], [3.4, 1.8, 4.0], [1.8, 1.6, 2.9], 50),
    portraitShot("bh-06-photon-ring", "close-up", 15.5, 19, [0, 1.4, -3.5], [-1.4, 1.6, 2.4], [-0.4, 1.45, 1.1], [-1.2, 1.7, 3.4], [-0.3, 1.5, 2.1], 44),
    portraitShot("bh-07-light-orbit", "tracking", 19, 22, [-0.3, 1.4, -3.5], [-3.2, 1.1, 1.8], [-2.1, 1.9, 0.8], [-2.9, 1.2, 3.1], [-1.8, 2.0, 2.2], 48),
    portraitShot("bh-08-horizon-edge", "dolly-zoom", 22, 25, [0, 1.4, -3.5], [0.2, 1.5, 3.6], [0.1, 1.42, 1.8], [0.2, 1.6, 4.5], [0.05, 1.45, 2.6], 46),
    portraitShot("bh-09-time-dilation", "medium", 25, 28.5, [0.3, 1.4, -3.5], [2.4, 2.3, 4.2], [1.1, 1.8, 2.9], [2.1, 2.6, 5.2], [0.9, 2.0, 3.9], 50),
    portraitShot("bh-10-blue-shift", "crane", 28.5, 31.5, [0, 1.8, -3.5], [-1.6, 4.6, 3.8], [-0.6, 3.0, 2.4], [-1.5, 5.2, 4.9], [-0.5, 3.4, 3.6], 52),
    portraitShot("bh-11-plunge", "tracking", 31.5, 35, [0, 1.4, -3.5], [0, 1.4, 4.0], [0, 1.4, 0.9], [0, 1.5, 4.8], [0, 1.4, 1.7], 58),
    portraitShot("bh-12-inner-horizon", "close-up", 35, 38, [0.2, 1.4, -3.5], [1.5, 1.2, 2.2], [0.6, 1.35, 0.8], [1.3, 1.4, 3.2], [0.5, 1.4, 1.9], 46),
    portraitShot("bh-13-ringularity", "dolly-zoom", 38, 41.5, [-0.2, 1.4, -3.5], [-2.1, 1.9, 2.8], [-0.8, 1.5, 1.2], [-1.9, 2.1, 3.8], [-0.7, 1.6, 2.2], 48),
    portraitShot("bh-14-tidal-pull", "pan", 41.5, 44.5, [0, 1.4, -3.5], [2.8, 0.9, 3.0], [0.6, 1.4, 1.6], [2.5, 1.1, 4.1], [0.5, 1.5, 2.7], 50),
    portraitShot("bh-15-polar-jets", "crane", 44.5, 47.5, [0, 2.4, -3.5], [-2.4, 0.8, 6.2], [-0.8, 3.8, 7.6], [-2.2, 0.9, 7.2], [-0.6, 4.2, 8.6], 54),
    portraitShot("bh-16-outro", "establishing", 47.5, 50, [0, 1.4, -3.5], [0.6, 2.0, 6.8], [0, 2.4, 9.4], [0.5, 2.2, 7.8], [0, 2.6, 10.2], 54)
  ],
  blocking: [],
  setDressing: [],
  worldState: { glowSpanSeconds: DURATION },
  dialogue: {
    language: "en",
    lines: [
      line("bh-l1", 0.1, 5.8, "Most black holes in the universe are not still. They spin close to the speed of light."),
      line("bh-l2", 6.0, 12.2, "That spin twists empty space itself into a swirling whirlpool called the ergosphere."),
      line("bh-l3", 12.5, 18.8, "Cross into it, and standing still becomes impossible. Space drags you sideways faster than light."),
      line("bh-l4", 19.0, 24.8, "Closer in sits the photon sphere, where starlight orbits in glowing rings around the dark core."),
      line("bh-l5", 25.0, 31.3, "To distant observers you freeze red at the horizon, while above you the entire future sky flashes blue."),
      line("bh-l6", 31.5, 37.8, "Inside a spinning Kerr black hole, gravity does not crush into a single point."),
      line("bh-l7", 38.0, 44.3, "General relativity predicts a razor-thin spinning ring singularity surrounded by violent tidal shear."),
      line("bh-l8", 44.5, 49.6, "Before you ever touch it, twin relativistic jets reveal the cosmos's most extreme engine.")
    ]
  },
  editorial: {
    composition: "ShortsVertical",
    fps: 30,
    aspectRatios: ["9:16"],
    brandTitle: "Cosmic Scale",
    accentColor: "#f59e0b",
    burnCaptions: true,
    wordHighlightCaptions: true,
    shortsSafeArea: true,
    transitionStyle: "cut",
    overlays: [
      { id: "bh-ov-hook", startSec: 0, endSec: 2.35, kind: "title", headline: "FALLING INTO A SPINNING BLACK HOLE", subtext: "Kerr Metric Simulation", position: "center" },
      { id: "bh-ov-spin", startSec: 3.2, endSec: 7.5, kind: "metric", headline: "SPIN PARAMETER", metricValue: "a* = 0.94c", position: "top-left" },
      { id: "bh-ov-ergo", startSec: 9.2, endSec: 15.0, kind: "callout", headline: "ERGOSPHERE", subtext: "Spacetime dragged faster than light", position: "top-right" },
      { id: "bh-ov-photon", startSec: 15.8, endSec: 21.5, kind: "callout", headline: "PHOTON SPHERE", subtext: "Unstable light-ring orbit", position: "top-left" },
      { id: "bh-ov-ring", startSec: 35.2, endSec: 41.2, kind: "metric", headline: "KERR CORE", metricValue: "RING SINGULARITY", position: "top-right" },
      { id: "bh-ov-end", startSec: 46.2, endSec: 50, kind: "end-card", headline: "NEXT: EARTH WITH SATURN'S RINGS", subtext: "Subscribe to Cosmic Scale", position: "center" }
    ],
    thumbnail: {
      title: "INSIDE A SPINNING BLACK HOLE",
      subtitle: "Kerr Event Horizon in 3D",
      atSec: 17.5,
      accentColor: "#f59e0b"
    }
  },
  audioMaster: {
    voiceProvider: "cartesia",
    voiceId: "sonic-english-doc-narrator",
    modelId: "sonic-2",
    musicBedId: "cosmic-tension-stem-01",
    musicPrompt: "deep cinematic space pulse minimal sub-bass awe documentary underscore no vocals",
    targetLufs: -14,
    truePeakDbtp: -1.0,
    duckAttackMs: 120,
    duckReleaseMs: 280
  },
  youtube: {
    format: "short",
    title: "What Really Happens If You Fall Into a Spinning Black Hole? #shorts",
    description:
      "Most real black holes spin near the speed of light. Here is what general relativity predicts when you cross the ergosphere, photon sphere, and event horizon of a Kerr black hole.\n\n#space #blackhole #astronomy #science #shorts",
    tags: ["black hole", "kerr black hole", "event horizon", "astronomy", "relativity", "space", "shorts"],
    categoryId: "28",
    madeForKids: false,
    containsSyntheticMedia: true,
    privacyStatus: "unlisted"
  }
};
