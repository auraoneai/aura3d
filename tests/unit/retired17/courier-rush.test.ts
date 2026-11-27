// Courier Rush: the shift simulation the route mounts (src/shift-sim.ts),
// driven headlessly. The autoplay driver must clear a whole shift under the
// same collision rules a player has; every collider must be drawn and off
// the driven lanes; the dock runner plays real clips; and the authored
// scene passes its art direction (which also writes art/direction.audit.json).
import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { sampleHumanoidClip } from "@aura3d/engine/animation";
import { assetManifestLike, auditArtDirection, defineArtDirection, snapshotForAudit } from "@aura3d/game/art";
import direction from "../../../apps/showcase-courier-rush/art/direction";
import manifest from "../../../apps/showcase-courier-rush/aura.assets.json";
import { COURIER_CLIPS } from "../../../apps/showcase-courier-rush/src/art/courier-motion.generated";
import { createDispatchState, DELIVERY_COUNT } from "../../../apps/showcase-courier-rush/src/dispatch";
import { courierRunnerBeat, JOG_TRIGGER_DISTANCE, REACTION_SECONDS } from "../../../apps/showcase-courier-rush/src/runner-beat";
import { targetSite } from "../../../apps/showcase-courier-rush/src/dispatch";
import { buildCourierScene, VAN_BED, VAN_FITTED_SIZE, VAN_LEVEL_DROP, VAN_LEVEL_PITCH, VAN_SCALE } from "../../../apps/showcase-courier-rush/src/scene";
import { createShiftSim, planRoute, TRAFFIC_COUNT, type ShiftControls } from "../../../apps/showcase-courier-rush/src/shift-sim";
import {
  TRAFFIC_BODIES,
  TRAFFIC_PARTS,
  advanceWheelSpin,
  createTrafficMatrixBuffers,
  trafficPartColors,
  trafficPartCounts,
  trafficStyle,
  writeTrafficMatrices
} from "../../../apps/showcase-courier-rush/src/traffic-cars";
import {
  DOCK_POSTS,
  LAMP_COLLIDERS,
  STREET_SEGMENTS,
  TOWER_BOXES,
  ZONE_RADIUS,
  ZONE_SITES,
  distanceToSegment,
  JUNCTIONS,
  junctionAt
} from "../../../apps/showcase-courier-rush/src/zones";
import { BUSY_JUNCTION_MIN_TRAFFIC, junctionSignature } from "../../../apps/showcase-courier-rush/src/junction";
import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";

const DT = 1 / 60;
const IDLE: ShiftControls = { throttle: 0, brake: 0, steer: 0, handbrake: false, interact: false };

function runShift(maxSeconds = 240) {
  const sim = createShiftSim();
  const events: string[] = [];
  let t = 0;
  for (; t < maxSeconds && sim.dispatch.phase !== "shiftClear" && sim.dispatch.phase !== "shiftOver"; t += DT) {
    for (const e of sim.step(DT, IDLE, true).events) events.push(e.type);
  }
  return { sim, events, seconds: t };
}

describe("courier-rush shift (autoplay driver under player rules)", () => {
  it("clears all five deliveries inside their timers with no strikes", () => {
    const { sim, events, seconds } = runShift();
    expect(sim.dispatch.phase).toBe("shiftClear");
    expect(sim.dispatch.deliveriesCompleted).toBe(DELIVERY_COUNT);
    expect(events.filter((e) => e === "pickup")).toHaveLength(DELIVERY_COUNT);
    expect(events.filter((e) => e === "drop")).toHaveLength(DELIVERY_COUNT);
    expect(events).not.toContain("timerFail");
    expect(sim.dispatch.strikes).toBe(0);
    expect(seconds).toBeLessThan(120);
  });

  it("is deterministic: two runs give the same score and van pose", () => {
    const a = runShift();
    const b = runShift();
    expect(b.sim.dispatch.score).toBe(a.sim.dispatch.score);
    expect(b.sim.van).toEqual(a.sim.van);
  });

  it("never drives the van inside a tower block", () => {
    const sim = createShiftSim();
    for (let t = 0; t < 120 && (sim.dispatch.phase === "awaitingPickup" || sim.dispatch.phase === "carrying"); t += DT) {
      const { van } = sim.step(DT, IDLE, true);
      const inside = TOWER_BOXES.some((box) => van.x > box.minX && van.x < box.maxX && van.z > box.minZ && van.z < box.maxZ);
      expect(inside).toBe(false);
    }
  });

  it("routes along the street graph: a cross-town leg turns at the central crossing", () => {
    const west = ZONE_SITES.find((s) => s.id === "west-market-stand")!;
    expect(planRoute({ x: 2.4, z: -15.9 }, west)).toEqual([{ x: 0, z: 0 }, { x: west.x, z: west.z }]);
  });

  it("player input drives the van and a lamp hit costs a strike", () => {
    const sim = createShiftSim();
    const start = sim.van;
    for (let i = 0; i < 60; i += 1) sim.step(DT, { ...IDLE, throttle: 1 }, false);
    expect(Math.hypot(sim.van.x - start.x, sim.van.z - start.z)).toBeGreaterThan(2);
    const lamp = LAMP_COLLIDERS[0]!;
    sim.placeVan(lamp.x + 0.5, lamp.z, 0);
    const events = sim.step(DT, IDLE, false).events.map((e) => e.type);
    expect(events).toContain("strike");
    expect(sim.dispatch.strikes).toBe(1);
  });

  it("reset restores the shift opening", () => {
    const { sim } = runShift(20);
    sim.reset();
    expect(sim.dispatch).toEqual(createDispatchState());
    expect(sim.van.speed).toBe(0);
  });
});

describe("courier-rush colliders are drawn props off the driven lanes", () => {
  it("every lamp and dock post stands off the asphalt, outside every dock sensor and outside the towers", () => {
    for (const prop of [...LAMP_COLLIDERS, ...DOCK_POSTS]) {
      const nearestRoad = Math.min(...STREET_SEGMENTS.map((s) => distanceToSegment(s, prop.x, prop.z) - s.halfWidth));
      expect(nearestRoad, prop.id).toBeGreaterThan(0.3);
      for (const site of ZONE_SITES) expect(Math.hypot(prop.x - site.x, prop.z - site.z), `${prop.id} vs ${site.id}`).toBeGreaterThan(ZONE_RADIUS * 0.45);
      const inTower = TOWER_BOXES.some((b) => prop.x > b.minX && prop.x < b.maxX && prop.z > b.minZ && prop.z < b.maxZ);
      expect(inTower, prop.id).toBe(false);
    }
  });
});

describe("courier-rush van and runner", () => {
  it("seats the bed parcels on the measured cage floor inside the fitted van", () => {
    expect(VAN_BED.floorY).toBeGreaterThan(0.3 * VAN_FITTED_SIZE[1]);
    expect(VAN_BED.floorY).toBeLessThan(0.6 * VAN_FITTED_SIZE[1]);
    expect(Math.abs(VAN_BED.centerZ)).toBeLessThan(VAN_FITTED_SIZE[2] / 2);
  });

  it("plays a real clip for every runner beat, and every clip moves", () => {
    const dispatch = createDispatchState();
    const site = ZONE_SITES[0]!;
    const far = { x: site.x, z: site.z + 40 };
    expect(courierRunnerBeat(dispatch, null, far).clip).toBe("idle");
    expect(courierRunnerBeat(dispatch, null, far, Infinity, 0.4).beat).toBe("jog");
    const pickup = { type: "pickup" as const, zoneId: site.id };
    expect(courierRunnerBeat({ ...dispatch, phase: "carrying" }, pickup, far, 0.2).clip).toBe("pickup");
    expect(courierRunnerBeat({ ...dispatch, phase: "carrying" }, pickup, far, REACTION_SECONDS + 0.5).beat).toBe("wave");
    expect(courierRunnerBeat({ ...dispatch, phase: "shiftClear" }, { type: "drop", zoneId: site.id }, far).clip).toBe("celebrate");
    for (const name of ["idle", "run", "pickup", "dropoff", "celebrate"] as const) {
      const clip = COURIER_CLIPS[name];
      // Not frozen: some role turns more than 3 degrees from frame 0 somewhere in the clip.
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

describe("courier-rush art direction", () => {
  it("is valid, and the authored scene passes auditArtDirection (writes art/direction.audit.json)", () => {
    expect(() => defineArtDirection(direction)).not.toThrow();
    const authored = buildCourierScene().toJSON() as AuraApp["scene"];
    const snapshot = snapshotForAudit({ scene: authored } as unknown as AuraApp, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-courier-rush/art/direction.ts", { direction, snapshot, violations });
    const keys = snapshot.models.map((m) => m.assetKey);
    expect(keys).toEqual(expect.arrayContaining(["courierVanC", "courierParcel", "courierRunnerA"]));
    // Traffic is procedural (src/traffic-cars.ts): the shattered idol traffic GLBs are neither mounted nor admitted.
    for (const id of ["trafficSedan", "trafficHatch", "trafficTaxi"]) {
      expect(keys).not.toContain(id);
      expect(manifest.assets.map((a) => a.id)).not.toContain(id);
    }
    expect(keys).not.toContain("courierZoneAwning");
    expect(keys).not.toContain("courierZoneBollard");
    expect(snapshot.hasAmbient).toBe(false);
    expect(violations).toEqual([]);
  });
});

describe("courier-rush signature junction (§6.1 field)", () => {
  it("junctions are the street crossings the kit draws", () => {
    expect(JUNCTIONS.map((j) => [j.x, j.z])).toContainEqual([0, 0]);
    for (const j of JUNCTIONS) {
      expect(STREET_SEGMENTS.filter((s) => distanceToSegment(s, j.x, j.z) < 1e-6).length).toBeGreaterThanOrEqual(2);
    }
    expect(junctionAt(0, 0)?.id).toBe("main-street-nsxmain-street-ew");
    expect(junctionAt(0, 8)).toBeNull();
  });

  it("the busy flag needs the van in a junction box with two cars near, and the autoplay shift reaches it carrying a parcel", () => {
    const quiet = junctionSignature({ x: 0, z: 8 }, [{ x: 0, z: 9, courtesyStopped: false }, { x: 1, z: 9, courtesyStopped: false }]);
    expect(quiet).toEqual({ id: null, trafficNear: 0, busy: false });
    const one = junctionSignature({ x: 0, z: 0 }, [{ x: 3, z: 0, courtesyStopped: false }]);
    expect(one.busy).toBe(false);
    const sim = createShiftSim();
    let busyCarrying = -1;
    for (let t = 0; t < 240 && sim.dispatch.phase !== "shiftClear"; t += DT) {
      sim.step(DT, IDLE, true);
      const j = junctionSignature(sim.van, sim.traffic);
      if (j.busy) {
        expect(j.id).not.toBeNull();
        expect(j.trafficNear).toBeGreaterThanOrEqual(BUSY_JUNCTION_MIN_TRAFFIC);
        if (sim.dispatch.phase === "carrying" && busyCarrying < 0) busyCarrying = t;
      }
    }
    expect(busyCarrying).toBeGreaterThan(0);
  });
});

describe("courier-rush look defects (lead review of 1280-03-action)", () => {
  function sceneNames(): string[] {
    const names: string[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const n = node as { name?: unknown; children?: unknown[] };
      if (typeof n.name === "string") names.push(n.name);
      for (const child of n.children ?? []) walk(child);
    };
    for (const node of (buildCourierScene().toJSON() as { nodes: unknown[] }).nodes) walk(node);
    return names;
  }

  it("draws no kit street pole on the roads, no sky disc and no flat kit towers", () => {
    const names = sceneNames();
    for (const banned of [/street light pole/, /soft blue city glow dome/, /large moon over/, /city tower native instanced family/, /window column/]) {
      expect(names.filter((n) => banned.test(n)), String(banned)).toEqual([]);
    }
    expect(names).toEqual(expect.arrayContaining(["skyline lit windows", "skyline pink neon signage", "skyline cyan neon signage", "depot blade sign housing", "van contact shadow core"]));
  });

  it("authors only finite transforms (a NaN text offset fails the GPU mount)", () => {
    const bad: string[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const n = node as { name?: string; position?: unknown[]; rotation?: unknown[]; scale?: unknown; children?: unknown[] };
      for (const v of [...(n.position ?? []), ...(n.rotation ?? []), ...(Array.isArray(n.scale) ? n.scale : n.scale === undefined ? [] : [n.scale])]) {
        if (typeof v !== "number" || !Number.isFinite(v)) bad.push(String(n.name));
      }
      for (const child of n.children ?? []) walk(child);
    };
    for (const node of (buildCourierScene().toJSON() as { nodes: unknown[] }).nodes) walk(node);
    expect(bad).toEqual([]);
  });

  it("levels the nose-down source van so front and rear tyre bottoms share the contact plane", () => {
    // Measured tyre bottoms of assets/idol/courierVanC.glb: front (y 0, z 1.261), rear (y 0.234, z -1.253).
    const toGroup = (y: number, z: number) => (y * Math.cos(VAN_LEVEL_PITCH) - z * Math.sin(VAN_LEVEL_PITCH)) * VAN_SCALE - VAN_LEVEL_DROP;
    expect(Math.abs(toGroup(0, 1.261))).toBeLessThan(0.005);
    expect(Math.abs(toGroup(0.234, -1.253))).toBeLessThan(0.005);
  });

  it("keeps the dock runner on the pavement, clear of the van body, through a whole autoplay shift", () => {
    const sim = createShiftSim();
    let last: { type: "pickup" | "drop"; zoneId: string } | null = null;
    let lastAt = -Infinity, sec = 0, approachAt = Infinity, key = "";
    let worst = Infinity;
    for (let t = 0; t < 120 && sim.dispatch.phase !== "shiftClear"; t += DT) {
      const r = sim.step(DT, IDLE, true);
      sec += DT;
      for (const e of r.events) if (e.type === "pickup" || e.type === "drop") { last = { type: e.type, zoneId: e.zoneId }; lastAt = sec; }
      const site = targetSite(sim.dispatch);
      const legKey = `${sim.dispatch.deliveryIndex}:${sim.dispatch.phase}`;
      if (legKey !== key) { key = legKey; approachAt = Infinity; }
      if (site && !Number.isFinite(approachAt) && Math.hypot(r.van.x - site.x, r.van.z - site.z) < JOG_TRIGGER_DISTANCE) approachAt = sec;
      const beat = courierRunnerBeat(sim.dispatch, last, r.van, sec - lastAt, sec - approachAt);
      if (!beat.siteId) continue;
      const nearestRoad = Math.min(...STREET_SEGMENTS.map((s) => distanceToSegment(s, beat.x, beat.z) - s.halfWidth));
      expect(nearestRoad, `${beat.beat} at ${beat.siteId}`).toBeGreaterThan(0.5);
      const dx = beat.x - r.van.x, dz = beat.z - r.van.z;
      const fwd = dx * Math.cos(r.van.heading) + dz * Math.sin(r.van.heading);
      const side = -dx * Math.sin(r.van.heading) + dz * Math.cos(r.van.heading);
      worst = Math.min(worst, Math.hypot(Math.max(0, Math.abs(fwd) - VAN_FITTED_SIZE[2] / 2), Math.max(0, Math.abs(side) - VAN_FITTED_SIZE[0] / 2)));
    }
    // Runner centre stays at least 0.8 m outside the fitted van body at every dock, so no stop reads as the van hitting a person.
    expect(worst).toBeGreaterThan(0.8);
  });
});

describe("courier-rush procedural traffic (§7.8)", () => {
  function nodesByName(): Map<string, { instances?: unknown[]; material?: { name?: string } }> {
    const map = new Map<string, { instances?: unknown[]; material?: { name?: string } }>();
    for (const node of (buildCourierScene().toJSON() as { nodes: { name?: string }[] }).nodes) if (node.name) map.set(node.name, node as never);
    return map;
  }

  it("builds three multi-part body styles from instanced nodes, one per part material", () => {
    expect(new Set(Array.from({ length: TRAFFIC_COUNT }, (_, i) => trafficStyle(i)))).toEqual(new Set(["hatchback", "sedan", "boxVan"]));
    const nodes = nodesByName();
    const counts = trafficPartCounts(TRAFFIC_COUNT);
    const materials = new Set<string>();
    for (const part of TRAFFIC_PARTS) {
      const node = nodes.get(`traffic car ${part.key}`);
      expect(node, part.key).toBeDefined();
      expect(node!.instances).toHaveLength(counts[part.key]);
      materials.add(String(node!.material?.name));
    }
    // Paint (body and cargo panel), glass, chrome, rubber, rim, trim, and the head and tail lamps.
    expect(materials.size).toBe(TRAFFIC_PARTS.length);
    expect(new Set(trafficPartColors("lamp", TRAFFIC_COUNT))).toEqual(new Set(["#fff1c4", "#ff2a2a"]));
    expect(trafficPartColors("paint", TRAFFIC_COUNT)).toHaveLength(counts.paint);
    for (const body of Object.values(TRAFFIC_BODIES)) {
      expect(body.hubs).toHaveLength(4);
      for (const key of ["paint", "glass", "chrome", "headLamp", "tailLamp"] as const) expect(body.parts.some((p) => p.key === key), `${body.style} ${key}`).toBe(true);
      // Wheels touch the road: hub height equals the rolling radius.
      for (const hub of body.hubs) expect(hub[1]).toBeCloseTo(body.wheelRadius, 6);
    }
  });

  it("spins each wheel about its own hub: the hub stays put while the tyre rolls", () => {
    const pose = { x: 3, y: 0.144, z: -7, yaw: 0.6, spin: 0 };
    const a = createTrafficMatrixBuffers(TRAFFIC_COUNT);
    const b = createTrafficMatrixBuffers(TRAFFIC_COUNT);
    const cars = Array.from({ length: TRAFFIC_COUNT }, () => pose);
    writeTrafficMatrices(cars, a);
    writeTrafficMatrices(cars.map((c) => ({ ...c, spin: 1.1 })), b);
    for (let i = 0; i < a.tyre.length / 16; i += 1) {
      const o = i * 16;
      // Translation (the hub) unchanged; the rotation columns changed.
      for (const k of [12, 13, 14]) expect(b.tyre[o + k]).toBeCloseTo(a.tyre[o + k]!, 6);
      expect(Math.abs(b.tyre[o]! - a.tyre[o]!) + Math.abs(b.tyre[o + 1]! - a.tyre[o + 1]!) + Math.abs(b.tyre[o + 2]! - a.tyre[o + 2]!)).toBeGreaterThan(0.05);
      // Axle column (cylinder +Y) is horizontal and across the car: perpendicular to the nose (sin yaw, 0, cos yaw).
      const ax = [a.tyre[o + 4]!, a.tyre[o + 5]!, a.tyre[o + 6]!];
      expect(Math.abs(ax[1]!)).toBeLessThan(1e-6);
      expect(Math.abs(ax[0]! * Math.sin(pose.yaw) + ax[2]! * Math.cos(pose.yaw))).toBeLessThan(1e-6);
    }
    // Forward motion rolls forward, and the drawn rate is capped so it never strobes.
    expect(advanceWheelSpin(0, Math.sin(0.6) * 0.1, Math.cos(0.6) * 0.1, 0.6, 0.32, 1 / 60)).toBeGreaterThan(0);
    expect(advanceWheelSpin(0, Math.sin(0.6) * 5, Math.cos(0.6) * 5, 0.6, 0.32, 1 / 60)).toBeLessThanOrEqual(24 / 60 + 1e-9);
  });
});

