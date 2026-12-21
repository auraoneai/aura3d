/**
 * `raycast` in mesh mode against lines, points and sprites (opt-in thresholds and sprite camera), on authored
 * nodes and on mounted node handles, plus the instance id carried by instanced and batched hits.
 */
import { describe, expect, it } from "vitest";
import { batched, createAuraApp, game, group, instances, lines, points, primitives, raycast, raycastFirst, scene, sprites } from "../../../packages/engine/src";

const close = (actual: ArrayLike<number> | undefined, expected: readonly number[], digits = 5): void => {
  expect(actual?.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) expect(actual![i]).toBeCloseTo(expected[i]!, digits);
};
const down = { origin: [0, 0, 0], direction: [0, 0, -1] } as const;

describe("raycast: lines", () => {
  const wire = () => lines.line({ name: "wire", points: [[-2, 0, -5], [2, 0, -5], [2, 3, -5]] }).toJSON();

  it("does not query lines unless a threshold is given, so existing results are unchanged", () => {
    expect(raycast(down, { nodes: [wire()], mode: "mesh" })).toEqual([]);
    expect(raycast(down, { nodes: [wire()] })).toEqual([]);
    // The threshold applies in mesh mode only.
    expect(raycast(down, { nodes: [wire()], lineThreshold: 1 })).toEqual([]);
  });

  it("returns the segment the ray passes near, with its index and distance", () => {
    const hits = raycast({ origin: [0, 0.1, 0], direction: [0, 0, -1] }, { nodes: [wire()], mode: "mesh", lineThreshold: 0.25 });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ nodeName: "wire", index: 0 });
    expect(hits[0]!.distance).toBeCloseTo(5, 6);
    expect(hits[0]!.distanceToRay).toBeCloseTo(0.1, 6);
    close(hits[0]!.point, [0, 0.1, -5]);
    close(hits[0]!.pointOnObject, [0, 0, -5]);
    // The second segment, the vertical one at x = 2.
    const second = raycastFirst({ origin: [2.05, 1.5, 0], direction: [0, 0, -1] }, { nodes: [wire()], mode: "mesh", lineThreshold: 0.1 });
    expect(second?.index).toBe(1);
    // Outside the threshold: no hit.
    expect(raycast({ origin: [0, 0.3, 0], direction: [0, 0, -1] }, { nodes: [wire()], mode: "mesh", lineThreshold: 0.25 })).toEqual([]);
  });

  it("follows the node transform and a parent group, and sorts with mesh hits by distance", () => {
    const moved = lines.line({ name: "moved", points: [[-1, 0, 0], [1, 0, 0]] }).position(0, 0, -3).toJSON();
    const nested = group("rig", [lines.line({ name: "nested", points: [[-1, 0, 0], [1, 0, 0]] })]).position(0, 0, -8).toJSON();
    const wall = primitives.box({ name: "wall", size: [4, 4, 0.2] }).position(0, 0, -6).toJSON();
    const hits = raycast(down, { nodes: [nested, wall, moved], mode: "mesh", lineThreshold: 0.05 });
    expect(hits.map((hit) => hit.nodeName)).toEqual(["moved", "wall", "wall", "nested"]);
    expect(hits[0]!.distance).toBeCloseTo(3, 6);
    expect(hits[3]!.distance).toBeCloseTo(8, 6);
    expect(raycastFirst(down, { nodes: [nested, wall, moved], mode: "mesh", lineThreshold: 0.05 })?.nodeName).toBe("moved");
    // near / far and layers apply to lines like to meshes.
    expect(raycast(down, { nodes: [nested, moved], mode: "mesh", lineThreshold: 0.05, near: 4 }).map((hit) => hit.nodeName)).toEqual(["nested"]);
    expect(raycast(down, { nodes: [nested, moved], mode: "mesh", lineThreshold: 0.05, far: 4 }).map((hit) => hit.nodeName)).toEqual(["moved"]);
    expect(raycast(down, { nodes: [moved], mode: "mesh", lineThreshold: 0.05, layers: 0b10 })).toEqual([]);
  });

  it("includes the closing edge of a loop and skips the gaps of line segments", () => {
    const square: [number, number, number][] = [[0, 0, -5], [4, 0, -5], [4, 4, -5], [0, 4, -5]];
    const leftEdge = { origin: [0.02, 2, 0], direction: [0, 0, -1] } as const;
    expect(raycast(leftEdge, { nodes: [lines.line({ points: square }).toJSON()], mode: "mesh", lineThreshold: 0.05 })).toEqual([]);
    expect(raycast(leftEdge, { nodes: [lines.loop({ points: square }).toJSON()], mode: "mesh", lineThreshold: 0.05 })[0]?.index).toBe(3);
    const rightEdge = { origin: [4.02, 2, 0], direction: [0, 0, -1] } as const;
    expect(raycast(rightEdge, { nodes: [lines.segments({ points: square }).toJSON()], mode: "mesh", lineThreshold: 0.05 })).toEqual([]);
    expect(raycast(rightEdge, { nodes: [lines.fat({ points: square, width: 6 }).toJSON()], mode: "mesh", lineThreshold: 0.05 })[0]?.index).toBe(1);
  });

  it("rejects a negative or non-finite threshold", () => {
    expect(() => raycast(down, { nodes: [wire()], mode: "mesh", lineThreshold: -1 })).toThrow(/lineThreshold/);
    expect(() => raycast(down, { nodes: [wire()], mode: "mesh", pointsThreshold: Number.NaN })).toThrow(/pointsThreshold/);
  });

  it("uses world-space stroke width plus the threshold for fat lines", () => {
    const cast = (width: number, y: number) => raycastFirst(
      { origin: [0, y, 0], direction: [0, 0, -1] },
      { nodes: [lines.fat({ points: [[-1, 0, 0], [1, 0, 0]], width, worldUnits: true }).scale(2).position(0, 0, -5).toJSON()],
        mode: "mesh", lineThreshold: 0.01 }
    );
    expect(cast(0.2, 0.25)).toBeUndefined();
    expect(cast(2, 0.25)).toMatchObject({ distance: 5, distanceToRay: 0.25, index: 0 });
    expect(cast(2, 1.005)?.index).toBe(0);
    expect(cast(2, 1.02)).toBeUndefined();
  });

  it("picks expanded segment pairs away from their centerlines and skips the gap", () => {
    const node = lines.segments({
      points: [[-3, 0, -5], [-1, 0, -5], [1, 0, -5], [3, 0, -5]], width: 1, worldUnits: true
    }).toJSON();
    const cast = (x: number) => raycastFirst(
      { origin: [x, 0.45, 0], direction: [0, 0, -1] },
      { nodes: [node], mode: "mesh", lineThreshold: 0.01 }
    );
    expect(cast(-2)?.index).toBe(0);
    expect(cast(0)).toBeUndefined();
    expect(cast(2)?.index).toBe(1);
  });

  it("picks a world-unit stroke without requiring a threshold or camera", () => {
    const node = lines.fat({ points: [[-1, 0, -5], [1, 0, -5]], width: 2, worldUnits: true }).toJSON();
    const cast = (y: number) => raycastFirst(
      { origin: [0, y, 0], direction: [0, 0, -1] },
      { nodes: [node], mode: "mesh" }
    );
    expect(cast(0.75)).toMatchObject({ distance: 5, distanceToRay: 0.75, index: 0 });
    expect(cast(1.01)).toBeUndefined();
  });

  it.each([{ fov: 90 }, { orthographicSize: 4 }])("picks a CSS-pixel stroke through a %j camera", (projection) => {
    const camera = { ...projection, position: [0, 0, 0], target: [0, 0, -1], aspect: 2 } as const;
    const node = lines.segments({
      points: [[-4, 0, -4], [-1, 0, -4], [1, 0, -8], [4, 0, -8]], width: 8
    }).toJSON();
    const options = { nodes: [node], mode: "mesh", lineViewport: [400, 200] } as const;
    expect(raycastFirst({ camera, ndc: [-0.2, 0.035] }, options)?.index).toBe(0);
    expect(raycastFirst({ camera, ndc: [0.2, 0.035] }, options)?.index).toBe(1);
    expect(raycastFirst({ camera, ndc: [0.2, 0.045] }, options)).toBeUndefined();
    expect(raycastFirst({ camera, ndc: [0, 0] }, options)).toBeUndefined();
    expect(() => raycast(down, options)).toThrow(/lineViewport/);
  });

  it("clips projected strokes to the camera depth range before testing width", () => {
    const camera = { position: [0, 0, 0], target: [0, 0, -1], fov: 90, near: 1, far: 10 } as const;
    const node = lines.fat({ points: [[0, 0, 1], [2, 0, -3]], width: 8 }).toJSON();
    const options = { nodes: [node], mode: "mesh", lineViewport: [200, 200] } as const;
    expect(raycastFirst({ camera, ndc: [0.8, 0.02] }, options)?.index).toBe(0);
    expect(raycastFirst({ camera, ndc: [0.5, 0.02] }, options)).toBeUndefined();
    expect(raycastFirst({ camera: { ...camera, far: 2 }, ndc: [0.7, 0.02] }, options)).toBeUndefined();
  });

  it("sorts a receding stroke by its raster depth where it overlaps the pointer", () => {
    const camera = { position: [0, 0, 0], target: [0, 0, -1], fov: 90, near: 0.1 } as const;
    const stroke = lines.fat({ name: "stroke", points: [[-0.1, 0.35, -1], [0.8, 2.8, -8]], width: 80 }).toJSON();
    const occluder = primitives.box({ name: "occluder", size: 0.2 }).position(0, 0, -1.5).toJSON();
    const ray = { camera, ndc: [0, 0] } as const;
    const options = { nodes: [stroke, occluder], mode: "mesh", lineViewport: [200, 200] } as const;
    const hits = raycast(ray, options);
    expect(hits[0]?.nodeName).toBe("occluder");
    const strokeHit = hits.find((hit) => hit.nodeName === "stroke")!;
    expect(strokeHit.distance).toBeCloseTo(16 / 9);
    close(strokeHit.pointOnObject, [0, 0.35 * 16 / 9, -16 / 9]);
    expect(raycast(ray, { ...options, nodes: [stroke], near: 1.6, far: 1.9 })).toHaveLength(1);
    const limited = { ...options, nodes: [stroke], far: 1.5 };
    expect(raycastFirst(ray, limited)).toBeUndefined();
    expect(raycastFirst(ray, { ...limited, lineThreshold: 0.4 })?.distance).toBe(1);
  });
});

describe("raycast: points", () => {
  const cloud = () => points({ name: "cloud", positions: [[0, 0, -4], [0.3, 0, -8], [3, 0, -6]] }).toJSON();

  it("hits the points within the threshold, nearest first, with their index", () => {
    expect(raycast(down, { nodes: [cloud()], mode: "mesh" })).toEqual([]);
    const tight = raycast(down, { nodes: [cloud()], mode: "mesh", pointsThreshold: 0.1 });
    expect(tight.map((hit) => hit.index)).toEqual([0]);
    const wide = raycast(down, { nodes: [cloud()], mode: "mesh", pointsThreshold: 0.5 });
    expect(wide.map((hit) => [hit.index, hit.nodeName])).toEqual([[0, "cloud"], [1, "cloud"]]);
    expect(wide[1]!.distanceToRay).toBeCloseTo(0.3, 6);
    close(wide[1]!.pointOnObject, [0.3, 0, -8]);
    expect(raycastFirst(down, { nodes: [cloud()], mode: "mesh", pointsThreshold: 0.5 })?.index).toBe(0);
  });

  it("uses the scaled world positions of the node", () => {
    const scaled = points({ name: "scaled", positions: [[1, 0, -1]] }).scale(4).toJSON(); // world (4, 0, -4)
    expect(raycast({ origin: [4, 0, 0], direction: [0, 0, -1] }, { nodes: [scaled], mode: "mesh", pointsThreshold: 0.01 })[0]?.distance).toBeCloseTo(4, 6);
    expect(raycast({ origin: [1, 0, 0], direction: [0, 0, -1] }, { nodes: [scaled], mode: "mesh", pointsThreshold: 0.01 })).toEqual([]);
  });
});

describe("raycast: sprites", () => {
  const view = { position: [0, 0, 5], target: [0, 0, 0], fov: 50, aspect: 1 } as const;
  const badge = () => sprites.sprite({ name: "badge", scale: 2 }).toJSON();

  it("is not queried without a sprite camera", () => {
    expect(raycast({ camera: view, ndc: [0, 0] }, { nodes: [badge()], mode: "mesh" })).toEqual([]);
  });

  it("hits the camera-facing quad through a camera ray and reports where on the quad", () => {
    const center = raycast({ camera: view, ndc: [0, 0] }, { nodes: [badge()], mode: "mesh", spriteCamera: view });
    expect(center).toHaveLength(1);
    expect(center[0]!.nodeName).toBe("badge");
    expect(center[0]!.distance).toBeCloseTo(5, 5);
    close(center[0]!.uv, [0.5, 0.5]);
    close(center[0]!.normal, [0, 0, 1]);
    // The 2-unit quad spans x -1..1 at depth 5. tan(25 deg) * 5 = 2.33 is the half-width of the view there.
    const halfView = Math.tan(25 * Math.PI / 180) * 5;
    const ndcFor = (x: number): readonly [number, number] => [x / halfView, 0];
    expect(raycast({ camera: view, ndc: ndcFor(0.9) }, { nodes: [badge()], mode: "mesh", spriteCamera: view })).toHaveLength(1);
    expect(raycast({ camera: view, ndc: ndcFor(1.1) }, { nodes: [badge()], mode: "mesh", spriteCamera: view })).toEqual([]);
    close(raycast({ camera: view, ndc: ndcFor(0.5) }, { nodes: [badge()], mode: "mesh", spriteCamera: view })[0]!.uv, [0.75, 0.5]);
  });

  it("faces a camera that looks from the side", () => {
    const side = { position: [5, 0, 0], target: [0, 0, 0], fov: 50, aspect: 1 } as const;
    const hit = raycastFirst({ camera: side, ndc: [0, 0] }, { nodes: [badge()], mode: "mesh", spriteCamera: side });
    expect(hit?.distance).toBeCloseTo(5, 5);
    close(hit?.normal, [1, 0, 0]);
    // The same world ray misses a sprite facing the front camera edge-on.
    expect(raycast({ origin: [5, 0, 0], direction: [-1, 0, 0] }, { nodes: [badge()], mode: "mesh", spriteCamera: view })).toEqual([]);
  });

  it("rejects a sprite camera without a position", () => {
    expect(() => raycast(down, { nodes: [badge()], mode: "mesh", spriteCamera: { fov: 50 } })).toThrow(/spriteCamera/);
  });
});

describe("raycast: mounted handles", () => {
  it("queries line, points and sprite handles at their current transform", async () => {
    const app = createAuraApp(null, {
      autoStart: false,
      scene: scene()
        .add(lines.line({ name: "wire", points: [[-2, 0, 0], [2, 0, 0]] }).position(0, 0, -5).runtime(game.runtimeNode("wire")))
        .add(points({ name: "cloud", positions: [[0, 0, 0]] }).position(0, 0, -9).runtime(game.runtimeNode("cloud")))
        .add(sprites.sprite({ name: "badge", scale: 2 }).position(0, 0, -12).runtime(game.runtimeNode("badge")))
    });
    // createAuraApp mounts through its lazy-boot facade (8bf5ddc769); queries read the mounted handles.
    await app.ready();
    const handles = [app.nodes.require("wire"), app.nodes.require("cloud"), app.nodes.require("badge")];
    const camera = { position: [0, 0, 0], target: [0, 0, -1] } as const;
    const all = { handles, mode: "mesh", lineThreshold: 0.05, pointsThreshold: 0.05, spriteCamera: camera } as const;
    expect(raycast(down, { handles, mode: "mesh" })).toEqual([]);
    const hits = raycast(down, all);
    expect(hits.map((hit) => [hit.nodeId, Math.round(hit.distance)])).toEqual([["wire", 5], ["cloud", 9], ["badge", 12]]);

    // Move the line away: it is no longer hit; hide the points: gone too.
    app.nodes.require("wire").setPosition(0, 3, -5);
    app.nodes.require("cloud").setVisible(false);
    expect(raycast(down, all).map((hit) => hit.nodeId)).toEqual(["badge"]);
  });
});

describe("raycast: positions changed at run time", () => {
  it.each(["line", "loop", "segments", "fat"] as const)("uses the indexed draw order for a mounted %s line", async (mode) => {
    const app = createAuraApp(null, {
      autoStart: false,
      scene: scene().add(lines[mode]({ points: [], runtime: game.runtimeNode("wire") }))
    });
    // createAuraApp mounts through its lazy-boot facade (8bf5ddc769); queries read the mounted handles.
    await app.ready();
    try {
      const handle = app.nodes.require("wire");
      handle.setGeometry!({
        positions: [[-2, 0, -5], [2, 0, -5], [2, 4, -5], [-2, 4, -5]],
        indices: new Uint16Array([3, 2, 1, 0])
      });
      const cast = (x: number, y: number) => raycastFirst(
        { origin: [x, y, 0], direction: [0, 0, -1] },
        { handles: [handle], mode: "mesh", lineThreshold: 0.05 }
      );
      expect(cast(0, 4)?.index).toBe(0);
      expect(cast(0, 0)?.index).toBe(mode === "segments" ? 1 : 2);
      expect(cast(2, 2)?.index).toBe(mode === "segments" ? undefined : 1);
      expect(cast(-2, 2)?.index).toBe(mode === "loop" ? 3 : undefined);
      handle.updateAttribute!("position", { offset: 3, array: [-2, 6, -5] });
      expect(cast(0, 4)).toBeUndefined();
      expect(cast(0, 5)?.index).toBe(0);
    } finally {
      app.dispose();
    }
  });

  const build = async () => {
    const app = createAuraApp(null, {
      autoStart: false,
      scene: scene()
        .add(lines.line({ name: "wire", points: [[-2, 0, -5], [2, 0, -5]] }).runtime(game.runtimeNode("wire")))
        .add(points({ name: "cloud", positions: [[0, 0, -9]] }).runtime(game.runtimeNode("cloud")))
    });
    // Lazy-boot facade (8bf5ddc769): raycast queries read the mounted handles.
    await app.ready();
    return app;
  };
  const options = (app: Awaited<ReturnType<typeof build>>) => ({
    handles: [app.nodes.require("wire"), app.nodes.require("cloud")], mode: "mesh", lineThreshold: 0.05, pointsThreshold: 0.05
  } as const);
  const up = { origin: [0, 4, 0], direction: [0, 0, -1] } as const;

  it("queries a mounted line in vertex order after replacing its indices with an empty array", async () => {
    const app = await build();
    try {
      const handle = app.nodes.require("wire");
      const positions = [[-2, 4, -5], [2, 4, -5], [3, 4, -5]] as const;
      handle.setGeometry!({ positions, indices: [1, 2] });
      expect(raycast(up, options(app))).toEqual([]);
      handle.setGeometry!({ positions, indices: new Uint16Array(0) });
      expect(raycast(up, options(app))).toMatchObject([{ nodeId: "wire", index: 0 }]);
    } finally {
      app.dispose();
    }
  });

  it("queries the positions set with handle.setGeometry, not the ones the node was created with", async () => {
    const app = await build();
    expect(raycast(down, options(app)).map((hit) => hit.nodeId)).toEqual(["wire", "cloud"]);
    expect(raycast(up, options(app))).toEqual([]);

    // Move the line 4 up and make it three points long; move the point 4 up.
    app.nodes.require("wire").setGeometry!({ positions: [[-2, 4, -5], [2, 4, -5], [2, 8, -5]] });
    app.nodes.require("cloud").setGeometry!({ positions: [[0, 4, -9], [0, 4, -11]] });
    expect(raycast(down, options(app))).toEqual([]);
    const moved = raycast(up, options(app));
    expect(moved.map((hit) => [hit.nodeId, hit.index, Math.round(hit.distance)])).toEqual([["wire", 0, 5], ["cloud", 0, 9], ["cloud", 1, 11]]);
    // The new second segment (x = 2, y from 4 to 8) is there too.
    expect(raycastFirst({ origin: [2, 6, 0], direction: [0, 0, -1] }, options(app))?.index).toBe(1);
  });

  it("queries positions written with handle.updateAttribute", async () => {
    const app = await build();
    const wire = app.nodes.require("wire");
    wire.setGeometry!({ positions: new Float32Array([-2, 0, -5, 2, 0, -5]) });
    wire.updateAttribute!("position", { array: new Float32Array([-2, 4, -5, 2, 4, -5]) });
    expect(raycast(down, options(app)).map((hit) => hit.nodeId)).toEqual(["cloud"]);
    expect(raycast(up, options(app)).map((hit) => hit.nodeId)).toEqual(["wire"]);
  });
});

describe("raycast: instance id on instanced and batched hits", () => {
  it("reports which instance of instances.* was hit", () => {
    const row = instances.box({ name: "row", size: [1, 1, 1], transforms: [{ position: [-3, 0, -5] }, { position: [0, 0, -5] }, { position: [3, 0, -5] }] }).toJSON();
    const cast = (x: number) => raycastFirst({ origin: [x, 0, 0], direction: [0, 0, -1] }, { nodes: [row], mode: "mesh" });
    expect([cast(-3)?.instanceId, cast(0)?.instanceId, cast(3)?.instanceId]).toEqual([0, 1, 2]);
    expect(cast(1.5)).toBeUndefined();
    expect(cast(0)?.distance).toBeCloseTo(4.5, 5);
  });

  it("reports the instance of instances.mesh and the member of batched.mesh", () => {
    const mesh = instances.mesh("box", undefined, 2);
    mesh.setMatrixAt(0, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -2, 0, -5, 1]);
    mesh.setMatrixAt(1, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, -5, 1]);
    const castMesh = (x: number) => raycastFirst({ origin: [x, 0, 0], direction: [0, 0, -1] }, { nodes: [mesh.toJSON()], mode: "mesh" });
    expect([castMesh(-2)?.instanceId, castMesh(2)?.instanceId]).toEqual([0, 1]);

    const batch = batched.mesh({ maxInstances: 4 });
    const box = batch.addGeometry("box");
    const first = batch.addInstance(box);
    const second = batch.addInstance(box);
    batch.setMatrixAt(first, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -2, 0, -5, 1]);
    batch.setMatrixAt(second, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, -5, 1]);
    const castBatch = (x: number) => raycastFirst({ origin: [x, 0, 0], direction: [0, 0, -1] }, { nodes: [batch.toJSON()], mode: "mesh" });
    expect([castBatch(-2)?.batchMemberSlot, castBatch(2)?.batchMemberSlot]).toEqual([first, second]);
    expect(castBatch(2)?.batchMemberId).toBeDefined();
    expect(castBatch(2)?.batchId).toBe(castBatch(-2)?.batchId);
  });
});
