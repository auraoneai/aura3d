import { EMPTY_INPUT, chamberAt, distance } from "./contract";
import type { GameState, Input, Vec2 } from "./contract";

const idle = (): Input => ({ ...EMPTY_INPUT, autoplay: true });
function moveToward(state: GameState, target: Vec2, tool: Input["tool"], precision = 0.28): Input {
  const d = distance(state.player, target);
  if (d < precision) return idle();
  return { ...idle(), tool, moveX: (target.x - state.player.x) / d, moveY: (target.z - state.player.z) / d };
}
function matchPosition(target: Vec2, reference: Vec2): boolean {
  return Math.abs(target.x - reference.x) < 0.001 && Math.abs(target.z - reference.z) < 0.001;
}
/** Authored, fixture-relative approach geometry. Actual locomotion and actions still go through stepGame. */
function approach(state: GameState, target: Vec2, tool: Input["tool"], needsAction = true): Input {
  if (distance(state.player, target) < 2.26) return { ...idle(), tool, interact: needsAction };
  const chamber = chamberAt(target.x);
  const pump = state.pumps.find((item) => matchPosition(item.position, target));
  const bed = state.beds.find((item) => matchPosition(item.position, target));
  const room = state.chambers[chamber];
  let stand = target;
  if (pump) stand = { x: target.x + (pump.chamber === 0 ? 1.5 : 0), z: target.z + 1.35 };
  else if (bed) stand = { x: target.x, z: target.z < 0 ? 1.6 : 1.9 };
  else if (room && matchPosition(room.valve, target)) stand = { x: target.x, z: target.z - 1.95 };
  else if (room && matchPosition(room.canister, target)) stand = { x: target.x, z: target.z - 1.9 };
  if (distance(state.player, stand) < 0.3) return { ...idle(), tool, interact: needsAction };
  // Walk around solid racks in the central aisle, then approach their working side.
  if (Math.abs(stand.x - state.player.x) > 0.4) {
    if (Math.abs(state.player.z - 2.75) > 0.25) return moveToward(state, { x: state.player.x, z: 2.75 }, tool, 0.2);
    return moveToward(state, { x: stand.x, z: 2.75 }, tool, 0.2);
  }
  return moveToward(state, stand, tool, 0.2);
}
/** A competent diver, not a separate simulation or a teleporting target chaser. */
export function botInput(state: GameState, previous?: Input): Input {
  const c = chamberAt(state.player.x), room = state.chambers[c];
  if (!room) return idle();
  const pump = state.pumps[c];
  const danger = state.fauna.some((creature) => creature.chamber === c && creature.species === "thorn-eel" && creature.state === "investigate");
  if (c < state.unlocked) {
    const barrier = c === 0 ? -4 : 4;
    if (Math.abs(state.player.z) > 2.8) return moveToward(state, { x: barrier + (state.player.x < barrier ? -0.85 : 0.85), z: 2.4 }, "repair");
    if (state.player.x < barrier + 0.85) return moveToward(state, { x: barrier + 1.05, z: 2.4 }, "repair");
  }
  if (pump?.online && danger && room.quietFor <= 0 && room.quietCooldown <= 0 && distance(state.player, pump.position) < 3.8) return approach(state, pump.position, "quiet");
  const bed = state.beds.find((candidate) => candidate.chamber === c && !candidate.planted)
    ?? state.beds.find((candidate) => candidate.chamber === c && candidate.growth < 0.94);
  const rooted = state.beds.filter((candidate) => candidate.chamber === c && candidate.planted).length;
  if (rooted < 2 && bed) return approach(state, bed.position, "cutting");
  if (!pump?.online && pump) return approach(state, pump.position, "repair");
  const chamberReady = state.beds.filter((candidate) => candidate.chamber === c && candidate.growth >= 0.92).length >= 2;
  if (room.status !== "restored" && (!chamberReady || (state.allocation[c] ?? 0) < 45) && (state.allocation[c] ?? 0) < 45 && !((state.noise[c] ?? 0) > 30 || danger)) return approach(state, room.valve, "flow");
  if (!room.canisterUsed && state.oxygen < 57) return approach(state, room.canister, "repair");
  if (bed) return approach(state, bed.position, "cutting", false);
  return previous ? { ...idle(), moveX: previous.moveX * 0.1, moveY: previous.moveY * 0.1 } : idle();
}
