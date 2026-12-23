import { describe, expect, it } from "vitest";
import { createAuraApp } from "../../../packages/engine/src/agent-api/app/createAuraApp";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import type { AuraApp } from "../../../packages/engine/src/agent-api/nodes/types";

// The first non-minimal createAuraApp of a page returns a facade that mounts the core app once the full runtime
// loads. Its public surface must answer like a core app's before the mount and be the core app's after it. Every
// facade here is created while this file's module cache is still cold.
const realAppOf = (app: AuraApp): AuraApp | undefined => Reflect.get(app, Symbol.for("a3d.deferredRealApp"))();

describe("lazily mounted createAuraApp facade surface", () => {
  it("answers app.loading, app.nodes and core-only members before the mount and hands over to the core app", async () => {
    const log: string[] = [];
    const app = createAuraApp(null, {
      scene: scene().add(primitives.box({ name: "box" }).runtime({ id: "box" })),
      autoStart: false,
      loading: { baseUrl: "https://cdn.example.com", urlModifier: (url) => `${url}?v=3`, onStart: (url) => log.push(`start ${url}`) }
    });
    const invalid = () => createAuraApp(null, { scene: scene(), loading: { baseUrl: 3 as unknown as string } });
    try {
      expect(realAppOf(app)).toBeUndefined();
      // Invalid loading options throw at creation, as on the core app.
      expect(invalid).toThrow(/LOADING_OPTION_INVALID/);

      const loading = app.loading!;
      expect(loading.resolveUrl("robot.glb")).toBe("https://cdn.example.com/robot.glb?v=3");
      const stop = loading.addHandler(/\.ktx2\?v=3$/, (url) => `${url}&ktx`);
      expect(loading.resolveUrl("t.ktx2")).toBe("https://cdn.example.com/t.ktx2?v=3&ktx");
      stop();
      void loading.track("/extra.bin", Promise.resolve());
      expect(log).toEqual(["start /extra.bin"]);
      expect(loading.itemsTotal).toBe(1);

      const nodes = app.nodes;
      expect(nodes.ids()).toEqual(["box"]);
      const versionBefore = nodes.version ?? -1;
      const added = nodes.add!(primitives.sphere({ name: "ball" }).runtime({ id: "ball" }));
      expect(nodes.version).toBe(versionBefore + 1);
      expect(nodes.remove!(added)).toBe(true);
      expect(nodes.version).toBe(versionBefore + 2);
      expect(nodes.has("ball")).toBe(false);

      expect(app.compileEvidence?.()).toEqual({});
      // A shake on the first frames (`game.juice`) reads the camera layers before there are any.
      app.camera!.shake.add(0.4);
      expect(app.camera!.evidence()).toMatchObject({ kind: "aura-camera-presented", layers: [], pose: { fov: 50 } });
      expect(() => app.getFrameCapture?.({})).toThrow(/No idle renderer/);
      expect(typeof app.inspectFrame).toBe("function");

      await app.ready();
      const core = realAppOf(app)!;
      expect(core).toBeDefined();
      // The core app adopted the facade's manager, and the registry is the core's own.
      expect(app.loading).toBe(loading);
      expect(core.loading).toBe(loading);
      expect(loading.itemsLoaded).toBe(1);
      expect(app.nodes).toBe(core.nodes);
      expect(typeof (app.nodes as unknown as { dispose?: unknown }).dispose).toBe("function");
      expect(app.nodes.ids()).toEqual(["box"]);

      // A frame token is matched by identity (`getFrameCapture(frame)`), so the facade hands over the caller's object.
      const frame = Object.freeze({ index: 0 }), seen: unknown[] = [], request = core.requestFrameCapture;
      core.requestFrameCapture = (token) => { seen.push(token); };
      app.requestFrameCapture!(frame, new Map([["box", 1]]));
      core.requestFrameCapture = request;
      expect(seen[0]).toBe(frame);
    } finally {
      app.dispose();
    }
    // After disposal the manager delivers nothing.
    void app.loading!.track("/after-dispose.bin", Promise.resolve());
    expect(log).toEqual(["start /extra.bin"]);
  }, 60_000); // loads and transforms the whole runtime from a cold module cache
});
