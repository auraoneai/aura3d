import { createAutoplay } from "../../../examples/saiyan-snake-way-port/autoplay";
import { frameAt, buildRoadSamples } from "../../../examples/saiyan-snake-way-port/road";
import { STEP, createRun, stepRun } from "../../../examples/saiyan-snake-way-port/sim";
import { GATE_EVERY, VERGE_SPACING, buildWorld } from "../../../examples/saiyan-snake-way-port/world";

/** Metres between two gates. */
export const GATE_STEP = GATE_EVERY * VERGE_SPACING;

/** Runs the real world runtime with the autopilot and notes what it draws of the gates, the glow bursts and the ogres. */
export function watch(aspect: number, seconds: number) {
  const at = new Map<string, readonly number[]>(), shown = new Map<string, boolean>(), size = new Map<string, number>(), handles = new Map<string, unknown>(), samples = buildRoadSamples();
  const handle = (id: string): unknown => {
    const known = handles.get(id);
    if (known) return known;
    const h: unknown = new Proxy({}, { get: (_t, key) => key === "setPosition" ? (...p: number[]) => { at.set(id, p); return h; }
      : key === "setVisible" ? (on: boolean) => { shown.set(id, on); return h; }
        : key === "setScale" ? (s: number | number[]) => { size.set(id, typeof s === "number" ? s : s[0]!); return h; }
          : key === "position" || key === "rotation" ? [0, 0, 0] : key === "visible" ? true : key === "then" ? undefined : () => h });
    handles.set(id, h);
    return h;
  };
  const app = { scene: {}, camera: { setPose: () => undefined }, diagnostics: () => ({ backend: "webgpu" }), nodes: { require: handle, get: handle, has: () => false, remove: () => undefined, add: () => handle("added") } };
  const runtime = buildWorld({ look: { mode: "script", pinnedStage: null } }).bind(app as never), run = createRun(), pilot = createAutoplay();
  const gates = new Set<number>(), ogres = { sizes: new Set<number>(), behind: 0 };
  let glowFrames = 0;
  for (let i = 0; i < seconds * 60; i++) {
    stepRun(run, pilot.next(run), STEP);
    runtime.update(run, STEP, i / 60, aspect);
    if ([...shown].some(([id, on]) => on && /^(vfx-plasma-|boost-)(\d+|sparks-fx|plasma-fx)$/.test(id))) glowFrames++;
    const here = frameAt(samples, run.s);
    // a gate is noted when it is the nearest one ahead, from the ring that hangs in it
    if (shown.get("gate-ring-0")) {
      const s = Math.ceil((run.s - 8) / GATE_STEP) * GATE_STEP, gate = frameAt(samples, s), ring = at.get("gate-ring-0")!;
      if (Math.hypot(...ring.map((v, k) => v - gate.p[k]!)) < 20) gates.add(s);
    }
    for (const [id, p] of at) if (/^ent-oni-\d+-0$/.test(id) && shown.get(id)) {
      const along = p.reduce((sum, v, k) => sum + (v - here.p[k]!) * here.F[k]!, 0);
      if (along > -14 && along < 30 && !run.ents.some((e) => e.punt)) { ogres.sizes.add(size.get(id) ?? 1); ogres.behind = Math.max(ogres.behind, -along); }
    }
  }
  return { glowFrames, gates, ogres };
}
