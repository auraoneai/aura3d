/**
 * Row 30 (gap audit): `DIAGNOSTIC_ONLY_FIELDS` and every lane `diagnosticOnly.prdNN.ts` record must tell the truth.
 *
 * The table drifted: fields were wired (camera.roll, material.doubleSided, light.power, animation.*, colour-grade
 * shadows/highlights/lut/exposure, ...) while their "no consumer" rows stayed. This suite closes the loop both ways:
 *
 *  1. Every key still listed anywhere must have an entry in `STILL_UNCONSUMED`, a probe that runs the real code and
 *     shows the field is not read (or is reported OPTION_IGNORED). A new row without a proof fails.
 *  2. A listed key must not also have a `disposition: "runtime"` option-coverage row (those rows are verified to
 *     change output by tests/qr/prd15/compiler/optionProbes*.test.ts).
 *  3. Every formerly listed key has a consumer probe in `CONSUMED`: the field changes a real output, and the key is
 *     absent from the merged table. Re-adding one fails.
 */
import "@aura3d/engine";
import "@aura3d/engine/lanes";
import { describe, expect, it } from "vitest";
import { QUALITY_TIERS } from "@aura3d/rendering";
import { DIAGNOSTIC_ONLY_FIELDS, resolveQrFlags } from "@aura3d/engine-runtime/contracts";
import { OPTION_COVERAGE_ROWS } from "../../../packages/engine/src/agent-api/compiler/optionCoverage";
import { PRD01_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd01";
import { PRD02_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd02";
import { PRD03_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd03";
import { DIAGNOSTIC_ONLY_PRD04_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd04";
import { PRD05_DIAGNOSTIC_ONLY } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd05";
import { PRD06_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd06";
import { PRD07_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd07";
import { PRD09_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd09";
import { PRD10_DIAGNOSTIC_ONLY } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd10";
import { PRD15_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd15";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite";
import { createRootPostPipeline } from "../../../packages/engine/src/agent-api/postBridge";
import { createViewProjection } from "../../../packages/engine/src/agent-api/sceneMath";
import { physicalLightDescriptor } from "../../../packages/engine/src/agent-api/compiler/lights";
import { typedGLBActorDecoderOptions } from "../../../packages/engine/src/agent-api/AssetDecoders";
import { resolveAssetVariant } from "../../../packages/engine/src/production-runtime/actor/assetVariant";
import {
  applyProductionActorAnimation,
  resetProductionActorPoseStates
} from "../../../packages/engine/src/agent-api/compiler/animation";
import { resetQrAnimationFlags, setQrAnimationFlags } from "../../../packages/engine/src/agent-api/app/actorAnimationHandle";
import type { AuraLightNode, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import type { ProductionRuntimeActorEntry } from "../../../packages/engine/src/agent-api/index";

type Table = Readonly<Record<string, { readonly reason: string; readonly ownerPrd: number }>>;

const LANE_TABLES: Readonly<Record<string, Table>> = {
  contract: DIAGNOSTIC_ONLY_FIELDS,
  prd01: PRD01_DIAGNOSTIC_ONLY_FIELDS,
  prd02: PRD02_DIAGNOSTIC_ONLY_FIELDS,
  prd03: PRD03_DIAGNOSTIC_ONLY_FIELDS,
  prd04: DIAGNOSTIC_ONLY_PRD04_FIELDS,
  prd05: PRD05_DIAGNOSTIC_ONLY,
  prd06: PRD06_DIAGNOSTIC_ONLY_FIELDS,
  prd07: PRD07_DIAGNOSTIC_ONLY_FIELDS as Table,
  prd09: PRD09_DIAGNOSTIC_ONLY_FIELDS,
  prd10: PRD10_DIAGNOSTIC_ONLY,
  prd15: PRD15_DIAGNOSTIC_ONLY_FIELDS
};

const listedKeys = (): string[] => [...new Set(Object.values(LANE_TABLES).flatMap((table) => Object.keys(table)))].sort();

/** `instances.model.chunkSize` → option-coverage rows `{ builder: "instances.model", field: "chunkSize" }`. */
function coverageRowsFor(key: string) {
  return OPTION_COVERAGE_ROWS.filter((row) => `${row.builder}.${row.field}` === key);
}

const ignoredRow = (key: string): boolean =>
  coverageRowsFor(key).some((row) => row.disposition === "unsupported" && /option-ignored/.test(row.observation ?? ""));

/**
 * Fields that really have no consumer yet, each with a probe that proves it. The probe must return true only when the
 * field is still unread (or reported as OPTION_IGNORED, which the option probe suites verify end to end).
 */
const STILL_UNCONSUMED: Readonly<Record<string, () => boolean | Promise<boolean>>> = {
  // Row 18 (instances.model per-instance LOD / scatter promotion) owns these; the compiler reports each as
  // OPTION_IGNORED (tests/qr/prd15/compiler/optionProbes.models.test.ts "options the runtime does not apply").
  "instances.model.static": () => ignoredRow("instances.model.static"),
  "instances.model.chunkSize": () => ignoredRow("instances.model.chunkSize"),
  "instances.model.shadowLod": () => ignoredRow("instances.model.shadowLod"),
  "instances.model.impostor": () => ignoredRow("instances.model.impostor")
};

/** A world-space box seen by a camera; `camera` patches the spec. */
function cameraSnapshot(camera: Record<string, unknown>): AuraSceneSnapshot {
  const base = scene().add(primitives.box({ name: "probe" })).toJSON();
  return { ...base, camera: { ...base.camera, mode: "perspective", position: [0, 1, 5], target: [0, 1, 0], ...camera } } as AuraSceneSnapshot;
}
const viewProjection = (camera: Record<string, unknown>): number[] =>
  Array.from(createViewProjection(cameraSnapshot(camera), 16 / 9, 0), (n) => Math.round(n * 1e5) / 1e5);

function gradePipeline(fields: Record<string, unknown>) {
  const snapshot = scene().add(primitives.box({ name: "probe" })).add(effects.colorGrade(fields as never)).toJSON();
  return createRootPostPipeline(snapshot, snapshot.camera, undefined, QUALITY_TIERS.high).options as unknown as Record<string, unknown>;
}

const lightCandela = (power: number | undefined): unknown =>
  physicalLightDescriptor({ kind: "light", light: "point", position: [0, 2, 0], ...(power === undefined ? {} : { power }) } as unknown as AuraLightNode, "probe");

/** Drive the stateful PoseMixer dispatch for one frame and record what reached the mixer. */
function mixerCalls(animation: Record<string, unknown>): unknown[] {
  const calls: unknown[] = [];
  const action = {
    playing: true, time: 0, clip: { duration: 2 }, clampWhenFinished: false,
    setEffectiveTimeScale() {}, setLoop() {}, fadeIn() {}
  };
  const mixer = {
    skeleton: { jointNames: ["Hips", "Spine"], parentIndices: [-1, 0] },
    crossFadeTo: (clip: string, seconds: number, options: unknown) => { calls.push(["crossFadeTo", clip, options]); return action; },
    playLayer: (layer: string, clip: string, options: unknown) => { calls.push(["playLayer", layer, clip, options]); return action; },
    stopLayer: (layer: string) => { calls.push(["stopLayer", layer]); }
  };
  const actor = {
    id: "probe-actor",
    animation: {
      resolveClipName: (name: string, options?: { readonly fallback?: "error" | "first" }) => {
        calls.push(["resolveClipName", name, options?.fallback]);
        return name === "walk" || name === "run" ? name : options?.fallback === "error" ? undefined : "walk";
      },
      clipNames: () => ["walk", "run"],
      applyClips: () => ({}),
      mixer: () => mixer,
      ensureAdditiveClip: (clip: string, reference: unknown) => { calls.push(["ensureAdditiveClip", clip, reference]); return `${clip}+additive`; },
      applyPoseMixer: (_dt: number, options: unknown) => { calls.push(["applyPoseMixer", options]); return {}; }
    },
    playClip: () => ({}),
    applyMorphTargets: () => undefined
  };
  const node = { kind: "model", asset: { id: "a" }, animation: { clip: "walk", ...animation } };
  const entry = { node, actor } as unknown as ProductionRuntimeActorEntry;
  setQrAnimationFlags(resolveQrFlags({ options: ["animation"], env: {} }));
  try {
    applyProductionActorAnimation(entry, node as never, undefined, 0, new Set(), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], () => undefined);
  } finally {
    resetProductionActorPoseStates();
    resetQrAnimationFlags();
  }
  return JSON.parse(JSON.stringify(calls, (_key, value) => value instanceof Float32Array ? Array.from(value) : value));
}

const runtimeRowExists = (...keys: string[]) => (): boolean =>
  keys.every((key) => coverageRowsFor(key).some((row) => row.disposition === "runtime" && typeof row.observation === "string"));

/** Formerly listed fields with a probe showing the field changes a real output (A !== B). */
const CONSUMED: Readonly<Record<string, () => boolean | Promise<boolean>>> = {
  // Verified render-item / model-matrix rows (optionProbes.test.ts / optionProbes.models.test.ts).
  "transform.rotationOrder": runtimeRowExists("primitives.box.rotationOrder", "model.rotationOrder"),
  "transform.quaternion": runtimeRowExists("primitives.box.quaternion", "model.quaternion"),
  "material.doubleSided": runtimeRowExists("material.pbr.doubleSided", "material.metal.doubleSided"),
  "material.ior": runtimeRowExists("material.pbr.ior", "material.metal.ior"),
  "model.materialOverrides": runtimeRowExists("model.materialOverrides"),
  "model.variant": runtimeRowExists("model.variant"),
  "light.power": () => JSON.stringify(lightCandela(800)) !== JSON.stringify(lightCandela(3200)),
  "camera.up": () => JSON.stringify(viewProjection({ up: [0, 1, 0] })) !== JSON.stringify(viewProjection({ up: [1, 1, 0] })),
  "camera.roll": () => JSON.stringify(viewProjection({ roll: 0 })) !== JSON.stringify(viewProjection({ roll: 0.4 })),
  "effect.colorGrade.exposure": () => gradePipeline({ exposure: 1 }).exposure !== gradePipeline({ exposure: 1.5 }).exposure,
  "effect.colorGrade.shadows": () =>
    JSON.stringify((gradePipeline({ shadows: 1 }).grade as { shadows: unknown }).shadows) !== JSON.stringify((gradePipeline({ shadows: 0.5 }).grade as { shadows: unknown }).shadows),
  "effect.colorGrade.highlights": () =>
    JSON.stringify((gradePipeline({ highlights: 1 }).grade as { highlights: unknown }).highlights) !== JSON.stringify((gradePipeline({ highlights: 1.4 }).grade as { highlights: unknown }).highlights),
  "effect.colorGrade.lut": () => gradePipeline({}).lut === undefined && gradePipeline({ lut: "/luts/warm.cube" }).lut !== undefined,
  "createAuraApp.assets.maxTextureSize": () => {
    const flags = resolveQrFlags({ options: ["assets"], env: {} });
    return typedGLBActorDecoderOptions(flags, { maxTextureSize: 512 }).maxTextureSize === 512
      && typedGLBActorDecoderOptions(flags, { maxTextureSize: 1024 }).maxTextureSize === 1024;
  },
  "createAuraApp.assets.variant": () => {
    const asset = { id: "car", type: "model", url: "/car.glb", variants: { mobile: "/car.mobile.glb", mobileHash: "sha256-0" } } as never;
    return resolveAssetVariant(asset, "optimized").url !== resolveAssetVariant(asset, "mobile").url;
  },
  "animation.fallback": () => JSON.stringify(mixerCalls({ clip: "missing", fallback: "first" })) !== JSON.stringify(mixerCalls({ clip: "missing", fallback: "error" })),
  "animation.layer": () => JSON.stringify(mixerCalls({})) !== JSON.stringify(mixerCalls({ layer: "upper" })),
  "animation.weight": () => JSON.stringify(mixerCalls({ weight: 0.25 })) !== JSON.stringify(mixerCalls({ weight: 0.75 })),
  "animation.blendMode": () => JSON.stringify(mixerCalls({ layer: "upper" })) !== JSON.stringify(mixerCalls({ layer: "upper", blendMode: "additive" })),
  "animation.additiveReference": () =>
    JSON.stringify(mixerCalls({ blendMode: "additive", additiveReference: 0 })) !== JSON.stringify(mixerCalls({ blendMode: "additive", additiveReference: 0.5 })),
  "animation.mask": () => JSON.stringify(mixerCalls({ layer: "upper" })) !== JSON.stringify(mixerCalls({ layer: "upper", mask: { include: ["Spine"] } })),
  "animation.restPoseReset": () => JSON.stringify(mixerCalls({ restPoseReset: true })) !== JSON.stringify(mixerCalls({ restPoseReset: false }))
};

describe("DIAGNOSTIC_ONLY_FIELDS drift guard (row 30)", () => {
  it("every listed field has a recorded proof that nothing reads it", () => {
    const missing = listedKeys().filter((key) => !(key in STILL_UNCONSUMED));
    expect(missing, "listed as diagnostic-only without an unconsumed-proof probe in this test").toEqual([]);
  });

  it.each(Object.entries(STILL_UNCONSUMED))("%s is still unconsumed", async (key, proof) => {
    expect(listedKeys(), `${key} has an unconsumed proof but is no longer listed; delete its probe`).toContain(key);
    expect(await proof()).toBe(true);
  });

  it("no listed field also has a verified runtime option-coverage row", () => {
    const contradicted = listedKeys().filter((key) => coverageRowsFor(key).some((row) => row.disposition === "runtime"));
    expect(contradicted).toEqual([]);
  });

  it.each(Object.entries(CONSUMED))("%s is consumed and not listed", async (key, proof) => {
    expect(listedKeys()).not.toContain(key);
    expect(await proof()).toBe(true);
  });
});
