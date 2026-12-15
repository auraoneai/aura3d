import { describe, expect, it } from "vitest";
import { GLTFLoader, LoadContext, createGLTFRenderResources } from "@aura3d/assets";
import { model } from "../../../packages/engine/src/agent-api/nodes/model";
import { instances } from "../../../packages/engine/src/agent-api/nodes/instances";
import { collectEmbeddedModelLights } from "../../../packages/engine/src/agent-api/compiler/modelEmbeddedLights";
import { litQuad } from "../../browser/parity-loading-gltf-fixtures";

/**
 * three.js r187 parity, loading step: `model(asset, { embeddedLights: true })` and `KHR_lights_punctual`.
 * The lights of a loaded glTF are read from its scene graph and placed in world space by the model's matrix.
 */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

async function lightsOf(document: Buffer, modelMatrix: readonly number[] = IDENTITY) {
  const asset = await new GLTFLoader().load({ url: `data:model/gltf+json;base64,${document.toString("base64")}`, format: "gltf" }, new LoadContext());
  const resources = await createGLTFRenderResources(asset);
  try {
    return { asset, lights: collectEmbeddedModelLights({ pipeline: { resources } }, modelMatrix) };
  } finally {
    resources.dispose();
  }
}

const close = (actual: readonly number[], expected: readonly number[]) =>
  actual.forEach((value, index) => expect(value, `component ${index}`).toBeCloseTo(expected[index]!, 5));

describe("glTF KHR_lights_punctual lights of a model", () => {
  it("places a directional light and points it down its node's -z axis", async () => {
    const { lights } = await lightsOf(litQuad({ type: "directional", intensity: 3, color: [1, 0.5, 0.25] }, { translation: [0, 0, 3] }));
    expect(lights).toHaveLength(1);
    expect(lights[0]!.kind).toBe("directional");
    // The file's number is the light's intensity, unchanged, as in three.js.
    expect(lights[0]!.intensity).toBe(3);
    close(lights[0]!.color, [1, 0.5, 0.25]);
    close(lights[0]!.direction, [0, 0, -1]);
    expect(lights[0]!.castsShadow).toBe(false);
  });

  it("turns the light with its node's rotation", async () => {
    // 90 degrees about y turns local -z into world -x.
    const { lights } = await lightsOf(litQuad({ type: "directional", intensity: 5 }, { rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] }));
    close(lights[0]!.direction, [-1, 0, 0]);
  });

  it("gives a point light without range an unlimited range, and keeps an authored range", async () => {
    const unlimited = await lightsOf(litQuad({ type: "point", intensity: 5 }, { translation: [1, 2, 3] }));
    expect(unlimited.lights[0]!.kind).toBe("point");
    expect(unlimited.lights[0]!.range).toBe(0);
    close(unlimited.lights[0]!.position, [1, 2, 3]);
    // The loaded asset still reports the bound of 10 it always has, plus the absence of an authored range.
    expect(unlimited.asset.lights[0]!.range).toBe(10);
    expect(unlimited.asset.lights[0]!.authoredRange).toBeUndefined();
    const ranged = await lightsOf(litQuad({ type: "point", intensity: 5, range: 4 }, { translation: [1, 2, 3] }));
    expect(ranged.lights[0]!.range).toBe(4);
    expect(ranged.asset.lights[0]!.authoredRange).toBe(4);
  });

  it("reads the cone of a spot light", async () => {
    const { lights } = await lightsOf(litQuad({ type: "spot", intensity: 5, spot: { innerConeAngle: 0.15, outerConeAngle: 0.3 } }, { translation: [0, 0, 2] }));
    expect(lights[0]!.kind).toBe("spot");
    expect(lights[0]!.spotAngle).toBeCloseTo(0.3, 6);
    // Penumbra is the share of the cone between the inner and the outer angle.
    expect(lights[0]!.penumbra).toBeCloseTo(0.5, 6);
    close(lights[0]!.direction, [0, 0, -1]);
  });

  it("moves, turns and scales a light with the matrix its model is drawn with", async () => {
    // Model placed at (10, 0, 0), turned 90 degrees about y (x to -z, z to x) and scaled by 2.
    const placed = [0, 0, -2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 10, 0, 0, 1];
    const { lights } = await lightsOf(litQuad({ type: "spot", intensity: 5, range: 4, spot: { outerConeAngle: 0.3 } }, { translation: [0, 0, 3] }), placed);
    close(lights[0]!.position, [16, 0, 0]);
    close(lights[0]!.direction, [-1, 0, 0]);
    expect(lights[0]!.range).toBeCloseTo(8, 6);
    expect(lights[0]!.intensity).toBe(5);
  });

  it("returns no lights for a model that authored none", async () => {
    const { texturedQuad } = await import("../../browser/parity-loading-gltf-fixtures");
    expect((await lightsOf(texturedQuad({ slot: "unlit" }))).lights).toEqual([]);
  });
});

describe("model embeddedLights option", () => {
  const asset = model.unverifiedUrl("/models/lamp.glb");

  it("is off unless asked for, so an existing scene is unchanged", () => {
    expect(model(asset).toJSON().embeddedLights).toBeUndefined();
    expect(model(asset, { embeddedLights: false }).toJSON().embeddedLights).toBeUndefined();
    expect(model(asset, { embeddedLights: true }).toJSON().embeddedLights).toBe(true);
  });

  it("rejects an unknown policy or invalid shadow selector", () => {
    expect(() => model(asset, { embeddedLights: { mode: "additive", shadows: [{ light: -1 }] } })).toThrow(/shadow/);
    expect(() => model(asset, { embeddedLights: "embedded" as never })).toThrow(/model\.embeddedLights accepts true or false/);
  });

  it("retains lights on instances.model", () => {
    const node = instances.model(asset, { transforms: [{ position: [0, 0, 0] }], embeddedLights: true }).toJSON() as { embeddedLights?: unknown; unappliedOptions?: readonly string[] };
    expect(node.embeddedLights).toBe(true);
    expect(node.unappliedOptions?.join("\n") ?? "").not.toContain('option "embeddedLights" is accepted but not applied');
  });
});
