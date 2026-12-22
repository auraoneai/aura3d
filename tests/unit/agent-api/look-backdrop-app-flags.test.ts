// The look backdrop follows the app's resolved A3D_QR_LOOKS flag set, not only the URL/env value scene().toJSON() saw.

import { describe, expect, it } from "vitest";
import { createAuraApp, looks, primitives, scene } from "../../../packages/engine/src/agent-api/index";
import { applyLookBackground } from "../../../packages/engine/src/agent-api/nodes/sceneQueries";

const lookScene = () => scene().add(primitives.box()).add(looks.preset("night-city", { background: "#123456" }));

describe("look backdrop reads the app's flags", () => {
  it("the snapshot records the look and base colours", () => {
    const snap = lookScene().toJSON();
    expect(snap.lookBackground?.look).toBe("#123456");
    expect(snap.background).toBe("#123456"); // default-on flag, no app
    expect(applyLookBackground(snap, false).background).toBe(snap.lookBackground!.base);
    expect(applyLookBackground(snap, true)).toBe(snap);
    // An explicit background wins and records no choice.
    const explicit = lookScene().background("#ff0000").toJSON();
    expect(explicit.lookBackground).toBeUndefined();
    expect(explicit.background).toBe("#ff0000");
    expect(scene().add(primitives.box()).toJSON().lookBackground).toBeUndefined();
  });

  it("createAuraApp({ qualityRebuild: ['-looks'] }) drops the backdrop; default keeps it; setScene follows", async () => {
    const off = createAuraApp(null, { autoStart: false, scene: lookScene(), qualityRebuild: { flags: ["-looks"] } });
    await off.ready();
    const base = lookScene().toJSON().lookBackground!.base;
    expect(off.scene.background).toBe(base);
    off.setScene(lookScene());
    expect(off.scene.background).toBe(base);
    off.dispose();

    const on = createAuraApp(null, { autoStart: false, scene: lookScene() });
    await on.ready();
    expect(on.scene.background).toBe("#123456");
    on.dispose();
  }, 60000);
});
