import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash, webcrypto } from "node:crypto";
import { model } from "../../../packages/engine/src/agent-api/nodes/model";
import { defineModelAssets } from "../../../packages/engine/src/agent-api/assets/productionModels";
import { validateSceneAssets } from "../../../packages/engine/src/agent-api/diagnostics";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { awaitTypedGLBActorDisposals, createTypedGLBActor } from "../../../packages/engine/src/production-runtime/TypedGLBActor";
import { ownerUsesBuiltinModelFormats } from "../../../packages/engine/src/production-runtime/actor/builtinModelFormats";
import { createDefaultFormatRegistry } from "../../../packages/assets/src/FormatRegistry";

afterEach(() => vi.unstubAllGlobals());

const sha256 = (value: string | Uint8Array): string => createHash("sha256").update(value).digest("hex");
const OBJ = "o tri\nv 0 0 0\nv 2 0 0\nv 0 1 0\nvn 0 0 1\nf 1//1 2//1 3//1\n";
const FBX = `FBXHeaderExtension: { FBXVersion: 7400 }
GlobalSettings: { Properties70: { P: "UnitScaleFactor", "double", "Number", "", 100 } }
Objects: {
 Geometry: 1, "Geometry::Tri", "Mesh" {
  Vertices: *9 { a: 0,0,0,2,0,0,0,1,0 }
  PolygonVertexIndex: *3 { a: 0,1,-3 }
 }
 Model: 2, "Model::Tri", "Mesh" { }
}
Connections: { C: "OO", 1,2 }
`;
function binarySTL(): Uint8Array {
  const bytes = new Uint8Array(84 + 50);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, 1, true);
  [0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0].forEach((value, index) => view.setFloat32(84 + index * 4, value, true));
  return bytes;
}

function serve(body: string | Uint8Array): void {
  vi.stubGlobal("crypto", webcrypto);
  const nativeFetch = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(input).startsWith("data:")
    ? nativeFetch(input, init)
    : Promise.resolve(new Response(typeof body === "string" ? body : Uint8Array.from(body).buffer as ArrayBuffer))));
}

describe("model(assets.x) with a built-in format and no format registry", () => {
  it.each([
    ["obj", "/native/tri.obj", OBJ],
    ["stl", "/native/tri.stl", binarySTL()],
    ["fbx", "/native/tri.fbx", FBX]
  ] as const)("loads %s into render items with the authored triangle", async (format, url, source) => {
    serve(source);
    const assets = defineModelAssets({ part: { url, sha256: sha256(source) } }, { queryParam: null });
    expect(assets.refs.part.format).toBe(format);
    const node = model(assets.refs.part).toJSON();
    const owner = {};
    expect(ownerUsesBuiltinModelFormats(owner)).toBe(false);
    const actor = await createTypedGLBActor({ asset: node.asset, id: "part", width: 64, height: 64, runtimeOwner: owner });
    try {
      const items = actor.collectRenderItems();
      expect(items).toHaveLength(1);
      expect(items[0]!.geometry.topology).toBe("triangles");
      const positions = actor.pipeline.asset.meshes.flatMap((mesh) => mesh.positions);
      expect(positions).toHaveLength(3);
      expect(Math.max(...positions.map((point) => point[0]!))).toBeCloseTo(2, 5);
      expect(Math.max(...positions.map((point) => point[1]!))).toBeCloseTo(1, 5);
      // The app drains these actors on disposal, as it does for an app-supplied registry.
      expect(ownerUsesBuiltinModelFormats(owner)).toBe(true);
    } finally {
      actor.dispose();
      await awaitTypedGLBActorDisposals(owner);
    }
    expect(actor.pipeline.asset.disposed).toBe(true);
  });

  it("rejects a file whose bytes do not match the admitted digest", async () => {
    serve(OBJ);
    const assets = defineModelAssets({ part: { url: "/native/tri.obj", sha256: "0".repeat(64) } }, { queryParam: null });
    const owner = {};
    await expect(createTypedGLBActor({ asset: model(assets.refs.part).toJSON().asset, id: "part", width: 64, height: 64, runtimeOwner: owner }))
      .rejects.toThrow(/integrity|sha-?256|digest|hash/i);
    await awaitTypedGLBActorDisposals(owner);
  });

  it("still rejects a format with no parser, and lets an explicit registry narrow the formats", async () => {
    serve(OBJ);
    const unknown = defineModelAssets({ part: { url: "/native/scene.blend", sha256: sha256(OBJ) } }, { queryParam: null }).refs.part;
    await expect(createTypedGLBActor({ asset: model(unknown).toJSON().asset, id: "part", width: 64, height: 64 }))
      .rejects.toThrow(/No native model adapter is installed for format "blend"/);
    const obj = defineModelAssets({ part: { url: "/native/tri.obj", sha256: sha256(OBJ) } }, { queryParam: null }).refs.part;
    await expect(createTypedGLBActor({ asset: model(obj).toJSON().asset, id: "part", width: 64, height: 64, formatRegistry: createDefaultFormatRegistry() }))
      .rejects.toThrow(/No native format adapter/);
  });

  it("validates a scene: built-in formats pass, declared metadata is checked, other formats fail", () => {
    const refs = defineModelAssets({
      obj: { url: "/a.obj", sha256: "a".repeat(64) },
      dae: { url: "/a.dae", sha256: "a".repeat(64) },
      blend: { url: "/a.blend", sha256: "a".repeat(64) },
      vox: { url: "/a.vox", sha256: "a".repeat(64), formatMetadata: { adapter: "vox", version: "201" } }
    }, { queryParam: null }).refs;
    const states: Parameters<typeof validateSceneAssets>[1] = [];
    expect(() => validateSceneAssets(scene().add(model(refs.obj)).add(model(refs.dae)).toJSON(), states)).not.toThrow();
    expect(states.map((state) => state.id)).toEqual(["obj", "dae"]);
    expect(() => validateSceneAssets(scene().add(model(refs.blend)).toJSON(), [])).toThrow(/unsupported format "blend"/);
    expect(() => validateSceneAssets(scene().add(model(refs.vox)).toJSON(), [])).toThrow(/Format version 201 is not supported by adapter vox/);
  });
});
