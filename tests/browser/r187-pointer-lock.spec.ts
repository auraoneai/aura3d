import type {} from "./r187-pointer-lock";
import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

test("R187-647 transfers browser pointer lock and removes all listeners", async ({ page }, testInfo) => {
  const server = await startExampleDevServer();
  try {
    await page.goto(`${server.origin}/tests/browser/r187-pointer-lock.html`);
    const receipt = () => page.evaluate(() => window.r187PointerLock.snapshot());
    await page.locator("#a").click();
    await expect.poll(async () => {
      const { lock, changes } = await receipt();
      return { lock, changes };
    }).toEqual({ lock: "a", changes: [true] });
    await page.evaluate(() => window.r187PointerLock.connectB());
    await expect.poll(async () => (await receipt()).lock).toBeNull();
    const transferred = await receipt();
    expect(transferred.changes).toEqual([true, false]);
    expect(transferred.listeners.a).toBe(0);
    await page.locator("#b").click();
    await expect.poll(async () => {
      const { lock, changes } = await receipt();
      return { lock, changes };
    }).toEqual({ lock: "b", changes: [true, false, true] });
    const movement = await page.evaluate(() => {
      const controls = window.r187PointerLock;
      controls.update();
      const start = controls.snapshot().yaw;
      document.querySelector("#a")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, movementX: 70 }));
      controls.update();
      const afterA = controls.snapshot().yaw;
      document.querySelector("#b")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, movementX: 12 }));
      controls.update();
      return { old: afterA - start, current: controls.snapshot().yaw - afterA };
    });
    expect(movement.old).toBe(0);
    expect(movement.current).toBeCloseTo(-0.12, 10);
    await page.evaluate(() => window.r187PointerLock.disconnect());
    await expect.poll(async () => (await receipt()).lock).toBeNull();
    const final = await receipt();
    await testInfo.attach("pointer-lock-transfer", {
      body: JSON.stringify({ transferred, movement, final }), contentType: "application/json"
    });
    expect(final.errors).toEqual([]);
    expect(final.changes).toEqual([true, false, true, false]);
    expect(final.listeners).toEqual({ a: 0, b: 0, document: 0, window: 0 });
  } finally {
    await server.close();
  }
});
