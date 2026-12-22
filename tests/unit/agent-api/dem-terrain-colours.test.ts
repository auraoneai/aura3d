import { describe, expect, it } from "vitest";
import { buildDemTerrainGeometry } from "../../../packages/engine/src/agent-api/compiler/worldSystemHandlers";

/** Three strips: a flat low plain, a steep wall, a flat summit. */
function tile() {
  const width = 24, height = 8, elevations = new Float32Array(width * height);
  for (let r = 0; r < height; r += 1) for (let c = 0; c < width; c += 1) elevations[r * width + c] = c < 8 ? 0 : c > 15 ? 1600 : (c - 8) / 7 * 1600;
  return { width, height, elevations, minElevation: 0, maxElevation: 1600, boundsMeters: [2300, 700], source: "test" } as never;
}

describe("world.terrainDem auto-biome colours", () => {
  it("alpine: green lowlands, grey rock on the wall, white summit, as linear vertex colours", () => {
    const geometry = buildDemTerrainGeometry(tile(), { verticalExaggeration: 1, resample: "bilinear", targetResolution: undefined, autoBiome: "alpine" } as never);
    const data = geometry.vertexBuffer.floats;
    const stride = 10;
    const at = (c: number) => { const i = (4 * 24 + c) * stride; return [data[i + 6]!, data[i + 7]!, data[i + 8]!]; };
    const [low, wall, top] = [at(3), at(12), at(20)] as [number[], number[], number[]];
    expect(low[1]! / low[2]!).toBeGreaterThan(2.5);
    expect(low[1]!).toBeLessThan(0.12);
    expect(Math.max(...wall) - Math.min(...wall)).toBeLessThan(0.02);
    expect(Math.min(...top)).toBeGreaterThan(0.8);
  });
});
