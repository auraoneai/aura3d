import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { createBuiltinFormatRegistry } from "../../packages/assets/src/BuiltinFormatRegistry";
import { parseVOX } from "../../packages/assets/src/loaders/VoxelFormatLoaders";

// Fixtures written by tools/formats-fixtures/models-row40.mjs (CC0, independently authored writers).
const read = (path: string) => readFileSync(new URL(`../../fixtures/formats/${path}`, import.meta.url));
const dataUrl = (bytes: Buffer) => `data:application/octet-stream;base64,${bytes.toString("base64")}`;
const bounds = (positions: Float32Array) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, positions[i + k]!); max[k] = Math.max(max[k]!, positions[i + k]!); }
  return { min, max };
};

describe("VOX scene fixture", () => {
  const parsed = parseVOX(new Uint8Array(read("vox/scene-v200.vox")));

  it("instantiates three models through nTRN/nGRP/nSHP with pivots, shared models and a rotated instance", () => {
    expect(parsed.version).toBe(200);
    expect(parsed.instances.map((i) => i.modelId)).toEqual([0, 1, 1, 2]);
    expect(parsed.instances[1]!.model).toBe(parsed.instances[2]!.model);
    // Floor 4x4x1 pivots at (2, 2, 0); the pillars stand on it at y 1..4; the rotated bar runs along -Z at y 3..4.
    expect(bounds(parsed.mesh.positions)).toEqual({ min: [-2, 0, -4], max: [2, 4, 2] });
    expect(parsed.diagnostics).toEqual([]);
  });

  it("keeps palette colours per face and maps MATL metal, emit and glass to their own materials", () => {
    const colours = new Set<string>();
    for (let i = 0; i < parsed.mesh.colors!.length; i += 4) colours.add([...parsed.mesh.colors!.subarray(i, i + 3)].map((c) => Math.round(c * 255)).join(","));
    for (const rgb of ["230,40,40", "40,200,60", "40,80,230", "240,210,40", "245,245,245", "150,160,175", "255,140,20", "80,220,230"]) expect(colours, rgb).toContain(rgb);
    expect(parsed.mesh.materials).toEqual([
      { name: "vox-diffuse", metallic: 0, roughness: 0.7 },
      { name: "vox-metal-6", metallic: 1, roughness: 0.25 },
      expect.objectContaining({ name: "vox-emit-7", emissiveStrength: 2, emissive: [1, expect.closeTo(0.2623, 3), expect.closeTo(0.007, 3)] }),
      { name: "vox-glass-8", metallic: 0, roughness: 0.05, transmission: 0.8, ior: 1.45 }
    ]);
    expect(parsed.mesh.groups!.map((g) => g.name)).toEqual(["vox-diffuse", "vox-metal-6", "vox-emit-7", "vox-glass-8"]);
  });

  it("loads through the built-in registry as one glTF primitive per material", async () => {
    const lease = await createBuiltinFormatRegistry({ formats: ["vox"] }).load({ url: dataUrl(read("vox/scene-v200.vox")), format: "vox" }, new LoadContext());
    const resources = await lease.createGLTFRenderResources();
    expect(resources.scene.collectRenderables()).toHaveLength(4);
    const asset = lease.asset as { materials: { name?: string; metallicFactor?: number; emissiveStrength?: number; transmissionFactor?: number }[] };
    expect(asset.materials.map((m) => m.name)).toEqual(["vox-diffuse", "vox-metal-6", "vox-emit-7", "vox-glass-8"]);
    await lease.dispose();
  });
});

describe("OBJ vertex-colour fixture", () => {
  it("renders COLOR_0 corners through the built-in registry", async () => {
    const lease = await createBuiltinFormatRegistry({ formats: ["obj"] }).load({ url: `data:model/obj;base64,${read("obj/colour-quad.obj").toString("base64")}`, format: "obj" }, new LoadContext());
    const asset = lease.asset as { meshes: { colors: number[][]; positions: number[][] }[] };
    const mesh = asset.meshes[0]!;
    const at = (x: number, y: number) => mesh.colors[mesh.positions.findIndex((p) => p[0] === x && p[1] === y)];
    expect(at(-1, -1)).toEqual([1, 0, 0, 1]);
    expect(at(1, -1)).toEqual([0, 1, 0, 1]);
    expect(at(1, 1)).toEqual([0, 0, 1, 1]);
    expect(at(-1, 1)).toEqual([1, 1, 0, 1]);
    expect(at(0, 0)).toEqual([1, 1, 1, 1]);
    const resources = await lease.createGLTFRenderResources();
    const geometry = [...resources.geometryLibrary.values()][0]!;
    expect(geometry.vertexBuffer.format.hasAttribute("color")).toBe(true);
    await lease.dispose();
  });
});

describe("VOX keyed-frame animation", () => {
  const bytes = read("vox/hop-animated.vox");
  it("turns nTRN frame keys into a stepped clip with per-instance nodes and hides an instance by scale 0", () => {
    const parsed = parseVOX(new Uint8Array(bytes));
    expect(parsed.keyFrames).toEqual([0, 5, 10, 15]);
    const animated = parsed.animatedMesh!;
    expect(animated.nodes).toHaveLength(2);
    expect(animated.animation).toMatchObject({ name: "VOX animation", times: [0, 0.5, 1, 1.5], interpolation: "STEP" });
    const channel = (node: number, path: string) => animated.animation!.channels.find((c) => c.node === node && c.path === path)!.values;
    // Z-up (x, y, z) -> Y-up (x, z, -y).
    expect(channel(0, "translation")).toEqual([-4, 1, -0, 0, 4, -0, 4, 1, -0, 0, 1, -0].map((v) => v + 0));
    expect(channel(0, "rotation").slice(12)).toEqual([0, expect.closeTo(0.707107, 5), 0, expect.closeTo(0.707107, 5)]) // +90 deg about Y-up Y (Z-up Z);
    expect(channel(1, "scale")).toEqual([1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
    // A pinned frame keeps the baked static mesh.
    expect(parseVOX(new Uint8Array(bytes), { frame: 10 }).animatedMesh).toBeUndefined();
  });

  it("loads the clip through the built-in registry", async () => {
    const lease = await createBuiltinFormatRegistry({ formats: ["vox"] }).load({ url: dataUrl(bytes), format: "vox" }, new LoadContext());
    const asset = lease.asset as { animations: { name: string; duration: number }[]; scenes: unknown[] };
    expect(asset.animations.map((a) => a.name)).toEqual(["VOX animation"]);
    expect(asset.animations[0]!.duration).toBeCloseTo(1.5);
    await lease.dispose();
  });
});

describe("OBJ RGBA, smoothing group and MTL texture fixture", () => {
  it("imports vertex alpha, averages the fold normal and binds map_Kd from the referenced MTL", async () => {
    // Serve the fixture directory to the loader's fetch, as the verification route does.
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const name = String(input).split("/").pop()!;
      return new Response(read(`obj/${name}`), { headers: { "content-type": name.endsWith(".png") ? "image/png" : "text/plain" } });
    }) as typeof fetch;
    const lease = await createBuiltinFormatRegistry({ formats: ["obj"] }).load({ url: "https://site.test/fixtures/obj/folded-alpha.obj", format: "obj" }, new LoadContext())
      .finally(() => { globalThis.fetch = realFetch; });
    const asset = lease.asset as { meshes: { colors: number[][]; normals: number[][]; positions: number[][] }[]; materials: { alphaMode: string; baseColorTexture?: unknown }[]; loaderDiagnostics: { features: string[] } };
    const mesh = asset.meshes[0]!;
    expect(mesh.colors.some((c) => c[3] === 0.25)).toBe(true);
    expect(asset.materials[0]!.alphaMode).toBe("BLEND");
    expect(asset.materials[0]!.baseColorTexture).toBeDefined();
    // The two faces' normals are (+-0.655, 0, 0.756). Fold vertices (x = 0) get the area-weighted average of
    // the adjacent fan triangles, so their normal lies strictly between them; edge vertices keep their face normal.
    const fold = mesh.positions.map((p, i) => p[0] === 0 ? mesh.normals[i]! : undefined).filter(Boolean) as number[][];
    expect(fold.length).toBeGreaterThan(0);
    for (const normal of fold) { expect(Math.abs(normal[0]!)).toBeLessThan(0.5); expect(normal[2]!).toBeGreaterThan(0.85); }
    const edge = mesh.normals[mesh.positions.findIndex((p) => p[0] === -1)]!;
    expect(edge[0]).toBeCloseTo(0.655, 2);
    expect(asset.loaderDiagnostics.features).toEqual(expect.arrayContaining(["obj-smoothing-groups", "obj-vertex-colors"]));
    await lease.dispose();
  });
});
