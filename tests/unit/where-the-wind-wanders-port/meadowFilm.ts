import { createAutopilot } from "../../../examples/where-the-wind-wanders-port/autopilot";
import { FOLLOW_ZOOM, FOLLOW_ZOOM_Y } from "../../../examples/where-the-wind-wanders-port/camera-seq";
import { footstepCell } from "../../../examples/where-the-wind-wanders-port/locomotion";
import { MeadowKick } from "../../../examples/where-the-wind-wanders-port/meadowKick";
import { CAMERA_OFFSET, VIRTUAL_STEP_MS, createState, stepFrame } from "../../../examples/where-the-wind-wanders-port/sim";
import { terrainHeight } from "../../../examples/where-the-wind-wanders-port/terrain";
import { LANDSCAPE_FOLLOW_RATE, followFraming, followTargetFor } from "../../../examples/where-the-wind-wanders-port/world";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";

/**
 * Films the petals at the keeper's feet without a GPU: the autopilot's walk, the follow camera and the drawn pieces over plain
 * grass in the displayed colour of a GPU picture. No grass blades in front, trees, light or post effects, and the camera's
 * clearance moves are left out, so a pass here is not a pass of the game.
 */
type V = [number, number, number];
const GRASS: V = [122, 150, 68], COAT: V = [183, 146, 89];
const linear = (code: number): number => { const c = code / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const display = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

export interface MeadowFrame { readonly second: number; readonly flying: number; readonly lying: number; /** Shares of the picture: what the pieces cover, and the width and height they span. */ readonly cover: number; readonly width: number; readonly height: number; /** Length of a petal in pixels of a 1280 wide picture. */ readonly petal: number }

export function meadowFilm(seconds: number, width = 320, height = 240, each?: (rgb: Uint8Array, frame: MeadowFrame) => void) {
  const s = createState(), pilot = createAutopilot(), kick = new MeadowKick("full"), dt = VIRTUAL_STEP_MS / 1000, aspect = width / height, framing = followFraming(0, aspect), tan = Math.tan((framing.fov * Math.PI) / 360);
  const film = new FilmScanner(width, height, 1 / dt), rgb = new Uint8Array(width * height * 3), light = new Float32Array(width * height * 3), ground = GRASS.map(linear), coat = COAT.map(linear), frames: MeadowFrame[] = [];
  const aim = { x: s.pos.x + 2, y: terrainHeight(s.pos.x, s.pos.z) + 1.8, z: s.pos.z - 3.5 };
  let cell = -1, lastX = s.pos.x, lastZ = s.pos.z, heading = 0;
  for (let f = 0; f * dt < seconds && !s.complete; f++) {
    stepFrame(s, pilot.next(s, dt), VIRTUAL_STEP_MS);
    if (Math.hypot(s.pos.x - lastX, s.pos.z - lastZ) > 1e-4) heading = Math.atan2(s.pos.x - lastX, s.pos.z - lastZ);
    lastX = s.pos.x; lastZ = s.pos.z;
    const now = footstepCell(s.stride);
    if (s.moved && now !== cell && cell >= 0) kick.kick(s.pos.x, s.pos.z, heading);
    cell = now;
    kick.step(dt);
    const y = terrainHeight(s.pos.x, s.pos.z), [tx, ty, tz] = followTargetFor(s.pos.x, y, s.pos.z, { x: 0, z: 0 }, 0, aspect), k = 1 - Math.exp(-LANDSCAPE_FOLLOW_RATE * dt);
    aim.x += (tx - aim.x) * k; aim.y += (ty - aim.y) * k; aim.z += (tz - aim.z) * k;
    const eye: V = [aim.x + CAMERA_OFFSET.x * FOLLOW_ZOOM, aim.y + framing.y * FOLLOW_ZOOM_Y, aim.z + CAMERA_OFFSET.z * FOLLOW_ZOOM], d: V = [aim.x - eye[0], aim.y - eye[1], aim.z - eye[2]], l = Math.hypot(...d);
    const fw: V = [d[0] / l, d[1] / l, d[2] / l], flat = Math.hypot(fw[0], fw[2]), rt: V = [-fw[2] / flat, 0, fw[0] / flat], up: V = [-fw[1] * rt[2], flat, fw[1] * rt[0]];
    for (let o = 0; o < light.length; o++) light[o] = ground[o % 3]!;
    let covered = 0, x0 = width, x1 = -1, y0 = height, y1 = -1, petal = 0;
    /** A disc blended by the share of each pixel it covers, so pieces smaller than a pixel count as much as they should. */
    const disc = (x: number, y2: number, z: number, rx: number, ry: number, c: readonly number[]): number => {
      const e = [x - eye[0], y2 - eye[1], z - eye[2]], depth = e[0]! * fw[0] + e[1]! * fw[1] + e[2]! * fw[2];
      if (depth < 0.5) return 0;
      const px = ((1 + (e[0]! * rt[0] + e[2]! * rt[2]) / depth / tan / aspect) * width) / 2, py = ((1 - (e[0]! * up[0] + e[1]! * up[1] + e[2]! * up[2]) / depth / tan) * height) / 2, hx = ((rx / depth / tan / aspect) * width) / 2, hy = ((ry / depth / tan) * height) / 2;
      // A box of the same area as the ellipse.
      const bx = hx * 0.886, by = hy * 0.886;
      let area = 0;
      for (let j = Math.max(0, Math.floor(py - by)); j <= Math.min(height - 1, Math.floor(py + by)); j++) for (let i = Math.max(0, Math.floor(px - bx)); i <= Math.min(width - 1, Math.floor(px + bx)); i++) {
        const a = Math.max(0, Math.min(i + 1, px + bx) - Math.max(i, px - bx)) * Math.max(0, Math.min(j + 1, py + by) - Math.max(j, py - by)), o = (j * width + i) * 3;
        for (let q = 0; q < 3; q++) light[o + q] = light[o + q]! * (1 - a) + c[q]! * a;
        area += a;
      }
      if (area > 0) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
      return area;
    };
    let flying = 0, lying = 0;
    for (const on of [2, 1]) for (let i = 0; i < kick.capacity; i++) {
      if (kick.state[i] !== on) continue;
      if (on === 1) flying++; else lying++;
      const m = i * 16, M = kick.matrices, half = (axis: V): number => 0.4 * Math.hypot(M[m]! * axis[0] + M[m + 2]! * axis[2], M[m + 8]! * axis[0] + M[m + 9]! * axis[1] + M[m + 10]! * axis[2]);
      // Lit like the grass, whose colour in the picture is 0.9 of its own here.
      covered += disc(M[m + 12]!, M[m + 13]!, M[m + 14]!, half(rt), Math.max(half(up), 0.02), [0, 1, 2].map((q) => kick.rgba[i * 4 + q]! * 0.95));
      if (petal === 0 && i % 4 === 0) petal = (0.235 / l / tan / aspect) * 640;
    }
    const frame = { second: f * dt, flying, lying, cover: covered / (width * height), width: x1 < x0 ? 0 : (x1 - x0) / width, height: y1 < y0 ? 0 : (y1 - y0) / height, petal };
    disc(s.pos.x, y + 0.85, s.pos.z, 0.36, 0.85, coat);
    for (let o = 0; o < rgb.length; o++) rgb[o] = display(light[o]!);
    film.push(rgb);
    frames.push(frame);
    each?.(rgb, frame);
  }
  const { flash } = film.finish("meadow");
  return { frames, spans: flash.spans.filter((span) => span.violation), area: Math.max(0, ...flash.spans.map((span) => span.peakAreaFraction)) };
}
