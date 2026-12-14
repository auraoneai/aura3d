import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { account, budgetCaps, criticalPathProgress, evaluateConsumers, scriptCosts, type Matrix, type Transfer } from "../../../tools/packed-consumer-check/r187-accounting";
import { auraConsumer, base, environment, geometry, geometrySha256, meshoptModule, profiles } from "../../../tools/packed-consumer-check/r187-profiles";

const entry = base + "dist/app.js";
const request = (path: string, startedMs = 0): Transfer => ({ path, bytes: 80, gzipBytes: 40, optional: false, startedMs });
const initial = [request(base), request(entry, 1)];
const session = [...initial, request(base + "dist/late.js", 30), request(base + "dist/extra.wasm", 32)];


function sample() {
  return Object.fromEntries(profiles.map(profile => {
    const rows = [...session];
    if (profile === "gltf") rows.push(request(base + "dist/" + meshoptModule), request(base + "dist/" + geometry));
    if (profile === "hdr") rows.push(request(base + "dist/" + environment));
    if (profile === "cube") rows.pop();
    const calls = profile === "physics" || profile === "gltf" ? 1 : 0;
    return [profile, { aura: account(profile, entry, rows, 20, calls), control: account(profile, entry, rows, 22, calls) }];
  })) as Matrix;
}

describe("WP04 packed consumer accounting", () => {
  it("emits seven independent, parseable roots per arm and keeps the control out of product imports", () => {
    const { version, controls } = JSON.parse(execFileSync(process.execPath, ["tools/bench-vs-threejs/harness/r187-consumer.mjs"], { encoding: "utf8" }));
    expect(version).toBe("0.187.0");
    expect(Object.keys(controls)).toEqual(profiles);
    for (const profile of profiles) {
      const source = auraConsumer(profile);
      expect(source).toContain('from "@aura3d/engine"');
      expect(source).not.toMatch(/from "three/u);
      expect(controls[profile]).not.toContain("@aura3d/");
      for (const input of [source, controls[profile]]) {
        execFileSync(process.execPath, ["--input-type=module", "--check"], { input });
      }
    }
    expect(createHash("sha256").update(readFileSync("tests/fixtures/gltf/" + geometry)).digest("hex")).toBe(geometrySha256);
    expect(auraConsumer("gltf")).toContain(geometrySha256);
    expect(auraConsumer("cube")).toContain("environments.none()");
    expect(auraConsumer("compute")).toContain("await output.read()");
    expect(auraConsumer("pbr")).toContain("mapSampled");
    expect(auraConsumer("physics")).toContain("await preloadPhysics()");
    expect(auraConsumer("post")).toContain("bloom.rendered");
  });

  it("charges eagerly invoked dynamic imports and all deferred transfers including repeated downloads", () => {
    const rows = [...session, request(base + "dist/shared.mjs", 2), request(base + "dist/shared.mjs", 4), request(base + "image.png", 31)];
    const costs = account("post", entry, rows, 10, 0);
    expect(costs.initial).toMatchObject({ requests: 4, js: 240, codeGzip: 120, wasm: 0, assets: 0, htmlGzip: 40 });
    expect(costs.session).toMatchObject({ requests: 7, js: 320, wasm: 80, codeGzip: 200, assetsGzip: 40, totalGzip: 280 });
    expect(costs.entry).toEqual(initial[1]);
  });

  it("requires the GLB and decoder, actual WASM initialization and HDR without relying on file sizes", () => {
    expect(account("gltf", entry, initial, 10, 0).errors).toHaveLength(2);
    expect(account("physics", entry, initial, 10, 0).errors).toContain("Solver WASM not observed");
    expect(account("hdr", entry, initial, 10, 0).errors[0]).toContain(environment);
    expect(account("cube", entry, initial, 10, 1).errors[0]).toContain("WASM");
    expect(account("cube", entry, [...initial, { ...request(base + "late.js", 50), optional: true }], 10, 0).errors[0]).toContain("Optional");
    expect(account("cube", entry, [...initial, ...Array(7).fill(request(entry))], 10, 0).errors).toContain("P5 exceeds eight requests");
    expect(() => account("cube", entry, initial.slice(1), 10, 0)).toThrow("navigation");
    expect(() => account("cube", entry, initial, NaN, 0)).toThrow("Missing frame");
    expect(() => account("cube", entry, [...initial, request("/unexpected")], 10, 0)).toThrow("Invalid session");
  });

  it("keeps the five static controls distinct from session totals and rejects looser caps", () => {
    const targets = ["core-agent-api", "presets-effects", "template-product-viewer", "template-cinematic-scene", "template-mini-game"]
      .map(id => ({ id, gzipBytes: 30_000, budget: 35_000, enforced: true, sizeLimitPassed: true }));
    const report = { schema: "aura3d-real-bundle-size", pass: true, targets,
      candidate: { status: "bound", source: { commit: "source" }, releasePlan: { sha256: "plan" } } };
    const result = criticalPathProgress(report, "source", "plan");
    expect(result.pass).toBe(true);
    expect(result.rows[1]).toMatchObject({ delta572: -11_632, delta580: -23_162 });
    expect(() => criticalPathProgress(report, "other", "plan")).toThrow("candidate");
    targets[1].budget = 55_001;
    expect(criticalPathProgress(report, "source", "plan").pass).toBe(false);
    targets.pop();
    expect(() => criticalPathProgress(report, "source", "plan")).toThrow("Missing");
  });

  it("merges nested trace events on the same thread and leaves missing costs unavailable", () => {
    const span = { pid: 1, tid: 1, ts: 100, dur: 1000, name: "v8.compileModule" };
    expect(scriptCosts([span, { ...span, ts: 500 }, { ...span, name: "V8.ParseProgram", dur: 100 },
      { ...span, tid: 2 }, { ...span, name: "EvaluateScript" }])).toMatchObject({ parseCompileMs: 2.4, evaluateMs: 1 });
    expect(scriptCosts([])).toEqual({ parseCompileMs: null, evaluateMs: null, samples: [] });
  });

  it("fails missing comparator arms, missing budgets, higher requests and cube costs above 2x", () => {
    const matrix = sample();
    const caps = budgetCaps(matrix);
    expect(Object.keys(caps)).toHaveLength(6);
    expect(evaluateConsumers(matrix).problems).toHaveLength(18);
    expect(evaluateConsumers(matrix, caps)).toMatchObject({ problems: [], minimalCodeRatio: 1 });
    matrix.pbr.aura.session.requests++;
    matrix.cube.aura.session.codeGzip *= 2;
    expect(evaluateConsumers(matrix, caps).problems).toHaveLength(1);
    matrix.cube.aura.session.codeGzip++;
    expect(evaluateConsumers(matrix, caps).problems).toHaveLength(2);
    Reflect.deleteProperty(matrix.compute, "control");
    expect(() => evaluateConsumers(matrix, caps)).toThrow("Missing paired profile");
  });
});
