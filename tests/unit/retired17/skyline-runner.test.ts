// Skyline Runner: the run simulation the route mounts (src/run-sim.ts),
// driven headlessly; the hero motion picker plays real (or labelled
// derived) clips; and the authored scene passes its art direction (which
// also writes art/direction.audit.json).
import { describe, expect, it } from "vitest";
import type { AuraApp, GamePlatformerSnapshot } from "@aura3d/engine";
import { sampleHumanoidClip } from "@aura3d/engine/animation";
import { assetManifestLike, auditArtDirection, defineArtDirection, snapshotForAudit } from "@aura3d/game/art";
import direction from "../../../apps/showcase-skyline-runner/art/direction";
import manifest from "../../../apps/showcase-skyline-runner/aura.assets.json";
import { RUNNER_CLIPS } from "../../../apps/showcase-skyline-runner/src/art/runner-motion.generated";
import { SKYLINE_COLLECTIBLES, SKYLINE_DISTRICTS, SKYLINE_PLATFORMS, districtAt } from "../../../apps/showcase-skyline-runner/src/level";
import { autoplayInput, createRunSim, gapLeapAt, LONGEST_GAP, MOTION, NO_INPUT, SKYLINE_GAPS } from "../../../apps/showcase-skyline-runner/src/run-sim";
import { createRunnerMotion } from "../../../apps/showcase-skyline-runner/src/runner-motion";
import { buildSkylineScene } from "../../../apps/showcase-skyline-runner/src/scene";
import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";

function autoplayRun(sim = createRunSim(), maxFrames = 6000) {
  const beats = new Set<string>();
  const motion = createRunnerMotion();
  const districts = new Set<string>();
  let state: GamePlatformerSnapshot = sim.state;
  for (let f = 0; f < maxFrames && state.status !== "completed"; f += 1) {
    state = sim.step(autoplayInput(state));
    beats.add(motion.update(state, 1 / 60).beat);
    districts.add(districtAt(state.player.x).id);
  }
  return { sim, state, beats, districts };
}

describe("skyline-runner relay (autoplay driver)", () => {
  it("the solver clears every rise and gap of the three districts", () => {
    expect(MOTION.geometry.maxGap).toBeLessThan(MOTION.jumpReach);
    expect(SKYLINE_DISTRICTS.map((d) => d.id)).toEqual(["steel-dawn", "hanging-grove", "crown-heights"]);
  });

  it("finishes the relay through all three districts with no fall and every main-route shard", () => {
    const { state, districts, sim } = autoplayRun();
    expect(state.status).toBe("completed");
    expect(state.deaths).toBe(0);
    expect([...districts]).toEqual(["steel-dawn", "hanging-grove", "crown-heights"]);
    expect(state.collected.length).toBeGreaterThanOrEqual(SKYLINE_COLLECTIBLES.length - 1);
    expect(sim.completedAt).not.toBeNull();
  });

  it("records a best-run ghost on the first finish, and the ghost replays that run", () => {
    const { sim } = autoplayRun();
    expect(sim.ghost.hasBest).toBe(true);
    const mid = sim.ghost.at((sim.completedAt ?? 0) / 2)!;
    expect(mid.x).toBeGreaterThan(SKYLINE_PLATFORMS[2]!.x);
    sim.reset();
    expect(sim.ghost.hasBest).toBe(true);
    expect(sim.state.status).toBe("playing");
  });

  it("is deterministic", () => {
    const a = autoplayRun().state;
    const b = autoplayRun().state;
    expect(b.time).toBe(a.time);
    expect(b.score).toBe(a.score);
  });

  it("held right input moves the runner, and walking off the launch roof costs a fall", () => {
    const sim = createRunSim();
    const x0 = sim.state.player.x;
    for (let i = 0; i < 30; i += 1) sim.step({ ...NO_INPUT, moveX: 1 });
    expect(sim.state.player.x - x0).toBeGreaterThan(1);
    const seen: string[] = [];
    for (let i = 0; i < 240; i += 1) for (const e of sim.step({ ...NO_INPUT, moveX: 1 }).events) seen.push(e.type);
    expect(seen.some((t) => t === "fall" || t === "hazard" || t === "respawn")).toBe(true);
    expect(sim.state.deaths).toBeGreaterThan(0);
  });
});

describe("skyline-runner hero motion", () => {
  it("an autoplay run shows run, jump, fall, land and celebrate beats, with no unknown clip", () => {
    const { beats } = autoplayRun();
    for (const beat of ["run", "jump", "land", "celebrate"]) expect([...beats], beat).toContain(beat);
    expect([...beats].some((b) => b === "fall" || b === "glide")).toBe(true);
  });

  it("every paid clip moves (no frozen or T-posed clip)", () => {
    for (const [name, clip] of Object.entries(RUNNER_CLIPS)) {
      const a = sampleHumanoidClip(clip, 0, { loop: false });
      let maxDeg = 0;
      for (let k = 1; k <= 20; k += 1) {
        const b = sampleHumanoidClip(clip, (clip.duration * k) / 20, { loop: false });
        for (const role of Object.keys(a.rotations)) {
          const qa = a.rotations[role as keyof typeof a.rotations]!;
          const qb = b.rotations[role as keyof typeof b.rotations]!;
          const dot = Math.min(1, Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]));
          maxDeg = Math.max(maxDeg, (2 * Math.acos(dot) * 180) / Math.PI);
        }
      }
      expect(maxDeg, name).toBeGreaterThan(3);
    }
  });
});

describe("skyline-runner art direction", () => {
  it("is valid, and the authored scene passes auditArtDirection (writes art/direction.audit.json)", () => {
    expect(() => defineArtDirection(direction)).not.toThrow();
    const authored = buildSkylineScene().toJSON() as AuraApp["scene"];
    const snapshot = snapshotForAudit({ scene: authored } as unknown as AuraApp, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-skyline-runner/art/direction.ts", { direction, snapshot, violations });
    const keys = snapshot.models.map((m) => m.assetKey);
    expect(keys).toEqual(expect.arrayContaining(["skylineRunnerA", "skylineRelayGate", "skylineHvac", "skylineDrone", "skylineLandmark"]));
    for (const gone of ["kenneyPlatformerKitKey", "kenneyPlatformerKitStar", "quaterniusCubeCrate", "showcaseKenneyOobiPlatformerHero"]) expect(keys).not.toContain(gone);
    expect(snapshot.hasAmbient).toBe(false);
    expect(violations).toEqual([]);
  });
});

describe("skyline-runner signature leap (§6.1 field)", () => {
  it("the longest gap is Crown Heights' 1.5 m gap after the crown ledge", () => {
    expect(LONGEST_GAP.id).toBe("crown-ledge-crown-far");
    expect(LONGEST_GAP.width).toBeCloseTo(1.5, 3);
    expect(SKYLINE_GAPS.every((g) => g.width <= LONGEST_GAP.width)).toBe(true);
  });

  it("the leap field flips on only while the autoplay runner is airborne over the longest gap", () => {
    const sim = createRunSim();
    let state: GamePlatformerSnapshot = sim.state;
    const leaps: string[] = [];
    let longestFrames = 0;
    let previous: string | null = null;
    for (let f = 0; f < 6000 && state.status !== "completed"; f += 1) {
      state = sim.step(autoplayInput(state));
      const gap = gapLeapAt(state.player);
      if (gap?.id === LONGEST_GAP.id) {
        longestFrames += 1;
        expect(state.player.grounded).toBe(false);
        expect(state.player.x).toBeGreaterThan(LONGEST_GAP.fromX);
        expect(state.player.x).toBeLessThan(LONGEST_GAP.toX);
      }
      if (gap && gap.id !== previous) leaps.push(gap.id);
      previous = gap?.id ?? null;
    }
    expect(state.status).toBe("completed");
    expect(leaps.filter((id) => id === LONGEST_GAP.id)).toHaveLength(1);
    expect(longestFrames).toBeGreaterThan(3);
    expect(gapLeapAt({ x: LONGEST_GAP.fromX + 0.5, y: 2.45, grounded: true })).toBeNull();
    // A runner fallen below the roofline is in the gap, not leaping it.
    expect(gapLeapAt({ x: LONGEST_GAP.fromX + 0.5, y: 0.5, grounded: false })).toBeNull();
  });
});
