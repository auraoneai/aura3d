import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { agxToneMapping } from "../../../packages/rendering/src/post/ToneOperators";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { RUSH_METRES, RUSH_TAPS } from "../../../examples/roadster-hours-port/art/groundRush";
import { LOOKS } from "../../../examples/roadster-hours-port/look";
import { roadSpec } from "../../../examples/roadster-hours-port/materials";
import { CENTER_LIGHT, CENTER_NEAR, centerCalmFor, ROAD_FRAGMENT } from "../../../examples/roadster-hours-port/shaders";
import { ROAD_FRAGMENT_WGSL } from "../../../examples/roadster-hours-port/shaders-wgsl";
import { createRun, defaultCareer } from "../../../examples/roadster-hours-port/sim";
import { buildWorld } from "../../../examples/roadster-hours-port/world";

/**
 * Saltwind Highway at 390 x 844 (WCAG 2.3.1): the double centre line behind the car swept over the same spots with every steering
 * move, up to 6 times a second. This draws that part of the road on the CPU: the light the road shader gives the line, the tone
 * curve and grade, the ground pass's average over the next metres and its shoulder, then the scanner of "aura3d film qa".
 */
const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
const W = 98, H = 211, EYE = 2.5, HALF = Math.tan((35 * Math.PI) / 180), HORIZON = 93, ROAD = [0.05, 0.06, 0.1];
const enc = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055), lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luma = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!, unit = (v: number): number => Math.min(1, Math.max(0, v));
/** Light of the sunlit and of the shaded line on Sunbreak, worked out from `lightSurface`; the sunlit one shows as in the clip that failed. */
const SUN = [1.64, 0.85, 0.19], SHADE = [0.14, 0.18, 0.1], GRADE = LOOKS.sunbreak!.row!.grade;
function graded(light: readonly number[]): number[] {
  const s = agxToneMapping(light as [number, number, number], 1.04 * GRADE.exposure).map((v) => unit((enc(v) - 0.5) * GRADE.contrast + 0.5)), grey = luma(s);
  const colour = GRADE.saturation + GRADE.vibrance * (1 - Math.min(1, s.reduce((t, v) => t + Math.abs(v - grey), 0)));
  return s.map((v) => lin(unit(grey + (v - grey) * colour)));
}
const share = (paint: readonly number[], metres: number, calm: number): number => { const t = unit((Math.hypot(metres, EYE) - CENTER_NEAR[0]) / (CENTER_NEAR[1] - CENTER_NEAR[0])); return 1 + (Math.min(1, CENTER_LIGHT / luma(paint)) - 1) * calm * (1 - t * t * (3 - 2 * t)); };
/** Display light of the line at a screen row. */
function lineAt(row: number, calm: number, paint: readonly number[] = SUN): number[] {
  const metres = EYE / (((row - HORIZON) / H) * 2 * HALF), sum = [0, 0, 0];
  for (let i = 0; i < RUSH_TAPS; i++) graded(paint.map((v) => v * share(paint, metres + (RUSH_METRES * (i + 0.5)) / RUSH_TAPS, calm))).forEach((v, k) => { sum[k]! += v / RUSH_TAPS; });
  const l = luma(sum);
  return sum.map((v) => (l > 0.1 ? (v * (0.1 + 0.15 * (1 - Math.exp(-(l - 0.1) / 0.15)))) / l : v));
}
function film(calm: number, bright = 1): { area: number; rate: number } {
  const scanner = new FilmScanner(W, H, 60), bytes = new Uint8Array(W * H * 3), rows = Array.from({ length: H }, (_, y) => (y > HORIZON + 8 ? lineAt(y, calm) : null));
  for (let f = 0; f < 180; f++) {
    // The car weaves 0.25 m to each side, five times in two seconds, as it lines up with a ramp.
    const x0 = 0.25 * Math.sin((f / 60) * Math.PI * 2 * 2.5);
    for (let y = 0; y < H; y++) {
      const line = rows[y], metre = line ? ((y - HORIZON) / EYE) : 0;
      for (let x = 0; x < W; x++) {
        const at = line ? (x + 0.5 - W / 2) / metre - x0 : 9, on = Math.abs(Math.abs(at) - 0.15) < 0.085, c = on ? line! : ROAD;
        for (let k = 0; k < 3; k++) bytes[(y * W + x) * 3 + k] = Math.round(255 * unit(enc(c[k]! * bright)));
      }
    }
    scanner.push(bytes);
  }
  const { flash } = scanner.finish("line");
  return { area: Math.max(0, ...flash.spans.map((s) => s.peakAreaFraction)), rate: flash.peakGeneral };
}

describe("Saltwind centre line on a phone (flash safety)", () => {
  const PHONE = 390 / 844;
  it("flickers at full light when the car weaves, and no longer once it is limited near the camera", () => {
    const before = film(0), now = film(centerCalmFor(PHONE)), bright = film(centerCalmFor(PHONE), 1.17);
    console.log("LINE before", before.area.toFixed(3), before.rate, "now", now.area.toFixed(3), now.rate, "17% brighter", bright.area.toFixed(3));
    expect(before.area).toBeGreaterThan(0.25);
    expect(now.area).toBeLessThan(0.05);
  });

  it("stays a clear line behind the car in sun and shade, yellow in the sun, and keeps all its light ahead of the car", () => {
    for (const paint of [SUN, SHADE]) expect((luma(lineAt(H - 10, 1, paint)) + 0.05) / (luma(ROAD) + 0.05)).toBeGreaterThan(1.5);
    const [r, g, b] = lineAt(H - 10, 1) as [number, number, number];
    expect(r).toBeGreaterThan(g * 1.5);
    expect(g).toBeGreaterThan(b * 3);
    expect(share(SUN, CENTER_NEAR[1], 1)).toBe(1);
  });

  it("limits the line alike in both shader languages, and not at all by default", () => {
    expect([PHONE, 0.99, 1, 4 / 3, 16 / 9].map(centerCalmFor)).toEqual([1, 1, 0, 0, 0]);
    for (const look of Object.values(LOOKS)) expect((roadSpec(look, [1, 1, 1], [0, 0, 0]).uniforms as Record<string, { value: unknown }>).centerCalm!.value).toBe(0);
    for (const [source, camera, calm] of [[ROAD_FRAGMENT, "cameraPosition", "centerCalm"], [ROAD_FRAGMENT_WGSL, "aura.u_cameraPosition", "aura.u_centerCalm"]] as const) {
      expect(source).toContain(`nearLine = ${calm} * smoothstep(0.0, 0.5, centerPaint) * (1.0 - smoothstep(${CENTER_NEAR[0].toFixed(1)}, ${CENTER_NEAR[1].toFixed(1)}, length(${camera} - vWorld)))`);
      expect(source).toContain(`${CENTER_LIGHT.toFixed(3)} / max(dot(lit`);
    }
  });

  afterEach(() => { vi.restoreAllMocks(); });
  it("a wide screen never writes the limit; an upright one writes it once and a turned one takes it back", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => undefined));
    const written: unknown[] = [];
    const chain = (): unknown => new Proxy(function () { /* no-op */ }, { get: (_t, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : chain()), apply: () => chain() });
    const handle = (id: string): unknown => new Proxy({}, { get: (_t, key) => (key === "then" ? undefined : key === "setUniform" ? (name: string, value: unknown) => { if (id === "road" && name === "centerCalm") written.push(value); } : () => handle(id)) });
    const app = new Proxy({}, { get: (_t, key) => (key === "camera" ? { setPose() {} } : key === "nodes" ? { require: handle, get: handle } : key === "then" ? undefined : chain()) });
    const runtime = buildWorld(0, "gu47").bind(app as never), run = createRun(0, defaultCareer());
    const draw = (aspect: number): void => { for (let i = 0; i < 4; i++) runtime.update(run, 1 / 60, i / 60, aspect, []); };
    draw(16 / 9);
    expect(written).toEqual([]);
    draw(PHONE);
    expect(written).toEqual([1]);
    draw(844 / 390);
    expect(written).toEqual([1, 0]);
  });

  it.skipIf(!has("glslangValidator") || !has("naga"))("the road compiles as GLSL and WGSL", () => {
    const material = createCustomShaderMaterial(roadSpec(Object.values(LOOKS)[0]!, [1, 1, 1], [0, 0, 0]), "saltwind-centre-line"), dir = mkdtempSync(join(tmpdir(), "saltwind-line-"));
    try {
      const pair = globalShaderSource(material.shaderKey)!, wgsl = material.sources.wgsl!, bind = (code: string): string => injectPortableBindings(code, pair.portableBindings ?? []);
      for (const [file, code] of Object.entries({ "a.vert": pair.vertex, "a.frag": pair.fragment, "v.wgsl": bind(wgsl.vertex), "f.wgsl": bind(wgsl.fragment) })) {
        writeFileSync(join(dir, file), code);
        const r = spawnSync(file.endsWith("wgsl") ? "naga" : "glslangValidator", [join(dir, file)], { encoding: "utf8" });
        expect(r.status, `${file}: ${r.stdout}${r.stderr}`).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      material.dispose();
    }
  });
});
