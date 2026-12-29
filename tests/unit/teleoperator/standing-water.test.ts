import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuraApp } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { SKY_LOOKS } from "../../../apps/showcase-teleoperator/src/look";
import { GRID_SPRAY, inPuddle, puddleDistance } from "../../../apps/showcase-teleoperator/src/puddles";
import { createRoadSpray } from "../../../apps/showcase-teleoperator/src/roadSpray";
import { buildGridDispatchScene } from "../../../apps/showcase-teleoperator/src/scene";
import { ONCOMING_WATER, WATER_ID, drawOverWater, mirroredStreet, placeStandingWater, standingWaterMaterial } from "../../../apps/showcase-teleoperator/src/standingWater";
import { TAIL_TRAIL_ID } from "../../../apps/showcase-teleoperator/src/tailTrails";
import { TELEOP_V64_IDS } from "../../../apps/showcase-teleoperator/src/teleopV64";
import { drive, flashes, waterAt, wetPicture } from "./waterFilm";

const luma = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

describe("Grid Dispatch standing water", () => {
  const spots = drive(30);

  it("is in the chase view through the first 30 s of a hands-free shift", () => {
    const seen = spots.filter((_, i) => i % 15 === 0).map((s) => ({ t: s.t, water: wetPicture("golden", s, 96, 54).clear }));
    if (process.env.WATER_TRACE) console.log("water in view", seen.map((s) => s.t.toFixed(1) + ":" + (100 * s.water).toFixed(1)).join(" "));
    const big = seen.filter((s) => s.water > 0.05);
    expect(big.length).toBeGreaterThan(10);
    for (const [from, to] of [[0, 6], [10, 15], [18, 23], [27, 30]] as const) expect(big.some((s) => s.t >= from && s.t < to)).toBe(true);
  }, 120_000);

  it("reads as sky on the road: at dusk half of the water in view is at least twice as bright as the asphalt", () => {
    const linear = (v: number): number => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const light = (p: Uint8Array, i: number): number => luma([linear(p[i]!), linear(p[i + 1]!), linear(p[i + 2]!)]);
    const ratios: number[] = [];
    for (const t of [2.5, 5, 11, 14, 18.3, 29]) {
      const spot = spots[Math.round(t * 60)]!, wet = wetPicture("golden", spot, 192, 108).bytes, dry = wetPicture("golden", spot, 192, 108, 1, false).bytes;
      for (let i = 0; i < wet.length; i += 3) if (Math.abs(wet[i]! - dry[i]!) > 20) ratios.push(light(wet, i) / light(dry, i));
    }
    ratios.sort((x, y) => x - y);
    expect(ratios.length).toBeGreaterThan(1000);
    expect(ratios[ratios.length >> 1]).toBeGreaterThan(2);
    const { lamp, horizon } = mirroredStreet(SKY_LOOKS.golden);
    expect(luma(lamp)).toBeGreaterThan(luma(horizon));
    expect(luma(mirroredStreet(SKY_LOOKS.night).horizon)).toBeLessThan(luma(horizon));
  });

  it("adds no flashing at the matched brightness or 25% above it, dusk and night", async () => {
    for (const sky of ["golden", "night"] as const) for (const scale of [1, 1.25]) expect([sky, scale, ...(await flashes(sky, spots, scale))]).toEqual([sky, scale]);
  }, 300_000);

  it("is calm in the oncoming lanes close by, where traffic crosses it, and bright on the player's side and far off", () => {
    const eye = [0, 3.4, 6.5] as const, deepest = (from: number, to: number, zFrom: number, zTo: number) => {
      let best = { x: 0, z: 0, d: 9 };
      for (let x = from; x < to; x += 0.2) for (let z = zFrom; z < zTo; z += 0.2) { const d = puddleDistance(x, z); if (d < best.d) best = { x, z, d }; }
      expect(best.d).toBeLessThan(0.5);
      return best;
    };
    // the same puddle point seen from `ahead` metres away, straight down the road
    const seen = (at: { x: number; z: number }, ahead: number) => luma(waterAt("golden", at.x, at.z, [at.x, 0, eye[2] - ahead], 1));
    const left = deepest(-6, -1, -400, -300), right = deepest(2, 8, -400, -300);
    for (const ahead of [6, 9, 12]) expect(seen(left, ahead)).toBeLessThan(seen(right, ahead) * 0.6);
    expect(seen(left, 30)).toBeGreaterThan(seen(left, 9) * 1.5);
    const spec = standingWaterMaterial(SKY_LOOKS.golden) as unknown as { readonly customMaterial?: AuraCustomMaterialSpec; readonly custom?: AuraCustomMaterialSpec }, source = spec.customMaterial ?? spec.custom ?? (spec as unknown as AuraCustomMaterialSpec);
    const rule = `mix(${ONCOMING_WATER.keep.toFixed(2)}, 1.0, smoothstep(${ONCOMING_WATER.near.toFixed(2)}, ${ONCOMING_WATER.far.toFixed(2)}, away))`;
    for (const code of [source.glsl!.fragment, source.wgsl!.fragment]) expect(code).toContain(rule);
  });

  it("is on the wet skies only and moves with the street", () => {
    for (const id of ["golden", "night", "noon", "fog"] as const) {
      const app = createAuraApp(undefined, { scene: buildGridDispatchScene(id), autoStart: false });
      expect([id, app.nodes.has(WATER_ID)]).toEqual([id, id === "golden" || id === "night"]);
      app.dispose?.();
    }
    const calls: unknown[][] = [];
    placeStandingWater({ setPosition: (...a: number[]) => calls.push(["at", ...a]), setUniform: (n: string, v: number) => calls.push([n, v]) }, -240, 1.5, 0.2, -0.3, 4);
    expect(calls).toEqual([["at", 1.5, 0.2 + 0.036, -55.3], ["u_streetZ", -295], ["u_waterTime", 4]]);
    expect(() => placeStandingWater(undefined, 0, 0, 0, 0, 0)).not.toThrow();
  });

  it("draws the see-through spray after the water and orders no opaque node, on every tier and both wet skies", () => {
    // An opaque node with a renderOrder above the blended water stops WebGPU drawing (RENDER_ORDER_PHASE_CONFLICT).
    type Spec = { kind?: string; runtime?: { id?: string }; material?: { alphaMode?: string; transparent?: boolean; opacity?: number; custom?: { transparent?: boolean } }; children?: Spec[] };
    const blended = (m: Spec["material"]): boolean => m?.alphaMode === "blend" || m?.transparent === true || m?.custom?.transparent === true || (m?.opacity ?? 1) < 1;
    const flatten = (nodes: readonly Spec[]): Spec[] => nodes.flatMap((n) => [n, ...flatten(n.children ?? [])]);
    for (const sky of ["golden", "night"] as const) for (const tier of ["full", "small", "minimal"] as const) {
      const spray = createRoadSpray({ id: "grid-spray", tier, vehicles: 1, inPuddle, mist: [0.4, 0.4, 0.4] }), scene = buildGridDispatchScene(sky).addMany([...spray.nodes]);
      const app = createAuraApp(undefined, { scene, autoStart: false });
      try {
        // the list main.ts passes
        drawOverWater(app.nodes as never, [...spray.ids, TAIL_TRAIL_ID, TELEOP_V64_IDS.tireTrails, "not-mounted"]);
        let ordered = 0, opaque = 0;
        for (const spec of flatten((scene.toJSON() as unknown as { nodes: Spec[] }).nodes)) {
          const id = spec.runtime?.id, order = id ? app.nodes.get(id)?.renderOrder ?? 0 : 0;
          if (!id || !app.nodes.get(id)) continue;
          if (!blended(spec.material)) { if (spray.ids.includes(id)) opaque++; expect(order, `${sky} ${tier} ${id} is opaque`).toBe(0); }
          else if (spray.ids.includes(id)) { ordered++; expect(order, `${sky} ${tier} ${id}`).toBe(2); }
        }
        expect([sky, tier, ordered > 0, opaque]).toEqual([sky, tier, true, tier === "minimal" ? 0 : 1]);
        expect(app.nodes.get(WATER_ID)!.renderOrder ?? 0).toBe(0);
      } finally {
        app.dispose?.();
      }
    }
  });

  const tools = ["glslangValidator", "naga"].every((tool) => spawnSync(tool, ["--version"]).status === 0);
  it.skipIf(!tools)("compiles as GLSL and WGSL", () => {
    const authored = standingWaterMaterial(SKY_LOOKS.golden) as unknown as { readonly customMaterial?: AuraCustomMaterialSpec; readonly custom?: AuraCustomMaterialSpec };
    const compiled = createCustomShaderMaterial(authored.customMaterial ?? authored.custom ?? (authored as unknown as AuraCustomMaterialSpec), "water"), dir = mkdtempSync(join(tmpdir(), "water-"));
    try {
      const pair = globalShaderSource(compiled.shaderKey)!, wgsl = compiled.sources.wgsl!, bind = (code: string) => injectPortableBindings(code, pair.portableBindings ?? []);
      for (const [name, code] of Object.entries({ "a.vert": pair.vertex, "a.frag": pair.fragment, "v.wgsl": bind(wgsl.vertex), "f.wgsl": bind(wgsl.fragment) })) {
        writeFileSync(join(dir, name), code);
        const r = spawnSync(name.endsWith("wgsl") ? "naga" : "glslangValidator", [join(dir, name)], { encoding: "utf8" });
        expect(r.status, r.stdout + r.stderr).toBe(0);
      }
    } finally {
      compiled.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Grid Dispatch tyre spray at normal distance", () => {
  it("throws larger, denser mist than the shared defaults, and more of it in a puddle", () => {
    const run = (o: object) => {
      const s = createRoadSpray({ id: "s", tier: "full", vehicles: 1, inPuddle, mist: [0.4, 0.4, 0.4], ...o });
      let mist = new Float32Array(0), z = 0;
      const nodes = { get: (id: string) => ({ setVisible() {}, setPosition() {}, setInstanceMatrices() {}, updateAttribute: (name: string, u: { array: Float32Array }) => { if (id === "s-mist" && name === "normal") mist = u.array.slice(); } }) } as never;
      for (let i = 0; i < 240; i++) { z -= 15 / 60; s.vehicle(0, 1 / 60, 4.9, z, 0, -1, 15, 1.83, 3.9); s.frame(nodes, 1 / 60); }
      let size = 0, cover = 0;
      for (let q = 0; q < mist.length; q += 12) { size = Math.max(size, Math.abs(mist[q]!) * 2); cover += mist[q + 2]! * mist[q]! ** 2; }
      return { size, cover, splashes: s.splashes };
    };
    const shared = run({}), grid = run(GRID_SPRAY);
    expect(grid.size).toBeGreaterThan(shared.size * 1.4);
    expect(grid.cover).toBeGreaterThan(shared.cover * 3);
    expect(grid.splashes).toBeGreaterThan(0);
    expect(grid.splashes / 4).toBeLessThan(2.1);
  });
});
