import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Drives OrbitControls and MapControls through the real DOM path: Playwright mouse and keyboard
 * input on a canvas, the controls' own pointer / wheel / key listeners, a scene PerspectiveCamera
 * and a WebGL2 render. Asserts the camera pose and the rendered pixels.
 */
test.describe("parity: orbit controls on a real canvas", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("mouse drag, wheel, right-drag pan and arrow keys move the camera and change the picture", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 });
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });

    await page.evaluate(async (origin) => {
      const { Geometry, Renderer, UnlitMaterial } = await import(`${origin}/packages/rendering/src/index.ts`);
      const { PerspectiveCamera } = await import(`${origin}/packages/scene/src/index.ts`);
      const { OrbitControls, MapControls, createSceneCameraControlAdapter } = await import(`${origin}/packages/controls/src/index.ts`);

      document.body.style.margin = "0";
      const canvas = document.createElement("canvas");
      canvas.id = "orbit-canvas";
      canvas.style.cssText = "display:block;position:absolute;left:0;top:0;width:400px;height:300px";
      document.body.append(canvas);

      const renderer = await Renderer.create({
        backend: "webgl2", canvas, width: 400, height: 300, clearColor: [0.02, 0.02, 0.03, 1], preserveDrawingBuffer: true
      });
      const geometry = Geometry.cube(1);
      const flat = { depthTest: true, depthWrite: true, cullMode: "none" };
      const red = new UnlitMaterial({ color: [0.9, 0.1, 0.1, 1], renderState: flat });
      const green = new UnlitMaterial({ color: [0.1, 0.8, 0.2, 1], renderState: flat });
      const translate = (x: number, y: number, z: number): readonly number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
      // A red cube at the orbit target and a green cube 3 units to its right.
      const items = [
        { geometry, material: red, modelMatrix: translate(0, 0, 0), label: "centre" },
        { geometry, material: green, modelMatrix: translate(3, 0, 0), label: "side" }
      ];

      const camera = new PerspectiveCamera({ aspect: 400 / 300, fovYRadians: Math.PI / 3, near: 0.1, far: 100 });
      camera.transform.setPosition(0, 0, 8);
      camera.updateCameraMatrices();

      let controls: any;
      const events: string[] = [];
      const bind = (kind: "orbit" | "map"): void => {
        controls?.dispose();
        camera.transform.setPosition(0, 0, 8);
        camera.updateCameraMatrices();
        const Control = kind === "map" ? MapControls : OrbitControls;
        controls = new Control(createSceneCameraControlAdapter(camera), { element: canvas, maxPolar: Math.PI - 0.01 });
        events.length = 0;
        for (const type of ["start", "change", "end"]) controls.addEventListener(type, () => events.push(type));
      };

      const frame = () => {
        camera.updateCameraMatrices();
        const diagnostics = renderer.render(items, camera);
        const pixels: Uint8Array = renderer.device.readPixels(0, 0, 400, 300);
        let redCount = 0, greenCount = 0, redX = 0, greenX = 0, checksum = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
          checksum = (checksum * 31 + r * 3 + g * 5 + b * 7) >>> 0;
          const x = (i / 4) % 400;
          if (r > 150 && g < 90) { redCount++; redX += x; }
          else if (g > 150 && r < 90) { greenCount++; greenX += x; }
        }
        return {
          position: [...camera.transform.position],
          target: [controls.target.x, controls.target.y, controls.target.z],
          azimuth: controls.getAzimuthalAngle(),
          polar: controls.getPolarAngle(),
          distance: controls.getDistance(),
          drawCalls: diagnostics.drawCalls,
          redCount, greenCount,
          redX: redCount ? redX / redCount : -1,
          greenX: greenCount ? greenX / greenCount : -1,
          checksum,
          events: [...events],
          cursor: canvas.style.cursor,
          touchAction: canvas.style.touchAction
        };
      };

      (window as any).__orbit = { bind, frame, controls: () => controls };
      bind("orbit");
    }, server.origin);

    const frame = () => page.evaluate(() => (window as any).__orbit.frame());
    const initial = await frame();
    // Both cubes are on screen, red at the centre column, green to its right. A 1-unit cube whose
    // front face is 7.5 units from a 60 degree camera covers about 34.6 x 34.6 = 1200 of 300 rows.
    expect(initial.redCount).toBeGreaterThan(1000);
    expect(initial.redCount).toBeLessThan(1400);
    expect(initial.greenCount).toBeGreaterThan(1000);
    expect(initial.drawCalls).toBe(2);
    expect(initial.redX).toBeGreaterThan(190);
    expect(initial.redX).toBeLessThan(210);
    expect(initial.greenX).toBeGreaterThan(initial.redX + 60);
    expect(initial.touchAction).toBe("none");
    expect(initial.distance).toBeCloseTo(8, 6);

    // 1. Hover does nothing.
    await page.mouse.move(120, 150);
    await page.mouse.move(180, 160);
    const hovered = await frame();
    expect(hovered.position).toEqual(initial.position);
    expect(hovered.checksum).toBe(initial.checksum);
    expect(hovered.events).toEqual([]);

    // 2. Left drag 100 px to the right orbits by 100 * 0.005 rad and keeps the distance.
    await page.mouse.move(200, 150);
    await page.mouse.down();
    await page.mouse.move(250, 150, { steps: 5 });
    await page.mouse.move(300, 150, { steps: 5 });
    await page.mouse.up();
    const rotated = await frame();
    expect(rotated.azimuth).toBeCloseTo(-0.5, 6);
    expect(rotated.distance).toBeCloseTo(8, 6);
    expect(rotated.position[0]).toBeCloseTo(8 * Math.sin(-0.5), 5);
    expect(rotated.position[2]).toBeCloseTo(8 * Math.cos(-0.5), 5);
    expect(rotated.checksum).not.toBe(initial.checksum);
    // The orbit target stays at the centre of the picture; the side cube moves across it.
    expect(rotated.redX).toBeGreaterThan(190);
    expect(rotated.redX).toBeLessThan(210);
    expect(Math.abs(rotated.greenX - initial.greenX)).toBeGreaterThan(5);
    expect(rotated.events[0]).toBe("start");
    expect(rotated.events.at(-1)).toBe("end");
    expect(rotated.events.filter((type: string) => type === "change").length).toBeGreaterThanOrEqual(2);

    // 3. Wheel in: the camera comes closer and the red cube covers more pixels.
    await page.mouse.move(200, 150);
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => (await frame()).distance).toBeLessThan(7.5);
    const zoomed = await frame();
    expect(zoomed.distance).toBeCloseTo(8 * Math.pow(0.95, 3), 5);
    expect(zoomed.azimuth).toBeCloseTo(-0.5, 6);
    expect(zoomed.redCount).toBeGreaterThan(rotated.redCount * 1.1);

    // 4. Right drag pans the target; the centre cube leaves the middle of the picture.
    await page.mouse.move(200, 150);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(260, 150, { steps: 6 });
    await page.mouse.up({ button: "right" });
    const panned = await frame();
    expect(panned.target[0]).toBeCloseTo(-60 * zoomed.distance * 0.002, 5);
    expect(panned.azimuth).toBeCloseTo(-0.5, 6);
    expect(panned.redX).toBeGreaterThan(zoomed.redX + 10);

    // 5. Arrow keys through listenToKeyEvents(window): one press pans by keyPanSpeed pixels.
    await page.evaluate(() => (window as any).__orbit.controls().listenToKeyEvents(window));
    await page.keyboard.press("ArrowUp");
    const keyed = await frame();
    expect(keyed.target[1]).toBeCloseTo(7 * panned.distance * 0.002, 5);
    expect(keyed.target[0]).toBeCloseTo(panned.target[0], 6);

    // 6. cursorStyle: grab at rest, grabbing while a button is down.
    await page.evaluate(() => { (window as any).__orbit.controls().cursorStyle = "grab"; });
    expect((await frame()).cursor).toBe("grab");
    await page.mouse.down();
    expect((await frame()).cursor).toBe("grabbing");
    await page.mouse.up();
    expect((await frame()).cursor).toBe("grab");

    // 7. Disabled controls ignore the same drag.
    await page.evaluate(() => { (window as any).__orbit.controls().enabled = false; });
    const beforeDisabled = await frame();
    await page.mouse.down();
    await page.mouse.move(320, 220, { steps: 4 });
    await page.mouse.up();
    const disabled = await frame();
    expect(disabled.position).toEqual(beforeDisabled.position);
    expect(disabled.checksum).toBe(beforeDisabled.checksum);

    await page.screenshot({ path: "/tmp/parity-s06-animation/orbit-after.png" });

    // 8. MapControls on the same canvas: left drag pans on the ground, right drag rotates.
    await page.evaluate(() => (window as any).__orbit.bind("map"));
    const mapStart = await frame();
    expect(mapStart.checksum).toBe(initial.checksum);
    await page.mouse.move(200, 150);
    await page.mouse.down();
    await page.mouse.move(240, 150, { steps: 4 });
    await page.mouse.up();
    const mapPanned = await frame();
    expect(mapPanned.azimuth).toBeCloseTo(0, 6);
    expect(mapPanned.target[0]).toBeCloseTo(-40 * 8 * 0.002, 5);
    expect(mapPanned.target[1]).toBeCloseTo(0, 6);
    expect(mapPanned.redX).toBeGreaterThan(mapStart.redX + 10);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(300, 150, { steps: 6 });
    await page.mouse.up({ button: "right" });
    const mapRotated = await frame();
    expect(mapRotated.azimuth).toBeCloseTo(-0.3, 6);
    expect(mapRotated.checksum).not.toBe(mapPanned.checksum);

    mkdirSync("/tmp/parity-s06-animation", { recursive: true });
    writeFileSync("/tmp/parity-s06-animation/orbit-frames.json", JSON.stringify(
      { initial, rotated, zoomed, panned, keyed, disabled, mapPanned, mapRotated }, null, 1));
  });

  test.describe("touch", () => {
    test.use({ hasTouch: true, viewport: { width: 640, height: 480 } });

    test("one finger rotates and a two-finger pinch dollies, through the browser's touch input", async ({ page, context }) => {
      await page.goto(server.origin, { waitUntil: "domcontentloaded" });
      await page.evaluate(async (origin) => {
        const { PerspectiveCamera } = await import(`${origin}/packages/scene/src/index.ts`);
        const { OrbitControls, createSceneCameraControlAdapter } = await import(`${origin}/packages/controls/src/index.ts`);
        document.body.style.margin = "0";
        const surface = document.createElement("div");
        surface.id = "orbit-touch";
        surface.style.cssText = "position:absolute;left:0;top:0;width:400px;height:300px;background:#222";
        document.body.append(surface);
        const camera = new PerspectiveCamera({ aspect: 400 / 300 });
        camera.transform.setPosition(0, 0, 8);
        const controls = new OrbitControls(createSceneCameraControlAdapter(camera), { element: surface, maxPolar: Math.PI - 0.01 });
        const pointerTypes: string[] = [];
        surface.addEventListener("pointerdown", event => pointerTypes.push(event.pointerType));
        (window as any).__touch = () => ({
          azimuth: controls.getAzimuthalAngle(), polar: controls.getPolarAngle(), distance: controls.getDistance(),
          target: [controls.target.x, controls.target.y, controls.target.z], pointerTypes: [...pointerTypes],
          touchAction: getComputedStyle(surface).touchAction
        });
      }, server.origin);

      const read = () => page.evaluate(() => (window as any).__touch());
      const cdp = await context.newCDPSession(page);
      const touch = (type: string, points: { x: number; y: number; id: number }[]) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points } as never);
      expect((await read()).touchAction).toBe("none");

      // One finger, 80 px to the right: 80 * 0.005 rad of orbit.
      await touch("touchStart", [{ x: 150, y: 150, id: 1 }]);
      for (const x of [170, 190, 210, 230]) await touch("touchMove", [{ x, y: 150, id: 1 }]);
      await touch("touchEnd", []);
      const rotated = await read();
      expect(rotated.pointerTypes).toEqual(["touch"]);
      expect(rotated.azimuth).toBeCloseTo(-0.4, 5);
      expect(rotated.distance).toBeCloseTo(8, 5);

      // Two fingers spread from 100 px apart to 200 px apart around a fixed midpoint: half the distance.
      await touch("touchStart", [{ x: 150, y: 150, id: 1 }]);
      await touch("touchStart", [{ x: 150, y: 150, id: 1 }, { x: 250, y: 150, id: 2 }]);
      for (const spread of [60, 70, 80, 90, 100]) {
        await touch("touchMove", [{ x: 200 - spread, y: 150, id: 1 }, { x: 200 + spread, y: 150, id: 2 }]);
      }
      await touch("touchEnd", []);
      const pinched = await read();
      expect(pinched.pointerTypes).toEqual(["touch", "touch", "touch"]);
      expect(pinched.distance).toBeCloseTo(4, 3);
      expect(pinched.azimuth).toBeCloseTo(-0.4, 5);
      // The midpoint ends where it started. The browser reports one finger at a time, so within
      // each step it moves 5 px one way and 5 px back at a slightly shorter camera distance. That
      // leaves a small drift: at most 5 px * 0.002 * the 4 units of distance change = 0.04 units.
      const drift = Math.hypot(pinched.target[0], pinched.target[1], pinched.target[2]);
      expect(drift).toBeLessThan(0.04);
      expect(pinched.target[1]).toBeCloseTo(0, 9); // nothing moved vertically
      writeFileSync("/tmp/parity-s06-animation/orbit-touch.json", JSON.stringify({ rotated, pinched }, null, 1));
    });
  });
});
