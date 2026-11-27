// §6.1 signature framing: at the step the leap field flips onto the longest gap, the runner the route DRAWS (sim
// position + the hero pose from hero-pose.ts on the real rig skeleton) projects inside the camera view the route
// uses (camera.rigs.follow2d + the lift layer from scene.ts), in the lower-middle of the frame. Before the fix the
// paid jump clip's baked 2.8 hip-height rise stacked on the sim arc and the drawn body left the top of the frame.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { camera, type AuraCameraPose, type AuraCameraRigContext } from "@aura3d/engine";
import { createHumanoidDriver, parseGlbJson, readIdolSkeleton } from "@aura3d/engine/animation";
import { createHeroPoser, HERO_HEIGHT } from "../../../apps/showcase-skyline-runner/src/hero-pose";
import { autoplayInput, createRunSim, FIXED_STEP, gapLeapAt, LONGEST_GAP } from "../../../apps/showcase-skyline-runner/src/run-sim";
import { createRunnerMotion } from "../../../apps/showcase-skyline-runner/src/runner-motion";
import { liftSideCameraPose, SIDE_CAMERA } from "../../../apps/showcase-skyline-runner/src/scene";
import { playerYawForFacing } from "../../../apps/showcase-skyline-runner/src/facing";

const ASPECT = 16 / 9;
const GLB = join(__dirname, "../../../apps/showcase-skyline-runner/public/aura-assets/skylineRunnerA.75d6cbdf.glb");

/** NDC of a world point for a look-at perspective pose (up +Y, no roll). */
function project(pose: AuraCameraPose, p: readonly [number, number, number]): [number, number] {
  const f = norm(sub(pose.target, pose.position));
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const d = sub(p, pose.position);
  const z = dot(d, f);
  const t = Math.tan(((pose.fov * Math.PI) / 180) / 2);
  return [dot(d, r) / (z * t * ASPECT), dot(d, u) / (z * t)];
}
type V = readonly [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

describe("skyline-runner signature framing (§6.1)", () => {
  it("at the signature step the drawn runner is mid-leap, inside the view, in the lower-middle of the frame", () => {
    const driver = createHumanoidDriver(readIdolSkeleton(parseGlbJson(readFileSync(GLB))));
    const sim = createRunSim();
    const motion = createRunnerMotion();
    const poser = createHeroPoser();
    const rig = camera.rigs.follow2d({ target: "skyline-player", distance: SIDE_CAMERA.distance, lead: SIDE_CAMERA.lookAhead, fov: SIDE_CAMERA.fov, deadZone: { x: 0.3, y: 0.5 } });
    let pose: AuraCameraPose = { position: [0, 0, SIDE_CAMERA.distance], target: [0, 0, 0], up: [0, 1, 0], roll: 0, fov: SIDE_CAMERA.fov, near: 0.05, far: 100 };
    let last = { x: sim.state.player.x, y: sim.state.player.y };
    let signature: { joints: [number, number][]; feet: number; head: number; beat: string } | null = null;
    // Model-space joints of the rig scale to world by the fitted height (rig rest height ~0.86 model units at the clips' 1.75 m).
    const rest = driver.modelPositions({ rotations: {} });
    const restTop = Math.max(...Object.values(rest).map((v) => v[1]));
    const scale = (HERO_HEIGHT * 0.95) / restTop;
    let previousLongest = false;
    for (let f = 0; f < 6000 && sim.state.status !== "completed" && !signature; f += 1) {
      const s = sim.step(autoplayInput(sim.state));
      const frame = motion.update(s, FIXED_STEP);
      const drawn = poser.update(frame, FIXED_STEP);
      const p = s.player;
      const ctx = {
        dt: FIXED_STEP, time: s.time, aspect: ASPECT, previous: pose,
        subject: () => ({ position: [p.x, p.y, 0], velocity: [(p.x - last.x) / FIXED_STEP, (p.y - last.y) / FIXED_STEP, 0], forward: [Math.sin(playerYawForFacing(p.facing)), 0, Math.cos(playerYawForFacing(p.facing))], bounds: { min: [p.x - 0.3, p.y, -0.2], max: [p.x + 0.3, p.y + HERO_HEIGHT, 0.2] } }),
        probe: {} as never
      } as unknown as AuraCameraRigContext;
      pose = rig.update(ctx) as AuraCameraPose;
      last = { x: p.x, y: p.y };
      const longest = gapLeapAt(p)?.id === LONGEST_GAP.id;
      if (longest && !previousLongest) {
        const view = liftSideCameraPose(pose);
        const joints = Object.values(driver.modelPositions(drawn)).map((j) => project(view, [p.x + j[2] * scale * p.facing, p.y + j[1] * scale, 0]));
        const ys = joints.map((j) => j[1]);
        signature = { joints, feet: Math.min(...ys), head: Math.max(...ys), beat: frame.beat };
      }
      previousLongest = longest;
    }
    expect(signature, "the longest-gap leap fires").not.toBeNull();
    const sig = signature!;
    console.log(`signature beat=${sig.beat} feet ndcY=${sig.feet.toFixed(3)} head ndcY=${sig.head.toFixed(3)}`);
    expect(["jump", "doubleJump", "glide", "fall"]).toContain(sig.beat);
    // Every drawn joint inside the view.
    for (const [x, y] of sig.joints) {
      expect(Math.abs(x)).toBeLessThan(0.9);
      expect(Math.abs(y)).toBeLessThan(0.9);
    }
    // Lower-middle: horizontally in the middle third, the body centre below the frame centre line's upper band.
    const cx = sig.joints.reduce((a, j) => a + j[0], 0) / sig.joints.length;
    expect(Math.abs(cx)).toBeLessThan(1 / 3);
    expect((sig.feet + sig.head) / 2).toBeLessThan(0.2);
    expect(sig.feet).toBeGreaterThan(-0.75);
  });
});
