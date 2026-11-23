/**
 * Deterministic 4-Act Autopilot for Ramayan (`?autoplay=1` and QA verification).
 * Drives the exact same GameInput contract as keyboard/mouse/touch through:
 *   Act 1 (Sunlit Valley) -> Act 2 (Shadow Wood Boss) -> Act 3 (Sunset Crag) -> Act 4 (Sky-Flight) -> Victory.
 * Uses obstacle-aware steering so the bot smoothly skirts solid tree trunks, shrines, boulders, and huts.
 */
import { readAutoplayFlag } from "@aura3d/engine/game";
import { CRAG_LANDMARKS, FOREST_LANDMARKS, VALLEY_LANDMARKS, getStaticObstacles } from "./terrain";
import { IDLE_INPUT, type ArrowKind, type EmberbowSim, type GameInput } from "./sim";

export const AUTOPLAY_RESULTS_SECONDS = 3.5;

export function autoplayRequested(search: string = typeof location !== "undefined" ? location.search : ""): boolean {
  return readAutoplayFlag(search);
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export class EmberbowAutopilot {
  private drawFrames = 0;
  private pulseTick = 0;

  reset(): void {
    this.drawFrames = 0;
    this.pulseTick = 0;
  }

  next(sim: EmberbowSim): GameInput {
    this.pulseTick++;
    if (sim.phase === "title") {
      return { ...IDLE_INPUT, start: true };
    }
    if (sim.phase === "victory" || sim.phase === "defeat") {
      return IDLE_INPUT;
    }

    const p = sim.player;
    if (sim.act === "flight") {
      return this.nextFlight(sim);
    }

    // Ground acts: valley, forest, crag
    let targetX = p.x;
    let targetZ = p.z + 10;
    let wantAct = false;
    let wantAttack = false;
    let wantSelect: ArrowKind | null = null;
    const aimYOffset = 1.4;
    let targetY = p.y + 1.4;
    let wantDodge = false;

    if (sim.act === "valley") {
      const homeShrine = sim.shrines[0];
      const nextCamp = sim.camps.find((c) => !c.lit);
      if (!sim.spokeToSage && sim.camps.every((c) => !c.lit)) {
        targetX = VALLEY_LANDMARKS.sage[0];
        targetZ = VALLEY_LANDMARKS.sage[2];
        if (Math.hypot(targetX - p.x, targetZ - p.z) < 4.3) wantAct = this.pulseTick % 12 === 0;
      } else if (homeShrine && !homeShrine.discovered) {
        targetX = homeShrine.x;
        targetZ = homeShrine.z;
        if (Math.hypot(targetX - p.x, targetZ - p.z) < 3.9) wantAct = this.pulseTick % 12 === 0;
      } else if (nextCamp) {
        const campEnemy = sim.enemies
          .filter((e) => e.campId === nextCamp.id && e.state !== "dead")
          .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
        if (campEnemy) {
          targetX = campEnemy.x;
          targetZ = campEnemy.z;
          targetY = campEnemy.y + 1.45;
          wantAttack = Math.hypot(campEnemy.x - p.x, campEnemy.z - p.z) < 26;
          if (sim.player.unlockedArrows.includes("fire") && p.spirit >= 28 && this.pulseTick % 90 < 40) {
            wantSelect = "fire";
          } else {
            wantSelect = "plain";
          }
        } else {
          targetX = nextCamp.x;
          targetZ = nextCamp.z;
          if (Math.hypot(targetX - p.x, targetZ - p.z) < 4.8) wantAct = this.pulseTick % 10 === 0;
        }
      } else if (!sim.thornGateOpen) {
        targetX = VALLEY_LANDMARKS.thornGate[0];
        targetZ = VALLEY_LANDMARKS.thornGate[2] - 4.5;
        targetY = p.y + 2.0;
        wantSelect = "fire";
        if (Math.hypot(targetX - p.x, targetZ - p.z) < 16) {
          if (Math.hypot(VALLEY_LANDMARKS.thornGate[0] - p.x, VALLEY_LANDMARKS.thornGate[2] - p.z) < 5.6) {
            wantAct = this.pulseTick % 10 === 0;
          } else {
            wantAttack = true;
          }
        }
      } else {
        targetX = VALLEY_LANDMARKS.thornGate[0];
        targetZ = VALLEY_LANDMARKS.thornGate[2] + 1.5;
      }
    } else if (sim.act === "forest") {
      const aliveGuard = sim.enemies
        .filter((e) => e.state !== "dead")
        .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
      if (aliveGuard && p.z < 4) {
        targetX = aliveGuard.x;
        targetZ = aliveGuard.z;
        targetY = aliveGuard.y + 1.45;
        wantAttack = Math.hypot(aliveGuard.x - p.x, aliveGuard.z - p.z) < 25;
        wantSelect = p.unlockedArrows.includes("fire") && p.spirit >= 30 ? "fire" : "plain";
      } else if (sim.boss.active && sim.boss.phase !== "dead") {
        targetX = sim.boss.x;
        targetZ = sim.boss.z;
        targetY = sim.boss.y + 2.75;
        const bossDist = Math.hypot(sim.boss.x - p.x, sim.boss.z - p.z);
        if (sim.boss.phase === "windup" && bossDist < 7.5 && p.dodgeCooldown <= 0) {
          wantDodge = true;
        }
        wantAttack = sim.boss.phase !== "dormant" && bossDist < 28;
        wantSelect = p.unlockedArrows.includes("fire") && p.spirit >= 32 ? "fire" : "plain";
      } else {
        targetX = FOREST_LANDMARKS.cragPortal[0];
        targetZ = FOREST_LANDMARKS.cragPortal[2];
      }
    } else if (sim.act === "crag") {
      targetX = CRAG_LANDMARKS.eagleNest[0];
      targetZ = CRAG_LANDMARKS.eagleNest[2];
      if (Math.hypot(targetX - p.x, targetZ - p.z) < 6.6) {
        wantAct = this.pulseTick % 8 === 0;
      }
    }

    const dx = targetX - p.x;
    const dz = targetZ - p.z;
    const dist = Math.hypot(dx, dz);
    const desiredYaw = dist > 0.2 ? Math.atan2(dx, dz) : p.yaw;
    const yawErr = wrapAngle(desiredYaw - p.yaw);
    const lookYawDelta = Math.max(-0.14, Math.min(0.14, yawErr * 0.35));

    const dy = targetY - (p.y + aimYOffset);
    const desiredPitch = wantAttack ? Math.max(-0.42, Math.min(0.42, -Math.atan2(dy, Math.max(1, dist)))) : 0.04;
    const lookPitchDelta = Math.max(-0.08, Math.min(0.08, (desiredPitch - p.pitch) * 0.3));

    // Decide movement & bow/melee rhythm
    let moveX = 0;
    let moveZ = 0;
    let sprint = false;
    let fireHeld = false;
    let strike = false;

    if (wantDodge) {
      moveX = this.pulseTick % 2 === 0 ? 1 : -1;
      moveZ = -0.3;
    } else if (wantAttack) {
      if (dist < 3.1 && sim.act !== "forest") {
        strike = this.pulseTick % 18 === 0;
      } else {
        if (dist > 14) moveZ = 1;
        else if (dist < 6.5) moveZ = -0.7;
        moveX = Math.sin(this.pulseTick * 0.04) * 0.7;
        if (Math.abs(yawErr) < 0.35) {
          this.drawFrames++;
          if (this.drawFrames < 28) {
            fireHeld = true;
          } else {
            fireHeld = false;
            this.drawFrames = 0;
          }
        }
      }
    } else {
      this.drawFrames = 0;
      if (dist > 2.2) {
        moveZ = 1;
        sprint = dist > 6;
        // Soft obstacle repulsion so autopilot steers cleanly around solid trees, huts & shrines
        const obstacles = getStaticObstacles(sim.act, sim.thornGateOpen, sim.boss.phase === "dead");
        const sinY = Math.sin(p.yaw);
        const cosY = Math.cos(p.yaw);
        const rightX = -cosY;
        const rightZ = sinY;
        for (const o of obstacles) {
          // Ignore the destination landmark itself
          if (Math.hypot(o.x - targetX, o.z - targetZ) < o.radius + 1.4) continue;
          const ox = o.x - p.x;
          const oz = o.z - p.z;
          const fwd = ox * sinY + oz * cosY;
          const lat = ox * rightX + oz * rightZ;
          if (fwd > 0 && fwd < o.radius + 3.0 && Math.abs(lat) < o.radius + 1.1) {
            moveX += lat >= 0 ? -0.9 : 0.9;
          }
        }
        moveX = Math.max(-1, Math.min(1, moveX));
      }
    }

    const wantJump = sim.act === "valley" && p.x < -20 && p.x > -31 && p.z > -4 && p.z < 12 && this.pulseTick % 48 === 0;

    return {
      ...IDLE_INPUT,
      moveX,
      moveZ,
      lookYawDelta,
      lookPitchDelta,
      sprint,
      jump: wantJump,
      roll: wantDodge,
      strike,
      act: wantAct,
      aim: wantAttack && fireHeld,
      fireHeld,
      selectArrow: wantSelect
    };
  }

  private nextFlight(sim: EmberbowSim): GameInput {
    const p = sim.player;

    // 1. If Sky Assault is ready & a camp is within reach ahead, trigger Q!
    const nearCamp = sim.camps.find((c) => !c.cleared && c.z > p.flightZ - 25 && c.z < p.flightZ + 125);
    const triggerAssault = p.flightSpirit >= 100 && Boolean(nearCamp);

    // 2. Steer toward Way Home if active, else nearest upcoming uncollected ring, else nearest upcoming camp
    let goalX = 0;
    let goalY = 17.5;
    if (sim.flightWayHomeActive) {
      goalX = 0;
      goalY = 18;
    } else {
      const nextRing = sim.rings.find((r) => !r.collected && r.z > p.flightZ - 5 && r.z < p.flightZ + 110);
      if (nextRing && p.flightSpirit < 100) {
        goalX = nextRing.x;
        goalY = nextRing.y;
      } else if (nearCamp) {
        goalX = Math.max(-22, Math.min(22, nearCamp.x * 0.55));
        goalY = nearCamp.y + 5.5;
      }
    }

    // In right-handed +Z flight, screen-RIGHT (`moveX = +1`) moves toward -X!
    const dx = goalX - p.flightX;
    const moveX = Math.max(-1, Math.min(1, -dx * 0.14));
    const dy = goalY - p.flightY;
    const flap = dy > 1.2 && this.pulseTick % 20 === 0;
    const dive = dy < -2.6;

    // 3. Aim & shoot at nearest living canyon foe ahead
    const foe = sim.enemies
      .filter((e) => e.state !== "dead" && e.z > p.flightZ + 6 && e.z < p.flightZ + 125)
      .sort((a, b) => a.z - b.z)[0];

    let lookYawDelta = -p.yaw * 0.15;
    let lookPitchDelta = (0.04 - p.pitch) * 0.15;
    let fireHeld = false;
    if (foe) {
      const fdx = foe.x - p.flightX;
      const fdz = foe.z - p.flightZ;
      const fdy = foe.y + 1.8 - (p.flightY - 2.6);
      const targetYaw = Math.max(-0.75, Math.min(0.75, Math.atan2(fdx, fdz)));
      const targetPitch = Math.max(-0.45, Math.min(0.55, -Math.atan2(fdy, Math.hypot(fdx, fdz))));
      lookYawDelta = Math.max(-0.12, Math.min(0.12, (targetYaw - p.yaw) * 0.35));
      lookPitchDelta = Math.max(-0.1, Math.min(0.1, (targetPitch - p.pitch) * 0.35));
      this.drawFrames++;
      if (this.drawFrames < 18) fireHeld = true;
      else {
        fireHeld = false;
        this.drawFrames = 0;
      }
    } else {
      this.drawFrames = 0;
    }

    const boost = !foe && p.flightBoostCooldown <= 0 && this.pulseTick % 90 === 0;

    return {
      ...IDLE_INPUT,
      moveX,
      moveZ: dive ? -1 : 1,
      lookYawDelta,
      lookPitchDelta,
      jump: flap,
      roll: boost,
      strike: triggerAssault,
      fireHeld,
      selectArrow: p.unlockedArrows.includes("fire") && p.spirit >= 30 && Boolean(foe) ? "fire" : "plain"
    };
  }
}
