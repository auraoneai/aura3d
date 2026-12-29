import { createImpactRig } from "@aura3d/engine/game";
import { AUTOPLAY_PILOT, Autopilot } from "../../../apps/showcase-number-surge/src/autopilot";
import { ChaseCamera, shownOf } from "../../../apps/showcase-number-surge/src/presentation";
import { CONFIG, NumberSurgeSim } from "../../../apps/showcase-number-surge/src/sim";
import { buildWorld } from "../../../apps/showcase-number-surge/src/world";
import { LOOK } from "../../../apps/showcase-number-surge/src/look";
import { GATE_PANEL_LIGHT, gateFade, gateNumberAlpha, gateNumberScale } from "../../../apps/showcase-number-surge/src/scenery";
import { BREAKS_NODE } from "../../../apps/showcase-number-surge/src/breaks";
import { DIMS } from "../../../apps/showcase-number-surge/src/meshes";
import { RoadDebris } from "../../../examples/shared/road-fx";
import { GameFilm, type Paint } from "../shape-shift-sprint/roadGameFilm";

const toned = (k: number, a = 1): Paint => ({ tone, up }) => { const s = k * (0.7 + 0.3 * up); return [tone[0] * s, tone[1] * s, tone[2] * s, a]; };
/** A gate number as `paintOpLabel` draws it: light digits on a dark plate, all "8", the busiest digit. */
const gateNumber: Paint = ({ x, y, z }) => {
  const s = gateNumberScale(z), a = gateNumberAlpha(z), u = ((x - Math.sign(x) * 1.6) / DIMS.OP_LABEL_W / s) * 256, v = ((y - 1.7) / DIMS.OP_LABEL_H / s) * 160;
  if (Math.abs(u) > 114 || Math.abs(v) > 62 || a <= 0) return null;
  const g = Math.abs(u - Math.round(Math.max(-1, Math.min(1, u / 62))) * 62), h = Math.abs(v);
  return g < 26 && h < 40 && (g > 12 || h < 7 || h > 26) ? [0.66, 0.7, 0.8, a] : [0.01, 0.008, 0.03, 0.82 * a];
};
/** The gate glass at `light` times the light it had in the m12 run; the tone curve lifts a dimmed colour a little. */
export const gatePanel = (light: number): Paint => ({ tone, z }) => { const k = gateFade(z) ** 0.65, l = light ** 0.8; return [(0.45 + tone[0] * 0.5) * l, (0.1 + tone[1] * 0.85) * l, (0.4 + tone[2] * 0.55) * l, 0.85 * k]; };
/** Displayed colours sampled from GPU frames: the panels, blocks, centre line and shield from the m12 run, the rest from build 233bd4067f. */
export const SURGE_PAINTS: readonly (readonly [string, Paint])[] = [
  ["deck", ({ x }) => (x < 0 ? [0.08, 0.2, 0.33, 1] : [0.08, 0.11, 0.25, 1])],
  ["edges", () => [0.6, 0.25, 0.55, 1]],
  ["dashes", ({ localZ }) => (((localZ / 2) % 1 + 1) % 1 < 0.45 ? [0.24, 0.4, 0.64, 1] : [0.2, 0.33, 0.54, 1])],
  ["gate-panels", gatePanel(GATE_PANEL_LIGHT)],
  ["gate-frames", ({ tone, z }) => { const k = gateFade(z); return [tone[0] * 0.5 * k + 0.03, tone[1] * 0.5 * k + 0.03, tone[2] * 0.5 * k + 0.08, 1]; }],
  ["op-label", gateNumber],
  ["walls", toned(0.3)],
  ["shield", () => [0.3, 0.54, 0.46, 0.85]],
  ["powerups", toned(0.6)],
  ["particles", toned(0.6)],
  ["shards", toned(0.6)],
  ["voronoi-debris", toned(0.45)],
  ["gate-breaks", ({ tone, up }) => { const s = 1 + 0.6 * up; return [0.13 + tone[0] * s, 0.1 + tone[1] * s, 0.12 + tone[2] * s, 1]; }]
];

/** `oldBlocks` throws the first version of the break effect as well: the known bad case. */
export function surgeFilm(options: { readonly fromStep?: number; readonly oldBlocks?: boolean; readonly seconds: number; readonly seed?: number; readonly without?: readonly string[]; readonly paints?: typeof SURGE_PAINTS; readonly each?: (film: GameFilm, frame: number) => void }) {
  const sim = new NumberSurgeSim(options.seed ?? 7), pilot = new Autopilot(AUTOPLAY_PILOT), chase = new ChaseCamera(), impact = createImpactRig({ reducedMotion: false });
  const world = buildWorld({ sim, aspect: 16 / 9, look: LOOK } as never);
  const film = new GameFilm(world.scene.toJSON() as never, { paints: options.paints ?? SURGE_PAINTS, background: (v) => (v < 0.5 ? [0.03, 0.03, 0.12] : [0.05, 0.03, 0.1]), without: options.without });
  const runtime = world.bind(film.app);
  runtime.warm(false);
  let seed = 7;
  const jitter = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let events = { ...sim.o.events }, speed = Infinity, spacing = Infinity;
  const old = options.oldBlocks ? new RoadDebris({ tier: "full", resolve: () => film.app.nodes.get(BREAKS_NODE), halfRoad: DIMS.ROAD_WIDTH / 2, seed: 9, reducedMotion: () => false }) : null;
  // Played, not jumped, to the distance from which the game runs at top speed; the rows always keep the same spacing.
  let step = 0;
  // `fromStep`: from that step of the run instead, to replay a moment of a recording.
  while (options.fromStep === undefined ? sim.o.speed < CONFIG.MAX_SPEED && step < 20_000 : step < options.fromStep) { sim.advance(pilot.next(sim, step++)); chase.step(sim.o, jitter); }
  events = { ...sim.o.events };
  for (let f = 540; f < 600 + options.seconds * 60; f++) {
    sim.advance(pilot.next(sim, step++)); chase.step(sim.o, jitter);
    const o = sim.o;
    if (o.events.smash > events.smash) impact.trigger({ freezeSeconds: 0.045, trauma: 0.54, fovKickDeg: 4.2 });
    else if (o.events.pickGood > events.pickGood) impact.trigger({ trauma: 0.08, fovKickDeg: 1 });
    if (old && o.events.pickGood > events.pickGood) old.breakPanel({ at: [o.laneOffset, DIMS.GATE_PANEL_H / 2, -0.4], width: DIMS.GATE_PANEL_W, height: DIMS.GATE_PANEL_H, count: 24, speed: o.speed, size: [0.26, 0.52], color: [0.026, 0.49, 0.55] });
    events = { ...o.events };
    const kick = impact.step(1 / 60);
    runtime.update(sim, 16 / 9, { shown: shownOf(sim, chase.cur), fovPunch: kick.fovDeltaDeg, shakeOffset: kick.shakeOffset, shakeRoll: kick.shakeRoll } as never);
    old?.step(1 / 60, o.distance);
    if (f >= 600) {
      const rows = o.rows.filter((row) => row.active).map((row) => row.z).sort((a, b) => a - b);
      for (let i = 1; i < rows.length; i++) spacing = Math.min(spacing, rows[i]! - rows[i - 1]!);
      speed = Math.min(speed, o.speed);
      film.shoot();
      options.each?.(film, f - 600);
    }
  }
  return { ...film.finish(), speed, spacing };
}
