// Pure Bank Shot camera controller (src/camera-rig.ts): clamps, clearance, damping,
// aim-coupled vs independent look, re-centre and the post-shot viewing pose.
import { describe, expect, it } from "vitest";
import {
  DISTANCE_MIN,
  FOV_MAX,
  HALL_OBSTACLES,
  LANDSCAPE_FRAMING,
  PITCH_MAX_DEG,
  PITCH_MIN_DEG,
  PORTRAIT_FRAMING,
  ROOM_BOX,
  SHOT_PITCH_DEG,
  TABLE_EYE_MIN_Y,
  angleDelta,
  createBankCamera,
  lampOccludes,
  overTable,
  rayToPlane,
  springDamp,
  type CameraInputs,
  type CameraPhase
} from "../../src/camera-rig";

const DEG = Math.PI / 180;
const inputs = (o: Partial<CameraInputs> & { phase?: CameraPhase } = {}): CameraInputs => ({
  aimAngle: 0, phase: "aim", focusX: -0.7, focusZ: 0, shotX: 0, shotZ: 0, aspect: 16 / 9, ...o
});
const settle = (cam: ReturnType<typeof createBankCamera>, inp: CameraInputs, seconds = 3) => {
  for (let t = 0; t < seconds; t += 1 / 60) cam.update(1 / 60, inp);
  return cam.snapshot();
};
const inRoom = (p: readonly number[]) =>
  p[0]! >= ROOM_BOX.minX - 1e-9 && p[0]! <= ROOM_BOX.maxX + 1e-9 &&
  p[1]! >= ROOM_BOX.minY - 1e-9 && p[1]! <= ROOM_BOX.maxY + 1e-9 &&
  p[2]! >= ROOM_BOX.minZ - 1e-9 && p[2]! <= ROOM_BOX.maxZ + 1e-9;

describe("bank camera clamps", () => {
  it("clamps pitch between rail height and near overhead", () => {
    const cam = createBankCamera();
    cam.pitchBy(-100000);
    expect(settle(cam, inputs()).pitchDeg).toBeCloseTo(PITCH_MIN_DEG, 3);
    cam.pitchBy(100000);
    expect(settle(cam, inputs()).pitchDeg).toBeCloseTo(PITCH_MAX_DEG, 3);
  });

  it("clamps zoom between a tight cue-ball view and the whole-table distance", () => {
    const cam = createBankCamera();
    cam.zoomBy(0.0001);
    expect(settle(cam, inputs()).distance).toBeCloseTo(DISTANCE_MIN, 3);
    cam.zoomBy(1e6);
    expect(settle(cam, inputs()).distance).toBeCloseTo(LANDSCAPE_FRAMING.maxDistance, 3);
    cam.zoomBy(Number.NaN);
    cam.zoomBy(-2);
    expect(settle(cam, inputs()).distance).toBeCloseTo(LANDSCAPE_FRAMING.maxDistance, 3);
  });

  it("portrait gets a wider FOV and a longer default distance", () => {
    const land = createBankCamera({ aspect: 16 / 9 });
    const port = createBankCamera({ aspect: 390 / 844 });
    const a = land.update(0, inputs()), fovA = a.fov;
    const b = port.update(0, inputs({ aspect: 390 / 844 }));
    expect(b.fov).toBeGreaterThan(fovA);
    expect(b.fov).toBeCloseTo(PORTRAIT_FRAMING.fov, 9);
    expect(port.snapshot().distance).toBeGreaterThan(land.snapshot().distance);
  });

  it("keeps the eye inside the room and above the rail over the table for every heading, pitch and zoom", () => {
    for (const pitch of [PITCH_MIN_DEG, 30, PITCH_MAX_DEG]) {
      for (const zoom of [1e-6, 1e6]) {
        for (let yawDeg = 0; yawDeg < 360; yawDeg += 15) {
          for (const focus of [[-0.7, 0], [1.25, 0.65], [-1.25, -0.65], [0, 0.6]] as const) {
            const cam = createBankCamera();
            cam.zoomBy(zoom);
            cam.setGoal({ pitchDeg: pitch, snap: true });
            const inp = inputs({ aimAngle: yawDeg * DEG, focusX: focus[0], focusZ: focus[1] });
            const pose = cam.update(0, inp);
            for (let i = 0; i < 20; i += 1) cam.update(1 / 60, inp);
            const eye = pose.position;
            expect(inRoom(eye), `eye ${eye} yaw ${yawDeg} pitch ${pitch}`).toBe(true);
            if (overTable(eye[0], eye[2])) expect(eye[1]).toBeGreaterThanOrEqual(TABLE_EYE_MIN_Y - 1e-9);
            expect(Number.isFinite(eye[0] + eye[1] + eye[2])).toBe(true);
          }
        }
      }
    }
  });
});

describe("bank camera clearance", () => {
  it("widens the FOV when the hall pins the eye closer than the requested zoom", () => {
    const cam = createBankCamera();
    cam.zoomBy(1e6);
    cam.setGoal({ pitchDeg: PITCH_MAX_DEG, snap: true });
    const pose = cam.update(0, inputs({ focusX: 0, focusZ: 0 }));
    const solved = Math.hypot(pose.position[0] - pose.target[0], pose.position[1] - pose.target[1], pose.position[2] - pose.target[2]);
    expect(solved).toBeLessThan(LANDSCAPE_FRAMING.maxDistance - 0.5); // the ceiling stops it
    expect(pose.fov).toBeGreaterThan(LANDSCAPE_FRAMING.fov + 10);
    expect(pose.fov).toBeLessThanOrEqual(FOV_MAX);
  });

  it("pulls the eye in front of the lounge chair instead of through it", () => {
    // Cue ball near the north-east corner, aiming away from the chair corner so the eye swings back toward it.
    const chair = HALL_OBSTACLES[0]!;
    const fx = 1.2, fz = -0.6;
    const away = Math.atan2(fz - chair.z, fx - chair.x);
    const cam = createBankCamera();
    cam.zoomBy(1e6);
    cam.setGoal({ pitchDeg: PITCH_MIN_DEG, snap: true });
    const inp = inputs({ aimAngle: away, focusX: fx, focusZ: fz });
    cam.update(0, inp);
    const snap = settle(cam, inp, 1);
    expect(snap.clearance).not.toBe("clear");
    // Not inside the padded chair box (rotated): distance from its centre beyond its smaller half-extent.
    const eye = snap.eye;
    expect(Math.hypot(eye[0] - chair.x, eye[2] - chair.z)).toBeGreaterThan(0.45);
  });

  it("reports the lamp canopy whenever the eye or sightline passes near it", () => {
    expect(lampOccludes([0, 1.5, 0.1], [0, 0.035, 0])).toBe(true); // overhead, through the canopy
    expect(lampOccludes([0.9, 1.1, 0.5], [-0.7, 0.035, 0])).toBe(true); // beside the canopy
    expect(lampOccludes([-2.5, 0.4, 0], [-0.7, 0.035, 0])).toBe(false); // low behind the head rail
    // Eye level with the canopy 1.5 m off its centre, looking at the cloth under it: the canopy is in the frame.
    expect(lampOccludes([-1.5, 1.0, 0], [0, 0.035, 0], 42, 16 / 9)).toBe(true);
    // Same eye looking away from the lamp: not in view.
    expect(lampOccludes([-1.5, 1.0, 0], [-2.8, 0.035, 0], 42, 16 / 9)).toBe(false);
    const cam = createBankCamera();
    cam.setGoal({ pitchDeg: PITCH_MAX_DEG, snap: true });
    cam.update(0, inputs({ focusX: 0, focusZ: 0 }));
    expect(cam.lampOccluding).toBe(true);
  });
});

describe("bank camera damping", () => {
  it("springDamp halves the gap every halflife and converges without overshoot", () => {
    expect(springDamp(0, 1, 0.2, 0.2)).toBeCloseTo(0.5, 9);
    let x = 0;
    for (let i = 0; i < 600; i += 1) { const nx = springDamp(x, 1, 0.1, 1 / 60); expect(nx).toBeGreaterThanOrEqual(x); x = nx; }
    expect(x).toBeCloseTo(1, 6);
    expect(springDamp(3, 1, 0.1, 0)).toBe(3);
  });

  it("moves every channel smoothly: no frame jumps more than a bounded step", () => {
    const cam = createBankCamera();
    cam.update(0, inputs());
    let prev = [...cam.pose.position];
    let maxStep = 0;
    // A brisk real drag: 200 px of pitch and a 0.4x pinch over 10 frames, while the aim swings 180 degrees in 1 s.
    for (let i = 0; i < 180; i += 1) {
      if (i < 10) { cam.pitchBy(20); cam.zoomBy(Math.pow(0.4, 1 / 10)); }
      cam.update(1 / 60, inputs({ aimAngle: Math.min(1, i / 60) * Math.PI }));
      const p = cam.pose.position;
      maxStep = Math.max(maxStep, Math.hypot(p[0] - prev[0]!, p[1] - prev[1]!, p[2] - prev[2]!));
      prev = [...p];
    }
    // A 180-degree swing in 1 s at ~2 m radius is ~0.1 m/frame of real orbit travel; a snap would be metres.
    expect(maxStep).toBeLessThan(0.2);
  });

  it("a one-frame impulse is eased, never snapped: the first frame covers under a quarter of the move", () => {
    const cam = createBankCamera();
    const start = settle(cam, inputs()).eye;
    cam.pitchBy(200);
    cam.update(1 / 60, inputs());
    const first = [...cam.pose.position];
    const end = settle(cam, inputs()).eye;
    const total = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    const step = Math.hypot(first[0]! - start[0], first[1]! - start[1], first[2]! - start[2]);
    expect(total).toBeGreaterThan(0.5);
    expect(step / total).toBeLessThan(0.25);
  });
});

describe("aim coupling and look", () => {
  it("aim-coupled: the camera heading follows the aim so the eye stays behind the cue ball", () => {
    for (const aim of [0, 1.2, Math.PI, -2.4]) {
      const cam = createBankCamera();
      const snap = settle(cam, inputs({ aimAngle: aim }));
      expect(Math.abs(angleDelta(snap.yawDeg * DEG, aim))).toBeLessThan(1e-3);
      const eye = snap.eye, t = snap.target;
      const back = (t[0] - eye[0]) * Math.cos(aim) + (t[2] - eye[2]) * Math.sin(aim);
      expect(back).toBeGreaterThan(0);
    }
  });

  it("an independent look moves the camera and leaves the aim unchanged", () => {
    const cam = createBankCamera();
    const aim = 0.4;
    settle(cam, inputs({ aimAngle: aim }));
    cam.lookBy(360, 0); // 90 degrees
    const snap = settle(cam, inputs({ aimAngle: aim }));
    expect(snap.mode).toBe("look");
    expect(snap.lookOffsetDeg).toBeCloseTo(90, 6);
    expect(angleDelta(aim, snap.yawDeg * DEG) / DEG).toBeCloseTo(90, 2);
  });

  it("re-centre eases back behind the cue line, and any aim change also re-centres", () => {
    const cam = createBankCamera();
    settle(cam, inputs({ aimAngle: 0 }));
    cam.lookBy(400, 0);
    settle(cam, inputs({ aimAngle: 0 }));
    cam.recenter();
    cam.update(1 / 60, inputs({ aimAngle: 0 }));
    expect(Math.abs(cam.snapshot().yawDeg)).toBeGreaterThan(50); // still easing, no snap
    expect(Math.abs(settle(cam, inputs({ aimAngle: 0 })).yawDeg)).toBeLessThan(0.05);
    cam.lookBy(-200, 0);
    settle(cam, inputs({ aimAngle: 0 }));
    const s = settle(cam, inputs({ aimAngle: 0.3 }));
    expect(s.lookOffsetDeg).toBe(0);
    expect(s.yawDeg).toBeCloseTo(0.3 / DEG, 2);
  });

  it("aim stays 360 degrees: the camera follows the aim across the +-pi seam without spinning the long way", () => {
    const cam = createBankCamera({ aimAngle: Math.PI - 0.05 });
    settle(cam, inputs({ aimAngle: Math.PI - 0.05 }));
    cam.update(1 / 60, inputs({ aimAngle: -Math.PI + 0.05 }));
    const yaw = cam.snapshot().yawDeg * DEG;
    expect(Math.abs(angleDelta(yaw, Math.PI))).toBeLessThan(0.1);
  });
});

describe("post-shot pose", () => {
  it("raises, opens up and tracks the balls, then returns behind the cue ball at the player's pitch and zoom", () => {
    const cam = createBankCamera();
    cam.pitchBy(-40); // player pitch 12
    cam.zoomBy(0.6);
    const aimSnap = settle(cam, inputs({ aimAngle: 0.2 }));
    const shot = settle(cam, inputs({ aimAngle: 0.2, phase: "shot", shotX: 0.8, shotZ: 0.3 }));
    expect(shot.pitchDeg).toBeGreaterThanOrEqual(SHOT_PITCH_DEG - 0.5);
    expect(shot.distance).toBeGreaterThan(aimSnap.distance);
    expect(shot.target[0]).toBeGreaterThan(0.3);
    // The return eases (first frame still far from the aim pose) and lands on the player's pitch/zoom.
    cam.update(1 / 60, inputs({ aimAngle: 0.2 }));
    expect(cam.snapshot().pitchDeg).toBeGreaterThan(aimSnap.pitchDeg + 10);
    const back = settle(cam, inputs({ aimAngle: 0.2 }), 4);
    expect(back.pitchDeg).toBeCloseTo(aimSnap.userPitchDeg, 1);
    expect(back.distance).toBeCloseTo(aimSnap.userDistance, 2);
    expect(back.target[0]).toBeCloseTo(-0.7, 2);
  });
});

describe("pointer ray onto the cloth", () => {
  it("the screen centre lands on the orbit target", () => {
    const cam = createBankCamera();
    const pose = settle(cam, inputs({ focusX: 0.3, focusZ: -0.2 }));
    const hit = rayToPlane(pose.eye, pose.target, LANDSCAPE_FRAMING.fov, 16 / 9, 0, 0, pose.target[1]);
    expect(hit!.x).toBeCloseTo(0.3, 4);
    expect(hit!.z).toBeCloseTo(-0.2, 4);
    // A point lower on screen is nearer the camera.
    const near = rayToPlane(pose.eye, pose.target, LANDSCAPE_FRAMING.fov, 16 / 9, 0, -0.5, pose.target[1])!;
    expect(Math.hypot(near.x - pose.eye[0], near.z - pose.eye[2])).toBeLessThan(Math.hypot(0.3 - pose.eye[0], -0.2 - pose.eye[2]));
  });
});
