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
