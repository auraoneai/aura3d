import { SALTWIND_IDOL_ASSETS } from "../../../apps/showcase-roadster-hours-port/src/idol-assets";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRun, defaultCareer, stepRun, SIM_STEP } from "../../../examples/roadster-hours-port/sim";
import { DEFAULT_PARAMS, autopilot } from "../../../examples/roadster-hours-port/autopilot";
import { LEVELS } from "../../../examples/roadster-hours-port/course";
import { buildWorld, warmOpening } from "../../../examples/roadster-hours-port/world";

/**
 * GPU QA (Nov 18): a runtime node lookup placed above the `node` helper in `bind` threw "Cannot access before initialization"
 * on the routes with vents (Redline, Halo) and the route never started. Bind every route against a permissive fake app and
 * run a few seconds of autopilot frames through `update`, recording every node id the runtime requires and every pose sent.
 */
function fakeApp() {
  const required = new Set<string>();
  const poses: { position: number[]; up: number[] }[] = [];
  const chain = (): unknown => new Proxy(function () { /* no-op */ }, {
    get: (_t, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : chain()),
    apply: () => chain()
  });
  const handle = () => new Proxy({}, { get: (_t, key) => (key === "then" ? undefined : () => handle()) });
  const app = new Proxy({}, {
    get: (_t, key) => {
      if (key === "camera") return { setPose: (p: { position: number[]; up: number[] }) => { poses.push({ position: [...p.position], up: [...p.up] }); } };
      if (key === "nodes") return { require: (id: string) => { required.add(id); return handle(); }, get: (id: string) => { required.add(id); return handle(); } };
      if (key === "then") return undefined;
      return chain();
    }
  });
  return { app, required, poses };
}

describe("Saltwind Highway runtime binds and runs on every route", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("binds each route and steps autopilot frames without throwing; the camera pose stays finite", async () => {
    const driver = readFileSync("apps/showcase-roadster-hours-port/assets/idol/swDriver.glb");
    const warnings = vi.spyOn(console, "warn");
    const fetchDriver = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(new Uint8Array(driver)));
    for (const li of LEVELS.keys()) {
      const world = buildWorld(li, "gu47");
      const { app, required, poses } = fakeApp();
      const runtime = world.bind(app as never);
      const career = { ...defaultCareer(), unlocked: LEVELS.length - 1 };
      const run = createRun(li, career);
      await warmOpening(app as never, runtime, run, 16 / 9, new AbortController().signal);
      expect(poses.at(-1)!.position).toEqual(poses[0]!.position);
      expect(poses.some(p => Math.abs(p.position[2]! - poses[0]!.position[2]!) > 80)).toBe(true);
      expect(runtime.fx().fired).toBe(0);
      for (let f = 0; f < 60 * 6; f++) {
        for (let k = 0; k < 2; k++) stepRun(run, run.phase === "running" ? autopilot(run, DEFAULT_PARAMS) : {}, SIM_STEP, career);
        runtime.update(run, 1 / 60, f / 60, 16 / 9, run.events);
      }
      expect(poses.length).toBeGreaterThan(100);
      for (const p of poses) for (const v of [...p.position, ...p.up]) expect(Number.isFinite(v)).toBe(true);
      if (world.level.hazards.some((h) => h.type === "vent")) expect([...required].some((id) => id.startsWith("hazard-vent-"))).toBe(true);
    }
    // The rig is cached by URL across all routes. Bind catches load errors, so check here.
    expect(fetchDriver.mock.calls.map(([url]) => String(url))).toEqual([SALTWIND_IDOL_ASSETS.swDriver.url]);
    expect(warnings).not.toHaveBeenCalledWith("[saltwind] driver skeleton", expect.anything());
  });
});

describe("Saltwind Highway opening warm-up", () => {
  it("waits for the driver, prepares jump and relay, then restores a clean countdown on every route", async () => {
    for (const [level, track] of LEVELS.entries()) {
      const start = createRun(level, { ...defaultCareer(), unlocked: LEVELS.length - 1 });
      const original = structuredClone(start);
      const frames: number[] = [];
      const bursts: string[] = [];
      const submissions: string[] = [];
      const poses: typeof start[] = [];
      let resolved = false;
      let reset = false;
      let cleared = false;
      const runtime = {
        driverReady: Promise.resolve().then(() => { resolved = true; }),
        update(run: typeof start) { expect(resolved).toBe(true); poses.push(run); },
        fx: () => ({ kinds: ["saltwind-launch"] as const, fired: 0, last: null }),
        reset(run: typeof start) { expect(run).toBe(start); reset = true; }
      };
      const renderer = {
        step(dt: number) { frames.push(dt); },
        async stepAsync(dt: number) {
          const pose = poses.at(-1)!;
          submissions.push(`submit ${pose.s} gate ${pose.nextGate}`);
          frames.push(dt);
        },
        async precompile() { submissions.push("compiled"); },
        effects: {
          burst(kind: string) { bursts.push(kind); },
          clear() { cleared = true; }
        }
      };
      await warmOpening(renderer as never, runtime, start, 16 / 9, new AbortController().signal);
      expect(start).toEqual(original);
      const truck = start.traffic.find(car => car.piece === "box_truck" || car.piece === "tanker")!;
      expect(submissions).toEqual([
        `submit ${truck.s - 24} gate 0`,
        `submit ${track.gates[0]!.s} gate 1`,
        "compiled",
        `submit ${truck.s - 24} gate 1`
      ]);
      expect(poses.some(p => p.boosting && !p.grounded)).toBe(true);
      expect(poses.some(p => p.s === track.gates[0]!.s && p.nextGate === 1)).toBe(true);
      expect(bursts).toEqual(["saltwind-launch", "saltwind-gate", "saltwind-land"]);
      expect(poses.at(-1)).toBe(start);
      expect(reset && cleared).toBe(true);
      expect(frames.slice(-4).reduce((sum, dt) => sum + dt, 0)).toBeGreaterThan(0.3);
    }
  });

  it("never draws, clears or resets a host retired during precompile", async () => {
    const lifetime = new AbortController();
    const start = createRun(0, defaultCareer());
    const assertLive = () => { expect(lifetime.signal.aborted).toBe(false); };
    const renderer = {
      step: assertLive,
      stepAsync: async () => assertLive(),
      precompile: async () => { lifetime.abort(); },
      effects: { burst: assertLive, clear: assertLive }
    };
    await warmOpening(renderer as never, {
      driverReady: Promise.resolve(), update: assertLive, reset: assertLive,
      fx: () => ({ kinds: ["saltwind-launch"], fired: 0, last: null })
    }, start, 16 / 9, lifetime.signal);
    expect(lifetime.signal.aborted).toBe(true);
  });
});
