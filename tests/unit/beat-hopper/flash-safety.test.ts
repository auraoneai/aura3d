import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { flashFor } from "../../../apps/showcase-beat-hopper/src/fx";
import { LOOK } from "../../../apps/showcase-beat-hopper/src/look";
import { PASS_FOLD, STRIPE_PASS, allProgramSpecs, buildWorld, passFoldStep } from "../../../apps/showcase-beat-hopper/src/world";
import { PORTRAIT, jumpRimSpec, laneDashSpec, portraitShare } from "../../../apps/showcase-beat-hopper/src/stage-shaders";
import { ALL_LANES, BeatHopperSim, CONFIG, IDLE, type ObstacleType } from "../../../apps/showcase-beat-hopper/src/sim";

/**
 * WCAG 2.3.1 limits for the near runway (real-GPU film qa flagged 11 of 15 s): the deck's near zone is steady, lane dashes
 * and crate rims ease out near the camera, and the per-hop effects stay small and faint (two or three fire a second).
 */
const spec = (name: string) => allProgramSpecs().find((p) => p.name === name)!.spec;

describe("beat-hopper flash safety", () => {
  it("settles the near deck in both shading languages", () => {
    const deck = spec("deck");
    for (const src of [deck.glsl!.fragment, deck.wgsl!.fragment]) {
      expect(src).toMatch(/nearDeck = smoothstep\(-36\.0, -12\.0, vWorld\.z\)/);
      expect(src).toMatch(/eqCell = mix\(eq\w+, 0\.70, nearDeck\)/);
      expect(src).toMatch(/eqAmp = mix\(.*, 0\.86, nearDeck\)/);
      expect(src).toMatch(/deckPulse = .*\* \(1\.0 - 0\.8 \* nearDeck\)/);
      expect(src).toContain("laneLine");
    }
    for (const src of [spec("gap-chasm").glsl!.fragment, spec("gap-chasm").wgsl!.fragment]) expect(src).toMatch(/1\.0 - 0\.8 \* smoothstep\(0\.0, 1\.6, vWorld\.z\)/);
  });

  it("fades lane dashes across the same zone and dims passed crate rims", () => {
    expect(laneDashSpec().uniforms!.uFade).toMatchObject({ value: [-36, -12, 1, 0] });
    expect(jumpRimSpec().uniforms!.uFade).toMatchObject({ value: [0.2, 1.6, 0.18, 1] });
    expect(STRIPE_PASS.tone).toBeLessThanOrEqual(0.25);
  });

  it("keeps landing rings inside about one and a half lanes and screen flashes faint", () => {
    expect(LOOK.ring.radius + LOOK.ring.growth * LOOK.ring.life).toBeLessThanOrEqual(1.6);
    for (const sound of ["perfect", "good", "miss", "milestone", "gameover", "hop", "duck"] as const) {
      const f = flashFor({ sound } as Parameters<typeof flashFor>[0]);
      if (f) expect(f.strength, sound).toBeLessThanOrEqual(0.12);
    }
  });

  it("closes passed crates, bars and towers before they sweep the bottom of the view, without touching the sim or the approach", () => {
    expect(passFoldStep(-20)).toBe(0);
    // Judged and clear of the hopper (crates are 0.9 m deep) before anything moves.
    expect(PASS_FOLD.from).toBeGreaterThan(0.45);
    expect(passFoldStep(PASS_FOLD.from)).toBe(0);
    expect(passFoldStep(PASS_FOLD.to)).toBe(PASS_FOLD.steps);
    // The chase camera (4.6 m up, 8.5 m back, 55 degrees, looking down 11) first sees the deck 2.7 m behind the line.
    expect(PASS_FOLD.to).toBeLessThan(8.5 - 4.6 / Math.tan(Math.atan(3.6 / 18.5) + (27.5 * Math.PI) / 180));

    const drawn = new Map<string, Float32Array>(), writes = new Map<string, number>();
    const handle = (id: string): unknown => new Proxy({}, {
      get: (_, key) => key === "updateAttribute"
        ? (name: string, patch: { array: Float32Array; offset: number }) => {
          if (name !== "position") return;
          writes.set(id, (writes.get(id) ?? 0) + 1);
          const all = drawn.get(id) ?? new Float32Array(CONFIG.POOL_OBSTACLES * 3 * 6000 * 3);
          all.set(patch.array, patch.offset * 3);
          drawn.set(id, all);
        }
        : key === "then" ? undefined : () => handle(id)
    });
    const sim = new BeatHopperSim(7);
    const app = { nodes: { require: handle, get: handle }, camera: { setPose: () => undefined } };
    const world = buildWorld({ sim, aspect: 16 / 9 }).bind(app as never);
    /** Widest x extent drawn by the first obstacle's middle piece. */
    const width = (id: string, verts: number): number => {
      const all = drawn.get(id)!;
      let min = Infinity, max = -Infinity;
      for (let v = verts; v < verts * 2; v++) { min = Math.min(min, all[v * 3]!); max = Math.max(max, all[v * 3]!); }
      return max - min;
    };
    for (const [type, id, verts] of [["block", "blocks", 660], ["wall", "walls", 504], ["bar", "bars", 320]] as const satisfies readonly (readonly [ObstacleType, string, number])[]) {
      sim.advance({ ...IDLE, start: true });
      for (const s of sim.o.obstacles) s.active = false;
      for (const s of sim.o.orbSlots) s.active = false;
      sim.o.spawnedThroughBeat = 100000;
      const cross = sim.o.t + 1;
      Object.assign(sim.o.obstacles[0]!, { active: true, type, lanes: ALL_LANES, beat: 4, crossTime: cross, resolved: true, judgement: "clear" });
      world.update(sim, 16 / 9);
      const full = width(id, verts);
      expect(full, type).toBeGreaterThan(1);
      const before = writes.get(id)!;
      let last = full;
      while ((sim.o.t - cross) * sim.o.speed < PASS_FOLD.to + 0.5) {
        sim.advance(IDLE);
        world.update(sim, 16 / 9);
        const now = width(id, verts), passed = (sim.o.t - cross) * sim.o.speed;
        if (passed <= PASS_FOLD.from) expect(now, `${type} ${passed}`).toBeCloseTo(full, 4);
        expect(now).toBeLessThanOrEqual(last + 1e-4);
        last = now;
      }
      expect(last, type).toBeLessThan(1e-3);
      expect(sim.o.obstacles[0]!.active, "the sim still owns the row").toBe(true);
      expect(writes.get(id)! - before, type).toBeLessThanOrEqual(PASS_FOLD.steps + 1);
    }
  });

  it("keeps the judgement bar from blinking on every beat", () => {
    for (const src of [spec("deck").glsl!.fragment, spec("deck").wgsl!.fragment]) {
      const [, base, beat] = /hitLine \* \(([\d.]+) \+ ([\d.]+) \*/.exec(src!)!;
      expect(Number(base)).toBeLessThan(0.8);
      expect(Number(beat)).toBeLessThan(0.3);
    }
  });

  it("dims the near glow, side rails and landing effects on an upright phone only, and restores every value when it turns", () => {
    for (const wide of [1, 4 / 3, 16 / 9]) expect(portraitShare(wide)).toBe(0);
    expect(portraitShare(390 / 844)).toBe(1);
    const deck = spec("deck"), factor = /subGlassEq \* \(1\.0 - 0\.65 \* (?:aura\.u_)?uPortrait \* smoothstep\(-14\.0, -7\.0, vWorld\.z\)\)/;
    for (const src of [deck.glsl!.fragment, deck.wgsl!.fragment]) expect(src).toMatch(factor);
    expect(deck.uniforms!.uPortrait).toMatchObject({ value: 0 });

    const sim = new BeatHopperSim(7), world = buildWorld({ sim, aspect: 16 / 9 }), writes: [string, string, unknown][] = [];
    const LIGHT = new Set(["uPortrait", "u_bioVein", "uGain", "baseColor", "emissive-intensity"]);
    const handle = (id: string): unknown => new Proxy({}, {
      get: (_, key) => key === "then" ? undefined
        : key === "setUniform" ? (name: string, value: unknown) => { if (LIGHT.has(name)) writes.push([id, name, value]); return handle(id); }
          : key === "setEmissive" ? (_color: string, value: number) => { writes.push([id, "emissive-intensity", value]); return handle(id); }
            : () => handle(id)
    });
    const live = world.bind({ nodes: { require: handle, get: handle }, camera: { setPose: () => undefined } } as never);
    sim.advance({ ...IDLE, start: true });
    for (let i = 0; i < 120; i++) { sim.advance(IDLE); live.update(sim, 16 / 9); }
    expect(writes, "a wide frame keeps the authored light").toEqual([]);

    live.update(sim, 390 / 844);
    live.update(sim, 390 / 844);
    const upright = new Map(writes.map(([id, name, value]) => [`${id}.${name}`, value]));
    expect(writes).toHaveLength(upright.size);
    expect([...upright.keys()].sort()).toEqual(["bh-bio-rail-l.u_bioVein", "bh-bio-rail-r.u_bioVein", "deck.uPortrait", "particles.baseColor", "rails-cyan-guide.emissive-intensity", "rings.baseColor", "vfx-ripples.uGain", "vfx-sparks.uGain"]);
    writes.length = 0;
    live.update(sim, 16 / 9);

    // Turning back writes exactly what the scene was authored with.
    type N = { readonly runtime?: { readonly id?: string }; readonly children?: readonly N[]; readonly material?: { readonly emissiveIntensity?: number; readonly custom?: { readonly uniforms?: Record<string, { readonly value: number | number[] }> } } };
    const authored = new Map<string, N>(), visit = (n: N): void => { if (n.runtime?.id) authored.set(n.runtime.id, n); n.children?.forEach(visit); };
    (world.scene.toJSON().nodes as unknown as N[]).forEach(visit);
    expect(writes).toHaveLength(8);
    for (const [id, name, value] of writes) {
      const { material } = authored.get(id)!, before = name === "emissive-intensity" ? material!.emissiveIntensity! : material!.custom!.uniforms![name]!.value;
      const list = (v: unknown): number[] => (Array.isArray(v) ? v : [v]) as number[], dim = list(upright.get(`${id}.${name}`));
      list(value).forEach((v, k) => {
        expect(v, `${id}.${name}`).toBeCloseTo(list(before)[k]!, 6);
        if (name !== "uPortrait") expect(dim[k]!).toBeCloseTo(v * (/rail/.test(id) ? PORTRAIT.rails : PORTRAIT.effects), 6);
      });
    }
    // The engine's own handles accept these writes on the nested rail nodes.
    const registry = createAuraRuntimeNodeRegistry(world.scene.toJSON() as never);
    expect(() => registry.require("rails-cyan-guide").setEmissive!("#00f2ff", 0.5)).not.toThrow();
    expect(() => registry.require("bh-bio-rail-l").setUniform!("u_bioVein", [0, 0.2, 0.2])).not.toThrow();
  });

  const naga = spawnSync("naga", ["--version"]).status === 0;
  it.skipIf(!naga)("the deck, gap and marking programs validate as WGSL", () => {
    const dir = mkdtempSync(join(tmpdir(), "bh-wgsl-"));
    try {
      for (const name of ["deck", "gap-chasm", "lane-dash", "jump-rim"]) {
        const material = createCustomShaderMaterial(spec(name), `bh-flash-${name}`);
        try {
          for (const stage of ["vertex", "fragment"] as const) {
            const file = join(dir, `${name}-${stage}.wgsl`);
            writeFileSync(file, injectPortableBindings(material.sources.wgsl![stage], (material as unknown as { readonly bindings: Parameters<typeof injectPortableBindings>[1] }).bindings));
            const r = spawnSync("naga", [file], { encoding: "utf8" });
            expect(r.status, `${name} ${stage}: ${r.stdout}${r.stderr}`).toBe(0);
          }
        } finally {
          material.dispose();
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
