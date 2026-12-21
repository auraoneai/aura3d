import { expect, it } from "vitest";
import { createAuraApp, scene } from "../../../packages/engine/src";
import {
  fireMote, fireSplashes, moteFor, MOTE_EVERY, registerPaintPresets, splashesFor, stepPaintFrame
} from "../../../examples/splat-rush-port/vfx3d";

it("expires paint across repeated gate crossings and keeps zero-time redraws still", async () => {
  const app = createAuraApp(null, { scene: scene(), autoStart: false, qualityRebuild: { flags: ["vfx"] } });
  try {
    // The first createAuraApp of a page is the lazily booting facade: app.effects is a deferred stub (liveCount 0)
    // until the core mounts, so wait for it before counting live particles.
    await app.ready();
    const fx = app.effects!;
    registerPaintPresets(fx);
    let peak = 0;
    for (let step = 0; step < 60 * 20; step += 3) {
      if (step % MOTE_EVERY === 0) fireMote(fx, moteFor(step, false));
      if (step % 60 === 0) fireSplashes(fx, splashesFor([{ sound: "match" }], [0, 1, 0], 0, step, false));
      if (step === 0) {
        const first = fx.liveCount;
        expect(first).toBeGreaterThan(0);
        for (let i = 0; i < 20; i++) stepPaintFrame(app, 0);
        expect(fx.liveCount).toBe(first);
      }
      peak = Math.max(peak, fx.liveCount);
      stepPaintFrame(app, 3 / 60);
    }
    // Eight overlapping 6-mote puffs plus the paint from the current gate fit in a 128-particle batch.
    expect(peak).toBeLessThanOrEqual(128);
    for (let i = 0; i < 80; i++) stepPaintFrame(app, 0.05);
    expect(fx.liveCount).toBe(0);
  } finally {
    app.dispose();
  }
});
