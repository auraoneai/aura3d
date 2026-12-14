import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { defectClasses, evaluateAmbition } from "../../../tools/bench-vs-threejs/ambition.mjs";
import manifest from "../../../tools/bench-vs-threejs/visual/manifest.json";

const candidate = "a".repeat(40);
const devices = ["desktop", "mobile"];
const evidenceRoot = mkdtempSync(join(tmpdir(), "aura-w-"));
mkdirSync(join(evidenceRoot, candidate));
afterAll(() => rmSync(evidenceRoot, { recursive: true, force: true }));
const digest = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const manifestSha256 = digest(readFileSync(join(__dirname, "../../../tools/bench-vs-threejs/visual/manifest.json")));
let serial = 0;
function record(id: string, data: any) {
  const input = {
    gitSha: candidate, three: "0.187.0", comparatorSha: "b".repeat(40), devices, manifestSha256,
    scope: "test fixtures", runId: "test-" + serial++, interval: [0, 1], samples: 1000, failures: 0, data
  };
  const bytes = JSON.stringify({ ...input, id });
  const path = input.runId + ".json";
  writeFileSync(join(evidenceRoot, candidate, path), bytes);
  return { ...input, artifacts: [{ path, sha256: digest(bytes) }] };
}
const map = (keys: string[], f: (key: string) => any) => Object.fromEntries(keys.map(key => [key, f(key)]));
const scenes = manifest.scenes.map(s => s.id);
const timing = () => ({ aura: [9, 9, 8, 9, 10], three: [10, 10, 10, 10, 10] });
const success = { result: "first", full: true, invented: 0 };
function fixtures(): Record<string, any> {
  const tasks = scenes.flatMap(scene => Array.from({ length: 10 }, (_, i) => ({
    id: scene + i, scene, category: ["creation", "change", "debugging", "porting"][i % 4],
    aura: i === 0 ? { ...success, result: "repaired" } : success, three: i < 2 ? { result: "timeout" } : success,
    curatedAura: success, curatedThree: success
  })));
  const apps = Object.fromEntries(["baseline", "pbr-shadows", "gltf-viewer", "shader-water"].flatMap(key => [
    [key + "/aura", { scene: { loc: 8, tokens: 50 } }], [key + "/three", { scene: { loc: 16, tokens: 100 } }]
  ]));
  return {
    W1: { renderer: "Apple M3", arm: "three-msaa", scenes: map(
      ["pbr-viewer", "forest", "skinned-character", "game-loop", "shader-water"], () => ({ matchedWork: true, aura: Array(60).fill(9), three: Array(60).fill(10) })) },
    W2: { fixtures: map(["static", "moving", "skinned", "instanced"], () => ({ matchedWork: true, ...timing() })) },
    W3: { fullSession: true, profile: "cube", compression: "brotli", aura: { js: 9, wasm: 1 }, three: { js: 10, wasm: 0 } },
    W4: { cold: true, mbps: 20, rttMs: 40, loss: 0, profiles: map(["cube", "pbr", "gltf", "hdr", "post", "physics", "compute"], timing) },
    W5: { tokenizer: "gpt-tokenizer o200k_base", helpersIncluded: true, apps },
    W6: { tasks, temperature: 0, context: 32000, output: 8000, repairs: 1, model: "test", heldOut: true, matchedProtocol: true, randomized: true },
    W7: { capabilities: map(["assets", "looks", "game", "physics", "audio", "deploy", "codemods"],
      key => ({ recipe: key, test: key, comparatorTest: key, thirdPartyAddons: 0, aura: true, three: false })) },
    W8: { publicOptions: 10, testedOptions: 10, frames: 60, silentNoOps: 0, silentSkipFrames: 0 },
    W9: { blinded: true, randomized: true, equalBudgets: true, defaults: true, stillsAndClips: true, exclusions: "exclusions.json",
      votes: map(scenes, () => Array.from({ length: 100 }, (_, i) => ({ participant: String(i), choice: i < 70 ? "aura" : "tie" }))) },
    W10: { matchedWork: true, hardwareTiming: true, pairedIntervals: "intervals.json", scenes: map(scenes, () => ({
      absoluteGates: true, gpuP95Ms: { aura: 5, three: 5 }, memoryMiB: { aura: 2, three: 2 },
      colorP95DeltaE: { aura: 0.8, three: 1 }, temporalP95Codes: { aura: 0.8, three: 1 }
    })) },
    W11: { matchedWorkflow: true, deterministic: true, undoTested: true, cases: map([...defectClasses, "clean"],
      key => Array.from({ length: key === "clean" ? 200 : 20 }, (_, i) => ({
        id: key + i, falsePositives: 0, authoredEdits: 0, detected: true, eligible: true, onePass: true, auraMs: 7, threeMs: 10
      }))) },
    W12: { physical: true, locked: true, thermalAndResize: true, windowFrames: 120, afterWarmup: true,
      scenes: Object.fromEntries(manifest.scenes.map(({ id, masks }) => [id, map(devices, device => ({
        absoluteGates: true, unreportedTierChanges: 0, windows: 100, withinBudget: 99,
        aura: map(masks, () => device === "desktop" ? 0 : 0.75), three: map(masks, () => device === "desktop" ? 0 : 1)
      }))])) }
  };
}
function evaluate(id: string, data: any, overrides = {}): any {
  return evaluateAmbition({ candidate, evidenceRoot, evidence: { [id]: { ...record(id, data), ...overrides } } }).rows.find((row: any) => row.id === id);
}

describe("competitive outcomes", () => {
  it("keeps twelve outcomes separate and requires parity for the preferred-engine claim", () => {
    const empty = evaluateAmbition({ candidate, evidenceRoot, parityPassed: true });
    expect(empty.rows).toHaveLength(12);
    expect(empty.rows.every((r: any) => r.status === "NO-DATA" && !r.claimAvailable && r.measured === null)).toBe(true);
    expect(empty.preferredEngineClaim).toBe(false);
    const data = fixtures();
    const evidence = map(Object.keys(data), key => record(key, data[key]));
    const report = evaluateAmbition({ candidate, evidenceRoot, evidence });
    expect(report.rows.filter((r: any) => r.status !== "PASS")).toEqual([]);
    expect(report.preferredEngineClaim).toBe(false);
    expect(evaluateAmbition({ candidate, evidenceRoot, evidence, parityPassed: true }).preferredEngineClaim).toBe(true);
  });

  it("rejects stale, incomplete or malformed ledger entries", () => {
    for (const overrides of [{ gitSha: "b".repeat(40) }, { three: "0.186.0" }, { artifacts: [] },
      { failures: -1 }, { interval: [2, 1] }, { devices: [] }]) {
      expect(evaluate("W3", fixtures().W3, overrides)).toMatchObject({ status: "NO-DATA", claimAvailable: false });
    }
    for (const id of Object.keys(fixtures())) expect(evaluate(id, {}).status).toBe("NO-DATA");
  });

  it("binds bytes, candidate directory, measurements and manifest before allowing claims", () => {
    const W3 = record("W3", fixtures().W3);
    const outcome = () => evaluateAmbition({ evidenceRoot, candidate, evidence: { W3 } }).rows[2];
    expect(outcome().result).toMatchObject({ status: "pass", value: 10, units: "bytes", manifestSha256 });
    W3.data.aura.js--;
    expect(outcome().result.status).toBe("unmeasured");
    W3.data.aura.js++;
    writeFileSync(join(evidenceRoot, candidate, W3.artifacts[0].path), "altered");
    expect(outcome().detail).toMatch(/digest/);
    W3.artifacts[0].path = "../outside";
    expect(outcome().detail).toMatch(/path/);
  });

  it("requires four P7 wins, no slowdown, matched work and real hardware", () => {
    const { W1 } = fixtures();
    W1.scenes.forest.aura.fill(10);
    expect(evaluate("W1", W1).measured.wins).toBe(4);
    W1.scenes.forest.aura.fill(10.1);
    expect(evaluate("W1", W1).status).toBe("FAIL");
    expect(evaluate("W1", { ...W1, renderer: "SwiftShader" }).status).toBe("NO-DATA");
    W1.scenes.forest.aura.pop();
    expect(evaluate("W1", W1).status).toBe("NO-DATA");
    W1.scenes.forest.aura.push(9);
    W1.scenes.forest.matchedWork = false;
    expect(evaluate("W1", W1).status).toBe("NO-DATA");
  });

  it("scores all CPU, delayed bytes, cold profiles and both source measures", () => {
    const { W2, W3, W4, W5 } = fixtures();
    W2.fixtures.instanced.aura.fill(10);
    W3.aura.wasm++;
    W4.profiles.compute.aura.fill(10);
    W5.apps["shader-water/aura"].scene.tokens++;
    for (const [id, data] of Object.entries({ W2, W3, W4, W5 })) expect(evaluate(id, data).status).toBe("FAIL");
    delete W4.profiles.hdr;
    expect(evaluate("W4", W4).status).toBe("NO-DATA");
    expect(evaluate("W5", { ...W5, tokenizer: "chars/4" }).status).toBe("NO-DATA");
  });

  it("counts timeouts, reports first attempts and repairs, rejects repeated prompts and invented APIs", () => {
    const { W6 } = fixtures();
    expect(evaluate("W6", W6).measured).toMatchObject({ points: 20, aura: { first: 90, repaired: 10 }, three: { timeouts: 20 } });
    W6.tasks[0].aura = { ...success, invented: 1 };
    expect(evaluate("W6", W6).status).toBe("FAIL");
    W6.tasks[0].id = W6.tasks[1].id;
    expect(evaluate("W6", W6).status).toBe("NO-DATA");
  });

  it("requires comparator checks and distinguishes incomplete coverage from silent omissions", () => {
    const { W7, W8 } = fixtures();
    delete W7.capabilities.audio.comparatorTest;
    expect(evaluate("W7", W7).status).toBe("NO-DATA");
    expect(evaluate("W8", { ...W8, testedOptions: 9 }).status).toBe("NO-DATA");
    expect(evaluate("W8", { ...W8, silentSkipFrames: 1 }).status).toBe("FAIL");
  });

  it("weights ties by half, computes adjusted bounds and refuses duplicate voters", () => {
    const { W9 } = fixtures();
    W9.votes.B01.forEach((v: any) => v.choice = "three");
    const row = evaluate("W9", W9);
    expect(row.status).toBe("FAIL");
    expect(row.measured.rows[1]).toMatchObject({ ties: 30, preference: 0.85, win: true });
    expect(row.measured.rows[1].lower).toBeGreaterThan(0.5);
    W9.votes.B01[0].participant = "1";
    expect(evaluate("W9", W9).status).toBe("NO-DATA");
  });

  it("allows near-floor absolute noise without win credit and blocks a resource regression", () => {
    const { W10 } = fixtures();
    for (const key of ["B01", "B02"]) W10.scenes[key].colorP95DeltaE = { aura: 0.1, three: 0.05 };
    expect(evaluate("W10", W10)).toMatchObject({ status: "PASS", measured: { wins: 8 } });
    W10.scenes.B01.memoryMiB.aura++;
    expect(evaluate("W10", W10).status).toBe("FAIL");
  });

  it("includes clean false positives, authored edits and the full injection inventory", () => {
    const { W11 } = fixtures();
    W11.cases.clean[0].falsePositives = 20;
    expect(evaluate("W11", W11).status).toBe("FAIL");
    W11.cases.clean[0].falsePositives = 0;
    W11.cases.clean[0].authoredEdits = 1;
    expect(evaluate("W11", W11).status).toBe("FAIL");
    W11.cases.clipping.pop();
    expect(evaluate("W11", W11).status).toBe("NO-DATA");
  });

  it("requires every common physical cell, ROI and automatic budget", () => {
    const { W12 } = fixtures();
    W12.scenes.B01.mobile.withinBudget--;
    expect(evaluate("W12", W12).status).toBe("FAIL");
    W12.scenes.B01.mobile.withinBudget++;
    W12.scenes.B01.mobile.aura.glass = 1.1;
    expect(evaluate("W12", W12).status).toBe("FAIL");
    delete W12.scenes.B01.mobile;
    expect(evaluate("W12", W12).status).toBe("NO-DATA");
  });
});
