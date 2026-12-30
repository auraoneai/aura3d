import { beforeAll, describe, expect, it, vi } from "vitest";
import { PatrolSortie } from "../../src/gameplay/sortie";
import { FLIGHT_DT } from "../../src/gameplay/flight";
import { PAD_CENTER, RING_GATES, worldHeight } from "../../src/gameplay/course-data";
import { SUN, createPatrolRig, patrolPoseFor, pointInRigFrame } from "../../src/scene";
import { FOAM_NEAR, WhiteWater, whiteWaterSpec } from "../../src/whiteWater";
import { dropView } from "./dropView";
import { seaFilm } from "./seaFilm";
import { DROP_HIDE, HULL_SPLASH, IMPACT_BUDGETS, IMPACT_NODES, LENS_HIDE, SeaImpacts, WRECK_SECONDS } from "../../src/seaImpacts";

const SEA = (): number => -20, LAND = (): number => 5;
function fakeNodes() {
  const nodes = new Map<string, Record<string, unknown>>();
  const make = (id: string) => {
    let node = nodes.get(id);
    if (!node) nodes.set(id, node = { setVisible: vi.fn(), setInstanceMatrices: vi.fn(), updateAttribute: vi.fn(), setPosition: vi.fn(), renderOrder: 0 });
    return node;
  };
  return { nodes, lookup: { get: make as never } };
}
const run = (fx: SeaImpacts, lookup: { get: never }, seconds: number) => { for (let i = 0; i < seconds * 60; i += 1) fx.frame(lookup, 1 / 60); };

describe("patrol wing sea impacts", () => {
  it("keeps every tier within its budget, with nothing thrown on minimal", () => {
    for (const tier of ["full", "small", "minimal"] as const) {
      const fx = new SeaImpacts(tier, SEA), { lookup } = fakeNodes(), budget = IMPACT_BUDGETS[tier];
      for (let i = 0; i < 14; i += 1) { fx.wreck([0, 20, 0], [1, 0, 0], 28); run(fx, lookup, 0.3); }
      expect(fx.livePieces, tier).toBe(budget.pieces);
      expect(fx.spray.count).toBeLessThanOrEqual(budget.spray);
      expect(fx.smoke.count).toBeLessThanOrEqual(budget.smoke);
      expect(fx.nodes().length).toBeLessThanOrEqual(6);
    }
    expect([IMPACT_BUDGETS.minimal.spray, IMPACT_BUDGETS.minimal.smoke, IMPACT_BUDGETS.minimal.drops]).toEqual([0, 0, 0]);
  });

  it("a wreck splashes and floats at sea, settles on land, then is gone and costs nothing", () => {
    for (const [ground, height] of [[SEA, 0.35], [LAND, 5]] as const) {
      const fx = new SeaImpacts("full", ground), { nodes, lookup } = fakeNodes();
      fx.wreck([0, 20, 0], [1, 0, 0], 28);
      run(fx, lookup, 6);
      expect(fx.splashes).toBeGreaterThanOrEqual(3);
      expect(fx.splash.field.liveFoam > 0).toBe(ground === SEA);
      for (let i = 0; i < 7; i += 1) expect(Math.abs(fx.matrices[i * 16 + 13]! - height)).toBeLessThan(0.5);
      run(fx, lookup, WRECK_SECONDS + 6);
      expect(fx.active).toBe(false);
      const wreck = nodes.get(IMPACT_NODES.wreck)!, uploads = (wreck.setInstanceMatrices as ReturnType<typeof vi.fn>).mock.calls.length;
      expect(wreck.setVisible).toHaveBeenLastCalledWith(false);
      run(fx, lookup, 1);
      expect(wreck.setInstanceMatrices).toHaveBeenCalledTimes(uploads);
    }
  });

  it("throws pieces and spray big enough to see from the plane, and keeps the hull smoking below its height", () => {
    const fx = new SeaImpacts("full", SEA), { lookup } = fakeNodes();
    fx.wreck([0, 25, 0], [1, 0, 0], 28);
    const widest = Math.max(...Array.from({ length: 7 }, (_, i) => Math.hypot(fx.matrices[i * 16]!, fx.matrices[i * 16 + 2]!)));
    // Seen from 60 to 110 m, 4 m is 20 to 40 pixels of a 720-pixel view.
    expect(widest).toBeGreaterThanOrEqual(4);
    let top = 0, smokeLate = 0;
    for (let i = 0; i < 12 * 60; i++) {
      fx.frame(lookup, 1 / 60);
      // After the fall (its trail starts at the drone's height): the plume of the hull on the water.
      if (i > 5 * 60) for (let k = 0; k < fx.smoke.capacity; k++) if (fx.smoke.normals[k * 12 + 2]! > 0.01) top = Math.max(top, fx.smoke.positions[k * 12 + 1]!);
      if (i > 9 * 60 && fx.smoke.active) smokeLate++;
    }
    expect(HULL_SPLASH).toBeGreaterThanOrEqual(14);
    expect(smokeLate).toBeGreaterThan(60);
    expect(top).toBeLessThan(14);
  });

  it("spreads white water, fades it, and reuses the patch nearest its end when all are taken", () => {
    const white = new WhiteWater(2, 0.45), half = (i: number): number => (white.positions[i * 12 + 3]! - white.positions[i * 12]!) / 2;
    white.add(0, 0, 17); white.step(0.05);
    const small = half(0);
    for (let i = 0; i < 40; i++) white.step(0.05);
    expect(half(0)).toBeGreaterThan(small * 2);
    expect(half(0)).toBeLessThanOrEqual(17);
    white.add(50, 0, 4); white.add(90, 0, 17);
    expect(white.live).toBe(2);
    for (let i = 0; i < 20 * 20; i++) white.step(0.05);
    expect(white.active).toBe(false);
    expect(Math.max(...white.normals.filter((_, i) => i % 3 === 0))).toBe(0);
    // Both shader languages thin it near the lens by the same numbers.
    const { glsl, wgsl } = whiteWaterSpec() as { glsl: { fragment: string }; wgsl: { fragment: string } }, near = `smoothstep(${FOAM_NEAR.thin.toFixed(1)}, ${FOAM_NEAR.full.toFixed(1)}, vAhead)`;
    for (const source of [glsl.fragment, wgsl.fragment]) expect(source).toContain(near);
  });

  it("shrinks a piece away before it can fill the camera", () => {
    const fx = new SeaImpacts("full", SEA), { lookup } = fakeNodes();
    fx.wreck([0, 20, 0], [1, 0, 0], 0);
    fx.frame(lookup, 1 / 60, false, [0.5, 20, 0]);
    const m = fx.matrices, width = Math.hypot(m[0]!, m[1]!, m[2]!);
    expect(Math.hypot(m[12]! - 0.5, m[13]! - 20, m[14]!)).toBeLessThan(LENS_HIDE);
    expect(width).toBeLessThan(0.01);
  });

  it("throws drops that read as water: a few pixels, no higher than the spray, and gone before the camera reaches them", async () => {
    const drops = await dropView();
    expect(drops.pixels).toBeLessThan(12);
    expect(drops.nearest).toBeGreaterThan(DROP_HIDE);
    expect(drops.highest).toBeLessThan(HULL_SPLASH * 1.3);
    expect(drops.airborne).toBeLessThan(4.5);
    // They are still there.
    expect(drops.most).toBeGreaterThan(20);
  }, 60_000);

  it("orders only its blended nodes after the sea: an opaque one with a renderOrder stops the renderer from mounting", () => {
    for (const tier of ["full", "small", "minimal"] as const) {
      const fx = new SeaImpacts(tier, SEA), { lookup } = fakeNodes();
      type Spec = { runtime: { id: string }; renderOrder?: number; material: { alphaMode?: string; custom?: { transparent?: boolean } } };
      const specs = fx.nodes().map((node) => (node as unknown as { toJSON(): Spec }).toJSON());
      fx.frame(lookup, 1 / 60, true);
      let opaque = 0;
      for (const { runtime, renderOrder, material } of specs) {
        const blended = material.alphaMode === "blend" || material.custom?.transparent === true;
        const drawn = (lookup.get as unknown as (id: string) => { renderOrder: number })(runtime.id).renderOrder;
        if (!blended) opaque += 1;
        expect(renderOrder ?? 0, runtime.id).toBe(0);
        if (blended) expect(drawn, runtime.id).toBeGreaterThan(0);
        else expect(drawn, runtime.id).toBe(0);
      }
      expect(opaque, tier).toBe(tier === "minimal" ? 1 : 2);
    }
  });

  it("empties for a new patrol and stays empty after disposal", () => {
    const fx = new SeaImpacts("full", SEA), { lookup } = fakeNodes();
    fx.wreck([0, 20, 0], [1, 0, 0], 28);
    fx.round([0, 20, 0], [140, 0, 0]);
    run(fx, lookup, 2.5);
    fx.clear();
    expect(fx.active).toBe(false);
    fx.dispose();
    fx.wreck([0, 20, 0], [1, 0, 0], 28);
    fx.hit(0, 0, 12);
    expect(fx.active).toBe(false);
  });

  it("the second wave's splash fills a clear share of the picture, and no wave flashes", async () => {
    const second = await seaFilm(42, 51), third = await seaFilm(66, 74), at = second.frames.filter((frame) => frame.second > 47.4 && frame.second < 48.6);
    for (const frame of at) { expect(frame.width).toBeGreaterThan(0.25); expect(frame.cover).toBeGreaterThan(0.035); }
    for (const film of [second, third]) { expect(film.spans).toEqual([]); expect(film.area).toBeLessThan(0.16); }
  }, 120_000);

  describe("on a real autoplay patrol", () => {
    const seen: number[] = [];
    let atSea = 0, flown = "", plain = "";
    beforeAll(async () => {
      const none = {} as never;
      for (const watch of [true, false]) {
        const sortie = await PatrolSortie.createAsync(1), fx = new SeaImpacts("full", worldHeight), marks: { x: number; z: number; frames: number }[] = [];
        if (watch) {
          const hit = fx.hit.bind(fx);
          fx.hit = (x, z, height) => { hit(x, z, height); if (height > 6) { marks.push({ x, z, frames: 0 }); if (worldHeight(x, z) < 0) atSea += 1; } };
        }
        for (let i = 0; i < 7200 && sortie.active; i += 1) {
          for (const event of sortie.step(none, false, true).events) {
            if (!watch || event.type !== "drone-down") continue;
            const gate = RING_GATES[sortie.rings.nextRing]?.position ?? PAD_CENTER;
            fx.wreck(event.at, [gate[0] - event.at[0], 0, gate[2] - event.at[2]], sortie.flight.speed);
          }
          if (!watch) continue;
          fx.step(FLIGHT_DT);
          const pose = patrolPoseFor({ position: sortie.flight.position, forward: sortie.flight.forward, up: sortie.flight.up });
          for (const mark of marks) if (pointInRigFrame(pose, [mark.x, Math.max(0, worldHeight(mark.x, mark.z)) + 5, mark.z])) mark.frames += 1;
        }
        seen.push(...marks.map((mark) => mark.frames));
        if (watch) flown = sortie.flight.trajectoryHash(); else plain = sortie.flight.trajectoryHash();
      }
    }, 60_000);

    it("every wreck comes down in front of the chase camera, most of them at sea", () => {
      expect(seen).toHaveLength(9);
      for (const frames of seen) expect(frames).toBeGreaterThan(45);
      expect(atSea).toBeGreaterThanOrEqual(5);
    });

    it("neither uploads nor draws wreckage and smoke behind the camera, and shows them complete again", async () => {
      type V = [number, number, number];
      const sortie = await PatrolSortie.createAsync(1), fx = new SeaImpacts("full", worldHeight), flight = sortie.flight;
      const state = { position: [...flight.position] as V, forward: [...flight.forward] as V, up: [...flight.up] as V }, rig = createPatrolRig(state);
      let view = rig.update!({ dt: FLIGHT_DT } as never), sent = 0, hiddenFrames = 0, wrong = 0, stale = 0, back = 0, idleSent = 0;
      const shown: Record<string, boolean> = {}, last: Record<string, Float32Array> = {};
      const node = (id: string) => ({
        renderOrder: 0, setPosition: () => undefined, setVisible: (on: boolean) => { if (on && shown[id] === false) back++; shown[id] = on; },
        setInstanceMatrices: (m: Float32Array) => { sent++; last[id] = m.slice(); }, updateAttribute: (name: string, { array }: { array: Float32Array }) => { sent++; if (name === "position") last[id] = array.slice(); }
      });
      const nodes = new Map<string, ReturnType<typeof node>>(), get = (id: string) => { let found = nodes.get(id); if (!found) nodes.set(id, found = node(id)); return found; };
      const reach = 1 / Math.tan((SUN.elevationDeg * Math.PI) / 180);
      for (let i = 0; i * FLIGHT_DT < 85 && sortie.active; i++) {
        for (const event of sortie.step({} as never, false, true).events) {
          if (event.type !== "drone-down") continue;
          const gate = RING_GATES[sortie.rings.nextRing]?.position ?? PAD_CENTER;
          fx.wreck(event.at, [gate[0] - event.at[0], 0, gate[2] - event.at[2]], flight.speed);
        }
        state.position = [...flight.position]; state.forward = [...flight.forward]; state.up = [...flight.up];
        const before = sent, second = i * FLIGHT_DT;
        // As in the game: the pose presented by the frame before.
        const pose = view;
        view = rig.update!({ dt: FLIGHT_DT } as never);
        fx.frame({ get } as never, FLIGHT_DT, false, rig.eye as never, pose);
        if (second > 20 && second < 28) idleSent += sent - before;
        const f = [0, 1, 2].map((k) => view.target[k]! - view.position[k]!), l = Math.hypot(...f);
        const ahead = (x: number, y: number, z: number): number => ((x - view.position[0]!) * f[0]! + (y - view.position[1]!) * f[1]! + (z - view.position[2]!) * f[2]!) / l;
        if (fx.livePieces > 0) {
          if (shown[IMPACT_NODES.wreck] === false) {
            hiddenFrames++;
            // Neither a piece (up to 5 m of it) nor the end of its shadow, whichever way the sun stands, is in front of the camera.
            for (let q = 0; q < fx.state.length; q++) if (fx.state[q] !== 0) { const [x, y, z] = [12, 13, 14].map((k) => fx.matrices[q * 16 + k]!) as V; if (ahead(x, y, z) + 5 + reach * Math.max(0, y) > 0) wrong++; }
          } else if (fx.matrices.some((v, k) => v !== last[IMPACT_NODES.wreck]![k])) stale++;
        }
        if (fx.smoke.active) {
          if (shown[IMPACT_NODES.smoke] === false) { for (let o = 0; o < fx.smoke.capacity * 12; o += 12) if (fx.smoke.normals[o + 2]! > 0 && ahead(fx.smoke.positions[o]!, fx.smoke.positions[o + 1]!, fx.smoke.positions[o + 2]!) + 5 > 0) wrong++; }
          else if (fx.smoke.positions.some((v, k) => v !== last[IMPACT_NODES.smoke]![k])) stale++;
        }
      }
      expect(hiddenFrames).toBeGreaterThan(1200);
      expect([wrong, stale]).toEqual([0, 0]);
      expect(back).toBeGreaterThanOrEqual(2);
      // Only what empties the nodes when the last puff and the last piece go: the pool asks twice for its two arrays.
      expect(idleSent).toBeLessThanOrEqual(5);
    }, 60_000);

    it("leaves the flight untouched", () => { expect(flown).toBe(plain); });
  });
});
