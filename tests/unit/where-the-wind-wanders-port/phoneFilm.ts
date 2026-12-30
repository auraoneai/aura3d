import { createAutopilot } from "../../../examples/where-the-wind-wanders-port/autopilot";
import { CLEARANCE_CHEST, aimForLift, canopyObstacles, clearedFollowPose, crownClearance, easeBoom, followCameraClearance, liftLensOverGround, raiseLensKeepingDistance, sailObstacles, structureObstacles } from "../../../examples/where-the-wind-wanders-port/camera-clearance";
import { FOLLOW_ZOOM, FOLLOW_ZOOM_Y } from "../../../examples/where-the-wind-wanders-port/camera-seq";
import { buildSceneColliders } from "../../../examples/where-the-wind-wanders-port/colliders";
import { footstepCell } from "../../../examples/where-the-wind-wanders-port/locomotion";
import { MeadowKick } from "../../../examples/where-the-wind-wanders-port/meadowKick";
import { IDOL_SAIL_REACH, PETAL_SHADE, PORTRAIT_SAIL_SCALE, TREE_CLEAR, TURF_CALM } from "../../../examples/where-the-wind-wanders-port/phoneView";
import { buildScenery } from "../../../examples/where-the-wind-wanders-port/scenery";
import { CAMERA_OFFSET, VIRTUAL_STEP_MS, createState, stepFrame } from "../../../examples/where-the-wind-wanders-port/sim";
import { SEA_LEVEL, terrainHeight } from "../../../examples/where-the-wind-wanders-port/terrain";
import { gustAt } from "../../../examples/where-the-wind-wanders-port/wind";
import { PORTRAIT_FOLLOW_FOV, PORTRAIT_FOLLOW_RATE, followFraming, followTargetFor } from "../../../examples/where-the-wind-wanders-port/world";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";

/**
 * Films the walk as a phone sees it (390x844), without a GPU: the autopilot's route, the portrait follow camera, trees as leafy
 * crowns, the turning sails, grass roots on turf, and her petals, in brightnesses sampled from a GPU recording. No flowers,
 * houses, light changes or post effects, so a pass here is not a pass of the game.
 */
export interface PhoneLook { readonly trees: boolean; readonly sails: number; readonly calm: number }
export const BEFORE: PhoneLook = { trees: false, sails: 1, calm: 0 }, NOW: PhoneLook = { trees: true, sails: PORTRAIT_SAIL_SCALE, calm: TURF_CALM };
type V = [number, number, number];
const W = 98, H = 212, ASPECT = 390 / 844, SKY = 0.5, LAKE = 0.2, HILL = 0.26, ROOT = 0.13, TURF = 0.31, CLOTH = 0.25, SPAR = 0.1, COAT = 0.3, LEAF = [0.19, 0.44] as const;
const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x: number, y: number, z = 0): number => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const display = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

export function phoneFilm(from: number, to: number, look: PhoneLook, options: { readonly sailStart?: number; readonly petals?: boolean; readonly each?: (rgb: Uint8Array, second: number) => void } = {}) {
  const sc = buildScenery(4242, { bell: true, cottage: true, trees: true, stones: true, shrubs: true }), hub = sc.windmillHub;
  const rails = buildSceneColliders(sc, { modelSet: true, stones: true, idol: true }).rails, fixed = [...structureObstacles(), ...sailObstacles(hub)], crowns = canopyObstacles(sc.canopies);
  const trees = sc.placements.oaks.map((t) => { const h = t.h ?? 6; return { x: t.x, y: t.y + h * 0.62, z: t.z, r: h * 0.27, v: h * 0.4 }; });
  const s = createState(), pilot = createAutopilot(), kick = new MeadowKick("full"), dt = VIRTUAL_STEP_MS / 1000, tan = Math.tan((PORTRAIT_FOLLOW_FOV * Math.PI) / 360);
  if (look.trees) kick.petalShade = PETAL_SHADE;
  const film = new FilmScanner(W, H, 1 / (2 * dt)), rgb = new Uint8Array(W * H * 3), light = new Float32Array(W * H);
  const aim = { x: s.pos.x, y: 3, z: s.pos.z - 3.5 };
  let boom = 1, rise = 0, sail = options.sailStart ?? 0, cell = -1, heading = 0, lastX = s.pos.x, lastZ = s.pos.z;
  for (let f = 0; f * dt < to && !s.complete; f++) {
    stepFrame(s, pilot.next(s, dt), VIRTUAL_STEP_MS, rails);
    if (Math.hypot(s.pos.x - lastX, s.pos.z - lastZ) > 1e-4) heading = Math.atan2(s.pos.x - lastX, s.pos.z - lastZ);
    lastX = s.pos.x; lastZ = s.pos.z;
    const now = footstepCell(s.stride);
    if (options.petals && s.moved && now !== cell && cell >= 0) kick.kick(s.pos.x, s.pos.z, heading);
    cell = now;
    kick.step(dt);
    sail += dt * 0.38 * gustAt(hub.x, hub.z, f * dt);
    const y = terrainHeight(s.pos.x, s.pos.z), [tx, ty, tz] = followTargetFor(s.pos.x, y, s.pos.z, { x: 0, z: 0 }, 0, ASPECT), k = 1 - Math.exp(-PORTRAIT_FOLLOW_RATE * dt);
    aim.x += (tx - aim.x) * k; aim.y += (ty - aim.y) * k; aim.z += (tz - aim.z) * k;
    let eye: V = [aim.x + CAMERA_OFFSET.x * FOLLOW_ZOOM, aim.y + followFraming(0, ASPECT).y * FOLLOW_ZOOM_Y, aim.z + CAMERA_OFFSET.z * FOLLOW_ZOOM], target: V = [aim.x, aim.y, aim.z];
    const chest: V = [s.pos.x, y + s.hop.height + CLEARANCE_CHEST, s.pos.z], crown = crownClearance(chest, eye, crowns);
    boom = easeBoom(boom, Math.min(followCameraClearance(chest, eye, fixed), crown.frac), dt);
    if (boom < 0.999) { const c = clearedFollowPose(chest, eye, target, boom); eye = c.position; target = c.target; }
    const before = eye[1];
    rise += (crown.lift - rise) * (1 - Math.exp(-(crown.lift > rise ? 10 : 2) * dt));
    eye = raiseLensKeepingDistance(chest, eye, rise);
    eye = raiseLensKeepingDistance(chest, eye, liftLensOverGround(chest, eye, terrainHeight)[1] - eye[1]);
    eye = liftLensOverGround(chest, eye, terrainHeight);
    target = aimForLift(target, chest, eye[1] - before);
    if (f * dt < from || f % 2) continue;

    const d: V = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]], l = Math.hypot(...d), fw: V = [d[0] / l, d[1] / l, d[2] / l], flat = Math.hypot(fw[0], fw[2]), rt: V = [-fw[2] / flat, 0, fw[0] / flat], up: V = [-fw[1] * rt[2], flat, fw[1] * rt[0]];
    const keeper = Math.hypot(chest[0] - eye[0], chest[1] - eye[1], chest[2] - eye[2]);
    const near = trees.filter((t) => Math.hypot(t.x - eye[0], t.z - eye[2]) < 26).sort((a, b) => Math.hypot(b.x - eye[0], b.z - eye[2]) - Math.hypot(a.x - eye[0], a.z - eye[2]));
    const ct = Math.cos(sail), st = Math.sin(sail);
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      const a = (((px + 0.5) / W) * 2 - 1) * tan * ASPECT, b = (1 - ((py + 0.5) / H) * 2) * tan;
      const ray: V = [fw[0] + rt[0] * a + up[0] * b, fw[1] + up[1] * b, fw[2] + rt[2] * a + up[2] * b], size = Math.hypot(...ray);
      let t = Infinity, v: number = ray[1] > 0.04 ? SKY : HILL;
      if (ray[1] < -0.01) {
        let level = 1;
        for (let i = 0; i < 4; i++) { t = (level - eye[1]) / ray[1]; level = t > 60 ? SEA_LEVEL : Math.max(SEA_LEVEL, terrainHeight(eye[0] + ray[0] * t, eye[2] + ray[2] * t)); }
        const x = eye[0] + ray[0] * t, z = eye[2] + ray[2] * t;
        if (t > 60) v = HILL; else if (level <= SEA_LEVEL + 0.01) v = LAKE + 0.03 * hash(Math.floor(x / 1.5), Math.floor(z * 2));
        else {
          // Dark roots in tufts on bright turf; a pixel far off averages them.
          const root = hash(Math.floor(x / 0.17), Math.floor(z / 0.3)) < 0.34 * (0.5 + hash(Math.floor(x / 1.3), Math.floor(z / 1.3))) ? 1 : 0, far = smooth(9, 24, t * size);
          v = TURF + (ROOT - TURF) * (root * (1 - far) + 0.3 * far) * (1 - look.calm);
        }
      }
      const layers: [number, number, number][] = [];
      for (const c of near) {
        // The ray against the crown, squeezed to a sphere.
        const ox = (eye[0] - c.x) / c.r, oy = (eye[1] - c.y) / c.v, oz = (eye[2] - c.z) / c.r, dx = ray[0] / c.r, dy = ray[1] / c.v, dz = ray[2] / c.r;
        const A = dx * dx + dy * dy + dz * dz, B = ox * dx + oy * dy + oz * dz, C = ox * ox + oy * oy + oz * oz - 1, q = B * B - A * C;
        if (q < 0) continue;
        const at = (-B - Math.sqrt(q)) / A;
        if (at < 0.4 || at > t) continue;
        const x = eye[0] + ray[0] * at, y2 = eye[1] + ray[1] * at, z = eye[2] + ray[2] * at, g = hash(Math.floor(x / 0.24), Math.floor(y2 / 0.2), Math.floor(z / 0.24));
        layers.push([at, LEAF[0] + (LEAF[1] - LEAF[0]) * g, look.trees ? smooth(TREE_CLEAR.gone * keeper, TREE_CLEAR.whole * keeper, at * size) : 1]);
      }
      const at = (hub.z + 0.35 - eye[2]) / ray[2];
      if (at > 0.4 && at < t) {
        const x = (eye[0] + ray[0] * at - hub.x) / look.sails, y2 = (eye[1] + ray[1] * at - hub.y) / look.sails, u = x * ct + y2 * st, w = -x * st + y2 * ct, r = Math.SQRT1_2, p = (u + w) * r, q = (w - u) * r;
        const along = Math.max(Math.abs(p), Math.abs(q)), across = Math.min(Math.abs(p), Math.abs(q));
        if (along > 2.4 && along < IDOL_SAIL_REACH && across < 2.6) layers.push([at, across < 0.28 || across > 2.3 || along > IDOL_SAIL_REACH - 0.4 || along % 2.6 < 0.3 ? SPAR : CLOTH, 1]);
      }
      layers.sort((m, n) => n[0] - m[0]);
      for (const [, c, alpha] of layers) v += (c - v) * alpha;
      light[py * W + px] = v;
    }
    const box = (x: number, y2: number, z: number, hx: number, hy: number, c: number): void => {
      const e = [x - eye[0], y2 - eye[1], z - eye[2]], depth = e[0]! * fw[0] + e[1]! * fw[1] + e[2]! * fw[2];
      if (depth < 0.5) return;
      const cx = ((1 + (e[0]! * rt[0] + e[2]! * rt[2]) / depth / tan / ASPECT) * W) / 2, cy = ((1 - (e[0]! * up[0] + e[1]! * up[1] + e[2]! * up[2]) / depth / tan) * H) / 2, bx = ((hx / depth / tan / ASPECT) * W) / 2, by = ((hy / depth / tan) * H) / 2;
      for (let j = Math.max(0, Math.floor(cy - by)); j <= Math.min(H - 1, Math.floor(cy + by)); j++) for (let i = Math.max(0, Math.floor(cx - bx)); i <= Math.min(W - 1, Math.floor(cx + bx)); i++) {
        const share = Math.max(0, Math.min(i + 1, cx + bx) - Math.max(i, cx - bx)) * Math.max(0, Math.min(j + 1, cy + by) - Math.max(j, cy - by));
        light[j * W + i] = light[j * W + i]! + (c - light[j * W + i]!) * share;
      }
    };
    // Drawn over what stands in front of them: the fix is what clears that, and this keeps the petals in the count.
    if (options.petals) for (let i = 0; i < kick.capacity; i++) {
      if (kick.state[i] === 0) continue;
      const m = i * 16, M = kick.matrices, c = kick.rgba, half = 0.36 * Math.hypot(M[m]!, M[m + 2]!, M[m + 8]!);
      box(M[m + 12]!, M[m + 13]!, M[m + 14]!, half, half * 0.6, (0.2126 * c[i * 4]! + 0.7152 * c[i * 4 + 1]! + 0.0722 * c[i * 4 + 2]!) * 0.95);
    }
    if (look.trees) box(s.pos.x, y + 0.85, s.pos.z, 0.36, 0.85, COAT);
    for (let o = 0; o < light.length; o++) rgb[o * 3] = rgb[o * 3 + 1] = rgb[o * 3 + 2] = display(light[o]!);
    film.push(rgb);
    options.each?.(rgb, f * dt);
  }
  const { flash } = film.finish("phone");
  return { spans: flash.spans.filter((span) => span.violation).map((span) => ({ ...span, at: from + span.startFrame * 2 * dt })), area: Math.max(0, ...flash.spans.map((span) => span.peakAreaFraction)) };
}
