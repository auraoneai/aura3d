import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { lavaMagmaMaterial, riverWaterMaterial } from "../../../apps/showcase-cross-hop/src/game/surfaceShaders";
import { bindApp, lane, RIVER_STYLE, setLookMode, startRun, st, step, syncVisuals } from "../../../apps/showcase-cross-hop/src/game/core";
import { barkTint, coolLava, FAR_ROWS, groundLevel, luminance, moverTint, nearWeight, NEAR_ROWS, settle } from "../../../apps/showcase-cross-hop/src/game/laneContrast";
import { LANE_D, THEMES } from "../../../apps/showcase-cross-hop/src/game/themes";

/**
 * WCAG 2.3.1: a hop moves the camera one lane in 0.16 s, so lanes near it swap places several times a second. Real-GPU film
 * qa flagged 11.7 of 15 s on seed 7. Near lanes therefore stay within a flash step (0.1) of the meadow's brightness.
 */
describe("cross-hop flash safety", () => {
  it("settles colours to a brightness, keeps far lanes untouched and caches the result", () => {
    for (const theme of THEMES) {
      const target = groundLevel(luminance(theme.palette.meadow));
      for (const hex of [theme.palette.road, theme.palette.railbed, "#edf2f8"]) {
        expect(Math.abs(luminance(settle(hex, target, 1)) - target), `${theme.id} ${hex}`).toBeLessThan(0.02);
        expect(settle(hex, target, 0)).toBe(hex);
        expect(settle(hex, target, 0.5)).toBe(settle(hex, target, 0.5));
      }
    }
    expect(nearWeight(NEAR_ROWS)).toBe(1);
    expect(nearWeight(-4)).toBe(1);
    expect(nearWeight(FAR_ROWS)).toBe(0);
    expect(luminance(moverTint(-1))).toBeLessThan(0.5);
  });

  it("paints near roads, paint and rails close to the meadow, on every theme, through a whole run", () => {
    setLookMode("vivid");
    const pools = new Map<string, { specs: { position: number[]; scale: number[] }[]; cols: string[] }>();
    const cone: boolean[] = [];
    const mk = (id: string) => ({
      setPosition() {}, setScale() {}, setRotation() {}, setAnimation() {}, setMaterial() {}, setUniform() {},
      setVisible(on: boolean) { if (id === "rail-warn-cone") cone.push(on); },
      setInstances(specs: { position: number[]; scale: number[] }[], cols: string[]) {
        pools.set(id, { specs: specs.map((s) => ({ position: [...s.position], scale: [...s.scale] })), cols: [...cols] });
      }
    });
    const handles = new Map<string, ReturnType<typeof mk>>();
    const get = (id: string) => { if (!handles.has(id)) handles.set(id, mk(id)); return handles.get(id)!; };
    bindApp({ nodes: { add: () => undefined, remove: () => undefined, require: get, get }, camera: { setPose() {} }, output: { setOutputOverlay() {} }, effects: { burst() {} } } as never);
    for (let theme = 0; theme < THEMES.length; theme++) {
      startRun("quick", null, 7, theme);
      const meadow = luminance(THEMES[theme]!.palette.meadow);
      let checked = 0;
      for (let row = 2; row < 24; row++) {
       st.playerRow = row;
       syncVisuals(1);
       for (const id of ["pool-asphalt", "pool-gravel", "pool-detail"]) {
        const pool = pools.get(id)!;
        pool.specs.forEach((s, i) => {
          if (s.position[1]! < -900 || s.scale[0]! < 1.4) return;
          const ahead = Math.round(-s.position[2]! / LANE_D) - st.playerRow;
          if (ahead > NEAR_ROWS) return;
          checked++;
          expect(Math.abs(luminance(pool.cols[i]!) - meadow), `${THEMES[theme]!.id} ${id} row +${ahead} ${pool.cols[i]}`).toBeLessThan(0.1);
        });
       }
      }
      expect(checked, THEMES[theme]!.id).toBeGreaterThan(3);
      // No lane-wide glow: tram warnings and near lava rims use the unlit pool.
      const glow = pools.get("pool-glow");
      glow?.specs.forEach((s) => { if (s.position[1]! > -900 && s.scale[0]! > 10) expect(Math.round(-s.position[2]! / LANE_D) - st.playerRow).toBeGreaterThanOrEqual(NEAR_ROWS); });
    }
    // The rail cone never strobes: over three seconds at one place it only comes on and goes off with the crossing.
    const railRow = Array.from({ length: 60 }, (_, i) => i + 2).find((r) => lane(r).type === "rail")!;
    st.playerRow = railRow - 1;
    cone.length = 0;
    for (let i = 0; i < 180; i++) { st.time += 1 / 60; syncVisuals(1); }
    const flips = cone.filter((on, i) => i > 0 && on !== cone[i - 1]).length;
    expect(cone).toContain(true);
    expect(flips).toBeLessThanOrEqual(3);
  });

  it("cools near lava, its rims and red bark below a flash step and below a saturated red, and leaves far lava glowing", () => {
    const linear = (hex: string) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    for (const theme of THEMES) {
      const meadow = luminance(theme.palette.meadow);
      for (const glow of [theme.palette.lava, "#ff6a2a"]) {
        const near = coolLava(glow, meadow, 1), [r, g, b] = linear(near);
        expect(Math.abs(luminance(near) - meadow), theme.id).toBeLessThan(0.1);
        // The scene's grade pushes warm colours towards red, so stay far under the 0.8 share that counts as saturated.
        expect(r! / (r! + g! + b!), theme.id).toBeLessThan(0.55);
        expect(coolLava(glow, meadow, 0)).toBe(glow);
      }
    }
    const [r, g, b] = linear(barkTint(0));
    expect(r).toBeLessThan(0.5); expect(g).toBe(1); expect(b).toBe(1);
    expect(barkTint(FAR_ROWS)).toBe("#ffffff");
  });

  it.skipIf(spawnSync("naga", ["--version"]).status !== 0 || spawnSync("glslangValidator", ["--version"]).status !== 0)("compiles the lava and river shaders in both languages", () => {
    const dir = mkdtempSync(join(tmpdir(), "ch-flash-"));
    try {
      for (const [name, node] of [["lava", lavaMagmaMaterial()], ["river", riverWaterMaterial()]] as const) {
        const material = createCustomShaderMaterial((node as unknown as { custom: Parameters<typeof createCustomShaderMaterial>[0] }).custom, `ch-flash-${name}`);
        try {
          writeFileSync(join(dir, `${name}.vert`), material.sources.glsl.vertex);
          writeFileSync(join(dir, `${name}.frag`), material.sources.glsl.fragment);
          const glsl = spawnSync("glslangValidator", [join(dir, `${name}.vert`), join(dir, `${name}.frag`)], { encoding: "utf8" });
          expect(glsl.status, `${name}: ${glsl.stdout}`).toBe(0);
          const file = join(dir, `${name}.wgsl`);
          writeFileSync(file, injectPortableBindings(material.sources.wgsl!.fragment, (material as unknown as { readonly bindings: Parameters<typeof injectPortableBindings>[1] }).bindings));
          const wgsl = spawnSync("naga", [file], { encoding: "utf8" });
          expect(wgsl.status, `${name}: ${wgsl.stdout}${wgsl.stderr}`).toBe(0);
        } finally { material.dispose(); }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("throws river water well below white", () => {
    for (const c of [RIVER_STYLE.sheet, RIVER_STYLE.drop, RIVER_STYLE.foam]) expect(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]).toBeLessThan(0.6);
  });
});
