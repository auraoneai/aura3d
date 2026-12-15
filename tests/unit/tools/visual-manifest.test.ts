import { createHash } from "node:crypto";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { computeWorkloadSha256 } from "../../../tools/bench-vs-threejs/run-b-visuals.mjs";
import { auditOptionCoverageCounts } from "../../../tools/bench-vs-threejs/run-w-ambition.mjs";
import { fixture as b02Fixture } from "../../../tools/bench-vs-threejs/visual/fixtures/B02/fixture.mjs";

const extract = fileURLToPath(new URL("../../../tools/bench-vs-threejs/harness/extract.mjs", import.meta.url));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jW9sAAAAASUVORK5CYII=", "base64");
const digest = createHash("sha256").update(png).digest("hex");
const scene = "baseline";
const arm = "aura-auto";
const frameA = `${scene}-${arm}-a`;
const frameB = `${scene}-${arm}-b`;
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
const chunk = (name: string, bytes = png) => `BENCH_PNG:${name}:0:${bytes.toString("base64")}`;
const part = (hashes?: Record<string, string>, failed = false) =>
  `BENCH_PART:${scene}:0:${encode({ scene, results: { [arm]: { failed } }, captureSha256: hashes })}`;

function withExtract(logs: string[], check: (result: SpawnSyncReturns<string>, dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "aura3d-bench-extract-"));
  try {
    const paths = logs.map((log, i) => {
      const path = join(dir, `run-${i}.log`);
      writeFileSync(path, log);
      return path;
    });
    const result = spawnSync(process.execPath, [extract, join(dir, "results.json"), join(dir, "frames"), ...paths], { encoding: "utf8" });
    check(result, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const receipt = () => part({ [frameA]: digest, [frameB]: digest });

it("extracts the exact lossless captures registered in the same log", () => {
  const base64 = png.toString("base64");
  const split = [`BENCH_PNG:${frameA}:1:${base64.slice(40)}`, `BENCH_PNG:${frameA}:0:${base64.slice(0, 40)}`];
  withExtract([[receipt(), ...split, chunk(frameB)].join("\n")], (result, dir) => {
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(readFileSync(join(dir, "frames", `${frameA}.png`))).toEqual(png);
    expect(readFileSync(join(dir, "frames", `${frameB}.png`))).toEqual(png);
    expect(JSON.parse(readFileSync(join(dir, "results.json"), "utf8")).scenes[scene].captureSha256)
      .toEqual({ [frameA]: digest, [frameB]: digest });
  });
});

it.each([
  ["missing capture", [receipt(), chunk(frameA)], "missing benchmark PNG or digest"],
  ["missing digest", [part({ [frameA]: digest }), chunk(frameA), chunk(frameB)], "missing benchmark PNG or digest"],
  ["extra digest", [part({ [frameA]: digest, [frameB]: digest, other: digest }), chunk(frameA), chunk(frameB)], "unexpected benchmark PNG digest"],
  ["unexpected capture", [receipt(), chunk(frameA), chunk(frameB), chunk("other")], "unregistered benchmark PNG"],
  ["truncated capture", [receipt(), chunk(frameA, png.subarray(0, -10)), chunk(frameB)], "expected a complete lossless PNG"],
  ["wrong bytes", [receipt(), chunk(frameA, Buffer.concat([png.subarray(0, 8), Buffer.from([0]), png.subarray(8)])), chunk(frameB)], "benchmark PNG digest mismatch"]
] as const)("rejects %s before writing results", (_case, lines, message) => {
  withExtract([lines.join("\n")], (result, dir) => {
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(existsSync(join(dir, "results.json"))).toBe(false);
  });
});

it("will not fill a missing capture from a different log", () => {
  withExtract([[receipt(), chunk(frameA)].join("\n"), chunk(frameB)], (result) => {
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("missing benchmark PNG or digest");
  });
});

it("keeps failure records and accepts historical JPEG-only logs", () => {
  const jpegPreview = "BENCH_FRAME:baseline-three-a:0:/9j/2Q==";
  withExtract([[part({}, true), jpegPreview].join("\n")], (result, dir) => {
    expect(result.status).toBe(0);
    expect(readFileSync(join(dir, "frames", "baseline-three-a.jpg"))).toEqual(Buffer.from("/9j/2Q==", "base64"));
    expect(JSON.parse(readFileSync(join(dir, "results.json"), "utf8")).scenes[scene].results[arm]).toEqual({ failed: true });
  });
  withExtract([[part(), jpegPreview].join("\n")], (result, dir) => {
    expect(result.status).toBe(0);
    expect(existsSync(join(dir, "frames", "baseline-three-a.jpg"))).toBe(true);
  });
});

it("computes deterministic workload identity, verifies distinct executable W6 workers, and reports zero silent no-ops", () => {
  const workloadHash = computeWorkloadSha256({
    fixture: b02Fixture,
    viewport: "desktop",
    loop: "reset",
    seed: 1414,
    recipe: "matched",
    backend: "webgl2"
  });
  expect(workloadHash).toMatch(/^[a-f0-9]{64}$/);
  expect(workloadHash).not.toBe(computeWorkloadSha256({
    fixture: b02Fixture,
    viewport: "desktop",
    loop: "continuous",
    seed: 1414,
    recipe: "matched",
    backend: "webgl2"
  }));

  const workers = ["worker-model-prism.mjs", "worker-compile-esbuild.mjs", "worker-browser-playwright.mjs"].map((file) => {
    const abs = fileURLToPath(new URL(`../../../tools/bench-vs-threejs/agent-trials/${file}`, import.meta.url));
    accessSync(abs, constants.X_OK);
    return createHash("sha256").update(readFileSync(abs)).digest("hex");
  });
  expect(new Set(workers).size).toBe(3);

  const counts = auditOptionCoverageCounts();
  expect(counts.publicOptions).toBeGreaterThan(500);
  expect(counts.testedOptions).toBe(counts.publicOptions);
  expect(counts.silentNoOps).toBe(0);
});
