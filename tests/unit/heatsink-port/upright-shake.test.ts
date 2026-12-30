import { afterAll, describe, expect, it, vi } from "vitest";
import { AUTOPLAY } from "../../../examples/heatsink-port/autoplay";
import { createBot } from "../../../examples/heatsink-port/bot";
import { HudModel } from "../../../examples/heatsink-port/hud";
import { FRAME, Race } from "../../../examples/heatsink-port/race";
import { Track } from "../../../examples/heatsink-port/track";
import { CRAFT_FOLLOWS, FLAME_AREA, FLAME_AREA_UPRIGHT, RaceComfort, steadyCraft } from "../../../apps/showcase-heatsink-port/src/art/comfort";
import { buildWorld } from "../../../apps/showcase-heatsink-port/src/world";
import { GameFilm } from "../shape-shift-sprint/roadGameFilm";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1, addEventListener: () => undefined, removeEventListener: () => undefined });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
afterAll(() => { vi.unstubAllGlobals(); });

const PHONE = 390 / 844, WIDE = 16 / 9;
type V3 = readonly number[];
const sub = (a: V3, b: V3): number[] => a.map((v, i) => v - b[i]!), dot = (a: V3, b: V3): number => a.reduce((s, v, i) => s + v * b[i]!, 0);
const cross = (a: V3, b: V3): number[] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!], unit = (a: V3): number[] => a.map((v) => v / Math.hypot(...a));

/** The hands-free race through its first hit (5.5 s) in the real world runtime: where the hull is drawn and seen, frame by frame. */
function firstHit(aspect: number) {
  const track = new Track(), race = new Race(track), bot = createBot({ speed: AUTOPLAY.speed }), hud = new HudModel(), world = buildWorld(track, "high", "?look=twilight");
  const mount = new GameFilm(world.scene.toJSON() as never, { paints: [], background: () => [0, 0, 0] }), runtime = world.bind(mount.app), out: { eye: number[]; offset: number[]; hull: number[]; seen: [number, number] }[] = [];
  for (let f = 0; f < 6.4 * 60; f++) {
    race.frame(FRAME, bot(race));
    runtime.update(race, hud.update(FRAME, race), FRAME, f / 60, aspect);
    if (f < 5.3 * 60) continue;
    const pose = runtime.cameraPose(), eye = [...pose.eye], hull = [...mount.nodes.get("drone-hull")!.position], ahead = unit(sub(pose.look, eye)), right = unit(cross(ahead, pose.up)), up = cross(right, ahead), to = sub(hull, eye), depth = dot(to, ahead);
    out.push({ eye, offset: [...runtime.craftOffset()], hull, seen: [dot(to, right) / depth, dot(to, up) / depth] });
  }
  return out;
}
/** How far the hull swings to and fro on screen: movement that is undone again, in tangent units. */
const swing = (run: ReturnType<typeof firstHit>): number => { let s = 0; for (let i = 2; i < run.length; i++) s += Math.hypot(...[0, 1].map((k) => run[i]!.seen[k]! - 2 * run[i - 1]!.seen[k]! + run[i - 2]!.seen[k]!)); return s; };

describe("Ion Circuit at a hit on a phone screen (WCAG 2.3.1)", () => {
  it("the camera shakes as before, the craft hardly swings; a wide screen gets no offset at all", () => {
    const wide = firstHit(WIDE), phone = firstHit(PHONE);
    for (const frame of wide) expect(frame.offset).toEqual([0, 0, 0]);
    expect(Math.max(...phone.map((frame) => Math.hypot(...frame.offset)))).toBeGreaterThan(0.05);
    phone.forEach((frame, i) => {
      frame.eye.forEach((v, k) => expect(v).toBeCloseTo(wide[i]!.eye[k]!, 9));
      frame.hull.forEach((v, k) => expect(v - frame.offset[k]!).toBeCloseTo(wide[i]!.hull[k]!, 9));
    });
    if (process.env.FILM_TRACE) console.log("swing wide", swing(wide), "phone", swing(phone));
    expect(swing(phone)).toBeLessThan(0.5 * swing(wide));
  }, 120_000);

  it("follows the shake by its share, less what the turning camera already takes, and never behind the lens", () => {
    const out = [9, 9, 9], eye = [0, 0, 0], look = [0, 0, 30];
    steadyCraft(out, PHONE, [0.4, 0.2, 0], eye, look, { x: 0, y: 0, z: 7.5 });
    expect(out[0]).toBeCloseTo(0.4 * 0.75 * CRAFT_FOLLOWS, 9);
    expect(out[1]).toBeCloseTo(0.2 * 0.75 * CRAFT_FOLLOWS, 9);
    for (const [aspect, z] of [[1, 7.5], [WIDE, 7.5], [PHONE, -3], [PHONE, 40]] as const) { steadyCraft(out, aspect, [0.4, 0.2, 0], eye, look, { x: 0, y: 0, z }); expect(out).toEqual([0, 0, 0]); }
  });

  it("the sharp area round the flames holds both of them, and on a phone little road", () => {
    // the plume quads sit 0.27 m either side and reach 0.45 m round their middle; an area is sharp up to 75%
    expect(FLAME_AREA_UPRIGHT.halfWidth * 0.75).toBeGreaterThanOrEqual(0.27 + 0.45);
    expect(FLAME_AREA_UPRIGHT.halfHeight * 0.75).toBeGreaterThanOrEqual(0.45);
    const areas = [PHONE, WIDE].map((aspect) => {
      const sent: Record<string, readonly number[]> = {}, craft = { x: 0, y: 5, z: 0 };
      const comfort = new RaceComfort({ post: { addPostPass: () => () => undefined, setPassUniform: (_p: string, key: string, value: number | readonly number[]) => { sent[key] = [...(value as readonly number[])]; } } } as never, () => ({ eye: [craft.x, craft.y + 2, craft.z - 7.9], look: [craft.x, craft.y + 0.8, craft.z + 20], fovDeg: 82 }));
      for (let i = 0; i < 30; i++) { craft.z += 80 / 60; comfort.update(1 / 60, aspect, craft, [0.1, 0, 0]); }
      return sent.u_second!;
    });
    expect(areas[0]![3]! / areas[1]![3]!).toBeCloseTo(FLAME_AREA_UPRIGHT.halfHeight / FLAME_AREA.halfHeight, 6);
    expect(areas[0]![2]!).toBeLessThan(0.3);
  });
});
