import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.describe("character motion and stylized cuts", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const id of ["B06", "B08"] as const) {
    test(`${id} stays visible across the clip change and camera cut`, async ({ page }) => {
      test.setTimeout(240_000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/character-surface.html", route => route.fulfill({
        contentType: "text/html", body: "<!doctype html><canvas></canvas>"
      }));
      await page.goto(`${server.origin}/character-surface.html`);
      const result = await page.evaluate(async fixtureId => {
        const root = "/packages/engine/src/public/index.ts";
        const path = `/tools/bench-vs-threejs/visual/fixtures/${fixtureId}/fixture.mjs`;
        const [aura, fixture] = await Promise.all([import(root), import(path)]);
        const canvas = document.querySelector("canvas")!;
        const width = 640, height = 360;
        const handle = await fixture.loadAura({ aura, canvas, width, height, loop: "reset", backend: "webgl2" });
        try {
          const gl = canvas.getContext("webgl2")!;
          function capture() {
            const rgba = new Uint8Array(width * height * 4);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
            return rgba;
          }
          function difference(a: Uint8Array, b: Uint8Array, x0 = 0, x1 = width) {
            let changed = 0;
            for (let y = 0; y < height; y++) for (let x = x0; x < x1; x++) {
              const p = (y * width + x) * 4;
              if (Math.max(...[0, 1, 2].map(c => Math.abs(a[p + c]! - b[p + c]!))) > 8) changed++;
            }
            return changed;
          }
          const frames = new Map<number, Uint8Array>();
          for (let i = 0; i <= 120; i++) {
            handle.frame(i);
            if ([30, 58, 59, 60, 61, 119, 120].includes(i)) {
              const diagnostics = handle.diagnostics();
              const pending = diagnostics.renderer?.pendingProgramDraws;
              if (diagnostics.errors.length || !diagnostics.drawCalls || pending?.count || pending?.presentationHeld) {
                throw new Error(`${fixtureId} incomplete frame ${i} ` + JSON.stringify({
                  errors: diagnostics.errors, draws: diagnostics.drawCalls, pending
                }));
              }
              frames.set(i, capture());
            }
          }
          const at = (i: number) => frames.get(i)!;
          const left = (i: number) => difference(at(i - 1), at(i), 36, 278);
          const hud = (i: number, x: number, y: number) => {
            const p = ((height - 1 - y) * width + x) * 4;
            return Array.from(at(i).slice(p, p + 3));
          };
          // The stylized fixture is stateless. Replaying frame 120 after frame
          // zero gives a different previous view for the same camera cut.
          let stale = 0;
          if (fixtureId === "B08") {
            handle.frame(0);
            handle.frame(120);
            stale = difference(at(120), capture());
          }
          return {
            motion: difference(at(30), at(59)), cut: difference(at(119), at(120)), stale,
            transition: left(60), neighbors: Math.max(left(59), left(61)),
            hudBefore: [hud(119, 72, 28), hud(119, 36, 44)],
            hudAfter: [hud(120, 72, 28), hud(120, 36, 44)], glError: gl.getError()
          };
        } finally { handle.dispose(); }
      }, id);
      expect(errors).toEqual([]);
      expect(result.glError).toBe(0);
      expect(result.motion, JSON.stringify(result)).toBeGreaterThan(200);
      expect(result.cut).toBeGreaterThan(200);
      if (id === "B06") {
        // A single-frame silhouette jump is a regression even if both clips play.
        expect(result.transition).toBeLessThan(4 * result.neighbors + 50);
      } else {
        expect(result.hudAfter).toEqual(result.hudBefore);
        expect(result.hudAfter[0]).not.toEqual(result.hudAfter[1]);
        expect(result.stale).toBe(0);
      }
    });
  }
});

test("mirrored hair cards remain cut out behind glass after an orbit and teleport", async ({ page }) => {
  test.setTimeout(180_000);
  const server = await startExampleDevServer();
  try {
    await page.route("**/hair-orbit.html", route => route.fulfill({
      contentType: "text/html", body: "<!doctype html><canvas width='384' height='192'></canvas>"
    }));
    await page.goto(`${server.origin}/hair-orbit.html`);
    const result = await page.evaluate(async () => {
      const url = "/packages/engine/src/public/index.ts";
      const A = await import(url);
      const canvas = document.querySelector("canvas")!;
      const data = new Uint8Array(64 * 64 * 4);
      for (let i = 0; i < 4096; i++) data.set([255, 255, 255, i % 64 < 32 ? 255 : 0], 4 * i);
      const mask = A.texture.data({ width: 64, height: 64, data, colorSpace: "srgb" });
      const view = { position: [0, 0, 3], target: [0, 0, 0], fov: 38 };
      const world = A.scene().background("#060709").camera(A.camera.perspective(view))
        .add(A.lights.directional({ intensity: 4 }).position(0, 2, 4));
      for (const side of [-1, 1]) {
        world.add(A.primitives.plane({ size: [1.4, 1.6], material: A.material.hairCards({
          color: "#db6e32", texture: mask, anisotropyRotation: Math.PI / 2,
          texTransforms: { baseColor: side > 0 ? { offset: [1, 0], scale: [-1, 1] } : {} }
        }) }).rotate(Math.PI / 2, 0, 0).position(side * 0.85, 0, 0));
      }
      world.add(A.primitives.box({ size: [3.3, 1.85, 0.03], position: [0, 0, 0.2],
        material: A.material.glass({ thickness: 0.03, opacity: 0.18 }) }));
      const app = A.createAuraApp(canvas, { scene: world, autoStart: false, resize: false, effects: false,
        pixelRatio: 1, renderer: { backend: "webgl2", allowFallback: false } });
      try {
        await app.ready();
        const gl = canvas.getContext("webgl2")!;
        function profile() {
          app.step(1 / 60);
          const row = new Uint8Array(384 * 4);
          gl.readPixels(0, 96, 384, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
          return [80, 145, 239, 304].map(x => row[4 * x]! - row[4 * x + 2]!);
        }
        const front = profile();
        app.camera.setPose({ ...view, position: [0.42, 0, 3] });
        const orbit = profile();
        app.camera.setPose(view, { cut: true });
        return { front, orbit, returned: profile(), error: gl.getError() };
      } finally { app.dispose(); mask.dispose(); }
    });
    expect(result.error).toBe(0);
    for (const row of [result.front, result.orbit]) {
      expect(Math.abs(row[0]! - row[1]!)).toBeGreaterThan(10);
      expect(Math.sign(row[0]! - row[1]!)).toBe(Math.sign(row[3]! - row[2]!));
    }
    expect(result.returned).toEqual(result.front);
  } finally { await server.close(); }
});
