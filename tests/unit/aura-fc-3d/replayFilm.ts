import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { contrastKept, screenSpeed, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import { fitCameraToAspect, replayPose } from "../../../apps/showcase-aura-fc-3d/src/game/camera";
import { BOX_DEPTH, BOX_HALF_W, GOAL_DEPTH, GOAL_H, GOAL_HALF_W, PITCH_HX, PITCH_HZ } from "../../../apps/showcase-aura-fc-3d/src/game/dims";
import { PITCH_SMEAR, createPanCalm, createPitchComfort } from "../../../apps/showcase-aura-fc-3d/src/game/panCalm";
import { createReplayBuffer } from "../../../apps/showcase-aura-fc-3d/src/game/replay";
import { createSim } from "../../../apps/showcase-aura-fc-3d/src/game/sim";
import { smear } from "../bunker-zero/turnFilm";

/**
 * Plays CPU matches and draws every goal replay from its own camera: turf, lines, players, the net, and rows of supporters on
 * dark stands. The picture goes through the scanner of "aura3d film qa". The smear is the shared pass's formula computed here,
 * not the GPU pass; roofs, effects and HTML are left out.
 */
const W = 160, H = 90, FPS = 60, ASPECT = W / H;
const code = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const cover = (d: number, width: number, px: number): number => Math.max(0, Math.min(1, (width / 2 + px / 2 - Math.abs(d)) / px)) * Math.min(1, width / px);
const hash = (a: number, b: number): number => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

export interface ReplayFilm { readonly goals: number; readonly area: number; readonly seconds: number; /** Mean contrast kept over the picture, and the least on one frame. */ readonly kept: number; readonly least: number }

/** `fixed` false: the replay is treated like open play (smeared, stands softened only while the camera pans fast). */
export function replayFilm(seed: number, seconds: number, fixed: boolean): ReplayFilm {
  const sim = createSim(), buffer = createReplayBuffer();
  sim.setAutopilot(true);
  sim.startMatch({ mode: "quick", venue: "munich", homeClub: "aurora", awayClub: "iron", userTeam: null, difficulty: 0.65, goldenGoal: false, shootoutOnTie: false, seed });
  let pose = { position: [0, 10, 20], target: [0, 2, 0], fov: 34 };
  const sent: Record<string, readonly number[]> = {}, calm = createPanCalm();
  const comfort = createPitchComfort({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: (_p, key, value) => { sent[key] = [...value as readonly number[]]; } } });
  const light = new Float32Array(W * H), depth = new Float32Array(W * H), a = new Float32Array(W * H), b = new Float32Array(W * H), c = new Float32Array(W * H), rgb = new Uint8Array(W * H * 3);
  let goals = 0, area = 0, bad = 0, keptSum = 0, frames = 0, least = 1;
  for (let i = 0; i < seconds * FPS && sim.state.phase !== "ended"; i++) {
    const events = sim.step(1 / FPS, { move: [0, 0], sprint: false, passShort: false, passDriven: false, shootHeld: false, shootReleased: false, skillStepover: false, skillChop: false, switchPlayer: false, pause: false });
    const { state } = sim, goal = events.some((e) => e.type === "goal");
    if (state.phase === "live" || state.phase === "restart" || goal) buffer.record(state); else if (state.phase === "kickoff") buffer.clear();
    const plan = goal ? buffer.plan() : null;
    if (!plan) continue;
    goals++;
    const side = Math.sign(state.ball.x) || 1, scanner = new FilmScanner(W, H, FPS);
    for (let t = 0; t < plan.duration; t += 1 / FPS) {
      const { ball, players } = buffer.sample(plan, t)!, shot = replayPose(side, ball.x, ball.z, false, PITCH_HX), fit = fitCameraToAspect(shot.eye, shot.target, shot.fov, ASPECT), eye = fit.eye;
      pose = { position: [...eye], target: [...shot.target], fov: fit.fov };
      const level = calm.step(eye, shot.target, 1 / FPS, t === 0, fixed);
      comfort.update(1 / FPS, ASPECT, ball.x, ball.z, fixed);
      const f = shot.target.map((v, k) => v - eye[k]!), l = Math.hypot(...f), [fx, fy, fz] = f.map((v) => v / l) as [number, number, number], flat = Math.hypot(fx, fz), rx = -fz / flat, rz = fx / flat, ux = -fy * fx / flat, uz = -fy * fz / flat, focal = H / 2 / Math.tan((fit.fov * Math.PI) / 360);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const s = (x + 0.5 - W / 2) / focal, q = (H / 2 - y - 0.5) / focal, dx = fx + rx * s + ux * q, dy = fy + flat * q, dz = fz + rz * s + uz * q;
        let d = dy < -1e-3 ? -eye[1] / dy : 1e4, v = 0.07;
        const X = eye[0] + dx * d, Z = eye[2] + dz * d;
        if (Math.abs(X) < PITCH_HX && Math.abs(Z) < PITCH_HZ) {
          const px = d / focal, pz = (px * d) / eye[1];
          v = Math.cos(((X + PITCH_HX) / (PITCH_HX / 5)) * Math.PI) > 0 ? 0.161 : 0.074;
          let line = Math.max(cover(X, 0.1, px), cover(Math.abs(X) - PITCH_HX, 0.12, px), cover(Math.abs(Z) - PITCH_HZ, 0.12, pz));
          if (Math.abs(Z) < BOX_HALF_W) line = Math.max(line, cover(Math.abs(X) - (PITCH_HX - BOX_DEPTH), 0.1, px));
          if (Math.abs(X) > PITCH_HX - BOX_DEPTH) line = Math.max(line, cover(Math.abs(Z) - BOX_HALF_W, 0.1, pz));
          v += (0.75 - v) * line;
        }
        // The far stand and the one behind the goal: a dark slope with a supporter about every metre in rows.
        for (const [distance, along] of [[(-PITCH_HZ - 6 - eye[2]) / dz, 0], [(side * (PITCH_HX + 8) - eye[0]) / dx, 1]] as const) {
          if (!(distance > 0) || distance >= d) continue;
          const up = eye[1] + dy * distance, across = along ? eye[2] + dz * distance : eye[0] + dx * distance;
          if (up < 0) continue;
          d = distance;
          if (up < 1) { v = 0.12; continue; }
          if (up > 11) { v = 0.05; continue; }
          // 4 x 4 samples over the pixel's footprint on the stand, as the GPU's filtering does: a seat is about a pixel wide.
          const reach = (distance / focal) * 0.5;
          v = 0;
          for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
            const hu = up + ((sy + 0.5) / 4 - 0.5) * 2 * reach, ha = across + ((sx + 0.5) / 4 - 0.5) * 2 * reach;
            const row = Math.floor((hu - 1) / 1.5), seat = Math.floor(ha / 1.05 + row * 0.5), here = Math.abs(ha / 1.05 + row * 0.5 - seat - 0.5) < 0.24 && (hu - 1) / 1.5 - row < 0.8;
            const coat = 0.13 + 0.4 * hash(seat, row);
            v += (here ? coat + (0.115 - coat) * level : 0.03) / 16;
          }
        }
        const net = (side * (PITCH_HX + GOAL_DEPTH) - eye[0]) / dx, nz = eye[2] + dz * net, ny = eye[1] + dy * net;
        if (net > 0 && net < d && Math.abs(nz) < GOAL_HALF_W && ny > 0 && ny < GOAL_H) { v += (0.7 - v) * 0.6; d = net; }
        light[y * W + x] = v; depth[y * W + x] = Math.min(400, d);
      }
      for (const p of players) {
        const qx = p.x - eye[0], qy = 1 - eye[1], qz = p.z - eye[2], z = qx * fx + qy * fy + qz * fz;
        if (z < 1) continue;
        const cx = W / 2 + (focal * (qx * rx + qz * rz)) / z, cy = H / 2 - (focal * (qx * ux + qy * flat + qz * uz)) / z, w = (0.28 * focal) / z, h = focal / z;
        for (let y = Math.max(0, Math.round(cy - h)); y < Math.min(H, cy + h); y++) for (let x = Math.max(0, Math.round(cx - w)); x < Math.min(W, cx + w); x++) if (z < depth[y * W + x]!) { light[y * W + x] = p.team ? 0.4 : 0.22; depth[y * W + x] = z; }
      }
      const uniforms = { move: sent.u_move, turn: sent.u_turn, lens: sent.u_lens, subject: sent.u_subject, subjectReach: sent.u_subjectReach } as unknown as ComfortUniforms;
      let kept = 0;
      for (let k = 0; k < 40; k++) { const u = ((k % 8) + 0.5) / 8, v = (Math.floor(k / 8) + 0.5) / 5; kept += contrastKept(screenSpeed(uniforms, u, v, depth[Math.floor((1 - v) * H) * W + Math.floor(u * W)]!)) / 40; }
      keptSum += kept; frames++; least = Math.min(least, kept);
      smear(light, depth, a, b, c, uniforms, PITCH_SMEAR);
      for (let k = 0; k < W * H; k++) rgb[k * 3] = rgb[k * 3 + 1] = rgb[k * 3 + 2] = code(light[k]!);
      scanner.push(rgb);
    }
    const spans = scanner.finish("replay").flash.spans.filter((s) => s.kind === "general");
    area = Math.max(area, ...spans.map((s) => s.peakAreaFraction));
    bad += spans.filter((s) => s.violation).reduce((sum, s) => sum + (s.endFrame - s.startFrame + 1) / FPS, 0);
    buffer.clear();
  }
  return { goals, area, seconds: bad, kept: frames ? keptSum / frames : 1, least };
}