import { describe, expect, it } from "vitest";
import { createAuraApp, scene } from "@aura3d/engine";
import { triangleCount } from "../../../apps/showcase-port-shared/bevelledBoxes";
import { buildGantryFrames } from "../../../apps/showcase-heatsink-port/src/art/gantryFrames";
import { WRECK_BUDGETS, createWreckage } from "../../../apps/showcase-heatsink-port/src/art/wreckage";
import { AUTOPLAY } from "../../../examples/heatsink-port/autoplay";
import { createBot } from "../../../examples/heatsink-port/bot";
import { ARCH_CLEARANCE, FLIGHT_BAND, archSlots } from "../../../examples/heatsink-port/meshes";
import { FRAME, Race } from "../../../examples/heatsink-port/race";
import { Track } from "../../../examples/heatsink-port/track";

const track = new Track(), DT = 1 / 60;

function recorder() {
  const written = new Map<string, Float32Array>(), shown = new Map<string, boolean>();
  let writes = 0;
  const nodes = { get: (id: string) => ({ setInstanceMatrices: (m: Float32Array) => { written.set(id, m.slice()); writes++; }, setVisible: (on: boolean) => { shown.set(id, on); } }) } as never;
  return { nodes: () => nodes, written, shown, get writes() { return writes; } };
}
const pieces = (m: Float32Array): number[][] => Array.from({ length: m.length / 16 }, (_, i) => [...m.slice(i * 16, i * 16 + 16)]).filter((r) => Math.hypot(r[0]!, r[1]!, r[2]!) > 0.1);
function shoot(w: ReturnType<typeof createWreckage>, s: number, x = 4): void {
  const f = track.frame(s), at = track.toWorld(s, x, track.smoothGroundY(s, x) + 5);
  w.wreck("sentry", { ...at }, s, [f.tx, f.tz], 60);
}

describe("Ion Circuit wreckage", () => {
  it("falls onto the road, lies on it and disappears", () => {
    for (const s of [600, 2400, 5200]) {
      const r = recorder(), w = createWreckage(track, "full", r.nodes);
      shoot(w, s);
      for (let t = 0; t < 2.6; t += DT) w.step(DT);
      const lying = pieces(r.written.get("wreck-pieces")!);
      expect(lying.length).toBeGreaterThan(8);
      for (const m of lying) {
        // the nearest road sample ahead of the wreck
        let best = Infinity, ground = 0;
        for (let q = s - 40; q < s + 90; q += 0.5) {
          const f = track.frame(q), dx = m[12]! - f.x, dz = m[14]! - f.z, along = Math.abs(dx * f.tx + dz * f.tz);
          if (along < best) { best = along; ground = track.smoothGroundY(q, dx * f.rx + dz * f.rz); }
        }
        expect(m[13]! - ground).toBeGreaterThan(-0.05);
        expect(m[13]! - ground).toBeLessThan(1.2);
      }
      for (let t = 0; t < 8; t += DT) w.step(DT);
      expect(w.live).toBe(0);
      expect([...r.shown.values()]).toEqual([false, false]);
      const idle = r.writes;
      w.step(DT);
      expect(r.writes).toBe(idle);
    }
  });

  it("clears on a restart, ends with dispose, throws nothing on the minimal tier", () => {
    const r = recorder(), w = createWreckage(track, "full", r.nodes);
    shoot(w, 900);
    expect(w.live).toBeGreaterThan(10);
    w.clear();
    expect(w.live).toBe(0);
    for (let i = 0; i < 30; i++) shoot(w, 900 + i * 30);
    expect(w.live).toBeLessThanOrEqual(WRECK_BUDGETS.full.pieces + WRECK_BUDGETS.full.splinters);
    w.dispose();
    shoot(w, 900);
    expect(w.live).toBe(0);
    const none = createWreckage(track, "minimal", r.nodes);
    shoot(none, 900);
    expect([none.nodes.length, none.live]).toEqual([0, 0]);
  });

  it("on a hands-free race most wrecks come down before the craft reaches them; close kills are still falling", () => {
    let drawn: Float32Array | undefined;
    const w = createWreckage(track, "full", () => ({ get: (id: string) => ({ setInstanceMatrices: (m: Float32Array) => { if (id === "wreck-pieces") drawn = m; }, setVisible() {} }) }) as never);
    const race = new Race(track), bot = createBot({ speed: AUTOPLAY.speed }), down: number[] = [], times: string[] = [];
    let seen = 0, watch: { low: Set<number>; passed: Set<number>; hit: number } | undefined;
    for (let i = 0; i < 100 * 60; i++) {
      race.frame(FRAME, bot(race));
      const p = race.player, f = track.frame(p.s), road = track.smoothGroundY(p.s, 0);
      for (; seen < race.ops.events.length; seen++) {
        const e = race.ops.events[seen]!, t = e.type === "kill" ? race.ops.targets.find((q) => q.id === e.detail) : undefined;
        if (!t || !e.world) continue;
        w.clear();
        w.wreck("sentry", e.world, t.s, [f.tx, f.tz], p.v);
        watch = { low: new Set(), passed: new Set(), hit: 0 };
        times.push((i * DT).toFixed(1));
      }
      w.step(DT);
      if (!watch || !drawn) continue;
      for (let k = 0; k < WRECK_BUDGETS.full.pieces; k++) {
        const o = k * 16;
        if (watch.passed.has(k) || Math.hypot(drawn[o]!, drawn[o + 1]!, drawn[o + 2]!) < 0.1) continue;
        if (drawn[o + 13]! - road < 2) watch.low.add(k);
        if ((drawn[o + 12]! - p.position.x) * f.tx + (drawn[o + 14]! - p.position.z) * f.tz >= 0) continue;
        watch.passed.add(k);
        if (watch.low.has(k)) watch.hit++;
        if (watch.passed.size === 16) down.push(watch.hit);
      }
    }
    if (process.env.WRECK_TRACE) console.log("down of 16", down.join(" "), "kills at", times.join(" "));
    expect(down.length).toBeGreaterThan(6);
    expect(down.filter((n) => n >= 8).length).toBeGreaterThan(down.length / 2);
  });

  it("mounts in a scene", () => {
    let nodes: never | undefined;
    const w = createWreckage(track, "full", () => nodes), app = createAuraApp(undefined, { scene: scene().addMany([...w.nodes]), autoStart: false });
    try {
      nodes = app.nodes as never;
      shoot(w, 900);
      expect(() => w.step(DT)).not.toThrow();
      expect([app.nodes.has("wreck-pieces"), app.nodes.has("wreck-splinters")]).toEqual([true, true]);
    } finally {
      app.dispose?.();
    }
  });
});

describe("Ion Circuit gantry frames", () => {
  it("stay off the road and above the beam's old underside, with their faces outward", () => {
    const frames = buildGantryFrames(track), p = frames.positions as readonly number[], slots = archSlots(track).map((s) => track.frame(s));
    let outward = 0, total = 0, lowest = Infinity;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
      // roads pass over each other: a vertex belongs to the gantry whose own box holds it
      const f = slots.find((q) => Math.abs((x - q.x) * q.tx + (z - q.z) * q.tz) < 2.9 && Math.abs((x - q.x) * q.rx + (z - q.z) * q.rz) < q.hw + 6 && y > q.y - 2.1 && y < q.y + 13);
      expect(f, `vertex ${i / 3}`).toBeDefined();
      if (Math.abs((x - f!.x) * f!.rx + (z - f!.z) * f!.rz) < f!.hw) expect(y - f!.y).toBeGreaterThan(ARCH_CLEARANCE.beamBottom - 1e-3);
      // and over every road it stands above, its own or another, it clears the highest flight
      for (let k = 0; k < track.n; k++) {
        const dx = x - track.px[k]!, dz = z - track.pz[k]!;
        if (Math.abs(dx * track.tx[k]! + dz * track.tz[k]!) > track.step || Math.abs(-dx * track.tz[k]! + dz * track.tx[k]!) > track.hw[k]!) continue;
        const up = y - track.py[k]!;
        if (up > -1) lowest = Math.min(lowest, up);
      }
    }
    if (process.env.WRECK_TRACE) console.log("lowest steel over a road", lowest.toFixed(2), "highest flight", FLIGHT_BAND.high);
    expect(lowest).toBeGreaterThan(FLIGHT_BAND.high + 2);
    const ix = frames.indices!, n = frames.normals! as readonly number[];
    for (let t = 0; t < ix.length; t += 3) {
      const [a, b, c] = [ix[t]! * 3, ix[t + 1]! * 3, ix[t + 2]! * 3];
      const u = [0, 1, 2].map((k) => p[b + k]! - p[a + k]!), v = [0, 1, 2].map((k) => p[c + k]! - p[a + k]!);
      const face = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      total++;
      if (face[0]! * n[a]! + face[1]! * n[a + 1]! + face[2]! * n[a + 2]! > 0) outward++;
    }
    expect(outward).toBe(total);
    expect(triangleCount(frames)).toBeLessThan(40_000);
  });
});
