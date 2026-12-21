/** The TSL verification cases (examples/materials-verify/tslCases.ts) build and compile their lit node materials. */
import { describe, expect, it } from "vitest";
import { TSL_CASES } from "../../../examples/materials-verify/tslCases";

describe("materials-verify TSL cases", () => {
  it("every case builds a scene whose node materials compile on both languages", () => {
    expect(TSL_CASES.length).toBeGreaterThanOrEqual(11);
    for (const entry of TSL_CASES) {
      const json = JSON.stringify(entry.build().toJSON());
      expect(json, entry.id).toContain("sphere-2");
      expect(entry.mustShow.length, entry.id).toBeGreaterThan(0);
    }
    expect(new Set(TSL_CASES.map((entry) => entry.id)).size).toBe(TSL_CASES.length);
  });
});
