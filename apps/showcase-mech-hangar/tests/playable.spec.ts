import { expect, test } from "@playwright/test";

// Drives the rebuilt route through real keys and asserts on the published __aura3dGameSnapshot only:
// confirm seats each socketed idol part on the turntable, the assembled mech walks into the pit, held D moves it,
// J strikes, and R resets to an empty turntable.
type Snap = {
  readonly framed: boolean;
  readonly state: string;
  readonly resets: number;
  readonly seated: readonly string[];
  readonly seating: string | null;
  readonly hero: { readonly x: number; readonly hull: number; readonly stage: string };
  readonly enemy: { readonly x: number; readonly hull: number };
  readonly look: { readonly id: string };
  readonly events: readonly string[];
};

const snap = (page: import("@playwright/test").Page): Promise<Snap> =>
  page.evaluate(() => {
    const s = (window as unknown as { __aura3dGameSnapshot?: Snap }).__aura3dGameSnapshot;
    if (!s) throw new Error("Missing __aura3dGameSnapshot state.");
    return s;
  });

const waitFor = (page: import("@playwright/test").Page, fn: string) =>
  page.waitForFunction(`(() => { const s = window.__aura3dGameSnapshot; return Boolean(s && (${fn})); })()`, undefined, { timeout: 60_000 });

test("mech hangar: seat four sockets, walk out, move and strike in the pit, reset", async ({ page }) => {
  test.setTimeout(420_000);
  await page.goto("/?scene=default");
  await page.waitForFunction(() => document.body.dataset.aura3dReady === "true", undefined, { timeout: 150_000 });
  await waitFor(page, "s.framed === true");

  const initial = await snap(page);
  expect(initial.state).toBe("assemble");
  expect(initial.look.id).toBe("interior-industrial");
  expect(initial.seated).toEqual([]);
  await expect(page.locator("#mech-hangar-hud")).toContainText("Mech Hangar");

  for (const [index, socket] of ["legs", "torso", "armLeft", "armRight"].entries()) {
    await waitFor(page, "s.seating === null");
    await page.keyboard.press("Enter");
    await waitFor(page, `s.seated.length === ${index + 1}`);
    expect((await snap(page)).seated[index]).toBe(socket);
  }

  await page.keyboard.press("Enter");
  await waitFor(page, "s.state === 'duel'");
  const startX = (await snap(page)).hero.x;
  await page.keyboard.down("KeyD");
  await waitFor(page, `s.hero.x > ${startX + 0.3}`);
  await page.keyboard.up("KeyD");
  await page.keyboard.press("KeyJ");
  await waitFor(page, "s.events.includes('hero:strike')");

  await page.keyboard.press("KeyR");
  await waitFor(page, "s.state === 'assemble' && s.seated.length === 0");
  expect((await snap(page)).resets).toBeGreaterThan(initial.resets);
});
