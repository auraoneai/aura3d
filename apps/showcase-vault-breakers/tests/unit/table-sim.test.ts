// Vault Breakers simulation tests (lane l4): physics contact, flipper hinges,
// objective (banks -> vault -> multiball), win/fail, deterministic reset and
// the ?autoplay=1 loop reaching game over inside the harness frame budget.
import { describe, expect, it } from "vitest";
import { createTableSimulation, FLIPPER_REST_YAW, FLIPPER_UP_YAW, RIGHT_REST_YAW } from "../../src/gameplay/table";
import { FlipperController } from "../../src/gameplay/flippers";
import { VaultFlow, type VaultGameEvent } from "../../src/gameplay/ball-flow";
import { AUTOPILOT_SERVE_CHARGE, autopilotFlipperInput } from "../../src/gameplay/autopilot";
import {
  advanceVaultDoor,
  VAULT_DOOR_HALF_WIDTH,
  VAULT_DOOR_HINGE,
  VAULT_DOOR_OPEN_YAW,
  VAULT_DOOR_SWING_SECONDS,
  VISUAL_Y_OFFSET,
  premiumTablePlacement,
  vaultPoseTransforms
} from "../../src/scene";

/** tests/browser/retired17-gameplay-evidence.spec.ts maxFrames for vault-breakers. */
const HARNESS_FRAME_BUDGET = 14_400;

function makeTable() {
  const sim = createTableSimulation();
  const flippers = new FlipperController(sim.flippers);
  const flow = new VaultFlow(flippers, sim);
  return { sim, flippers, flow };
}

function runAutoplay(maxFrames: number) {
  const { sim, flippers, flow } = makeTable();
  const events: VaultGameEvent[] = [];
  let frame = 0;
  for (; frame < maxFrames && flow.phase !== "game-over"; frame += 1) {
    if (flow.phase === "attract" || flow.phase === "await-serve") flow.serve(AUTOPILOT_SERVE_CHARGE);
    events.push(...flow.drainEvents());
    flippers.update(autopilotFlipperInput(sim));
    events.push(...flow.update(1));
  }
  return { sim, flippers, flow, events, frame };
}

describe("vault-breakers physics: flippers swing about their hinges", () => {
  it("a held flipper rotates from rest to the up stop and returns on release", () => {
    const { sim, flippers } = makeTable();
    expect(sim.flippers.left.yaw()).toBeCloseTo(FLIPPER_REST_YAW, 1);
    flippers.update({ leftHeld: true, rightHeld: false });
    for (let i = 0; i < 12; i += 1) sim.stepFixed(1);
    expect(sim.flippers.left.yaw()).toBeGreaterThan(FLIPPER_UP_YAW - 0.15);
    expect(Math.abs(sim.flippers.right.yaw() - RIGHT_REST_YAW)).toBeLessThan(0.2);
    flippers.update({ leftHeld: false, rightHeld: false });
    for (let i = 0; i < 60; i += 1) sim.stepFixed(1);
    expect(Math.abs(sim.flippers.left.yaw() - FLIPPER_REST_YAW)).toBeLessThan(0.2);
  });

  it("the flipper trim pose follows the solver bat (same position and yaw)", () => {
    const { sim, flippers } = makeTable();
    flippers.update({ leftHeld: true, rightHeld: true });
    for (let i = 0; i < 8; i += 1) sim.stepFixed(1);
    const poses = vaultPoseTransforms(sim);
    for (const side of ["left", "right"]) {
      const bat = poses.find((p) => p.name === `flipper-${side}`)!;
      const trim = poses.find((p) => p.name === `flipper-${side}-trim`)!;
      expect(trim.position).toEqual(bat.position);
      expect(trim.rotation.y).toBeCloseTo(bat.rotation.y, 6);
    }
  });
});

describe("vault-breakers objective: banks, vault door payoff, multiball", () => {
  it("clearing five banks opens the vault and multiball releases extra balls", () => {
    const { flow } = makeTable();
    const events = flow.evidenceStartMultiball();
    const types = events.map((e) => e.type);
    expect(types.filter((t) => t === "bank-clear")).toHaveLength(5);
    expect(types).toContain("vault-open");
    expect(types).toContain("multiball-start");
    expect(flow.snapshot().vaultOpen).toBe(true);
    expect(flow.snapshot().multiplier).toBeGreaterThan(1);
  });

  it("the vault door swings about its +X jamb hinge out toward the player", () => {
    const { sim } = makeTable();
    const closed = vaultPoseTransforms(sim, 0).find((p) => p.name === "vault-door-visual")!;
    const open = vaultPoseTransforms(sim, 1).find((p) => p.name === "vault-door-visual")!;
    expect(closed.rotation.y).toBe(0);
    expect(closed.position[0]).toBeCloseTo(0, 6);
    expect(open.rotation.y).toBeCloseTo(VAULT_DOOR_OPEN_YAW, 6);
    // Free edge travels toward +Z (the player); the door centre stays on the hinge circle.
    expect(open.position[2]).toBeGreaterThan(closed.position[2]);
    for (const pose of [closed, open]) {
      const r = Math.hypot(pose.position[0] - VAULT_DOOR_HINGE[0], pose.position[2] - VAULT_DOOR_HINGE[1]);
      expect(r).toBeCloseTo(VAULT_DOOR_HALF_WIDTH, 6);
      expect(pose.position[1]).toBe(VISUAL_Y_OFFSET);
    }
  });
});

describe("vault-breakers win/fail, reset and autoplay", () => {
  it("draining all three balls ends the game; reset restores a fresh table", () => {
    const { flow } = makeTable();
    const types = flow.evidenceEndGame().map((e) => e.type);
    expect(types).toContain("game-over");
    expect(flow.phase).toBe("game-over");
    flow.reset();
    const reset = flow.drainEvents().find((e) => e.type === "reset");
    expect(reset).toEqual({ type: "reset", hashMatch: true });
    expect(flow.snapshot().score).toBe(0);
    expect(flow.snapshot().ballsRemaining).toBeGreaterThan(0);
  });

  it("the autoplay bot plays real contacts and reaches game over under the harness budget", () => {
    const run = runAutoplay(HARNESS_FRAME_BUDGET);
    const types = new Set(run.events.map((e) => e.type));
    expect(run.flow.phase).toBe("game-over");
    console.info(`[vault-breakers] autoplay game over at frame ${run.frame} (budget ${HARNESS_FRAME_BUDGET}), score ${run.flow.snapshot().score}, activations ${run.flippers.activationCount}`);
    expect(run.frame).toBeLessThan(HARNESS_FRAME_BUDGET);
    expect(types.has("serve")).toBe(true);
    expect(types.has("ball-drain")).toBe(true);
    expect(run.flippers.activationCount).toBeGreaterThan(0);
    expect(run.flow.snapshot().score).toBeGreaterThan(0);
    // Deterministic: a second run lands on the same frame and score.
    const again = runAutoplay(HARNESS_FRAME_BUDGET);
    expect(again.frame).toBe(run.frame);
    expect(again.flow.snapshot().score).toBe(run.flow.snapshot().score);
  });
});

describe("vault-breakers premium cabinet fit", () => {
  it("the pitched cabinet bed sits just under the playfield felt top", () => {
    const placement = premiumTablePlacement();
    expect(placement.pitch).toBeCloseTo(-Math.atan(0.0525), 9);
    // Cabinet is grounded below the felt and centred on the sim box.
    expect(placement.position[0]).toBe(0);
    expect(placement.position[1]).toBeLessThan(VISUAL_Y_OFFSET - 6);
    expect(Math.abs(placement.position[2])).toBeLessThan(1.5);
  });
});

describe("vault-breakers door swing evidence (signature: door swinging open as multiball releases)", () => {
  it("the door stays shut until the vault-open event, swings over VAULT_DOOR_SWING_SECONDS, then holds open", () => {
    const { flow } = makeTable();
    let open = 0, opening = false;
    // Four banks: the vault is still shut and the door must not move.
    for (const e of flow.evidenceClearBanks(4)) if (e.type === "vault-open") opening = true;
    for (let i = 0; i < 120; i += 1) open = advanceVaultDoor(open, opening, 1 / 60);
    expect(opening).toBe(false);
    expect(open).toBe(0);
    for (const e of flow.evidenceClearBanks(5)) if (e.type === "vault-open") opening = true;
    expect(opening).toBe(true);
    expect(flow.snapshot().vaultOpen).toBe(true);
    const samples: number[] = [];
    for (let i = 0; i < Math.ceil(VAULT_DOOR_SWING_SECONDS * 60) + 30; i += 1) { open = advanceVaultDoor(open, opening, 1 / 60); samples.push(open); }
    const firstFull = samples.findIndex((v) => v === 1);
    expect(samples[0]).toBeGreaterThan(0);
    expect(samples[0]).toBeLessThan(0.05);
    expect(Math.abs((firstFull + 1) / 60 - VAULT_DOOR_SWING_SECONDS)).toBeLessThanOrEqual(1 / 60 + 1e-9);
    for (let i = 1; i < samples.length; i += 1) expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1]!);
    expect(samples.at(-1)).toBe(1);
  });
});
