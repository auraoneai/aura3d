import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const harness = readFileSync("tests/browser/root-motion-locomotion-301-harness.ts", "utf8");
const spec = readFileSync("tests/browser/root-motion-locomotion-301.spec.ts", "utf8");
const engine = (function agentApiSource() {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : []);
  return walk("packages/engine/src/agent-api").map((f) => readFileSync(f, "utf8")).join("\n");
})();
const labelsSpec = readFileSync("tests/browser/label-occlusion.spec.ts", "utf8");

describe("I02 typed label hero provenance", () => {
  it("accepts only the canonical manifest sha256 identifier", () => {
    expect(labelsSpec).toContain("/^sha256-[a-f0-9]{64}$/");
  });
});

describe("E01 rendered locomotion evidence cadence", () => {
  it("retains 360 runtime samples while presenting every fixed GPU oracle boundary", () => {
    expect(harness).toContain("for(let frame=1;frame<=360;frame++)");
    expect(harness).toContain("frame === 1 || frame === 360 || frame % 60 === 0");
    expect(harness).toContain("if (evidenceFrame) await app.stepAsync(0)");
    expect(harness).toContain("else app.advance(0)");
    expect(harness).not.toContain("else app.step(0)");
    expect(harness).toContain("evidence.frames.push");
    expect(harness).toContain("if(frame % 60 === 0)");
  });

  it("advances renderer-owned actor state without presenting intermediate frames", () => {
    // 67548f711 (6.1 Phase A) wrapped the advance()-time actor update in the per-frame group-flatten memo; it still
    // updates the production actor bridge at the simulated time without presenting a frame.
    expect(engine).toContain("withFrameFlattenMemo(() => productionController!.update!(runtimeTime * 1000))");
    // 26eae82e2 (5.0 frame retention): the prepared frame now also carries its
    // retained-resource release; update() still builds without presenting and
    // render() still consumes the prepared frame for the same time.
    expect(engine).toContain("const input = buildFrame(time);\n        const release = retainFrame(input);");
    expect(engine).toContain("preparedFrame = { time, input, release }");
    expect(engine).toContain("frame = takePreparedFrame(time)");
    expect(engine).toContain("const prepared = preparedFrame?.time === time ? preparedFrame : undefined;");
  });

  it("turns through a bounded arc without reversing at a short route endpoint", () => {
    expect(harness).toContain('scenario==="turn"?[4,0,4]');
    expect(harness).toContain('Math.min(1,frame/120)');
    expect(harness).toContain('evidence.frames.push({heading');
    expect(spec).toContain('expect(last.heading).toBeGreaterThan(0.7)');
    expect(spec).toContain('expect(last.position[0]).toBeGreaterThan(0.5)');
    expect(spec).toContain('expect(last.position[2]).toBeGreaterThan(0.5)');
  });

  it("retains video only when a scenario fails", () => {
    expect(spec).toContain('test.use({ video: "retain-on-failure" });');
  });
});
