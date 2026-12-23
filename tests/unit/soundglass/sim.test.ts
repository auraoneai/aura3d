/**
 * Soundglass sim contract: deterministic fixed-step playback, replay equivalence and a hands-free
 * autoplay run that completes the heist (tune both chimes, take the key, reach the exit) under the
 * real collision, noise and contact rules.
 */
import { describe, expect, it } from "vitest";
import {
  CHIMES, DOORS, EMPTY_INPUT, RESONANCE_KEY, TUNING, distance, propagateSound, stateDigest, walkable,
  type SimInput
} from "../../../apps/showcase-soundglass/src/game/contract";
import { createSoundglassSim } from "../../../apps/showcase-soundglass/src/game/sim";
import { autoplayInput } from "../../../apps/showcase-soundglass/src/game/autoplay";
import { compactInputRecords, replayInputs } from "../../../apps/showcase-soundglass/src/game/input";

const SCRIPT: SimInput[] = [
  { ...EMPTY_INPUT, moveZ: -1 },                       // walk north toward the Fern passage
  { ...EMPTY_INPUT, moveZ: -1, hurry: true },          // hurry: louder footsteps draw listeners
  { ...EMPTY_INPUT, throw: true, aimX: 10, aimZ: 8 },  // throw a bell
  { ...EMPTY_INPUT, moveX: -1 },                       // slip sideways
  EMPTY_INPUT
];

function runScript(seed: number, frames: number): { digest: string; state: ReturnType<ReturnType<typeof createSoundglassSim>["state"]> } {
  const sim = createSoundglassSim(seed);
  for (let frame = 0; frame < frames; frame++) sim.step(SCRIPT[frame % SCRIPT.length]);
  const state = sim.state();
  return { digest: stateDigest(state), state };
}

describe("soundglass sim", () => {
  it("is deterministic for a fixed seed and input script", () => {
    const a = runScript(51731, 1200);
    const b = runScript(51731, 1200);
    expect(a.digest).toBe(b.digest);
    expect(a.state.frame).toBe(1200);
    const other = runScript(9, 1200);
    expect(other.digest).not.toBe(a.digest);
  });

  it("replay of recorded inputs lands on the identical state", () => {
    const sim = createSoundglassSim(51731);
    const records: { frame: number; input: SimInput }[] = [];
    for (let frame = 0; frame < 600; frame++) {
      const input = SCRIPT[frame % SCRIPT.length];
      sim.step(input);
      records.push({ frame: sim.state().frame, input });
    }
    const liveDigest = stateDigest(sim.state());
    const replayed = createSoundglassSim(51731);
    replayInputs(replayed, compactInputRecords(records), 0, 600);
    expect(stateDigest(replayed.state())).toBe(liveDigest);
  });

  it("closed doors muffle and open doors carry route-local acoustics", () => {
    const closed = propagateSound({ x: 10, z: 8 }, 1, {
      garden: { open: false, amount: 0 }, gallery: { open: false, amount: 0 },
      chimes: { open: false, amount: 0 }, resonance: { open: false, amount: 0 }
    });
    const open = propagateSound({ x: 10, z: 8 }, 1, {
      garden: { open: true, amount: 1 }, gallery: { open: true, amount: 1 },
      chimes: { open: true, amount: 1 }, resonance: { open: true, amount: 1 }
    });
    const loudness = (rows: { room: string; loudness: number }[], room: string) => rows.find((r) => r.room === room)?.loudness ?? 0;
    expect(loudness(open, "vestibule")).toBeGreaterThan(loudness(closed, "vestibule"));
    // The sealed tuning door never transmits until both chimes open it.
    const sealed = propagateSound({ x: 10, z: -4 }, 1.4, {
      garden: { open: true, amount: 1 }, gallery: { open: true, amount: 1 },
      chimes: { open: true, amount: 1 }, resonance: { open: false, amount: 0 }
    });
    expect(loudness(sealed, "fern")).toBeLessThan(TUNING.hearingThreshold);
  });

  it("walkable admits doorways only through the aperture and never through planters", () => {
    const openDoors = { garden: { open: true, amount: 1 }, gallery: { open: true, amount: 1 }, chimes: { open: true, amount: 1 }, resonance: { open: true, amount: 1 } };
    expect(walkable({ x: DOORS.garden.x, z: DOORS.garden.z }, openDoors)).toBe(true);
    expect(walkable({ x: 5, z: 5.2 }, openDoors)).toBe(false); // planter
    expect(walkable({ x: 10, z: 15 }, openDoors)).toBe(true);  // vestibule centre
    expect(walkable({ x: 40, z: 40 }, openDoors)).toBe(false); // outside every room
  });

  it("autoplay completes the heist hands-free within the composition limit", () => {
    const sim = createSoundglassSim(51731);
    let won = false;
    const cap = TUNING.duration - 1;
    for (let frame = 0; frame < cap; frame++) {
      sim.step(autoplayInput(sim.state()));
      const state = sim.state();
      if (state.phase !== "playing") { won = state.phase === "won"; break; }
    }
    const state = sim.state();
    expect(state.phase, state.reason).not.toBe("playing");
    expect(won, state.reason).toBe(true);
    expect(state.chimes).toEqual([true, true]);
    expect(state.hasKey).toBe(true);
    expect(distance(state.player, RESONANCE_KEY) > 0).toBe(true); // left the vault with it
    expect(distance(state.player, { x: 10, z: 18.2 })).toBeLessThan(2.0); // reached extraction
  }, 120_000);

  it("interact tunes chimes, opens the resonance door and recovers thrown bells", () => {
    const sim = createSoundglassSim(51731);
    sim.placePlayer({ x: CHIMES[0].x + 0.4, z: CHIMES[0].z });
    sim.step({ ...EMPTY_INPUT, interact: true });
    expect(sim.state().chimes[0]).toBe(true);
    sim.placePlayer({ x: CHIMES[1].x + 0.4, z: CHIMES[1].z });
    sim.step({ ...EMPTY_INPUT, interact: true });
    const tuned = sim.state();
    expect(tuned.chimes).toEqual([true, true]);
    expect(tuned.doors.resonance.open).toBe(true);
    // Throw then recover: bells return to the hand.
    sim.placePlayer({ x: -9, z: -7 });
    const before = sim.state().player.bells;
    sim.step({ ...EMPTY_INPUT, throw: true, aimX: -8, aimZ: -6 });
    expect(sim.state().player.bells).toBe(before - 1);
    const landed = sim.state().bells.at(-1)!;
    for (let i = 0; i < 60; i++) sim.step(EMPTY_INPUT); // let it land
    sim.placePlayer({ x: landed.x, z: landed.z });
    sim.step({ ...EMPTY_INPUT, interact: true });
    expect(sim.state().player.bells).toBe(before);
  });
});
