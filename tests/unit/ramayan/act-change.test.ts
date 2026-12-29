import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActVeil, CLEAR_SECONDS } from "../../../apps/showcase-ramayan/src/actVeil";
import { ARROW_CLEAR, BANNER_CLEAR, arrowSize, bannerShown } from "../../../apps/showcase-ramayan/src/lensClear";
import { EmberbowSim } from "../../../apps/showcase-ramayan/src/sim";
import { buildActScene } from "../../../apps/showcase-ramayan/src/world";

describe("the change of act", () => {
  const el = { style: {} as Record<string, string>, remove: vi.fn() };
  beforeEach(() => { el.style = {}; vi.stubGlobal("document", { createElement: () => el, body: { appendChild: vi.fn() } }); });
  afterEach(() => vi.unstubAllGlobals());
  const flush = async (): Promise<void> => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

  it("is covered at once and clears slowly when the new scene has drawn", async () => {
    let done = (): void => undefined;
    const veil = new ActVeil({ appendChild: vi.fn() } as never), app = { ready: vi.fn(() => new Promise<void>((resolve) => { done = resolve; })) };
    veil.cover(app, () => Promise.resolve());
    expect(el.style).toMatchObject({ opacity: "1", transition: "none" });
    await flush();
    expect(el.style.opacity).toBe("1");
    done();
    await flush();
    expect(el.style.opacity).toBe("0");
    expect(el.style.transition).toContain(`${CLEAR_SECONDS}s`);
    expect(CLEAR_SECONDS).toBeGreaterThanOrEqual(0.5);
  });

  it("never stays when the mount fails, and an older change cannot clear a newer one", async () => {
    const veil = new ActVeil({ appendChild: vi.fn() } as never), waiting: (() => void)[] = [];
    veil.cover({ ready: () => new Promise<void>((resolve) => { waiting.push(resolve); }) }, () => Promise.resolve());
    await flush();
    veil.cover({ ready: () => new Promise<void>((_, reject) => { waiting.push(() => reject(new Error("mount"))); }) }, () => Promise.resolve());
    await flush();
    waiting[0]!();
    await flush();
    expect(el.style.opacity).toBe("1");
    waiting[1]!();
    await flush();
    expect(el.style.opacity).toBe("0");
  });
});

describe("the space round the lens", () => {
  it("hides a banner the camera swings through, once", () => {
    let shown = true, changes = 0;
    for (let i = 0; i < 200; i++) {
      const next = bannerShown(shown, Math.abs(i - 100) * 0.06 + Math.sin(i) * 0.2, 0, 0, 0);
      if (next !== shown) { shown = next; changes++; }
    }
    expect(changes).toBe(2);
    expect(BANNER_CLEAR.show - BANNER_CLEAR.hide).toBeGreaterThan(0.5);
  });

  it("knows every banner of an act by the id it is drawn with", () => {
    const sim = new EmberbowSim(7);
    for (const act of ["valley", "forest", "crag"] as const) {
      sim.loadAct(act, true);
      const { scene, meta } = buildActScene(sim), text = JSON.stringify(scene.toJSON());
      expect(meta.banners.length).toBeGreaterThan(1);
      for (const { id } of meta.banners) expect(text).toContain(`"id":"${id}"`);
    }
  });

  it("shrinks arrows near the eye", () => {
    const eye = { x: 0, y: 0, z: 0 };
    expect(arrowSize(eye, { x: 0, y: 0, z: 1 })).toBeLessThan(0.01);
    expect(arrowSize(eye, { x: 0, y: 0, z: 2.4 })).toBeLessThan(0.25);
    expect(arrowSize(eye, { x: 0, y: 0, z: ARROW_CLEAR.full })).toBe(1);
  });
});
