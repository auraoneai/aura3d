// PRD §8.1.3: the graded hold after touchdown freezes the sortie, so the drawn
// prop, plane and chase heading must still advance with dt (landed-motion.ts).
import { describe, expect, it } from "vitest";
import { FLIGHT_DT } from "../../src/gameplay/flight";
import { PatrolSortie } from "../../src/gameplay/sortie";
import {
  cameraSwing,
  createLandedMotion,
  landedPose,
  leavePad,
  PROP_IDLE_RAD_PER_SECOND,
  PROP_IDLE_REDUCED_RAD_PER_SECOND,
  stepFlying,
  stepLanded,
  SWING_RETURN_SECONDS,
  TAXI_STOP_DISTANCE
} from "../../src/landed-motion";

const IDLE = { pitchUp: false, pitchDown: false, rollLeft: false, rollRight: false, yawLeft: false, yawRight: false, throttleUp: false, throttleDown: false };

function flyToGrade(reducedMotion = false) {
  const sortie = new PatrolSortie(1);
  const motion = createLandedMotion(reducedMotion);
  for (let n = 0; n < 20000 && sortie.active; n += 1) {
    sortie.step(IDLE, false, true);
    stepFlying(motion, FLIGHT_DT, sortie.flight.throttle);
  }
  expect(sortie.state).toBe("graded");
  return { sortie, motion };
}

const yawOf = (v: readonly number[]) => Math.atan2(v[2]!, v[0]!);

describe("landed motion during the graded hold", () => {
  it("prop angle, taxi position, nose attitude and camera heading all advance with dt while the sim is frozen", () => {
    const { sortie, motion } = flyToGrade();
    const f = sortie.flight;
    const frozen = { position: [...f.position], forward: [...f.forward] };
    let prev = landedPose(motion, f.position, f.forward, f.up);
    let prevProp = motion.propAngle;
    // 4 s graded hold in 50 ms slices (the burst cadence).
    for (let i = 0; i < 80; i += 1) {
      stepLanded(motion, 0.05, f.speed);
      const pose = landedPose(motion, f.position, f.forward, f.up);
      const propStep = (motion.propAngle - prevProp + Math.PI * 4) % (Math.PI * 2);
      expect(propStep).toBeGreaterThan(0.3); // >= 6 rad/s: visibly turning every 50 ms
      expect(propStep).toBeLessThan(Math.PI / 2); // never a strobe
      const camStep = Math.abs(yawOf(pose.cameraForward) - yawOf(prev.cameraForward));
      expect(camStep).toBeGreaterThan(0.004); // chase heading keeps moving the frame
      prev = pose;
      prevProp = motion.propAngle;
    }
    // The sim itself did not move: the motion is presentation over a frozen state.
    expect([...f.position]).toEqual(frozen.position);
    expect([...f.forward]).toEqual(frozen.forward);
    const end = landedPose(motion, f.position, f.forward, f.up);
    const rolled = Math.hypot(end.position[0] - f.position[0], end.position[2] - f.position[2]);
    expect(rolled).toBeGreaterThan(TAXI_STOP_DISTANCE * 0.99);
    expect(rolled).toBeLessThanOrEqual(TAXI_STOP_DISTANCE + 1e-9);
    expect(Math.abs(end.forward[1])).toBeLessThan(1e-9); // nose settled level
    expect(motion.propRate).toBeCloseTo(PROP_IDLE_RAD_PER_SECOND, 0); // wound down to idle
    // Swing is only toward the sea (south, +Z eye => camera forward -Z component grows).
    expect(cameraSwing(motion)).toBeLessThan(0);
  });

  it("is frame-rate independent across 60, 120 and 144 Hz", () => {
    const angles = [60, 120, 144].map((hz) => {
      const { sortie, motion } = flyToGrade();
      for (let i = 0; i < hz * 2; i += 1) stepLanded(motion, 1 / hz, sortie.flight.speed);
      return { swing: cameraSwing(motion), taxi: landedPose(motion, sortie.flight.position, sortie.flight.forward, sortie.flight.up).position };
    });
    for (const a of angles.slice(1)) {
      expect(a.swing).toBeCloseTo(angles[0]!.swing, 6);
      expect(a.taxi[0]).toBeCloseTo(angles[0]!.taxi[0], 6);
    }
  });

  it("reduced motion keeps a slower idle prop and drops the camera swing", () => {
    const { sortie, motion } = flyToGrade(true);
    for (let i = 0; i < 80; i += 1) stepLanded(motion, 0.05, sortie.flight.speed);
    expect(cameraSwing(motion)).toBe(0);
    expect(motion.propRate).toBeCloseTo(PROP_IDLE_REDUCED_RAD_PER_SECOND, 0);
  });

  it("the swing glides back to the chase heading over preflight instead of snapping", () => {
    const { sortie, motion } = flyToGrade();
    for (let i = 0; i < 80; i += 1) stepLanded(motion, 0.05, sortie.flight.speed);
    const atReset = cameraSwing(motion);
    leavePad(motion, true);
    expect(cameraSwing(motion)).toBeCloseTo(atReset, 9);
    let prev = atReset;
    for (let t = 0; t < SWING_RETURN_SECONDS + 0.1; t += FLIGHT_DT) {
      stepFlying(motion, FLIGHT_DT, 0.5);
      const now = cameraSwing(motion);
      expect(Math.abs(now - prev)).toBeLessThan(Math.abs(atReset) * FLIGHT_DT / SWING_RETURN_SECONDS + 1e-9);
      prev = now;
    }
    expect(cameraSwing(motion)).toBe(0);
  });
});
