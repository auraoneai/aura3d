import { createCountedRng } from "@aura3d/engine";
import {
  DEFAULT_SEED,
  FIXED_DT,
  SPECIES,
  TUNING,
  UPGRADE_PRICES,
  WORLD,
  clamp,
  damp,
  dampAngle,
  distanceToSegment,
  groundHeight,
  isBoatBlocked,
  isInLagoon,
  isWalkable,
  seatPosition,
  smoothstep,
  type CatchRecord,
  type PlayerState,
  type PromptState,
  type ShopItem,
  type Sim,
  type SimEvent,
  type SimInput,
  type SimState,
  type UpgradeId,
  type Vec2
} from "./contract.js";

type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

type InternalState = Mutable<SimState>;
type Rng = ReturnType<typeof createCountedRng>;

const WATER_Y = 0.12;
const TWO_PI = Math.PI * 2;
const BOARD_RANGE = 4.8;
const UPGRADE_IDS: readonly UpgradeId[] = ["cooler", "line", "lure"];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function nearestDockPoint(point: Vec2): Vec2 {
  const dx = WORLD.dock.b.x - WORLD.dock.a.x;
  const dz = WORLD.dock.b.z - WORLD.dock.a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 0
    ? clamp(((point.x - WORLD.dock.a.x) * dx + (point.z - WORLD.dock.a.z) * dz) / lengthSq, 0, 1)
    : 0;
  return { x: WORLD.dock.a.x + dx * t, z: WORLD.dock.a.z + dz * t };
}

function isUpgradeId(key: string): key is UpgradeId {
  return key === "cooler" || key === "line" || key === "lure";
}

function outsideWorld(point: Vec2): boolean {
  return point.x < WORLD.bounds.minX || point.x > WORLD.bounds.maxX
    || point.z < WORLD.bounds.minZ || point.z > WORLD.bounds.maxZ;
}

export function createSim(seed = DEFAULT_SEED): Sim {
  const rng: Rng = createCountedRng(seed);
  let currentSeed = seed;
  let current: InternalState;
  let modeTime = 0;
  let bumpCooldown = 0;
  let routeAngle = 0;
  let routeRadiusX = 6;
  let routeRadiusZ = 4;
  let nextFishFlash = 0;
  let fishStateTime = 0;
  let fishFleeOrigin: Vec2 = { x: 0, z: 0 };
  let fishFleeHeading = 0;
  let fishCaughtFrom: Vec2 = { x: 0, z: 0 };
  let fishReturnFrom: Vec2 = { x: 0, z: 0 };
  let transitionFrom: PlayerState = { ...WORLD.playerSpawn, y: WORLD.groundY, vx: 0, vz: 0 };
  let transitionTo: PlayerState = { ...transitionFrom };
  let castStart = { x: 0, y: WATER_Y, z: 0 };
  let castTarget: Vec2 = { x: 0, z: 0 };
  let approachStarted = false;
  let waitingHinted = false;
  let jumped = false;
  let reelSoundActive = false;
  let hookBuffered = false;

  function lureMultiplier(): number {
    const level = clamp(Math.floor(current.upgrades.lure), 0, 2);
    return level === 0 ? 1 : level === 1 ? 1.9 : 2.8;
  }

  function reelDuration(): number {
    const level = clamp(Math.floor(current.upgrades.line), 0, TUNING.reelDurations.length - 1);
    return TUNING.reelDurations[level] ?? TUNING.reelDurations[0]!;
  }

  function baseState(): InternalState {
    const playerSpawn = WORLD.playerSpawn;
    const boatSpawn = WORLD.boatSpawn;
    return {
      mode: "foot",
      phase: "free",
      time: 0,
      phaseTime: 0,
      player: {
        x: playerSpawn.x,
        y: groundHeight(playerSpawn),
        z: playerSpawn.z,
        heading: playerSpawn.heading,
        vx: 0,
        vz: 0
      },
      boat: {
        x: boatSpawn.x,
        z: boatSpawn.z,
        heading: boatSpawn.heading,
        speed: 0,
        slip: 0,
        throttle: 0,
        steer: 0,
        turn: 0
      },
      bobber: { x: boatSpawn.x, y: WATER_Y, z: boatSpawn.z, visible: false, dip: 0 },
      fish: {
        state: "route",
        x: WORLD.lagoon.x,
        y: WATER_Y - 0.24,
        z: WORLD.lagoon.z,
        heading: 0,
        pitch: 0,
        roll: 0,
        flash: 0,
        visible: true
      },
      catches: 0,
      coins: 0,
      bait: TUNING.startingBait,
      cooler: [],
      coolerValue: 0,
      coolerSize: TUNING.startingCoolerSize,
      upgrades: { cooler: 0, line: 0, lure: 0 },
      shop: { open: false, receipt: null, items: [] },
      reel: 0,
      tension: 0,
      lastCatch: null,
      notice: null,
      noticeTime: 0,
      inLagoon: false,
      docked: true,
      castQueued: false,
      prompt: { key: "shop", text: "E Open tide shop", urgent: false },
      objective: "Visit the tide shop, then board your boat.",
      casts: 0,
      misses: 0,
      distanceTravelled: 0,
      rngDraws: 0
    };
  }

  function routePosition(): Vec2 {
    const angle = routeAngle + (current.time / TUNING.fishRouteDuration) * TWO_PI;
    return {
      x: WORLD.lagoon.x + Math.cos(angle) * routeRadiusX,
      z: WORLD.lagoon.z + Math.sin(angle) * routeRadiusZ
    };
  }

  function setRouteFish(): void {
    const position = routePosition();
    const angle = routeAngle + (current.time / TUNING.fishRouteDuration) * TWO_PI;
    current.fish.state = "route";
    current.fish.x = position.x;
    current.fish.y = WATER_Y - 0.24 + Math.sin(current.time * 1.7) * 0.05;
    current.fish.z = position.z;
    current.fish.heading = Math.atan2(Math.cos(angle) * routeRadiusZ, -Math.sin(angle) * routeRadiusX);
    current.fish.pitch = Math.sin(current.time * 1.3) * 0.04;
    current.fish.roll = Math.sin(current.time * 1.1) * 0.08;
    current.fish.visible = true;
  }

  function refreshShopItems(): void {
    const items: ShopItem[] = [{
      key: "1",
      id: "bait",
      name: "Bait Pack",
      note: `+${TUNING.baitPackSize} bait`,
      price: TUNING.baitPackPrice,
      owned: `${current.bait} in tackle box`
    }];
    for (const [index, id] of UPGRADE_IDS.entries()) {
      const level = current.upgrades[id];
      const price = level >= 2 ? null : UPGRADE_PRICES[id][level]!;
      let note = "";
      let owned = `Level ${level} / 2`;
      if (id === "cooler") {
        note = `+${TUNING.coolerUpgradeStep} cooler slots`;
        owned = `Level ${level} · ${current.coolerSize} slots`;
      } else if (id === "line") {
        note = "Faster hold-to-reel";
        owned = `Level ${level} · ${reelDuration().toFixed(1)}s reel`;
      } else {
        note = "Better rare-fish odds";
        owned = `Rare odds ×${lureMultiplier().toFixed(1)}`;
      }
      items.push({
        key: String(index + 2),
        id,
        name: id === "cooler" ? "Cooler" : id === "line" ? "Line" : "Lure",
        note,
        price,
        owned
      });
    }
    current.shop.items = items;
  }

  function updatePromptAndObjective(): void {
    let prompt: PromptState | null = null;
    let objective = "Board the boat at the dock.";

    if (current.shop.open) {
      prompt = { key: "close-shop", text: "E Close tide shop", urgent: false };
      objective = "Stock up, upgrade gear, and auto-sell your catch.";
    } else if (current.mode === "foot") {
      const shopDistance = Math.hypot(current.player.x - WORLD.shop.x, current.player.z - WORLD.shop.z);
      const boatDistance = Math.hypot(current.player.x - current.boat.x, current.player.z - current.boat.z);
      if (shopDistance <= WORLD.shop.reach) {
        prompt = { key: "shop", text: "E Open tide shop", urgent: false };
        objective = "Visit the tide shop, then board your boat.";
      } else if (boatDistance <= BOARD_RANGE) {
        prompt = { key: "board", text: "E Board boat", urgent: false };
      }
    } else if (current.mode === "boat") {
      if (current.phase === "free") {
        if (current.docked) {
          prompt = { key: "disembark", text: "E Step ashore", urgent: false };
          objective = "Cast into Echo Lagoon or step ashore at the dock.";
        } else if (isStranded() && current.bait <= 0) {
          prompt = { key: "rescue", text: "E Call rescue tackle", urgent: true };
          objective = "Call the lagoon rescue for free bait.";
        } else if (current.castQueued) {
          prompt = { key: "cast-queued", text: "Slowing for your cast…", urgent: false };
          objective = "Let the boat settle, then cast.";
        } else if (!current.inLagoon) {
          prompt = { key: "sail", text: "Sail into Echo Lagoon", urgent: false };
          objective = "Follow the water into Echo Lagoon.";
        } else if (current.cooler.length >= current.coolerSize) {
          prompt = { key: "cooler-full", text: "Cooler full — return to the shop", urgent: true };
          objective = "Return to the dock and auto-sell your catch.";
        } else if (current.bait <= 0) {
          prompt = { key: "no-bait", text: "Out of bait — return to the shop", urgent: true };
          objective = "Return to the tide shop for bait.";
        } else {
          prompt = { key: "cast", text: "Click Cast", urgent: false };
          objective = "Cast into the lagoon and fill your cooler.";
        }
      } else if (current.phase === "casting") {
        prompt = { key: "casting", text: "Cast in flight…", urgent: false };
        objective = "Watch the bobber cross the lagoon.";
      } else if (current.phase === "waiting") {
        prompt = { key: "waiting", text: "Watch the bobber…", urgent: false };
        objective = "Wait for a fish to approach.";
      } else if (current.phase === "nibble") {
        prompt = { key: "nibble", text: "Get ready…", urgent: true };
        objective = "Wait for the bite, then set the hook.";
      } else if (current.phase === "bite") {
        prompt = { key: "bite", text: "Click now — set the hook!", urgent: true };
        objective = "Set the hook before the fish escapes.";
      } else if (current.phase === "hooked") {
        prompt = { key: "reel", text: "Hold cast to reel", urgent: true };
        objective = "Hold to reel and keep the line steady.";
      } else if (current.phase === "jump") {
        prompt = { key: "jump", text: "Fish jumping — hold steady", urgent: true };
        objective = "Ride out the jump.";
      } else if (current.phase === "landing") {
        prompt = { key: "landing", text: "Keep reeling", urgent: true };
        objective = "Hold to finish the landing.";
      } else {
        prompt = { key: "miss", text: "It got away", urgent: false };
        objective = "Recast and try another patch of water.";
      }
    }

    current.prompt = prompt;
    current.objective = objective;
  }

  function notify(events: SimEvent[], text: string, duration = TUNING.noticeDuration): void {
    current.notice = text;
    current.noticeTime = duration;
    events.push("notice");
  }

  function deny(events: SimEvent[], text: string): void {
    events.push("deny");
    notify(events, text);
  }

  function isStranded(): boolean {
    const dockDistance = distanceToSegment(current.boat, WORLD.dock.a, WORLD.dock.b);
    return !current.docked && dockDistance > TUNING.disembarkRange
      && (current.bait <= 0 || !current.inLagoon || isBoatBlocked(current.boat, 0.2));
  }

  function syncDerived(): void {
    current.docked = distanceToSegment(current.boat, WORLD.dock.a, WORLD.dock.b) <= TUNING.disembarkRange
      && Math.abs(current.boat.speed) <= 1.3;
    current.inLagoon = isInLagoon(current.boat);
    current.rngDraws = rng.count;
    refreshShopItems();
    updatePromptAndObjective();
  }

  function reset(nextSeed = currentSeed): void {
    currentSeed = nextSeed;
    rng.reset(nextSeed);
    current = baseState();
    modeTime = 0;
    bumpCooldown = 0;
    fishStateTime = 0;
    approachStarted = false;
    waitingHinted = false;
    jumped = false;
    reelSoundActive = false;
    hookBuffered = false;
    castStart = { x: 0, y: WATER_Y, z: 0 };
    castTarget = { x: 0, z: 0 };
    routeAngle = rng.range(0, TWO_PI);
    routeRadiusX = rng.range(4.8, 7.4);
    routeRadiusZ = rng.range(3.2, 5.1);
    nextFishFlash = rng.range(TUNING.fishFlashMin, TUNING.fishFlashMax);
    setRouteFish();
    syncDerived();
  }

  function updateFoot(dt: number, input: SimInput): void {
    if (current.shop.open) {
      if (Math.hypot(current.player.x - WORLD.shop.x, current.player.z - WORLD.shop.z) > WORLD.shop.reach + 1.25) {
        current.shop.open = false;
        current.shop.receipt = null;
      }
      return;
    }

    let moveX = clamp(input.moveX, -1, 1);
    let moveZ = clamp(input.moveZ, -1, 1);
    const moveLength = Math.hypot(moveX, moveZ);
    if (moveLength > 1) {
      moveX /= moveLength;
      moveZ /= moveLength;
    }
    const speed = TUNING.footSpeed * (input.run ? TUNING.footSprintMultiplier : 1);
    const targetVx = moveX * speed;
    const targetVz = moveZ * speed;
    const moving = moveLength > 0.001;
    const oldX = current.player.x;
    const oldZ = current.player.z;
    let vx = damp(current.player.vx, targetVx, moving ? TUNING.footAcceleration : TUNING.footDeceleration, dt);
    let vz = damp(current.player.vz, targetVz, moving ? TUNING.footAcceleration : TUNING.footDeceleration, dt);
    let nextX = oldX + vx * dt;
    let nextZ = oldZ + vz * dt;

    if (isWalkable({ x: nextX, z: nextZ })) {
      // Full movement is valid.
    } else if (isWalkable({ x: nextX, z: oldZ })) {
      nextZ = oldZ;
      vz = 0;
    } else if (isWalkable({ x: oldX, z: nextZ })) {
      nextX = oldX;
      vx = 0;
    } else {
      nextX = oldX;
      nextZ = oldZ;
      vx = 0;
      vz = 0;
    }

    const heading = Math.hypot(vx, vz) > 0.08
      ? dampAngle(current.player.heading, Math.atan2(vz, vx), 12, dt)
      : current.player.heading;
    current.player = {
      x: nextX,
      y: damp(current.player.y, groundHeight({ x: nextX, z: nextZ }), TUNING.groundSmoothing, dt),
      z: nextZ,
      heading: wrapAngle(heading),
      vx,
      vz
    };
    current.distanceTravelled += Math.hypot(nextX - oldX, nextZ - oldZ);
  }

  function updateMode(dt: number, input: SimInput, events: SimEvent[]): void {
    if (current.mode === "foot") {
      updateFoot(dt, input);
      return;
    }
    if (current.mode !== "boarding" && current.mode !== "disembarking") return;

    const duration = current.mode === "boarding" ? TUNING.boardDuration : TUNING.disembarkDuration;
    const t = clamp(modeTime / duration, 0, 1);
    const eased = smoothstep(t);
    const target = current.mode === "boarding" ? seatPosition(current.boat) : transitionTo;
    const oldX = current.player.x;
    const oldZ = current.player.z;
    const heading = dampAngle(current.player.heading, target.heading, 12, dt);
    current.player = {
      x: lerp(transitionFrom.x, target.x, eased),
      y: lerp(transitionFrom.y, target.y, eased) + Math.sin(Math.PI * t) * 0.22,
      z: lerp(transitionFrom.z, target.z, eased),
      heading: wrapAngle(heading),
      vx: 0,
      vz: 0
    };
    current.distanceTravelled += Math.hypot(current.player.x - oldX, current.player.z - oldZ);
    if (t >= 1) {
      current.mode = current.mode === "boarding" ? "boat" : "foot";
      current.player = current.mode === "boat" ? seatPosition(current.boat) : { ...transitionTo };
      modeTime = 0;
      events.push(current.mode === "boat" ? "board" : "disembark");
    }
  }

  function updateBoat(dt: number, input: SimInput, events: SimEvent[]): void {
    if (current.mode !== "boat") return;
    const controlsLocked = current.phase !== "free" || current.castQueued;
    const inputLength = Math.hypot(input.moveX, input.moveZ);
    const desiredHeading = !controlsLocked && inputLength > 0.001
      ? Math.atan2(input.moveZ, input.moveX)
      : current.boat.heading;
    const headingError = Math.atan2(
      Math.sin(desiredHeading - current.boat.heading),
      Math.cos(desiredHeading - current.boat.heading)
    );
    const throttleTarget = controlsLocked ? 0 : clamp(inputLength, 0, 1) * Math.cos(headingError);
    const steerTarget = controlsLocked ? 0 : clamp(headingError / (Math.PI * 0.5), -1, 1);
    const throttleRate = throttleTarget > current.boat.throttle ? TUNING.boatThrottleUp : TUNING.boatThrottleDown;
    let throttle = damp(current.boat.throttle, throttleTarget, throttleRate, dt);
    let speed = current.boat.speed;

    if (controlsLocked) {
      speed = damp(speed, 0, current.castQueued ? TUNING.castQueueSlowdown : 1.8, dt);
    } else if (Math.abs(throttle) > 0.001) {
      speed += throttle * TUNING.boatAcceleration * dt;
    } else {
      speed = damp(speed, 0, 0.34, dt);
    }
    speed = clamp(speed, TUNING.boatMaxReverse, TUNING.boatMaxSpeed);

    const steer = damp(current.boat.steer, steerTarget, TUNING.boatSteerSmoothing, dt);
    const speedRatio = clamp(Math.abs(speed) / TUNING.boatMaxSpeed, 0, 1);
    const reverse = speed < -0.05 ? -1 : 1;
    const turnTarget = steer * (0.2 + speedRatio * 0.8) * reverse;
    const turn = damp(current.boat.turn, turnTarget, TUNING.boatTurnSmoothing, dt);
    const heading = wrapAngle(current.boat.heading + turn * 1.15 * dt);
    const slip = damp(current.boat.slip, -turn * Math.abs(speed) * 0.22, TUNING.boatSlipDecay, dt);
    const forwardX = Math.cos(heading);
    const forwardZ = Math.sin(heading);
    const rightX = -forwardZ;
    const rightZ = forwardX;
    const oldX = current.boat.x;
    const oldZ = current.boat.z;
    const nextX = oldX + (forwardX * speed + rightX * slip) * dt;
    const nextZ = oldZ + (forwardZ * speed + rightZ * slip) * dt;
    const blocked = outsideWorld({ x: nextX, z: nextZ }) || isBoatBlocked({ x: nextX, z: nextZ });

    if (blocked) {
      if (bumpCooldown <= 0) {
        events.push("bump");
        bumpCooldown = TUNING.bumpCooldown;
      }
      speed *= -0.16;
      throttle = 0;
      current.boat.slip *= -0.25;
    } else {
      current.boat.x = nextX;
      current.boat.z = nextZ;
      current.distanceTravelled += Math.hypot(nextX - oldX, nextZ - oldZ);
    }

    current.boat = {
      x: current.boat.x,
      z: current.boat.z,
      heading,
      speed,
      slip: blocked ? current.boat.slip : slip,
      throttle,
      steer,
      turn
    };
    current.player = seatPosition(current.boat);
    current.docked = distanceToSegment(current.boat, WORLD.dock.a, WORLD.dock.b) <= TUNING.disembarkRange
      && Math.abs(speed) <= 1.3;
    current.inLagoon = isInLagoon(current.boat);

    if (current.castQueued && current.phase === "free" && Math.abs(speed) <= TUNING.castSpeedLimit) {
      beginCast(events);
    }
  }

  function startBoarding(events: SimEvent[]): void {
    if (Math.abs(current.boat.speed) > 1.2) {
      deny(events, "Slow the boat before boarding.");
      return;
    }
    transitionFrom = { ...current.player };
    transitionTo = seatPosition(current.boat);
    current.mode = "boarding";
    modeTime = 0;
    current.boat.speed = 0;
    current.player.vx = 0;
    current.player.vz = 0;
  }

  function startDisembarking(events: SimEvent[]): void {
    if (Math.abs(current.boat.speed) > 1.3) {
      deny(events, "Slow down before stepping ashore.");
      return;
    }
    const dockPoint = nearestDockPoint(current.boat);
    transitionFrom = seatPosition(current.boat);
    transitionTo = {
      x: dockPoint.x,
      y: WORLD.dockY,
      z: dockPoint.z,
      heading: Math.atan2(dockPoint.z - current.boat.z, dockPoint.x - current.boat.x),
      vx: 0,
      vz: 0
    };
    current.mode = "disembarking";
    modeTime = 0;
    current.boat.speed = 0;
  }

  function openShop(events: SimEvent[]): void {
    current.shop.open = true;
    current.shop.receipt = null;
    events.push("shop");
    if (current.cooler.length > 0) {
      const count = current.cooler.length;
      const value = current.coolerValue;
      current.coins += value;
      current.cooler = [];
      current.coolerValue = 0;
      current.shop.receipt = `Auto-sold ${count} fish for ${value} coins.`;
      events.push("sell");
      notify(events, current.shop.receipt);
    }
  }

  function rescueStranded(events: SimEvent[]): void {
    current.bait += 1;
    notify(events, "Rescue tackle delivered: +1 bait.");
  }

  function handleInteract(input: SimInput, events: SimEvent[]): void {
    if (!input.interact) return;
    if (current.mode === "foot") {
      if (current.shop.open) {
        current.shop.open = false;
        current.shop.receipt = null;
        return;
      }
      const shopDistance = Math.hypot(current.player.x - WORLD.shop.x, current.player.z - WORLD.shop.z);
      if (shopDistance <= WORLD.shop.reach) {
        openShop(events);
        return;
      }
      const boatDistance = Math.hypot(current.player.x - current.boat.x, current.player.z - current.boat.z);
      if (boatDistance <= BOARD_RANGE) startBoarding(events);
      return;
    }
    if (current.mode !== "boat" || current.phase !== "free") return;
    const dockDistance = distanceToSegment(current.boat, WORLD.dock.a, WORLD.dock.b);
    if (current.docked) {
      startDisembarking(events);
    } else if (dockDistance <= TUNING.disembarkRange) {
      deny(events, "Slow down before stepping ashore.");
    } else if (isStranded() && current.bait <= 0) {
      rescueStranded(events);
    }
  }

  function handleBuy(input: SimInput, events: SimEvent[]): void {
    if (!input.buyKey || !current.shop.open) return;
    const key = input.buyKey;
    const id = key === "1" ? "bait" : key === "2" ? "cooler" : key === "3" ? "line" : key === "4" ? "lure" : null;
    if (!id) {
      deny(events, "That item is not stocked.");
      return;
    }
    if (id === "bait") {
      if (current.coins < TUNING.baitPackPrice) {
        deny(events, "Not enough coins for bait.");
        return;
      }
      current.coins -= TUNING.baitPackPrice;
      current.bait += TUNING.baitPackSize;
      current.shop.receipt = `Bait pack: +${TUNING.baitPackSize} bait.`;
      events.push("buy");
      notify(events, current.shop.receipt);
      return;
    }
    if (!isUpgradeId(id)) {
      deny(events, "That item is not stocked.");
      return;
    }
    const level = current.upgrades[id];
    if (level >= 2) {
      deny(events, "That upgrade is already maxed.");
      return;
    }
    const price = UPGRADE_PRICES[id][level]!;
    if (current.coins < price) {
      deny(events, `You need ${price} coins for that upgrade.`);
      return;
    }
    current.coins -= price;
    current.upgrades = { ...current.upgrades, [id]: level + 1 };
    if (id === "cooler") {
      current.coolerSize = TUNING.startingCoolerSize + current.upgrades.cooler * TUNING.coolerUpgradeStep;
    }
    current.shop.receipt = `${id === "cooler" ? "Cooler" : id === "line" ? "Line" : "Lure"} upgraded to level ${level + 1}.`;
    events.push("buy");
    notify(events, current.shop.receipt);
  }

  function beginCast(events: SimEvent[]): void {
    const forward = rng.range(5.5, 9.5);
    const lateral = rng.range(-2.6, 2.6);
    const heading = current.boat.heading;
    let targetX = current.boat.x + Math.cos(heading) * forward - Math.sin(heading) * lateral;
    let targetZ = current.boat.z + Math.sin(heading) * forward + Math.cos(heading) * lateral;
    const dx = targetX - WORLD.lagoon.x;
    const dz = targetZ - WORLD.lagoon.z;
    const normalized = Math.hypot(dx / WORLD.lagoon.rx, dz / WORLD.lagoon.rz);
    if (normalized > 0.72) {
      const scale = 0.72 / normalized;
      targetX = WORLD.lagoon.x + dx * scale;
      targetZ = WORLD.lagoon.z + dz * scale;
    }
    castTarget = { x: targetX, z: targetZ };
    castStart = {
      x: current.player.x + Math.cos(heading) * 0.9,
      y: current.player.y + 1.25,
      z: current.player.z + Math.sin(heading) * 0.9
    };
    current.phase = "casting";
    current.phaseTime = 0;
    current.bait -= 1;
    current.casts += 1;
    current.castQueued = false;
    current.reel = 0;
    current.tension = 0;
    current.bobber = { x: castStart.x, y: castStart.y, z: castStart.z, visible: true, dip: 0 };
    approachStarted = false;
    waitingHinted = false;
    jumped = false;
    reelSoundActive = false;
    hookBuffered = false;
    events.push("cast");
  }

  function requestCast(events: SimEvent[]): void {
    if (current.castQueued) return;
    if (current.cooler.length >= current.coolerSize) {
      deny(events, "Your cooler is full. Return to the shop to auto-sell.");
      return;
    }
    if (current.bait <= 0) {
      if (!isStranded()) {
        deny(events, "Out of bait. Visit the tide shop for a pack.");
        return;
      }
      rescueStranded(events);
    }
    if (!current.inLagoon) {
      deny(events, "Move into Echo Lagoon before casting.");
      return;
    }
    if (Math.abs(current.boat.speed) > TUNING.castSpeedLimit) {
      current.castQueued = true;
      notify(events, "Easing off for the cast…");
      return;
    }
    beginCast(events);
  }

  function startApproach(): void {
    approachStarted = true;
    fishStateTime = 0;
    if (!current.fish.visible) {
      const position = routePosition();
      current.fish.x = position.x;
      current.fish.z = position.z;
    }
    current.fish.state = "approach";
    current.fish.visible = true;
  }

  function moveApproach(dt: number): boolean {
    const dx = current.bobber.x - current.fish.x;
    const dz = current.bobber.z - current.fish.z;
    const distance = Math.hypot(dx, dz);
    const maxSpeed = TUNING.approachMaxSpeed;
    const speed = fishStateTime < TUNING.approachInitialTime
      ? lerp(TUNING.approachInitialSpeed, TUNING.approachMinSpeed, smoothstep(fishStateTime / TUNING.approachInitialTime))
      : lerp(
        TUNING.approachMinSpeed,
        maxSpeed,
        smoothstep((fishStateTime - TUNING.approachInitialTime) / 1.2)
      );
    if (distance > 0.0001) {
      const step = Math.min(distance, speed * dt);
      current.fish.x += (dx / distance) * step;
      current.fish.z += (dz / distance) * step;
      current.fish.heading = Math.atan2(dz, dx);
    }
    current.fish.y = damp(current.fish.y, WATER_Y - 0.22, 8, dt);
    current.fish.pitch = -0.08;
    current.fish.roll = Math.sin(fishStateTime * 8) * 0.06;
    return distance <= TUNING.approachRadius || distance <= speed * dt + 0.0001;
  }

  function hookFish(events: SimEvent[]): void {
    current.phase = "hooked";
    current.phaseTime = 0;
    current.reel = 0;
    current.tension = 0.12;
    current.fish.state = "hooked";
    current.fish.visible = true;
    fishStateTime = 0;
    reelSoundActive = false;
    hookBuffered = false;
    events.push("hook");
  }

  function startJump(events: SimEvent[]): void {
    current.phase = "jump";
    current.phaseTime = 0;
    jumped = true;
    current.fish.state = "jump";
    fishStateTime = 0;
    events.push("jump");
  }

  function startMiss(reason: string, events: SimEvent[]): void {
    fishFleeOrigin = { x: current.bobber.x, z: current.bobber.z };
    fishFleeHeading = current.fish.heading;
    current.phase = "miss";
    current.phaseTime = 0;
    current.misses += 1;
    current.reel = 0;
    current.tension = 0;
    current.castQueued = false;
    current.bobber.visible = false;
    current.fish.state = "flee";
    current.fish.visible = true;
    fishStateTime = 0;
    reelSoundActive = false;
    hookBuffered = false;
    events.push("miss");
    notify(events, reason);
  }

  function catchFish(events: SimEvent[]): void {
    const rareMultiplier = lureMultiplier();
    const weightedSpecies = SPECIES.map((species) => ({
      species,
      weight: species.id === "glassfin" ? species.odds : species.odds * rareMultiplier
    }));
    const totalWeight = weightedSpecies.reduce((total, entry) => total + entry.weight, 0);
    const roll = rng.next() * totalWeight;
    let selected: (typeof SPECIES)[number] = SPECIES[0]!;
    let cumulative = 0;
    for (const entry of weightedSpecies) {
      cumulative += entry.weight;
      if (roll < cumulative) {
        selected = entry.species;
        break;
      }
    }
    const weight = Math.round(rng.range(selected.weight[0], selected.weight[1]) * 100) / 100;
    const length = Math.round(rng.range(selected.length[0], selected.length[1]) * 10) / 10;
    const record: CatchRecord = {
      number: current.catches + 1,
      species: selected.name,
      speciesId: selected.id,
      weight,
      length,
      value: Math.max(1, Math.round(weight * selected.coinsPerKilo))
    };
    current.catches += 1;
    current.lastCatch = record;
    current.cooler.push(record);
    current.coolerValue += record.value;
    fishCaughtFrom = { x: current.bobber.x, z: current.bobber.z };
    current.fish.state = "caught";
    current.fish.visible = false;
    fishStateTime = 0;
    current.phase = "free";
    current.phaseTime = 0;
    current.reel = 0;
    current.tension = 0;
    current.castQueued = false;
    current.bobber.visible = false;
    reelSoundActive = false;
    hookBuffered = false;
    events.push("catch", "stow");
    notify(events, `${record.species} · ${record.weight.toFixed(2)} kg · ${record.value} coins`);
  }

  function updateReel(dt: number, input: SimInput, events: SimEvent[]): void {
    if (input.castHeld) {
      if (!reelSoundActive) {
        reelSoundActive = true;
        events.push("reel");
      }
      current.reel = clamp(current.reel + dt / reelDuration(), 0, 1);
      current.tension = clamp(current.tension + dt * 0.55, 0, 1);
    } else {
      reelSoundActive = false;
      current.reel = Math.max(0, current.reel - TUNING.reelDecay);
      current.tension = Math.max(0, current.tension - dt * 1.3);
    }
  }

  function updateFishing(dt: number, input: SimInput, events: SimEvent[]): void {
    if (current.phase === "free") {
      current.bobber.visible = false;
      return;
    }
    const t = current.phaseTime;

    if (current.phase === "casting") {
      if (t < TUNING.castWindup) {
        current.bobber.x = castStart.x;
        current.bobber.y = castStart.y + Math.sin(Math.PI * clamp(t / TUNING.castWindup, 0, 1)) * 0.12;
        current.bobber.z = castStart.z;
        current.bobber.visible = true;
      } else if (t < TUNING.castFlightEnd) {
        const u = clamp((t - TUNING.castWindup) / (TUNING.castFlightEnd - TUNING.castWindup), 0, 1);
        current.bobber.x = lerp(castStart.x, castTarget.x, u);
        current.bobber.z = lerp(castStart.z, castTarget.z, u);
        current.bobber.y = lerp(castStart.y, WATER_Y, u) + Math.sin(Math.PI * u) * TUNING.castArcHeight;
        current.bobber.visible = true;
      } else {
        current.phase = "waiting";
        current.phaseTime = 0;
        current.bobber = { x: castTarget.x, y: WATER_Y, z: castTarget.z, visible: true, dip: 0 };
        approachStarted = false;
        waitingHinted = false;
        events.push("splash");
      }
      return;
    }

    if (current.phase === "waiting") {
      current.bobber.y = WATER_Y + Math.sin(current.time * 2.4) * 0.025;
      current.bobber.dip = 0;
      const approachDelay = TUNING.approachDelay;
      if (!approachStarted && t >= approachDelay) startApproach();
      if (approachStarted && moveApproach(dt)) {
        current.phase = "nibble";
        current.phaseTime = 0;
        current.fish.state = "nibble";
        fishStateTime = 0;
        events.push("dip");
      }
      if (!waitingHinted && t >= TUNING.waitingHintDelay) {
        waitingHinted = true;
        notify(events, "No bite yet — try casting toward open water.");
      }
      return;
    }

    if (current.phase === "nibble") {
      current.bobber.dip = 0.08 + (Math.sin(t * 17) * 0.5 + 0.5) * 0.12;
      current.bobber.y = WATER_Y - current.bobber.dip;
      if (input.castHeld || input.cast) hookBuffered = true;
      if (t >= TUNING.nibbleDuration) {
        current.phase = "bite";
        current.phaseTime = 0;
        events.push("tap");
        if (hookBuffered) hookFish(events);
      }
      return;
    }

    if (current.phase === "bite") {
      current.bobber.dip = 0.2 + (Math.sin(t * 20) * 0.5 + 0.5) * 0.06;
      current.bobber.y = WATER_Y - current.bobber.dip;
      if (input.castHeld || input.cast) {
        hookFish(events);
      } else if (t >= TUNING.biteWindow) {
        startMiss("The fish got away.", events);
      }
      return;
    }

    if (current.phase === "hooked") {
      current.bobber.dip = 0.12 + current.tension * 0.12;
      current.bobber.y = WATER_Y - current.bobber.dip;
      if (t >= TUNING.hookSettle) {
        updateReel(dt, input, events);
        if (current.reel >= TUNING.jumpAt && !jumped) startJump(events);
      }
      return;
    }

    if (current.phase === "jump") {
      current.bobber.dip = 0.08;
      current.bobber.y = WATER_Y - 0.04;
      if (t >= TUNING.jumpDuration) {
        current.phase = "landing";
        current.phaseTime = 0;
        events.push("jump-land");
      }
      return;
    }

    if (current.phase === "landing") {
      current.bobber.dip = 0.1 + current.tension * 0.1;
      current.bobber.y = WATER_Y - current.bobber.dip;
      updateReel(dt, input, events);
      if (t >= TUNING.landingDuration && current.reel >= 0.999) catchFish(events);
      return;
    }

    if (current.phase === "miss" && t >= TUNING.missDuration) {
      current.phase = "free";
      current.phaseTime = 0;
    }
  }

  function updateFish(dt: number): void {
    fishStateTime += dt;
    if (current.fish.state !== "away" && current.fish.state !== "caught") {
      nextFishFlash -= dt;
      if (nextFishFlash <= 0) {
        current.fish.flash = 1;
        nextFishFlash = rng.range(TUNING.fishFlashMin, TUNING.fishFlashMax);
      }
    }
    current.fish.flash = Math.max(0, current.fish.flash - TUNING.fishFlashDecay * dt);

    if (current.fish.state === "route") {
      setRouteFish();
      return;
    }
    if (current.fish.state === "approach") {
      current.fish.visible = true;
      return;
    }
    if (current.fish.state === "nibble" || current.fish.state === "hooked") {
      current.fish.x = current.bobber.x + Math.sin(fishStateTime * 5) * 0.07;
      current.fish.y = WATER_Y - 0.24 - current.bobber.dip * 0.25;
      current.fish.z = current.bobber.z + Math.cos(fishStateTime * 4) * 0.07;
      current.fish.heading = current.boat.heading + Math.PI;
      current.fish.pitch = -0.12;
      current.fish.roll = Math.sin(fishStateTime * 7) * 0.1;
      current.fish.visible = true;
      return;
    }
    if (current.fish.state === "jump") {
      const duration = current.phase === "landing" ? TUNING.landingDuration : TUNING.jumpDuration;
      const p = clamp((current.phase === "landing" ? current.phaseTime : fishStateTime) / duration, 0, 1);
      const arc = Math.sin(Math.PI * p);
      current.fish.x = current.bobber.x + Math.cos(current.fish.heading) * arc * 0.35;
      current.fish.y = WATER_Y + arc * (current.phase === "landing" ? 0.22 : TUNING.jumpHeight);
      current.fish.z = current.bobber.z + Math.sin(current.fish.heading) * arc * 0.35;
      current.fish.pitch = Math.cos(Math.PI * p) * 0.85;
      current.fish.roll = Math.sin(Math.PI * p * 2) * 0.28;
      current.fish.visible = true;
      return;
    }
    if (current.fish.state === "caught") {
      current.fish.visible = false;
      if (fishStateTime >= 0.45) {
        fishFleeOrigin = { ...fishCaughtFrom };
        fishFleeHeading = current.fish.heading;
        current.fish.state = "flee";
        current.fish.visible = true;
        fishStateTime = 0;
      }
      return;
    }
    if (current.fish.state === "flee") {
      const distance = Math.min(fishStateTime, TUNING.fishFleeDuration) * TUNING.fishFleeSpeed;
      current.fish.x = fishFleeOrigin.x + Math.cos(fishFleeHeading) * distance;
      current.fish.y = WATER_Y - 0.2;
      current.fish.z = fishFleeOrigin.z + Math.sin(fishFleeHeading) * distance;
      current.fish.heading = fishFleeHeading;
      current.fish.pitch = -0.16;
      current.fish.roll = Math.sin(fishStateTime * 10) * 0.12;
      current.fish.visible = true;
      if (fishStateTime >= TUNING.fishFleeDuration) {
        current.fish.state = "away";
        current.fish.visible = false;
        fishStateTime = 0;
      }
      return;
    }
    if (current.fish.state === "away") {
      current.fish.visible = false;
      if (fishStateTime >= TUNING.fishAwayDuration) {
        fishReturnFrom = { x: current.fish.x, z: current.fish.z };
        current.fish.state = "return";
        current.fish.visible = true;
        fishStateTime = 0;
      }
      return;
    }
    if (current.fish.state === "return") {
      const target = routePosition();
      const p = smoothstep(fishStateTime / TUNING.fishReturnDuration);
      current.fish.x = lerp(fishReturnFrom.x, target.x, p);
      current.fish.y = WATER_Y - 0.24;
      current.fish.z = lerp(fishReturnFrom.z, target.z, p);
      current.fish.heading = Math.atan2(target.z - fishReturnFrom.z, target.x - fishReturnFrom.x);
      current.fish.pitch = 0;
      current.fish.roll = Math.sin(fishStateTime * 5) * 0.06;
      current.fish.visible = true;
      if (fishStateTime >= TUNING.fishReturnDuration) {
        current.fish.state = "route";
        fishStateTime = 0;
        setRouteFish();
      }
    }
  }

  function step(input: SimInput): readonly SimEvent[] {
    const events: SimEvent[] = [];
    if (input.reset) {
      reset();
      events.push("restart");
      return events;
    }
    current.time += FIXED_DT;
    current.phaseTime += FIXED_DT;
    modeTime += FIXED_DT;
    bumpCooldown = Math.max(0, bumpCooldown - FIXED_DT);
    if (current.noticeTime > 0) {
      current.noticeTime = Math.max(0, current.noticeTime - FIXED_DT);
      if (current.noticeTime === 0) current.notice = null;
    }

    updateMode(FIXED_DT, input, events);
    updateBoat(FIXED_DT, input, events);
    handleInteract(input, events);
    handleBuy(input, events);
    if (input.cast && current.mode === "boat") {
      if (current.phase === "free") requestCast(events);
    }
    updateFishing(FIXED_DT, input, events);
    updateFish(FIXED_DT);
    syncDerived();
    return events;
  }

  function state(): SimState {
    return {
      ...current,
      player: { ...current.player },
      boat: { ...current.boat },
      bobber: { ...current.bobber },
      fish: { ...current.fish },
      cooler: current.cooler.map((record) => ({ ...record })),
      upgrades: { ...current.upgrades },
      shop: {
        ...current.shop,
        items: current.shop.items.map((item) => ({ ...item }))
      },
      lastCatch: current.lastCatch ? { ...current.lastCatch } : null,
      prompt: current.prompt ? { ...current.prompt } : null
    };
  }

  function placeBoat(x: number, z: number, heading: number): void {
    current.mode = "boat";
    current.phase = "free";
    current.phaseTime = 0;
    current.castQueued = false;
    current.reel = 0;
    current.tension = 0;
    current.bobber = { x, y: WATER_Y, z, visible: false, dip: 0 };
    current.boat = { x, z, heading: wrapAngle(heading), speed: 0, slip: 0, throttle: 0, steer: 0, turn: 0 };
    current.player = seatPosition(current.boat);
    current.docked = false;
    current.inLagoon = isInLagoon(current.boat);
    modeTime = 0;
    approachStarted = false;
    waitingHinted = false;
    jumped = false;
    reelSoundActive = false;
    hookBuffered = false;
    current.rngDraws = rng.count;
    refreshShopItems();
    updatePromptAndObjective();
  }

  function beginDemo(): void {
    current.mode = "boat";
    current.phase = "free";
    current.phaseTime = 0;
    current.castQueued = false;
    current.reel = 0;
    current.tension = 0;
    current.bobber.visible = false;
    current.bait = Math.max(current.bait, TUNING.startingBait);
    approachStarted = false;
    waitingHinted = false;
    jumped = false;
    reelSoundActive = false;
    hookBuffered = false;
    placeBoat(WORLD.demoBoat.x, WORLD.demoBoat.z, WORLD.demoBoat.heading);
    current.player = seatPosition(current.boat);
    routeAngle = 0;
    fishStateTime = 0;
    setRouteFish();
    current.notice = "Echo Lagoon demo — cast when ready.";
    current.noticeTime = TUNING.noticeDuration;
    syncDerived();
  }

  reset(seed);
  updatePromptAndObjective();
  return { state, step, reset, placeBoat, beginDemo };
}

export const createTideboundSim = createSim;
