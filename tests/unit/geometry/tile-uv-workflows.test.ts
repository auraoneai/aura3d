import { expect, it } from "vitest";
import { TileCreasedNormalsPlugin } from "../../../packages/engine/src/agent-api/geometry/TileCreasedNormals";
import { debugUVLayout } from "../../../packages/engine/src/agent-api/geometry/DebugUVLayout";
import { buildUVAtlas, type UVAtlasGeometry } from "../../../packages/engine/src/agent-api/geometry/UVAtlas";

const left: UVAtlasGeometry = {
  kind: "aura-custom-geometry", positions: [0,0,0, 1,0,0, 0,1,0], indices: [0,1,2], uvs: [0,0, 1,0, 0,1]
};
const right: UVAtlasGeometry = {
  kind: left.kind, positions: [1,0,0, 0,0,0, 0,-1,0.5], indices: [0,1,2]
};

it("R187-403 updates both shared endpoints on repeated loads and removes evicted contributions", () => {
  const changed: string[] = [];
  const plugin = new TileCreasedNormalsPlugin({ maxTiles: 2, onNormalsChanged: id => changed.push(id) });
  const primitiveList = [left, { ...left, topology: "points" as const }];
  const original = plugin.processTileModel("left", primitiveList);
  const a = original[0]!.normals as Float32Array;
  expect(original[1]).toBe(primitiveList[1]);
  expect(Array.from(a.subarray(0, 3))).toEqual([0,0,1]);
  for (let load = 0; load < 2; load++) {
    const [neighbor] = plugin.processTileModel("right", [right]);
    const b = neighbor!.normals as Float32Array;
    expect(a[1]).toBeCloseTo(0.5 / Math.hypot(2, 0.5), 5);
    expect(a.slice(0,3)).toEqual(b.slice(3,6));
    expect(a.slice(3,6)).toEqual(b.slice(0,3));
    expect(plugin.processTileModel("left", primitiveList)).toBe(original);
    plugin.disposeTile("right");
    expect(a[1]).toBe(0);
    expect(plugin.size).toBe(1);
  }
  expect(changed).toEqual(["left","left","left","left"]);
  plugin.processTileModel("right", [right]);
  plugin.processTileModel("left", primitiveList);
  plugin.processTileModel("other", []);
  expect(plugin.has("right")).toBe(false);
  expect(a[1]).toBe(0);
  plugin.dispose();
  expect(plugin.size).toBe(0);
  expect(left.normals).toBeUndefined();
});

it("R187-404 plots indexed faces and vertex IDs in the selected unwrapped UV channel", () => {
  const input = {
    ...left, positions: [0,0,0, 1,0,0, 0,1,0, 2,0,0, 3,0,0, 2,1,0], indices: [3,4,5, 0,1,2],
    uvs: new Float32Array(12), uv1s: [0,0, 0.5,0, 0,1, 1,0, 2,0, 1,1]
  };
  const svg = debugUVLayout(input, "uv1s");
  expect(svg).toContain('data-face="0" points="360,360 680,360 360,40"');
  expect(svg).toContain('data-face="1" points="40,360 200,360 40,40"');
  expect(svg).toContain('data-vertex="4" fill="#c43200"><title>2, 0</title>');
  expect(svg.match(/>f\d+</g)).toEqual([">f0<",">f1<"]);
  expect(svg.match(/>v\d+</g)).toHaveLength(6);
  expect(debugUVLayout(input)).not.toContain("#c43200");
  expect(() => debugUVLayout(left, "uv1s")).toThrow(/Missing UV/);
});

const opts = { destination: "uv1s", solver: "lscm", width: 1024, height: 1024, gutter: 4 } as const;

it("R187-408 solves a nondevelopable four-face patch together and preserves orientation", () => {
  const patch = {
    kind: left.kind, positions: [0,0,0.3, 1,0,0, 0,1,0, -1,0,0, 0,-1,0],
    indices: [0,1,2, 0,2,3, 0,3,4, 0,4,1]
  };
  expect(buildUVAtlas(patch, { destination: "uv1s", unfoldMaxDihedralRadians: Math.PI/3 }).charts.length).toBeGreaterThan(1);
  const result = buildUVAtlas(patch, opts);
  expect(result.charts.map(c => c.solver)).toEqual(["lscm"]);
  const uv = result.geometry.uv1s as Float32Array;
  for (let i = 1; i <= 4; i++) {
    const next = i % 4 + 1;
    const ax = uv[2*i]! - uv[0]!, ay = uv[2*i+1]! - uv[1]!;
    const bx = uv[2*next]! - uv[0]!, by = uv[2*next+1]! - uv[1]!;
    expect(ax * by - ay * bx).toBeGreaterThan(0);
    // With opposite vertices pinned, the minimizer for this symmetric cone
    // has free/pinned radius = sin(the 3D apex angle of one face).
    const lengths = [Math.hypot(ax, ay), Math.hypot(bx, by)];
    expect(Math.min(...lengths) / Math.max(...lengths)).toBeCloseTo(Math.sqrt(1 - (0.09 / 1.09) ** 2), 5);
  }
});

it("R187-408 packs a capped tube with an explicit seam and four pixels around every chart", () => {
  const positions = [0,0,0, 0,0,2], indices: number[] = [];
  for (let i = 0; i < 12; i++) {
    const x = Math.cos(i*Math.PI/6), y = Math.sin(i*Math.PI/6);
    positions.push(x,y,0, x,y,2);
    const a = 2 + 2*i, b = 2 + 2*((i+1)%12);
    indices.push(a,b,b+1, a,b+1,a+1, 0,b,a, 1,a+1,b+1);
  }
  const result = buildUVAtlas({ kind: left.kind, positions, indices }, { ...opts, seams: [[2,3]] });
  expect(result.seams.some(s => s.reason === "explicit")).toBe(true);
  expect(result.charts.some(c => c.solver === "lscm" && c.triangles.length > 2)).toBe(true);
  const uv = result.geometry.uv1s as Float32Array;
  for (const chart of result.charts) {
    const a = chart.pixelBounds;
    for (const face of chart.triangles) for (let k = 0; k < 3; k++) {
      const index = result.indexRemap[face*3+k]!;
      const x = uv[index*2]! * 1024, y = uv[index*2+1]! * 1024;
      expect(Math.min(x-a.x, y-a.y, a.x+a.width-x, a.y+a.height-y)).toBeGreaterThanOrEqual(4);
    }
    for (const other of result.charts.slice(chart.id+1)) {
      const b = other.pixelBounds;
      expect(a.x+a.width <= b.x || b.x+b.width <= a.x || a.y+a.height <= b.y || b.y+b.height <= a.y).toBe(true);
    }
  }
});

it("R187-408 isolates degenerate repeated corners only in LSCM mode", () => {
  const input = {
    ...left, indices: [0,1,2, 0,0,1],
    morphTargets: [{ positions: new Float32Array(9), colors: [1,0,0, 0,1,0, 0,0,1] }]
  };
  expect(() => buildUVAtlas(input, { destination: "uv1s" })).toThrow(/degenerate/);
  const result = buildUVAtlas(input, opts);
  expect(result.charts[1]!.solver).toBe("degenerate");
  expect(result.geometry.morphTargets![0]!.colors!.slice(9)).toEqual([1,0,0, 1,0,0, 0,1,0]);
  expect(result.vertexRemap.slice(3)).toEqual(Uint32Array.of(0,0,1));
  expect(new Set(result.indexRemap.slice(3)).size).toBe(3);
});
