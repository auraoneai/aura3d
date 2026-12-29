import { describe, expect, it, vi } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { contrastKept, screenSpeed, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import { fitCameraToAspect, hybridBroadcastPose } from "../../../apps/showcase-aura-fc-3d/src/game/camera";
import { BOX_DEPTH, BOX_HALF_W, CIRCLE_R, PITCH_HX, PITCH_HZ } from "../../../apps/showcase-aura-fc-3d/src/game/dims";
import { createPitchComfort } from "../../../apps/showcase-aura-fc-3d/src/game/panCalm";
import { createSim } from "../../../apps/showcase-aura-fc-3d/src/game/sim";

/**
 * Draws a real match (players as ovals, stripes, lines, shadows, turf brightness measured in GPU frames) from the broadcast
 * camera and runs it through the scanner of "aura3d film qa". The fade is the shared formula computed here, not the GPU pass;
 * the stands, effects and HTML are left out.
 */
const W = 192, H = 108, FPS = 60;
const code = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const cover = (d: number, width: number, px: number): number => Math.max(0, Math.min(1, (width / 2 + px / 2 - Math.abs(d)) / px)) * Math.min(1, width / px);

function peakFlashArea(seed: number | undefined, from: number, to: number, comfortOn: boolean): number {
  const sim = createSim();
  sim.setAutopilot(true);
  sim.startMatch({ mode: "quick", venue: "munich", homeClub: "aurora", awayClub: "iron", userTeam: null, difficulty: 0.65, goldenGoal: false, shootoutOnTie: false, ...(seed === undefined ? {} : { seed }) });
  let pose = { position: [0, 10, 20], target: [0, 2, 0], fov: 34 }, followX = 0;
  const sent: Record<string, readonly number[]> = {};
  const comfort = createPitchComfort({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: (_p, key, value) => { sent[key] = value as readonly number[]; } } });
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3), light = new Float32Array(W * H), depth = new Float32Array(W * H), near = new Float32Array(W * H), across = new Float32Array(W * H), average = new Float32Array(W * H);
  const blur = (src: Float32Array, dst: Float32Array, sx: number, sy: number): void => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let i = -6; i <= 6; i++) { const o = Math.round((0.12 * W * i) / 6); sum += src[Math.max(0, Math.min(H - 1, y + sy * o)) * W + Math.max(0, Math.min(W - 1, x + sx * o))]!; }
      dst[y * W + x] = sum / 13;
    }
  };
  for (let i = 0; i < to * FPS; i++) {
    sim.step(1 / FPS, { move: [0, 0], sprint: false, passShort: false, passDriven: false, shootHeld: false, shootReleased: false, skillStepover: false, skillChop: false, switchPlayer: false, pause: false });
    const { ball, players } = sim.state;
    followX += (Math.max(-13, Math.min(13, ball.x * 0.6)) - followX) * (1 - 0.06 ** (1 / FPS));
    if (i < from * FPS) continue;
    const shot = hybridBroadcastPose(followX, ball.x, ball.z), fit = fitCameraToAspect(shot.eye, shot.target, shot.fov, W / H), eye = fit.eye;
    pose = { position: [...eye], target: [...shot.target], fov: fit.fov };
    comfort.update(1 / FPS, W / H, ball.x, ball.z, false);
    const uniforms = { move: sent.u_move, turn: sent.u_turn, lens: sent.u_lens, subject: sent.u_subject, subjectReach: sent.u_subjectReach } as unknown as ComfortUniforms;
    const f = shot.target.map((v, k) => v - eye[k]!), l = Math.hypot(...f), [fx, fy, fz] = f.map((v) => v / l) as [number, number, number], flat = Math.hypot(fx, fz), rx = -fz / flat, rz = fx / flat, ux = -fy * fx / flat, uz = -fy * fz / flat, focal = H / 2 / Math.tan((fit.fov * Math.PI) / 360);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = (x + 0.5 - W / 2) / focal, b = (H / 2 - y - 0.5) / focal, dy = fy + flat * b, d = dy < -1e-3 ? -eye[1] / dy : 400, X = eye[0] + (fx + rx * a + ux * b) * d, Z = eye[2] + (fz + rz * a + uz * b) * d;
      let v = d < 200 && Z > -PITCH_HZ - 3 ? 0.07 : 0.1;
      if (d < 200 && Math.abs(X) < PITCH_HX && Math.abs(Z) < PITCH_HZ) {
        const px = d / focal, pz = (px * d) / eye[1];
        v = Math.cos(((X + PITCH_HX) / (PITCH_HX / 5)) * Math.PI) > 0 ? 0.161 : 0.074;
        for (const p of players) { const along = (X - p.x) * -0.8 + (Z - p.z) * 0.6, side = (X - p.x) * 0.6 + (Z - p.z) * 0.8; if (along > 0 && along < 2.6 && Math.abs(side) < 0.35) { v *= 0.3; break; } }
        let line = Math.max(cover(X, 0.1, px), cover(Math.abs(X) - PITCH_HX, 0.12, px), cover(Math.abs(Z) - PITCH_HZ, 0.12, pz), cover(Math.hypot(X, Z) - CIRCLE_R, 0.12, (px + pz) / 2));
        if (Math.abs(Z) < BOX_HALF_W) line = Math.max(line, cover(Math.abs(X) - (PITCH_HX - BOX_DEPTH), 0.1, px));
        if (Math.abs(X) > PITCH_HX - BOX_DEPTH) line = Math.max(line, cover(Math.abs(Z) - BOX_HALF_W, 0.1, pz));
        v += (0.75 - v) * line;
      }
      light[y * W + x] = v; depth[y * W + x] = Math.min(400, d);
    }
    for (const p of players) {
      const qx = p.x - eye[0], qy = 1 - eye[1], qz = p.z - eye[2], z = qx * fx + qy * fy + qz * fz;
      if (z < 1) continue;
      const cx = W / 2 + (focal * (qx * rx + qz * rz)) / z, cy = H / 2 - (focal * (qx * ux + qy * flat + qz * uz)) / z, w = (0.28 * focal) / z, h = focal / z;
      for (let y = Math.max(0, Math.round(cy - h)); y < Math.min(H, cy + h); y++) for (let x = Math.max(0, Math.round(cx - w)); x < Math.min(W, cx + w); x++) { light[y * W + x] = p.team ? 0.4 : 0.22; depth[y * W + x] = z; }
    }
    if (comfortOn) {
      for (let k = 0; k < W * H; k++) near[k] = light[k]! / (1 + light[k]!);
      blur(near, across, 1, 0); blur(across, average, 0, 1);
      const [su, sv, sw, sh] = uniforms.subject;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const k = y * W + x, u = (x + 0.5) / W, v = 1 - (y + 0.5) / H;
        if (Math.hypot((u - su) / sw, (v - sv) / sh) < 0.9 && Math.abs(depth[k]! - uniforms.subjectReach[0]) < uniforms.subjectReach[1]) continue;
        const mixed = average[k]! + (near[k]! - average[k]!) * contrastKept(screenSpeed(uniforms, u, v, depth[k]!));
        light[k] = mixed / (1 - mixed);
      }
    }
    for (let k = 0; k < W * H; k++) rgb[k * 3] = rgb[k * 3 + 1] = rgb[k * 3 + 2] = Math.round(code(light[k]!));
    scanner.push(rgb);
  }
  return Math.max(0, ...scanner.finish("aura-fc").flash.spans.filter((s) => s.kind === "general").map((s) => s.peakAreaFraction));
}

describe("the broadcast camera after a long ball", () => {
  it.each([[undefined, 54.5, 57.5], [11, 30, 33]] as const)("match %s: the fade brings the swing across the players under half the limit", (seed, from, to) => {
    // Without the fade the same seconds are over the limit of 0.25, as on the GPU: the film would notice.
    expect(peakFlashArea(seed, from, to, false)).toBeGreaterThan(0.25);
    expect(peakFlashArea(seed, from, to, true)).toBeLessThan(0.125);
  }, 60_000);

  it("feeds the fade every frame, with the ball as the sharp part", () => {
    const setPassUniform = vi.fn(), addPostPass = vi.fn(() => () => undefined);
    const comfort = createPitchComfort({ camera: { presented: () => ({ position: [0, 10.5, 20], target: [0, 2, 0], fov: 34 }) }, post: { addPostPass, setPassUniform } });
    comfort.update(1 / 60, 16 / 9, 0, 0, false);
    expect(addPostPass).toHaveBeenCalledTimes(4);
    const [u, v, w, h] = setPassUniform.mock.calls.find((c) => c[1] === "u_subject")![2] as number[];
    expect(Math.abs(u! - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(v! - 0.5)).toBeLessThan(0.15);
    expect(w).toBeLessThan(0.1);
    expect(h).toBeLessThan(0.15);
  });
});