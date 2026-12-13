import { expect, it } from "vitest";
import { createGLTFSceneAnimationRuntime, GLTFLoader, LoadContext } from "@aura3d/assets";

function interpolationFixture(): string {
  const chunks: Float32Array[] = [];
  const bufferViews: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  const accessors: object[] = [];
  let byteLength = 0;
  const add = (type: "SCALAR" | "VEC3" | "VEC4", values: readonly number[], bounds?: { min: number[]; max: number[] }) => {
    const chunk = Float32Array.from(values);
    const bufferView = chunks.push(chunk) - 1;
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: chunk.byteLength });
    byteLength += chunk.byteLength;
    const width = type === "VEC3" ? 3 : type === "VEC4" ? 4 : 1;
    return accessors.push({ bufferView, type, componentType: 5126, count: chunk.length / width, ...bounds }) - 1;
  };
  const position = add("VEC3", [0, 0, 0, 1, 0, 0, 0, 1, 0], { min: [0, 0, 0], max: [1, 1, 0] });
  const morphA = add("VEC3", [1, 0, 0, 1, 0, 0, 1, 0, 0]);
  const morphB = add("VEC3", [0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const input = add("SCALAR", [0, 0.5, 2.5], { min: [0], max: [2.5] });
  const zero3 = [0, 0, 0], zero4 = [0, 0, 0, 0], identity = [0, 0, 0, 1];
  const step = add("VEC3", [0, 0, 0, 2, 0, 0, 6, 0, 0]);
  const cubic = add("VEC3", [
    ...zero3, ...zero3, ...zero3,
    ...zero3, 2, 0, 0, 4, 0, 0,
    ...zero3, 6, 0, 0, ...zero3
  ]);
  const rotation = add("VEC4", [
    ...zero4, ...identity, ...zero4,
    ...zero4, ...identity, ...zero4,
    ...zero4, 0, 0, 1, 0, ...zero4
  ]);
  const morph = add("SCALAR", [
    0, 0, 0, 0, 0, 0,
    0, 0, 0, 0.5, 1, 0,
    0, 0, 1, 0, 0, 0
  ]);
  const doc = {
    asset: { version: "2.0" },
    buffers: [{
      byteLength, uri: "data:application/octet-stream;base64," +
        Buffer.concat(chunks.map(chunk => Buffer.from(chunk.buffer))).toString("base64")
    }],
    bufferViews, accessors,
    meshes: [{ weights: [0, 0], primitives: [{ attributes: { POSITION: position }, targets: [{ POSITION: morphA }, { POSITION: morphB }] }] }],
    nodes: [{ name: "Step" }, { name: "Cubic", mesh: 0 }, { name: "Unanimated", mesh: 0, weights: [0.25, 0.75] }],
    scenes: [{ nodes: [0, 1, 2] }],
    scene: 0,
    animations: [{
      name: "mixed",
      samplers: [step, cubic, rotation, morph].map((output, i) => ({ input, output, interpolation: i === 0 ? "STEP" : "CUBICSPLINE" })),
      channels: ["translation", "translation", "rotation", "weights"].map((path, sampler) => ({
        sampler, target: { node: sampler === 0 ? 0 : 1, path }
      }))
    }]
  };
  return "data:model/gltf+json," + encodeURIComponent(JSON.stringify(doc));
}

it("R187-505 samples nonuniform STEP and cubic TRS and two-component morph weights", async () => {
  const asset = await new GLTFLoader().load({ url: interpolationFixture(), type: "gltf" }, new LoadContext());
  const scene = asset.createScene();
  const runtime = createGLTFSceneAnimationRuntime({ scene, clips: asset.animations, asset });
  const step = scene.findByName("Step")[0]!;
  const cubic = scene.findByName("Cubic")[0]!;
  for (const [time, expected] of [[0.499, 0], [0.5, 2], [0.501, 2], [1.5, 2], [2.5, 6]] as const) {
    expect(runtime.applyClipByName("mixed", time)).toMatchObject({ missingTargets: [], morphWeightTracksApplied: 1 });
    expect(step.transform.position).toEqual([expected, 0, 0]);
  }
  runtime.applyClipByName("mixed", 1.5);
  // Hermite at the midpoint of the two-second span: h00=h01=1/2 and h10=1/8.
  expect(Math.abs(cubic.transform.position[0] - 5)).toBeLessThanOrEqual(1e-5);
  expect(cubic.transform.position.slice(1)).toEqual([0, 0]);
  const q = cubic.transform.rotation;
  expect(Math.abs(Math.hypot(...q) - 1)).toBeLessThanOrEqual(1e-5);
  expect(Math.abs(q[2] - Math.SQRT1_2)).toBeLessThanOrEqual(1e-5);
  expect(Math.abs(q[3] - Math.SQRT1_2)).toBeLessThanOrEqual(1e-5);
  expect(cubic.renderable?.morphWeights).toEqual([0.75, 0.25]);
  expect(scene.findByName("Unanimated")[0]?.renderable?.morphWeights).toEqual([0.25, 0.75]);
});
