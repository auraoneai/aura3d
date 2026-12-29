import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import "../../../packages/engine/src/lanes/prd02.js";
import { camera, primitives, scene } from "../../../packages/engine/src";
import { createAuraCameraController } from "../../../packages/engine/src/agent-api/camera/extension.js";
import { dollyEye, FIGHT_LENS, fightCameraFrame, FIGHTER_FRAME_HEIGHT, fitDollyFactor, PORTRAIT_FIGHT_DOLLY, portraitFightBase, projectNdc } from "../../../apps/showcase-iron-crown/src/game/cinematics";
import { isFrameBusyError, leaseSafeWarmApp, RESTORE_CAMERA_MAX_ASPECT, swapVenue } from "../../../apps/showcase-iron-crown/src/game/venueSwap";
import { warmPrograms } from "../../../packages/game/src/session/warmPrograms";

/**
 * Real-GPU QA: black frames on Quick Bout / venue switch and PRD07_DEVICE_LEASE_BUSY during the switch. A simulated app:
 * setScene drops to zero draws until the warm settles the new venue; the screen shows the freeze-frame whenever the
 * canvas has zero draws, and a warm step that meets a busy device is skipped, not thrown.
 */
function fakeApp() {
  const log: string[] = [];
  let draws = 120, mounted = "old", frozen = false, looping = true, busyLeft = 2;
  const zeroDrawVisible: string[] = [];
  const present = (who: string) => { if (draws === 0 && !frozen) zeroDrawVisible.push(who); };
  const app = {
    screenshot: () => ({ dataUrl: `data:image/png;base64,${mounted}` }),
    pause: () => { looping = false; log.push("pause"); },
    resume: () => { looping = true; log.push("resume"); },
    loopTick: () => { if (looping) present("loop"); },
    step: () => {
      if (busyLeft > 0) { busyLeft -= 1; throw new Error("PRD07_DEVICE_LEASE_BUSY"); }
      draws = mounted === "new" ? Math.min(140, draws + 70) : draws;
      present("step");
    },
    precompile: async () => { log.push("precompile"); },
    diagnostics: () => ({ drawCalls: draws, renderer: { environment: { hdriStatus: "ready" }, runtime: { texturedMaterials: [] } } }),
    setScene: async () => { log.push("setScene"); draws = 0; mounted = "new"; app.loopTick(); }
  };
  return { app, log, zeroDrawVisible, freeze: { show: () => { frozen = true; log.push("freeze"); }, hide: () => { frozen = false; log.push("unfreeze"); app.loopTick(); } }, get draws() { return draws; } };
}

describe("Iron Crown venue swap: no black frames, no device-lease page error", () => {
  it("recognises busy-device errors only", () => {
    expect(isFrameBusyError(new Error("PRD07_DEVICE_LEASE_BUSY"))).toBe(true);
    expect(isFrameBusyError(new Error("Aura3D async frame is pending; await it before synchronous rendering."))).toBe(true);
    expect(isFrameBusyError(new Error("WEBGL_CONTEXT_LOST"))).toBe(false);
  });

  it("freezes the old venue, mounts and warms the new one under it, then reveals it; busy warm frames are skipped", async () => {
    const f = fakeApp();
    let busy = 0;
    const result = await swapVenue({
      capture: () => f.app.screenshot().dataUrl,
      showFreeze: () => f.freeze.show(),
      hideFreeze: () => f.freeze.hide(),
      pauseLoop: () => f.app.pause(),
      resumeLoop: () => f.app.resume(),
      setScene: () => f.app.setScene(),
      restoreCamera: () => f.log.push("camera"),
      warm: () => warmPrograms(leaseSafeWarmApp(f.app, () => busy++), { stableFrames: 2, maxFrames: 8 })
    });
    expect(result.froze).toBe(true);
    expect(busy).toBe(2);
    expect(f.zeroDrawVisible).toEqual([]);
    expect(f.draws).toBeGreaterThan(0);
    const i = (s: string) => f.log.indexOf(s);
    expect(i("freeze")).toBeLessThan(i("setScene"));
    expect(i("pause")).toBeGreaterThan(i("setScene"));
    expect(i("resume")).toBeLessThan(i("unfreeze"));
    expect(f.log.at(-1)).toBe("unfreeze");
  });

  it("other warm failures still surface, and the freeze and loop are always restored", async () => {
    const f = fakeApp();
    await expect(swapVenue({
      capture: () => "x", showFreeze: () => f.freeze.show(), hideFreeze: () => f.freeze.hide(),
      pauseLoop: () => f.app.pause(), resumeLoop: () => f.app.resume(), setScene: () => f.app.setScene(), restoreCamera: () => undefined,
      warm: () => warmPrograms(leaseSafeWarmApp({ step: () => { throw new Error("WEBGL_CONTEXT_LOST"); } }))
    })).rejects.toThrow("WEBGL_CONTEXT_LOST");
    expect(f.log.slice(-2)).toEqual(["resume", "unfreeze"]);
  });

  it("a failing capture swaps without a freeze instead of failing the bout", async () => {
    const f = fakeApp();
    const r = await swapVenue({
      capture: () => { throw new Error("lost"); }, showFreeze: () => f.freeze.show(), hideFreeze: () => f.freeze.hide(),
      pauseLoop: () => f.app.pause(), resumeLoop: () => f.app.resume(), setScene: () => f.app.setScene(), restoreCamera: () => undefined, warm: async () => {}
    });
    expect(r.froze).toBe(false);
  });
});

describe("Iron Crown keeps the fight camera through a venue swap", () => {
  type V3 = readonly [number, number, number];
  const HEIGHT = FIGHTER_FRAME_HEIGHT * 1.12;
  /** The fight lens of main.ts for two standing fighters. */
  const lens = (p1: V3, p2: V3, aspect: number) => {
    const framed = fightCameraFrame({ baseEye: [(p1[0] + p2[0]) / 2, 1.6, 5.6], baseTarget: [(p1[0] + p2[0]) / 2, 0.86, 0], p1, p2, aspect });
    if (aspect >= 1) return framed;
    const base = portraitFightBase(framed), subjects = [p1, p2].map((position) => ({ position, height: HEIGHT }));
    return { position: dollyEye(base.eye, base.target, fitDollyFactor(base.eye, base.target, framed.fov, aspect, subjects, PORTRAIT_FIGHT_DOLLY)), target: base.target, fov: framed.fov };
  };
  /** The engine's own camera controller on a bare app; `setScene` brings the arena's still camera, as arena.ts builds it. */
  const stage = () => {
    const arena = () => (scene().add(primitives.box({ name: "floor" })).camera(camera.perspective({ position: [0, 1.6, 5.6], target: [0, 0.86, 0], fov: FIGHT_LENS.fov })) as unknown as { toJSON(): unknown }).toJSON();
    const frames = new Set<(frame: { dt: number; time: number }) => void>();
    const app = { scene: arena(), setScene(next: unknown) { app.scene = next; }, onFrame(cb: (frame: { dt: number; time: number }) => void) { frames.add(cb); return () => frames.delete(cb); } };
    const controller = createAuraCameraController(app as never);
    let time = 0;
    return { controller, swap: () => app.setScene(arena()), step: () => { time += 1 / 60; for (const frame of [...frames]) frame({ dt: 1 / 60, time }); } };
  };

  it.each([["portrait", 390 / 844], ["16:9", 16 / 9]] as const)("%s: the fight rig is active after the swap and both fighters are in view", async (_name, aspect) => {
    const p1: V3 = [0.2, 0, 0], p2: V3 = [1.7, 0, 0], { controller, swap, step } = stage();
    const rig = { id: "iron-fight", continuous: true, update: () => ({ ...lens(p1, p2, aspect), up: [0, 1, 0] as V3, roll: 0, near: 0.1, far: 400 }) };
    controller.use(rig);
    step();
    await swapVenue({
      capture: () => undefined, showFreeze: () => undefined, hideFreeze: () => undefined, pauseLoop: () => undefined, resumeLoop: () => undefined,
      setScene: async () => { swap(); }, restoreCamera: () => controller.use(rig), warm: async () => undefined
    });
    step();
    expect(controller.rig.id).toBe("iron-fight");
    const { position, target, fov } = controller.presented();
    for (const [x] of [p1, p2]) for (const y of [0, HEIGHT]) {
      const at = projectNdc(position, target, fov, aspect, [x, y, 0])!;
      expect(Math.max(Math.abs(at[0]), Math.abs(at[1]))).toBeLessThan(1);
    }
  });

  it("main.ts puts back the very rig it started with, once, right after the new scene", () => {
    const main = readFileSync(new URL("../../../apps/showcase-iron-crown/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/app\.camera\?\.use\(fightRig\)/g)).toHaveLength(2);
    expect(main).toMatch(/^app\.camera\?\.use\(fightRig\);$/m);
    expect(main).toMatch(/restoreCamera: \(\) => \{ if \(!signal\.aborted && viewAspect\(\) < RESTORE_CAMERA_MAX_ASPECT\) app\.camera\?\.use\(fightRig\); \}/);
    expect(RESTORE_CAMERA_MAX_ASPECT).toBeGreaterThan(16 / 9);
  });
});
