import { afterEach, expect, it, vi } from "vitest";
import { isWebGL2Available } from "../../../packages/engine/src/public/renderer";

afterEach(() => vi.unstubAllGlobals());

it("R187-013 releases each independently allocated 1 × 1 WebGL2 scratch context", () => {
  const live = new Set<object>();
  const sizes: number[][] = [];
  const createElement = vi.fn(() => {
    const canvas = {
      width: 300,
      height: 150,
      getContext() {
        sizes.push([canvas.width, canvas.height]);
        live.add(canvas);
        return { getExtension: (name: string) => name === "WEBGL_lose_context"
          ? { loseContext: () => live.delete(canvas) }
          : null };
      }
    };
    return canvas;
  });
  vi.stubGlobal("document", { createElement });

  for (let probe = 0; probe < 32; probe++) {
    expect(isWebGL2Available()).toBe(true);
    expect(live.size).toBe(0);
  }
  expect(createElement).toHaveBeenCalledTimes(32);
  expect(sizes).toEqual(Array.from({ length: 32 }, () => [1, 1]));
});
