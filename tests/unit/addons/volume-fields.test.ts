import { describe, it, expect, vi } from "vitest";
import { MarchingCubes } from "../../../packages/addons/src/objects/MarchingCubes";
import { VolumeSlice, createVolumeView } from "../../../packages/addons/src/objects/SpecializedObjects";

// CPU probes of the generated arrays. Renderer integration is in native-objects-generators.
vi.mock("@aura3d/rendering", () => ({}));
vi.mock("@aura3d/engine", () => ({
  geometry: { custom: (spec: unknown) => spec },
  material: { custom: (spec: unknown) => spec },
  texture: { data: () => ({ texture: { update: vi.fn() }, dispose: vi.fn() }) }
}));

function components(field: MarchingCubes): number {
  const { positions } = field.generate()!;
  // The generator emits triangle soup. Weld coincident corners before counting.
  const parent = new Map<string, string>();
  function root(key: string): string {
    if (!parent.has(key)) parent.set(key, key);
    while (parent.get(key) !== key) key = parent.get(key)!;
    return key;
  }
  for (let i = 0; i < positions.length; i += 9) {
    const vertex = (offset: number) => root(positions.subarray(i+offset, i+offset+3).join(","));
    const a = vertex(0);
    parent.set(vertex(3), a);
    parent.set(vertex(6), a);
  }
  return new Set(Array.from(parent.keys(), root)).size;
}

describe("R187-266 editable field", () => {
  it("merges two moving lobes, then clears the surface and paint", () => {
    const field = new MarchingCubes({ resolution: [21, 17, 13], isoLevel: 1 });
    for (const [distance, expected] of [[0.25, 2], [0.12, 1]] as const) {
      field.reset();
      for (const sign of [-1, 1]) field.addBall(0.5 + sign*distance, 0.5, 0.5, 0.046, 1);
      expect(components(field)).toBe(expected);
      expect(field.getSample(0, 0, 0).value).toBe(0);
    }
    field.setSample(1,1,1,3,[1,0,1,1],4);
    field.reset();
    expect(field.getSample(1,1,1)).toEqual({ value: 0 });
    expect(field.generate()).toBeNull();
  });

  it.each([0,1,2])("places axis %i at the analytic threshold", axis => {
    const field = new MarchingCubes({ resolution: [9,13,17], isoLevel: 1 });
    const add = [field.addPlaneX, field.addPlaneY, field.addPlaneZ][axis]!;
    add.call(field, 2 * (0.25 ** 2 + 1e-6), 1);
    const { positions } = field.generate()!;
    for (let i = axis; i < positions.length; i += 3) expect(positions[i]).toBeCloseTo(-0.5, 6);
  });

  it("blurs symmetrically, rejects invalid edits atomically and respects disposal", () => {
    const field = new MarchingCubes({ resolution: [3,3,3] });
    field.setSample(1,1,1,7);
    field.blur(0.5);
    expect(field.getSample(1,1,1).value).toBe(4);
    expect(field.getSample(0,1,1).value).toBe(0.5);
    expect(field.getSample(2,1,1).value).toBe(0.5);
    expect(() => field.addBall(0.5,0.5,0.5,1e35,1)).toThrow(/float32/);
    expect(field.getSample(0,0,0).value).toBe(0);
    expect(() => field.addPlane("x",1,0)).toThrow();
    expect(() => field.blur(-1)).toThrow();
    field.dispose();
    expect(() => field.reset()).toThrow(/disposed/);
  });
});

function lattice() {
  const data = Uint16Array.from({ length: 60 }, (_, i) => i);
  const dataToLocal = new Float32Array([0,4,0,0, -9,0,0,0, 0,0,16,0, 10,20,30,1]);
  return { dimensions: [3,4,5] as const, data, dataToLocal };
}

describe("R187-294 and R187-295 linked volume slices", () => {
  it("round trips every index in a rotated anisotropic sample-center lattice", () => {
    const source = lattice();
    const view = createVolumeView(source);
    expect(view.range).toEqual([0,59]);
    for (let i = 0; i < 60; i++) {
      const xyz = view.coordinates(i);
      expect(view.index(...xyz)).toBe(i);
      const local = view.voxelToLocal(xyz);
      expect(local).toEqual([10-3*xyz[1],20+2*xyz[0],30+4*xyz[2]]);
      view.localToVoxel(local).forEach((v, j) => expect(Math.abs(v-xyz[j]!)).toBeLessThan(1e-5));
    }
    expect(() => view.coordinates(60)).toThrow();
    expect(() => view.index(3,0,0)).toThrow();
    source.dataToLocal[1] = 0;
    expect(() => createVolumeView(source)).toThrow(/invertible/);
  });

  it.each([
    { axis: "x", corners: [10,22,30, 10,22,46, 1,22,46, 1,22,30], normal: [0,-1,0], start: 1, du: 12, dv: 3 },
    { axis: "y", corners: [7,20,30, 7,24,30, 7,24,46, 7,20,46], normal: [1,0,0], start: 3, du: 1, dv: 12 },
    { axis: "z", corners: [10,20,34, 10,24,34, 1,24,34, 1,20,34], normal: [0,0,1], start: 12, du: 1, dv: 3 }
  ] as const)("matches labeled pixels and oriented corners on $axis", ({ axis, corners, normal, start, du, dv }) => {
    const source = lattice();
    const view = createVolumeView(source);
    const slice = view.extractSlice(axis, 1, { window: [0,59], threshold: [13,30], opacity: 0.5 });
    const spec = slice.setSlice(1);
    expect(Array.from(spec.positions)).toEqual(corners);
    normal.forEach((v, i) => expect(spec.normals[i]).toBeCloseTo(v));
    const pixels = slice.getPixels();
    for (let v = 0; v < slice.height; v++) for (let u = 0; u < slice.width; u++) {
      const sample = start + u*du + v*dv;
      const at = 4*(u + slice.width*v);
      const gray = Math.round(255*sample/59);
      expect([...pixels.slice(at,at+4)]).toEqual([gray,gray,gray,sample < 13 || sample > 30 ? 0 : 128]);
    }
    source.data[start] = 70;
    slice.refresh();
    expect(view.range).toEqual([0,70]);
    expect([...slice.getPixels().slice(0,4)]).toEqual([255,255,255,0]);
    slice.setThreshold([70,70]);
    slice.setWindow([0,140]);
    expect([...slice.getPixels().slice(0,4)]).toEqual([128,128,128,128]);
    slice.dispose();
    expect(() => slice.refresh()).toThrow(/disposed/);
  });

  it("keeps the bound slice intact when borrowed data becomes invalid", () => {
    const source = lattice();
    const data = new Float32Array(source.data);
    const slice = createVolumeView({ ...source, data }).extractSlice("z", 0);
    const setGeometry = vi.fn();
    slice.bind({ setGeometry });
    const pixels = slice.getPixels();
    data[20] = NaN;
    expect(() => slice.setSlice(1)).toThrow(/finite/);
    expect(slice.index).toBe(0);
    expect(slice.getPixels()).toEqual(pixels);
    expect(setGeometry).toHaveBeenCalledTimes(1);
    slice.dispose();
  });

  it("preserves the standalone copy and axis-aligned bounds", () => {
    const values = [0,1];
    const slice = new VolumeSlice({ values, dimensions: [2,1,1] });
    values[0] = 1;
    expect(slice.setSlice(0).positions[0]).toBe(-0.5);
    expect(slice.getPixels()[0]).toBe(0);
    slice.dispose();
  });
});
