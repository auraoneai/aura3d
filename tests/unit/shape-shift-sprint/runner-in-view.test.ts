import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { AUTOPLAY_PILOT, Autopilot } from "../../../apps/showcase-shape-shift-sprint/src/autopilot";
import { MESHY_ASSETS } from "../../../apps/showcase-shape-shift-sprint/src/meshy-assets";
import { ChaseCamera, shownOf, viewOf } from "../../../apps/showcase-shape-shift-sprint/src/presentation";
import * as scenery from "../../../apps/showcase-shape-shift-sprint/src/scenery";
import { ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { allProgramSpecs, buildWorld } from "../../../apps/showcase-shape-shift-sprint/src/world";
import { GameFilm } from "./roadGameFilm";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1 });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
afterAll(() => { vi.unstubAllGlobals(); });

type V = readonly number[];
interface Piece { readonly visible: boolean; readonly position: number[]; matrix(): ArrayLike<number>; readonly uniforms: Record<string, unknown>; readonly mesh: { readonly positions: Float32Array; readonly indices: ArrayLike<number> } }
const fade = (z: number): number => { const { from, gone } = scenery.WALL_FADE, t = Math.max(0, Math.min(1, (z - from) / (gone - from))); return t * t * (3 - 2 * t); };
/** How open the shader leaves a wall or rim there for the runner. Without `runnerGap` nothing is left open. */
const gap = (at: V, eye: V, piece: Piece): number => { const runner = piece.uniforms["runner"] as V | undefined; return runner && scenery.runnerGap ? scenery.runnerGap(at, eye, runner) : 0; };

/** Points of the model the game draws, as world.ts places it: 1.15 m high, 0.52 m down, turned round. */
function modelPoints(url: string): readonly V[] {
  const file = readFileSync(new URL(`../../../apps/showcase-shape-shift-sprint/public${url}`, import.meta.url)), length = file.readUInt32LE(12), json = JSON.parse(file.toString("utf8", 20, 20 + length));
  const at = json.accessors[json.meshes[0].primitives[0].attributes.POSITION], view = json.bufferViews[at.bufferView], start = 28 + length + (view.byteOffset ?? 0) + (at.byteOffset ?? 0), k = 1.15 / (at.max[1] - at.min[1]);
  const point = (i: number): V => { const o = start + i * (view.byteStride ?? 12); return [-file.readFloatLE(o) * k, file.readFloatLE(o + 4) * k - 0.52, -file.readFloatLE(o + 8) * k]; };
  return Array.from({ length: Math.floor(at.count / 97) }, (_, i) => point(i * 97));
}
const MODELS = [MESHY_ASSETS.sssSphereBot, MESHY_ASSETS.sssCubeBot, MESHY_ASSETS.sssConeBot].map((asset) => modelPoints(asset.url));

/** Share of the pixels in front of `to` that a wall (dithered) or a rim (solid) still covers, seen from `eye`. */
function cover(piece: Piece, eye: V, to: V, triangles: readonly number[], left: (at: V) => number): number {
  const { positions: q, indices } = piece.mesh, shift = piece.position[2]!, d = [to[0]! - eye[0]!, to[1]! - eye[1]!, to[2]! - eye[2]!];
  let most = 0;
  for (const t of triangles) {
    const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
    const e1 = [q[b]! - q[a]!, q[b + 1]! - q[a + 1]!, q[b + 2]! - q[a + 2]!], e2 = [q[c]! - q[a]!, q[c + 1]! - q[a + 1]!, q[c + 2]! - q[a + 2]!];
    const h = [d[1]! * e2[2]! - d[2]! * e2[1]!, d[2]! * e2[0]! - d[0]! * e2[2]!, d[0]! * e2[1]! - d[1]! * e2[0]!], det = e1[0]! * h[0]! + e1[1]! * h[1]! + e1[2]! * h[2]!;
    if (Math.abs(det) < 1e-9) continue;
    const s = [eye[0]! - q[a]!, eye[1]! - q[a + 1]!, eye[2]! - q[a + 2]! - shift], u = (s[0]! * h[0]! + s[1]! * h[1]! + s[2]! * h[2]!) / det;
    if (u < 0 || u > 1) continue;
    const k = [s[1]! * e1[2]! - s[2]! * e1[1]!, s[2]! * e1[0]! - s[0]! * e1[2]!, s[0]! * e1[1]! - s[1]! * e1[0]!], v = (d[0]! * k[0]! + d[1]! * k[1]! + d[2]! * k[2]!) / det;
    if (v < 0 || u + v > 1) continue;
    const r = (e2[0]! * k[0]! + e2[1]! * k[1]! + e2[2]! * k[2]!) / det;
    if (r > 0 && r < 0.998) most = Math.max(most, left([eye[0]! + d[0]! * r, eye[1]! + d[1]! * r, eye[2]! + d[2]! * r]));
  }
  return most;
}

/** Plays hands-free and returns how far walls and rims cover the worst point of the runner in any frame, and of the middle of his shadow. */
function hidden(aspect: number, seed: number, frames: number): { readonly body: number; readonly shadow: number; readonly passes: number } {
  const sim = new ShapeShiftSim(seed), pilot = new Autopilot(AUTOPLAY_PILOT), rig = new ChaseCamera(), world = buildWorld({ sim, aspect } as never);
  const film = new GameFilm(world.scene.toJSON() as never, { paints: [], background: () => [0, 0, 0] }), runtime = world.bind(film.app), node = (id: string): Piece => film.nodes.get(id) as unknown as Piece;
  let body = 0, shadow = 0, passes = 0;
  for (let f = 0; f < frames; f++) {
    sim.advance(pilot.next(sim, f)); rig.step(sim); pilot.observe(sim);
    const shown = shownOf(sim, rig.cur);
    runtime.update(viewOf(sim, shown), aspect, { shown } as never);
    const him = node(`player-${sim.o.shapeIndex}`), eye = (film as unknown as { pose: { position: number[] } }).pose.position;
    if (sim.o.phase !== "playing" || !him.visible) continue;
    const near = (id: string): number[] => { const { mesh, position } = node(id), out: number[] = []; for (let t = 0; t < mesh.indices.length; t += 3) { const v = mesh.indices[t]! * 3, z = mesh.positions[v + 2]! + position[2]!; if (z > -1 && z < 8.5 && Math.abs(mesh.positions[v]!) < 6) out.push(t); } return out; };
    const walls = near("walls"), rims = near("rims");
    if (!walls.length && !rims.length) continue;
    passes++;
    const covered = (to: V): number => Math.max(
      cover(node("walls"), eye, to, walls, (at) => 1 - Math.max(fade(at[2]!), gap(at, eye, node("walls")))),
      cover(node("rims"), eye, to, rims, (at) => (gap(at, eye, node("rims")) > 0.5 ? 0 : 1)));
    const m = him.matrix();
    for (const p of MODELS[sim.o.shapeIndex]!) {
      const to = [0, 1, 2].map((k) => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + m[12 + k]!);
      // not the half still inside the wall he is going through
      if (to[2]! >= him.position[2]!) body = Math.max(body, covered(to));
    }
    for (const [x, z] of [[-0.5, 0], [0, 0], [0.5, 0], [0, 0.45]] as const) shadow = Math.max(shadow, covered([him.position[0]! + x, 0.02, him.position[2]! + z]));
  }
  return { body, shadow, passes };
}

describe("a passed wall never hides or dissolves the runner", () => {
  it.each([["16:9", 7, 16 / 9], ["16:9", 11, 16 / 9], ["portrait", 7, 390 / 844]] as const)("keeps him and his shadow whole in every frame (%s, seed %i)", (name, seed, aspect) => {
    const seen = hidden(aspect, seed, 900);
    console.log("COVERED", name, seed, "body", seen.body.toFixed(3), "shadow", seen.shadow.toFixed(3), "frames with a wall near him", seen.passes);
    expect(seen.passes).toBeGreaterThan(100); // walls did pass
    expect(seen.body).toBeLessThan(0.01);
    expect(seen.shadow).toBeLessThan(0.01);
  }, 120_000);

  it("leaves every wall ahead of him alone, so its outlines and shapes stay as they are", () => {
    const eye = [0.4, 5.6, 9], runner = [0.8, 0.6, 0, scenery.RUNNER_GAP.radius];
    for (let z = -12; z <= 0; z += 0.5) for (let x = -3.4; x <= 3.4; x += 0.4) for (let y = 0; y <= 3; y += 0.3) expect(scenery.runnerGap([x, y, z], eye, runner)).toBe(0);
    expect(scenery.runnerGap([0.75, 1.2, 1], eye, runner)).toBe(1);
  });

  it("uses the same gap in both shader languages, and both compile", () => {
    const { radius, soft, foot } = scenery.RUNNER_GAP;
    expect(radius).toBeGreaterThan(0.7);
    for (const name of ["gate-glass", "rims"]) {
      const spec = name === "rims" ? allProgramSpecs().find((p) => p.name === "rims")!.spec : scenery.dichroicGateSpec([1, 1, 1]);
      const { glsl, wgsl } = spec as unknown as { glsl: { fragment: string }; wgsl: { fragment: string } };
      for (const source of [glsl.fragment, wgsl.fragment]) {
        expect(source).toContain(`clamp(q.y, ${foot.toFixed(2)}, `);
        expect(source).toMatch(new RegExp(`runner\\.w \\* ${soft.toFixed(2)}, d\\)`));
        expect(source).toMatch(name === "rims" ? /runnerGap\(vWorld\) > 0\.5/ : /max\(wallGone, runnerGap\(vWorld\)\) > fract/);
      }
      if (spawnSync("naga", ["--version"]).status !== 0 || spawnSync("glslangValidator", ["--version"]).status !== 0) continue;
      const made = createCustomShaderMaterial(spec, `sprint-${name}`), dir = mkdtempSync(join(tmpdir(), "sprint-gap-"));
      try {
        const bindings = (made as unknown as { readonly bindings: Parameters<typeof injectPortableBindings>[1] }).bindings;
        for (const [tool, file, text] of [["glslangValidator", "wall.frag", made.sources.glsl.fragment], ["naga", "fragment.wgsl", injectPortableBindings(made.sources.wgsl!.fragment, bindings)]] as const) {
          writeFileSync(join(dir, file), text);
          const { status, stdout, stderr } = spawnSync(tool, [join(dir, file)], { encoding: "utf8" });
          expect(status, name + file + stdout + stderr).toBe(0);
        }
      } finally { made.dispose(); rmSync(dir, { recursive: true, force: true }); }
    }
  });
});
