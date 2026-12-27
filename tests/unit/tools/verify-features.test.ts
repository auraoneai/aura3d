import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error - untyped .mjs tool module
import { caseSettled, DEFAULT_ROUTES, buildSummary, checkExpectations, comparePixels, gpuFlags, parseArgs, rmsError, samplerVerdict, selectCases, softwareRendererReason } from "../../../tools/real-gpu/verify-features.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const METAL = "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)";

describe("caseSettled", () => {
  it("waits for a scripted case to finish, not only for the engine's first frame", () => {
    expect(caseSettled({ ready: "true", done: false })).toBeNull();
    expect(caseSettled({ ready: "true", done: true })).toBe("true");
    expect(caseSettled({ ready: "true", done: null })).toBe("true"); // a live case without a script
    expect(caseSettled({ ready: "error", done: false })).toBe("error");
    expect(caseSettled({ ready: null, done: null })).toBeNull();
    expect(caseSettled(null)).toBeNull();
  });
});

describe("verify-features arguments", () => {
  it("reads every option, repeats --chrome-flag and takes Chrome from the environment", () => {
    expect(parseArgs([], { CHROME_PATH: "/c" })).toMatchObject({ routes: DEFAULT_ROUTES, only: [], chrome: "/c", backends: ["webgl2", "webgpu"] });
    expect(parseArgs([]).chrome).toBeUndefined();
    const args = parseArgs(["--routes", "a,b", "--only=x, y", "--out", "o", "--chrome", "/d", "--chrome-flag", "--one", "--chrome-flag=--two=2", "--backends", "webgpu"], { CHROME_PATH: "/c" });
    expect(args).toMatchObject({ routes: ["a", "b"], only: ["x", "y"], out: "o", chrome: "/d", chromeFlags: ["--one", "--two=2"], backends: ["webgpu"] });
  });

  it("rejects unknown options, missing values and unknown backends", () => {
    for (const bad of [["--nope", "1"], ["--out"], ["--out", "--only"], ["stray"], ["--backends", "canvas"], ["--routes", ","]]) expect(() => parseArgs(bad), bad.join(" ")).toThrow(RangeError);
  });

  it("uses Metal on macOS and Vulkan on Linux", () => {
    expect(gpuFlags(["--x"], "darwin")).toEqual(expect.arrayContaining(["--use-angle=metal", "--enable-unsafe-webgpu", "--x"]));
    expect(gpuFlags([], "linux")).toContain("--use-angle=vulkan");
  });
});

describe("software renderer refusal", () => {
  const webgpu = { available: true, vendor: "apple", architecture: "metal-3", device: "", description: "", isFallbackAdapter: false };

  it("accepts hardware and refuses software WebGL2 renderers", () => {
    expect(softwareRendererReason({ webglRenderer: METAL, webgpu })).toBeNull();
    expect(softwareRendererReason({ webglRenderer: METAL, webgpu: { available: false, reason: "no adapter" } })).toBeNull();
    for (const name of [
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)", "Mesa/X.org, llvmpipe (LLVM 17.0.6, 256 bits)",
      "ANGLE (Mesa, Vulkan 1.3 (lavapipe))", "softpipe", "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)", "ANGLE (Microsoft, WARP)", "", "n/a", null
    ]) expect(softwareRendererReason({ webglRenderer: name, webgpu }), String(name)).not.toBeNull();
  });

  it("refuses a software or fallback WebGPU adapter even when WebGL2 is hardware", () => {
    expect(softwareRendererReason({ webglRenderer: METAL, webgpu: { ...webgpu, isFallbackAdapter: true } })).toMatch(/fallback/);
    expect(softwareRendererReason({ webglRenderer: METAL, webgpu: { ...webgpu, vendor: "google", architecture: "swiftshader" } })).toMatch(/software/);
  });
});

describe("RMS error", () => {
  const image = (...rgba: number[]) => Uint8Array.from(rgba);

  it("covers RGB only and reports display and linear values", () => {
    expect(rmsError(image(10, 20, 30, 255), image(10, 20, 30, 0))).toEqual({ display: 0, linear: 0 });
    const white = rmsError(image(255, 255, 255, 255), image(0, 0, 0, 255));
    expect(white.display).toBeCloseTo(1, 12);
    expect(white.linear).toBeCloseTo(1, 12);
    const grey = rmsError(image(128, 0, 0, 255), image(0, 0, 0, 255));
    expect(grey.display).toBeCloseTo(128 / 255 / Math.sqrt(3), 12);
    expect(grey.linear).toBeCloseTo(0.2158605 / Math.sqrt(3), 6);
    expect(() => rmsError(image(1, 2, 3, 4), image(1, 2, 3, 4, 5, 6, 7, 8))).toThrow(RangeError);
  });

  it("averages the runs and refuses a reference of another size", () => {
    const reference = { width: 1, height: 1, bytes: image(0, 0, 0, 255) };
    const run = (seedIndex: number, v: number) => ({ seedIndex, width: 1, height: 1, bytes: image(v, v, v, 255) });
    const result = comparePixels([run(0, 0), run(1, 255)], reference);
    expect(result.rmsDisplay).toBeCloseTo(0.5, 12);
    expect(result.runs).toHaveLength(2);
    expect(() => comparePixels([{ ...run(0, 0), width: 2 }], reference)).toThrow(RangeError);
  });
});

describe("sampler default rule", () => {
  type Row = { scene: string; backend: string; sampler: string; spp: number; rmsLinear: number; msPerFrame: number };
  const rows = (change: (row: Row) => Partial<Row> = () => ({})): Row[] => ["a", "b", "c"].flatMap((scene) => ["webgl2", "webgpu"].flatMap((backend) => [16, 64, 256].flatMap((spp) =>
    ["random", "sobol"].map((sampler) => { const row = { scene, backend, sampler, spp, rmsLinear: sampler === "sobol" ? 0.8 : 1, msPerFrame: 10 }; return { ...row, ...change(row) }; }))));
  const only = (scene: string, backend: string, spp: number, patch: Partial<Row>) => (row: Row) => row.sampler === "sobol" && row.scene === scene && row.backend === backend && row.spp === spp ? patch : {};

  it("flips only when error and time hold everywhere", () => {
    expect(samplerVerdict(rows()).flipDefault).toBe(true);
    expect(samplerVerdict(rows(only("b", "webgpu", 16, { rmsLinear: 1.01 }))).flipDefault).toBe(false);
    expect(samplerVerdict(rows(only("b", "webgpu", 256, { msPerFrame: 10.6 }))).flipDefault).toBe(false);
    // Four frames cannot resolve 5%: the ratio is reported but does not decide.
    expect(samplerVerdict(rows(only("b", "webgpu", 16, { msPerFrame: 11 }))).flipDefault).toBe(true);
  });

  it("does not flip on partial coverage", () => {
    expect(samplerVerdict([]).flipDefault).toBe(false);
    expect(samplerVerdict(rows().filter((r) => r.backend === "webgl2")).flipDefault).toBe(false);
    expect(samplerVerdict(rows().filter((r) => !(r.scene === "c" && r.spp === 64 && r.backend === "webgpu"))).flipDefault).toBe(false);
    expect(samplerVerdict(rows().filter((r) => !(r.scene === "c" && r.spp === 64 && r.sampler === "sobol"))).flipDefault).toBe(false);
  });
});

describe("cases and summary", () => {
  it("evaluates expectations, and a missing value never passes", () => {
    const diag = { sim: { n: 3, list: [{ ok: true }] } };
    expect(checkExpectations(diag, { "sim.n": { min: 2 }, "sim.list.0.ok": { eq: true } }).every((c: { ok: boolean }) => c.ok)).toBe(true);
    for (const rule of [{ eq: 0 }, { min: 0 }, { max: 9 }, { truthy: true }, { oneOf: [1] }]) expect(checkExpectations(diag, { "sim.gone.x": rule })[0]!.ok, JSON.stringify(rule)).toBe(false);
    expect(() => checkExpectations(diag, { "sim.n": {} })).toThrow(RangeError);
  });

  it("keeps the reference of a selected case, first", () => {
    const cases = [{ name: "x", query: "?x", pixels: { compareTo: "ref" } }, { name: "y", query: "?y" }, { name: "ref", query: "?r", pixels: "reference" }];
    expect(selectCases(cases, ["x"]).map((c: { name: string }) => c.name)).toEqual(["ref", "x"]);
    expect(selectCases(cases).map((c: { name: string }) => c.name)).toEqual(["ref", "x", "y"]);
    expect(() => selectCases([cases[0]!])).toThrow(/unknown case ref/);
    expect(() => selectCases([cases[1]!, cases[1]!])).toThrow(/duplicate/);
  });

  it("writes the shape of the 6.5.0 summary", () => {
    const summary = buildSummary({ results: [{ id: "a_webgpu", lane: "l", passed: true, reasons: [] }, { id: "b_webgpu", lane: "l", passed: false, reasons: ["ready=timeout"] }], capturedOn: { backends: ["webgpu"] }, finishedAt: "2026-12-27T00:00:00.000Z" });
    expect(summary).toMatchObject({ schema: "aura3d.gpu-verify-summary/1", statusDate: "2026-12-27", lanes: { l: { cases: 2, passed: 1 } }, total: { cases: 2, passed: 1 }, notPassed: { failed: [{ case: "b_webgpu", reasons: ["ready=timeout"] }] } });
    const shipped = JSON.parse(readFileSync(`${root}evidence/gpu-verify/6.5.0/summary.json`, "utf8"));
    for (const key of ["schema", "statusDate", "capturedOn", "passedMeans", "note", "lanes", "total", "notPassed", "measurements"]) {
      expect(shipped, key).toHaveProperty(key);
      expect(summary, key).toHaveProperty(key);
    }
  });

  it("ships valid case lists for both default routes", () => {
    for (const route of DEFAULT_ROUTES) {
      const path = `${root}examples/${route}/verify-cases.json`;
      expect(existsSync(path), path).toBe(true);
      const { lane, cases } = JSON.parse(readFileSync(path, "utf8"));
      expect(lane).toBeTruthy();
      expect(selectCases(cases)).toHaveLength(cases.length);
      for (const c of cases) expect(() => checkExpectations({}, { ...c.expect, ...c.expectOn?.webgpu }), c.name).not.toThrow();
    }
  });
});
