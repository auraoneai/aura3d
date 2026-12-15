import { describe, expect, it } from "vitest";
import type { AuraVfxEffectSpec } from "@aura3d/engine";
import { dustMotesOptions, registerVfxPack, VFX_KINDS, VFX_LIVE_CAP, vfxPack, vfxWarmup, warmBoardEffects, worstCaseLive } from "../../../apps/showcase-dot-dash-3d/src/game/vfx";

const prefSets = [
  { reducedMotion: false, reducedFlash: false },
  { reducedMotion: true, reducedFlash: false },
  { reducedMotion: false, reducedFlash: true },
  { reducedMotion: true, reducedFlash: true }
];

const particles = (spec: AuraVfxEffectSpec): number =>
  spec.layers.reduce((n, l) => n + (l.type === "emitter" && typeof l.count === "number" ? l.count : 0), 0);

/** DD47-V1 preset pack: solder-spark, surge-ring, short-circuit, blown-fuse. */
describe("dot-dash-3d VFX pack", () => {
  it("registers all four presets under their kind names", () => {
    const seen: string[] = [];
    expect(registerVfxPack({ registerPreset: (kind) => { seen.push(kind); } }, prefSets[0]!)).toBe(true);
    expect(seen.sort()).toEqual(Object.values(VFX_KINDS).sort());
    expect(registerVfxPack(null, prefSets[0]!)).toBe(false);
  });

  it("warms every gameplay sprite once with one stationary particle and a single local light", () => {
    for (const prefs of prefSets) {
      const warm = vfxWarmup(prefs);
      const packLayers = Object.values(vfxPack(prefs)).flatMap(spec => spec.layers);
      const sprites = (layers: AuraVfxEffectSpec["layers"]) => layers.filter(l => l.type === "emitter").map(l => l.sprite);
      expect(sprites(warm.layers).sort()).toEqual([...new Set(sprites(packLayers))].sort());
      expect(sprites(warm.layers)).toEqual(expect.arrayContaining(["spark-streak", "debris-chips"]));
      expect(particles(warm)).toBe(sprites(warm.layers).length);
      expect(warm.layers.filter(l => l.type === "light")).toHaveLength(1);
      for (const layer of warm.layers) {
        if (layer.type === "emitter") expect(layer).toMatchObject({ speed: [0, 0], gravity: 0, count: 1 });
        else expect(layer).toMatchObject({ type: "light", range: 0.5, at: 0 });
      }
    }
  });

  it("keeps the worst overlap at or under 60 live particles on every setting", () => {
    for (const prefs of prefSets) expect(worstCaseLive(prefs)).toBeLessThanOrEqual(VFX_LIVE_CAP);
  });

  it("halves particle counts on reduced motion", () => {
    const full = vfxPack(prefSets[0]!), calm = vfxPack(prefSets[1]!);
    for (const kind of Object.values(VFX_KINDS)) {
      expect(particles(calm[kind])).toBeLessThanOrEqual(Math.ceil(particles(full[kind]) / 2) + 1);
    }
    expect(dustMotesOptions({ reducedMotion: true }).maxParticles).toBe(30);
  });

  it("never flickers on reduced flash: one light layer per preset, at most 30% of the full flash, 0.2 s or less", () => {
    const full = vfxPack(prefSets[0]!), soft = vfxPack(prefSets[2]!);
    for (const kind of Object.values(VFX_KINDS)) {
      const lights = soft[kind].layers.filter((l) => l.type === "light");
      expect(lights).toHaveLength(1);
      const fullPeak = Math.max(...full[kind].layers.filter((l) => l.type === "light").map((l) => Number(l.intensity)));
      expect(Number(lights[0]!.intensity)).toBeLessThanOrEqual(fullPeak * 0.3 + 1e-9);
      expect(Number(lights[0]!.duration)).toBeLessThanOrEqual(0.2);
    }
  });
});

describe("Dot Dash board effects during loading", () => {
  function renderer() {
    const events: string[] = [];
    const particles: { alive: boolean; stop: (options: { immediate: boolean }) => void }[] = [];
    const app = {
      effects: {
        registerPreset(specName: string, spec: AuraVfxEffectSpec) {
          events.push(specName);
          expect(spec.layers.some(layer => layer.type === "emitter" && layer.sprite === "debris-chips")).toBe(true);
        },
        burst() {
          const handle = { alive: true, stop: ({ immediate }: { immediate: boolean }) => events.push(immediate ? "stop" : "fade") };
          particles.push(handle);
          return handle;
        }
      },
      step(dt: number) { events.push(dt === 0 ? "draw" : "emit"); }
    };
    return { events, particles, app };
  }

  it("reissues expired particles after atlas decode and before play", async () => {
    const { app, events, particles } = renderer();
    await warmBoardEffects(app, prefSets[0]!, () => false, async () => {
      events.push("decode");
      particles[0]!.alive = false;
    });
    expect(events).toEqual(["dd-board-warmup", "emit", "decode", "dd-board-warmup", "emit", "stop"]);
  });

  it("draws the loaded sprite without duplicating live particles", async () => {
    const { app, events } = renderer();
    await warmBoardEffects(app, prefSets[0]!, () => false, async () => { events.push("decode"); });
    expect(events).toEqual(["dd-board-warmup", "emit", "decode", "draw", "stop"]);
  });

  it("leaves a disposed app alone and stops a live burst on compile failure", async () => {
    const { app, events } = renderer();
    let disposed = false;
    await warmBoardEffects(app, prefSets[0]!, () => disposed, async () => { disposed = true; });
    expect(events).toEqual(["dd-board-warmup", "emit"]);
    const live = renderer();
    await expect(warmBoardEffects(live.app, prefSets[0]!, () => false, async () => { throw new Error("compile"); })).rejects.toThrow("compile");
    expect(live.events).toEqual(["dd-board-warmup", "emit", "stop"]);
  });
});
