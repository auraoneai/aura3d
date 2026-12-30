import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { WALL_LINEAR } from "../../../apps/showcase-shape-shift-sprint/src/look";
import { PORTRAIT_CALM, driftSpec } from "../../../apps/showcase-shape-shift-sprint/src/scenery";
import { ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { wallSubject } from "../../../apps/showcase-shape-shift-sprint/src/smear";
import { buildWorld } from "../../../apps/showcase-shape-shift-sprint/src/world";
import { GameFilm } from "./roadGameFilm";

/** On a phone held upright the islands sweep past right beside the walls; the two together flashed (WCAG 2.3.1). */
describe("calmer scenery in a portrait frame", () => {
  it("dims the walls in portrait only, and gives the colour back when the phone is turned", () => {
    const sim = new ShapeShiftSim(7), world = buildWorld({ sim, aspect: 16 / 9 } as never), film = new GameFilm(world.scene.toJSON() as never, { paints: [], background: () => [0, 0, 0] });
    const runtime = world.bind(film.app), colour = (): unknown => film.nodes.get("walls")!.uniforms["baseColor"];
    runtime.update(sim, 16 / 9);
    expect(colour()).toBeUndefined(); // never touched
    runtime.update(sim, 390 / 844);
    expect(colour()).toEqual(WALL_LINEAR.map((c) => c * PORTRAIT_CALM.wall));
    runtime.update(sim, 16 / 9);
    expect(colour()).toEqual([...WALL_LINEAR]);
  });

  it("keeps the strip of road at the foot of the wall out of the sharp area, but not the outlines", () => {
    const rows = [{ z: -6, resolved: false }], wide = wallSubject(rows, 0)!, slim = wallSubject(rows, 0, true)!;
    expect(wide.halfDepth).toBe(1.6);
    expect(slim).toEqual({ ...wide, halfDepth: 0.8 });
    // the outlines stand 0.01 m in front of the wall: well inside the fully sharp 0.7 of the depth
    expect(slim.halfDepth * 0.7).toBeGreaterThan(0.1);
  });

  it("lifts the islands by the same amount in both shader languages, and only where the frame is higher than wide", () => {
    const { glsl, wgsl } = driftSpec(0.2) as unknown as { glsl: { vertex: string }; wgsl: { vertex: string } };
    for (const source of [glsl.vertex, wgsl.vertex]) {
      expect(Number(/wanted = mix\(light, 1\.0, ([\d.]+)\)/.exec(source)?.[1])).toBe(PORTRAIT_CALM.paler);
      expect(source).toMatch(/abs\((?:aura\.u_)?projectionMatrix\[0\]\[0\]\) > abs\((?:aura\.u_)?projectionMatrix\[1\]\[1\]\)/);
    }
  });

  it.skipIf(spawnSync("naga", ["--version"]).status !== 0 || spawnSync("glslangValidator", ["--version"]).status !== 0)("compiles in both shader languages", () => {
    const made = createCustomShaderMaterial(driftSpec(0.2), "sprint-islands"), dir = mkdtempSync(join(tmpdir(), "sprint-islands-"));
    try {
      const bindings = (made as unknown as { readonly bindings: Parameters<typeof injectPortableBindings>[1] }).bindings;
      for (const [tool, name, text] of [["glslangValidator", "isle.vert", made.sources.glsl.vertex], ["naga", "vertex.wgsl", injectPortableBindings(made.sources.wgsl!.vertex, bindings)]] as const) {
        writeFileSync(join(dir, name), text);
        const { status, stdout, stderr } = spawnSync(tool, [join(dir, name)], { encoding: "utf8" });
        expect(status, name + stdout + stderr).toBe(0);
      }
    } finally { made.dispose(); rmSync(dir, { recursive: true, force: true }); }
  });
});
