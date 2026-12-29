import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { NEAR_GLOW, allProgramSpecs } from "../../../apps/showcase-heatsink-port/src/materials";
import { ARCH_CLEARANCE } from "../../../examples/heatsink-port/meshes";
import { CFG } from "../../../examples/heatsink-port/config";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
function compile(tool: string, files: Readonly<Record<string, string>>): void {
  const dir = mkdtempSync(join(tmpdir(), "flash-shader-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
    const paths = Object.keys(files).map((name) => join(dir, name));
    for (const args of tool === "naga" ? paths.map((path) => [path]) : [paths]) {
      const r = spawnSync(tool, args, { encoding: "utf8" });
      expect(r.status, r.stdout + r.stderr).toBe(0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const W = 64, H = 96, FPS = 60, SPEED = 100;
const encode = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055));
const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** One gantry crossbeam with its strips and banner, side view: [z, y, half depth, half height, strip share]. */
const beamY = (ARCH_CLEARANCE.beamBottom + ARCH_CLEARANCE.beamTop) / 2, bannerY = (ARCH_CLEARANCE.bannerBottom + ARCH_CLEARANCE.bannerTop) / 2;
const PARTS: readonly (readonly [number, number, number, number, "beam" | "strip" | "banner"])[] = [
  [0, beamY, 1.9, 1.3, "beam"], [0, beamY - 1.5, 0.16, 0.12, "strip"], [1.95, beamY, 0.1, 0.24, "strip"], [-1.95, beamY, 0.09, 0.22, "strip"],
  [0, beamY + 1.36, 0.14, 0.08, "strip"], [0, bannerY, 0.02, 0.88, "banner"]
];

/** Most flashes a second any point of the picture sees while one gantry passes. */
function peak(gantry: readonly [number, number, number], banner: readonly [number, number]): number {
  const scanner = new FilmScanner(W, H, FPS), frame = new Uint8Array(W * H * 3);
  const eyeY = CFG.vehicle.hover + 2, tan = Math.tan((80 * Math.PI) / 360);
  for (let f = 0; f < 90; f++) {
    const z0 = 110 - (f * SPEED) / FPS;
    for (let y = 0; y < H; y++) {
      const slope = (1 - ((y + 0.5) / H) * 2) * tan;
      let light = slope > 0 ? 0.32 : 0.08, best = Infinity, add = 0;
      for (const [dz, py, hz, hy, kind] of PARTS) {
        // slab test in the (z, y) plane, the ray advances one metre in z per unit
        let near = z0 + dz - hz, far = z0 + dz + hz;
        const a = (py - hy - eyeY) / (slope || 1e-6), b = (py + hy - eyeY) / (slope || 1e-6);
        near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
        if (near > far || far < 0.3) continue;
        const at = Math.max(near, 0.3), dist = at * Math.hypot(1, slope);
        if (kind === "banner") { if (at < best) add = 0.9 * smooth(banner[0], banner[1], dist); continue; }
        if (at > best) continue;
        best = at;
        light = kind === "beam" ? 0.03 : 0.03 + 0.95 * (gantry[2] + (1 - gantry[2]) * smooth(gantry[0], gantry[1], dist));
      }
      const v = encode(light + add);
      frame.fill(v, y * W * 3, (y + 1) * W * 3);
    }
    scanner.push(frame);
  }
  return scanner.finish("gantry").flash.peakGeneral;
}

describe("Ion Circuit gantries (WCAG 2.3.1)", () => {
  it("one gantry at race speed used up the limit by itself; dimmed near the camera it is a single dark beam", () => {
    expect(peak([0, 0.001, 1], [0, 0.001])).toBeGreaterThanOrEqual(3);
    // what is left is the dark beam crossing the sky once: gantries are 240 m apart, over two seconds at top speed
    expect(peak(NEAR_GLOW.gantry, NEAR_GLOW.banner)).toBeLessThanOrEqual(2);
  });

  it("still glows at full strength from afar, and other solids are not dimmed", () => {
    expect(smooth(NEAR_GLOW.gantry[0], NEAR_GLOW.gantry[1], 110)).toBe(1);
    const solid = allProgramSpecs().find(({ name }) => name === "solid-glow")!.spec;
    expect((solid.uniforms!.nearFade as { value: number[] }).value).toEqual([0, 1, 1]);
  });

  it("settles rail chevrons, plate seams and rock strata near the camera in both languages", () => {
    const programs = allProgramSpecs(), of = (name: string) => programs.find((p) => p.name === name)!.spec;
    for (const code of [of("road-twilight").glsl.fragment, of("road-twilight").wgsl!.fragment]) expect(code).toMatch(/conduitChev = mix\(.*, 0\.45, nearRoad\)/);
    for (const code of [of("terrain-twilight").glsl.fragment, of("terrain-twilight").wgsl!.fragment]) {
      expect(code).toMatch(/bandShelf = mix\(.*, 0\.5, nearRock\)/);
      expect(code).toMatch(/bandFine = mix\(.*, 0\.5, nearRock\)/);
    }
  });

  it.skipIf(!has("glslangValidator") || !has("naga"))("every live program compiles as GLSL and WGSL", () => {
    for (const { name, spec } of allProgramSpecs()) {
      const material = createCustomShaderMaterial(spec, `ion-live-${name}`);
      try {
        const pair = globalShaderSource(material.shaderKey)!;
        compile("glslangValidator", { "p.vert": pair.vertex, "p.frag": pair.fragment });
        const { wgsl } = material.sources;
        if (wgsl) compile("naga", { "v.wgsl": injectPortableBindings(wgsl.vertex, pair.portableBindings ?? []), "f.wgsl": injectPortableBindings(wgsl.fragment, pair.portableBindings ?? []) });
      } finally {
        material.dispose();
      }
    }
  }, 60_000);
});
