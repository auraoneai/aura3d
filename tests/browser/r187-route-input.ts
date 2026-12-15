import type { Page } from "@playwright/test";

// These games already start in Quick Play. Pressing Play again can restart
// the same state, and a tap during a broadcast can merely skip a camera cut.
const sportsLabs = new Map([
  ["/apps/showcase-aura-fc-3d/", { button: "#fc-btn-lab", mode: "shootout" }],
  ["/apps/showcase-aura-hoops-3d/", { button: '[data-mode-btn="dunklab"]', mode: "dunklab" }],
  ["/apps/showcase-aura-diamond-3d/", { button: "#tb-derby", mode: "derby" }]
]);

export async function enterSportsLab(page: Page, source: string): Promise<string | undefined> {
  const lab = sportsLabs.get(source);
  if (!lab) return undefined;
  const control = page.locator(lab.button);
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
    await control.tap({ timeout: 10_000 });
  } else {
    await control.click({ timeout: 10_000 });
  }
  // A highlighted button alone is insufficient. Wait for the renderer to
  // publish the selected mode before the lifecycle test samples its canvas.
  const ready = await page.waitForFunction(mode => {
    const host = window as Window & { __AURA3D_GAME_EVIDENCE__?: { mode?: string } };
    return host.__AURA3D_GAME_EVIDENCE__?.mode === mode;
  }, lab.mode, { timeout: 15_000 });
  await ready.dispose();
  return "select " + lab.mode;
}
