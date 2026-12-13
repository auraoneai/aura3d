import { describe, expect, it } from "vitest";
import { cubeFirstLoadPass } from "../../../tools/packed-consumer-check/r187-cube-budget";

describe("r187 stock cube browser gate", () => {
  const clean = {
    successfulRequests: ["/", ...Array.from({ length: 7 }, (_, index) => `/dist/${index}.js`)],
    pixel: [212, 94, 27],
    optionalRequests: [],
    unexpectedRequests: [],
    errors: [],
  };

  it("accepts exactly eight successful requests including the document", () => {
    expect(cubeFirstLoadPass(clean)).toBe(true);
    expect(cubeFirstLoadPass({ ...clean, successfulRequests: [...clean.successfulRequests, "/dist/extra.js"] })).toBe(false);
  });

  it("requires the exact pixel and no optional requests, unexpected requests or errors", () => {
    expect(cubeFirstLoadPass({ ...clean, pixel: [213, 94, 27] })).toBe(false);
    expect(cubeFirstLoadPass({ ...clean, optionalRequests: ["/physics.js"] })).toBe(false);
    expect(cubeFirstLoadPass({ ...clean, unexpectedRequests: ["/asset"] })).toBe(false);
    expect(cubeFirstLoadPass({ ...clean, errors: ["console error"] })).toBe(false);
  });
});
