/**
 * pilot-history-diorama-short.ts — Runnable Wedge #2 Smoke Fixture (45s, 9:16 Short).
 *
 * Title: "History Today: Living 3D Tabletop Diorama"
 * Stage: history-diorama (tactical-map), renderHost: "aura-app", lookPostPass: "kodak-2383".
 * Features: eroded coastal DEM terrain, glowing tactical route spline, flickering beacons,
 *           independent 9:16 cameraPortrait rails, and archival PiP cutaway slot.
 */

import type { DialogueLine, EpisodeDocument, ShotSpec, Vec3, WordTimestamp } from "../episode-document";
import { getSetTemplate } from "../set-templates";

const DURATION = 45;

function makeWordTimestamps(text: string, startTime: number, endTime: number): readonly WordTimestamp[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const step = Math.max(0.1, endTime - startTime) / tokens.length;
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

function dioramaShot(
  shotId: string,
  presetId: ShotSpec["presetId"],
  startTime: number,
  endTime: number,
  subject: Vec3,
  railFrom: Vec3,
  railTo: Vec3,
  portraitFrom: Vec3,
  portraitTo: Vec3,
  fov = 48
): ShotSpec {
  return {
    shotId,
    presetId,
    startTime,
    endTime,
    cameraSubject: subject,
    transitionIn: "cut",
    cameraRail: { from: railFrom, to: railTo, lookAtFrom: subject, lookAtTo: subject, fovFrom: 44, fovTo: 40, ease: "smoothstep" },
    cameraPortrait: {
      presetId,
      cameraSubject: subject,
      fov,
      rail: { from: portraitFrom, to: portraitTo, lookAtFrom: subject, lookAtTo: subject, fovFrom: fov, fovTo: fov - 3, ease: "ease-in-out" }
    }
  };
}

const dioramaTemplate = getSetTemplate("history-diorama")!;

export const pilotHistoryDioramaShortDocument: EpisodeDocument = {
  id: "pilot-history-diorama-short-001",
  duration: DURATION,
  assets: { characters: [], props: [] },
  set: {
    ...dioramaTemplate.set,
    enhancement641: {
      templateId: "history-diorama",
      renderHost: "aura-app",
      dioramaArchetype: "tactical-map",
      vsmShadows: true,
      crystalWater: true,
      atmosphericVfx: true,
      lookPostPass: "kodak-2383",
      seed: 64103,
      dynamicInputs: {
        demTile: {
          source: "usgs-3dep://normandy-coast-sample",
          locationName: "Normandy Coastal Sector",
          boundsMeters: [12000, 8000],
          verticalExaggeration: 1.35,
          autoBiome: "temperate"
        }
      }
    }
  },
  walkableBounds: dioramaTemplate.walkableBounds,
  shots: [
    dioramaShot("hd-01-table-open", "establishing", 0, 3, [0.0, 1.06, -0.58], [-2.05, 3.4, 3.75], [-1.15, 2.9, 3.05], [-1.55, 4.65, 5.65], [-0.95, 3.9, 4.75], 58),
    dioramaShot("hd-02-brass-edge", "tracking", 3, 6, [-1.4, 1.15, 0.0], [-2.8, 2.0, 2.2], [-1.6, 1.8, 1.6], [-2.5, 2.3, 2.8], [-1.4, 2.0, 2.1], 48),
    dioramaShot("hd-03-coastline", "crane", 6, 9, [0.95, 1.02, 0.18], [-0.6, 2.6, 2.5], [1.1, 2.2, 2.1], [-0.4, 2.9, 3.0], [1.0, 2.4, 2.6], 50),
    dioramaShot("hd-04-first-pin", "close-up", 9, 12, [-1.72, 1.28, 0.16], [-2.6, 1.9, 1.4], [-1.9, 1.65, 1.1], [-2.4, 2.1, 1.9], [-1.8, 1.8, 1.5], 44),
    dioramaShot("hd-05-spline-advance", "tracking", 12, 15.5, [-0.6, 1.25, -0.4], [-1.8, 2.1, 1.4], [-0.2, 2.0, 1.1], [-1.6, 2.4, 2.0], [-0.1, 2.2, 1.6], 48),
    dioramaShot("hd-06-archival-pip", "medium", 15.5, 19, [0.1, 1.2, -0.65], [1.4, 2.7, 2.2], [0.4, 2.5, 1.8], [1.2, 3.0, 2.8], [0.3, 2.7, 2.3], 50),
    dioramaShot("hd-07-ridge-crossing", "dolly-zoom", 19, 22.5, [-0.12, 1.32, -0.62], [0.2, 2.2, 1.9], [-0.1, 1.9, 0.9], [0.2, 2.5, 2.5], [-0.1, 2.1, 1.4], 46),
    dioramaShot("hd-08-beacon-flare", "close-up", 22.5, 25.5, [0.48, 1.34, -0.78], [1.4, 1.85, 0.5], [0.85, 1.65, 0.1], [1.3, 2.0, 1.1], [0.8, 1.8, 0.6], 44),
    dioramaShot("hd-09-relic-pedestal", "pan", 25.5, 28.5, [-1.84, 1.52, -1.46], [-2.75, 2.2, 0.25], [-1.45, 2.0, 0.05], [-2.55, 2.4, 0.85], [-1.45, 2.2, 0.55], 46),
    dioramaShot("hd-10-east-flank", "tracking", 28.5, 32, [0.82, 1.28, -0.94], [2.4, 2.2, 1.2], [1.5, 1.9, 0.6], [2.2, 2.5, 1.9], [1.4, 2.1, 1.2], 48),
    dioramaShot("hd-11-inland-push", "crane", 32, 35.5, [1.4, 1.24, -1.15], [2.5, 2.9, 0.9], [1.8, 2.1, 0.3], [2.4, 3.2, 1.5], [1.7, 2.4, 0.9], 48),
    dioramaShot("hd-12-final-pin", "close-up", 35.5, 38.5, [1.66, 1.28, -1.22], [2.6, 1.9, 0.2], [1.9, 1.7, -0.2], [2.5, 2.1, 0.8], [1.8, 1.9, 0.3], 44),
    dioramaShot("hd-13-overhead-map", "crane", 38.5, 42, [0, 1.15, -0.6], [0, 4.0, 1.9], [0, 4.6, 0.9], [0, 4.5, 2.5], [0, 5.1, 1.4], 52),
    dioramaShot("hd-14-outro-sweep", "establishing", 42, 45, [0, 1.1, -0.6], [-0.8, 3.1, 3.0], [0, 3.5, 3.8], [-0.7, 3.5, 3.6], [0, 4.0, 4.4], 52)
  ],
  blocking: [],
  setDressing: [],
  worldState: { glowSpanSeconds: DURATION },
  dialogue: {
    language: "en",
    lines: [
      line("hd-l1", 0.1, 5.8, "Before a single landing craft left port, commanders studied a secret coastal relief map just like this one."),
      line("hd-l2", 6.0, 11.8, "Every ridge, cliff, and tidal flat along the shoreline determined whether troops could move inland before dawn."),
      line("hd-l3", 12.0, 18.8, "At low tide, hidden obstacles stood exposed—giving sappers narrow windows to clear lanes across the surf."),
      line("hd-l4", 19.0, 25.2, "Once across the bluffs, advancing units followed elevated road corridors linking coastal pockets together."),
      line("hd-l5", 25.5, 31.8, "Survey compasses, tide tables, and aerial sketches turned uncertain terrain into a synchronized timetable."),
      line("hd-l6", 32.0, 38.3, "By nightfall, scattered beachheads linked into one continuous front miles beyond the seawall."),
      line("hd-l7", 38.5, 44.6, "Geography never fights on its own—but reading the terrain first changed the course of history.")
    ]
  },
  editorial: {
    composition: "ShortsVertical",
    fps: 30,
    aspectRatios: ["9:16"],
    brandTitle: "History Today",
    accentColor: "#d97706",
    burnCaptions: true,
    wordHighlightCaptions: true,
    shortsSafeArea: true,
    transitionStyle: "cut",
    overlays: [
      { id: "hd-ov-hook", startSec: 0, endSec: 2.8, kind: "title", headline: "THE MAP THAT CHANGED HISTORY", subtext: "Living 3D War-Room Diorama", position: "center" },
      { id: "hd-ov-date", startSec: 3.0, endSec: 8.5, kind: "date-stamp", headline: "JUNE 6, 1944", subtext: "06:30 LOW TIDE WINDOW", position: "top-left" },
      { id: "hd-ov-route", startSec: 12.2, endSec: 18.0, kind: "callout", headline: "TACTICAL CORRIDOR", subtext: "Bluff ascent & seawall breach", position: "top-right" },
      { id: "hd-ov-metric", startSec: 28.8, endSec: 35.0, kind: "metric", headline: "COASTAL FRONT", metricValue: "MILES INLAND", position: "top-left" },
      { id: "hd-ov-end", startSec: 41.5, endSec: 45, kind: "end-card", headline: "FOLLOW HISTORY TODAY", subtext: "Daily 3D Tabletop Briefings", position: "center" }
    ],
    cutaways: [
      {
        id: "hd-cutaway-recon-map",
        startSec: 15.8,
        endSec: 22.0,
        imagePath: "dist/episodes/cutaways/archival-recon-survey.png",
        layout: "pip",
        caption: "Historical Coastal Survey Plate",
        sourceCredit: "Wikimedia Commons / Public Domain"
      }
    ],
    thumbnail: {
      title: "THE MAP THAT CHANGED HISTORY",
      subtitle: "History Today — 3D Diorama",
      atSec: 20.5,
      accentColor: "#d97706"
    }
  },
  audioMaster: {
    voiceProvider: "cartesia",
    voiceId: "sonic-historian-narrator",
    modelId: "sonic-2",
    musicBedId: "war-room-strings-stem-01",
    musicPrompt: "tense chamber strings ticking brass percussion historical documentary underscore no vocals",
    targetLufs: -14,
    truePeakDbtp: -1.0,
    duckAttackMs: 120,
    duckReleaseMs: 280
  },
  youtube: {
    format: "short",
    title: "History Today: How a 3D Relief Map Changed History #shorts",
    description:
      "How terrain, tide windows, and secret coastal relief models shaped amphibious operations in 1944.\n\n#history #diorama #maps #historytoday #shorts",
    tags: ["history today", "history diorama", "tactical map", "normandy", "military history", "3d map", "shorts"],
    categoryId: "27",
    madeForKids: false,
    containsSyntheticMedia: true,
    privacyStatus: "unlisted"
  }
};
