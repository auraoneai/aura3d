import { describe, expect, it } from "vitest";
import { RaceComfort } from "../../../apps/showcase-heatsink-port/src/art/comfort";
import { allProgramSpecs } from "../../../apps/showcase-heatsink-port/src/materials";
import { BEACON_NEAR, OVERPASS_CALM, ROCK_CALM, ROCK_LAYERS, VEIL_CLEAR } from "../../../apps/showcase-heatsink-port/src/shaders";
import { AUTOPLAY } from "../../../examples/heatsink-port/autoplay";
import { BEFORE, CALM, rockFilm, type Pass } from "./rockFilm";

/** The sunlit cliff, the shaded cliff and the shoulder, at race speed and at two exposures. */
const PASSES: readonly Pass[] = [
  { surface: "wall", side: -1, gain: 1 }, { surface: "wall", side: -1, gain: 1.5 }, { surface: "wall", side: 1, gain: 1.5 }, { surface: "ground", side: 1, gain: 1.5 }
].map((p) => ({ ...p, speed: AUTOPLAY.speed, seconds: 1.2, start: 400 }) as Pass);

describe("Ion Circuit canyon rock through the film check (WCAG 2.3.1)", () => {
  it("rock beside the road passes the camera without flashing", () => {
    for (const pass of PASSES) {
      const now = rockFilm(CALM, pass);
      expect(now.flagged).toBe(0);
      expect(now.area).toBeLessThan(0.05);
      expect(now.mean).toBeGreaterThan(0.02);
    }
  }, 120_000);

  it("the check catches the shader as it was, and the rock keeps its brightness", () => {
    for (const pass of [PASSES[1]!, PASSES[3]!]) {
      const before = rockFilm(BEFORE, pass), now = rockFilm(CALM, pass);
      expect(before.flagged).toBeGreaterThan(0.3);
      expect(Math.abs(now.mean / before.mean - 1)).toBeLessThan(0.25);
    }
  }, 120_000);
});

describe("Ion Circuit near rock keeps its layers", () => {
  it("visible by hue, with a brightness step below what counts as a flash", () => {
    const flat = rockFilm({ ...CALM, layers: 0 }, PASSES[1]!), layered = rockFilm(CALM, PASSES[1]!);
    expect(layered.swing).toBeGreaterThan(flat.swing * 1.05);
    expect(2 * ROCK_LAYERS.light * 0.55).toBeLessThan(0.1);
    const share = ([r, g, b]: readonly number[]): number => r! / (g! + b!);
    expect(share(ROCK_LAYERS.plum) / share(ROCK_LAYERS.warm)).toBeGreaterThan(1.02);
    const rock = allProgramSpecs().find((p) => p.name === "terrain-twilight")!.spec;
    for (const code of [rock.glsl.fragment, rock.wgsl!.fragment]) expect(code).toContain(`${ROCK_LAYERS.light} * layer`);
  }, 60_000);
});

describe("Ion Circuit near fades", () => {
  it("are the same on both backends and leave the distance untouched", () => {
    const programs = allProgramSpecs(), of = (name: string) => programs.find((p) => p.name === name)!.spec;
    const all = (specs: readonly { glsl: { fragment?: string }; wgsl?: { fragment?: string } }[], text: string): void => { for (const s of specs) for (const code of [s.glsl.fragment, s.wgsl?.fragment]) expect(code).toContain(text); };
    all([of("terrain-twilight") as never], `smoothstep(${ROCK_CALM.near.toFixed(1)}, ${ROCK_CALM.far.toFixed(1)}`);
    all([of("road-twilight") as never, of("solid-glow") as never], `smoothstep(${OVERPASS_CALM.above[0].toFixed(1)}, ${OVERPASS_CALM.above[1].toFixed(1)}`);
    const sources = programs.flatMap(({ spec }) => [spec.glsl.fragment, spec.wgsl?.fragment]).filter((c): c is string => typeof c === "string");
    for (const [a, b] of [VEIL_CLEAR, BEACON_NEAR]) expect(sources.filter((c) => c.includes(`smoothstep(${a!.toFixed(1)}, ${b!.toFixed(1)}`)).length).toBeGreaterThanOrEqual(2);
  });
});

describe("RaceComfort", () => {
  const run = (fps: number) => {
    const seen: Record<string, number[]> = {}, craft = { x: 0, y: 5, z: 0 }, released: string[] = [];
    const host = {
      post: { addPostPass: (p: { name?: string }) => () => { released.push(p.name ?? ""); }, setPassUniform: (_p: string, key: string, value: number | readonly number[]) => { seen[key] = [...(value as readonly number[])]; } }
    };
    // The chase pose at race speed: 7.9 m behind, 2 m above (world.ts FRAMING).
    const camera = () => ({ eye: [craft.x, craft.y + 2, craft.z - 7.9], look: [craft.x, craft.y + 0.8, craft.z + 20], fovDeg: 74 });
    const comfort = new RaceComfort(host as never, camera);
    for (let i = 0; i < fps; i++) { craft.z += 80 / fps; comfort.update(1 / fps, 16 / 9, craft); }
    return { seen, comfort, craft, released };
  };

  it("smears at race speed on slow devices too, where a frame moves the camera more than 4 m", () => {
    for (const fps of [60, 15]) {
      const { seen } = run(fps);
      expect(Math.hypot(...seen.u_move!)).toBeGreaterThan(70);
      expect(seen.u_subject![2]).toBeGreaterThan(0.05); // the craft stays sharp
    }
  });

  it("keeps the whole hull and both flames inside the sharp areas", () => {
    const { seen } = run(60), f = Math.hypot(1.2, 27.9), fwd = [-1.2 / f, 27.9 / f], tan = Math.tan((74 * Math.PI) / 360);
    /** Distance from the middle of an area in its own units, for a point right / up / ahead of the craft. Sharp up to 0.75 and 0.7. */
    const inside = (area: string, reach: string, x: number, y: number, z: number): [number, number] => {
      const up = y - 2, on = z + 7.9, depth = up * fwd[0]! + on * fwd[1]!, high = up * fwd[1]! - on * fwd[0]!, a = seen[area]!, r = seen[reach]!;
      const u = 0.5 - x / depth / (tan * (16 / 9)) / 2, v = 0.5 + high / depth / tan / 2;
      return [Math.hypot((u - a[0]!) / a[2]!, (v - a[1]!) / a[3]!), Math.abs(depth - r[0]!) / r[1]!];
    };
    for (const x of [-2.4, 0, 2.4]) for (const y of [-0.21, 0.87]) for (const z of [-2.4, 2.4]) {
      const [across, deep] = inside("u_subject", "u_subjectReach", x, y, z);
      expect(across, `hull ${x} ${y} ${z}`).toBeLessThanOrEqual(0.75);
      expect(deep).toBeLessThanOrEqual(0.7);
    }
    // the plume quads reach 0.45 m round their middle; behind them the pass reads the road's depth, 5 to 60 m
    for (const x of [-0.75, 0.75]) for (const y of [0.1, 0.95]) expect(inside("u_second", "u_secondReach", x, y, -2.4)[0]).toBeLessThanOrEqual(0.75);
    for (const depth of [5, 60]) expect(Math.abs(depth - seen.u_secondReach![0]!) / seen.u_secondReach![1]!).toBeLessThanOrEqual(0.7);
  });

  it("does not smear a respawn, and gives its passes back", () => {
    const { seen, comfort, craft, released } = run(60);
    for (let i = 0; i < 60; i++) { if (i === 0) craft.z -= 900; comfort.update(1 / 60, 16 / 9, craft); }
    expect(Math.hypot(...seen.u_move!)).toBeLessThan(1);
    comfort.dispose();
    expect(released.length).toBeGreaterThan(0);
  });
});
