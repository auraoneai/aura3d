import { CHIMES, DOORS, EXTRACTION, RESONANCE_KEY, distance, type SimInput, type SimState, type Vec2 } from "./contract";

/** Deterministic guided input, not an invincibility mode. It obeys every collision, noise and contact rule. */
export function autoplayInput(state: SimState): SimInput {
  const p = state.player;
  const to = (point: Vec2, interact?: Vec2, throwAt?: Vec2): SimInput => {
    const dx = point.x - p.x, dz = point.z - p.z, length = Math.hypot(dx, dz);
    return { moveX: length > 0.18 ? dx / length : 0, moveZ: length > 0.18 ? dz / length : 0, hurry: false, interact: Boolean(interact && distance(p, interact) < 1.85), throw: Boolean(throwAt && state.throwCooldown <= 0), aimX: throwAt?.x ?? state.lastAim.x, aimZ: throwAt?.z ?? state.lastAim.z };
  };
  const approachDoor = (id: "garden" | "gallery" | "chimes", toward: Vec2) => {
    const door = DOORS[id];
    if (state.doors[id].open) return to(toward);
    const sideX = door.axis === "z" ? door.x + (p.x > door.x ? 1.4 : -1.4) : door.x;
    const sideZ = door.axis === "x" ? door.z + (p.z > door.z ? 1.4 : -1.4) : door.z;
    return to({ x: sideX, z: sideZ }, door);
  };
  // Outbound-only legs: once both chimes sing, the return route runs through the hasKey branch below,
  // and these southbound gates must not keep firing astride their own thresholds.
  if (p.z > 9.3 && !state.chimes.every(Boolean) && !state.doors.garden.open) return approachDoor("garden", { x: 10, z: 8.8 });
  if (p.z > 9.3 && !state.chimes.every(Boolean)) return to({ x: 10, z: 8.8 });
  if (p.x > 0.8 && !state.chimes.every(Boolean)) return approachDoor("gallery", { x: 0.5, z: 5 });
  if (!state.chimes[0]) {
    if (p.z > 2.1) return to({ x: -4, z: 1.9 }, undefined, state.frame > 60 ? { x: -1, z: 8.6 } : undefined);
    if (p.z > 0.8 && !state.doors.chimes.open) return approachDoor("chimes", { x: -9, z: -1.5 });
    if (p.z > 0.8) return to({ x: -9, z: -1.5 });
    return to({ x: -12.8, z: -2.2 }, CHIMES[0]);
  }
  if (!state.chimes[1]) {
    if (p.z > -5.3) return to({ x: -11.8, z: -5.5 });
    // South-corner waypoint only while still in the west strip; the target sits east of the gate line so the route never turns back into it.
    if (p.x < -10.9 && p.z > -11.6) return to({ x: -10.2, z: -11.8 });
    return to({ x: -5.2, z: -9.2 }, CHIMES[1], { x: -4, z: -3.2 });
  }
  if (!state.hasKey) {
    if (p.x < 0.8) {
      // The target must clear the 1.8 gate by more than the arrival radius, or the pilot stalls on the threshold.
      if (p.z < 1.8) return to({ x: -4, z: 2.2 });
      return approachDoor("gallery", { x: 4.1, z: 5 });
    }
    if (p.z > 1.65) return to({ x: 10, z: 1.4 });
    return to({ x: 10, z: -9.4 }, RESONANCE_KEY, state.sentinels.find((g) => g.id === "vault")?.z && p.z < -4 ? { x: 10, z: -2.5 } : undefined);
  }
  if (p.z < 10.1) return to({ x: 10, z: 10.8 });
  return to(EXTRACTION, EXTRACTION);
}
