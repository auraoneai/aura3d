/**
 * Neon Swarm computer player for `?autoplay=1` and the headless campaign test.
 *
 * Pure module (no DOM, no engine). It only produces the same input frame a
 * player's keys produce (move, aim, dash, fire, burst), so autoplay plays the
 * real rules. Tactics:
 * - Move: sample 16 headings and take the one whose short look-ahead is
 *   furthest from the swarm and the walls (kite through gaps).
 * - Dash: when a drone is about to touch and the dash is ready, dash along
 *   the best heading (the dash carries i-frames).
 * - Fire: always, at the nearest drone.
 * - Burst: in waves 1-4, spend it on a crowd inside the burst radius or as a
 *   save when the player is hemmed in at low hp. In the finale, hold it until
 *   the encirclement has formed (300+ drones alive and the ring has closed
 *   inside the burst radius), then cash it in; a low-hp save still fires.
 */

export interface AutopilotDrone {
  readonly x: number;
  readonly z: number;
}

export interface AutopilotView {
  readonly playerX: number;
  readonly playerZ: number;
  readonly hp: number;
  readonly dashReady: boolean;
  readonly bounds: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number };
  readonly drones: readonly AutopilotDrone[];
  readonly burstCharge: number;
  readonly burstRadius: number;
  readonly finale: boolean;
  /** Drones still to spawn this wave. */
  readonly pendingSpawns: number;
}

export interface AutopilotFrame {
  readonly moveX: number;
  readonly moveZ: number;
  readonly aimX: number;
  readonly aimZ: number;
  readonly dash: boolean;
  readonly fire: boolean;
  readonly burst: boolean;
}

/** Alive count at which the finale encirclement counts as formed. */
export const FINALE_ENCIRCLEMENT_ALIVE = 300;
/** Share of the finale swarm that must be inside the burst radius before the held burst lands. */
const FINALE_CLOSE_SHARE = 0.45;
const HEADINGS = 16;
const ENGAGE_RANGE = 2.8;

export function swarmAutopilot(view: AutopilotView): AutopilotFrame {
  const { playerX: px, playerZ: pz, bounds, drones } = view;
  let nearestSq = Infinity;
  let aimX = 0;
  let aimZ = -1;
  let inBurst = 0;
  let close = 0;
  const burstSq = view.burstRadius * view.burstRadius;
  for (const d of drones) {
    const dx = d.x - px;
    const dz = d.z - pz;
    const d2 = dx * dx + dz * dz;
    if (d2 < nearestSq && d2 > 1e-4) {
      nearestSq = d2;
      aimX = dx;
      aimZ = dz;
    }
    if (d2 <= burstSq) inBurst += 1;
    if (d2 <= 9) close += 1;
  }
  const aimLen = Math.hypot(aimX, aimZ) || 1;

  let bestScore = -Infinity;
  let bestX = 0;
  let bestZ = 0;
  for (let i = 0; i < HEADINGS; i += 1) {
    const angle = (i / HEADINGS) * Math.PI * 2;
    const hx = Math.cos(angle);
    const hz = Math.sin(angle);
    let score = 0;
    for (const step of [1.1, 2.4]) {
      const qx = px + hx * step;
      const qz = pz + hz * step;
      for (const d of drones) {
        const dx = d.x - qx;
        const dz = d.z - qz;
        const d2 = dx * dx + dz * dz;
        if (d2 < 64) score -= 1 / (d2 + 0.35);
      }
      // Walls are as bad as a drone pack: keep two metres of room.
      const wall = Math.min(qx - bounds.minX, bounds.maxX - qx, qz - bounds.minZ, bounds.maxZ - qz);
      if (wall < 2.5) score -= (2.5 - Math.max(0, wall)) * 2.2;
      // Engage: the pulse only reaches 3.6 m, so hold the nearest drone near 2.8 m.
      if (Number.isFinite(nearestSq)) {
        const tx = px + aimX - qx;
        const tz = pz + aimZ - qz;
        score -= Math.abs(Math.hypot(tx, tz) - ENGAGE_RANGE) * 0.35;
      }
      // Mild pull to the centre so the bot never parks in a corner.
      score -= (Math.abs(qx) / (bounds.maxX - bounds.minX) + Math.abs(qz) / (bounds.maxZ - bounds.minZ)) * 0.25;
    }
    if (score > bestScore) {
      bestScore = score;
      bestX = hx;
      bestZ = hz;
    }
  }

  const nearest = Math.sqrt(nearestSq);
  const dash = view.dashReady && nearest < 1.35;
  let burst = false;
  if (view.burstCharge >= 1) {
    const save = view.hp <= 2 && close >= 3;
    if (view.finale) {
      const formed = drones.length >= FINALE_ENCIRCLEMENT_ALIVE && view.pendingSpawns === 0;
      burst = save || (formed && inBurst >= drones.length * FINALE_CLOSE_SHARE);
    } else {
      burst = save || inBurst >= 14 || close >= 6;
    }
  }
  return { moveX: bestX, moveZ: bestZ, aimX: aimX / aimLen, aimZ: aimZ / aimLen, dash, fire: true, burst };
}
