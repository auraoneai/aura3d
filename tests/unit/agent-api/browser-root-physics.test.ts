import * as physics from "@aura3d/physics";
import * as browser from "../../../packages/engine/src/public/browser-physics.js";
import { expect, it, vi } from "vitest";
import { createAuraAppWithPhysicsWorldAccess } from "../../../packages/engine/src/agent-api/app/createAuraAppCore.js";
import { primitives, scene } from "../../../packages/engine/src/agent-api/index.js";
import { legacyPhysicsWorldAccess } from "../../../packages/engine/src/public/browser-physics-access.js";

// Model the packed browser condition selected by the dist rewrite.
vi.mock("../../../packages/engine/src/public/legacy-physics-access.js", () =>
  import("../../../packages/engine/src/public/browser-physics-access.js")
);

it("exposes the complete legacy physics API under browser resolution", () => {
  expect(Object.keys(browser).sort()).toEqual(Object.keys(physics).sort());
  for (const name of Object.keys(physics) as (keyof typeof physics)[]) {
    if (name !== "ensurePhysics") expect(browser[name], name).toBe(physics[name]);
  }
});

it("ensures the browser root can create eager bodies after the physics subpath initializes", async () => {
  const options = {
    physics: { load: "eager" as const },
    scene: scene().add(primitives.box({ name: "crate" }).physics({ type: "dynamic", shape: "box", mass: 1 }))
  };
  expect(() => legacyPhysicsWorldAccess.requireReady()).toThrow(/preloadPhysics/);
  expect(await browser.ensurePhysics()).not.toBeNull();
  expect(legacyPhysicsWorldAccess.requireReady()).toBe(physics.PhysicsWorld);

  const app = createAuraAppWithPhysicsWorldAccess(legacyPhysicsWorldAccess, undefined, options);
  try {
    const crate = app.physics.bodies.require("crate");
    crate.applyImpulse([4, 0, 0]);
    expect(crate.velocity()[0]).toBeCloseTo(4, 5);
  } finally {
    await app.disposeAsync();
  }
});
