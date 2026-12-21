import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { FBXLoader, parseFBX } from "../../../packages/assets/src/loaders/FBXLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";

type Field = string | number | number[];
type RecordNode = [name: string, fields: Field[], children?: RecordNode[]];
const prop = (name: string, ...values: number[]): RecordNode => ["P", [name, "", "", "A", ...values]];
const connection = (from: number, to: number, property?: string): RecordNode =>
  ["C", property ? ["OP", from, to, property] : ["OO", from, to]];

function rig(): RecordNode[] {
  const objects: RecordNode[] = [
    ["Model", [1, "Model::Face", "Mesh"], [["Properties70", [], [prop("RotationPivot", 1, 0, 0)]]]],
    ["Geometry", [2, "Geometry::Base", "Mesh"], [
      ["Vertices", [[0, 0, 0, 2, 0, 0, 1, 1, 0]]], ["PolygonVertexIndex", [[0, 1, -3]]],
      ["LayerElementUV", [0], [["UV", [[0, 0, 1, 0, 0, 1]]]]],
      ["LayerElementUV", [1], [["UV", [[0.25, 0.5, 1, 0, 0, 1]]]]]
    ]],
    ["Deformer", [3, "Deformer::Expression", "BlendShape"]],
    ["Deformer", [4, "Deformer::Smile", "BlendShapeChannel"], [["FullWeights", [[50, 100]]], ["DeformPercent", [25]]]],
    ["Geometry", [5, "Geometry::Half", "Shape"], [["Indexes", [[1]]], ["Vertices", [[0, 0.2, 0]]]]],
    ["Geometry", [6, "Geometry::Full", "Shape"], [["Indexes", [[1]]], ["Vertices", [[0, 0.8, 0]]], ["Normals", [[0, 0.1, 0]]]]],
    ["Model", [7, "Model::Lens", "Camera"]],
    ["NodeAttribute", [8, "NodeAttribute::Lens", "Camera"], [["Properties70", [], [prop("FieldOfView", 50)]]]],
    ["Model", [9, "Model::Key", "Light"]],
    ["NodeAttribute", [10, "NodeAttribute::Key", "Light"]],
    ["Constraint", [11, "Constraint::Look", "Aim"]],
    ["AnimationLayer", [12, "AnimLayer::Base", ""]],
    ["AnimationStack", [13, "AnimStack::Smile", ""]]
  ];
  const links = [connection(2, 1), connection(3, 2), connection(4, 3), connection(5, 4), connection(6, 4),
    connection(8, 7), connection(10, 9), connection(12, 13)];
  function animate(id: number, target: number, property: string, axis: string, values: number[], flag: number) {
    objects.push(["AnimationCurveNode", [id, "AnimCurveNode::" + property, ""]],
      ["AnimationCurve", [id + 1, "AnimCurve::" + property, ""], [
        ["KeyTime", [[0, 46186158000]]], ["KeyValueFloat", [values]], ["KeyAttrFlags", [[flag]]],
        ["KeyAttrDataFloat", [[0, 0, 0, 0]]], ["KeyAttrRefCount", [[2]]]
      ]]);
    links.push(connection(id + 1, id, "d|" + axis), connection(id, target, property), connection(id, 12));
  }
  animate(20, 4, "DeformPercent", "DeformPercent", [0, 100], 8);
  animate(22, 1, "Lcl Rotation", "Z", [0, 90], 4);
  animate(24, 8, "FieldOfView", "FieldOfView", [50, 80], 4);
  animate(26, 10, "Intensity", "Intensity", [100, 250], 2);
  return [["FBXHeaderExtension", [], [["FBXVersion", [7400]]]], ["Objects", [], objects], ["Connections", [], links]];
}

function ascii(nodes: RecordNode[]): string {
  return nodes.map(([name, fields, children]) => {
    const values = fields.map(v => Array.isArray(v) ? `*${v.length} { a: ${v.join(",")} }` : JSON.stringify(v));
    return `${name}: ${values.join(",")}${children ? " {\n" + ascii(children) + "\n}" : ""}`;
  }).join("\n");
}

// Miniature FBX 7400 writer. Use real int64 tick arrays and absolute offsets.
function binary(nodes: RecordNode[]): Buffer {
  const bytes = Buffer.alloc(16384);
  let cursor = bytes.write("Kaydara FBX Binary  \0\x1a\0");
  cursor = bytes.writeUInt32LE(7400, cursor);
  function write([name, fields, nested]: RecordNode) {
    const start = cursor;
    cursor += 13;
    bytes[start + 12] = bytes.write(name, cursor);
    cursor += name.length;
    const begin = cursor;
    for (const field of fields) {
      if (typeof field === "string") {
        bytes[cursor++] = 83;
        cursor = bytes.writeUInt32LE(field.length, cursor);
        cursor += bytes.write(field, cursor);
      } else if (typeof field === "number") {
        bytes[cursor++] = 68;
        cursor = bytes.writeDoubleLE(field, cursor);
      } else {
        const ticks = name === "KeyTime";
        bytes[cursor++] = ticks ? 108 : 100;
        cursor = bytes.writeUInt32LE(field.length, cursor);
        cursor += 4;
        cursor = bytes.writeUInt32LE(field.length * 8, cursor);
        for (const value of field) cursor = ticks ? bytes.writeBigInt64LE(BigInt(value), cursor) : bytes.writeDoubleLE(value, cursor);
      }
    }
    bytes.writeUInt32LE(fields.length, start + 4);
    bytes.writeUInt32LE(cursor - begin, start + 8);
    if (nested) { nested.forEach(write); cursor += 13; }
    bytes.writeUInt32LE(cursor, start);
  }
  nodes.forEach(write);
  return bytes.subarray(0, cursor + 13);
}

describe("R187-566 FBX animated facial rig", () => {
  for (const format of ["ASCII", "binary"]) it(`samples 30 ${format} poses and keeps animated scene attributes`, async () => {
    const bytes = format === "ASCII" ? Buffer.from(ascii(rig())) : binary(rig());
    const loader = new FBXLoader();
    const asset = await loader.load({ url: "data:application/octet-stream;base64," + bytes.toString("base64"), type: "fbx" }, new LoadContext());
    try {
      // The Aim constraint has no constrained or source model connected, so it is reported, not applied.
      expect(asset.fbx.diagnostics.map(d => d.code)).toEqual(["FBX_CONSTRAINT_UNBOUND"]);
      const mesh = asset.meshes[0]!;
      expect(mesh.texcoordSets[1]![0]).toEqual([0.25, 0.5]);
      expect(mesh.morphWeights).toEqual([0.5, 0]);
      expect(mesh.morphTargets.map(m => m.name)).toEqual(["Half", "Full"]);
      expect(mesh.morphTargets[1]!.normals[1]![1]).toBeCloseTo(0.1);
      const clip = asset.animations[0]!;
      expect(clip.name).toBe("Smile");
      const track = (path: string) => clip.tracks.find(t => t.target.endsWith("." + path))!;
      expect(asset.nodeIndexForTrack!(track("weights"))).toBe(1);
      for (let i = 0; i < 30; i++) {
        const t = i / 29;
        const weights = track("weights").sample(t) as number[];
        const [x, y] = track("translation").sample(t) as number[];
        const [, , z, w] = track("rotation").sample(t) as number[];
        const delta = mesh.morphTargets.reduce((sum, m, j) => sum + weights[j]! * m.positions[1]![1], 0);
        const actualX = x + 2 * (1 - 2 * z * z) - delta * 2 * z * w;
        const actualY = y + 4 * z * w + delta * (1 - 2 * z * z);
        const progress = t * t * (3 - 2 * t);
        const lift = progress < 0.5 ? 0.4 * progress : 0.2 + 1.2 * (progress - 0.5);
        const angle = t * Math.PI / 2;
        const expectedX = 1 + Math.cos(angle) - lift * Math.sin(angle);
        const expectedY = Math.sin(angle) + lift * Math.cos(angle);
        expect(Math.hypot(actualX - expectedX, actualY - expectedY) / 2).toBeLessThan(0.01);
      }
      const pointer = (leaf: string) => clip.tracks.find(t => asset.animationPointerForTrack!(t)?.pointer.endsWith(leaf))!;
      expect(pointer("/yfov").sample(0.5)).toBeCloseTo(65 * Math.PI / 180);
      expect(pointer("/intensity").sample(0.99)).toBe(1);
      expect(pointer("/intensity").sample(1)).toBe(2.5);
      expect(asset.createScene().root.children.length).toBeGreaterThan(0);
    } finally { loader.dispose(asset); }
    expect(asset.disposed).toBe(true);
  });

  it("holds a stepped axis through a continuous animated pivot and samples authored Hermite slopes", async () => {
    const source = ascii(rig())
      .replace('26,10,"Intensity"', '26,1,"Lcl Translation"')
      .replace('27,26,"d|Intensity"', '27,26,"d|X"')
      .replace('KeyAttrDataFloat: *4 { a: 0,0,0,0 }', 'KeyAttrDataFloat: *4 { a: 100,0,0,0 }');
    const loader = new FBXLoader();
    const asset = await loader.load({ url: "data:application/octet-stream," + encodeURIComponent(source), type: "fbx" }, new LoadContext());
    try {
      const tracks = asset.animations[0]!.tracks;
      const translation = tracks.find(t => t.target.endsWith(".translation"))!;
      expect((translation.sample(0.999) as number[])[0]).toBeCloseTo(101 - Math.cos(0.999 * Math.PI / 2), 3);
      expect((translation.sample(1) as number[])[0]).toBeCloseTo(251);
      const weights = tracks.find(t => t.target.endsWith(".weights"))!;
      expect(weights.sample(0.5)).toEqual([0.75, 0.25]);
    } finally { loader.dispose(asset); }
  });

  it("rejects malformed shape references and unbounded resampling", async () => {
    const source = ascii(rig());
    await expect(parseFBX(source.replace("Indexes: *1 { a: 1 }", "Indexes: *1 { a: 3 }"))).rejects.toThrow("FBX_INVALID_SHAPE");
    await expect(parseFBX(source.replace("46186158000", "4618615800000000"), { maxArrayElements: 10000 })).rejects.toThrow("FBX_LIMIT_ARRAY");
    await expect(parseFBX(source.replace("KeyAttrRefCount: *1 { a: 2 }", "KeyAttrRefCount: *1 { a: 3 }"))).rejects.toThrow("FBX_INVALID_ANIMATION");
  });
});
