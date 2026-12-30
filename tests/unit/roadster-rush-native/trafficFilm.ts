import { agxToneMapping } from "../../../packages/rendering/src/post/ToneOperators";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { apexBluehourGrade } from "../../../apps/showcase-roadster-rush/src/art/lut";
import { createFreewayAutopilot } from "../../../apps/showcase-roadster-rush/src/native/autopilot";
import { FIXED_DT } from "../../../apps/showcase-roadster-rush/src/native/constants";
import { RoadsterGame } from "../../../apps/showcase-roadster-rush/src/native/game";
import { Player } from "../../../apps/showcase-roadster-rush/src/native/player";
import { Traffic } from "../../../apps/showcase-roadster-rush/src/native/traffic";
import { FreewayWorld } from "../../../apps/showcase-roadster-rush/src/native/world";
import { APEX_CHASE_POSE, chaseCameraOffsets } from "../../../apps/showcase-roadster-rush/src/render/cinematics";
import { TRAFFIC_COMFORT, TRAFFIC_SHARE } from "../../../apps/showcase-roadster-rush/src/render/roadComfort";

/**
 * Films coins and brake bars without a GPU, on a phone (390 x 844) unless another `size` is given: the autopilot drives the real rules, the camera moves as
 * main.ts moves it, and light goes through the motion pass's brightness limit, the tone curve and the grade. Cars are plain dark
 * boxes that hide what is behind them; no towers, trails, smear or bloom, so a pass here is not a pass of the game.
 */
export type Tint = (metres: number) => readonly [number, number, number];
export interface TrafficLook { readonly coin?: Tint; readonly bar?: Tint; readonly gain?: number }
/** A third of a phone's 390 x 844, and of 960 x 540. */
export const PHONE = [130, 281] as const, WIDE = [320, 180] as const;
/** Scene light of a coin and of a brake bar, fitted to GPU frames of the live game at this size. */
const COIN = [1, 0.45, 0.03], BAR = [4.4, 0.12, 0.13], ROAD = 0.006, DASH = 0.12;
const PAINT: Readonly<Record<string, number>> = { taxi: 0.14, boxtruck: 0.1, van: 0.08, bus: 0.09, carrier: 0.1 };
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const enc = (x: number): number => (x <= 0.0031308 ? Math.max(0, x) * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
const luma = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

/** Display bytes of a glowing thing after the motion pass's limit (`fade` 0 to 1), AgX, the look's grade and the LUT. */
export function shown(light: readonly number[], fade: number): [number, number, number] {
  const top = Math.max(...light), packed = light.map((v) => v / (1 + top)), l = luma(packed), around = 0.02, { limit, gain } = TRAFFIC_COMFORT;
  const over = Math.max(Math.abs(l - around) - limit.knee, 0), room = (l > around ? limit.bright : limit.dark) - limit.knee, cut = over - room * (1 - Math.exp(-over / room));
  const k = clamp((l - Math.sign(l - around) * cut * fade) / Math.max(l, 1e-4), gain[0], gain[1]), held = packed.map((v) => v * k), peak = Math.max(...held);
  let s = agxToneMapping(held.map((v) => v / (1 - peak)) as unknown as [number, number, number], 0.94).map((v) => clamp((enc(v) - 0.5) * 1.08 + 0.5, 0, 1));
  const grey = luma(s);
  s = s.map((v) => clamp(grey + (v - grey) * 1.08, 0, 1));
  return apexBluehourGrade(s as [number, number, number]).map((v) => Math.round(255 * v)) as [number, number, number];
}

interface Quad { depth: number; x0: number; x1: number; y0: number; y1: number; round: boolean; rgb: readonly number[] }

export async function trafficFilm(seed: number, seconds: number, looks: readonly TrafficLook[], from = 0, frame?: (look: number, n: number, rgb: Uint8Array, w: number, h: number) => void, [W, H]: readonly [number, number] = PHONE) {
  const FOCAL = H / 2 / Math.tan((APEX_CHASE_POSE.fov * Math.PI) / 360);
  const game = new RoadsterGame({ player: new Player(), traffic: new Traffic(), world: new FreewayWorld(), params: new URLSearchParams(`seed=${seed}`), storage: null }) as any;
  game.boot();
  const tick = createFreewayAutopilot();
  game.start();
  const films = looks.map(() => new FilmScanner(W, H, 60)), bytes = new Uint8Array(W * H * 3), eye = APEX_CHASE_POSE.position, back = eye[2];
  const len = Math.hypot(3, 11.2), fy = -3 / len, fz = -11.2 / len;
  const project = (x: number, y: number, z: number): [number, number, number] => { const dy = y - eye[1], dz = z - back, d = dy * fy + dz * fz; return [W / 2 + (FOCAL * (x - eye[0])) / Math.max(d, 0.1), H / 2 - (FOCAL * (-dy * fz + dz * fy)) / Math.max(d, 0.1), d]; };
  let now = 1000, clock = 0, chaseX = 0, drop = 0;
  for (let n = 0; n < Math.round((from + seconds) / FIXED_DT); n++) {
    if (n % 60 === 59) await new Promise((resolve) => setImmediate(resolve)); // the test worker must answer now and then
    tick(game, now); game.simStep(FIXED_DT); now += FIXED_DT * 1000; clock += FIXED_DT;
    const p = game.player, px = p.position.x, py = p.position.y, pz = p.position.z, speed = Number(p.speed ?? 0);
    chaseX += (px * 0.65 - chaseX) * (1 - Math.exp(-9 * FIXED_DT));
    drop += (chaseCameraOffsets(speed, 0, false).drop - drop) * (1 - Math.exp(-3 * FIXED_DT));
    if (n * FIXED_DT < from) continue;
    const ay = Math.max(0, py * 0.85) - drop, at = (x: number, y: number, z: number): [number, number, number] => project(x - chaseX, y - ay, z - pz);
    const fadeAt = (x: number, y: number, d: number): number => { const t = clamp((Math.hypot(((x - W / 2) / FOCAL), ((y - H / 2) / FOCAL)) * speed * TRAFFIC_SHARE / d / ((2 * (H / 2) / FOCAL) * (16 / 9)) - TRAFFIC_COMFORT.from) / (TRAFFIC_COMFORT.full - TRAFFIC_COMFORT.from), 0, 1); return t * t * (3 - 2 * t); };
    looks.forEach((look, which) => {
      const quads: Quad[] = [], put = (c: [number, number, number], hw: number, hh: number, round: boolean, rgb: readonly number[]): void => { const s = FOCAL / c[2]; quads.push({ depth: c[2], x0: c[0] - hw * s, x1: c[0] + hw * s, y0: c[1] - hh * s, y1: c[1] + hh * s, round, rgb }); };
      const tinted = (light: readonly number[], tint: Tint | undefined, c: [number, number, number]): [number, number, number] => { const t = tint?.(c[2]) ?? [1, 1, 1]; return shown(light.map((v, i) => v * t[i]!), fadeAt(c[0], c[1], c[2])); };
      const grey = (v: number): number[] => [enc(v), enc(v), enc(v)].map((q) => Math.round(255 * q));
      for (const x of [-5.4, -1.8, 1.8, 5.4]) for (let i = 0; i < 7; i++) { const c = at(x, 0, (Math.floor(pz / 14) + 1 - i) * 14); if (c[2] > 1.5) { const s = FOCAL / c[2]; quads.push({ depth: c[2] + 60, x0: c[0] - 0.07 * s, x1: c[0] + 0.07 * s, y0: c[1] - s * 0.9, y1: c[1] + s * 0.9, round: false, rgb: grey(DASH) }); } }
      for (const v of game.traffic.vehicles) {
        const rear = at(v.x, v.h / 2, v.z + v.l / 2);
        if (pz - v.z > 140 || rear[2] < 1) continue;
        put(rear, v.w / 2, v.h / 2, false, grey(PAINT[v.type] ?? 0.035));
        if (Number(v.dv ?? 0) < -0.5 || Number(game.traffic._laneBrake[v.flowLane ?? v.lane ?? 0] ?? 0) > 0.5) { const c = at(v.x, v.h > 2.5 ? 0.95 : 0.72, v.z + v.l / 2 + 0.06); put(c, (1.58 * v.w) / 3.8, 0.08, false, tinted(BAR, look.bar, c)); }
      }
      for (const k of game.traffic.pickups) {
        if (k.kind !== "bolt") continue;
        const c = at(k.x, k.y + Math.sin(clock * 2.8 + k.phase) * 0.15, k.z);
        if (c[2] < 0.8 || c[2] > 120) continue;
        put(c, 0.29 * (0.8 + 0.2 * Math.abs(Math.cos(clock * 3.4 + k.phase))), 0.3, true, tinted(COIN, look.coin, c));
      }
      quads.sort((a, b) => b.depth - a.depth);
      const road = Math.round(255 * enc(ROAD)), light = look.gain ?? 1;
      bytes.fill(road);
      for (const q of quads) for (let y = Math.max(0, Math.ceil(q.y0 - 0.5)); y < Math.min(H, q.y1 + 0.5); y++) for (let x = Math.max(0, Math.ceil(q.x0 - 0.5)); x < Math.min(W, q.x1 + 0.5); x++) {
        if (q.round && ((x + 0.5 - (q.x0 + q.x1) / 2) / ((q.x1 - q.x0) / 2 + 0.3)) ** 2 + ((y + 0.5 - (q.y0 + q.y1) / 2) / ((q.y1 - q.y0) / 2 + 0.3)) ** 2 > 1) continue;
        const cover = clamp(Math.min(x + 1, q.x1) - Math.max(x, q.x0), 0, 1) * clamp(Math.min(y + 1, q.y1) - Math.max(y, q.y0), 0, 1), o = (y * W + x) * 3;
        for (let i = 0; i < 3; i++) bytes[o + i] = Math.round(bytes[o + i]! + (q.rgb[i]! - bytes[o + i]!) * cover);
      }
      if (light !== 1) for (let i = 0; i < bytes.length; i++) { const v = bytes[i]! / 255; bytes[i] = Math.min(255, Math.round(255 * enc((v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * light))); }
      films[which]!.push(bytes);
      frame?.(which, n, bytes, W, H);
    });
  }
  return films.map((film) => {
    const { flash } = film.finish("traffic"), bad = flash.spans.filter((s) => s.violation);
    return { seconds: +(bad.reduce((t, s) => t + s.endFrame - s.startFrame + 1, 0) / 60).toFixed(2), area: +Math.max(0, ...flash.spans.map((s) => s.peakAreaFraction)).toFixed(2) };
  });
}
