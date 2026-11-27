// Gravity Post simulation: canonical dispatch docks every contract (objective /
// win), capture rule, failure states, deterministic reset, and route traffic
// staying out of the pod's flight path.
import { describe, expect, it } from "vitest";
import { CONTRACTS, STATIONS, WELL_BODIES, stationById, stationPosition } from "../../src/gameplay/contracts";
import { createPodRuntime, DOCK_SENSOR_RADIUS, evaluateCapture, headingToStation, launch, resetPodForContract, updateCoast, type PodRuntimeState } from "../../src/gameplay/pod";
import { CANONICAL_DRAGS, launchFromDrag } from "../../src/gameplay/dispatch";
import { SHIFT_FAIL_LIMIT, scoreContract } from "../../src/gameplay/scoring";
import { FIXED_DT } from "../../src/gameplay/wells";
import { mailBuoyPose, serviceDronePose, SERVICE_DRONE_LIFT } from "../../src/gameplay/traffic";

function fly(contractIndex: number, drag: { dx: number; dy: number }, warp = true) {
  const contract = CONTRACTS[contractIndex]!;
  const pod = createPodRuntime(contract.originStationId, contract.tuning.strengthScale);
  resetPodForContract(pod, contract);
  const shot = launchFromDrag(drag.dx, drag.dy)!;
  launch(pod, shot.dir, shot.speed);
  const dest = stationPosition(stationById(contract.destinationStationId));
  const path: [number, number][] = [];
  for (let frame = 0; frame < 60 * 60 && pod.state === "coasting"; frame += 1) {
    let remaining = 1 / 60;
    const quantum = warp ? FIXED_DT / 8 : FIXED_DT;
    while (remaining > 1e-9 && pod.state === "coasting") {
      const slice = Math.min(remaining, quantum);
      remaining -= slice;
      updateCoast({ pod, contract, bodies: WELL_BODIES, dt: slice, warpActive: warp });
      path.push([pod.kinematic.position[0], pod.kinematic.position[1]]);
      if (pod.state === "coasting" && Math.hypot(pod.kinematic.position[0] - dest[0], pod.kinematic.position[1] - dest[1]) <= DOCK_SENSOR_RADIUS) {
        evaluateCapture(pod, contract, contract.destinationStationId);
      }
    }
  }
  return { pod, path };
}

describe("dispatch campaign (objective, win, determinism)", () => {
  it("the canonical autoplay drag docks every contract", () => {
    expect(CANONICAL_DRAGS).toHaveLength(CONTRACTS.length);
    let score = 0;
    for (let i = 0; i < CONTRACTS.length; i += 1) {
      const { pod } = fly(i, CANONICAL_DRAGS[i]!);
      expect(pod.state, `${CONTRACTS[i]!.id}`).toBe("docked");
      score += scoreContract({ propellant: pod.propellant, distanceToCore: 0, dockRadius: DOCK_SENSOR_RADIUS, assists: pod.assists, bonusBodyHit: false }).total;
    }
    expect(score).toBeGreaterThan(0);
  });
  it("replaying the same drag reproduces the same trajectory (deterministic reset)", () => {
    const a = fly(2, CANONICAL_DRAGS[2]!);
    const b = fly(2, CANONICAL_DRAGS[2]!);
    expect(b.path).toEqual(a.path);
  });
  it("a tiny drag does not launch; a wrong launch fails the contract (fail state)", () => {
    expect(launchFromDrag(1, 2)).toBeNull();
    const { pod } = fly(0, { dx: 120, dy: 120 });
    expect(pod.state).toBe("lost");
    expect(SHIFT_FAIL_LIMIT).toBeGreaterThan(0);
  });
  it("capture rule: slow arrivals dock, fast arrivals bounce off the sensor", () => {
    const contract = CONTRACTS[0]!;
    const make = (speed: number): PodRuntimeState => {
      const pod = createPodRuntime(contract.originStationId, 1);
      resetPodForContract(pod, contract);
      const dest = stationPosition(stationById(contract.destinationStationId));
      pod.state = "coasting";
      pod.kinematic.position = [dest[0] + 0.2, dest[1]];
      pod.kinematic.velocity = [-speed, 0];
      return pod;
    };
    expect(evaluateCapture(make(contract.captureLimit * 0.5), contract, contract.destinationStationId).docked).toBe(true);
    const fast = make(contract.captureLimit * 2);
    expect(evaluateCapture(fast, contract, contract.destinationStationId).docked).toBe(false);
    expect(fast.state).toBe("coasting");
  });
});

describe("route traffic (buoys, service drones)", () => {
  it("each station has a buoy outside its dock sensor and off every planet", () => {
    for (const station of STATIONS) {
      const b = mailBuoyPose(station, 3.2);
      const [sx, sz] = stationPosition(station);
      expect(Math.hypot(b.x - sx, b.z - sz)).toBeGreaterThan(DOCK_SENSOR_RADIUS * 0.9);
      for (const body of WELL_BODIES) expect(Math.hypot(b.x - body.position[0], b.z - body.position[1])).toBeGreaterThan(body.visualRadius);
    }
  });
  it("service drones orbit above the play plane (never in the pod's path) and move over time", () => {
    const station = STATIONS[0]!;
    const a = serviceDronePose(station, 0, 0);
    const b = serviceDronePose(station, 0, 0.5);
    expect(a.lift).toBeGreaterThan(SERVICE_DRONE_LIFT - 0.05);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.05);
    // Heading follows the orbit tangent: yaw changes with the orbit angle.
    expect(a.yaw).not.toBeCloseTo(b.yaw, 2);
  });
});

describe("heading-to-station evidence (signature: capsule curving through a chained assist toward a lit station)", () => {
  it("GP-CON-3 chains two assists, swings off the station after the first, and is heading to it after the second", () => {
    const i = CONTRACTS.findIndex((c) => c.id === "GP-CON-3");
    const contract = CONTRACTS[i]!;
    const pod = createPodRuntime(contract.originStationId, contract.tuning.strengthScale);
    resetPodForContract(pod, contract);
    const shot = launchFromDrag(CANONICAL_DRAGS[i]!.dx, CANONICAL_DRAGS[i]!.dy)!;
    launch(pod, shot.dir, shot.speed);
    const dest = stationPosition(stationById(contract.destinationStationId));
    let awayAfterFirst = false, headingAfterSecond = false;
    for (let frame = 0; frame < 3600 && pod.state === "coasting"; frame += 1) {
      updateCoast({ pod, contract, bodies: WELL_BODIES, dt: 1 / 60, warpActive: false });
      const heading = headingToStation(pod, contract);
      if (pod.assists.size === 1 && !heading) awayAfterFirst = true;
      if (pod.assists.size >= 2 && heading) headingAfterSecond = true;
      if (pod.state === "coasting" && Math.hypot(pod.kinematic.position[0] - dest[0], pod.kinematic.position[1] - dest[1]) <= DOCK_SENSOR_RADIUS) evaluateCapture(pod, contract, contract.destinationStationId);
    }
    expect(pod.assists.size).toBeGreaterThanOrEqual(2);
    expect(awayAfterFirst).toBe(true);
    expect(headingAfterSecond).toBe(true);
    expect(pod.state).toBe("docked");
    expect(headingToStation(pod, contract)).toBe(false); // only a coasting pod is heading anywhere
  });
});
