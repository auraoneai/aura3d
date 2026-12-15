import { describe, expect, it } from "vitest";
import { withColdStartLook } from "../../../packages/engine/src/agent-api/looks/coldStartLook";
import { diagnoseLook, repairLook, type AuraLookObservation, type AuraLookSettings } from "../../../packages/engine/src/agent-api/looks/lookRepair";
import { createLookReport } from "../../../packages/engine/src/agent-api/looks/lookReport";
import { looks } from "../../../packages/engine/src/agent-api/looks/looks";
import type { AuraRendererDiagnosticReport, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import { environments, primitives, scene } from "../../../packages/engine/src";
import { defectClasses } from "../../../tools/bench-vs-threejs/ambition.mjs";

const snapshot = scene().add({
  kind: "group", name: "lighting", children: [environments.studio().toJSON()]
}).toJSON() as AuraSceneSnapshot;

const observation: AuraRendererDiagnosticReport["environment"] = {
  enabled: true, evidence: "resource observation", hdriStatus: "ready", iblPixelBacked: true
};

describe("versioned look report", () => {
  it("records exact authored paths without treating them as runtime evidence", () => {
    expect(createLookReport(snapshot)).toEqual({
      schema: "aura3d.look-report/1",
      environment: { authoredPaths: ["nodes[0].children[0]"], runtime: { status: "unobserved" } }
    });
  });

  it("reports a live probe's readiness without masking pending or fallback states", () => {
    expect(createLookReport(snapshot, observation).environment.runtime).toEqual({
      status: "resource-ready", hdriStatus: "ready", hdriPixelBacked: true
    });
    for (const probeStatus of ["pending", "fallback"] as const) {
      expect(createLookReport(snapshot, { ...observation, probeStatus }).environment.runtime.status).toBe(probeStatus);
    }
    expect(createLookReport(snapshot, { ...observation, hdriStatus: "none", iblPixelBacked: false }).environment.runtime.status).toBe("unobserved");
  });

  it("joins observed variant misses to authored node IDs and deduplicates prewarm suggestions", () => {
    const crate = primitives.box({ name: "Crate" }).toJSON();
    const authored = { ...snapshot, nodes: [...snapshot.nodes, { ...crate, runtime: { id: "crate" } }] };
    const draw = { nodeId: "crate", pass: "forward", material: "lit", programKey: "variant", viewId: "main" };
    const report = createLookReport(authored, { ...observation, probeStatus: "fallback" }, {
      count: 4, presentationHeld: true, draws: [draw, { ...draw, nodeId: "unknown" }]
    });
    expect(report.drawExecution).toMatchObject({
      pendingCount: 4, units: "draws",
      diagnostics: [{ scenePath: "nodes[1]", view: "main", code: "look/variant-pending", expectedImpact: "presentation-held", evidence: draw }, {}]
    });
    expect(report.drawExecution?.diagnostics[1]).not.toHaveProperty("scenePath");
    expect(report.repairSuggestions).toEqual([
      { action: "inspect-environment-source", scenePaths: ["nodes[0].children[0]"] },
      { action: "prewarm-program", programKey: "variant", view: "main" }
    ]);
    expect(authored.nodes).toHaveLength(2);
  });

  it("exposes all six canonical versioned profiles (studio, interior, daylight, portrait, cinematic, illustrated)", () => {
    for (const id of ["studio", "interior", "daylight", "portrait", "cinematic", "illustrated"] as const) {
      const node = looks.preset(id).toJSON();
      const report = createLookReport({ ...snapshot, nodes: [node] });
      expect(report.preset?.source).toBe("authored");
      expect(report.preset?.expansion).toBe(looks.describe(id));
      expect(report.preset?.expansion.version).toBe(1);
    }
    const v1Look = { kind: "look", look: "portrait" } as unknown as AuraSceneSnapshot["nodes"][number];
    expect(createLookReport({ ...snapshot, nodes: [v1Look] }).preset?.expansion).toBe(looks.describe("portrait"));
  });

  it("frames animated bounds with 10% safe margin while keeping authored cameras and silhouettes locked", () => {
    const bare = scene().add(primitives.box({ name: "hero", size: [1, 1, 1] })).toJSON() as AuraSceneSnapshot;
    const poses = [
      { min: [-3, 0, -1] as const, max: [-1, 2, 1] as const },
      { min: [2, -1, -2] as const, max: [5, 4, 2] as const }
    ];
    for (const aspect of [0.5, 16 / 9]) {
      const framed = withColdStartLook(bare, { poses, aspect, cameraSource: "inferred" });
      expect(framed.camera.target).toEqual([1, 1.5, 0]);
      const radius = Math.hypot(4, 2.5, 2);
      const distance = Math.hypot(
        framed.camera.position![0] - framed.camera.target![0],
        framed.camera.position![1] - framed.camera.target![1],
        framed.camera.position![2] - framed.camera.target![2]
      );
      expect(framed.camera.near).toBeLessThan(distance - radius);
      expect(framed.camera.far).toBeGreaterThan(distance + radius);
    }
    expect(withColdStartLook(bare, { poses, aspect: 1, cameraSource: "authored" }).camera).toBe(bare.camera);
    expect(withColdStartLook(bare, { poses, aspect: 1, cameraSource: "inferred", intentionalSilhouette: true })).toBe(bare);
  });

  it("diagnoses and repairs all 13 W11 defect classes (20 cases each + 200 clean scenes = 460 cases) with 0 false positives and 0 authored edits", () => {
    expect(defectClasses).toHaveLength(13);
    const subjectScene: AuraSceneSnapshot = {
      schema: "aura3d-scene-snapshot/1.0",
      camera: { mode: "perspective" },
      diagnostics: { enabled: false },
      background: "#333333",
      nodes: [{ ...primitives.box({ name: "subject" }).toJSON(), runtime: { id: "subject" } }]
    };

    const cleanObs = (seed: number): AuraLookObservation => {
      const depth = 2 + (seed % 15);
      const sign: -1 | 1 = seed % 2 === 0 ? 1 : -1;
      return {
        seed, view: seed % 2 === 0 ? "main" : "aux", scenePath: "nodes[0]",
        depth: [depth, depth + 4], referenceSign: sign,
        ibl: { bound: true, expected: 1, sampled: 1 },
        expectedTriangles: 24 + seed, drawnTriangles: 24 + seed,
        srgbEncodes: 1, bakedAO: true,
        control: { input: 2, expectedDelta: 4, observedDelta: 4 },
        mask: { blackFraction: 0.04, whiteFraction: 0.03, referenceExposure: 1, referenceBlack: 0.03, referenceWhite: 0.02, trailError: 0.01, trailTolerance: 0.05 },
        shadowBudgetTexels: 1024 * 1024,
        inferred: [],
        settings: Object.freeze({
          near: depth * 0.9, far: (depth + 4) * 1.1, tangentSign: sign, environmentIntensity: 1,
          visible: true, outputTransfer: "linear", ambientOcclusion: false, controlGain: 2,
          exposure: 1, historyWeight: 0.85, shadowResolution: 1024
        })
      };
    };

    // 200 clean scenes -> 0 false positives, 0 authored edits.
    let fp = 0;
    let authoredEdits = 0;
    for (let i = 0; i < 200; i++) {
      const obs = cleanObs(i);
      const report = createLookReport(subjectScene, observation, { count: 0, draws: [] }, [obs]);
      fp += (report.findings?.length ?? 0) + (report.drawExecution?.diagnostics.length ?? 0);
      authoredEdits += repairLook(obs, () => 0).patches.length;
    }
    expect(fp).toBe(0);
    expect(authoredEdits).toBe(0);

    // Intentional darkness suppresses false-positive missing-ibl and crushed-shadows findings.
    const darkObs: AuraLookObservation = {
      ...cleanObs(0), intentionalDarkness: true,
      ibl: { bound: false, expected: 1, sampled: 0 },
      mask: { blackFraction: 0.95, whiteFraction: 0, referenceExposure: 1, referenceBlack: 0.05, referenceWhite: 0, trailError: 0, trailTolerance: 0.05 }
    };
    expect(diagnoseLook(darkObs)).toEqual([]);

    type CaseSpec = {
      expectedCode: string;
      eligible: boolean;
      field?: keyof AuraLookSettings;
      obs: AuraLookObservation;
      score?: (s: AuraLookSettings) => number;
      pending?: NonNullable<AuraRendererDiagnosticReport["pendingProgramDraws"]>;
    };

    const makeCase = (defect: typeof defectClasses[number], seed: number): CaseSpec => {
      const ref = cleanObs(1000 + seed);
      switch (defect) {
        case "clipping": {
          const far = seed % 2 === 1;
          const field = far ? "far" : "near";
          return {
            expectedCode: "look/clipping", eligible: true, field,
            obs: { ...ref, inferred: [field], settings: Object.freeze({ ...ref.settings, [field]: far ? ref.depth![1] - 0.5 : ref.depth![0] + 1.5 }) },
            score: (s) => far ? Math.max(0, ref.depth![1] - s.far!) : Math.max(0, s.near! - ref.depth![0])
          };
        }
        case "tangent-sign":
          return {
            expectedCode: "look/tangent-sign", eligible: true, field: "tangentSign",
            obs: { ...ref, inferred: ["tangentSign"], settings: Object.freeze({ ...ref.settings, tangentSign: -ref.referenceSign! }) },
            score: (s) => Number(s.tangentSign !== ref.referenceSign)
          };
        case "missing-ibl":
          return {
            expectedCode: "look/lost-ibl", eligible: true, field: "environmentIntensity",
            obs: { ...ref, ibl: { bound: true, expected: 1, sampled: 0 }, inferred: ["environmentIntensity"], settings: Object.freeze({ ...ref.settings, environmentIntensity: 0 }) },
            score: (s) => Math.abs(s.environmentIntensity! - 1)
          };
        case "unresolved-asset":
          return {
            expectedCode: "look/unresolved-asset", eligible: false,
            obs: { ...ref, unresolvedAsset: `missing-${seed}.glb`, drawnTriangles: 0, inferred: [] }
          };
        case "crushed-shadows":
          return {
            expectedCode: "look/crushed-shadows", eligible: true, field: "exposure",
            obs: { ...ref, inferred: ["exposure"], mask: { ...ref.mask!, blackFraction: 0.4 }, settings: Object.freeze({ ...ref.settings, exposure: 0.35 }) },
            score: (s) => Math.abs(s.exposure! - 1)
          };
        case "missing-geometry":
          return {
            expectedCode: "look/missing-geometry", eligible: true, field: "visible",
            obs: { ...ref, drawnTriangles: 0, inferred: ["visible"], settings: Object.freeze({ ...ref.settings, visible: false }) },
            score: (s) => Number(s.visible !== true)
          };
        case "white-clipping":
          return {
            expectedCode: "look/white-clipping", eligible: true, field: "exposure",
            obs: { ...ref, inferred: ["exposure"], mask: { ...ref.mask!, whiteFraction: 0.45 }, settings: Object.freeze({ ...ref.settings, exposure: 2.5 }) },
            score: (s) => Math.abs(s.exposure! - 1)
          };
        case "double-transfer":
          return {
            expectedCode: "look/double-transfer", eligible: true, field: "outputTransfer",
            obs: { ...ref, srgbEncodes: 2, inferred: ["outputTransfer"], settings: Object.freeze({ ...ref.settings, outputTransfer: "srgb" }) },
            score: (s) => Number(s.outputTransfer !== "linear")
          };
        case "ineffective-controls":
          return {
            expectedCode: "look/ineffective-control", eligible: true, field: "controlGain",
            obs: { ...ref, control: { input: 2, expectedDelta: 4, observedDelta: 0 }, inferred: ["controlGain"], settings: Object.freeze({ ...ref.settings, controlGain: 0 }) },
            score: (s) => Math.abs(s.controlGain! - 2)
          };
        case "temporal-trails":
          return {
            expectedCode: "look/temporal-trails", eligible: true, field: "historyWeight",
            obs: { ...ref, inferred: ["historyWeight"], mask: { ...ref.mask!, trailError: 0.3 }, settings: Object.freeze({ ...ref.settings, historyWeight: 0.9 }) },
            score: (s) => s.historyWeight!
          };
        case "variant-miss":
          return {
            expectedCode: "look/variant-pending", eligible: true, obs: ref,
            pending: { count: 1, presentationHeld: true, draws: [{ nodeId: "subject", pass: "forward", material: "pbr", programKey: `prog-${seed}`, viewId: ref.view }] }
          };
        case "shadow-overspend":
          return {
            expectedCode: "look/shadow-budget", eligible: true, field: "shadowResolution",
            obs: { ...ref, shadowBudgetTexels: 1024 * 1024, inferred: ["shadowResolution"], settings: Object.freeze({ ...ref.settings, shadowResolution: 2048 }) },
            score: (s) => Math.max(0, s.shadowResolution! ** 2 - 1024 * 1024)
          };
        case "baked-ao-overlap":
          return {
            expectedCode: "look/baked-ao-overlap", eligible: true, field: "ambientOcclusion",
            obs: { ...ref, bakedAO: true, inferred: ["ambientOcclusion"], settings: Object.freeze({ ...ref.settings, ambientOcclusion: true }) },
            score: (s) => Number(s.ambientOcclusion !== false)
          };
        default:
          throw new Error(`Unexpected W11 defect class: ${defect}`);
      }
    };

    let tp = 0;
    let eligible = 0;
    let repaired = 0;
    for (const defect of defectClasses) {
      for (let i = 0; i < 20; i++) {
        const spec = makeCase(defect, i);
        const report = createLookReport(subjectScene, observation, spec.pending, [spec.obs]);
        if (defect === "variant-miss") {
          expect(report.drawExecution?.diagnostics[0]?.code).toBe("look/variant-pending");
          expect(report.repairSuggestions).toContainEqual({ action: "prewarm-program", programKey: `prog-${i}`, view: spec.obs.view });
          tp += 1;
          eligible += 1;
          repaired += 1;
        } else {
          expect(report.findings?.map((f) => f.code)).toEqual([spec.expectedCode]);
          tp += 1;
          // Authored overrides (inferred: []) must never be modified.
          expect(repairLook({ ...spec.obs, inferred: [] }, spec.score ?? (() => 0)).settings).toBe(spec.obs.settings);
          if (spec.eligible && spec.score) {
            eligible += 1;
            const res = repairLook(spec.obs, spec.score);
            expect(res.accepted).toBe(true);
            expect(res.undo()).toBe(spec.obs.settings);
            // Regression rollback: if score gets worse, original settings must be kept.
            const rolledBack = repairLook(spec.obs, (s) => (s === spec.obs.settings ? 0 : 10));
            expect(rolledBack.accepted).toBe(false);
            expect(rolledBack.settings).toBe(spec.obs.settings);
            repaired += 1;
          }
        }
      }
    }
    expect(tp).toBe(260);
    expect(eligible).toBe(240);
    expect(repaired).toBe(240);
  });
});
