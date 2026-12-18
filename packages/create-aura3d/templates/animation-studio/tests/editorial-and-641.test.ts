import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { animation, type AuraVec3 } from "@aura3d/engine";
import { validateEpisodeDocument } from "../src/animation-episode-validator";
import type {
  CosmicStagePreset,
  DioramaArchetype,
  EpisodeDocument,
  SetLookPostPassId,
  SetSpec,
  SetTemplate641Id,
  ShotSpec
} from "../src/episode-document";
import { moonGardenDocument } from "../src/examples/moon-garden.example";
import { pilotBlackHoleShortDocument } from "../src/examples/pilot-black-hole-short";
import { pilotHistoryDioramaShortDocument } from "../src/examples/pilot-history-diorama-short";
import { pilotSaturnEarthDocDocument } from "../src/examples/pilot-saturn-earth-doc";
import {
  createSceneDirectorRuntime,
  evaluateShotCameraPose,
  LOCKED_CAPTURE_RESOLUTION_CONFIG,
  resolveLookPostPassSpec
} from "../src/scene-director-runtime";
import { shouldUseAuraAppHost } from "../src/scene-player";
import { buildSet641RenderItems } from "../src/set-641-builder";
import { getSetTemplate, pickSetForPrompt, SET_TEMPLATES } from "../src/set-templates";
import {
  removeEditorialCutaway,
  removeEditorialOverlay,
  setEditorialConfig,
  setLookConfig,
  upsertEditorialCutaway,
  upsertEditorialOverlay
} from "../src/studio/scene-tools";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const TEMPLATE_ROOT = resolve(__dirname, "..");
const MONOREPO_ROOT = resolve(TEMPLATE_ROOT, "../../../..");

const ALL_10_TEMPLATES: readonly SetTemplate641Id[] = [
  "studio",
  "garage",
  "office",
  "kitchen",
  "moon-garden",
  "space-station",
  "meadow",
  "cosmic-stage",
  "history-diorama",
  "broadcast-desk"
];

const ALL_4_COSMIC_PRESETS: readonly CosmicStagePreset[] = [
  "earth-saturn-rings",
  "kerr-black-hole",
  "mars-orbit",
  "nebula-deep"
];

const ALL_5_DIORAMA_ARCHETYPES: readonly DioramaArchetype[] = [
  "tactical-map",
  "artifact-pedestal",
  "architectural-relief",
  "naval-coast",
  "timeline-zoom"
];

const ALL_9_POST_PASS_IDS: readonly SetLookPostPassId[] = [
  "none",
  "kodak-2383",
  "tungsten-500t",
  "edinburgh-35mm",
  "engraving-hatch",
  "painted-valley",
  "oil-paint",
  "watercolour",
  "moebius-ink"
];

function assertValidDeterministicRenderItems(setSpec: SetSpec, label: string): void {
  const first = buildSet641RenderItems(setSpec, 1.5, { quality: "final", style: "pbr", aspect: "16:9" });
  const second = buildSet641RenderItems(setSpec, 1.5, { quality: "final", style: "pbr", aspect: "16:9" });

  expect(first.length, `${label} should emit non-empty RenderItems`).toBeGreaterThan(0);
  expect(second.length, `${label} repeated seek item count`).toBe(first.length);

  const validatedGeoms = new Set<object>();
  let nonFiniteMatrixCount = 0;
  let matrixMismatchCount = 0;

  for (let i = 0; i < first.length; i += 1) {
    const a = first[i]!;
    const b = second[i]!;
    expect(b.label, `${label}[${i}] label determinism`).toBe(a.label);

    // Validate modelMatrix: 16 finite floats, bit-identical across repeated seeks at t = 1.5s.
    const matA = a.modelMatrix;
    const matB = b.modelMatrix;
    expect(matA, `${label}[${i}] modelMatrix defined`).toBeDefined();
    expect(matB, `${label}[${i}] repeated modelMatrix defined`).toBeDefined();
    expect(matA!.length).toBe(16);
    expect(matB!.length).toBe(16);
    for (let m = 0; m < 16; m += 1) {
      if (!Number.isFinite(matA![m])) nonFiniteMatrixCount += 1;
      if (!Object.is(matA![m], matB![m])) matrixMismatchCount += 1;
    }

    // Validate each unique Geometry's vertex attributes (position, normal, uv) and index bounds.
    if (!validatedGeoms.has(a.geometry)) {
      validatedGeoms.add(a.geometry);
      const vb = a.geometry.vertexBuffer;
      expect(vb.vertexCount, `${label}[${i}] vertexCount > 0`).toBeGreaterThan(0);
      expect(vb.format.hasAttribute("position"), `${label}[${i}] has position`).toBe(true);
      expect(vb.format.hasAttribute("normal"), `${label}[${i}] has normal`).toBe(true);
      expect(vb.format.hasAttribute("uv"), `${label}[${i}] has uv`).toBe(true);

      const floats = vb.floats;
      expect(floats.length).toBeGreaterThan(0);
      let nonFiniteFloatCount = 0;
      for (let f = 0; f < floats.length; f += 1) {
        if (!Number.isFinite(floats[f])) nonFiniteFloatCount += 1;
      }
      expect(nonFiniteFloatCount, `${label}[${i}] vertex floats must all be finite`).toBe(0);

      const ib = a.geometry.indexBuffer;
      expect(ib, `${label}[${i}] indexBuffer defined`).not.toBeNull();
      const indices = ib!.data;
      expect(indices.length, `${label}[${i}] indices non-empty`).toBeGreaterThan(0);
      let outOfBoundsCount = 0;
      for (let k = 0; k < indices.length; k += 1) {
        const idx = indices[k]!;
        if (idx < 0 || idx >= vb.vertexCount) outOfBoundsCount += 1;
      }
      expect(outOfBoundsCount, `${label}[${i}] indices must all be in [0, ${vb.vertexCount})`).toBe(0);
    }
  }

  expect(nonFiniteMatrixCount, `${label} finite modelMatrices`).toBe(0);
  expect(matrixMismatchCount, `${label} bit-identical transforms on repeated seek`).toBe(0);
}

describe("Aura3D 6.4.1 10-Set Procedural Builder", () => {
  it("registers all 10 SET_TEMPLATES and routes domain prompts cleanly", () => {
    expect(SET_TEMPLATES.length).toBe(10);
    const ids = SET_TEMPLATES.map((t) => t.id);
    for (const id of ALL_10_TEMPLATES) {
      expect(ids).toContain(id);
      expect(getSetTemplate(id)?.id).toBe(id);
    }
    expect(pickSetForPrompt("What happens if you fall into a spinning black hole?").id).toBe("cosmic-stage");
    expect(pickSetForPrompt("History today tabletop battlefield diorama").id).toBe("history-diorama");
    expect(pickSetForPrompt("Evening newsroom anchor broadcast desk").id).toBe("broadcast-desk");
  });

  it("builds deterministic, finite, in-bounds 6.4.1 RenderItems for all 10 templates", () => {
    for (const id of ALL_10_TEMPLATES) {
      const tpl = getSetTemplate(id);
      expect(tpl, `template ${id} exists`).toBeDefined();
      assertValidDeterministicRenderItems(tpl!.set, `template:${id}`);
    }
  });

  it("builds deterministic, finite, in-bounds RenderItems for all 4 cosmicPreset modes", () => {
    const base = getSetTemplate("cosmic-stage")!.set;
    for (const cosmicPreset of ALL_4_COSMIC_PRESETS) {
      const spec: SetSpec = {
        ...base,
        enhancement641: {
          ...(base.enhancement641 ?? { templateId: "cosmic-stage" }),
          templateId: "cosmic-stage",
          cosmicPreset,
          seed: 64110
        }
      };
      assertValidDeterministicRenderItems(spec, `cosmicPreset:${cosmicPreset}`);
    }
  });

  it("builds deterministic, finite, in-bounds RenderItems for all 5 dioramaArchetype values", () => {
    const base = getSetTemplate("history-diorama")!.set;
    for (const dioramaArchetype of ALL_5_DIORAMA_ARCHETYPES) {
      const spec: SetSpec = {
        ...base,
        enhancement641: {
          ...(base.enhancement641 ?? { templateId: "history-diorama" }),
          templateId: "history-diorama",
          dioramaArchetype,
          seed: 64120
        }
      };
      assertValidDeterministicRenderItems(spec, `dioramaArchetype:${dioramaArchetype}`);
    }
  });
});

describe("Broadcast Stage Host Routing (shouldUseAuraAppHost)", () => {
  it("routes cosmic-stage, history-diorama, broadcast-desk, renderHost:'aura-app', and dynamicInputs to true createAuraApp", () => {
    expect(shouldUseAuraAppHost(pilotBlackHoleShortDocument)).toBe(true);
    expect(shouldUseAuraAppHost(pilotSaturnEarthDocDocument)).toBe(true);
    expect(shouldUseAuraAppHost(pilotHistoryDioramaShortDocument)).toBe(true);

    // Default auto routing for all 3 dedicated broadcast sets
    for (const templateId of ["cosmic-stage", "history-diorama", "broadcast-desk"] as const) {
      const tpl = getSetTemplate(templateId)!;
      const doc: EpisodeDocument = {
        ...moonGardenDocument,
        set: {
          ...tpl.set,
          enhancement641: {
            templateId,
            renderHost: "auto"
          }
        }
      };
      expect(shouldUseAuraAppHost(doc), `auto host for ${templateId}`).toBe(true);
    }

    // Explicit renderHost: "aura-app" on a classic set
    const forcedAuraApp = setLookConfig(moonGardenDocument, {
      templateId: "moon-garden",
      renderHost: "aura-app"
    });
    expect(shouldUseAuraAppHost(forcedAuraApp)).toBe(true);

    // Explicit renderHost: "low-level" overrides even cosmic-stage
    const forcedLowLevel = setLookConfig(pilotBlackHoleShortDocument, {
      renderHost: "low-level"
    });
    expect(shouldUseAuraAppHost(forcedLowLevel)).toBe(false);

    // Dynamic inputs on a classic set route to createAuraApp
    const withDynamicInputs = setLookConfig(moonGardenDocument, {
      templateId: "meadow",
      renderHost: "auto",
      dynamicInputs: {
        demTile: { source: "usgs-3dep://sierra-valley", verticalExaggeration: 1.2, autoBiome: "alpine" }
      }
    });
    expect(shouldUseAuraAppHost(withDynamicInputs)).toBe(true);
  });

  it("keeps legacy character-dialogue moon-garden on low-level renderer", () => {
    expect(shouldUseAuraAppHost(moonGardenDocument)).toBe(false);

    const moonGarden641 = setLookConfig(moonGardenDocument, {
      templateId: "moon-garden",
      renderHost: "auto"
    });
    expect(shouldUseAuraAppHost(moonGarden641)).toBe(false);
  });
});

describe("SceneDirectorRuntime & evaluateShotCameraPose", () => {
  const shot1: ShotSpec = {
    shotId: "shot-a",
    presetId: "establishing",
    startTime: 0,
    endTime: 4,
    cameraSubject: [0, 1.4, -3.5],
    transitionIn: "cut",
    cameraRail: {
      from: [0, 2.0, 9.0],
      to: [2, 2.0, 7.0],
      lookAtFrom: [0, 1.4, -3.5],
      lookAtTo: [0, 1.4, -3.5],
      fovFrom: 42,
      fovTo: 38,
      ease: "linear"
    },
    cameraPortrait: {
      presetId: "close-up",
      cameraSubject: [0, 1.6, -3.5],
      fov: 58,
      rail: {
        from: [0, 3.2, 11.5],
        to: [-1.5, 2.6, 8.5],
        lookAtFrom: [0, 1.6, -3.5],
        lookAtTo: [0, 1.6, -3.5],
        fovFrom: 58,
        fovTo: 52,
        ease: "linear"
      }
    }
  };

  const shot2Cut: ShotSpec = {
    ...shot1,
    shotId: "shot-b",
    startTime: 4,
    endTime: 8,
    transitionIn: "cut"
  };

  const shot3Fade: ShotSpec = {
    ...shot1,
    shotId: "shot-c",
    startTime: 8,
    endTime: 12,
    transitionIn: "fade"
  };

  it("honors independent cameraPortrait (9:16) vs cameraRail (16:9)", () => {
    const landscape = evaluateShotCameraPose(shot1, 2.0, "16:9");
    const portrait = evaluateShotCameraPose(shot1, 2.0, "9:16");

    expect(landscape.source).toBe("rail");
    expect(portrait.source).toBe("portrait-rail");

    // Midpoint (u = 0.5, linear)
    expect(landscape.position[0]).toBeCloseTo(1.0, 5);
    expect(landscape.position[1]).toBeCloseTo(2.0, 5);
    expect(landscape.position[2]).toBeCloseTo(8.0, 5);
    expect(landscape.fov).toBeCloseTo(40, 5);

    expect(portrait.position[0]).toBeCloseTo(-0.75, 5);
    expect(portrait.position[1]).toBeCloseTo(2.9, 5);
    expect(portrait.position[2]).toBeCloseTo(10.0, 5);
    expect(portrait.fov).toBeCloseTo(55, 5);
    expect(portrait.position).not.toEqual(landscape.position);
  });

  it("detects shot transitions for isHardCut, invokes app.camera.cut(), and locks capture resolution", () => {
    expect(LOCKED_CAPTURE_RESOLUTION_CONFIG.dynamic).toBe(false);

    const doc: EpisodeDocument = {
      ...pilotBlackHoleShortDocument,
      duration: 12,
      shots: [shot1, shot2Cut, shot3Fade]
    };
    const runtime = createSceneDirectorRuntime(doc, { aspect: "9:16" });
    expect(runtime.getLockedResolutionConfig().dynamic).toBe(false);

    const setPose = vi.fn();
    const cut = vi.fn();
    const mockApp = {
      camera: { setPose, cut }
    } as unknown as Parameters<typeof runtime.applyToAuraApp>[0];

    // Frame 0 in shot-a: initial shot, not a mid-take hard cut
    const f0 = runtime.applyToAuraApp(mockApp, 0.5);
    expect(f0.shot.shotId).toBe("shot-a");
    expect(f0.isHardCut).toBe(false);
    expect(f0.camera.source).toBe("portrait-rail");
    expect(cut).toHaveBeenCalledTimes(0);

    // Same shot: no cut
    const f1 = runtime.applyToAuraApp(mockApp, 2.0);
    expect(f1.shot.shotId).toBe("shot-a");
    expect(f1.isHardCut).toBe(false);
    expect(cut).toHaveBeenCalledTimes(0);

    // Transition shot-a -> shot-b (transitionIn: "cut"): hard cut + app.camera.cut()
    const f2 = runtime.applyToAuraApp(mockApp, 4.1);
    expect(f2.shot.shotId).toBe("shot-b");
    expect(f2.previousShotId).toBe("shot-a");
    expect(f2.isHardCut).toBe(true);
    expect(cut).toHaveBeenCalledTimes(1);

    // Transition shot-b -> shot-c (transitionIn: "fade"): NOT a hard cut
    const f3 = runtime.applyToAuraApp(mockApp, 8.2);
    expect(f3.shot.shotId).toBe("shot-c");
    expect(f3.previousShotId).toBe("shot-b");
    expect(f3.isHardCut).toBe(false);
    expect(cut).toHaveBeenCalledTimes(1);
    expect(setPose).toHaveBeenCalledTimes(4);
  });

  it("resolves all 9 SetLookPostPassId presets cleanly", () => {
    for (const passId of ALL_9_POST_PASS_IDS) {
      const spec = resolveLookPostPassSpec(passId);
      expect(spec.id).toBe(passId);
      const pass = spec.createPass();
      if (passId === "none") {
        expect(spec.kind).toBe("none");
        expect(pass).toBeNull();
      } else {
        expect(pass, `post pass ${passId} should construct`).not.toBeNull();
        expect(typeof pass).toBe("object");
      }
    }
  });
});

describe("Engine ShotTimeline applyShotPlaybackFrame", () => {
  it("invokes app.camera.cut() on shot transitions, interpolates camera pose/FOV, and forwards blendshapeWeights", () => {
    const timeline = animation.shotTimeline({
      episodeId: "ep-shot-glue",
      frameRate: 30,
      duration: 6,
      shots: [
        {
          id: "s1",
          shotId: "s1",
          sceneId: "scene-1",
          startTime: 0,
          endTime: 3,
          transitionIn: "cut",
          camera: {
            move: "dolly",
            from: [0, 2, 10],
            to: [3, 2, 4],
            target: [0, 1, 0],
            fov: 45
          },
          characters: [
            {
              characterId: "hero",
              position: [0, 0, 0],
              action: "speak",
              animationClip: "Talk"
            }
          ],
          captureTimes: [0.5, 1.5]
        },
        {
          id: "s2",
          shotId: "s2",
          sceneId: "scene-1",
          startTime: 3,
          endTime: 6,
          transitionIn: "cut",
          camera: {
            move: "static",
            position: [-4, 3, 6],
            target: [0, 1.2, 0],
            fov: 35
          },
          characters: [
            {
              characterId: "hero",
              position: [0.5, 0, 0],
              action: "idle",
              animationClip: "Idle"
            }
          ],
          captureTimes: [3.5]
        }
      ]
    });

    const plan = animation.shotPlaybackPlan({ timeline });

    type FramePlan = ReturnType<typeof animation.sampleShotPlaybackPlan>;
    type PlaybackApp = Parameters<typeof animation.applyShotPlaybackFrame>[0];
    type CameraPose = Parameters<NonNullable<NonNullable<PlaybackApp["camera"]>["setPose"]>>[0];
    type NodeHandle = NonNullable<ReturnType<PlaybackApp["nodes"]["get"]>>;

    const setMorphTargets = vi.fn();
    const setPosition = vi.fn();
    const setPose = vi.fn<(pose: CameraPose, opts?: { readonly cut?: boolean }) => void>();
    const setFov = vi.fn<(fov: number) => void>();
    const cut = vi.fn();

    const heroNode: NodeHandle = {
      setPosition,
      setRotation: vi.fn(),
      setScale: vi.fn(),
      setVisible: vi.fn(),
      play: vi.fn(),
      setMorphTargets
    };

    const app: PlaybackApp = {
      nodes: {
        get: (id: string) => (id === "hero" ? heroNode : undefined)
      },
      camera: {
        setPose,
        setFov,
        cut
      }
    };

    // Frame at t = 1.5s (exact midpoint of shot s1): inject blendshape weights on mouth update
    const baseFrame1 = animation.sampleShotPlaybackPlan(plan, 1.5);
    const frame1: FramePlan = {
      ...baseFrame1,
      nodeUpdates: baseFrame1.nodeUpdates.map((u) => ({
        ...u,
        mouth: {
          visemeId: "AA",
          mouthOpenness: 0.72,
          primitiveMouthCard: "wide",
          blendshapeWeights: { jawOpen: 0.72, mouthFunnel: 0.35 }
        }
      }))
    };

    animation.applyShotPlaybackFrame(app, frame1);
    expect(cut).toHaveBeenCalledTimes(0);
    expect(setPose).toHaveBeenCalledTimes(1);
    const [pose1, opts1] = setPose.mock.calls[0]!;
    expect(opts1?.cut).toBe(false);
    expect((pose1.position as AuraVec3)[0]).toBeCloseTo(1.5, 5);
    expect((pose1.position as AuraVec3)[1]).toBeCloseTo(2.0, 5);
    expect((pose1.position as AuraVec3)[2]).toBeCloseTo(7.0, 5);
    expect(pose1.target).toEqual([0, 1, 0]);
    expect(pose1.fov).toBe(45);
    expect(setFov).toHaveBeenCalledWith(45);
    expect(setMorphTargets).toHaveBeenCalledTimes(1);
    expect(setMorphTargets).toHaveBeenCalledWith({ jawOpen: 0.72, mouthFunnel: 0.35 });

    // Same shot at t = 2.5s: still no cut
    animation.applyShotPlaybackFrame(app, animation.sampleShotPlaybackPlan(plan, 2.5));
    expect(cut).toHaveBeenCalledTimes(0);

    // Shot transition s1 -> s2 at t = 3.1s: MUST invoke app.camera.cut() and apply new camera pose + FOV
    animation.applyShotPlaybackFrame(app, animation.sampleShotPlaybackPlan(plan, 3.1));
    expect(cut).toHaveBeenCalledTimes(1);
    const lastPoseCall = setPose.mock.calls[setPose.mock.calls.length - 1]!;
    expect(lastPoseCall[0]).toEqual({ position: [-4, 3, 6], target: [0, 1.2, 0], fov: 35 });
    expect(lastPoseCall[1]?.cut).toBe(true);
    expect(setFov).toHaveBeenLastCalledWith(35);
  });
});

describe("EpisodeDocument Validation (Pilots, Legacy & Negative Contracts)", () => {
  it("passes all 3 pilot documents and moon-garden.example.ts with 0 errors", () => {
    const docs: readonly [string, EpisodeDocument][] = [
      ["pilot-black-hole-short", pilotBlackHoleShortDocument],
      ["pilot-saturn-earth-doc", pilotSaturnEarthDocDocument],
      ["pilot-history-diorama-short", pilotHistoryDioramaShortDocument],
      ["moon-garden.example", moonGardenDocument]
    ];

    for (const [name, doc] of docs) {
      const result = validateEpisodeDocument(doc);
      expect(result.errors, `${name} validation errors`).toEqual([]);
      expect(result.ok, `${name} should pass validation`).toBe(true);
    }
  });

  it("rejects malformed EditorialSpec, EditorialCutawayCard, renderHost, and dynamicInputs", () => {
    // 1. Malformed EditorialSpec
    const badEditorial: EpisodeDocument = {
      ...pilotBlackHoleShortDocument,
      editorial: {
        composition: "NonExistentComp" as never,
        fps: 48 as never,
        aspectRatios: [],
        overlays: [
          {
            id: "ov-bad",
            startSec: 5,
            endSec: 2,
            kind: "invalid-kind" as never,
            headline: ""
          }
        ]
      }
    };
    const edRes = validateEpisodeDocument(badEditorial);
    expect(edRes.ok).toBe(false);
    expect(edRes.errors.some((e) => e.includes("editorial.composition"))).toBe(true);
    expect(edRes.errors.some((e) => e.includes("editorial.fps"))).toBe(true);
    expect(edRes.errors.some((e) => e.includes("editorial.aspectRatios"))).toBe(true);
    expect(edRes.errors.some((e) => e.includes("ov-bad"))).toBe(true);

    // 2. Malformed EditorialCutawayCard
    const badCutaway: EpisodeDocument = {
      ...pilotSaturnEarthDocDocument,
      editorial: {
        ...pilotSaturnEarthDocDocument.editorial!,
        cutaways: [
          {
            id: "cw-bad",
            startSec: 10,
            endSec: 8,
            imagePath: "",
            layout: "floating-3d" as never
          }
        ]
      }
    };
    const cwRes = validateEpisodeDocument(badCutaway);
    expect(cwRes.ok).toBe(false);
    expect(cwRes.errors.some((e) => e.includes("cw-bad") && e.includes("imagePath"))).toBe(true);
    expect(cwRes.errors.some((e) => e.includes("cw-bad") && e.includes("layout"))).toBe(true);
    expect(cwRes.errors.some((e) => e.includes("cw-bad") && e.includes("startSec"))).toBe(true);

    // 3. Malformed renderHost
    const badHost: EpisodeDocument = {
      ...pilotBlackHoleShortDocument,
      set: {
        ...pilotBlackHoleShortDocument.set,
        enhancement641: {
          ...pilotBlackHoleShortDocument.set.enhancement641!,
          renderHost: "webgl-legacy" as never
        }
      }
    };
    const hostRes = validateEpisodeDocument(badHost);
    expect(hostRes.ok).toBe(false);
    expect(hostRes.errors.some((e) => e.includes("renderHost"))).toBe(true);

    // 4. Malformed dynamicInputs
    const badDynamic: EpisodeDocument = {
      ...pilotHistoryDioramaShortDocument,
      set: {
        ...pilotHistoryDioramaShortDocument.set,
        enhancement641: {
          ...pilotHistoryDioramaShortDocument.set.enhancement641!,
          dynamicInputs: {
            demTile: {
              source: "   ",
              boundsMeters: [-10, 0],
              verticalExaggeration: -2,
              autoBiome: "oceanic" as never
            },
            blackHoleParams: {
              spin: 2.5,
              diskTempK: -500
            },
            planetParams: {
              cloudCoverage: 1.5
            },
            heroAssets: [{ id: "h1", url: "", scale: 0 }]
          }
        }
      }
    };
    const dynRes = validateEpisodeDocument(badDynamic);
    expect(dynRes.ok).toBe(false);
    expect(dynRes.errors.some((e) => e.includes("demTile.source"))).toBe(true);
    expect(dynRes.errors.some((e) => e.includes("verticalExaggeration"))).toBe(true);
    expect(dynRes.errors.some((e) => e.includes("blackHoleParams.spin"))).toBe(true);
    expect(dynRes.errors.some((e) => e.includes("cloudCoverage"))).toBe(true);
    expect(dynRes.errors.some((e) => e.includes("heroAssets"))).toBe(true);
  });
});

describe("scene-tools Immutable Mutation & Round-Trip", () => {
  it("setLookConfig, setEditorialConfig, overlay & cutaway upsert/remove mutate immutably and round-trip cleanly", () => {
    const base = structuredClone(pilotBlackHoleShortDocument);
    const snapshotBefore = JSON.stringify(base);

    const looked = setLookConfig(base, {
      style: "pbr",
      templateId: "cosmic-stage",
      renderHost: "aura-app",
      cosmicPreset: "mars-orbit",
      lookPostPass: "tungsten-500t",
      vsmShadows: true,
      seed: 7777
    });
    expect(looked).not.toBe(base);
    expect(looked.set.enhancement641?.cosmicPreset).toBe("mars-orbit");
    expect(looked.set.enhancement641?.lookPostPass).toBe("tungsten-500t");
    expect(looked.set.enhancement641?.seed).toBe(7777);

    const configured = setEditorialConfig(looked, {
      composition: "DocMaster16x9",
      fps: 30,
      aspectRatios: ["16:9", "9:16"],
      brandTitle: "Orbit Lab",
      shortsSafeArea: true
    });
    expect(configured.editorial?.composition).toBe("DocMaster16x9");
    expect(configured.editorial?.brandTitle).toBe("Orbit Lab");

    // Overlay add -> update -> remove
    const withOv = upsertEditorialOverlay(configured, {
      id: "ov-test-1",
      startSec: 1.0,
      endSec: 4.5,
      kind: "callout",
      headline: "Event Horizon",
      subtext: "Schwarzschild Radius"
    });
    expect(withOv.editorial?.overlays.some((o) => o.id === "ov-test-1" && o.headline === "Event Horizon")).toBe(true);

    const updatedOv = upsertEditorialOverlay(withOv, {
      id: "ov-test-1",
      startSec: 1.5,
      endSec: 5.0,
      kind: "metric",
      headline: "Spin Parameter",
      metricValue: "a* = 0.94"
    });
    expect(updatedOv.editorial?.overlays.filter((o) => o.id === "ov-test-1").length).toBe(1);
    expect(updatedOv.editorial?.overlays.find((o) => o.id === "ov-test-1")?.metricValue).toBe("a* = 0.94");

    const removedOv = removeEditorialOverlay(updatedOv, "ov-test-1");
    expect(removedOv.editorial?.overlays.some((o) => o.id === "ov-test-1")).toBe(false);

    // Cutaway add -> update -> remove
    const withCw = upsertEditorialCutaway(removedOv, {
      id: "cw-nasa-1",
      startSec: 6.0,
      endSec: 11.0,
      imagePath: "dist/episodes/cutaways/m87.jpg",
      layout: "pip",
      caption: "EHT M87* Ring",
      sourceCredit: "NASA / Public Domain"
    });
    expect(withCw.editorial?.cutaways?.some((c) => c.id === "cw-nasa-1")).toBe(true);

    const updatedCw = upsertEditorialCutaway(withCw, {
      id: "cw-nasa-1",
      startSec: 6.5,
      endSec: 12.0,
      imagePath: "dist/episodes/cutaways/m87-hq.jpg",
      layout: "split",
      sourceCredit: "NASA / Public Domain"
    });
    expect(updatedCw.editorial?.cutaways?.filter((c) => c.id === "cw-nasa-1").length).toBe(1);
    expect(updatedCw.editorial?.cutaways?.find((c) => c.id === "cw-nasa-1")?.layout).toBe("split");

    // JSON round-trip + schema validation
    const roundTripped = JSON.parse(JSON.stringify(updatedCw)) as EpisodeDocument;
    const validation = validateEpisodeDocument(roundTripped);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);

    const removedCw = removeEditorialCutaway(updatedCw, "cw-nasa-1");
    expect(removedCw.editorial?.cutaways?.some((c) => c.id === "cw-nasa-1")).toBe(false);

    // Original input document was never mutated
    expect(JSON.stringify(base)).toBe(snapshotBefore);
  });
});

describe("Static Repo Hygiene Gate (Zero Paid Video API & Zero Foreign 3D Runtime)", () => {
  const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".vite", ".turbo", "out"]);
  const BINARY_EXTS = new Set([
    ".glb",
    ".gltf",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".gif",
    ".ico",
    ".mp4",
    ".webm",
    ".mov",
    ".wav",
    ".mp3",
    ".ogg",
    ".woff",
    ".woff2",
    ".ttf",
    ".wasm",
    ".pdf",
    ".zip"
  ]);

  function walkTextFiles(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walkTextFiles(full, out);
      } else if (st.isFile() && !BINARY_EXTS.has(extname(entry).toLowerCase())) {
        out.push(full);
      }
    }
    return out;
  }

  it("finds 0 banned legacy dependencies/imports across animation-studio, motion-studio/recipes, and motion-studio/skills", () => {
    const forbiddenRegex = new RegExp(
      [
        ["fal", "-client"].join(""),
        ["FAL", "_KEY"].join(""),
        ["@remotion", "/three"].join(""),
        ["@react-three", "/fiber"].join(""),
        ["from ", "['\"]three['\"]"].join("")
      ].join("|"),
      "i"
    );

    const scanRoots = [
      join(MONOREPO_ROOT, "packages/create-aura3d/templates/animation-studio"),
      join(MONOREPO_ROOT, "motion-studio/recipes"),
      join(MONOREPO_ROOT, "motion-studio/skills")
    ];

    const hits: string[] = [];
    for (const root of scanRoots) {
      for (const file of walkTextFiles(root)) {
        const text = readFileSync(file, "utf8");
        if (forbiddenRegex.test(text)) {
          hits.push(file);
        }
      }
    }

    expect(hits).toEqual([]);
  });

  it("confirms all deleted legacy fal/three directories and files do not exist", () => {
    const deletedPaths = [
      join(MONOREPO_ROOT, "motion-studio/recipes", ["fal", "-music-video"].join("")),
      join(MONOREPO_ROOT, "motion-studio/skills", ["fal", "-media-pipeline"].join("")),
      join(MONOREPO_ROOT, "motion-studio/skills", ["music", "-video-director"].join("")),
      join(MONOREPO_ROOT, "motion-studio/recipes/aura3d-parity", ["scene", "-three.html"].join(""))
    ];

    for (const p of deletedPaths) {
      expect(existsSync(p), `deleted path must not exist: ${p}`).toBe(false);
    }
  });
});
