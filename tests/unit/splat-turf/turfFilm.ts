import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { LONG_SMEAR, narrowShare, narrowStrength, screenSpeed, type ComfortStrength, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import { diffSounds, type FrameState } from "../../../apps/showcase-splat-turf/src/audio";
import { AutoplayDriver } from "../../../apps/showcase-splat-turf/src/autopilot";
import { TurfComfort } from "../../../apps/showcase-splat-turf/src/comfort";
import { LOOK, linear, paintColorFor } from "../../../apps/showcase-splat-turf/src/look";
import { ChaseCamera } from "../../../apps/showcase-splat-turf/src/presentation";
import { CONFIG, SplatTurfSim } from "../../../apps/showcase-splat-turf/src/sim";
import { buildWorld } from "../../../apps/showcase-splat-turf/src/world";

/**
 * Plays the real run with the real autopilot at a frame shape and draws what lies on and flies over the deck: painted cells with
 * a wet sheen, solvent strips, the thrown blobs, rival karts and cans. The shared smear (its formula, not the GPU pass) and the
 * AgX tone curve follow, then the scanner of "aura3d film qa". Scenery, lighting, bloom, sprites and HTML are left out.
 */
const FPS = 60;
type Rgb = readonly [number, number, number];
const DECK: Rgb = [0.62, 0.57, 0.48], KERB: Rgb = [0.1, 0.06, 0.24], CLOUD: Rgb = [0.75, 0.85, 1], GOLD: Rgb = [0.7, 0.5, 0.1], KART: Rgb = [0.8, 0.05, 0.25];
const step01 = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface TurfFilm {
  /** Largest flashing share of the scanner's window (limit 0.25), seconds over the limit, and where. */
  readonly area: number; readonly seconds: number; readonly at: readonly string[];
  /** Share of the paint's pixels that the smear turned near white. */
  readonly white: number;
}

export function turfFilm(options: { readonly width: number; readonly height: number; readonly seed: number; readonly from: number; readonly to: number; readonly strength?: ComfortStrength; readonly still?: (at: number, rgb: Uint8Array) => void }): TurfFilm {
  const { width: W, height: H, seed, from, to, strength = LONG_SMEAR } = options, aspect = W / H, n = W * H;
  const sim = new SplatTurfSim(seed), pilot = new AutoplayDriver(), world = buildWorld({ sim, aspect }), chase = new ChaseCamera(sim);
  let pose = { position: [0, 5, 9], target: [0, 0.5, -10], up: [0, 1, 0], fov: 55 };
  const pools = new Map<string, { m: Float32Array; rgba: Float32Array | undefined }>(), handles = new Map<string, unknown>();
  const handle = (id: string): unknown => {
    let h = handles.get(id);
    if (!h) handles.set(id, h = new Proxy({}, { get: (_t, key) => key === "setInstanceMatrices" ? (m: Float32Array, _n: number, rgba?: Float32Array) => { pools.set(id, { m, rgba: rgba ?? pools.get(id)?.rgba }); return h; } : () => h }));
    return h;
  };
  const runtime = world.bind({ nodes: { require: handle, get: handle }, camera: { setPose: (p: typeof pose) => { pose = p; } } } as never);
  const comfort = new TurfComfort({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } });
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(n * 3), light = new Float32Array(n * 3), depth = new Float32Array(n), paint = new Uint8Array(n);
  const read = (): FrameState => { const o = sim.o; return { phase: o.phase, cansGrabbed: o.cansGrabbed, solventHits: o.solventHits, eraserHits: o.eraserHits, stretches: o.stretches, milestones: o.milestones, combo: o.combo }; };
  let before = read(), whiteN = 0, paintN = 0;

  for (let i = 0; i < to * FPS; i++) {
    sim.advance(pilot.next(sim));
    chase.step(sim);
    const now = read();
    for (const { sound } of diffSounds(before, now)) if (sound === "can" || sound === "solvent" || sound === "eraser" || sound === "stretch") runtime.spawnInkBurst(sound);
    before = now;
    const { o } = sim, { distance, laneOffset } = o;
    runtime.update(sim, aspect, { camera: chase.at(1) } as never);
    comfort.update(1 / FPS, aspect, distance, laneOffset, runtime.thrown);
    if (i < from * FPS) continue;

    const eye = pose.position, f = pose.target.map((v, k) => v - eye[k]!), l = Math.hypot(...f), [fx, fy, fz] = f.map((v) => v / l) as [number, number, number], flat = Math.hypot(fx, fz), rx = -fz / flat, rz = fx / flat, ux = -fy * fx / flat, uz = -fy * fz / flat, focal = H / 2 / Math.tan((pose.fov * Math.PI) / 360);
    const strips = o.strips.filter((s) => s.active && s.row - distance < 40 && s.row - distance > -14);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = (x + 0.5 - W / 2) / focal, b = (H / 2 - y - 0.5) / focal, dy = fy + flat * b, k = y * W + x, d = dy < -1e-3 ? -eye[1]! / dy : 400;
      const X = eye[0]! + (fx + rx * a + ux * b) * d, row = distance - (eye[2]! + (fz + rz * a + uz * b) * d);
      let c: Rgb = CLOUD, gloss = 0;
      paint[k] = 0;
      if (d < 200 && Math.abs(X) < 3.6) {
        c = Math.abs(X) > 3.2 ? KERB : Math.abs((((row + 12.5) % 25) + 25) % 25 - 12.5) < 0.15 ? GOLD : DECK;
        const col = Math.floor(X + CONFIG.LANE_LIMIT + 0.5), cell = Math.floor(row);
        if (col >= 0 && col < CONFIG.GRID_COLS && cell >= 0 && cell < CONFIG.RUN_LENGTH && sim.grid[cell * CONFIG.GRID_COLS + col] === 1) {
          c = linear(paintColorFor(cell)); paint[k] = 1;
          // The wet sheen: a pale arc at every ripple (one each 1.35 m) and along both edges.
          const edge = Math.abs(((X + CONFIG.LANE_LIMIT + 0.5) % 1) - 0.5), wave = Math.abs(((row + 0.5 * edge) / 1.35) % 1 - 0.5);
          gloss = Math.max(0.5 * step01(0.4, 0.5, wave), 0.3 * step01(0.36, 0.48, edge));
        }
        for (const s of strips) if (col === s.col && row >= s.row && row < s.row + CONFIG.SOLVENT_LENGTH) { c = linear(LOOK.solvent); gloss = Math.abs((row * 0.8) % 1 - 0.5) < 0.12 ? 0.3 : 0; paint[k] = 0; }
      }
      depth[k] = Math.min(400, d);
      for (let ch = 0; ch < 3; ch++) light[k * 3 + ch] = c[ch]! + gloss;
    }
    const ball = (x: number, y: number, z: number, wide: number, high: number, c: Rgb, isPaint: boolean): void => {
      const qx = x - eye[0]!, qy = y - eye[1]!, qz = z - eye[2]!, d = qx * fx + qy * fy + qz * fz;
      if (d < 0.5) return;
      const cx = W / 2 + (focal * (qx * rx + qz * rz)) / d, cy = H / 2 - (focal * (qx * ux + qy * flat + qz * uz)) / d, w = (focal * wide) / d, h = (focal * high) / d;
      for (let py = Math.max(0, Math.floor(cy - h)); py <= Math.min(H - 1, cy + h); py++) for (let px = Math.max(0, Math.floor(cx - w)); px <= Math.min(W - 1, cx + w); px++) {
        const u = (px + 0.5 - cx) / w, v = (py + 0.5 - cy) / h, k = py * W + px;
        if (u * u + v * v > 1 || d > depth[k]! + 0.3) continue;
        depth[k] = d; paint[k] = isPaint ? 1 : 0;
        const shine = isPaint && (u + 0.3) ** 2 + (v + 0.4) ** 2 < 0.05 ? 0.6 : 0;
        for (let ch = 0; ch < 3; ch++) light[k * 3 + ch] = c[ch]! + shine;
      }
    };
    for (const [id, { m, rgba }] of pools) {
      const blobs = /blobs/.test(id), solid = id === "bots" ? [0.12, 0.12, 0.16] as const : id === "cans" ? [0.7, 0.35, 0.02] as const : null;
      if (!blobs && !solid) continue;
      for (let q = 0; q < m.length / 16; q++) {
        const o16 = q * 16, wide = Math.hypot(m[o16]!, m[o16 + 1]!, m[o16 + 2]!) / 2, high = Math.hypot(m[o16 + 4]!, m[o16 + 5]!, m[o16 + 6]!) / 2, z = m[o16 + 14]!;
        if (wide < 0.02 || m[o16 + 13]! < -2 || z < -45 || z > 8.5) continue;
        if (blobs) ball(m[o16 + 12]!, m[o16 + 13]!, z, wide, Math.max(high, wide * 0.55), [rgba![q * 4]!, rgba![q * 4 + 1]!, rgba![q * 4 + 2]!], true);
        else ball(m[o16 + 12]!, m[o16 + 13]! + 0.4, z, 0.45, 0.45, solid!, false);
      }
    }
    ball(laneOffset, 0.5, 0.9, 0.62, 0.8, KART, false);
    smear(light, depth, W, H, comfort.uniforms, strength);
    for (let k = 0; k < n; k++) {
      tone(light, k * 3, rgb);
      if (paint[k]) { paintN++; if (Math.min(rgb[k * 3]!, rgb[k * 3 + 1]!, rgb[k * 3 + 2]!) > 205) whiteN++; }
    }
    options.still?.(i / FPS, rgb);
    scanner.push(rgb);
  }
  comfort.dispose();
  const spans = scanner.finish("splat turf").flash.spans, bad = spans.filter((s) => s.violation);
  return { area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), seconds: bad.reduce((sum, s) => sum + (s.endFrame - s.startFrame + 1) / FPS, 0), at: bad.map((s) => `${s.kind}@${(from + s.startFrame / FPS).toFixed(1)}`), white: paintN ? whiteN / paintN : 0 };
}

/** AgX at the game's exposure (packages/rendering/src/output/ToneMappingOperators.glsl.ts), to sRGB bytes. The grade is left out. */
function tone(light: Float32Array, o: number, out: Uint8Array): void {
  const r = light[o]! * 0.78, g = light[o + 1]! * 0.78, b = light[o + 2]! * 0.78;
  const w = [0.6274 * r + 0.3293 * g + 0.0433 * b, 0.0691 * r + 0.9195 * g + 0.0113 * b, 0.0164 * r + 0.088 * g + 0.8956 * b] as const;
  const inset = [0.856627 * w[0] + 0.095121 * w[1] + 0.048252 * w[2], 0.137319 * w[0] + 0.761242 * w[1] + 0.101439 * w[2], 0.111898 * w[0] + 0.076799 * w[1] + 0.811302 * w[2]];
  const c = inset.map((v) => { const x = Math.min(1, Math.max(0, (Math.log2(Math.max(v, 1e-10)) + 12.47393) / 16.5)); return (((((15.5 * x - 40.14) * x + 31.96) * x - 6.868) * x + 0.4298) * x + 0.1191) * x - 0.00232; }) as [number, number, number];
  const d = [1.127101 * c[0] - 0.110607 * c[1] - 0.016494 * c[2], -0.14133 * c[0] + 1.157824 * c[1] - 0.016494 * c[2], -0.14133 * c[0] - 0.110607 * c[1] + 1.251936 * c[2]].map((v) => Math.max(0, v) ** 2.2) as [number, number, number];
  const s = [1.6605 * d[0] - 0.5876 * d[1] - 0.0728 * d[2], -0.1246 * d[0] + 1.1329 * d[1] - 0.0083 * d[2], -0.0182 * d[0] - 0.1006 * d[1] + 1.1187 * d[2]];
  for (let k = 0; k < 3; k++) { const v = Math.min(1, Math.max(0, s[k]!)); out[o + k] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); }
}

/** The shared passes at any frame shape: local average (at a fifth of the size), smear, brightness limit. */
function smear(light: Float32Array, depth: Float32Array, W: number, H: number, uniforms: ComfortUniforms, strength: ComfortStrength): void {
  const { move, turn, lens } = uniforms, narrow = narrowShare(lens), slim = narrowStrength(strength), or = (wide: number, slender: number): number => wide + (slender - wide) * narrow;
  const from = or(strength.from, slim.from), full = or(strength.full, slim.full), seconds = or(strength.smear.seconds, slim.smear.seconds), longest = or(strength.smear.longest, slim.smear.longest), most = or(strength.smear.taps, slim.smear.taps);
  const knee = or(strength.limit.knee, slim.limit.knee), bright = or(strength.limit.bright, slim.limit.bright), dark = or(strength.limit.dark, slim.limit.dark), least = or(strength.gain[0], slim.gain[0]), top = or(strength.gain[1], slim.gain[1]);
  const n = W * H, near = new Float32Array(n * 3), luma = (r: number, g: number, b: number): number => r * 0.2126 + g * 0.7152 + b * 0.0722;
  for (let k = 0; k < n; k++) { const m = 1 + Math.max(light[k * 3]!, light[k * 3 + 1]!, light[k * 3 + 2]!); for (let c = 0; c < 3; c++) near[k * 3 + c] = light[k * 3 + c]! / m; }
  const w = Math.ceil(W / 5), h = Math.ceil(H / 5), small = new Float32Array(w * h), across = new Float32Array(w * h), average = new Float32Array(w * h), count = new Float32Array(w * h);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = (y * W + x) * 3, q = Math.floor(y / 5) * w + Math.floor(x / 5); small[q] = small[q]! + luma(near[k]!, near[k + 1]!, near[k + 2]!); count[q] = count[q]! + 1; }
  for (let q = 0; q < w * h; q++) small[q] = small[q]! / count[q]!;
  const reach = 0.12 * (1 + ((16 / 9) * (H / W) - 1) * narrow) * w;
  const blur = (src: Float32Array, dst: Float32Array, sx: number, sy: number): void => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let sum = 0; for (let i = -6; i <= 6; i++) { const o = Math.round((reach * i) / 6); sum += src[Math.max(0, Math.min(h - 1, y + sy * o)) * w + Math.max(0, Math.min(w - 1, x + sx * o))]!; } dst[y * w + x] = sum / 13; } };
  blur(small, across, 1, 0); blur(across, average, 0, 1);
  const inside = (at: readonly number[], range: readonly number[], u: number, v: number, z: number): number => (1 - step01(0.75, 1, Math.hypot((u - at[0]!) / Math.max(at[2]!, 1e-4), (v - at[1]!) / Math.max(at[3]!, 1e-4)))) * (1 - step01(0.7, 1, Math.abs(z - range[0]!) / Math.max(range[1]!, 1e-4)));
  const sharp = (u: number, v: number, z: number): number => Math.max(inside(uniforms.subject, uniforms.subjectReach, u, v, z), inside(uniforms.second!, uniforms.secondReach!, u, v, z)), sum = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x, u = (x + 0.5) / W, v = 1 - (y + 0.5) / H, z = depth[k]!, speed = screenSpeed(uniforms, u, v, z), fade = step01(from, full, speed) * (1 - sharp(u, v, z));
    if (fade <= 0.001) continue;
    const a = (u * 2 - 1) * lens[0], b = (v * 2 - 1) * lens[1], bend = a * turn[0] + b * turn[1], time = Math.min(seconds * fade, longest / speed);
    const pu = (((a * move[2] - move[0]) / z - turn[0] - a * bend) / (2 * lens[0])) * time, pv = (((b * move[2] - move[1]) / z - turn[1] - b * bend) / (2 * lens[1])) * time, taps = Math.round(most);
    let total = 1;
    for (let c = 0; c < 3; c++) sum[c] = near[k * 3 + c]!;
    for (let i = 0; i < taps; i++) {
      const tu = u + pu * ((i + 0.5) / taps - 0.5), tv = v + pv * ((i + 0.5) / taps - 0.5);
      if (tu < 0 || tv <= 0 || tu >= 1 || tv > 1) continue;
      const o = Math.floor((1 - tv) * H) * W + Math.floor(tu * W), far = depth[o]!, share = (1 + (strength.smear.behind - 1) * step01(1.3, 2.5, far / z)) * (1 - sharp(tu, tv, far));
      for (let c = 0; c < 3; c++) sum[c] = sum[c]! + near[o * 3 + c]! * share;
      total += share;
    }
    const mixed = luma(sum[0]!, sum[1]!, sum[2]!) / total, around = average[Math.floor(y / 5) * w + Math.floor(x / 5)]!, over = Math.max(Math.abs(mixed - around) - knee, 0), room = (mixed > around ? bright : dark) - knee;
    const lift = Math.min(top, Math.max(least, (mixed - Math.sign(mixed - around) * (over - room * (1 - Math.exp(-over / room))) * fade) / Math.max(mixed, 1e-4)));
    // In a narrow frame no channel goes above the surroundings or its own value; the missing brightness is grey (`keepHue` of the shared pass).
    const c3 = [sum[0]! / total, sum[1]! / total, sum[2]! / total], peak = Math.max(c3[0]!, c3[1]!, c3[2]!, around);
    for (let c = 0; c < 3; c++) c3[c] = c3[c]! * lift;
    const cap = Math.min(1, peak / Math.max(c3[0]!, c3[1]!, c3[2]!, 1e-4)), bright1 = luma(c3[0]!, c3[1]!, c3[2]!), grey = (bright1 - bright1 * cap) / Math.max(peak - bright1 * cap, 1e-4);
    for (let c = 0; c < 3; c++) { const held = c3[c]! * cap; c3[c] = c3[c]! + (held + (peak - held) * grey - c3[c]!) * narrow; }
    const fit = Math.min(1, 0.98 / Math.max(c3[0]!, c3[1]!, c3[2]!, 1e-4)), last = Math.max(c3[0]!, c3[1]!, c3[2]!) * fit;
    for (let c = 0; c < 3; c++) light[k * 3 + c] = (c3[c]! * fit) / (1 - last);
  }
}