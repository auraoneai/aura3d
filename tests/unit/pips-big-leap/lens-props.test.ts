import { describe, expect, it } from "vitest";
import { game } from "@aura3d/engine";
import { autopilotInput, autopilotRescue, createAutopilotMemory } from "../../../apps/showcase-pips-big-leap/src/game/autopilot";
import { computeFollowCameraPose, followCameraClearance } from "../../../apps/showcase-pips-big-leap/src/game/framing";
import { lensPropVisible } from "../../../apps/showcase-pips-big-leap/src/game/lensProps";
import { WORLD_IDS, miniatureFramingFor } from "../../../apps/showcase-pips-big-leap/src/game/looks";
import { createPlayer, stepPlayer } from "../../../apps/showcase-pips-big-leap/src/game/player";
import type { WorldId } from "../../../apps/showcase-pips-big-leap/src/game/types";
import { buildWorld, tickPlatforms } from "../../../apps/showcase-pips-big-leap/src/game/world";
import { worldSpec } from "../../../apps/showcase-pips-big-leap/src/game/worlds";

const DT = 1 / 60, PHONE = 390 / 844;

/** The autopilot's run seen by the follow camera of main.ts: when each prop is hidden and shown again, and how deep the lens gets into drawn ones. */
function run(id: WorldId, aspect: number, seconds: number) {
  const built = buildWorld(worldSpec(id)), { spec } = built, p = createPlayer(built), memory = createAutopilotMemory(), seeds = new Set<string>(), framing = miniatureFramingFor(aspect);
  const assist = game.jumpAssist({ coyoteMs: built.motion.tuning.coyoteMs, bufferMs: built.motion.tuning.jumpBufferMs });
  const props = built.presentation.lensProps, shown = props.map(() => true), changes: { name: string; at: number; shown: boolean }[] = [];
  let clearance = -1, clock = 0, inside = 0, wouldBeInside = 0;
  for (let f = 0; f < seconds / DT; f += 1) {
    clock += DT;
    const events = stepPlayer(p, built, autopilotInput(memory, built, p, { worldClock: clock, seeds, bossAlive: false }, DT, false, undefined), DT, { doubleJump: !["academy", "w1", "w2"].includes(id), assist, bossVulnerable: false, bossAt: undefined });
    for (const e of events) if (e.kind === "seed" && e.id) seeds.add(e.id);
    autopilotRescue(built, p);
    tickPlatforms(built, clock, () => null);
    if (events.some((e) => e.kind === "gate") && seeds.size >= spec.gateSeeds) break;
    const want = followCameraClearance(p, built.cameraObstacles, p.x - Math.sin(p.camYaw) * framing.boom, p.z - Math.cos(p.camYaw) * framing.boom, p.y + framing.lift);
    clearance = clearance < 0 ? want : clearance + (want - clearance) * (1 - Math.exp(-(want < clearance ? 14 : 8) * DT));
    const lens = computeFollowCameraPose({ x: p.x, y: p.y, z: p.z, camYaw: p.camYaw, baseBoom: framing.boom, baseLift: framing.lift, targetLift: 0.72, fov: framing.fov, clearance }).position;
    props.forEach((prop, i) => {
      const next = lensPropVisible(prop, lens, aspect, shown[i]!);
      if (next !== shown[i]) changes.push({ name: prop.name, at: clock, shown: next });
      shown[i] = next;
      if (Math.hypot(lens[0] - prop.x, lens[2] - prop.z) < prop.radius + 0.3 && lens[1] > prop.y && lens[1] < prop.y + prop.height + 0.3) { wouldBeInside += 1; if (next) inside += 1; }
    });
  }
  return { props, changes, inside, wouldBeInside };
}

describe("props the portrait lens passes through", () => {
  it("are never drawn around the lens on a phone, in any world, and do not flicker", () => {
    let passes = 0;
    for (const id of WORLD_IDS) {
      const { changes, inside, wouldBeInside } = run(id, PHONE, 40);
      passes += wouldBeInside;
      expect(inside, id).toBe(0);
      // A prop that goes stays away for a moment, and is not hidden again right after it came back.
      for (const [i, c] of changes.entries()) {
        const before = changes.slice(0, i).reverse().find((o) => o.name === c.name);
        if (before) expect(c.at - before.at, `${id} ${c.name} at ${c.at.toFixed(2)}`).toBeGreaterThan(0.33);
      }
    }
    // The run through w1 really has the lens inside a trunk or a cap.
    expect(passes).toBeGreaterThan(0);
  }, 120_000);

  it("are always drawn in landscape frames", () => {
    const { props, changes } = run("w1", 16 / 9, 35);
    expect(props.length).toBeGreaterThan(5);
    expect(changes).toEqual([]);
    for (const prop of props) expect(lensPropVisible(prop, [prop.x, prop.y + 1, prop.z], 1, false)).toBe(true);
  }, 60_000);
});
