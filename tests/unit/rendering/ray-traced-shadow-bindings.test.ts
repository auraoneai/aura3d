import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const passes = join(__dirname, "../../../packages/rendering/src/passes");
const read = (file: string): string => readFileSync(join(passes, file), "utf8");

describe("ray-traced sun shadow bindings", () => {
  it("the pass supplies every `u_prd02Rt*` resource and uniform the trace shader declares, and nothing else", () => {
    const declared = [...read("ContactTraceShader.ts").matchAll(/\{ name: "(u_prd02Rt\w+)", kind:/g)].map((m) => m[1]!).sort();
    const glsl = [...read("shaders/ContactTraceShader.glsl.ts").matchAll(/uniform (?:highp )?\w+ (u_prd02Rt\w+);/g)].map((m) => m[1]!).sort();
    const supplied = [...read("ContactShadowPass.ts").matchAll(/\["(u_prd02Rt\w+)",/g)].map((m) => m[1]!).sort();
    expect(declared.length).toBeGreaterThan(6);
    expect(glsl).toEqual(declared);
    expect(supplied).toEqual(declared);
  });
});
