import { afterEach, expect, it, vi } from "vitest";
import { Sampler, Texture, TextureBinding } from "@aura3d/rendering";
import { DataTextureLoader } from "../../packages/assets/src/DataTextureLoader";
import { clips, geometry } from "../../packages/assets/src/JSONAssetLoaders";
import { materials } from "../../packages/assets/src/MaterialLoader";

afterEach(() => { vi.unstubAllGlobals(); });

it("loads two external clips in seconds, preserves step and quaternion sampling, and round-trips native data", async () => {
  const document = [
    { name: "Walk", fps: 24, duration: -1, tracks: [
      { name: ".bones[Root].position", type: "vector", times: [0, 24], values: [1, 0, 0, 3, 0, 0], interpolation: 2301 },
      { name: "Root.visible", type: "number", times: [0, 24], values: [1, 0], interpolation: 2300 }
    ] },
    { name: "Turn", duration: 1, tracks: [
      { name: "Root.quaternion", type: "quaternion", times: [0, 1], values: [0, 0, 0, 1, 0, 1, 0, 0] }
    ] }
  ];
  vi.stubGlobal("fetch", async () => Response.json(document));
  const [walk, turn] = await clips.load("https://example.org/poses.json");
  expect(walk!.tracks.map(t => t.target)).toEqual(["Root.translation", "Root.visible"]);
  expect(walk!.duration).toBe(1);
  expect([0, 0.5, 1].map(t => walk!.tracks[0]!.sample(t))).toEqual([[1, 0, 0], [2, 0, 0], [3, 0, 0]]);
  expect(walk!.tracks[1]!.sample(0.5)).toBe(1);
  expect(turn!.tracks[0]!.target).toBe("Root.rotation");
  expect((turn!.tracks[0]!.sample(0.5) as readonly number[])[1]).toBeCloseTo(Math.SQRT1_2, 5);
  expect(clips.parse(turn!.toJSON())[0]!.toJSON()).toEqual(turn!.toJSON());
  expect(() => clips.parse({ ...document[0], fps: 0 })).toThrow(/fps/);
});

it("imports two indexed groups, typed colors, bounds and absolute morphs", async () => {
  const position = { type: "Float32Array", itemSize: 3, array: [0,0,0, 1,0,0, 1,1,0, 0,1,0] };
  const data = {
    attributes: { position, color: { type: "Uint8Array", itemSize: 3, normalized: true, array: [255,0,0, 0,255,0, 0,0,255, 255,255,255] } },
    index: { type: "Uint32Array", array: [0,1,2, 0,2,3] },
    groups: [{ start: 0, count: 3, materialIndex: 0 }, { start: 3, count: 3, materialIndex: 1 }],
    drawRange: { start: 3, count: 3 },
    morphAttributes: { position: [{ ...position, name: "lift", array: position.array.map((n,i) => i === 6 ? n + 1 : n) }] }
  };
  vi.stubGlobal("fetch", async () => Response.json({ data }));
  const mesh = await geometry.load("https://example.org/quad.json");
  try {
    expect(mesh.indexBuffer!.data).toEqual(new Uint32Array(data.index.array));
    expect(mesh.groups).toEqual(data.groups);
    expect(mesh.drawRange).toEqual(data.drawRange);
    // The base quad stays one unit wide. Culling must also include its fully lifted vertex.
    const base = geometry.parse({ data: { ...data, morphAttributes: {} } });
    try {
      expect(base.bounds).toEqual({ min: [0,0,0], max: [1,1,0] });
      expect(mesh.toJSON().attributes.find(a => a.name === "position")?.array).toEqual(position.array);
      expect(mesh.bounds).toEqual({ min: [0,0,0], max: [2,1,0] });
      expect(Array.from(mesh.morphTargets![0]!.positions)).toEqual([0,0,0, 0,0,0, 1,0,0, 0,0,0]);
    } finally { base.dispose(); }
    expect(mesh.toJSON().attributes.find(a => a.name === "color")).toMatchObject({ type: "uint8", normalized: true, array: data.attributes.color.array });
    expect(() => geometry.parse({ data: { ...data, index: { ...data.index, array: [0,1,4] } } })).toThrow(/outside/);
  } finally { mesh.dispose(); }
});

it("shares decoded maps across PBR and unlit descriptors, preserving sampler and alpha", async () => {
  const pixels = new Texture({ width: 2, height: 1, data: Uint8Array.of(255,0,0,255, 0,255,0,255) });
  const nearest = new Sampler({ minFilter: "nearest", magFilter: "nearest" });
  const bindings = { textures: new Map([["tiles", pixels]]), samplers: new Map([["pixel", nearest]]) };
  const properties = { baseColorTexture: "tiles", sampler: "pixel", alphaMode: "BLEND", typo: 1 };
  vi.stubGlobal("fetch", async () => Response.json({ version: 1, model: "pbr", properties }));
  const descriptor = await materials.load("https://example.org/mat.json", bindings);
  expect(descriptor.diagnostics).toEqual(["Unknown material property: typo"]);
  const a = materials.parse(JSON.parse(JSON.stringify(descriptor)), bindings).createMaterial();
  const b = materials.parse({ version: 1, model: "unlit", properties }, bindings).createMaterial();
  try {
    for (const material of [a,b]) {
      const binding = material.getParameter("u_baseColorTexture") as TextureBinding;
      expect(binding.texture).toBe(pixels);
      expect(binding.sampler.minFilter).toBe("nearest");
      expect(material.renderState.blendMode).toBe("alpha");
    }
    expect(() => materials.parse({ version: 2, model: "pbr" })).toThrow(/version/);
    expect(() => materials.parse({ type: "MeshStandardMaterial", map: "absent" }).createMaterial()).toThrow(/Unresolved/);
  } finally { a.dispose(); b.dispose(); pixels.dispose(); }
});

it("never publishes an asynchronously decoded height map after cancellation", async () => {
  const heights = Float32Array.of(0.5, -0.75, 1);
  vi.stubGlobal("fetch", async () => new Response(heights.buffer.slice(0)));
  const abort = new AbortController();
  class Heights extends DataTextureLoader<Float32Array> {
    cancel = false;
    async parse(buffer: ArrayBuffer) {
      await Promise.resolve();
      if (this.cancel) abort.abort();
      return new Float32Array(buffer);
    }
  }
  const loader = new Heights();
  const success = vi.fn();
  expect(await loader.loadAsync("https://example.org/heights")).toEqual(heights);
  expect(await loader.load("https://example.org/heights", success)).toEqual(heights);
  expect(success).toHaveBeenCalledWith(heights);
  loader.cancel = true;
  await expect(loader.load("https://example.org/heights", success, undefined, undefined, { signal: abort.signal })).rejects.toMatchObject({ name: "AbortError" });
  expect(success).toHaveBeenCalledTimes(1);
});

it("recovers positions and UVs from a shared interleaved buffer and rejects invalid offsets", () => {
  const vertices = Float32Array.of(0,0,0, 0,0, 1,0,0, 1,0, 0,1,0, 0,1);
  const data = {
    arrayBuffers: { bytes: Array.from(new Uint32Array(vertices.buffer)) },
    interleavedBuffers: { vertex: { stride: 5, type: "Float32Array", buffer: "bytes" } },
    attributes: {
      position: { isInterleavedBufferAttribute: true, data: "vertex", offset: 0, itemSize: 3 },
      uv: { isInterleavedBufferAttribute: true, data: "vertex", offset: 3, itemSize: 2 }
    }
  };
  const mesh = geometry.parse({ data });
  try {
    expect(mesh.toJSON().attributes.find(a => a.name === "uv")?.array).toEqual([0,0, 1,0, 0,1]);
    data.attributes.uv.offset = 4;
    expect(() => geometry.parse({ data })).toThrow(/interleaved layout/);
  } finally { mesh.dispose(); }
});
