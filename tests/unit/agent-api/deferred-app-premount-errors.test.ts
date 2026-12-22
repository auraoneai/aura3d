import { describe, expect, it, vi } from "vitest";
import { createAuraApp } from "../../../packages/engine/src/agent-api/app/createAuraApp";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import type { AuraApp } from "../../../packages/engine/src/agent-api/nodes/types";
import { deferredRealApp } from "../_support/fullAppRuntime";

// In its own file: the first app of a file finds the runtime unloaded, a second one would be a core app.
const realAppOf = (app: AuraApp): AuraApp | undefined => deferredRealApp(app) as AuraApp | undefined;

describe("premount failures and handles of the createAuraApp facade", () => {
  it("withholds a premount failure that may carry a secret until the sanitizer has loaded, and forwards detached methods", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = createAuraApp(null, { scene: scene().add(primitives.box({ name: "box" }).runtime({ id: "box" })), autoStart: false });
    try {
      expect(realAppOf(app)).toBeUndefined();
      app.onFrame(() => { throw new Error("fetch https://cdn.test/a.glb?token=hunter2 failed"); });
      app.onFrame(() => { throw new Error("plain failure"); });
      app.advance(1 / 60);
      expect(app.diagnostics().errors).toEqual(["onFrame callback threw: details withheld until the runtime has loaded", "onFrame callback threw: plain failure"]);
      const { setPosition, attachEffect, detachEffect } = app.nodes.require("box") as unknown as Record<string, (...args: unknown[]) => unknown>;
      attachEffect!({ id: "spark", kind: "spark" });
      detachEffect!("spark");
      await app.ready();
      const errors = app.diagnostics().errors.join("\n");
      expect(errors).toContain("https://cdn.test/a.glb");
      expect(errors).not.toContain("withheld");
      expect(errors + JSON.stringify(logged.mock.calls)).not.toContain("hunter2");
      // Methods read before the mount act on the mounted node; the detached effect never reached it.
      setPosition!(1, 2, 3);
      expect(realAppOf(app)!.nodes.require("box").position).toEqual([1, 2, 3]);
      expect(realAppOf(app)!.nodes.require("box").effects()).toEqual([]);
    } finally {
      app.dispose();
      logged.mockRestore();
    }
  }, 60_000);
});
