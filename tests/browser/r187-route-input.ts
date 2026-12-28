import type { Page } from "@playwright/test";

// These games already start in Quick Play. Pressing Play again can restart
// the same state, and a tap during a broadcast can merely skip a camera cut.
const sportsLabs = new Map([
  ["/apps/showcase-aura-fc-3d/", { button: "#fc-btn-lab", mode: "shootout" }],
  ["/apps/showcase-aura-hoops-3d/", { button: '[data-mode-btn="dunklab"]', mode: "dunklab" }],
  ["/apps/showcase-aura-diamond-3d/", { button: "#tb-derby", mode: "derby" }]
]);

async function activate(page: Page, button: string) {
  const control = page.locator(button);
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
    await control.tap({ timeout: 10_000 });
  } else {
    await control.click({ timeout: 10_000 });
  }
}

const demos = new Map([
  ["/apps/relay-workcell/", { button: "#run", action: "run cycle" }],
  ["/apps/material-yard/", { button: "#demo", action: "watch demo" }],
  ["/apps/ember-courier/", { button: "#launch", action: "start run" }],
  ["/apps/vesper-gt/", { button: '[data-view="wheel"]', action: "inspect front wheel" }]
]);

export async function selectRouteMode(page: Page, source: string): Promise<string | undefined> {
  if (source === "/apps/showcase-shape-shift-sprint/" && await page.locator("#btn-start").isVisible()) {
    await activate(page, "#btn-start");
    // First-time players must acknowledge the instructions before the game advances.
    if (await page.locator("#btn-howto-close").isVisible()) await activate(page, "#btn-howto-close");
    await page.locator("#splash-screen").waitFor({ state: "hidden", timeout: 10_000 });
    return "start Shape Shift Sprint";
  }
  if (source === "/apps/showcase-bunker-zero/" && await page.locator("#bz-intro-go").isVisible()) {
    // The first-run dialog pauses the simulation and intercepts canvas input.
    await activate(page, "#bz-intro-go");
    const ready = await page.waitForFunction(() => {
      const host = window as unknown as {
        __gameEvidence?: { status: string; paused: boolean; simSteps: number };
      };
      const game = host.__gameEvidence;
      return game?.status === "playing" && game.paused === false && game.simSteps > 0;
    }, undefined, { timeout: 15_000 });
    await ready.dispose();
    return "start Bunker Zero from instructions";
  }

  const demo = demos.get(source);
  if (demo) {
    await activate(page, demo.button);
    const ready = await page.waitForFunction(route => {
      const host = window as Window & { __auraShowcase?:
        | { appId: "relay-workcell"; cycleState: string; phase: string; cycleTime: number }
        | { appId: "material-yard"; mode: string; demoStop: number }
        | { appId: "ember-courier"; gameState: string; elapsed: number }
        | { appId: "vesper-gt"; camera: { view: string } }
      };
      const state = host.__auraShowcase;
      if (!state || route !== "/apps/" + state.appId + "/") return false;
      switch (state.appId) {
        case "relay-workcell":
          // The click changes the label immediately. Require a sampled pose.
          return state.cycleState === "running" && state.cycleTime >= 0.5 && !!state.phase && state.phase !== "Ready";
        case "material-yard":
          // The first stop is reached only by driving into the sand.
          return state.mode === "demo" && state.demoStop > 0;
        case "ember-courier": return state.gameState === "running" && state.elapsed > 0;
        case "vesper-gt": return state.camera.view === "wheel";
      }
    }, source, { timeout: 15_000 });
    await ready.dispose();
    return demo.action;
  }

  if (source === "/apps/showcase-pips-big-leap/") {
    await activate(page, "#aura-btn-trial");
    await page.keyboard.down("ArrowUp");
    try {
      // The trial clock stays at zero until Pip receives a gameplay input.
      const ready = await page.waitForFunction(() => {
        const host = window as Window & {
          __AURA3D_SHOWCASE_PIPS_BIG_LEAP__?: { status: string; mode: string; levelTime: number; autopilot: boolean };
        };
        const game = host.__AURA3D_SHOWCASE_PIPS_BIG_LEAP__;
        return game?.status === "running" && game.mode === "trial" && !game.autopilot && game.levelTime > 0;
      }, undefined, { timeout: 15_000 });
      await ready.dispose();
    } finally { await page.keyboard.up("ArrowUp"); }
    return "start time trial and move forward";
  }

  if (source === "/apps/showcase-cross-hop/") {
    // The compact layout replaces individual world buttons with a select.
    const themes = page.locator("#ch-theme-select");
    if (await themes.isVisible()) {
      await themes.selectOption("theme:1", { timeout: 10_000 });
    } else {
      await page.locator('[data-ch-theme="1"]').click({ timeout: 10_000 });
    }
    const ready = await page.waitForFunction(() => {
      const host = window as Window & {
        __gameEvidence?: { state?: { mode: string; runKind: string; theme: string; paused: boolean } };
      };
      const state = host.__gameEvidence?.state;
      return state?.mode === "run" && state.runKind === "tour" && state.theme === "Downtown Trams" && !state.paused;
    }, undefined, { timeout: 15_000 });
    await ready.dispose();
    return "select Downtown Trams tour";
  }

  if (source === "/apps/veer-wonder-world/") {
    const card = page.locator(".ww-card").first();
    if (await card.isVisible()) {
      if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
        await card.tap({ timeout: 10_000 });
      } else {
        await card.click({ timeout: 10_000 });
      }
    } else {
      await page.evaluate(async () => {
        const host = window as Window & {
          __AURA_WONDER_WORLD__?: { startStory?: (id: string) => Promise<void> };
          __AURA3D_QA_WONDER_WORLD__?: { startStory?: (id: string) => Promise<void> };
        };
        const qa = host.__AURA_WONDER_WORLD__ ?? host.__AURA3D_QA_WONDER_WORLD__;
        await qa?.startStory?.("e17");
      });
    }
    // Wait for stage.load()/warmPrograms and the CSS transition veil to clear before sampling pixels.
    const ready = await page.waitForFunction(() => {
      const host = window as Window & {
        __AURA_WONDER_WORLD__?: {
          ready?: () => boolean;
          state?: () => { screen?: string; storyId?: string | null; director?: { phase?: string } | null };
        };
        __AURA3D_QA_WONDER_WORLD__?: {
          ready?: () => boolean;
          state?: () => { screen?: string; storyId?: string | null; director?: { phase?: string } | null };
        };
      };
      const qa = host.__AURA_WONDER_WORLD__ ?? host.__AURA3D_QA_WONDER_WORLD__;
      if (qa) {
        if (qa.ready && !qa.ready()) return false;
        const state = qa.state?.();
        if (!state || (state.screen !== "story" && state.screen !== "playing") || !state.storyId) return false;
        if (!state.director || state.director.phase === "idle") return false;
      }
      const loading = document.querySelector('[data-ui="loading"]');
      if (loading && loading.getClientRects().length > 0) return false;
      for (const selector of [".ww-stage-veil", ".a3g-overlay"]) {
        for (const el of Array.from(document.querySelectorAll(selector))) {
          const style = getComputedStyle(el);
          if (
            el.getClientRects().length > 0 &&
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            Number.parseFloat(style.opacity) >= 0.05
          ) {
            return false;
          }
        }
      }
      return true;
    }, undefined, { timeout: 60_000 });
    await ready.dispose();
    return "select Wonder World story";
  }

  const lab = sportsLabs.get(source);
  if (!lab) return undefined;
  await activate(page, lab.button);
  // A highlighted button alone is insufficient. Wait for the renderer to
  // publish the selected mode before the lifecycle test samples its canvas.
  const ready = await page.waitForFunction(mode => {
    const host = window as Window & { __AURA3D_GAME_EVIDENCE__?: { mode?: string } };
    return host.__AURA3D_GAME_EVIDENCE__?.mode === mode;
  }, lab.mode, { timeout: 15_000 });
  await ready.dispose();
  return "select " + lab.mode;
}
