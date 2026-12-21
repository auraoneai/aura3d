// The public createAuraApp returns a facade that boots the core app asynchronously (WP04 lean bundle).
// Optional lanes used to load only from the renderer mount, so a headless app (`createAuraApp(null)`) or
// an app whose only effects are runtime `app.effects.*` calls kept the StubAppEffects surface: bursts
// silently created nothing. The boot now loads the lanes the scene needs, plus the effects lane when the
// caller touched `app.effects` before the boot finished, before it creates the core app.
// Order matters: the first case runs before any lane or the core module is cached in this file.

import { describe, expect, it } from "vitest";
// The published root entry (lean): unlike packages/engine/src/index.ts it does not import every lane.
import { createAuraApp, scene } from "../../../packages/engine/src/public/index";
import { prd07SystemFor } from "../../../packages/engine/src/agent-api/vfx/effects-api";
import { StubAppEffects } from "../../../packages/engine/src/contracts/effects";

describe("deferred public app loads the optional lanes it needs", () => {
  it("runtime app.effects calls queued before the boot replay on the pooled API (no effect node in the scene)", async () => {
    const app = createAuraApp(null, { autoStart: false, scene: scene() });
    app.effects!.burst("spark", [0, 1, 0], { count: 16 });
    await app.ready();
    const system = prd07SystemFor(app);
    expect(system).not.toBeNull();
    expect(app.effects).not.toBeInstanceOf(StubAppEffects);
    app.step(1 / 60);
    expect(system!.liveCount()).toBeGreaterThan(0);
    app.dispose();
  });

  it("prd07SystemFor resolves the booted facade to its core app", async () => {
    const app = createAuraApp(null, { autoStart: false, scene: scene(), qualityRebuild: { flags: ["vfx"] } });
    await app.ready();
    expect(prd07SystemFor(app)).not.toBeNull();
    app.dispose();
  });
});
