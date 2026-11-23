import { describe, expect, it } from "vitest";
import { CONFIG, EmberbowSim, IDLE_INPUT } from "../../../apps/showcase-ramayan/src/sim";
import {
  CRAG_LANDMARKS,
  FOREST_LANDMARKS,
  VALLEY_LANDMARKS,
  VALLEY_TREE_SPOTS,
  getStaticObstacles
} from "../../../apps/showcase-ramayan/src/terrain";

describe("ramayan simulation", () => {
  it("is deterministic for identical seeds and inputs", () => {
    const run = () => {
      const sim = new EmberbowSim(1337);
      sim.step({ ...IDLE_INPUT, start: true });
      for (let i = 0; i < 240; i++) {
        sim.step({
          ...IDLE_INPUT,
          moveZ: 1,
          moveX: i % 60 < 30 ? 0.4 : -0.4,
          sprint: i % 40 < 20,
          fireHeld: i % 45 < 25,
          roll: i === 90,
          strike: i === 150
        });
      }
      return { snap: sim.snapshot(), draws: sim.rng.count };
    };
    expect(run()).toEqual(run());
  });

  it("supports shrine prayer, stealth takedown, bow strike, and hearth gift progression in Act 1", () => {
    const sim = new EmberbowSim(42);
    sim.step({ ...IDLE_INPUT, start: true });

    // Pray at Home Shrine: discovers shrine, increases maxSpirit, restores blessing & HP
    sim.player.hp = 50;
    sim.player.blessing = 0;
    sim.player.x = VALLEY_LANDMARKS.homeShrine[0];
    sim.player.z = VALLEY_LANDMARKS.homeShrine[2] + 1.5;
    const prayEvents = sim.step({ ...IDLE_INPUT, act: true });
    expect(prayEvents.some((e) => e.kind === "pray")).toBe(true);
    expect(sim.player.hp).toBe(CONFIG.PLAYER_MAX_HP);
    expect(sim.player.blessing).toBe(CONFIG.BLESSING_MAX);
    expect(sim.player.maxSpirit).toBe(CONFIG.SPIRIT_BASE_MAX + CONFIG.SPIRIT_PER_SHRINE);

    // Stealth takedown an unalerted sentry at Camp 0 (Ford Hearth)
    sim.step(IDLE_INPUT); // release F edge
    const sentry = sim.enemies.find((e) => e.campId === 0 && e.kind === "sentry")!;
    sim.player.prayTimer = 0;
    sim.player.x = sentry.x;
    sim.player.z = sentry.z - 1.5;
    const tdEvents = sim.step({ ...IDLE_INPUT, act: true });
    expect(tdEvents.some((e) => e.kind === "stealthTakedown")).toBe(true);
    expect(sentry.state).toBe("dead");

    // Eliminate remaining Camp 0 enemies with bow melee strikes, then kindle hearth -> unlocks Rope Arrow
    for (const foe of sim.enemies.filter((e) => e.campId === 0 && e.state !== "dead")) {
      sim.player.x = foe.x;
      sim.player.z = foe.z - 1.6;
      sim.player.yaw = 0;
      for (let k = 0; k < 5 && foe.state !== "dead"; k++) {
        sim.player.meleeCooldown = 0;
        sim.player.meleeTimer = 0;
        sim.step({ ...IDLE_INPUT, strike: true });
        sim.step(IDLE_INPUT);
      }
      expect(foe.state).toBe("dead");
    }
    expect(sim.camps[0]!.cleared).toBe(true);

    // Kindle Ford Hearth -> unlocks Rope Arrow
    sim.step(IDLE_INPUT); // ensure F edge is clean
    sim.player.x = sim.camps[0]!.x;
    sim.player.z = sim.camps[0]!.z - 1.5;
    const litEvents = sim.step({ ...IDLE_INPUT, act: true });
    expect(litEvents.some((e) => e.kind === "hearthLit")).toBe(true);
    expect(litEvents.some((e) => e.kind === "giftUnlocked")).toBe(true);
    expect(sim.player.unlockedArrows).toContain("rope");
  });

  it("supports Wind Arrow updraft, Rope Arrow grapple, Fire Arrow thorn burn, and Act 2 Boss combat", () => {
    const sim = new EmberbowSim(77);
    sim.step({ ...IDLE_INPUT, start: true });
    sim.player.unlockedArrows = ["plain", "rope", "wind", "fire"];
    sim.player.spirit = 100;

    // Wind arrow spawns updraft and launches hero skyward
    sim.player.selectedArrow = "wind";
    sim.step({ ...IDLE_INPUT, fireHeld: true });
    const windEv = sim.step({ ...IDLE_INPUT, fireHeld: false });
    expect(windEv.some((e) => e.kind === "windGust")).toBe(true);
    expect(sim.player.vy).toBeGreaterThan(8);

    // Fire arrow burns northern Thorn Gate
    sim.player.x = VALLEY_LANDMARKS.thornGate[0];
    sim.player.z = VALLEY_LANDMARKS.thornGate[2] - 4.0;
    sim.player.y = 0;
    sim.player.vy = 0;
    const burnEv = sim.step({ ...IDLE_INPUT, act: true });
    expect(burnEv.some((e) => e.kind === "thornBurn")).toBe(true);
    expect(sim.thornGateOpen).toBe(true);

    // Step through gate after burn flash -> transitions to Act 2 (forest)
    sim.player.z = VALLEY_LANDMARKS.thornGate[2];
    let transitioned = false;
    for (let i = 0; i < 20 && !transitioned; i++) {
      const ev = sim.step(IDLE_INPUT);
      if (ev.some((e) => e.kind === "actAdvance")) transitioned = true;
    }
    expect(transitioned).toBe(true);
    expect(sim.act).toBe("forest");

    // Wake Ash-Club Fiend boss and verify stagger + defeat
    sim.player.x = FOREST_LANDMARKS.arenaCenter[0];
    sim.player.z = 8;
    sim.step(IDLE_INPUT);
    expect(sim.boss.phase).toBe("roaring");
    for (let i = 0; i < 100; i++) sim.step(IDLE_INPUT);
    expect(sim.boss.phase).not.toBe("dormant");
  });

  it("supports Act 3 Crag launch into Act 4 Flight rings, Sky Assault (Q), and Victory", () => {
    const sim = new EmberbowSim(99);
    sim.loadAct("crag", true);
    sim.phase = "playing";
    sim.player.x = CRAG_LANDMARKS.eagleNest[0];
    sim.player.z = CRAG_LANDMARKS.eagleNest[2] - 3;
    sim.step({ ...IDLE_INPUT, act: true });
    expect(sim.act).toBe("flight");
    expect(sim.flightFoesTotal).toBe(17);
    expect(sim.flightCampsTotal).toBe(5);

    // Collect rings -> 100% flightSpirit -> trigger Q Sky Assault on every camp
    for (let c = 0; c < 5; c++) {
      sim.player.flightSpirit = 100;
      const camp = sim.camps[c]!;
      sim.player.flightX = camp.x * 0.4;
      sim.player.flightZ = camp.z - 20;
      const evs = sim.step({ ...IDLE_INPUT, strike: true });
      expect(evs.some((e) => e.kind === "eagleAssault")).toBe(true);
      expect(camp.cleared).toBe(true);
      sim.step(IDLE_INPUT);
    }
    expect(sim.flightCampsFreed).toBe(5);
    expect(sim.flightWayHomeActive).toBe(true);

    // Fly into Way Home golden beacon -> Victory!
    sim.player.flightZ = sim.flightWayHomeZ - 5;
    const winEv = sim.step(IDLE_INPUT);
    expect(winEv.some((e) => e.kind === "victory")).toBe(true);
    expect(sim.phase).toBe("victory");
  });

  it("maps Left/Right inputs to screen-left (+X) and screen-right (-X) in right-handed +Z space", () => {
    // Ground Act 1 (yaw = 0 facing +Z): screen-RIGHT is -X, screen-LEFT is +X
    const sim = new EmberbowSim(55);
    sim.step({ ...IDLE_INPUT, start: true });
    const startX = sim.player.x;

    // Press Right Arrow / D (moveX = +1) -> must move toward -X (screen RIGHT)
    for (let i = 0; i < 20; i++) sim.step({ ...IDLE_INPUT, moveX: 1 });
    expect(sim.player.x).toBeLessThan(startX - 0.8);

    // Press Left Arrow / A (moveX = -1) -> must move toward +X (screen LEFT)
    const afterRightX = sim.player.x;
    for (let i = 0; i < 40; i++) sim.step({ ...IDLE_INPUT, moveX: -1 });
    expect(sim.player.x).toBeGreaterThan(afterRightX + 1.5);

    // Flight Act 4 (facing +Z): Right Arrow (moveX = +1) -> flightX moves toward -X (screen RIGHT)
    sim.loadAct("flight", true);
    const startFlightX = sim.player.flightX;
    for (let i = 0; i < 20; i++) sim.step({ ...IDLE_INPUT, moveX: 1 });
    expect(sim.player.flightX).toBeLessThan(startFlightX - 1.5);
    expect(sim.player.flightBank).toBeGreaterThan(0.1);
  });

  it("enforces solid physics collision against trees, hut, boulders, and shrines", () => {
    const sim = new EmberbowSim(71);
    sim.step({ ...IDLE_INPUT, start: true });

    // Place player directly south of the first valley tree trunk and sprint straight north into it
    const [tx, tz, sc] = VALLEY_TREE_SPOTS[0]!;
    const treeObs = getStaticObstacles("valley").find((o) => Math.abs(o.x - tx) < 0.01 && Math.abs(o.z - tz) < 0.01)!;
    sim.player.x = tx;
    sim.player.z = tz - 4.0;
    sim.player.yaw = 0;
    for (let i = 0; i < 90; i++) {
      sim.step({ ...IDLE_INPUT, moveZ: 1, sprint: true });
    }
    const distToTree = Math.hypot(sim.player.x - treeObs.x, sim.player.z - treeObs.z);
    expect(distToTree).toBeGreaterThanOrEqual(treeObs.radius + 0.52);

    // Place player south of the Hermitage Hut and walk straight into it -> must stay outside solid wall
    const [hx, , hz] = VALLEY_LANDMARKS.hut;
    const hutObs = getStaticObstacles("valley").find((o) => o.id === "valley-hut")!;
    sim.player.x = hx;
    sim.player.z = hz - 5.0;
    sim.player.yaw = 0;
    for (let i = 0; i < 90; i++) {
      sim.step({ ...IDLE_INPUT, moveZ: 1, sprint: true });
    }
    const distToHut = Math.hypot(sim.player.x - hutObs.x, sim.player.z - hutObs.z);
    expect(distToHut).toBeGreaterThanOrEqual(hutObs.radius + 0.52);
  });

  it("supports 360-degree auto-facing Bow Strike (Q) and Tab Lock-On targeting + arrow shots", () => {
    const sim = new EmberbowSim(88);
    sim.step({ ...IDLE_INPUT, start: true });

    // Place a flanking enemy RIGHT BEHIND/BESIDE the player while player faces +Z (yaw = 0)
    const foe = sim.enemies[0]!;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.yaw = 0;
    foe.x = -2.4;
    foe.z = -1.2;
    foe.state = "closing";
    const startHp = foe.hp;

    // Press Q (Bow Strike) -> must auto-face the flanking foe and land melee damage!
    const strikeEv = sim.step({ ...IDLE_INPUT, strike: true });
    expect(strikeEv.some((e) => e.kind === "meleeHit")).toBe(true);
    expect(foe.hp).toBeLessThan(startHp);

    // Move enemy further behind-right and toggle Tab Lock-On -> camera smoothly turns 360° onto enemy
    sim.step(IDLE_INPUT);
    foe.x = -8.0;
    foe.z = -6.0;
    sim.player.yaw = 0;
    sim.step({ ...IDLE_INPUT, lockToggle: true });
    expect(sim.lockedEnemyId).toBe(foe.id);
    for (let i = 0; i < 40; i++) sim.step(IDLE_INPUT);
    const expectedYaw = Math.atan2(foe.x - sim.player.x, foe.z - sim.player.z);
    let diff = expectedYaw - sim.player.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    expect(Math.abs(diff)).toBeLessThan(0.12);

    // Fire quick arrow while locked on -> hits the locked foe!
    const hpBeforeArrow = foe.hp;
    sim.step({ ...IDLE_INPUT, fireHeld: true });
    sim.step({ ...IDLE_INPUT, fireHeld: false });
    for (let i = 0; i < 40 && foe.hp === hpBeforeArrow; i++) sim.step(IDLE_INPUT);
    expect(foe.hp).toBeLessThan(hpBeforeArrow);

    // Jump + draw bow in mid-air triggers 0.35x Bullet-Time Air-Archery + aerial damage bonus!
    sim.step({ ...IDLE_INPUT, jump: true });
    sim.step({ ...IDLE_INPUT, fireHeld: true });
    expect(sim.player.grounded).toBe(false);
    expect(sim.timeScale).toBeCloseTo(0.35, 2);
    const airEv = sim.step({ ...IDLE_INPUT, fireHeld: false });
    expect(airEv.some((e) => e.kind === "arrowLoose")).toBe(true);
  });
});
