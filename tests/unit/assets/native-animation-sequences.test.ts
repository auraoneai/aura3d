import { expect, it } from "vitest";
import { AnimationMixer } from "@aura3d/animation";
import { Geometry } from "@aura3d/rendering";
import { bvhToGltf } from "../../../packages/aura3d-cli/src/commands/convert/bvh";
import { loadRenderableAsset } from "../../../packages/assets/src/loadRenderableAsset";
import { GLTFLoader } from "../../../packages/assets/src/GLTFLoader";
import {
  bindMDDToMesh, createMD2GLTFAsset, createMD2RenderableScene, parseBVH, parseMD2, parseMDD, type MD2RenderableScene
} from "../../../packages/assets/src/loaders/AnimationFormatLoaders";

it("filters independent BVH tracks after applying source channel order and preserves duration", () => {
  const source = `HIERARCHY ROOT Root { OFFSET 1 0 0 CHANNELS 2 Zrotation Xposition }
    MOTION Frames: 2 Frame Time: 0.125
    0 0
    90 2`;
  const rotations = parseBVH(source, { importTranslation: false });
  expect(rotations.clip.tracks.map(track => track.target)).toEqual(["Root.rotation"]);
  expect(rotations.clip.tracks[0]!.sample(0.125)).toEqual([0, 0, expect.closeTo(Math.SQRT1_2, 5), expect.closeTo(Math.SQRT1_2, 5)]);
  expect(bvhToGltf(rotations, "turn")).toMatchObject({ animations: [{ channels: [{ sampler: 0, target: { node: 0, path: "rotation" } }] }] });
  const translations = parseBVH(source, { importRotation: false });
  expect(translations.clip.tracks.map(track => track.target)).toEqual(["Root.translation"]);
  expect(translations.clip.tracks[0]!.sample(0.125)).toEqual([expect.closeTo(1, 5), 2, 0]);
  const rest = parseBVH(source, { importTranslation: false, importRotation: false });
  expect(rest.clip.tracks).toHaveLength(0);
  expect([rotations, translations, rest].map(asset => asset.clip.duration)).toEqual([0.125, 0.125, 0.125]);
  expect(() => parseBVH(source.replace("90 2", "90 bad"), { importTranslation: false })).toThrow(/INVALID_NUMBER/);
});

function md2(count: number) { return parseMD2(md2Bytes(count)); }

function md2Bytes(count: number) {
  const bytes = new Uint8Array(92 + 52 * count);
  const view = new DataView(bytes.buffer);
  [0x32504449, 8, 8, 8, 52, 0, 3, 3, 1, 0, count, 68, 68, 80, 92, bytes.length, bytes.length]
    .forEach((value, i) => view.setInt32(i * 4, value, true));
  bytes.set([0, 0, 1, 0, 2, 0, 0, 0, 1, 0, 2, 0], 80);
  for (let i = 0; i < count; i++) {
    const start = 92 + 52 * i;
    for (let axis = 0; axis < 3; axis++) view.setFloat32(start + axis * 4, 1, true);
    bytes.set(new TextEncoder().encode((i < count / 2 ? "idle" : "run") + i), start + 24);
    bytes.set([0, 0, i, 0, 1, 0, i, 0, 0, 1, i, 0], start + 40);
  }
  return bytes;
}

it("projects independent MD2 clips with local times and global morph indices", async () => {
  const gltf = await createMD2GLTFAsset(md2(4));
  try {
    expect(gltf.animations.map(clip => clip.name)).toEqual(["idle", "run"]);
    expect(gltf.animations[1]!.tracks[0]!.sample(0)).toEqual([0, 1, 0]);
    expect(gltf.animations[1]!.tracks[0]!.sample(1)).toEqual([0, 0, 1]);
  } finally { new GLTFLoader().dispose(gltf); }
});

it("streams 130 MD2 frames into one bounded triangle mesh with named and absolute seeks", async () => {
  const asset = md2(130);
  const scene = await createMD2RenderableScene(asset, {}, { maxBytes: 96 });
  try {
    expect(scene.streamed).toBe(true);
    expect(scene.sequences.map(run => run.name)).toEqual(["idle", "run"]);
    const geometry = [...(scene.source.geometryLibrary as Map<string, Geometry>).values()][0]!;
    const original = geometry.vertexBuffer;
    const seek = (time: number, z: number, name?: string) => {
      scene.setTime(time, name);
      expect(geometry.vertexBuffer).toBe(original);
      for (let i = 0; i < 3; i++) expect(original.getAttribute(i, "position"))
        .toEqual([Number(i === 1), Number(i === 2), expect.closeTo(z, 5)]);
      expect(geometry.bounds.min[2]).toBeCloseTo(z, 5);
    };
    seek(0, 0);
    seek(12.9, 129);
    seek(6.45, 64.5);
    seek(0, 65, "run");
    seek(3.2, 97, "run");
    seek(99, 64, "idle");
    expect(() => scene.setTime(0, "missing")).toThrow(/MISSING_CLIP/);
  } finally { scene.dispose(); }
  expect(() => scene.setTime(0)).toThrow(/DISPOSED/);
  await expect(createMD2RenderableScene(asset, {}, { skinIndex: 1 })).rejects.toThrow(/MISSING_MD2_SKIN/);
});

it("binds a nonuniform MDD cache to an AnimationMixer and rejects reordered or incomplete identities", () => {
  const data = new DataView(new ArrayBuffer(20 + 3 * 36));
  data.setInt32(0, 3);
  data.setInt32(4, 3);
  [0, 0.25, 1].forEach((time, i) => {
    data.setFloat32(8 + i * 4, time);
    for (let j = 0; j < 9; j++) data.setFloat32(20 + 36 * i + 4 * j, i * 10 + j);
  });
  const cache = parseMDD(data.buffer);
  const geometry = Geometry.triangle();
  const ids = [21, 33, 47];
  try {
    for (const invalid of [[33, 21, 47], [21, 33]]) {
      expect(() => bindMDDToMesh(cache, geometry, ids, invalid)).toThrow(/MDD_TOPOLOGY_MISMATCH/);
    }
    const binding = bindMDDToMesh(cache, geometry, ids, [...ids]);
    const mixer = new AnimationMixer(binding);
    mixer.clipAction(binding.clip).play();
    for (const [time, first] of [[0.625, 15], [0.125, 5]] as const) {
      mixer.setTime(time);
      for (let i = 0; i < 3; i++) expect(geometry.vertexBuffer.getAttribute(i, "position"))
        .toEqual([first + i * 3, first + i * 3 + 1, first + i * 3 + 2]);
    }
    mixer.dispose();
    binding.dispose();
    expect(() => binding.setTime(0)).toThrow(/DISPOSED/);
  } finally { geometry.dispose(); }
});

it("forwards streamed playback through the lazy built-in MD2 lease and releases its scene", async () => {
  const url = "data:application/x-md2;base64," + btoa(String.fromCharCode(...md2Bytes(130)));
  const loaded = await loadRenderableAsset(url, { format: "md2" });
  try {
    const scene = await loaded.format!.createRenderableScene() as MD2RenderableScene;
    expect(scene.streamed).toBe(true);
    scene.setTime(0, "run");
    const geometry = [...(scene.source.geometryLibrary as Map<string, Geometry>).values()][0]!;
    expect(geometry.vertexBuffer.getAttribute(0, "position")).toEqual([0, 0, 65]);
    await loaded.dispose!();
    expect(() => scene.setTime(0)).toThrow(/disposed/i);
  } finally { await loaded.dispose!(); }
});

it("selects the requested resolved skin even when another skin is invalid", async () => {
  const bytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const gltf = await createMD2GLTFAsset({ ...md2(4), skinAssets: [
    { uri: "unused", bytes: new Uint8Array() }, { uri: "second.png", bytes }
  ] }, { skinIndex: 1 });
  try { expect(new Uint8Array(gltf.images[0]!.data!)).toEqual(bytes); }
  finally { new GLTFLoader().dispose(gltf); }
});

it("preserves interpolation across the boundary between two projected MD2 runs", async () => {
  const scene = await createMD2RenderableScene(md2(4));
  try {
    scene.setTime(0.15);
    const weights: number[][] = [];
    scene.source.scene!.traverse(node => {
      if (node.renderable) weights.push([...node.renderable.morphWeights]);
    });
    expect(weights).toEqual([[expect.closeTo(0.5, 5), expect.closeTo(0.5, 5), 0]]);
  } finally { scene.dispose(); }
});
