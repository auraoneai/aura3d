import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import type { ComfortStrength, ComfortUniforms } from "../../../examples/shared/motion-comfort";
import { fitCameraToAspect, hybridBroadcastPose } from "../../../apps/showcase-aura-fc-3d/src/game/camera";
import { BOX_DEPTH, BOX_HALF_W, CIRCLE_R, PITCH_HX, PITCH_HZ } from "../../../apps/showcase-aura-fc-3d/src/game/dims";
import { createPanCalm, createPitchComfort, type PanCalm } from "../../../apps/showcase-aura-fc-3d/src/game/panCalm";
import { createSim } from "../../../apps/showcase-aura-fc-3d/src/game/sim";
import { smear } from "../bunker-zero/turnFilm";

/**
 * Draws a real match from the broadcast camera (players as ovals, stripes, lines, shadows, rows of supporters on dark stands;
 * brightness measured in GPU frames) and runs it through the scanner of "aura3d film qa". The smear and the brightness limit are
 * the shared pass's formula computed here, not the GPU pass; roofs, effects and HTML are left out.
 */
const W = 160, H = 90, FPS = 60;
const code = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const cover = (d: number, width: number, px: number): number => Math.max(0, Math.min(1, (width / 2 + px / 2 - Math.abs(d)) / px)) * Math.min(1, width / px);
const hash = (a: number, b: number): number => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

export interface PanFilm {
  /** Largest flashing share of a window, and the seconds over the limit. */
  readonly area: number;
  readonly seconds: number;
  /** On the frames of a fast pan: how much brighter a white line stays than the turf (1 is equal), and the longest smear in frame widths. */
  readonly line: number;
  readonly longest: number;
}

/** `strength` null draws the bare picture; `calm` is the crowd's softening. */
export function panFilm(seed: number | undefined, from: number, to: number, strength: ComfortStrength | null, calm: PanCalm = createPanCalm()): PanFilm {
  const sim = createSim();
  sim.setAutopilot(true);
  sim.startMatch({ mode: "quick", venue: "munich", homeClub: "aurora", awayClub: "iron", userTeam: null, difficulty: 0.65, goldenGoal: false, shootoutOnTie: false, ...(seed === undefined ? {} : { seed }) });
  let pose = { position: [0, 10, 20], target: [0, 2, 0], fov: 34 }, followX = 0;
  const sent: Record<string, readonly number[]> = {};
  const comfort = createPitchComfort({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: (_p, key, value) => { sent[key] = [...value as readonly number[]]; } } });
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3), light = new Float32Array(W * H), depth = new Float32Array(W * H), a = new Float32Array(W * H), b = new Float32Array(W * H), c = new Float32Array(W * H), white = new Uint8Array(W * H);
  let line = Infinity, longest = 0;
  for (let i = 0; i < to * FPS; i++) {
    sim.step(1 / FPS, { move: [0, 0], sprint: false, passShort: false, passDriven: false, shootHeld: false, shootReleased: false, skillStepover: false, skillChop: false, switchPlayer: false, pause: false });
    const { ball, players } = sim.state;
    followX += (Math.max(-13, Math.min(13, ball.x * 0.6)) - followX) * (1 - 0.06 ** (1 / FPS));
    // The softening and the smear have a history: they run for 3 s before the film starts.
    if (i < (from - 3) * FPS) continue;
    const shot = hybridBroadcastPose(followX, ball.x, ball.z), fit = fitCameraToAspect(shot.eye, shot.target, shot.fov, W / H), eye = fit.eye;
    pose = { position: [...eye], target: [...shot.target], fov: fit.fov };
    const level = calm.step(eye, shot.target, 1 / FPS, false);
    comfort.update(1 / FPS, W / H, ball.x, ball.z, false);
    if (i < from * FPS) continue;
    const uniforms = { move: sent.u_move, turn: sent.u_turn, lens: sent.u_lens, subject: sent.u_subject, subjectReach: sent.u_subjectReach } as unknown as ComfortUniforms;
    const f = shot.target.map((v, k) => v - eye[k]!), l = Math.hypot(...f), [fx, fy, fz] = f.map((v) => v / l) as [number, number, number], flat = Math.hypot(fx, fz), rx = -fz / flat, rz = fx / flat, ux = -fy * fx / flat, uz = -fy * fz / flat, focal = H / 2 / Math.tan((fit.fov * Math.PI) / 360);
    white.fill(0);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const s = (x + 0.5 - W / 2) / focal, q = (H / 2 - y - 0.5) / focal, dx = fx + rx * s + ux * q, dy = fy + flat * q, dz = fz + rz * s + uz * q;
      let d = dy < -1e-3 ? -eye[1] / dy : 400, v = 0.07;
      const X = eye[0] + dx * d, Z = eye[2] + dz * d;
      if (d < 200 && Math.abs(X) < PITCH_HX && Math.abs(Z) < PITCH_HZ) {
        const px = d / focal, pz = (px * d) / eye[1];
        v = Math.cos(((X + PITCH_HX) / (PITCH_HX / 5)) * Math.PI) > 0 ? 0.161 : 0.074;
        for (const p of players) { const along = (X - p.x) * -0.8 + (Z - p.z) * 0.6, side = (X - p.x) * 0.6 + (Z - p.z) * 0.8; if (along > 0 && along < 2.6 && Math.abs(side) < 0.35) { v *= 0.3; break; } }
        let mark = Math.max(cover(X, 0.1, px), cover(Math.abs(X) - PITCH_HX, 0.12, px), cover(Math.abs(Z) - PITCH_HZ, 0.12, pz), cover(Math.hypot(X, Z) - CIRCLE_R, 0.12, (px + pz) / 2));
        if (Math.abs(Z) < BOX_HALF_W) mark = Math.max(mark, cover(Math.abs(X) - (PITCH_HX - BOX_DEPTH), 0.1, px));
        if (Math.abs(X) > PITCH_HX - BOX_DEPTH) mark = Math.max(mark, cover(Math.abs(Z) - BOX_HALF_W, 0.1, pz));
        v += (0.75 - v) * mark;
        white[y * W + x] = mark > 0.25 ? 1 : mark === 0 ? 2 : 0;
      }
      const stand = (-PITCH_HZ - 6 - eye[2]) / dz, up = eye[1] + dy * stand, across = eye[0] + dx * stand;
      if (stand > 0 && stand < d && up >= 0) {
        d = stand;
        if (up < 1) v = 0.12;
        else if (up > 11) v = 0.05;
        else {
          // 4 x 4 samples over the pixel's footprint on the stand, as the GPU's filtering does: a seat is about a pixel wide.
          const reach = (stand / focal) * 0.5;
          v = 0;
          for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
            const hu = up + ((sy + 0.5) / 4 - 0.5) * 2 * reach, ha = across + ((sx + 0.5) / 4 - 0.5) * 2 * reach;
            const row = Math.floor((hu - 1) / 1.5), seat = Math.floor(ha / 1.05 + row * 0.5), here = Math.abs(ha / 1.05 + row * 0.5 - seat - 0.5) < 0.24 && (hu - 1) / 1.5 - row < 0.8, coat = 0.13 + 0.4 * hash(seat, row);
            v += (here ? coat + (0.115 - coat) * level : 0.03) / 16;
          }
        }
      }
      light[y * W + x] = v; depth[y * W + x] = Math.min(400, d);
    }
    for (const p of players) {
      const qx = p.x - eye[0], qy = 1 - eye[1], qz = p.z - eye[2], z = qx * fx + qy * fy + qz * fz;
      if (z < 1) continue;
      const cx = W / 2 + (focal * (qx * rx + qz * rz)) / z, cy = H / 2 - (focal * (qx * ux + qy * flat + qz * uz)) / z, w = (0.28 * focal) / z, h = focal / z;
      for (let y = Math.max(0, Math.round(cy - h)); y < Math.min(H, cy + h); y++) for (let x = Math.max(0, Math.round(cx - w)); x < Math.min(W, cx + w); x++) { light[y * W + x] = p.team ? 0.4 : 0.22; depth[y * W + x] = z; white[y * W + x] = 0; }
    }
    if (strength) {
      smear(light, depth, a, b, c, uniforms, strength);
      // The turn of the camera alone gives the speed at the middle of the view.
      const speed = Math.hypot(uniforms.turn[0], uniforms.turn[1]) / (2 * uniforms.lens[0]);
      if (speed >= strength.full) {
        longest = Math.max(longest, Math.min(strength.smear.seconds * speed, strength.smear.longest));
        let on = 0, n = 0, off = 0, m = 0;
        for (let k = 0; k < W * H; k++) if (white[k] === 1) { on += light[k]!; n++; } else if (white[k] === 2) { off += light[k]!; m++; }
        if (n > 15) line = Math.min(line, on / n / (off / m));
      }
    }
    for (let k = 0; k < W * H; k++) rgb[k * 3] = rgb[k * 3 + 1] = rgb[k * 3 + 2] = code(light[k]!);
    scanner.push(rgb);
  }
  const spans = scanner.finish("pan").flash.spans.filter((s) => s.kind === "general");
  return { area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), seconds: spans.filter((s) => s.violation).reduce((sum, s) => sum + (s.endFrame - s.startFrame + 1) / FPS, 0), line, longest };
}
