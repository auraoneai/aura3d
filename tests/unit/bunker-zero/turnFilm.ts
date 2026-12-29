import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { screenSpeed, type ComfortStrength, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import { autopilotInput, createAutopilot } from "../../../apps/showcase-bunker-zero/src/autopilot";
import { CELL, FLOORS, isSolid } from "../../../apps/showcase-bunker-zero/src/maps";
import { createSim, defaultLoadout } from "../../../apps/showcase-bunker-zero/src/sim";
import { TurnComfort, capped } from "../../../apps/showcase-bunker-zero/src/turnComfort";

/**
 * Walks a real floor with the real autopilot, ray-casts the walls (brightness as measured in GPU frames: lamp-lit bays, dark
 * posts, dark accent walls) and runs the picture through the scanner of "aura3d film qa". The smear is the shared pass's formula
 * computed here, not the GPU pass. Props, enemies, gunfire, textures and HTML are left out.
 */
const W = 160, H = 90, FPS = 60, FOV = 66, EYE = 1.55, WALL = 3, ASPECT = W / H;
const TAN = Math.tan((FOV * Math.PI) / 360), code = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const step01 = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const pack = (v: number): number => v / (1 + v);

export interface TurnFilm { readonly area: number; readonly seconds: number; readonly at: readonly string[] }

export function turnFilm(floor: number, from: number, to: number, strength: ComfortStrength | null): TurnFilm {
  const sim = createSim(FLOORS[floor]!, { ox: 0, mode: "descent", seed: 1337 + floor * 97, loadout: defaultLoadout() }), pilot = createAutopilot();
  const sent: Record<string, readonly number[]> = {};
  const comfort = new TurnComfort({ post: { addPostPass: () => () => undefined, setPassUniform: (_p, key, value) => { sent[key] = typeof value === "number" ? [value] : [...value]; } } }, strength ?? undefined);
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3), light = new Float32Array(W * H), depth = new Float32Array(W * H), near = new Float32Array(W * H), across = new Float32Array(W * H), average = new Float32Array(W * H);
  let frames = 0;
  for (let i = 0; i < to * FPS && sim.state.player.alive && !sim.state.finished; i++) {
    sim.tick(1 / FPS, autopilotInput(pilot, sim, 1 / FPS));
    if (i < (from - 0.5) * FPS) continue;
    const { x: px, z: pz, yaw } = sim.state.player, fx = Math.sin(yaw), fz = -Math.cos(yaw), { grid, w: mapW, doors } = sim.state;
    comfort.update(1 / FPS, ASPECT, { pose: { position: [px, EYE, pz], target: [px + fx, EYE, pz + fz], fov: FOV }, weapon: { forward: 0.62, side: 0.26, drop: 0.3 }, enemy: null });
    if (i < from * FPS) continue;
    for (let c = 0; c < W; c++) {
      const s = ((c + 0.5) / W * 2 - 1) * TAN * ASPECT, dx = fx - fz * s, dz = fz + fx * s;
      let cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL), t = 0, side = 0;
      const tx = Math.abs(CELL / dx), tz = Math.abs(CELL / dz);
      let nx = ((dx > 0 ? cx + 1 : cx) * CELL - px) / dx, nz = ((dz > 0 ? cz + 1 : cz) * CELL - pz) / dz;
      for (let k = 0; k < 64; k++) {
        if (nx < nz) { t = nx; nx += tx; cx += Math.sign(dx); side = 0; } else { t = nz; nz += tz; cz += Math.sign(dz); side = 1; }
        const ch = grid[cz * mapW + cx] ?? "#";
        if (isSolid(ch) || (ch === "D" && (doors.find((d) => d.cx === cx && d.cz === cz)?.open ?? 1) < 0.5)) break;
      }
      const along = side === 0 ? pz + dz * t : px + dx * t, joint = Math.abs((((along + CELL / 2) % CELL) + CELL) % CELL - CELL / 2), ch = grid[cz * mapW + cx] ?? "#";
      const wall = joint < 0.17 ? 0.02 : ch === "%" ? 0.035 : ch === "D" ? 0.05 : (side === 0 ? 0.3 : 0.2) / (1 + (t / 26) ** 2);
      for (let y = 0; y < H; y++) {
        const up = (1 - (y + 0.5) / H * 2) * TAN, flat = up > 0 ? (WALL - EYE) / up : EYE / -up, at = y * W + c, d = Math.min(t, flat);
        light[at] = flat < t ? (up > 0 ? 0.012 : 0.022) : wall; depth[at] = Math.min(400, d);
      }
    }
    if (strength) smear(light, depth, near, across, average, { move: sent.u_move, turn: sent.u_turn, lens: sent.u_lens, subject: sent.u_subject, subjectReach: sent.u_subjectReach } as unknown as ComfortUniforms, strength);
    if (strength && sent.u_cap) { const amount = sent.u_cap[0]!; for (let k = 0; k < W * H; k++) light[k] = light[k]! + (capped(light[k]!) - light[k]!) * amount; }
    for (let k = 0; k < W * H; k++) rgb[k * 3] = rgb[k * 3 + 1] = rgb[k * 3 + 2] = code(light[k]!);
    scanner.push(rgb);
    frames++;
  }
  if (frames === 0) return { area: 0, seconds: 0, at: [] };
  const spans = scanner.finish("turn").flash.spans.filter((s) => s.kind === "general"), bad = spans.filter((s) => s.violation);
  return { area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), seconds: bad.reduce((sum, s) => sum + (s.endFrame - s.startFrame + 1) / FPS, 0), at: bad.map((s) => (from + s.startFrame / FPS).toFixed(1)) };
}

/** The shared pass on display-linear luminance at this film's size, without the GPU's jitter. */
export function smear(light: Float32Array, depth: Float32Array, near: Float32Array, across: Float32Array, average: Float32Array, uniforms: ComfortUniforms, { from, full, smear: s, limit, gain }: ComfortStrength): void {
  const { move, turn, lens, subject, subjectReach } = uniforms;
  for (let k = 0; k < W * H; k++) near[k] = pack(light[k]!);
  const blur = (src: Float32Array, dst: Float32Array, sx: number, sy: number): void => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let sum = 0; for (let i = -6; i <= 6; i++) { const o = Math.round((0.12 * W * i) / 6); sum += src[Math.max(0, Math.min(H - 1, y + sy * o)) * W + Math.max(0, Math.min(W - 1, x + sx * o))]!; } dst[y * W + x] = sum / 13; }
  };
  blur(near, across, 1, 0); blur(across, average, 0, 1);
  const sharp = (u: number, v: number, z: number): number => (1 - step01(0.75, 1, Math.hypot((u - subject[0]) / Math.max(subject[2], 1e-4), (v - subject[1]) / Math.max(subject[3], 1e-4)))) * (1 - step01(0.7, 1, Math.abs(z - subjectReach[0]) / Math.max(subjectReach[1], 1e-4)));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const at = y * W + x, u = (x + 0.5) / W, v = 1 - (y + 0.5) / H, z = depth[at]!, speed = screenSpeed(uniforms, u, v, z), fade = step01(from, full, speed) * (1 - sharp(u, v, z));
    if (fade <= 0.001) continue;
    const a = (u * 2 - 1) * lens[0], b = (v * 2 - 1) * lens[1], bend = a * turn[0] + b * turn[1], seconds = Math.min(s.seconds * fade, s.longest / speed);
    const pu = (((a * move[2] - move[0]) / z - turn[0] - a * bend) / (2 * lens[0])) * seconds, pv = (((b * move[2] - move[1]) / z - turn[1] - b * bend) / (2 * lens[1])) * seconds;
    let sum = near[at]!, total = 1;
    for (let i = 0; i < s.taps; i++) {
      const tu = u + pu * ((i + 0.5) / s.taps - 0.5), tv = v + pv * ((i + 0.5) / s.taps - 0.5);
      if (tu < 0 || tv < 0 || tu >= 1 || tv >= 1) continue;
      const o = Math.floor((1 - tv) * H) * W + Math.floor(tu * W), far = depth[o] ?? z, weight = (1 + (s.behind - 1) * step01(1.3, 2.5, far / z)) * (1 - sharp(tu, tv, far));
      sum += (near[o] ?? near[at]!) * weight; total += weight;
    }
    let mixed = sum / total;
    const around = average[at]!, most = mixed > around ? limit.bright : limit.dark, over = Math.max(Math.abs(mixed - around) - limit.knee, 0), room = most - limit.knee, cut = over - room * (1 - Math.exp(-over / room));
    mixed *= Math.min(gain[1], Math.max(gain[0], (mixed - Math.sign(mixed - around) * cut * fade) / Math.max(mixed, 1e-4)));
    light[at] = mixed / (1 - Math.min(0.98, mixed));
  }
}