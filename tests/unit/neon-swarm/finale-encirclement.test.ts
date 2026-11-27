// Neon Swarm §6.1 signature in ordinary play: "burst cascade clearing an
// encirclement of 300+ drones". The final real-GPU run never fired it (alive
// peaked near 133 and autoplay died in wave 3-4). This replays the seeded
// ?autoplay=1 campaign headless with the route's own pure modules, mirroring
// the wave-active branch of main.ts stepSimulation (spawn, autopilot input,
// pulse, burst, pickup, swarm step, graze, contact damage, finale timer, wave
// clear), and checks the finale really holds 300+ drones at once before the
// held burst lands.
import { describe, expect, it } from "vitest";
import { createArenaLayout, playRect } from "../../../apps/showcase-neon-swarm/src/gameplay/arena";
import { riskPickupForWave, senseRiskPickup, type PickupKind } from "../../../apps/showcase-neon-swarm/src/gameplay/pickups";
import { DEFAULT_PLAYER_TUNING, PLAYER_RADIUS, applyContactDamage, createPlayerState, createPlayerUpgrades, stepPlayer } from "../../../apps/showcase-neon-swarm/src/gameplay/player";
import { FINALE_SURVIVAL_SECONDS, MAX_CAMPAIGN_WAVES, arenaInsetForWave, stateAfterWaveClear, upgradedPlayer } from "../../../apps/showcase-neon-swarm/src/gameplay/run";
import { DRONE_CONTACT_DAMAGE_PER_SECOND, ELITE_POOL_CAPACITY, GRUNT_POOL_CAPACITY, createSwarmSimulation } from "../../../apps/showcase-neon-swarm/src/gameplay/swarm";
import { spawnPointFor, waveSpawnSchedule, waveSpec, type SpawnEvent } from "../../../apps/showcase-neon-swarm/src/gameplay/waves";
import { FINALE_ENCIRCLEMENT_ALIVE, swarmAutopilot } from "../../../apps/showcase-neon-swarm/src/gameplay/autopilot";

/** main.ts constants (SEED_DEFAULT, BURST_RADIUS, BURST_DAMAGE, PULSE_BASE_DAMAGE, PICKUP_BURST_BONUS). */
const SEED_DEFAULT = 20260821;
const BURST_RADIUS = 9.4;
const BURST_DAMAGE = 6;
const PULSE_DAMAGE = 2;
const PICKUP_BURST_BONUS = 0.25;

interface BurstRecord { readonly wave: number; readonly aliveBefore: number; readonly kills: number }

function runCampaign(seed: number) {
  const arena = createArenaLayout();
  const swarm = createSwarmSimulation();
  const player = createPlayerState(6);
  player.x = 0;
  player.z = 3;
  const upgrades = createPlayerUpgrades();
  let wave = 1;
  let inset = 0;
  let schedule: readonly SpawnEvent[] = [];
  let spawned = 0;
  let elapsed = 0;
  let finaleRemaining = 0;
  let burstCharge = 0.35;
  let grazeAccumulator = 0;
  let pickupActive = true;
  let pickup = riskPickupForWave(1);
  let state: "wave-active" | "intermission" | "complete" | "dead" = "wave-active";
  const peaks: number[] = [];
  const bursts: BurstRecord[] = [];
  let gruntPeak = 0;
  let elitePeak = 0;
  const rect = () => {
    const b = playRect(arena.bounds);
    return { minX: b.minX + inset, maxX: b.maxX - inset, minZ: b.minZ + inset, maxZ: b.maxZ - inset };
  };
  const spawn = (evt: SpawnEvent) => {
    const p = spawnPointFor(evt, player, rect());
    swarm.spawn({ x: p.x, z: p.z, archetype: evt.archetype, speedMultiplier: waveSpec(wave).speedMultiplier });
  };
  const charge = (hits: number, kills: number) => {
    burstCharge = Math.min(1, burstCharge + hits * 0.04);
    burstCharge = Math.min(1, burstCharge + kills * 0.14);
  };
  const begin = (w: number) => {
    wave = w;
    inset = arenaInsetForWave(w);
    finaleRemaining = w >= MAX_CAMPAIGN_WAVES ? FINALE_SURVIVAL_SECONDS : 0;
    schedule = waveSpawnSchedule(waveSpec(w), seed);
    spawned = 0;
    elapsed = 0;
    swarm.reset();
    pickup = riskPickupForWave(w);
    pickupActive = true;
    state = "wave-active";
    // spawnImmediateWaveFront(min(12, n)): first 10 non-ring events on a close ring, rest on schedule points.
    let ringSlot = 0;
    while (spawned < schedule.length && spawned < Math.min(12, schedule.length)) {
      const evt = schedule[spawned]!;
      if (ringSlot < 10 && !evt.ring) {
        const angle = (ringSlot / 10) * Math.PI * 2 + 0.28;
        const x = Math.max(-18, Math.min(18, player.x + Math.cos(angle) * (5.4 + (ringSlot % 3) * 1.35)));
        const z = Math.max(-11, Math.min(11, player.z - 0.8 + Math.sin(angle) * (4.6 + ((ringSlot + 1) % 3) * 1.15)));
        swarm.spawn({ x, z, archetype: evt.archetype, speedMultiplier: waveSpec(w).speedMultiplier });
        ringSlot += 1;
      } else {
        spawn(evt);
      }
      spawned += 1;
    }
  };
  begin(1);
  const dt = 1 / 60;
  for (let f = 0; f < 60 * 400 && state !== "dead" && state !== "complete"; f += 1) {
    if (state === "intermission") {
      // Autoplay takes the door at once, cycling fire-rate / dash / shield (main.ts).
      const kinds: readonly PickupKind[] = ["fire-rate", "dash-cooldown", "shield"];
      Object.assign(upgrades, upgradedPlayer(upgrades, kinds[(wave - 1) % kinds.length]!));
      player.hp = Math.min(player.maxHp, player.hp + 1);
      begin(Math.min(MAX_CAMPAIGN_WAVES, wave + 1));
      continue;
    }
    elapsed += dt;
    while (spawned < schedule.length && schedule[spawned]!.atSeconds <= elapsed) {
      spawn(schedule[spawned]!);
      spawned += 1;
    }
    const drones: { x: number; z: number }[] = [];
    swarm.forEachAlive((d) => drones.push({ x: d.x, z: d.z }));
    const bot = swarmAutopilot({
      playerX: player.x,
      playerZ: player.z,
      hp: player.hp,
      dashReady: player.dashCooldownRemaining <= 0 && player.dashRemaining <= 0,
      bounds: rect(),
      drones,
      burstCharge,
      burstRadius: BURST_RADIUS,
      finale: wave >= MAX_CAMPAIGN_WAVES,
      pendingSpawns: schedule.length - spawned
    });
    const actions = stepPlayer(player, DEFAULT_PLAYER_TUNING, upgrades, { moveX: bot.moveX, moveZ: bot.moveZ, aimX: bot.aimX, aimZ: bot.aimZ, dashPressed: bot.dash, firePressed: true }, dt, rect());
    if (actions.fired) {
      const r = swarm.firePulse({ x: player.x, z: player.z }, player.aimX, player.aimZ, PULSE_DAMAGE);
      charge(r.hits, r.kills);
    }
    if (bot.burst && burstCharge >= 1) {
      const aliveBefore = swarm.aliveCount();
      burstCharge = 0;
      const r = swarm.radialBurst({ x: player.x, z: player.z }, BURST_RADIUS, BURST_DAMAGE);
      charge(r.hits, r.kills);
      bursts.push({ wave, aliveBefore, kills: r.kills });
    }
    if (pickupActive && senseRiskPickup({ x: player.x, z: player.z }, pickup, 1.35)) {
      pickupActive = false;
      burstCharge = Math.min(1, burstCharge + PICKUP_BURST_BONUS);
    }
    swarm.step(dt, { x: player.x, z: player.z }, arena.obstacles, undefined, inset);
    const grazeCount = swarm.countWithin({ x: player.x, z: player.z }, PLAYER_RADIUS, PLAYER_RADIUS + 1.05);
    if (grazeCount > 0) {
      grazeAccumulator += grazeCount * dt * 4.5;
      if (grazeAccumulator >= 1) {
        const gained = Math.floor(grazeAccumulator);
        grazeAccumulator -= gained;
        burstCharge = Math.min(1, burstCharge + gained * 0.04);
      }
    }
    if (swarm.contactOverlap({ x: player.x, z: player.z, radius: PLAYER_RADIUS })) {
      applyContactDamage(player, upgrades, DRONE_CONTACT_DAMAGE_PER_SECOND, dt);
      if (player.hp <= 0) {
        state = "dead";
        break;
      }
    }
    peaks[wave - 1] = Math.max(peaks[wave - 1] ?? 0, swarm.aliveCount());
    gruntPeak = Math.max(gruntPeak, swarm.aliveGruntCount());
    elitePeak = Math.max(elitePeak, swarm.aliveEliteCount());
    if (wave >= MAX_CAMPAIGN_WAVES) {
      finaleRemaining = Math.max(0, finaleRemaining - dt);
      if (finaleRemaining <= 0) {
        state = "complete";
        break;
      }
    }
    if (spawned >= schedule.length && swarm.aliveCount() === 0) {
      state = stateAfterWaveClear(wave) === "complete" ? "complete" : "intermission";
    }
  }
  return { state, wave, peaks, bursts, hp: player.hp, gruntPeak, elitePeak };
}

describe("neon-swarm finale: a real 300+ encirclement in ordinary autoplay", () => {
  it("the seeded autoplay run reaches the finale, holds 300+ alive at once, then a burst fires into it", () => {
    const run = runCampaign(SEED_DEFAULT);
    console.info(`[neon-swarm] seed ${SEED_DEFAULT}: ${run.state} at wave ${run.wave}, hp ${run.hp}, per-wave peak alive ${run.peaks.join("/")}, finale bursts ${run.bursts.filter((b) => b.wave === 5).map((b) => `${b.aliveBefore}->-${b.kills}`).join(", ")}`);
    expect(run.wave).toBe(MAX_CAMPAIGN_WAVES);
    expect(run.state).toBe("complete");
    expect(run.peaks[MAX_CAMPAIGN_WAVES - 1]).toBeGreaterThanOrEqual(FINALE_ENCIRCLEMENT_ALIVE);
    const finaleBurst = run.bursts.find((b) => b.wave === MAX_CAMPAIGN_WAVES);
    expect(finaleBurst).toBeDefined();
    // The predicate the evidence tool checks: a burst lands while 300+ are alive.
    expect(finaleBurst!.aliveBefore).toBeGreaterThanOrEqual(FINALE_ENCIRCLEMENT_ALIVE);
    // Cascade: the burst clears a large share of the ring.
    expect(finaleBurst!.kills).toBeGreaterThanOrEqual(100);
  });

  it("holds across the next autoplay restarts (seed + 1, + 2) and stays inside the instanced pools", () => {
    for (const seed of [SEED_DEFAULT + 1, SEED_DEFAULT + 2]) {
      const run = runCampaign(seed);
      expect(run.state).toBe("complete");
      expect(run.peaks[MAX_CAMPAIGN_WAVES - 1]).toBeGreaterThanOrEqual(FINALE_ENCIRCLEMENT_ALIVE);
      expect(run.bursts.some((b) => b.wave === MAX_CAMPAIGN_WAVES && b.aliveBefore >= FINALE_ENCIRCLEMENT_ALIVE)).toBe(true);
      // G8: the measured peak fits the pools, so no drone is simulated but not drawn.
      expect(run.gruntPeak).toBeLessThanOrEqual(GRUNT_POOL_CAPACITY);
      expect(run.elitePeak).toBeLessThanOrEqual(ELITE_POOL_CAPACITY);
    }
  });

  it("finale ring slots are seeded and surround the player (every quadrant), inside the play rectangle", () => {
    const schedule = waveSpawnSchedule(waveSpec(MAX_CAMPAIGN_WAVES), SEED_DEFAULT);
    expect(schedule.every((e) => e.ring)).toBe(true);
    expect(schedule.at(-1)!.atSeconds).toBeLessThanOrEqual(2);
    const rect = { minX: -19.1, maxX: 19.1, minZ: -10.1, maxZ: 10.1 };
    const quadrants = new Set<number>();
    for (const e of schedule.slice(0, 40)) {
      const p = spawnPointFor(e, { x: 0, z: 0 }, rect);
      expect(p.x).toBeGreaterThanOrEqual(rect.minX);
      expect(p.x).toBeLessThanOrEqual(rect.maxX);
      expect(p.z).toBeGreaterThanOrEqual(rect.minZ);
      expect(p.z).toBeLessThanOrEqual(rect.maxZ);
      quadrants.add((p.x >= 0 ? 1 : 0) + (p.z >= 0 ? 2 : 0));
    }
    expect(quadrants.size).toBe(4);
    expect(waveSpawnSchedule(waveSpec(4), SEED_DEFAULT).some((e) => e.ring)).toBe(false);
  });
});
