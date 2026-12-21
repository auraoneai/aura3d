import { beforeAll, expect, it } from "vitest";
import { hoopsBurstOptions, JUICE_FX, registerHoopsFx } from "../../../apps/showcase-aura-hoops-3d/src/fxPack";
import { createAuraApp, scene } from "../../../packages/engine/src";
import { prd07SystemFor } from "../../../packages/engine/src/agent-api/vfx/effects-api";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { ParticleBatchPass } from "../../../packages/rendering/src/vfx/ParticleBatchPass";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";

// The first createAuraApp of a page is a deferred facade (6.1.3) with no PRD07 system until it mounts; load the full
// runtime first so the apps below are core apps whose VFX systems exist synchronously.
beforeAll(async () => {
  const warm = createAuraApp(null, { scene: scene(), autoStart: false });
  await warm.ready();
  warm.dispose();
}, 60_000);

it("releases Hoops court dust buffers after each steal, brick and juke", () => {
  const app = createAuraApp(null, { autoStart: false, scene: scene(), qualityRebuild: { flags: ["vfx"] } });
  const device = new MockRenderDevice();
  const pass = new ParticleBatchPass(device);
  const ctx = {
    device, camera: null, blackboard: new Map(),
    sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 1000, orthographic: false } }
  } as unknown as FrameContributorContext;
  const system = prd07SystemFor(app)!;
  function frame() {
    app.step(1 / 60);
    system.feed(pass);
    device.beginFrame(320, 200);
    for (const item of pass.transparentItems(ctx)) item.draw(ctx);
    device.endFrame();
  }
  try {
    registerHoopsFx(app.effects, { reducedFlash: false });
    for (const event of ["steal", "brick", "juke", "steal", "brick", "juke"]) {
      const kind = JUICE_FX[event]!;
      app.effects!.burst(kind, [0, 0.04, 0], hoopsBurstOptions(kind, { reducedMotion: false }));
      frame();
      expect(app.effects!.liveCount).toBeGreaterThan(0);
      expect(device.getDiagnostics()).toMatchObject({ buffers: 5, bufferBytes: 12_332 });
      for (let i = 0; i < 72; i++) frame();
      expect(app.effects!.liveCount).toBe(0);
      expect(system.emitterIds()).toHaveLength(0);
      expect(device.getDiagnostics()).toMatchObject({ buffers: 0, bufferBytes: 0 });
    }
  } finally {
    app.dispose();
    pass.dispose();
  }
});
