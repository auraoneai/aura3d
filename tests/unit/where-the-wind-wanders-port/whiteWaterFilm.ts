import { createAutopilot } from "../../../examples/where-the-wind-wanders-port/autopilot";
import { CLEARANCE_CHEST, aimForLift, canopyObstacles, clearedFollowPose, crownClearance, followCameraClearance, liftLensOverGround, raiseLensKeepingDistance, sailObstacles, structureObstacles } from "../../../examples/where-the-wind-wanders-port/camera-clearance";
import { FOLLOW_ZOOM, FOLLOW_ZOOM_Y } from "../../../examples/where-the-wind-wanders-port/camera-seq";
import { buildSceneColliders } from "../../../examples/where-the-wind-wanders-port/colliders";
import { buildScenery } from "../../../examples/where-the-wind-wanders-port/scenery";
import { CAMERA_OFFSET, VIRTUAL_STEP_MS, createState, stepFrame } from "../../../examples/where-the-wind-wanders-port/sim";
import { streamInfo, terrainHeight } from "../../../examples/where-the-wind-wanders-port/terrain";
import { waterHeight } from "../../../examples/where-the-wind-wanders-port/waterTrail";
import { TONGUES, WHITE_WATER } from "../../../examples/where-the-wind-wanders-port/whiteWater";
import { LANDSCAPE_FOLLOW_RATE, followFraming, followTargetFor } from "../../../examples/where-the-wind-wanders-port/world";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";

/**
 * Films the meadow stream without a GPU: the autopilot walks the real route, the camera follows as in world.ts, and the white
 * water is computed as its shader does. Banks, grass tufts, tree crowns and the keeper stand in front of it. No flowers, spray,
 * windmill, light or post effects, so a pass here is not a pass of the game.
 */
type V = [number, number, number];
export type WhiteWaterLook = { [K in keyof typeof WHITE_WATER]: K extends "color" ? readonly number[] : number };
const W = 160, H = 90, ASPECT = 16 / 9, FPS = 1000 / VIRTUAL_STEP_MS;
/** Displayed colours sampled from the GPU pictures of the m14 run. */
const WATER: V = [134, 162, 150], WHITE: V = [222, 226, 224], GRASS: V = [110, 140, 52], BLADE: V = [92, 122, 44], CROWN: V = [150, 140, 60], COAT: V = [140, 110, 60];
const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x: number, y: number): number => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x: number, y: number): number => {
  const i = Math.floor(x), j = Math.floor(y), u = smooth(0, 1, x - i), v = smooth(0, 1, y - j);
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
};

/** Cover of the white water at `across` (0 middle, 1 bank), `run` metres down the stream and `t` seconds; the lace at its average. */
export function whiteWaterAt(across: number, run: number, t: number, w: WhiteWaterLook = WHITE_WATER): number {
  let tongue = 0;
  for (const at of TONGUES) tongue = Math.max(tongue, smooth(-0.8, w.full, run - at) * (1 - smooth(w.thins, w.gone, run - at)));
  const streak = smooth(0.28, 0.72, noise(((across + 1) / 2) * w.across, (run - t * w.flow) * w.along));
  return tongue * (w.least + (1 - w.least) * streak) * (1 - w.lace * 0.5) * (1 - smooth(0.82, 1, Math.abs(across))) * w.cover;
}

export function streamFilm(seconds: number, look: WhiteWaterLook = WHITE_WATER, each?: (rgb: Uint8Array, second: number) => void) {
  const sc = buildScenery(4242, { bell: true, cottage: true, trees: true, stones: true, shrubs: true });
  const rails = buildSceneColliders(sc, { modelSet: true, stones: true, idol: true }).rails, fixed = [...structureObstacles(), ...sailObstacles(sc.windmillHub)], crowns = canopyObstacles(sc.canopies);
  const s = createState(), pilot = createAutopilot(), dt = VIRTUAL_STEP_MS / 1000, framing = followFraming(0, ASPECT), tan = Math.tan((framing.fov * Math.PI) / 360);
  const aim = { x: s.pos.x + 2, y: terrainHeight(s.pos.x, s.pos.z) + 1.8, z: s.pos.z - 3.5 }, film = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3), share: number[] = [];
  let boom = 1, rise = 0;
  for (let f = 0; f < seconds / dt && !s.complete; f++) {
    stepFrame(s, pilot.next(s, dt), VIRTUAL_STEP_MS, rails);
    const y = terrainHeight(s.pos.x, s.pos.z) + s.hop.height, [tx, ty, tz] = followTargetFor(s.pos.x, y - s.hop.height, s.pos.z, { x: 0, z: 0 }, 0, ASPECT), k = 1 - Math.exp(-LANDSCAPE_FOLLOW_RATE * dt);
    aim.x += (tx - aim.x) * k; aim.y += (ty - aim.y) * k; aim.z += (tz - aim.z) * k;
    let eye: V = [aim.x + CAMERA_OFFSET.x * FOLLOW_ZOOM, aim.y + framing.y * FOLLOW_ZOOM_Y, aim.z + CAMERA_OFFSET.z * FOLLOW_ZOOM], target: V = [aim.x, aim.y, aim.z];
    const chest: V = [s.pos.x, y + CLEARANCE_CHEST, s.pos.z], crown = crownClearance(chest, eye, crowns), want = Math.min(followCameraClearance(chest, eye, fixed), crown.frac);
    boom = want <= boom ? want : boom + (want - boom) * (1 - Math.exp(-2.2 * dt));
    if (boom < 0.999) { const c = clearedFollowPose(chest, eye, target, boom); eye = c.position; target = c.target; }
    const before = eye[1];
    rise += (crown.lift - rise) * (1 - Math.exp(-(crown.lift > rise ? 10 : 2) * dt));
    eye = raiseLensKeepingDistance(chest, eye, rise);
    eye = raiseLensKeepingDistance(chest, eye, liftLensOverGround(chest, eye, terrainHeight)[1] - eye[1]);
    eye = liftLensOverGround(chest, eye, terrainHeight);
    target = aimForLift(target, chest, eye[1] - before);

    const d: V = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]], length = Math.hypot(...d), fw: V = [d[0] / length, d[1] / length, d[2] / length], flat = Math.hypot(fw[0], fw[2]);
    const rt: V = [-fw[2] / flat, 0, fw[0] / flat], up: V = [-fw[1] * rt[2], flat, fw[1] * rt[0]];
    let white = 0;
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      const a = (((px + 0.5) / W) * 2 - 1) * tan * ASPECT, b = (1 - ((py + 0.5) / H) * 2) * tan, o = (py * W + px) * 3;
      const ray: V = [fw[0] + rt[0] * a + up[0] * b, fw[1] + up[1] * b, fw[2] + rt[2] * a + up[2] * b];
      let c: readonly number[] = GRASS;
      if (ray[1] < -0.01) {
        let level = 0.2, t = 0, x = 0, z = 0;
        for (let i = 0; i < 4; i++) { t = (level - eye[1]) / ray[1]; x = eye[0] + ray[0] * t; z = eye[2] + ray[2] * t; level = waterHeight(x, z); }
        const at = t > 0 && t < 45 ? streamInfo(x, z) : null, half = at ? 1.3 + 0.35 * Math.sin(at.along * 0.27) : 1;
        if (at && at.dist < half) {
          const cover = whiteWaterAt(at.dist / half, at.along, f * dt, look);
          let hidden = false;
          for (let i = 1; i <= 26 && !hidden; i++) {
            const q = t * (1 - i * 0.022), qx = eye[0] + ray[0] * q, qz = eye[2] + ray[2] * q, over = eye[1] + ray[1] * q - terrainHeight(qx, qz);
            if (over > 2.2) break;
            if (streamInfo(qx, qz).dist < half + 0.25) continue;
            const tuft = hash(Math.floor(qx / 0.16), Math.floor(qz / 0.16));
            hidden = over < (tuft > 0.6 ? 0.2 + 0.35 * tuft : 0.02);
          }
          c = hidden ? BLADE : WATER.map((v, i) => v + (WHITE[i]! - v) * cover);
          if (!hidden && cover > 0.4) white++;
        }
      }
      rgb[o] = c[0]!; rgb[o + 1] = c[1]!; rgb[o + 2] = c[2]!;
    }
    const disc = (x: number, y2: number, z: number, rx: number, ry: number, colour: V): void => {
      const e: V = [x - eye[0], y2 - eye[1], z - eye[2]], depth = e[0] * fw[0] + e[1] * fw[1] + e[2] * fw[2];
      if (depth < 0.5 || depth > 40) return;
      const cx = ((1 + (e[0] * rt[0] + e[2] * rt[2]) / depth / tan / ASPECT) * W) / 2, cy = ((1 - (e[0] * up[0] + e[1] * up[1] + e[2] * up[2]) / depth / tan) * H) / 2, hx = ((rx / depth / tan / ASPECT) * W) / 2, hy = ((ry / depth / tan) * H) / 2;
      for (let j = Math.max(0, Math.ceil(cy - hy)); j < Math.min(H, cy + hy); j++) for (let i = Math.max(0, Math.ceil(cx - hx)); i < Math.min(W, cx + hx); i++) {
        if (((i - cx) / hx) ** 2 + ((j - cy) / hy) ** 2 < 1) rgb.set(colour, (j * W + i) * 3);
      }
    };
    // Only what stands on this side of the stream hides it.
    for (const c of sc.canopies) if (c.z > -5) disc(c.x, (c.minY + c.maxY) / 2, c.z, c.r, (c.maxY - c.minY) / 2, CROWN);
    disc(s.pos.x, y + 0.95, s.pos.z, 0.42, 0.95, COAT);
    const second = Math.floor(f * dt);
    share[second] = Math.max(share[second] ?? 0, white / (W * H));
    film.push(rgb);
    each?.(rgb, f * dt);
  }
  const { flash } = film.finish("stream");
  return { spans: flash.spans.filter((x) => x.violation), area: Math.max(0, ...flash.spans.map((x) => x.peakAreaFraction)), rate: flash.peakGeneral, share };
}
