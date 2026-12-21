import { afterEach, describe, expect, it } from "vitest";
import { createAuraApp, primitives, scene } from "@aura3d/engine";
import { setWorldBuilderFlags, worldBuilderFlagOn, worldBuilderFlags } from "../../../../packages/engine/src/agent-api/world/flags";

/**
 * GU47 eint EG-1 (E-G handoff, optional): `createAuraApp` installs its resolved flags for the world builders, next to
 * `setQrAnimationFlags`, so builders called after the app exists (runtime `app.nodes.add(water.surface())`, scene
 * rebuilds) decide with the app's flags without `world.useAppFlags`.
 */
afterEach(() => setWorldBuilderFlags(null));

describe("GU47 eint EG-1: createAuraApp installs the world builder flags", () => {
  it("builders after the app see its qualityRebuild flags", () => {
    // A3D_QR_WORLD is default-on (2026-12-21), so the declared flags turn it off to be observable.
    expect(worldBuilderFlagOn("A3D_QR_WORLD")).toBe(true);
    const app = createAuraApp(null, { qualityRebuild: { flags: ["-world"] }, scene: scene().add(primitives.box()) });
    try {
      expect(worldBuilderFlagOn("A3D_QR_WORLD")).toBe(false);
      expect(worldBuilderFlags().on("A3D_QR_WORLD")).toBe(false);
    } finally {
      app.dispose();
    }
  });

  // The public createAuraApp returns a facade that boots the core app asynchronously; builders see the
  // app's declared flags both before the boot (pending declaration) and after it (the core app's).
  it("builders see the declared flags before and after the facade boots", async () => {
    const app = createAuraApp(null, { qualityRebuild: { flags: ["-world"] }, scene: scene().add(primitives.box()) });
    try {
      expect(worldBuilderFlags(app).on("A3D_QR_WORLD")).toBe(false);
      await app.ready();
      expect(worldBuilderFlagOn("A3D_QR_WORLD")).toBe(false);
      expect(worldBuilderFlags(app).on("A3D_QR_WORLD")).toBe(false);
    } finally {
      app.dispose();
    }
    expect(worldBuilderFlagOn("A3D_QR_WORLD")).toBe(true);
  });

  it("an app without declared flags leaves the builder on the defaults", () => {
    const app = createAuraApp(null, { scene: scene().add(primitives.box()) });
    try {
      expect(worldBuilderFlagOn("A3D_QR_WORLD")).toBe(true);
    } finally {
      app.dispose();
    }
  });
});
