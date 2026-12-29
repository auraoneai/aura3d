import { describe, expect, it } from "vitest";
import { BLOB_GONE, DEBRIS_LIMIT, PAINT_BUDGETS, PaintBlobs, RoadDebris, createRoadPaint } from "../../../examples/shared/road-fx";

const HIT = { x: 0.5, y: 0.6, road: 0, rgb: [0.8, 0.1, 0.1], speed: 20 } as const;
const FLOOR = 0.05;
const at = (blobs: PaintBlobs, i: number) => ({ width: Math.hypot(blobs.matrices[i * 16]!, blobs.matrices[i * 16 + 2]!), height: blobs.matrices[i * 16 + 5]!, y: blobs.matrices[i * 16 + 13]!, z: blobs.matrices[i * 16 + 14]! });

const fakeNodes = () => {
  const calls = { uploads: 0, visible: [] as boolean[] };
  const handle = { setInstanceMatrices: () => { calls.uploads++; }, setVisible: (on: boolean) => { calls.visible.push(on); }, setPosition: () => undefined, updateAttribute: () => undefined };
  return { calls, nodes: { get: () => handle } as unknown as Parameters<ReturnType<typeof createRoadPaint>["frame"]>[0] };
};

describe("road paint", () => {
  it("drops fly with the player, land on the trail and stay as raised domes that ride the road", () => {
    const blobs = new PaintBlobs(20, 4, FLOOR);
    blobs.hit(HIT, 20, false);
    let travelled = 0;
    for (let i = 0; i < 54; i++) blobs.step(1 / 60, travelled += 20 / 60);
    const landed = Array.from({ length: 20 }, (_, i) => at(blobs, i)).filter((b) => Math.abs(b.y - FLOOR) < 1e-5);
    expect(landed.length).toBeGreaterThan(12);
    // Streaming past the player would flicker, so in the air a drop keeps its place on screen (road-flicker.test.ts).
    for (const b of landed) expect(Math.abs(b.z)).toBeLessThan(12);
    expect(Math.max(...landed.map((b) => b.height / 2))).toBeGreaterThan(0.15);
    for (const b of landed) expect(b.width).toBeGreaterThan(b.height);
    const before = blobs.matrices.slice();
    blobs.step(0, travelled + 0.5);
    for (let i = 0; i < 20; i++) if (at(blobs, i).y > -1) expect(blobs.matrices[i * 16 + 14]! - before[i * 16 + 14]!).toBeCloseTo(0.5, 3);
  });

  it("is gone before the last metres in front of the camera, and the same seed gives the same paint", () => {
    const a = new PaintBlobs(20, 4, FLOOR, 3), b = new PaintBlobs(20, 4, FLOOR, 3);
    let travelled = 0;
    a.hit(HIT, 20, false); b.hit(HIT, 20, false);
    for (let i = 0; i < 150; i++) {
      a.step(1 / 60, travelled += 0.4); b.step(1 / 60, travelled);
      for (let k = 0; k < 20; k++) if (at(a, k).y > -1) expect(at(a, k).z).toBeLessThan(BLOB_GONE[1]);
    }
    expect(a.live).toBe(0);
    expect(a.matrices).toEqual(b.matrices);
  });

  it("stays inside its budget, does nothing when idle, and a restart empties it", () => {
    for (const tier of ["full", "small", "minimal"] as const) {
      const paint = createRoadPaint({ id: "p", tier, halfRoad: 4, floor: FLOOR }), { calls, nodes } = fakeNodes();
      for (let i = 0; i < 8; i++) paint.frame(nodes, 1 / 60, 0);
      const idle = calls.uploads;
      paint.frame(nodes, 1 / 60, 0);
      expect(calls.uploads).toBe(idle);
      for (let i = 0; i < 30; i++) paint.hit(HIT, false);
      expect(paint.blobs.live).toBeLessThanOrEqual(PAINT_BUDGETS[tier].blobs);
      paint.frame(nodes, 1 / 60, 0);
      expect(calls.uploads).toBeGreaterThan(idle);
      paint.clear();
      expect(paint.blobs.live).toBe(0);
    }
  });

  it("throws at most one crown every 1.2 seconds, however fast the gates come", () => {
    const paint = createRoadPaint({ id: "p", tier: "full", halfRoad: 4, floor: FLOOR }), { nodes } = fakeNodes();
    let thrown = 0;
    const field = paint.crown, original = field.throwUp.bind(field);
    field.throwUp = (at) => { thrown++; original(at); };
    for (let i = 0; i < 180; i++) {
      if (i % 20 === 0) paint.hit(HIT, false);
      paint.frame(nodes, 1 / 60, i / 3);
    }
    expect(thrown).toBeGreaterThanOrEqual(2);
    expect(thrown).toBeLessThanOrEqual(3);
  });

  it("the crown is one opaque sheet in the hit's colour, stays with the player and stays low", () => {
    const paint = createRoadPaint({ id: "p", tier: "full", halfRoad: 4, floor: FLOOR });
    const node = paint.nodes.map((n) => n.toJSON() as unknown as { runtime?: { id?: string }; material?: { alphaMode?: string; opacity?: number } }).find((n) => n.runtime?.id === paint.crownId)!;
    expect(node.material?.alphaMode ?? "opaque").toBe("opaque");
    const places: number[] = [], colours: number[][] = [];
    const handle = {
      setInstanceMatrices: () => undefined, setVisible: () => undefined,
      setPosition: (_x: number, _y: number, z: number) => { places.push(z); },
      updateAttribute: (name: string, u: { array: Float32Array }) => { if (name === "color") colours.push(Array.from(u.array.slice(0, 3))); }
    };
    const nodes = { get: () => handle } as unknown as Parameters<typeof paint.frame>[0];
    paint.hit(HIT, false);
    let top = 0, back = -Infinity;
    for (let i = 0; i < 90; i++) {
      paint.frame(nodes, 1 / 60, i / 3);
      if (!paint.crown.active) break;
      const mesh = paint.crown.meshes[0]!.positions;
      for (let k = 0; k < mesh.length; k += 3) { top = Math.max(top, mesh[k + 1]!); back = Math.max(back, mesh[k + 2]! + places.at(-1)!); }
    }
    expect(paint.crown.active).toBe(false);
    expect(colours).toHaveLength(1);
    colours[0]!.forEach((v, c) => expect(v).toBeCloseTo(HIT.rgb[c]!, 5));
    expect(top).toBeGreaterThan(0.3);
    expect(top).toBeLessThan(1.3); // about the ball's height
    expect(back).toBeLessThan(2.5); // never streams towards the camera at 9 m
  });

  it("reduced motion lays blobs down without throwing anything", () => {
    const blobs = new PaintBlobs(6, 4, FLOOR);
    blobs.hit(HIT, 6, true);
    blobs.step(1 / 60, 0);
    for (let i = 0; i < 6; i++) expect(at(blobs, i).y).toBeCloseTo(FLOOR, 5);
  });
});

describe("road debris", () => {
  const throwPieces = (seed: number) => {
    let latest = new Float32Array(0), uploads = 0;
    const node = { setInstanceMatrices: (m: Float32Array) => { latest = m.slice(); uploads++; }, setVisible: () => undefined };
    const debris = new RoadDebris({ tier: "small", resolve: () => node, halfRoad: 4, seed, reducedMotion: () => false });
    return { debris, at: (i: number) => latest[i * 16 + 14]!, uploads: () => uploads };
  };

  it("pieces start where they are thrown, settle, and then ride the road", () => {
    const { debris, at, uploads } = throwPieces(5);
    let travelled = 100;
    debris.step(0, travelled);
    debris.burst({ at: [0, 1, -3], count: 12, speed: [1, 3], size: [0.2, 0.3], color: [1, 0, 0], seconds: 6 });
    debris.step(1e-6, travelled);
    for (let i = 0; i < 12; i++) expect(at(i)).toBeCloseTo(-3, 3);
    for (let i = 0; i < 180; i++) debris.step(1 / 60, travelled);
    expect(debris.debris.flying).toBe(0);
    const before = at(0);
    debris.step(1 / 60, travelled += 0.5);
    expect(at(0) - before).toBeCloseTo(0.5, 4);
    debris.step(0, 0);
    expect(debris.debris.live).toBe(0);
    const idle = uploads();
    for (let i = 0; i < 5; i++) debris.step(1 / 60, 0.1 * i);
    expect(uploads() - idle).toBeLessThanOrEqual(1);
    for (let i = 0; i < 10; i++) debris.breakPanel({ at: [0, 1.5, 0], width: 3, height: 3, count: 20, color: [1, 1, 1], speed: 20, size: [0.3, 0.5] });
    expect(debris.debris.live).toBe(DEBRIS_LIMIT.small);
    for (let i = 0; i < 40; i++) debris.step(1 / 60, 2 + i / 3);
    expect(Math.min(...Array.from({ length: 12 }, (_, i) => at(i)))).toBeLessThan(0); // ahead of the player, not under the camera
    debris.dispose();
    expect(debris.burst({ at: [0, 1, 0], count: 3, speed: [1, 2], size: [0.1, 0.2], color: [1, 1, 1] })).toBe(0);
  });
});
