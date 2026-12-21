// The `@aura3d/engine` root carries the values its docs name and every type its exported signatures use, so a
// consumer can name them without a deep import. Values are checked at runtime; the type assertions are checked by
// the typecheck of this file.
import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as root from "../../../packages/engine/src/public/index";
import type {
  AthleteLimbHandles,
  AthleteLocomotionInput,
  AuraNavMeshBakeOptions,
  AuraNavMeshHandle,
  AuraVoiceVisemeTrack,
  BallFlightBall,
  BallFlightKit,
  NavigationPathResult,
  RacketScoring,
  RuntimeNodeMorphTargetWeights,
  VisemeSample
} from "../../../packages/engine/src/public/index";
import { AURA_PRIMITIVE_AXES as leafAxes } from "../../../packages/engine/src/agent-api/FocusSelection";
import { applyVisemeMorphInfluences as leafApply, visemeSampleToMorphInfluences as leafToMorph } from "../../../packages/engine/src/agent-api/VisemeController";
import { createAssetViewerWorkflow } from "@aura3d/workflows";

describe("@aura3d/engine root: exports used by documented features and exported signatures", () => {
  it("publishes the primitive local-axis conventions", () => {
    expect(root.AURA_PRIMITIVE_AXES).toBe(leafAxes);
    expect(root.AURA_PRIMITIVE_AXES.torus).toEqual({ ringPlane: "xy", tubeAxis: "z", thinAxis: "z" });
    expect(root.AURA_PRIMITIVE_AXES.cylinder.heightAxis).toBe("y");
    expect(root.AURA_PRIMITIVE_AXES.plane.normalAxis).toBe("y");
  });

  it("exports the viseme-to-morph helpers and drives a face from a sampled track", () => {
    expect(root.visemeSampleToMorphInfluences).toBe(leafToMorph);
    expect(root.applyVisemeMorphInfluences).toBe(leafApply);
    const track: AuraVoiceVisemeTrack = root.createAuraVoiceVisemeTrack({
      episodeId: "ep",
      language: "en",
      frameRate: 30,
      cues: [root.createGlbBlendshapeVisemeCue({ id: "c0", characterId: "host", startTime: 0, endTime: 1, visemeId: "aa", mouthOpenness: 0.8, weight: 1 })]
    });
    const sample: VisemeSample = root.sampleVisemeTrack(track, 0.5, "host");
    const influences: RuntimeNodeMorphTargetWeights = root.visemeSampleToMorphInfluences(sample);
    expect(Object.values(influences).some((weight) => weight > 0)).toBe(true);
    let applied: RuntimeNodeMorphTargetWeights | undefined;
    const node = { setMorphTargets(weights: RuntimeNodeMorphTargetWeights) { applied = weights; return this; } };
    root.applyVisemeMorphInfluences(node as unknown as Parameters<typeof root.applyVisemeMorphInfluences>[0], sample);
    expect(applied).toEqual(influences);
  });

  it("names the navigation signature types", () => {
    expectTypeOf<Parameters<typeof root.navigation.bake>[0]>().toEqualTypeOf<AuraNavMeshBakeOptions>();
    expectTypeOf<Parameters<typeof root.navigation.path>[0]>().toEqualTypeOf<AuraNavMeshHandle>();
    expectTypeOf<ReturnType<typeof root.navigation.path>>().toEqualTypeOf<NavigationPathResult>();
    const mesh = {
      computePath: () => ({ success: true, points: [[0, 0, 0], [1, 0, 1]] as const }),
      dispose() {},
      createCrowd: () => { throw new Error("not used"); }
    } as unknown as AuraNavMeshHandle;
    const result: NavigationPathResult = root.navigation.path(mesh, [0, 0, 0], [1, 0, 1]);
    expect(result).toEqual({ success: true, points: [[0, 0, 0], [1, 0, 1]] });
  });

  it("names the racket-sports kit signature types", () => {
    type Kit = typeof root.racketSports;
    expectTypeOf<Parameters<Kit["athleteRig"]["applyLimbs"]>[0]>().toEqualTypeOf<AthleteLimbHandles>();
    expectTypeOf<Parameters<Kit["athleteRig"]["locomotion"]>[0]>().toEqualTypeOf<AthleteLocomotionInput>();
    expectTypeOf<ReturnType<Kit["ballFlight"]>>().toEqualTypeOf<BallFlightKit>();
    expectTypeOf<Parameters<BallFlightKit["sample"]>[0]>().toEqualTypeOf<BallFlightBall>();
    expectTypeOf<ReturnType<Kit["scoring"]>>().toEqualTypeOf<RacketScoring>();
    const flight = root.racketSports.ballFlight({ surfaces: {} });
    const ball: BallFlightBall = { x: 0, y: 0, z: 1, vx: 0, vy: 0, vz: 0 };
    expect(flight.timeToGround(ball)).toBeGreaterThan(0);
  });

  it("keeps the deprecated `workflows` namespace working and points its deprecation at @aura3d/engine/workflows", () => {
    expect(root.workflows.assetViewer).toBe(createAssetViewerWorkflow);
    const source = readFileSync("packages/engine/src/public/index.ts", "utf8");
    expect(source).toMatch(/\/\*\*\s*@deprecated[^*]*`@aura3d\/engine\/workflows`[^*]*\*\/\s*export \{ workflows \}/);
    expect(source).not.toMatch(/Deleted from "\." in 4\.0\.0[^\n]*\n\s*export \{ workflows \}/);
  });
});
