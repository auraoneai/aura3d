// Vault Breakers final-evidence regressions (real-GPU burst at ~8 s showed a
// motionless plunger lane during play):
// 1. A ball at rest at the bottom of the shooter lane during play is
//    re-plunged by the table (auto-plunge), and the flow never sticks in play
//    with a dead ball.
// 2. The waiting ("captive") lane ball is only shown while a serve is awaited,
//    so the burst can never see a frozen second ball beside the live one.
// 3. The table lamps animate from game state between shots (§4.2.7).
import { describe, expect, it } from "vitest";
import { createTableSimulation } from "../../src/gameplay/table";
import { FlipperController } from "../../src/gameplay/flippers";
import { VaultFlow } from "../../src/gameplay/ball-flow";
import { VaultAutopilot } from "../../src/gameplay/autopilot";
import { DECK_PRACTICAL_ID, tableLamps, type TableLampInput } from "../../src/scene";

function makeTable() {
  const sim = createTableSimulation();
  const flippers = new FlipperController(sim.flippers);
  const flow = new VaultFlow(flippers, sim);
  return { sim, flippers, flow };
}

describe("vault-breakers shooter lane: a ball resting in the lane during play is re-served", () => {
  it("a play ball parked at rest at the lane bottom auto-plunges back onto the playfield", () => {
    const { sim, flow } = makeTable();
    expect(flow.serve(0.5)).toBe(true);
    flow.update(1);
    // Reproduce the evidence state: the ball dead at the bottom of the plunger lane mid-play.
    const body = sim.debugBallBody(0)!;
    body.setPosition([2.44, 0.16, 3.3]);
    body.setVelocity([0, 0, 0]);
    body.setAngularVelocity([0, 0, 0]);
    let restFrames = 0;
    for (let f = 0; f < 30; f += 1) {
      flow.update(1);
      if (sim.kinematics()[0]!.speed < 0.05) restFrames += 1;
    }
    expect(restFrames).toBeGreaterThan(0); // it really comes to rest first
    let leftLaneAt = -1;
    for (let f = 0; f < 240 && leftLaneAt < 0; f += 1) {
      flow.update(1);
      const k = sim.kinematics()[0]!;
      if (k.state === "play" && k.position[2] < -2) leftLaneAt = f;
    }
    expect(flow.phase).toBe("play");
    expect(leftLaneAt).toBeGreaterThan(0);
    // Back on the playfield and moving, not sat in the lane.
    const k = sim.kinematics()[0]!;
    expect(k.position[0]).toBeLessThan(2.3);
    expect(k.speed).toBeGreaterThan(0.3);
  });

  it("in the seeded autoplay run no ball ever dwells at the lane bottom longer than the auto-plunge window", () => {
    const { sim, flippers, flow } = makeTable();
    const autopilot = new VaultAutopilot();
    const down = new Set<string>();
    let dwell = 0;
    let maxDwell = 0;
    let maxStill = 0;
    let still = 0;
    for (let f = 0; f < 14_400 && flow.phase !== "game-over"; f += 1) {
      if (flow.phase === "attract" || flow.phase === "await-serve") flow.serve(autopilot.serveCharge());
      for (const e of flow.drainEvents()) if (e.type === "target-down") down.add(e.id);
      flippers.update(autopilot.update(sim, { downTargets: down, vaultOpen: flow.snapshot().vaultOpen }));
      for (const e of flow.update(1)) if (e.type === "target-down") down.add(e.id);
      const live = sim.kinematics().filter((b) => b.state !== "drained");
      dwell = live.some((b) => b.position[0] > 2.25 && b.position[2] > 2.6) ? dwell + 1 : 0;
      maxDwell = Math.max(maxDwell, dwell);
      still = flow.phase === "play" && !live.some((b) => b.speed > 0.3) ? still + 1 : 0;
      maxStill = Math.max(maxStill, still);
    }
    expect(flow.phase).toBe("game-over");
    expect(maxDwell).toBeLessThanOrEqual(61);
    // Never a whole 50 ms burst window (8 frames x 50 ms = ~21 sim frames) with no ball moving.
    expect(maxStill).toBeLessThan(60);
  });
});

describe("vault-breakers table lamps animate from game state", () => {
  const base: TableLampInput = { time: 0, phase: "play", banksDown: 2, vaultOpen: false, multiball: false, sinceBumper: Infinity, sinceSling: Infinity, reducedMotion: false };

  it("lamps change within a 50 ms step during play and attract, and hold steady under reduced motion", () => {
    for (const phase of ["play", "attract", "await-serve"] as const) {
      const a = tableLamps({ ...base, phase, time: 8.0 });
      const b = tableLamps({ ...base, phase, time: 8.05 });
      const changed = Object.keys(a.emissive).filter((k) => Math.abs(a.emissive[k]! - b.emissive[k]!) > 0.02);
      expect(changed.length).toBeGreaterThan(0);
      expect(Math.abs(a.banks[2]! - b.banks[2]!)).toBeGreaterThan(0.02); // next bank pulses
    }
    const r1 = tableLamps({ ...base, time: 8.0, reducedMotion: true });
    const r2 = tableLamps({ ...base, time: 8.05, reducedMotion: true });
    expect(r2).toEqual(r1);
  });

  it("restrained: lamp levels stay bounded, cleared banks hold, bumper hits flash and decay in 0.25 s", () => {
    for (let t = 0; t < 20; t += 0.05) {
      const s = tableLamps({ ...base, time: t });
      for (const v of Object.values(s.emissive)) expect(v).toBeLessThanOrEqual(6);
      expect(s.banks[0]).toBe(2.5);
      expect(s.banks[1]).toBe(2.5);
      expect(s.banks[4]).toBe(0.28);
      expect(Math.abs(s.practicals[DECK_PRACTICAL_ID]! / 22 - 1)).toBeLessThanOrEqual(0.081);
    }
    const hit = tableLamps({ ...base, time: 3, sinceBumper: 0 });
    const later = tableLamps({ ...base, time: 3, sinceBumper: 0.3 });
    expect(hit.emissive["bumper-ring-left"]! - later.emissive["bumper-ring-left"]!).toBeGreaterThan(3);
  });
});
