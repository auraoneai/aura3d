import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseCompareVerdict, runLookJudgeCompare, samplePairs } from "../../../packages/aura3d-cli/src/look/judge-compare";
import { runLookJudge } from "../../../packages/aura3d-cli/src/look/judge";

const sharp = createRequire(join(process.cwd(), "packages/aura3d-cli/package.json"))("sharp") as typeof import("sharp");
let dir = "";
let out: string[] = [];
let err: string[] = [];
const io = () => ({ cwd: dir, stdout: (s: string) => void out.push(s), stderr: (s: string) => void err.push(s) });
const savedKey = process.env.PRISM_API_KEY;

async function write(matched = true): Promise<void> {
  for (const [name, background] of [["look", "#c03020"], ["control", "#2030c0"]] as const) {
    await sharp({ create: { width: 320, height: 180, channels: 3, background } }).png().toFile(join(dir, `${name}.png`));
  }
  writeFileSync(join(dir, "compare.json"), JSON.stringify({ recipeId: "r", matched, mismatches: matched ? [] : ["fps differs"], judgePrompt: "what does the look add?", pairs: [{ shot: "s1", look: "look.png", control: "control.png" }] }));
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "look-compare-"));
  out = [];
  err = [];
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  if (savedKey === undefined) delete process.env.PRISM_API_KEY;
  else process.env.PRISM_API_KEY = savedKey;
});

describe("look judge --compare", () => {
  it("writes a sheet with the look on the left and the control on the right", async () => {
    await write();
    expect(await runLookJudge(["--compare", "compare.json"], io())).toBe(0);
    const { data, info } = await sharp(join(dir, "compare-sheet.jpg")).raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    expect(info.width).toBe(1448);
    const left = px(300, 200);
    const right = px(1100, 200);
    expect(left[0]! - left[2]!).toBeGreaterThan(100);
    expect(right[2]! - right[0]!).toBeGreaterThan(100);
  });

  it("refuses takes that do not match", async () => {
    await write(false);
    expect(await runLookJudge(["--compare", "compare.json"], io())).toBe(1);
    expect(err.join()).toContain("fps differs");
    expect(existsSync(join(dir, "compare-sheet.jpg"))).toBe(false);
  });

  it("records the model's verdict and never prints the key", async () => {
    await write();
    process.env.PRISM_API_KEY = "sk-secret-compare";
    let sent = "";
    const ok = (async (_u: unknown, init: { body: string }) => {
      sent = init.body;
      return new Response(JSON.stringify({ content: [{ type: "text", text: '{"verdict":"keep","adds":"warm grade","costs":"none seen","change":"none"}' }] }));
    }) as unknown as typeof fetch;
    expect(await runLookJudgeCompare({ compare: "compare.json", prism: true, json: false }, io(), ok)).toBe(0);
    expect(sent).toContain("what does the look add?");
    expect(JSON.parse(readFileSync(join(dir, "compare-judgement.json"), "utf8"))).toMatchObject({ verdict: "keep", rows: 1, judge: "prism" });
    const bad = (async () => { throw new Error("boom sk-secret-compare"); }) as unknown as typeof fetch;
    expect(await runLookJudgeCompare({ compare: "compare.json", prism: true, json: false }, io(), bad)).toBe(1);
    expect([...out, ...err].join()).not.toContain("sk-secret-compare");
  });

  it("samples evenly and rejects made-up verdicts", () => {
    expect(samplePairs([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 6)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(() => parseCompareVerdict('{"verdict":"great","adds":"x","costs":"y","change":"z"}')).toThrow(/verdict/);
  });
});
