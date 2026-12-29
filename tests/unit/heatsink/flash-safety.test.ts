import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { MAT_SHOCK_RING } from "../../../apps/showcase-heatsink/src/art/proceduralModels";
import { CIRCUITS } from "../../../apps/showcase-heatsink/src/data";
import { BURST_LIGHT, TD_VFX_PRESETS } from "../../../apps/showcase-heatsink/src/vfx";
import { clearOfCamera } from "../../../apps/showcase-heatsink/src/wake";
import { CHASE } from "../../../apps/showcase-heatsink/src/camera";
import { SPARK_GLOW, plasmaSparkMaterial } from "../../../apps/showcase-heatsink/src/shaders";
import { CIRCUIT_LOOKS } from "../../../apps/showcase-heatsink/src/look";
import { LED_PANEL_GLOW, ROAD_SPECULAR, SHOCK_RING_SCALE, WALL_SPACING, buildThermalDriftScene } from "../../../apps/showcase-heatsink/src/scene";
import { FACADE_SIDE, MOLTEN_NEAR, NEAR_GLOW, chevronHeatMaterial, linearRgb, moltenMaterial, nearColour } from "../../../apps/showcase-heatsink/src/shaders";

type Rgb = readonly number[];
type Node = { name?: string; receiveShadow?: boolean; size?: readonly number[]; material?: { custom?: { uniforms: Record<string, { value: unknown }> } }; children?: Node[] };
const flatten = (nodes: readonly Node[]): Node[] => nodes.flatMap((n) => [n, ...flatten(n.children ?? [])]);
const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
const encode = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055));

/** The first tower material of the default circuit. */
const facade = (): unknown => flatten((buildThermalDriftScene({ circuit: CIRCUITS.grand }).toJSON() as unknown as { nodes: Node[] }).nodes).find((n) => n.name?.startsWith("td skyline") && n.material?.custom)!.material;

/** Two colours taking turns at every spot `perSecond` times a second, through the real scanner. */
function passes(a: Rgb, b: Rgb, perSecond = 8): boolean {
  const scanner = new FilmScanner(32, 24, 60), frame = new Uint8Array(32 * 24 * 3);
  for (let f = 0; f < 120; f++) {
    const c = ((f * perSecond) / 60) % 1 < 0.5 ? a : b;
    for (let i = 0; i < frame.length; i++) frame[i] = encode(c[i % 3]!);
    scanner.push(frame);
  }
  return scanner.finish("strips").passed;
}

describe("Thermal Drift flash safety", () => {
  it("fades passing strips to one steady colour near the camera, on every circuit", () => {
    for (const look of Object.values(CIRCUIT_LOOKS)) {
      const { primary, secondary, lanes } = look.accents, far = (hex: string, gain: number): Rgb => linearRgb(hex).map((v) => v * gain), dark = [0.01, 0.011, 0.014];
      const strip = nearColour(primary, secondary, 0.04).map((v) => v * 1.75), dash = nearColour(primary, secondary, 0.03).map((v) => v * 1.65);
      expect(passes(far(primary, 1.75), dark), look.circuit).toBe(false);
      expect(passes(strip, dark), look.circuit + " strip against the dark gap").toBe(true);
      expect(passes(nearColour(primary, primary, 0.03).map((v) => v * 2.2), dark), look.circuit + " vent").toBe(true);
      const raw = linearRgb(look.molten.hot), grey = 0.2126 * raw[0] + 0.7152 * raw[1] + 0.0722 * raw[2], hot = raw.map((v) => (v * 0.65 + grey * 0.35) * MOLTEN_NEAR.even), vein = linearRgb(look.molten.hot).map((v) => v * look.molten.glow * MOLTEN_NEAR.veins);
      expect(passes(hot.map((v, i) => v + vein[i]!), dark), look.circuit + " slag").toBe(true);
      expect(passes(dash, dark), look.circuit + " centre dash").toBe(true);
      expect(passes(nearColour(lanes, lanes, 0.1).map((v) => v * 0.45), dark), look.circuit + " lane dash").toBe(true);
    }
    expect(NEAR_GLOW[0]).toBeGreaterThan(8);
  });

  it("gives both rows of wall strips the same near colour and leaves no gap between them", () => {
    for (const circuit of Object.values(CIRCUITS)) {
      const nodes = flatten((buildThermalDriftScene({ circuit }).toJSON() as unknown as { nodes: Node[] }).nodes);
      const [a, b] = ["wall-chevrons-a", "wall-chevrons-b"].map((name) => nodes.find((n) => n.name === name)!);
      expect(a!.material!.custom!.uniforms.u_nearColor!.value).toEqual(b!.material!.custom!.uniforms.u_nearColor!.value);
      expect(a!.size![2]).toBeGreaterThan(WALL_SPACING - 0.2);
    }
  });

  it("lets no arch or tunnel shadow switch the wet deck's sheen off and on", () => {
    // brightness of the sheen and of the shadow in it, read from the real-GPU frames that failed
    expect(passes([0.45, 0.45, 0.45], [0.08, 0.08, 0.08], 6)).toBe(false);
    for (const circuit of Object.values(CIRCUITS)) {
      const nodes = flatten((buildThermalDriftScene({ circuit }).toJSON() as unknown as { nodes: Node[] }).nodes);
      const deck = nodes.filter((n) => /^(road-deck|carbon|apex)/.test(n.name ?? ""));
      expect(deck.length, circuit.id).toBeGreaterThanOrEqual(2);
      for (const n of deck) expect(n.receiveShadow, n.name).toBe(false);
    }
    expect(ROAD_SPECULAR).toBeLessThanOrEqual(0.5);
  });

  it("dims the towers beside the road enough to pass behind the arches", () => {
    // a lit neon strip and lit windows at the left edge against the dark pillar in front of them, from the same frames
    const grey = (v: number): Rgb => [v, v, v], pillar = 0.05;
    expect(passes(grey(0.45), grey(pillar))).toBe(false);
    expect(passes(grey(0.45 * FACADE_SIDE.neon), grey(pillar))).toBe(true);
    expect(passes(grey(0.39 * FACADE_SIDE.windows), grey(pillar))).toBe(true);
    expect(FACADE_SIDE.from).toBeGreaterThan(0.1);
  });

  it("keeps the tunnel walls and trackside panels dull, so the dark gaps between them do not flash", () => {
    // pale wall or panel against the gap beside it, read from the last failing real-GPU frames; the materials aim at under half
    const grey = (v: number): Rgb => [v, v, v], gap = 0.01;
    expect(passes(grey(0.2), grey(gap), 6)).toBe(false);
    expect(passes(grey(0.1), grey(gap), 6)).toBe(true);
    const nodes = flatten((buildThermalDriftScene({ circuit: CIRCUITS.grand }).toJSON() as unknown as { nodes: Node[] }).nodes);
    const lit = (name: string) => nodes.find((n) => n.name === name)!.material as unknown as { roughness: number; envMapIntensity: number; emissiveIntensity: number };
    const tunnel = lit("batch-heatsinkTunnelFrame"), arch = lit("batch-heatsink_thermalArchIron");
    expect(tunnel.roughness).toBeGreaterThan(0.75);
    expect(tunnel.envMapIntensity).toBeLessThan(arch.envMapIntensity * 0.4);
    expect(lit("batch-heatsinkHoloBillboard").emissiveIntensity).toBeLessThan(0.7);
    expect(LED_PANEL_GLOW).toBeLessThanOrEqual(0.4);
  });

  it("never blinks the player's drone after a hit", () => {
    // the lit drone against the deck behind it, read from the real-GPU frames that failed: off and on is a flash each time
    expect(passes([0.3, 0.3, 0.3], [0.12, 0.12, 0.12], 5)).toBe(false);
    const main = readFileSync(new URL("../../../apps/showcase-heatsink/src/main.ts", import.meta.url), "utf8");
    expect(main).toMatch(/const playerVisible = p\.respawn <= 0;/);
    expect(main).not.toContain("lastHitTime");
  });

  it("keeps the shockwave ring and the lights of repeated bursts within one step of the deck", () => {
    const deck = [0.1, 0.1, 0.1], ring = (gain: number): Rgb => linearRgb(MAT_SHOCK_RING.emissive as string).map((v, i) => deck[i]! * 0.5 + v * gain);
    expect(passes(ring(1.1), deck, 6)).toBe(false);
    expect(passes(ring(MAT_SHOCK_RING.emissiveIntensity!), deck, 6)).toBe(true);
    for (const kind of ["td-shock", "td-coolant-burst", "td-boost-flare"] as const) {
      const lights = TD_VFX_PRESETS[kind].layers.filter((l) => l.type === "light");
      expect(lights, kind).toHaveLength(1);
      expect(lights[0]!.intensity, kind).toBeLessThanOrEqual(3);
    }
    expect(Math.max(...Object.values(BURST_LIGHT))).toBeLessThanOrEqual(3);
  });

  it("lets the thruster sparks shrink away long before the camera, and keeps them dim", () => {
    const main = readFileSync(new URL("../../../apps/showcase-heatsink/src/main.ts", import.meta.url), "utf8");
    const loop = main.slice(main.indexOf("writers.plasmaSparks.begin()"), main.indexOf("writers.plasmaSparks.end()"));
    expect(loop).toMatch(/const near = clearOfCamera\(sp\.z - pose\.z\);/);
    expect(loop).toMatch(/\* near;\s*const thick = \(0\.55 \+ 0\.65 \* lifeLeft\) \* near;/);
    // gone more than 4 m in front of the lens
    expect(clearOfCamera(CHASE.z - 4)).toBe(0);
    expect(clearOfCamera(1)).toBe(1);
    const { custom } = plasmaSparkMaterial() as unknown as { custom: { glsl: { fragment: string }; wgsl: { fragment: string } } };
    for (const source of [custom.glsl.fragment, custom.wgsl.fragment]) expect(source).toContain(`(${SPARK_GLOW.base.toFixed(2)} + ${SPARK_GLOW.heat.toFixed(2)} * hot)`);
    expect(SPARK_GLOW.base + SPARK_GLOW.heat).toBeLessThanOrEqual(1.6);
  });

  it("keeps the shockwave ring well ahead of the camera", () => {
    expect(SHOCK_RING_SCALE * (1.1 + 0.032)).toBeLessThan(8.2 - 3);
  });

  it.skipIf(!has("glslangValidator") || !has("naga"))("the changed programs compile as GLSL and as WGSL", () => {
    const specs = { strip: chevronHeatMaterial("#ff8a1f", 1.65), molten: moltenMaterial({ hot: "#ff8a1f", crust: "#241812", glow: 6 }), facade: facade() };
    for (const [name, spec] of Object.entries(specs)) {
      const mat = createCustomShaderMaterial((spec as unknown as { custom: Parameters<typeof createCustomShaderMaterial>[0] }).custom, "td-flash-" + name), dir = mkdtempSync(join(tmpdir(), "td-flash-"));
      try {
        const pair = globalShaderSource(mat.shaderKey)!, { wgsl } = mat.sources;
        const file = (path: string, source: string): string => { writeFileSync(join(dir, path), source); return join(dir, path); };
        const check = (tool: string, args: string[]): void => { const r = spawnSync(tool, args, { encoding: "utf8" }); expect(r.status, name + r.stdout + r.stderr).toBe(0); };
        check("glslangValidator", [file("p.vert", pair.vertex), file("p.frag", pair.fragment)]);
        check("naga", [file("v.wgsl", injectPortableBindings(wgsl!.vertex, pair.portableBindings ?? []))]);
        check("naga", [file("f.wgsl", injectPortableBindings(wgsl!.fragment, pair.portableBindings ?? []))]);
      } finally { mat.dispose(); rmSync(dir, { recursive: true, force: true }); }
    }
  });
});
