/**
 * Aura Diamond 3D first-contact warm (real-GPU QA: one black-outfield frame right after the first bat contact). The crack
 * and home-run flash lights (art/vfx.ts) are the presets that need the warm; the settle rule decides when the loading
 * still may lift. Measured numbers from the real-GPU probe are used as fixtures.
 */
import { describe, expect, it, vi } from "vitest";
import { diamondVfxPresets, juiceFxKind } from "../../../apps/showcase-aura-diamond-3d/art/vfx";
import { CONTACT_WARM, contactWarmSettled, stageDiamondField, warmContactPrograms, type ContactWarmSample } from "../../../apps/showcase-aura-diamond-3d/src/contactWarm";
import { PARK_ORDER } from "../../../apps/showcase-aura-diamond-3d/src/rules";

const frames = (rows: ReadonlyArray<readonly [number, number]>, dtMs = 50): ContactWarmSample[] =>
  rows.map(([drawCalls, compiled], i) => ({ drawCalls, compiled, elapsedMs: (i + 1) * dtMs }));

describe("aura-diamond first-contact program warm", () => {
  it("the crack and every park's home-run celebration that carries a flash light is what the warm fires", () => {
    for (const park of PARK_ORDER) {
      const presets = diamondVfxPresets(park, { reducedMotion: false, reducedFlash: false });
      expect(presets[juiceFxKind("crack", park)].layers.some((l) => l.type === "light"), park).toBe(true);
      // Reduced flash has no light layers, so only the walk-up effect needs warming on High.
      const calm = diamondVfxPresets(park, { reducedMotion: false, reducedFlash: true });
      for (const spec of Object.values(calm)) expect(spec.layers.some((l) => l.type === "light")).toBe(false);
    }
  });

  it("waits through the real-GPU dip (draws 311 -> 181 while 48 programs compile) until draws recover and compiles stop", () => {
    const base = 311;
    const rows: Array<readonly [number, number]> = [[181, 146], [320, 146], [321, 149], [321, 149]];
    // Too early (inside the home-run light's 0.5 s life): not settled even though the counters look calm.
    expect(contactWarmSettled(base, frames(rows))).toBe(false);
    const long = frames([...rows, ...Array.from({ length: 14 }, () => [320, 149] as const)]);
    expect(long[long.length - 1]!.elapsedMs).toBeGreaterThanOrEqual(CONTACT_WARM.minMs);
    expect(contactWarmSettled(base, long)).toBe(true);
  });

  it("stays covered while draws are still missing or programs are still compiling", () => {
    const base = 311;
    const missing = frames(Array.from({ length: 20 }, (_, i) => [i % 2 ? 240 : 320, 149] as const));
    expect(contactWarmSettled(base, missing)).toBe(false);
    const compiling = frames(Array.from({ length: 20 }, (_, i) => [320, 149 + i] as const));
    expect(contactWarmSettled(base, compiling)).toBe(false);
  });

  it.each([false, true])("renders a clean frame after warming runners and walk-up DOF before lifting the still (failure=%s)", async (failed) => {
    const events: string[] = [];
    let warming = false;
    let time = 0;
    vi.spyOn(performance, "now").mockImplementation(() => time);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      time += 250;
      if (warming) events.push("frame");
      else if (events.length) events.push("restored");
      callback(time);
    });
    try {
      const img = { setAttribute() {}, style: {}, decode: async () => {}, remove: () => events.push("uncover") };
      const doc = { createElement: () => img, body: { appendChild: () => events.push("cover") } };
      const app = { stepAsync: async (dt: number) => { events.push(`submit:${dt}`); },
        screenshotAsync: async () => ({ dataUrl: "data:image/png;base64,AA==" }), diagnostics: () => {
        if (failed && warming) throw new Error("renderer lost");
        return { drawCalls: 311 };
      } };
      const result = warmContactPrograms(app, () => events.push("lights"), doc as unknown as Document, (pass, covered) => {
        expect(covered).toBe(true);
        warming = pass !== null;
        events.push(String(pass));
      });
      if (failed) await expect(result).rejects.toThrow("renderer lost");
      else await expect(result).resolves.toMatchObject({ frames: 3 });
      expect(events).toEqual([
        "cover", "0", "submit:0", "1", "submit:0", "walkup", "submit:0", "contact", "submit:0", "lights",
        ...(failed ? ["frame"] : ["frame", "frame", "frame"]), "null", "submit:0", "uncover"
      ]);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it("still submits both skinned poses behind a loading cover if capture fails", async () => {
    let time = 0;
    vi.spyOn(performance, "now").mockImplementation(() => time);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => callback(time += 250));
    const fallback = { style: { cssText: "" }, setAttribute: vi.fn(), remove: vi.fn() };
    const doc = { createElement: vi.fn(() => fallback), body: { appendChild: vi.fn() } };
    const submit = vi.fn(async () => {});
    const stages = vi.fn();
    try {
      await warmContactPrograms({
        screenshotAsync: async () => { throw new Error("no capture"); },
        diagnostics: () => ({ drawCalls: 311 }),
        stepAsync: submit
      }, vi.fn(), doc as unknown as Document, stages);
      expect(doc.createElement).toHaveBeenCalledWith("div");
      expect(doc.body.appendChild).toHaveBeenCalledWith(fallback);
      expect(stages.mock.calls).toEqual([[0, true], [1, true], ["walkup", true], ["contact", true], [null, true]]);
      expect(submit).toHaveBeenCalledTimes(5);
      expect(fallback.remove).toHaveBeenCalledOnce();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it("never holds the boot past the cap", () => {
    const stuck = frames(Array.from({ length: 60 }, (_, i) => [100, 100 + i] as const));
    expect(stuck[stuck.length - 1]!.elapsedMs).toBeGreaterThanOrEqual(CONTACT_WARM.maxMs);
    expect(contactWarmSettled(311, stuck)).toBe(true);
    expect(contactWarmSettled(311, [])).toBe(false);
  });
});

describe("Diamond field warmup", () => {
  it("stages every skinned fielder and coach and moves the ball through the ribbon threshold", () => {
    const fielders = ["f-c", "f-1b", "f-2b", "f-ss", "f-3b", "f-lf", "f-cf", "f-rf"];
    const players = [...fielders, "pitcher", "batter", "coach1b", "coach3b"];
    const equipment = ["runner-0", "runner-1", "runner-2", "runner-0-cap", "runner-1-cap", "runner-2-cap",
      "pitcher-cap", "glove-pitcher", "glove-f-cf", "catcherMitt"];
    const helpers = ["ball", "pci", "aim", "zoneFrame"];
    const handles = Object.fromEntries([...players, ...equipment, ...helpers].map((id) => [id, { setPosition: vi.fn(), setVisible: vi.fn() }]));
    const target = [0, 2, -18] as const;
    stageDiamondField(handles, fielders, target, 0);
    stageDiamondField(handles, fielders, target, 1);
    for (const id of players) {
      const [x, y, z] = handles[id]!.setPosition.mock.calls[0]!;
      expect(Math.hypot(x, y - 2, z + 18)).toBeLessThan(2);
      expect(handles[id]!.setVisible).not.toHaveBeenCalled();
    }
    for (const id of equipment) {
      const [x, y, z] = handles[id]!.setPosition.mock.calls[0]!;
      expect(Math.hypot(x, y - 2, z + 18)).toBeLessThan(2.2);
      expect(handles[id]!.setVisible).not.toHaveBeenCalled();
    }
    for (const id of helpers) expect(handles[id]!.setVisible).toHaveBeenCalledWith(true);
    const positions = handles.ball!.setPosition.mock.calls;
    const distance = Math.abs(positions[0]![0] - positions[1]![0]);
    expect(distance / 0.05).toBeGreaterThan(34);
    expect(distance).toBeLessThan(6);
  });
});
