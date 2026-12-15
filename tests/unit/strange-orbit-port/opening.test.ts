import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWorld } from "../../../examples/strange-orbit-port/world";
import { createRace } from "../../../examples/strange-orbit-port/race";
import { EXHAUST_FLAME, EXHAUST_SMOKE, ORBIT_VFX } from "../../../examples/strange-orbit-port/art/vfx";

function mount(abort?: "frame" | "precompile") {
  const lifetime = new AbortController();
  const steps: number[] = [];
  const enabled = new Map<string, boolean>();
  const frames: Map<string, boolean>[] = [];
  const bursts: string[] = [];
  const live = new Set<string>();
  const cleared = new Set<string>();
  const camera: number[][] = [];
  const visible = new Set<string>();
  const node: object = new Proxy({}, { get: () => () => node });
  const app = {
    camera: { setPose: ({ position }: { position: number[] }) => camera.push([...position]) },
    nodes: { require: (id: string) => new Proxy(node, {
      get: (target, key) => key === "setVisible" ? (show: boolean) => {
        if (show) visible.add(id);
        else visible.delete(id);
      } : Reflect.get(target, key)
    }), get: () => node },
    effects: {
      runtime: "on",
      registerPreset() {},
      trail: (id: string) => ({ clear: () => cleared.add(id) }),
      decal(_at: unknown, { kind }: { kind: string }) {
        live.add(kind);
        return { stop: () => live.delete(kind) };
      },
      burst(kind: string) {
        bursts.push(kind);
        live.add(kind);
        return { alive: true, stop: () => live.delete(kind) };
      }
    },
    post: {
      setEffectEnabled: (key: string, on: boolean) => enabled.set(key, on),
      setEffect() {}
    },
    async stepAsync(dt: number) {
      await Promise.resolve();
      this.step(dt);
      if (abort === "frame") lifetime.abort();
    },
    step(dt: number) {
      expect(lifetime.signal.aborted).toBe(false);
      steps.push(dt);
      frames.push(new Map([
        ...enabled,
        ["blur", [...visible].some(id => id.includes("blurF"))],
        ["plume", visible.has("regolith-dust-plume")],
        ["scuff", live.has("scuff")]
      ]));
    },
    async precompile() { if (abort === "precompile") lifetime.abort(); }
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async url => {
    const key = String(url).match(/cgRider\w+/)?.[0];
    if (!key) throw new Error(String(url));
    return new Response(new Uint8Array(readFileSync(`apps/showcase-strange-orbit-port/assets/idol/${key}.glb`)));
  });
  const runtime = buildWorld({ vehicle: "bike", rider: 0, quality: "high", look: "gouache" }).bind(app as never);
  return { runtime, lifetime, steps, frames, bursts, live, cleared, camera };
}

describe("Strange Orbit race opening", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("prepares gate and boost variants then clears warm trails and restores menu post and camera", async () => {
    const { runtime, lifetime, steps, frames, bursts, live, cleared, camera } = mount();
    const race = createRace();
    runtime.update(race, 0, 0, "chase", 16 / 9);
    await runtime.warmRace(race, 16 / 9, lifetime.signal);
    expect(race.phase).toBe("menu");
    expect(race.time).toBe(0);
    expect(bursts).toEqual([EXHAUST_SMOKE, ORBIT_VFX.gateRing, EXHAUST_FLAME]);
    expect(live.size).toBe(0);
    expect(cleared.size).toBe(6);
    expect(steps.slice(-4).reduce((sum, dt) => sum + dt, 0)).toBeGreaterThan(0.35);
    for (const effect of ["blur", "plume", "scuff"]) {
      expect(frames[0]?.get(effect), effect).toBe(true);
      expect(frames.at(-1)?.get(effect), effect).toBe(false);
    }
    for (const pass of ["motionBlur", "chromatic-aberration"]) {
      expect(frames.some(frame => frame.get(pass))).toBe(true);
      expect(frames.at(-1)?.get(pass)).toBe(false);
    }
    expect(camera.at(-1)).toEqual(camera[0]);
  });
  it("stops before the checkpoint if the host retires during the first frame", async () => {
    const { runtime, lifetime, cleared, steps, bursts } = mount("frame");
    await runtime.warmRace(createRace(), 16 / 9, lifetime.signal);
    expect(steps).toHaveLength(1);
    expect(bursts).toEqual([EXHAUST_SMOKE]);
    expect(cleared.size).toBe(0);
  });
  it("does not render or touch retired trails after host disposal during precompile", async () => {
    const { runtime, lifetime, cleared, steps } = mount("precompile");
    await runtime.warmRace(createRace(), 16 / 9, lifetime.signal);
    expect(lifetime.signal.aborted).toBe(true);
    expect(cleared.size).toBe(0);
    expect(steps).toHaveLength(2);
  });
});
