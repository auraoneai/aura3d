import { PhysicsWorld } from "@aura3d/physics";
import { expect, it, vi } from "vitest";
import { createAuraAppWithPhysicsWorldAccess } from "../../../packages/engine/src/agent-api/app/createAuraAppCore.js";
import { primitives, scene } from "../../../packages/engine/src/agent-api/index.js";
import { ensurePhysics } from "../../../packages/engine/src/public/browser-physics.js";
import { legacyPhysicsWorldAccess } from "../../../packages/engine/src/public/browser-physics-access.js";

// Model the packed browser condition selected by the dist rewrite.
vi.mock("../../../packages/engine/src/public/legacy-physics-access.js", () =>
  import("../../../packages/engine/src/public/browser-physics-access.js")
);

it("ensures the browser root can create eager bodies after the physics subpath initializes", async () => {
  const options = {
    physics: { load: "eager" as const },
    scene: scene().add(primitives.box({ name: "crate" }).physics({ type: "dynamic", shape: "box", mass: 1 }))
  };
  expect(() => legacyPhysicsWorldAccess.requireReady()).toThrow(/preloadPhysics/);
  expect(await ensurePhysics()).not.toBeNull();
  expect(legacyPhysicsWorldAccess.requireReady()).toBe(PhysicsWorld);

  const app = createAuraAppWithPhysicsWorldAccess(legacyPhysicsWorldAccess, undefined, options);
  try {
    const crate = app.physics.bodies.require("crate");
    crate.applyImpulse([4, 0, 0]);
    expect(crate.velocity()[0]).toBeCloseTo(4, 5);
  } finally {
    await app.disposeAsync();
  }
});
