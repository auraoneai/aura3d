import { lookDiagnosticsSection, observeLookFrames } from "../../../packages/engine/src/agent-api/looks/lookDiagnostics";
import type { AuraApp } from "../../../packages/engine/src/agent-api/nodes/types/runtime";
import {
  recordSceneGlossiness, resolveVisualDefaults, setVisualDefaults, visualDefaultsReport, withVisualDefaultEffects
} from "../../../packages/engine/src/agent-api/app/visualDefaults";

import { describe, expect, it, vi } from "vitest";
import { diagnoseLook, repairLook, type AuraLookObservation, type AuraLookSettings } from "../../../packages/engine/src/agent-api/looks/lookRepair";
import { createLookReport } from "../../../packages/engine/src/agent-api/looks/lookReport";
import { withColdStartLook } from "../../../packages/engine/src/agent-api/looks/coldStartLook";
import { looks } from "../../../packages/engine/src/agent-api/looks/looks";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

const scene: AuraSceneSnapshot = {
  schema: "aura3d-scene-snapshot/1.0", camera: { mode: "perspective" }, diagnostics: { enabled: false },
  background: "#333333", nodes: [{ kind: "primitive", name: "subject", primitive: "box", size: [1, 1, 1] }]
};

function clean(seed: number): AuraLookObservation {
  const depth = seed + 1;
  return {
    seed, view: seed % 2, scenePath: "nodes[0]", depth: [depth, depth + 2],
    referenceSign: seed % 2 ? -1 : 1,
    ibl: { bound: true, expected: 1, sampled: 1 },
    expectedTriangles: 12 + seed, drawnTriangles: 12 + seed, srgbEncodes: 1, bakedAO: true,
    control: { input: depth, expectedDelta: depth * 2, observedDelta: depth * 2 },
    inferred: [],
    settings: {
      near: depth * 0.9, far: depth + 3, tangentSign: seed % 2 ? -1 : 1, environmentIntensity: 1,
      visible: true, outputTransfer: "linear", ambientOcclusion: false, controlGain: 2, exposure: 1.3
    }
  };
}
type Mutation = [string, keyof AuraLookSettings, number | boolean | string, Partial<AuraLookObservation>];
const cases: Mutation[] = [
  ["clipping", "near", 25, {}],
  ["tangent-sign", "tangentSign", 0, {}],
  ["lost-ibl", "environmentIntensity", 0, { ibl: { bound: true, expected: 1, sampled: 0 } }],
  ["missing-geometry", "visible", false, { drawnTriangles: 0 }],
  ["double-transfer", "outputTransfer", "srgb", { srgbEncodes: 2 }],
  ["baked-ao-overlap", "ambientOcclusion", true, {}],
  ["ineffective-control", "controlGain", 0, { control: { input: 1, expectedDelta: 2, observedDelta: 0 } }]
];

describe("seeded look mutation controls", () => {
  it("preserves 200 clean captures", () => {
    for (let i = 0; i < 200; i++) expect(diagnoseLook(clean(i))).toEqual([]);
  });
  it.each(cases)("repairs only inferred %s settings and restores the original exactly", (code, field, value, evidence) => {
    for (let seed = 0; seed < 20; seed++) {
      const reference = clean(seed);
      const settings = Object.freeze({ ...reference.settings, [field]: value });
      const sample = { ...reference, ...evidence, settings, inferred: [field] };
      const report = createLookReport(scene, undefined, undefined, [sample]);
      expect(report.findings).toMatchObject([{ code: "look/" + code, patch: { field, before: value }, seed }]);
      const result = repairLook(sample, (candidate, replaySeed) => {
        expect(replaySeed).toBe(seed);
        return Number(candidate[field] !== reference.settings[field]);
      });
      expect(result.accepted).toBe(true);
      expect(result.settings).toEqual(reference.settings);
      expect(result.undo()).toBe(settings);
      expect(repairLook({ ...sample, settings: result.settings }, () => 0).patches).toEqual([]);
      expect(repairLook({ ...sample, inferred: [] }, () => 0).settings).toBe(settings);
      expect(repairLook(sample, candidate => Number(candidate[field] !== settings[field])).settings).toBe(settings);
    }
  });
  it("does not infer missing IBL from intentional darkness or a ready resource", () => {
    const sample = { ...clean(0), intentionalDarkness: true, ibl: { bound: false, expected: 1, sampled: 0 } };
    expect(diagnoseLook(sample)).toEqual([]);
    expect(diagnoseLook({ ...sample, intentionalDarkness: false })[0].patch).toBeUndefined();
  });
  it("exposes canonical versioned profile expansions", () => {
    for (const id of ["studio", "interior", "daylight", "portrait", "cinematic", "illustrated"] as const) {
      const node = looks.preset(id).toJSON();
      const expansion = createLookReport({ ...scene, nodes: [node] }).preset?.expansion;
      expect(expansion).toBe(looks.describe(id));
      expect(expansion?.version).toBe(1);
    }
  });
  it("fits animation extremes in a portrait viewport and preserves camera and silhouette locks", () => {
    const animation = { poses: [{ min: [-6, 0, -2], max: [-4, 2, 2] }, { min: [4, -2, 0], max: [8, 6, 1] }],
      aspect: 0.5, cameraSource: "inferred" } as const;
    const { camera } = withColdStartLook(scene, animation);
    expect(camera.target).toEqual([1, 2, 0]);
    const distance = Math.hypot(...camera.position!.map((v, i) => v - camera.target![i]));
    const radius = Math.hypot(7, 4, 2);
    expect(Math.tan(Math.asin(radius / distance)) / Math.tan(camera.fov! * Math.PI / 360) / animation.aspect).toBeCloseTo(0.9);
    expect(camera.near).toBeLessThan(distance - radius);
    expect(camera.far).toBeGreaterThan(distance + radius);
    expect(withColdStartLook(scene, { ...animation, cameraSource: "authored" }).camera).toBe(scene.camera);
    expect(withColdStartLook(scene, { ...animation, intentionalSilhouette: true })).toBe(scene);
  });
});

it("restores content exclusions on cache hits and discards stale decoded gloss on remount", () => {
  const defaults = resolveVisualDefaults({ quality: "auto", tier: "high", options: {} });
  const first = {}, second = {};
  setVisualDefaults(first, defaults);
  setVisualDefaults(second, defaults);
  const applied = withVisualDefaultEffects(scene, first, ["bloom"]);
  expect(withVisualDefaultEffects(scene, second, ["bloom"])).toBe(applied);
  expect(visualDefaultsReport(defaults, second).effective).toEqual(["ambientOcclusion", "contactHardeningShadows", "grade"]);
  recordSceneGlossiness(second, { surfaces: 1, glossySurfaces: 1, glossy: true, roughness: 0.1 });
  withVisualDefaultEffects(scene, second);
  expect(visualDefaultsReport(defaults, second).effective).toContain("screenSpaceReflections");
  setVisualDefaults(second, defaults);
  withVisualDefaultEffects(scene, second, ["bloom"]);
  expect(visualDefaultsReport(defaults, second)).toEqual(visualDefaultsReport(defaults, first));
});

it("ties live observations to one app and ignores stale disposals", ({ onTestFinished }) => {
  vi.stubEnv("A3D_QR", "looks");
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const app = { scene } as AuraApp;
  const stale = observeLookFrames(app, () => []);
  const current = observeLookFrames(app, snapshot => snapshot === scene ? [{ ...clean(0), drawnTriangles: 0 }] : []);
  stale();
  expect(lookDiagnosticsSection.collect(app).report?.findings?.[0].code).toBe("look/missing-geometry");
  expect(lookDiagnosticsSection.collect({ scene } as AuraApp).report?.findings).toBeUndefined();
  current();
  expect(lookDiagnosticsSection.collect(app).report?.findings).toBeUndefined();
});

it("uses the matched exposure once and requires fresh evidence for any further correction", () => {
  const sample = {
    ...clean(0), inferred: ["exposure"] as const,
    mask: { blackFraction: 0, whiteFraction: 0.4, referenceBlack: 0, referenceWhite: 0, referenceExposure: 1, trailError: 0, trailTolerance: 0.1 }
  };
  const score = (settings: AuraLookSettings) => Math.abs(settings.exposure! - 1);
  const fixed = repairLook(sample, score);
  expect(fixed.settings.exposure).toBe(1);
  expect(repairLook({ ...sample, settings: fixed.settings }, score).patches).toEqual([]);
});
