import { describe, expect, it } from "vitest";
import { autopilot } from "../../../examples/roadster-hours-port/autopilot";
import { LEVELS } from "../../../examples/roadster-hours-port/course";
import { lookFor } from "../../../examples/roadster-hours-port/look";
import { simulateRun } from "../../../examples/roadster-hours-port/replay";
import { ROADSIDE_BUDGETS, ROADSIDE_NODE_IDS, Roadside, SandShoulder, WaveBursts } from "../../../examples/roadster-hours-port/roadside";
import { defaultCareer } from "../../../examples/roadster-hours-port/sim";
import { roadPoint, waveSites } from "../../../examples/roadster-hours-port/world";

const level = LEVELS[0]!, SAND = [0.6, 0.45, 0.28] as const;
const quiet = (): void => undefined;
function mockNodes() {
  const live = new Map<string, number>();
  const add = (node: { toJSON(): { runtime?: { id?: string } } }) => {
    const id = node.toJSON().runtime!.id!;
    live.set(id, 0);
    const up = () => { live.set(id, live.get(id)! + 1); return handle; };
    const handle = { setInstanceMatrices: up, updateAttribute(_n: string, u: { array: Float32Array }) { expect(u.array.every(Number.isFinite)).toBe(true); return up(); } };
    return handle;
  };
  return { live, nodes: { add } as unknown as ConstructorParameters<typeof Roadside>[0], uploads: () => [...live.values()].reduce((a, b) => a + b, 0) };
}
const car = (s: number, l: number, v = 45) => ({ s, l, h: 0, v, theta: 0, grounded: true });

describe("Saltwind Highway roadside", () => {
  it("cuts a rut to the road with raised edges on both sides, on either side of the road", () => {
    for (const side of [-1, 1]) {
      const sand = new SandShoulder(level, ROADSIDE_BUDGETS.full, SAND), l = side * 10.5;
      sand.follow(200, Infinity, quiet);
      const before = sand.heightAt(206, l);
      expect(before).toBeGreaterThan(0.05);
      expect(sand.roll(200, 212, l, l, quiet)).toBeGreaterThan(0.03);
      expect(sand.heightAt(206, l)).toBeLessThan(0.02);
      for (const d of [-0.3, 0.3]) expect(sand.heightAt(206, l + d)).toBeGreaterThan(before + 0.02);
      expect(sand.roll(200, 212, l, l, quiet)).toBeLessThan(0.005);
    }
  });

  it("keeps sand off the middle of the road, the ramps, the gaps and the steep banks", () => {
    const sand = new SandShoulder(level, ROADSIDE_BUDGETS.full, SAND);
    for (let s = 0; s < level.length; s += 7) for (const l of [-5.2, 0, 5.2]) expect(sand.restAt(s, l)).toBeLessThan(0);
    for (const s of [350, 390, 1760]) for (const l of [-10.5, 10.5]) expect(sand.restAt(s, l)).toBeLessThan(0);
  });

  it("faces up, and uploads one recycled piece at a time", () => {
    const sand = new SandShoulder(level, ROADSIDE_BUDGETS.mobile, SAND), counts: number[] = [];
    sand.follow(200, Infinity, quiet);
    sand.follow(217, 1, (_o, n) => counts.push(n));
    expect(counts).toEqual([sand.perPiece]);
    const { positions, indices } = sand.geometry() as unknown as { positions: Float32Array; indices: Uint32Array };
    for (let t = 0; t < indices.length; t += 3 * 101) {
      const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
      expect((positions[b + 2]! - positions[a + 2]!) * (positions[c]! - positions[a]!) - (positions[b]! - positions[a]!) * (positions[c + 2]! - positions[a + 2]!)).toBeGreaterThan(0);
    }
    expect(Math.min(...sand.normals.filter((_, i) => i % 3 === 1))).toBeGreaterThan(0);
  });

  it("throws sand only while a tyre is in it, within its budgets", () => {
    const { live, nodes } = mockNodes(), side = new Roadside(nodes, level, "full", { sand: SAND, sites: [] });
    let t = 0;
    for (let s = 180; s < 240; s += 0.75) side.update(car(s, 0), (t += 1 / 60));
    expect(side.lumps.active || side.dust.active).toBe(false);
    for (let s = 240; s < 300; s += 0.75) { side.update(car(s, 9.4), (t += 1 / 60)); expect(side.lumps.count).toBeLessThanOrEqual(ROADSIDE_BUDGETS.full.lumps); }
    expect(side.lumps.count).toBeGreaterThan(40);
    expect(side.dust.active).toBe(true);
    expect(live.has("roadside-waves")).toBe(false);
    side.reset();
    expect(side.lumps.active || side.dust.active).toBe(false);
  });

  it("bursts waves on the sea side only, off the road, and starts one as the car comes into range", () => {
    const sites = waveSites(level, lookFor("sunbreak"));
    expect(sites.length).toBeGreaterThan(15);
    for (const site of sites) { const [x, , z] = roadPoint(level, site.s, 0, 0); expect(Math.hypot(site.x - x, site.z - z)).toBeGreaterThan(level.width + 2); }
    expect(waveSites(LEVELS[1]!, lookFor("redline"))).toEqual([]);
    expect(waveSites(level, lookFor("sunbreak", "original"))).toEqual([]);
    const waves = new WaveBursts(sites.filter((w) => w.cliff).slice(0, 1)), at = waves.sites[0]!.s, fired: number[] = [];
    for (let t = 0; t < 4; t += 1 / 60) waves.due(at - 230 + t * 45, t, () => fired.push(t));
    expect(fired).toHaveLength(1);
    expect(fired[0]).toBeLessThan(1.4);
  });

  it("goes quiet when the car stands still, and throws nothing on the minimal tier", () => {
    const a = mockNodes(), parked = new Roadside(a.nodes, level, "mobile", { sand: SAND, sites: [] });
    for (let i = 0; i < 120; i++) parked.update(car(200, 9.4, 0), i / 60);
    const idle = a.uploads();
    for (let i = 120; i < 180; i++) parked.update(car(200, 9.4, 0), i / 60);
    expect(a.uploads()).toBe(idle);
    const b = mockNodes(), low = new Roadside(b.nodes, level, "minimal", { sand: SAND, sites: waveSites(level, lookFor("sunbreak")) });
    for (let s = 200, i = 0; s < 260; s += 0.75, i++) low.update(car(s, 9.4), i / 60);
    expect([...b.live.keys()]).toEqual([ROADSIDE_NODE_IDS[0]]);
    expect(low.lumps.active || low.dust.active || low.spray.active).toBe(false);
  });

  it("shows ruts and thrown sand under autoplay on both sand routes", { timeout: 60_000 }, () => {
    for (const index of [0, 1]) {
      const { nodes } = mockNodes(), side = new Roadside(nodes, LEVELS[index]!, "full", { sand: SAND, sites: [] }), contacts: string[] = [];
      let on = false;
      simulateRun({
        level: index, career: { ...defaultCareer(), unlocked: 2 }, maxSteps: 120 * 200, input: (run) => autopilot(run),
        onStep: (run, step) => {
          if (step % 2) return;
          side.update(run, step / 120);
          const now = side.lumps.count > 12;
          if (now && !on) contacts.push(`t${(step / 120).toFixed(1)} s${run.s.toFixed(0)}`);
          on = now;
        }
      });
      if (process.env.ROADSIDE_LOG) console.log(LEVELS[index]!.id, contacts.join(" | "));
      expect(contacts.length, LEVELS[index]!.id).toBeGreaterThan(1);
    }
  });
});
