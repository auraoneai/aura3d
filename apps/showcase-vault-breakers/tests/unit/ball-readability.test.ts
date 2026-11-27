// Vault Breakers signature readability (§6.1 "vault door swinging open as multiball releases", §4.2.8).
// The real-GPU signature frame once read as "door opening, no ball": the multiball balls were drawn, but at
// ~9 px chrome inside the far vault mouth (z = -3.5) on a bright bed they did not read. These tests assert, from
// sim state through the route's frame clock, that every in-play ball at the multiball release (and through the
// following second) is drawn, projects inside the frame for the landscape and portrait table cameras, and has a
// clear sight line past the vault arch.
import { describe, expect, it } from "vitest";
import { BALL_RADIUS, createTableSimulation } from "../../src/gameplay/table";
import { FlipperController } from "../../src/gameplay/flippers";
import { VaultFlow } from "../../src/gameplay/ball-flow";
import { advanceVaultFrame, createVaultFrameClock } from "../../src/gameplay/frame-clock";
import { VaultAutopilot } from "../../src/gameplay/autopilot";
import {
  CAMERA_FOLLOW_LIMIT,
  lowestBallZ,
  tableCameraPose,
  VAULT_ARCH_CROWN,
  VAULT_PORTAL_TRIM,
  vaultPoseTransforms,
  type TableCameraPose
} from "../../src/scene";

type Vec3 = readonly [number, number, number];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/** Normalised screen position (0..1, y down) of a world point for a look-at perspective camera. */
function project(cam: TableCameraPose, aspect: number, p: Vec3): { x: number; y: number; depth: number } {
  const f = norm(sub(cam.target, cam.position));
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const d = sub(p, cam.position);
  const z = dot(d, f);
  const t = Math.tan((cam.fov * Math.PI) / 360);
  return { x: 0.5 + dot(d, r) / z / t / aspect / 2, y: 0.5 - dot(d, u) / z / t / 2, depth: z };
}

/** Does the segment a->b pass through the axis-aligned box (centre, full size), grown by `pad`? */
function segmentHitsBox(a: Vec3, b: Vec3, box: { readonly at: Vec3; readonly size: Vec3 }, pad: number): boolean {
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 3; i += 1) {
    const lo = box.at[i]! - box.size[i]! / 2 - pad, hi = box.at[i]! + box.size[i]! / 2 + pad;
    const d = b[i]! - a[i]!;
    if (Math.abs(d) < 1e-12) { if (a[i]! < lo || a[i]! > hi) return false; continue; }
    let ta = (lo - a[i]!) / d, tb = (hi - a[i]!) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

const VIEWS = [
  { label: "1280x720", aspect: 1280 / 720 },
  { label: "390x844", aspect: 390 / 844 }
] as const;

describe("vault-breakers ball readability at the signature moment", () => {
  it("every in-play multiball ball is drawn inside the frame with a clear sight line past the vault arch", () => {
    const sim = createTableSimulation();
    const flippers = new FlipperController(sim.flippers);
    const flow = new VaultFlow(flippers, sim);
    const clock = createVaultFrameClock(sim);
    // The seeded ?autoplay=1 run (main.ts stepFrames order) up to the real multiball release.
    const bot = new VaultAutopilot();
    const downTargets = new Set<string>();
    let released = false;
    for (let frame = 0; frame < 14_400 && !released; frame += 1) {
      if (flow.phase === "attract" || flow.phase === "await-serve") flow.serve(bot.serveCharge());
      for (const e of flow.drainEvents()) if (e.type === "target-down") downTargets.add(e.id);
      flippers.update(bot.update(sim, { downTargets, vaultOpen: flow.snapshot().vaultOpen }));
      for (const e of flow.update(1)) {
        if (e.type === "target-down") downTargets.add(e.id);
        if (e.type === "multiball-start") released = true;
      }
    }
    expect(released).toBe(true);
    let checkedFrames = 0;
    // The release frame and the next second at 60 Hz, drawn through the route's frame clock (alpha blend).
    for (let frame = 0; frame <= 60; frame += 1) {
      if (frame > 0) {
        flippers.update(bot.update(sim, { downTargets, vaultOpen: true }));
        advanceVaultFrame(clock, flow, 1 / 60 + (frame % 3 === 0 ? 0.004 : 0));
      }
      const transforms = vaultPoseTransforms(sim, 0.8, clock);
      const inPlay = sim.kinematics().filter((k) => k.state === "play");
      if (frame === 0) expect(inPlay.length).toBeGreaterThanOrEqual(3);
      const followZ = Math.max(-CAMERA_FOLLOW_LIMIT * 10, Math.min(CAMERA_FOLLOW_LIMIT * 10, lowestBallZ(transforms) ?? 0));
      for (const ball of inPlay) {
        const drawn = transforms.find((t) => t.name === `ball-${ball.index}`)!;
        expect(drawn.visible).toBe(true);
        for (const view of VIEWS) {
          for (const cam of [tableCameraPose(view.aspect, 0), tableCameraPose(view.aspect, followZ)]) {
            const s = project(cam, view.aspect, drawn.position);
            expect(s.depth).toBeGreaterThan(0);
            expect(s.x).toBeGreaterThan(0.02);
            expect(s.x).toBeLessThan(0.98);
            expect(s.y).toBeGreaterThan(0.02);
            expect(s.y).toBeLessThan(0.98);
            // Sight line from the lens to the ball's top must clear the arch crown and the portal trim.
            const top: Vec3 = [drawn.position[0], drawn.position[1] + BALL_RADIUS * 0.6, drawn.position[2]];
            expect(segmentHitsBox(cam.position, top, VAULT_ARCH_CROWN, 0.01), `${view.label} ball-${ball.index} under arch crown`).toBe(false);
            expect(segmentHitsBox(cam.position, top, VAULT_PORTAL_TRIM, 0.01), `${view.label} ball-${ball.index} under portal trim`).toBe(false);
          }
        }
      }
      checkedFrames += 1;
    }
    expect(checkedFrames).toBe(61);
  });

  it("the camera follow is small and tracks the lowest drawn ball", () => {
    const base = tableCameraPose(16 / 9, 0);
    const low = tableCameraPose(16 / 9, 3.5);
    const high = tableCameraPose(16 / 9, -3.5);
    expect(low.position[2] - base.position[2]).toBeCloseTo(CAMERA_FOLLOW_LIMIT, 6);
    expect(high.position[2] - base.position[2]).toBeCloseTo(-CAMERA_FOLLOW_LIMIT, 6);
    expect(low.position[1]).toBe(base.position[1]);
    expect(tableCameraPose(390 / 844).fov).toBeGreaterThan(base.fov);
    expect(lowestBallZ([
      { name: "ball-0", position: [0, 0.4, -3], rotation: { x: 0, y: 0, z: 0 }, visible: true },
      { name: "ball-1", position: [0, 0.4, 2], rotation: { x: 0, y: 0, z: 0 }, visible: true },
      { name: "ball-2", position: [0, 0.4, 3.9], rotation: { x: 0, y: 0, z: 0 }, visible: false },
      { name: "ball-1-halo", position: [0, 0.3, 3.95], rotation: { x: 0, y: 0, z: 0 }, visible: true }
    ])).toBe(2);
  });
});
