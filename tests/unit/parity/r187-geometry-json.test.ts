import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import * as renderingEntry from "../../../packages/rendering/src/index";
import { geometryJSONFromThree, geometryJSONToThree, type ThreeBufferGeometryJSON } from "../../../packages/rendering/src/geometry/ThreeGeometryJSON";

// R187-311: three.js BufferGeometry JSON <-> Aura3D GeometryJSON round trips.
const quadPositions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
const indexed: ThreeBufferGeometryJSON = {
  metadata: { version: 4.7, type: "BufferGeometry", generator: "BufferGeometry.toJSON" },
  uuid: "8d6f8a1e-0000-4000-8000-000000000311",
  type: "BufferGeometry",
  data: {
    attributes: {
      position: { itemSize: 3, type: "Float32Array", array: quadPositions, normalized: false },
      normal: { itemSize: 3, type: "Float32Array", array: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], normalized: false },
      uv: { itemSize: 2, type: "Float32Array", array: [0, 0, 1, 0, 1, 1, 0, 1], normalized: false },
      color: { itemSize: 4, type: "Uint8Array", array: [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128], normalized: true },
      skinIndex: { itemSize: 4, type: "Uint16Array", array: [0, 1, 0, 0, 1, 2, 0, 0, 2, 3, 0, 0, 3, 0, 0, 0], normalized: false },
      skinWeight: { itemSize: 4, type: "Float32Array", array: [0.75, 0.25, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], normalized: false }
    },
    index: { type: "Uint16Array", array: [0, 1, 2, 0, 2, 3] },
    // Absolute morphs (three's default): the first lifts the quad by 0.5 in z, the second shears it.
    morphAttributes: {
      position: [
        { itemSize: 3, type: "Float32Array", array: [0, 0, 0.5, 1, 0, 0.5, 1, 1, 0.5, 0, 1, 0.5], normalized: false, name: "lift" },
        { itemSize: 3, type: "Float32Array", array: [0, 0, 0, 1, 0, 0, 1.5, 1, 0, 0.5, 1, 0], normalized: false, name: "shear" }
      ],
      normal: [
        { itemSize: 3, type: "Float32Array", array: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], normalized: false, name: "lift" },
        { itemSize: 3, type: "Float32Array", array: [0, 0.6, 0.8, 0, 0.6, 0.8, 0, 0.6, 0.8, 0, 0.6, 0.8], normalized: false, name: "shear" }
      ]
    },
    morphTargetsRelative: false,
    groups: [{ start: 0, count: 3, materialIndex: 0 }, { start: 3, count: 3, materialIndex: 1 }],
    boundingSphere: { center: [0.5, 0.5, 0], radius: 0.7071 }
  }
};
const nonIndexed: ThreeBufferGeometryJSON = {
  metadata: { version: 4.6, type: "BufferGeometry" },
  type: "BufferGeometry",
  data: {
    attributes: {
      position: { itemSize: 3, type: "Float32Array", array: [0, 0, 0, 2, 0, 0, 0, 2, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0] },
      custom: { itemSize: 1, type: "Int16Array", array: [-3, 7, 11, -3, 7, 11] }
    },
    morphAttributes: { position: [{ itemSize: 3, type: "Float32Array", array: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] }] },
    morphTargetsRelative: true
  }
};

/** Three's morph evaluation: base + sum(weight * (absolute - base)), or base + sum(weight * delta) when relative. */
function deformThree(json: ThreeBufferGeometryJSON, weights: readonly number[]): number[] {
  const base = json.data.attributes.position!.array;
  return base.map((value, k) => value + weights.reduce((sum, weight, t) => {
    const morph = json.data.morphAttributes!.position![t]!.array[k]!;
    return sum + weight * (json.data.morphTargetsRelative ? morph : morph - value);
  }, 0));
}
function deformAura(geometry: Geometry, weights: readonly number[]): number[] {
  const base = geometry.toJSON().attributes.find((attribute) => attribute.name === "position")!.array;
  return base.map((value, k) => value + weights.reduce((sum, weight, t) => sum + weight * Number(geometry.morphTargets![t]!.positions[k]), 0));
}

describe("R187-311 BufferGeometry JSON adapter", () => {
  it("round-trips indexed and nonindexed three fixtures through Geometry with every attribute, group and deformed vertex", () => {
    for (const fixture of [indexed, nonIndexed]) {
      const geometry = Geometry.fromJSON(JSON.parse(JSON.stringify(geometryJSONFromThree(JSON.parse(JSON.stringify(fixture))))));
      const relative = fixture.data.morphTargetsRelative === true;
      const back = geometryJSONToThree(geometry.toJSON(), { morphTargetsRelative: relative });
      for (const [name, attribute] of Object.entries(fixture.data.attributes)) {
        const actual = back.data.attributes[name]!;
        expect(actual.type, name).toBe(attribute.type);
        expect(actual.itemSize, name).toBe(attribute.itemSize);
        expect(actual.normalized, name).toBe(attribute.normalized ?? false);
        expect(actual.array.length, name).toBe(attribute.array.length);
        actual.array.forEach((value, k) => expect(Math.abs(value - attribute.array[k]!), `${name}[${k}]`).toBeLessThan(1e-6));
      }
      expect(Object.keys(back.data.attributes).sort()).toEqual(Object.keys(fixture.data.attributes).sort());
      expect(back.data.index?.array).toEqual(fixture.data.index?.array);
      expect(back.data.groups).toEqual(fixture.data.groups);
      expect(back.data.morphTargetsRelative).toBe(relative);
      for (const [name, list] of Object.entries(fixture.data.morphAttributes!)) {
        list.forEach((morph, t) => {
          expect(back.data.morphAttributes![name]![t]!.name).toBe(morph.name);
          back.data.morphAttributes![name]![t]!.array.forEach((value, k) => expect(Math.abs(value - morph.array[k]!)).toBeLessThan(1e-6));
        });
      }
      const targets = fixture.data.morphAttributes!.position!.length;
      for (const weights of [[0, 0], [1, 0], [0.25, 0.75], [1, 1]].map((w) => w.slice(0, targets))) {
        const expected = deformThree(fixture, weights);
        deformAura(geometry, weights).forEach((value, k) => expect(Math.abs(value - expected[k]!)).toBeLessThan(1e-6));
      }
    }
  });

  it("round-trips Aura3D GeometryJSON through the three schema unchanged", () => {
    const original = Geometry.box().toJSON();
    const restored = geometryJSONFromThree(JSON.parse(JSON.stringify(geometryJSONToThree(original))));
    expect(restored.attributes.map((a) => [a.name, a.type, a.itemSize, a.array.length])).toEqual(original.attributes.map((a) => [a.name, a.type, a.itemSize, a.array.length]));
    restored.attributes.forEach((attribute, i) => expect(attribute.array).toEqual(original.attributes[i]!.array));
    expect(restored.index).toEqual(original.index);
    expect(restored.groups).toEqual(original.groups);
  });

  it("is exported from the rendering package entry", () => {
    expect(renderingEntry.geometryJSONFromThree).toBe(geometryJSONFromThree);
    expect(renderingEntry.geometryJSONToThree).toBe(geometryJSONToThree);
  });

  it("fails unsupported fields by path instead of dropping them", () => {
    const withData = (data: Record<string, unknown>) => ({ ...indexed, data: { ...indexed.data, ...data } });
    const cases: readonly [unknown, string][] = [
      [{ ...indexed, type: "BoxGeometry" }, "$.type"],
      [{ ...indexed, metadata: { version: 3, type: "BufferGeometry" } }, "$.metadata.version"],
      [{ ...indexed, userData: { level: 2 } }, "$.userData"],
      [withData({ drawRange: { start: 0, count: 3 } }), "$.data.drawRange"],
      [withData({ attributes: { ...indexed.data.attributes, uv: { isInterleavedBufferAttribute: true, itemSize: 2, data: "abc", offset: 0 } } }), "$.data.attributes.uv"],
      [withData({ attributes: { ...indexed.data.attributes, uv: { itemSize: 2, type: "Float64Array", array: [0, 0, 1, 0, 1, 1, 0, 1] } } }), "$.data.attributes.uv.type"],
      [withData({ index: { type: "Uint16Array", array: [0, 1, 9] } }), "$.data.index.array[2]"],
      [withData({ morphAttributes: { color: [] } }), "$.data.morphAttributes.color"]
    ];
    for (const [input, path] of cases) expect(() => geometryJSONFromThree(input), path).toThrow(new RegExp(`^${path.replace(/[$.[\]]/g, "\\$&")}:`));
    expect(() => geometryJSONToThree({ ...Geometry.box().toJSON(), topology: "lines" })).toThrow(/^\$\.topology:/);
  });
});
