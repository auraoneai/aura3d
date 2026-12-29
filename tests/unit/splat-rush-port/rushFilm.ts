import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { LONG_SMEAR, screenSpeed, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import { Autopilot } from "../../../examples/splat-rush-port/autopilot";
import { LOOKS } from "../../../examples/splat-rush-port/look";
import { PaintComfort } from "../../../examples/splat-rush-port/paintComfort";
import { SplatRushSim } from "../../../examples/splat-rush-port/sim";
import { buildWorld } from "../../../examples/splat-rush-port/world";

/**
 * Plays the real run with the real autopilot, draws the world runtime's own meshes (deck, rails, dashes, gates, trail, splatters,
 * ball, thrown paint) in flat colours and runs them through the scanner of "aura3d film qa". The smear is the shared pass's
 * formula computed here, not the GPU pass. Lighting, clouds, scenery, sprites and HTML are left out.
 */
const W = 160, H = 90, FPS = 60, ASPECT = W / H;
type Rgb = readonly [number, number, number];
const FLAT: Readonly<Record<string, Rgb>> = { deck: [0.75, 0.68, 0.58], rails: [0.62, 0.25, 0.2], dashes: [0.85, 0.8, 0.72], ball: [0.8, 0.25, 0.2] };
const DRAWN = ["deck", "rails", "dashes", "gates", "paint-trail", "splats", "gate-paint-crown", "ball"] as const;
const SKY: Rgb = [0.42, 0.36, 0.6];
const code = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const step01 = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Which areas are kept sharp: today's two, only the small box round the ball that came before them, or no smear at all. */
export type Sharp = "ball and paint" | "ball box" | "no smear";
export interface RushFilm {
  /** Largest flashing share of the scanner's window (limit 0.25), and the seconds over the limit. */
  readonly area: number; readonly seconds: number; readonly at: readonly string[];
  /** Mean share of full sharpness over the pixels of flying paint, and of the trail up to 1.5 m behind the ball; hits seen. */
  readonly paint: number; readonly trail: number; readonly hits: number;
  /** Share of the frames in which at least 40 pixels (0.3% of the picture) are sharp flying paint. */
  readonly shown: number;
}

interface Mesh { positions: Float32Array; tones: Float32Array | null; indices: ArrayLike<number>; at: number[]; scale: number; shown: boolean }
type Json = { runtime?: { id?: string }; geometry?: { positions: ArrayLike<number>; indices: ArrayLike<number>; attributes?: { tone?: { data: ArrayLike<number> } } } };

export function rushFilm(seed: number, from: number, to: number, sharp: Sharp): RushFilm {
  const globals = globalThis as { document?: unknown }, had = "document" in globals;
  if (!had) globals.document = { createElement: () => ({ width: 0, height: 0, getContext: () => new Proxy({}, { get: () => () => undefined }) }) };
  try { return play(seed, from, to, sharp); } finally { if (!had) delete globals.document; }
}

function play(seed: number, from: number, to: number, sharp: Sharp): RushFilm {
  const sim = new SplatRushSim(seed), pilot = new Autopilot(), world = buildWorld({ sim, aspect: ASPECT, look: LOOKS.carnival });
  const meshes = new Map<string, Mesh>();
  for (const n of (world.scene.toJSON() as unknown as { nodes: Json[] }).nodes) {
    const id = n.runtime?.id, g = n.geometry;
    if (id && g && (DRAWN as readonly string[]).includes(id)) meshes.set(id, { positions: Float32Array.from(g.positions), tones: g.attributes?.tone ? Float32Array.from(g.attributes.tone.data) : null, indices: g.indices, at: [0, 0, 0], scale: 1, shown: true });
  }
  let blobs: { m: Float32Array; rgba: Float32Array } | null = null, pose = { position: [0, 5, 9], target: [0, 0, -10], up: [0, 1, 0], fov: 55 };
  const handles = new Map<string, unknown>();
  const handle = (id: string): unknown => {
    let h = handles.get(id);
    if (h) return h;
    const mesh = meshes.get(id);
    h = new Proxy({}, { get: (_t, key) => key === "setPosition" ? (x: number, y: number, z: number) => { if (mesh) mesh.at = [x, y, z]; return h; }
      : key === "setScale" ? (s: number | number[]) => { if (mesh) mesh.scale = typeof s === "number" ? s : s[0]!; return h; }
        : key === "setVisible" ? (on: boolean) => { if (mesh) mesh.shown = on; return h; }
          : key === "setInstanceMatrices" ? (m: Float32Array, _n: number, rgba: Float32Array) => { if (id === "gate-paint-blobs") blobs = { m, rgba }; return h; }
            : key === "updateAttribute" ? (name: string, patch: { array: Float32Array; offset?: number }) => { const to = name === "position" ? mesh?.positions : name === "tone" ? mesh?.tones : null; to?.set(patch.array, (patch.offset ?? 0) * 3); return h; }
              : () => h });
    handles.set(id, h);
    return h;
  };
  const runtime = world.bind({ nodes: { require: handle, get: handle }, camera: { setPose: (p: typeof pose) => { pose = p; } } } as never);
  const sent: Record<string, readonly number[]> = {};
  const comfort = new PaintComfort({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: (_p, key, value) => { sent[key] = [...value as readonly number[]]; } } });
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3), light = new Float32Array(W * H * 3), depth = new Float32Array(W * H), what = new Uint8Array(W * H);
  let paintSum = 0, paintN = 0, trailSum = 0, trailN = 0, hits = 0, up = false, shownFrames = 0, frames = 0;

  for (let i = 0; i < to * FPS && sim.o.phase !== "gameOver"; i++) {
    sim.advance(pilot.next(sim, i));
    pilot.observe(sim);
    runtime.update(sim, ASPECT, { cameraLayers: true });
    comfort.update(1 / FPS, ASPECT, sim.scroll, sim.player, runtime.thrown());
    const thrown = runtime.thrown() !== null;
    if (i >= from * FPS && thrown && !up) hits++;
    up = thrown;
    if (i < from * FPS) continue;

    const eye = pose.position, f = pose.target.map((v, k) => v - eye[k]!), l = Math.hypot(...f), z = f.map((v) => v / l) as number[];
    const r0 = [z[1]! * pose.up[2]! - z[2]! * pose.up[1]!, z[2]! * pose.up[0]! - z[0]! * pose.up[2]!, z[0]! * pose.up[1]! - z[1]! * pose.up[0]!], rl = Math.hypot(...r0), r = r0.map((v) => v / rl);
    const u = [r[1]! * z[2]! - r[2]! * z[1]!, r[2]! * z[0]! - r[0]! * z[2]!, r[0]! * z[1]! - r[1]! * z[0]!], focal = H / 2 / Math.tan((pose.fov * Math.PI) / 360);
    for (let k = 0; k < W * H; k++) { light[k * 3] = SKY[0]; light[k * 3 + 1] = SKY[1]; light[k * 3 + 2] = SKY[2]; depth[k] = 400; what[k] = 0; }
    const project = (x: number, y: number, w: number, out: Float64Array, o: number): void => {
      const a = x - eye[0]!, b = y - eye[1]!, c = w - eye[2]!, d = a * z[0]! + b * z[1]! + c * z[2]!;
      out[o] = W / 2 + (focal * (a * r[0]! + b * r[1]! + c * r[2]!)) / d; out[o + 1] = H / 2 - (focal * (a * u[0]! + b * u[1]! + c * u[2]!)) / d; out[o + 2] = d;
    };
    const p = new Float64Array(9);
    for (const id of DRAWN) {
      const mesh = meshes.get(id);
      if (!mesh?.shown) continue;
      const { positions: q, tones, indices, at, scale } = mesh, flat = FLAT[id];
      for (let t = 0; t < indices.length; t += 3) {
        const v0 = indices[t]! * 3, v1 = indices[t + 1]! * 3, v2 = indices[t + 2]! * 3, z0 = q[v0 + 2]! * scale + at[2]!;
        if (z0 < -70 || z0 > 8.5 || (q[v0] === q[v1] && q[v0 + 2] === q[v1 + 2] && q[v0 + 1] === q[v1 + 1])) continue;
        project(q[v0]! * scale + at[0]!, q[v0 + 1]! * scale + at[1]!, z0, p, 0);
        project(q[v1]! * scale + at[0]!, q[v1 + 1]! * scale + at[1]!, q[v1 + 2]! * scale + at[2]!, p, 3);
        project(q[v2]! * scale + at[0]!, q[v2 + 1]! * scale + at[1]!, q[v2 + 2]! * scale + at[2]!, p, 6);
        if (p[2]! < 0.4 || p[5]! < 0.4 || p[8]! < 0.4) continue;
        const area = (p[3]! - p[0]!) * (p[7]! - p[1]!) - (p[4]! - p[1]!) * (p[6]! - p[0]!);
        if (Math.abs(area) < 1e-6) continue;
        const x0 = Math.max(0, Math.ceil(Math.min(p[0]!, p[3]!, p[6]!) - 0.5)), x1 = Math.min(W - 1, Math.floor(Math.max(p[0]!, p[3]!, p[6]!) - 0.5)), y0 = Math.max(0, Math.ceil(Math.min(p[1]!, p[4]!, p[7]!) - 0.5)), y1 = Math.min(H - 1, Math.floor(Math.max(p[1]!, p[4]!, p[7]!) - 0.5));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const a = ((p[3]! - x - 0.5) * (p[7]! - y - 0.5) - (p[4]! - y - 0.5) * (p[6]! - x - 0.5)) / area, b = ((p[6]! - x - 0.5) * (p[1]! - y - 0.5) - (p[7]! - y - 0.5) * (p[0]! - x - 0.5)) / area, c = 1 - a - b;
          if (a < 0 || b < 0 || c < 0) continue;
          const k = y * W + x, d = 1 / (a / p[2]! + b / p[5]! + c / p[8]!);
          if (d >= depth[k]!) continue;
          depth[k] = d;
          for (let ch = 0; ch < 3; ch++) light[k * 3 + ch] = flat ? flat[ch]! : tones![v0 + ch]!;
          what[k] = id === "gate-paint-crown" ? 1 : id === "paint-trail" ? 2 : 0;
        }
      }
    }
    const paint = blobs as { m: Float32Array; rgba: Float32Array } | null;
    for (let b = 0; paint && b < paint.m.length / 16; b++) {
      const { m } = paint, o = b * 16, wide = Math.hypot(m[o]!, m[o + 2]!) / 2, high = m[o + 5]! / 2;
      if (m[o + 13]! < -1 || high < 0.01) continue;
      project(m[o + 12]!, m[o + 13]!, m[o + 14]!, p, 0);
      if (p[2]! < 0.4) continue;
      const rx = Math.max(0.5, (focal * wide) / p[2]!), ry = Math.max(0.5, (focal * Math.max(high, wide * 0.45)) / p[2]!);
      for (let y = Math.max(0, Math.floor(p[1]! - ry)); y <= Math.min(H - 1, p[1]! + ry); y++) for (let x = Math.max(0, Math.floor(p[0]! - rx)); x <= Math.min(W - 1, p[0]! + rx); x++) {
        const k = y * W + x;
        if (((x + 0.5 - p[0]!) / rx) ** 2 + ((y + 0.5 - p[1]!) / ry) ** 2 > 1 || p[2]! - 0.1 >= depth[k]!) continue;
        depth[k] = p[2]!; what[k] = m[o + 14]! < 1.5 ? 1 : 3;
        for (let ch = 0; ch < 3; ch++) light[k * 3 + ch] = paint.rgba[b * 4 + ch]!;
      }
    }

    if (sharp !== "no smear" && sent.u_move) {
      const uniforms = { move: sent.u_move, turn: sent.u_turn, lens: sent.u_lens, subject: sent.u_subject, subjectReach: sent.u_subjectReach, second: sent.u_second, secondReach: sent.u_secondReach } as unknown as ComfortUniforms;
      if (sharp === "ball box") {
        const s = 0.55 * sim.player.scale, q = new Float64Array(3);
        project(sim.player.x, sim.player.y + 0.3, sim.player.z, q, 0);
        Object.assign(uniforms, { subject: [q[0]! / W, 1 - q[1]! / H, ((s + 0.6) * focal) / q[2]! / W, ((s + 0.7) * focal) / q[2]! / H], subjectReach: [q[2]!, s + 0.6], second: [0.5, 0.5, 0, 0], secondReach: [4, 1] });
      }
      const keep = smear(light, depth, uniforms);
      const behind = eye[2]! - sim.player.z;
      let clear = 0;
      for (let k = 0; k < W * H; k++) {
        if (what[k] === 1) { paintSum += keep[k]!; paintN++; if (keep[k]! > 0.8) clear++; }
        else if (what[k] === 2 && depth[k]! > Math.hypot(behind - 1.5, eye[1]!) * 0.985) { trailSum += keep[k]!; trailN++; }
      }
      frames++;
      if (clear >= 40) shownFrames++;
    }
    for (let k = 0; k < W * H * 3; k++) rgb[k] = code(light[k]!);
    scanner.push(rgb);
  }
  comfort.dispose();
  const spans = scanner.finish("splat rush").flash.spans, bad = spans.filter((s) => s.violation);
  return {
    area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), seconds: bad.reduce((sum, s) => sum + (s.endFrame - s.startFrame + 1) / FPS, 0), at: bad.map((s) => s.kind + "@" + (from + s.startFrame / FPS).toFixed(1)),
    paint: paintN ? paintSum / paintN : 1, trail: trailN ? trailSum / trailN : 1, hits, shown: frames ? shownFrames / frames : 0
  };
}

/** The shared pass at `LONG_SMEAR`, on display-linear RGB. Returns the share of sharpness kept per pixel (1: untouched). */
function smear(light: Float32Array, depth: Float32Array, uniforms: ComfortUniforms): Float32Array {
  const { from, full, smear: s, limit, gain } = LONG_SMEAR, { move, turn, lens } = uniforms, n = W * H;
  const near = new Float32Array(n * 3), across = new Float32Array(n * 3), average = new Float32Array(n * 3), kept = new Float32Array(n).fill(1);
  for (let k = 0; k < n; k++) { const m = 1 + Math.max(light[k * 3]!, light[k * 3 + 1]!, light[k * 3 + 2]!); for (let c = 0; c < 3; c++) near[k * 3 + c] = light[k * 3 + c]! / m; }
  const blur = (src: Float32Array, dst: Float32Array, sx: number, sy: number): void => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let i = -6; i <= 6; i++) { const o = Math.round((0.12 * W * i) / 6); sum += src[(Math.max(0, Math.min(H - 1, y + sy * o)) * W + Math.max(0, Math.min(W - 1, x + sx * o))) * 3 + c]!; }
      dst[(y * W + x) * 3 + c] = sum / 13;
    }
  };
  blur(near, across, 1, 0); blur(across, average, 0, 1);
  const inside = (at: readonly number[], reach: readonly number[], u: number, v: number, z: number): number => (1 - step01(0.75, 1, Math.hypot((u - at[0]!) / Math.max(at[2]!, 1e-4), (v - at[1]!) / Math.max(at[3]!, 1e-4)))) * (1 - step01(0.7, 1, Math.abs(z - reach[0]!) / Math.max(reach[1]!, 1e-4)));
  const sharp = (u: number, v: number, z: number): number => Math.max(inside(uniforms.subject, uniforms.subjectReach, u, v, z), inside(uniforms.second!, uniforms.secondReach!, u, v, z));
  const luma = (a: Float32Array, k: number): number => a[k * 3]! * 0.2126 + a[k * 3 + 1]! * 0.7152 + a[k * 3 + 2]! * 0.0722, sum = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x, u = (x + 0.5) / W, v = 1 - (y + 0.5) / H, z = depth[k]!, speed = screenSpeed(uniforms, u, v, z), fade = step01(from, full, speed) * (1 - sharp(u, v, z));
    kept[k] = 1 - fade;
    if (fade <= 0.001) continue;
    const a = (u * 2 - 1) * lens[0], b = (v * 2 - 1) * lens[1], bend = a * turn[0] + b * turn[1], seconds = Math.min(s.seconds * fade, s.longest / speed);
    const pu = (((a * move[2] - move[0]) / z - turn[0] - a * bend) / (2 * lens[0])) * seconds, pv = (((b * move[2] - move[1]) / z - turn[1] - b * bend) / (2 * lens[1])) * seconds;
    let total = 1;
    for (let c = 0; c < 3; c++) sum[c] = near[k * 3 + c]!;
    for (let i = 0; i < s.taps; i++) {
      const tu = u + pu * ((i + 0.5) / s.taps - 0.5), tv = v + pv * ((i + 0.5) / s.taps - 0.5);
      if (tu < 0 || tv <= 0 || tu >= 1 || tv > 1) continue;
      const o = Math.floor((1 - tv) * H) * W + Math.floor(tu * W), far = depth[o]!, w = (1 + (s.behind - 1) * step01(1.3, 2.5, far / z)) * (1 - sharp(tu, tv, far));
      for (let c = 0; c < 3; c++) sum[c] = sum[c]! + near[o * 3 + c]! * w;
      total += w;
    }
    const mixed = (sum[0]! * 0.2126 + sum[1]! * 0.7152 + sum[2]! * 0.0722) / total, around = luma(average, k), most = mixed > around ? limit.bright : limit.dark, over = Math.max(Math.abs(mixed - around) - limit.knee, 0), room = most - limit.knee;
    const scale = Math.min(gain[1], Math.max(gain[0], (mixed - Math.sign(mixed - around) * (over - room * (1 - Math.exp(-over / room))) * fade) / Math.max(mixed, 1e-4))) / total;
    const top = Math.min(0.98, Math.max(sum[0]!, sum[1]!, sum[2]!) * scale), fit = top / Math.max(1e-4, Math.max(sum[0]!, sum[1]!, sum[2]!) * scale);
    for (let c = 0; c < 3; c++) light[k * 3 + c] = (sum[c]! * scale * fit) / (1 - top);
  }
  return kept;
}