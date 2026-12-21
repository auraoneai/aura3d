// Soft particles (`softDepth` batches) fade against the opaque-depth copy. Under `-core` with no post chain the frame
// drew straight to the canvas, no copy was published, and the particle pass fell back to hard particles. The renderer
// now reads the vfx feed's `softDepthRequested()` before choosing the route and gives such frames the same single-sample
// linear forward target the `sceneDepth` custom-material readers get, so the particle draw samples the snapshot.
import "@aura3d/engine";
import { describe, expect, it } from "vitest";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { MockRenderDevice, type DrawCommand } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { registerPrd07RenderingLane } from "../../../packages/rendering/src/lane-exports/prd07";
import type { ParticleRenderHook } from "../../../packages/rendering/src/contracts/particles";
import { createAuraApp, effects, scene } from "../../../packages/engine/src";
import { prd07SystemFor } from "../../../packages/engine/src/agent-api/vfx/effects-api";
import "../../../packages/rendering/src/lanes/prd01";

registerPrd07RenderingLane();

const atlas = new Texture({ label: "dot", width: 1, height: 1, format: "rgba8", data: new Uint8Array([255, 255, 255, 255]) });

function vfxFeed(softDepth: boolean) {
  const data = new Float32Array(64 * 16);
  for (let i = 0; i < 64; i += 1) data.set([0, 0, -0.5, 0.2, 1, 1, 1, 1], i * 16);
  return {
    feed(hook: ParticleRenderHook) {
      const handle = hook.upsertBatch({ key: "soft", capacity: 64, source: "cpu", atlas, blend: "alpha", shading: "unlit", softDepth, stretch: false, frameBlend: false });
      hook.writeInstances(handle, data, 64);
    },
    softDepthRequested: () => softDepth
  };
}

async function renderFrame(qr: readonly string[], softDepth: boolean) {
  const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16, qrFlags: resolveQrFlags({ options: [...qr] }) });
  const device = renderer.device as MockRenderDevice;
  let presented = 0;
  const present = device.presentRenderTarget.bind(device);
  device.presentRenderTarget = (target) => { presented += 1; present(target); };
  const opaque = createCustomShaderMaterial({ glsl: { fragment: "out vec4 c; void main(){ c = vec4(0.2, 0.3, 0.4, 1.0); }" } }, `soft-route-opaque-${qr.join("")}-${softDepth}`);
  try {
    renderer.render({ source: { cameraPolicy: "identity", renderItems: [{ geometry: Geometry.cube(1), material: opaque, label: "opaque" }], vfx: vfxFeed(softDepth) } as never, frameId: 1 });
    const labels = device.drawCommands.map((command) => command.label ?? "");
    const particle = device.drawCommands.find((command) => command.label?.startsWith("prd07.particles.")) as DrawCommand | undefined;
    return { labels, particle, presented };
  } finally {
    opaque.dispose();
    renderer.dispose();
  }
}

describe("soft particles get the scene depth on every route", () => {
  for (const qr of [["-core"], ["-core", "-post"], []]) {
    it(`binds the opaque-depth snapshot to a soft particle batch (${qr.join(",") || "default flags"})`, async () => {
      const { labels, particle, presented } = await renderFrame(qr, true);
      const copyIndex = labels.findIndex((label) => label.includes("scene-depth-copy"));
      expect(copyIndex, labels.join(" | ")).toBeGreaterThanOrEqual(0);
      expect(particle, labels.join(" | ")).toBeDefined();
      expect(labels.indexOf(particle!.label!)).toBeGreaterThan(copyIndex);
      const depth = particle!.uniforms?.get("u_sceneDepth") as TextureBinding | undefined;
      expect(depth?.texture?.format).toBe("depth24");
      if (qr.includes("-core")) expect(presented).toBeGreaterThan(0);
    });
  }

  it("-core hard particles keep the direct canvas route (regression)", async () => {
    const { labels, particle, presented } = await renderFrame(["-core"], false);
    expect(labels.some((label) => label.includes("scene-depth-copy"))).toBe(false);
    expect(particle?.uniforms?.get("u_sceneDepth")).toBeUndefined();
    expect(presented).toBe(0);
  });

  it("the engine feed reports soft-depth emitters (rain volume yes, hard additive sparks no)", async () => {
    const app = createAuraApp(null, { autoStart: false, scene: scene().add(effects.rain({ intensity: 0.5 })), qualityRebuild: { flags: ["vfx"] } });
    await app.ready();
    expect(prd07SystemFor(app)!.softDepthRequested()).toBe(true);
    app.setScene(scene());
    app.step(1 / 60);
    expect(prd07SystemFor(app)!.softDepthRequested()).toBe(false);
    app.dispose();
  }, 60000);
});
