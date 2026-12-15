import type { Page } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import { enterSportsLab } from "../../browser/r187-route-input";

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
      expect(await enterSportsLab(page as unknown as Page, "/apps/showcase-aura-" + slug + "-3d/")).toBe("select " + mode);
      expect(page.locator).toHaveBeenCalledWith(button);
      expect(dispose).toHaveBeenCalledOnce();
    }
  });
  it("keeps other routes on the normal input path", async () => {
    expect(await enterSportsLab({} as Page, "/apps/showcase-tidebound/")).toBeUndefined();
  });
  it("fails a known route when its control is not interactive", async () => {
    const page = { evaluate: () => false, locator: () => ({ click: () => { throw new Error("obscured button"); } }) };
    await expect(enterSportsLab(page as unknown as Page, "/apps/showcase-aura-fc-3d/")).rejects.toThrow("obscured button");
  });
});
