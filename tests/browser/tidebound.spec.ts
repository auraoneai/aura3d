import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

const LAB = "/apps/showcase-tidebound/";

type TideboundState = {
  mode: string;
  phase: string;
  catches: number;
  coins: number;
  bait: number;
  cooler: Array<{ species: string; weight: number; length: number; value: number }>;
  coolerSize: number;
  reel: number;
  prompt: { key: string; text: string; urgent: boolean } | null;
  objective: string;
  lastCatch: { species: string; weight: number; length: number; value: number } | null;
  autoplay: { enabled: boolean; runs: number; restarts: number; holdSeconds: number };
  render: { drawCalls?: number; triangles?: number; errors?: unknown[] };
};

type TideboundApi = {
  ready(): boolean;
  state(): TideboundState;
  stepFrames(count: number, input?: Record<string, unknown>): void;
  reset(seed?: number): void;
  placeBoat(x: number, z: number, heading: number): void;
  enableAutoplay(): void;
  stepAutoplay(count: number): void;
  viewFrom(pose: { position: [number, number, number]; target: [number, number, number]; fov?: number } | null): void;
};

type TideboundWindow = Window & { __AURA_TIDEBOUND__?: TideboundApi; __AURA_TIDEBOUND_ERROR__?: string };

async function state(page: Page): Promise<TideboundState> {
  return page.evaluate(() => (window as TideboundWindow).__AURA_TIDEBOUND__!.state());
}

async function shot(page: Page, name: string): Promise<void> {
  const snapshot = await state(page);
  const hud = await page.locator("body").innerText();
  console.log("@@TB_STATE " + name + " " + JSON.stringify({ state: snapshot, hud }));
  const jpeg = await page.screenshot({ type: "jpeg", quality: 76, timeout: 120_000 });
  const b64 = jpeg.toString("base64");
  const chunk = 30_000;
  const count = Math.ceil(b64.length / chunk);
  for (let i = 0; i < count; i++) console.log("@@TB_SHOT " + name + " " + i + " " + count + " " + b64.slice(i * chunk, (i + 1) * chunk));
}

async function waterMotionDiff(page: Page, frames = 60): Promise<number> {
  const before = await page.screenshot({ type: "png", timeout: 120_000 });
  await page.evaluate((count) => (window as TideboundWindow).__AURA_TIDEBOUND__!.stepFrames(count), frames);
  await page.waitForTimeout(150);
  const after = await page.screenshot({ type: "png", timeout: 120_000 });
  const [a, b] = await Promise.all([
    sharp(before).resize(320, 180, { fit: "fill" }).greyscale().raw().toBuffer(),
    sharp(after).resize(320, 180, { fit: "fill" }).greyscale().raw().toBuffer()
  ]);
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i]! - b[i]!);
  return total / a.length;
}

async function pixelStats(page: Page): Promise<{ nonBlack: number; colors: number; lumaStd: number }> {
  const png = await page.screenshot({ type: "png", timeout: 120_000 });
  return page.evaluate(async (b64) => {
    const image = new Image();
    image.src = "data:image/png;base64," + b64;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let nonBlack = 0;
    let sum = 0;
    let sumSq = 0;
    const colors = new Set<number>();
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luma > 8) nonBlack++;
      sum += luma;
      sumSq += luma * luma;
      colors.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
    const mean = sum / count;
    return { nonBlack: nonBlack / count, colors: colors.size, lumaStd: Math.sqrt(Math.max(0, sumSq / count - mean * mean)) };
  }, png.toString("base64"));
}

test.describe("Tidebound: Echo Lagoon", () => {
  test.setTimeout(900_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("boots, opens the shop, completes a catch, and resets", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => { errors.push(error.message); console.log("@@TB_PAGEERROR " + error.message); });
    page.on("console", (message) => { if (message.type() === "error") { errors.push(message.text()); console.log("@@TB_CONSOLE_ERROR " + message.text()); } });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(server.origin + LAB + "?manual=1&seed=441958622", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      const w = window as TideboundWindow;
      return w.__AURA_TIDEBOUND__?.ready() === true || Boolean(w.__AURA_TIDEBOUND_ERROR__);
    }, undefined, { timeout: 180_000 });
    const bootError = await page.evaluate(() => (window as TideboundWindow).__AURA_TIDEBOUND_ERROR__ ?? null);
    expect(bootError, JSON.stringify(errors.slice(0, 8))).toBeNull();

    const opening = await state(page);
    expect(opening.mode).toBe("foot");
    expect(opening.phase).toBe("free");
    expect(opening.bait).toBe(5);
    expect(opening.render.drawCalls ?? 0).toBeGreaterThan(0);
    const openingPixels = await pixelStats(page);
    console.log("@@TB_PIXELS opening " + JSON.stringify(openingPixels));
    expect(openingPixels.nonBlack).toBeGreaterThan(0.9);
    expect(openingPixels.colors).toBeGreaterThan(20);
    expect(openingPixels.lumaStd).toBeGreaterThan(8);
    await shot(page, "opening");

    await page.evaluate(() => (window as TideboundWindow).__AURA_TIDEBOUND__!.stepFrames(1, { interact: true }));
    expect((await state(page)).objective).toBeTruthy();
    await expect(page.locator(".tb-shop")).toHaveAttribute("data-visible", "true");
    await expect(page.locator(".tb-shop__row")).toHaveCount(4);
    await shot(page, "shop");
    await page.evaluate(() => (window as TideboundWindow).__AURA_TIDEBOUND__!.stepFrames(1, { interact: true }));

    await page.evaluate(() => (window as TideboundWindow).__AURA_TIDEBOUND__!.placeBoat(35, -16.8, 0));
    const waterMotion = await waterMotionDiff(page);
    console.log("@@TB_WATER_MOTION " + waterMotion.toFixed(4));
    expect(waterMotion).toBeGreaterThan(0.15);
    await page.evaluate(() => {
      const api = (window as TideboundWindow).__AURA_TIDEBOUND__!;
      api.stepFrames(1, { cast: true });
      api.stepFrames(89, { castHeld: true });
    });
    expect((await state(page)).phase).toBe("waiting");
    await shot(page, "waiting");

    await page.evaluate(() => {
      const api = (window as TideboundWindow).__AURA_TIDEBOUND__!;
      for (let i = 0; i < 40 && api.state().phase !== "hooked"; i++) api.stepFrames(12, { castHeld: true });
    });
    expect((await state(page)).phase).toBe("hooked");
    await shot(page, "hooked");

    await page.evaluate(() => {
      const api = (window as TideboundWindow).__AURA_TIDEBOUND__!;
      for (let i = 0; i < 40 && api.state().catches === 0; i++) api.stepFrames(12, { castHeld: true });
    });
    const caught = await state(page);
    expect(caught.catches).toBe(1);
    expect(caught.bait).toBe(4);
    expect(caught.cooler).toHaveLength(1);
    expect(caught.lastCatch).not.toBeNull();
    await expect(page.locator(".tb-catch")).toHaveAttribute("data-visible", "true");
    await shot(page, "catch");

    await page.evaluate(() => (window as TideboundWindow).__AURA_TIDEBOUND__!.reset());
    const reset = await state(page);
    expect(reset.mode).toBe("foot");
    expect(reset.catches).toBe(0);
    expect(reset.coins).toBe(0);
    expect(reset.bait).toBe(5);
    expect(errors.filter((error) => !/favicon|404|WebGL|GPU stall/i.test(error))).toEqual([]);
  });

  test("supports mobile layout and deterministic autoplay restart", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => { errors.push(error.message); console.log("@@TB_PAGEERROR " + error.message); });
    await page.goto(server.origin + LAB + "?manual=1&autoplay=1&seed=441958622", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as TideboundWindow).__AURA_TIDEBOUND__?.ready() === true, undefined, { timeout: 180_000 });
    const opening = await state(page);
    expect(opening.autoplay.enabled).toBe(true);
    expect(opening.mode).toBe("boat");
    await expect(page.locator(".a3g-touch")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await shot(page, "mobile-opening");

    await page.evaluate(() => (window as TideboundWindow).__AURA_TIDEBOUND__!.stepAutoplay(1200));
    const played = await state(page);
    console.log("@@TB_AUTOPLAY " + JSON.stringify(played.autoplay));
    expect(played.autoplay.runs).toBeGreaterThanOrEqual(2);
    expect(played.autoplay.restarts).toBeGreaterThanOrEqual(1);
    expect(errors.filter((error) => !/favicon|404|WebGL|GPU stall/i.test(error))).toEqual([]);
    await context.close();
  });
});
