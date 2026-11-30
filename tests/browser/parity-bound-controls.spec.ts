import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Drives FlyControls, FirstPersonControls, ArcballControls, TransformControls and DragControls
 * through the real DOM path: Playwright keyboard and mouse input on a canvas the control is
 * connected to, rendered on software WebGL2. Each step asserts the resulting pose and that the
 * picture changed the way the pose predicts.
 */
test.describe("parity: controls bound to an element, real keyboard and mouse", () => {
  test.setTimeout(120_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  /** Mounts a 400 x 300 canvas with a red cube at the origin and a green cube 3 units to its right. */
  async function mount(page: Page): Promise<void> {
    await page.setViewportSize({ width: 640, height: 480 });
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    await page.evaluate(async (origin) => {
      const { Geometry, Renderer, UnlitMaterial } = await import(`${origin}/packages/rendering/src/index.ts`);
      const { Bounds3, PerspectiveCamera, SceneNode } = await import(`${origin}/packages/scene/src/index.ts`);
      const controlsModule = await import(`${origin}/packages/controls/src/index.ts`);
      const { pickingRayFromCamera } = await import(`${origin}/packages/input/src/index.ts`);

      document.body.style.margin = "0";
      const canvas = document.createElement("canvas");
      canvas.id = "bound-canvas";
      canvas.style.cssText = "display:block;position:absolute;left:0;top:0;width:400px;height:300px";
      document.body.append(canvas);
      const renderer = await Renderer.create({ backend: "webgl2", canvas, width: 400, height: 300, clearColor: [0.02, 0.02, 0.03, 1], preserveDrawingBuffer: true });
      const geometry = Geometry.cube(1);
      const flat = { depthTest: true, depthWrite: true, cullMode: "none" };
      const material = (color: readonly number[]) => new UnlitMaterial({ color, renderState: flat });
      const translate = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
      const scaled = (x: number, y: number, z: number, sx: number, sy: number, sz: number): number[] => [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, x, y, z, 1];

      const camera = new PerspectiveCamera({ aspect: 400 / 300, fovYRadians: Math.PI / 3, near: 0.1, far: 100 });
      camera.transform.setPosition(0, 0, 8);
      camera.updateCameraMatrices();

      // The red cube is a scene node so DragControls and the gizmo can move it.
      const root = new SceneNode({ name: "root" });
      const crate = new SceneNode({ name: "crate" });
      crate.setLocalBounds(new Bounds3([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]));
      root.addChild(crate);

      let gizmo: any;
      const state: { controls: any; events: string[] } = { controls: undefined, events: [] };
      const frame = () => {
        camera.updateCameraMatrices();
        const p = crate.transform.position;
        const items: any[] = [
          { geometry, material: material([0.9, 0.1, 0.1, 1]), modelMatrix: translate(p[0], p[1], p[2]), label: "crate" },
          { geometry, material: material([0.1, 0.8, 0.2, 1]), modelMatrix: translate(3, 0, 0), label: "side" }
        ];
        // The gizmo is drawn from the handle geometry it reports: every segment of every handle
        // as a thin box between its two end points, in the handle's own colour.
        const handleSegments: { handle: string; start: number[]; end: number[] }[] = [];
        if (gizmo?.object) {
          for (const handle of gizmo.handles()) {
            for (const segment of handle.segments) {
              const [ax, ay, az] = segment.start, [bx, by, bz] = segment.end;
              handleSegments.push({ handle: handle.handle, start: [ax, ay, az], end: [bx, by, bz] });
              const thick = 0.05;
              items.push({
                geometry, material: material(handle.color), label: `gizmo-${handle.handle}`,
                // Axis-aligned segments only (world space, translate mode): a box spanning the segment.
                modelMatrix: scaled((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2 + 0.6,
                  Math.abs(bx - ax) + thick, Math.abs(by - ay) + thick, Math.abs(bz - az) + thick)
              });
            }
          }
        }
        const diagnostics = renderer.render(items, camera);
        const pixels: Uint8Array = renderer.device.readPixels(0, 0, 400, 300);
        // Colours: the crate is (230, 26, 26), the side cube (26, 204, 51); the gizmo's X arm is
        // (255, 64, 71), its Y arm (89, 242, 102) and its plane handles are light blends.
        let redCount = 0, greenCount = 0, armXCount = 0, armYCount = 0, armXMaxX = -1, armYMaxY = -1, redX = 0, redY = 0, greenX = 0, checksum = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
          checksum = (checksum * 31 + r * 3 + g * 5 + b * 7) >>> 0;
          const x = (i / 4) % 400, y = Math.floor(i / 4 / 400);
          if (r > 245 && g > 50 && g < 80 && b > 55 && b < 90) { armXCount++; if (x > armXMaxX) armXMaxX = x; }
          else if (r > 75 && r < 105 && g > 230 && b > 90 && b < 115) { armYCount++; if (y > armYMaxY) armYMaxY = y; }
          else if (r > 150 && g < 90 && b < 90) { redCount++; redX += x; redY += y; }
          else if (g > 150 && r < 90) { greenCount++; greenX += x; }
        }
        return {
          position: [...camera.transform.position], rotation: [...camera.transform.rotation], crate: [...p],
          drawCalls: diagnostics.drawCalls, redCount, greenCount, armXCount, armYCount, armXMaxX, armYMaxYFromBottom: armYMaxY, handleSegments,
          redX: redCount ? redX / redCount : -1, redYFromBottom: redCount ? redY / redCount : -1,
          greenX: greenCount ? greenX / greenCount : -1, checksum, events: [...state.events],
          dragging: gizmo?.dragging ?? false
        };
      };
      const reset = (): void => {
        state.controls?.dispose();
        gizmo?.dispose();
        gizmo = undefined;
        state.events.length = 0;
        camera.transform.setPosition(0, 0, 8);
        camera.transform.setRotation(0, 0, 0, 1);
        crate.transform.setPosition(0, 0, 0);
        camera.updateCameraMatrices();
      };
      const adapter = () => controlsModule.createSceneCameraControlAdapter(camera);
      const listen = (control: any, types: readonly string[]) => { for (const type of types) control.addEventListener(type, () => state.events.push(type)); };
      const rayFromPointer = (event: { clientX: number; clientY: number }) => {
        camera.updateCameraMatrices();
        const ray = pickingRayFromCamera(camera, event.clientX, event.clientY, { x: 0, y: 0, width: 400, height: 300 });
        return { origin: { x: ray.origin.x, y: ray.origin.y, z: ray.origin.z }, direction: { x: ray.direction.x, y: ray.direction.y, z: ray.direction.z } };
      };
      (window as any).__bound = {
        frame,
        update: (seconds: number) => state.controls.update(seconds),
        fly: () => { reset(); state.controls = new controlsModule.FlyControls(adapter(), { element: canvas, movementSpeed: 2, lookSpeed: 0.005 }); listen(state.controls, ["change"]); },
        walk: () => { reset(); state.controls = new controlsModule.FirstPersonControls(adapter(), { element: canvas, moveSpeed: 2, lookSpeed: 0.005 }); listen(state.controls, ["change"]); },
        arcball: () => { reset(); state.controls = new controlsModule.ArcballControls(adapter(), { element: canvas }); listen(state.controls, ["change"]); },
        gizmo: (options: Record<string, unknown> = {}) => {
          reset();
          const target = {
            position: { get x() { return crate.transform.position[0]; }, set x(v: number) { const q = crate.transform.position; crate.transform.setPosition(v, q[1], q[2]); },
              get y() { return crate.transform.position[1]; }, set y(v: number) { const q = crate.transform.position; crate.transform.setPosition(q[0], v, q[2]); },
              get z() { return crate.transform.position[2]; }, set z(v: number) { const q = crate.transform.position; crate.transform.setPosition(q[0], q[1], v); } }
          };
          gizmo = new controlsModule.TransformControls({ size: 1.5, pickTolerance: 0.25, rayFromPointer, ...options });
          gizmo.attach(target);
          gizmo.connect(canvas);
          state.controls = gizmo;
          listen(gizmo, ["mouseDown", "dragging-changed", "objectChange", "mouseUp"]);
        },
        drag: () => {
          reset();
          state.controls = new controlsModule.DragControls({ root, rayFromPointer });
          state.controls.connect(canvas);
          listen(state.controls, ["dragstart", "drag", "dragend"]);
        },
        disconnect: () => state.controls.disconnect(),
        enable: (value: boolean) => { state.controls.enabled = value; },
        connected: () => state.controls.domElement === canvas
      };
    }, server.origin);
  }
  const frame = (page: Page) => page.evaluate(() => (window as any).__bound.frame());
  const call = (page: Page, name: string, argument?: unknown) => page.evaluate(([method, value]) => (window as any).__bound[method as string](value), [name, argument] as const);
  const update = (page: Page, seconds: number) => page.evaluate((value) => (window as any).__bound.update(value), seconds);
  const shot = async (page: Page, name: string) => {
    mkdirSync("/tmp/parity-s06b-animation", { recursive: true });
    const png = await page.evaluate(() => (document.getElementById("bound-canvas") as HTMLCanvasElement).toDataURL("image/png"));
    writeFileSync(`/tmp/parity-s06b-animation/bound-${name}.png`, Buffer.from(png.split(",")[1]!, "base64"));
  };

  test("FlyControls and FirstPersonControls move and look with real keys and mouse", async ({ page }) => {
    await mount(page);
    const record: Record<string, unknown> = {};

    // ---- FlyControls ----
    await call(page, "fly");
    const start = await frame(page);
    expect(start.position).toEqual([0, 0, 8]);
    expect(start.redCount).toBeGreaterThan(1000);
    expect(start.redCount).toBeLessThan(1400);
    expect(await call(page, "connected")).toBe(true);

    // S held for one second of update time at 2 units per second: the camera backs away to z = 6
    // in control space. (The control's forward is +Z at yaw 0, so S moves towards -Z: closer.)
    await page.keyboard.down("KeyS");
    expect(await update(page, 1)).toBe(true);
    await page.keyboard.up("KeyS");
    const closer = await frame(page);
    expect(closer.position[2]).toBeCloseTo(6, 6);
    expect(closer.events).toEqual(["change"]);
    // From 6 units instead of 8 the cube's front face is 5.5 away instead of 7.5: its picture
    // grows by about (7.5 / 5.5)^2 = 1.86 (measured 1.91: 34 x 34 px becomes 47 x 47 px).
    expect(closer.redCount / start.redCount).toBeGreaterThan(1.7);
    expect(closer.redCount / start.redCount).toBeLessThan(2.0);
    expect(closer.checksum).not.toBe(start.checksum);
    // The key is up: another update does nothing.
    expect(await update(page, 1)).toBe(false);

    // D strafes right by 1 unit (half a second): the cubes slide left in the picture.
    await page.keyboard.down("KeyD");
    await update(page, 0.5);
    await page.keyboard.up("KeyD");
    const strafed = await frame(page);
    expect(strafed.position[0]).toBeCloseTo(1, 6);
    expect(strafed.redX).toBeLessThan(closer.redX - 20);

    // Hover does not turn the camera; a right-button drag of 60 px does: 60 * 0.005 = 0.3 radians.
    await page.mouse.move(200, 150);
    await page.mouse.move(240, 150);
    expect(await update(page, 1 / 60)).toBe(false);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(300, 150, { steps: 4 });
    expect(await update(page, 1 / 60)).toBe(true);
    await page.mouse.up({ button: "right" });
    const turned = await frame(page);
    // Yaw -0.3 about Y: quaternion (0, sin(-0.15), 0, cos(0.15)).
    expect(turned.rotation[1]).toBeCloseTo(Math.sin(-0.15), 5);
    expect(turned.rotation[3]).toBeCloseTo(Math.cos(0.15), 5);
    expect(turned.checksum).not.toBe(strafed.checksum);
    await shot(page, "fly-turned");
    record.fly = { start, closer, strafed, turned };

    // Disabled: held keys are ignored. Disconnected: the keyboard no longer reaches it.
    await call(page, "enable", false);
    await page.keyboard.down("KeyS");
    expect(await update(page, 1)).toBe(false);
    await page.keyboard.up("KeyS");
    await call(page, "enable", true);
    await call(page, "disconnect");
    await page.keyboard.down("KeyS");
    expect(await update(page, 1)).toBe(false);
    await page.keyboard.up("KeyS");
    expect((await frame(page)).position).toEqual(turned.position);

    // ---- FirstPersonControls ----
    await call(page, "walk");
    const standing = await frame(page);
    await page.keyboard.down("KeyS");
    await update(page, 0.5);
    await page.keyboard.up("KeyS");
    const stepped = await frame(page);
    expect(stepped.position[2]).toBeCloseTo(7, 6);
    expect(stepped.redCount).toBeGreaterThan(standing.redCount * 1.15);
    // A left-button drag of 40 px looks: 40 * 0.005 = 0.2 radians of yaw.
    await page.mouse.move(200, 150);
    await page.mouse.down();
    await page.mouse.move(240, 150, { steps: 4 });
    expect(await update(page, 1 / 60)).toBe(true);
    await page.mouse.up();
    const looked = await frame(page);
    expect(looked.rotation[1]).toBeCloseTo(Math.sin(-0.1), 5);
    expect(looked.redX).not.toBeCloseTo(stepped.redX, 0);
    expect(looked.events.every((type: string) => type === "change")).toBe(true);
    record.walk = { standing, stepped, looked };
    writeFileSync("/tmp/parity-s06b-animation/bound-fly-walk.json", JSON.stringify(record, null, 1));
  });

  test("ArcballControls turns the camera with a mouse drag", async ({ page }) => {
    await mount(page);
    await call(page, "arcball");
    const start = await frame(page);
    await page.mouse.move(200, 150);
    await page.mouse.down();
    await page.mouse.move(280, 150, { steps: 5 });
    await page.mouse.up();
    const turned = await frame(page);
    // The camera orbits the target: it leaves the Z axis and keeps its distance of 8.
    expect(Math.abs(turned.position[0])).toBeGreaterThan(0.5);
    expect(Math.hypot(turned.position[0], turned.position[1], turned.position[2])).toBeCloseTo(8, 3);
    expect(turned.events.length).toBeGreaterThan(0);
    expect(turned.checksum).not.toBe(start.checksum);
    // The green cube, 3 units to the side of the target, moved across the picture.
    expect(Math.abs(turned.greenX - start.greenX)).toBeGreaterThan(10);
    await shot(page, "arcball");
    writeFileSync("/tmp/parity-s06b-animation/bound-arcball.json", JSON.stringify({ start, turned }, null, 1));
  });

  test("TransformControls drags its rendered X arm, and DragControls drags the cube", async ({ page }) => {
    await mount(page);
    await call(page, "gizmo");
    const start = await frame(page);
    await shot(page, "gizmo-start");
    // 60 degree lens, 300 px high, camera 8 away: one world unit at the cube is 300 / (2 * 8 * tan 30) = 32.5 px.
    const unit = 300 / (2 * 8 * Math.tan(Math.PI / 6));
    // The gizmo reports six handles in translate mode (three axis arms and three plane quads),
    // 3 + 3 * 4 = 15 segments, and its X arm runs from the cube 1.5 units along +X.
    expect(new Set(start.handleSegments.map((segment: { handle: string }) => segment.handle))).toEqual(new Set(["x", "y", "z", "xy", "xz", "yz"]));
    expect(start.handleSegments).toHaveLength(15);
    expect(start.handleSegments[0]).toEqual({ handle: "x", start: [0, 0, 0], end: [1.5, 0, 0] });
    // It is drawn: the X arm in its red reaches about 1.5 units right of the centre, the Y arm in
    // its green about 1.5 units above it. (The arms are drawn 0.6 in front of the cube so the
    // cube does not hide them, which makes them about 8 % larger on screen.)
    writeFileSync("/tmp/parity-s06b-animation/bound-gizmo-start.json", JSON.stringify(start, null, 1));
    // Each arm is about 1.5 * 32.5 * 1.08 = 53 px long and one pixel thick; its first 0.51 units
    // (about 18 px) lie under the edges of the plane handles, which are drawn over it: about 35 px.
    for (const count of [start.armXCount, start.armYCount]) {
      expect(count).toBeGreaterThan(25);
      expect(count).toBeLessThan(60);
    }
    expect(start.armXMaxX).toBeGreaterThan(200 + 1.5 * unit - 3);
    expect(start.armXMaxX).toBeLessThan(200 + 1.5 * unit * 1.1 + 3);
    expect(start.armYMaxYFromBottom).toBeGreaterThan(150 + 1.5 * unit - 3);
    expect(start.armYMaxYFromBottom).toBeLessThan(150 + 1.5 * unit * 1.1 + 3);
    // Press on the X arm one unit right of the cube, drag 65 px (2 units) to the right and 40 px down.
    await page.mouse.move(200 + unit, 150);
    await page.mouse.down();
    expect((await frame(page)).dragging).toBe(true);
    await page.mouse.move(200 + unit + 65, 190, { steps: 5 });
    const during = await frame(page);
    await page.mouse.up();
    const moved = await frame(page);
    // Only X changed. The gizmo reads the point of the X axis closest to the pointer ray. With
    // the camera at z = 8 and a focal length of 150 / tan 30 = 259.8 px, a ray through a pixel
    // (px, py) from the centre meets the axis at x = 8 (px / f) / (1 + (py / f)^2):
    //   press at (32.5, 0):   x = 1.000
    //   release at (97.5, 40): x = 8 * 0.3752 / 1.0237 = 2.932
    // so the cube moves 1.932 units (a level drag of 65 px would give 2.0).
    const focal = 150 / Math.tan(Math.PI / 6);
    const onAxis = (px: number, py: number): number => 8 * (px / focal) / (1 + (py / focal) ** 2);
    expect(onAxis(unit + 65, 40) - onAxis(unit, 0)).toBeCloseTo(1.932, 2);
    expect(moved.crate[0]).toBeCloseTo(onAxis(unit + 65, 40) - onAxis(unit, 0), 3);
    expect(moved.crate[1]).toBeCloseTo(0, 6);
    expect(moved.crate[2]).toBeCloseTo(0, 6);
    expect(during.dragging).toBe(true);
    expect(moved.dragging).toBe(false);
    expect(moved.events[0]).toBe("mouseDown");
    expect(moved.events).toContain("objectChange");
    expect(moved.events.filter((type: string) => type === "dragging-changed")).toHaveLength(2);
    expect(moved.events.at(-2)).toBe("mouseUp");
    // The cube is drawn 1.932 units (about 63 px) further right, and the gizmo moved with it: its
    // X arm now starts at the cube's new position and its drawn tip is that much further right.
    expect(moved.redX - start.redX).toBeGreaterThan(55);
    expect(moved.redX - start.redX).toBeLessThan(72);
    expect(moved.handleSegments[0].start[0]).toBeCloseTo(moved.crate[0], 6);
    expect(moved.armXMaxX - start.armXMaxX).toBeGreaterThan(55);
    expect(moved.armXMaxX - start.armXMaxX).toBeLessThan(80);
    await shot(page, "gizmo-moved");

    // A press away from every handle starts no drag.
    await page.mouse.move(60, 40);
    await page.mouse.down();
    expect((await frame(page)).dragging).toBe(false);
    await page.mouse.up();

    // Snapping: with a 1 unit position step the same kind of drag lands on whole units.
    await call(page, "gizmo", { snap: { enabled: true, position: 1 } });
    await page.mouse.move(200 + unit, 150);
    await page.mouse.down();
    await page.mouse.move(200 + unit + 50, 150, { steps: 5 });
    await page.mouse.up();
    const snapped = await frame(page);
    // 50 px is 1.54 units; the snapped drag moved the cube 1 or 2 whole units.
    expect(Math.abs(snapped.crate[0] - Math.round(snapped.crate[0]))).toBeLessThan(1e-6);
    expect(snapped.crate[0]).toBeGreaterThanOrEqual(1);

    // ---- DragControls ----
    await call(page, "drag");
    const before = await frame(page);
    await page.mouse.move(200, 150);
    await page.mouse.down();
    await page.mouse.move(265, 117.5, { steps: 6 });
    await page.mouse.up();
    const dragged = await frame(page);
    // 65 px right and 32.5 px up on a plane facing the camera through the cube: about 2 units and 1 unit.
    expect(dragged.crate[0]).toBeGreaterThan(1.6);
    expect(dragged.crate[0]).toBeLessThan(2.4);
    expect(dragged.crate[1]).toBeGreaterThan(0.7);
    expect(dragged.crate[1]).toBeLessThan(1.3);
    expect(dragged.events[0]).toBe("dragstart");
    expect(dragged.events).toContain("drag");
    expect(dragged.events.at(-1)).toBe("dragend");
    expect(dragged.redX - before.redX).toBeGreaterThan(50);
    expect(dragged.redYFromBottom - before.redYFromBottom).toBeGreaterThan(20);
    await shot(page, "drag");
    // After disconnect() the same gesture moves nothing.
    await call(page, "disconnect");
    await page.mouse.move(265, 117.5);
    await page.mouse.down();
    await page.mouse.move(100, 200, { steps: 4 });
    await page.mouse.up();
    expect((await frame(page)).crate).toEqual(dragged.crate);
    writeFileSync("/tmp/parity-s06b-animation/bound-gizmo-drag.json", JSON.stringify({ start, moved, snapped, before, dragged }, null, 1));
  });
});
