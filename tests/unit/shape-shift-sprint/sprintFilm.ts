import { createImpactRig } from "@aura3d/engine/game";
import { AUTOPLAY_PILOT, Autopilot } from "../../../apps/showcase-shape-shift-sprint/src/autopilot";
import { ChaseCamera, shownOf, viewOf } from "../../../apps/showcase-shape-shift-sprint/src/presentation";
import { CONFIG, ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { buildWorld } from "../../../apps/showcase-shape-shift-sprint/src/world";
import { WALL_LINEAR } from "../../../apps/showcase-shape-shift-sprint/src/look";
import { WALL_FADE, runnerGap } from "../../../apps/showcase-shape-shift-sprint/src/scenery";
import { BREAKS_NODE } from "../../../apps/showcase-shape-shift-sprint/src/breaks";
import { ROAD_DIMS, WALL_DIMS, WALL_HOLE_RADIUS } from "../../../apps/showcase-shape-shift-sprint/src/meshes";
import { RoadDebris } from "../../../examples/shared/road-fx";
import { GameFilm, type Paint } from "./roadGameFilm";

const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const flat = (r: number, g: number, b: number, a = 1): Paint => () => [r, g, b, a];
/** The highlight limit of the game's shaders (`SHOULDER` in scenery.ts): a channel above 0.85 levels off below 1. */
const shoulder = (c: number): number => Math.min(c, 0.85) + 0.15 * (1 - Math.exp(-Math.max(0, c - 0.85) / 0.15));
/** Tones times what a surface of that kind reads on screen (sampled from GPU frames of build 233bd4067f). */
const toned = (k: number): Paint => ({ tone, up }) => { const s = k * (0.75 + 0.25 * up); return [shoulder(tone[0] * s), shoulder(tone[1] * s), shoulder(tone[2] * s), 1]; };

export const PAINTS: readonly (readonly [string, Paint])[] = [
  ["road-skirt", ({ x, z, localZ }) => { const near = 1 - smooth(16, 44, 9 - z), s = Math.floor(((z / 4) % 1 + 1) % 1 * 2) ? 1 : 0, k = s + (0.5 - s) * 0.92 * near; void x; void localZ; return [0.5 + 0.2 * k, 0.24 + 0.4 * k, 0.2 + 0.34 * k, 1]; }],
  ["road", ({ tone }) => [0.71 * tone[0], 0.66 * tone[1], 0.6 * tone[2], 1]],
  ["walls", ({ z }) => [0.74, 0.71, 0.69, 1 - smooth(WALL_FADE.from, WALL_FADE.gone, z)]],
  ["rims", toned(0.75)],
  ["tokens", toned(0.7)],
  ["particles", toned(0.7)],
  ["gate-portal", toned(0.42)],
  ["wall-breaks", toned(0.8)],
  ["wall-contact", flat(0, 0, 0, 0.06)],
  ["sss-gate-field-accent", flat(0.5, 0.8, 0.9, 0.14)],
  ["sss-gate-ice-pylon", flat(0.35, 0.6, 0.65)],
  ["sss-ice-runway", flat(0.35, 0.6, 0.65)],
  ["horizon-stadium", toned(0.5)],
  ["floating-prism", toned(0.5)]
];

/** `oldBlocks` throws the first version of the break effect as well: the known bad case. */
/** A phone held upright, 390 x 844, in about as many pixels as the 16:9 film. */
export const PORTRAIT = [180, 390] as const;

export function sprintFilm(options: { readonly size?: readonly [number, number]; readonly oldBlocks?: boolean; readonly seconds: number; readonly seed?: number; readonly without?: readonly string[]; /** Everything drawn this much brighter. */ readonly bright?: number; readonly kick?: boolean; /** The hands-free run at its own speed from its first frame, instead of 10 s in at top speed. */ readonly ownPace?: boolean; readonly paints?: typeof PAINTS; readonly each?: (film: GameFilm, frame: number, sim: ShapeShiftSim) => void }) {
  const sim = new ShapeShiftSim(options.seed ?? 7), pilot = new Autopilot(AUTOPLAY_PILOT), rig = new ChaseCamera(), impact = createImpactRig({ reducedMotion: false });
  const [width, height] = options.size ?? [320, 180], aspect = width / height;
  const world = buildWorld({ sim, aspect } as never);
  // The wall's shader mixes its colour with frost and sheen: a colour of 0.85 shows as 0.91 of the brightness.
  const dimmed = (): number => { const base = film.nodes.get("walls")?.uniforms["baseColor"] as readonly number[] | undefined; return base ? 1 - 0.6 * (1 - base[0]! / WALL_LINEAR[0]) : 1; };
  // Walls and rims leave the runner in view, as their shaders do (`RUNNER_GAP`).
  const open = (id: string, at: Parameters<Paint>[0]): number => { const runner = film.nodes.get(id)?.uniforms["runner"] as readonly number[] | undefined, g = runner ? runnerGap([at.x, at.y, at.z], (film as unknown as { pose: { position: number[] } }).pose.position, runner) : 0; return id === "rims" ? (g > 0.5 ? 1 : 0) : g; };
  const film: GameFilm = new GameFilm(world.scene.toJSON() as never, { paints: (options.paints ?? PAINTS).map(([id, paint]) => [id, (at) => { const p = paint(at), c = p && (id === "walls" || id === "rims") ? [p[0], p[1], p[2], Math.min(p[3], 1 - open(id, at))] as const : p, k = (options.bright ?? 1) * (id === "walls" ? dimmed() : 1); return c && [c[0] * k, c[1] * k, c[2] * k, c[3]]; }] as const), background: () => [0.46, 0.58, 0.72], without: options.without, size: [width, height], blockShadow: ["wall-breaks", -0.45, -0.68, 0.22] });
  const runtime = world.bind(film.app);
  runtime.update(sim, aspect);
  runtime.warm(false);
  let perfects = 0, matches = 0, shape = 0, oldMatches = 0, speed = Infinity, spacing = Infinity;
  const old = options.oldBlocks ? new RoadDebris({ tier: "full", resolve: () => film.app.nodes.get(BREAKS_NODE), halfRoad: ROAD_DIMS.width / 2, seed: 9, reducedMotion: () => false }) : null;
  // The flash check starts recording about 10 s after the page is ready.
  const lead = options.ownPace ? 0 : 600;
  for (let f = 0; f < lead + options.seconds * 60; f++) {
    // Top speed, which also brings the rows to their closest spacing.
    if (sim.o.phase === "playing" && !options.ownPace) sim.o.speed = CONFIG.MAX_SPEED;
    sim.advance(pilot.next(sim, f)); rig.step(sim); pilot.observe(sim);
    const o = sim.o, p = sim.player, trigger = o.shapeIndex !== shape ? "morph" : o.perfects > perfects ? "perfect" : null;
    if (options.kick !== false) {
      if (trigger === "morph") impact.trigger({ trauma: 0.18, fovKickDeg: 2.6 });
      else if (trigger === "perfect") impact.trigger({ trauma: 0.2, fovKickDeg: 3 });
      else if (o.matches > matches) impact.trigger({ trauma: 0.08, fovKickDeg: 1.4 });
    }
    perfects = o.perfects; matches = o.matches; shape = o.shapeIndex;
    const kick = impact.step(1 / 60), shown = shownOf(sim, rig.cur);
    runtime.update(viewOf(sim, shown), aspect, { shown, impactShake: kick.shakeOffset, impactRoll: kick.shakeRoll, impactFovDeg: kick.fovDeltaDeg, burstTrigger: trigger } as never);
    if (old) {
      if (o.matches > oldMatches) old.breakPanel({ at: [p.x, WALL_DIMS.openingCenterY + 0.35, -0.3], width: WALL_DIMS.cellWidth, height: WALL_DIMS.cellHeight, count: 42, speed: o.speed, size: [0.3, 0.56], color: [0.7, 0.66, 0.6], accent: [0.03, 0.13, 0.6], hole: WALL_HOLE_RADIUS * 0.8 });
      oldMatches = o.matches;
      old.step(1 / 60, sim.scroll);
    }
    if (f >= lead) {
      if (sim.rows.length > 1) spacing = Math.min(spacing, ...sim.rows.slice(1).map((row, i) => Math.abs(row.z - sim.rows[i]!.z)));
      speed = Math.min(speed, o.speed);
      film.shoot();
      options.each?.(film, f - lead, sim);
    }
  }
  return { ...film.finish(), speed, spacing };
}
