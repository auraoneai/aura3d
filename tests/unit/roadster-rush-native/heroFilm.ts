import { createCameraShake } from "../../../packages/game/src/motion/impact";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { apexLookAt, hexToUnit } from "../../../apps/showcase-roadster-rush/src/art/look";
import { EDGE_LINE_LEVEL } from "../../../apps/showcase-roadster-rush/src/art/proceduralModels";
import { APEX_PLUMES, rearPlumeGain } from "../../../apps/showcase-roadster-rush/src/art/plume";
import { createFreewayAutopilot } from "../../../apps/showcase-roadster-rush/src/native/autopilot";
import { FIXED_DT } from "../../../apps/showcase-roadster-rush/src/native/constants";
import { RoadsterGame } from "../../../apps/showcase-roadster-rush/src/native/game";
import { Player } from "../../../apps/showcase-roadster-rush/src/native/player";
import { bodyMatrixFromYXZ, displayRoll, rotateOffsetByMat3 } from "../../../apps/showcase-roadster-rush/src/native/presentation";
import { Traffic } from "../../../apps/showcase-roadster-rush/src/native/traffic";
import { FreewayWorld } from "../../../apps/showcase-roadster-rush/src/native/world";
import { APEX_CHASE_POSE, chaseCameraOffsets } from "../../../apps/showcase-roadster-rush/src/render/cinematics";
import { APEX_PLAYER_WAKE, HERO_WAKE, HERO_TRAILS, PLAYER_WAKE_COLOR, TAIL_RIBBON_COLOR, WakeTrail, heroWakeIntensity, playerWakeStrength, type WakeSegment } from "../../../apps/showcase-roadster-rush/src/render/wakes";

/**
 * Films what trails from the player's own car without a GPU: the autopilot drives the real rules, the camera moves as main.ts
 * moves it, and the ribbons and rear flames are drawn with the shaders' own falloffs over a dark road with its painted lines.
 * No traffic, car body, coins, bloom or motion pass, so a pass here is not a pass of the game.
 */
type V3 = [number, number, number];
export interface HeroFilmLook {
  readonly gain?: number; readonly core?: number; readonly near?: readonly [number, number];
  readonly vortex?: number; readonly flame?: number;
  /** In place of `EDGE_LINE_LEVEL`. */
  readonly lines?: number; readonly without?: readonly ("wake" | "tail" | "vortex" | "flame" | "lines")[];
}
const W = 320, H = 180, FOCAL = H / 2 / Math.tan((55 * Math.PI) / 360);
const linear = (hex: string): V3 => hexToUnit(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as V3;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export async function heroFilm(seed: number, seconds: number, looks: readonly HeroFilmLook[], from = 0) {
  const game = new RoadsterGame({ player: new Player(), traffic: new Traffic(), world: new FreewayWorld(), params: new URLSearchParams(`seed=${seed}`), storage: null }) as any;
  game.boot();
  const tick = createFreewayAutopilot();
  game.start();
  const films = looks.map(() => new FilmScanner(W, H, 60)), rgb = new Float32Array(W * H * 3), bytes = new Uint8Array(W * H * 3);
  const shake = createCameraShake({ maxOffset: 0.22, maxRoll: 0.02, decayPerSecond: 1.8 });
  const wakes = APEX_PLAYER_WAKE.nozzles.map(() => new WakeTrail(APEX_PLAYER_WAKE.life, APEX_PLAYER_WAKE.segments));
  const tails = [-0.68, 0.68].map(() => new WakeTrail(0.085, 10)), vortices = [-1.08, 1.08].map(() => new WakeTrail(HERO_TRAILS.vortexLife, 10));
  const segments: WakeSegment[] = [];
  const h = Math.hypot(3, 11.2), f: V3 = [0, -3 / h, -11.2 / h], u: V3 = [0, 11.2 / h, -3 / h], eye = APEX_CHASE_POSE.position;
  let chaseX = 0, drop = 0;
  const project = (p: V3): V3 => { const dx = p[0] - eye[0], dy = p[1] - eye[1], dz = p[2] - eye[2], d = dy * f[1] + dz * f[2]; return [W / 2 + (FOCAL * dx) / Math.max(d, 0.1), H / 2 - (FOCAL * (dy * u[1] + dz * u[2])) / Math.max(d, 0.1), d]; };
  /** A strip between two drawn points; `shade(across, along)` is its light. */
  const strip = (a: V3, b: V3, wa: number, wb: number, add: boolean, shade: (across: number, along: number, dist: number) => V3 | null): void => {
    const steps = 6;
    for (let k = 0; k < steps; k++) {
      const at = (t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      const p = at(k / steps), q = at((k + 1) / steps), A = project(p), B = project(q);
      if (A[2] < 0.4 || B[2] < 0.4) continue;
      const ra = (FOCAL * (wa + ((wb - wa) * k) / steps)) / 2 / A[2], rb = (FOCAL * (wa + ((wb - wa) * (k + 1)) / steps)) / 2 / B[2], dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1e-6, reach = Math.max(ra, rb, 0.5);
      const dist = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
      for (let y = Math.max(0, Math.floor(Math.min(A[1], B[1]) - reach)); y <= Math.min(H - 1, Math.max(A[1], B[1]) + reach); y++) for (let x = Math.max(0, Math.floor(Math.min(A[0], B[0]) - reach)); x <= Math.min(W - 1, Math.max(A[0], B[0]) + reach); x++) {
        const t = ((x + 0.5 - A[0]) * dx + (y + 0.5 - A[1]) * dy) / l2;
        if (t < 0 || t >= 1) continue;
        const across = Math.abs((x + 0.5 - A[0]) * dy - (y + 0.5 - A[1]) * dx) / Math.sqrt(l2) / Math.max(0.5, ra + (rb - ra) * t);
        if (across >= 1) continue;
        const c = shade(across, (k + t) / steps, dist), o = (y * W + x) * 3;
        if (c) for (let i = 0; i < 3; i++) rgb[o + i] = (add ? rgb[o + i]! : 0) + c[i]!;
      }
    }
  };
  let now = 1000, clock = 0;
  for (let n = 0; n < Math.round((from + seconds) / FIXED_DT); n++) {
    // The pilot looks far ahead, so this is slow: let the test worker answer once a simulated second.
    if (n % 60 === 59) await new Promise((resolve) => setImmediate(resolve));
    tick(game, now); game.simStep(FIXED_DT); now += FIXED_DT * 1000; clock += FIXED_DT;
    const p = game.player, px = p.position.x, py = p.position.y, pz = p.position.z, speed = Number(p.speed ?? 0), playing = game.mode === "playing";
    if (p.shakePulse > 0) { shake.add(p.shakePulse * 0.6); p.shakePulse = 0; }
    const sh = shake.update(FIXED_DT);
    chaseX += (px * 0.65 - chaseX) * (1 - Math.exp(-9 * FIXED_DT));
    drop += (chaseCameraOffsets(speed, 0, false).drop - drop) * (1 - Math.exp(-3 * FIXED_DT));
    const ax = chaseX + sh.x, ay = Math.max(0, py * 0.85) + sh.y - drop, draw = (q: V3): V3 => [q[0] - ax, q[1] - ay, q[2] - pz];
    const body = bodyMatrixFromYXZ(Number(p.pivot?.rotation?.x ?? 0), Number(p.mesh?.rotation?.y ?? 0), displayRoll(Number(p.pivot?.rotation?.z ?? 0), Boolean(p.rolling)) + sh.roll), root: V3 = [px, py, pz - 1.15];
    const at = (o: readonly [number, number, number]): V3 => rotateOffsetByMat3(root, body, o);
    const sets = [
      ["wake", wakes, APEX_PLAYER_WAKE.nozzles, { life: APEX_PLAYER_WAKE.life, headWidth: APEX_PLAYER_WAKE.headWidth, tailWidth: APEX_PLAYER_WAKE.tailWidth }, playerWakeStrength(speed, playing), PLAYER_WAKE_COLOR],
      ["tail", tails, [[-0.68, 0.72, 2.12], [0.68, 0.72, 2.12]], { life: 0.085, headWidth: 0.14, tailWidth: 0.04 }, playing ? clamp((speed - 8) / 36, 0, 1) * 0.9 : 0, TAIL_RIBBON_COLOR],
      ["vortex", vortices, [[-1.08, 0.56, 1.45], [1.08, 0.56, 1.45]], { life: HERO_TRAILS.vortexLife, headWidth: 0.1, tailWidth: 0.02 }, playing && py > 1.2 ? clamp((py - 1.2) / 6, 0.15, HERO_TRAILS.vortexStrength) : 0, "#bae6fd"]
    ] as const;
    const drawn = sets.map(([kind, trails, nozzles, options, strength, color]) => trails.flatMap((trail, i) => {
      if (strength <= 0) { trail.clear(); return []; }
      const nozzle = at(nozzles[i] as V3);
      trail.sample(nozzle[0], nozzle[1], nozzle[2], clock); trail.segmentsFrom(nozzle, clock, options, strength, segments);
      return segments.map((s) => ({ kind, color, s: { ...s } }));
    })).flat();
    if (n * FIXED_DT < from) continue;
    const tod = Number(game.world?.timeOfDay ?? 0), night = apexLookAt(tod).signature.tailGain;
    const level = clamp(Math.max(Number(p._rearPlume ?? 0), p.boostVisual ?? p.boosting ? 1 : 0, (p.rocketTimer ?? 0) > 0 ? 1.35 : 0, playing ? 0.28 : 0), 0, 1.45);
    looks.forEach((look, which) => {
      const off = look.without ?? [], gain = heroWakeIntensity(night) * ((look.gain ?? HERO_WAKE.gain) / HERO_WAKE.gain), core = look.core ?? HERO_WAKE.core, near = look.near ?? HERO_WAKE.near;
      for (let i = 0; i < rgb.length; i += 3) { rgb[i] = 0.004; rgb[i + 1] = 0.004; rgb[i + 2] = 0.008; }
      if (!off.includes("lines")) {
        // Light of the lines measured in GPU frames of the m11 run, before `EDGE_LINE_LEVEL`.
        for (const [x, y, w, c] of [[-10.32, 1.07, 0.11, [0.5, 0.3, 0.17]], [10.32, 1.07, 0.11, [0.5, 0.3, 0.17]], [9, 0.02, 0.18, [0.38, 0.36, 0.36]], [-9, 0.02, 0.18, [0.4, 0.27, 0.06]]] as const) for (let z = 4; z > -90; z -= 8) { const k = look.lines ?? EDGE_LINE_LEVEL; strip([x - ax, y - ay, z], [x - ax, y - ay, z - 8], w, w, false, () => [c[0] * k, c[1] * k, c[2] * k]); }
        for (const x of [-5.4, -1.8, 1.8, 5.4]) for (let i = 0; i < 7; i++) { const z = (Math.floor(pz / 14) + 1 - i) * 14 - pz; if (z < 6) strip([x - ax, -ay, Math.min(4.6, z + 2.1)], [x - ax, -ay, z - 2.1], 0.14, 0.14, false, () => [0.16, 0.06, 0.03]); }
      }
      for (const { kind, color, s } of drawn) {
        if (off.includes(kind)) continue;
        const c = linear(color), more = kind === "vortex" ? look.vortex ?? 1 : 1, half = (k: number): V3 => draw([s.center[0] + s.axis[0] * k, s.center[1] + s.axis[1] * k, s.center[2] + s.axis[2] * k]);
        strip(half(0.5), half(-0.5), s.width, s.endWidth, true, (across, along, dist) => {
          const edge = 1 - across * across, a = (s.strength + (s.endStrength - s.strength) * along) * edge * edge * smooth(near[0], near[1], dist) * more, k = edge ** 10 * core;
          return [(c[0] * gain + k) * a, (c[1] * gain + k) * a, (c[2] * gain + k) * a];
        });
      }
      if (level > 0.04 && !off.includes("flame")) {
        const c = linear(APEX_PLUMES.rear.color), power = rearPlumeGain(level) * (look.flame ?? 1), long = 1.45 * 1.1 * level * 0.97, wide = 0.34 * 0.75 * level * 0.97;
        for (const x of [-0.42, 0.42]) {
          const mid = 2.45 + level * 0.35, a = draw(at([x, 0.46, mid - long / 2])), b = draw(at([x, 0.46, mid + long / 2]));
          strip(a, b, wide, wide * 0.18, true, (across, along) => {
            const facing = Math.sqrt(1 - across * across), tip = 1 - along, glow = clamp((1 - facing) ** 2 * 0.85 + 0.25, 0, 1) * tip * 0.72, hot = facing ** 6 * tip * tip * 0.5, k = clamp(glow + hot, 0, 1) * power * 2;
            return [(c[0] * glow + 0.92 * hot) * k, (c[1] * glow + 0.98 * hot) * k, (c[2] * glow + hot) * k];
          });
        }
      }
      for (let i = 0; i < rgb.length; i++) { const v = Math.min(1, rgb[i]!); bytes[i] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); }
      films[which]!.push(bytes);
    });
  }
  return films.map((film) => {
    const { flash } = film.finish("hero"), bad = flash.spans.filter((s) => s.violation);
    return { seconds: +(bad.reduce((t, s) => t + s.endFrame - s.startFrame + 1, 0) / 60).toFixed(2), area: +Math.max(0, ...flash.spans.map((s) => s.peakAreaFraction)).toFixed(2), rate: flash.peakGeneral, at: bad.map((s) => +(from + s.startFrame / 60).toFixed(1)) };
  });
}
