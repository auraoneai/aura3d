/**
 * pilot-saturn-earth-doc.ts — Runnable v1 Pilot B (180s, 16:9 YouTube Mini-Documentary).
 *
 * Title: "What Earth Would Look Like With Saturn's Rings"
 * Stage: cosmic-stage (earth-saturn-rings), renderHost: "aura-app", lookPostPass: "kodak-2383".
 * Structure: 5 chapters, 26 orbital/ground-to-orbit cameraRail shots, DocMaster16x9 overlays.
 */

import type { DialogueLine, EpisodeDocument, ShotSpec, Vec3 } from "../episode-document";
import { getSetTemplate } from "../set-templates";

const DURATION = 180;

function docShot(
  shotId: string,
  presetId: ShotSpec["presetId"],
  startTime: number,
  endTime: number,
  subject: Vec3,
  from: Vec3,
  to: Vec3,
  opts?: {
    readonly chapterTitle?: string;
    readonly fovFrom?: number;
    readonly fovTo?: number;
    readonly lookAtFrom?: Vec3;
    readonly lookAtTo?: Vec3;
  }
): ShotSpec {
  return {
    shotId,
    presetId,
    startTime,
    endTime,
    cameraSubject: subject,
    transitionIn: "cut",
    ...(opts?.chapterTitle ? { chapterTitle: opts.chapterTitle } : {}),
    cameraRail: {
      from,
      to,
      lookAtFrom: opts?.lookAtFrom ?? subject,
      lookAtTo: opts?.lookAtTo ?? opts?.lookAtFrom ?? subject,
      fovFrom: opts?.fovFrom ?? 44,
      fovTo: opts?.fovTo ?? 40,
      ease: "smoothstep"
    }
  };
}

function narration(lineId: string, startTime: number, endTime: number, text: string): DialogueLine {
  return { lineId, speakerId: "narrator", startTime, endTime, text };
}

const cosmicTemplate = getSetTemplate("cosmic-stage")!;

export const pilotSaturnEarthDocDocument: EpisodeDocument = {
  id: "pilot-saturn-earth-doc-001",
  duration: DURATION,
  assets: { characters: [], props: [] },
  set: {
    ...cosmicTemplate.set,
    enhancement641: {
      templateId: "cosmic-stage",
      renderHost: "aura-app",
      cosmicPreset: "earth-saturn-rings",
      vsmShadows: true,
      atmosphericVfx: true,
      lookPostPass: "kodak-2383",
      seed: 64102,
      dynamicInputs: {
        planetParams: {
          preset: "earth",
          rings: true,
          cloudCoverage: 0.42,
          nightLights: true,
          axialTiltDeg: 23.4
        }
      }
    }
  },
  walkableBounds: cosmicTemplate.walkableBounds,
  shots: [
    // Chapter 1: 0–36s — A Ringed Sky (bold ~1.35x upper-right Earth+rings framing, clean lower-left typography safe zone)
    docShot("se-01-open", "establishing", 0, 7, [-1.18, 0.26, -3.5], [-1.18, 1.08, 7.85], [-0.88, 1.44, 6.35], {
      chapterTitle: "A Ringed Sky",
      fovFrom: 44,
      fovTo: 40,
      lookAtFrom: [-1.18, 0.26, -3.5],
      lookAtTo: [-0.82, 0.62, -3.5]
    }),
    docShot("se-02-ascent", "crane", 7, 14, [0.4, 1.4, -3.5], [-4.4, 0.4, 6.2], [-2.2, 2.8, 5.4]),
    docShot("se-03-equator-arc", "tracking", 14, 21, [0, 1.35, -3.5], [-1.8, 1.5, 4.4], [1.6, 1.7, 4.2]),
    docShot("se-04-ice-glint", "close-up", 21, 28, [1.2, 1.4, -3.5], [3.6, 2.2, 2.8], [2.2, 1.9, 1.5]),
    docShot("se-05-global-view", "establishing", 28, 36, [0, 1.35, -3.5], [2.8, 3.8, 6.6], [-0.4, 3.2, 7.8]),

    // Chapter 2: 36–72s — The Roche Limit
    docShot("se-06-roche-open", "dolly-zoom", 36, 43, [0, 1.35, -3.5], [-0.6, 2.0, 8.6], [0.6, 1.8, 5.8], { chapterTitle: "The Roche Limit" }),
    docShot("se-07-moon-orbit", "tracking", 43, 50, [1.4, 1.8, -3.5], [5.2, 2.8, 3.8], [3.0, 2.4, 2.2]),
    docShot("se-08-tidal-zone", "medium", 50, 58, [-0.8, 1.35, -3.5], [-4.8, 1.8, 3.6], [-2.6, 1.5, 2.0]),
    docShot("se-09-cassini-gap", "close-up", 58, 65, [0.9, 1.4, -3.5], [1.8, 3.4, 1.8], [2.8, 2.9, 0.8]),
    docShot("se-10-ring-thickness", "pan", 65, 72, [0, 1.35, -3.5], [-5.2, 1.42, 0.6], [5.2, 1.42, 0.8]),

    // Chapter 3: 72–114s — Shadows Across the Equator
    docShot("se-11-shadow-band", "crane", 72, 80, [0, 1.35, -3.5], [0.4, 5.2, 5.6], [-1.8, 3.6, 4.4], { chapterTitle: "Shadows Across the Equator" }),
    docShot("se-12-winter-hemisphere", "tracking", 80, 88, [-0.4, 1.0, -3.5], [-3.6, 0.8, 4.8], [-1.2, 1.2, 3.4]),
    docShot("se-13-climate-shift", "medium", 88, 96, [0.5, 1.5, -3.5], [3.4, 1.9, 4.6], [1.8, 2.4, 3.0]),
    docShot("se-14-ocean-cooling", "close-up", 96, 105, [0, 1.2, -3.5], [-1.4, 1.3, 2.6], [0.8, 1.4, 2.2]),
    docShot("se-15-axial-tilt", "establishing", 105, 114, [0, 1.35, -3.5], [4.2, 3.6, 6.2], [1.2, 4.4, 6.8]),

    // Chapter 4: 114–150s — Night Never Goes Dark
    docShot("se-16-night-glow", "establishing", 114, 122, [-0.6, 1.35, -3.5], [-4.8, 2.1, 6.0], [-2.8, 1.8, 4.2], { chapterTitle: "Night Never Goes Dark" }),
    docShot("se-17-silver-arch", "crane", 122, 130, [0.3, 1.6, -3.5], [0.2, 0.6, 5.2], [1.4, 2.8, 4.4]),
    docShot("se-18-satellite-hazard", "tracking", 130, 138, [1.0, 1.4, -3.5], [4.4, 1.6, 2.6], [2.4, 2.2, 3.8]),
    docShot("se-19-eclipse-notch", "close-up", 138, 144, [0, 1.4, -3.5], [-2.2, 2.8, 2.4], [-0.8, 2.2, 1.8]),
    docShot("se-20-nocturnal-bio", "medium", 144, 150, [-0.2, 1.3, -3.5], [2.2, 1.5, 4.4], [0.4, 1.6, 3.6]),

    // Chapter 5: 150–180s — The Fate of Earth's Rings
    docShot("se-21-ring-rain", "dolly-zoom", 150, 157, [0, 1.35, -3.5], [-0.8, 2.6, 5.4], [0.4, 1.9, 3.4], { chapterTitle: "The Fate of Earth's Rings" }),
    docShot("se-22-solar-heat", "tracking", 157, 163, [0.5, 1.4, -3.5], [3.2, 2.4, 4.2], [1.2, 2.0, 3.2]),
    docShot("se-23-meteor-showers", "pan", 163, 169, [-0.4, 1.4, -3.5], [-3.4, 1.9, 4.0], [-0.6, 2.2, 4.6]),
    docShot("se-24-deep-pullback", "crane", 169, 175, [0, 1.35, -3.5], [0.6, 2.2, 6.2], [0.2, 3.0, 8.8]),
    docShot("se-25-outro-hold", "establishing", 175, 180, [0, 1.35, -3.5], [0.2, 3.0, 8.8], [0, 2.8, 10.2])
  ],
  blocking: [],
  setDressing: [],
  worldState: { glowSpanSeconds: DURATION },
  dialogue: {
    language: "en",
    lines: [
      narration("se-l1", 0.5, 13.5, "Step outside anywhere on Earth and look up: a luminous band of ice and rock arches across the entire sky, brighter than a dozen full moons."),
      narration("se-l2", 14.0, 27.5, "From the equator it slices directly overhead like a razor-thin blade of sunlight. From mid-latitudes it blooms into wide golden ribbons framing every horizon."),
      narration("se-l3", 28.0, 35.5, "Yet giving Earth Saturn's rings would rewrite far more than our view of the sky."),
      narration("se-l4", 36.5, 49.5, "Rings are born inside the Roche limit—about nine thousand five hundred kilometers above Earth—where planetary gravity tears any approaching moon into trillions of fragments."),
      narration("se-l5", 50.0, 64.5, "Collisions flatten that debris into a disc two hundred eighty-two thousand kilometers across, yet often thinner than a ten-story building."),
      narration("se-l6", 65.0, 71.5, "Seen edge-on from orbital twilight, the entire ring plane almost vanishes into a hairline."),
      narration("se-l7", 72.5, 87.5, "Because Earth tilts twenty-three point four degrees, those rings cast massive, moving shadows across the winter hemisphere."),
      narration("se-l8", 88.0, 104.5, "Sunlight blocked for months at a time would chill subtropical oceans, supercharge jet streams, and reshape global monsoons."),
      narration("se-l9", 105.0, 113.5, "Summer latitudes would stay sunlit, while winter lands beneath the shadow band plunged into deep, twilight cold."),
      narration("se-l10", 114.5, 129.5, "At night, Earth would never truly go dark. Reflected sunlight off the bright ring plane would bathe continents in permanent silver twilight."),
      narration("se-l11", 130.0, 143.5, "Geostationary communications satellites would fly straight into a blizzard of orbital gravel, forcing humanity to redesign spaceflight from scratch."),
      narration("se-l12", 144.0, 149.5, "Even nocturnal ecosystems and bird migrations evolved under dark skies would have to adapt."),
      narration("se-l13", 150.5, 162.5, "Closer to the Sun than Saturn, pure water ice cannot survive Earth's warmth for long; bright rocky silicate rings would dominate instead."),
      narration("se-l14", 163.0, 174.5, "Over tens of millions of years, magnetic ring rain and atmospheric drag would steadily draw the rings downward in nightly meteor showers."),
      narration("se-l15", 175.0, 179.5, "A ringed Earth would be breathtaking—and utterly unforgettable.")
    ]
  },
  editorial: {
    composition: "DocMaster16x9",
    fps: 30,
    aspectRatios: ["16:9"],
    brandTitle: "Cosmic Scale",
    accentColor: "#38bdf8",
    burnCaptions: true,
    wordHighlightCaptions: false,
    transitionStyle: "onetake-carry",
    overlays: [
      { id: "se-ov-title", startSec: 0, endSec: 5.5, kind: "title", headline: "EARTH WITH SATURN'S RINGS", subtext: "3D Orbital & Climate Simulation", position: "bottom-left" },
      { id: "se-ov-ch1", startSec: 6.0, endSec: 11.0, kind: "chapter", headline: "01 — A RINGED SKY", subtext: "Ground-to-Orbit Perspective", position: "bottom-left" },
      { id: "se-ov-ch2", startSec: 36.0, endSec: 41.0, kind: "chapter", headline: "02 — THE ROCHE LIMIT", subtext: "Where Gravity Shatters Moons", position: "bottom-left" },
      { id: "se-ov-roche", startSec: 42.0, endSec: 50.0, kind: "metric", headline: "EARTH ROCHE LIMIT", metricValue: "~9,500 KM", position: "top-right" },
      { id: "se-ov-span", startSec: 56.0, endSec: 64.0, kind: "metric", headline: "SATURN RING SPAN", metricValue: "282,000 KM", position: "top-right" },
      { id: "se-ov-ch3", startSec: 72.0, endSec: 77.0, kind: "chapter", headline: "03 — SHADOWS ACROSS THE EQUATOR", subtext: "23.4° Axial Tilt Winter Chill", position: "bottom-left" },
      { id: "se-ov-ch4", startSec: 114.0, endSec: 119.0, kind: "chapter", headline: "04 — NIGHT NEVER GOES DARK", subtext: "Orbital Albedo & Satellite Risk", position: "bottom-left" },
      { id: "se-ov-ch5", startSec: 150.0, endSec: 155.0, kind: "chapter", headline: "05 — THE FATE OF EARTH'S RINGS", subtext: "Ring Rain & Meteor Showers", position: "bottom-left" },
      { id: "se-ov-end", startSec: 162.0, endSec: 180.0, kind: "end-card", headline: "WATCH NEXT: SPINNING BLACK HOLES", subtext: "Cosmic Scale Mini-Docs", position: "center" }
    ],
    thumbnail: {
      title: "EARTH WITH SATURN'S RINGS",
      subtitle: "What The Sky Would Really Look Like",
      atSec: 38,
      accentColor: "#38bdf8"
    }
  },
  audioMaster: {
    voiceProvider: "elevenlabs",
    voiceId: "doc-warm-baritone",
    modelId: "eleven_multilingual_v2",
    musicBedId: "orbital-wonder-stem-01",
    musicPrompt: "cinematic documentary ambient orchestral synth strings sense of cosmic scale warm wonder no vocals",
    targetLufs: -14,
    truePeakDbtp: -1.0,
    duckAttackMs: 120,
    duckReleaseMs: 280
  },
  youtube: {
    format: "long-form",
    title: "What Earth Would Look Like With Saturn's Rings (3D Orbital Simulation)",
    description:
      "What would our sky, climate, nights, and satellites look like if Earth had a ring system like Saturn? Explore the astrophysics of the Roche limit, ring shadows, and ring rain in 3D.\n\n#astronomy #earth #saturn #space #documentary",
    tags: ["earth with rings", "saturn rings", "roche limit", "space documentary", "astronomy", "orbital simulation"],
    categoryId: "28",
    madeForKids: false,
    containsSyntheticMedia: true,
    privacyStatus: "unlisted"
  }
};
