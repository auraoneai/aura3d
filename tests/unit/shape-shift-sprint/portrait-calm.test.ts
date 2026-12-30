import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { WALL_LINEAR } from "../../../apps/showcase-shape-shift-sprint/src/look";
import { RIM_OUTER, WALL_DIMS, outlinePoint } from "../../../apps/showcase-shape-shift-sprint/src/meshes";
import { PORTRAIT_CALM, driftSpec } from "../../../apps/showcase-shape-shift-sprint/src/scenery";
import { ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { WALL_SHARP, wallSubject } from "../../../apps/showcase-shape-shift-sprint/src/smear";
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

  it("keeps the strip of road at the foot of the wall out of the sharp area, and every outline fully in it", () => {
    // Share of sharpness as the pass works it out (`inside` in motion-comfort.ts), from the game's camera.
    const smooth = (from: number, to: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - from) / (to - from))); return t * t * (3 - 2 * t); };
    const n = Math.hypot(5, 19), seen = (x: number, y: number, z: number): readonly [number, number, number] => { const up = y - 5.6, on = 9 - z, d = (on * 19 - up * 5) / n; return [x / d, (up * 19 + on * 5) / n / d, d]; };
    const sharp = (wallZ: number, portrait: boolean, x: number, y: number, ahead: number): number => {
      const s = wallSubject([{ z: wallZ, resolved: false }], 0, portrait)!, c = seen(s.x, s.y, s.z), p = seen(x, y, wallZ + WALL_DIMS.thickness / 2 + ahead);
      return (1 - smooth(0.75, 1, Math.hypot((p[0] - c[0]) * c[2] / s.halfWidth, (p[1] - c[1]) * c[2] / s.halfHeight))) * (1 - smooth(0.7, 1, Math.abs(p[2] - c[2]) / s.halfDepth));
    };
    for (let z = WALL_SHARP[1]; z <= WALL_SHARP[2]; z += 0.25) {
      for (const lane of [-1, 0, 1]) for (const shape of [0, 1, 2]) for (let i = 0; i < 32; i++) {
        const [x, y] = outlinePoint(shape, i / 32, RIM_OUTER);
        expect(sharp(z, true, lane * WALL_DIMS.cellWidth + x, WALL_DIMS.openingCenterY + y, 0.005), `shape ${shape} lane ${lane} at ${z}`).toBeGreaterThan(0.99);
      }
      expect(sharp(z, true, 1.15, 0, 0.6)).toBeLessThan(0.45);
      expect(sharp(z, false, 1.15, 0, 0.6)).toBeGreaterThan(0.99);
    }
    expect(wallSubject([{ z: -6, resolved: false }], 0)).toMatchObject({ halfWidth: 4.6, halfHeight: 3, halfDepth: 1.6 });
  });

  it("changes the islands by the same amounts in both shader languages, and only where the frame is higher than wide", () => {
    const { glsl, wgsl } = driftSpec(0.2) as unknown as { glsl: { vertex: string }; wgsl: { vertex: string } };
    for (const source of [glsl.vertex, wgsl.vertex]) {
      expect(/wanted = mix\(light, 1\.0, mix\(([\d.]+), ([\d.]+), rock\)\)/.exec(source)?.slice(1).map(Number)).toEqual([PORTRAIT_CALM.paler, PORTRAIT_CALM.rockPaler]);
      expect(Number(/mix\(1\.0, ([\d.]+), under \* portrait\)/.exec(source)?.[1])).toBe(PORTRAIT_CALM.depth);
      expect(source).toMatch(/white\), portrait\);/);
      expect(source).toMatch(/portrait = .*abs\((?:aura\.u_)?projectionMatrix\[0\]\[0\]\) > abs\((?:aura\.u_)?projectionMatrix\[1\]\[1\]\)/);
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
