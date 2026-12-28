import type { Page } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import { selectRouteMode } from "../../browser/r187-route-input";

describe("F8 sports inputs", () => {
  it.each([
    ["fc", "#fc-btn-lab", "shootout"],
    ["hoops", '[data-mode-btn="dunklab"]', "dunklab"],
    ["diamond", "#tb-derby", "derby"]
  ] as const)("selects %s's lab using a mouse or touch and waits for a mode change", async (slug, button, mode) => {
    for (const touch of [false, true]) {
      const control = { tap: vi.fn(), click: vi.fn() };
      const dispose = vi.fn();
      const page = {
        locator: vi.fn(() => control),
        evaluate: vi.fn(async () => touch),
        waitForFunction: vi.fn(async (predicate: (expected: string) => boolean, expected: string) => {
          expect(expected).toBe(mode);
          expect(control[touch ? "tap" : "click"]).toHaveBeenCalledOnce();
          expect(control[touch ? "click" : "tap"]).not.toHaveBeenCalled();
          const game = { mode: "quick" };
          vi.stubGlobal("window", { __AURA3D_GAME_EVIDENCE__: game });
          try {
            expect(predicate(expected)).toBe(false);
            game.mode = mode;
            expect(predicate(expected)).toBe(true);
          } finally { vi.unstubAllGlobals(); }
          return { dispose };
        })
      };
      expect(await selectRouteMode(page as unknown as Page, "/apps/showcase-aura-" + slug + "-3d/")).toBe("select " + mode);
      expect(page.locator).toHaveBeenCalledWith(button);
      expect(dispose).toHaveBeenCalledOnce();
    }
  });
  it("keeps other routes on the normal input path", async () => {
    expect(await selectRouteMode({} as Page, "/apps/showcase-tidebound/")).toBeUndefined();
  });
  it("fails a known route when its control is not interactive", async () => {
    const page = { evaluate: () => false, locator: () => ({ click: () => { throw new Error("obscured button"); } }) };
    await expect(selectRouteMode(page as unknown as Page, "/apps/showcase-aura-fc-3d/")).rejects.toThrow("obscured button");
  });
});

describe("F8 Cross Hop input", () => {
  it.each([false, true])("requires the selected tour to run (compact layout %s)", async compact => {
    const selectOption = vi.fn();
    const click = vi.fn();
    const dispose = vi.fn();
    const page = {
      locator: (selector: string) => {
        if (selector === "#ch-theme-select") return { isVisible: () => compact, selectOption };
        expect(selector).toBe('[data-ch-theme="1"]');
        return { click };
      },
      waitForFunction: async (ready: () => boolean) => {
        if (compact) expect(selectOption).toHaveBeenCalledWith("theme:1", expect.any(Object));
        else expect(click).toHaveBeenCalledOnce();
        expect(compact ? click : selectOption).not.toHaveBeenCalled();
        const state = { mode: "run", runKind: "quick", theme: "Downtown Trams", paused: false };
        vi.stubGlobal("window", { __gameEvidence: { state } });
        try {
          expect(ready()).toBe(false);
          state.runKind = "tour";
          state.paused = true;
          expect(ready()).toBe(false);
          state.paused = false;
          expect(ready()).toBe(true);
        } finally { vi.unstubAllGlobals(); }
        return { dispose };
      }
    };
    expect(await selectRouteMode(page as unknown as Page, "/apps/showcase-cross-hop/")).toBe("select Downtown Trams tour");
    expect(dispose).toHaveBeenCalledOnce();
  });
});

describe("F8 showcase controls", () => {
  it.each([
    { appId: "relay-workcell", button: "#run", initial: { cycleState: "running", cycleTime: 0, phase: "Approach" }, next: { cycleTime: 0.6 } },
    { appId: "material-yard", button: "#demo", initial: { mode: "demo", demoStop: 0 }, next: { demoStop: 1 } },
    { appId: "ember-courier", button: "#launch", initial: { gameState: "running", elapsed: 0 }, next: { elapsed: 0.1 } },
    { appId: "vesper-gt", button: '[data-view="wheel"]', initial: { camera: { view: "body" } }, next: { camera: { view: "wheel" } } }
  ])("checks the actual state after activating $appId", async ({ appId, button, initial, next }) => {
    const click = vi.fn();
    const page = {
      locator: vi.fn(() => ({ click })),
      evaluate: () => false,
      waitForFunction: async (ready: (source: string) => boolean, source: string) => {
        expect(click).toHaveBeenCalledOnce();
        const game = { appId, ...initial };
        vi.stubGlobal("window", { __auraShowcase: game });
        try {
          expect(ready(source)).toBe(false);
          Object.assign(game, next);
          expect(ready(source)).toBe(true);
          expect(ready("/apps/another/")).toBe(false);
        } finally { vi.unstubAllGlobals(); }
        return { dispose: vi.fn() };
      }
    };
    await selectRouteMode(page as unknown as Page, "/apps/" + appId + "/");
    expect(page.locator).toHaveBeenCalledWith(button);
  });

  it.each([false, true])("releases Pip's movement key even on timeout (timeout %s)", async timeout => {
    const keyboard = { down: vi.fn(), up: vi.fn() };
    const page = {
      keyboard,
      locator: vi.fn(() => ({ click: vi.fn() })),
      evaluate: () => false,
      waitForFunction: async (ready: () => boolean) => {
        expect(keyboard.down).toHaveBeenCalledWith("ArrowUp");
        const game = { status: "running", mode: "trial", levelTime: 0, autopilot: false };
        vi.stubGlobal("window", { __AURA3D_SHOWCASE_PIPS_BIG_LEAP__: game });
        try {
          expect(ready()).toBe(false);
          if (timeout) throw new Error("trial stalled");
          game.levelTime = 0.1;
          expect(ready()).toBe(true);
          game.autopilot = true;
          expect(ready()).toBe(false);
        } finally { vi.unstubAllGlobals(); }
        return { dispose: vi.fn() };
      }
    };
    const action = selectRouteMode(page as unknown as Page, "/apps/showcase-pips-big-leap/");
    if (timeout) await expect(action).rejects.toThrow("trial stalled");
    else await expect(action).resolves.toBe("start time trial and move forward");
    expect(page.locator).toHaveBeenCalledWith("#aura-btn-trial");
    expect(keyboard.up).toHaveBeenCalledWith("ArrowUp");
  });
});

describe("F8 Bunker Zero input", () => {
  it.each([false, true])("dismisses first-run instructions and requires a running simulation (touch %s)", async touch => {
    const control = { isVisible: () => true, click: vi.fn(), tap: vi.fn() };
    const dispose = vi.fn();
    const page = {
      evaluate: () => touch,
      locator: vi.fn(() => control),
      waitForFunction: async (ready: () => boolean) => {
        expect(control[touch ? "tap" : "click"]).toHaveBeenCalledOnce();
        const game = { status: "playing", paused: true, simSteps: 0 };
        vi.stubGlobal("window", { __gameEvidence: game });
        try {
          expect(ready()).toBe(false);
          game.paused = false;
          expect(ready()).toBe(false);
          game.simSteps = 1;
          expect(ready()).toBe(true);
          game.paused = true;
          expect(ready()).toBe(false);
        } finally { vi.unstubAllGlobals(); }
        return { dispose };
      }
    };
    expect(await selectRouteMode(page as unknown as Page, "/apps/showcase-bunker-zero/")).toBe("start Bunker Zero from instructions");
    expect(page.locator).toHaveBeenCalledWith("#bz-intro-go");
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("leaves returning players on the normal input path", async () => {
    const page = { locator: () => ({ isVisible: () => false }) };
    expect(await selectRouteMode(page as unknown as Page, "/apps/showcase-bunker-zero/")).toBeUndefined();
  });
});

describe("F8 Shape Shift Sprint", () => {
  it.each([true, false])("waits for play after handling the first-run dialog (new player %s)", async firstRun => {
    const actions: string[] = [];
    const waitFor = vi.fn();
    const page = {
      evaluate: async () => false,
      locator: (selector: string) => ({
        isVisible: async () => selector === "#btn-start" || firstRun,
        click: async () => { actions.push(selector); },
        waitFor
      })
    };
    expect(await selectRouteMode(page as unknown as Page, "/apps/showcase-shape-shift-sprint/")).toBe("start Shape Shift Sprint");
    expect(actions).toEqual(firstRun ? ["#btn-start", "#btn-howto-close"] : ["#btn-start"]);
    expect(waitFor).toHaveBeenCalledWith({ state: "hidden", timeout: 10_000 });
  });
});

describe("F8 Wonder World input", () => {
  it.each([false, true])("selects a story card and waits for the transition veil to clear (touch %s)", async touch => {
    const card = { isVisible: vi.fn(async () => true), click: vi.fn(), tap: vi.fn() };
    const dispose = vi.fn();
    const page = {
      locator: vi.fn((selector: string) => {
        expect(selector).toBe(".ww-card");
        return { first: () => card };
      }),
      evaluate: vi.fn(async () => touch),
      waitForFunction: vi.fn(async (predicate: () => boolean, _arg: unknown, opts: { timeout: number }) => {
        expect(opts.timeout).toBe(60_000);
        expect(card[touch ? "tap" : "click"]).toHaveBeenCalledOnce();
        expect(card[touch ? "click" : "tap"]).not.toHaveBeenCalled();
        let ready = false;
        const state: { screen: string; storyId: string | null; director: { phase: string } | null } = {
          screen: "menu",
          storyId: null,
          director: null
        };
        let loadingVisible = true;
        let veilOpacity = "1";
        const veilEl = { getClientRects: () => [{}] };
        const loadingEl = { getClientRects: () => (loadingVisible ? [{}] : []) };
        vi.stubGlobal("window", {
          __AURA_WONDER_WORLD__: { ready: () => ready, state: () => state }
        });
        vi.stubGlobal("document", {
          querySelector: (selector: string) => (selector === '[data-ui="loading"]' ? loadingEl : null),
          querySelectorAll: (selector: string) => (selector === ".ww-stage-veil" ? [veilEl] : [])
        });
        vi.stubGlobal("getComputedStyle", () => ({ display: "block", visibility: "visible", opacity: veilOpacity }));
        try {
          expect(predicate()).toBe(false);
          ready = true;
          state.screen = "story";
          state.storyId = "e17";
          expect(predicate()).toBe(false);
          state.director = { phase: "speaking" };
          expect(predicate()).toBe(false);
          loadingVisible = false;
          expect(predicate()).toBe(false);
          veilOpacity = "0.2";
          expect(predicate()).toBe(false);
          veilOpacity = "0.02";
          expect(predicate()).toBe(true);
        } finally {
          vi.unstubAllGlobals();
        }
        return { dispose };
      })
    };
    expect(await selectRouteMode(page as unknown as Page, "/apps/veer-wonder-world/")).toBe("select Wonder World story");
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("falls back to QA startStory when the story menu card is absent", async () => {
    const startStory = vi.fn(async () => undefined);
    const dispose = vi.fn();
    const page = {
      locator: () => ({ first: () => ({ isVisible: async () => false }) }),
      evaluate: vi.fn(async (fn: () => Promise<void>) => {
        vi.stubGlobal("window", { __AURA3D_QA_WONDER_WORLD__: { startStory } });
        try {
          await fn();
        } finally {
          vi.unstubAllGlobals();
        }
      }),
      waitForFunction: vi.fn(async () => ({ dispose }))
    };
    expect(await selectRouteMode(page as unknown as Page, "/apps/veer-wonder-world/")).toBe("select Wonder World story");
    expect(startStory).toHaveBeenCalledWith("e17");
    expect(dispose).toHaveBeenCalledOnce();
  });
});
