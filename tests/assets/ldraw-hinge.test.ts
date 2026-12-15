import { expect, it } from "vitest";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { LDrawLoader, mergeLDrawObject, parseLDraw } from "../../packages/assets/src/loaders/LegacySceneLoaders";
import { conditionalLineVisible } from "../../packages/rendering/src/forward/ConditionalLine";

const hinge = `0 FILE assembly.ldr
0 !COLOUR Glass CODE 901 VALUE #FF8800 EDGE #0000FF ALPHA 128
1 901 0 0 0 1 0 0 0 1 0 0 0 1 leaf.dat
1 901 4 0 0 -1 0 0 0 1 0 0 0 1 leaf.dat
0 FILE leaf.dat
0 BFC CERTIFY CCW
3 16 0 0 0 1 0 0 0 1 0
3 16 0 0 0 0 0 1 1 0 0
2 24 1 0 0 0 1 0
5 24 0 0 0 1 0 0 0 1 0 0 0 1`;

it("keeps both leaf identities, mirrored winding and palette through load and merge", async () => {
  const merged = await mergeLDrawObject(hinge);
  expect([...merged.mesh.indices]).toEqual([0,1,2,3,4,5,6,8,7,9,11,10]);
  expect(merged.lines).toHaveLength(2);
  expect(merged.conditionalEdges).toHaveLength(2);
  const loader = new LDrawLoader();
  const asset = await loader.load({ type: "ldraw", url: "data:text/plain," + encodeURIComponent(hinge) }, new LoadContext());
  try {
    expect(asset.legacyScene.surfaces).toEqual(merged.surfaces);
    expect(asset.legacyScene.edges).toHaveLength(4);
    expect(asset.meshes[1]!.indices).toEqual([0,2,1,3,5,4]);
    expect(asset.materials[0]).toMatchObject({ baseColorFactor: [1,136/255,0,128/255], alphaMode: "BLEND", doubleSided: false });
    for (const i of [0,1]) {
      const source = { subfile: "leaf.dat", instance: i + 2 };
      expect(merged.surfaces[i]).toMatchObject({ ...source, start: i * 6, count: 6, colorCode: "901", doubleSided: false });
      for (const edge of [merged.lines[i], merged.conditionalEdges[i]]) {
        expect(edge).toMatchObject({ ...source, rgba: [0,0,1,1] });
      }
    }
    for (let frame = 0; frame < 64; frame++) {
      const angle = (frame + 0.5) * Math.PI / 32;
      const c = Math.cos(angle), s = Math.sin(angle);
      const camera = [1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1];
      const visible = asset.legacyScene.edges!.filter(({points, controls}) =>
        !controls || conditionalLineVisible([...points, ...controls], undefined, camera));
      expect(visible).toHaveLength(c * s < 0 ? 4 : 2);
    }
  } finally {
    loader.dispose(asset);
  }
  expect(asset.disposed).toBe(true);
});

it("consumes INVERTNEXT once across nested references and splits CLIP state", async () => {
  const doc = `0 FILE main.ldr
0 BFC CERTIFY CCW
0 BFC INVERTNEXT
1 16 0 0 0 1 0 0 0 1 0 0 0 1 sub.ldr
1 16 0 0 0 1 0 0 0 1 0 0 0 1 sub.ldr
0 FILE sub.ldr
1 16 0 0 0 1 0 0 0 1 0 0 0 1 face.dat
0 FILE face.dat
0 BFC CERTIFY CW
4 16 0 0 0 1 0 0 1 1 0 0 1 0
0 BFC NOCLIP
3 16 0 0 0 1 0 0 0 1 0
0 BFC CLIP CCW
3 16 0 0 0 1 0 0 0 1 0`;
  const { mesh, surfaces } = await mergeLDrawObject(doc);
  expect(surfaces.map(s => s.doubleSided)).toEqual([false,true,false,true]);
  expect([...mesh.indices]).toEqual([0,1,2,0,2,3,4,6,5,7,8,9,10,12,11,10,13,12,14,15,16,17,19,18]);
});

it("scopes palette overrides and rejects malformed declarations", async () => {
  const source = `0 FILE main.ldr
0 !COLOUR Outer CODE 900 VALUE #FFFF00 EDGE #123456
1 900 0 0 0 1 0 0 0 1 0 0 0 1 sub.dat
2 900 0 0 0 1 0 0
0 FILE sub.dat
0 !COLOUR Inner CODE 900 VALUE #FF0000 EDGE #00FF00
2 900 0 0 0 1 0 0
2 16 0 0 0 1 0 0`;
  const parsed = await parseLDraw(source);
  expect(parsed.edges!.map(e => e.rgba)).toEqual([[1,0,0,1],[1,1,0,1],[1,1,0,1]]);
  await expect(parseLDraw(source.replace("#FFFF00", "#FFF"))).rejects.toThrow(/LDRAW_COLOUR/);
});

it("preserves standalone edge-only documents without making a data URI the subfile name", async () => {
  const loader = new LDrawLoader();
  const url = "data:text/plain," + encodeURIComponent("2 0x200FF00 0 0 0 1 0 0");
  const asset = await loader.load({ type: "ldraw", url }, new LoadContext());
  try {
    expect(asset.legacyScene.edges).toMatchObject([{ subfile: "", rgba: [0,1,0,1] }]);
    expect(asset.meshes).toHaveLength(0);
  } finally {
    loader.dispose(asset);
  }
});
