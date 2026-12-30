import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { MotionComfort, NARROW, narrowShare, narrowStrength, speedWidth, type ComfortStrength, type ComfortPose, type ComfortSubject } from "../../../examples/shared/motion-comfort";
import { BACKDROP_PIECES } from "../../../apps/showcase-shape-shift-sprint/src/scenery";
import type { ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { SPRINT_SMEAR, sharpSubject, wallSubject } from "../../../apps/showcase-shape-shift-sprint/src/smear";
import type { GameFilm, Paint } from "./roadGameFilm";
import { sprintFilm } from "./sprintFilm";

/**
 * The sprint film with the motion smear on it: the formula of examples/shared/motion-comfort.ts on the film's own colours and
 * depth, driven by the real `MotionComfort`, plus boxes for the candy pillars and the floating islands, which are models the film
 * leaves out. It compares sharp areas with each other; it is still not the finished picture.
 */
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The sharp areas of a frame; what the game itself uses unless a test gives another. */
export type AreasOf = (runner: ComfortSubject, sim: ShapeShiftSim, portrait: boolean) => readonly ComfortSubject[];
const played: AreasOf = (runner, sim, portrait) => { const wall = wallSubject(sim.rows, sim.player.z, portrait); return wall ? [runner, wall] : [runner]; };
interface Inside { rgb: Float32Array; depth: Float32Array; pose: ComfortPose & { up: number[] }; draw(mesh: unknown, m: ArrayLike<number>, paint: Paint, base: readonly number[], instance: null, view: unknown): void }

const BOX = (() => {
  const positions: number[] = [], indices: number[] = [];
  for (const [a, s] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]] as const) {
    const b = positions.length / 3;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) { const q = [0, 0, 0]; q[a] = s / 2; q[(a + 1) % 3] = x / 2; q[(a + 2) % 3] = y / 2; positions.push(...q); }
    indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return { positions: Float32Array.from(positions), indices, tones: null, toneStride: 3 };
})();

function dress(film: GameFilm): void {
  const inner = film as unknown as Inside, p = inner.pose, d = p.target.map((v, i) => v - p.position[i]!), l = Math.hypot(...d), f = d.map((v) => v / l);
  const r = [f[1]! * p.up[2]! - f[2]! * p.up[1]!, f[2]! * p.up[0]! - f[0]! * p.up[2]!, f[0]! * p.up[1]! - f[1]! * p.up[0]!], k = Math.hypot(...r); for (let i = 0; i < 3; i++) r[i]! /= k;
  const u = [r[1]! * f[2]! - r[2]! * f[1]!, r[2]! * f[0]! - r[0]! * f[2]!, r[0]! * f[1]! - r[1]! * f[0]!], view = { f, r, u, focal: film.height / 2 / Math.tan((p.fov * Math.PI) / 360) };
  const box = (x: number, y: number, z: number, w: number, h: number, t: number, c: readonly [number, number, number]): void => inner.draw(BOX, [w, 0, 0, 0, 0, h, 0, 0, 0, 0, t, 0, x, y, z, 1], () => [...c, 1], [1, 1, 1], null, view);
  for (const [id, node] of film.nodes) if (/^pillar-\d+$/.test(id) && node.visible) for (const side of [-4.4, 4.4]) { box(side, 3, node.position[2]!, 0.95, 5.4, 0.95, [0.55, 0.12, 0.08]); box(side, 5.9, node.position[2]!, 1.4, 1.2, 1.4, [0.42, 0.26, 0.1]); }
  for (const piece of BACKDROP_PIECES) {
    const node = film.nodes.get(piece.id);
    if (!node?.visible) continue;
    const [x, y, z] = node.position as [number, number, number], s = node.scale[0]!;
    box(x, y, z, 6 * s, 1.2 * s, 6 * s, [0.1, 0.3, 0.05]); box(x, y - 2 * s, z, 3.6 * s, 3 * s, 3.6 * s, [0.2, 0.07, 0.04]);
  }
}

const LIGHT = (c: ArrayLike<number>, o: number): number => 0.2126 * c[o]! + 0.7152 * c[o + 1]! + 0.0722 * c[o + 2]!;
const code = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

export interface SmearVerdict { readonly area: number; readonly seconds: number; readonly at: readonly string[] }

export function smearFilm(options: { readonly areas?: AreasOf; readonly seconds: number; readonly seed: number; readonly size?: readonly [number, number]; readonly strength?: ComfortStrength; readonly frame?: (f: number, bytes: Uint8Array, film: GameFilm, sim: ShapeShiftSim) => void }): SmearVerdict {
  const [W, H] = options.size ?? [320, 180], scanner = new FilmScanner(W, H, 60), bytes = new Uint8Array(W * H * 3), packed = new Float32Array(W * H * 3);
  // the pass blends the 16:9 and the portrait values by the shape of the frame
  const wide = options.strength ?? SPRINT_SMEAR, slim = narrowStrength(wide), share = narrowShare([W / H, 1]), mix = (a: number, b: number): number => a + (b - a) * share;
  const from = mix(wide.from, slim.from), full = mix(wide.full, slim.full), gain = [mix(wide.gain[0], slim.gain[0]), mix(wide.gain[1], slim.gain[1])] as const;
  const limit = { knee: mix(wide.limit.knee, slim.limit.knee), bright: mix(wide.limit.bright, slim.limit.bright), dark: mix(wide.limit.dark, slim.limit.dark) };
  const smear = { seconds: mix(wide.smear.seconds, slim.smear.seconds), longest: mix(wide.smear.longest, slim.smear.longest), taps: mix(wide.smear.taps, slim.smear.taps), spacing: wide.smear.spacing, behind: wide.smear.behind };
  const reach = Math.round(0.12 * mix(W, H * NARROW.wide));
  let pose: ComfortPose | null = null;
  const comfort = new MotionComfort({ camera: { presented: () => pose! }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } }, { subjects: 2 });
  sprintFilm({ seconds: options.seconds, seed: options.seed, size: [W, H], each: (film, f, sim) => {
    dress(film);
    const inner = film as unknown as Inside, { rgb, depth } = inner, now = inner.pose, h = sim.player;
    // as in main.ts: the area is worked out with the camera of the frame before
    pose ??= { position: [...now.position], target: [...now.target], fov: now.fov };
    const runner = sharpSubject(h, false);
    comfort.update(1 / 60, W / H, (options.areas ?? played)(runner, sim, W < H), [0, 0, -sim.o.speed]);
    pose = { position: [...now.position], target: [...now.target], fov: now.fov };
    const { move, turn, lens, subject, subjectReach, second, secondReach } = comfort.uniforms, z = (i: number): number => Math.min(400, Math.max(0.2, depth[i]!));
    const inside = (at: readonly number[], depths: readonly number[], x: number, y: number, d: number): number => (1 - smooth(0.75, 1, Math.hypot((x - at[0]!) / Math.max(at[2]!, 1e-4), (y - at[1]!) / Math.max(at[3]!, 1e-4)))) * (1 - smooth(0.7, 1, Math.abs(d - depths[0]!) / Math.max(depths[1]!, 1e-4)));
    const sharp = (x: number, y: number, d: number): number => Math.max(inside(subject, subjectReach, x, y, d), inside(second!, secondReach!, x, y, d));
    const sums = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3, most = Math.max(rgb[o]!, rgb[o + 1]!, rgb[o + 2]!);
      for (let k = 0; k < 3; k++) packed[o + k] = rgb[o + k]! / (1 + most);
      sums[(y + 1) * (W + 1) + x + 1] = LIGHT(packed, o) + sums[y * (W + 1) + x + 1]! + sums[(y + 1) * (W + 1) + x]! - sums[y * (W + 1) + x]!;
    }
    const mixed = [0, 0, 0];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, o = i * 3, u = (x + 0.5) / W, v = 1 - (y + 0.5) / H, d = z(i), sx = (u * 2 - 1) * lens[0], sy = (v * 2 - 1) * lens[1], bend = sx * turn[0] + sy * turn[1];
      const vx = (sx * move[2] - move[0]) / d - turn[0] - sx * bend, vy = (sy * move[2] - move[1]) / d - turn[1] - sy * bend, speed = Math.hypot(vx, vy) / speedWidth(lens);
      const fade = smooth(from, full, speed) * (1 - sharp(u, v, d));
      if (fade <= 0.001) { for (let k = 0; k < 3; k++) bytes[o + k] = code(rgb[o + k]!); continue; }
      const seconds = Math.min(smear.seconds * fade, smear.longest / speed), px = (vx / (2 * lens[0])) * seconds, py = (vy / (2 * lens[1])) * seconds, taps = Math.min(smear.taps, Math.max(3, Math.ceil(Math.hypot(px * W * 3, py * H * 3) / smear.spacing)));
      let total = 1; mixed[0] = packed[o]!; mixed[1] = packed[o + 1]!; mixed[2] = packed[o + 2]!;
      for (let t = 0; t < taps; t++) {
        const at = (t + 0.5) / taps - 0.5, tu = u + px * at, tv = v + py * at;
        if (tu < 0 || tv < 0 || tu >= 1 || tv >= 1) continue;
        const j = Math.min(H - 1, Math.floor((1 - tv) * H)) * W + Math.floor(tu * W), far = z(j), w = (1 + (smear.behind - 1) * smooth(1.3, 2.5, far / d)) * (1 - sharp(tu, tv, far));
        for (let k = 0; k < 3; k++) mixed[k]! += packed[j * 3 + k]! * w; total += w;
      }
      for (let k = 0; k < 3; k++) mixed[k]! /= total;
      const x0 = Math.max(0, x - reach), x1 = Math.min(W, x + reach + 1), y0 = Math.max(0, y - reach), y1 = Math.min(H, y + reach + 1), row = W + 1;
      const around = (sums[y1 * row + x1]! - sums[y0 * row + x1]! - sums[y1 * row + x0]! + sums[y0 * row + x0]!) / ((x1 - x0) * (y1 - y0)), light = LIGHT(mixed, 0);
      const over = Math.max(Math.abs(light - around) - limit.knee, 0), room = (light > around ? limit.bright : limit.dark) - limit.knee, cut = over - room * (1 - Math.exp(-over / room));
      const k = Math.min(gain[1], Math.max(gain[0], (light - Math.sign(light - around) * cut * fade) / Math.max(light, 1e-4))), own = Math.max(mixed[0]!, mixed[1]!, mixed[2]!), peak = Math.max(own, around);
      for (let c = 0; c < 3; c++) mixed[c]! *= k;
      // the portrait rule: no channel above the surroundings, the brightness still missing comes from grey (`keepHue`)
      const hold = Math.min(1, peak / Math.max(own * k, 1e-4)), lit = LIGHT(mixed, 0), grey = (lit - lit * hold) / Math.max(peak - lit * hold, 1e-4);
      for (let c = 0; c < 3; c++) mixed[c] = mix(mixed[c]!, mixed[c]! * hold + (peak - mixed[c]! * hold) * grey);
      const top = Math.min(0.98, Math.max(mixed[0]!, mixed[1]!, mixed[2]!));
      for (let c = 0; c < 3; c++) bytes[o + c] = code(Math.min(0.98, mixed[c]!) / (1 - top));
    }
    options.frame?.(f, bytes, film, sim);
    scanner.push(bytes);
  } });
  comfort.dispose();
  const spans = scanner.finish("smeared").flash.spans, bad = spans.filter((s) => s.violation);
  return { area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), seconds: bad.reduce((n, s) => n + s.endFrame - s.startFrame + 1, 0) / 60, at: spans.filter((s) => s.peakAreaFraction > 0.12).map((s) => `${(s.startFrame / 60).toFixed(1)}-${(s.endFrame / 60).toFixed(1)}s ${s.peakAreaFraction.toFixed(2)} [${Object.values(s.box).map((v) => Math.round(v * 2)).join(",")}]`) };
}
