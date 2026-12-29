import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GrainPool, PuffPool, chooseGroundFxTier } from "../../../examples/shared/ground-fx";
import { FIELD_HALF, PLOUGH_BUDGETS, PLOUGH_NODE_IDS, SnowField, SnowPlough, type SnowLoad } from "../../../examples/last-train-port/snowPlough";
import type { SimData } from "../../../examples/last-train-port/sim";

const data = {
  route: JSON.parse(readFileSync("examples/last-train-port/data/route.json", "utf8")),
  tables: JSON.parse(readFileSync("examples/last-train-port/data/tables.json", "utf8"))
} as SimData;
const TOWN = 3;
const BEFORE = data.route.legs[TOWN - 1]!.length;
const field = (tier: "full" | "mobile" | "minimal" = "mobile"): SnowField => { const f = new SnowField(data, TOWN, PLOUGH_BUDGETS[tier]); f.prepare(f.rows); return f; };

function mockNodes() {
  const live = new Map<string, { visible: boolean; uploads: number }>();
  const nodes = {
    has: (id: string) => live.has(id),
    remove: (id: string) => live.delete(id),
    add(node: { toJSON(): { runtime?: { id?: string } } }) {
      const id = node.toJSON().runtime!.id!, state = { visible: true, uploads: 0 };
      live.set(id, state);
      const handle = {
        setVisible(v: boolean) { state.visible = v; return handle; },
        setInstanceMatrices() { state.uploads++; return handle; },
        updateAttribute(_name: string, update: { array: Float32Array }) { expect(update.array.every(Number.isFinite)).toBe(true); state.uploads++; return handle; }
      };
      return handle;
    }
  };
  return { live, nodes: nodes as unknown as ConstructorParameters<typeof SnowPlough>[0] };
}

const load: SnowLoad = { along: -20, lateral: 16, x: data.tables.towns[TOWN]!.position[0], y: 36, z: data.tables.towns[TOWN]!.position[2], width: 9 };
const at = (u: number, speed = 7.5, reducedMotion = false) => ({ leg: u < 0 ? TOWN - 1 : TOWN, distance: u < 0 ? BEFORE + u : u, speed, dt: 1 / 60, reducedMotion });

describe("Lamplight Line snow plough", () => {
  it("clears the track down to the rails and leaves banks with real height behind the nose", () => {
    const f = field("full");
    const before = f.heightAt(-30, 0);
    for (let nose = -80; nose <= -20; nose += 0.125) f.plough(nose, 0.8);
    expect(before).toBeGreaterThan(0.25);
    // rail heads are 0.27 m above the route line
    expect(f.heightAt(-30, 0.7)).toBeLessThan(0.24);
    expect(f.heightAt(-30, 2.3)).toBeGreaterThan(0.55);
    expect(f.heightAt(-30, -2.3)).toBeGreaterThan(0.55);
    // nothing inside the car's 1.46 m half width stands above its skirt
    expect(f.heightAt(-30, 1.4)).toBeLessThan(0.4);
    // ahead of the nose the snow is untouched
    expect(f.heightAt(-15, 0)).toBeCloseTo(field("full").heightAt(-15, 0), 6);
  });

  it("raises the bow wave at the nose and only rewrites the rows near it", () => {
    const f = field("full");
    for (let nose = -80; nose <= -30; nose += 0.125) f.plough(nose, 0.8);
    let crest = 0;
    for (let u = -33; u < -28; u += 0.1) crest = Math.max(crest, f.heightAt(u, 1.7));
    expect(crest).toBeGreaterThan(0.9);
    expect((f.dirtyTo - f.dirtyFrom) * PLOUGH_BUDGETS.full.rowStep).toBeLessThan(12);
    expect(f.plough(-30, 0.8)).toBe(false);
  });

  it("points the mesh up everywhere, before and after ploughing", () => {
    const f = field();
    for (let nose = -80; nose <= FIELD_HALF; nose += 0.5) f.plough(nose, 0.8);
    for (let i = 1; i < f.normals.length; i += 3) expect(f.normals[i]).toBeGreaterThan(0);
    const { positions, indices } = f.geometry() as unknown as { positions: Float32Array; indices: Uint32Array };
    for (let t = 0; t < indices.length; t += 999) {
      const i = t - (t % 3), [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3];
      const up = (positions[b + 2]! - positions[a + 2]!) * (positions[c]! - positions[a]!) - (positions[b]! - positions[a]!) * (positions[c + 2]! - positions[a + 2]!);
      expect(up).toBeGreaterThan(0);
    }
  });

  it("mounts near the snow town only, stays inside its budgets, sheds its loads once and is gone afterwards", () => {
    const { live, nodes } = mockNodes();
    const plough = new SnowPlough(nodes, data, TOWN, "full", [load]);
    plough.update(at(-500), "B");
    expect(live.size).toBe(0);
    for (let u = -130; u < 60; u += 0.125) {
      plough.update(at(u), "C");
      expect(plough.lumps.count).toBeLessThanOrEqual(PLOUGH_BUDGETS.full.lumps);
      expect(plough.puffs.count).toBeLessThanOrEqual(PLOUGH_BUDGETS.full.puffs);
    }
    expect([...live.keys()].sort()).toEqual([...PLOUGH_NODE_IDS].sort());
    // twelve canopy slabs and the one roof
    expect(plough.dropped).toBe(13);
    // a new service starts at town 0: the nodes go and the snow has fallen again
    plough.update({ ...at(0), leg: 0 }, "A");
    expect(live.size).toBe(0);
    expect(plough.dropped).toBe(0);
    expect(plough.field.cut).toBe(-Infinity);
  });

  it("uploads nothing while the tram stands still, and adds its nodes again after a scene swap", () => {
    const { live, nodes } = mockNodes();
    const plough = new SnowPlough(nodes, data, TOWN, "full", [load]);
    for (let u = -30; u < -5; u += 0.125) plough.update(at(u), "C");
    for (let i = 0; i < 600; i++) plough.update(at(-5, 0), "C");
    const uploads = () => [...live.values()].reduce((n, s) => n + s.uploads, 0), rest = uploads();
    for (let i = 0; i < 60; i++) plough.update(at(-5, 0), "C");
    expect(uploads()).toBe(rest);
    live.clear();
    plough.rebind();
    plough.update(at(-5, 0), "D");
    plough.update(at(-5, 0), "D");
    expect(live.size).toBe(PLOUGH_NODE_IDS.length);
  });

  it("shapes the ground but throws nothing on the minimal tier", () => {
    const { live, nodes } = mockNodes();
    const plough = new SnowPlough(nodes, data, TOWN, "minimal", [load]);
    for (let u = -40; u < 20; u += 0.125) plough.update(at(u), "C");
    expect(plough.lumps.active || plough.puffs.active).toBe(false);
    expect(live.has("snow-plough-lumps") || live.has("snow-plough-puffs")).toBe(false);
    expect(plough.field.heightAt(0, 2.3)).toBeGreaterThan(plough.field.heightAt(0, 0.7));
  });
});

describe("ground effect pools", () => {
  it("picks a tier from the backend and device, and lets the URL pin it", () => {
    expect(chooseGroundFxTier({ webgpu: true })).toBe("full");
    expect(chooseGroundFxTier({ webgpu: false })).toBe("mobile");
    expect(chooseGroundFxTier({ webgpu: true, coarse: true })).toBe("mobile");
    expect(chooseGroundFxTier({ webgpu: true, weak: true })).toBe("minimal");
    expect(chooseGroundFxTier({ webgpu: true, search: "?groundfx=off" })).toBe("off");
  });

  it("caps, lands and retires what it throws, then goes idle after one last upload", () => {
    const grains = new GrainPool(8), puffs = new PuffPool(8);
    for (let i = 0; i < 20; i++) { grains.emit(i, 1, 0, 0, 3, 0, 0.2, 0.3); puffs.emit(i, 1, 0, 0, 1, 0, 0.3, 1, 0.5, 0.5); }
    expect([grains.count, puffs.count]).toEqual([8, 8]);
    let steps = 0;
    while (grains.step(1 / 60, () => 0) && steps < 600) steps++;
    while (puffs.step(1 / 60) && steps < 1200) steps++;
    expect(steps).toBeLessThan(200);
    expect(grains.active || puffs.active).toBe(false);
    expect(grains.matrices.every(Number.isFinite)).toBe(true);
    expect(puffs.normals.filter((_, i) => i % 3 === 2).every((alpha) => alpha === 0)).toBe(true);
  });
});
