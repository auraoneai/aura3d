import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { cloudBillowInstancedSpec, flagInstancedSpec, roadSpec } from "../../../examples/saiyan-snake-way-port/materials";
import { GATE_PASSES_PER_SECOND, createThinning, finGrowth, flagGrowth, flowAmount, gateShadeAmount, keepAmount, pickupGrowth, stoneLanternGrowth, lanternGrowth, rushAmount } from "../../../examples/saiyan-snake-way-port/art/flashSafety";
import { ROAD_FRAGMENT, FLAG_INSTANCED_FRAGMENT, ISLAND_INSTANCED_FRAGMENT } from "../../../examples/saiyan-snake-way-port/shaders";
import { FLAG_INSTANCED_FRAGMENT_WGSL, ISLAND_INSTANCED_FRAGMENT_WGSL, ROAD_FRAGMENT_WGSL } from "../../../examples/saiyan-snake-way-port/shaders-wgsl";
import { ROLL_SECTIONS, createRun } from "../../../examples/saiyan-snake-way-port/sim";
import { DORSAL_SPINE_SPACING, buildWorld } from "../../../examples/saiyan-snake-way-port/world";

const GATE_SPACING = 54;
const naga = spawnSync("naga", ["--version"]).status === 0;
const WGSL_TYPE: Readonly<Record<string, string>> = { float: "f32", vec2: "vec2<f32>", vec3: "vec3<f32>", vec4: "vec4<f32>", mat3: "mat3x3<f32>", mat4: "mat4x4<f32>" };

function bindWorld(): { update(s: number, speed: number, dt: number): void; spines(): { count: number; heights: number[] } } {
  let count = 0;
  let heights: number[] = [];
  const handle = (id: string): Record<string, unknown> => {
    const h: Record<string, unknown> = {};
    const self = (): Record<string, unknown> => h;
    return Object.assign(h, {
      setPosition: self, setRotation: self, setScale: self, setVisible: self, setLight: () => undefined, setUniform: self,
      setInstanceMatrices: (data: Float32Array, n: number) => {
        if (id === "viaduct-dorsal-spines") { count = n; heights = Array.from({ length: n }, (_, i) => Math.hypot(data[i * 16 + 4]!, data[i * 16 + 5]!, data[i * 16 + 6]!)); }
        return h;
      }
    });
  };
  const runtime = buildWorld({ look: { mode: "script", pinnedStage: 0 } }).bind({ camera: { setPose: () => undefined }, nodes: { require: handle } } as never);
  const S = createRun();
  return {
    update(s, speed, dt) { S.time += dt; S.s = s; S.speed = speed; runtime.update(S, dt, S.time, 16 / 9); },
    spines: () => ({ count, heights })
  };
}

describe("serpentine scenery stays under three flashes a second", () => {
  it("folds the kerb fins away before they reach the camera and keeps the far ones full size", () => {
    expect(finGrowth(0)).toBe(0);
    expect(finGrowth(8)).toBe(0);
    expect(finGrowth(22)).toBe(1);
    for (let d = 0; d < 40; d++) expect(finGrowth(d + 1)).toBeGreaterThanOrEqual(finGrowth(d));
    expect(lanternGrowth(0)).toBeCloseTo(0.45, 5);
    expect(lanternGrowth(40)).toBe(1);
  });

  it("furls the flags before they pass and blurs the near paving only on the run", () => {
    expect(flagGrowth(10)).toBe(0);
    expect(flagGrowth(30)).toBe(1);
    expect(flowAmount(0)).toBe(0);
    expect(flowAmount(24)).toBe(1);
  });

  it("shrinks orbs that pass in another lane and leaves the runner's own lane alone", () => {
    for (const lane of [2.3, 4.6, -2.3]) {
      expect(pickupGrowth(3, lane)).toBeCloseTo(0.12, 5);
      expect(pickupGrowth(-4, lane)).toBeCloseTo(0.12, 5);
      expect(pickupGrowth(20, lane)).toBe(1);
    }
    for (const ahead of [-1, 0, 2, 8, 30]) expect(pickupGrowth(ahead, 0.4)).toBe(1);
  });

  it("drops the gates' shadow bands under a low sun and through the barrel rolls, and keeps them under a high one", () => {
    expect(gateShadeAmount(0.25, 500, ROLL_SECTIONS)).toBe(1);
    expect(gateShadeAmount(0.1, 500, ROLL_SECTIONS)).toBe(0);
    for (const roll of ROLL_SECTIONS) for (let s = roll.from - 20; s <= roll.from + roll.len + 10; s += 5) expect(gateShadeAmount(0.25, s, ROLL_SECTIONS)).toBeCloseTo(0, 10);
  });

  it("keeps the shadow bands soft and a third as strong near the camera in both languages", () => {
    for (const source of [ROAD_FRAGMENT, ROAD_FRAGMENT_WGSL]) {
      expect(source).toMatch(/gateShade = gate \* (aura\.u_)?gateFade \* mix\(0\.3, 1\.0, smoothstep\(30\.0, 90\.0, dist\)\);/);
      expect(source).toContain("pen = 0.3 + u * 0.03;");
    }
    // Paving at 0.4, darkened by at most half where a band lies: the step near the runner.
    expect(0.4 * 0.5 * 0.3).toBeLessThan(0.07);
  });

  it("sinks the stone lanterns before they reach the runner", () => {
    expect(stoneLanternGrowth(18)).toBe(1);
    expect(stoneLanternGrowth(3)).toBe(0);
    expect(stoneLanternGrowth(-10)).toBe(0);
  });

  it("draws no kerb fin beside or behind the runner", () => {
    const world = bindWorld();
    world.update(600, 40, 1 / 60);
    const { count, heights } = world.spines();
    const drawnAhead = Math.floor((57 * DORSAL_SPINE_SPACING) / DORSAL_SPINE_SPACING) * 2;
    expect(count).toBeGreaterThan(80);
    expect(count).toBeLessThan(drawnAhead);
    expect(Math.min(...heights)).toBeGreaterThan(0);
    expect(Math.min(...heights)).toBeLessThan(0.3);
    expect(Math.max(...heights)).toBeGreaterThan(0.9);
  });

  it("thins the gates so no more than two pass in a second at any speed the game reaches", () => {
    for (const speed of [32, 48, 70, 100, 130, 180, 240, 400]) {
      const thin = createThinning(GATE_SPACING);
      let level = 0;
      for (let i = 0; i < 180; i++) level = thin.step(speed, 1 / 60);
      const kept = Array.from({ length: 256 }, (_, i) => i + 1).filter((i) => keepAmount(i, level) > 0.5).length;
      expect((speed / GATE_SPACING) * (kept / 256), String(speed)).toBeLessThanOrEqual(GATE_PASSES_PER_SECOND + 0.05);
    }
  });

  it("changes nothing at cruising speed and does not flutter around a threshold", () => {
    const thin = createThinning(GATE_SPACING);
    for (let i = 0; i < 120; i++) thin.step(60, 1 / 60);
    expect(thin.level).toBe(0);
    expect(keepAmount(7, 0)).toBe(1);
    expect(rushAmount(60)).toBe(0);
    expect(rushAmount(130)).toBe(1);
    let turns = 0, last = 0, dir = 0;
    for (let i = 0; i < 600; i++) {
      const level = thin.step(108 + (i % 2 ? 4 : -4), 1 / 60);
      const d = Math.sign(level - last);
      if (d !== 0 && dir !== 0 && d !== dir) turns++;
      if (d !== 0) dir = d;
      last = level;
    }
    expect(turns).toBeLessThanOrEqual(1);
  });

  it.skipIf(!naga)("compiles the road and flag WGSL", () => {
    for (const [name, spec] of [["road", roadSpec()], ["flags", flagInstancedSpec()], ["clouds", cloudBillowInstancedSpec()]] as const) {
      const custom = createCustomShaderMaterial(spec, `ssr-flash-${name}`);
      const dir = mkdtempSync(join(tmpdir(), "ssr-wgsl-"));
      try {
        const pair = globalShaderSource(custom.shaderKey)!;
        const bindings = pair.portableBindings ?? [];
        const fields = bindings.filter((b) => WGSL_TYPE[b.kind]).map((b) => `  ${b.name}: ${b.arrayLength ? `array<${WGSL_TYPE[b.kind]}, ${b.arrayLength}>` : WGSL_TYPE[b.kind]},`);
        let slot = 1;
        const textures = bindings.filter((b) => !WGSL_TYPE[b.kind]).map((b) => `@group(0) @binding(${slot++}) var ${b.name}Sampler: ${b.kind === "depth2d" ? "sampler_comparison" : "sampler"};\n@group(0) @binding(${slot++}) var ${b.name}Texture: ${b.kind === "depth2d" ? "texture_depth_2d" : "texture_2d<f32>"};`);
        const head = `struct AuraUniforms {\n${fields.join("\n")}\n};\n@group(0) @binding(0) var<uniform> aura: AuraUniforms;\n${textures.join("\n")}\n`;
        const file = join(dir, "road.wgsl");
        writeFileSync(file, pair.webgpu!.fragment.replace("/* @aura3d-bindings */", head));
        const run = spawnSync("naga", [file], { encoding: "utf8" });
        expect(`${name} ${run.stderr}`).toBe(`${name} `);
      } finally {
        rmSync(dir, { recursive: true, force: true });
        custom.dispose();
      }
    }
  });

  it("keeps the GLSL and WGSL limits in step", () => {
    for (const source of [ROAD_FRAGMENT, ROAD_FRAGMENT_WGSL]) {
      expect(source).toMatch(/1\.0 - 0\.8 \* (aura\.u_)?roadRush/);
      expect(source).toMatch(/chev = mix\(chev, 0\.4, max\(1\.0 - smoothstep\(14\.0, 40\.0, dist\), (aura\.u_)?roadRush\)\)/);
    }
    for (const source of [ROAD_FRAGMENT, ROAD_FRAGMENT_WGSL]) expect(source).toMatch(/1\.0 - 0\.88 \* (aura\.u_)?roadFlow \* \(1\.0 - smoothstep\(13\.0, 30\.0, dist\)\)/);
    for (const source of [ISLAND_INSTANCED_FRAGMENT, ISLAND_INSTANCED_FRAGMENT_WGSL]) expect(source).toMatch(/0\.75 \* (aura\.u_)?cloudCalm \* \(1\.0 - smoothstep\(35\.0, 110\.0, dist\)\)/);
    for (const source of [FLAG_INSTANCED_FRAGMENT, FLAG_INSTANCED_FRAGMENT_WGSL]) {
      expect(source).toMatch(/nearHaze = 0\.8 \* \(1\.0 - smoothstep\(14\.0, 40\.0, camDist\)\)/);
      expect(source).toMatch(/max\(fogAmount\(camDist\), nearHaze\)/);
    }
  });
});
