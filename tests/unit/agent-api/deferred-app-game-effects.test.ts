// A `createGameEffects()` controller made right after the public createAuraApp (before its async boot) waits
// in the pending list. The boot now loads the effects lane for it, so the core app's effects extension adopts
// the controller and its sparks reach the pooled API instead of the primitive-node fallback.
// Own file: the lean entry must not have loaded the effects lane yet.

import { expect, it } from "vitest";
import { createAuraApp, scene } from "../../../packages/engine/src/public/index";
import { createGameEffects } from "../../../packages/engine/src/agent-api/vfx/gameEffects";
import { collectEffectsSection } from "../../../packages/engine/src/agent-api/vfx/diagnostics";

it("a game-effects controller created before the boot is adopted by the booted app", async () => {
  const app = createAuraApp(null, { autoStart: false, scene: scene() });
  const fx = createGameEffects();
  await app.ready();
  fx.hitSpark([0, 0, 0]);
  for (let i = 0; i < 5; i++) app.step(1 / 60);
  expect(collectEffectsSection(app).liveParticles).toBeGreaterThan(0);
  expect(fx.nodes()).toEqual([]);
  app.dispose();
});
